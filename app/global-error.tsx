'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, RefreshCw } from 'lucide-react';
import {
  getTranslations,
  LanguageCode,
  loadTranslations,
  type Translations,
} from '@/lib/i18n';
import { ThemeMode } from '@/lib/types';

interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

const FALLBACK_STYLES = `
:root,
[data-theme="dark"] {
  --tf-canvas: #13110f;
  --tf-surface: #1b1815;
  --tf-card: #221e1a;
  --tf-card-hover: #2a2520;
  --tf-border: #342e28;
  --tf-border-control: #786f65;
  --tf-border-strong: #8a8075;
  --tf-text: #f3ede4;
  --tf-text-secondary: #cec5b8;
  --tf-accent: #5dbcc7;
  --tf-accent-fg: #13110f;
  --tf-danger: #f08080;
  --tf-radius-md: 6px;
  --tf-radius-lg: 10px;
}
[data-theme="light"] {
  --tf-canvas: #f7f4ee;
  --tf-surface: #efeae0;
  --tf-card: #fcfbf8;
  --tf-card-hover: #f3efe6;
  --tf-border: #d9d2c5;
  --tf-border-control: #8c8274;
  --tf-border-strong: #7e7568;
  --tf-text: #1c1917;
  --tf-text-secondary: #433d36;
  --tf-accent: #155961;
  --tf-accent-fg: #fcfbf8;
  --tf-danger: #a6212c;
}
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  min-height: 100dvh;
  background-color: var(--tf-canvas);
  color: var(--tf-text);
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  font-size: 15px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
}
.tf-ge-main {
  min-height: 100dvh;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.tf-ge-card {
  width: 100%;
  max-width: 448px;
  border-radius: var(--tf-radius-lg);
  border: 1px solid var(--tf-border);
  background-color: var(--tf-surface);
  padding: 24px 28px;
}
.tf-ge-heading {
  margin: 0 0 10px 0;
  display: flex;
  align-items: center;
  gap: 10px;
  font-family: Georgia, "Times New Roman", serif;
  font-size: 1.125rem;
  font-weight: 500;
  line-height: 1.3;
  letter-spacing: -0.02em;
  color: var(--tf-text);
}
.tf-ge-desc {
  margin: 0 0 20px 0;
  max-width: 46ch;
  font-size: 0.9375rem;
  color: var(--tf-text-secondary);
}
.tf-ge-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.tf-ge-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  padding: 8px 16px;
  border-radius: var(--tf-radius-md);
  font-family: inherit;
  font-size: 0.8125rem;
  line-height: 1.4;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  transition: opacity 160ms ease-out, background-color 160ms ease-out, border-color 160ms ease-out, scale 160ms ease-out;
}
.tf-ge-btn:active {
  scale: 0.97;
}
.tf-ge-btn:focus-visible {
  outline: 2px solid var(--tf-accent);
  outline-offset: 2px;
}
.tf-ge-primary {
  border: 1px solid transparent;
  background-color: var(--tf-accent);
  color: var(--tf-accent-fg);
  font-weight: 600;
}
.tf-ge-primary:hover {
  opacity: 0.9;
}
.tf-ge-secondary {
  border: 1px solid var(--tf-border-control);
  background-color: var(--tf-card);
  color: var(--tf-text);
  font-weight: 500;
}
.tf-ge-secondary:hover {
  background-color: var(--tf-card-hover);
  border-color: var(--tf-border-strong);
}
@media (prefers-reduced-motion: reduce) {
  .tf-ge-btn {
    transition-duration: 0.01ms !important;
  }
  .tf-ge-btn:active {
    scale: none;
  }
}
`;

export default function GlobalError({ error, reset }: GlobalErrorProps) {
  const [lang, setLang] = useState<LanguageCode>('vi');
  const [theme, setTheme] = useState<ThemeMode>('dark');
  const [loadedEn, setLoadedEn] = useState<Translations | null>(null);

  useEffect(() => {
    let cancelled = false;
    let resolvedLang: LanguageCode = 'vi';
    try {
      const savedLang = window.localStorage.getItem('tabflow_language');
      if (savedLang === 'en' || savedLang === 'vi') {
        resolvedLang = savedLang;
      } else if (document.documentElement.lang === 'en') {
        resolvedLang = 'en';
      }
      const savedTheme = window.localStorage.getItem('tabflow_theme_mode');
      if (savedTheme === 'light' || savedTheme === 'dark') {
        setTheme(savedTheme);
      } else if (document.documentElement.getAttribute('data-theme') === 'light') {
        setTheme('light');
      }
    } catch {
      // Storage blocked: keep default dark theme and Vietnamese fallback.
      if (document.documentElement.lang === 'en') {
        resolvedLang = 'en';
      }
    }

    setLang(resolvedLang);
    if (resolvedLang === 'en') {
      void loadTranslations('en').then((translations) => {
        if (!cancelled) {
          setLoadedEn(translations);
        }
      });
    }

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    console.error('TabFlow global error boundary:', error);
  }, [error]);

  const t = lang === 'en' ? (loadedEn ?? getTranslations('en')) : getTranslations('vi');

  return (
    <html lang={lang} data-theme={theme} className={theme}>
      <head>
        <title>{`TabFlow: ${t.errors.pageErrorTitle}`}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style dangerouslySetInnerHTML={{ __html: FALLBACK_STYLES }} />
      </head>
      <body>
        <main className="tf-ge-main">
          <div className="tf-ge-card">
            <h1 className="tf-ge-heading">
              <AlertTriangle
                style={{ width: 20, height: 20, color: 'var(--tf-danger)', flexShrink: 0 }}
                aria-hidden="true"
              />
              <span>{t.errors.pageErrorTitle}</span>
            </h1>
            <p className="tf-ge-desc">{t.errors.pageErrorDescription}</p>
            <div className="tf-ge-actions">
              <button
                type="button"
                onClick={reset}
                className="tf-ge-btn tf-ge-primary"
              >
                <RefreshCw
                  style={{ width: 16, height: 16, flexShrink: 0 }}
                  aria-hidden="true"
                />
                <span>{t.errors.retryBtn}</span>
              </button>
              {/* Full document navigation recovers cleanly when root layout state has failed. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/" className="tf-ge-btn tf-ge-secondary">
                <ArrowLeft
                  style={{ width: 16, height: 16, flexShrink: 0 }}
                  aria-hidden="true"
                />
                <span>{t.errors.backToWorkspace}</span>
              </a>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
