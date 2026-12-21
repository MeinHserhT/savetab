'use client';

import { create } from 'zustand';
import {
  BackgroundMediaType,
  clampBlurPx,
  clampDimOpacity,
  clampGroupTransparency,
  DEFAULT_BACKGROUND_CONFIG,
  normalizeBackgroundFit,
  WORKSPACE_BACKGROUND_STORAGE_KEY,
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
let storedUploadLoadPromise: Promise<void> | null = null;
let storedUploadChecked = false;
let activeUploadUrl: string | null = null;
let mutationGeneration = 0;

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
  config: Pick<WorkspaceBackgroundConfig, 'kind' | 'customUrl'>,
  uploadedObjectUrl: string | null
): string | null {
  if (config.kind === 'custom-url') return config.customUrl;
  if (config.kind === 'custom-upload') return uploadedObjectUrl;
  return null;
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
  initialized: boolean;
  config: WorkspaceBackgroundConfig;
  motionPaused: boolean;
  uploadedObjectUrl: string | null;
  uploadedFileName: string | null;
  uploadedMediaType: BackgroundMediaType;
  imageLoadError: boolean;
  storageWarning: 'session-only' | null;
  initBackground: () => Promise<void>;
  ensureStoredUploadLoaded: () => Promise<void>;
  setImageLoadError: (hasError: boolean) => void;
  applyBackgroundSettings: (
    nextConfig: WorkspaceBackgroundConfig,
    options?: ApplyBackgroundSettingsOptions
  ) => Promise<{ persisted: boolean }>;
  resetLocalBackground: () => Promise<void>;
}

export const useBackgroundStore = create<BackgroundState>((set, get) => ({
  // Match SSR HTML on initial render; initBackground() syncs persisted state post-hydration.
  initialized: false,
  config: { ...DEFAULT_BACKGROUND_CONFIG },
  motionPaused: false,
  uploadedObjectUrl: null,
  uploadedFileName: null,
  uploadedMediaType: 'image',
  imageLoadError: false,
  storageWarning: null,

  initBackground: async () => {
    if (typeof window === 'undefined') return;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      try {
        const startGeneration = mutationGeneration;
        if (startGeneration > 0) {
          if (!get().initialized) {
            set({ initialized: true });
          }
          return;
        }

        const stored = loadStoredBackgroundConfig();
        const storedMotionPaused = loadStoredMotionPaused();
        const needsUploadBlob = stored.kind === 'custom-upload';

        if (!needsUploadBlob) {
          set({
            initialized: true,
            config: stored,
            motionPaused: storedMotionPaused,
            uploadedFileName: stored.customFileName,
            uploadedMediaType: stored.mediaType,
            imageLoadError: false,
          });
          return;
        }

        set({
          config: stored,
          motionPaused: storedMotionPaused,
          uploadedFileName: stored.customFileName,
          uploadedMediaType: stored.mediaType,
          imageLoadError: false,
        });

        const blob = await loadCustomBackgroundBlob();
        if (startGeneration !== mutationGeneration) {
          if (!get().initialized) {
            set({ initialized: true });
          }
          return;
        }

        storedUploadChecked = true;
        if (blob) {
          const url = replaceActiveUploadUrl(blob);
          const resolvedMediaType = inferBlobMediaType(blob, stored.mediaType);
          const syncedConfig: WorkspaceBackgroundConfig =
            resolvedMediaType === stored.mediaType
              ? stored
              : { ...stored, mediaType: resolvedMediaType };
          set({
            initialized: true,
            config: syncedConfig,
            uploadedObjectUrl: url,
            uploadedMediaType: resolvedMediaType,
            imageLoadError: false,
          });
        } else {
          // Stored metadata referenced a local upload whose blob was evicted: fall back cleanly to solid canvas.
          const fallback: WorkspaceBackgroundConfig = {
            ...stored,
            kind: 'none',
            customFileName: null,
            mediaType: 'image',
          };
          saveStoredBackgroundConfig(fallback);
          set({
            initialized: true,
            config: fallback,
            uploadedObjectUrl: null,
            uploadedFileName: null,
            uploadedMediaType: 'image',
            imageLoadError: false,
          });
        }
      } finally {
        if (!get().initialized) {
          set({ initialized: true });
        }
      }
    })();

    return initPromise;
  },

  ensureStoredUploadLoaded: async () => {
    if (typeof window === 'undefined') return;
    if (storedUploadChecked || get().uploadedObjectUrl) return;
    if (storedUploadLoadPromise) return storedUploadLoadPromise;

    const startGeneration = mutationGeneration;
    storedUploadLoadPromise = (async () => {
      try {
        const existingBlob = await loadCustomBackgroundBlob();
        if (startGeneration !== mutationGeneration) return;
        storedUploadChecked = true;
        if (existingBlob && !get().uploadedObjectUrl) {
          const url = replaceActiveUploadUrl(existingBlob);
          set({
            uploadedObjectUrl: url,
            uploadedMediaType: inferBlobMediaType(
              existingBlob,
              get().uploadedMediaType
            ),
          });
        }
      } finally {
        storedUploadLoadPromise = null;
      }
    })();

    return storedUploadLoadPromise;
  },

  setImageLoadError: (hasError) => {
    if (get().imageLoadError !== hasError) {
      set({ imageLoadError: hasError });
    }
  },

  applyBackgroundSettings: async (nextConfig, options) => {
    const myGeneration = ++mutationGeneration;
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
      storedUploadChecked = true;
      savedBlob = await saveCustomBackgroundBlob(options.pendingUpload.blob);
    } else if (options?.clearCustomUpload) {
      replaceActiveUploadUrl(null);
      storedUploadChecked = true;
      await deleteCustomBackgroundBlob();
      nextUploadedUrl = null;
      nextUploadedName = null;
      nextUploadedMediaType = 'image';
    }

    if (myGeneration !== mutationGeneration) {
      return { persisted: false };
    }

    const savedMeta = saveStoredBackgroundConfig(normalized);
    if (options?.motionPaused !== undefined) {
      saveStoredMotionPaused(nextMotionPaused);
    }

    const persisted = savedBlob && savedMeta;
    set({
      initialized: true,
      config: normalized,
      motionPaused: nextMotionPaused,
      uploadedObjectUrl: nextUploadedUrl,
      uploadedFileName: nextUploadedName,
      uploadedMediaType: nextUploadedMediaType,
      imageLoadError: false,
      storageWarning: persisted ? null : 'session-only',
    });
    return { persisted };
  },

  resetLocalBackground: async () => {
    const myGeneration = ++mutationGeneration;
    replaceActiveUploadUrl(null);
    storedUploadChecked = true;
    await deleteCustomBackgroundBlob();
    if (myGeneration !== mutationGeneration) return;
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(WORKSPACE_BACKGROUND_STORAGE_KEY);
        window.localStorage.removeItem(BACKGROUND_MOTION_PAUSED_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
    }
    set({
      initialized: true,
      config: { ...DEFAULT_BACKGROUND_CONFIG },
      motionPaused: false,
      uploadedObjectUrl: null,
      uploadedFileName: null,
      uploadedMediaType: 'image',
      imageLoadError: false,
      storageWarning: null,
    });
  },
}));
