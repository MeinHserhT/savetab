'use client';

import { useEffect } from 'react';

function collectActiveStaticAssets(): string[] {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return [];
  }
  const urls = new Set<string>();
  const origin = window.location.origin;

  const maybeAdd = (raw: string | null) => {
    if (!raw) return;
    try {
      const parsed = new URL(raw, origin);
      if (parsed.origin === origin && parsed.pathname.startsWith('/_next/static/')) {
        urls.add(parsed.href);
      }
    } catch {
      // Ignore malformed URLs
    }
  };

  document.querySelectorAll('script[src]').forEach((el) => {
    maybeAdd(el.getAttribute('src'));
  });
  document
    .querySelectorAll('link[rel="stylesheet"][href], link[rel="preload"][href]')
    .forEach((el) => {
      maybeAdd(el.getAttribute('href'));
    });

  return Array.from(urls);
}

export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (
      process.env.NODE_ENV !== 'production' ||
      typeof window === 'undefined' ||
      !('serviceWorker' in navigator)
    ) {
      return;
    }

    let cancelled = false;
    let idleHandle: number | null = null;
    let timeoutHandle: number | null = null;

    const warmActiveChunks = () => {
      if (cancelled) return;
      const urls = collectActiveStaticAssets();
      if (urls.length === 0) return;
      navigator.serviceWorker.ready
        .then((registration) => {
          if (cancelled) return;
          const target =
            navigator.serviceWorker.controller ?? registration.active;
          target?.postMessage({ type: 'WARM_CACHE', urls });
        })
        .catch(() => {
          // Ignore postMessage failures in restricted contexts.
        });
    };

    const register = () => {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then(() => {
          if (cancelled) return;
          const win = window as Window & {
            requestIdleCallback?: (
              cb: () => void,
              opts?: { timeout: number }
            ) => number;
          };
          if (typeof win.requestIdleCallback === 'function') {
            idleHandle = win.requestIdleCallback(warmActiveChunks, {
              timeout: 4000,
            });
          } else {
            timeoutHandle = window.setTimeout(warmActiveChunks, 1200);
          }
        })
        .catch(() => {
          // Ignore registration errors in restricted/private browsing contexts.
        });
    };

    if (document.readyState === 'complete') {
      register();
    } else {
      window.addEventListener('load', register, { once: true });
    }

    return () => {
      cancelled = true;
      window.removeEventListener('load', register);
      const win = window as Window & {
        cancelIdleCallback?: (handle: number) => void;
      };
      if (idleHandle !== null && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleHandle);
      }
      if (timeoutHandle !== null) {
        window.clearTimeout(timeoutHandle);
      }
    };
  }, []);

  return null;
}
