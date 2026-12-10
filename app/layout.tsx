import type { Metadata, Viewport } from 'next';
import { Hanken_Grotesk, Newsreader } from 'next/font/google';
import { ServiceWorkerRegistrar } from '@/components/ServiceWorkerRegistrar';
import {
  GOOGLE_SITE_VERIFICATION,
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
    { media: '(prefers-color-scheme: light)', color: '#f7f4ee' },
    { media: '(prefers-color-scheme: dark)', color: '#13110f' },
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
              "(function(){try{var m=localStorage.getItem('tabflow_theme_mode');var r=document.documentElement;var isLight=m==='light';if(isLight){r.setAttribute('data-theme','light');r.classList.remove('dark');r.classList.add('light');}else{r.setAttribute('data-theme','dark');r.classList.add('dark');r.classList.remove('light');}var c=isLight?'#f7f4ee':'#13110f';var tcs=document.querySelectorAll('meta[name=\"theme-color\"]');if(tcs.length>0){tcs[0].removeAttribute('media');tcs[0].setAttribute('content',c);for(var i=1;i<tcs.length;i+=1){tcs[i].remove();}}else if(document.head){var tc=document.createElement('meta');tc.setAttribute('name','theme-color');tc.setAttribute('content',c);document.head.appendChild(tc);}var l=localStorage.getItem('tabflow_language');if(l==='en'||l==='vi'){r.lang=l;}var bg=localStorage.getItem('tabflow_workspace_background_v1');if(bg){var p=JSON.parse(bg);if(p&&(p.kind!=='preset'||p.presetId!=='white-dragon')){r.setAttribute('data-bg-pending','true');}}}catch(e){}})();",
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
        <ServiceWorkerRegistrar />
      </body>
    </html>
  );
}
