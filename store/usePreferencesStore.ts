'use client';

import { create } from 'zustand';
import type { UserPreferences, WorkspaceViewMode } from '@/lib/types';
import { loadFirebase } from '@/lib/firebase-loader';

export const VIEW_MODE_STORAGE_KEY = 'tabflow_view_mode_v1';

interface PreferencesState {
  viewMode: WorkspaceViewMode;
  initViewMode: () => void;
  setViewMode: (mode: WorkspaceViewMode) => void;
  toggleViewMode: () => void;
}

function readStoredViewMode(): WorkspaceViewMode {
  if (typeof window === 'undefined') return 'kanban';
  try {
    const raw = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    return raw === 'list' ? 'list' : 'kanban';
  } catch {
    return 'kanban';
  }
}

export const usePreferencesStore = create<PreferencesState>((set, get) => ({
  viewMode: 'kanban',
  initViewMode: () => {
    set({ viewMode: readStoredViewMode() });
  },
  setViewMode: (viewMode) => {
    set({ viewMode });
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, viewMode);
      } catch {
        // Ignore storage errors
      }
    }
    scheduleCloudPreferencesSync({ viewMode });
  },
  toggleViewMode: () => {
    const next: WorkspaceViewMode =
      get().viewMode === 'kanban' ? 'list' : 'kanban';
    get().setViewMode(next);
  },
}));

let activePrefsUid: string | null = null;
let pendingPrefsPatch: UserPreferences = {};
let prefsSyncTimer: ReturnType<typeof setTimeout> | null = null;
let suppressNextSync = false;

export function setActivePreferencesSyncUid(uid: string | null): void {
  if (activePrefsUid !== uid) {
    activePrefsUid = uid;
    pendingPrefsPatch = {};
    if (prefsSyncTimer !== null) {
      clearTimeout(prefsSyncTimer);
      prefsSyncTimer = null;
    }
  }
}

export function scheduleCloudPreferencesSync(patch: UserPreferences): void {
  if (suppressNextSync || !activePrefsUid) return;
  const uid = activePrefsUid;
  pendingPrefsPatch = { ...pendingPrefsPatch, ...patch };
  if (prefsSyncTimer !== null) {
    clearTimeout(prefsSyncTimer);
  }
  prefsSyncTimer = setTimeout(() => {
    prefsSyncTimer = null;
    if (activePrefsUid !== uid) return;
    const toWrite = { ...pendingPrefsPatch };
    pendingPrefsPatch = {};
    void loadFirebase()
      .then((fb) => fb.saveUserPreferencesInFirestore(uid, toWrite))
      .catch(() => {});
  }, 600);
}

/**
 * Applies cloud-fetched preferences locally without triggering a write-back loop.
 */
export function applyCloudPreferencesSilently(
  prefs: UserPreferences,
  callbacks: {
    setTheme?: (mode: 'dark' | 'light') => void;
    setCardDensity?: (density: 'rich' | 'compact') => void;
    setAutoTranslateCjk?: (enabled: boolean) => void;
  }
): void {
  suppressNextSync = true;
  try {
    if (prefs.viewMode === 'kanban' || prefs.viewMode === 'list') {
      usePreferencesStore.setState({ viewMode: prefs.viewMode });
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, prefs.viewMode);
        } catch {
          // Ignore storage errors
        }
      }
    }
    if (prefs.theme === 'dark' || prefs.theme === 'light') {
      callbacks.setTheme?.(prefs.theme);
    }
    if (prefs.cardDensity === 'rich' || prefs.cardDensity === 'compact') {
      callbacks.setCardDensity?.(prefs.cardDensity);
    }
    if (typeof prefs.autoTranslateCjk === 'boolean') {
      callbacks.setAutoTranslateCjk?.(prefs.autoTranslateCjk);
    }
  } finally {
    suppressNextSync = false;
  }
}
