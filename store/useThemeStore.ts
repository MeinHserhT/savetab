'use client';

import { create } from 'zustand';
import { ThemeMode } from '@/lib/types';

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

  const themeColor = THEME_META_COLORS[mode];
  const metaTags = document.querySelectorAll('meta[name="theme-color"]');
  if (metaTags.length > 0) {
    const primary = metaTags[0];
    primary.removeAttribute('media');
    primary.setAttribute('content', themeColor);
    for (let i = 1; i < metaTags.length; i += 1) {
      metaTags[i].remove();
    }
  } else if (document.head) {
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', themeColor);
    document.head.appendChild(meta);
  }
}

interface ThemeState {
  mode: ThemeMode;
  initTheme: () => void;
  setMode: (mode: ThemeMode) => void;
  toggleMode: () => void;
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
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_MODE_KEY, mode);
      } catch {
        // Storage full or blocked: still switch theme live for this session.
      }
    }
    applyThemeToDocument(mode);
    set({ mode });
  },

  toggleMode: () => {
    const nextMode: ThemeMode = get().mode === 'dark' ? 'light' : 'dark';
    get().setMode(nextMode);
  },
}));
