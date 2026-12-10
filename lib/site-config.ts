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
