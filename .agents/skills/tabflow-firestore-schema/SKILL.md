---
name: tabflow-firestore-schema
description: >-
  Safely evolve TabFlow's Firestore document schemas, field caps, colors, or
  security rules across client TypeScript types, cloud sync, storage, export,
  and firestore.rules. Use whenever modifying Folder, LinkItem, user profile
  fields, TAB_GROUP_COLORS, order_index bounds, or firestore.rules.
---

# TabFlow Firestore Schema & Rules Lockstep

TabFlow shares Firebase project `cotuong-d864b` with server-only Fridge-Keeper collections and enforces strict `hasOnly()`/`hasAll()`, enum, and UTF-8 byte caps in `firestore.rules`. Any uncoordinated edit between TypeScript and `firestore.rules` causes silent cloud write rejections or weakens tenant isolation.

## Checklist

1. **Preserve the global default-deny catch-all** in `firestore.rules`:
   `match /{document=**} { allow read, write: if false; }` MUST stay intact so shared-project server-only collections remain inaccessible from browsers.

2. **Update every coupled layer in lockstep**:
   - `lib/types.ts` — `Folder`, `LinkItem`, `TAB_GROUP_COLORS`, `LinkStatus`, `MAX_LINK_*`, `MAX_DISPLAY_NAME_LENGTH`.
   - `lib/kanban-rules.ts` — `MAX_FOLDER_NAME_BYTES` and input sanitization helpers (remember Firestore byte limits apply to UTF-8 bytes, not UTF-16 `.length`).
   - `lib/cloud-sync.ts` — `buildCloudFolderFields`, `buildCloudLinkFields`, `clampOrderIndex`, `clampReadingMinutes`, `sanitizeTags`, `sanitizeFavicon`.
   - `lib/firebase.ts` — Firestore read/write mappers, update patches, and validation helpers.
   - `firestore.rules` — `profileKeys()` / `isValidUserProfile`, `folderKeys()` / `requiredFolderKeys()` / `isValidFolder`, `linkKeys()` / `requiredLinkKeys()` / `isValidLink`, and `changedKeys()` allowlists on `allow update`.
   - `lib/workspace-storage.ts` & `lib/workspace-export.ts` — localStorage persistence and bookmark export/import round-trips.
   - `tests/cloud-sync.test.ts` — unit tests covering new/changed fields, UTF-8 edge cases, and `order_index` bounds.

3. **Run the parity checker script**:
   Run [check-schema-parity.mjs](./scripts/check-schema-parity.mjs):
   ```bash
   node .agents/skills/tabflow-firestore-schema/scripts/check-schema-parity.mjs
   ```
   It parses `lib/types.ts`, `lib/kanban-rules.ts`, and `firestore.rules` and exits non-zero if any field cap, color list, status enum, `order_index` bound, or the global default-deny rule drifts.

4. **Validate rules syntax and unit tests**:
   ```bash
   npm run lint
   npm test
   ```
   `npm run lint` runs `@firebase/eslint-plugin-security-rules` against `firestore.rules`.

5. **Deployment note**:
   When `firestore.rules` changes, coordinate deploying rules (`firebase deploy --only firestore:rules`) before or alongside client releases that write new fields/values.
