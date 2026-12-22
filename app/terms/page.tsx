import type { Metadata } from 'next';
import { LegalDocumentView } from '@/components/LegalDocumentView';
import { SITE_NAME, buildPageMetadata } from '@/lib/site-config';

export const metadata: Metadata = buildPageMetadata({
  title: `Điều khoản sử dụng dịch vụ quản lý tab Kanban | ${SITE_NAME}`,
  description:
    'Điều khoản sử dụng TabFlow: điều kiện sử dụng miễn phí, mã nguồn mở, phiên tạm và tài khoản đồng bộ đám mây, quy tắc sử dụng hợp lệ và xóa dữ liệu.',
  path: '/terms',
});

export default function TermsPage() {
  return <LegalDocumentView doc="terms" />;
}
