# TabFlow

A visual link curation and tab-group manager built with Next.js 15, React 19, TypeScript, Tailwind CSS v4, Zustand, `@dnd-kit`, and Firebase.

**Live app:** https://savetab.vercel.app/

## Features

- **Kanban Tab Groups:** Organize saved links into color-coded columns (24-color palette) with a collapsible nested group sidebar.
- **Automatic Sub-Group Clustering:** Groups 2+ links from the same domain or YouTube channel into compact sub-groups inside each lane.
- **Drag & Drop Everywhere:** Reorder cards within or across columns and drop onto sidebar groups using mouse, touch (200 ms press-and-hold so swiping scrolls lanes), or keyboard.
- **Fast Capture & Batch Import:** Drag browser tabs directly onto the board, paste URLs with `Ctrl/⌘+V`, or batch-import Chrome Tab Groups and `bookmarks.html` exports.
- **Defensive Metadata Scraping & CJK Translation:** Fetches OpenGraph titles, descriptions, favicons, and YouTube metadata (channel name & video duration), and translates CJK titles server-side via Google's keyless GTX endpoint (no API key required).
- **Safe Editing & Undo:** Deleting a tab offers an instant Undo banner; URL deduplication preserves case-sensitive paths and `#fragment` routes so distinct links are never merged or auto-deleted.
- **Bilingual & Themed:** Built-in Vietnamese (`vi`) and English (`en`) localization plus Dark and Light themes with pre-paint hydration (no theme flash) and `prefers-reduced-motion` support.

## Architecture

TabFlow uses a **client-first workspace with a stateless server**:

| Mode | Persistence | Notes |
| :--- | :--- | :--- |
| **Guest** | Browser `localStorage` | Stored under `tabflow_guest_workspace_v1`. Corrupt payloads are quarantined to a backup key rather than overwritten. |
| **Signed-in** (Google, Email/Password, or Anonymous Firebase) | Firebase Firestore | User-scoped subcollections `/users/{uid}/folders/{folderId}` and `/users/{uid}/links/{linkId}`. Guest tabs merge atomically via `writeBatch` on sign-in, and anonymous accounts upgrade in place via `linkWithPopup`. |
| **Server API** | Stateless (`/api/scrape`, `/api/translate`) | No server-side database or guest cookies. |

### Security & Reliability

- **SSRF Protection (`lib/safe-fetch.ts`):** All server-side outbound fetches resolve DNS via c-ares with bounded timeouts, reject private/loopback/link-local/metadata/CGNAT/ULA addresses, pin connections to validated IPs, re-check up to 3 manual redirects, and cap response bodies at 512 KB.
- **Abuse Limits (`lib/api-route.ts`, `lib/rate-limit.ts`):** Enforces `application/json` (`415`), 64 KB body cap (`413`), malformed JSON rejection (`400`), input length caps, and per-IP token-bucket rate limiting (`429`).
- **Hardened Firestore Rules (`firestore.rules`):** Strict field allowlists (`hasOnly`), owner isolation, immutable `url`/`user_id`/`createdAt`, `updatedAt == request.time`, `http(s)` URL validation, and read+delete-only legacy root collections—verified against the Firestore Emulator (`npm run test:rules`).
- **HTTP Security Headers (`next.config.ts`):** Disables `X-Powered-By` and sets `Content-Security-Policy` (`frame-ancestors 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`.

## Tech Stack

- **Framework:** Next.js 15 (App Router, standalone output) & React 19
- **Language:** TypeScript (strict mode)
- **Styling & Motion:** Tailwind CSS v4, `motion`, `lucide-react`
- **State & DnD:** Zustand, `@dnd-kit/core`, `@dnd-kit/sortable`
- **Backend / Auth:** Firebase Auth & Cloud Firestore
- **Testing:** Node.js `node:test` via `tsx`, `@firebase/rules-unit-testing`

## Getting Started

### Prerequisites

- Node.js 20+ (Node.js 22 recommended)
- Java 17+ *(only required to run `npm run test:rules` with the Firestore Emulator)*

### Install & Run Locally

```bash
git clone https://github.com/MeinHserhT/savetab.git
cd savetab
npm ci --legacy-peer-deps
npm run dev
```

Open http://localhost:3000 in your browser. No `.env` file or API keys are required for local development.

### Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start the Next.js development server |
| `npm run build` | Create a production build |
| `npm start` | Start the production server |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run lint` | Run ESLint (including Firebase security rules lint) |
| `npm test` | Run unit tests (`tsx --test lib/*.test.ts`) |
| `npm run test:rules` | Run Firestore security rules tests against the local emulator |
| `npm run predeploy:check` | Run `typecheck`, `lint`, and `build` in sequence |

## Project Structure

```text
app/
  layout.tsx            # Root HTML shell, fonts, pre-paint theme/lang bootstrap
  page.tsx              # Main workspace layout (header, Sidebar, KanbanBoard, modals)
  globals.css           # Theme tokens (WCAG AA contrast), reduced motion, focus styles
  api/
    scrape/route.ts     # POST URL metadata & YouTube scraper
    translate/route.ts  # POST CJK title translation endpoint
components/
  KanbanBoard.tsx       # Multi-column board, sub-group clustering, hover preview, Undo banner
  Sidebar.tsx           # Collapsible nested Tab Group tree & color picker
  WorkspaceDndProvider.tsx # Unified @dnd-kit context (Mouse, Touch, Keyboard sensors)
  AddLinkModal.tsx      # Add single URL modal with drag-and-drop
  ChromeTabGroupModal.tsx  # Batch URL / Chrome Tab Group / bookmarks.html importer
  AuthControl.tsx       # Firebase Google, Email/Password & Anonymous auth UI
  ThemeSwitcher.tsx     # Dark/Light theme toggle
  LanguageSwitcher.tsx  # VI/EN language toggle
store/
  useLinkStore.ts       # Workspace state, guest localStorage sync, Firestore sync
  useThemeStore.ts      # Theme persistence
  useLanguageStore.ts   # Locale persistence
lib/
  kanban-rules.ts       # Pure URL canonicalization, deduplication, clustering & ordering
  cloud-sync.ts         # Pure cloud merge, seeding & Firestore payload helpers
  auth-session.ts       # Pure auth transition planner
  workspace-storage.ts  # Browser localStorage persistence & corrupt-data quarantine
  firebase.ts           # Firebase Auth & Firestore client operations
  scraper.ts            # HTML/OpenGraph & YouTube metadata parser
  cjk-translate*.ts     # CJK detection & server-side translation with LRU cache
  safe-fetch.ts         # SSRF-guarded outbound HTTP client
  api-route.ts          # JSON body parser (64 KB cap, 415/413/400) & error helper
  rate-limit.ts         # In-memory per-IP token-bucket rate limiter
  tab-group-drop.ts     # Multi-MIME drag-and-drop & bookmark HTML parser
  i18n.ts               # Vietnamese & English translations
  types.ts              # Shared domain types & field-length constants
firestore.rules         # Production Firestore security rules
firestore.rules.test.ts # Executable Firestore Emulator rules test suite
Dockerfile              # Multi-stage standalone production Docker image
```

## Deployment

### Vercel (Recommended)

1. Import the repository at [vercel.com/new](https://vercel.com/new).
2. Click **Deploy** — no environment variables or persistent disk are required.

### Docker (Cloud Run, Render, Koyeb, Fly.io)

The repository includes a multi-stage `Dockerfile` using `npm ci` and Next.js standalone output listening on `PORT=3000`:

```bash
docker build -t tabflow .
docker run -p 3000:3000 tabflow
```

### Firebase Post-Deploy Checklist

1. **Authorized domains:** Add your production domain (e.g. `savetab.vercel.app`) in **Firebase Console → Authentication → Settings → Authorized domains**.
2. **Deploy Firestore rules:** Publish `firestore.rules` to your Firestore database via `firebase deploy --only firestore:rules` or the Firebase Console.
3. **Restrict Web API key:** Restrict the Firebase Web API key in **GCP Console → APIs & Services → Credentials** to your production HTTP referrers (`https://<your-domain>/*` and `https://<project-authDomain>/*`).

See [AGENTS.md](./AGENTS.md) for detailed architecture invariants and engineering guidelines.
