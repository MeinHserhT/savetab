'use client';

import React, { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { Moon, Sun } from 'lucide-react';
import { ThemeMode } from '@/lib/types';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';

const REVEAL_MS = 220;
const REVEAL_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

export function ThemeSwitcher() {
  const { mode, setMode, initTheme } = useThemeStore();
  const { t } = useLanguageStore();
  const activeTransition = useRef<ViewTransition | null>(null);

  useEffect(() => {
    initTheme();
  }, [initTheme]);

  // Grow the new theme from the clicked segment; fall back to a single-frame swap when unsupported.
  const handleSelectMode = (nextMode: ThemeMode, triggerEl: HTMLElement) => {
    if (nextMode === mode) return;
    const root = document.documentElement;
    if (typeof document.startViewTransition !== 'function') {
      root.dataset.themeSwitching = 'instant';
      try {
        flushSync(() => setMode(nextMode));
        // Commit new styles while transitions are frozen so unfreezing triggers no staggered fades.
        void getComputedStyle(document.body).color;
      } finally {
        requestAnimationFrame(() => {
          delete root.dataset.themeSwitching;
        });
      }
      return;
    }

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const { left, top, width, height } = triggerEl.getBoundingClientRect();
    const x = left + width / 2;
    const y = top + height / 2;
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    root.dataset.themeSwitching = reduceMotion ? 'fade' : 'reveal';
    const transition = document.startViewTransition(() => {
      flushSync(() => setMode(nextMode));
    });
    activeTransition.current = transition;

    transition.finished.finally(() => {
      if (activeTransition.current === transition) {
        delete root.dataset.themeSwitching;
        activeTransition.current = null;
      }
    });

    if (reduceMotion) return;
    transition.ready
      .then(() => {
        root.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${radius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: REVEAL_MS,
            easing: REVEAL_EASING,
            pseudoElement: '::view-transition-new(root)',
          }
        );
      })
      .catch(() => {});
  };

  return (
    <div
      role="group"
      aria-label={t.theme.selectorAria}
      className="tf-segmented grid-cols-2 shrink-0"
    >
      <span
        aria-hidden="true"
        className="tf-segmented-thumb theme-indicator w-[calc(50%-2px)]"
      />

      <button
        type="button"
        onClick={(e) => handleSelectMode('light', e.currentTarget)}
        aria-pressed={mode === 'light'}
        aria-label={t.theme.lightTitle}
        title={t.theme.lightTitle}
        className={`tf-segmented-item min-w-[44px] min-h-[44px] md:min-w-[36px] md:min-h-0 md:h-7 px-2 tf-press ${
          mode === 'light'
            ? 'text-[var(--tf-text)]'
            : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
        }`}
      >
        <Sun className="w-4 h-4 shrink-0" strokeWidth={1.9} aria-hidden="true" />
      </button>

      <button
        type="button"
        onClick={(e) => handleSelectMode('dark', e.currentTarget)}
        aria-pressed={mode === 'dark'}
        aria-label={t.theme.darkTitle}
        title={t.theme.darkTitle}
        className={`tf-segmented-item min-w-[44px] min-h-[44px] md:min-w-[36px] md:min-h-0 md:h-7 px-2 tf-press ${
          mode === 'dark'
            ? 'text-[var(--tf-text)]'
            : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
        }`}
      >
        <Moon className="w-4 h-4 shrink-0" strokeWidth={1.9} aria-hidden="true" />
      </button>
    </div>
  );
}
