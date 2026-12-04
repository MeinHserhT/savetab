import {
  ACCEPTED_BG_MIME_TYPES,
  clampBlurPx,
  clampDimOpacity,
  DEFAULT_BACKGROUND_CONFIG,
  isBackgroundPresetId,
  MAX_CUSTOM_BG_FILE_BYTES,
  normalizeBackgroundFit,
  validateCustomBackgroundUrl,
  WORKSPACE_BACKGROUND_STORAGE_KEY,
  WorkspaceBackgroundConfig,
} from './background-presets';

const IDB_DB_NAME = 'tabflow_backgrounds_v1';
const IDB_STORE_NAME = 'custom_images';
const IDB_ACTIVE_KEY = 'active_wallpaper';
const MAX_UPLOAD_EDGE_PX = 2560;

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
    const fit = normalizeBackgroundFit(obj.fit);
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
        dimOpacity,
        blurPx,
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
          dimOpacity,
          blurPx,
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
        dimOpacity,
        blurPx,
        fit,
      };
    }

    return {
      kind: 'preset',
      presetId,
      customUrl: null,
      customFileName: null,
      dimOpacity,
      blurPx,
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

export type PrepareImageResult =
  | { ok: true; blob: Blob; fileName: string }
  | { ok: false; reason: 'invalid-type' | 'too-large' | 'decode-failed' };

function decodeImageBlob(blob: Blob): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };
    img.src = objectUrl;
  });
}

/** Validates an uploaded wallpaper file and downscales oversized static images for smooth rendering. */
export async function prepareUploadedBackgroundFile(
  file: File
): Promise<PrepareImageResult> {
  const mime = file.type.toLowerCase();
  if (
    !ACCEPTED_BG_MIME_TYPES.includes(
      mime as (typeof ACCEPTED_BG_MIME_TYPES)[number]
    )
  ) {
    return { ok: false, reason: 'invalid-type' };
  }
  if (file.size <= 0 || file.size > MAX_CUSTOM_BG_FILE_BYTES) {
    return { ok: false, reason: 'too-large' };
  }

  const decoded = await decodeImageBlob(file);
  if (!decoded || decoded.naturalWidth === 0 || decoded.naturalHeight === 0) {
    return { ok: false, reason: 'decode-failed' };
  }

  const fileName = (file.name || 'background').trim().slice(0, 120);

  // Preserve animated GIFs and reasonably sized static images verbatim.
  const maxEdge = Math.max(decoded.naturalWidth, decoded.naturalHeight);
  if (mime === 'image/gif' || (maxEdge <= MAX_UPLOAD_EDGE_PX && file.size <= 3 * 1024 * 1024)) {
    return { ok: true, blob: file, fileName };
  }

  try {
    const scale = Math.min(1, MAX_UPLOAD_EDGE_PX / maxEdge);
    const targetW = Math.max(1, Math.round(decoded.naturalWidth * scale));
    const targetH = Math.max(1, Math.round(decoded.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { ok: true, blob: file, fileName };
    }
    ctx.drawImage(decoded, 0, 0, targetW, targetH);

    const compressed = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(
        (result) => resolve(result),
        'image/webp',
        0.88
      );
    });
    if (compressed && compressed.size > 0 && compressed.size < file.size) {
      return { ok: true, blob: compressed, fileName };
    }
  } catch {
    // Canvas compression failed (e.g. unsupported codec); keep validated original blob.
  }

  return { ok: true, blob: file, fileName };
}

/** Verifies an external HTTPS URL resolves to a renderable image before saving it. */
export function probeExternalImageUrl(url: string, timeoutMs = 9000): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(ok);
    };
    const timer = window.setTimeout(() => finish(false), timeoutMs);
    img.referrerPolicy = 'no-referrer';
    img.onload = () => finish(img.naturalWidth > 0 && img.naturalHeight > 0);
    img.onerror = () => finish(false);
    img.src = url;
  });
}
