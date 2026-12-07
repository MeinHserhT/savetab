'use client';

import { create } from 'zustand';
import {
  BackgroundFit,
  BackgroundMediaType,
  BackgroundPresetId,
  clampBlurPx,
  clampDimOpacity,
  clampGroupTransparency,
  DEFAULT_BACKGROUND_CONFIG,
  getBackgroundPreset,
  normalizeBackgroundFit,
  WorkspaceBackgroundConfig,
} from '@/lib/background-presets';
import {
  deleteCustomBackgroundBlob,
  loadCustomBackgroundBlob,
  loadStoredBackgroundConfig,
  saveCustomBackgroundBlob,
  saveStoredBackgroundConfig,
} from '@/lib/background-storage';

export const BACKGROUND_MOTION_PAUSED_STORAGE_KEY =
  'tabflow_bg_motion_paused_v1';

let initPromise: Promise<void> | null = null;
let activeUploadUrl: string | null = null;

function loadStoredMotionPaused(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return (
      window.localStorage.getItem(BACKGROUND_MOTION_PAUSED_STORAGE_KEY) === '1'
    );
  } catch {
    return false;
  }
}

function saveStoredMotionPaused(paused: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (paused) {
      window.localStorage.setItem(BACKGROUND_MOTION_PAUSED_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(BACKGROUND_MOTION_PAUSED_STORAGE_KEY);
    }
  } catch {
    // Ignore storage write failures (privacy mode / quota)
  }
}

function replaceActiveUploadUrl(nextBlob: Blob | null): string | null {
  if (activeUploadUrl && typeof URL !== 'undefined') {
    URL.revokeObjectURL(activeUploadUrl);
    activeUploadUrl = null;
  }
  if (nextBlob && typeof URL !== 'undefined') {
    activeUploadUrl = URL.createObjectURL(nextBlob);
    return activeUploadUrl;
  }
  return null;
}

function clearPendingDocumentFlag() {
  if (typeof document !== 'undefined') {
    document.documentElement.removeAttribute('data-bg-pending');
  }
}

function inferBlobMediaType(
  blob: Blob,
  fallback: BackgroundMediaType = 'image'
): BackgroundMediaType {
  if (blob.type) {
    return blob.type.toLowerCase().startsWith('video/') ? 'video' : 'image';
  }
  return fallback;
}

export function resolveActiveBackgroundSrc(
  config: Pick<WorkspaceBackgroundConfig, 'kind' | 'presetId' | 'customUrl'>,
  uploadedObjectUrl: string | null
): string | null {
  if (config.kind === 'none') return null;
  if (config.kind === 'custom-url') return config.customUrl;
  if (config.kind === 'custom-upload') return uploadedObjectUrl;
  return getBackgroundPreset(config.presetId).src;
}

export interface PendingBackgroundUpload {
  blob: Blob;
  fileName: string;
  mediaType: BackgroundMediaType;
}

export interface ApplyBackgroundSettingsOptions {
  motionPaused?: boolean;
  pendingUpload?: PendingBackgroundUpload | null;
  clearCustomUpload?: boolean;
}

interface BackgroundState {
  config: WorkspaceBackgroundConfig;
  motionPaused: boolean;
  hydrated: boolean;
  uploadedObjectUrl: string | null;
  uploadedFileName: string | null;
  uploadedMediaType: BackgroundMediaType;
  isLoadingStoredUpload: boolean;
  imageLoadError: boolean;
  storageWarning: 'session-only' | null;
  initBackground: () => Promise<void>;
  selectPreset: (presetId: BackgroundPresetId) => void;
  setNone: () => void;
  setCustomUrl: (url: string, mediaType?: BackgroundMediaType) => void;
  setCustomUpload: (
    blob: Blob,
    fileName: string,
    mediaType: BackgroundMediaType
  ) => Promise<{ persisted: boolean }>;
  activateSavedUpload: () => void;
  removeCustomUpload: () => Promise<void>;
  setDimOpacity: (value: number) => void;
  setBlurPx: (value: number) => void;
  setGroupTransparency: (value: number) => void;
  setFit: (fit: BackgroundFit) => void;
  setMotionPaused: (paused: boolean) => void;
  toggleMotionPaused: () => void;
  setImageLoadError: (hasError: boolean) => void;
  applyBackgroundSettings: (
    nextConfig: WorkspaceBackgroundConfig,
    options?: ApplyBackgroundSettingsOptions
  ) => Promise<{ persisted: boolean }>;
  resetToDefault: () => Promise<void>;
}

export const useBackgroundStore = create<BackgroundState>((set, get) => ({
  // Match SSR HTML on initial render; initBackground() syncs persisted state post-hydration.
  config: { ...DEFAULT_BACKGROUND_CONFIG },
  motionPaused: false,
  hydrated: false,
  uploadedObjectUrl: null,
  uploadedFileName: null,
  uploadedMediaType: 'image',
  isLoadingStoredUpload: false,
  imageLoadError: false,
  storageWarning: null,

  initBackground: async () => {
    if (typeof window === 'undefined') return;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      const stored = loadStoredBackgroundConfig();
      const storedMotionPaused = loadStoredMotionPaused();
      const needsUploadBlob = stored.kind === 'custom-upload';

      set({
        config: stored,
        motionPaused: storedMotionPaused,
        hydrated: true,
        uploadedFileName: stored.customFileName,
        uploadedMediaType: stored.mediaType,
        isLoadingStoredUpload: needsUploadBlob,
        imageLoadError: false,
      });

      if (!needsUploadBlob) {
        clearPendingDocumentFlag();
        // Preload any previously uploaded blob quietly so the modal can offer quick re-selection.
        const existingBlob = await loadCustomBackgroundBlob();
        if (existingBlob && !get().uploadedObjectUrl) {
          const url = replaceActiveUploadUrl(existingBlob);
          set({
            uploadedObjectUrl: url,
            uploadedMediaType: inferBlobMediaType(existingBlob, stored.mediaType),
          });
        }
        return;
      }

      const blob = await loadCustomBackgroundBlob();
      if (blob) {
        const url = replaceActiveUploadUrl(blob);
        const resolvedMediaType = inferBlobMediaType(blob, stored.mediaType);
        const syncedConfig: WorkspaceBackgroundConfig =
          resolvedMediaType === stored.mediaType
            ? stored
            : { ...stored, mediaType: resolvedMediaType };
        set({
          config: syncedConfig,
          uploadedObjectUrl: url,
          uploadedMediaType: resolvedMediaType,
          isLoadingStoredUpload: false,
          imageLoadError: false,
        });
      } else {
        // Stored metadata referenced a local upload whose blob was evicted: fall back cleanly to preset.
        const fallback: WorkspaceBackgroundConfig = {
          ...stored,
          kind: 'preset',
          customFileName: null,
          mediaType: 'image',
        };
        saveStoredBackgroundConfig(fallback);
        set({
          config: fallback,
          uploadedObjectUrl: null,
          uploadedFileName: null,
          uploadedMediaType: 'image',
          isLoadingStoredUpload: false,
          imageLoadError: false,
        });
      }
      clearPendingDocumentFlag();
    })();

    return initPromise;
  },

  selectPreset: (presetId) => {
    const prev = get().config;
    const next: WorkspaceBackgroundConfig = {
      ...prev,
      kind: 'preset',
      presetId,
      mediaType: 'image',
    };
    const saved = saveStoredBackgroundConfig(next);
    clearPendingDocumentFlag();
    set({
      config: next,
      imageLoadError: false,
      storageWarning: saved ? null : 'session-only',
    });
  },

  setNone: () => {
    const prev = get().config;
    const next: WorkspaceBackgroundConfig = {
      ...prev,
      kind: 'none',
      mediaType: 'image',
    };
    const saved = saveStoredBackgroundConfig(next);
    clearPendingDocumentFlag();
    set({
      config: next,
      imageLoadError: false,
      storageWarning: saved ? null : 'session-only',
    });
  },

  setCustomUrl: (url, mediaType = 'image') => {
    const prev = get().config;
    const next: WorkspaceBackgroundConfig = {
      ...prev,
      kind: 'custom-url',
      customUrl: url,
      mediaType,
    };
    const saved = saveStoredBackgroundConfig(next);
    clearPendingDocumentFlag();
    set({
      config: next,
      imageLoadError: false,
      storageWarning: saved ? null : 'session-only',
    });
  },

  setCustomUpload: async (blob, fileName, mediaType) => {
    const objectUrl = replaceActiveUploadUrl(blob);
    const prev = get().config;
    const next: WorkspaceBackgroundConfig = {
      ...prev,
      kind: 'custom-upload',
      customFileName: fileName,
      mediaType,
    };
    const [savedBlob, savedMeta] = await Promise.all([
      saveCustomBackgroundBlob(blob),
      Promise.resolve(saveStoredBackgroundConfig(next)),
    ]);
    const persisted = savedBlob && savedMeta;
    clearPendingDocumentFlag();
    set({
      config: next,
      uploadedObjectUrl: objectUrl,
      uploadedFileName: fileName,
      uploadedMediaType: mediaType,
      isLoadingStoredUpload: false,
      imageLoadError: false,
      storageWarning: persisted ? null : 'session-only',
    });
    return { persisted };
  },

  activateSavedUpload: () => {
    const { uploadedObjectUrl, uploadedFileName, uploadedMediaType, config } =
      get();
    if (!uploadedObjectUrl) return;
    const next: WorkspaceBackgroundConfig = {
      ...config,
      kind: 'custom-upload',
      customFileName: uploadedFileName,
      mediaType: uploadedMediaType,
    };
    const saved = saveStoredBackgroundConfig(next);
    set({
      config: next,
      imageLoadError: false,
      storageWarning: saved ? null : 'session-only',
    });
  },

  removeCustomUpload: async () => {
    replaceActiveUploadUrl(null);
    await deleteCustomBackgroundBlob();
    const prev = get().config;
    const next: WorkspaceBackgroundConfig = {
      ...prev,
      kind: prev.kind === 'custom-upload' ? 'preset' : prev.kind,
      customFileName: null,
      mediaType: prev.kind === 'custom-upload' ? 'image' : prev.mediaType,
    };
    saveStoredBackgroundConfig(next);
    set({
      config: next,
      uploadedObjectUrl: null,
      uploadedFileName: null,
      uploadedMediaType: 'image',
      imageLoadError: false,
    });
  },

  setDimOpacity: (value) => {
    const prev = get().config;
    const dimOpacity = clampDimOpacity(value);
    if (prev.dimOpacity === dimOpacity) return;
    const next: WorkspaceBackgroundConfig = { ...prev, dimOpacity };
    const saved = saveStoredBackgroundConfig(next);
    set({
      config: next,
      storageWarning: saved ? get().storageWarning : 'session-only',
    });
  },

  setBlurPx: (value) => {
    const prev = get().config;
    const blurPx = clampBlurPx(value);
    if (prev.blurPx === blurPx) return;
    const next: WorkspaceBackgroundConfig = { ...prev, blurPx };
    const saved = saveStoredBackgroundConfig(next);
    set({
      config: next,
      storageWarning: saved ? get().storageWarning : 'session-only',
    });
  },

  setGroupTransparency: (value) => {
    const prev = get().config;
    const groupTransparency = clampGroupTransparency(value);
    if (prev.groupTransparency === groupTransparency) return;
    const next: WorkspaceBackgroundConfig = { ...prev, groupTransparency };
    const saved = saveStoredBackgroundConfig(next);
    set({
      config: next,
      storageWarning: saved ? get().storageWarning : 'session-only',
    });
  },

  setFit: (fit) => {
    const prev = get().config;
    const normalized = normalizeBackgroundFit(fit);
    if (prev.fit === normalized) return;
    const next: WorkspaceBackgroundConfig = { ...prev, fit: normalized };
    const saved = saveStoredBackgroundConfig(next);
    set({
      config: next,
      storageWarning: saved ? get().storageWarning : 'session-only',
    });
  },

  setMotionPaused: (paused) => {
    const normalized = Boolean(paused);
    if (get().motionPaused === normalized) return;
    saveStoredMotionPaused(normalized);
    set({ motionPaused: normalized });
  },

  toggleMotionPaused: () => {
    const next = !get().motionPaused;
    saveStoredMotionPaused(next);
    set({ motionPaused: next });
  },

  setImageLoadError: (hasError) => {
    if (get().imageLoadError !== hasError) {
      set({ imageLoadError: hasError });
    }
  },

  applyBackgroundSettings: async (nextConfig, options) => {
    const normalized: WorkspaceBackgroundConfig = {
      ...nextConfig,
      dimOpacity: clampDimOpacity(nextConfig.dimOpacity),
      blurPx: clampBlurPx(nextConfig.blurPx),
      groupTransparency: clampGroupTransparency(nextConfig.groupTransparency),
      fit: normalizeBackgroundFit(nextConfig.fit),
    };

    const nextMotionPaused =
      options?.motionPaused !== undefined
        ? Boolean(options.motionPaused)
        : get().motionPaused;

    let savedBlob = true;
    let nextUploadedUrl = get().uploadedObjectUrl;
    let nextUploadedName = get().uploadedFileName;
    let nextUploadedMediaType = get().uploadedMediaType;

    if (options?.pendingUpload) {
      nextUploadedUrl = replaceActiveUploadUrl(options.pendingUpload.blob);
      nextUploadedName = options.pendingUpload.fileName;
      nextUploadedMediaType = options.pendingUpload.mediaType;
      savedBlob = await saveCustomBackgroundBlob(options.pendingUpload.blob);
    } else if (options?.clearCustomUpload) {
      replaceActiveUploadUrl(null);
      await deleteCustomBackgroundBlob();
      nextUploadedUrl = null;
      nextUploadedName = null;
      nextUploadedMediaType = 'image';
    }

    const savedMeta = saveStoredBackgroundConfig(normalized);
    if (options?.motionPaused !== undefined) {
      saveStoredMotionPaused(nextMotionPaused);
    }
    clearPendingDocumentFlag();

    const persisted = savedBlob && savedMeta;
    set({
      config: normalized,
      motionPaused: nextMotionPaused,
      uploadedObjectUrl: nextUploadedUrl,
      uploadedFileName: nextUploadedName,
      uploadedMediaType: nextUploadedMediaType,
      isLoadingStoredUpload: false,
      imageLoadError: false,
      storageWarning: persisted ? null : 'session-only',
    });
    return { persisted };
  },

  resetToDefault: async () => {
    replaceActiveUploadUrl(null);
    await deleteCustomBackgroundBlob();
    const next: WorkspaceBackgroundConfig = { ...DEFAULT_BACKGROUND_CONFIG };
    const saved = saveStoredBackgroundConfig(next);
    clearPendingDocumentFlag();
    set({
      config: next,
      uploadedObjectUrl: null,
      uploadedFileName: null,
      uploadedMediaType: 'image',
      isLoadingStoredUpload: false,
      imageLoadError: false,
      storageWarning: saved ? null : 'session-only',
    });
  },
}));
