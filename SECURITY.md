# Security Policy

## Supported Versions

Security updates and patches are actively applied to the current main branch of **DrCode**:

| Version | Supported |
| :--- | :--- |
| `0.1.x` (`main`) | Yes |
| Earlier snapshots | No |

---

## Reporting a Vulnerability

If you discover a security vulnerability in **DrCode**, **please do not disclose it publicly** in GitHub issues or pull requests until maintainers have had a chance to investigate and patch it.

Please report security issues privately via email to:
- **Maintainer:** **reyhanamd** — **[lnx.rehan97@gmail.com](mailto:lnx.rehan97@gmail.com)**
- **Subject Prefix:** `[SECURITY] DrCode: <short summary>`

Please include:
1. A clear description of the vulnerability and affected file paths or routes
2. Steps to reproduce or a minimal proof of concept
3. Potential impact (e.g., auth bypass, secret exposure, XSS, SSRF, Firestore rule bypass)
4. Any suggested remediation if known

We aim to acknowledge reports within **48 hours** and provide a remediation plan or status update as quickly as possible.

---

## Security Architecture & Built-In Protections

DrCode operates across two strict trust boundaries:

1. **Trusted Control Plane**
   - **Owner-Isolated Database (`firestore.rules` & `security_spec.md`):** Every `/users/{userId}` document and subcollection requires `request.auth.uid == userId` and `email_verified == true`, enforces strict key allowlists, bounds string lengths, rejects immutable field changes (`ownerId`, `createdAt`), and validates server timestamps (`request.time`).
   - **OAuth CSRF & Credential Vault (`lib/oauth.ts`, `/api/settings/credentials`):** GitHub OAuth uses signed single-use state nonces (`consumeOAuthStateWithMeta`). Access tokens and PATs are encrypted with AES-GCM backed by `SESSION_SECRET` and stored in `HttpOnly` cookies and owner-only vault records.
   - **Path & Branch Validation (`lib/github-parse.ts`, `lib/github-contribute.ts`):** Blocks path traversal (`..`, null bytes, invalid characters) and unsafe git branch refs before calling GitHub APIs.
   - **Approval-Gated Writes (`/api/github/contribute`):** Requires explicit `approved: true` and re-verifies the SHA-256 `approvedPayloadHash` server-side before creating forks, commits, or Pull Requests.

2. **Untrusted Execution Plane**
   - **Untrusted Code Fencing (`fenceUntrustedCode`) & Secret Redaction (`redactSecrets`):** Fetched source files, manifests, and unified diffs are always fenced inside `<UNTRUSTED_REPOSITORY_FILE>` tags and scrubbed for credential patterns before storage or UI rendering.
   - **Sandboxed Static HTML Preview (`/preview`):** Renders static HTML previews inside a restricted iframe sandbox and refuses arbitrary server execution without an isolated runner.
   - **Production Safety Gates (`lib/code-validator.ts`):** Scans proposed fixes to ensure patches never introduce `eval()`, `new Function()`, raw XSS (`dangerouslySetInnerHTML`), shell/SQL injection, exposed secrets, or broken Next.js server/client boundaries.
