import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  Folder,
  LinkItem,
  LinkStatus,
  TAB_GROUP_COLORS,
  TabGroupColor,
  User,
} from './types';
import {
  findDuplicateLinkByUrl,
  findExistingGroupForLinkSource,
  getLinkSourceBucketKey,
  isLegacyMockLink,
  isLegacySeedFolder,
  moveAndReorderGroupLinks,
  sortGroupLinks,
} from './kanban-rules';

interface DatabaseState {
  users: User[];
  folders: Folder[];
  links: LinkItem[];
}

const DEFAULT_USER: User = {
  id: 'usr-swiss-01',
  email: 'user@tabflow.app',
  name: 'TabFlow User',
  created_at: '2026-10-01T08:00:00.000Z',
};

const BUNDLED_DB_FILE_PATH = path.join(process.cwd(), '.data', 'tabflow-db.json');
const TMP_DB_FILE_PATH = path.join(os.tmpdir(), 'tabflow-data', 'tabflow-db.json');

function isServerlessReadOnlyEnv(): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.NETLIFY ||
      process.env.CF_PAGES
  );
}

// The canonical DB file. Every write tries it first; TMP is only a fallback for
// when it cannot be written (read-only FS, transient EIO) and is retired again
// after the next successful primary write, so a /tmp wipe never loses tabs.
const PRIMARY_DB_FILE_PATH: string = process.env.TABFLOW_DATA_DIR
  ? path.join(process.env.TABFLOW_DATA_DIR, 'tabflow-db.json')
  : isServerlessReadOnlyEnv()
  ? TMP_DB_FILE_PATH
  : BUNDLED_DB_FILE_PATH;

let memoryStore: DatabaseState | null = null;
// File holding the newest copy of `memoryStore` (where it was loaded from or
// last written to).
let newestDbFilePath: string | null = null;
// Set when a DB file is unreadable or a corrupt file could not be quarantined
// (e.g. read-only FS): those files must never be overwritten.
const protectedDbFilePaths = new Set<string>();
// True while the store is an empty stand-in for an unreadable DB file. It is
// neither cached nor persisted: a write would create a (TMP) file that shadows
// the real data, and the next request retries the read.
let isUnreadableFallbackStore = false;

const DEFAULT_COLORS = TAB_GROUP_COLORS;

/**
 * DB files in load priority order (TMP first, bundled seed last). TMP only
 * exists while it is newer than the primary (see `persistStore`).
 */
function listDbFileCandidates(): string[] {
  return [...new Set([TMP_DB_FILE_PATH, PRIMARY_DB_FILE_PATH, BUNDLED_DB_FILE_PATH])];
}

function isMissingFileError(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | null)?.code === 'ENOENT';
}

/**
 * Reads and shape-checks a DB file. A parse error or wrong shape quarantines it
 * to `<file>.corrupt-<ts>` and returns 'corrupt'; only ENOENT means 'missing'.
 * Any other error (EACCES on the file or its directory, EIO, stale NFS handle)
 * is not proof of absence or corruption: the file is protected, 'unreadable'.
 */
function readDbFile(
  filePath: string
): DatabaseState | 'missing' | 'corrupt' | 'unreadable' {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf-8');
  } catch (readErr) {
    if (isMissingFileError(readErr)) return 'missing';
    protectedDbFilePaths.add(filePath);
    console.error('[tabflow-db] Could not read database file:', readErr);
    return 'unreadable';
  }
  // A transient read error is over: the file may be written again.
  protectedDbFilePaths.delete(filePath);

  let parsed: Partial<DatabaseState> | null;
  try {
    parsed = JSON.parse(raw) as Partial<DatabaseState> | null;
  } catch (parseErr) {
    quarantineCorruptDbFile(filePath, (parseErr as Error).message);
    return 'corrupt';
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !Array.isArray(parsed.links) ||
    !Array.isArray(parsed.folders)
  ) {
    quarantineCorruptDbFile(filePath, 'unexpected shape');
    return 'corrupt';
  }
  return parsed as DatabaseState;
}

function loadStore(): DatabaseState {
  if (memoryStore) return memoryStore;
  isUnreadableFallbackStore = false;
  let parsed: DatabaseState | null = null;
  newestDbFilePath = null;
  for (const filePath of listDbFileCandidates()) {
    const result = readDbFile(filePath);
    if (result === 'unreadable') {
      isUnreadableFallbackStore = true;
      return { users: [DEFAULT_USER], folders: [], links: [] };
    }
    // A corrupt file is quarantined/protected: fall back to the next candidate.
    if (result !== 'corrupt' && result !== 'missing') {
      newestDbFilePath = filePath;
      parsed = result;
      break;
    }
  }
  if (parsed) {
    const realLinks = parsed.links.filter((l) => !isLegacyMockLink(l));
    const usedFolderIds = new Set(
      realLinks.map((l) => l.folder_id).filter(Boolean)
    );
    const cleanedFolders = parsed.folders
      .filter((f) => !isLegacySeedFolder(f) || usedFolderIds.has(f.id))
      .map((f, idx) => ({
        ...f,
        color: f.color ?? DEFAULT_COLORS[idx % DEFAULT_COLORS.length],
        collapsed: Boolean(f.collapsed),
      }));

    const wasCleaned =
      realLinks.length !== parsed.links.length ||
      cleanedFolders.length !== parsed.folders.length;

    memoryStore = {
      users: Array.isArray(parsed.users) ? parsed.users : [DEFAULT_USER],
      folders: cleanedFolders,
      links: realLinks,
    };
    if (wasCleaned) {
      persistStore(memoryStore);
    }
    return memoryStore;
  }

  // Fallback to an in-memory empty store on a missing/corrupt file. It is NOT
  // persisted here: the next real mutation writes a fresh file, and a corrupt
  // original stays preserved under `<file>.corrupt-<ts>`.
  memoryStore = {
    users: [DEFAULT_USER],
    folders: [],
    links: [],
  };
  return memoryStore;
}

/** `<filePath>.<label>-<ts>-<pid>[-n]` that does not exist yet. */
function uniqueSiblingPath(filePath: string, label: string): string {
  // pid + existence check: never overwrite an earlier quarantine/backup file.
  const basePath = `${filePath}.${label}-${Date.now()}-${process.pid}`;
  let candidate = basePath;
  for (let n = 1; fs.existsSync(candidate); n += 1) {
    candidate = `${basePath}-${n}`;
  }
  return candidate;
}

function quarantineCorruptDbFile(filePath: string, reason: string): void {
  const quarantinePath = uniqueSiblingPath(filePath, 'corrupt');
  try {
    fs.renameSync(filePath, quarantinePath);
    console.error(
      `[tabflow-db] Corrupt database file (${reason}) moved to ${quarantinePath}`
    );
  } catch (renameErr) {
    protectedDbFilePaths.add(filePath);
    console.error(
      `[tabflow-db] Corrupt database file (${reason}) at ${filePath} could not be quarantined; it will not be overwritten:`,
      renameErr
    );
  }
}

function writeFileAtomic(filePath: string, data: string): void {
  if (protectedDbFilePaths.has(filePath)) {
    throw new Error(`Refusing to overwrite protected database file ${filePath}`);
  }
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, data, 'utf-8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // tmp file may not exist
    }
    throw err;
  }
}

function persistStore(state: DatabaseState): void {
  if (isUnreadableFallbackStore) {
    throw new Error(
      'Database file is temporarily unreadable; refusing to write so saved tabs are not hidden.'
    );
  }
  memoryStore = state;
  const serialized = JSON.stringify(state, null, 2);
  try {
    if (newestDbFilePath === TMP_DB_FILE_PATH && PRIMARY_DB_FILE_PATH !== TMP_DB_FILE_PATH) {
      backUpPrimaryBeforeTmpTakesOver();
    }
    writeFileAtomic(PRIMARY_DB_FILE_PATH, serialized);
  } catch (primaryErr) {
    if (PRIMARY_DB_FILE_PATH !== TMP_DB_FILE_PATH) {
      console.error(
        '[tabflow-db] Could not write database file; keeping changes in TMP until it is writable again:',
        primaryErr
      );
      try {
        writeFileAtomic(TMP_DB_FILE_PATH, serialized);
        newestDbFilePath = TMP_DB_FILE_PATH;
      } catch {
        // Ephemeral container fallback keeps memoryStore intact
      }
    }
    return;
  }
  newestDbFilePath = PRIMARY_DB_FILE_PATH;
  retireStaleTmpCopy(serialized);
}

/**
 * The TMP copy is about to replace the primary file: keep the primary's bytes
 * (it may hold tabs a stale TMP copy lacks). Throws if the primary cannot be
 * read, so an unreadable primary is never overwritten.
 */
function backUpPrimaryBeforeTmpTakesOver(): void {
  try {
    fs.copyFileSync(
      PRIMARY_DB_FILE_PATH,
      uniqueSiblingPath(PRIMARY_DB_FILE_PATH, 'before-tmp'),
      fs.constants.COPYFILE_EXCL
    );
  } catch (err) {
    if (!isMissingFileError(err)) throw err;
  }
}

/** The primary is current again: a leftover TMP copy must not shadow it on load. */
function retireStaleTmpCopy(serialized: string): void {
  if (PRIMARY_DB_FILE_PATH === TMP_DB_FILE_PATH || protectedDbFilePaths.has(TMP_DB_FILE_PATH)) {
    return;
  }
  try {
    fs.unlinkSync(TMP_DB_FILE_PATH);
  } catch (unlinkErr) {
    if (isMissingFileError(unlinkErr)) return;
    // Could not remove it: at least keep it identical to the primary.
    try {
      writeFileAtomic(TMP_DB_FILE_PATH, serialized);
    } catch {
      console.error('[tabflow-db] Stale TMP database copy could not be retired:', unlinkErr);
    }
  }
}

function ensureUserExists(store: DatabaseState, userId: string): DatabaseState {
  const exists = store.users.some((u) => u.id === userId);
  if (exists) {
    return store;
  }

  const now = new Date().toISOString();
  const newUser: User = {
    id: userId,
    email: `${userId}@cookie.tabflow.local`,
    name: `User ${userId.slice(-6)}`,
    created_at: now,
  };

  const updated: DatabaseState = {
    users: [...store.users, newUser],
    folders: store.folders,
    links: store.links,
  };

  // A read-only GET must still work while the DB file is unreadable.
  if (isUnreadableFallbackStore) return updated;
  persistStore(updated);
  return updated;
}

export function getDatabaseSnapshot(userId: string = DEFAULT_USER.id): {
  users: User[];
  folders: Folder[];
  links: LinkItem[];
  user: User;
} {
  const store = ensureUserExists(loadStore(), userId);
  const user =
    store.users.find((u) => u.id === userId) ?? store.users[0] ?? DEFAULT_USER;
  const folders = store.folders
    .filter((f) => f.user_id === userId)
    .sort((a, b) => a.order_index - b.order_index);
  // Returned as stored: automatic dedup must never delete saved tabs. New
  // duplicates are blocked at insert time (`insertLink` → `findDuplicateLinkByUrl`).
  const links = store.links.filter((l) => l.user_id === userId);

  return {
    users: store.users,
    folders,
    links,
    user,
  };
}

export function insertLink(
  input: Omit<LinkItem, 'id' | 'user_id' | 'order_index' | 'created_at' | 'updated_at'> & {
    status?: LinkStatus;
    user_id?: string;
    target_link_id?: string | null;
    position?: 'before' | 'after';
  }
): LinkItem {
  const userId = input.user_id ?? DEFAULT_USER.id;
  const store = ensureUserExists(loadStore(), userId);
  const status = input.status ?? LinkStatus.UNREAD;

  let nextFolders = store.folders;
  const userFolders = store.folders
    .filter((f) => f.user_id === userId)
    .sort((a, b) => a.order_index - b.order_index);
  const userLinks = store.links.filter((l) => l.user_id === userId);

  const existingDuplicate = findDuplicateLinkByUrl(
    input.url,
    userLinks,
    userFolders
  );
  if (existingDuplicate) {
    const updatedDuplicate = updateLinkById(
      existingDuplicate.id,
      {
        channel_name:
          existingDuplicate.channel_name || input.channel_name || null,
        video_duration:
          existingDuplicate.video_duration || input.video_duration || null,
        image_url: existingDuplicate.image_url || input.image_url || null,
      },
      userId
    );
    return updatedDuplicate.link ?? existingDuplicate;
  }

  const explicitFolderId =
    input.folder_id && userFolders.some((f) => f.id === input.folder_id)
      ? input.folder_id
      : null;

  const matchedExistingFolderId = explicitFolderId
    ? null
    : findExistingGroupForLinkSource(
        {
          id: '__new__',
          url: input.url,
          domain: input.domain,
          channel_name: input.channel_name ?? null,
          description: input.description,
        },
        userLinks,
        userFolders
      );

  let targetFolderId =
    explicitFolderId ?? matchedExistingFolderId ?? (userFolders[0]?.id ?? null);

  if (!targetFolderId) {
    const defaultFolder: Folder = {
      id: `fld-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      user_id: userId,
      name: 'Tab đã lưu',
      parent_id: null,
      order_index: 0,
      color: 'blue',
      collapsed: false,
    };
    targetFolderId = defaultFolder.id;
    nextFolders = [...store.folders, defaultFolder];
  }

  const now = new Date().toISOString();
  const laneLinks = sortGroupLinks(
    userLinks.filter((item) => item.folder_id === targetFolderId)
  );
  const newLink: LinkItem = {
    id: `lnk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    user_id: userId,
    folder_id: targetFolderId,
    url: input.url,
    domain: input.domain,
    title: input.title,
    description: input.description,
    image_url: input.image_url,
    favicon: input.favicon,
    status,
    order_index: laneLinks.length,
    reading_minutes: input.reading_minutes,
    video_duration: input.video_duration ?? null,
    channel_name: input.channel_name ?? null,
    tags: input.tags,
    scrape_status: input.scrape_status,
    created_at: now,
    updated_at: now,
  };

  // Placement mirrors the client-side optimistic insert in `useLinkStore.addLink`:
  // an explicit drop target wins; otherwise sit right after the last tab from the same
  // website / YouTube channel in this lane, or at the end of the lane.
  let targetLinkId: string | null =
    typeof input.target_link_id === 'string' &&
    laneLinks.some((item) => item.id === input.target_link_id)
      ? input.target_link_id
      : null;
  let position: 'before' | 'after' = input.position ?? 'after';
  if (!targetLinkId) {
    const newBucketKey = getLinkSourceBucketKey(newLink);
    for (let i = laneLinks.length - 1; i >= 0; i--) {
      if (getLinkSourceBucketKey(laneLinks[i]) === newBucketKey) {
        targetLinkId = laneLinks[i].id;
        position = 'after';
        break;
      }
    }
  }

  const positionedUserLinks = moveAndReorderGroupLinks(
    [...userLinks, newLink],
    {
      linkId: newLink.id,
      targetFolderId,
      targetLinkId,
      position,
    }
  );
  const otherLinks = store.links.filter((item) => item.user_id !== userId);

  persistStore({
    ...store,
    folders: nextFolders,
    links: [...positionedUserLinks, ...otherLinks],
  });

  return positionedUserLinks.find((item) => item.id === newLink.id) ?? newLink;
}

export function updateLinkById(
  id: string,
  patch: Partial<
    Pick<
      LinkItem,
      | 'title'
      | 'description'
      | 'folder_id'
      | 'status'
      | 'order_index'
      | 'tags'
      | 'image_url'
      | 'reading_minutes'
      | 'video_duration'
      | 'channel_name'
    >
  > & {
    target_link_id?: string | null;
    position?: 'before' | 'after';
  },
  userId: string = DEFAULT_USER.id
): { link: LinkItem | null; links: LinkItem[] } {
  const store = ensureUserExists(loadStore(), userId);
  const existing = store.links.find(
    (item) => item.id === id && item.user_id === userId
  );
  if (!existing) {
    return {
      link: null,
      links: store.links.filter((l) => l.user_id === userId),
    };
  }

  const { target_link_id, position, ...restPatch } = patch;
  const definedPatch = Object.fromEntries(
    Object.entries(restPatch).filter(([, value]) => value !== undefined)
  );

  const userFolders = store.folders
    .filter((f) => f.user_id === userId)
    .sort((a, b) => a.order_index - b.order_index);

  let userLinks = store.links
    .filter((item) => item.user_id === userId)
    .map((item) =>
      item.id === id
        ? {
            ...item,
            ...definedPatch,
            updated_at: new Date().toISOString(),
          }
        : item
    );

  if (
    target_link_id !== undefined ||
    position !== undefined ||
    restPatch.folder_id !== undefined ||
    restPatch.order_index !== undefined
  ) {
    const targetFolderId =
      restPatch.folder_id !== undefined
        ? restPatch.folder_id
        : existing.folder_id;
    userLinks = moveAndReorderGroupLinks(userLinks, {
      linkId: id,
      targetFolderId,
      targetLinkId: target_link_id,
      position,
      targetIndex: restPatch.order_index,
    });
  }

  const otherLinks = store.links.filter((item) => item.user_id !== userId);
  persistStore({
    ...store,
    links: [...userLinks, ...otherLinks],
  });

  const updated = userLinks.find((item) => item.id === id) ?? null;
  return { link: updated, links: userLinks };
}

export function deleteLinkById(
  id: string,
  userId: string = DEFAULT_USER.id
): { deleted: boolean; links: LinkItem[] } {
  const store = ensureUserExists(loadStore(), userId);
  const exists = store.links.some(
    (item) => item.id === id && item.user_id === userId
  );
  if (!exists) {
    return {
      deleted: false,
      links: store.links.filter((l) => l.user_id === userId),
    };
  }

  const remainingUserLinks = store.links.filter(
    (item) => item.user_id === userId && item.id !== id
  );

  const otherLinks = store.links.filter((item) => item.user_id !== userId);
  persistStore({
    ...store,
    links: [...remainingUserLinks, ...otherLinks],
  });

  return { deleted: true, links: remainingUserLinks };
}

export function insertFolder(
  name: string,
  parent_id: string | null,
  color?: TabGroupColor,
  userId: string = DEFAULT_USER.id
): Folder {
  const store = ensureUserExists(loadStore(), userId);
  const userFolders = store.folders.filter((f) => f.user_id === userId);
  const siblings = userFolders.filter((f) => f.parent_id === parent_id);
  const chosenColor =
    color ?? DEFAULT_COLORS[userFolders.length % DEFAULT_COLORS.length];
  const maxOrderIndex = siblings.reduce(
    (max, f) => Math.max(max, f.order_index ?? 0),
    -1
  );
  const newFolder: Folder = {
    id: `fld-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    user_id: userId,
    name: name.trim(),
    parent_id,
    order_index: maxOrderIndex + 1,
    color: chosenColor,
    collapsed: false,
  };

  persistStore({
    ...store,
    folders: [...store.folders, newFolder],
  });

  return newFolder;
}

export function updateFolderById(
  id: string,
  patch: Partial<
    Pick<Folder, 'name' | 'color' | 'collapsed' | 'parent_id' | 'order_index'>
  >,
  userId: string = DEFAULT_USER.id
): Folder[] {
  const store = ensureUserExists(loadStore(), userId);
  const definedPatch = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined)
  );
  const nextFolders = store.folders.map((folder) =>
    folder.id === id && folder.user_id === userId
      ? { ...folder, ...definedPatch }
      : folder
  );
  persistStore({
    ...store,
    folders: nextFolders,
  });
  return nextFolders
    .filter((f) => f.user_id === userId)
    .sort((a, b) => a.order_index - b.order_index);
}

export function reorderUserFolders(
  orderedIds: string[],
  userId: string = DEFAULT_USER.id
): Folder[] {
  const store = ensureUserExists(loadStore(), userId);
  const userFolders = store.folders
    .filter((f) => f.user_id === userId)
    .sort((a, b) => a.order_index - b.order_index);

  const byId = new Map(userFolders.map((f) => [f.id, f]));
  const seen = new Set<string>();
  const reorderedUserFolders: Folder[] = [];

  for (const rawId of orderedIds) {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    const folder = byId.get(id);
    if (folder && !seen.has(id)) {
      seen.add(id);
      reorderedUserFolders.push(folder);
    }
  }

  for (const folder of userFolders) {
    if (!seen.has(folder.id)) {
      reorderedUserFolders.push(folder);
    }
  }

  const normalizedUserFolders = reorderedUserFolders.map((folder, index) => ({
    ...folder,
    order_index: index,
  }));

  const otherFolders = store.folders.filter((f) => f.user_id !== userId);
  persistStore({
    ...store,
    folders: [...normalizedUserFolders, ...otherFolders],
  });

  return normalizedUserFolders;
}

export function deleteFolderById(
  id: string,
  userId: string = DEFAULT_USER.id
): {
  folders: Folder[];
  links: LinkItem[];
} {
  const store = ensureUserExists(loadStore(), userId);
  const remainingUserFolders = store.folders
    .filter(
      (f) => f.user_id === userId && f.id !== id && f.parent_id !== id
    )
    .sort((a, b) => a.order_index - b.order_index)
    .map((f, index) => ({ ...f, order_index: index }));
  const otherFolders = store.folders.filter((f) => f.user_id !== userId);
  const nextLinks = store.links.filter(
    (l) => l.user_id !== userId || l.folder_id !== id
  );
  persistStore({
    ...store,
    folders: [...remainingUserFolders, ...otherFolders],
    links: nextLinks,
  });
  return {
    folders: remainingUserFolders,
    links: nextLinks.filter((l) => l.user_id === userId),
  };
}
