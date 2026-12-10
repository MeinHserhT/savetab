---
description: Core TabFlow workspace invariants, architecture boundaries, and verification workflow.
---

# TabFlow (`savetab`) Workspace Rules

TabFlow is a Next.js 15 (App Router) + React 19 + TypeScript + Tailwind CSS v4 + Zustand + `@dnd-kit` + Firebase Kanban tab manager. Follow these invariants on every change.

## Architecture Boundaries

- **Firebase lazy-loading boundary**: Never statically import `lib/firebase.ts` or `lib/firebase-auth.ts` from initial-load UI (`app/`, `components/`, `store/`). Always load Firebase on demand through `lib/firebase-loader.ts` (`loadFirebaseAuth`, `loadFirebase`, `getLoadedFirebaseAuth`, `getLoadedFirebase`) so Guest sessions never download Firebase/Firestore chunks.
- **Bilingual VI/EN lazy i18n**: `lib/i18n.ts` statically bundles Vietnamese (`lib/i18n-vi.ts`, default) and dynamically imports English (`lib/i18n-en.ts`). Update `lib/i18n-types.ts`, `lib/i18n-vi.ts`, and `lib/i18n-en.ts` in lockstep; never statically import `lib/i18n-en.ts`. See `.agents/skills/tabflow-i18n-copy/SKILL.md`.
- **Zero-secret runtime**: TabFlow runs without a Gemini API key or required `.env` secrets. Do not add `@google/genai` or require `GEMINI_API_KEY`; scraping and CJK translation must degrade gracefully.

## Firestore Data & Security Invariants

- **Shared Firebase project (default-deny catch-all)**: Project `cotuong-d864b` is shared with server-only Fridge-Keeper collections accessed via Admin SDK. Never weaken or remove `match /{document=**} { allow read, write: if false; }` in `firestore.rules`.
- **Client ↔ rules UTF-8 byte & cap parity**: `firestore.rules` enforces `hasOnly()`/`hasAll()`, the 24 `TAB_GROUP_COLORS`, `LinkStatus` / `scrape_status` enums, and field byte caps (`MAX_LINK_*`, `MAX_DISPLAY_NAME_LENGTH`, `MAX_FOLDER_NAME_BYTES`). Keep UTF-8 byte lengths (not UTF-16 `.length`) within caps—Vietnamese diacritics and CJK take 2–4 bytes per character. Run `node .agents/skills/tabflow-firestore-schema/scripts/check-schema-parity.mjs` after touching `lib/types.ts`, `lib/kanban-rules.ts`, `lib/cloud-sync.ts`, `lib/firebase.ts`, or `firestore.rules`. See `.agents/skills/tabflow-firestore-schema/SKILL.md`.
- **Sparse numeric `order_index`**: Folders and links use sparse non-negative numeric `order_index` values so single-card reorders touch minimal documents and rebalance only when gaps exhaust. Keep client `order_index` bounds aligned with `firestore.rules`.

## UI, Styling & Accessibility

- **Tailwind v4 `--tf-*` tokens**: `app/globals.css` uses CSS-first `@import "tailwindcss"`, `@theme` easing tokens, and `[data-theme="dark"|"light"]` semantic `--tf-*` tokens. Avoid raw hardcoded theme hex colors.
- **Control scale & 44px `touch:` targets**: Desktop controls use `--tf-ctl-sm` (28px), `--tf-ctl-md` (32px), and `--tf-ctl-lg` (36px). Mobile (`< md`) and `@custom-variant touch` (`pointer: coarse`) must preserve `>= 44px` tap targets.
- See `components/AGENTS.md` (client boundaries, modal focus traps/error boundaries, DnD modifiers) and `app/api/AGENTS.md` (rate limiting, SSRF, Origin guards).

## Build, Lint & Verification

- **Dual `distDir`**: `next.config.ts` writes dev output to `.next-dev` and production output to `.next`. Use `npm run clean` (`node scripts/clean.mjs`), never `next clean`.
- **Pre-deploy gate**: Run `npm run predeploy:check` (`typecheck` → `lint` → `test` → `build`). ESLint includes `@firebase/eslint-plugin-security-rules` on `firestore.rules`. See `.agents/skills/tabflow-predeploy/SKILL.md`.
- **Unit tests**: `npm test` runs `scripts/run-tests.mjs` (compiles `tsconfig.test.json`, runs `.test-dist/tests/**/*.test.js`, always cleans `.test-dist/`). `tsconfig.test.json` omits `@/*` aliases—import pure `lib/` modules via relative paths.
