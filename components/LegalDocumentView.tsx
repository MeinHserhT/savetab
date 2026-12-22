'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { ArrowLeft, ExternalLink, FileText, Shield } from 'lucide-react';
import {
  CONTACT_EMAIL,
  CONTACT_ISSUES_URL,
  LEGAL_EFFECTIVE_DATE,
  OPERATOR_NAME,
  REPO_URL,
  SITE_NAME,
} from '@/lib/site-config';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useThemeStore } from '@/store/useThemeStore';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';

export type LegalDocKind = 'privacy' | 'terms';

interface LegalDocumentViewProps {
  doc: LegalDocKind;
}

export function LegalDocumentView({ doc }: LegalDocumentViewProps) {
  const lang = useLanguageStore((s) => s.lang);
  const initLanguage = useLanguageStore((s) => s.initLanguage);
  const initTheme = useThemeStore((s) => s.initTheme);

  useEffect(() => {
    initTheme();
    initLanguage();
  }, [initTheme, initLanguage]);

  useEffect(() => {
    document.title =
      doc === 'privacy'
        ? lang === 'en'
          ? `Privacy, Cookie & Storage Policy | ${SITE_NAME}`
          : `Chính sách quyền riêng tư, cookie và lưu trữ | ${SITE_NAME}`
        : lang === 'en'
        ? `Terms of Service for Kanban Tab Manager | ${SITE_NAME}`
        : `Điều khoản sử dụng dịch vụ quản lý tab Kanban | ${SITE_NAME}`;
  }, [doc, lang]);

  const isEn = lang === 'en';
  const isPrivacy = doc === 'privacy';

  return (
    <div className="min-h-dvh w-full bg-[var(--tf-canvas)] text-[var(--tf-text)] flex flex-col">
      <a href="#legal-content" className="tf-skip-link">
        {isEn ? 'Skip to content' : 'Chuyển tới nội dung'}
      </a>

      <header className="sticky top-0 z-20 border-b border-[var(--tf-border)] bg-[var(--tf-surface)]">
        <div className="mx-auto max-w-[42rem] px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] tf-text-sm font-medium transition-colors tf-press whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{isEn ? 'Back to workspace' : 'Về bảng làm việc'}</span>
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <LanguageSwitcher />
            <ThemeSwitcher />
          </div>
        </div>
      </header>

      <main
        id="legal-content"
        tabIndex={-1}
        className="flex-1 mx-auto w-full max-w-[42rem] px-4 sm:px-6 py-8 sm:py-10 space-y-6"
      >
        <nav
          aria-label={isEn ? 'Legal documents' : 'Tài liệu pháp lý'}
          className="grid grid-cols-2 sm:inline-flex items-stretch sm:items-center gap-2"
        >
          <Link
            href="/privacy"
            aria-current={isPrivacy ? 'page' : undefined}
            className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 sm:px-3 py-1.5 sm:py-0 rounded-[var(--tf-radius-md)] border tf-text-sm text-center leading-snug font-medium transition-colors tf-press ${
              isPrivacy
                ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] font-semibold'
                : 'border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)]'
            }`}
          >
            <Shield className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{isEn ? 'Privacy & Storage' : 'Quyền riêng tư & Lưu trữ'}</span>
          </Link>

          <Link
            href="/terms"
            aria-current={!isPrivacy ? 'page' : undefined}
            className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 sm:px-3 py-1.5 sm:py-0 rounded-[var(--tf-radius-md)] border tf-text-sm text-center leading-snug font-medium transition-colors tf-press ${
              !isPrivacy
                ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] font-semibold'
                : 'border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)]'
            }`}
          >
            <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{isEn ? 'Terms of Service' : 'Điều khoản sử dụng'}</span>
          </Link>
        </nav>

        <article className="rounded-[var(--tf-radius-lg)] border border-[var(--tf-border)] bg-[var(--tf-surface)] p-5 sm:p-7 space-y-6 [&_p]:max-w-[65ch] [&_ul]:max-w-[65ch]">
          {isPrivacy ? (
            isEn ? (
              <PrivacyPolicyEn />
            ) : (
              <PrivacyPolicyVi />
            )
          ) : isEn ? (
            <TermsOfServiceEn />
          ) : (
            <TermsOfServiceVi />
          )}
        </article>
      </main>

      <footer className="border-t border-[var(--tf-border)] bg-[var(--tf-surface)]">
        <div className="mx-auto max-w-[42rem] px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2 tf-text-sm text-[var(--tf-text-muted)]">
          <span>
            {SITE_NAME} · {isEn ? 'Operated by' : 'Vận hành bởi'}{' '}
            <strong className="font-medium text-[var(--tf-text-secondary)]">
              {OPERATOR_NAME}
            </strong>
          </span>
          <a
            href={REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 min-h-[44px] md:min-h-0 touch:min-h-[44px] text-[var(--tf-accent-text)] hover:underline"
          >
            <span>GitHub</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </a>
        </div>
      </footer>
    </div>
  );
}

function ContactLinks({ isEn }: { isEn: boolean }) {
  return (
    <ul className="list-disc pl-5 space-y-1.5 tf-text-body text-[var(--tf-text-secondary)]">
      <li>
        <strong className="text-[var(--tf-text)]">
          {isEn ? 'Operator:' : 'Người vận hành:'}
        </strong>{' '}
        {OPERATOR_NAME}{' '}
        {isEn ? '(independent open-source developer)' : '(nhà phát triển mã nguồn mở độc lập)'}
      </li>
      <li>
        <strong className="text-[var(--tf-text)]">
          {isEn ? 'Source & Support:' : 'Mã nguồn & Hỗ trợ:'}
        </strong>{' '}
        <a
          href={CONTACT_ISSUES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[var(--tf-accent-text)] underline underline-offset-4 decoration-current/55 hover:decoration-current break-all"
        >
          {CONTACT_ISSUES_URL}
        </a>
      </li>
      {CONTACT_EMAIL && (
        <li>
          <strong className="text-[var(--tf-text)]">Email:</strong>{' '}
          <a
            href={`mailto:${CONTACT_EMAIL}`}
            className="text-[var(--tf-accent-text)] underline underline-offset-4 decoration-current/55 hover:decoration-current break-all"
          >
            {CONTACT_EMAIL}
          </a>
        </li>
      )}
    </ul>
  );
}

function PrivacyPolicyEn() {
  return (
    <>
      <header className="space-y-1.5 pb-4 border-b border-[var(--tf-border)]">
        <h1 className="font-serif [font-optical-sizing:auto] text-2xl sm:text-[1.75rem] font-medium tracking-[-0.025em] leading-tight text-balance text-[var(--tf-text)]">
          Privacy, Cookies &amp; Storage Policy
        </h1>
        <p className="tf-text-sm text-[var(--tf-text-muted)]">
          Last updated: {LEGAL_EFFECTIVE_DATE}
        </p>
        <p className="tf-text-body text-[var(--tf-text-secondary)] pt-1">
          {SITE_NAME} is a free Kanban browser tab manager built to collect only the data
          needed for the features you actively use. You can use {SITE_NAME} locally in your
          browser without creating an account.
        </p>
      </header>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">1. Data Stored Locally (Guest Mode)</h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          When you use {SITE_NAME} without signing in, your saved tab groups, links, custom
          uploaded wallpaper, and interface preferences stay on your own device in browser
          storage (<code>IndexedDB</code> and <code>localStorage</code>) and are not uploaded
          to Firebase.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">2. Optional Cloud Sync &amp; Accounts</h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          Firebase Authentication and Cloud Firestore are loaded on demand only when you choose
          to sign in (Google, email/password, or a temporary anonymous session) or resume a
          previous session. When signed in, we store only:
        </p>
        <ul className="list-disc pl-5 space-y-1.5 tf-text-body text-[var(--tf-text-secondary)]">
          <li>
            <strong className="text-[var(--tf-text)]">Account credentials:</strong> handled by
            Firebase Authentication (UID, email address for Google/email accounts, and
            authentication provider metadata).
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Profile document:</strong>{' '}
            <code>users/&#123;uid&#125;</code> containing your UID, display name, optional
            profile photo URL, and timestamps.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Workspace content:</strong> your saved
            tab groups (<code>folders</code>) and saved tabs (<code>links</code>: URL, domain,
            title, description, tags, reading status, optional thumbnail/favicon/channel/duration).
          </li>
        </ul>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          We do not collect phone numbers, physical addresses, payment details, or advertising
          profiles.
        </p>
      </section>

      <section id="cookies" className="space-y-2 scroll-mt-20">
        <h2 className="tf-heading text-[var(--tf-text)]">
          3. Cookies &amp; Browser Storage
        </h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          {SITE_NAME} sets <strong className="text-[var(--tf-text)]">zero first-party tracking,
          analytics, or advertising cookies</strong>. All browser storage is strictly functional:
        </p>
        <ul className="list-disc pl-5 space-y-1.5 tf-text-body text-[var(--tf-text-secondary)]">
          <li>
            <code>IndexedDB</code>: <code>tabflow_workspace_db_v1</code> (local workspace &amp;
            offline cache), <code>tabflow_backgrounds_v1</code> (custom uploaded background
            file), and <code>firebaseLocalStorageDb</code> (auth session, created only if you
            sign in).
          </li>
          <li>
            <code>localStorage</code>: theme (<code>tabflow_theme_mode</code>), language
            (<code>tabflow_language</code>), card density, non-Latin title auto-translate toggle,
            collapsed sidebar tree, background display settings, video duration cache, and a
            boolean returning-session hint.
          </li>
          <li>
            <code>CacheStorage</code> (Service Worker): caches static app shell assets for
            faster reloads and offline startup. It never caches API routes or Firebase requests.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Sign-in provider cookies:</strong> if you
            choose to sign in with Google or Firebase Auth, Google may set strictly-necessary
            authentication cookies on its own domains.
          </li>
        </ul>
      </section>

      <section id="third-party" className="space-y-2 scroll-mt-20">
        <h2 className="tf-heading text-[var(--tf-text)]">
          4. Third-Party Services &amp; Server Requests
        </h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          {SITE_NAME} includes no analytics SDKs, ad networks, or crash trackers. Fonts are
          self-hosted at build time. External network requests occur only for these user-triggered
          features:
        </p>
        <ul className="list-disc pl-5 space-y-1.5 tf-text-body text-[var(--tf-text-secondary)]">
          <li>
            <strong className="text-[var(--tf-text)]">Firebase (Google LLC):</strong> optional
            authentication and Firestore cloud sync.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Metadata inspection (<code>/api/scrape</code>):</strong>{' '}
            when you save or refresh a link, our server fetches the target URL (and YouTube /{' '}
            <code>noembed.com</code> metadata for YouTube links) to extract the page title,
            description, thumbnail, and duration. Your IP address is held only transiently in
            server memory for rate limiting and is not stored in our database.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Non-Latin title translation (<code>/api/translate</code>):</strong>{' '}
            when enabled (toggleable in Workspace options), majority Chinese, Japanese, or Korean
            tab titles are sent to <code>translate.googleapis.com</code> to translate into your
            chosen UI language.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Favicons &amp; media:</strong> your
            browser requests site favicons (falling back to <code>www.google.com/s2/favicons</code>),
            YouTube thumbnails (<code>i.ytimg.com</code>), and any custom HTTPS background URL
            you enter.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Transactional emails only:</strong>{' '}
            Firebase Authentication sends emails only when you trigger account verification or a
            password reset. We never send newsletters, marketing, or promotional emails.
          </li>
        </ul>
      </section>

      <section id="children" className="space-y-2 scroll-mt-20">
        <h2 className="tf-heading text-[var(--tf-text)]">5. Children&apos;s Privacy</h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          {SITE_NAME} is not directed to children under 13 years of age (or the minimum digital
          consent age required in your jurisdiction). We do not knowingly collect personal data
          from children. If you believe a child has created an account, please contact us so we
          can delete it promptly.
        </p>
      </section>

      <section id="deletion" className="space-y-2 scroll-mt-20">
        <h2 className="tf-heading text-[var(--tf-text)]">
          6. Exporting &amp; Deleting Your Data
        </h2>
        <ul className="list-disc pl-5 space-y-1.5 tf-text-body text-[var(--tf-text-secondary)]">
          <li>
            <strong className="text-[var(--tf-text)]">Export anytime:</strong> use{' '}
            <em>Sidebar → Export</em> to download your workspace as <code>bookmarks.html</code>{' '}
            or a complete <code>.json</code> backup.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Delete local guest data:</strong> open{' '}
            <em>Workspace options</em> (top-right menu) and choose <em>Clear local data</em> to
            wipe saved local tabs, groups, uploaded wallpapers, and local caches on this browser.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Delete cloud account &amp; data:</strong>{' '}
            while signed in, open your <em>Account</em> menu and choose{' '}
            <em>Delete account &amp; data</em>. After re-verifying your identity, {SITE_NAME}{' '}
            permanently deletes all of your Firestore groups, links, profile document, and
            Firebase Authentication account.
          </li>
        </ul>
      </section>

      <section id="contact" className="space-y-2 scroll-mt-20">
        <h2 className="tf-heading text-[var(--tf-text)]">7. Operator &amp; Contact</h2>
        <ContactLinks isEn />
      </section>
    </>
  );
}

function PrivacyPolicyVi() {
  return (
    <>
      <header className="space-y-1.5 pb-4 border-b border-[var(--tf-border)]">
        <h1 className="font-serif [font-optical-sizing:auto] text-2xl sm:text-[1.75rem] font-medium tracking-[-0.025em] leading-tight text-balance text-[var(--tf-text)]">
          Chính sách Quyền riêng tư, Cookie &amp; Lưu trữ
        </h1>
        <p className="tf-text-sm text-[var(--tf-text-muted)]">
          Cập nhật lần cuối: {LEGAL_EFFECTIVE_DATE}
        </p>
        <p className="tf-text-body text-[var(--tf-text-secondary)] pt-1">
          {SITE_NAME} là ứng dụng quản lý tab trình duyệt dạng Kanban miễn phí, chỉ xử lý dữ
          liệu tối thiểu cần thiết cho các tính năng bạn chủ động sử dụng. Bạn có thể dùng{' '}
          {SITE_NAME} ngay trên trình duyệt mà không cần tạo tài khoản.
        </p>
      </header>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">
          1. Dữ liệu lưu cục bộ (Chế độ không đăng nhập)
        </h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          Khi sử dụng {SITE_NAME} mà không đăng nhập, toàn bộ nhóm tab, liên kết đã lưu, tệp
          hình nền tải lên và tùy chỉnh giao diện chỉ nằm trên thiết bị của bạn trong bộ nhớ
          trình duyệt (<code>IndexedDB</code> và <code>localStorage</code>) và không được gửi
          lên Firebase.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">
          2. Đồng bộ đám mây &amp; Tài khoản (Tùy chọn)
        </h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          Firebase Authentication và Cloud Firestore chỉ được tải khi bạn chủ động đăng nhập
          (Google, email/mật khẩu hoặc phiên tạm ẩn danh) hoặc khôi phục phiên trước đó. Khi
          đăng nhập, chúng tôi chỉ lưu:
        </p>
        <ul className="list-disc pl-5 space-y-1.5 tf-text-body text-[var(--tf-text-secondary)]">
          <li>
            <strong className="text-[var(--tf-text)]">Thông tin xác thực:</strong> do Firebase
            Authentication quản lý (UID, địa chỉ email đối với tài khoản Google/email và thông
            tin nhà cung cấp đăng nhập).
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Hồ sơ người dùng:</strong> tài liệu{' '}
            <code>users/&#123;uid&#125;</code> gồm UID, tên hiển thị, URL ảnh đại diện (nếu có)
            và dấu thời gian.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Nội dung bảng làm việc:</strong> các nhóm
            tab (<code>folders</code>) và tab đã lưu (<code>links</code>: URL, tên miền, tiêu
            đề, mô tả, thẻ phân loại, trạng thái đọc và ảnh/biểu tượng/kênh/thời lượng nếu có).
          </li>
        </ul>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          Chúng tôi không thu thập số điện thoại, địa chỉ cư trú, thông tin thanh toán hay hồ sơ
          quảng cáo.
        </p>
      </section>

      <section id="cookies" className="space-y-2 scroll-mt-20">
        <h2 className="tf-heading text-[var(--tf-text)]">
          3. Cookie &amp; Bộ nhớ trình duyệt
        </h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          {SITE_NAME} <strong className="text-[var(--tf-text)]">không đặt bất kỳ cookie theo
          dõi, phân tích hay quảng cáo nào</strong>. Toàn bộ dữ liệu lưu trên trình duyệt đều
          phục vụ chức năng thiết yếu:
        </p>
        <ul className="list-disc pl-5 space-y-1.5 tf-text-body text-[var(--tf-text-secondary)]">
          <li>
            <code>IndexedDB</code>: <code>tabflow_workspace_db_v1</code> (bảng làm việc cục bộ
            &amp; bộ đệm ngoại tuyến), <code>tabflow_backgrounds_v1</code> (tệp hình nền bạn tải
            lên) và <code>firebaseLocalStorageDb</code> (phiên đăng nhập, chỉ tạo khi bạn đăng
            nhập).
          </li>
          <li>
            <code>localStorage</code>: giao diện Sáng/Tối (<code>tabflow_theme_mode</code>),
            ngôn ngữ (<code>tabflow_language</code>), mật độ thẻ, tùy chọn tự dịch chữ không phải
            Latin, trạng thái thu gọn thanh bên, cấu hình hình nền, bộ đệm thời lượng video và cờ
            nhận diện phiên đăng nhập.
          </li>
          <li>
            <code>CacheStorage</code> (Service Worker): lưu bộ đệm tài nguyên tĩnh của ứng dụng
            để tải nhanh và khởi động ngoại tuyến; không lưu đệm các route API hay yêu cầu
            Firebase.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Cookie của nhà cung cấp đăng nhập:</strong>{' '}
            khi bạn chọn đăng nhập bằng Google hoặc Firebase Auth, Google có thể sử dụng cookie
            xác thực thiết yếu trên miền của Google.
          </li>
        </ul>
      </section>

      <section id="third-party" className="space-y-2 scroll-mt-20">
        <h2 className="tf-heading text-[var(--tf-text)]">
          4. Dịch vụ bên thứ ba &amp; Yêu cầu máy chủ
        </h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          {SITE_NAME} không tích hợp SDK phân tích hành vi, mạng quảng cáo hay công cụ theo dõi
          bên thứ ba. Phông chữ được tự lưu trữ tại thời điểm đóng gói. Yêu cầu mạng bên ngoài
          chỉ xảy ra cho các tính năng sau:
        </p>
        <ul className="list-disc pl-5 space-y-1.5 tf-text-body text-[var(--tf-text-secondary)]">
          <li>
            <strong className="text-[var(--tf-text)]">Firebase (Google LLC):</strong> xác thực
            tài khoản và đồng bộ đám mây Firestore khi bạn đăng nhập.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Lấy thông tin trang (<code>/api/scrape</code>):</strong>{' '}
            khi bạn lưu hoặc làm mới một liên kết, máy chủ truy xuất URL đó (và dữ liệu
            YouTube / <code>noembed.com</code> với liên kết YouTube) để lấy tiêu đề, mô tả, ảnh
            xem trước và thời lượng. Địa chỉ IP chỉ được giữ tạm trong bộ nhớ máy chủ để giới
            hạn tần suất và không lưu vào cơ sở dữ liệu.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Dịch tiêu đề chữ không phải Latin (<code>/api/translate</code>):</strong>{' '}
            khi bật (có thể tắt trong Tùy chọn bảng làm việc), tiêu đề chủ yếu là chữ Trung,
            Nhật hoặc Hàn được gửi tới <code>translate.googleapis.com</code> để dịch sang ngôn
            ngữ bạn chọn.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Biểu tượng trang &amp; đa phương tiện:</strong>{' '}
            trình duyệt tải favicon từ trang web đích (dự phòng qua{' '}
            <code>www.google.com/s2/favicons</code>), ảnh thu nhỏ YouTube (<code>i.ytimg.com</code>)
            và URL hình nền HTTPS mà bạn tự nhập.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Chỉ gửi email giao dịch:</strong> Firebase
            Authentication chỉ gửi email khi bạn tự yêu cầu xác minh email hoặc đặt lại mật
            khẩu. Chúng tôi không gửi bản tin hay email tiếp thị.
          </li>
        </ul>
      </section>

      <section id="children" className="space-y-2 scroll-mt-20">
        <h2 className="tf-heading text-[var(--tf-text)]">5. Quyền riêng tư của trẻ em</h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          {SITE_NAME} không hướng tới trẻ em dưới 13 tuổi (hoặc độ tuổi đồng ý số tối thiểu theo
          pháp luật tại quốc gia của bạn). Chúng tôi không cố ý thu thập dữ liệu cá nhân của trẻ
          em. Nếu bạn cho rằng trẻ em đã tạo tài khoản, hãy liên hệ để chúng tôi xóa kịp thời.
        </p>
      </section>

      <section id="deletion" className="space-y-2 scroll-mt-20">
        <h2 className="tf-heading text-[var(--tf-text)]">6. Xuất &amp; Xóa dữ liệu của bạn</h2>
        <ul className="list-disc pl-5 space-y-1.5 tf-text-body text-[var(--tf-text-secondary)]">
          <li>
            <strong className="text-[var(--tf-text)]">Xuất dữ liệu bất cứ lúc nào:</strong> chọn{' '}
            <em>Thanh bên → Xuất dữ liệu</em> để tải xuống tệp <code>bookmarks.html</code> hoặc
            bản sao lưu đầy đủ <code>.json</code>.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Xóa dữ liệu cục bộ (khách):</strong> mở{' '}
            <em>Tùy chọn bảng làm việc</em> (menu góc phải trên) và chọn{' '}
            <em>Xóa dữ liệu cục bộ</em> để xóa sạch tab, nhóm, hình nền tải lên và bộ đệm trên
            trình duyệt này.
          </li>
          <li>
            <strong className="text-[var(--tf-text)]">Xóa tài khoản &amp; dữ liệu đám mây:</strong>{' '}
            khi đang đăng nhập, mở menu <em>Tài khoản</em> và chọn{' '}
            <em>Xóa tài khoản &amp; dữ liệu</em>. Sau khi xác minh lại danh tính, {SITE_NAME} sẽ
            xóa vĩnh viễn toàn bộ nhóm tab, liên kết, hồ sơ Firestore và tài khoản Firebase
            Authentication của bạn.
          </li>
        </ul>
      </section>

      <section id="contact" className="space-y-2 scroll-mt-20">
        <h2 className="tf-heading text-[var(--tf-text)]">7. Người vận hành &amp; Liên hệ</h2>
        <ContactLinks isEn={false} />
      </section>
    </>
  );
}

function TermsOfServiceEn() {
  return (
    <>
      <header className="space-y-1.5 pb-4 border-b border-[var(--tf-border)]">
        <h1 className="font-serif [font-optical-sizing:auto] text-2xl sm:text-[1.75rem] font-medium tracking-[-0.025em] leading-tight text-balance text-[var(--tf-text)]">Terms of Service</h1>
        <p className="tf-text-sm text-[var(--tf-text-muted)]">
          Last updated: {LEGAL_EFFECTIVE_DATE}
        </p>
        <p className="tf-text-body text-[var(--tf-text-secondary)] pt-1">
          By accessing or using {SITE_NAME}, you agree to these Terms of Service and our{' '}
          <Link href="/privacy" className="text-[var(--tf-accent-text)] underline underline-offset-4 decoration-current/55 hover:decoration-current">
            Privacy, Cookies &amp; Storage Policy
          </Link>
          .
        </p>
      </header>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">1. Eligibility</h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          You must be at least 13 years old (or meet the minimum age required to consent to
          online services in your country) to create an account on {SITE_NAME}.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">
          2. Free Service, No Hidden Fees &amp; Refunds
        </h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          {SITE_NAME} is provided free of charge with no paid subscriptions, upsells, or hidden
          fees. Because no payments are collected, billing and refund terms do not apply. The
          source code is publicly available under the MIT License on{' '}
          <a
            href={REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--tf-accent-text)] underline underline-offset-4 decoration-current/55 hover:decoration-current"
          >
            GitHub
          </a>
          .
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">
          3. Accounts &amp; Temporary Sessions
        </h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          You are responsible for safeguarding your account credentials. Temporary cloud
          sessions are anonymous and cannot be recovered after you sign out unless you link them
          to a Google or email account first.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">
          4. Your Content &amp; Acceptable Use
        </h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          You retain full ownership of the URLs, notes, tags, and bookmarks you save. You agree
          not to abuse {SITE_NAME}&apos;s metadata or translation endpoints (including automated
          flooding, probing private/internal networks, or bypassing rate limits) and not to use
          the service for unlawful purposes.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">
          5. Third-Party Websites &amp; Media
        </h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          {SITE_NAME} organizes links and optional custom background media chosen by you. We do
          not control, endorse, or assume responsibility for third-party websites, media URLs,
          or external services.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">
          6. Disclaimer &amp; Limitation of Liability
        </h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          {SITE_NAME} is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo; without
          warranties of uptime, uninterrupted sync, or data preservation. Please back up
          important bookmarks periodically using the built-in Export tool. To the maximum extent
          permitted by law, {OPERATOR_NAME} is not liable for indirect, incidental, or data-loss
          damages arising from your use of the service.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">7. Account Termination &amp; Deletion</h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          You may stop using {SITE_NAME} and permanently delete your local or cloud account data
          at any time from inside the app (see{' '}
          <Link
            href="/privacy#deletion"
            className="text-[var(--tf-accent-text)] underline underline-offset-4 decoration-current/55 hover:decoration-current"
          >
            Exporting &amp; Deleting Your Data
          </Link>
          ). We may suspend accounts that actively abuse infrastructure or violate these terms.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">8. Operator &amp; Contact</h2>
        <ContactLinks isEn />
      </section>
    </>
  );
}

function TermsOfServiceVi() {
  return (
    <>
      <header className="space-y-1.5 pb-4 border-b border-[var(--tf-border)]">
        <h1 className="font-serif [font-optical-sizing:auto] text-2xl sm:text-[1.75rem] font-medium tracking-[-0.025em] leading-tight text-balance text-[var(--tf-text)]">Điều khoản sử dụng</h1>
        <p className="tf-text-sm text-[var(--tf-text-muted)]">
          Cập nhật lần cuối: {LEGAL_EFFECTIVE_DATE}
        </p>
        <p className="tf-text-body text-[var(--tf-text-secondary)] pt-1">
          Khi truy cập hoặc sử dụng {SITE_NAME}, bạn đồng ý với Điều khoản sử dụng này và{' '}
          <Link href="/privacy" className="text-[var(--tf-accent-text)] underline underline-offset-4 decoration-current/55 hover:decoration-current">
            Chính sách Quyền riêng tư, Cookie &amp; Lưu trữ
          </Link>
          .
        </p>
      </header>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">1. Độ tuổi sử dụng</h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          Bạn phải từ 13 tuổi trở lên (hoặc đủ độ tuổi tối thiểu để đồng ý sử dụng dịch vụ trực
          tuyến theo pháp luật tại quốc gia của bạn) để tạo tài khoản trên {SITE_NAME}.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">
          2. Dịch vụ miễn phí, không phí ẩn &amp; Hoàn tiền
        </h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          {SITE_NAME} được cung cấp hoàn toàn miễn phí, không có gói trả phí hay khoản phí ẩn
          nào. Vì không phát sinh thanh toán, chính sách thu phí và hoàn tiền không áp dụng. Mã
          nguồn được công khai theo Giấy phép MIT trên{' '}
          <a
            href={REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--tf-accent-text)] underline underline-offset-4 decoration-current/55 hover:decoration-current"
          >
            GitHub
          </a>
          .
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">3. Tài khoản &amp; Phiên tạm</h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          Bạn chịu trách nhiệm bảo mật thông tin đăng nhập của mình. Phiên tạm đám mây hoạt động
          ẩn danh và không thể khôi phục sau khi đăng xuất trừ khi bạn liên kết trước với tài
          khoản Google hoặc email.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">
          4. Nội dung của bạn &amp; Sử dụng hợp lệ
        </h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          Bạn giữ toàn quyền sở hữu đối với các liên kết, ghi chú, thẻ và dấu trang bạn lưu. Bạn
          đồng ý không lạm dụng các điểm cuối lấy thông tin trang hoặc dịch thuật của{' '}
          {SITE_NAME} (như gửi yêu cầu hàng loạt tự động, dò quét mạng nội bộ hoặc vượt giới hạn
          tần suất) và không dùng dịch vụ cho mục đích vi phạm pháp luật.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">
          5. Trang web &amp; Nội dung bên thứ ba
        </h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          {SITE_NAME} chỉ sắp xếp các liên kết và hình nền tùy chọn do bạn tự chọn. Chúng tôi
          không kiểm soát hay chịu trách nhiệm về nội dung, bản quyền hoặc tính khả dụng của các
          trang web và URL bên thứ ba đó.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">
          6. Tuyên bố miễn trừ &amp; Giới hạn trách nhiệm
        </h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          {SITE_NAME} được cung cấp &ldquo;nguyên trạng&rdquo; và &ldquo;theo khả năng sẵn
          có&rdquo;, không có cam kết bảo đảm hoạt động liên tục hay lưu giữ dữ liệu vĩnh viễn.
          Hãy sao lưu định kỳ các dấu trang quan trọng bằng tính năng Xuất dữ liệu tích hợp.
          Trong phạm vi tối đa pháp luật cho phép, {OPERATOR_NAME} không chịu trách nhiệm đối với
          các thiệt hại gián tiếp hoặc mất dữ liệu phát sinh từ việc sử dụng dịch vụ.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">7. Chấm dứt &amp; Xóa tài khoản</h2>
        <p className="tf-text-body text-[var(--tf-text-secondary)]">
          Bạn có thể ngừng sử dụng {SITE_NAME} và xóa vĩnh viễn dữ liệu cục bộ hoặc tài khoản
          đám mây bất cứ lúc nào ngay trong ứng dụng (xem mục{' '}
          <Link
            href="/privacy#deletion"
            className="text-[var(--tf-accent-text)] underline underline-offset-4 decoration-current/55 hover:decoration-current"
          >
            Xuất &amp; Xóa dữ liệu của bạn
          </Link>
          ). Chúng tôi có quyền tạm ngừng tài khoản nếu phát hiện hành vi lạm dụng hạ tầng hoặc
          vi phạm điều khoản này.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="tf-heading text-[var(--tf-text)]">8. Người vận hành &amp; Liên hệ</h2>
        <ContactLinks isEn={false} />
      </section>
    </>
  );
}
