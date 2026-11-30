'use client';

import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  initializeAuth,
  getAuth,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  type Auth,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  Timestamp,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import {
  Folder,
  LinkItem,
  LinkStatus,
  TAB_GROUP_COLORS,
  TabGroupColor,
} from './types';
import { isLegacyMockLink, isLegacySeedFolder } from './kanban-rules';
import {
  cascadeLinkIds,
  chunkWrites,
  defaultSeedFolderId,
  planWorkspaceSeed,
} from './cloud-sync';

// Initialize Firebase App & Services
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

function initClientAuth(): Auth {
  if (typeof window === 'undefined') {
    return getAuth(app);
  }
  try {
    return initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence],
    });
  } catch {
    return getAuth(app);
  }
}

export const auth = initClientAuth();
export { browserPopupRedirectResolver };
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Validation Constants synchronized with firebase-blueprint.json & firestore.rules
export const BLUEPRINT_ID_PATTERN = '^[a-zA-Z0-9_\\-]+$';
export const BLUEPRINT_ID_REGEX = new RegExp(BLUEPRINT_ID_PATTERN);
export const MAX_ID_LENGTH = 128;
export const MAX_DISPLAY_NAME_LENGTH = 80;
export const MAX_FOLDER_NAME_LENGTH = 120;
export const MAX_LINK_URL_LENGTH = 2048;
export const MAX_LINK_DOMAIN_LENGTH = 255;
export const MAX_LINK_TITLE_LENGTH = 300;
export const MAX_LINK_DESCRIPTION_LENGTH = 1000;

const ALLOWED_COLORS: readonly TabGroupColor[] = TAB_GROUP_COLORS;

const ALLOWED_STATUSES: LinkStatus[] = [
  LinkStatus.UNREAD,
  LinkStatus.READING,
  LinkStatus.ARCHIVED,
];

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function sanitizeId(rawId: string, prefix = 'id'): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, MAX_ID_LENGTH);
  if (!cleaned || !BLUEPRINT_ID_REGEX.test(cleaned)) {
    return `${prefix}-${Date.now()}`;
  }
  return cleaned;
}

export function sanitizeFolderName(name: string): string {
  const trimmed = name.trim().slice(0, MAX_FOLDER_NAME_LENGTH);
  return trimmed.length > 0 ? trimmed : 'Untitled Group';
}

export function sanitizeColor(color?: TabGroupColor): TabGroupColor {
  if (color && ALLOWED_COLORS.includes(color)) {
    return color;
  }
  return 'blue';
}

export function sanitizeStatus(status?: LinkStatus): LinkStatus {
  if (status && ALLOWED_STATUSES.includes(status)) {
    return status;
  }
  return LinkStatus.UNREAD;
}

function timestampToIso(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val.length > 0) {
    return val;
  }
  return new Date().toISOString();
}

export function canSyncWithFirestore(user?: {
  uid?: string | null;
  emailVerified?: boolean;
  isAnonymous?: boolean;
} | null): boolean {
  const target = user ?? auth.currentUser;
  return Boolean(target);
}

export async function upsertUserProfileInFirestore(user: {
  uid: string;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
  isAnonymous?: boolean;
}): Promise<void> {
  if (!canSyncWithFirestore(user)) return;
  const uid = sanitizeId(user.uid, 'usr');
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  const defaultLabel = user.isAnonymous ? 'Guest User' : 'TabFlow User';
  const displayName =
    (user.displayName || defaultLabel)
      .trim()
      .slice(0, MAX_DISPLAY_NAME_LENGTH) || defaultLabel;
  const photoURL = (user.photoURL || '').trim().slice(0, MAX_LINK_URL_LENGTH);

  let exists = false;
  let existingDisplayName = '';
  let existingPhotoURL = '';

  try {
    const snap = await getDoc(userRef);
    exists = snap.exists();
    if (exists) {
      const data = snap.data();
      existingDisplayName =
        typeof data?.displayName === 'string' ? data.displayName : '';
      existingPhotoURL =
        typeof data?.photoURL === 'string' ? data.photoURL : '';
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  if (!exists) {
    try {
      await setDoc(userRef, {
        uid,
        displayName,
        photoURL,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, userPath);
    }
  } else if (
    existingDisplayName !== displayName ||
    existingPhotoURL !== photoURL
  ) {
    try {
      await updateDoc(userRef, {
        displayName,
        photoURL,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, userPath);
    }
  }
}

const knownCloudFolderIds = new Set<string>();
const knownCloudLinkIds = new Set<string>();
const cloudDocIdByLinkId = new Map<string, string>();
const rawCreatedAtByDocId = new Map<string, unknown>();
let hasLoadedCloudFolders = false;
let hasLoadedCloudLinks = false;
// Raw links of the latest snapshot, including twins hidden by consolidation in the store.
let latestCloudLinks: LinkItem[] = [];
const migratedUserIds = new Set<string>();

function resolveCurrentSafeUid(explicitUid?: string): string | null {
  const raw = explicitUid || auth.currentUser?.uid;
  if (!raw) return null;
  return sanitizeId(raw, 'usr');
}

/**
 * Automatically migrates any folders and links owned by `safeUid` from legacy
 * top-level `/folders` and `/links` collections into `/users/{safeUid}/folders`
 * and `/users/{safeUid}/links`, then cleans up the legacy root documents.
 */
export async function migrateLegacyRootWorkspaceIfNeeded(
  uid: string
): Promise<void> {
  if (!canSyncWithFirestore(auth.currentUser)) return;
  const safeUid = sanitizeId(uid, 'usr');
  if (migratedUserIds.has(safeUid)) return;
  migratedUserIds.add(safeUid);

  try {
    const legacyFoldersSnap = await getDocs(
      query(collection(db, 'folders'), where('user_id', '==', safeUid))
    );
    const legacyLinksSnap = await getDocs(
      query(collection(db, 'links'), where('user_id', '==', safeUid))
    );

    if (legacyFoldersSnap.empty && legacyLinksSnap.empty) {
      return;
    }

    const validSubFolderIds = new Set<string>();

    // 1. Migrate legacy folders into /users/{safeUid}/folders/{folderId}
    for (let i = 0; i < legacyFoldersSnap.docs.length; i++) {
      const docSnap = legacyFoldersSnap.docs[i];
      const d = docSnap.data();
      const folderObj: Folder = {
        id: String(d.id || docSnap.id),
        user_id: safeUid,
        name: String(d.name || 'Tab đã lưu'),
        parent_id: null,
        order_index: Number(d.order_index ?? i),
        color: sanitizeColor(d.color as TabGroupColor),
        collapsed: Boolean(d.collapsed),
      };

      if (isLegacySeedFolder(folderObj) && legacyLinksSnap.empty) {
        await deleteDoc(doc(db, 'folders', docSnap.id)).catch(() => {});
        continue;
      }

      const folderId = sanitizeId(folderObj.id, 'fld');
      const subFolderRef = doc(db, 'users', safeUid, 'folders', folderId);
      const existingSubSnap = await getDoc(subFolderRef);

      if (!existingSubSnap.exists()) {
        await setDoc(subFolderRef, {
          id: folderId,
          user_id: safeUid,
          name: sanitizeFolderName(folderObj.name),
          color: sanitizeColor(folderObj.color),
          collapsed: Boolean(folderObj.collapsed),
          order_index: Math.max(
            0,
            Math.min(10000, Math.round(Number(folderObj.order_index) || i))
          ),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      validSubFolderIds.add(folderId);
      knownCloudFolderIds.add(folderId);
    }

    // 2. Ensure a fallback folder exists if legacy links exist without a migrated folder
    let fallbackFolderId = Array.from(validSubFolderIds)[0] || '';
    if (!legacyLinksSnap.empty && !fallbackFolderId) {
      fallbackFolderId = sanitizeId(`fld-${safeUid.slice(0, 8)}-default`, 'fld');
      const fallbackRef = doc(db, 'users', safeUid, 'folders', fallbackFolderId);
      const fallbackSnap = await getDoc(fallbackRef);
      if (!fallbackSnap.exists()) {
        await setDoc(fallbackRef, {
          id: fallbackFolderId,
          user_id: safeUid,
          name: 'Tab đã lưu',
          color: 'blue',
          collapsed: false,
          order_index: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      validSubFolderIds.add(fallbackFolderId);
      knownCloudFolderIds.add(fallbackFolderId);
    }

    // 3. Migrate legacy links into /users/{safeUid}/links/{linkId}
    for (let i = 0; i < legacyLinksSnap.docs.length; i++) {
      const docSnap = legacyLinksSnap.docs[i];
      const d = docSnap.data();

      if (isLegacyMockLink(d)) {
        await deleteDoc(doc(db, 'links', docSnap.id)).catch(() => {});
        continue;
      }

      const linkId = sanitizeId(String(d.id || docSnap.id), 'lnk');
      const candidateFolderId = d.folder_id
        ? sanitizeId(String(d.folder_id), 'fld')
        : fallbackFolderId;

      let resolvedFolderId = candidateFolderId;
      if (!validSubFolderIds.has(resolvedFolderId)) {
        const checkFolderRef = doc(
          db,
          'users',
          safeUid,
          'folders',
          resolvedFolderId
        );
        const checkFolderSnap = await getDoc(checkFolderRef);
        if (!checkFolderSnap.exists()) {
          resolvedFolderId =
            fallbackFolderId ||
            sanitizeId(`fld-${safeUid.slice(0, 8)}-default`, 'fld');
          const ensureRef = doc(
            db,
            'users',
            safeUid,
            'folders',
            resolvedFolderId
          );
          const ensureSnap = await getDoc(ensureRef);
          if (!ensureSnap.exists()) {
            await setDoc(ensureRef, {
              id: resolvedFolderId,
              user_id: safeUid,
              name: 'Tab đã lưu',
              color: 'blue',
              collapsed: false,
              order_index: 0,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
        validSubFolderIds.add(resolvedFolderId);
        knownCloudFolderIds.add(resolvedFolderId);
      }

      const subLinkRef = doc(db, 'users', safeUid, 'links', linkId);
      const existingLinkSnap = await getDoc(subLinkRef);
      if (!existingLinkSnap.exists()) {
        const safeUrl =
          String(d.url || 'https://example.com')
            .trim()
            .slice(0, MAX_LINK_URL_LENGTH) || 'https://example.com';
        const safeDomain =
          String(d.domain || 'example.com')
            .trim()
            .slice(0, MAX_LINK_DOMAIN_LENGTH) || 'example.com';
        const safeTitle =
          String(d.title || safeDomain || 'Saved Tab')
            .trim()
            .slice(0, MAX_LINK_TITLE_LENGTH) || 'Saved Tab';
        const safeDescription = String(d.description || '').slice(
          0,
          MAX_LINK_DESCRIPTION_LENGTH
        );
        const safeImageUrl = String(d.image_url || '')
          .trim()
          .slice(0, MAX_LINK_URL_LENGTH);
        const safeFavicon =
          String(d.favicon || '/favicon.ico')
            .trim()
            .slice(0, MAX_LINK_URL_LENGTH) || '/favicon.ico';

        await setDoc(subLinkRef, {
          id: linkId,
          user_id: safeUid,
          folder_id: resolvedFolderId,
          url: safeUrl,
          domain: safeDomain,
          title: safeTitle,
          description: safeDescription,
          image_url: safeImageUrl,
          favicon: safeFavicon,
          status: sanitizeStatus(d.status as LinkStatus),
          order_index: Math.max(
            0,
            Math.min(10000, Math.round(Number(d.order_index) || i))
          ),
          reading_minutes: Math.max(
            1,
            Math.min(1000, Math.round(Number(d.reading_minutes) || 5))
          ),
          scrape_status:
            d.scrape_status === 'degraded' || d.scrape_status === 'manual'
              ? d.scrape_status
              : 'ok',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      knownCloudLinkIds.add(linkId);

      // Delete legacy root link after copying to /users/{safeUid}/links/{linkId}
      await deleteDoc(doc(db, 'links', docSnap.id)).catch(() => {});
    }

    // 4. Delete legacy root folders after links have been migrated
    for (const docSnap of legacyFoldersSnap.docs) {
      await deleteDoc(doc(db, 'folders', docSnap.id)).catch(() => {});
    }
  } catch (error) {
    console.warn('Legacy root workspace migration warning:', error);
  }
}

const finiteOr = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

// Shared by the seeding read and the snapshot listener. A malformed numeric field falls
// back to its default: NaN would be cached as null and fail the cache shape check.
function mapFolderDoc(docId: string, d: DocumentData, safeUid: string): Folder {
  return {
    id: String(d.id || docId),
    user_id: String(d.user_id || safeUid),
    name: String(d.name || 'Untitled'),
    parent_id: null,
    order_index: finiteOr(d.order_index ?? 0, 0),
    color: sanitizeColor(d.color as TabGroupColor),
    collapsed: Boolean(d.collapsed),
  };
}

function mapLinkDoc(docId: string, d: DocumentData, safeUid: string): LinkItem {
  return {
    id: String(d.id || docId),
    user_id: String(d.user_id || safeUid),
    folder_id: d.folder_id ? String(d.folder_id) : null,
    url: String(d.url || ''),
    domain: String(d.domain || ''),
    title: String(d.title || ''),
    description: String(d.description || ''),
    image_url: d.image_url ? String(d.image_url) : null,
    favicon: String(d.favicon || ''),
    status: sanitizeStatus(d.status as LinkStatus),
    order_index: finiteOr(d.order_index ?? 0, 0),
    reading_minutes: finiteOr(d.reading_minutes ?? 5, 5),
    tags: [],
    scrape_status:
      d.scrape_status === 'degraded' || d.scrape_status === 'manual'
        ? d.scrape_status
        : 'ok',
    created_at: timestampToIso(d.createdAt),
    updated_at: timestampToIso(d.updatedAt),
  };
}

/**
 * Merges the stored guest workspace (incl. hidden twins) into the signed-in cloud
 * workspace (see `planWorkspaceSeed`). Writes are atomic per ≤500-op batch with folders
 * first, so a failure never leaves links pointing at missing folders; a rerun finishes
 * the rest because the plan skips ids/URLs already in the cloud. Throws on failure.
 * Resolves true once every planned guest folder/link is in the cloud (also when nothing
 * needed uploading), and false when no seed was attempted (no signed-in Firestore user),
 * so the caller must not record the guest ids as seeded.
 */
export async function ensureUserWorkspaceSeededInFirestore(
  uid: string,
  seedFolders: Folder[],
  seedLinks: LinkItem[],
  alreadySeededIds: ReadonlySet<string> = new Set()
): Promise<boolean> {
  if (
    !canSyncWithFirestore(auth.currentUser) ||
    auth.currentUser?.uid !== uid
  ) {
    return false;
  }
  const safeUid = sanitizeId(uid, 'usr');

  await migrateLegacyRootWorkspaceIfNeeded(safeUid);

  const userFoldersCollectionPath = `users/${safeUid}/folders`;
  let cloudFolders: Folder[] = [];
  let cloudLinks: LinkItem[] = [];
  try {
    const [existingFoldersSnap, existingLinksSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'users', safeUid, 'folders'),
          where('user_id', '==', safeUid)
        )
      ),
      getDocs(
        query(
          collection(db, 'users', safeUid, 'links'),
          where('user_id', '==', safeUid)
        )
      ),
    ]);
    cloudFolders = existingFoldersSnap.docs.map((docSnap) =>
      mapFolderDoc(docSnap.id, docSnap.data(), safeUid)
    );
    cloudLinks = existingLinksSnap.docs.map((docSnap) =>
      mapLinkDoc(docSnap.id, docSnap.data(), safeUid)
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, userFoldersCollectionPath);
  }

  const plan = planWorkspaceSeed(
    { folders: seedFolders, links: seedLinks },
    { folders: cloudFolders, links: cloudLinks },
    safeUid,
    alreadySeededIds
  );
  if (plan.folders.length === 0 && plan.links.length === 0) return true;

  const folderIdMap = new Map<string, string>();
  const ops: Array<{
    kind: 'folder' | 'link';
    id: string;
    data: Record<string, unknown>;
  }> = [];

  for (const f of plan.folders) {
    const newFolderId = sanitizeId(f.id, 'fld');
    folderIdMap.set(f.id, newFolderId);
    ops.push({
      kind: 'folder',
      id: newFolderId,
      data: {
        id: newFolderId,
        user_id: safeUid,
        name: sanitizeFolderName(f.name),
        color: sanitizeColor(f.color),
        collapsed: Boolean(f.collapsed),
        order_index: f.order_index,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const l of plan.links) {
    const mappedFolderId =
      folderIdMap.get(l.folder_id ?? '') ?? sanitizeId(l.folder_id ?? '', 'fld');
    const newLinkId = sanitizeId(l.id, 'lnk');
    ops.push({
      kind: 'link',
      id: newLinkId,
      data: {
        id: newLinkId,
        user_id: safeUid,
        folder_id: mappedFolderId,
        url: (l.url || 'https://example.com').slice(0, MAX_LINK_URL_LENGTH),
        domain: (l.domain || 'example.com').slice(0, MAX_LINK_DOMAIN_LENGTH),
        title: (l.title || l.domain || 'Saved Tab').slice(
          0,
          MAX_LINK_TITLE_LENGTH
        ),
        description: (l.description || '').slice(
          0,
          MAX_LINK_DESCRIPTION_LENGTH
        ),
        image_url: (l.image_url || '').slice(0, MAX_LINK_URL_LENGTH),
        favicon: (l.favicon || '/favicon.ico').slice(0, MAX_LINK_URL_LENGTH),
        status: sanitizeStatus(l.status),
        order_index: l.order_index,
        reading_minutes: Math.max(
          1,
          Math.min(1000, Math.round(Number(l.reading_minutes) || 5))
        ),
        scrape_status:
          l.scrape_status === 'degraded' || l.scrape_status === 'manual'
            ? l.scrape_status
            : 'ok',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  try {
    for (const chunk of chunkWrites(ops)) {
      const batch = writeBatch(db);
      for (const op of chunk) {
        const collectionName = op.kind === 'folder' ? 'folders' : 'links';
        batch.set(doc(db, 'users', safeUid, collectionName, op.id), op.data);
      }
      await batch.commit();
      for (const op of chunk) {
        (op.kind === 'folder' ? knownCloudFolderIds : knownCloudLinkIds).add(op.id);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${safeUid}`);
  }
  return true;
}

export interface FirestoreSnapshotMeta {
  hasPendingWrites: boolean;
  fromCache: boolean;
}

/**
 * Subscribes to the user's folders and links. Listener errors (e.g. permission-denied,
 * revoked token) are logged and passed to `onError` instead of being thrown inside the
 * SDK callback, where nothing could catch them.
 */
export function subscribeToUserWorkspace(
  uid: string,
  onFoldersChange: (folders: Folder[]) => void,
  onLinksChange: (links: LinkItem[], meta: FirestoreSnapshotMeta) => void,
  onError: (error: unknown) => void
): () => void {
  const safeUid = sanitizeId(uid, 'usr');

  knownCloudFolderIds.clear();
  knownCloudLinkIds.clear();
  cloudDocIdByLinkId.clear();
  rawCreatedAtByDocId.clear();
  latestCloudLinks = [];
  hasLoadedCloudFolders = false;
  hasLoadedCloudLinks = false;

  void migrateLegacyRootWorkspaceIfNeeded(safeUid);

  const foldersQuery = query(
    collection(db, 'users', safeUid, 'folders'),
    where('user_id', '==', safeUid)
  );
  const linksQuery = query(
    collection(db, 'users', safeUid, 'links'),
    where('user_id', '==', safeUid)
  );

  let latestRawFolders: Array<{ docId: string; folder: Folder }> = [];
  let latestRealLinks: LinkItem[] = [];
  let hasLoadedFolders = false;
  let hasLoadedLinks = false;
  const deletedFolderDocIds = new Set<string>();
  const deletedLinkDocIds = new Set<string>();

  const emitCleanedFolders = () => {
    if (!hasLoadedFolders) return;
    if (!hasLoadedLinks) {
      const nonSeedFolders = latestRawFolders
        .filter((entry) => !isLegacySeedFolder(entry.folder))
        .map((entry) => entry.folder);
      onFoldersChange(nonSeedFolders);
      return;
    }

    const usedFolderIds = new Set(
      latestRealLinks.map((l) => l.folder_id).filter(Boolean)
    );

    const activeFolders: Folder[] = [];
    for (const entry of latestRawFolders) {
      const isLegacyEmptySeed =
        isLegacySeedFolder(entry.folder) &&
        !usedFolderIds.has(entry.folder.id);

      if (isLegacyEmptySeed) {
        if (!deletedFolderDocIds.has(entry.docId)) {
          deletedFolderDocIds.add(entry.docId);
          knownCloudFolderIds.delete(entry.docId);
          void deleteDoc(
            doc(db, 'users', safeUid, 'folders', entry.docId)
          ).catch(() => {});
        }
      } else {
        activeFolders.push(entry.folder);
      }
    }

    onFoldersChange(activeFolders);
  };

  const unsubFolders = onSnapshot(
    foldersQuery,
    (snapshot) => {
      knownCloudFolderIds.clear();
      latestRawFolders = snapshot.docs
        .map((docSnap) => {
          knownCloudFolderIds.add(docSnap.id);
          return {
            docId: docSnap.id,
            folder: mapFolderDoc(docSnap.id, docSnap.data(), safeUid),
          };
        })
        .sort((a, b) => a.folder.order_index - b.folder.order_index);
      hasLoadedFolders = true;
      hasLoadedCloudFolders = true;
      emitCleanedFolders();
    },
    (error) => {
      console.error('Firestore listener error', `users/${safeUid}/folders`, error);
      onError(error);
    }
  );

  const unsubLinks = onSnapshot(
    linksQuery,
    (snapshot) => {
      knownCloudLinkIds.clear();
      cloudDocIdByLinkId.clear();
      const realLinks: LinkItem[] = [];
      for (const docSnap of snapshot.docs) {
        const d = docSnap.data({ serverTimestamps: 'estimate' });
        if (isLegacyMockLink(d)) {
          if (!deletedLinkDocIds.has(docSnap.id)) {
            deletedLinkDocIds.add(docSnap.id);
            void deleteDoc(
              doc(db, 'users', safeUid, 'links', docSnap.id)
            ).catch(() => {});
          }
          continue;
        }
        const resolvedId = String(d.id || docSnap.id);
        knownCloudLinkIds.add(docSnap.id);
        knownCloudLinkIds.add(resolvedId);
        cloudDocIdByLinkId.set(resolvedId, docSnap.id);
        cloudDocIdByLinkId.set(docSnap.id, docSnap.id);
        if (d.createdAt instanceof Timestamp) {
          rawCreatedAtByDocId.set(docSnap.id, d.createdAt);
          rawCreatedAtByDocId.set(resolvedId, d.createdAt);
        }
        realLinks.push(mapLinkDoc(docSnap.id, d, safeUid));
      }
      realLinks.sort((a, b) => a.order_index - b.order_index);
      latestRealLinks = realLinks;
      latestCloudLinks = realLinks;
      hasLoadedLinks = true;
      hasLoadedCloudLinks = true;
      onLinksChange(realLinks, {
        hasPendingWrites: snapshot.metadata.hasPendingWrites,
        fromCache: snapshot.metadata.fromCache,
      });
      emitCleanedFolders();
    },
    (error) => {
      console.error('Firestore listener error', `users/${safeUid}/links`, error);
      onError(error);
    }
  );

  return () => {
    unsubFolders();
    unsubLinks();
    knownCloudFolderIds.clear();
    knownCloudLinkIds.clear();
    cloudDocIdByLinkId.clear();
    rawCreatedAtByDocId.clear();
    latestCloudLinks = [];
    hasLoadedCloudFolders = false;
    hasLoadedCloudLinks = false;
  };
}

export async function createFolderInFirestore(
  uid: string,
  folder: Folder
): Promise<string> {
  if (!canSyncWithFirestore(auth.currentUser)) return folder.id;
  const safeUid = sanitizeId(uid, 'usr');
  const rawFolderId =
    !folder.id || folder.id === '__ungrouped__'
      ? `fld-${safeUid.slice(0, 8)}-default`
      : folder.id;
  const folderId = sanitizeId(rawFolderId, 'fld');

  if (knownCloudFolderIds.has(folderId)) {
    return folderId;
  }

  const folderRef = doc(db, 'users', safeUid, 'folders', folderId);
  try {
    const existingSnap = await getDoc(folderRef);
    if (existingSnap.exists()) {
      knownCloudFolderIds.add(folderId);
      return folderId;
    }
  } catch {
    // Proceed to create if getDoc failed or doc did not exist
  }

  const path = `users/${safeUid}/folders/${folderId}`;
  try {
    await setDoc(folderRef, {
      id: folderId,
      user_id: safeUid,
      name: sanitizeFolderName(folder.name),
      color: sanitizeColor(folder.color),
      collapsed: Boolean(folder.collapsed),
      order_index: Math.max(
        0,
        Math.min(10000, Math.round(Number(folder.order_index) || 0))
      ),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    knownCloudFolderIds.add(folderId);
    return folderId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateFolderInFirestore(
  folderId: string,
  patch: Partial<Pick<Folder, 'name' | 'color' | 'collapsed' | 'order_index'>>
): Promise<void> {
  if (!canSyncWithFirestore(auth.currentUser)) return;
  const safeUid = resolveCurrentSafeUid();
  if (!safeUid) return;
  const safeId = sanitizeId(folderId, 'fld');
  if (hasLoadedCloudFolders && !knownCloudFolderIds.has(safeId)) {
    return;
  }
  const path = `users/${safeUid}/folders/${safeId}`;
  const updatePayload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (patch.name !== undefined) {
    updatePayload.name = sanitizeFolderName(patch.name);
  }
  if (patch.color !== undefined) {
    updatePayload.color = sanitizeColor(patch.color);
  }
  if (patch.collapsed !== undefined) {
    updatePayload.collapsed = Boolean(patch.collapsed);
  }
  if (patch.order_index !== undefined) {
    updatePayload.order_index = Math.max(
      0,
      Math.min(10000, Math.round(Number(patch.order_index) || 0))
    );
  }

  try {
    await updateDoc(
      doc(db, 'users', safeUid, 'folders', safeId),
      updatePayload
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Deletes a set of folders (a whole subtree) and every link in them: the visible links
 * plus the raw snapshot links, so twins hidden by consolidation are not left behind
 * pointing at a deleted folder. Writes are batched (≤500 ops) with links first and
 * folders last, so a folder is never removed while one of its link deletes failed.
 */
export async function deleteFoldersInFirestore(
  folderIds: string[],
  visibleLinks: LinkItem[]
): Promise<void> {
  if (!canSyncWithFirestore(auth.currentUser)) return;
  const safeUid = resolveCurrentSafeUid();
  if (!safeUid) return;
  const safeFolderIds = folderIds.map((id) => sanitizeId(id, 'fld'));
  const linkIds = cascadeLinkIds({
    folderIds: new Set([...folderIds, ...safeFolderIds]),
    visibleLinks,
    cloudLinks: latestCloudLinks,
  });

  const ops: Array<{ kind: 'folder' | 'link'; docId: string; linkId?: string }> = [];
  const queuedLinkDocIds = new Set<string>();
  for (const linkId of linkIds) {
    const docId = cloudDocIdByLinkId.get(linkId) ?? sanitizeId(linkId, 'lnk');
    if (queuedLinkDocIds.has(docId)) continue;
    if (hasLoadedCloudLinks && !knownCloudLinkIds.has(docId)) continue;
    queuedLinkDocIds.add(docId);
    ops.push({ kind: 'link', docId, linkId });
  }
  for (const folderDocId of new Set(safeFolderIds)) {
    if (hasLoadedCloudFolders && !knownCloudFolderIds.has(folderDocId)) continue;
    ops.push({ kind: 'folder', docId: folderDocId });
  }
  if (ops.length === 0) return;

  try {
    for (const chunk of chunkWrites(ops)) {
      const batch = writeBatch(db);
      for (const op of chunk) {
        const collectionName = op.kind === 'folder' ? 'folders' : 'links';
        batch.delete(doc(db, 'users', safeUid, collectionName, op.docId));
      }
      await batch.commit();
      for (const op of chunk) {
        if (op.kind === 'folder') {
          knownCloudFolderIds.delete(op.docId);
        } else {
          knownCloudLinkIds.delete(op.docId);
          if (op.linkId) {
            knownCloudLinkIds.delete(op.linkId);
            cloudDocIdByLinkId.delete(op.linkId);
          }
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${safeUid}/folders`);
  }
}

export async function createLinkInFirestore(
  uid: string,
  link: LinkItem,
  fallbackFolderId: string,
  fallbackFolder?: Partial<Folder>
): Promise<void> {
  if (!canSyncWithFirestore(auth.currentUser)) return;
  const safeUid = sanitizeId(uid, 'usr');
  const linkId = cloudDocIdByLinkId.get(link.id) ?? sanitizeId(link.id, 'lnk');
  const rawTargetFolderId =
    !link.folder_id || link.folder_id === '__ungrouped__'
      ? !fallbackFolderId || fallbackFolderId === '__ungrouped__'
        ? `fld-${safeUid.slice(0, 8)}-default`
        : fallbackFolderId
      : link.folder_id;

  // Guarantee the parent folder exists in /users/{safeUid}/folders/{folderId} before creating the link
  const verifiedFolderId = await createFolderInFirestore(safeUid, {
    id: rawTargetFolderId,
    user_id: safeUid,
    name: fallbackFolder?.name || 'Tab đã lưu',
    parent_id: null,
    order_index: fallbackFolder?.order_index ?? 0,
    color: fallbackFolder?.color ?? 'blue',
    collapsed: Boolean(fallbackFolder?.collapsed),
  });

  if (knownCloudLinkIds.has(linkId)) {
    await updateLinkInFirestore(linkId, {
      title: link.title,
      description: link.description,
      folder_id: verifiedFolderId,
      status: link.status,
      order_index: link.order_index,
    });
    return;
  }

  const linkRef = doc(db, 'users', safeUid, 'links', linkId);
  try {
    const existingLinkSnap = await getDoc(linkRef);
    if (existingLinkSnap.exists()) {
      knownCloudLinkIds.add(linkId);
      cloudDocIdByLinkId.set(link.id, linkId);
      await updateLinkInFirestore(linkId, {
        title: link.title,
        description: link.description,
        folder_id: verifiedFolderId,
        status: link.status,
        order_index: link.order_index,
      });
      return;
    }
  } catch {
    // Proceed to create
  }

  const path = `users/${safeUid}/links/${linkId}`;
  const safeUrl =
    (link.url || '').trim().slice(0, MAX_LINK_URL_LENGTH) ||
    'https://example.com';
  const safeDomain =
    (link.domain || '').trim().slice(0, MAX_LINK_DOMAIN_LENGTH) ||
    'youtube.com';
  const safeTitle =
    (link.title || safeDomain || 'Saved Tab')
      .trim()
      .slice(0, MAX_LINK_TITLE_LENGTH) || 'Saved Tab';
  const safeDescription = (link.description || '').slice(
    0,
    MAX_LINK_DESCRIPTION_LENGTH
  );
  const safeImageUrl = (link.image_url || '')
    .trim()
    .slice(0, MAX_LINK_URL_LENGTH);
  const safeFavicon =
    (link.favicon || '').trim().slice(0, MAX_LINK_URL_LENGTH) ||
    '/favicon.ico';

  try {
    await setDoc(linkRef, {
      id: linkId,
      user_id: safeUid,
      folder_id: verifiedFolderId,
      url: safeUrl,
      domain: safeDomain,
      title: safeTitle,
      description: safeDescription,
      image_url: safeImageUrl,
      favicon: safeFavicon,
      status: sanitizeStatus(link.status),
      order_index: Math.max(
        0,
        Math.min(10000, Math.round(Number(link.order_index) || 0))
      ),
      reading_minutes: Math.max(
        1,
        Math.min(1000, Math.round(Number(link.reading_minutes) || 5))
      ),
      scrape_status:
        link.scrape_status === 'degraded' || link.scrape_status === 'manual'
          ? link.scrape_status
          : 'ok',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    knownCloudLinkIds.add(linkId);
    cloudDocIdByLinkId.set(link.id, linkId);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateLinkInFirestore(
  linkId: string,
  patch: Partial<
    Pick<
      LinkItem,
      'title' | 'description' | 'folder_id' | 'status' | 'order_index'
    >
  >,
  fallbackFolder?: Partial<Folder>
): Promise<void> {
  if (!canSyncWithFirestore(auth.currentUser)) return;
  const safeUid = resolveCurrentSafeUid();
  if (!safeUid) return;
  const safeId = cloudDocIdByLinkId.get(linkId) ?? sanitizeId(linkId, 'lnk');
  if (hasLoadedCloudLinks && !knownCloudLinkIds.has(safeId)) {
    const linkRef = doc(db, 'users', safeUid, 'links', safeId);
    try {
      const existingSnap = await getDoc(linkRef);
      if (!existingSnap.exists()) {
        return;
      }
      knownCloudLinkIds.add(safeId);
      cloudDocIdByLinkId.set(linkId, safeId);
    } catch {
      return;
    }
  }
  const path = `users/${safeUid}/links/${safeId}`;
  const updatePayload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (patch.title !== undefined) {
    updatePayload.title =
      patch.title.trim().slice(0, MAX_LINK_TITLE_LENGTH) || 'Saved Tab';
  }
  if (patch.description !== undefined) {
    updatePayload.description = patch.description.slice(
      0,
      MAX_LINK_DESCRIPTION_LENGTH
    );
  }
  if (patch.folder_id !== undefined && patch.folder_id !== null) {
    const safeFolderId = sanitizeId(patch.folder_id, 'fld');
    if (!knownCloudFolderIds.has(safeFolderId)) {
      await createFolderInFirestore(safeUid, {
        id: safeFolderId,
        user_id: safeUid,
        name: fallbackFolder?.name || 'Tab đã lưu',
        parent_id: null,
        order_index: fallbackFolder?.order_index ?? 0,
        color: fallbackFolder?.color ?? 'blue',
        collapsed: Boolean(fallbackFolder?.collapsed),
      });
    }
    updatePayload.folder_id = safeFolderId;
  }
  if (patch.status !== undefined) {
    updatePayload.status = sanitizeStatus(patch.status);
  }
  if (patch.order_index !== undefined) {
    updatePayload.order_index = Math.max(
      0,
      Math.min(10000, Math.round(Number(patch.order_index) || 0))
    );
  }

  // Only write to Firestore if at least one Firestore-governed field changed
  if (Object.keys(updatePayload).length <= 1) {
    return;
  }

  try {
    await updateDoc(doc(db, 'users', safeUid, 'links', safeId), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// true/false when getDoc answered, null when it failed (unknown).
async function readDocExists(
  ref: ReturnType<typeof doc>
): Promise<boolean | null> {
  try {
    return (await getDoc(ref)).exists();
  } catch {
    return null;
  }
}

/**
 * Syncs a drag: the moved link first, then the renumbered siblings this session's
 * listener knows. `mayCreateMovedLink` must come from `canCreateUnconfirmedLink` (a
 * still-pending local create of this device): only then may a moved link the cloud does
 * not know be created with a full setDoc. Any other moved link is only updated; when its
 * document no longer exists (deleted on another device, or only in the cached snapshot)
 * nothing is written and false is returned so the caller drops it.
 */
export async function syncReorderedLinksInFirestore(
  uid: string,
  movedLinkId: string,
  changedLinks: LinkItem[],
  allFolders: Folder[],
  mayCreateMovedLink: boolean
): Promise<boolean> {
  if (!canSyncWithFirestore(auth.currentUser) || changedLinks.length === 0) {
    return true;
  }
  const safeUid = sanitizeId(uid, 'usr');
  const safeMovedLinkId =
    cloudDocIdByLinkId.get(movedLinkId) ?? sanitizeId(movedLinkId, 'lnk');
  const folderById = new Map(allFolders.map((f) => [f.id, f]));
  const defaultFolderId = allFolders[0]?.id || defaultSeedFolderId(safeUid);

  const movedLink =
    changedLinks.find(
      (item) =>
        item.id === movedLinkId ||
        (cloudDocIdByLinkId.get(item.id) ?? sanitizeId(item.id, 'lnk')) ===
          safeMovedLinkId
    ) ?? null;

  // A moved link the listener does not know (e.g. dragged from the cached board before the
  // first snapshot) that this device may not create: write nothing when it is gone.
  let movedLinkMissing = false;
  if (movedLink && !mayCreateMovedLink) {
    const docId =
      cloudDocIdByLinkId.get(movedLink.id) ?? sanitizeId(movedLink.id, 'lnk');
    if (!knownCloudLinkIds.has(docId)) {
      movedLinkMissing =
        (await readDocExists(doc(db, 'users', safeUid, 'links', docId))) === false;
    }
  }

  // 1. Commit the single moved link FIRST in its own dedicated request.
  //    Never batch >10 link updates together because firestore.rules executes
  //    exists() + get() on the parent folder per link (max 20 reads per batch).
  if (movedLink && !movedLinkMissing) {
    const rawFid =
      !movedLink.folder_id || movedLink.folder_id === '__ungrouped__'
        ? defaultFolderId
        : movedLink.folder_id;
    const safeFolderId = sanitizeId(rawFid, 'fld');
    const folderMeta = folderById.get(rawFid) ?? folderById.get(safeFolderId);

    await createFolderInFirestore(safeUid, {
      id: safeFolderId,
      user_id: safeUid,
      name: folderMeta?.name || 'Tab đã lưu',
      parent_id: null,
      order_index: folderMeta?.order_index ?? 0,
      color: folderMeta?.color ?? 'blue',
      collapsed: Boolean(folderMeta?.collapsed),
    });

    const movedDocId =
      cloudDocIdByLinkId.get(movedLink.id) ?? sanitizeId(movedLink.id, 'lnk');
    const movedRef = doc(db, 'users', safeUid, 'links', movedDocId);
    const safeOrderIndex = Math.max(
      0,
      Math.min(10000, Math.round(Number(movedLink.order_index) || 0))
    );

    const writeFullValidLinkDoc = async () => {
      const safeUrl =
        (movedLink.url || '').trim().slice(0, MAX_LINK_URL_LENGTH) ||
        'https://example.com';
      const safeDomain =
        (movedLink.domain || '').trim().slice(0, MAX_LINK_DOMAIN_LENGTH) ||
        'youtube.com';
      const safeTitle =
        (movedLink.title || safeDomain || 'Saved Tab')
          .trim()
          .slice(0, MAX_LINK_TITLE_LENGTH) || 'Saved Tab';
      const safeDescription = (movedLink.description || '').slice(
        0,
        MAX_LINK_DESCRIPTION_LENGTH
      );
      const safeImageUrl = (movedLink.image_url || '')
        .trim()
        .slice(0, MAX_LINK_URL_LENGTH);
      const safeFavicon =
        (movedLink.favicon || '').trim().slice(0, MAX_LINK_URL_LENGTH) ||
        '/favicon.ico';

      const resolvedCreatedAt =
        rawCreatedAtByDocId.get(movedDocId) ??
        rawCreatedAtByDocId.get(movedLink.id) ??
        serverTimestamp();

      await setDoc(movedRef, {
        id: movedDocId,
        user_id: safeUid,
        folder_id: safeFolderId,
        url: safeUrl,
        domain: safeDomain,
        title: safeTitle,
        description: safeDescription,
        image_url: safeImageUrl,
        favicon: safeFavicon,
        status: sanitizeStatus(movedLink.status),
        order_index: safeOrderIndex,
        reading_minutes: Math.max(
          1,
          Math.min(1000, Math.round(Number(movedLink.reading_minutes) || 5))
        ),
        scrape_status:
          movedLink.scrape_status === 'degraded' ||
          movedLink.scrape_status === 'manual'
            ? movedLink.scrape_status
            : 'ok',
        createdAt: resolvedCreatedAt,
        updatedAt: serverTimestamp(),
      });
      knownCloudLinkIds.add(movedDocId);
      knownCloudLinkIds.add(movedLink.id);
      cloudDocIdByLinkId.set(movedLink.id, movedDocId);
    };

    if (knownCloudLinkIds.has(movedDocId) || !mayCreateMovedLink) {
      try {
        await updateDoc(movedRef, {
          folder_id: safeFolderId,
          order_index: safeOrderIndex,
          updatedAt: serverTimestamp(),
        });
      } catch (updateError) {
        // updateDoc never creates a document. The full rewrite below (normalizes a doc the
        // rules reject; never deleteDoc!) may only run if the document still exists or
        // this device may create it, so a tab deleted elsewhere is not resurrected.
        const exists = mayCreateMovedLink ? true : await readDocExists(movedRef);
        if (exists === false) {
          movedLinkMissing = true;
          knownCloudLinkIds.delete(movedDocId);
          knownCloudLinkIds.delete(movedLink.id);
          cloudDocIdByLinkId.delete(movedLink.id);
        } else if (exists === null) {
          handleFirestoreError(
            updateError,
            OperationType.UPDATE,
            `users/${safeUid}/links/${movedDocId}`
          );
        } else {
          try {
            await writeFullValidLinkDoc();
          } catch (fallbackError) {
            handleFirestoreError(
              fallbackError,
              OperationType.UPDATE,
              `users/${safeUid}/links/${movedDocId}`
            );
          }
        }
      }
    } else {
      // Still-pending local create of this device: creating it is the intended sync.
      try {
        await writeFullValidLinkDoc();
      } catch (createError) {
        handleFirestoreError(
          createError,
          OperationType.CREATE,
          `users/${safeUid}/links/${movedDocId}`
        );
      }
    }
  }

  // 2. Update order_index on remaining links individually in background so sibling re-indexing
  //    never hits the 20-read batch rule limit or rolls back the moved link.
  const remainingLinks = changedLinks.filter(
    (item) =>
      item.id !== movedLinkId &&
      (cloudDocIdByLinkId.get(item.id) ?? sanitizeId(item.id, 'lnk')) !==
        safeMovedLinkId
  );

  for (const link of remainingLinks) {
    const docId =
      cloudDocIdByLinkId.get(link.id) ?? sanitizeId(link.id, 'lnk');
    if (!knownCloudLinkIds.has(docId)) continue;
    const safeOrderIndex = Math.max(
      0,
      Math.min(10000, Math.round(Number(link.order_index) || 0))
    );
    const linkRef = doc(db, 'users', safeUid, 'links', docId);
    void updateDoc(linkRef, {
      order_index: safeOrderIndex,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }
  return !movedLinkMissing;
}

export async function deleteLinkInFirestore(linkId: string): Promise<void> {
  if (!canSyncWithFirestore(auth.currentUser)) return;
  const safeUid = resolveCurrentSafeUid();
  if (!safeUid) return;
  const safeId = cloudDocIdByLinkId.get(linkId) ?? sanitizeId(linkId, 'lnk');
  if (hasLoadedCloudLinks && !knownCloudLinkIds.has(safeId)) {
    return;
  }
  knownCloudLinkIds.delete(safeId);
  knownCloudLinkIds.delete(linkId);
  cloudDocIdByLinkId.delete(linkId);
  const path = `users/${safeUid}/links/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'links', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
