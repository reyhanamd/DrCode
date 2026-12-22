export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low' | 'informational';

export type FindingCategory =
  | 'security'
  | 'bug'
  | 'dependency'
  | 'frontend'
  | 'backend'
  | 'api'
  | 'database'
  | 'performance'
  | 'documentation'
  | 'testing'
  | 'config';

export type FindingStatus =
  | 'detected'
  | 'needs_verification'
  | 'verified'
  | 'false_positive'
  | 'duplicate'
  | 'fix_generated'
  | 'approved'
  | 'rejected'
  | 'submitted'
  | 'resolved';

export type ScanStatus = 'running' | 'completed' | 'failed' | 'cancelled';
export type RepairStatus = 'draft' | 'approved' | 'rejected' | 'submitted';
export type ReviewerVerdict = 'approved' | 'caution' | 'reject' | 'pending';
export type ContributionType = 'issue' | 'pull_request';
export type ContributionStatus = 'prepared' | 'approved' | 'submitted' | 'rejected' | 'failed';

export interface UserProfile {
  id: string;
  ownerId: string;
  email: string;
  displayName: string;
  photoURL?: string;
  defaultBranch?: string;
  maxFilesPerScan?: number;
  enableOsvScan?: boolean;
  enableDocCheck?: boolean;
  githubVaultToken?: string;
  githubTokenHint?: string;
  githubLogin?: string;
  githubMethod?: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface RepositoryRecord {
  id: string;
  ownerId: string;
  owner: string;
  name: string;
  fullName: string;
  htmlUrl: string;
  description?: string;
  defaultBranch: string;
  commitSha: string;
  primaryLanguage?: string;
  languages?: string[];
  stars?: number;
  visibility: 'public' | 'private';
  fileCount: number;
  lastScanAt?: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface ScanRecord {
  id: string;
  ownerId: string;
  repoId: string;
  repoFullName: string;
  branch: string;
  commitSha: string;
  status: ScanStatus;
  filesAnalyzed: number;
  totalFiles: number;
  findingsCount: number;
  dependenciesChecked?: number;
  detectedTech?: string[];
  unsupportedComponents?: string[];
  scannerSummary?: string;
  logs?: string[];
  createdAt: unknown;
  updatedAt: unknown;
}

export interface FindingRecord {
  id: string;
  ownerId: string;
  repoId: string;
  repoFullName: string;
  scanId: string;
  commitSha: string;
  title: string;
  category: FindingCategory;
  severity: FindingSeverity;
  confidence: number;
  status: FindingStatus;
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
  scanner: string;
  ruleId?: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface RepairRecord {
  id: string;
  ownerId: string;
  repoId: string;
  repoFullName: string;
  findingId: string;
  findingTitle: string;
  filePath: string;
  baseCommitSha: string;
  originalContent?: string;
  proposedContent?: string;
  unifiedDiff: string;
  additions: number;
  deletions: number;
  explanation: string;
  riskAssessment?: string;
  reviewerVerdict: ReviewerVerdict;
  reviewerNotes?: string;
  modelUsed: string;
  payloadHash: string;
  status: RepairStatus;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface ContributionRecord {
  id: string;
  ownerId: string;
  repoId: string;
  repoFullName: string;
  findingId?: string;
  repairId?: string;
  contributionType: ContributionType;
  title: string;
  body: string;
  targetBranch: string;
  branchName?: string;
  baseCommitSha: string;
  commitSha?: string;
  payloadHash: string;
  githubNumber?: number;
  githubUrl?: string;
  status: ContributionStatus;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface AiUsageRecord {
  id: string;
  ownerId: string;
  taskType: string;
  model: string;
  repoFullName?: string;
  status: 'completed' | 'failed';
  latencyMs: number;
  summary?: string;
  createdAt: unknown;
}

export interface ActivityEvent {
  id: string;
  ownerId: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  summary: string;
  createdAt: unknown;
}

export interface ModelPreferenceRecord {
  id: string;
  ownerId: string;
  reasoningModel: string;
  codingModel: string;
  securityModel: string;
  reviewModel: string;
  documentationModel: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface RepoTreeItem {
  path: string;
  type: 'blob' | 'tree';
  size?: number;
  sha?: string;
}

export interface GitHubUserInfo {
  login: string;
  name: string | null;
  avatarUrl: string;
  htmlUrl: string;
  publicRepos: number;
  scopes: string[];
}
