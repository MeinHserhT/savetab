# TabFlow 🗂️

[English](#english) · [Tiếng Việt](#tiếng-việt)

---

## English

> For people with 87 open browser tabs who swear they're "definitely going to read that later."

**Try it live:** https://savetab.vercel.app/

TabFlow turns your chaotic browser tabs into a clean, drag-and-drop Kanban board so you can finally close those tabs without losing your mind (or your RAM).

### What it does

- **Drag, drop, done** — Toss tabs into color-coded columns with mouse, touch, or keyboard.
- **Auto-groups the same sites** — Hoarding 12 YouTube videos from the same channel? TabFlow neatly tucks them together.
- **Bulk import** — Paste a pile of URLs (`Ctrl/⌘+V`) or drop a Chrome `bookmarks.html` file.
- **Instant Undo** — Accidentally deleted a tab? Hit Undo before panic sets in.
- **Auto titles & CJK translation** — Grabs page titles, thumbnails, and video durations automatically, and translates Chinese/Japanese/Korean titles on the fly.
- **Guest or Cloud** — Use it right away in your browser (`localStorage`), or sign in with Google/Email to sync across devices with Firebase.
- **Dark & Light mode + VI / EN** — Easy on the eyes, in Vietnamese or English.

### Run it locally

```bash
git clone https://github.com/MeinHserhT/savetab.git
cd savetab
npm ci
npm run dev
```

Then open http://localhost:3000. No API keys or `.env` setup needed.

### Useful commands

```bash
npm test                               # Run unit tests
npm run predeploy:check                # Typecheck + lint + unit tests + production build
npm run clean                          # Remove .next, .next-dev, .test-dist, and tsbuildinfo
npm run start:standalone               # Run the standalone production server (.next/standalone/server.js)
firebase deploy --only firestore:rules # Deploy Firestore security rules updates separately
```

---

## Tiếng Việt

> Dành cho hội mở 87 tab trình duyệt và luôn tự nhủ: "Lát nữa chắc chắn mình sẽ đọc."

**Dùng thử ngay:** https://savetab.vercel.app/

TabFlow biến đống tab hỗn loạn của bạn thành bảng Kanban kéo-thả gọn gàng, để bạn mạnh dạn tắt bớt tab mà không mất link (và cứu luôn thanh RAM đang kêu cứu).

### Có gì hay?

- **Kéo, thả, xong** — Xếp tab vào từng cột đủ màu sắc bằng chuột, cảm ứng hay bàn phím đều mượt.
- **Tự gom cùng trang web** — Lưu tận 12 video YouTube từ cùng một kênh? TabFlow tự xếp gọn chúng vào chung một cụm.
- **Nhập hàng loạt** — Dán cả mớ link (`Ctrl/⌘+V`) hoặc thả thẳng file `bookmarks.html` từ Chrome vào là xong.
- **Hoàn tác tức thì** — Lỡ tay xoá nhầm tab quan trọng? Bấm Hoàn tác ngay trước khi kịp hoảng.
- **Tự lấy tiêu đề & dịch Trung/Nhật/Hàn** — Tự động lấy tiêu đề, ảnh xem trước, thời lượng video và dịch nhanh tiêu đề CJK.
- **Dùng ngay hoặc đồng bộ đám mây** — Dùng luôn không cần đăng nhập (lưu trên trình duyệt `localStorage`), hoặc đăng nhập Google/Email để đồng bộ nhiều thiết bị qua Firebase.
- **Giao diện Sáng / Tối + Tiếng Việt / Tiếng Anh** — Dịu mắt cả ngày lẫn đêm.

### Chạy trên máy cá nhân

```bash
git clone https://github.com/MeinHserhT/savetab.git
cd savetab
npm ci
npm run dev
```

Sau đó mở http://localhost:3000. Không cần API key hay file `.env`.

### Các lệnh hữu ích

```bash
npm test                               # Chạy unit test
npm run predeploy:check                # Kiểm tra TypeScript + lint + unit test + build production
npm run clean                          # Xoá bộ đệm .next, .next-dev, .test-dist và tsbuildinfo
npm run start:standalone               # Chạy bản build standalone (.next/standalone/server.js)
firebase deploy --only firestore:rules # Triển khai riêng cập nhật Firestore security rules
```

---

## Tech stack

Next.js 15 · React 19 · TypeScript · Tailwind CSS v4 · Zustand · `@dnd-kit` · Firebase
