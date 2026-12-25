# Contributing to DrCode

Thank you for helping improve **DrCode**! Every improvement to repository scanning, AST/TypeScript validation, UI accessibility, test coverage, and documentation makes open-source auditing safer and faster for everyone.

---

## Quick Start for Contributors

1. **Fork & Clone** the repository:
   ```bash
   git clone https://github.com/<your-username>/drcode.git
   cd drcode
   ```
2. **Install Dependencies:**
   ```bash
   npm install
   ```
3. **Set Up Local Environment:**
   ```bash
   cp .env.example .env.local
   ```
   Fill in your local `APP_URL=http://localhost:3000`, `SESSION_SECRET`, GitHub OAuth keys (optional if using PAT or `/fix/test-finding?demo=1`), and server credentials. **Never commit `.env`, `.env.local`, or secret keys.**
4. **Run the Dev Server (Port 3000):**
   ```bash
   npm run dev
   ```

---

## Project Conventions & Engineering Standards

To keep PR reviews fast and production builds green:

- **Framework & Language:** Next.js 15 App Router with strict TypeScript (`strict: true` in `tsconfig.json`). Avoid `any` unless strictly justified.
- **Server vs. Client Boundaries:**
  - Keep App Router pages and components as Server Components by default; add `'use client'` only where hooks, event handlers, or browser APIs are required.
  - All external GitHub write operations, token decryption, and automated repair calls must remain in server-side `app/api/*` routes. Never expose private environment variables via `NEXT_PUBLIC_*`.
- **Styling & Icons:**
  - Use Tailwind CSS v4 utility classes directly (no separate custom CSS stylesheets or inline `style` hacks when Tailwind applies).
  - Import icons exclusively from `lucide-react`—do not hand-author inline SVG icons.
  - Use `motion/react` for animations and `next/image` with `referrerPolicy="no-referrer"` for external images.
- **Validation & Security:**
  - Validate every API route request body with `zod`.
  - Wrap untrusted repository file contents with `fenceUntrustedCode()` and redact sensitive tokens with `redactSecrets()`.
  - Never expose raw upstream error dumps, internal service identifiers, or credentials in API responses or client UI.
  - Preserve all 6 deterministic & maintainer safety gates in `lib/repair-confidence.ts` and `lib/code-validator.ts`.
- **Firestore & Rules:**
  - If modifying any Firestore document structure, keep `firebase-blueprint.json`, `firestore.rules`, `security_spec.md`, and `lib/firestore-data.ts` synchronized.
  - Run the Firestore rules ESLint check (`./node_modules/.bin/eslint firestore.rules`) before committing rule edits.

---

## Verification Checklist (Required Before Opening a PR)

All Pull Requests must pass every check below with zero errors:

```bash
# 1. Unit tests (core scanner, AST validator, confidence scoring, diff/PR guard & OAuth)
npx tsx --test lib/core.test.ts lib/oauth.test.ts

# 2. Strict TypeScript check
./node_modules/.bin/tsc --noEmit

# 3. Code & Firestore Rules lint
npm run lint
./node_modules/.bin/eslint firestore.rules

# 4. Production build
npm run build
```

When changing UI flows or pages:
- Verify the live rendered page on `http://localhost:3000` with zero browser console errors or broken layouts.
- Check `/fix/test-finding?demo=1` to confirm diffing, **Verify Against Repo** (`100/100`), and duplicate PR button locking continue to work properly.

---

## Pull Request Process

1. **Create a focused branch** from `main` using a clear prefix:
   - `feat/...` for new scanner rules, validators, or UI capabilities
   - `fix/...` for bug fixes or security hardening
   - `docs/...` for documentation or screenshot updates
   - `test/...` for new unit or integration tests
2. **Add or update tests** in `lib/core.test.ts` or `lib/oauth.test.ts` for any logic change in `lib/`.
3. **Run the full verification checklist** above and paste the exact output summary in your PR description.
4. **Complete `.github/PULL_REQUEST_TEMPLATE.md`** clearly explaining:
   - Problem & root cause
   - Solution implemented
   - Verification commands & screenshot evidence (for UI changes)
5. **Avoid duplicate PRs:** If feedback requires changes, update your existing branch/PR (or update code/description clearly) rather than opening duplicate PRs with identical payloads.

---

## Where to Contribute

Great areas for new contributors:
- Additional language AST & security rules in `lib/scanner.ts` and `lib/code-validator.ts`
- Extended framework checks (App Router / Remix / Vite / Express production safety rules)
- Richer unit tests in `lib/core.test.ts`
- Accessibility and keyboard-navigation refinements across `components/`

Questions or proposals? Open a GitHub issue using our templates or reach out to **reyhanamd** at [lnx.rehan97@gmail.com](mailto:lnx.rehan97@gmail.com).
