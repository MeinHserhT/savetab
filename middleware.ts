import { NextRequest, NextResponse } from 'next/server';
import firebaseConfig from './firebase-applet-config.json';
import {
  buildContentSecurityPolicy,
  generateCspNonce,
  resolveSafeAuthDomain,
} from './lib/csp';

const authDomain = resolveSafeAuthDomain(
  process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  firebaseConfig.authDomain
);

export function middleware(request: NextRequest) {
  const nonce = generateCspNonce();
  const cspHeader = buildContentSecurityPolicy({
    nonce,
    isDev: process.env.NODE_ENV === 'development',
    authDomain,
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  // Next.js App Router reads the nonce from the incoming Content-Security-Policy header
  // to stamp `nonce` automatically onto framework hydration and RSC payload scripts.
  requestHeaders.set('Content-Security-Policy', cspHeader);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
  response.headers.set('Content-Security-Policy', cspHeader);
  return response;
}

export const config = {
  matcher: [
    {
      source:
        '/((?!api|_next/static|_next/image|assets|favicon\\.ico|sw\\.js|robots\\.txt|sitemap\\.xml|manifest\\.webmanifest|\\.well-known).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
