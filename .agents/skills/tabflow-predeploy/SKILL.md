---
name: tabflow-predeploy
description: >-
  Run TabFlow's full pre-PR and pre-deploy verification suite (typecheck, ESLint
  with Firestore rules lint, unit tests, schema parity, and production build).
  Use before committing, opening a PR, or deploying TabFlow.
---

# TabFlow Pre-Deploy Verification

`next.config.ts` sets `eslint.ignoreDuringBuilds: true`, so `npm run build` alone skips ESLint (including `@firebase/eslint-plugin-security-rules` on `firestore.rules`) and unit tests. Run the complete verification checklist below.

## Steps

1. **Run the combined predeploy gate**:
   ```bash
   npm run predeploy:check
   ```
   This runs, in order:
   - `npm run typecheck` (`next typegen && tsc --noEmit`) — generates `.next/types/routes.d.ts` before typechecking so clean checkouts pass.
   - `npm run lint` (`eslint .`) — checks Next.js, React, TypeScript, and `firestore.rules` via `@firebase/eslint-plugin-security-rules`.
   - `npm test` (`node scripts/run-tests.mjs`) — compiles `tsconfig.test.json`, runs all `.test-dist/tests/**/*.test.js`, and removes `.test-dist/` in a `finally` block.
   - `npm run build` (`next build`) — verifies the standalone production bundle builds cleanly.

2. **Check Firestore schema ↔ client parity**:
   ```bash
   node .agents/skills/tabflow-firestore-schema/scripts/check-schema-parity.mjs
   ```
   Resolve any mismatch between `lib/types.ts`, `lib/kanban-rules.ts`, and `firestore.rules` before shipping.

3. **Verify bundle & hygiene boundaries**:
   - Confirm no initial-load files under `app/`, `components/`, or `store/` statically import `lib/firebase` or `lib/firebase-auth` (must go through `lib/firebase-loader.ts`).
   - Confirm nothing statically imports `lib/i18n-en`.
   - Confirm `.test-dist/` does not remain on disk and no `.env*` files are staged in `git status`.

4. **Firestore rules deployment reminder**:
   - App deployments (Vercel / Docker) do **not** publish `firestore.rules`. If `firestore.rules` changed, remind the user to run `firebase deploy --only firestore:rules` (never execute `firebase deploy` without explicit confirmation).
