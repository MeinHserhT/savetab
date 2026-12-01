# TabFlow — Agent Architecture, Engineering & Free Deployment Guide

This document integrates three core engineering methodologies for AI coding agents working on TabFlow, followed by the production deployment checklist:
1. **CodeGraph (`colbymchenry/codegraph`)**: Pre-indexed dependency, symbol, and data-flow graph (`.codegraph/graph.json`) so agents locate the exact file and symbol in one hop without redundant file scanning.
2. **Production Agent Skills (`addyosmani/agent-skills`)**: Spec-driven, production-grade TypeScript, Next.js App Router, and Firebase security patterns.
3. **Ponytail Anti-Bloat Discipline (`DietrichGebert/ponytail`)**: *"The best code is the code you never wrote."* Zero dead files, zero duplicate helpers, and strict YAGNI enforcement.

---

## 1. CodeGraph Navigation Map (`colbymchenry/codegraph`)

Machine-readable graph: `/.codegraph/graph.json`

### Entry Points & Routes
| Route / File | Layer | Responsibility |
| :--- | :--- | :--- |
| `/app/layout.tsx` | Presentation | Root HTML shell, `Hanken_Grotesk` + `IBM_Plex_Mono` fonts, pre-paint theme/language bootstrap script, OpenGraph metadata |
| `/app/page.tsx` | Presentation | Renders `<Sidebar />`, `<KanbanBoard />`, `<AddLinkModal />`, `<ChromeTabGroupModal />`, `<CommandPalette />`, `<ThemeSwitcher />`, `<LanguageSwitcher />`, and `<AuthControl />` |
| `/components/CommandPalette.tsx` | Presentation | Lazy-loaded Quick Search / Command Palette (`Ctrl/⌘+K`) with WAI-ARIA combobox navigation, board jump/highlight, and export actions |
| `/components/kanban/*` | Presentation | Modular board primitives: `tab-group-styles.ts` (24-color palette tokens), `LaneColumn.tsx` (`React.memo`, local rename draft), `TabSubGroup.tsx` (`React.memo`), `TabCard.tsx` (`React.memo`, background metadata queue, hover preview) |
| `/app/api/scrape/route.ts` | Server API | `POST` scrape URL metadata (HTML + YouTube oEmbed/watch fallback + CJK translation) |
| `/app/api/translate/route.ts` | Server API | `POST` translate CJK titles via keyless Google GTX endpoint (no Gemini API key used) |

### State & Domain Core
| Module | Key Exports | Connected Dependents |
| :--- | :--- | :--- |
| `/lib/types.ts` | `LinkItem`, `Folder`, `LinkStatus`, `TAB_GROUP_COLORS`, `TabGroupColor`, `ThemeMode`, `MAX_LINK_*` / `MAX_CHANNEL_NAME_LENGTH` / `MAX_VIDEO_DURATION_LENGTH` / `MAX_TAG_LENGTH` / `MAX_DISPLAY_NAME_LENGTH` | All stores, API routes, and components |
| `/lib/kanban-rules.ts` | `decodeHtmlEntities`, `isPlaceholderLikeTitle`, `normalizeLinkUrlKey`, `extractYouTubeVideoIdFromUrl`, `resolveYouTubeChannelFromLink`, `deduplicateLinks`, `consolidateLinksAcrossGroups`, `moveAndReorderGroupLinks`, `changedOrderLinks`, `placeNewLinkInLane`, `parseHttpUrl`, `toHttpUrlOrEmpty`, `isLinkStatus`, `getDescendantFolderIds`, `clusterGroupLinksBySource` | `/store/useLinkStore.ts`, `/components/KanbanBoard.tsx`, `/components/kanban/*`, `/components/Sidebar.tsx`, `/lib/scraper.ts`, `/lib/tab-group-drop.ts`, `/lib/cloud-sync.ts`, `/lib/firebase.ts`, `/lib/workspace-search.ts`, `/lib/workspace-export.ts` |
| `/lib/tab-group-drop.ts` | `parseTabGroupFromDataTransfer`, `parseTabGroupFromTextOrHtml`, `pickNextTabGroupColor`, `inferDefaultGroupName`, `scrollToBoardColumn` | `/components/KanbanBoard.tsx`, `/components/kanban/*`, `/components/Sidebar.tsx`, `/components/ChromeTabGroupModal.tsx`, `/components/EmptyLaneState.tsx`, `/components/CommandPalette.tsx` |
| `/lib/workspace-search.ts` | `normalizeSearchText`, `searchWorkspace` | `/components/CommandPalette.tsx` |
| `/lib/workspace-export.ts` | `serializeWorkspaceToBookmarksHtml`, `serializeWorkspaceToJson`, `buildExportFilename`, `triggerBrowserDownload` | `/components/Sidebar.tsx`, `/components/CommandPalette.tsx` |
| `/store/useLinkStore.ts` | `useLinkStore` (`links`, `folders`, `cardDensity`, `highlightedLinkId`, `highlightNonce`, `addLink`, `reorderLink`, `deleteLink`, `restoreDeletedLink`, `syncAuthUser`) | `/app/page.tsx`, `/components/KanbanBoard.tsx`, `/components/Sidebar.tsx`, `/components/AddLinkModal.tsx`, `/components/ChromeTabGroupModal.tsx`, `/components/CommandPalette.tsx`, `/components/AuthControl.tsx` |
| `/lib/firebase-loader.ts` | `loadFirebase`, `getLoadedFirebase` (dynamic singleton loader so Guest users never download Firebase/Firestore/re2js chunks on `/`) | `/components/AuthControl.tsx`, `/store/useLinkStore.ts` |
| `/lib/firebase.ts` | `subscribeToUserWorkspace`, `ensureUserWorkspaceSeededInFirestore`, `createLinkInFirestore`, `updateLinkInFirestore`, `deleteFoldersInFirestore`, plus re-exported `firebase/auth` helpers | `/lib/firebase-loader.ts` (loaded on-demand when signing in or resuming a saved auth session) |
| `/lib/cloud-sync.ts` | `canCreateUnconfirmedLink`, `mergeCloudSnapshotLinks`, `planWorkspaceSeed`, `defaultSeedFolderId`, `chunkWrites`, `runCloudSyncSetup`, `cascadeLinkIds`, `CLOUD_LINK_KEYS`, `buildCloudLinkFields` (pure, no Firebase import) | `/store/useLinkStore.ts`, `/lib/firebase.ts` |
| `/lib/auth-session.ts` | `planAuthTransition` (refresh / sign-out / switch / noop), `AUTH_SESSION_HINT_KEY`, `hasSyncAuthSessionHint`, `setAuthSessionHint`, `clearStaleSignedInSnapshotCaches`, `hasIndexedDbAuthSession`, `detectSavedAuthSession` | `/store/useLinkStore.ts`, `/components/AuthControl.tsx` |
| `/lib/workspace-storage.ts` | `loadGuestWorkspace`, `loadWorkspace`, `saveWorkspace`, `parseWorkspaceData`, `GUEST_WORKSPACE_KEY`, `LEGACY_GUEST_UID_PATTERN`, `isGuestWorkspaceStorageKey`, `loadSeededGuestIds`, `recordSeededGuestIds` | `/store/useLinkStore.ts`, `/lib/auth-session.ts` (guest workspace in browser `localStorage`; signed-in snapshot cache; per-uid seeded guest-id ledger) |
| `/lib/safe-fetch.ts` | `safeFetch`, `isBlockedAddress`, `SafeFetchError` | `/lib/scraper.ts`, `/lib/cjk-translate-server.ts` |
| `/lib/api-route.ts` | `readJsonBody` (64 KB cap, Content-Type check -> 415/413/400), `apiError`, `MAX_JSON_BODY_BYTES` | `/app/api/**` |
| `/lib/rate-limit.ts` | `createTokenBucket`, `clientIpFromHeaders`, `tooManyRequests` | `/app/api/**` |
| `/lib/rubber-band.ts` | `rubberBand`, `rubberBandToWindow` (DragOverlay modifier), `RUBBER_BAND_LIMIT` | `/components/WorkspaceDndProvider.tsx` |

### Firestore Data Hierarchy
- `/users/{userId}` — User profile document (`UserProfile`).
- `/users/{userId}/folders/{folderId}` — User-scoped Tab Group folders (`user_id == userId`).
- `/users/{userId}/links/{linkId}` — User-scoped saved tabs (`user_id == userId`, `folder_id` referencing `/users/{userId}/folders/{folderId}`).
- Legacy top-level `/folders` and `/links` documents owned by `{userId}` are read+delete only in `firestore.rules` and are automatically migrated once via `migrateLegacyRootWorkspaceIfNeeded` in `/lib/firebase.ts`.

---

## 2. Production Quality Gates (`addyosmani/agent-skills`)

1. **Single Source of Truth for Domain & HTML Parsing**:
   - Always use `decodeHtmlEntities`, `isPlaceholderLikeTitle`, `normalizeLinkUrlKey`, `extractYouTubeVideoIdFromUrl`, and `resolveYouTubeChannelFromLink` from `/lib/kanban-rules.ts`. Never re-implement URL/YouTube/HTML-entity regex parsers inside UI components, scrapers, or stores.
2. **Server-Side CJK Title Translation**:
   - CJK title translation resides strictly in `/lib/cjk-translate-server.ts` with an LRU memory cache and uses Google's keyless GTX endpoint through `safeFetch` (no `GEMINI_API_KEY` or Gemini SDK is used). `/api/translate` caps requests at 20 titles (≤300 chars each) and enforces per-IP rate limiting.
3. **Deduplicated Multi-MIME Drag & Paste**:
   - Browsers populate `text/uri-list`, `text/plain`, `URL`, and `text/html` simultaneously for a single dragged tab. `/lib/tab-group-drop.ts` deduplicates across all MIME payloads by `normalizeLinkUrlKey` before dispatching `addLink`, and `/store/useLinkStore.ts` guards concurrent adds with `inFlightAddByUrlKey`.
4. **Immediate Visual Feedback on Tab Insertion**:
   - Adding a tab sets `highlightedLinkId` in `/store/useLinkStore.ts` and inserts the card at its exact `target_link_id` / `position` slot. `/components/KanbanBoard.tsx` scrolls the card into view, focuses the DOM node, and renders a 3.2-second accent highlight ring.
5. **Client-Side Workspace, Stateless Server**:
   - The server stores no workspace data: guests persist in browser `localStorage` (`/lib/workspace-storage.ts`, written by the `useLinkStore` subscriber), signed-in users in Firestore. The only server routes are the stateless `/api/scrape` and `/api/translate`; there is no guest cookie or identity header.
   - Firestore snapshots re-apply `pendingReorderOverrides` so a drag that is still inside its window is never undone by a stale snapshot.
   - `placeNewLinkInLane` in `/lib/kanban-rules.ts` is the single placement rule used by `addLink` (explicit `target_link_id`/`position` inside the lane, else after the last same-source tab, else end of the lane). `addLink` validates the URL with `parseHttpUrl` (http/https only, dot-less hosts like `localhost:3000` allowed) before any network call and gets metadata from `POST /api/scrape` with a local fallback.
6. **Never Auto-Delete Saved Tabs**:
   - `normalizeLinkUrlKey` lowercases only the host and keeps userinfo, non-default port, path, query values and the full fragment (bit.ly codes, Gmail `#inbox/<id>`, SPA `#/route`, `localhost:3000` vs `:5173`, `mailto:` addresses stay distinct); only real trackers (`utm_*`, `fbclid`, `gclid`, …) are stripped. Duplicates are blocked only when *adding* a tab; `consolidateLinksAcrossGroups`/`deduplicateLinks` merely hide twins in memory and their removed lists must never be hard-deleted. When the URL is already saved, `addLink` stores nothing new (it only highlights/moves the existing tab or enriches its placeholder title).
   - The guest `localStorage` workspace (`tabflow_guest_workspace_v1`) is saved together with the hidden duplicate twins (`hiddenGuestDuplicates` in the store), so in-memory consolidation never deletes a stored tab. A corrupt/wrong-shape value (including wrong-typed fields) is copied to a unique `<key>.corrupt-<ts>[-n]` key (an existing copy holding the identical value is reused instead of creating another; the original key is left as-is until the next real change) and the user sees an error; if that copy fails, or `localStorage` cannot be read, guest writes are blocked for the session and never overwrite the stored value. A failed save (quota/privacy mode) keeps the previous value and shows an error. A `storage` event from another tab reloads the guest workspace. The legacy per-guest snapshot (`tabflow_workspace_snapshot_v1:<tabflow_uid>`) is adopted once when the guest key is empty and is never deleted; guest data that only existed in the old server JSON store cannot be migrated.
   - Deleting a Tab Group removes its whole subtree (`getDescendantFolderIds`), locally and in Firestore (one `deleteFoldersInFirestore` batch that also deletes cloud twins hidden by consolidation, via `cascadeLinkIds`).
7. **Signed-in Cloud Sync (`/lib/cloud-sync.ts`, `/lib/auth-session.ts`, `firestore.rules`)**:
   - Only `onAuthStateChanged` starts a workspace session. `syncAuthUser` follows `planAuthTransition`: a repeated call for the same uid only refreshes the user summary (never re-seeds/re-subscribes); a uid change bumps the session token, stops the old listener and resets all per-session Sets/`pendingReorderOverrides`; a still-signed-out (null → null) call changes nothing; sign-out (and leaving a uid) removes that user's snapshot cache from `localStorage`. Every async path (`addLink`, `createFolder*`, rollbacks, listener callbacks) checks `isActiveWorkspace(uid, token)` (uid *and* session token) after each `await`, so results never land in another workspace or a later session of the same uid.
   - A links snapshot may restore (re-write) a local link only if this device created it and no snapshot has confirmed it yet (`canCreateUnconfirmedLink`: in `pendingLocalCreateIds`, never an id in `everSeenCloudIds`): tabs deleted on another device or present only in the cached snapshot are dropped, never resurrected (`mergeCloudSnapshotLinks`, and the pending-reorder retention in the snapshot callback). The same rule gates `syncReorderedLinksInFirestore`: any other moved tab is only `updateDoc`-ed (full `setDoc` fallback only if the document still exists); when it is gone the call returns false and the store drops the tab.
   - Guest → cloud seeding (`planWorkspaceSeed`) merges by id and `normalizeLinkUrlKey` into a non-empty cloud workspace (hidden twins included, no visible duplicates, no empty duplicate groups), skips guest ids already uploaded to that uid (`tabflow_seeded_guest_ids_v1:<uid>` ledger, so a tab deleted in the cloud is not re-uploaded; recorded only when `ensureUserWorkspaceSeededInFirestore` resolves true and the session is not stale), and is written with `writeBatch` (≤500 ops per chunk, folders first). An anonymous account being left for another uid is merged the same way. `runCloudSyncSetup` always subscribes, even if the profile or seed step fails (the failure is shown as a notice).
   - Snapshot listener errors never throw inside the SDK callback: they set `isCloudSynced: false` and show a notice. A failed cloud write of a new tab is reported to the user. Lane siblings renumbered by an insert are synced (`changedOrderLinks` → `syncReorderedLinksInFirestore`). Malformed numeric Firestore fields map to defaults, and the signed-in cache is loaded with `quarantine: false` (it is rebuildable).
   - Anonymous users upgrade to Google with `linkWithPopup` (same uid; the Google name/photo replace the 'Guest User' profile); if the Google account already exists (`auth/credential-already-in-use` or `auth/email-already-in-use`), `signInWithCredential` switches to it and seeding merges the anonymous workspace. Signing out an anonymous user asks for confirmation.
   - Every Firestore link write goes through `buildCloudLinkFields` (`CLOUD_LINK_KEYS` stays in lockstep with `linkKeys()` in `firestore.rules`, including `channel_name`, `video_duration`, `tags`). `firestore.rules` enforces strict `hasOnly`, immutable `url`/`user_id`/`createdAt`, `updatedAt == request.time`, http(s) URL checks, and read+delete-only legacy root collections. No per-link `exists()` is used so ≤500-op seed batches never hit Firestore's 20-read batch limit. Run `npm run test:rules` to verify against the Firestore emulator.
8. **Server Outbound Fetch Guard, Abuse Limits & Security Headers**:
   - Every server-side outbound HTTP request goes through `safeFetch` in `/lib/safe-fetch.ts`: each hop is resolved with c-ares (`Resolver`, bounded timeout, cancelled on deadline — never `dns.lookup` on the libuv threadpool), *every* resolved address must be public (private/loopback/link-local/metadata/CGNAT/reserved IPv4; IPv6 only `2000::/3` minus Teredo/6to4/documentation, so mapped/NAT64/ULA are rejected), the connection is pinned to the validated address (IPv4 preferred first), redirects are manual and re-checked (≤3 hops, GET only), one deadline covers DNS + hops + body read, the body is capped at 512 KB after decompression, and each call passes a content-type allowlist. Never call global `fetch` on the server.
   - Scrape failures (blocked, timeout, non-2xx, wrong type, …) all return one generic degraded result; `resolveAbsoluteUrl` returns only http(s) URLs. Route handlers parse bodies with `readJsonBody` (415 on non-JSON Content-Type, 413 over `MAX_JSON_BODY_BYTES` = 64 KB, 400 on bad JSON), enforce per-IP token buckets (`createTokenBucket` in `/lib/rate-limit.ts`, per-instance in-memory — document platform-level limits for multi-instance deploys), and return generic errors via `apiError`.
   - `next.config.ts` disables `X-Powered-By` and sets `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and a static `Content-Security-Policy` (`frame-ancestors 'none'`). Because Next App Router emits inline RSC scripts, `script-src` uses `'unsafe-inline'` and must **never** add `'sha256-...'` hashes (hashes disable `'unsafe-inline'` in CSP2+ browsers and break hydration; moving off `'unsafe-inline'` requires per-request nonces via middleware).
9. **Verification Gate**:
   - Run `npm run predeploy:check` (`npm run typecheck && npm run lint && npm run build`) and `npm test` (plus `npm run test:rules` when modifying `firestore.rules`) before deployment.

---

## 3. YAGNI & Anti-Redundancy Rules (`DietrichGebert/ponytail`)

- **No Dead Files or Unused Hooks**: Never leave scaffolded template files (such as unused `/hooks/*`, unused `cn()` wrappers, or `DRAFT_*` files) in the repository.
- **No Speculative Abstractions**: Do not add unused state fields, union variants that are never constructed, or redundant network probes on startup.
- **Consolidate Before Writing**: Before adding a helper function, check `/.codegraph/graph.json` and `/lib/kanban-rules.ts` to reuse existing pure functions.

---

## 4. Free Web Deployment Guide & Checklist

### Pre-Flight Verification
Run the automated pre-deploy check locally or in CI:
```bash
npm run predeploy:check && npm test
```

### Option A: Vercel (Free Hobby Tier — Recommended)
1. Push your project to a GitHub repository.
2. Go to [vercel.com/new](https://vercel.com/new) and import the repository.
3. Click **Deploy**. No server-side API keys or persistent disk are required: guest workspaces live in each browser's `localStorage`, signed-in users sync directly to Firebase Firestore, and CJK title translation uses the keyless Google GTX endpoint.

### Option B: Google Cloud Run (Free Tier — Native GCP)
1. Ensure the Google Cloud CLI (`gcloud`) is authenticated with project `cotuong-d864b`.
2. Deploy directly using the included multi-stage `Dockerfile` (uses `npm ci` with the committed `package-lock.json`):
   ```bash
   gcloud run deploy tabflow \
     --source . \
     --region asia-southeast1 \
     --allow-unauthenticated
   ```

### Option C: Render or Koyeb (Free Docker Web Service)
1. Create a new **Web Service** on [Render](https://render.com) or [Koyeb](https://www.koyeb.com) connected to your GitHub repo.
2. Select **Docker** as the runtime (uses `/Dockerfile` listening on `PORT=3000`).
3. Choose the **Free** instance plan and deploy (no extra environment variables required).

### Post-Deploy Checklist: Firebase Auth, Firestore & GCP Hardening
1. **Authorize Your Production Domain for Google Sign-In**:
   - Open [Firebase Console](https://console.firebase.google.com/project/cotuong-d864b/authentication/settings) → **Authentication** → **Settings** → **Authorized domains**.
   - Click **Add domain** and add your new production domain (e.g., `your-project.vercel.app`, `*.run.app`, or your custom domain).
2. **Deploy the Hardened Firestore Security Rules**:
   - Run `firebase deploy --only firestore:rules` (or paste `firestore.rules` in the Firebase Console) targeting database `ai-studio-tabflow-dc350772-7f9b-4fa9-b288-24019f53c63b` in project `cotuong-d864b`.
3. **Restrict Firebase Web API Key & Enable App Check (SEC-12)**:
   - In GCP Console → **APIs & Services** → **Credentials**, restrict the web API key (`firebase-applet-config.json`) to your production HTTP referrers (`https://<your-domain>/*`, plus `http://localhost:3000/*` for dev).
   - In Firebase Console → **App Check**, enable reCAPTCHA Enterprise / v3 enforcement for Firestore and Authentication on production domains.
4. **Platform-Level Rate Limiting**:
   - `/lib/rate-limit.ts` enforces per-instance in-memory rate limits on `/api/scrape` and `/api/translate`. For multi-instance or public high-traffic deployments, also configure edge/WAF rate limiting on `/api/*`.
