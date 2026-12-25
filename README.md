# DrCode — Autonomous Code Audit, Self-Healing Repair & Automated Pull Requests

**DrCode** (`drcode`) is a full-stack Next.js 15 & TypeScript security, code-quality, and open-source contribution platform. Paste any GitHub repository URL or pick one from live Trending and Contribute feeds to run a strict repository-wide static, AST, TypeScript compiler, and dependency vulnerability audit, generate verified fixes targeting **100/100 confidence** across build and maintainer safety gates, and push clean Pull Requests directly to GitHub.

- **Live Web App:** [https://drcode03.vercel.app](https://drcode03.vercel.app)
- **License:** [MIT License](LICENSE)
- **Maintainer:** **reyhanamd** ([lnx.rehan97@gmail.com](mailto:lnx.rehan97@gmail.com))

---

## Table of Contents

- [Visual Walkthrough & Screenshots](#visual-walkthrough--screenshots)
- [Core Capabilities](#core-capabilities)
- [End-to-End Engineering Workflow](#end-to-end-engineering-workflow)
- [Application Routes & API Reference](#application-routes--api-reference)
- [Tech Stack & Project Structure](#tech-stack--project-structure)
- [Local Setup & Environment Configuration](#local-setup--environment-configuration)
- [Verification, Testing & Build Checks](#verification-testing--build-checks)
- [Security & Data Isolation](#security--data-isolation)
- [Contributing & Open-Source Governance](#contributing--open-source-governance)
- [License & Attribution](#license--attribution)

---

## Visual Walkthrough & Screenshots

Every screenshot below is captured directly from a running DrCode instance (`1440x900`).

### 1. Workspace Entry & Navigation Shell (`/`)
Authenticated workspace overview protected by Firebase Google Sign-In, with sidebar navigation across Overview, Repositories, Findings, Repairs, Live Preview, Pull Requests, Activity, Integrations, and Settings.

![DrCode Workspace Overview and Sign-In](docs/screenshots/01-overview-home.png)

### 2. Live Trending & Top Open-Source Repository Discovery (`/repositories`)
Browse live GitHub trending repositories with real-time topic chips, language filtering, keyword search, star/fork/issue telemetry, and one-click **Copy link**, **Save Repo**, **Browse**, and **Scan & Fix** actions.

![DrCode Trending Repositories Discovery](docs/screenshots/02-repositories-trending.png)

### 3. Open-Source Contribution Queue (`/repositories?tab=contribute`)
Dedicated **Contribute** feed highlighting open-source repositories actively welcoming contributions, complete with license badges, open issue counts, and direct links to scan and contribute fixes.

![DrCode Open-Source Contribute Feed](docs/screenshots/03-repositories-contribute.png)

### 4. Code Editor, Live Unified Diff & Guided Remediation (`/fix/[findingId]`)
Inspect the detected issue, switch cleanly between full-file editing (**Edit Manually**) and color-coded line diffs (**View Diff**), supply custom instructions, or invoke automated repair and PR drafting.

![DrCode Fix and Live Diff View](docs/screenshots/04-fix-diff-view.png)

### 5. 100/100 Confidence Scoring & 6-Gate Maintainer Safety Verification (`/fix/[findingId]`)
Before committing or pushing, **Verify Against Repo** checks syntax & AST compilation (`20/20`), variable scope & references (`20/20`), repository imports & packages (`15/15`), caller & export contracts (`15/15`), root issue, build & deployment rules (`15/15`), and fail-closed maintainer review & production safety (`15/15`), outputting actionable verification commands.

![DrCode 100/100 Verification Breakdown](docs/screenshots/05-fix-verified-100.png)

### 6. One-Tap Pull Request Publishing & Duplicate PR Lock (`/fix/[findingId]`)
Clicking **Push & Open Pull Request** verifies contracts, auto-writes any missing Markdown PR summary, forks when required, creates the branch and commit, opens the PR, logs history, and switches the button to an emerald **Pull Request Sent** state—preventing accidental duplicate PRs until the code, title, or description is changed.

![DrCode Pull Request Shipped and Duplicate PR Lock](docs/screenshots/06-pr-sent-locked.png)

---

## Core Capabilities

1. **Strict Full-Repository Static, AST & Compiler Auditing**
   - Ingests public repositories directly via Git Smart HTTP / GitHub REST APIs (or private repositories via authenticated OAuth / Personal Access Token).
   - Performs full-file pattern inspection, AST syntax validation, undeclared identifier analysis, relative/alias import & named-export verification (`tsconfig.json` aware), cross-file TypeScript build checks (`tsc`), Next.js App Router runtime rules (`"use client"` / `"use server"` / SSR browser globals), test discovery, API/DB surface extraction, and live **OSV.dev** dependency vulnerability checks.
   - Identifies missing or incomplete project documentation and licenses (`README.md`, `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`, `.env.example`) and generates owner-grounded, placeholder-free replacements.

2. **Self-Healing Patch Engine & 6-Gate Confidence Pipeline**
   - Repairs defects across the target file while checking caller signatures, export compatibility, module format (ESM vs. CommonJS), and production safety.
   - Enforces a deterministic + independent maintainer review loop (`lib/repair-confidence.ts`, `lib/code-validator.ts`, `lib/maintainer-review-server.ts`) so **100/100** is awarded only when every deterministic gate and independent maintainer review pass cleanly.

3. **Approval-Gated GitHub Contribution & Duplicate PR Guard**
   - Computes a normalized SHA-256 `payloadHash` (`lib/diff.ts`) for every patch + PR submission and enforces explicit user approval on `/api/github/contribute`.
   - Tracks submitted `(filePath, proposedContent, title, body)` signatures (`buildPrSubmissionSignature` in `lib/github-contribute.ts`) across both active sessions and persisted Firestore history, locking the **Pull Request Sent** button until the contributor modifies the code, title, or description.

4. **Sandboxed Static HTML Preview & File Explorer**
   - Inspect repository trees, read source files across branches/commits, explain code inline, and preview static HTML repositories inside a sandboxed `<iframe>` (`/preview`), while cleanly reporting unsupported status for full server runtimes.

---

## End-to-End Engineering Workflow

```
CONNECT  →  ANALYZE  →  DISCOVER  →  INVESTIGATE  →  REPAIR  →  TEST  →  PREVIEW  →  REVIEW  →  APPROVE  →  CONTRIBUTE
```

1. **Connect & Discover:** Sign in with Google, connect GitHub (OAuth or encrypted PAT vault), and either paste a repository URL or pick one from `/repositories`.
2. **Analyze & Discover Findings:** `/api/scan/run` inventories files across repository sections, checks AST/TS/import contracts and OSV.dev advisories, and stores evidence-backed findings in owner-scoped Firestore collections.
3. **Investigate, Repair & Verify:** `/fix/[findingId]` loads live file source, computes diffs, runs automated repairs (`/api/ai/repair`) or manual edits, and validates changes (`/api/ai/validate`) against the entire repository until all 6 confidence gates reach `100/100`.
4. **Approve & Contribute:** Review the diff and PR summary, click **Push & Open Pull Request** (`/api/github/contribute`), monitor live GitHub check runs (`/api/github/pr-checks`), and view permanent records in `/contributions` and `/activity`.

---

## Application Routes & API Reference

### Frontend Pages (`app/`)

| Route | Purpose |
| :--- | :--- |
| `/` & `/dashboard` | Main DrCode overview, repository scanner form, section coverage, and active findings table |
| `/repositories` & `/repositories/[id]` | Live Trending / Top / Contribute GitHub explorer and saved repository audit views |
| `/findings` & `/findings/[id]` | Filterable security & code-quality findings inventory and detailed evidence pages |
| `/fix/[findingId]` | Interactive code editor, unified diff viewer, 100/100 repo verification, and one-tap PR publisher (`/fix/test-finding?demo=1` supports interactive demo preview) |
| `/repairs` | History of generated patches, risk assessments, and confidence verdicts |
| `/contributions` | Submitted Pull Requests & Issues tracker with live GitHub status sync |
| `/preview` | Repository tree explorer, file explainer, and sandboxed static HTML preview |
| `/activity` | Chronological workspace audit trail |
| `/integrations` | GitHub OAuth account connection status and callback configuration |
| `/settings` | Encrypted GitHub PAT vault, scan depth, OSV/doc preferences, and workspace data management |
| `/workspace` | Workspace profile summary and saved engineering state |
| `/models` | Automated verification & repair pipeline status and recent task log |
| `/docs` | In-app technical architecture and capability status overview |

### Server API Routes (`app/api/`)

| Group | Endpoints |
| :--- | :--- |
| **Repository Scan** | `POST /api/scan/run` |
| **Automated Repair & Verification** | `POST /api/ai/repair`, `POST /api/ai/validate`, `POST /api/ai/investigate`, `POST /api/ai/explain`, `POST /api/ai/pr-write`, `POST /api/ai/assistant`, `POST /api/ai/chat` |
| **GitHub Integration & PRs** | `GET /api/github/trending`, `GET /api/github/repo`, `GET /api/github/tree`, `GET /api/github/file`, `GET /api/github/issues`, `GET /api/github/pulls`, `GET /api/github/pr-checks`, `GET /api/github/user`, `POST /api/github/contribute` |
| **Auth & Credentials** | `GET /api/auth/url`, `GET /api/auth/callback`, `GET /api/auth/status`, `POST /api/auth/logout`, `GET / POST / DELETE /api/settings/credentials` |
| **Pipeline Status** | `GET /api/models/status` |

---

## Tech Stack & Project Structure

- **Framework:** Next.js 15 (`^15.3.1`, App Router), React 19 (`^19.1.0`), TypeScript (`^5.8.3`)
- **Styling & Motion:** Tailwind CSS v4 (`@tailwindcss/postcss`), `tw-animate-css`, `motion`, `lucide-react`, `react-markdown`
- **Validation & Analysis:** `zod`, `diff`, `typescript` compiler API (server-externalized in `next.config.ts`), **OSV.dev** batch vulnerability API
- **Auth & Persistence:** Firebase Authentication (Google Sign-In) & Cloud Firestore (`firebase-blueprint.json`, `firestore.rules`)

```
.
├── app/                      # Next.js App Router pages and /api/* server routes
├── components/
│   ├── common/               # Code blocks, diff viewer, delete confirmation modals, PR celebration
│   ├── dashboard/            # Home overview and repository scan controller
│   ├── github/               # GitHub OAuth trigger & FixAndPushPanel workspace
│   ├── providers/            # Firebase + GitHub context provider
│   └── shell/                # Responsive WorkspaceShell navigation layout
├── docs/
│   ├── ARCHITECTURE.md       # System architecture, confidence scoring & trust boundaries
│   └── screenshots/          # Live rendered UI screenshots (01–06)
├── lib/
│   ├── code-validator.ts     # AST syntax, scope, cross-repo import/export & TS build validator
│   ├── diff.ts               # Unified diff computation & SHA-256 contribution payload hashing
│   ├── firestore-data.ts     # Owner-scoped Firestore CRUD helpers
│   ├── github-api-server.ts  # Server-side GitHub REST & GraphQL/file helpers
│   ├── github-contribute.ts  # Branch sanitization, fork target resolution & duplicate PR signatures
│   ├── github-parse.ts       # URL parsing, path safety, secret redaction & stack detection
│   ├── github-public-archive.ts # Smart HTTP refs & repo tarball ingestion
│   ├── github-trending.ts    # GitHub discovery query builder & normalization
│   ├── maintainer-review-server.ts # Automated maintainer safety review evaluator
│   ├── oauth.ts              # Signed CSRF state & credential vault helpers
│   ├── repair-confidence.ts  # 100/100 6-gate scoring engine & merge instructions
│   ├── repo-context-server.ts # Callers, env vars, scripts, and GitHub owner profile loader
│   ├── scanner.ts            # Pattern scanner, hygiene checks, API/DB/symbol extraction
│   ├── core.test.ts          # Unit tests for validator, scanner, confidence, diff & PR logic
│   └── oauth.test.ts         # Unit tests for OAuth state, URLs & credential encryption
├── .github/                  # Issue & Pull Request templates
├── CONTRIBUTING.md           # Contributor setup, style guide & PR checklist
├── CODE_OF_CONDUCT.md        # Contributor Covenant v2.1
├── SECURITY.md               # Security boundaries & vulnerability reporting policy
├── LICENSE                   # MIT License
├── firestore.rules           # Strict owner-isolated Firestore security rules
├── firebase-blueprint.json   # Firestore schema blueprint
└── security_spec.md          # Data invariants & adversarial payload specification
```

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for deeper technical architecture notes.

---

## Local Setup & Environment Configuration

### Prerequisites

- **Node.js** 20+ and **npm**
- A Firebase project configured in `firebase-applet-config.json` with Google Authentication and Cloud Firestore enabled
- GitHub OAuth app credentials (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`) or a Personal Access Token for private repos / pushing PRs
- Server automation credentials configured via `.env` (see `.env.example`)

### Installation

```bash
# 1. Clone your fork or repository
git clone <your-repository-url>
cd drcode

# 2. Install dependencies
npm install

# 3. Configure environment variables (never commit .env files)
cp .env.example .env.local
```

Key environment variables in `.env.example`:

| Variable | Description |
| :--- | :--- |
| `APP_URL` | Canonical application base URL (e.g. `https://drcode03.vercel.app` or `http://localhost:3000`) |
| `GITHUB_CLIENT_ID` | GitHub OAuth application Client ID |
| `GITHUB_CLIENT_SECRET` | GitHub OAuth application Client Secret (server-only) |
| `GITHUB_TOKEN` | Optional fallback server-side GitHub token for higher API rate limits |
| `SESSION_SECRET` | High-entropy secret used for cookie/vault encryption and signed CSRF state |

See `.env.example` for optional server-side automation credentials.

```bash
# 4. Start the development server on port 3000
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser. For an interactive UI demo without GitHub/Firebase sign-in, visit [http://localhost:3000/fix/test-finding?demo=1](http://localhost:3000/fix/test-finding?demo=1).

---

## Verification, Testing & Build Checks

Run the full verification suite before opening any Pull Request:

```bash
# Run core & OAuth unit tests (Node built-in test runner via tsx)
npx tsx --test lib/core.test.ts lib/oauth.test.ts

# Strict TypeScript type checking
./node_modules/.bin/tsc --noEmit

# Application & Firestore Security Rules linting
npm run lint
./node_modules/.bin/eslint firestore.rules

# Production Next.js build verification
npm run build
```

---

## Security & Data Isolation

DrCode enforces strict separation between its **Trusted Control Plane** and **Untrusted Execution Plane**:

- **Owner-Isolated Firestore (`firestore.rules` & `security_spec.md`):** Every document under `/users/{userId}` requires `request.auth.uid == userId` and `email_verified == true`, enforces strict field allowlists, size bounds, immutable `ownerId`/`createdAt`, and server timestamps.
- **Encrypted Token Handling:** GitHub OAuth tokens and PATs are encrypted with AES-GCM via `SESSION_SECRET`, stored in `HttpOnly` cookies and owner-scoped vaults, and never logged in plaintext.
- **Secret Redaction & Untrusted Code Fencing:** Repository snippets pass through `redactSecrets()` and `<UNTRUSTED_REPOSITORY_FILE>` fencing so fetched files are always treated strictly as data.
- **Approval-Gated GitHub Writes:** `/api/github/contribute` validates `approved === true` and verifies the SHA-256 `approvedPayloadHash` before touching GitHub branches or opening PRs.

---

## Contributing & Open-Source Governance

Contributions of all kinds—bug fixes, static scanner improvements, TypeScript/Next.js validator rules, tests, and documentation enhancements—are warmly welcomed!

- Read our [**Contributing Guide (`CONTRIBUTING.md`)**](CONTRIBUTING.md) before submitting a PR.
- Follow our [**Code of Conduct (`CODE_OF_CONDUCT.md`)**](CODE_OF_CONDUCT.md).
- Report security issues privately via [**Security Policy (`SECURITY.md`)**](SECURITY.md).
- Use the issue and PR templates in [`.github/`](.github/PULL_REQUEST_TEMPLATE.md).

---

## License & Attribution

Licensed under the [**MIT License**](LICENSE).

Copyright (c) 2026 **reyhanamd** ([lnx.rehan97@gmail.com](mailto:lnx.rehan97@gmail.com)) — Author & Maintainer of **DrCode**.
