const URL_SCHEME_PREFIX_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
// `scheme:` not followed by a digit is an opaque URL (e.g. `mailto:`), not `host:port`.
const OPAQUE_SCHEME_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d)/;

const MAX_CLEANER_INPUT_LENGTH = 16_384;
const MAX_REDIRECT_UNWRAP_HOPS = 3;

const TRACKING_PARAM_PREFIXES = [
  'utm_',
  'hsa_',
  'mtm_',
  'pk_',
  'oly_',
  'vero_',
  '_ga_',
  'fb_action_',
] as const;

// Cross-site ad/analytics/share trackers safe to strip across all domains.
const GLOBAL_TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'gclsrc',
  'gbraid',
  'wbraid',
  'msclkid',
  'yclid',
  'ymclid',
  'ttclid',
  'twclid',
  'li_fat_id',
  'epik',
  'sccid',
  'srsltid',
  'rdt_cid',
  'irclickid',
  'wickedid',
  'ndclid',
  'sclid',
  'igshid',
  'igsh',
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  '_ga',
  '_gl',
  '_gac',
  '_fbp',
  'fbc',
  'mibextid',
  'ck_subscriber_id',
  'scid',
  's_cid',
  'ref_src',
  'ref_url',
  'spm',
  'scm',
  'rdid',
  'hrc',
  '__tn__',
  'c[0]',
  'fb_source',
  'fb_ref',
  '_openstat',
  'rb_clickid',
  'guccounter',
  'guce_referrer',
  'guce_referrer_sig',
  'share_id',
]);

const YOUTUBE_TRACKING_PARAMS = new Set([
  'si',
  'feature',
  'pp',
  'ab_channel',
]);

const SI_TRACKING_HOSTS = new Set([
  'spotify.com',
  'open.spotify.com',
  'instagram.com',
  'reddit.com',
]);

const X_TWITTER_TRACKING_PARAMS = new Set(['s', 't']);

const AMAZON_TRACKING_PARAMS = new Set([
  'tag',
  'ref_',
  'qid',
  'sr',
  'dib',
  'dib_tag',
  'sprefix',
  'crid',
]);

const TIKTOK_TRACKING_PARAMS = new Set([
  'is_from_webapp',
  'sender_device',
  'sender_web_id',
  '_r',
  '_t',
]);

const LINKEDIN_TRACKING_PARAMS = new Set(['trackingid', 'trk', 'lipi']);

const FACEBOOK_REDIRECT_HOSTS = new Set([
  'l.facebook.com',
  'lm.facebook.com',
  'm.facebook.com',
  'www.facebook.com',
  'facebook.com',
  'l.messenger.com',
  'l.instagram.com',
  'l.threads.net',
]);

export interface CleanUrlResult {
  url: string;
  originalUrl: string;
  changed: boolean;
  unwrappedFrom: string[];
  removedParams: string[];
}

function normalizeHost(hostname: string | undefined): string {
  return (hostname || '').trim().toLowerCase().replace(/^www\./, '');
}

function hostMatches(host: string, base: string): boolean {
  return host === base || host.endsWith(`.${base}`);
}

function isFacebookHost(host: string): boolean {
  return (
    hostMatches(host, 'facebook.com') ||
    hostMatches(host, 'fb.com') ||
    hostMatches(host, 'fb.watch')
  );
}

function isYouTubeHost(host: string): boolean {
  return (
    hostMatches(host, 'youtube.com') ||
    host === 'youtu.be' ||
    hostMatches(host, 'youtube-nocookie.com')
  );
}

function isGoogleDomainHost(host: string): boolean {
  return /^(?:[a-z0-9-]+\.)*google\.[a-z]{2,}(?:\.[a-z]{2,})?$/.test(host);
}

function isAmazonDomainHost(host: string): boolean {
  return /^(?:[a-z0-9-]+\.)*amazon\.[a-z]{2,}(?:\.[a-z]{2,})?$/.test(host);
}

function countChar(value: string, target: string): number {
  let count = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === target) count += 1;
  }
  return count;
}

/**
 * Strips trailing sentence punctuation and unbalanced closing delimiters while
 * keeping balanced brackets/parens (such as Wikipedia parens or `c[0]=...`).
 */
export function stripTrailingUrlPunctuation(raw: string): string {
  let value = raw.trim();
  while (value.length > 0) {
    const last = value[value.length - 1];
    if (
      last === '.' ||
      last === ',' ||
      last === ';' ||
      last === ':' ||
      last === '!' ||
      last === '?' ||
      last === '"' ||
      last === "'" ||
      last === '>' ||
      last === '`'
    ) {
      // Keep trailing `...` intact so truncated-URL detection can still identify it.
      if (last === '.' && value.endsWith('..')) {
        break;
      }
      value = value.slice(0, -1);
      continue;
    }
    if (last === ')' && countChar(value, '(') < countChar(value, ')')) {
      value = value.slice(0, -1);
      continue;
    }
    if (last === ']' && countChar(value, '[') < countChar(value, ']')) {
      value = value.slice(0, -1);
      continue;
    }
    if (last === '}' && countChar(value, '{') < countChar(value, '}')) {
      value = value.slice(0, -1);
      continue;
    }
    break;
  }
  return value;
}

/**
 * Detects ellipsis-truncated display URLs (e.g. `https://github.com/anthro.../repo`)
 * while preserving valid compare/range paths like `/compare/v1.0...v2.0`.
 */
export function isLikelyTruncatedUrl(rawUrl: string): boolean {
  const cleaned = rawUrl
    .trim()
    .replace(/^[<("'\[]+/, '')
    .replace(/[>"'\]]+$/, '');
  if (!cleaned) return false;
  if (cleaned.includes('\u2026')) {
    return true;
  }
  if (cleaned.endsWith('...')) {
    return true;
  }

  let parsed: URL;
  try {
    const hasScheme = URL_SCHEME_PREFIX_REGEX.test(cleaned);
    parsed = new URL(hasScheme ? cleaned : `https://${cleaned}`);
  } catch {
    return cleaned.includes('.../') || cleaned.includes('/...');
  }

  if (parsed.hostname.includes('..')) {
    return true;
  }
  const pathAndQuery = `${parsed.pathname}${parsed.search}`;
  if (
    pathAndQuery.includes('.../') ||
    pathAndQuery.includes('/...') ||
    pathAndQuery.endsWith('...')
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true when anchor or Markdown link text is itself a URL or domain/path
 * (including ellipsis-truncated URLs) and should never be saved as a card title.
 */
export function isUrlLikeLabel(label: string): boolean {
  const trimmed = (label || '').trim();
  if (!trimmed) return false;
  if (/^https?:\/\//i.test(trimmed) || /^www\./i.test(trimmed)) {
    return true;
  }
  if (/\s/.test(trimmed)) {
    return false;
  }
  if (trimmed.includes('.../') || trimmed.includes('\u2026')) {
    return /[./]/.test(trimmed);
  }
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/?#].*)?$/i.test(trimmed);
}

/**
 * Domain-aware check for query parameters that carry tracking/analytics tokens
 * rather than content identity.
 */
export function isTrackingQueryParam(key: string, hostname?: string): boolean {
  const lowerKey = key.trim().toLowerCase();
  if (!lowerKey) return false;

  for (const prefix of TRACKING_PARAM_PREFIXES) {
    if (lowerKey.startsWith(prefix)) {
      return true;
    }
  }
  if (GLOBAL_TRACKING_PARAMS.has(lowerKey)) {
    return true;
  }

  const host = normalizeHost(hostname);

  // `fbid` is a real photo/post ID on Facebook, but used as a tracking token elsewhere.
  if (lowerKey === 'fbid') {
    return !isFacebookHost(host);
  }

  if (!host) return false;

  if (isYouTubeHost(host)) {
    return YOUTUBE_TRACKING_PARAMS.has(lowerKey);
  }

  if (
    lowerKey === 'si' &&
    (isGoogleDomainHost(host) ||
      Array.from(SI_TRACKING_HOSTS).some((base) => hostMatches(host, base)))
  ) {
    return true;
  }

  if (hostMatches(host, 'x.com') || hostMatches(host, 'twitter.com')) {
    return X_TWITTER_TRACKING_PARAMS.has(lowerKey);
  }

  if (isAmazonDomainHost(host)) {
    return (
      AMAZON_TRACKING_PARAMS.has(lowerKey) ||
      lowerKey.startsWith('pd_rd_') ||
      lowerKey.startsWith('pf_rd_')
    );
  }

  if (hostMatches(host, 'tiktok.com')) {
    return TIKTOK_TRACKING_PARAMS.has(lowerKey);
  }

  if (hostMatches(host, 'linkedin.com')) {
    return LINKEDIN_TRACKING_PARAMS.has(lowerKey);
  }

  return false;
}

function extractRedirectTargetParam(parsed: URL): string | null {
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();

  if (FACEBOOK_REDIRECT_HOSTS.has(host) && path === '/l.php') {
    return parsed.searchParams.get('u');
  }

  if (isGoogleDomainHost(normalizeHost(host)) && path === '/url') {
    return parsed.searchParams.get('q') ?? parsed.searchParams.get('url');
  }

  if (
    (host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com') &&
    path === '/redirect'
  ) {
    return parsed.searchParams.get('q');
  }

  if (host.endsWith('.safelinks.protection.outlook.com')) {
    return parsed.searchParams.get('url');
  }

  if (host === 'out.reddit.com') {
    return parsed.searchParams.get('url');
  }

  if (host === 'slack-redir.net' && path === '/link') {
    return parsed.searchParams.get('url');
  }

  if (
    (host === 'linkedin.com' || host === 'www.linkedin.com') &&
    (path === '/redir/redirect' || path === '/safety/go')
  ) {
    return parsed.searchParams.get('url');
  }

  if ((host === 'vk.com' || host === 'm.vk.com') && path === '/away.php') {
    return parsed.searchParams.get('to');
  }

  if (host === 'disq.us' && path === '/url') {
    return parsed.searchParams.get('url');
  }

  return null;
}

function parseSafeRedirectTarget(rawTarget: string): URL | null {
  const trimmed = rawTarget.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const next = new URL(trimmed);
    if (next.protocol !== 'http:' && next.protocol !== 'https:') return null;
    if (!next.hostname) return null;
    return next;
  } catch {
    return null;
  }
}

/**
 * Iteratively unwraps known outbound redirect wrappers (Facebook `l.php`, Google `/url`,
 * YouTube `/redirect`, Outlook SafeLinks, Reddit, Slack, LinkedIn, VK, Disqus) up to 3 hops.
 */
export function unwrapRedirectUrl(initialUrl: URL): {
  url: URL;
  unwrappedFrom: string[];
} {
  let current = initialUrl;
  const unwrappedFrom: string[] = [];

  for (let hop = 0; hop < MAX_REDIRECT_UNWRAP_HOPS; hop++) {
    const rawTarget = extractRedirectTargetParam(current);
    if (!rawTarget) break;
    const next = parseSafeRedirectTarget(rawTarget);
    if (!next || next.toString() === current.toString()) break;
    unwrappedFrom.push(current.hostname.toLowerCase());
    current = next;
  }

  return { url: current, unwrappedFrom };
}

/**
 * Unwraps redirect wrappers and removes domain-aware tracking query parameters
 * from an `http(s)` URL while preserving functional parameters and hash fragments.
 */
export function cleanTrackingUrl(rawInput: string): CleanUrlResult {
  const trimmed = (rawInput || '').trim();
  if (
    !trimmed ||
    trimmed.length > MAX_CLEANER_INPUT_LENGTH ||
    /\s/.test(trimmed)
  ) {
    return {
      url: trimmed,
      originalUrl: trimmed,
      changed: false,
      unwrappedFrom: [],
      removedParams: [],
    };
  }

  const hasScheme = URL_SCHEME_PREFIX_REGEX.test(trimmed);
  if (!hasScheme && OPAQUE_SCHEME_REGEX.test(trimmed)) {
    return {
      url: trimmed,
      originalUrl: trimmed,
      changed: false,
      unwrappedFrom: [],
      removedParams: [],
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(hasScheme ? trimmed : `https://${trimmed}`);
  } catch {
    return {
      url: trimmed,
      originalUrl: trimmed,
      changed: false,
      unwrappedFrom: [],
      removedParams: [],
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      url: trimmed,
      originalUrl: trimmed,
      changed: false,
      unwrappedFrom: [],
      removedParams: [],
    };
  }

  const originalNormalized = parsed.toString();
  const { url: unwrapped, unwrappedFrom } = unwrapRedirectUrl(parsed);

  const keysToDelete: string[] = [];
  const removedParams: string[] = [];
  const seenRemoved = new Set<string>();

  unwrapped.searchParams.forEach((_value, key) => {
    if (isTrackingQueryParam(key, unwrapped.hostname)) {
      keysToDelete.push(key);
      const lower = key.toLowerCase();
      if (!seenRemoved.has(lower)) {
        seenRemoved.add(lower);
        removedParams.push(key);
      }
    }
  });

  if (unwrappedFrom.length === 0 && keysToDelete.length === 0) {
    return {
      url: originalNormalized,
      originalUrl: originalNormalized,
      changed: false,
      unwrappedFrom: [],
      removedParams: [],
    };
  }

  const cleaned = new URL(unwrapped.toString());
  for (const key of keysToDelete) {
    cleaned.searchParams.delete(key);
  }
  const finalUrl = cleaned.toString();

  return {
    url: finalUrl,
    originalUrl: originalNormalized,
    changed: finalUrl !== originalNormalized,
    unwrappedFrom,
    removedParams,
  };
}
