import type { Metadata } from 'next';
import { LegalDocumentView } from '@/components/LegalDocumentView';
import { SITE_NAME, buildPageMetadata } from '@/lib/site-config';

export const metadata: Metadata = buildPageMetadata({
  title: `Chính sách quyền riêng tư, cookie và lưu trữ | ${SITE_NAME}`,
  description:
    'Cách TabFlow xử lý lưu trữ cục bộ trên trình duyệt, đồng bộ đám mây Firebase tùy chọn, yêu cầu lấy tiêu đề/dịch phía máy chủ và tự xóa dữ liệu.',
  path: '/privacy',
});

export default function PrivacyPage() {
  return <LegalDocumentView doc="privacy" />;
}
