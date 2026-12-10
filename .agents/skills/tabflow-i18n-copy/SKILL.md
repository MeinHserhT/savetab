---
name: tabflow-i18n-copy
description: >-
  Add or update bilingual Vietnamese and English UI copy in TabFlow while
  preserving the lazy-loaded English bundle split. Use whenever adding,
  renaming, or editing user-facing text in lib/i18n-*.ts or components/.
---

# TabFlow Bilingual Copy (VI / EN) Workflow

TabFlow defaults to Vietnamese (`lib/i18n-vi.ts`, statically bundled via `lib/i18n.ts`) and lazy-loads English (`lib/i18n-en.ts`) on demand via `loadTranslations('en')`.

## Steps

1. **Edit all three translation files in lockstep**:
   - `lib/i18n-types.ts` — add or update the typed key in `Translations` (use strict function signatures for interpolated strings).
   - `lib/i18n-vi.ts` — add or update the natural Vietnamese copy in `VI_TRANSLATIONS`.
   - `lib/i18n-en.ts` — add or update the matching English copy in `EN_TRANSLATIONS`.

2. **Preserve the lazy English chunk split**:
   - Never statically import `lib/i18n-en` or `EN_TRANSLATIONS` outside the dynamic `import('./i18n-en')` in `lib/i18n.ts`.
   - In React components, read strings via `useLanguageStore((s) => s.t)` (or `getTranslations` / `loadTranslations` inside error-boundary fallbacks). Never hardcode user-visible strings directly in JSX.

3. **Check UTF-8 byte lengths for persisted labels**:
   - Default folder/group names or generated labels that get saved to Firestore must stay well within `MAX_FOLDER_NAME_BYTES` (120 UTF-8 bytes) — Vietnamese diacritics take 2–3 UTF-8 bytes per character.

4. **Verify**:
   ```bash
   npm run typecheck && npm run lint
   ```
   TypeScript enforces 100% key parity across `lib/i18n-types.ts`, `lib/i18n-vi.ts`, and `lib/i18n-en.ts`. Also grep for accidental static imports of `i18n-en` (`rg "from ['\"].*i18n-en" app components lib store`).
