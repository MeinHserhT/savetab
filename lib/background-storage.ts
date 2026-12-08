import {
  clampBlurPx,
  clampDimOpacity,
  clampGroupTransparency,
  DEFAULT_BACKGROUND_CONFIG,
  isBackgroundPresetId,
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
    const presetId = isBackgroundPresetId(obj.presetId)
      ? obj.presetId
      : DEFAULT_BACKGROUND_CONFIG.presetId;
    const dimOpacity = clampDimOpacity(obj.dimOpacity);
    const blurPx = clampBlurPx(obj.blurPx);
    const groupTransparency = clampGroupTransparency(obj.groupTransparency);
    const fit = normalizeBackgroundFit(obj.fit);
    const mediaType = normalizeBackgroundMediaType(obj.mediaType);
    const customFileName =
      typeof obj.customFileName === 'string' && obj.customFileName.trim()
        ? obj.customFileName.trim().slice(0, 120)
        : null;

    if (obj.kind === 'none') {
      return {
        kind: 'none',
        presetId,
        customUrl: null,
        customFileName: null,
        mediaType: 'image',
        dimOpacity,
        blurPx,
        groupTransparency,
        fit,
      };
    }

    if (obj.kind === 'custom-url' && typeof obj.customUrl === 'string') {
      const checked = validateCustomBackgroundUrl(obj.customUrl);
      if (checked.ok) {
        return {
          kind: 'custom-url',
          presetId,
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
        presetId,
        customUrl: null,
        customFileName,
        mediaType,
        dimOpacity,
        blurPx,
        groupTransparency,
        fit,
      };
    }

    return {
      kind: 'preset',
      presetId,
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

function openBackgroundDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveCustomBackgroundBlob(blob: Blob): Promise<boolean> {
  const db = await openBackgroundDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).put(blob, IDB_ACTIVE_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadCustomBackgroundBlob(): Promise<Blob | null> {
  const db = await openBackgroundDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const req = tx.objectStore(IDB_STORE_NAME).get(IDB_ACTIVE_KEY);
      req.onsuccess = () => {
        const value = req.result;
        db.close();
        resolve(value instanceof Blob ? value : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function deleteCustomBackgroundBlob(): Promise<void> {
  const db = await openBackgroundDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).delete(IDB_ACTIVE_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
