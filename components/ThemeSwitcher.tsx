'use client';

import React, { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { Moon, Sun } from 'lucide-react';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';

const REVEAL_MS = 560;
const REVEAL_EASING = 'cubic-bezier(0.16, 1, 0.3, 1)';

export function ThemeSwitcher() {
  const { mode, toggleMode, initTheme } = useThemeStore();
  const { t } = useLanguageStore();
  const labelRef = useRef<HTMLLabelElement>(null);
  const activeTransition = useRef<ViewTransition | null>(null);

  useEffect(() => {
    initTheme();
  }, [initTheme]);

  const isDark = mode === 'dark';

  // The new theme grows as a circle out of the toggle. Browsers without View
  // Transitions swap all colors in one frame instead of per-element fades.
  const handleToggle = () => {
    const label = labelRef.current;
    const root = document.documentElement;
    if (!label || typeof document.startViewTransition !== 'function') {
      root.dataset.themeSwitching = 'instant';
      try {
        flushSync(toggleMode);
        // Commit the new colors while transitions are off, so unfreezing starts none.
        void getComputedStyle(document.body).color;
      } finally {
        requestAnimationFrame(() => {
          delete root.dataset.themeSwitching;
        });
      }
      return;
    }

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const { left, top, width, height } = label.getBoundingClientRect();
    const x = left + width / 2;
    const y = top + height / 2;
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    // Freeze per-element color transitions so the revealed area shows final colors.
    root.dataset.themeSwitching = reduceMotion ? 'fade' : 'reveal';
    const transition = document.startViewTransition(() => {
      flushSync(toggleMode);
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
    <div className="relative flex items-center">
      <input
        id="checkboxInput"
        type="checkbox"
        suppressHydrationWarning
        checked={isDark}
        onChange={handleToggle}
        aria-label={t.theme.selectorAria}
      />
      <label
        ref={labelRef}
        className="toggleSwitch"
        htmlFor="checkboxInput"
        title={isDark ? t.theme.lightTitle : t.theme.darkTitle}
      >
        <div className="icon icon--moon">
          <Moon width={18} height={18} strokeWidth={2} aria-hidden="true" />
        </div>

        <div className="icon icon--sun">
          <Sun width={18} height={18} strokeWidth={2} aria-hidden="true" />
        </div>
      </label>
    </div>
  );
}

