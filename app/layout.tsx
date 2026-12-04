import type { Metadata } from 'next';
import { Hanken_Grotesk, Newsreader } from 'next/font/google';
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
});

export const metadata: Metadata = {
  title: 'TabFlow: Visual Tab Curation Workspace',
  description:
    'Organize saved browser tabs into columns, import Chrome bookmark folders, and sync your reading workspace across devices.',
  icons: {
    icon: [
      { url: '/assets/aistudio/UxYOWWa01.svg', type: 'image/svg+xml' },
      { url: '/assets/aistudio/logo-mark.png', type: 'image/png' },
    ],
    shortcut: '/assets/aistudio/logo-mark.png',
    apple: '/assets/aistudio/logo-mark.png',
  },
  openGraph: {
    title: 'TabFlow: Visual Tab Curation Workspace',
    description:
      'Organize saved browser tabs into columns, import Chrome bookmark folders, and sync your reading workspace across devices.',
    type: 'website',
    images: ['/assets/aistudio/logo-mark.png'],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'TabFlow: Visual Tab Curation Workspace',
    description:
      'Organize saved browser tabs into columns, import Chrome bookmark folders, and sync your reading workspace across devices.',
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
      className={`dark ${hankenGrotesk.variable} ${newsreader.variable}`}
    >
      <head>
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
