'use client';

import { create } from 'zustand';
import {
  BackgroundFit,
  BackgroundPresetId,
  clampBlurPx,
  clampDimOpacity,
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

let initPromise: Promise<void> | null = null;
let activeUploadUrl: string | null = null;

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

export function resolveActiveBackgroundSrc(
  config: WorkspaceBackgroundConfig,
  uploadedObjectUrl: string | null
): string | null {
  if (config.kind === 'none') return null;
  if (config.kind === 'custom-url') return config.customUrl;
  if (config.kind === 'custom-upload') return uploadedObjectUrl;
  return getBackgroundPreset(config.presetId).src;
}

interface BackgroundState {
  config: WorkspaceBackgroundConfig;
  hydrated: boolean;
  uploadedObjectUrl: string | null;
  uploadedFileName: string | null;
  isLoadingStoredUpload: boolean;
  imageLoadError: boolean;
  storageWarning: 'session-only' | null;
  initBackground: () => Promise<void>;
  selectPreset: (presetId: BackgroundPresetId) => void;
  setNone: () => void;
  setCustomUrl: (url: string) => void;
  setCustomUpload: (
    blob: Blob,
    fileName: string
  ) => Promise<{ persisted: boolean }>;
  activateSavedUpload: () => void;
  removeCustomUpload: () => Promise<void>;
  setDimOpacity: (value: number) => void;
  setBlurPx: (value: number) => void;
  setFit: (fit: BackgroundFit) => void;
  setImageLoadError: (hasError: boolean) => void;
  resetToDefault: () => Promise<void>;
}

export const useBackgroundStore = create<BackgroundState>((set, get) => ({
  // Match SSR HTML on initial render; initBackground() syncs persisted state post-hydration.
  config: { ...DEFAULT_BACKGROUND_CONFIG },
  hydrated: false,
  uploadedObjectUrl: null,
  uploadedFileName: null,
  isLoadingStoredUpload: false,
  imageLoadError: false,
  storageWarning: null,

  initBackground: async () => {
    if (typeof window === 'undefined') return;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      const stored = loadStoredBackgroundConfig();
      const needsUploadBlob = stored.kind === 'custom-upload';

      set({
        config: stored,
        hydrated: true,
        uploadedFileName: stored.customFileName,
        isLoadingStoredUpload: needsUploadBlob,
        imageLoadError: false,
      });

      if (!needsUploadBlob) {
        clearPendingDocumentFlag();
        // Preload any previously uploaded blob quietly so the modal can offer quick re-selection.
        const existingBlob = await loadCustomBackgroundBlob();
        if (existingBlob && !get().uploadedObjectUrl) {
          const url = replaceActiveUploadUrl(existingBlob);
          set({ uploadedObjectUrl: url });
        }
        return;
      }

      const blob = await loadCustomBackgroundBlob();
      if (blob) {
        const url = replaceActiveUploadUrl(blob);
        set({
          uploadedObjectUrl: url,
          isLoadingStoredUpload: false,
          imageLoadError: false,
        });
      } else {
        // Stored metadata referenced a local upload whose blob was evicted: fall back cleanly to preset.
        const fallback: WorkspaceBackgroundConfig = {
          ...stored,
          kind: 'preset',
          customFileName: null,
        };
        saveStoredBackgroundConfig(fallback);
        set({
          config: fallback,
          uploadedObjectUrl: null,
          uploadedFileName: null,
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
    };
    const saved = saveStoredBackgroundConfig(next);
    clearPendingDocumentFlag();
    set({
      config: next,
      imageLoadError: false,
      storageWarning: saved ? null : 'session-only',
    });
  },

  setCustomUrl: (url) => {
    const prev = get().config;
    const next: WorkspaceBackgroundConfig = {
      ...prev,
      kind: 'custom-url',
      customUrl: url,
    };
    const saved = saveStoredBackgroundConfig(next);
    clearPendingDocumentFlag();
    set({
      config: next,
      imageLoadError: false,
      storageWarning: saved ? null : 'session-only',
    });
  },

  setCustomUpload: async (blob, fileName) => {
    const objectUrl = replaceActiveUploadUrl(blob);
    const prev = get().config;
    const next: WorkspaceBackgroundConfig = {
      ...prev,
      kind: 'custom-upload',
      customFileName: fileName,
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
      isLoadingStoredUpload: false,
      imageLoadError: false,
      storageWarning: persisted ? null : 'session-only',
    });
    return { persisted };
  },

  activateSavedUpload: () => {
    const { uploadedObjectUrl, uploadedFileName, config } = get();
    if (!uploadedObjectUrl) return;
    const next: WorkspaceBackgroundConfig = {
      ...config,
      kind: 'custom-upload',
      customFileName: uploadedFileName,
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
    };
    saveStoredBackgroundConfig(next);
    set({
      config: next,
      uploadedObjectUrl: null,
      uploadedFileName: null,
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

  setImageLoadError: (hasError) => {
    if (get().imageLoadError !== hasError) {
      set({ imageLoadError: hasError });
    }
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
      isLoadingStoredUpload: false,
      imageLoadError: false,
      storageWarning: saved ? null : 'session-only',
    });
  },
}));
