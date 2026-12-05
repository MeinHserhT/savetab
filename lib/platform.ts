'use client';

import { useEffect, useState } from 'react';

interface NavigatorWithUAData extends Navigator {
  userAgentData?: {
    platform?: string;
  };
}

/**
 * SSR-safe check for Apple platforms (macOS, iOS, iPadOS).
 * Always returns `false` on the server.
 */
export function detectIsMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as NavigatorWithUAData;
  const platform =
    nav.userAgentData?.platform || nav.platform || nav.userAgent || '';
  return /mac|iphone|ipad|ipod/i.test(platform) || /^ios$/i.test(platform);
}

/**
 * Hydration-safe hook that starts as `false` on SSR and the first client render,
 * then resolves the real platform in `useEffect`.
 */
export function useIsMacPlatform(): boolean {
  const [isMac, setIsMac] = useState(false);

  useEffect(() => {
    setIsMac(detectIsMacPlatform());
  }, []);

  return isMac;
}

export function getModKey(isMac: boolean): string {
  return isMac ? '⌘' : 'Ctrl';
}

export function getBookmarkManagerShortcut(isMac: boolean): string {
  return isMac ? '⌘+Option+B' : 'Ctrl+Shift+O';
}

/**
 * Replaces canonical shortcut tokens `{mod}` and `{bookmarkManager}` in copy
 * strings with platform-appropriate key labels.
 */
export function formatShortcutCopy(text: string, isMac: boolean): string {
  const mod = getModKey(isMac);
  const bookmarkManager = getBookmarkManagerShortcut(isMac);
  return text
    .replace(/\{bookmarkManager\}/g, bookmarkManager)
    .replace(/\{mod\}/g, mod);
}
