'use client';

import { create } from 'zustand';
import { syncThemeColorMeta } from '../lib/theme-dom';
import { ThemeMode } from '../lib/types';
import { scheduleCloudPreferencesSync } from './usePreferencesStore';

const STORAGE_MODE_KEY = 'tabflow_theme_mode';
export const THEME_META_COLORS: Record<ThemeMode, string> = {
  dark: '#13110f',
  light: '#f7f4ee',
};

export function applyThemeToDocument(mode: ThemeMode) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', mode);

  if (mode === 'dark') {
    root.classList.add('dark');
    root.classList.remove('light');
  } else {
    root.classList.add('light');
    root.classList.remove('dark');
  }

  syncThemeColorMeta(document, THEME_META_COLORS[mode]);
}

interface ThemeState {
  mode: ThemeMode;
  initTheme: () => void;
  setMode: (mode: ThemeMode) => void;
}

function readStoredThemeMode(): ThemeMode {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(STORAGE_MODE_KEY);
      if (saved === 'light' || saved === 'dark') {
        return saved;
      }
    } catch {
      // Storage blocked (privacy mode / webview): fall back to pre-paint DOM attribute.
    }
  }
  if (typeof document !== 'undefined') {
    const domTheme = document.documentElement.getAttribute('data-theme');
    if (domTheme === 'light' || domTheme === 'dark') {
      return domTheme;
    }
  }
  return 'dark';
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  // Keep SSR-safe initial value; initTheme() syncs from storage/pre-paint DOM after hydration.
  mode: 'dark',

  initTheme: () => {
    if (typeof window === 'undefined') return;
    const validMode = readStoredThemeMode();
    applyThemeToDocument(validMode);
    if (get().mode !== validMode) {
      set({ mode: validMode });
    }
  },

  setMode: (mode) => {
    if (get().mode === mode) return;
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_MODE_KEY, mode);
      } catch {
        // Storage full or blocked: still switch theme live for this session.
      }
    }
    applyThemeToDocument(mode);
    set({ mode });
    scheduleCloudPreferencesSync({ theme: mode });
  },
}));
