import type { Metadata } from 'next';
import {
  Plus_Jakarta_Sans,
  Be_Vietnam_Pro,
  JetBrains_Mono,
  Petrona,
  Darker_Grotesque,
  Itim,
} from 'next/font/google';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin', 'vietnamese'],
  weight: ['600', '700'],
  variable: '--font-display',
  display: 'swap',
  preload: false,
});

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500'],
  variable: '--font-mono',
  display: 'swap',
  preload: false,
});

const petrona = Petrona({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-petrona',
  display: 'swap',
  preload: false,
});

const darkerGrotesque = Darker_Grotesque({
  subsets: ['latin', 'vietnamese'],
  weight: ['500', '600', '700'],
  variable: '--font-darker-grotesque',
  display: 'swap',
  preload: false,
});

const itim = Itim({
  subsets: ['latin', 'vietnamese'],
  weight: ['400'],
  variable: '--font-itim',
  display: 'swap',
  preload: false,
});

export const metadata: Metadata = {
  title: 'TabFlow — Swiss Minimalist Link Curation & Research Board',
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
    title: 'TabFlow — Swiss Minimalist Link Curation & Research Board',
    description:
      'Swiss Minimalist Save-Links-for-Later research board with defensive OpenGraph scraping, multi-lane Kanban workflow, and high-thinking synthesis.',
    type: 'website',
    images: ['/assets/aistudio/logo-mark.png'],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'TabFlow — Swiss Minimalist Link Curation & Research Board',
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
      className={`dark ${plusJakarta.variable} ${beVietnamPro.variable} ${jetbrainsMono.variable} ${petrona.variable} ${darkerGrotesque.variable} ${itim.variable}`}
    >
      <head>
        <link
          rel="preconnect"
          href="https://fonts.googleapis.com"
        />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          rel="preconnect"
          href="https://cotuong-d864b.firebaseapp.com"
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
        {/* Pre-paint theme & language sync (runs under static 'unsafe-inline' CSP — no hash). */}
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
