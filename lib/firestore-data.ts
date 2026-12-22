'use client';

import {
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  getDocs,
  query,
  where,
  limit,
  serverTimestamp,
  writeBatch,
  type DocumentReference,
} from 'firebase/firestore';
import { db } from './firebase';
import { handleFirestoreError, OperationType } from './firestore-errors';
import type {
  ActivityEvent,
  AiUsageRecord,
  ContributionRecord,
  FindingCategory,
  FindingRecord,
  FindingSeverity,
  ModelPreferenceRecord,
  RepairRecord,
  RepositoryRecord,
  ScanRecord,
  UserProfile,
} from './types';

export interface SectionSummary {
  section: string;
  filesTotal: number;
  filesChecked: number;
  issuesCount: number;
}

export interface PersistableFindingInput {
  title: string;
  category: string;
  severity: string;
  confidence?: number;
  filePath: string;
  lineStart: number;
  lineEnd: number;
  description: string;
  codeSnippet?: string;
  rootCause?: string;
  evidence?: string;
  reproductionSteps?: string;
  potentialImpact?: string;
  suggestedFix?: string;
  scanner?: string;
  ruleId?: string;
}

const VALID_CATEGORIES = new Set<FindingCategory>([
  'security',
  'bug',
  'dependency',
  'frontend',
  'backend',
  'api',
  'database',
  'performance',
  'documentation',
  'testing',
  'config',
]);

const VALID_SEVERITIES = new Set<FindingSeverity>([
  'critical',
  'high',
  'medium',
  'low',
  'informational',
]);

function normalizeCategory(raw: string): FindingCategory {
  const lower = raw.toLowerCase() as FindingCategory;
  return VALID_CATEGORIES.has(lower) ? lower : 'bug';
}

function normalizeSeverity(raw: string): FindingSeverity {
  const lower = raw.toLowerCase() as FindingSeverity;
  return VALID_SEVERITIES.has(lower) ? lower : 'medium';
}

function clip(value: string | undefined | null, max: number): string {
  if (!value) return '';
  return value.length > max ? value.slice(0, max) : value;
}

function cleanArray(items: string[] | undefined, maxItems: number, maxLen: number): string[] {
  if (!items || !Array.isArray(items)) return [];
  return items
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .slice(0, maxItems)
    .map((v) => v.slice(0, maxLen));
}

function sortByCreatedDesc<T extends { createdAt?: unknown }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const ta = toMillis(a.createdAt);
    const tb = toMillis(b.createdAt);
    return tb - ta;
  });
}

async function commitDeleteRefs(refs: DocumentReference[]): Promise<void> {
  for (let i = 0; i < refs.length; i += 400) {
    const chunk = refs.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const ref of chunk) {
      batch.delete(ref);
    }
    await batch.commit();
  }
}

export function encodeSectionLogs(sections: SectionSummary[], logs: string[]): string[] {
  const sectionRows = (sections || [])
    .slice(0, 12)
    .map((s) => `SECTION|${clip(s.section, 60)}|${Math.max(0, s.filesTotal)}|${Math.max(0, s.filesChecked)}|${Math.max(0, s.issuesCount)}`);
  const remainingSlots = Math.max(0, 50 - sectionRows.length);
  const logRows = cleanArray(logs, remainingSlots, 280);
  return [...sectionRows, ...logRows];
}

export function decodeSectionsFromScan(scan: ScanRecord | null | undefined): SectionSummary[] {
  if (!scan?.logs || !Array.isArray(scan.logs)) return [];
  const parsed: SectionSummary[] = [];
  for (const row of scan.logs) {
    if (typeof row !== 'string' || !row.startsWith('SECTION|')) continue;
    const parts = row.split('|');
    if (parts.length < 5) continue;
    parsed.push({
      section: parts[1],
      filesTotal: Number(parts[2]) || 0,
      filesChecked: Number(parts[3]) || 0,
      issuesCount: Number(parts[4]) || 0,
    });
  }
  return parsed;
}

export function toMillis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'object' && value !== null && 'toMillis' in value && typeof (value as { toMillis: unknown }).toMillis === 'function') {
    return (value as { toMillis: () => number }).toMillis();
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

export function formatRelativeTime(value: unknown): string {
  const ms = toMillis(value);
  if (!ms) return 'just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

// Users
export async function upsertUserProfile(uid: string, data: { email: string; displayName: string; photoURL?: string }) {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        email: clip(data.email, 200),
        displayName: clip(data.displayName || data.email.split('@')[0] || 'Developer', 120),
        photoURL: clip(data.photoURL, 500),
        defaultBranch: 'main',
        maxFilesPerScan: 24,
        enableOsvScan: true,
        enableDocCheck: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    return snap.exists() ? ({ id: snap.id, ...snap.data() } as UserProfile) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function updateUserSettings(
  uid: string,
  updates: Partial<Pick<UserProfile, 'displayName' | 'defaultBranch' | 'maxFilesPerScan' | 'enableOsvScan' | 'enableDocCheck'>>
) {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) payload.displayName = clip(updates.displayName, 120);
    if (updates.defaultBranch !== undefined) payload.defaultBranch = clip(updates.defaultBranch, 100);
    if (updates.maxFilesPerScan !== undefined) payload.maxFilesPerScan = Math.min(40, Math.max(5, Math.round(updates.maxFilesPerScan)));
    if (updates.enableOsvScan !== undefined) payload.enableOsvScan = Boolean(updates.enableOsvScan);
    if (updates.enableDocCheck !== undefined) payload.enableDocCheck = Boolean(updates.enableDocCheck);
    await updateDoc(ref, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateUserGitHubVault(
  uid: string,
  vault: {
    githubVaultToken: string;
    githubTokenHint?: string | null;
    githubLogin?: string | null;
    githubMethod?: string | null;
  }
) {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    await updateDoc(ref, {
      githubVaultToken: clip(vault.githubVaultToken, 2000),
      githubTokenHint: clip(vault.githubTokenHint, 40),
      githubLogin: clip(vault.githubLogin, 100),
      githubMethod: clip(vault.githubMethod || 'pat', 20),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function clearUserGitHubVault(uid: string) {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    await updateDoc(ref, {
      githubVaultToken: '',
      githubTokenHint: '',
      githubLogin: '',
      githubMethod: 'none',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// Repositories
export async function listRepositories(uid: string): Promise<RepositoryRecord[]> {
  try {
    const q = query(collection(db, 'repositories'), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    return sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as RepositoryRecord)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'repositories');
  }
}

export async function getRepository(repoId: string): Promise<RepositoryRecord | null> {
  try {
    const snap = await getDoc(doc(db, 'repositories', repoId));
    return snap.exists() ? ({ id: snap.id, ...snap.data() } as RepositoryRecord) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `repositories/${repoId}`);
  }
}

export async function createRepository(
  uid: string,
  input: Omit<RepositoryRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  try {
    const ref = await addDoc(collection(db, 'repositories'), {
      ownerId: uid,
      owner: clip(input.owner, 100),
      name: clip(input.name, 120),
      fullName: clip(input.fullName, 240),
      htmlUrl: clip(input.htmlUrl, 300),
      description: clip(input.description, 600),
      defaultBranch: clip(input.defaultBranch, 120),
      commitSha: clip(input.commitSha, 64),
      primaryLanguage: clip(input.primaryLanguage, 80),
      languages: cleanArray(input.languages, 16, 60),
      stars: typeof input.stars === 'number' ? input.stars : 0,
      visibility: input.visibility === 'private' ? 'private' : 'public',
      fileCount: Math.max(0, Math.round(input.fileCount || 0)),
      lastScanAt: clip(input.lastScanAt, 60),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'repositories');
  }
}

export async function updateRepository(
  repoId: string,
  updates: Partial<Pick<RepositoryRecord, 'description' | 'defaultBranch' | 'commitSha' | 'primaryLanguage' | 'languages' | 'stars' | 'fileCount' | 'lastScanAt'>>
) {
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.description !== undefined) payload.description = clip(updates.description, 600);
    if (updates.defaultBranch !== undefined) payload.defaultBranch = clip(updates.defaultBranch, 120);
    if (updates.commitSha !== undefined) payload.commitSha = clip(updates.commitSha, 64);
    if (updates.primaryLanguage !== undefined) payload.primaryLanguage = clip(updates.primaryLanguage, 80);
    if (updates.languages !== undefined) payload.languages = cleanArray(updates.languages, 16, 60);
    if (updates.stars !== undefined) payload.stars = updates.stars;
    if (updates.fileCount !== undefined) payload.fileCount = Math.max(0, Math.round(updates.fileCount));
    if (updates.lastScanAt !== undefined) payload.lastScanAt = clip(updates.lastScanAt, 60);
    await updateDoc(doc(db, 'repositories', repoId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `repositories/${repoId}`);
  }
}

export interface SaveDiscoveredRepositoryInput {
  owner: string;
  name: string;
  fullName: string;
  htmlUrl: string;
  description?: string;
  defaultBranch?: string;
  commitSha?: string;
  primaryLanguage?: string;
  languages?: string[];
  stars?: number;
  visibility?: 'public' | 'private';
}

export async function saveDiscoveredRepository(
  uid: string,
  input: SaveDiscoveredRepositoryInput
): Promise<{ id: string; created: boolean }> {
  const normalizedFull = clip(input.fullName, 240);
  const existingList = await listRepositories(uid);
  const existing =
    existingList.find((r) => r.fullName.toLowerCase() === normalizedFull.toLowerCase()) ?? null;
  if (existing) {
    await updateRepository(existing.id, {
      description: input.description ?? existing.description,
      defaultBranch: input.defaultBranch || existing.defaultBranch || 'main',
      primaryLanguage: input.primaryLanguage ?? existing.primaryLanguage,
      languages:
        input.languages && input.languages.length > 0 ? input.languages : existing.languages,
      stars: typeof input.stars === 'number' ? input.stars : existing.stars,
    });
    return { id: existing.id, created: false };
  }

  const id = await createRepository(uid, {
    owner: input.owner,
    name: input.name,
    fullName: normalizedFull,
    htmlUrl: input.htmlUrl,
    description: input.description || '',
    defaultBranch: input.defaultBranch || 'main',
    commitSha: input.commitSha || 'HEAD',
    primaryLanguage: input.primaryLanguage || '',
    languages: input.languages || (input.primaryLanguage ? [input.primaryLanguage] : []),
    stars: typeof input.stars === 'number' ? input.stars : 0,
    visibility: input.visibility === 'private' ? 'private' : 'public',
    fileCount: 0,
    lastScanAt: '',
  });
  return { id, created: true };
}

export async function deleteRepository(repoId: string) {
  try {
    await deleteDoc(doc(db, 'repositories', repoId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `repositories/${repoId}`);
  }
}

export async function deleteRepositoryCascade(uid: string, repoId: string): Promise<void> {
  try {
    const childCollections = ['contributions', 'repairs', 'findings', 'scans'] as const;
    const refsToDelete: DocumentReference[] = [];
    for (const colName of childCollections) {
      const q = query(
        collection(db, colName),
        where('ownerId', '==', uid),
        where('repoId', '==', repoId),
        limit(500)
      );
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        refsToDelete.push(doc(db, colName, d.id));
      }
    }
    refsToDelete.push(doc(db, 'repositories', repoId));
    await commitDeleteRefs(refsToDelete);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `repositories/${repoId}`);
  }
}

// Scans
export async function listScans(uid: string, repoId?: string): Promise<ScanRecord[]> {
  try {
    const q = repoId
      ? query(collection(db, 'scans'), where('ownerId', '==', uid), where('repoId', '==', repoId), limit(50))
      : query(collection(db, 'scans'), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    return sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as ScanRecord)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'scans');
  }
}

export async function createScan(
  uid: string,
  input: Omit<ScanRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  try {
    const ref = await addDoc(collection(db, 'scans'), {
      ownerId: uid,
      repoId: input.repoId,
      repoFullName: clip(input.repoFullName, 240),
      branch: clip(input.branch, 120),
      commitSha: clip(input.commitSha, 64),
      status: input.status,
      filesAnalyzed: Math.max(0, Math.round(input.filesAnalyzed)),
      totalFiles: Math.max(0, Math.round(input.totalFiles)),
      findingsCount: Math.max(0, Math.round(input.findingsCount)),
      dependenciesChecked: Math.max(0, Math.round(input.dependenciesChecked || 0)),
      detectedTech: cleanArray(input.detectedTech, 24, 80),
      unsupportedComponents: cleanArray(input.unsupportedComponents, 24, 160),
      scannerSummary: clip(input.scannerSummary, 1200),
      logs: cleanArray(input.logs, 50, 300),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'scans');
  }
}

export async function updateScan(
  scanId: string,
  updates: Partial<Omit<ScanRecord, 'id' | 'ownerId' | 'repoId' | 'repoFullName' | 'branch' | 'commitSha' | 'createdAt' | 'updatedAt'>>
) {
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.status !== undefined) payload.status = updates.status;
    if (updates.filesAnalyzed !== undefined) payload.filesAnalyzed = Math.max(0, Math.round(updates.filesAnalyzed));
    if (updates.totalFiles !== undefined) payload.totalFiles = Math.max(0, Math.round(updates.totalFiles));
    if (updates.findingsCount !== undefined) payload.findingsCount = Math.max(0, Math.round(updates.findingsCount));
    if (updates.dependenciesChecked !== undefined) payload.dependenciesChecked = Math.max(0, Math.round(updates.dependenciesChecked));
    if (updates.detectedTech !== undefined) payload.detectedTech = cleanArray(updates.detectedTech, 24, 80);
    if (updates.unsupportedComponents !== undefined) payload.unsupportedComponents = cleanArray(updates.unsupportedComponents, 24, 160);
    if (updates.scannerSummary !== undefined) payload.scannerSummary = clip(updates.scannerSummary, 1200);
    if (updates.logs !== undefined) payload.logs = cleanArray(updates.logs, 50, 300);
    await updateDoc(doc(db, 'scans', scanId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `scans/${scanId}`);
  }
}

// Findings
export async function listFindings(uid: string, repoId?: string): Promise<FindingRecord[]> {
  try {
    const q = repoId
      ? query(collection(db, 'findings'), where('ownerId', '==', uid), where('repoId', '==', repoId), limit(150))
      : query(collection(db, 'findings'), where('ownerId', '==', uid), limit(200));
    const snap = await getDocs(q);
    return sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as FindingRecord)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'findings');
  }
}

export async function getFinding(findingId: string): Promise<FindingRecord | null> {
  try {
    const snap = await getDoc(doc(db, 'findings', findingId));
    return snap.exists() ? ({ id: snap.id, ...snap.data() } as FindingRecord) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `findings/${findingId}`);
  }
}

export async function createFinding(
  uid: string,
  input: Omit<FindingRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  try {
    const ref = await addDoc(collection(db, 'findings'), {
      ownerId: uid,
      repoId: input.repoId,
      repoFullName: clip(input.repoFullName, 240),
      scanId: input.scanId,
      commitSha: clip(input.commitSha, 64),
      title: clip(input.title, 200),
      category: normalizeCategory(input.category),
      severity: normalizeSeverity(input.severity),
      confidence: Math.min(1, Math.max(0, Number(input.confidence) || 0.5)),
      status: input.status,
      filePath: clip(input.filePath, 400),
      lineStart: Math.max(0, Math.round(input.lineStart || 0)),
      lineEnd: Math.max(0, Math.round(input.lineEnd || 0)),
      description: clip(input.description, 2000),
      codeSnippet: clip(input.codeSnippet, 3000),
      rootCause: clip(input.rootCause, 3000),
      evidence: clip(input.evidence, 2000),
      reproductionSteps: clip(input.reproductionSteps, 2000),
      potentialImpact: clip(input.potentialImpact, 1500),
      suggestedFix: clip(input.suggestedFix, 3000),
      scanner: clip(input.scanner || 'drcode-scanner', 80),
      ruleId: clip(input.ruleId, 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'findings');
  }
}

export async function updateFinding(
  findingId: string,
  updates: Partial<Pick<FindingRecord, 'status' | 'confidence' | 'rootCause' | 'evidence' | 'reproductionSteps' | 'potentialImpact' | 'suggestedFix'>>
) {
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.status !== undefined) payload.status = updates.status;
    if (updates.confidence !== undefined) payload.confidence = Math.min(1, Math.max(0, Number(updates.confidence)));
    if (updates.rootCause !== undefined) payload.rootCause = clip(updates.rootCause, 3000);
    if (updates.evidence !== undefined) payload.evidence = clip(updates.evidence, 2000);
    if (updates.reproductionSteps !== undefined) payload.reproductionSteps = clip(updates.reproductionSteps, 2000);
    if (updates.potentialImpact !== undefined) payload.potentialImpact = clip(updates.potentialImpact, 1500);
    if (updates.suggestedFix !== undefined) payload.suggestedFix = clip(updates.suggestedFix, 3000);
    await updateDoc(doc(db, 'findings', findingId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `findings/${findingId}`);
  }
}

export async function deleteFindingCascade(uid: string, findingId: string): Promise<void> {
  try {
    const refsToDelete: DocumentReference[] = [];
    for (const colName of ['repairs', 'contributions'] as const) {
      const q = query(
        collection(db, colName),
        where('ownerId', '==', uid),
        where('findingId', '==', findingId),
        limit(200)
      );
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        refsToDelete.push(doc(db, colName, d.id));
      }
    }
    refsToDelete.push(doc(db, 'findings', findingId));
    await commitDeleteRefs(refsToDelete);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `findings/${findingId}`);
  }
}

export async function saveScanSnapshotToFirestore(
  uid: string,
  input: {
    repoFullName: string;
    branch: string;
    commitSha: string;
    totalFiles: number;
    filesAnalyzed: number;
    dependenciesChecked: number;
    detectedTech: string[];
    unsupportedComponents?: string[];
    sections: SectionSummary[];
    scannerSummary: string;
    logs?: string[];
    findings: PersistableFindingInput[];
  }
): Promise<{ repoId: string; scanId: string; savedFindings: FindingRecord[] }> {
  try {
    const [owner, name] = input.repoFullName.split('/');
    const htmlUrl = `https://github.com/${input.repoFullName}`;
    const existingRepos = await listRepositories(uid);
    const matching = existingRepos.find(
      (r) => r.fullName.toLowerCase() === input.repoFullName.toLowerCase()
    );

    const nowIso = new Date().toISOString();
    let repoId = matching?.id || '';
    if (matching) {
      await updateRepository(matching.id, {
        defaultBranch: input.branch,
        commitSha: input.commitSha,
        primaryLanguage: input.detectedTech[0] || matching.primaryLanguage || '',
        languages: input.detectedTech.slice(0, 16),
        fileCount: input.totalFiles,
        lastScanAt: nowIso,
      });
    } else {
      repoId = await createRepository(uid, {
        owner: owner || 'unknown',
        name: name || input.repoFullName,
        fullName: input.repoFullName,
        htmlUrl,
        description: '',
        defaultBranch: input.branch,
        commitSha: input.commitSha,
        primaryLanguage: input.detectedTech[0] || '',
        languages: input.detectedTech.slice(0, 16),
        stars: 0,
        visibility: 'public',
        fileCount: input.totalFiles,
        lastScanAt: nowIso,
      });
    }

    const cappedFindings = input.findings.slice(0, 120);
    const scanId = await createScan(uid, {
      repoId,
      repoFullName: input.repoFullName,
      branch: input.branch,
      commitSha: input.commitSha,
      status: 'completed',
      filesAnalyzed: input.filesAnalyzed,
      totalFiles: input.totalFiles,
      findingsCount: cappedFindings.length,
      dependenciesChecked: input.dependenciesChecked,
      detectedTech: input.detectedTech,
      unsupportedComponents: input.unsupportedComponents || [],
      scannerSummary: input.scannerSummary,
      logs: encodeSectionLogs(input.sections, input.logs || []),
    });

    const oldFindings = await listFindings(uid, repoId);
    const removableFindings = oldFindings.filter((f) => f.status !== 'submitted');
    if (removableFindings.length > 0) {
      await commitDeleteRefs(removableFindings.map((f) => doc(db, 'findings', f.id)));
    }

    const savedFindings: FindingRecord[] = [];
    for (let i = 0; i < cappedFindings.length; i += 200) {
      const chunk = cappedFindings.slice(i, i + 200);
      const batch = writeBatch(db);
      for (const f of chunk) {
        const ref = doc(collection(db, 'findings'));
        const recordData = {
          ownerId: uid,
          repoId,
          repoFullName: clip(input.repoFullName, 240),
          scanId,
          commitSha: clip(input.commitSha, 64),
          title: clip(f.title, 200),
          category: normalizeCategory(f.category),
          severity: normalizeSeverity(f.severity),
          confidence: Math.min(1, Math.max(0, Number(f.confidence) || 0.8)),
          status: 'detected' as const,
          filePath: clip(f.filePath || '.', 400),
          lineStart: Math.max(0, Math.round(f.lineStart || 0)),
          lineEnd: Math.max(0, Math.round(f.lineEnd || 0)),
          description: clip(f.description || f.title, 2000),
          codeSnippet: clip(f.codeSnippet, 3000),
          rootCause: clip(f.rootCause, 3000),
          evidence: clip(f.evidence, 2000),
          reproductionSteps: clip(f.reproductionSteps, 2000),
          potentialImpact: clip(f.potentialImpact, 1500),
          suggestedFix: clip(f.suggestedFix, 3000),
          scanner: clip(f.scanner || 'drcode-strict-scanner', 80),
          ruleId: clip(f.ruleId, 120),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        batch.set(ref, recordData);
        savedFindings.push({
          ...recordData,
          id: ref.id,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
      await batch.commit();
    }

    return { repoId, scanId, savedFindings };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'repositories');
  }
}

// Repairs
export async function listRepairs(uid: string): Promise<RepairRecord[]> {
  try {
    const q = query(collection(db, 'repairs'), where('ownerId', '==', uid), limit(250));
    const snap = await getDocs(q);
    return sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as RepairRecord)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'repairs');
  }
}

export async function listRepairsForFinding(uid: string, findingId: string): Promise<RepairRecord[]> {
  try {
    const q = query(
      collection(db, 'repairs'),
      where('ownerId', '==', uid),
      where('findingId', '==', findingId),
      limit(20)
    );
    const snap = await getDocs(q);
    return sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as RepairRecord)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'repairs');
  }
}

export async function createRepair(
  uid: string,
  input: Omit<RepairRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  try {
    const ref = await addDoc(collection(db, 'repairs'), {
      ownerId: uid,
      repoId: input.repoId,
      repoFullName: clip(input.repoFullName, 240),
      findingId: input.findingId,
      findingTitle: clip(input.findingTitle, 200),
      filePath: clip(input.filePath, 400),
      baseCommitSha: clip(input.baseCommitSha, 64),
      originalContent: clip(input.originalContent, 60000),
      proposedContent: clip(input.proposedContent, 60000),
      unifiedDiff: clip(input.unifiedDiff, 40000),
      additions: Math.max(0, Math.round(input.additions)),
      deletions: Math.max(0, Math.round(input.deletions)),
      explanation: clip(input.explanation, 4000),
      riskAssessment: clip(input.riskAssessment, 2000),
      reviewerVerdict: input.reviewerVerdict,
      reviewerNotes: clip(input.reviewerNotes, 3000),
      modelUsed: clip(input.modelUsed, 80),
      payloadHash: clip(input.payloadHash, 128),
      status: input.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'repairs');
  }
}

export async function updateRepairStatus(repairId: string, status: RepairRecord['status']) {
  try {
    await updateDoc(doc(db, 'repairs', repairId), { status, updatedAt: serverTimestamp() });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `repairs/${repairId}`);
  }
}

export async function deleteRepairRecord(repairId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'repairs', repairId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `repairs/${repairId}`);
  }
}

// Contributions
export async function listContributions(uid: string): Promise<ContributionRecord[]> {
  try {
    const q = query(collection(db, 'contributions'), where('ownerId', '==', uid), limit(250));
    const snap = await getDocs(q);
    return sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as ContributionRecord)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'contributions');
  }
}

export async function listContributionsForFinding(uid: string, findingId: string): Promise<ContributionRecord[]> {
  try {
    const q = query(
      collection(db, 'contributions'),
      where('ownerId', '==', uid),
      where('findingId', '==', findingId),
      limit(20)
    );
    const snap = await getDocs(q);
    return sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as ContributionRecord)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'contributions');
  }
}

export async function createContribution(
  uid: string,
  input: Omit<ContributionRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  try {
    const ref = await addDoc(collection(db, 'contributions'), {
      ownerId: uid,
      repoId: input.repoId,
      repoFullName: clip(input.repoFullName, 240),
      findingId: clip(input.findingId, 128),
      repairId: clip(input.repairId, 128),
      contributionType: input.contributionType,
      title: clip(input.title, 240),
      body: clip(input.body, 15000),
      targetBranch: clip(input.targetBranch, 120),
      branchName: clip(input.branchName, 160),
      baseCommitSha: clip(input.baseCommitSha, 64),
      commitSha: clip(input.commitSha, 64),
      payloadHash: clip(input.payloadHash, 128),
      githubNumber: input.githubNumber ?? 0,
      githubUrl: clip(input.githubUrl, 400),
      status: input.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'contributions');
  }
}

export async function updateContribution(
  contributionId: string,
  updates: Partial<Pick<ContributionRecord, 'title' | 'body' | 'branchName' | 'commitSha' | 'payloadHash' | 'githubNumber' | 'githubUrl' | 'status'>>
) {
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.title !== undefined) payload.title = clip(updates.title, 240);
    if (updates.body !== undefined) payload.body = clip(updates.body, 15000);
    if (updates.branchName !== undefined) payload.branchName = clip(updates.branchName, 160);
    if (updates.commitSha !== undefined) payload.commitSha = clip(updates.commitSha, 64);
    if (updates.payloadHash !== undefined) payload.payloadHash = clip(updates.payloadHash, 128);
    if (updates.githubNumber !== undefined) payload.githubNumber = updates.githubNumber;
    if (updates.githubUrl !== undefined) payload.githubUrl = clip(updates.githubUrl, 400);
    if (updates.status !== undefined) payload.status = updates.status;
    await updateDoc(doc(db, 'contributions', contributionId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `contributions/${contributionId}`);
  }
}

export async function deleteContributionRecord(contributionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'contributions', contributionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `contributions/${contributionId}`);
  }
}

// AI Usage
export async function logAiUsage(
  uid: string,
  input: Omit<AiUsageRecord, 'id' | 'ownerId' | 'createdAt'>
) {
  try {
    await addDoc(collection(db, 'aiUsage'), {
      ownerId: uid,
      taskType: clip(input.taskType, 80),
      model: clip(input.model, 80),
      repoFullName: clip(input.repoFullName, 240),
      status: input.status,
      latencyMs: Math.max(0, Math.round(input.latencyMs)),
      summary: clip(input.summary, 400),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'aiUsage');
  }
}

export async function listAiUsage(uid: string): Promise<AiUsageRecord[]> {
  try {
    const q = query(collection(db, 'aiUsage'), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    return sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as AiUsageRecord)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'aiUsage');
  }
}

// Activity Events
export async function logActivity(
  uid: string,
  input: Omit<ActivityEvent, 'id' | 'ownerId' | 'createdAt'>
) {
  try {
    await addDoc(collection(db, 'activity'), {
      ownerId: uid,
      action: clip(input.action, 80),
      resourceType: clip(input.resourceType, 80),
      resourceId: clip(input.resourceId, 128),
      summary: clip(input.summary, 400),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'activity');
  }
}

export async function listActivity(uid: string): Promise<ActivityEvent[]> {
  try {
    const q = query(collection(db, 'activity'), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    return sortByCreatedDesc(snap.docs.map((d) => ({ id: d.id, ...d.data() } as ActivityEvent)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'activity');
  }
}

// Model Preferences
export async function getModelPreferences(uid: string): Promise<ModelPreferenceRecord | null> {
  try {
    const snap = await getDoc(doc(db, 'modelPreferences', uid));
    return snap.exists() ? ({ id: snap.id, ...snap.data() } as ModelPreferenceRecord) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `modelPreferences/${uid}`);
  }
}

export async function saveModelPreferences(
  uid: string,
  prefs: Pick<ModelPreferenceRecord, 'reasoningModel' | 'codingModel' | 'securityModel' | 'reviewModel' | 'documentationModel'>
) {
  try {
    const ref = doc(db, 'modelPreferences', uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        reasoningModel: clip(prefs.reasoningModel, 80),
        codingModel: clip(prefs.codingModel, 80),
        securityModel: clip(prefs.securityModel, 80),
        reviewModel: clip(prefs.reviewModel, 80),
        documentationModel: clip(prefs.documentationModel, 80),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        reasoningModel: clip(prefs.reasoningModel, 80),
        codingModel: clip(prefs.codingModel, 80),
        securityModel: clip(prefs.securityModel, 80),
        reviewModel: clip(prefs.reviewModel, 80),
        documentationModel: clip(prefs.documentationModel, 80),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `modelPreferences/${uid}`);
  }
}

export async function deleteAllUserCollectionDocs(uid: string, collectionName: string) {
  try {
    let totalDeleted = 0;
    for (let round = 0; round < 20; round++) {
      const q = query(collection(db, collectionName), where('ownerId', '==', uid), limit(200));
      const snap = await getDocs(q);
      if (snap.empty) break;
      await commitDeleteRefs(snap.docs.map((d) => doc(db, collectionName, d.id)));
      totalDeleted += snap.size;
      if (snap.size < 200) break;
    }
    return totalDeleted;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, collectionName);
  }
}
