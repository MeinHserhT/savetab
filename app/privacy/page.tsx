import type { Metadata } from 'next';
import { LegalDocumentView } from '@/components/LegalDocumentView';
import { SITE_NAME, buildPageMetadata } from '@/lib/site-config';

export const metadata: Metadata = buildPageMetadata({
  title: `Privacy & Storage Policy | ${SITE_NAME}`,
  description:
    'How TabFlow handles local browser storage, optional Firebase cloud sync, server metadata/translation requests, cookies, and self-service data deletion.',
  path: '/privacy',
});

export default function PrivacyPage() {
  return <LegalDocumentView doc="privacy" />;
}
