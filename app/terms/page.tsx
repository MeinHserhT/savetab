import type { Metadata } from 'next';
import { LegalDocumentView } from '@/components/LegalDocumentView';
import { SITE_NAME } from '@/lib/site-config';

export const metadata: Metadata = {
  title: `Terms of Service | ${SITE_NAME}`,
  description:
    'Terms of Service for TabFlow: eligibility, free open-source use, accounts and temporary sessions, acceptable use, and data deletion.',
  alternates: {
    canonical: '/terms',
  },
};

export default function TermsPage() {
  return <LegalDocumentView doc="terms" />;
}
