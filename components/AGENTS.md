---
description: UI component, styling, accessibility, DnD, and bundle-splitting rules under components/.
---

# `components/` Rules

1. **`'use client'` boundaries**: Every interactive component, modal, Zustand consumer, or `@dnd-kit` component must begin with `'use client';`. Keep client props serializable and avoid pulling heavy libraries into initial-load shells.
2. **Semantic `--tf-*` tokens & 44px `touch:` targets**: Use semantic `--tf-*` CSS variables (`--tf-canvas`, `--tf-surface`, `--tf-card`, `--tf-elevated`, `--tf-border*`, `--tf-text*`, `--tf-accent*`, `--tf-danger*`, `--tf-radius-*`) defined in `app/globals.css` so dark and light themes stay consistent and accessible. Follow desktop control heights (`--tf-ctl-sm/md/lg`) and preserve `>= 44px` tap targets on mobile (`< md`) and coarse-pointer screens via the `touch:` variant (`min-w-[44px] min-h-[44px]` / `touch:min-h-[44px]`).
3. **Modal focus trap & error boundaries**:
   - Every dialog must wire `useModalFocusTrap` (`lib/useModalFocusTrap.ts`) for `Tab` cycling and `Escape` close (respecting `e.isComposing`), expose `role="dialog"`, `aria-modal="true"`, and `aria-labelledby`, and restore focus cleanly on close.
   - Wrap lazy modals with `ModalErrorBoundary` and `createRetryableModal` (`components/ModalErrorBoundary.tsx`) so failed chunk loads can retry without reloading the page.
4. **Unmount heavy closed modal bodies**: Do not keep heavy closed modal DOM trees, forms, search lists, or media previews mounted with CSS hiding (`hidden`/`opacity-0`). Render modal contents conditionally only while open (or cleanly unmount after close transitions) so board interactions stay responsive.
5. **Module-scope `@dnd-kit` modifiers & config**: Define `@dnd-kit` modifier arrays (e.g., `OVERLAY_MODIFIERS = [rubberBandToWindow]` in `components/WorkspaceDndProvider.tsx`) and static option objects at module scope—never allocate inline arrays/objects in JSX props, which destabilizes active drag sessions.
6. **No static `lib/firebase*` imports**: Never statically import `@/lib/firebase` or `@/lib/firebase-auth` from `components/`. Always load auth and Firestore lazily through `@/lib/firebase-loader` (`loadFirebaseAuth`, `loadFirebase`, `getLoadedFirebaseAuth`, `getLoadedFirebase`).
7. **Bilingual i18n copy**: Never hardcode Vietnamese or English UI copy in JSX. Read strings from `useLanguageStore((s) => s.t)` and never statically import `@/lib/i18n-en`.
