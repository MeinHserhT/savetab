import type {NextConfig} from 'next';
import {PHASE_DEVELOPMENT_SERVER} from 'next/constants';
import firebaseConfig from './firebase-applet-config.json';

const rawAuthDomain =
  process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() || firebaseConfig.authDomain;
const safeAuthDomain = /^[a-zA-Z0-9.-]+$/.test(rawAuthDomain)
  ? rawAuthDomain
  : firebaseConfig.authDomain;
const FIREBASE_AUTH_ORIGIN = `https://${safeAuthDomain}`;

const RECAPTCHA_ORIGINS =
  'https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://recaptcha.google.com/recaptcha/';

/**
 * Static Content-Security-Policy for TabFlow.
 *
 * Next.js App Router emits per-page inline RSC payload scripts (`self.__next_f.push(...)`),
 * so a static header uses `'unsafe-inline'` in `script-src` and must NOT add `'sha256-...'`
 * hashes (CSP2+ browsers ignore `'unsafe-inline'` whenever a hash is present, which would
 * break Next hydration). Moving off `'unsafe-inline'` requires per-request nonces in middleware.
 */
function buildContentSecurityPolicy(isDevServer: boolean): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDevServer ? " 'unsafe-eval'" : ''} https://apis.google.com ${RECAPTCHA_ORIGINS}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' https://*.googleapis.com https://apis.google.com https://*.firebaseapp.com ${FIREBASE_AUTH_ORIGIN} ${RECAPTCHA_ORIGINS}${isDevServer ? ' ws: wss:' : ''}`,
    `frame-src https://*.firebaseapp.com ${FIREBASE_AUTH_ORIGIN} https://accounts.google.com https://apis.google.com ${RECAPTCHA_ORIGINS}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (!isDevServer) {
    directives.push('upgrade-insecure-requests');
  }
  return directives.join('; ');
}

export default function nextConfig(phase: string): NextConfig {
  const isDevServer = phase === PHASE_DEVELOPMENT_SERVER;

  return {
    distDir: isDevServer ? '.next-dev' : '.next',
    poweredByHeader: false,
    reactStrictMode: true,
    typescript: {
      ignoreBuildErrors: false,
    },
    async headers() {
      return [
        {
          source: '/:path*',
          headers: [
            {
              key: 'Content-Security-Policy',
              value: buildContentSecurityPolicy(isDevServer),
            },
            ...(isDevServer
              ? []
              : [
                  {
                    key: 'Strict-Transport-Security',
                    value: 'max-age=63072000; includeSubDomains; preload',
                  },
                ]),
            {
              key: 'Cross-Origin-Opener-Policy',
              value: 'same-origin-allow-popups',
            },
            {
              key: 'X-Frame-Options',
              value: 'DENY',
            },
            {
              key: 'X-Content-Type-Options',
              value: 'nosniff',
            },
            {
              key: 'Referrer-Policy',
              value: 'strict-origin-when-cross-origin',
            },
            {
              key: 'Permissions-Policy',
              value: 'camera=(), microphone=(), geolocation=()',
            },
          ],
        },
        {
          source: '/assets/:path*',
          headers: [
            {
              key: 'Cache-Control',
              value: 'public, max-age=86400, stale-while-revalidate=604800',
            },
          ],
        },
        {
          source: '/sw.js',
          headers: [
            {
              key: 'Cache-Control',
              value: 'no-cache, no-store, must-revalidate',
            },
            {
              key: 'Service-Worker-Allowed',
              value: '/',
            },
          ],
        },
        {
          source: '/favicon.ico',
          headers: [
            {
              key: 'Cache-Control',
              value: 'public, max-age=86400, stale-while-revalidate=604800',
            },
          ],
        },
      ];
    },
    images: {
      formats: ['image/avif', 'image/webp'],
      imageSizes: [16, 20, 24, 28, 32, 48, 64],
      deviceSizes: [320, 420, 640, 768, 1024, 1280],
    },
    output: 'standalone',
    webpack: (config, {dev}) => {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      if (dev && process.env.DISABLE_HMR === 'true') {
        config.watchOptions = {
          ignored: /.*/,
        };
      }
      return config;
    },
  };
}
