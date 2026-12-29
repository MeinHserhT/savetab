'use client';

import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  getCountFromServer,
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
  type Firestore,
} from 'firebase/firestore';
import {
  firebaseApp,
  firestoreDatabaseId,
  auth,
} from './firebase-auth';
import {
  Folder,
  LinkItem,
  LinkStatus,
  MAX_DISPLAY_NAME_LENGTH,
  TabGroupColor,
  UserPreferences,
} from './types';
import {
  MAX_FOLDER_NAME_BYTES,
  clampHttpStatus,
  isLegacyMockLink,
  isLegacySeedFolder,
  isLinkStatus,
  sanitizeDisplayName,
  sanitizeFolderNameInput,
  sanitizeOriginalTitle,
  toHttpUrlOrEmpty,
} from './kanban-rules';
import {
  ALLOWED_FOLDER_COLORS,
  CloudLinkUpdatePatch,
  FALLBACK_SAVED_GROUP_NAME,
  buildCloudFolderFields,
  buildCloudLinkFields,
  buildCloudLinkUpdateFields,
  buildRepairedCloudLinkFieldsFromPatch,
  cascadeLinkIds,
  chunkWrites,
  clampOrderIndex,
  defaultSeedFolderId,
  planWorkspaceSeed,
  sanitizeCloudId,
  sanitizeUserPreferences,
} from './cloud-sync';

export * from './firebase-auth';

function initClientFirestore(): Firestore {
  if (typeof window === 'undefined') {
    return firestoreDatabaseId
      ? getFirestore(firebaseApp, firestoreDatabaseId)
      : getFirestore(firebaseApp);
  }
  try {
    const settings = {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    };
    return firestoreDatabaseId
      ? initializeFirestore(firebaseApp, settings, firestoreDatabaseId)
      : initializeFirestore(firebaseApp, settings);
  } catch {
    // Already initialized (HMR / double import) or IndexedDB unavailable (private browsing).
    return firestoreDatabaseId
      ? getFirestore(firebaseApp, firestoreDatabaseId)
      : getFirestore(firebaseApp);
  }
}

const db = initClientFirestore();

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
    }[];
  };
}

class FirestoreOperationError extends Error {
  readonly code: string;
  readonly operationType: OperationType;

  constructor(operationType: OperationType, code = 'unknown') {
    super('Cloud sync operation failed.');
    this.name = 'FirestoreOperationError';
    this.code = code;
    this.operationType = operationType;
  }
}

export interface BatchWriteChunkResult {
  committedFolderIds: string[];
  committedLinkIds: string[];
  failedFolderIds: string[];
  failedLinkIds: string[];
}

class PartialWorkspaceBatchError extends FirestoreOperationError {
  readonly committedFolderIds: string[];
  readonly committedLinkIds: string[];
  readonly failedFolderIds: string[];
  readonly failedLinkIds: string[];

  constructor(
    operationType: OperationType,
    code: string,
    result: BatchWriteChunkResult
  ) {
    super(operationType, code);
    this.name = 'PartialWorkspaceBatchError';
    this.committedFolderIds = result.committedFolderIds;
    this.committedLinkIds = result.committedLinkIds;
    this.failedFolderIds = result.failedFolderIds;
    this.failedLinkIds = result.failedLinkIds;
  }
}

function extractErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code.trim()) return code.trim();
  }
  return 'unknown';
}

function logRedactedFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): void {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
        })) || [],
    },
    operationType,
    path,
  };
  // Keep redacted diagnostics in console logs only; never log user emails or expose raw JSON in thrown UI errors.
  console.error('Firestore Error:', errInfo);
}

function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  logRedactedFirestoreError(error, operationType, path);
  throw new FirestoreOperationError(operationType, extractErrorCode(error));
}

function sanitizeFolderName(name: string): string {
  const trimmed = sanitizeFolderNameInput(name, MAX_FOLDER_NAME_BYTES);
  return trimmed.length > 0 ? trimmed : 'Untitled Group';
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

function resolveAuthorizedSafeUid(uid: string): string | null {
  if (typeof uid !== 'string' || !uid.trim()) return null;
  const currentUid = auth.currentUser?.uid;
  if (!currentUid || currentUid !== uid) return null;
  return sanitizeCloudId(uid, 'usr');
}

function isBrowserOffline(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.onLine === 'boolean' &&
    !navigator.onLine
  );
}

/**
 * Awaits a Firestore write when online, but resolves immediately when offline (or if connectivity
 * drops mid-flight) because Firestore's persistentLocalCache has already queued the mutation locally.
 */
async function commitFirestoreWrite<T>(writePromise: Promise<T>): Promise<T | undefined> {
  if (isBrowserOffline()) {
    writePromise.catch((err) => {
      console.warn('Deferred offline Firestore write warning:', err);
    });
    return undefined;
  }
  if (typeof window === 'undefined') {
    return writePromise;
  }
  return new Promise<T | undefined>((resolve, reject) => {
    let settled = false;
    const onOffline = () => {
      if (settled) return;
      settled = true;
      window.removeEventListener('offline', onOffline);
      writePromise.catch((err) => {
        console.warn('Deferred mid-flight offline Firestore write warning:', err);
      });
      resolve(undefined);
    };
    window.addEventListener('offline', onOffline, { once: true });
    writePromise.then(
      (result) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('offline', onOffline);
        resolve(result);
      },
      (error) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('offline', onOffline);
        reject(error);
      }
    );
  });
}

/**
 * Preserves an earlier historical `createdAt` timestamp (e.g. during Undo restore) while
 * guaranteeing `createdAt <= request.time` with a 60s clock-skew margin.
 */
function resolveCreatedAtField(preserveIso?: string | null): unknown {
  if (preserveIso && typeof preserveIso === 'string') {
    const parsedMs = Date.parse(preserveIso);
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      const safeMaxMs = Date.now() - 60_000;
      if (parsedMs <= safeMaxMs) {
        return Timestamp.fromMillis(parsedMs);
      }
    }
  }
  return serverTimestamp();
}

const knownCloudFolderIds = new Set<string>();
const activeCloudLinkIds = new Set<string>();
const archivedCloudLinkIds = new Set<string>();
const knownCloudLinkIds = new Set<string>();
const activeDocIdByLinkId = new Map<string, string>();
const archivedDocIdByLinkId = new Map<string, string>();
const cloudDocIdByLinkId = new Map<string, string>();
let hasLoadedCloudFolders = false;
let hasLoadedCloudLinks = false;
let hasLoadedArchivedLinks = false;
let workspaceIncludesArchivedLinks = false;
let archivedCacheUid: string | null = null;
// Raw links of the latest snapshots, including twins hidden by consolidation in the store.
let latestCloudLinks: LinkItem[] = [];
let latestArchivedCloudLinks: LinkItem[] = [];
let activeSubscriptionId = 0;
let activeArchivedSubscriptionId = 0;

const migratedUserIds = new Set<string>();
const inFlightMigrations = new Map<string, Promise<void>>();

interface InFlightProfileUpsert {
  displayName: string;
  photoURL: string;
  promise: Promise<UserPreferences | null>;
}

const inFlightProfileUpserts = new Map<string, InFlightProfileUpsert>();
// Serializes immediate updates/renames/deletes behind in-flight creates for the same document.
const inFlightFolderCreates = new Map<string, Promise<string>>();
const inFlightLinkCreates = new Map<string, Promise<void>>();

function createKey(safeUid: string, docId: string): string {
  return `${safeUid}:${docId}`;
}

function sanitizeOptionalParentId(
  rawParentId: unknown,
  selfId: string
): string | null {
  if (typeof rawParentId !== 'string' || !rawParentId.trim()) {
    return null;
  }
  const safeParent = sanitizeCloudId(rawParentId.trim(), 'fld');
  return safeParent && safeParent !== selfId ? safeParent : null;
}

function syncKnownCloudLinkCaches(safeUid: string | null): void {
  knownCloudLinkIds.clear();
  for (const id of activeCloudLinkIds) knownCloudLinkIds.add(id);
  for (const id of archivedCloudLinkIds) knownCloudLinkIds.add(id);

  const inFlightDocIds = new Set<string>();
  if (safeUid) {
    const prefix = `${safeUid}:`;
    for (const key of inFlightLinkCreates.keys()) {
      if (key.startsWith(prefix)) {
        const docId = key.slice(prefix.length);
        knownCloudLinkIds.add(docId);
        inFlightDocIds.add(docId);
      }
    }
  }

  for (const [linkId, docId] of cloudDocIdByLinkId.entries()) {
    if (
      !activeDocIdByLinkId.has(linkId) &&
      !archivedDocIdByLinkId.has(linkId) &&
      !inFlightDocIds.has(docId)
    ) {
      cloudDocIdByLinkId.delete(linkId);
    }
  }
  for (const [linkId, docId] of activeDocIdByLinkId.entries()) {
    cloudDocIdByLinkId.set(linkId, docId);
  }
  for (const [linkId, docId] of archivedDocIdByLinkId.entries()) {
    cloudDocIdByLinkId.set(linkId, docId);
  }
}

function recordKnownCloudLink(
  docId: string,
  rawId?: string,
  isArchived?: boolean
): void {
  knownCloudLinkIds.add(docId);
  cloudDocIdByLinkId.set(docId, docId);
  if (isArchived === true) {
    archivedCloudLinkIds.add(docId);
    archivedDocIdByLinkId.set(docId, docId);
  } else if (isArchived === false) {
    activeCloudLinkIds.add(docId);
    activeDocIdByLinkId.set(docId, docId);
  }
  if (rawId && rawId !== docId) {
    knownCloudLinkIds.add(rawId);
    cloudDocIdByLinkId.set(rawId, docId);
    if (isArchived === true) {
      archivedCloudLinkIds.add(rawId);
      archivedDocIdByLinkId.set(rawId, docId);
    } else if (isArchived === false) {
      activeCloudLinkIds.add(rawId);
      activeDocIdByLinkId.set(rawId, docId);
    }
  }
}

function evictKnownCloudLink(docId: string, rawId?: string): void {
  knownCloudLinkIds.delete(docId);
  activeCloudLinkIds.delete(docId);
  archivedCloudLinkIds.delete(docId);
  activeDocIdByLinkId.delete(docId);
  archivedDocIdByLinkId.delete(docId);
  cloudDocIdByLinkId.delete(docId);
  if (rawId && rawId !== docId) {
    knownCloudLinkIds.delete(rawId);
    activeCloudLinkIds.delete(rawId);
    archivedCloudLinkIds.delete(rawId);
    activeDocIdByLinkId.delete(rawId);
    archivedDocIdByLinkId.delete(rawId);
    cloudDocIdByLinkId.delete(rawId);
  }
}

function resetArchivedCloudCaches(): void {
  archivedCloudLinkIds.clear();
  archivedDocIdByLinkId.clear();
  latestArchivedCloudLinks = [];
  hasLoadedArchivedLinks = false;
  archivedCacheUid = null;
}

function resetAllCloudCaches(): void {
  knownCloudFolderIds.clear();
  activeCloudLinkIds.clear();
  activeDocIdByLinkId.clear();
  latestCloudLinks = [];
  hasLoadedCloudFolders = false;
  hasLoadedCloudLinks = false;
  workspaceIncludesArchivedLinks = false;
  resetArchivedCloudCaches();
  knownCloudLinkIds.clear();
  cloudDocIdByLinkId.clear();
}

async function awaitPendingFolderCreates(
  safeUid: string,
  folderDocIds: Iterable<string>
): Promise<void> {
  if (isBrowserOffline()) return;
  const pendingCreates: Promise<unknown>[] = [];
  const seenKeys = new Set<string>();
  for (const folderId of folderDocIds) {
    if (!folderId) continue;
    const key = createKey(safeUid, folderId);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const pending = inFlightFolderCreates.get(key);
    if (pending) pendingCreates.push(pending.catch(() => {}));
  }
  if (pendingCreates.length > 0) {
    await Promise.all(pendingCreates);
  }
}

async function awaitPendingLinkCreates(
  safeUid: string,
  linkIds: Iterable<string>
): Promise<void> {
  if (isBrowserOffline()) return;
  const pendingCreates: Promise<unknown>[] = [];
  const seenKeys = new Set<string>();
  for (const linkId of linkIds) {
    if (!linkId) continue;
    const docId = cloudDocIdByLinkId.get(linkId) ?? sanitizeCloudId(linkId, 'lnk');
    const key = createKey(safeUid, docId);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const pending = inFlightLinkCreates.get(key);
    if (pending) pendingCreates.push(pending.catch(() => {}));
  }
  if (pendingCreates.length > 0) {
    await Promise.all(pendingCreates);
  }
}

export async function loadUserPreferencesFromFirestore(
  uid: string
): Promise<UserPreferences | null> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid || isBrowserOffline()) return null;
  try {
    const snap = await getDoc(doc(db, 'users', safeUid));
    if (!snap.exists()) return null;
    return sanitizeUserPreferences(snap.data()?.preferences);
  } catch {
    return null;
  }
}

export async function saveUserPreferencesInFirestore(
  uid: string,
  preferences: UserPreferences
): Promise<void> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid) return;
  const sanitized = sanitizeUserPreferences(preferences);
  if (!sanitized) return;

  const pendingProfileUpsert = inFlightProfileUpserts.get(safeUid);
  if (pendingProfileUpsert && !isBrowserOffline()) {
    await pendingProfileUpsert.promise.catch(() => {});
    if (resolveAuthorizedSafeUid(uid) !== safeUid) return;
  }

  const userRef = doc(db, 'users', safeUid);
  const dotPayload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  for (const [key, value] of Object.entries(sanitized)) {
    if (value !== undefined) {
      dotPayload[`preferences.${key}`] = value;
    }
  }

  try {
    await commitFirestoreWrite(updateDoc(userRef, dotPayload));
  } catch (error) {
    if (extractErrorCode(error) === 'not-found') {
      if (resolveAuthorizedSafeUid(uid) !== safeUid) return;
      const current = auth.currentUser;
      const defaultLabel = current?.isAnonymous ? 'Guest User' : 'TabFlow User';
      try {
        await commitFirestoreWrite(
          setDoc(userRef, {
            uid: safeUid,
            displayName: sanitizeDisplayName(
              current?.displayName,
              defaultLabel,
              MAX_DISPLAY_NAME_LENGTH
            ),
            photoURL: toHttpUrlOrEmpty(current?.photoURL),
            preferences: sanitized,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      } catch (createError) {
        if (
          extractErrorCode(createError) === 'permission-denied' &&
          resolveAuthorizedSafeUid(uid) === safeUid
        ) {
          await commitFirestoreWrite(updateDoc(userRef, dotPayload)).catch(
            () => {}
          );
        }
      }
    }
  }
}

export async function upsertUserProfileInFirestore(user: {
  uid: string;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
  isAnonymous?: boolean;
}): Promise<UserPreferences | null> {
  const safeUid = resolveAuthorizedSafeUid(user.uid);
  if (!safeUid || isBrowserOffline()) return null;

  const defaultLabel = user.isAnonymous ? 'Guest User' : 'TabFlow User';
  const displayName = sanitizeDisplayName(
    user.displayName,
    defaultLabel,
    MAX_DISPLAY_NAME_LENGTH
  );
  const photoURL = toHttpUrlOrEmpty(user.photoURL);

  const existingInFlight = inFlightProfileUpserts.get(safeUid);
  if (
    existingInFlight &&
    existingInFlight.displayName === displayName &&
    existingInFlight.photoURL === photoURL
  ) {
    return existingInFlight.promise;
  }

  const runUpsert = (async (): Promise<UserPreferences | null> => {
    if (existingInFlight) {
      await existingInFlight.promise.catch(() => null);
      if (resolveAuthorizedSafeUid(user.uid) !== safeUid || isBrowserOffline()) {
        return null;
      }
    }

    const userPath = `users/${safeUid}`;
    const userRef = doc(db, 'users', safeUid);

    let exists = false;
    let existingDisplayName = '';
    let existingPhotoURL = '';
    let hasLegacyMigratedAt = false;
    let existingPreferences: UserPreferences | null = null;

    const readProfileState = async () => {
      const snap = await getDoc(userRef);
      exists = snap.exists();
      if (exists) {
        const data = snap.data();
        existingDisplayName =
          typeof data?.displayName === 'string' ? data.displayName : '';
        existingPhotoURL =
          typeof data?.photoURL === 'string' ? data.photoURL : '';
        existingPreferences = sanitizeUserPreferences(data?.preferences);
        if (data?.legacyMigratedAt instanceof Timestamp) {
          hasLegacyMigratedAt = true;
          migratedUserIds.add(safeUid);
          persistLegacyMigrationDone(safeUid);
        }
      }
    };

    try {
      await readProfileState();
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, userPath);
    }

    const shouldPersistLegacyStamp =
      !hasLegacyMigratedAt &&
      (migratedUserIds.has(safeUid) || hasPersistedLegacyMigration(safeUid));

    if (!exists) {
      try {
        await commitFirestoreWrite(
          setDoc(userRef, {
            uid: safeUid,
            displayName,
            photoURL,
            ...(shouldPersistLegacyStamp
              ? { legacyMigratedAt: serverTimestamp() }
              : {}),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
        return null;
      } catch (error) {
        if (extractErrorCode(error) === 'permission-denied' && !isBrowserOffline()) {
          try {
            await readProfileState();
          } catch {
            handleFirestoreError(error, OperationType.CREATE, userPath);
          }
          if (!exists) {
            handleFirestoreError(error, OperationType.CREATE, userPath);
          }
        } else {
          handleFirestoreError(error, OperationType.CREATE, userPath);
        }
      }
    }

    const needsLegacyStamp =
      !hasLegacyMigratedAt &&
      (migratedUserIds.has(safeUid) || hasPersistedLegacyMigration(safeUid));

    if (
      exists &&
      (existingDisplayName !== displayName ||
        existingPhotoURL !== photoURL ||
        needsLegacyStamp)
    ) {
      try {
        await commitFirestoreWrite(
          updateDoc(userRef, {
            displayName,
            photoURL,
            ...(needsLegacyStamp
              ? { legacyMigratedAt: serverTimestamp() }
              : {}),
            updatedAt: serverTimestamp(),
          })
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, userPath);
      }
    }

    return existingPreferences;
  })().finally(() => {
    const current = inFlightProfileUpserts.get(safeUid);
    if (current && current.promise === runUpsert) {
      inFlightProfileUpserts.delete(safeUid);
    }
  });

  inFlightProfileUpserts.set(safeUid, {
    displayName,
    photoURL,
    promise: runUpsert,
  });
  return runUpsert;
}

const LEGACY_MIGRATED_KEY_PREFIX = 'tabflow_legacy_migrated_';

function hasPersistedLegacyMigration(safeUid: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return (
      window.localStorage.getItem(`${LEGACY_MIGRATED_KEY_PREFIX}${safeUid}`) ===
      '1'
    );
  } catch {
    return false;
  }
}

function persistLegacyMigrationDone(safeUid: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${LEGACY_MIGRATED_KEY_PREFIX}${safeUid}`, '1');
  } catch {
    // Ignore storage quota/security errors
  }
}

async function persistLegacyMigrationOnProfile(safeUid: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', safeUid), {
      legacyMigratedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Profile doc may not exist yet; upsertUserProfileInFirestore will stamp legacyMigratedAt on creation.
  }
}

/**
 * Migrates legacy root `/folders` and `/links` docs owned by `safeUid` into `/users/{safeUid}/...`
 * and deletes the migrated root documents. Persists `legacyMigratedAt` on `/users/{safeUid}` so
 * new devices skip legacy root queries. Retries on transient failures.
 */
async function migrateLegacyRootWorkspaceIfNeeded(
  uid: string,
  defaultFolderName: string = FALLBACK_SAVED_GROUP_NAME
): Promise<void> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid) return;
  const resolvedDefaultFolderName =
    sanitizeFolderNameInput(defaultFolderName, MAX_FOLDER_NAME_BYTES) ||
    FALLBACK_SAVED_GROUP_NAME;
  if (migratedUserIds.has(safeUid)) return;
  if (hasPersistedLegacyMigration(safeUid)) {
    migratedUserIds.add(safeUid);
    return;
  }
  const existingMigration = inFlightMigrations.get(safeUid);
  if (existingMigration) {
    return existingMigration;
  }

  const runMigration = (async () => {
    try {
      // Check user profile doc first so new devices skip legacy root queries once migrated.
      try {
        const profileSnap = await getDoc(doc(db, 'users', safeUid));
        if (
          profileSnap.exists() &&
          profileSnap.get('legacyMigratedAt') instanceof Timestamp
        ) {
          migratedUserIds.add(safeUid);
          persistLegacyMigrationDone(safeUid);
          return;
        }
      } catch {
        // Proceed to check legacy root docs if profile read failed.
      }

      const [legacyFoldersSnap, legacyLinksSnap] = await Promise.all([
        getDocs(
          query(collection(db, 'folders'), where('user_id', '==', safeUid))
        ),
        getDocs(
          query(collection(db, 'links'), where('user_id', '==', safeUid))
        ),
      ]);

      if (legacyFoldersSnap.empty && legacyLinksSnap.empty) {
        migratedUserIds.add(safeUid);
        persistLegacyMigrationDone(safeUid);
        void persistLegacyMigrationOnProfile(safeUid);
        return;
      }

      let hasRemainingLegacyDocs = false;
      const validSubFolderIds = new Set<string>();

      for (let i = 0; i < legacyFoldersSnap.docs.length; i++) {
        const docSnap = legacyFoldersSnap.docs[i];
        const d = docSnap.data();
        const folderId = sanitizeCloudId(String(d.id || docSnap.id), 'fld');
        const folderObj: Folder = {
          id: folderId,
          user_id: safeUid,
          name: String(d.name || resolvedDefaultFolderName),
          parent_id: sanitizeOptionalParentId(d.parent_id, folderId),
          order_index: clampOrderIndex(d.order_index, i),
          color:
            typeof d.color === 'string' && ALLOWED_FOLDER_COLORS.has(d.color)
              ? (d.color as TabGroupColor)
              : 'blue',
          collapsed: Boolean(d.collapsed),
        };

        if (isLegacySeedFolder(folderObj) && legacyLinksSnap.empty) {
          await deleteDoc(doc(db, 'folders', docSnap.id)).catch(() => {
            hasRemainingLegacyDocs = true;
          });
          continue;
        }

        const subFolderRef = doc(db, 'users', safeUid, 'folders', folderId);
        const existingSubSnap = await getDoc(subFolderRef);

        if (!existingSubSnap.exists()) {
          await setDoc(subFolderRef, {
            ...buildCloudFolderFields(folderObj, {
              id: folderId,
              userId: safeUid,
              parentId: folderObj.parent_id,
            }),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        validSubFolderIds.add(folderId);
        knownCloudFolderIds.add(folderId);
      }

      let fallbackFolderId = Array.from(validSubFolderIds)[0] || '';
      if (!legacyLinksSnap.empty && !fallbackFolderId) {
        fallbackFolderId = sanitizeCloudId(defaultSeedFolderId(safeUid), 'fld');
        const fallbackRef = doc(db, 'users', safeUid, 'folders', fallbackFolderId);
        const fallbackSnap = await getDoc(fallbackRef);
        if (!fallbackSnap.exists()) {
          await setDoc(fallbackRef, {
            ...buildCloudFolderFields(
              {
                name: resolvedDefaultFolderName,
                parent_id: null,
                color: 'blue',
                collapsed: false,
                order_index: 0,
              },
              { id: fallbackFolderId, userId: safeUid, parentId: null }
            ),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        validSubFolderIds.add(fallbackFolderId);
        knownCloudFolderIds.add(fallbackFolderId);
      }

      for (let i = 0; i < legacyLinksSnap.docs.length; i++) {
        const docSnap = legacyLinksSnap.docs[i];
        const d = docSnap.data();

        if (isLegacyMockLink(d)) {
          await deleteDoc(doc(db, 'links', docSnap.id)).catch(() => {
            hasRemainingLegacyDocs = true;
          });
          continue;
        }

        const linkId = sanitizeCloudId(String(d.id || docSnap.id), 'lnk');
        // The rules accept only http(s) URLs: keep such a legacy doc (never deleted) and go on.
        if (!toHttpUrlOrEmpty(d.url)) {
          hasRemainingLegacyDocs = true;
          continue;
        }
        const candidateFolderId = d.folder_id
          ? sanitizeCloudId(String(d.folder_id), 'fld')
          : fallbackFolderId;

        // One link that fails (e.g. rejected by the rules) keeps its legacy root doc and
        // does not stop the migration of the remaining links.
        try {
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
                sanitizeCloudId(defaultSeedFolderId(safeUid), 'fld');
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
                  ...buildCloudFolderFields(
                    {
                      name: resolvedDefaultFolderName,
                      parent_id: null,
                      color: 'blue',
                      collapsed: false,
                      order_index: 0,
                    },
                    { id: resolvedFolderId, userId: safeUid, parentId: null }
                  ),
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
            const legacyLink = mapLinkDoc(docSnap.id, d, safeUid);
            await setDoc(subLinkRef, {
              ...buildCloudLinkFields(
                { ...legacyLink, order_index: clampOrderIndex(d.order_index, i) },
                { id: linkId, userId: safeUid, folderId: resolvedFolderId }
              ),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          recordKnownCloudLink(linkId);
        } catch (error) {
          console.warn('Legacy link migration skipped:', docSnap.id, error);
          hasRemainingLegacyDocs = true;
          continue;
        }

        await deleteDoc(doc(db, 'links', docSnap.id)).catch(() => {
          hasRemainingLegacyDocs = true;
        });
      }

      for (const docSnap of legacyFoldersSnap.docs) {
        await deleteDoc(doc(db, 'folders', docSnap.id)).catch(() => {
          hasRemainingLegacyDocs = true;
        });
      }

      migratedUserIds.add(safeUid);
      if (!hasRemainingLegacyDocs) {
        persistLegacyMigrationDone(safeUid);
        void persistLegacyMigrationOnProfile(safeUid);
      }
    } catch (error) {
      console.warn('Legacy root workspace migration warning:', error);
    }
  })().finally(() => {
    if (inFlightMigrations.get(safeUid) === runMigration) {
      inFlightMigrations.delete(safeUid);
    }
  });

  inFlightMigrations.set(safeUid, runMigration);
  return runMigration;
}

const finiteOr = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

// Shared by the seeding read and the snapshot listener. A malformed numeric field falls
// back to its default: NaN would be cached as null and fail the cache shape check.
function mapFolderDoc(docId: string, d: DocumentData, safeUid: string): Folder {
  const id = String(d.id || docId);
  const rawParent =
    typeof d.parent_id === 'string' && d.parent_id.trim()
      ? d.parent_id.trim()
      : null;
  return {
    id,
    user_id: String(d.user_id || safeUid),
    name: String(d.name || 'Untitled'),
    parent_id: rawParent && rawParent !== id ? rawParent : null,
    order_index: finiteOr(d.order_index ?? 0, 0),
    color:
      typeof d.color === 'string' && ALLOWED_FOLDER_COLORS.has(d.color)
        ? (d.color as TabGroupColor)
        : 'blue',
    collapsed: Boolean(d.collapsed),
    ...(d.pinned === true ? { pinned: true } : {}),
  };
}

function mapLinkDoc(docId: string, d: DocumentData, safeUid: string): LinkItem {
  const originalTitle = sanitizeOriginalTitle(
    typeof d.original_title === 'string' ? d.original_title : null
  );
  const httpStatus = clampHttpStatus(d.http_status);
  return {
    id: String(d.id || docId),
    user_id: String(d.user_id || safeUid),
    folder_id: d.folder_id ? String(d.folder_id) : null,
    url: String(d.url || ''),
    domain: String(d.domain || ''),
    title: String(d.title || ''),
    ...(originalTitle ? { original_title: originalTitle } : {}),
    description: String(d.description || ''),
    image_url: d.image_url ? String(d.image_url) : null,
    favicon: String(d.favicon || ''),
    status: isLinkStatus(d.status) ? d.status : LinkStatus.UNREAD,
    order_index: finiteOr(d.order_index ?? 0, 0),
    reading_minutes: Math.max(0, finiteOr(d.reading_minutes ?? 0, 0)),
    video_duration: typeof d.video_duration === 'string' ? d.video_duration : null,
    channel_name: typeof d.channel_name === 'string' ? d.channel_name : null,
    tags: Array.isArray(d.tags)
      ? d.tags.filter((tag: unknown): tag is string => typeof tag === 'string')
      : [],
    scrape_status:
      d.scrape_status === 'degraded' || d.scrape_status === 'manual'
        ? d.scrape_status
        : 'ok',
    ...(httpStatus !== null ? { http_status: httpStatus } : {}),
    ...(d.pinned === true ? { pinned: true } : {}),
    created_at: timestampToIso(d.createdAt),
    updated_at: timestampToIso(d.updatedAt),
  };
}

interface WorkspaceBatchWriteOp {
  kind: 'folder' | 'link';
  id: string;
  rawId: string;
  data: Record<string, unknown>;
}

function buildWorkspaceBatchWriteOps(
  safeUid: string,
  folders: Folder[],
  links: LinkItem[],
  options?: { preserveCreatedAt?: boolean }
): WorkspaceBatchWriteOp[] {
  const folderIdMap = new Map<string, string>();
  for (const f of folders) {
    folderIdMap.set(f.id, sanitizeCloudId(f.id, 'fld'));
  }

  const ops: WorkspaceBatchWriteOp[] = [];

  for (const f of folders) {
    const safeFolderId = folderIdMap.get(f.id)!;
    const mappedParent = f.parent_id
      ? folderIdMap.get(f.parent_id) ??
        sanitizeOptionalParentId(f.parent_id, safeFolderId)
      : null;
    ops.push({
      kind: 'folder',
      id: safeFolderId,
      rawId: f.id,
      data: {
        ...buildCloudFolderFields(f, {
          id: safeFolderId,
          userId: safeUid,
          parentId: mappedParent === safeFolderId ? null : mappedParent,
        }),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  const fallbackFolderId =
    (folders[0] ? folderIdMap.get(folders[0].id) : undefined) ??
    defaultSeedFolderId(safeUid);

  for (const l of links) {
    if (!toHttpUrlOrEmpty(l.url)) continue;
    const rawFolderId =
      l.folder_id && l.folder_id.trim() && l.folder_id !== '__ungrouped__'
        ? l.folder_id
        : null;
    const mappedFolderId = rawFolderId
      ? folderIdMap.get(rawFolderId) ?? sanitizeCloudId(rawFolderId, 'fld')
      : fallbackFolderId;
    const safeLinkId = sanitizeCloudId(l.id, 'lnk');
    ops.push({
      kind: 'link',
      id: safeLinkId,
      rawId: l.id,
      data: {
        ...buildCloudLinkFields(l, {
          id: safeLinkId,
          userId: safeUid,
          folderId: mappedFolderId,
        }),
        createdAt: options?.preserveCreatedAt
          ? resolveCreatedAtField(l.created_at)
          : serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  return ops;
}

async function commitWorkspaceBatchWrites(
  safeUid: string,
  folders: Folder[],
  links: LinkItem[],
  options?: { trackInFlight?: boolean; preserveCreatedAt?: boolean }
): Promise<BatchWriteChunkResult> {
  const ops = buildWorkspaceBatchWriteOps(safeUid, folders, links, {
    preserveCreatedAt: options?.preserveCreatedAt,
  });
  const emptyResult: BatchWriteChunkResult = {
    committedFolderIds: [],
    committedLinkIds: [],
    failedFolderIds: [],
    failedLinkIds: [],
  };
  if (ops.length === 0) return emptyResult;

  const trackInFlight = Boolean(options?.trackInFlight);
  const trackedFolders: Array<[string, Promise<string>]> = [];
  const trackedLinks: Array<[string, Promise<void>]> = [];
  let resolveBatch: (() => void) | undefined;
  let rejectBatch: ((error: unknown) => void) | undefined;

  if (trackInFlight) {
    const batchPromise = new Promise<void>((resolve, reject) => {
      resolveBatch = resolve;
      rejectBatch = reject;
    });
    // Prevent unhandled rejection if no caller awaits an individual per-ID wrapper.
    batchPromise.catch(() => {});

    for (const op of ops) {
      const key = createKey(safeUid, op.id);
      if (op.kind === 'folder') {
        const folderPromise = batchPromise.then(() => op.id);
        folderPromise.catch(() => {});
        trackedFolders.push([key, folderPromise]);
        inFlightFolderCreates.set(key, folderPromise);
      } else {
        trackedLinks.push([key, batchPromise]);
        inFlightLinkCreates.set(key, batchPromise);
      }
    }
  }

  const chunks = chunkWrites(ops);
  const committedFolderIds: string[] = [];
  const committedLinkIds: string[] = [];
  let failedChunkIndex = -1;

  try {
    for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx++) {
      failedChunkIndex = chunkIdx;
      const chunk = chunks[chunkIdx];
      const batch = writeBatch(db);
      for (const op of chunk) {
        const collectionName = op.kind === 'folder' ? 'folders' : 'links';
        batch.set(doc(db, 'users', safeUid, collectionName, op.id), op.data);
      }
      await commitFirestoreWrite(batch.commit());
      for (const op of chunk) {
        if (op.kind === 'folder') {
          knownCloudFolderIds.add(op.id);
          committedFolderIds.push(op.rawId);
          if (op.id !== op.rawId) committedFolderIds.push(op.id);
        } else {
          recordKnownCloudLink(
            op.id,
            op.rawId,
            op.data.status === LinkStatus.ARCHIVED
          );
          committedLinkIds.push(op.rawId);
          if (op.id !== op.rawId) committedLinkIds.push(op.id);
        }
      }
    }
    resolveBatch?.();
    return {
      committedFolderIds,
      committedLinkIds,
      failedFolderIds: [],
      failedLinkIds: [],
    };
  } catch (error) {
    rejectBatch?.(error);
    const failedFolderIds: string[] = [];
    const failedLinkIds: string[] = [];
    const startIdx = failedChunkIndex >= 0 ? failedChunkIndex : 0;
    for (let i = startIdx; i < chunks.length; i++) {
      for (const op of chunks[i]) {
        if (op.kind === 'folder') {
          failedFolderIds.push(op.rawId);
          if (op.id !== op.rawId) failedFolderIds.push(op.id);
        } else {
          failedLinkIds.push(op.rawId);
          if (op.id !== op.rawId) failedLinkIds.push(op.id);
        }
      }
    }
    logRedactedFirestoreError(error, OperationType.WRITE, `users/${safeUid}`);
    throw new PartialWorkspaceBatchError(
      OperationType.WRITE,
      extractErrorCode(error),
      {
        committedFolderIds,
        committedLinkIds,
        failedFolderIds,
        failedLinkIds,
      }
    );
  } finally {
    for (const [key, promise] of trackedFolders) {
      if (inFlightFolderCreates.get(key) === promise) {
        inFlightFolderCreates.delete(key);
      }
    }
    for (const [key, promise] of trackedLinks) {
      if (inFlightLinkCreates.get(key) === promise) {
        inFlightLinkCreates.delete(key);
      }
    }
  }
}

/**
 * Merges guest workspace data into Firestore in ≤500-op batches (folders before links); throws on failure.
 * Returns false only if no matching signed-in user exists (or while offline), signaling callers not to record seeded ids yet.
 */
export async function ensureUserWorkspaceSeededInFirestore(
  uid: string,
  seedFolders: Folder[],
  seedLinks: LinkItem[],
  alreadySeededIds: ReadonlySet<string> = new Set(),
  defaultFolderName: string = FALLBACK_SAVED_GROUP_NAME
): Promise<boolean> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid || isBrowserOffline()) {
    return false;
  }

  // Skip Firestore reads/migration wait when no guest items are eligible to upload
  // (subscribeToUserWorkspace still runs legacy root migration in the background).
  if (seedFolders.length === 0 && seedLinks.length === 0) {
    return true;
  }
  const dryPlan = planWorkspaceSeed(
    { folders: seedFolders, links: seedLinks },
    { folders: [], links: [] },
    safeUid,
    alreadySeededIds,
    defaultFolderName
  );
  if (dryPlan.folders.length === 0 && dryPlan.links.length === 0) {
    return true;
  }

  await migrateLegacyRootWorkspaceIfNeeded(uid, defaultFolderName);
  if (resolveAuthorizedSafeUid(uid) !== safeUid || isBrowserOffline()) {
    return false;
  }

  const userFoldersCollectionPath = `users/${safeUid}/folders`;
  const readCloudWorkspace = async (
    fromServer: boolean
  ): Promise<{ folders: Folder[]; links: LinkItem[] }> => {
    const reader = fromServer ? getDocsFromServer : getDocs;
    try {
      // Subcollection paths are already owner-scoped by firestore.rules; no redundant where('user_id') needed.
      const [existingFoldersSnap, existingLinksSnap] = await Promise.all([
        reader(collection(db, 'users', safeUid, 'folders')),
        reader(collection(db, 'users', safeUid, 'links')),
      ]);
      return {
        folders: existingFoldersSnap.docs.map((docSnap) =>
          mapFolderDoc(docSnap.id, docSnap.data(), safeUid)
        ),
        links: existingLinksSnap.docs.map((docSnap) =>
          mapLinkDoc(docSnap.id, docSnap.data(), safeUid)
        ),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, userFoldersCollectionPath);
    }
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    const cloudWorkspace = await readCloudWorkspace(attempt > 0);
    const plan = planWorkspaceSeed(
      { folders: seedFolders, links: seedLinks },
      cloudWorkspace,
      safeUid,
      alreadySeededIds,
      defaultFolderName
    );
    if (plan.folders.length === 0 && plan.links.length === 0) return true;

    try {
      await commitWorkspaceBatchWrites(safeUid, plan.folders, plan.links);
      return true;
    } catch (error) {
      // Multi-tab sign-in race: another tab may have committed the same deterministic IDs
      // between read and write, turning batch.set(..., { createdAt }) into a rejected update.
      if (
        attempt === 0 &&
        extractErrorCode(error) === 'permission-denied' &&
        !isBrowserOffline() &&
        resolveAuthorizedSafeUid(uid) === safeUid
      ) {
        continue;
      }
      throw error;
    }
  }
  return true;
}

export interface FirestoreSnapshotMeta {
  hasPendingWrites: boolean;
  fromCache: boolean;
}

function areFolderListsEqual(a: Folder[] | null, b: Folder[]): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const fa = a[i];
    const fb = b[i];
    if (
      fa.id !== fb.id ||
      fa.name !== fb.name ||
      fa.parent_id !== fb.parent_id ||
      fa.order_index !== fb.order_index ||
      fa.color !== fb.color ||
      fa.collapsed !== fb.collapsed ||
      Boolean(fa.pinned) !== Boolean(fb.pinned) ||
      fa.user_id !== fb.user_id
    ) {
      return false;
    }
  }
  return true;
}

function retainInFlightIds(
  targetSet: Set<string>,
  inFlightMap: ReadonlyMap<string, unknown>,
  safeUid: string
): void {
  const prefix = `${safeUid}:`;
  for (const key of inFlightMap.keys()) {
    if (key.startsWith(prefix)) {
      targetSet.add(key.slice(prefix.length));
    }
  }
}

async function fetchArchivedLinksCount(uid: string): Promise<number | null> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid || isBrowserOffline()) return null;
  try {
    const archivedQuery = query(
      collection(db, 'users', safeUid, 'links'),
      where('status', '==', LinkStatus.ARCHIVED)
    );
    const snap = await getCountFromServer(archivedQuery);
    return snap.data().count;
  } catch {
    return null;
  }
}

export interface SubscribeWorkspaceOptions {
  /** When true, only subscribes to UNREAD & READING links initially; ARCHIVED loads on demand. */
  lazyArchived?: boolean;
  onArchivedCountChange?: (count: number | null) => void;
}

/**
 * Subscribes to archived links lazily once the user opens Archived filter, Search, or Export.
 */
export function subscribeToArchivedLinks(
  uid: string,
  onArchivedLinksChange: (links: LinkItem[], meta: FirestoreSnapshotMeta) => void,
  onError: (error: unknown) => void
): () => void {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid) return () => {};

  const myArchivedSubId = ++activeArchivedSubscriptionId;
  let cancelled = false;
  resetArchivedCloudCaches();
  archivedCacheUid = safeUid;
  syncKnownCloudLinkCaches(safeUid);

  const archivedQuery = query(
    collection(db, 'users', safeUid, 'links'),
    where('status', '==', LinkStatus.ARCHIVED)
  );
  const deletedLinkDocIds = new Set<string>();

  const unsub = onSnapshot(
    archivedQuery,
    (snapshot) => {
      if (cancelled || myArchivedSubId !== activeArchivedSubscriptionId) return;
      archivedCloudLinkIds.clear();
      archivedDocIdByLinkId.clear();
      const archivedLinks: LinkItem[] = [];
      for (const docSnap of snapshot.docs) {
        const d = docSnap.data({ serverTimestamps: 'estimate' });
        if (isLegacyMockLink(d)) {
          if (!deletedLinkDocIds.has(docSnap.id)) {
            deletedLinkDocIds.add(docSnap.id);
            void deleteDoc(doc(db, 'users', safeUid, 'links', docSnap.id)).catch(
              () => {}
            );
          }
          continue;
        }
        const resolvedId = String(d.id || docSnap.id);
        archivedCloudLinkIds.add(docSnap.id);
        archivedCloudLinkIds.add(resolvedId);
        archivedDocIdByLinkId.set(resolvedId, docSnap.id);
        archivedDocIdByLinkId.set(docSnap.id, docSnap.id);
        archivedLinks.push(mapLinkDoc(docSnap.id, d, safeUid));
      }
      archivedLinks.sort((a, b) => a.order_index - b.order_index);
      latestArchivedCloudLinks = archivedLinks;
      hasLoadedArchivedLinks = true;
      syncKnownCloudLinkCaches(safeUid);
      onArchivedLinksChange(archivedLinks, {
        hasPendingWrites: snapshot.metadata.hasPendingWrites,
        fromCache: snapshot.metadata.fromCache,
      });
    },
    (error) => {
      if (cancelled || myArchivedSubId !== activeArchivedSubscriptionId) return;
      console.error(
        'Firestore archived listener error',
        `users/${safeUid}/links`,
        error
      );
      onError(error);
    }
  );

  return () => {
    cancelled = true;
    unsub();
    if (myArchivedSubId === activeArchivedSubscriptionId) {
      resetArchivedCloudCaches();
      syncKnownCloudLinkCaches(safeUid);
    }
  };
}

/**
 * Subscribes to the user's folders and links, forwarding SDK listener errors to `onError`
 * rather than throwing inside the uncaught Firestore callback.
 */
export function subscribeToUserWorkspace(
  uid: string,
  onFoldersChange: (folders: Folder[], meta: FirestoreSnapshotMeta) => void,
  onLinksChange: (links: LinkItem[], meta: FirestoreSnapshotMeta) => void,
  onError: (error: unknown) => void,
  defaultFolderName: string = FALLBACK_SAVED_GROUP_NAME,
  options?: SubscribeWorkspaceOptions
): () => void {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid) return () => {};

  const mySubId = ++activeSubscriptionId;
  const lazyArchived = Boolean(options?.lazyArchived);

  knownCloudFolderIds.clear();
  activeCloudLinkIds.clear();
  activeDocIdByLinkId.clear();
  latestCloudLinks = [];
  hasLoadedCloudFolders = false;
  hasLoadedCloudLinks = false;
  workspaceIncludesArchivedLinks = !lazyArchived;
  if (archivedCacheUid !== safeUid) {
    activeArchivedSubscriptionId += 1;
    resetArchivedCloudCaches();
  }
  syncKnownCloudLinkCaches(safeUid);

  if (!isBrowserOffline()) {
    void migrateLegacyRootWorkspaceIfNeeded(uid, defaultFolderName);
  }

  // Subcollection paths are already owner-scoped by firestore.rules; no redundant where('user_id') needed.
  const foldersQuery = collection(db, 'users', safeUid, 'folders');
  const linksQuery = lazyArchived
    ? query(
        collection(db, 'users', safeUid, 'links'),
        where('status', 'in', [LinkStatus.UNREAD, LinkStatus.READING])
      )
    : collection(db, 'users', safeUid, 'links');

  let cancelled = false;
  if (lazyArchived && options?.onArchivedCountChange) {
    void fetchArchivedLinksCount(uid).then((count) => {
      if (!cancelled && mySubId === activeSubscriptionId) {
        options.onArchivedCountChange?.(count);
      }
    });
  }

  let latestRawFolders: Array<{ docId: string; folder: Folder }> = [];
  let latestFoldersMeta: FirestoreSnapshotMeta = {
    hasPendingWrites: false,
    fromCache: true,
  };
  let latestRealLinks: LinkItem[] = [];
  let hasLoadedFolders = false;
  let hasLoadedLinks = false;
  let lastEmittedFolders: Folder[] | null = null;
  const deletedFolderDocIds = new Set<string>();
  const deletedLinkDocIds = new Set<string>();

  const emitCleanedFolders = (onlyIfChanged = false) => {
    if (!hasLoadedFolders) return;
    let nextFolders: Folder[];
    if (!hasLoadedLinks || lazyArchived) {
      // Do not auto-delete legacy seed folders while archived links haven't loaded.
      nextFolders = latestRawFolders
        .filter((entry) => !isLegacySeedFolder(entry.folder) || lazyArchived)
        .map((entry) => entry.folder);
    } else {
      const usedFolderIds = new Set(
        latestRealLinks.map((l) => l.folder_id).filter(Boolean)
      );

      nextFolders = [];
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
          nextFolders.push(entry.folder);
        }
      }
    }

    if (onlyIfChanged && areFolderListsEqual(lastEmittedFolders, nextFolders)) {
      return;
    }
    lastEmittedFolders = nextFolders;
    onFoldersChange(nextFolders, latestFoldersMeta);
  };

  const unsubFolders = onSnapshot(
    foldersQuery,
    (snapshot) => {
      if (cancelled || mySubId !== activeSubscriptionId) return;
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
      retainInFlightIds(knownCloudFolderIds, inFlightFolderCreates, safeUid);
      latestFoldersMeta = {
        hasPendingWrites: snapshot.metadata.hasPendingWrites,
        fromCache: snapshot.metadata.fromCache,
      };
      hasLoadedFolders = true;
      hasLoadedCloudFolders = true;
      emitCleanedFolders(false);
    },
    (error) => {
      if (cancelled || mySubId !== activeSubscriptionId) return;
      console.error('Firestore listener error', `users/${safeUid}/folders`, error);
      onError(error);
    }
  );

  const unsubLinks = onSnapshot(
    linksQuery,
    (snapshot) => {
      if (cancelled || mySubId !== activeSubscriptionId) return;
      activeCloudLinkIds.clear();
      activeDocIdByLinkId.clear();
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
        activeCloudLinkIds.add(docSnap.id);
        activeCloudLinkIds.add(resolvedId);
        activeDocIdByLinkId.set(resolvedId, docSnap.id);
        activeDocIdByLinkId.set(docSnap.id, docSnap.id);
        realLinks.push(mapLinkDoc(docSnap.id, d, safeUid));
      }
      syncKnownCloudLinkCaches(safeUid);
      realLinks.sort((a, b) => a.order_index - b.order_index);
      latestRealLinks = realLinks;
      latestCloudLinks = realLinks;
      hasLoadedLinks = true;
      hasLoadedCloudLinks = true;
      onLinksChange(realLinks, {
        hasPendingWrites: snapshot.metadata.hasPendingWrites,
        fromCache: snapshot.metadata.fromCache,
      });
      emitCleanedFolders(true);
    },
    (error) => {
      if (cancelled || mySubId !== activeSubscriptionId) return;
      console.error('Firestore listener error', `users/${safeUid}/links`, error);
      onError(error);
    }
  );

  return () => {
    cancelled = true;
    unsubFolders();
    unsubLinks();
    if (mySubId === activeSubscriptionId) {
      knownCloudFolderIds.clear();
      activeCloudLinkIds.clear();
      activeDocIdByLinkId.clear();
      latestCloudLinks = [];
      hasLoadedCloudFolders = false;
      hasLoadedCloudLinks = false;
      workspaceIncludesArchivedLinks = false;
      syncKnownCloudLinkCaches(null);
    }
  };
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

export async function createFolderInFirestore(
  uid: string,
  folder: Folder,
  options?: { checkExisting?: boolean; preserveCreatedAt?: string | null }
): Promise<string> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid) return folder.id;
  const rawFolderId =
    !folder.id || folder.id === '__ungrouped__'
      ? defaultSeedFolderId(safeUid)
      : folder.id;
  const folderId = sanitizeCloudId(rawFolderId, 'fld');

  const key = createKey(safeUid, folderId);
  const existingInFlight = inFlightFolderCreates.get(key);
  if (existingInFlight) {
    return isBrowserOffline() ? folderId : existingInFlight;
  }

  if (knownCloudFolderIds.has(folderId)) {
    return folderId;
  }

  const createPromise = (async () => {
    const folderRef = doc(db, 'users', safeUid, 'folders', folderId);
    if ((options?.checkExisting || !hasLoadedCloudFolders) && !isBrowserOffline()) {
      try {
        const existingSnap = await getDoc(folderRef);
        if (existingSnap.exists()) {
          knownCloudFolderIds.add(folderId);
          return folderId;
        }
      } catch {
        // Proceed to create if getDoc failed or doc did not exist
      }
    }

    const path = `users/${safeUid}/folders/${folderId}`;
    try {
      await commitFirestoreWrite(
        setDoc(folderRef, {
          ...buildCloudFolderFields(folder, {
            id: folderId,
            userId: safeUid,
            parentId: sanitizeOptionalParentId(folder.parent_id, folderId),
          }),
          createdAt: resolveCreatedAtField(options?.preserveCreatedAt),
          updatedAt: serverTimestamp(),
        })
      );
      knownCloudFolderIds.add(folderId);
      return folderId;
    } catch (error) {
      if (extractErrorCode(error) === 'permission-denied' && !isBrowserOffline()) {
        // Another tab/device may have created this folder between check and setDoc,
        // turning setDoc(..., { createdAt }) into a rejected update.
        if ((await readDocExists(folderRef)) === true) {
          knownCloudFolderIds.add(folderId);
          return folderId;
        }
      }
      knownCloudFolderIds.delete(folderId);
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  })().finally(() => {
    if (inFlightFolderCreates.get(key) === createPromise) {
      inFlightFolderCreates.delete(key);
    }
  });

  inFlightFolderCreates.set(key, createPromise);
  return createPromise;
}

export async function updateFolderInFirestore(
  uid: string,
  folderId: string,
  patch: Partial<
    Pick<
      Folder,
      'name' | 'parent_id' | 'color' | 'collapsed' | 'pinned' | 'order_index'
    >
  >
): Promise<void> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid) return;
  const safeId = sanitizeCloudId(folderId, 'fld');

  await awaitPendingFolderCreates(safeUid, [safeId]);
  if (resolveAuthorizedSafeUid(uid) !== safeUid) return;

  const path = `users/${safeUid}/folders/${safeId}`;
  if (hasLoadedCloudFolders && !knownCloudFolderIds.has(safeId) && !isBrowserOffline()) {
    let existingSnap;
    try {
      existingSnap = await getDoc(
        doc(db, 'users', safeUid, 'folders', safeId)
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
    if (!existingSnap.exists()) return;
    knownCloudFolderIds.add(safeId);
  }
  const updatePayload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (patch.name !== undefined) {
    updatePayload.name = sanitizeFolderName(patch.name);
  }
  if (patch.parent_id !== undefined) {
    updatePayload.parent_id = sanitizeOptionalParentId(patch.parent_id, safeId);
  }
  if (patch.color !== undefined) {
    updatePayload.color =
      typeof patch.color === 'string' && ALLOWED_FOLDER_COLORS.has(patch.color)
        ? (patch.color as TabGroupColor)
        : 'blue';
  }
  if (patch.collapsed !== undefined) {
    updatePayload.collapsed = Boolean(patch.collapsed);
  }
  if (patch.pinned !== undefined) {
    updatePayload.pinned = Boolean(patch.pinned);
  }
  if (patch.order_index !== undefined) {
    updatePayload.order_index = clampOrderIndex(patch.order_index, 0);
  }

  if (Object.keys(updatePayload).length <= 1) {
    return;
  }

  try {
    await commitFirestoreWrite(
      updateDoc(
        doc(db, 'users', safeUid, 'folders', safeId),
        updatePayload
      )
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

interface FolderUpdateChunkOp {
  docId: string;
  data: Record<string, unknown>;
}

async function commitFolderUpdateChunks(
  safeUid: string,
  ops: FolderUpdateChunkOp[]
): Promise<void> {
  if (ops.length === 0) return;
  if (ops.length === 1) {
    const [only] = ops;
    try {
      await commitFirestoreWrite(
        updateDoc(doc(db, 'users', safeUid, 'folders', only.docId), only.data)
      );
      knownCloudFolderIds.add(only.docId);
    } catch (error) {
      if (extractErrorCode(error) === 'not-found') {
        knownCloudFolderIds.delete(only.docId);
        return;
      }
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `users/${safeUid}/folders/${only.docId}`
      );
    }
    return;
  }

  for (const chunk of chunkWrites(ops)) {
    const batch = writeBatch(db);
    for (const op of chunk) {
      batch.update(doc(db, 'users', safeUid, 'folders', op.docId), op.data);
    }
    try {
      await commitFirestoreWrite(batch.commit());
      for (const op of chunk) {
        knownCloudFolderIds.add(op.docId);
      }
    } catch (batchError) {
      if (extractErrorCode(batchError) === 'not-found') {
        for (const op of chunk) {
          try {
            await commitFirestoreWrite(
              updateDoc(doc(db, 'users', safeUid, 'folders', op.docId), op.data)
            );
            knownCloudFolderIds.add(op.docId);
          } catch (singleError) {
            if (extractErrorCode(singleError) === 'not-found') {
              knownCloudFolderIds.delete(op.docId);
              continue;
            }
            handleFirestoreError(
              singleError,
              OperationType.UPDATE,
              `users/${safeUid}/folders/${op.docId}`
            );
          }
        }
      } else {
        handleFirestoreError(
          batchError,
          OperationType.UPDATE,
          `users/${safeUid}/folders`
        );
      }
    }
  }
}

/** Commits folder `collapsed` state updates in single write or ≤500-op batches. */
export async function batchUpdateFoldersCollapsedInFirestore(
  uid: string,
  updates: ReadonlyArray<{ id: string; collapsed: boolean }>
): Promise<void> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid || updates.length === 0) {
    return;
  }

  const collapsedByDocId = new Map<string, boolean>();
  for (const entry of updates) {
    if (!entry.id) continue;
    collapsedByDocId.set(sanitizeCloudId(entry.id, 'fld'), Boolean(entry.collapsed));
  }
  if (collapsedByDocId.size === 0) return;

  await awaitPendingFolderCreates(safeUid, collapsedByDocId.keys());
  if (resolveAuthorizedSafeUid(uid) !== safeUid) return;

  const ops: FolderUpdateChunkOp[] = Array.from(
    collapsedByDocId.entries(),
    ([docId, collapsed]) => ({
      docId,
      data: {
        collapsed,
        updatedAt: serverTimestamp(),
      },
    })
  );
  await commitFolderUpdateChunks(safeUid, ops);
}

/** Commits folder order (and optional parent_id) changes in single write or ≤500-op batches. */
export async function syncReorderedFoldersInFirestore(
  uid: string,
  changedFolders: Array<
    Pick<Folder, 'id' | 'order_index'> & { parent_id?: string | null }
  >
): Promise<void> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid || changedFolders.length === 0) {
    return;
  }

  await awaitPendingFolderCreates(
    safeUid,
    changedFolders.map((folder) => sanitizeCloudId(folder.id, 'fld'))
  );
  if (resolveAuthorizedSafeUid(uid) !== safeUid) return;

  const ops: FolderUpdateChunkOp[] = [];
  const seenDocIds = new Set<string>();
  for (const folder of changedFolders) {
    const safeId = sanitizeCloudId(folder.id, 'fld');
    if (seenDocIds.has(safeId)) continue;
    seenDocIds.add(safeId);
    const data: Record<string, unknown> = {
      order_index: clampOrderIndex(folder.order_index, 0),
      updatedAt: serverTimestamp(),
    };
    if (folder.parent_id !== undefined) {
      data.parent_id = sanitizeOptionalParentId(folder.parent_id, safeId);
    }
    ops.push({ docId: safeId, data });
  }
  await commitFolderUpdateChunks(safeUid, ops);
}

/**
 * Creates multiple folders and links in ≤500-op batches (folders first, then links).
 * Registers per-ID in-flight promises so immediate edits/deletes serialize behind the batch.
 * Returns committed vs failed chunk IDs (or throws `PartialWorkspaceBatchError` with them on failure).
 */
export async function batchCreateWorkspaceItemsInFirestore(
  uid: string,
  folders: Folder[],
  links: LinkItem[],
  options?: { preserveCreatedAt?: boolean }
): Promise<BatchWriteChunkResult> {
  const empty: BatchWriteChunkResult = {
    committedFolderIds: [],
    committedLinkIds: [],
    failedFolderIds: [],
    failedLinkIds: [],
  };
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid || (folders.length === 0 && links.length === 0)) return empty;
  return commitWorkspaceBatchWrites(safeUid, folders, links, {
    trackInFlight: true,
    preserveCreatedAt: options?.preserveCreatedAt,
  });
}

/**
 * Deletes a folder subtree and all its links (including archived links and hidden twins from raw snapshots).
 * Batches ≤500 ops with links before folders so a failed link delete never orphans links.
 * Never skips deletes based on `knownCloud*Ids` since Firestore `batch.delete` is idempotent.
 */
export async function deleteFoldersInFirestore(
  uid: string,
  folderIds: string[],
  knownLinks: LinkItem[]
): Promise<void> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid) return;
  const safeFolderIds = folderIds.map((id) => sanitizeCloudId(id, 'fld'));
  const uniqueSafeFolderIds = Array.from(new Set(safeFolderIds));
  const linkIds = cascadeLinkIds({
    folderIds: new Set([...folderIds, ...uniqueSafeFolderIds]),
    visibleLinks: knownLinks,
    cloudLinks: [...latestCloudLinks, ...latestArchivedCloudLinks],
  });

  await Promise.all([
    awaitPendingFolderCreates(safeUid, uniqueSafeFolderIds),
    awaitPendingLinkCreates(safeUid, linkIds),
  ]);
  if (resolveAuthorizedSafeUid(uid) !== safeUid) return;

  const ops: Array<{ kind: 'folder' | 'link'; docId: string; linkId?: string }> = [];
  const queuedLinkDocIds = new Set<string>();
  for (const linkId of linkIds) {
    const docId = cloudDocIdByLinkId.get(linkId) ?? sanitizeCloudId(linkId, 'lnk');
    if (queuedLinkDocIds.has(docId)) continue;
    queuedLinkDocIds.add(docId);
    ops.push({ kind: 'link', docId, linkId });
  }

  const archivedLinksAlreadyLoaded =
    hasLoadedArchivedLinks || (workspaceIncludesArchivedLinks && hasLoadedCloudLinks);
  if (!archivedLinksAlreadyLoaded && !isBrowserOffline() && uniqueSafeFolderIds.length > 0) {
    try {
      const folderChunks = chunkWrites(uniqueSafeFolderIds, 30);
      const snaps = await Promise.all(
        folderChunks.map((folderChunk) =>
          getDocs(
            query(
              collection(db, 'users', safeUid, 'links'),
              where('folder_id', 'in', folderChunk)
            )
          )
        )
      );
      for (const snap of snaps) {
        for (const docSnap of snap.docs) {
          if (queuedLinkDocIds.has(docSnap.id)) continue;
          queuedLinkDocIds.add(docSnap.id);
          const data = docSnap.data();
          const resolvedId =
            typeof data?.id === 'string' && data.id ? data.id : docSnap.id;
          ops.push({ kind: 'link', docId: docSnap.id, linkId: resolvedId });
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `users/${safeUid}/links`);
    }
    if (resolveAuthorizedSafeUid(uid) !== safeUid) return;
  }

  for (const folderDocId of uniqueSafeFolderIds) {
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
      await commitFirestoreWrite(batch.commit());
      for (const op of chunk) {
        if (op.kind === 'folder') {
          knownCloudFolderIds.delete(op.docId);
        } else {
          evictKnownCloudLink(op.docId, op.linkId);
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${safeUid}/folders`);
  }
}

export type FirestoreLinkPatch = CloudLinkUpdatePatch;

async function repairLinkDocWithPatchInFirestore(
  safeUid: string,
  docId: string,
  patch: FirestoreLinkPatch,
  resolvedFolderId?: string
): Promise<boolean> {
  const linkRef = doc(db, 'users', safeUid, 'links', docId);
  const snap = await getDoc(linkRef);
  if (!snap.exists()) {
    evictKnownCloudLink(docId);
    return false;
  }

  // Full overwrite (without `{ merge: true }`) strips unknown legacy keys and repairs
  // invalid fields so `isValidLink` in firestore.rules succeeds while preserving `createdAt`.
  const existingData = snap.data();
  const existingLink = mapLinkDoc(docId, existingData, safeUid);
  const repairedFields = buildRepairedCloudLinkFieldsFromPatch(
    existingLink,
    existingData?.url,
    patch,
    {
      id: docId,
      userId: safeUid,
      resolvedFolderId,
      fallbackFolderId: defaultSeedFolderId(safeUid),
    }
  );
  const existingCreatedAt = snap.get('createdAt');
  const createdAt =
    existingCreatedAt instanceof Timestamp
      ? existingCreatedAt
      : serverTimestamp();
  await commitFirestoreWrite(
    setDoc(linkRef, {
      ...repairedFields,
      createdAt,
      updatedAt: serverTimestamp(),
    })
  );
  recordKnownCloudLink(
    docId,
    existingLink.id,
    repairedFields.status === LinkStatus.ARCHIVED
  );
  return true;
}

async function applyLinkUpdateDoc(
  uid: string,
  safeUid: string,
  safeId: string,
  patch: FirestoreLinkPatch,
  fallbackFolder?: Partial<Folder>,
  defaultFolderName: string = FALLBACK_SAVED_GROUP_NAME
): Promise<void> {
  const path = `users/${safeUid}/links/${safeId}`;
  let resolvedFolderId: string | undefined;

  if (
    typeof patch.folder_id === 'string' &&
    patch.folder_id.trim() &&
    patch.folder_id !== '__ungrouped__'
  ) {
    const safeFolderId = sanitizeCloudId(patch.folder_id, 'fld');
    resolvedFolderId = await createFolderInFirestore(uid, {
      id: safeFolderId,
      user_id: safeUid,
      name: fallbackFolder?.name || defaultFolderName,
      parent_id: fallbackFolder?.parent_id ?? null,
      order_index: fallbackFolder?.order_index ?? 0,
      color: fallbackFolder?.color ?? 'blue',
      collapsed: Boolean(fallbackFolder?.collapsed),
      ...(fallbackFolder?.pinned ? { pinned: true } : {}),
    });
  }

  const sanitizedFields = buildCloudLinkUpdateFields(patch, resolvedFolderId);

  // Only write to Firestore if at least one Firestore-governed field changed
  if (Object.keys(sanitizedFields).length === 0) {
    return;
  }

  const updatePayload: Record<string, unknown> = {
    ...sanitizedFields,
    updatedAt: serverTimestamp(),
  };

  try {
    await commitFirestoreWrite(
      updateDoc(doc(db, 'users', safeUid, 'links', safeId), updatePayload)
    );
    recordKnownCloudLink(
      safeId,
      undefined,
      typeof sanitizedFields.status === 'string'
        ? sanitizedFields.status === LinkStatus.ARCHIVED
        : undefined
    );
  } catch (error) {
    if (extractErrorCode(error) === 'permission-denied') {
      try {
        const repaired = await repairLinkDocWithPatchInFirestore(
          safeUid,
          safeId,
          patch,
          resolvedFolderId
        );
        if (repaired) {
          return;
        }
      } catch (repairError) {
        handleFirestoreError(repairError, OperationType.UPDATE, path);
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createLinkInFirestore(
  uid: string,
  link: LinkItem,
  fallbackFolderId: string,
  fallbackFolder?: Partial<Folder>,
  defaultFolderName: string = FALLBACK_SAVED_GROUP_NAME,
  options?: { preserveCreatedAt?: boolean }
): Promise<void> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid) return;
  const linkId = cloudDocIdByLinkId.get(link.id) ?? sanitizeCloudId(link.id, 'lnk');

  const key = createKey(safeUid, linkId);
  const existingInFlight = inFlightLinkCreates.get(key);
  if (existingInFlight) {
    if (isBrowserOffline()) return;
    return existingInFlight;
  }

  const createPromise = (async () => {
    const rawTargetFolderId =
      !link.folder_id || link.folder_id === '__ungrouped__'
        ? !fallbackFolderId || fallbackFolderId === '__ungrouped__'
          ? defaultSeedFolderId(safeUid)
          : fallbackFolderId
        : link.folder_id;

    // Guarantee the parent folder exists in /users/{safeUid}/folders/{folderId} before creating the link
    const verifiedFolderId = await createFolderInFirestore(uid, {
      id: rawTargetFolderId,
      user_id: safeUid,
      name: fallbackFolder?.name || defaultFolderName,
      parent_id: fallbackFolder?.parent_id ?? null,
      order_index: fallbackFolder?.order_index ?? 0,
      color: fallbackFolder?.color ?? 'blue',
      collapsed: Boolean(fallbackFolder?.collapsed),
      ...(fallbackFolder?.pinned ? { pinned: true } : {}),
    });

    const fullUpdatePatch: FirestoreLinkPatch = {
      url: link.url,
      domain: link.domain,
      title: link.title,
      original_title: link.original_title,
      description: link.description,
      folder_id: verifiedFolderId,
      status: link.status,
      order_index: link.order_index,
      image_url: link.image_url,
      favicon: link.favicon,
      reading_minutes: link.reading_minutes,
      scrape_status: link.scrape_status,
      http_status: link.http_status,
      pinned: link.pinned,
      tags: link.tags,
      channel_name: link.channel_name,
      video_duration: link.video_duration,
    };

    if (knownCloudLinkIds.has(linkId)) {
      await applyLinkUpdateDoc(
        uid,
        safeUid,
        linkId,
        fullUpdatePatch,
        fallbackFolder,
        defaultFolderName
      );
      return;
    }

    const linkRef = doc(db, 'users', safeUid, 'links', linkId);
    const path = `users/${safeUid}/links/${linkId}`;
    try {
      await commitFirestoreWrite(
        setDoc(linkRef, {
          ...buildCloudLinkFields(link, {
            id: linkId,
            userId: safeUid,
            folderId: verifiedFolderId,
          }),
          createdAt: options?.preserveCreatedAt
            ? resolveCreatedAtField(link.created_at)
            : serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      recordKnownCloudLink(linkId, link.id, link.status === LinkStatus.ARCHIVED);
    } catch (error) {
      evictKnownCloudLink(linkId, link.id);
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  })().finally(() => {
    if (inFlightLinkCreates.get(key) === createPromise) {
      inFlightLinkCreates.delete(key);
    }
  });

  inFlightLinkCreates.set(key, createPromise);
  return createPromise;
}

export async function updateLinkInFirestore(
  uid: string,
  linkId: string,
  patch: FirestoreLinkPatch,
  fallbackFolder?: Partial<Folder> | null,
  defaultFolderName: string = FALLBACK_SAVED_GROUP_NAME
): Promise<void> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid) return;
  const safeId = cloudDocIdByLinkId.get(linkId) ?? sanitizeCloudId(linkId, 'lnk');

  await awaitPendingLinkCreates(safeUid, [linkId]);
  if (resolveAuthorizedSafeUid(uid) !== safeUid) return;

  if (hasLoadedCloudLinks && !knownCloudLinkIds.has(safeId) && !isBrowserOffline()) {
    const linkRef = doc(db, 'users', safeUid, 'links', safeId);
    const path = `users/${safeUid}/links/${safeId}`;
    let existingSnap;
    try {
      existingSnap = await getDoc(linkRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
    if (!existingSnap.exists()) {
      return;
    }
    recordKnownCloudLink(safeId, linkId);
  }

  await applyLinkUpdateDoc(
    uid,
    safeUid,
    safeId,
    patch,
    fallbackFolder ?? undefined,
    defaultFolderName
  );
}

async function repairLinkDocInFirestore(
  safeUid: string,
  link: LinkItem,
  docId: string,
  safeFolderId: string,
  safeOrderIndex: number,
  options?: { allowCreateIfMissing?: boolean }
): Promise<boolean> {
  const linkRef = doc(db, 'users', safeUid, 'links', docId);
  const snap = await getDoc(linkRef);
  let isArchived = link.status === LinkStatus.ARCHIVED;

  if (snap.exists()) {
    // Full overwrite (without `{ merge: true }`) strips unknown legacy keys so
    // `data.keys().hasOnly(linkKeys())` in firestore.rules succeeds while preserving
    // `createdAt` and concurrent edits to all non-move fields on the server document.
    const existingData = snap.data();
    const existingLink = mapLinkDoc(docId, existingData, safeUid);
    const repairedFields = buildRepairedCloudLinkFieldsFromPatch(
      existingLink,
      existingData?.url,
      {
        folder_id: safeFolderId,
        order_index: safeOrderIndex,
      },
      {
        id: docId,
        userId: safeUid,
        resolvedFolderId: safeFolderId,
        fallbackFolderId: defaultSeedFolderId(safeUid),
      }
    );
    isArchived = repairedFields.status === LinkStatus.ARCHIVED;
    const existingCreatedAt = snap.get('createdAt');
    const createdAt =
      existingCreatedAt instanceof Timestamp
        ? existingCreatedAt
        : serverTimestamp();
    await commitFirestoreWrite(
      setDoc(linkRef, {
        ...repairedFields,
        createdAt,
        updatedAt: serverTimestamp(),
      })
    );
  } else if (options?.allowCreateIfMissing) {
    await commitFirestoreWrite(
      setDoc(linkRef, {
        ...buildCloudLinkFields(link, {
          id: docId,
          userId: safeUid,
          folderId: safeFolderId,
        }),
        order_index: safeOrderIndex,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  } else {
    return false;
  }
  recordKnownCloudLink(docId, link.id, isArchived);
  return true;
}

interface LinkUpdateChunkOp {
  docId: string;
  rawId: string;
  data: Record<string, unknown>;
  repair: () => Promise<boolean>;
}

async function commitLinkUpdateChunks(
  safeUid: string,
  ops: LinkUpdateChunkOp[]
): Promise<void> {
  for (const chunk of chunkWrites(ops)) {
    const batch = writeBatch(db);
    for (const op of chunk) {
      batch.update(doc(db, 'users', safeUid, 'links', op.docId), op.data);
    }
    try {
      await commitFirestoreWrite(batch.commit());
      for (const op of chunk) {
        recordKnownCloudLink(op.docId, op.rawId);
      }
    } catch (batchError) {
      const batchCode = extractErrorCode(batchError);
      if (batchCode === 'not-found' || batchCode === 'permission-denied') {
        for (const op of chunk) {
          try {
            await commitFirestoreWrite(
              updateDoc(doc(db, 'users', safeUid, 'links', op.docId), op.data)
            );
            recordKnownCloudLink(op.docId, op.rawId);
          } catch (singleError) {
            const singleCode = extractErrorCode(singleError);
            if (singleCode === 'not-found') {
              evictKnownCloudLink(op.docId, op.rawId);
              continue;
            }
            if (singleCode === 'permission-denied') {
              try {
                const repaired = await op.repair();
                if (!repaired) {
                  evictKnownCloudLink(op.docId, op.rawId);
                }
                continue;
              } catch (repairError) {
                handleFirestoreError(
                  repairError,
                  OperationType.UPDATE,
                  `users/${safeUid}/links/${op.docId}`
                );
              }
            }
            handleFirestoreError(
              singleError,
              OperationType.UPDATE,
              `users/${safeUid}/links/${op.docId}`
            );
          }
        }
      } else {
        handleFirestoreError(
          batchError,
          OperationType.UPDATE,
          `users/${safeUid}/links`
        );
      }
    }
  }
}

/**
 * Syncs the moved link first, then batches any rebalanced siblings in ≤500-op writes;
 * only creates missing links when `mayCreateMovedLink` is true.
 * Returns false without writing if an update-only moved link no longer exists so the caller drops it.
 */
export async function syncReorderedLinksInFirestore(
  uid: string,
  movedLinkId: string,
  changedLinks: LinkItem[],
  allFolders: Folder[],
  mayCreateMovedLink: boolean,
  defaultFolderName: string = FALLBACK_SAVED_GROUP_NAME
): Promise<boolean> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid || changedLinks.length === 0) {
    return true;
  }

  // Serialize behind any pending creates for the links being reordered (skipped offline so local queue never deadlocks).
  await awaitPendingLinkCreates(
    safeUid,
    changedLinks.map((item) => item.id)
  );
  if (resolveAuthorizedSafeUid(uid) !== safeUid) return true;

  const safeMovedLinkId =
    cloudDocIdByLinkId.get(movedLinkId) ?? sanitizeCloudId(movedLinkId, 'lnk');
  const folderById = new Map(allFolders.map((f) => [f.id, f]));
  const defaultFolderId = allFolders[0]?.id || defaultSeedFolderId(safeUid);

  const movedLink =
    changedLinks.find(
      (item) =>
        item.id === movedLinkId ||
        (cloudDocIdByLinkId.get(item.id) ?? sanitizeCloudId(item.id, 'lnk')) ===
          safeMovedLinkId
    ) ?? null;

  // A moved link the listener does not know (e.g. dragged from the cached board before the
  // first snapshot) that this device may not create: write nothing when it is gone.
  let movedLinkMissing = false;
  if (movedLink && !mayCreateMovedLink && !isBrowserOffline()) {
    const docId =
      cloudDocIdByLinkId.get(movedLink.id) ?? sanitizeCloudId(movedLink.id, 'lnk');
    if (!knownCloudLinkIds.has(docId)) {
      movedLinkMissing =
        (await readDocExists(doc(db, 'users', safeUid, 'links', docId))) === false;
    }
  }

  // Commit the moved link in its own request first so a failing sibling update cannot roll it back.
  if (movedLink && !movedLinkMissing) {
    const rawFid =
      !movedLink.folder_id || movedLink.folder_id === '__ungrouped__'
        ? defaultFolderId
        : movedLink.folder_id;
    const safeFolderId = sanitizeCloudId(rawFid, 'fld');
    const folderMeta = folderById.get(rawFid) ?? folderById.get(safeFolderId);

    const verifiedFolderId = await createFolderInFirestore(uid, {
      id: safeFolderId,
      user_id: safeUid,
      name: folderMeta?.name || defaultFolderName,
      parent_id: folderMeta?.parent_id ?? null,
      order_index: folderMeta?.order_index ?? 0,
      color: folderMeta?.color ?? 'blue',
      collapsed: Boolean(folderMeta?.collapsed),
      ...(folderMeta?.pinned ? { pinned: true } : {}),
    });

    const movedDocId =
      cloudDocIdByLinkId.get(movedLink.id) ?? sanitizeCloudId(movedLink.id, 'lnk');
    const movedRef = doc(db, 'users', safeUid, 'links', movedDocId);
    const safeOrderIndex = clampOrderIndex(movedLink.order_index, 0);

    const writeFullValidLinkDoc = async () => {
      const repaired = await repairLinkDocInFirestore(
        safeUid,
        movedLink,
        movedDocId,
        verifiedFolderId,
        safeOrderIndex,
        { allowCreateIfMissing: mayCreateMovedLink }
      );
      if (!repaired) {
        movedLinkMissing = true;
        evictKnownCloudLink(movedDocId, movedLink.id);
      }
    };

    if (knownCloudLinkIds.has(movedDocId) || !mayCreateMovedLink) {
      try {
        await commitFirestoreWrite(
          updateDoc(movedRef, {
            folder_id: verifiedFolderId,
            order_index: safeOrderIndex,
            updatedAt: serverTimestamp(),
          })
        );
        recordKnownCloudLink(movedDocId, movedLink.id);
      } catch (updateError) {
        const updateCode = extractErrorCode(updateError);
        if (updateCode !== 'not-found' && updateCode !== 'permission-denied') {
          handleFirestoreError(
            updateError,
            OperationType.UPDATE,
            `users/${safeUid}/links/${movedDocId}`
          );
        }
        // Only run the full repair if the doc still exists or this device may create it,
        // avoiding resurrection of tabs deleted elsewhere (never `deleteDoc`).
        const exists = mayCreateMovedLink
          ? true
          : updateCode === 'not-found'
          ? false
          : await readDocExists(movedRef);
        if (exists === false) {
          movedLinkMissing = true;
          evictKnownCloudLink(movedDocId, movedLink.id);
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

  // Batch re-index any rebalanced siblings atomically; handles concurrent deletions via `not-found` fallback
  // and legacy schema repairs via `permission-denied` fallback.
  const remainingOps: LinkUpdateChunkOp[] = [];
  const seenRemainingIds = new Set<string>();
  for (const item of changedLinks) {
    const docId = cloudDocIdByLinkId.get(item.id) ?? sanitizeCloudId(item.id, 'lnk');
    if (item.id === movedLinkId || docId === safeMovedLinkId) continue;
    if (seenRemainingIds.has(docId)) continue;
    seenRemainingIds.add(docId);
    const orderIndex = clampOrderIndex(item.order_index, 0);
    remainingOps.push({
      docId,
      rawId: item.id,
      data: {
        order_index: orderIndex,
        updatedAt: serverTimestamp(),
      },
      repair: () =>
        repairLinkDocWithPatchInFirestore(safeUid, docId, {
          order_index: orderIndex,
        }),
    });
  }

  if (remainingOps.length > 0) {
    await commitLinkUpdateChunks(safeUid, remainingOps);
  }

  return !movedLinkMissing;
}

export async function deleteLinkInFirestore(
  uid: string,
  linkId: string
): Promise<void> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid) return;
  const safeId = cloudDocIdByLinkId.get(linkId) ?? sanitizeCloudId(linkId, 'lnk');

  await awaitPendingLinkCreates(safeUid, [linkId]);
  if (resolveAuthorizedSafeUid(uid) !== safeUid) return;

  // Always issue deleteDoc (idempotent in Firestore) so snapshot cache races never silently drop deletes.
  const path = `users/${safeUid}/links/${safeId}`;
  try {
    await commitFirestoreWrite(
      deleteDoc(doc(db, 'users', safeUid, 'links', safeId))
    );
    evictKnownCloudLink(safeId, linkId);
  } catch (error) {
    if (extractErrorCode(error) === 'not-found') {
      evictKnownCloudLink(safeId, linkId);
      return;
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * Moves and re-indexes multiple links in Firestore in ≤500-op batches.
 * Ensures referenced target folders exist before committing updates and handles
 * concurrently deleted docs via `not-found` per-doc fallback instead of skipping on cache misses.
 */
export async function batchMoveLinksInFirestore(
  uid: string,
  movedLinks: LinkItem[],
  allFolders: Folder[],
  defaultFolderName: string = FALLBACK_SAVED_GROUP_NAME
): Promise<void> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid || movedLinks.length === 0) {
    return;
  }

  await awaitPendingLinkCreates(
    safeUid,
    movedLinks.map((item) => item.id)
  );
  if (resolveAuthorizedSafeUid(uid) !== safeUid) return;

  const folderById = new Map(allFolders.map((f) => [f.id, f]));
  const defaultFolderId = allFolders[0]?.id || defaultSeedFolderId(safeUid);

  const ensuredFolderIds = new Map<string, string>();
  const resolvedOpsByDocId = new Map<string, LinkUpdateChunkOp>();

  for (const item of movedLinks) {
    const docId = cloudDocIdByLinkId.get(item.id) ?? sanitizeCloudId(item.id, 'lnk');

    const rawFid =
      !item.folder_id || item.folder_id === '__ungrouped__'
        ? defaultFolderId
        : item.folder_id;
    const safeFolderId = sanitizeCloudId(rawFid, 'fld');

    let verifiedFolderId = ensuredFolderIds.get(safeFolderId);
    if (!verifiedFolderId) {
      const folderMeta =
        folderById.get(rawFid) ?? folderById.get(safeFolderId);
      verifiedFolderId = await createFolderInFirestore(uid, {
        id: safeFolderId,
        user_id: safeUid,
        name: folderMeta?.name || defaultFolderName,
        parent_id: folderMeta?.parent_id ?? null,
        order_index: folderMeta?.order_index ?? 0,
        color: folderMeta?.color ?? 'blue',
        collapsed: Boolean(folderMeta?.collapsed),
        ...(folderMeta?.pinned ? { pinned: true } : {}),
      });
      ensuredFolderIds.set(safeFolderId, verifiedFolderId);
    }

    const orderIndex = clampOrderIndex(item.order_index, 0);
    const targetFolderId = verifiedFolderId;
    resolvedOpsByDocId.set(docId, {
      docId,
      rawId: item.id,
      data: {
        folder_id: targetFolderId,
        order_index: orderIndex,
        updatedAt: serverTimestamp(),
      },
      repair: () =>
        repairLinkDocWithPatchInFirestore(
          safeUid,
          docId,
          { folder_id: targetFolderId, order_index: orderIndex },
          targetFolderId
        ),
    });
  }

  const ops = Array.from(resolvedOpsByDocId.values());
  if (ops.length === 0) return;

  await commitLinkUpdateChunks(safeUid, ops);
}

/**
 * Updates arbitrary fields on multiple links in ≤500-op batches (used for bulk status,
 * bulk tagging, and per-lane sorting), falling back per-doc on `not-found` and `permission-denied`.
 */
export async function batchUpdateLinksInFirestore(
  uid: string,
  updates: Array<{ id: string; patch: FirestoreLinkPatch }>
): Promise<void> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid || updates.length === 0) {
    return;
  }

  await awaitPendingLinkCreates(
    safeUid,
    updates.map((entry) => entry.id)
  );
  if (resolveAuthorizedSafeUid(uid) !== safeUid) return;

  const ops: LinkUpdateChunkOp[] = [];
  const seenDocIds = new Set<string>();
  for (const entry of updates) {
    if (!entry.id) continue;
    const docId = cloudDocIdByLinkId.get(entry.id) ?? sanitizeCloudId(entry.id, 'lnk');
    if (seenDocIds.has(docId)) continue;
    const fields = buildCloudLinkUpdateFields(entry.patch);
    if (Object.keys(fields).length === 0) continue;
    seenDocIds.add(docId);
    ops.push({
      docId,
      rawId: entry.id,
      data: {
        ...fields,
        updatedAt: serverTimestamp(),
      },
      repair: () =>
        repairLinkDocWithPatchInFirestore(safeUid, docId, entry.patch),
    });
  }
  if (ops.length === 0) return;

  await commitLinkUpdateChunks(safeUid, ops);
}

/**
 * Deletes multiple links in Firestore in ≤500-op batches.
 * Waits for in-flight creates (when online) and never skips based on `knownCloudLinkIds` (deletes are idempotent).
 */
export async function batchDeleteLinksInFirestore(
  uid: string,
  linkIds: string[]
): Promise<void> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid || linkIds.length === 0) {
    return;
  }

  await awaitPendingLinkCreates(safeUid, linkIds);
  if (resolveAuthorizedSafeUid(uid) !== safeUid) return;

  const ops: Array<{ docId: string; rawIds: string[] }> = [];
  const opByDocId = new Map<string, { docId: string; rawIds: string[] }>();
  for (const linkId of linkIds) {
    if (!linkId) continue;
    const docId = cloudDocIdByLinkId.get(linkId) ?? sanitizeCloudId(linkId, 'lnk');
    const existing = opByDocId.get(docId);
    if (existing) {
      existing.rawIds.push(linkId);
    } else {
      const entry = { docId, rawIds: [linkId] };
      opByDocId.set(docId, entry);
      ops.push(entry);
    }
  }
  if (ops.length === 0) return;

  try {
    for (const chunk of chunkWrites(ops)) {
      const batch = writeBatch(db);
      for (const op of chunk) {
        batch.delete(doc(db, 'users', safeUid, 'links', op.docId));
      }
      await commitFirestoreWrite(batch.commit());
      for (const op of chunk) {
        evictKnownCloudLink(op.docId);
        for (const rawId of op.rawIds) {
          evictKnownCloudLink(op.docId, rawId);
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${safeUid}/links`);
  }
}

/**
 * Permanently deletes all Firestore documents owned by `uid` (links, folders, any remaining
 * legacy root docs, and `/users/{uid}` profile) in <=500-op batches before `deleteUser()`.
 */
export async function deleteAllUserDataFromFirestore(uid: string): Promise<void> {
  const safeUid = resolveAuthorizedSafeUid(uid);
  if (!safeUid) {
    throw new FirestoreOperationError(OperationType.DELETE, 'unauthenticated');
  }
  const keyPrefix = `${safeUid}:`;

  const pendingCreates: Promise<unknown>[] = [];
  for (const [key, promise] of inFlightFolderCreates.entries()) {
    if (key.startsWith(keyPrefix)) pendingCreates.push(promise.catch(() => {}));
  }
  for (const [key, promise] of inFlightLinkCreates.entries()) {
    if (key.startsWith(keyPrefix)) pendingCreates.push(promise.catch(() => {}));
  }
  const pendingProfileUpsert = inFlightProfileUpserts.get(safeUid);
  if (pendingProfileUpsert) {
    pendingCreates.push(pendingProfileUpsert.promise.catch(() => {}));
  }
  if (pendingCreates.length > 0) {
    await Promise.all(pendingCreates);
  }
  if (resolveAuthorizedSafeUid(uid) !== safeUid) {
    throw new FirestoreOperationError(OperationType.DELETE, 'unauthenticated');
  }

  try {
    const profileRef = doc(db, 'users', safeUid);
    const [profileSnap, linksSnap, foldersSnap] = await Promise.all([
      getDocFromServer(profileRef),
      getDocsFromServer(collection(db, 'users', safeUid, 'links')),
      getDocsFromServer(collection(db, 'users', safeUid, 'folders')),
    ]);

    const legacyAlreadyMigrated =
      profileSnap.exists() &&
      profileSnap.get('legacyMigratedAt') instanceof Timestamp;

    const [legacyLinksSnap, legacyFoldersSnap] = legacyAlreadyMigrated
      ? [null, null]
      : await Promise.all([
          getDocsFromServer(
            query(collection(db, 'links'), where('user_id', '==', safeUid))
          ),
          getDocsFromServer(
            query(collection(db, 'folders'), where('user_id', '==', safeUid))
          ),
        ]);

    const refs = [
      ...linksSnap.docs.map((d) => d.ref),
      ...foldersSnap.docs.map((d) => d.ref),
      ...(legacyLinksSnap ? legacyLinksSnap.docs.map((d) => d.ref) : []),
      ...(legacyFoldersSnap ? legacyFoldersSnap.docs.map((d) => d.ref) : []),
      profileRef,
    ];

    for (const chunk of chunkWrites(refs)) {
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    activeSubscriptionId += 1;
    activeArchivedSubscriptionId += 1;
    resetAllCloudCaches();
    migratedUserIds.delete(safeUid);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(`${LEGACY_MIGRATED_KEY_PREFIX}${safeUid}`);
      } catch {
        // Ignore storage errors
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${safeUid}`);
  }
}
