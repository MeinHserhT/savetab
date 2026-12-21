export const THEME_COLOR_ATTR = 'data-tf-theme-color';

const THEME_COLOR_SELECTOR = `meta[name="theme-color"][${THEME_COLOR_ATTR}="true"]`;

let pendingInstantThemeFrame: number | null = null;

/**
 * Updates or appends TabFlow's dedicated theme-color meta tag without mutating or
 * removing any other meta nodes (preserving React 19 HostHoistable head elements).
 */
export function syncThemeColorMeta(doc: Document, color: string): void {
  const existing = doc.querySelector(THEME_COLOR_SELECTOR);
  if (existing) {
    existing.setAttribute('content', color);
    return;
  }
  if (!doc.head) return;

  const meta = doc.createElement('meta');
  meta.setAttribute('name', 'theme-color');
  meta.setAttribute(THEME_COLOR_ATTR, 'true');
  meta.setAttribute('content', color);
  doc.head.appendChild(meta);
}

/**
 * Freezes CSS color transitions for one frame during immediate theme toggles so all
 * surfaces snap together instead of fading asynchronously.
 */
export function switchThemeInstant(apply: () => void): void {
  if (typeof document === 'undefined') {
    apply();
    return;
  }

  const root = document.documentElement;
  if (
    pendingInstantThemeFrame !== null &&
    typeof cancelAnimationFrame === 'function'
  ) {
    cancelAnimationFrame(pendingInstantThemeFrame);
    pendingInstantThemeFrame = null;
  }

  root.dataset.themeSwitching = 'instant';
  try {
    apply();
    if (typeof window !== 'undefined' && document.body) {
      // Force style flush while transitions are frozen so unfreezing triggers no staggered fades.
      void window.getComputedStyle(document.body).color;
    }
  } finally {
    const clearFlag = () => {
      pendingInstantThemeFrame = null;
      if (root.dataset.themeSwitching === 'instant') {
        delete root.dataset.themeSwitching;
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      pendingInstantThemeFrame = requestAnimationFrame(clearFlag);
    } else {
      clearFlag();
    }
  }
}
