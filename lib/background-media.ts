import {
  ACCEPTED_BG_MIME_TYPES,
  ACCEPTED_BG_VIDEO_MIME_TYPES,
  BackgroundMediaType,
  isLikelyVideoUrl,
  MAX_CUSTOM_BG_FILE_BYTES,
  MAX_CUSTOM_BG_VIDEO_BYTES,
} from './background-presets';

const MAX_UPLOAD_EDGE_PX = 2560;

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
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) {
    return 'image/jpeg';
  }
  if (lowerName.endsWith('.avif')) return 'image/avif';
  return '';
}

/** Detects animated WebP containers (VP8X animation flag or ANIM chunk) so canvas compression never flattens them. */
async function isAnimatedWebpBlob(blob: Blob): Promise<boolean> {
  try {
    const buffer = await blob.slice(0, 65536).arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 20) return false;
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
    const view = new DataView(buffer);
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const b0 = bytes[offset];
      const b1 = bytes[offset + 1];
      const b2 = bytes[offset + 2];
      const b3 = bytes[offset + 3];
      const chunkSize = view.getUint32(offset + 4, true);

      // "VP8X" chunk: bit 1 (0x02) of the first payload byte indicates animation.
      if (
        b0 === 0x56 &&
        b1 === 0x50 &&
        b2 === 0x38 &&
        b3 === 0x58 &&
        chunkSize >= 1 &&
        offset + 8 < bytes.length &&
        (bytes[offset + 8] & 0x02) !== 0
      ) {
        return true;
      }
      // "ANIM" chunk header indicates an animated WebP container.
      if (b0 === 0x41 && b1 === 0x4e && b2 === 0x49 && b3 === 0x4d) {
        return true;
      }

      const nextOffset = offset + 8 + chunkSize + (chunkSize & 1);
      if (nextOffset <= offset) break;
      offset = nextOffset;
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

function probeVideoSource(
  source: Blob | string,
  timeoutMs = 10000
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const objectUrl =
      typeof source === 'string' ? null : URL.createObjectURL(source);
    const video = document.createElement('video');
    let settled = false;

    const finish = (dims: { width: number; height: number } | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onloadeddata = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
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
    video.src = objectUrl ?? (source as string);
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
    const videoInfo = await probeVideoSource(file);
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
  if (
    isAnimated ||
    (maxEdge <= MAX_UPLOAD_EDGE_PX && file.size <= 3 * 1024 * 1024)
  ) {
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

function probeExternalImageUrl(
  url: string,
  timeoutMs = 9000
): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (ok: boolean, cancelLoad = false) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      if (cancelLoad) {
        img.src = '';
      }
      resolve(ok);
    };
    const timer = window.setTimeout(() => finish(false, true), timeoutMs);
    img.referrerPolicy = 'no-referrer';
    img.onload = () => finish(img.naturalWidth > 0 && img.naturalHeight > 0);
    img.onerror = () => finish(false);
    img.src = url;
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
    if (await probeVideoSource(url)) {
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
  if (await probeVideoSource(url)) {
    return { ok: true, mediaType: 'video' };
  }
  return { ok: false };
}
