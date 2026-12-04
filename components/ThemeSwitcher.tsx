'use client';

import React, { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { ThemeMode } from '@/lib/types';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';

const REVEAL_MS = 220;
const REVEAL_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

function SunGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-5 h-5 md:w-4 md:h-4 shrink-0"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="4.2" className="tf-theme-toggle-sun-core" />
      <path d="M12 2.8v2.1M12 19.1v2.1M2.8 12h2.1M19.1 12h2.1M5.5 5.5l1.5 1.5M17 17l1.5 1.5M18.5 5.5L17 7M7 17l-1.5 1.5" />
    </svg>
  );
}

function MoonGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className="w-5 h-5 md:w-4 md:h-4 shrink-0"
      aria-hidden="true"
    >
      <path d="M20.354 14.354A8.5 8.5 0 0 1 9.646 3.646a.55.55 0 0 0-.695-.695A9.25 9.25 0 1 0 21.05 15.05a.55.55 0 0 0-.695-.695Z" />
    </svg>
  );
}

export function ThemeSwitcher() {
  const { mode, setMode, initTheme } = useThemeStore();
  const { t } = useLanguageStore();
  const activeTransition = useRef<ViewTransition | null>(null);

  useEffect(() => {
    initTheme();
  }, [initTheme]);

  // Grow the new theme from the clicked toggle; fall back to a single-frame swap when unsupported.
  const handleToggle = (triggerEl: HTMLElement) => {
    const nextMode: ThemeMode = mode === 'dark' ? 'light' : 'dark';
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

  const isDark = mode === 'dark';
  const actionTitle = isDark ? t.theme.lightTitle : t.theme.darkTitle;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label={t.theme.selectorAria}
      title={actionTitle}
      onClick={(e) => handleToggle(e.currentTarget)}
      className="tf-theme-toggle"
    >
      <span aria-hidden="true" className="tf-theme-toggle-thumb" />
      <span aria-hidden="true" className="tf-theme-toggle-icon tf-theme-toggle-sun">
        <SunGlyph />
      </span>
      <span aria-hidden="true" className="tf-theme-toggle-icon tf-theme-toggle-moon">
        <MoonGlyph />
      </span>
    </button>
  );
}
