# TabFlow Design System

## Overview

Design Read: TabFlow is a bilingual Kanban browser-tab workspace for power readers and developers, in a warm tactile editorial utility style (espresso charcoal and cotton paper surfaces paired with inverted monochrome ink primary CTAs, a single mineral teal accent for active states and focus, and 24 folder jacket pigments), dial `ENERGY 1 / RHYTHM 1 / MOTION 2`.

Dial: ENERGY 1 / RHYTHM 1 / MOTION 2

TabFlow prioritizes scan speed, dense multi-column legibility, and low-glare reading sessions across both themes. Every token is extracted directly from `@app/globals.css` and `@components/kanban/tab-group-styles.ts`: warm neutral surfaces replace pure black/white, Gloock and WindSong pair for the sculpted G6 masthead wordmark (`TabFlowWordmark`), Newsreader marks dialog and legal headings, Hanken Grotesk drives dense card typography with `tabular-nums`, primary workspace CTAs use inverted monochrome ink on canvas (`--tf-text` / `--tf-canvas`), and mineral teal (`--tf-accent`) is reserved for active states, links, toggles, and focus indicators alongside user-selected folder jackets.

## Colors

TabFlow ships full Dark (default) and Light modes controlled via `html[data-theme="dark"|"light"]` (`@app/globals.css`). All core text/surface pairs exceed WCAG AA (minimum muted-text ratio is 5.75:1 in dark mode on `card-hover` and 6.02:1 in light mode on `surface`; inverted monochrome primary CTAs exceed 15:1 in both themes; mineral teal accent controls reach 8.51:1 in dark and 7.71:1 in light; control borders meet >= 3.08:1).

- **Dark theme (espresso charcoal):** Warm dark charcoal canvas (`#13110f`) layered through surface (`#1b1815`), card (`#221e1a`), elevated (`#27221e`), and hover (`#2a2520`) with cream ink (`#f3ede4`).
- **Light theme (warm cotton paper):** Cotton paper canvas (`#f7f4ee`) layered with warm stone surface (`#efeae0`) and bright paper cards (`#fcfbf8`) with dark espresso ink (`#1c1917`).
- **Inverted monochrome primary CTA vs. mineral teal accent:** Primary action buttons across the workspace and modals (`+ Add tab`, `Save`, `Import`, `Open all`, `Sign in`) use an inverted monochrome surface (`bg-[var(--tf-text)]` with `text-[var(--tf-canvas)]`, `#f3ede4` on `#13110f` in dark mode and `#1c1917` on `#f7f4ee` in light mode) so primary CTAs stay crisp against all 24 folder jacket hues without clashing. Mineral teal (`--tf-accent`: `#5dbcc7` dark / `#155961` light, `--tf-accent-text`: `#79ccd6` / `#124c53`, `--tf-accent-fg`: `#13110f` / `#fcfbf8`) is reserved for active states (active status chips, checked switches, selected checkboxes, dark `.tf-theme-toggle` track, drop indicators), inline links, `:focus-visible` outlines, and route/modal recovery CTAs.
- **Semantic states:** Danger (`#f08080` dark, `#a6212c` light) and success (`#63c794` dark, `#1c6242` light) pair with soft fills (`--tf-danger-soft`, `--tf-success-soft`) and translucent borders (`--tf-danger-border`: `rgba(240, 128, 128, 0.38)` dark / `rgba(166, 33, 44, 0.34)` light; `--tf-success-border`: `rgba(99, 199, 148, 0.36)` dark / `rgba(28, 98, 66, 0.34)` light).
- **24 folder group hues (`@components/kanban/tab-group-styles.ts`):** Every Kanban lane and sidebar folder adopts one of 24 calibrated hues, switching between a dark editorial pigment set and a light editorial print-ink set. Each hue defines a jacket accent (`--tf-group-color`, `hex`) and a high-contrast label ink (`--tf-group-ink`, `textHex`) that mix into `--tf-surface` / `--tf-card` via `color-mix(in srgb, ...)`.

### Semantic CSS Variables (`@app/globals.css`)

| CSS Variable | Dark (`[data-theme="dark"]`) | Light (`[data-theme="light"]`) | Role |
| --- | --- | --- | --- |
| `--tf-canvas` | `#13110f` | `#f7f4ee` | Page canvas, browser `theme-color`, and inverted primary CTA ink |
| `--tf-surface` | `#1b1815` | `#efeae0` | Sidebar, header bar, and lane base |
| `--tf-card` | `#221e1a` | `#fcfbf8` | Tab card and resting status filter chip surface |
| `--tf-card-hover` | `#2a2520` | `#f3efe6` | Hovered tab card, chip, and list rows |
| `--tf-elevated` | `#27221e` | `#fcfbf8` | Popovers, modals, segmented thumb |
| `--tf-border` | `#342e28` | `#d9d2c5` | Structural hairlines and scrollbar thumb |
| `--tf-border-control` | `#786f65` | `#8c8274` | Interactive borders and unchecked toggle switch track |
| `--tf-border-strong` | `#8a8075` | `#7e7568` | Hover/active borders, slider track, hovered scrollbar thumb |
| `--tf-text` | `#f3ede4` | `#1c1917` | Primary ink and inverted monochrome primary CTA fill |
| `--tf-text-secondary` | `#cec5b8` | `#433d36` | Secondary labels and descriptions |
| `--tf-text-muted` | `#a89e90` | `#5e564c` | Metadata, hints, and domain captions |
| `--tf-accent` | `#5dbcc7` | `#155961` | Active states, checked toggles, dark theme toggle track, focus outline, recovery CTAs |
| `--tf-accent-soft` | `rgba(93, 188, 199, 0.14)` | `rgba(21, 89, 97, 0.1)` | Active chip/selection tint |
| `--tf-accent-soft-hover` | `rgba(93, 188, 199, 0.22)` | `rgba(21, 89, 97, 0.18)` | Hovered active chip/selection tint |
| `--tf-accent-text` | `#79ccd6` | `#124c53` | High-contrast inline links and active accent text |
| `--tf-accent-fg` | `#13110f` | `#fcfbf8` | Text/icon ink on `--tf-accent` fills |
| `--tf-danger` | `#f08080` | `#a6212c` | Destructive action fill and error icon |
| `--tf-danger-soft` | `rgba(240, 128, 128, 0.13)` | `rgba(166, 33, 44, 0.09)` | Destructive banner and button wash |
| `--tf-danger-border` | `rgba(240, 128, 128, 0.38)` | `rgba(166, 33, 44, 0.34)` | Destructive banner border |
| `--tf-danger-fg` | `#13110f` | `#fcfbf8` | Text ink on `--tf-danger` fills |
| `--tf-success` | `#63c794` | `#1c6242` | Confirmation ink and sync indicator |
| `--tf-success-soft` | `rgba(99, 199, 148, 0.13)` | `rgba(28, 98, 66, 0.09)` | Success toast/banner wash |
| `--tf-success-border` | `rgba(99, 199, 148, 0.36)` | `rgba(28, 98, 66, 0.34)` | Success toast/banner border |
| `--tf-scrim` | `rgba(10, 9, 8, 0.68)` | `rgba(28, 25, 23, 0.46)` | Modal and drawer backdrop overlay |

```yaml
colors:
  dark:
    primary: "#5dbcc7"
    on-primary: "#13110f"
    accent-text: "#79ccd6"
    accent-soft: "color-mix(in srgb, #5dbcc7 14%, #1b1815)"
    accent-soft-hover: "color-mix(in srgb, #5dbcc7 22%, #1b1815)"
    canvas: "#13110f"
    surface: "#1b1815"
    card: "#221e1a"
    card-hover: "#2a2520"
    elevated: "#27221e"
    border: "#342e28"
    border-control: "#786f65"
    border-strong: "#8a8075"
    on-surface: "#f3ede4"
    text-secondary: "#cec5b8"
    text-muted: "#a89e90"
    error: "#f08080"
    on-error: "#13110f"
    error-soft: "color-mix(in srgb, #f08080 13%, #1b1815)"
    success: "#63c794"
    success-soft: "color-mix(in srgb, #63c794 13%, #1b1815)"
    scrim: "rgba(10, 9, 8, 0.68)"
  light:
    primary: "#155961"
    on-primary: "#fcfbf8"
    accent-text: "#124c53"
    accent-soft: "color-mix(in srgb, #155961 10%, #efeae0)"
    accent-soft-hover: "color-mix(in srgb, #155961 18%, #efeae0)"
    canvas: "#f7f4ee"
    surface: "#efeae0"
    card: "#fcfbf8"
    card-hover: "#f3efe6"
    elevated: "#fcfbf8"
    border: "#d9d2c5"
    border-control: "#8c8274"
    border-strong: "#7e7568"
    on-surface: "#1c1917"
    text-secondary: "#433d36"
    text-muted: "#5e564c"
    error: "#a6212c"
    on-error: "#fcfbf8"
    error-soft: "color-mix(in srgb, #a6212c 9%, #efeae0)"
    success: "#1c6242"
    success-soft: "color-mix(in srgb, #1c6242 9%, #efeae0)"
    scrim: "rgba(28, 25, 23, 0.46)"
```

### Folder Group Palette (24 Hues — Vivid Pop)

Source: `@components/kanban/tab-group-styles.ts`. Dark Vivid Pop values are calibrated against espresso charcoal surfaces (`#13110F`..`#2A2520`); Light Vivid Pop values are calibrated against warm cotton paper surfaces (`#EFEAE0`..`#FCFBF8`). Lane background mixes 11% of `--tf-group-color` into `--tf-surface` (dark) or `--tf-card` (light); lane headers mix 30% (dark) or 22% (light).

| Hue | Dark Jacket (`hex`) | Dark Ink (`textHex`) | Light Jacket (`hex`) | Light Ink (`textHex`) |
| --- | --- | --- | --- | --- |
| `crimson` | `#F5496E` | `#FFD6DF` | `#BE123C` | `#680A20` |
| `red` | `#FF6262` | `#FFD9D9` | `#E62E2E` | `#7A1212` |
| `coral` | `#FF7F5E` | `#FFE0D8` | `#F95D42` | `#7E1F0F` |
| `orange` | `#FF9633` | `#FFE5CC` | `#F56C0A` | `#753002` |
| `amber` | `#FFBA24` | `#FFF0C7` | `#E59200` | `#613C00` |
| `yellow` | `#F7E042` | `#FCF7C7` | `#D4A800` | `#574300` |
| `lime` | `#A4E630` | `#E3F8BA` | `#76BD10` | `#325204` |
| `green` | `#40E078` | `#C6FAD7` | `#18B052` | `#095024` |
| `emerald` | `#28DEA2` | `#C1FAE7` | `#0AA878` | `#044F38` |
| `mint` | `#2AE0CE` | `#C1FAF4` | `#0EB8A8` | `#065049` |
| `teal` | `#30CAE0` | `#C4F3FA` | `#0885A6` | `#054456` |
| `cyan` | `#36CCF7` | `#C7F2FE` | `#06A8D4` | `#044C62` |
| `blue` | `#59A4FF` | `#D1E7FF` | `#2563EB` | `#103482` |
| `ocean` | `#6E8EFF` | `#D7E1FF` | `#2B44C9` | `#132370` |
| `indigo` | `#9087FF` | `#E1DEFF` | `#5544E8` | `#281E82` |
| `violet` | `#B280FF` | `#ECDCFF` | `#803AED` | `#411785` |
| `purple` | `#D27AFF` | `#F4DBFF` | `#AE42F0` | `#551882` |
| `fuchsia` | `#F266EC` | `#FDD6FB` | `#DB2ED4` | `#6B1068` |
| `rose` | `#FF618A` | `#FFD6E1` | `#F23064` | `#78102C` |
| `pink` | `#FF82C4` | `#FFDDF0` | `#F25CA2` | `#781B49` |
| `gold` | `#D9B248` | `#F9EFC7` | `#C28C16` | `#583E04` |
| `bronze` | `#DE8E5C` | `#FADFD0` | `#BD6230` | `#5C2B10` |
| `slate` | `#8AA5C2` | `#DAE6F2` | `#4A5C72` | `#222E3D` |
| `zinc` | `#ACA49A` | `#EAE5DF` | `#66615B` | `#34312D` |

## Typography

TabFlow uses self-hosted `.woff2` families committed under `app/fonts/` and loaded with `next/font/local` (`display: swap`, zero external CDN font requests):

- **Hanken Grotesk (`--font-ui-sans`, `wght` 100 to 900, preloaded):** Primary UI sans (combined Latin + Vietnamese coverage) for body copy, controls, navigation, and dense tab cards. Also reused for `--font-mono` with `font-variant-numeric: tabular-nums` (`.tf-tabular`) so counters and keyboard shortcuts align cleanly without loading a separate monospace family. Fallbacks: `system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`.
- **Newsreader (`--font-ui-serif`, `opsz` 6 to 72 and `wght` 200 to 800, `preload: false`):** Editorial serif reserved for legal document `<h1>` titles (`1.5rem` mobile / `1.75rem` desktop) and `.tf-heading` section/dialog headings (`1.125rem`, weight 500), using `font-optical-sizing: auto`. Fallbacks: `Georgia, "Times New Roman", serif`.
- **Gloock + WindSong G6 Wordmark (`--font-wordmark-serif` 400 + `--font-wordmark-script` 500, glyph-subsetted `3.3 KB` + `6.1 KB`, preloaded):** Dedicated masthead wordmark pairing (`TabFlowWordmark`, `.tf-wordmark` at `clamp(1.3125rem, 1.2rem + 0.45vw, 1.5625rem)` header / `0.9375rem` mono footer) pairing sculpted high-contrast Gloock serif (`Tab` in `--tf-text`) with flowing WindSong ink script (`flow` at `1.18em` in `--tf-accent-text`, switching to `currentColor` in `mono` mode).
- **Scale discipline:** Chrome and modals adhere to a 3-size body scale (`--text-heading`, `--text-body`, `--text-sm`). Dense Kanban tab cards use dedicated `--text-card-title` (12px) and `--text-card-meta` (11px) tokens. Headings apply `text-wrap: balance`, paragraphs apply `text-wrap: pretty`, long-form legal prose stays within `65ch`, and inline prose links always keep visible underlines.

```yaml
typography:
  wordmark:
    fontFamily: "Gloock, WindSong"
    fontSize: 1.5625rem
    fontWeight: 400
    lineHeight: 1
    letterSpacing: -0.015em
  legal-title:
    fontFamily: Newsreader
    fontSize: 1.75rem
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: -0.02em
  heading:
    fontFamily: Newsreader
    fontSize: 1.125rem
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: -0.02em
  body:
    fontFamily: Hanken Grotesk
    fontSize: 0.9375rem
    fontWeight: 400
    lineHeight: 1.45
  sm:
    fontFamily: Hanken Grotesk
    fontSize: 0.8125rem
    fontWeight: 400
    lineHeight: 1.4
  card-title:
    fontFamily: Hanken Grotesk
    fontSize: 0.75rem
    fontWeight: 500
    lineHeight: 1.35
  card-meta:
    fontFamily: Hanken Grotesk
    fontSize: 0.6875rem
    fontWeight: 400
    lineHeight: 1.3
```

## Layout

TabFlow uses a full-viewport (`min-h-dvh`) workspace shell with a collapsible desktop sidebar (`.tf-sidebar-shell`) and horizontally scrollable Kanban lanes. Collapsed Kanban lanes shrink to a `44px` vertical spine (`.tf-lane-collapsed`). Standalone legal pages (`/terms`, `/privacy`) use a balanced `42rem` (`672px`) outer reading container (`max-w-[42rem]`) so `65ch` prose blocks and section dividers sit symmetrically inside the card.

- **3-tier desktop control scale (`@app/globals.css`):**
  - `--tf-ctl-sm` (`28px`): compact inline icon buttons, desktop status filter chips, and lane action buttons.
  - `--tf-ctl-md` (`32px`): header/toolbar actions and secondary modal buttons.
  - `--tf-ctl-lg` (`36px`): primary CTAs, text inputs, and modal footer buttons.
- **Touch and mobile floor:** On mobile (`< 768px`) and coarse-pointer devices (`@custom-variant touch (@media (pointer: coarse))`), interactive controls expand to at least `44px` tap targets.
- **Sidebar widths:** Expanded `268px` (`md`), `276px` (`lg`), `284px` (`xl`), collapsed `52px`; coarse-pointer expands to `304px` / `60px`.

```yaml
spacing:
  ctl-sm: 28px
  ctl-md: 32px
  ctl-lg: 36px
  touch-target: 44px
  lane-collapsed: 44px
  sidebar-collapsed: 52px
  legal-max-width: 42rem
  md:
    sidebar-width: 268px
  lg:
    sidebar-width: 276px
  xl:
    sidebar-width: 284px
```

## Elevation & Depth

On solid canvases, hierarchy comes from warm tonal layering (`canvas` -> `surface` -> `card` -> `elevated`) and crisp 1px borders (`--tf-border`, `--tf-border-control`, `--tf-border-strong`), with zero decorative drop shadows on static cards or buttons.

- **Selective elevation:** Shadows are reserved for floating layers and active drag states:
  - `--tf-shadow-thumb`: slider and segmented control thumb lift.
  - `--tf-shadow-popover` (`.tf-popover`): dropdown menus, tag popovers, and color pickers.
  - `--tf-shadow-modal` (`.tf-modal-sheet`): dialogs and command palette sheets.
  - `--tf-shadow-lane-over-bg`: Kanban lanes over a user-selected workspace wallpaper (`[data-has-wallpaper="true"]`).
- **Restrained glassmorphism:** `backdrop-filter: blur(...)` is off on solid canvases and activates only when a workspace wallpaper is active (`[data-has-wallpaper="true"][data-lane-translucent="true"]`), automatically pausing during slider scrubbing (`html[data-bg-scrubbing="true"]`) to keep frame rates steady.

## Shapes

Structural surfaces follow a restrained 4-step editorial radius scale (`2px` / `4px` / `6px` / `10px`) with exact concentric nesting (`inner = outer - padding`), while full pill radius (`9999px`) is intentionally scoped only to status filter chips, toggle switch tracks, circular avatars, and folder color dots:

- `6px` outer (`--tf-radius-md`) with `2px` padding -> `4px` inner (`--tf-radius-sm`), used by `.tf-segmented` and `.tf-segmented-thumb`.
- `10px` outer (`--tf-radius-lg`) with `4px` padding -> `6px` inner (`--tf-radius-md`), used by lanes, modals, and bottom navigation bars.
- `10px` outer (`--tf-radius-lg`) with `6px` padding -> `4px` inner (`--tf-radius-sm`), used by nested card badges and action buttons.
- `9999px` pill (`rounded.full`), used strictly on `.tf-filter-chip` status pills, the `.tf-theme-toggle` sun/moon switch track (`border-radius: 25% / 50%`), inline preference switch tracks, circular avatars, and swatch dots.

```yaml
rounded:
  xs: 2px
  sm: 4px
  md: 6px
  lg: 10px
  full: 9999px
```

## Motion & Micro-interaction

Motion sits at `MOTION 2`: purposeful GPU-composited feedback (`opacity`, `transform`, `scale`, `translate`) with fast exits (15 to 38% shorter than entrances), zero `transition: all`, zero `ease-in`, and zero decorative loops.

- **Core curves:** `--ease-out` (`cubic-bezier(0.22, 1, 0.36, 1)`) for entrances, exits, and tactile presses; `--ease-in-out` (`cubic-bezier(0.65, 0, 0.35, 1)`) for symmetrical swaps and the sun/moon theme switch.
- **Scale & feedback bounds:** Press compression uses `--press-scale: 0.97` (`.tf-press:active`); popovers/modals enter from `--popover-scale: 0.95` or `0.97` (`tf-pop-in` at 180ms, `tf-pop-out` at 150ms); fade overlays enter at 150ms and exit at 128ms (`calc(150ms * 0.85)`).
- **Theme transitions:** Pointer toggles with View Transitions API support expand radially from the toggle center at `240ms`; keyboard/Command Palette toggles and `prefers-reduced-motion` fall back to `switchThemeInstant` (`html[data-theme-switching="instant"]` freezes per-element transitions for one frame).
- **Reduced motion:** `@media (prefers-reduced-motion: reduce)` suppresses keyframe animations, active press scales, icon transforms, and view-transition pseudo-elements while preserving calm `.ui-ease` state transitions and pausing looping wallpaper media.

```yaml
motion:
  state-change:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
  surface-enter:
    duration: 180ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
  overlay-enter:
    duration: 240ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
  overlay-exit:
    duration: 128ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
  drawer-enter:
    duration: 323ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
  drawer-exit:
    duration: 240ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
  toggle-morph:
    duration: 300ms
    delay: 0ms
    timingFunction: cubic-bezier(0.65, 0, 0.35, 1)
```

## Voice & Content Strategy

- **Tone of voice:** Direct, calm, and practical. Avoid marketing buzzwords, exclamation marks, and conversational filler.
- **Bilingual parity:** Vietnamese (`vi`) is the static default bundle (`@lib/i18n-vi.ts`) and English (`en`) is dynamically imported on demand (`@lib/i18n-en.ts`). Both locales stay in lockstep with `@lib/i18n-types.ts`.
- **Punctuation:** Never use em-dashes in UI copy or documentation prose; use colons, commas, periods, or parentheses instead.
- **Capitalization:** Sentence case across headings, buttons, form labels, tooltips, and menu items.
- **Action labels:** Name the exact outcome (for example, "Open all tabs", "Import bookmarks", "Delete folder") instead of generic labels like "OK" or "Submit".
- **Empty, loading, and error states:** Every board, lane, search panel, and lazy modal renders dedicated empty, loading, and error states with an immediate recovery or creation action.
- **Numbers and counts:** Tab counts, badge tallies, and timestamps always render with `.tf-tabular` (`tabular-nums`) to prevent jitter as counts change.

## Components

Component tokens align with `@app/globals.css` utilities and the 3-tier control scale across both dark and light themes. Every interactive control uses native semantics (`<button type="...">`, `<a href="...">`), base `cursor: pointer` (`cursor: not-allowed` when disabled), and a 2px `--tf-accent` `:focus-visible` outline (`outline-offset: 2px`). Closing overlays set `inert` and `aria-hidden="true"` during exit animations.

```yaml
components:
  workspace-canvas-dark:
    backgroundColor: "{colors.dark.canvas}"
    textColor: "{colors.dark.on-surface}"
    typography: "{typography.body}"
  workspace-canvas-light:
    backgroundColor: "{colors.light.canvas}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.body}"
  workspace-sidebar-dark:
    backgroundColor: "{colors.dark.surface}"
    textColor: "{colors.dark.text-secondary}"
    typography: "{typography.sm}"
    width: "{spacing.md.sidebar-width}"
  workspace-sidebar-light:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.text-secondary}"
    typography: "{typography.sm}"
    width: "{spacing.md.sidebar-width}"
  button-primary-dark:
    backgroundColor: "{colors.dark.on-surface}"
    textColor: "{colors.dark.canvas}"
    typography: "{typography.sm}"
    rounded: "{rounded.md}"
    height: "{spacing.ctl-lg}"
    padding: 12px
  button-primary-light:
    backgroundColor: "{colors.light.on-surface}"
    textColor: "{colors.light.canvas}"
    typography: "{typography.sm}"
    rounded: "{rounded.md}"
    height: "{spacing.ctl-lg}"
    padding: 12px
  button-accent-dark:
    backgroundColor: "{colors.dark.primary}"
    textColor: "{colors.dark.on-primary}"
    typography: "{typography.sm}"
    rounded: "{rounded.md}"
    height: "{spacing.ctl-lg}"
    padding: 12px
  button-accent-light:
    backgroundColor: "{colors.light.primary}"
    textColor: "{colors.light.on-primary}"
    typography: "{typography.sm}"
    rounded: "{rounded.md}"
    height: "{spacing.ctl-lg}"
    padding: 12px
  button-secondary-dark:
    backgroundColor: "{colors.dark.elevated}"
    textColor: "{colors.dark.on-surface}"
    typography: "{typography.sm}"
    rounded: "{rounded.md}"
    height: "{spacing.ctl-md}"
    padding: 10px
  button-secondary-light:
    backgroundColor: "{colors.light.elevated}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.sm}"
    rounded: "{rounded.md}"
    height: "{spacing.ctl-md}"
    padding: 10px
  button-danger-dark:
    backgroundColor: "{colors.dark.error}"
    textColor: "{colors.dark.on-error}"
    typography: "{typography.sm}"
    rounded: "{rounded.md}"
    height: "{spacing.ctl-lg}"
    padding: 12px
  button-danger-light:
    backgroundColor: "{colors.light.error}"
    textColor: "{colors.light.on-error}"
    typography: "{typography.sm}"
    rounded: "{rounded.md}"
    height: "{spacing.ctl-lg}"
    padding: 12px
  filter-chip-dark:
    backgroundColor: "{colors.dark.card}"
    textColor: "{colors.dark.text-secondary}"
    typography: "{typography.sm}"
    rounded: "{rounded.full}"
    height: "{spacing.ctl-sm}"
    padding: 10px
  filter-chip-light:
    backgroundColor: "{colors.light.card}"
    textColor: "{colors.light.text-secondary}"
    typography: "{typography.sm}"
    rounded: "{rounded.full}"
    height: "{spacing.ctl-sm}"
    padding: 10px
  filter-chip-active-dark:
    backgroundColor: "{colors.dark.accent-soft}"
    textColor: "{colors.dark.accent-text}"
    typography: "{typography.sm}"
    rounded: "{rounded.full}"
    height: "{spacing.ctl-sm}"
    padding: 10px
  filter-chip-active-hover-dark:
    backgroundColor: "{colors.dark.accent-soft-hover}"
    textColor: "{colors.dark.accent-text}"
    typography: "{typography.sm}"
    rounded: "{rounded.full}"
    height: "{spacing.ctl-sm}"
    padding: 10px
  filter-chip-active-light:
    backgroundColor: "{colors.light.accent-soft}"
    textColor: "{colors.light.accent-text}"
    typography: "{typography.sm}"
    rounded: "{rounded.full}"
    height: "{spacing.ctl-sm}"
    padding: 10px
  filter-chip-active-hover-light:
    backgroundColor: "{colors.light.accent-soft-hover}"
    textColor: "{colors.light.accent-text}"
    typography: "{typography.sm}"
    rounded: "{rounded.full}"
    height: "{spacing.ctl-sm}"
    padding: 10px
  tab-card-dark:
    backgroundColor: "{colors.dark.card}"
    textColor: "{colors.dark.on-surface}"
    typography: "{typography.card-title}"
    rounded: "{rounded.md}"
    padding: 8px
  tab-card-hover-dark:
    backgroundColor: "{colors.dark.card-hover}"
    textColor: "{colors.dark.text-muted}"
    typography: "{typography.card-meta}"
    rounded: "{rounded.md}"
    padding: 8px
  tab-card-light:
    backgroundColor: "{colors.light.card}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.card-title}"
    rounded: "{rounded.md}"
    padding: 8px
  tab-card-hover-light:
    backgroundColor: "{colors.light.card-hover}"
    textColor: "{colors.light.text-muted}"
    typography: "{typography.card-meta}"
    rounded: "{rounded.md}"
    padding: 8px
  banner-danger-dark:
    backgroundColor: "{colors.dark.error-soft}"
    textColor: "{colors.dark.error}"
    typography: "{typography.sm}"
    rounded: "{rounded.md}"
    padding: 10px
  banner-danger-light:
    backgroundColor: "{colors.light.error-soft}"
    textColor: "{colors.light.error}"
    typography: "{typography.sm}"
    rounded: "{rounded.md}"
    padding: 10px
  banner-success-dark:
    backgroundColor: "{colors.dark.success-soft}"
    textColor: "{colors.dark.success}"
    typography: "{typography.sm}"
    rounded: "{rounded.md}"
    padding: 10px
  banner-success-light:
    backgroundColor: "{colors.light.success-soft}"
    textColor: "{colors.light.success}"
    typography: "{typography.sm}"
    rounded: "{rounded.md}"
    padding: 10px
  theme-toggle-track-dark:
    backgroundColor: "{colors.dark.primary}"
    rounded: "{rounded.full}"
    height: "{spacing.ctl-lg}"
  theme-toggle-track-hover-dark:
    backgroundColor: "{colors.dark.accent-text}"
    rounded: "{rounded.full}"
    height: "{spacing.ctl-lg}"
  theme-toggle-track-light:
    backgroundColor: "{colors.light.border-control}"
    rounded: "{rounded.full}"
    height: "{spacing.ctl-lg}"
  theme-toggle-track-hover-light:
    backgroundColor: "{colors.light.border-strong}"
    rounded: "{rounded.full}"
    height: "{spacing.ctl-lg}"
  switch-track-off-dark:
    backgroundColor: "{colors.dark.border-control}"
    rounded: "{rounded.full}"
  switch-track-off-light:
    backgroundColor: "{colors.light.border-control}"
    rounded: "{rounded.full}"
  scrollbar-thumb-dark:
    backgroundColor: "{colors.dark.border}"
    rounded: "{rounded.xs}"
    width: 6px
  scrollbar-thumb-hover-dark:
    backgroundColor: "{colors.dark.border-strong}"
    rounded: "{rounded.xs}"
    width: 6px
  scrollbar-thumb-light:
    backgroundColor: "{colors.light.border}"
    rounded: "{rounded.xs}"
    width: 6px
  modal-backdrop-dark:
    backgroundColor: "{colors.dark.scrim}"
  modal-backdrop-light:
    backgroundColor: "{colors.light.scrim}"
```

## Do's and Don'ts

- Do reference `--tf-*` semantic tokens from `@app/globals.css` rather than hardcoding theme hex values in components.
- Do use the inverted monochrome ink/canvas pair (`bg-[var(--tf-text)] text-[var(--tf-canvas)]`) for workspace primary CTAs, reserving mineral teal (`--tf-accent`) for active states, links, toggles, recovery actions, and focus rings.
- Don't import `next/font/google` or load external Google Fonts stylesheets; use the committed self-hosted `.woff2` files in `app/fonts/`.
- Do preserve `>= 44px` tap targets on mobile (`< md`) and coarse-pointer (`touch:`) inputs while keeping the 28px / 32px / 36px desktop control scale.
- Do keep pill radius (`9999px`) strictly scoped to status filter chips, switch tracks, circular avatars, and folder color dots, using `2/4/6/10px` with concentric nesting (`outer - padding = inner`) everywhere else.
- Don't use `transition: all`, `ease-in`, non-GPU animated properties (`filter: blur()`), or `scale(0)` entrances.
- Do freeze transitions for one frame via `switchThemeInstant` whenever toggling theme outside a View Transition.
- Don't mutate or call `.remove()` on React-managed `<meta name="theme-color">` nodes; manage only `meta[name="theme-color"][data-tf-theme-color="true"]` via `syncThemeColorMeta`.
- Don't use em-dashes, decorative sparkle icons, or fabricated metrics/claims in UI copy.
