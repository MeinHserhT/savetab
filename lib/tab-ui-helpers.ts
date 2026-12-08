import type { TabGroupColor } from './types';

export function isGoogleFaviconProxyUrl(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.toLowerCase().includes('google.com/s2/favicons')
  );
}

const CHROME_COLOR_MAP: Record<string, TabGroupColor> = {
  grey: 'zinc',
  gray: 'zinc',
  zinc: 'zinc',
  slate: 'slate',
  blue: 'blue',
  ocean: 'ocean',
  indigo: 'indigo',
  violet: 'violet',
  purple: 'purple',
  fuchsia: 'fuchsia',
  pink: 'pink',
  rose: 'rose',
  crimson: 'crimson',
  red: 'red',
  coral: 'coral',
  orange: 'orange',
  amber: 'amber',
  gold: 'gold',
  yellow: 'yellow',
  lime: 'lime',
  green: 'green',
  emerald: 'emerald',
  mint: 'mint',
  teal: 'teal',
  cyan: 'cyan',
  bronze: 'bronze',
};

export function mapChromeColorToTabGroupColor(
  chromeColor?: string | null
): TabGroupColor | undefined {
  if (typeof chromeColor !== 'string' || !chromeColor) return undefined;
  const key = chromeColor.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(CHROME_COLOR_MAP, key)
    ? CHROME_COLOR_MAP[key]
    : undefined;
}

// Alternates opposing/complementary colors across the color wheel so adjacent groups are maximally distinct
export const CONTRAST_COLOR_SEQUENCE: readonly TabGroupColor[] = [
  'blue',
  'orange',
  'emerald',
  'rose',
  'yellow',
  'violet',
  'cyan',
  'red',
  'lime',
  'fuchsia',
  'amber',
  'ocean',
  'mint',
  'crimson',
  'gold',
  'indigo',
  'coral',
  'teal',
  'purple',
  'green',
  'pink',
  'bronze',
  'slate',
  'zinc',
];

export function pickNextTabGroupColor(existingCount: number): TabGroupColor {
  return (
    CONTRAST_COLOR_SEQUENCE[
      Math.abs(existingCount) % CONTRAST_COLOR_SEQUENCE.length
    ] ?? 'blue'
  );
}

export function getPreferredScrollBehavior(): ScrollBehavior {
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return prefersReducedMotion ? 'auto' : 'smooth';
}

export function scrollContainerBy(
  el: HTMLElement | null,
  deltaX: number
): void {
  el?.scrollBy({ left: deltaX, behavior: getPreferredScrollBehavior() });
}

export function scrollToBoardColumn(
  folderId: string | null | undefined,
  cardId?: string | null
): void {
  if (typeof document === 'undefined' || !folderId) return;
  const behavior = getPreferredScrollBehavior();

  if (cardId) {
    const cardEl = document.getElementById(
      `tab-link-card-${cardId}`
    ) as HTMLElement | null;
    if (cardEl) {
      cardEl.scrollIntoView({
        behavior,
        block: 'center',
        inline: 'center',
      });
      cardEl.focus({ preventScroll: true });
      return;
    }
  }

  const colEl = document.getElementById(`tab-group-col-${folderId}`);
  colEl?.scrollIntoView({
    behavior,
    inline: 'center',
    block: 'nearest',
  });
}

export function resolveOriginFaviconUrl(
  url?: string | null,
  domain?: string | null
): string {
  const rawUrl = typeof url === 'string' ? url.trim() : '';
  if (rawUrl) {
    try {
      const parsed = new URL(
        /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(rawUrl)
          ? rawUrl
          : `https://${rawUrl}`
      );
      if (parsed.protocol === 'https:') {
        return `${parsed.origin}/favicon.ico`;
      }
      if (
        parsed.protocol === 'http:' &&
        parsed.hostname.includes('.') &&
        !parsed.port &&
        !/^\d+(?:\.\d+){3}$/.test(parsed.hostname)
      ) {
        return `https://${parsed.hostname}/favicon.ico`;
      }
    } catch {
      // Fall back to domain below.
    }
  }

  const rawDomain = typeof domain === 'string' ? domain.trim() : '';
  if (rawDomain) {
    const cleanHost = rawDomain
      .replace(/^https?:\/\//i, '')
      .split('/')[0]
      .trim();
    if (
      cleanHost &&
      cleanHost.includes('.') &&
      !/\s/.test(cleanHost) &&
      !/^\d+(?:\.\d+){3}(?::\d+)?$/.test(cleanHost)
    ) {
      return `https://${cleanHost}/favicon.ico`;
    }
  }

  return '';
}

export function buildGoogleFaviconUrl(
  domain?: string | null,
  url?: string | null,
  size = 64
): string {
  let host = typeof domain === 'string' ? domain.trim() : '';
  if (!host && typeof url === 'string' && url.trim()) {
    try {
      host = new URL(url.trim()).hostname;
    } catch {
      host = '';
    }
  }
  if (!host) return '';
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(
    host
  )}&sz=${size}`;
}

/**
 * Returns an ordered, deduplicated list of favicon URLs to try for a saved tab:
 * 1) Explicit non-proxy site favicon (if stored)
 * 2) Direct origin `/favicon.ico` (works for sites unindexed by Google's favicon cache)
 * 3) Google s2/favicons fallback (for sites whose icon lives at a non-root path)
 */
export function getFaviconCandidates(
  favicon?: string | null,
  domain?: string | null,
  url?: string | null
): string[] {
  const candidates: string[] = [];
  const pushUnique = (candidate: string) => {
    const trimmed = candidate.trim();
    if (trimmed && !candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };

  const trimmedFavicon = typeof favicon === 'string' ? favicon.trim() : '';
  const isStoredGoogleProxy = isGoogleFaviconProxyUrl(trimmedFavicon);

  if (trimmedFavicon && !isStoredGoogleProxy) {
    pushUnique(trimmedFavicon);
  }

  const originFavicon = resolveOriginFaviconUrl(url, domain);
  if (originFavicon) {
    pushUnique(originFavicon);
  }

  const googleFallback = buildGoogleFaviconUrl(domain, url, 64);
  if (googleFallback) {
    pushUnique(googleFallback);
  } else if (isStoredGoogleProxy) {
    pushUnique(trimmedFavicon.replace(/([?&]sz=)\d+/i, '$164'));
  }

  return candidates;
}
