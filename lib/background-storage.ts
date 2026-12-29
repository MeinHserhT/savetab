import {
  clampBlurPx,
  clampDimOpacity,
  clampGroupTransparency,
  DEFAULT_BACKGROUND_CONFIG,
  normalizeBackgroundFit,
  normalizeBackgroundMediaType,
  validateCustomBackgroundUrl,
  WORKSPACE_BACKGROUND_STORAGE_KEY,
  WorkspaceBackgroundConfig,
} from './background-presets';

const IDB_DB_NAME = 'tabflow_backgrounds_v1';
const IDB_STORE_NAME = 'custom_images';
const IDB_ACTIVE_KEY = 'active_wallpaper';

export function parseStoredBackgroundConfig(
  raw: string | null
): WorkspaceBackgroundConfig {
  if (!raw) return { ...DEFAULT_BACKGROUND_CONFIG };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return { ...DEFAULT_BACKGROUND_CONFIG };
    }
    const obj = parsed as Record<string, unknown>;
    const dimOpacity = clampDimOpacity(obj.dimOpacity);
    const blurPx = clampBlurPx(obj.blurPx);
    const groupTransparency = clampGroupTransparency(obj.groupTransparency);
    const fit = normalizeBackgroundFit(obj.fit);
    const mediaType = normalizeBackgroundMediaType(obj.mediaType);
    const customFileName =
      typeof obj.customFileName === 'string' && obj.customFileName.trim()
        ? obj.customFileName.trim().slice(0, 120)
        : null;

    if (obj.kind === 'custom-url' && typeof obj.customUrl === 'string') {
      const checked = validateCustomBackgroundUrl(obj.customUrl);
      if (checked.ok) {
        return {
          kind: 'custom-url',
          customUrl: checked.url,
          customFileName: null,
          mediaType,
          dimOpacity,
          blurPx,
          groupTransparency,
          fit,
        };
      }
    }

    if (obj.kind === 'custom-upload') {
      return {
        kind: 'custom-upload',
        customUrl: null,
        customFileName,
        mediaType,
        dimOpacity,
        blurPx,
        groupTransparency,
        fit,
      };
    }

    // Legacy 'preset' configs and unrecognized kinds fall back cleanly to solid canvas.
    return {
      kind: 'none',
      customUrl: null,
      customFileName: null,
      mediaType: 'image',
      dimOpacity,
      blurPx,
      groupTransparency,
      fit,
    };
  } catch {
    return { ...DEFAULT_BACKGROUND_CONFIG };
  }
}

export function loadStoredBackgroundConfig(): WorkspaceBackgroundConfig {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_BACKGROUND_CONFIG };
  }
  try {
    return parseStoredBackgroundConfig(
      window.localStorage.getItem(WORKSPACE_BACKGROUND_STORAGE_KEY)
    );
  } catch {
    return { ...DEFAULT_BACKGROUND_CONFIG };
  }
}

export function saveStoredBackgroundConfig(
  config: WorkspaceBackgroundConfig
): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(
      WORKSPACE_BACKGROUND_STORAGE_KEY,
      JSON.stringify(config)
    );
    return true;
  } catch {
    return false;
  }
}

const BG_IDB_OPEN_TIMEOUT_MS = 2000;

function safeCloseDb(db: IDBDatabase | null | undefined): void {
  if (!db) return;
  try {
    db.close();
  } catch {
    // Ignore close errors
  }
}

function openBackgroundDb(
  timeoutMs = BG_IDB_OPEN_TIMEOUT_MS
): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) {
        safeCloseDb(db);
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(db);
    };
    const timer = setTimeout(() => finish(null), Math.max(0, timeoutMs));
    try {
      const req = window.indexedDB.open(IDB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
            db.createObjectStore(IDB_STORE_NAME);
          }
        } catch {
          // Handled by onerror/onabort
        }
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

export async function saveCustomBackgroundBlob(blob: Blob): Promise<boolean> {
  const db = await openBackgroundDb();
  if (!db) return false;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      safeCloseDb(db);
      resolve(ok);
    };
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).put(blob, IDB_ACTIVE_KEY);
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

export type BackgroundBlobReadResult =
  | { status: 'found'; blob: Blob }
  | { status: 'missing' }
  | { status: 'error' };

export async function loadCustomBackgroundBlobWithStatus(): Promise<BackgroundBlobReadResult> {
  const db = await openBackgroundDb();
  if (!db) return { status: 'error' };
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: BackgroundBlobReadResult) => {
      if (settled) return;
      settled = true;
      safeCloseDb(db);
      resolve(result);
    };
    try {
      if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
        finish({ status: 'missing' });
        return;
      }
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const req = tx.objectStore(IDB_STORE_NAME).get(IDB_ACTIVE_KEY);
      req.onsuccess = () => {
        const value = req.result;
        if (value instanceof Blob) {
          finish({ status: 'found', blob: value });
        } else {
          finish({ status: 'missing' });
        }
      };
      req.onerror = () => finish({ status: 'error' });
      tx.onerror = () => finish({ status: 'error' });
      tx.onabort = () => finish({ status: 'error' });
    } catch {
      finish({ status: 'error' });
    }
  });
}

export async function loadCustomBackgroundBlob(): Promise<Blob | null> {
  const res = await loadCustomBackgroundBlobWithStatus();
  return res.status === 'found' ? res.blob : null;
}

export async function deleteCustomBackgroundBlob(): Promise<void> {
  const db = await openBackgroundDb();
  if (!db) return;
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      safeCloseDb(db);
      resolve();
    };
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).delete(IDB_ACTIVE_KEY);
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      finish();
    }
  });
}
