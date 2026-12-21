import type { Metadata } from 'next';

const DEFAULT_SITE_URL = 'https://savetab.vercel.app';

function resolveSiteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) return DEFAULT_SITE_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
  } catch {
    // Fall back to canonical production origin when env value is malformed.
  }
  return DEFAULT_SITE_URL;
}

const DEFAULT_GOOGLE_SITE_VERIFICATION = 'RLIWmsbnyOTcNw59b7CUbrgByNodr7ukh73RMvqivzI';

export const SITE_URL = resolveSiteUrl();
export const SITE_NAME = 'TabFlow';
export const SITE_TITLE = 'TabFlow: lưu và sắp xếp tab trình duyệt dạng Kanban';
export const SITE_DESCRIPTION =
  'Lưu và sắp xếp các tab trình duyệt vào cột Kanban trực quan, nhập thư mục bookmark Chrome hàng loạt và đồng bộ không gian đọc trên mọi thiết bị.';
export const OG_IMAGE_PATH = '/assets/og-image.png';
export const GOOGLE_SITE_VERIFICATION =
  process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION?.trim() ||
  DEFAULT_GOOGLE_SITE_VERIFICATION;

function resolveContactEmail(): string | null {
  const raw = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim();
  if (!raw || raw.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
    return null;
  }
  return raw;
}

export const OPERATOR_NAME = 'MeinHserhT';
export const REPO_URL = 'https://github.com/MeinHserhT/savetab';
export const CONTACT_ISSUES_URL = 'https://github.com/MeinHserhT/savetab/issues';
export const CONTACT_EMAIL = resolveContactEmail();
export const LEGAL_EFFECTIVE_DATE = '2026-12-21';

export function buildPageMetadata({
  title,
  description,
  path,
}: {
  title: string;
  description: string;
  path: string;
}): Metadata {
  const images = [
    {
      url: OG_IMAGE_PATH,
      width: 1200,
      height: 630,
      alt: title,
    },
  ];

  return {
    title,
    description,
    alternates: {
      canonical: path,
    },
    openGraph: {
      title,
      description,
      url: path,
      siteName: SITE_NAME,
      locale: 'vi_VN',
      alternateLocale: ['en_US'],
      type: 'website',
      images,
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images,
    },
  };
}
