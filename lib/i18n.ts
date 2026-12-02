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
    readingEstimateLabel: (minutes: number) => string;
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
      selectorAria: 'Giao diện tối',
      lightTitle: 'Chuyển sang giao diện sáng',
      darkTitle: 'Chuyển sang giao diện tối',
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
      readingEstimateLabel: (minutes) => `${minutes} phút đọc`,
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
      onlineSyncStatus: 'Đồng bộ Tab Group trực tuyến',
      accountSavedStatus: 'Đã lưu Tab Group theo tài khoản',
      signOut: 'Đăng xuất',
      signInBtn: 'Đăng nhập',
      signInBtnMobile: 'Đăng nhập',
      signInBtnTitle: 'Đăng nhập hoặc Đăng ký tài khoản để lưu Tab Group',
      guestBtn: 'Dùng thử',
      guestBtnMobile: 'Khách',
      guestBtnTitle: 'Dùng thử không cần tài khoản',
      guestModalBtn: 'Tiếp tục với tư cách khách',
      guestDisplayName: 'Khách (Guest)',
      guestAccountSubtext: 'Phiên khách',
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
      importTabGroupBtn: 'Import tab group',
      importTabGroupTitle:
        'Drop tabs or bookmark folders, or paste several URLs, to create a tab group',
      densityCompactLabel: 'Compact',
      densitySwitchToCompactTitle: 'Switch to one-line cards',
      densitySwitchToComfortableTitle: 'Switch to two-line cards',
    },
    theme: {
      selectorAria: 'Dark theme',
      lightTitle: 'Switch to light theme',
      darkTitle: 'Switch to dark theme',
    },
    sidebar: {
      ariaLabel: 'Tab groups sidebar',
      expandSidebar: 'Expand sidebar',
      collapseSidebar: 'Collapse sidebar',
      newGroup: 'New group',
      groupNameLabel: 'Group name',
      groupNamePlaceholder: 'e.g. Reading list',
      cancelNewGroup: 'Cancel new group',
      addTabGroup: 'Create group',
      allSavedTabs: 'All saved tabs',
      editGroupNameTitle: 'Click to rename',
      editGroupNameAria: (name) => `Rename group ${name}`,
      deleteGroupTitle: 'Delete group',
      deleteGroupAria: (name) => `Delete group ${name}`,
      confirmDeleteTitle: 'Delete group',
      closeConfirmAria: 'Close confirmation dialog',
      confirmDeletePromptPrefix: 'Delete',
      tabUnit: 'tabs',
      confirmDeleteWarning: (count) =>
        `Its ${count} saved tab${count === 1 ? '' : 's'} will be deleted too. This cannot be undone.`,
      cancel: 'Cancel',
      confirmDeleteBtn: 'Delete group',
      dropNewGroupLabel: 'Drop a tab here for a new group',
      dropNewGroupActive: 'Drop to create the group',
      dropNewGroupCollapsedTitle:
        'Drop tabs or a bookmark folder here to create a tab group',
      addSubfolderTitle: 'Add subgroup',
      addSubfolderAria: (parentName) => `Add subgroup inside ${parentName}`,
      parentGroupLabel: 'Inside group',
      topLevelGroupOption: 'None (top level)',
    },
    board: {
      dismissErrorAria: 'Dismiss error',
      tabGroupAria: (name) => `Tab group ${name}`,
      editGroupTitle: 'Click to rename',
      dragGroupTitle: 'Drag to reorder',
      changeColorAria: (name) => `Change color for ${name}`,
      changeColorTitle: 'Change color',
      setColorAria: (colorLabel) => `Set group color ${colorLabel}`,
      openAll: 'Open all',
      addLinkToGroupAria: (name) => `Add link to ${name}`,
      addLinkToGroupTitle: (name) => `Add link to ${name}`,
      groupActionsAria: (name) => `Actions for ${name}`,
      dropToAdd: (name) => `Drop to add to ${name}`,
      previewLinkAria: (title) => `Preview ${title}`,
      previewLinkTitle: 'Show preview',
      deleteLinkAria: (title) => `Delete ${title}`,
      dragLinkAria: (title) => `Drag to reorder ${title}`,
      bottomNavAria: 'Jump to tab group',
      scrollLeftAria: 'Scroll board left',
      scrollLeftTitle: 'Scroll left',
      scrollRightAria: 'Scroll board right',
      scrollRightTitle: 'Scroll right',
      emptyBoardTitle: 'Save your first tab',
      emptyBoardSubtext:
        'Drag tabs or bookmark folders here from Chrome, or press Ctrl/⌘+V to paste a list of URLs.',
      emptyBoardAddBtn: 'Add link',
      emptyBoardImportBtn: 'Import tab group',
      dropNewGroupTitle: 'Drop tabs for a new group',
      dropNewGroupSubtext:
        'Drag tabs or a bookmark folder from Chrome. You can rename the group right after.',
      dropNewGroupActive: 'Drop to create the group',
      defaultNewGroupName: 'New Tab Group',
      creatingGroupStatus: 'Creating group…',
      dismissNoticeAria: 'Dismiss notification',
      viewGroupBtn: 'View group',
      undoBtn: 'Undo',
      linkDeletedNotice: (title) => `Deleted "${title}".`,
      popupsBlockedNotice: (blocked) =>
        `Your browser blocked ${blocked} pop-up tab${blocked === 1 ? '' : 's'}. Allow pop-ups for this site to open them all.`,
      sameWebsiteGroupedNotice: (sourceLabel, groupName) =>
        `Grouped with other "${sourceLabel}" tabs in "${groupName}".`,
      bookmarkFolderDropAssistTitle: (groupName) =>
        `Created "${groupName}". Chrome doesn't share the links inside a closed bookmark folder, so bring them in one of these ways:`,
      bookmarkFolderDropAssistDesc:
        '(1) Open the folder on your bookmarks bar and drag the links into this group. (2) Open Bookmark Manager (Ctrl/⌘+Shift+O), select the folder, press Ctrl/⌘+A then Ctrl/⌘+C, and press Ctrl/⌘+V here. (3) Upload an exported bookmarks.html to import every folder.',
      bookmarkFolderDropPasteBtn: 'Paste from clipboard',
      bookmarkFolderDropUploadBtn: 'Upload bookmarks.html',
      boardDropZoneTitle: 'Drop tabs, a bookmark folder, or bookmarks.html',
      boardDropZoneSubtitle:
        'Each folder becomes its own tab group. Links you already saved are skipped.',
      readingEstimateLabel: (minutes) => `${minutes} min read`,
      colors: {
        blue: 'Sky blue',
        ocean: 'Ocean blue',
        indigo: 'Indigo',
        violet: 'Violet',
        purple: 'Purple',
        fuchsia: 'Fuchsia',
        pink: 'Soft pink',
        rose: 'Rose',
        crimson: 'Crimson',
        red: 'Red',
        coral: 'Coral',
        orange: 'Orange',
        amber: 'Amber',
        gold: 'Gold',
        yellow: 'Yellow',
        lime: 'Lime',
        green: 'Forest green',
        emerald: 'Emerald',
        mint: 'Mint',
        teal: 'Teal',
        cyan: 'Cyan',
        bronze: 'Bronze',
        slate: 'Slate',
        zinc: 'Warm grey',
      },
    },
    chromeImport: {
      modalTitle: 'Import a tab group',
      closeAria: 'Close import dialog',
      groupNameOptionalLabel:
        'Group name (optional, you can rename it after)',
      groupNameOptionalPlaceholder: 'e.g. Design research',
      colorLabel: 'Color',
      pasteInputLabel:
        'URLs or bookmark folder HTML',
      pasteInputPlaceholder:
        'https://github.com/...\nhttps://figma.com/...\n(or drop a bookmarks.html file here)',
      pasteDropHint:
        'You can also drop tabs, a folder of shortcuts, or bookmarks.html into the box.',
      pasteFromClipboardBtn: 'Paste from clipboard',
      uploadBookmarkFileBtn: 'Upload bookmarks.html',
      detectedTabsCount: (count) => `${count} tab${count === 1 ? '' : 's'} found`,
      detectedFoldersCount: (count) => `${count} bookmark folders`,
      detectedGroupName: (name) => `Group: ${name}`,
      createGroupSubmit: (count) =>
        count > 0 ? `Create group with ${count} tab${count === 1 ? '' : 's'}` : 'Create group',
      creatingBtn: 'Creating group…',
      errNoValidUrls:
        'No http:// or https:// links found. Paste at least one URL.',
      errChromeFolderBlocked:
        'Chrome doesn\'t share the links inside a bookmark folder dragged from the bookmarks bar. Press Ctrl+Shift+O, select the folder, press Ctrl+A then Ctrl+C, and click "Paste from clipboard". Or export bookmarks.html (⋮ menu, top right) and click "Upload bookmarks.html".',
      duplicateBatchAlert: (count, groupName) =>
        `${count} link${count === 1 ? ' is' : 's are'} already saved (in "${groupName}" or repeated in the list) and will be skipped.`,
      extBookmarkTipTitle: 'Importing a Chrome bookmark folder',
      extBookmarkTipDesc:
        'Quickest: open Bookmark Manager (Ctrl+Shift+O), click the folder, press Ctrl+A then Ctrl+C, and press Ctrl+V on the board. Every folder at once: in Bookmark Manager choose ⋮ › Export bookmarks, then drop the bookmarks.html file onto the board.',
    },
    emptyLane: {
      noLinksIn: (name) => `No links in ${name}`,
      subtext: 'Add a link or drag a tab here',
      pasteUrl: 'Paste URL',
      pasteUrlAria: (name) => `Paste URL into ${name}`,
      addLink: 'Add link',
      addLinkAria: (name) => `Add link to ${name}`,
      quickInputAria: (name) => `URL for ${name}`,
      quickInputPlaceholder: 'https://example.com/article',
      save: 'Save',
      saveQuickAria: (name: string) => `Save link to ${name}`,
      cancelQuickAria: 'Cancel',
      errEmptyUrl: 'Enter or paste a URL.',
      errSaveFailed: 'Couldn\'t save that URL. Check the address and try again.',
    },
    addModal: {
      title: 'Add link',
      closeAria: 'Close dialog',
      urlInputLabel: 'URL',
      urlPlaceholder: 'Paste or drop a URL',
      save: 'Save link',
      dropActiveHint: 'Drop to save',
      dropIdleHint: 'Drop a link here or press Enter',
      errEmptyUrl: 'Enter or drop a URL.',
      errInvalidDrop: 'Couldn\'t find a URL in what you dropped.',
    },
    auth: {
      loading: 'Loading…',
      accountFallback: 'Account',
      userFallback: 'TabFlow user',
      accountSyncTitle: 'Account and sync',
      onlineSyncStatus: 'Syncing across devices',
      accountSavedStatus: 'Saved to your account',
      signOut: 'Sign out',
      signInBtn: 'Sign in',
      signInBtnMobile: 'Sign in',
      signInBtnTitle: 'Sign in to keep your tab groups on every device',
      guestBtn: 'Try as guest',
      guestBtnMobile: 'Guest',
      guestBtnTitle: 'Start without an account',
      guestModalBtn: 'Continue as guest',
      guestDisplayName: 'Guest User',
      guestAccountSubtext: 'Guest session',
      switchAccountBtn: 'Sign in with Google or email',
      modalTitle: 'Sync your tab groups',
      closeModalAria: 'Close dialog',
      tabLogin: 'Sign in',
      tabRegister: 'Sign up',
      googleLogin: 'Continue with Google',
      googleRegister: 'Sign up with Google',
      orUseEmail: 'or use email',
      displayNameLabel: 'Display name',
      displayNamePlaceholder: 'Your name',
      emailLabel: 'Email',
      emailPlaceholder: 'you@example.com',
      passwordLabel: 'Password',
      confirmPasswordLabel: 'Confirm password',
      submitLogin: 'Sign in',
      submitRegister: 'Create account',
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
        'Incorrect email or password. If you used Google before, click "Forgot or set password?" to add a password for this email.',
      errEmailInUse:
        'This email is already registered (maybe through Google). Switch to Sign in, or click "Forgot or set password?" to set a password.',
      errInvalidEmail: 'That email address isn\'t valid.',
      errGenericAuth: 'Sign-in failed. Please try again.',
      forgotPasswordBtn: 'Forgot or set password?',
      errResetMissingEmail:
        'Enter your email address above first, then request the link.',
      resetEmailSent: (targetEmail) =>
        `We sent a password link to ${targetEmail}. Check your inbox (and spam) to set a password for email sign-in.`,
      setPasswordMenuBtn: 'Set or change password',
      setPasswordTitle: 'Set a password for this email',
      newPasswordPlaceholder: 'New password (6+ characters)',
      savePasswordBtn: 'Save password',
      sendResetLinkInsteadBtn: 'Email me a password link',
      passwordUpdatedSuccess:
        'Password saved. You can now sign in with Google or with your email and this password.',
      errRequiresRecentLogin:
        'For security, sign in again before changing the password, or click "Email me a password link" below.',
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
      triggerLabel: 'Search tabs',
      triggerTitle: 'Search (Ctrl/⌘+K)',
      dialogTitle: 'Search tabs',
      inputLabel: 'Search tabs or groups',
      inputPlaceholder: 'Title, site, YouTube channel, tag, or group',
      clearSearchAria: 'Clear search',
      closeAria: 'Close search',
      resultsAria: 'Search results',
      sectionGroups: 'Tab groups',
      sectionTabs: 'Saved tabs',
      sectionRecentTabs: 'Recent tabs',
      sectionActions: 'Actions',
      ungroupedLabel: 'Ungrouped',
      openExternalAria: (title) => `Open "${title}" in new tab`,
      openExternalTitle: 'Open in new tab',
      emptyWorkspaceTitle: 'Nothing to search yet',
      emptyWorkspaceDesc: 'Add a link or import a tab group, then find it here.',
      noResultsTitle: (query) => `No results for "${query}"`,
      noResultsDesc: 'Try part of a title, a site name, a channel, or a group name.',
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
      triggerTitle: 'Export as bookmarks.html or a JSON backup',
      menuAria: 'Export options',
      bookmarksHtmlLabel: 'Export bookmarks (.html)',
      bookmarksHtmlDesc: 'Import into Chrome, Edge, or Firefox',
      jsonBackupLabel: 'Export backup (.json)',
      jsonBackupDesc: 'Every group, link, and its details',
      emptyHint: 'Nothing to export yet.',
      exportedSuccess: 'Exported',
      exportFailed: 'Couldn\'t create the export file. Please try again.',
    },
  },
};
