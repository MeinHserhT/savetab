import type { Metadata } from 'next';
import { Hanken_Grotesk, IBM_Plex_Mono } from 'next/font/google';
import './globals.css';

const hankenGrotesk = Hanken_Grotesk({
  subsets: ['latin', 'vietnamese'],
  variable: '--font-ui-sans',
  display: 'swap',
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500'],
  variable: '--font-ui-mono',
  display: 'swap',
  preload: false,
});

export const metadata: Metadata = {
  title: 'TabFlow: Swiss Minimalist Link Curation & Research Board',
  description:
    'Swiss Minimalist Save-Links-for-Later research board with defensive OpenGraph scraping, multi-lane Kanban workflow, and high-thinking synthesis.',
  icons: {
    icon: [
      { url: '/assets/aistudio/UxYOWWa01.svg', type: 'image/svg+xml' },
      { url: '/assets/aistudio/logo-mark.png', type: 'image/png' },
    ],
    shortcut: '/assets/aistudio/logo-mark.png',
    apple: '/assets/aistudio/logo-mark.png',
  },
  openGraph: {
    title: 'TabFlow: Swiss Minimalist Link Curation & Research Board',
    description:
      'Swiss Minimalist Save-Links-for-Later research board with defensive OpenGraph scraping, multi-lane Kanban workflow, and high-thinking synthesis.',
    type: 'website',
    images: ['/assets/aistudio/logo-mark.png'],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'TabFlow: Swiss Minimalist Link Curation & Research Board',
    description:
      'Swiss Minimalist Save-Links-for-Later research board with defensive OpenGraph scraping, multi-lane Kanban workflow, and high-thinking synthesis.',
    images: ['/assets/aistudio/logo-mark.png'],
  },
  verification: {
    google: 'RLIWmsbnyOTcNw59b7CUbrgByNodr7ukh73RMvqivzI',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="vi"
      suppressHydrationWarning
      className={`dark ${hankenGrotesk.variable} ${ibmPlexMono.variable}`}
    >
      <head>
        <link
          rel="preconnect"
          href={`https://${process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() || 'cotuong-d864b.firebaseapp.com'}`}
          crossOrigin="anonymous"
        />
        <link
          rel="preconnect"
          href="https://apis.google.com"
          crossOrigin="anonymous"
        />
        <link
          rel="preconnect"
          href="https://www.googleapis.com"
          crossOrigin="anonymous"
        />
        {/* Pre-paint theme & language sync (runs under static 'unsafe-inline' CSP, no hash). */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var m=localStorage.getItem('tabflow_theme_mode');var r=document.documentElement;if(m==='light'){r.setAttribute('data-theme','light');r.classList.remove('dark');r.classList.add('light');}else{r.setAttribute('data-theme','dark');r.classList.add('dark');r.classList.remove('light');}var l=localStorage.getItem('tabflow_language');if(l==='en'||l==='vi'){r.lang=l;}}catch(e){}})();",
          }}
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
