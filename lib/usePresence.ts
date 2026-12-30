'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

export interface AnimatedPresenceState {
  shouldRender: boolean;
  isClosing: boolean;
  dataState: 'open' | 'closing';
  handleAnimationEnd: (e: React.AnimationEvent) => void;
}

/**
 * Keeps overlays/popovers mounted long enough to play their CSS exit animation,
 * then unmounts cleanly on `onAnimationEnd` (for `e.target === e.currentTarget`)
 * or after a safety timeout (`exitMs + 50ms`).
 */
export function useAnimatedPresence(
  isOpen: boolean,
  exitMs = 150
): AnimatedPresenceState {
  const [mounted, setMounted] = useState(isOpen);
  const timerRef = useRef<number | null>(null);

  const clearExitTimer = useCallback(() => {
    if (timerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    clearExitTimer();

    if (isOpen) {
      if (!mounted) {
        setMounted(true);
      }
      return;
    }

    if (!mounted) {
      return;
    }

    if (exitMs <= 0) {
      setMounted(false);
      return;
    }

    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setMounted(false);
    }, exitMs + 50);

    return clearExitTimer;
  }, [isOpen, mounted, exitMs, clearExitTimer]);

  const handleAnimationEnd = useCallback(
    (e: React.AnimationEvent) => {
      if (isOpen) return;
      if (e.target !== e.currentTarget) return;
      clearExitTimer();
      setMounted(false);
    },
    [isOpen, clearExitTimer]
  );

  const shouldRender = isOpen || mounted;
  const isClosing = !isOpen && mounted;

  return {
    shouldRender,
    isClosing,
    dataState: isClosing ? 'closing' : 'open',
    handleAnimationEnd,
  };
}
