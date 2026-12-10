import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site-config';

const SITE_LAST_MODIFIED = '2026-12-09T00:00:00.000Z';

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: SITE_URL,
      lastModified: SITE_LAST_MODIFIED,
      changeFrequency: 'weekly',
      priority: 1,
    },
  ];
}
