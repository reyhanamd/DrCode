# DrCode Technical Architecture

This document explains how **DrCode** ingests GitHub repositories, isolates untrusted repository code, verifies automated and manual repairs to **100/100 confidence**, and publishes approval-gated Pull Requests.

---

## 1. High-Level System Overview

```
┌─────────────────────────────────────────────────────────────────────────┐
│                           Next.js 15 Client UI                          │
│  Overview (/) · Repositories (/repositories) · Fix & Push (/fix/[id])  │
│  Preview (/preview) · Pull Requests (/contributions) · Settings        │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ HTTPS + Firebase Auth + HttpOnly Vault
┌───────────────────────────────▼─────────────────────────────────────────┐
│                       Trusted Server Control Plane                      │
│                                                                         │
│  /api/scan/run ──► Archive / GitHub API ──► AST + TS + OSV.dev Audit    │
│  /api/ai/repair ─► Context Loader ──► Patch + Self-Heal ──► 6-Gate Check│
│  /api/ai/validate ► Deterministic Validator + Maintainer Safety Review  │
│  /api/github/contribute ──► SHA-256 Approval Check ──► Fork/Branch/PR   │
└───────────────┬───────────────────────────────────────┬─────────────────┘
                │                                       │
┌───────────────▼────────────────┐     ┌────────────────▼─────────────────┐
│     Firebase Cloud Firestore   │     │      GitHub & OSV.dev APIs       │
│ Owner-scoped /users/{uid}/...  │     │ Smart HTTP · REST · Checks API   │
└────────────────────────────────┘     └──────────────────────────────────┘
```

---

## 2. Repository Ingestion & Strict Scanning (`/api/scan/run`)

When a user submits a GitHub URL and optional branch:

1. **URL & Branch Validation:** `parseGitHubUrl()` and `isSafeBranchName()` reject malformed URLs, non-GitHub hosts, and unsafe git ref patterns.
2. **Archive-First Ingestion (`lib/github-public-archive.ts`):** Resolves branch HEAD via Git Smart HTTP and downloads the repository tarball in memory (or authenticated REST fallback when OAuth/PAT is attached).
3. **Multi-Layer Analysis Pipeline:**
   - **Sectioned File Selection:** Distributes scan budget across all active directories (`app/`, `src/`, `lib/`, `components/`, config, CI/CD).
   - **AST Syntax & Scope Validation (`lib/code-validator.ts`):** Runs TypeScript compiler AST parsing, checks undeclared identifiers, detects duplicate declarations, validates JSON/HTML/CSS/Python syntax, and checks Next.js App Router directives (`"use client"`, `"use server"`, forbidden server imports in client components, SSR browser globals).
   - **Cross-Repository Import & Export Resolution:** Reads `tsconfig.json` path aliases and checks every relative/alias import and named export against the full repository tree.
   - **Whole-Repo TypeScript Compiler Check (`scanRepoBuildErrors`):** Runs in-memory TypeScript diagnostics across project files.
   - **Hygiene & Dependency Advisory Audit:** Runs `scanRepoHygiene()` (detecting missing `README.md`, `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`, `.env.example`, etc.) and queries **OSV.dev** (`/v1/querybatch`) for known dependency vulnerabilities.
4. **Secret Redaction & Deduplication:** `redactSecrets()` scrubs credential patterns before `deduplicateFindings()` stores prioritized findings under the user's Firestore workspace.

---

## 3. Repair, Self-Healing & 6-Gate 100/100 Confidence Loop

The repair (`/api/ai/repair`) and validation (`/api/ai/validate`) routes enforce a strict fail-closed pipeline:

| Gate | Max Points | Evaluated By | Pass Criteria |
| :--- | :---: | :--- | :--- |
| **Syntax & AST compilation** | 20 | `validateFileSyntax()` | Zero syntax errors, balanced blocks, valid JSON/TS/JSX |
| **Variable scope & references** | 20 | `findUndeclaredIdentifiers()` | Zero newly introduced undeclared identifiers |
| **Repo imports & packages** | 15 | `resolveRepoImportPath()` + `package.json` | All local/alias imports and npm packages resolve cleanly |
| **Caller & export contracts** | 15 | Cross-file export & caller scan | Preserved exports; no broken call sites |
| **Root issue, build & deployment** | 15 | `deploymentReady` + `originalIssueResolved` | Issue fixed; zero Next.js directive, SSR, ESM/CJS, or security regressions |
| **Maintainer review & production safety** | 15 | `runMaintainerReview()` | Fail-closed independent review returns `verdict="approved"` and `buildReadiness="ready"` with zero blocking issues |

- **Documentation & License Mode:** For `README.md`, `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, and `.env.example`, `repo-context-server.ts` fetches live repository structure, scripts, endpoints, and GitHub owner metadata so generated documentation and SPDX licenses contain zero placeholders.
- **Self-Healing Loop:** If syntax, contract, or maintainer review gates raise blocking items, `/api/ai/repair` runs targeted remediation passes within bounded syntax/review budgets before recomputing final confidence.

---

## 4. Approval-Gated PR Publishing & Duplicate Guard

1. **Client Pre-Flight:** `FixAndPushPanel` computes unified diffs (`computeUnifiedDiff`), runs **Verify Against Repo**, and hashes the contribution payload with SHA-256 (`computeContributionHash`).
2. **Duplicate PR Lock (`buildPrSubmissionSignature`):** Normalizes `[filePath, proposedContent, title, body]` against both current-session submissions and persisted Firestore history (`pastContributions` joined with `pastRepairs`). While unchanged, the action button remains emerald green (`Pull Request Sent`) and disabled. Editing the code, title, or description immediately unlocks **Push Updated Pull Request**.
3. **Server Verification (`/api/github/contribute`):** Recomputes the SHA-256 payload hash server-side, verifies explicit `approved: true`, checks duplicate issues when opening issues, forks the upstream repository automatically when direct push permissions are absent, creates branch & commit, opens the PR, and links live GitHub check runs (`/api/github/pr-checks`).

---

## 5. Firestore Data Model & Security Rules

Defined in `firebase-blueprint.json`, `firestore.rules`, and `security_spec.md`:

- `/users/{userId}` — Profile metadata & encrypted GitHub token vault
- `/users/{userId}/preferences/{prefId}` — Scan & automation preferences
- `/users/{userId}/repositories/{repoId}` — Audited repositories
- `/users/{userId}/findings/{findingId}` — Detected issues & status (`open` / `fixed` / `pushed`)
- `/users/{userId}/fix_history/{historyId}` — Chronological fix, repair, and PR submission log

All collections enforce `request.auth.uid == userId`, verified Google email (`email_verified == true`), strict field schemas, immutable `ownerId`/`createdAt`, and server `request.time` validation.
