export type BackgroundPresetId =
  | 'white-dragon'
  | 'shadow-dragon'
  | 'rain-reflection';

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
  groupTransparency: number;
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

export const MIN_GROUP_TRANSPARENCY = 0;
export const MAX_GROUP_TRANSPARENCY = 85;
export const DEFAULT_GROUP_TRANSPARENCY = 0;
export const MAX_LANE_GLASS_BLUR_PX = 10;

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
    id: 'white-dragon',
    src: '/assets/backgrounds/white-dragon.webp',
    thumbSrc: '/assets/backgrounds/white-dragon-thumb.webp',
    width: 1024,
    height: 573,
    thumbWidth: 480,
    thumbHeight: 270,
  },
  {
    id: 'shadow-dragon',
    src: '/assets/backgrounds/shadow-dragon.webp',
    thumbSrc: '/assets/backgrounds/shadow-dragon-thumb.webp',
    width: 1024,
    height: 573,
    thumbWidth: 480,
    thumbHeight: 270,
  },
  {
    id: 'rain-reflection',
    src: '/assets/backgrounds/rain-reflection.webp',
    thumbSrc: '/assets/backgrounds/rain-reflection-thumb.webp',
    width: 1024,
    height: 573,
    thumbWidth: 480,
    thumbHeight: 270,
  },
] as const;

export const DEFAULT_BACKGROUND_CONFIG: WorkspaceBackgroundConfig = {
  kind: 'preset',
  presetId: 'white-dragon',
  customUrl: null,
  customFileName: null,
  mediaType: 'image',
  dimOpacity: DEFAULT_DIM_OPACITY,
  blurPx: DEFAULT_BLUR_PX,
  groupTransparency: DEFAULT_GROUP_TRANSPARENCY,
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

export function clampGroupTransparency(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_GROUP_TRANSPARENCY;
  }
  return Math.min(
    MAX_GROUP_TRANSPARENCY,
    Math.max(MIN_GROUP_TRANSPARENCY, Math.round(value))
  );
}

export interface LaneTransparencyStyleValues {
  isTranslucent: boolean;
  laneAlphaPct: number;
  headerAlphaPct: number;
  cardAlphaPct: number;
  cardHoverAlphaPct: number;
  subgroupAlphaPct: number;
  blurPx: number;
}

/**
 * Computes harmonious foreground opacity and frosted-glass blur tokens for tab groups
 * over an active wallpaper so lane shells reveal the backdrop while cards stay legible.
 */
export function computeLaneTransparencyStyles(
  groupTransparency: number,
  hasWallpaper: boolean,
  blurScale = 1
): LaneTransparencyStyleValues {
  const clamped = clampGroupTransparency(groupTransparency);
  if (!hasWallpaper || clamped <= 0) {
    return {
      isTranslucent: false,
      laneAlphaPct: 100,
      headerAlphaPct: 100,
      cardAlphaPct: 100,
      cardHoverAlphaPct: 100,
      subgroupAlphaPct: 60,
      blurPx: 0,
    };
  }

  const ratio = clamped / MAX_GROUP_TRANSPARENCY;
  const laneAlphaPct = 100 - clamped;
  // Keep text-bearing surfaces (headers, cards, subgroups) opaque enough for WCAG AA (>= 4.5:1)
  // even at max transparency and 0% dim, while the lane body shell reveals the frosted wallpaper.
  const headerAlphaPct = Math.round(100 - 10 * ratio);
  const cardAlphaPct = Math.round(100 - 8 * ratio);
  const cardHoverAlphaPct = Math.min(100, cardAlphaPct + Math.round(4 * ratio));
  // Keep combined subgroup opacity over the translucent lane body at >= 90% with no step jump at 1%.
  const laneAlpha = laneAlphaPct / 100;
  const minSubgroupAlphaPct =
    laneAlpha < 0.9
      ? Math.ceil(((0.9 - laneAlpha) / (1 - laneAlpha)) * 100)
      : 60;
  const subgroupAlphaPct = Math.min(100, Math.max(60, minSubgroupAlphaPct));
  const blurPx = Number((ratio * MAX_LANE_GLASS_BLUR_PX * blurScale).toFixed(1));

  return {
    isTranslucent: true,
    laneAlphaPct,
    headerAlphaPct,
    cardAlphaPct,
    cardHoverAlphaPct,
    subgroupAlphaPct,
    blurPx,
  };
}

export function getLaneTransparencyCssVars(
  groupTransparency: number,
  hasWallpaper: boolean,
  blurScale = 1
): Record<string, string> | undefined {
  const values = computeLaneTransparencyStyles(
    groupTransparency,
    hasWallpaper,
    blurScale
  );
  if (!values.isTranslucent) return undefined;
  return {
    '--tf-lane-bg-alpha': `${values.laneAlphaPct}%`,
    '--tf-lane-header-alpha': `${values.headerAlphaPct}%`,
    '--tf-lane-card-alpha': `${values.cardAlphaPct}%`,
    '--tf-lane-card-hover-alpha': `${values.cardHoverAlphaPct}%`,
    '--tf-lane-subgroup-alpha': `${values.subgroupAlphaPct}%`,
    '--tf-lane-blur': `${values.blurPx}px`,
  };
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
    config.groupTransparency === DEFAULT_BACKGROUND_CONFIG.groupTransparency &&
    config.fit === DEFAULT_BACKGROUND_CONFIG.fit
  );
}
