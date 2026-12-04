export type BackgroundPresetId =
  | 'crimson-citadel'
  | 'crimson-shrine'
  | 'ink-peaks';

export type BackgroundKind = 'preset' | 'custom-url' | 'custom-upload' | 'none';

export type BackgroundFit = 'cover' | 'contain';

export type BackgroundMediaType = 'image' | 'video';

export interface WorkspaceBackgroundConfig {
  kind: BackgroundKind;
  presetId: BackgroundPresetId;
  customUrl: string | null;
  customFileName: string | null;
  mediaType: BackgroundMediaType;
  dimOpacity: number;
  blurPx: number;
  fit: BackgroundFit;
}

export interface BackgroundPreset {
  id: BackgroundPresetId;
  src: string;
  thumbSrc: string;
  width: number;
  height: number;
  thumbWidth: number;
  thumbHeight: number;
}

export const WORKSPACE_BACKGROUND_STORAGE_KEY = 'tabflow_workspace_background_v1';

export const MIN_DIM_OPACITY = 0;
export const MAX_DIM_OPACITY = 85;
export const DEFAULT_DIM_OPACITY = 42;

export const MIN_BLUR_PX = 0;
export const MAX_BLUR_PX = 16;
export const DEFAULT_BLUR_PX = 0;

export const MAX_CUSTOM_BG_FILE_BYTES = 12 * 1024 * 1024; // 12 MB for images / GIF / animated WebP
export const MAX_CUSTOM_BG_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB for MP4 / WebM videos
export const MAX_CUSTOM_BG_URL_LENGTH = 2048;

export const ACCEPTED_BG_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
] as const;

export const ACCEPTED_BG_VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/webm',
] as const;

export const ACCEPTED_BG_INPUT_ACCEPT = [
  ...ACCEPTED_BG_MIME_TYPES,
  ...ACCEPTED_BG_VIDEO_MIME_TYPES,
  '.mp4',
  '.webm',
].join(',');

export const WORKSPACE_BACKGROUND_PRESETS: readonly BackgroundPreset[] = [
  {
    id: 'crimson-citadel',
    src: '/assets/backgrounds/crimson-citadel.webp',
    thumbSrc: '/assets/backgrounds/crimson-citadel-thumb.webp',
    width: 1376,
    height: 768,
    thumbWidth: 480,
    thumbHeight: 270,
  },
  {
    id: 'crimson-shrine',
    src: '/assets/backgrounds/crimson-shrine.webp',
    thumbSrc: '/assets/backgrounds/crimson-shrine-thumb.webp',
    width: 1376,
    height: 768,
    thumbWidth: 480,
    thumbHeight: 270,
  },
  {
    id: 'ink-peaks',
    src: '/assets/backgrounds/ink-peaks.webp',
    thumbSrc: '/assets/backgrounds/ink-peaks-thumb.webp',
    width: 1376,
    height: 768,
    thumbWidth: 480,
    thumbHeight: 270,
  },
] as const;

export const DEFAULT_BACKGROUND_CONFIG: WorkspaceBackgroundConfig = {
  kind: 'preset',
  presetId: 'crimson-citadel',
  customUrl: null,
  customFileName: null,
  mediaType: 'image',
  dimOpacity: DEFAULT_DIM_OPACITY,
  blurPx: DEFAULT_BLUR_PX,
  fit: 'cover',
};

export function isBackgroundPresetId(value: unknown): value is BackgroundPresetId {
  return (
    typeof value === 'string' &&
    WORKSPACE_BACKGROUND_PRESETS.some((preset) => preset.id === value)
  );
}

export function getBackgroundPreset(
  presetId: BackgroundPresetId
): BackgroundPreset {
  return (
    WORKSPACE_BACKGROUND_PRESETS.find((preset) => preset.id === presetId) ??
    WORKSPACE_BACKGROUND_PRESETS[0]
  );
}

export function clampDimOpacity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_DIM_OPACITY;
  }
  return Math.min(MAX_DIM_OPACITY, Math.max(MIN_DIM_OPACITY, Math.round(value)));
}

export function clampBlurPx(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_BLUR_PX;
  }
  return Math.min(MAX_BLUR_PX, Math.max(MIN_BLUR_PX, Math.round(value)));
}

export function normalizeBackgroundFit(value: unknown): BackgroundFit {
  return value === 'contain' ? 'contain' : 'cover';
}

export function normalizeBackgroundMediaType(value: unknown): BackgroundMediaType {
  return value === 'video' ? 'video' : 'image';
}

export function isLikelyVideoUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return /\.(mp4|webm)$/i.test(parsed.pathname);
  } catch {
    return /\.(mp4|webm)(\?|$)/i.test(rawUrl);
  }
}

export type CustomUrlValidationResult =
  | { ok: true; url: string }
  | { ok: false; reason: 'empty' | 'too-long' | 'https-required' | 'invalid' };

/** Validates external wallpaper URLs against TabFlow's CSP (`img-src` / `media-src` `https:`). */
export function validateCustomBackgroundUrl(
  rawInput: string
): CustomUrlValidationResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, reason: 'empty' };
  }
  if (trimmed.length > MAX_CUSTOM_BG_URL_LENGTH) {
    return { ok: false, reason: 'too-long' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (parsed.protocol === 'http:') {
    return { ok: false, reason: 'https-required' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'invalid' };
  }
  if (!parsed.hostname || !parsed.hostname.includes('.')) {
    return { ok: false, reason: 'invalid' };
  }
  return { ok: true, url: parsed.toString() };
}

export function isDefaultBackgroundConfig(
  config: WorkspaceBackgroundConfig
): boolean {
  return (
    config.kind === DEFAULT_BACKGROUND_CONFIG.kind &&
    config.presetId === DEFAULT_BACKGROUND_CONFIG.presetId &&
    config.dimOpacity === DEFAULT_BACKGROUND_CONFIG.dimOpacity &&
    config.blurPx === DEFAULT_BACKGROUND_CONFIG.blurPx &&
    config.fit === DEFAULT_BACKGROUND_CONFIG.fit
  );
}
