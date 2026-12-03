import type {NextConfig} from 'next';
import {PHASE_DEVELOPMENT_SERVER} from 'next/constants';
import firebaseConfig from './firebase-applet-config.json';

const rawAuthDomain =
  process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() || firebaseConfig.authDomain;
const safeAuthDomain = /^[a-zA-Z0-9.-]+$/.test(rawAuthDomain)
  ? rawAuthDomain
  : firebaseConfig.authDomain;
const FIREBASE_AUTH_ORIGIN = `https://${safeAuthDomain}`;

/**
 * Static Content-Security-Policy for TabFlow.
 *
 * Next.js App Router emits per-page inline RSC payload scripts (`self.__next_f.push(...)`),
 * so a static header uses `'unsafe-inline'` in `script-src` and must NOT add `'sha256-...'`
 * hashes (CSP2+ browsers ignore `'unsafe-inline'` whenever a hash is present, which would
 * break Next hydration). Moving off `'unsafe-inline'` requires per-request nonces in middleware.
 */
function buildContentSecurityPolicy(isDevServer: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDevServer ? " 'unsafe-eval'" : ''} https://apis.google.com`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' https://*.googleapis.com https://apis.google.com https://*.firebaseapp.com ${FIREBASE_AUTH_ORIGIN}${isDevServer ? ' ws: wss:' : ''}`,
    `frame-src https://*.firebaseapp.com ${FIREBASE_AUTH_ORIGIN} https://accounts.google.com https://apis.google.com`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export default function nextConfig(phase: string): NextConfig {
  const isDevServer = phase === PHASE_DEVELOPMENT_SERVER;

  return {
    distDir: isDevServer ? '.next-dev' : '.next',
    poweredByHeader: false,
    reactStrictMode: true,
    eslint: {
      ignoreDuringBuilds: true,
    },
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
      ];
    },
    // Allow access to remote image placeholder and generate exact compact sizes for logos/icons.
    images: {
      formats: ['image/avif', 'image/webp'],
      imageSizes: [16, 20, 24, 28, 32, 48, 64],
      deviceSizes: [320, 420, 640, 768, 1024, 1280],
      remotePatterns: [
        {
          protocol: 'https',
          hostname: 'picsum.photos',
          port: '',
          pathname: '/**', // This allows any path under the hostname
        },
      ],
    },
    output: 'standalone',
    transpilePackages: ['motion'],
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
