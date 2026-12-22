import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site-config';

// Public free open-source web app: explicitly allow search and AI crawlers to index
// public landing and legal pages while keeping API utility endpoints disallowed.
const AI_CRAWLER_AGENTS = [
  'GPTBot',
  'ClaudeBot',
  'PerplexityBot',
  'Google-Extended',
  'CCBot',
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/api/'],
      },
      {
        userAgent: AI_CRAWLER_AGENTS,
        allow: '/',
        disallow: ['/api/'],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
