import type { Metadata, Viewport } from 'next';
import { Hanken_Grotesk, Newsreader } from 'next/font/google';
import {
  OG_IMAGE_PATH,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_TITLE,
  SITE_URL,
} from '@/lib/site-config';
import './globals.css';

const hankenGrotesk = Hanken_Grotesk({
  subsets: ['latin', 'vietnamese'],
  variable: '--font-ui-sans',
  display: 'swap',
});

const newsreader = Newsreader({
  subsets: ['latin', 'vietnamese'],
  variable: '--font-ui-serif',
  display: 'swap',
  // Used only for wordmark and dialog headings; keep preload budget for body sans font.
  preload: false,
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#13110f' },
    { media: '(prefers-color-scheme: light)', color: '#f7f4ee' },
  ],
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
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/assets/icons/icon-32.png', type: 'image/png', sizes: '32x32' },
      { url: '/assets/icons/icon-192.png', type: 'image/png', sizes: '192x192' },
    ],
    shortcut: '/favicon.ico',
    apple: [
      {
        url: '/assets/icons/apple-touch-icon.png',
        sizes: '180x180',
        type: 'image/png',
      },
    ],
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
    google: 'RLIWmsbnyOTcNw59b7CUbrgByNodr7ukh73RMvqivzI',
  },
};

const WEB_APP_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: SITE_NAME,
  url: SITE_URL,
  description: SITE_DESCRIPTION,
  applicationCategory: 'ProductivityApplication',
  operatingSystem: 'Any',
  inLanguage: ['vi', 'en'],
  image: `${SITE_URL}${OG_IMAGE_PATH}`,
  offers: {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'USD',
  },
}).replace(/</g, '\\u003c');

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="vi"
      suppressHydrationWarning
      className={`dark ${hankenGrotesk.variable} ${newsreader.variable}`}
    >
      <head>
        {/* Pre-paint theme, language & custom-backdrop sync (runs under static 'unsafe-inline' CSP, no hash). */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var m=localStorage.getItem('tabflow_theme_mode');var r=document.documentElement;if(m==='light'){r.setAttribute('data-theme','light');r.classList.remove('dark');r.classList.add('light');}else{r.setAttribute('data-theme','dark');r.classList.add('dark');r.classList.remove('light');}var l=localStorage.getItem('tabflow_language');if(l==='en'||l==='vi'){r.lang=l;}var bg=localStorage.getItem('tabflow_workspace_background_v1');if(bg){var p=JSON.parse(bg);if(p&&(p.kind!=='preset'||p.presetId!=='crimson-citadel')){r.setAttribute('data-bg-pending','true');}}}catch(e){}})();",
          }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: WEB_APP_JSON_LD }}
        />
      </head>
      <body
        suppressHydrationWarning
        className="min-h-screen bg-[var(--tf-canvas)] font-sans text-[var(--tf-text)] antialiased"
      >
        {children}
      </body>
    </html>
  );
}
