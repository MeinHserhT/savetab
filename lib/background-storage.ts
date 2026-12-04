import {
  ACCEPTED_BG_MIME_TYPES,
  ACCEPTED_BG_VIDEO_MIME_TYPES,
  BackgroundMediaType,
  clampBlurPx,
  clampDimOpacity,
  clampGroupTransparency,
  DEFAULT_BACKGROUND_CONFIG,
  isBackgroundPresetId,
  isLikelyVideoUrl,
  MAX_CUSTOM_BG_FILE_BYTES,
  MAX_CUSTOM_BG_VIDEO_BYTES,
  normalizeBackgroundFit,
  normalizeBackgroundMediaType,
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

export type PrepareMediaResult =
  | { ok: true; blob: Blob; fileName: string; mediaType: BackgroundMediaType }
  | {
      ok: false;
      reason:
        | 'invalid-type'
        | 'too-large-image'
        | 'too-large-video'
        | 'decode-failed';
    };

function resolveFileMime(file: File): string {
  const raw = file.type.toLowerCase().trim();
  if (raw) return raw;
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.mp4')) return 'video/mp4';
  if (lowerName.endsWith('.webm')) return 'video/webm';
  if (lowerName.endsWith('.gif')) return 'image/gif';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.avif')) return 'image/avif';
  return '';
}

/** Detects animated WebP containers (VP8X animation flag or ANIM chunk) so canvas compression never flattens them. */
async function isAnimatedWebpBlob(blob: Blob): Promise<boolean> {
  try {
    const buffer = await blob.slice(0, 65536).arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 30) return false;
    // Check "RIFF" .... "WEBP"
    if (
      bytes[0] !== 0x52 ||
      bytes[1] !== 0x49 ||
      bytes[2] !== 0x46 ||
      bytes[3] !== 0x46 ||
      bytes[8] !== 0x57 ||
      bytes[9] !== 0x45 ||
      bytes[10] !== 0x42 ||
      bytes[11] !== 0x50
    ) {
      return false;
    }
    // Check "VP8X" chunk at offset 12 -> bit 1 (0x02) of flags byte at offset 20 indicates animation.
    if (
      bytes[12] === 0x56 &&
      bytes[13] === 0x50 &&
      bytes[14] === 0x38 &&
      bytes[15] === 0x58 &&
      (bytes[20] & 0x02) !== 0
    ) {
      return true;
    }
    // Fallback scan for "ANIM" chunk header.
    for (let i = 12; i + 4 <= bytes.length; i += 1) {
      if (
        bytes[i] === 0x41 &&
        bytes[i + 1] === 0x4e &&
        bytes[i + 2] === 0x49 &&
        bytes[i + 3] === 0x4d
      ) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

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

function decodeVideoBlob(
  blob: Blob,
  timeoutMs = 10000
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(blob);
    const video = document.createElement('video');
    let settled = false;

    const finish = (dims: { width: number; height: number } | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.onloadeddata = null;
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(objectUrl);
      resolve(dims);
    };

    const timer = window.setTimeout(() => finish(null), timeoutMs);
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';

    const tryAccept = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        finish({ width: video.videoWidth, height: video.videoHeight });
      }
    };

    video.onloadedmetadata = tryAccept;
    video.onloadeddata = tryAccept;
    video.onerror = () => finish(null);
    video.src = objectUrl;
    video.load();
  });
}

/** Validates an uploaded wallpaper image or video, preserving animated GIF/WebP and MP4/WebM verbatim. */
export async function prepareUploadedBackgroundFile(
  file: File
): Promise<PrepareMediaResult> {
  const mime = resolveFileMime(file);
  const isVideo = ACCEPTED_BG_VIDEO_MIME_TYPES.includes(
    mime as (typeof ACCEPTED_BG_VIDEO_MIME_TYPES)[number]
  );
  const isImage = ACCEPTED_BG_MIME_TYPES.includes(
    mime as (typeof ACCEPTED_BG_MIME_TYPES)[number]
  );

  if (!isVideo && !isImage) {
    return { ok: false, reason: 'invalid-type' };
  }

  const fileName = (file.name || 'background').trim().slice(0, 120);

  if (isVideo) {
    if (file.size <= 0 || file.size > MAX_CUSTOM_BG_VIDEO_BYTES) {
      return { ok: false, reason: 'too-large-video' };
    }
    const videoInfo = await decodeVideoBlob(file);
    if (!videoInfo) {
      return { ok: false, reason: 'decode-failed' };
    }
    const typedBlob = file.type ? file : new Blob([file], { type: mime });
    return { ok: true, blob: typedBlob, fileName, mediaType: 'video' };
  }

  if (file.size <= 0 || file.size > MAX_CUSTOM_BG_FILE_BYTES) {
    return { ok: false, reason: 'too-large-image' };
  }

  const decoded = await decodeImageBlob(file);
  if (!decoded || decoded.naturalWidth === 0 || decoded.naturalHeight === 0) {
    return { ok: false, reason: 'decode-failed' };
  }

  // Preserve animated GIF, animated WebP, and reasonably sized static images verbatim.
  const isAnimated =
    mime === 'image/gif' ||
    (mime === 'image/webp' && (await isAnimatedWebpBlob(file)));
  const maxEdge = Math.max(decoded.naturalWidth, decoded.naturalHeight);
  if (isAnimated || (maxEdge <= MAX_UPLOAD_EDGE_PX && file.size <= 3 * 1024 * 1024)) {
    return { ok: true, blob: file, fileName, mediaType: 'image' };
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
      return { ok: true, blob: file, fileName, mediaType: 'image' };
    }
    ctx.drawImage(decoded, 0, 0, targetW, targetH);

    const compressed = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), 'image/webp', 0.88);
    });
    if (compressed && compressed.size > 0 && compressed.size < file.size) {
      return { ok: true, blob: compressed, fileName, mediaType: 'image' };
    }
  } catch {
    // Canvas compression failed (e.g. unsupported codec); keep validated original blob.
  }

  return { ok: true, blob: file, fileName, mediaType: 'image' };
}

function probeExternalImageUrl(url: string, timeoutMs = 9000): Promise<boolean> {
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

function probeExternalVideoUrl(url: string, timeoutMs = 10000): Promise<boolean> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onloadeddata = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      resolve(ok);
    };
    const timer = window.setTimeout(() => finish(false), timeoutMs);
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';

    const tryAccept = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        finish(true);
      }
    };

    video.onloadedmetadata = tryAccept;
    video.onloadeddata = tryAccept;
    video.onerror = () => finish(false);
    video.src = url;
    video.load();
  });
}

export type ExternalMediaProbeResult =
  | { ok: true; mediaType: BackgroundMediaType }
  | { ok: false };

/** Probes an external HTTPS URL as either an image (including GIF/WebP) or a video (MP4/WebM). */
export async function probeExternalMediaUrl(
  url: string
): Promise<ExternalMediaProbeResult> {
  if (isLikelyVideoUrl(url)) {
    if (await probeExternalVideoUrl(url)) {
      return { ok: true, mediaType: 'video' };
    }
    if (await probeExternalImageUrl(url)) {
      return { ok: true, mediaType: 'image' };
    }
    return { ok: false };
  }

  if (await probeExternalImageUrl(url)) {
    return { ok: true, mediaType: 'image' };
  }
  if (await probeExternalVideoUrl(url)) {
    return { ok: true, mediaType: 'video' };
  }
  return { ok: false };
}
