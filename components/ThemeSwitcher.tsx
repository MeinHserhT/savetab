'use client';

import React, { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { ThemeMode } from '@/lib/types';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';

const REVEAL_MS = 220;
const REVEAL_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const ICON_PARTS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

export function ThemeSwitcher() {
  const { mode, setMode, initTheme } = useThemeStore();
  const { t } = useLanguageStore();
  const activeTransition = useRef<ViewTransition | null>(null);

  useEffect(() => {
    initTheme();
  }, [initTheme]);

  // Grow the new theme from the clicked toggle; fall back to a single-frame swap when unsupported or reduced motion is preferred.
  const handleToggle = (triggerEl: HTMLElement) => {
    const nextMode: ThemeMode = mode === 'dark' ? 'light' : 'dark';
    const root = document.documentElement;
    const reduceMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;
    if (reduceMotion || typeof document.startViewTransition !== 'function') {
      activeTransition.current = null;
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

    const { left, top, width, height } = triggerEl.getBoundingClientRect();
    const x = left + width / 2;
    const y = top + height / 2;
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    root.dataset.themeSwitching = 'reveal';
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
      className="tf-theme-toggle ui-ease"
    >
      <span aria-hidden="true" className="tf-theme-toggle-icon ui-ease">
        {ICON_PARTS.map((part) => (
          <span key={part} className="tf-theme-toggle-icon-part ui-ease" />
        ))}
      </span>
    </button>
  );
}
