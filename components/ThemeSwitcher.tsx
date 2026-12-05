'use client';

import React, { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { ThemeMode } from '@/lib/types';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';

const FALLBACK_REVEAL_MS = 240;
const FALLBACK_REVEAL_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const ICON_PARTS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

function parseCssDurationMs(raw: string, fallback: number): number {
  const value = raw.trim();
  if (!value) return fallback;
  if (value.endsWith('ms')) {
    const ms = Number.parseFloat(value.slice(0, -2));
    return Number.isFinite(ms) && ms > 0 ? ms : fallback;
  }
  if (value.endsWith('s')) {
    const sec = Number.parseFloat(value.slice(0, -1));
    return Number.isFinite(sec) && sec > 0 ? sec * 1000 : fallback;
  }
  const num = Number.parseFloat(value);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

function readRevealTiming(root: HTMLElement): {
  duration: number;
  easing: string;
} {
  const styles = getComputedStyle(root);
  const duration = parseCssDurationMs(
    styles.getPropertyValue('--dur-base'),
    FALLBACK_REVEAL_MS
  );
  const rawEaseOut = styles.getPropertyValue('--ease-out').trim();
  const rawEaseOutSmooth = styles.getPropertyValue('--ease-out-smooth').trim();
  const easing =
    rawEaseOut && !rawEaseOut.includes('var(')
      ? rawEaseOut
      : rawEaseOutSmooth && !rawEaseOutSmooth.includes('var(')
      ? rawEaseOutSmooth
      : FALLBACK_REVEAL_EASING;
  return { duration, easing };
}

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
    const { duration, easing } = readRevealTiming(root);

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
            duration,
            easing,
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
