import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import localFont from 'next/font/local';
import { ServiceWorkerRegistrar } from '@/components/ServiceWorkerRegistrar';
import {
  GOOGLE_SITE_VERIFICATION,
  OG_IMAGE_PATH,
  OPERATOR_NAME,
  REPO_URL,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_TITLE,
  SITE_URL,
} from '@/lib/site-config';
import './globals.css';

const hankenGrotesk = localFont({
  src: './fonts/hanken-grotesk-var.woff2',
  weight: '100 900',
  style: 'normal',
  variable: '--font-ui-sans',
  display: 'swap',
  fallback: [
    'system-ui',
    '-apple-system',
    'BlinkMacSystemFont',
    'Segoe UI',
    'sans-serif',
  ],
  adjustFontFallback: 'Arial',
});

const newsreader = localFont({
  src: './fonts/newsreader-var.woff2',
  weight: '200 800',
  style: 'normal',
  variable: '--font-ui-serif',
  display: 'swap',
  // Used only for dialog and legal headings; keep preload budget for body sans and masthead wordmark.
  preload: false,
  fallback: ['Georgia', 'Times New Roman', 'serif'],
  adjustFontFallback: 'Times New Roman',
});

const gloockWordmark = localFont({
  src: './fonts/gloock-wordmark.woff2',
  weight: '400',
  style: 'normal',
  variable: '--font-wordmark-serif',
  display: 'swap',
  // 3.3 KB glyph subset for the above-the-fold masthead wordmark ("Tab").
  preload: true,
  fallback: ['Georgia', 'Times New Roman', 'serif'],
  adjustFontFallback: false,
});

const windsongWordmark = localFont({
  src: './fonts/windsong-wordmark.woff2',
  weight: '500',
  style: 'normal',
  variable: '--font-wordmark-script',
  display: 'swap',
  // 6.1 KB glyph subset for the above-the-fold masthead wordmark ("flow").
  preload: true,
  fallback: ['Georgia', 'cursive', 'serif'],
  adjustFontFallback: false,
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  category: 'productivity',
  keywords: [
    'TabFlow',
    'quản lý tab trình duyệt',
    'lưu tab Kanban',
    'Chrome bookmarks',
    'tab manager',
    'bookmark organizer',
    'visual tab workspace',
  ],
  alternates: {
    canonical: '/',
  },
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    url: '/',
    siteName: SITE_NAME,
    locale: 'vi_VN',
    alternateLocale: ['en_US'],
    type: 'website',
    images: [
      {
        url: OG_IMAGE_PATH,
        width: 1200,
        height: 630,
        alt: SITE_TITLE,
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [
      {
        url: OG_IMAGE_PATH,
        width: 1200,
        height: 630,
        alt: SITE_TITLE,
      },
    ],
  },
  verification: {
    google: GOOGLE_SITE_VERIFICATION,
  },
};

const WEB_APP_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
      name: SITE_NAME,
      url: `${SITE_URL}/`,
      description: SITE_DESCRIPTION,
      inLanguage: ['vi', 'en'],
      publisher: {
        '@id': `${SITE_URL}/#operator`,
      },
    },
    {
      '@type': 'Person',
      '@id': `${SITE_URL}/#operator`,
      name: OPERATOR_NAME,
      url: REPO_URL,
      sameAs: [REPO_URL],
    },
    {
      '@type': 'WebApplication',
      '@id': `${SITE_URL}/#app`,
      name: SITE_NAME,
      url: `${SITE_URL}/`,
      description: SITE_DESCRIPTION,
      applicationCategory: 'ProductivityApplication',
      operatingSystem: 'Any',
      inLanguage: ['vi', 'en'],
      image: `${SITE_URL}${OG_IMAGE_PATH}`,
      isPartOf: {
        '@id': `${SITE_URL}/#website`,
      },
      publisher: {
        '@id': `${SITE_URL}/#operator`,
      },
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
    },
  ],
}).replace(/</g, '\\u003c');

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;

  return (
    <html
      lang="vi"
      suppressHydrationWarning
      className={`dark ${hankenGrotesk.variable} ${newsreader.variable} ${gloockWordmark.variable} ${windsongWordmark.variable}`}
    >
      <head>
        {/* Pre-paint theme & language sync authorized by per-request CSP nonce from middleware.ts. */}
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var m=localStorage.getItem('tabflow_theme_mode');var r=document.documentElement;var isLight=m==='light';if(isLight){r.setAttribute('data-theme','light');r.classList.remove('dark');r.classList.add('light');}else{r.setAttribute('data-theme','dark');r.classList.add('dark');r.classList.remove('light');}var c=isLight?'#f7f4ee':'#13110f';var tc=document.querySelector('meta[name=\"theme-color\"][data-tf-theme-color=\"true\"]');if(tc){tc.setAttribute('content',c);}else if(document.head){tc=document.createElement('meta');tc.setAttribute('name','theme-color');tc.setAttribute('data-tf-theme-color','true');tc.setAttribute('content',c);document.head.appendChild(tc);}var l=localStorage.getItem('tabflow_language');if(l==='en'||l==='vi'){r.lang=l;}}catch(e){}})();",
          }}
        />
        <script
          type="application/ld+json"
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: WEB_APP_JSON_LD }}
        />
      </head>
      <body
        suppressHydrationWarning
        className="min-h-dvh bg-[var(--tf-canvas)] font-sans text-[var(--tf-text)] antialiased"
      >
        {children}
        <ServiceWorkerRegistrar />
      </body>
    </html>
  );
}
