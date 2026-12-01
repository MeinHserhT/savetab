import { TabGroupColor } from './types';

export type LanguageCode = 'vi' | 'en';

export interface Translations {
  header: {
    languageSelectorAria: string;
    langViLabel: string;
    langEnLabel: string;
    langViTitle: string;
    langEnTitle: string;
    importTabGroupBtn: string;
    importTabGroupTitle: string;
    densityCompactLabel: string;
    densitySwitchToCompactTitle: string;
    densitySwitchToComfortableTitle: string;
  };
  theme: {
    selectorAria: string;
    lightTitle: string;
    darkTitle: string;
  };
  sidebar: {
    ariaLabel: string;
    expandSidebar: string;
    collapseSidebar: string;
    newGroup: string;
    groupNameLabel: string;
    groupNamePlaceholder: string;
    cancelNewGroup: string;
    addTabGroup: string;
    allSavedTabs: string;
    editGroupNameTitle: string;
    editGroupNameAria: (name: string) => string;
    deleteGroupTitle: string;
    deleteGroupAria: (name: string) => string;
    confirmDeleteTitle: string;
    closeConfirmAria: string;
    confirmDeletePromptPrefix: string;
    tabUnit: string;
    confirmDeleteWarning: (count: number) => string;
    cancel: string;
    confirmDeleteBtn: string;
    dropNewGroupLabel: string;
    dropNewGroupActive: string;
    dropNewGroupCollapsedTitle: string;
    addSubfolderTitle: string;
    addSubfolderAria: (parentName: string) => string;
    parentGroupLabel: string;
    topLevelGroupOption: string;
  };
  board: {
    dismissErrorAria: string;
    tabGroupAria: (name: string) => string;
    editGroupTitle: string;
    dragGroupTitle: string;
    changeColorAria: (name: string) => string;
    changeColorTitle: string;
    setColorAria: (colorLabel: string) => string;
    openAll: string;
    addLinkToGroupAria: (name: string) => string;
    addLinkToGroupTitle: (name: string) => string;
    groupActionsAria: (name: string) => string;
    dropToAdd: (name: string) => string;
    previewLinkAria: (title: string) => string;
    previewLinkTitle: string;
    deleteLinkAria: (title: string) => string;
    dragLinkAria: (title: string) => string;
    bottomNavAria: string;
    scrollLeftAria: string;
    scrollLeftTitle: string;
    scrollRightAria: string;
    scrollRightTitle: string;
    emptyBoardTitle: string;
    emptyBoardSubtext: string;
    emptyBoardAddBtn: string;
    emptyBoardImportBtn: string;
    dropNewGroupTitle: string;
    dropNewGroupSubtext: string;
    dropNewGroupActive: string;
    dropNewGroupPasteHint: string;
    defaultNewGroupName: string;
    creatingGroupStatus: string;
    dismissNoticeAria: string;
    viewGroupBtn: string;
    undoBtn: string;
    linkDeletedNotice: (title: string) => string;
    popupsBlockedNotice: (blocked: number) => string;
    sameWebsiteGroupedNotice: (sourceLabel: string, groupName: string) => string;
    bookmarkFolderDropAssistTitle: (groupName: string) => string;
    bookmarkFolderDropAssistDesc: string;
    bookmarkFolderDropPasteBtn: string;
    bookmarkFolderDropUploadBtn: string;
    boardDropZoneTitle: string;
    boardDropZoneSubtitle: string;
    boardDropZoneBadge: string;
    readingEstimateLabel: (minutes: number) => string;
    ogCoverPlaceholderLabel: string;
    colors: Record<TabGroupColor, string>;
  };
  chromeImport: {
    modalTitle: string;
    closeAria: string;
    groupNameOptionalLabel: string;
    groupNameOptionalPlaceholder: string;
    colorLabel: string;
    pasteInputLabel: string;
    pasteInputPlaceholder: string;
    pasteDropHint: string;
    pasteFromClipboardBtn: string;
    uploadBookmarkFileBtn: string;
    detectedTabsCount: (count: number) => string;
    detectedFoldersCount: (count: number) => string;
    detectedGroupName: (name: string) => string;
    createGroupSubmit: (count: number) => string;
    creatingBtn: string;
    errNoValidUrls: string;
    errChromeFolderBlocked: string;
    duplicateBatchAlert: (count: number, groupName: string) => string;
    extBookmarkTipTitle: string;
    extBookmarkTipDesc: string;
  };
  emptyLane: {
    noLinksIn: (name: string) => string;
    subtext: string;
    pasteUrl: string;
    pasteUrlAria: (name: string) => string;
    addLink: string;
    addLinkAria: (name: string) => string;
    quickInputAria: (name: string) => string;
    quickInputPlaceholder: string;
    save: string;
    saveQuickAria: (name: string) => string;
    cancelQuickAria: string;
    errEmptyUrl: string;
    errSaveFailed: string;
  };
  addModal: {
    title: string;
    closeAria: string;
    urlInputLabel: string;
    urlPlaceholder: string;
    save: string;
    dropActiveHint: string;
    dropIdleHint: string;
    errEmptyUrl: string;
    errInvalidDrop: string;
  };
  auth: {
    loading: string;
    accountFallback: string;
    userFallback: string;
    accountSyncTitle: string;
    cloudSyncedTitle: string;
    accountSavedTitle: string;
    savedBadge: string;
    onlineSyncStatus: string;
    accountSavedStatus: string;
    signOut: string;
    signInBtn: string;
    signInBtnMobile: string;
    signInBtnTitle: string;
    guestBtn: string;
    guestBtnMobile: string;
    guestBtnTitle: string;
    guestModalBtn: string;
    guestDisplayName: string;
    guestAccountSubtext: string;
    switchAccountBtn: string;
    modalTitle: string;
    closeModalAria: string;
    tabLogin: string;
    tabRegister: string;
    googleLogin: string;
    googleRegister: string;
    orUseEmail: string;
    displayNameLabel: string;
    displayNamePlaceholder: string;
    emailLabel: string;
    emailPlaceholder: string;
    passwordLabel: string;
    confirmPasswordLabel: string;
    submitLogin: string;
    submitRegister: string;
    errPopupClosed: string;
    errPopupBlocked: string;
    errGoogleFailed: string;
    errGuestNotAllowed: string;
    confirmGuestSignOut: string;
    errMissingEmailPass: string;
    errMissingName: string;
    errShortPassword: string;
    errPasswordMismatch: string;
    errOperationNotAllowed: string;
    errInvalidCredential: string;
    errEmailInUse: string;
    errInvalidEmail: string;
    errGenericAuth: string;
    forgotPasswordBtn: string;
    errResetMissingEmail: string;
    resetEmailSent: (email: string) => string;
    setPasswordMenuBtn: string;
    setPasswordTitle: string;
    newPasswordPlaceholder: string;
    savePasswordBtn: string;
    sendResetLinkInsteadBtn: string;
    passwordUpdatedSuccess: string;
    errRequiresRecentLogin: string;
    errUnauthorizedDomain: (domain: string) => string;
    copyDomainBtn: string;
    domainCopiedBtn: string;
    openFirebaseDomainsLink: string;
  };
  storeErrors: {
    invalidUrl: string;
    invalidTabUpdate: string;
    deleteFailed: string;
    restoreFailed: string;
    addFailed: string;
    createGroupFailed: string;
    importGroupFailed: string;
    cloudSyncFailed: string;
    cloudSeedFailed: string;
    cloudSaveFailed: string;
  };
  commandPalette: {
    triggerLabel: string;
    triggerAria: string;
    triggerTitle: string;
    dialogTitle: string;
    inputLabel: string;
    inputPlaceholder: string;
    clearSearchAria: string;
    closeAria: string;
    resultsAria: string;
    sectionGroups: string;
    sectionTabs: string;
    sectionRecentTabs: string;
    sectionActions: string;
    ungroupedLabel: string;
    openExternalAria: (title: string) => string;
    openExternalTitle: string;
    emptyWorkspaceTitle: string;
    emptyWorkspaceDesc: string;
    noResultsTitle: (query: string) => string;
    noResultsDesc: string;
    resetSearchBtn: string;
    resultsSummary: (shown: number, total: number) => string;
    hintNavigate: string;
    hintJump: string;
    hintOpen: string;
    hintClose: string;
  };
  exportWorkspace: {
    triggerBtn: string;
    triggerAria: string;
    triggerTitle: string;
    menuAria: string;
    bookmarksHtmlLabel: string;
    bookmarksHtmlDesc: string;
    jsonBackupLabel: string;
    jsonBackupDesc: string;
    emptyHint: string;
    exportedSuccess: string;
    exportFailed: string;
  };
}

export const TRANSLATIONS: Record<LanguageCode, Translations> = {
  vi: {
    header: {
      languageSelectorAria: 'Chọn ngôn ngữ giao diện',
      langViLabel: 'VI',
      langEnLabel: 'EN',
      langViTitle: 'Tiếng Việt',
      langEnTitle: 'English (Tiếng Anh)',
      importTabGroupBtn: 'Nhập Tab Group',
      importTabGroupTitle:
        'Kéo thả tab/thư mục Bookmark hoặc dán nhanh nhiều URL để tạo Tab Group',
      densityCompactLabel: 'Gọn',
      densitySwitchToCompactTitle: 'Chuyển sang chế độ thẻ 1 dòng gọn',
      densitySwitchToComfortableTitle: 'Chuyển sang chế độ thẻ đầy đủ',
    },
    theme: {
      selectorAria: 'Chọn chế độ giao diện Sáng / Tối',
      lightTitle: 'Giao diện Sáng (#FFFAFF · #0A2463 · #3E92CC · #D8315B)',
      darkTitle:
        'Giao diện Tối (Đen #090A0D · Xám #12141A / #262A34 · Trắng ánh xanh #F0F7FF)',
    },
    sidebar: {
      ariaLabel: 'Danh sách nhóm tab',
      expandSidebar: 'Mở rộng thanh bên',
      collapseSidebar: 'Thu gọn thanh bên',
      newGroup: 'Nhóm mới',
      groupNameLabel: 'Tên nhóm',
      groupNamePlaceholder: 'VD: Tài liệu đọc thêm',
      cancelNewGroup: 'Huỷ tạo nhóm mới',
      addTabGroup: 'Tạo nhóm Tab',
      allSavedTabs: 'Tất cả tab đã lưu',
      editGroupNameTitle: 'Nhấn để đổi tên nhóm',
      editGroupNameAria: (name) => `Đổi tên nhóm ${name}`,
      deleteGroupTitle: 'Xoá nhóm này',
      deleteGroupAria: (name) => `Xoá nhóm ${name}`,
      confirmDeleteTitle: 'Xác nhận xoá nhóm',
      closeConfirmAria: 'Đóng hộp thoại xác nhận',
      confirmDeletePromptPrefix: 'Bạn có chắc chắn muốn xoá nhóm',
      tabUnit: 'tab',
      confirmDeleteWarning: (count) =>
        `Lưu ý: Toàn bộ ${count} tab đã lưu trong nhóm này cũng sẽ bị xoá vĩnh viễn.`,
      cancel: 'Huỷ',
      confirmDeleteBtn: 'Xoá nhóm',
      dropNewGroupLabel: 'Thả tab vào đây để tạo nhóm mới',
      dropNewGroupActive: 'Thả ngay để tạo Tab Group mới',
      dropNewGroupCollapsedTitle:
        'Kéo thả tab hoặc thư mục Bookmark vào đây để tạo Tab Group mới',
      addSubfolderTitle: 'Tạo thư mục con',
      addSubfolderAria: (parentName) => `Tạo thư mục con trong ${parentName}`,
      parentGroupLabel: 'Thuộc thư mục cha',
      topLevelGroupOption: 'Thư mục gốc (Cấp 1)',
    },
    board: {
      dismissErrorAria: 'Đóng thông báo lỗi',
      tabGroupAria: (name) => `Nhóm tab ${name}`,
      editGroupTitle: 'Nhấn để sửa tên nhóm',
      dragGroupTitle: 'Giữ và kéo để đổi vị trí nhóm tab',
      changeColorAria: (name) => `Đổi màu cho nhóm ${name}`,
      changeColorTitle: 'Đổi màu nhóm',
      setColorAria: (colorLabel) => `Chọn màu ${colorLabel}`,
      openAll: 'Mở tất cả',
      addLinkToGroupAria: (name) => `Thêm liên kết vào nhóm ${name}`,
      addLinkToGroupTitle: (name) => `Thêm liên kết vào ${name}`,
      groupActionsAria: (name) => `Tùy chọn cho nhóm ${name}`,
      dropToAdd: (name) => `Thả tab hoặc URL để thêm vào ${name}`,
      previewLinkAria: (title) => `Xem trước ${title}`,
      previewLinkTitle: 'Bật/tắt khung xem trước nhanh',
      deleteLinkAria: (title) => `Xoá ${title}`,
      dragLinkAria: (title) => `Kéo để sắp xếp ${title}`,
      bottomNavAria: 'Thanh chọn nhanh nhóm tab',
      scrollLeftAria: 'Cuộn bảng sang trái',
      scrollLeftTitle: 'Cuộn trái',
      scrollRightAria: 'Cuộn bảng sang phải',
      scrollRightTitle: 'Cuộn phải',
      emptyBoardTitle: 'Chưa có liên kết nào',
      emptyBoardSubtext:
        'Kéo thả tab hoặc thư mục Bookmark từ Chrome vào đây, hoặc nhấn Ctrl/⌘+V để dán nhiều URL và tạo Tab Group mới.',
      emptyBoardAddBtn: 'Thêm liên kết',
      emptyBoardImportBtn: 'Nhập Tab Group',
      dropNewGroupTitle: 'Thả để tạo Tab Group mới',
      dropNewGroupSubtext:
        'Kéo thả tab từ Chrome hoặc thư mục Bookmark vào đây để tự tạo nhóm mới và sửa tên ngay.',
      dropNewGroupActive: 'Thả ngay để tạo Tab Group mới!',
      dropNewGroupPasteHint: 'Hoặc nhấn Nhập Tab Group / Ctrl/⌘+V',
      defaultNewGroupName: 'Nhóm tab mới',
      creatingGroupStatus: 'Đang tạo Tab Group mới...',
      dismissNoticeAria: 'Đóng thông báo',
      viewGroupBtn: 'Xem nhóm',
      undoBtn: 'Hoàn tác',
      linkDeletedNotice: (title) => `Đã xoá "${title}".`,
      popupsBlockedNotice: (blocked) =>
        `Trình duyệt đã chặn ${blocked} tab bật lên, hãy cho phép pop-up cho trang này để mở tất cả.`,
      sameWebsiteGroupedNotice: (sourceLabel, groupName) =>
        `Cùng trang web/kênh "${sourceLabel}": đã tự động gộp vào nhóm "${groupName}".`,
      bookmarkFolderDropAssistTitle: (groupName) =>
        `Đã tạo cột nhóm "${groupName}". Cách lấy toàn bộ link từ thư mục Chrome:`,
      bookmarkFolderDropAssistDesc:
        'Do bảo mật của Google Chrome không gửi danh sách link khi kéo nguyên nút thư mục đóng từ Thanh dấu trang, bạn có thể: (1) Bấm mở thư mục trên Thanh dấu trang rồi kéo từng link vào cột vừa tạo; hoặc (2) Nhấn Ctrl/⌘+Shift+O (Quản lý dấu trang) → chọn thư mục → nhấn Ctrl/⌘+A, Ctrl/⌘+C rồi nhấn Ctrl/⌘+V vào đây; hoặc (3) Bấm "Chọn file bookmarks.html" để tự nhập và tách mọi thư mục.',
      bookmarkFolderDropPasteBtn: 'Dán từ Clipboard (Ctrl/⌘+V)',
      bookmarkFolderDropUploadBtn: 'Chọn file bookmarks.html',
      boardDropZoneTitle: 'Thả thư mục Bookmark, file bookmarks.html hoặc Tab vào bảng',
      boardDropZoneSubtitle:
        'Tự động nhận diện thư mục cha/con, tách riêng từng cột Tab Group và bỏ qua liên kết trùng lặp',
      boardDropZoneBadge: 'Hỗ trợ Thư mục · bookmarks.html · URL',
      readingEstimateLabel: (minutes) => `${minutes} phút đọc`,
      ogCoverPlaceholderLabel: 'Bản xem trước OpenGraph',
      colors: {
        blue: 'Xanh da trời',
        ocean: 'Xanh đại dương',
        indigo: 'Chàm',
        violet: 'Tím biếc',
        purple: 'Tím',
        fuchsia: 'Hồng cánh sen',
        pink: 'Hồng phấn',
        rose: 'Hồng đào',
        crimson: 'Đỏ thẫm',
        red: 'Đỏ tươi',
        coral: 'Cam san hô',
        orange: 'Cam',
        amber: 'Vàng hổ phách',
        gold: 'Vàng ánh kim',
        yellow: 'Vàng chanh',
        lime: 'Xanh cốm',
        green: 'Xanh lá',
        emerald: 'Xanh lục bảo',
        mint: 'Xanh bạc hà',
        teal: 'Xanh cổ vịt',
        cyan: 'Xanh lơ',
        bronze: 'Nâu đồng',
        slate: 'Xanh đá',
        zinc: 'Xám khói',
      },
    },
    chromeImport: {
      modalTitle: 'Nhập Tab Group vào TabFlow',
      closeAria: 'Đóng hộp thoại nhập Tab Group',
      groupNameOptionalLabel:
        'Tên nhóm (để trống để tự đặt tên & focus sửa ngay sau khi tạo)',
      groupNameOptionalPlaceholder: 'VD: Nghiên cứu UI/UX (tùy chọn)',
      colorLabel: 'Màu sắc nhóm',
      pasteInputLabel:
        'Dán danh sách URL hoặc dữ liệu thư mục Bookmark',
      pasteInputPlaceholder:
        'https://github.com/...\nhttps://figma.com/...\n(Hoặc kéo thả file bookmarks.html / thư mục từ máy tính vào ô này)',
      pasteDropHint:
        'Bạn có thể kéo thả trực tiếp các tab, thư mục chứa link trên máy hoặc file bookmarks.html vào ô trên.',
      pasteFromClipboardBtn: 'Dán từ Clipboard',
      uploadBookmarkFileBtn: 'Chọn file bookmarks.html',
      detectedTabsCount: (count) => `Phát hiện ${count} tab hợp lệ`,
      detectedFoldersCount: (count) => `${count} thư mục Bookmark`,
      detectedGroupName: (name) => `Tên nhóm nhận diện: ${name}`,
      createGroupSubmit: (count) =>
        count > 0 ? `Tạo Tab Group mới (${count} tab)` : 'Tạo Tab Group mới',
      creatingBtn: 'Đang tạo nhóm...',
      errNoValidUrls:
        'Chưa tìm thấy URL hợp lệ (http:// hoặc https://). Vui lòng dán ít nhất 1 liên kết.',
      errChromeFolderBlocked:
        'Chrome không gửi danh sách link khi kéo nguyên nút thư mục đóng từ Thanh dấu trang. Để nhập toàn bộ link trong thư mục chỉ mất 2 giây: nhấn Ctrl+Shift+O → chọn thư mục → nhấn Ctrl+A, Ctrl+C rồi bấm "Dán từ Clipboard", hoặc xuất file bookmarks.html (nút ⋮ góc phải) rồi bấm "Chọn file bookmarks.html"!',
      duplicateBatchAlert: (count, groupName) =>
        `Phát hiện ${count} liên kết trùng lặp (đã có trong nhóm "${groupName}" hoặc trùng nhau). Khi tạo nhóm, các bản trùng lặp sẽ không được thêm lại; tab đã lưu vẫn được giữ nguyên.`,
      extBookmarkTipTitle: '2 cách nhập nhanh thư mục Bookmark từ Chrome:',
      extBookmarkTipDesc:
        'Cách 1 (2 giây): Mở Quản lý dấu trang (Ctrl+Shift+O) → chọn thư mục → nhấn Ctrl+A, Ctrl+C rồi nhấn Ctrl+V vào bảng. Cách 2 (Tự tách mọi thư mục): Trong Ctrl+Shift+O bấm nút ⋮ (góc trên bên phải) → "Xuất dấu trang" → kéo thả file bookmarks.html thẳng vào bảng!',
    },
    emptyLane: {
      noLinksIn: (name) => `Chưa có liên kết trong ${name}`,
      subtext: 'Thêm liên kết mới hoặc kéo thả tab vào nhóm này',
      pasteUrl: 'Dán URL',
      pasteUrlAria: (name) => `Dán URL vào ${name}`,
      addLink: 'Thêm link',
      addLinkAria: (name) => `Thêm liên kết mới vào ${name}`,
      quickInputAria: (name) => `Nhập nhanh URL cho ${name}`,
      quickInputPlaceholder: 'https://example.com/bai-viet...',
      save: 'Lưu',
      saveQuickAria: (name: string) => `Lưu nhanh liên kết vào ${name}`,
      cancelQuickAria: 'Huỷ dán nhanh',
      errEmptyUrl: 'Vui lòng nhập hoặc dán một URL hợp lệ.',
      errSaveFailed: 'Không thể lưu URL. Vui lòng kiểm tra lại định dạng.',
    },
    addModal: {
      title: 'Thêm liên kết',
      closeAria: 'Đóng hộp thoại',
      urlInputLabel: 'Địa chỉ URL liên kết',
      urlPlaceholder: 'Dán hoặc kéo thả URL vào đây...',
      save: 'Lưu',
      dropActiveHint: 'Thả URL ngay để lưu tức thì',
      dropIdleHint: 'Kéo & thả liên kết bất kỳ vào ô này hoặc nhấn Enter',
      errEmptyUrl: 'Vui lòng nhập hoặc kéo thả một URL hợp lệ.',
      errInvalidDrop: 'Không đọc được URL hợp lệ từ mục vừa thả.',
    },
    auth: {
      loading: 'Đang tải...',
      accountFallback: 'Tài khoản',
      userFallback: 'Người dùng TabFlow',
      accountSyncTitle: 'Tài khoản & đồng bộ Tab Group',
      cloudSyncedTitle: 'Đã đồng bộ đám mây (Firestore)',
      accountSavedTitle: 'Đã lưu theo tài khoản',
      savedBadge: 'Đã lưu',
      onlineSyncStatus: 'Đồng bộ Tab Group trực tuyến',
      accountSavedStatus: 'Đã lưu Tab Group theo tài khoản',
      signOut: 'Đăng xuất',
      signInBtn: 'Đăng nhập',
      signInBtnMobile: 'Đăng nhập',
      signInBtnTitle: 'Đăng nhập hoặc Đăng ký tài khoản để lưu Tab Group',
      guestBtn: 'Guest Login',
      guestBtnMobile: 'Guest',
      guestBtnTitle: 'Đăng nhập nhanh với tư cách Khách (Firebase Guest)',
      guestModalBtn: 'Tiếp tục với tư cách Khách (Guest Login)',
      guestDisplayName: 'Khách (Guest)',
      guestAccountSubtext: 'Phiên Khách liên kết Firebase',
      switchAccountBtn: 'Đăng nhập tài khoản chính thức',
      modalTitle: 'Tài khoản TabFlow: Lưu trữ Tab Group',
      closeModalAria: 'Đóng hộp thoại',
      tabLogin: 'Đăng nhập',
      tabRegister: 'Đăng ký',
      googleLogin: 'Tiếp tục với tài khoản Google',
      googleRegister: 'Đăng ký nhanh bằng Google',
      orUseEmail: 'hoặc dùng Email',
      displayNameLabel: 'Tên hiển thị',
      displayNamePlaceholder: 'Nguyễn Văn A',
      emailLabel: 'Email',
      emailPlaceholder: 'ban@example.com',
      passwordLabel: 'Mật khẩu',
      confirmPasswordLabel: 'Xác nhận mật khẩu',
      submitLogin: 'Đăng nhập',
      submitRegister: 'Tạo tài khoản',
      errPopupClosed: 'Bạn đã đóng cửa sổ đăng nhập Google.',
      errPopupBlocked:
        'Trình duyệt đã chặn cửa sổ bật lên (popup). Vui lòng cho phép popup và thử lại.',
      errGoogleFailed: 'Không thể đăng nhập bằng Google. Vui lòng thử lại.',
      errGuestNotAllowed:
        'Phương thức Anonymous (Guest Login) chưa được bật trong Firebase Console. Vui lòng vào Firebase Console → Authentication → Sign-in method → Anonymous → Enable, hoặc bấm "Tiếp tục với tài khoản Google" ở trên.',
      errMissingEmailPass: 'Vui lòng nhập đầy đủ email và mật khẩu.',
      confirmGuestSignOut:
        'Bạn đang dùng tài khoản Khách. Sau khi đăng xuất sẽ không thể đăng nhập lại tài khoản này và các tab đã lưu trên đó sẽ mất vĩnh viễn. Hãy đăng nhập bằng Google trước để giữ lại. Vẫn đăng xuất?',
      errMissingName: 'Vui lòng nhập tên hiển thị của bạn.',
      errShortPassword: 'Mật khẩu phải có ít nhất 6 ký tự.',
      errPasswordMismatch: 'Mật khẩu xác nhận không khớp.',
      errOperationNotAllowed:
        'Phương thức Email/Mật khẩu chưa được bật trong Firebase Console. Bạn có thể bấm "Tiếp tục với tài khoản Google" ở trên để đăng nhập ngay, hoặc bật Email/Password trong Firebase Console (Authentication → Sign-in method → Email/Password).',
      errInvalidCredential:
        'Email hoặc mật khẩu không chính xác. (Nếu bạn từng đăng nhập bằng Google, hãy bấm "Quên / Đặt mật khẩu?" để tạo mật khẩu cho email này).',
      errEmailInUse:
        'Email này đã tồn tại (hoặc đã đăng nhập bằng Google). Hãy chuyển sang tab Đăng nhập hoặc bấm "Quên / Đặt mật khẩu?" để đặt mật khẩu.',
      errInvalidEmail: 'Địa chỉ email không hợp lệ.',
      errGenericAuth: 'Đã xảy ra lỗi khi xác thực. Vui lòng thử lại.',
      forgotPasswordBtn: 'Quên / Đặt mật khẩu?',
      errResetMissingEmail:
        'Vui lòng nhập địa chỉ Email ở ô trên trước khi bấm nhận link đặt mật khẩu.',
      resetEmailSent: (targetEmail) =>
        `Đã gửi link đặt mật khẩu tới ${targetEmail}. Vui lòng kiểm tra hộp thư (và mục Spam) để thiết lập mật khẩu đăng nhập bằng Email.`,
      setPasswordMenuBtn: 'Đặt / Đổi mật khẩu Email',
      setPasswordTitle: 'Thiết lập mật khẩu cho Email này',
      newPasswordPlaceholder: 'Mật khẩu mới (ít nhất 6 ký tự)',
      savePasswordBtn: 'Lưu mật khẩu',
      sendResetLinkInsteadBtn: 'Gửi link đặt mật khẩu qua Email',
      passwordUpdatedSuccess:
        'Đã lưu mật khẩu thành công! Từ giờ bạn có thể đăng nhập bằng cả Google hoặc Email & mật khẩu này.',
      errRequiresRecentLogin:
        'Phiên đăng nhập đã lâu. Vui lòng bấm "Gửi link đặt mật khẩu qua Email" bên dưới hoặc đăng nhập lại bằng Google để đổi mật khẩu trực tiếp.',
      errUnauthorizedDomain: (domain) =>
        `Tên miền "${domain}" chưa được thêm vào danh sách Authorized domains trong Firebase Authentication. Hãy sao chép tên miền bên dưới và thêm vào Firebase Console:`,
      copyDomainBtn: 'Sao chép tên miền',
      domainCopiedBtn: 'Đã sao chép!',
      openFirebaseDomainsLink: 'Mở Firebase Authorized Domains →',
    },
    storeErrors: {
      invalidUrl: 'URL không hợp lệ. Vui lòng kiểm tra lại đường dẫn.',
      invalidTabUpdate: 'Cập nhật tab không hợp lệ.',
      deleteFailed: 'Không thể xoá liên kết.',
      restoreFailed: 'Không thể khôi phục liên kết.',
      addFailed: 'Không thể lưu liên kết.',
      createGroupFailed: 'Không thể tạo nhóm tab.',
      importGroupFailed: 'Không thể nhập nhóm tab.',
      cloudSyncFailed: 'Đồng bộ đám mây bị gián đoạn. Thay đổi có thể chưa được lưu cho đến khi kết nối lại.',
      cloudSeedFailed: 'Không thể tải các tab khách lên đám mây. Chúng vẫn được giữ trong trình duyệt này.',
      cloudSaveFailed: 'Không thể lưu tab mới lên đám mây. Kiểm tra kết nối và thử lại.',
    },
    commandPalette: {
      triggerLabel: 'Tìm nhanh tab...',
      triggerAria: 'Tìm nhanh tab',
      triggerTitle: 'Tìm kiếm nhanh (Ctrl/⌘+K)',
      dialogTitle: 'Tìm kiếm nhanh TabFlow',
      inputLabel: 'Tìm tab hoặc nhóm tab',
      inputPlaceholder: 'Tìm theo tiêu đề, tên miền, kênh YouTube, thẻ, nhóm...',
      clearSearchAria: 'Xoá từ khoá tìm kiếm',
      closeAria: 'Đóng tìm kiếm nhanh',
      resultsAria: 'Kết quả tìm kiếm',
      sectionGroups: 'Nhóm tab',
      sectionTabs: 'Tab đã lưu',
      sectionRecentTabs: 'Tab gần đây',
      sectionActions: 'Thao tác nhanh',
      ungroupedLabel: 'Chưa phân nhóm',
      openExternalAria: (title) => `Mở "${title}" trong tab mới`,
      openExternalTitle: 'Mở trong tab mới',
      emptyWorkspaceTitle: 'Chưa có tab nào được lưu',
      emptyWorkspaceDesc: 'Thêm liên kết hoặc nhập Tab Group để tìm kiếm nhanh tại đây.',
      noResultsTitle: (query) => `Không tìm thấy kết quả cho "${query}"`,
      noResultsDesc: 'Thử từ khoá khác theo tiêu đề, tên miền, kênh hoặc tên nhóm.',
      resetSearchBtn: 'Xoá bộ lọc',
      resultsSummary: (shown, total) =>
        shown < total ? `Hiển thị ${shown}/${total} tab` : `${total} kết quả`,
      hintNavigate: 'di chuyển',
      hintJump: 'tới thẻ trên bảng',
      hintOpen: 'mở tab mới',
      hintClose: 'đóng',
    },
    exportWorkspace: {
      triggerBtn: 'Xuất dữ liệu',
      triggerAria: 'Xuất dữ liệu không gian làm việc',
      triggerTitle: 'Xuất bookmarks.html hoặc sao lưu JSON',
      menuAria: 'Tuỳ chọn xuất dữ liệu',
      bookmarksHtmlLabel: 'Xuất Chrome Bookmarks (.html)',
      bookmarksHtmlDesc: 'Định dạng Netscape HTML, nhập trực tiếp vào Chrome, Edge, Firefox',
      jsonBackupLabel: 'Sao lưu JSON (.json)',
      jsonBackupDesc: 'Bản sao lưu đầy đủ nhóm tab và siêu dữ liệu TabFlow',
      emptyHint: 'Chưa có tab hoặc nhóm nào để xuất.',
      exportedSuccess: 'Đã tải xuống!',
      exportFailed: 'Không thể tạo tệp xuất dữ liệu. Vui lòng thử lại.',
    },
  },
  en: {
    header: {
      languageSelectorAria: 'Select interface language',
      langViLabel: 'VI',
      langEnLabel: 'EN',
      langViTitle: 'Tiếng Việt (Vietnamese)',
      langEnTitle: 'English',
      importTabGroupBtn: 'Import Tab Group',
      importTabGroupTitle:
        'Drag & drop tabs/Bookmark folders or paste multiple URLs to create a Tab Group',
      densityCompactLabel: 'Compact',
      densitySwitchToCompactTitle: 'Switch to compact 1-line card view',
      densitySwitchToComfortableTitle: 'Switch to comfortable card view',
    },
    theme: {
      selectorAria: 'Select Light or Dark theme mode',
      lightTitle: 'Light Theme (#FFFAFF · #0A2463 · #3E92CC · #D8315B)',
      darkTitle:
        'Dark Theme (Black #090A0D · Slate #12141A / #262A34 · Ice White #F0F7FF)',
    },
    sidebar: {
      ariaLabel: 'Tab Groups sidebar',
      expandSidebar: 'Expand sidebar',
      collapseSidebar: 'Collapse sidebar',
      newGroup: 'New Group',
      groupNameLabel: 'Group Name',
      groupNamePlaceholder: 'e.g. Reading List',
      cancelNewGroup: 'Cancel new group',
      addTabGroup: 'Add Tab Group',
      allSavedTabs: 'All Saved Tabs',
      editGroupNameTitle: 'Click to edit group name',
      editGroupNameAria: (name) => `Edit group name ${name}`,
      deleteGroupTitle: 'Delete this group',
      deleteGroupAria: (name) => `Delete group ${name}`,
      confirmDeleteTitle: 'Confirm Delete Group',
      closeConfirmAria: 'Close confirmation dialog',
      confirmDeletePromptPrefix: 'Are you sure you want to delete group',
      tabUnit: 'tabs',
      confirmDeleteWarning: (count) =>
        `Note: All ${count} saved tab(s) inside this group will also be permanently deleted.`,
      cancel: 'Cancel',
      confirmDeleteBtn: 'Delete Group',
      dropNewGroupLabel: 'Drop tab here to create new group',
      dropNewGroupActive: 'Drop now to create new Tab Group',
      dropNewGroupCollapsedTitle:
        'Drag & drop tabs or a Bookmark folder here to create a new Tab Group',
      addSubfolderTitle: 'Add nested subfolder',
      addSubfolderAria: (parentName) => `Add subfolder inside ${parentName}`,
      parentGroupLabel: 'Parent Folder',
      topLevelGroupOption: 'Root Level (Top Folder)',
    },
    board: {
      dismissErrorAria: 'Dismiss error',
      tabGroupAria: (name) => `Tab group ${name}`,
      editGroupTitle: 'Click to edit group name',
      dragGroupTitle: 'Hold and drag to reorder tab group',
      changeColorAria: (name) => `Change color for ${name}`,
      changeColorTitle: 'Change group color',
      setColorAria: (colorLabel) => `Set group color ${colorLabel}`,
      openAll: 'Open all',
      addLinkToGroupAria: (name) => `Add link to ${name}`,
      addLinkToGroupTitle: (name) => `Add link to ${name}`,
      groupActionsAria: (name) => `Actions for ${name}`,
      dropToAdd: (name) => `Drop tab or URL to add to ${name}`,
      previewLinkAria: (title) => `Preview ${title}`,
      previewLinkTitle: 'Toggle quick preview card',
      deleteLinkAria: (title) => `Delete ${title}`,
      dragLinkAria: (title) => `Drag to reorder ${title}`,
      bottomNavAria: 'Bottom tab group selection',
      scrollLeftAria: 'Scroll board left',
      scrollLeftTitle: 'Scroll left',
      scrollRightAria: 'Scroll board right',
      scrollRightTitle: 'Scroll right',
      emptyBoardTitle: 'No saved links yet',
      emptyBoardSubtext:
        'Drag & drop tabs or Bookmark folders from Chrome here, or press Ctrl/⌘+V to paste multiple URLs and create a new Tab Group.',
      emptyBoardAddBtn: 'Add Link',
      emptyBoardImportBtn: 'Import Tab Group',
      dropNewGroupTitle: 'Drop to create new Tab Group',
      dropNewGroupSubtext:
        'Drag & drop tabs from Chrome or Bookmark folders here to create a group and rename immediately.',
      dropNewGroupActive: 'Drop now to create new Tab Group!',
      dropNewGroupPasteHint: 'Or click Import Tab Group / Ctrl/⌘+V',
      defaultNewGroupName: 'New Tab Group',
      creatingGroupStatus: 'Creating new Tab Group...',
      dismissNoticeAria: 'Dismiss notification',
      viewGroupBtn: 'View group',
      undoBtn: 'Undo',
      linkDeletedNotice: (title) => `Deleted "${title}".`,
      popupsBlockedNotice: (blocked) =>
        `Browser blocked ${blocked} pop-up tab${blocked === 1 ? '' : 's'}. Allow pop-ups for this site to open all links.`,
      sameWebsiteGroupedNotice: (sourceLabel, groupName) =>
        `Same website/channel "${sourceLabel}" detected, automatically grouped into "${groupName}".`,
      bookmarkFolderDropAssistTitle: (groupName) =>
        `Created group "${groupName}". How to import all links from a Chrome Bookmark folder:`,
      bookmarkFolderDropAssistDesc:
        'Because Google Chrome security blocks web pages from reading inside a closed Bookmark Bar folder during drag-and-drop, you can: (1) Click the folder on your Bookmark Bar and drag individual links into this new column; or (2) Open Bookmark Manager (Ctrl/⌘+Shift+O) → select the folder → press Ctrl/⌘+A, Ctrl/⌘+C, then press Ctrl/⌘+V here; or (3) Click "Upload bookmarks.html" to auto-import all folders.',
      bookmarkFolderDropPasteBtn: 'Paste from Clipboard (Ctrl/⌘+V)',
      bookmarkFolderDropUploadBtn: 'Upload bookmarks.html',
      boardDropZoneTitle: 'Drop Bookmark folder, bookmarks.html file, or Tabs onto the board',
      boardDropZoneSubtitle:
        'Automatically detects folders & subfolders, splits into dedicated Tab Group columns, and skips duplicate links',
      boardDropZoneBadge: 'Folders · bookmarks.html · URLs Supported',
      readingEstimateLabel: (minutes) => `${minutes}m read`,
      ogCoverPlaceholderLabel: 'OpenGraph Preview',
      colors: {
        blue: 'Sky Blue',
        ocean: 'Ocean Blue',
        indigo: 'Indigo',
        violet: 'Violet',
        purple: 'Purple',
        fuchsia: 'Fuchsia',
        pink: 'Soft Pink',
        rose: 'Rose',
        crimson: 'Crimson',
        red: 'Red',
        coral: 'Coral',
        orange: 'Orange',
        amber: 'Amber',
        gold: 'Gold',
        yellow: 'Yellow',
        lime: 'Lime',
        green: 'Forest Green',
        emerald: 'Emerald',
        mint: 'Mint',
        teal: 'Teal',
        cyan: 'Cyan',
        bronze: 'Bronze',
        slate: 'Slate',
        zinc: 'Warm Grey',
      },
    },
    chromeImport: {
      modalTitle: 'Import Tab Group into TabFlow',
      closeAria: 'Close Tab Group import modal',
      groupNameOptionalLabel:
        'Group Name (leave blank to auto-name & focus inline rename upon creation)',
      groupNameOptionalPlaceholder: 'e.g. Design Research (optional)',
      colorLabel: 'Group Color',
      pasteInputLabel:
        'Paste URLs or Bookmark folder HTML',
      pasteInputPlaceholder:
        'https://github.com/...\nhttps://figma.com/...\n(Or drag & drop a bookmarks.html file / computer folder into this box)',
      pasteDropHint:
        'You can drag & drop tabs, local shortcut folders, or a bookmarks.html file directly into the box above.',
      pasteFromClipboardBtn: 'Paste from Clipboard',
      uploadBookmarkFileBtn: 'Upload bookmarks.html',
      detectedTabsCount: (count) => `Detected ${count} valid tab(s)`,
      detectedFoldersCount: (count) => `${count} Bookmark folders`,
      detectedGroupName: (name) => `Detected group name: ${name}`,
      createGroupSubmit: (count) =>
        count > 0 ? `Create New Tab Group (${count} tabs)` : 'Create New Tab Group',
      creatingBtn: 'Creating group...',
      errNoValidUrls:
        'No valid URLs (http:// or https://) found. Please paste at least one link.',
      errChromeFolderBlocked:
        'Chrome does not send child URLs when dragging a closed folder icon directly from the Bookmark Bar. To import all links in 2 seconds: press Ctrl+Shift+O → select the folder → press Ctrl+A, Ctrl+C and click "Paste from Clipboard", or export bookmarks.html (top-right ⋮ menu) and click "Upload bookmarks.html"!',
      duplicateBatchAlert: (count, groupName) =>
        `Detected ${count} duplicate link(s) (already in group "${groupName}" or duplicated in list). Duplicates will not be added again; your saved tabs are kept.`,
      extBookmarkTipTitle: '2 Quick Ways to Import Chrome Bookmark Folders:',
      extBookmarkTipDesc:
        'Method 1 (2 sec): Open Bookmark Manager (Ctrl+Shift+O) → click the folder → press Ctrl+A, Ctrl+C, then press Ctrl+V on the board. Method 2 (Auto-split all folders): In Ctrl+Shift+O click ⋮ (top-right) → "Export bookmarks" → drag & drop bookmarks.html directly onto the board!',
    },
    emptyLane: {
      noLinksIn: (name) => `No links in ${name}`,
      subtext: 'Add a new link or drag a tab into this group',
      pasteUrl: 'Paste URL',
      pasteUrlAria: (name) => `Paste URL into ${name}`,
      addLink: 'Add Link',
      addLinkAria: (name) => `Add new link to ${name}`,
      quickInputAria: (name) => `Quick URL input for ${name}`,
      quickInputPlaceholder: 'https://example.com/article...',
      save: 'Save',
      saveQuickAria: (name: string) => `Save quick link to ${name}`,
      cancelQuickAria: 'Cancel quick paste',
      errEmptyUrl: 'Please enter or paste a valid URL.',
      errSaveFailed: 'Could not save URL. Check the domain format.',
    },
    addModal: {
      title: 'Add Link',
      closeAria: 'Close modal',
      urlInputLabel: 'Link URL',
      urlPlaceholder: 'Paste or drag & drop URL here...',
      save: 'Save',
      dropActiveHint: 'Drop URL now to save immediately',
      dropIdleHint: 'Drag & drop any link into this box or press Enter',
      errEmptyUrl: 'Please enter or drop a valid URL.',
      errInvalidDrop: 'Could not read a valid URL from the dropped item.',
    },
    auth: {
      loading: 'Loading...',
      accountFallback: 'Account',
      userFallback: 'TabFlow User',
      accountSyncTitle: 'Account & Tab Group Sync',
      cloudSyncedTitle: 'Cloud synced (Firestore)',
      accountSavedTitle: 'Saved to account',
      savedBadge: 'Saved',
      onlineSyncStatus: 'Live Tab Group cloud sync',
      accountSavedStatus: 'Saved to your account',
      signOut: 'Sign out',
      signInBtn: 'Sign in',
      signInBtnMobile: 'Sign in',
      signInBtnTitle: 'Sign in or Sign up to save your Tab Groups',
      guestBtn: 'Guest Login',
      guestBtnMobile: 'Guest',
      guestBtnTitle: 'Quick sign in as Guest (Firebase Anonymous Auth)',
      guestModalBtn: 'Continue as Guest (Firebase Guest Login)',
      guestDisplayName: 'Guest User',
      guestAccountSubtext: 'Firebase-linked Guest session',
      switchAccountBtn: 'Sign in with Google / Email',
      modalTitle: 'TabFlow Account: Save Tab Groups',
      closeModalAria: 'Close dialog',
      tabLogin: 'Sign In',
      tabRegister: 'Sign Up',
      googleLogin: 'Continue with Google',
      googleRegister: 'Quick sign up with Google',
      orUseEmail: 'or use Email',
      displayNameLabel: 'Display name',
      displayNamePlaceholder: 'Alex Rivera',
      emailLabel: 'Email',
      emailPlaceholder: 'you@example.com',
      passwordLabel: 'Password',
      confirmPasswordLabel: 'Confirm password',
      submitLogin: 'Sign In',
      submitRegister: 'Create Account',
      errPopupClosed: 'Google sign-in popup was closed.',
      errPopupBlocked:
        'Browser blocked the sign-in popup. Please allow popups and try again.',
      errGoogleFailed: 'Could not sign in with Google. Please try again.',
      errGuestNotAllowed:
        'Anonymous (Guest) sign-in is not enabled in Firebase Console yet. Enable it in Firebase Console → Authentication → Sign-in method → Anonymous → Enable, or click "Continue with Google" above.',
      errMissingEmailPass: 'Please enter both your email and password.',
      confirmGuestSignOut:
        'You are using a Guest account. After signing out you cannot sign back in to it, and the tabs saved in it will be lost permanently. Sign in with Google first to keep them. Sign out anyway?',
      errMissingName: 'Please enter your display name.',
      errShortPassword: 'Password must be at least 6 characters.',
      errPasswordMismatch: 'Confirmation password does not match.',
      errOperationNotAllowed:
        'Email/Password sign-in is not enabled in Firebase Console yet. Click "Continue with Google" above to sign in right away, or enable Email/Password in Firebase Console (Authentication → Sign-in method → Email/Password).',
      errInvalidCredential:
        'Incorrect email or password. (If you previously signed in with Google, click "Forgot / Set password?" to create a password for this email).',
      errEmailInUse:
        'This email is already registered (or signed in via Google). Switch to Sign In or click "Forgot / Set password?" to set a password.',
      errInvalidEmail: 'Invalid email address.',
      errGenericAuth: 'Authentication failed. Please try again.',
      forgotPasswordBtn: 'Forgot / Set password?',
      errResetMissingEmail:
        'Please enter your Email address above before requesting a password setup link.',
      resetEmailSent: (targetEmail) =>
        `Password setup link sent to ${targetEmail}. Check your inbox (and Spam folder) to set a password for Email login.`,
      setPasswordMenuBtn: 'Set / Change Email Password',
      setPasswordTitle: 'Set a password for this Email',
      newPasswordPlaceholder: 'New password (at least 6 chars)',
      savePasswordBtn: 'Save password',
      sendResetLinkInsteadBtn: 'Send password setup link via Email',
      passwordUpdatedSuccess:
        'Password saved! You can now sign in using either Google or your Email & this password.',
      errRequiresRecentLogin:
        'Session is too old for direct change. Click "Send password setup link via Email" below or sign in with Google again.',
      errUnauthorizedDomain: (domain) =>
        `The domain "${domain}" is not in Firebase Authorized domains yet. Copy the domain below and add it in Firebase Console:`,
      copyDomainBtn: 'Copy domain',
      domainCopiedBtn: 'Copied!',
      openFirebaseDomainsLink: 'Open Firebase Authorized Domains →',
    },
    storeErrors: {
      invalidUrl: 'Invalid URL. Please check the address and try again.',
      invalidTabUpdate: 'Invalid tab update.',
      deleteFailed: 'Failed to delete link.',
      restoreFailed: 'Failed to restore link.',
      addFailed: 'Failed to save link.',
      createGroupFailed: 'Failed to create tab group.',
      importGroupFailed: 'Failed to import tab group.',
      cloudSyncFailed: 'Cloud sync paused. Changes may not sync until reconnected.',
      cloudSeedFailed: 'Could not upload guest tabs to cloud. They are still kept in this browser.',
      cloudSaveFailed: 'Could not save the new tab to the cloud. Check your connection and try again.',
    },
    commandPalette: {
      triggerLabel: 'Search tabs...',
      triggerAria: 'Search tabs',
      triggerTitle: 'Quick search (Ctrl/⌘+K)',
      dialogTitle: 'TabFlow Quick Search',
      inputLabel: 'Search tabs or groups',
      inputPlaceholder: 'Search by title, domain, YouTube channel, tags, or group...',
      clearSearchAria: 'Clear search query',
      closeAria: 'Close quick search',
      resultsAria: 'Search results',
      sectionGroups: 'Tab Groups',
      sectionTabs: 'Saved Tabs',
      sectionRecentTabs: 'Recent Tabs',
      sectionActions: 'Quick Actions',
      ungroupedLabel: 'Ungrouped',
      openExternalAria: (title) => `Open "${title}" in new tab`,
      openExternalTitle: 'Open in new tab',
      emptyWorkspaceTitle: 'No saved tabs yet',
      emptyWorkspaceDesc: 'Add a link or import a Tab Group to search them here.',
      noResultsTitle: (query) => `No results for "${query}"`,
      noResultsDesc: 'Try another keyword matching a title, domain, channel, or group name.',
      resetSearchBtn: 'Clear search',
      resultsSummary: (shown, total) =>
        shown < total
          ? `Showing ${shown} of ${total} tabs`
          : `${total} result${total === 1 ? '' : 's'}`,
      hintNavigate: 'navigate',
      hintJump: 'jump to card',
      hintOpen: 'open tab',
      hintClose: 'close',
    },
    exportWorkspace: {
      triggerBtn: 'Export',
      triggerAria: 'Export workspace',
      triggerTitle: 'Export bookmarks.html or JSON backup',
      menuAria: 'Export options',
      bookmarksHtmlLabel: 'Export Chrome Bookmarks (.html)',
      bookmarksHtmlDesc: 'Netscape HTML format, importable into Chrome, Edge, and Firefox',
      jsonBackupLabel: 'Export JSON Backup (.json)',
      jsonBackupDesc: 'Full TabFlow backup of folders, links, and metadata',
      emptyHint: 'No tabs or groups to export yet.',
      exportedSuccess: 'Exported!',
      exportFailed: 'Could not generate export file. Please try again.',
    },
  },
};
