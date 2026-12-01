# TabFlow 🗂️

> For people with 87 open browser tabs who swear they're "definitely going to read that later."

**Try it live:** https://savetab.vercel.app/

TabFlow turns your chaotic browser tabs into a clean, drag-and-drop Kanban board so you can finally close those tabs without losing your mind (or your RAM).

## What it does

- **Drag, drop, done** — Toss tabs into color-coded columns with mouse, touch, or keyboard.
- **Auto-groups the same sites** — Hoarding 12 YouTube videos from the same channel? TabFlow neatly tucks them together.
- **Bulk import** — Paste a pile of URLs (`Ctrl/⌘+V`) or drop a Chrome `bookmarks.html` file.
- **Instant Undo** — Accidentally deleted a tab? Hit Undo before panic sets in.
- **Auto titles & CJK translation** — Grabs page titles, thumbnails, and video durations automatically, and translates Chinese/Japanese/Korean titles on the fly.
- **Guest or Cloud** — Use it right away in your browser (`localStorage`), or sign in with Google/Email to sync across devices with Firebase.
- **Dark & Light mode + VI / EN** — Easy on the eyes, in Vietnamese or English.

## Run it locally

```bash
git clone https://github.com/MeinHserhT/savetab.git
cd savetab
npm ci --legacy-peer-deps
npm run dev
```

Then open http://localhost:3000. No API keys or `.env` setup needed.

## Useful commands

```bash
npm test                 # Run unit tests
npm run test:rules       # Run Firestore security rules tests (needs Java)
npm run predeploy:check  # Typecheck + lint + production build
```

## Tech stack

Next.js 15 · React 19 · TypeScript · Tailwind CSS v4 · Zustand · `@dnd-kit` · Firebase

*(For architecture details, security rules, and deployment notes, see [AGENTS.md](./AGENTS.md).)*
