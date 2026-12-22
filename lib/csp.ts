const DEFAULT_FIREBASE_AUTH_DOMAIN = 'cotuong-d864b.firebaseapp.com';

const RECAPTCHA_ORIGINS =
  'https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://recaptcha.google.com/recaptcha/';

const SAFE_AUTH_DOMAIN_PATTERN = /^[a-zA-Z0-9.-]+$/;
const SAFE_NONCE_PATTERN = /^[A-Za-z0-9+/=-]{16,128}$/;

export function resolveSafeAuthDomain(
  rawAuthDomain: string | undefined,
  fallback = DEFAULT_FIREBASE_AUTH_DOMAIN
): string {
  const trimmed = rawAuthDomain?.trim();
  if (trimmed && SAFE_AUTH_DOMAIN_PATTERN.test(trimmed)) {
    return trimmed;
  }
  return SAFE_AUTH_DOMAIN_PATTERN.test(fallback)
    ? fallback
    : DEFAULT_FIREBASE_AUTH_DOMAIN;
}

/**
 * Generates a 128-bit cryptographic nonce encoded as Base64 for per-request CSP.
 * Uses Web Crypto so it works identically in Edge Middleware, Node.js, and tests.
 */
export function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export interface BuildCspOptions {
  nonce: string;
  isDev?: boolean;
  authDomain?: string;
}

/**
 * Builds TabFlow's strict nonce-based Content-Security-Policy.
 *
 * Uses `'nonce-...' 'strict-dynamic'` in `script-src` (no `'unsafe-inline'` or host allowlists),
 * explicit `worker-src 'self'` for `/sw.js`, `object-src 'none'`, `base-uri 'none'`, and
 * `frame-ancestors 'none'`.
 */
export function buildContentSecurityPolicy({
  nonce,
  isDev = false,
  authDomain,
}: BuildCspOptions): string {
  if (!SAFE_NONCE_PATTERN.test(nonce)) {
    throw new Error('Invalid CSP nonce format.');
  }

  const safeAuthDomain = resolveSafeAuthDomain(authDomain);
  const firebaseAuthOrigin = `https://${safeAuthDomain}`;

  const directives = [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    "font-src 'self' data:",
    "worker-src 'self'",
    `connect-src 'self' https://*.googleapis.com https://apis.google.com https://*.firebaseapp.com ${firebaseAuthOrigin} ${RECAPTCHA_ORIGINS}${isDev ? ' ws: wss:' : ''}`,
    `frame-src https://*.firebaseapp.com ${firebaseAuthOrigin} https://accounts.google.com https://apis.google.com ${RECAPTCHA_ORIGINS}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];

  if (!isDev) {
    directives.push('upgrade-insecure-requests');
  }

  return directives.join('; ');
}

/** Strict static CSP for JSON API routes that never render executable HTML. */
export const API_CONTENT_SECURITY_POLICY =
  "default-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
