import type { Metadata } from 'next';
import { ShareViewClient } from '@/components/ShareViewClient';
import { SITE_NAME, buildPageMetadata } from '@/lib/site-config';

export const metadata: Metadata = buildPageMetadata({
  title: `Shared Tab Group | ${SITE_NAME}`,
  description:
    'View, open, export, or import a shared TabFlow tab group directly from a serverless link.',
  path: '/share',
});

export default function SharePage() {
  return <ShareViewClient />;
}
