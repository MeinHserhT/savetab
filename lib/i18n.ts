import { TabGroupColor } from './types';

export type LanguageCode = 'vi' | 'en';

export interface Translations {
  meta: {
    title: string;
  };
  header: {
    skipToWorkspace: string;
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
    cardDensityAria: string;
    cardDensityRichShort: string;
    cardDensityCompactShort: string;
    backgroundBtn: string;
    backgroundTitle: string;
    backgroundCustomHint: string;
    toolsMenuBtn: string;
    toolsMenuAria: string;
    toolsMenuSectionWorkspace: string;
    toolsMenuSectionAppearance: string;
    densityMenuLabel: string;
    densityOnState: string;
    densityOffState: string;
    languageLabel: string;
  };
  theme: {
    selectorAria: string;
    lightLabel: string;
    darkLabel: string;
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
    renameGroupBtn: string;
    deleteGroupTitle: string;
    deleteGroupAria: (name: string) => string;
    confirmDeleteTitle: string;
    closeConfirmAria: string;
    confirmDeletePromptPrefix: string;
    tabUnitSingular: string;
    tabUnit: string;
    formatTabCount: (count: number) => string;
    confirmDeleteWarning: (count: number) => string;
    deleteSubgroupsWarning: (subgroupCount: number, totalTabCount: number) => string;
    subgroupCountLabel: (count: number) => string;
    maxDepthReached: string;
    cancel: string;
    confirmDeleteBtn: string;
    dropNewGroupLabel: string;
    dropNewGroupActive: string;
    dropNewGroupCollapsedTitle: string;
    addSubfolderTitle: string;
    addSubfolderAria: (parentName: string) => string;
    expandGroupAria: (name: string) => string;
    collapseGroupAria: (name: string) => string;
    addingGroup: string;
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
    openAllCount: (count: number) => string;
    confirmOpenAllTitle: string;
    confirmOpenAllBody: (count: number, groupName: string) => string;
    confirmOpenAllBtn: (count: number) => string;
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
    cloudLoadErrorTitle: string;
    cloudLoadErrorSubtext: string;
    dropNewGroupTitle: string;
    dropNewGroupSubtext: string;
    dropNewGroupActive: string;
    defaultNewGroupName: string;
    defaultSavedGroupName: string;
    ungroupedGroupTitle: string;
    creatingGroupStatus: string;
    dismissNoticeAria: string;
    viewGroupBtn: string;
    undoBtn: string;
    undoShortcutHint: string;
    linkDeletedNotice: (title: string) => string;
    linkRestoredFallbackNotice: (title: string, folderName: string) => string;
    bulkImportSummaryNotice: (
      addedCount: number,
      skippedCount: number,
      groupName: string
    ) => string;
    backupImportedNotice: (
      addedFolders: number,
      addedLinks: number,
      skippedCount: number
    ) => string;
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
    detectedBackupSummary: (folderCount: number, linkCount: number) => string;
    createGroupSubmit: (count: number) => string;
    restoreBackupSubmit: string;
    creatingBtn: string;
    errNoValidUrls: string;
    errClipboardBlocked: string;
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
    saving: string;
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
    saving: string;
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
    syncPausedStatus: string;
    retrySyncBtn: string;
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
    confirmGuestSignOutTitle: string;
    confirmGuestSignOut: string;
    confirmGuestSignOutBtn: string;
    errMissingEmailPass: string;
    errMissingName: string;
    errShortPassword: string;
    errPasswordMismatch: string;
    errOperationNotAllowed: string;
    errInvalidCredential: string;
    errEmailInUse: string;
    errInvalidEmail: string;
    errNetworkFailed: string;
    errTooManyRequests: string;
    errUserDisabled: string;
    errAccountExistsDifferentCredential: string;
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
    errCopyDomainFailed: string;
    errSessionResumeFailed: string;
    errSignOutFailed: string;
    syncConnectingStatus: string;
    retryingSyncBtn: string;
    enteringGuest: string;
    signingIn: string;
    creatingAccount: string;
    signingOut: string;
    savingPasswordBtn: string;
    openFirebaseDomainsLink: string;
  };
  storeErrors: {
    invalidUrl: string;
    urlTooLong: string;
    invalidTabUpdate: string;
    deleteFailed: string;
    restoreFailed: string;
    addFailed: string;
    emptyGroupName: string;
    createGroupFailed: string;
    updateGroupFailed: string;
    deleteGroupFailed: string;
    importGroupFailed: string;
    backupImportFailed: string;
    reorderFailed: string;
    invalidFolderMove: string;
    cloudSyncFailed: string;
    cloudSeedFailed: string;
    cloudSaveFailed: string;
    guestStorageBlocked: string;
    guestSaveFailed: string;
    guestStorageCorrupt: (quarantineKey: string) => string;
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
  background: {
    modalTitle: string;
    closeAria: string;
    previewAria: string;
    previewSolidLabel: string;
    presetsLabel: string;
    presetCrimsonCitadel: string;
    presetCrimsonShrine: string;
    presetInkPeaks: string;
    presetNone: string;
    customSectionLabel: string;
    uploadBtn: string;
    uploadDropActive: string;
    uploadHint: string;
    uploadedLabel: string;
    useUploadedBtn: string;
    removeUploadedAria: string;
    processingUpload: string;
    urlLabel: string;
    urlPlaceholder: string;
    applyUrlBtn: string;
    checkingUrlBtn: string;
    adjustSectionLabel: string;
    dimLabel: string;
    blurLabel: string;
    groupTransparencyLabel: string;
    fitLabel: string;
    fitCover: string;
    fitContain: string;
    resetBtn: string;
    doneBtn: string;
    commandLabel: string;
    commandDesc: string;
    errInvalidFileType: string;
    errFileTooLarge: string;
    errVideoTooLarge: string;
    errDecodeFailed: string;
    errUrlEmpty: string;
    errUrlHttpsOnly: string;
    errUrlTooLong: string;
    errUrlInvalid: string;
    errUrlLoadFailed: string;
    errRuntimeLoad: string;
    storageSessionOnlyNotice: string;
    pauseMotionLabel: string;
    pauseMotionDesc: string;
    pauseMotionPausedState: string;
    pauseMotionPlayingState: string;
  };
  errors: {
    pageErrorTitle: string;
    pageErrorDescription: string;
    retryBtn: string;
    backToWorkspace: string;
    notFoundTitle: string;
    notFoundDescription: string;
    modalLoadErrorTitle: string;
    modalLoadErrorDescription: string;
    modalCloseBtn: string;
    modalCloseAria: string;
    modalLoadingStatus: string;
  };
  dnd: {
    screenReaderInstructions: string;
    tabItem: (title: string) => string;
    groupItem: (name: string) => string;
    newGroupTarget: string;
    fallbackItem: string;
    onDragStart: (itemLabel: string) => string;
    onDragOver: (itemLabel: string, targetLabel: string | null) => string;
    onDragEnd: (itemLabel: string, targetLabel: string | null) => string;
    onDragCancel: (itemLabel: string) => string;
  };
}

export const TRANSLATIONS: Record<LanguageCode, Translations> = {
  vi: {
    meta: {
      title: 'TabFlow: lưu và sắp xếp tab trình duyệt dạng Kanban',
    },
    header: {
      skipToWorkspace: 'Tới bảng làm việc',
      languageSelectorAria: 'Chọn ngôn ngữ giao diện',
      langViLabel: 'VI',
      langEnLabel: 'EN',
      langViTitle: 'Tiếng Việt',
      langEnTitle: 'English (Tiếng Anh)',
      importTabGroupBtn: 'Nhập nhóm tab',
      importTabGroupTitle:
        'Kéo thả tab, thư mục dấu trang hoặc dán nhiều URL để tạo nhóm tab',
      densityCompactLabel: 'Gọn',
      densitySwitchToCompactTitle: 'Chuyển sang chế độ thẻ 1 dòng gọn',
      densitySwitchToComfortableTitle: 'Chuyển sang chế độ thẻ đầy đủ',
      cardDensityAria: 'Chế độ hiển thị thẻ',
      cardDensityRichShort: 'Đầy đủ',
      cardDensityCompactShort: 'Gọn',
      backgroundBtn: 'Hình nền',
      backgroundTitle: 'Tùy chỉnh hình nền bảng làm việc',
      backgroundCustomHint: 'Tùy chỉnh',
      toolsMenuBtn: 'Tùy chỉnh',
      toolsMenuAria: 'Tùy chọn bảng làm việc',
      toolsMenuSectionWorkspace: 'Công cụ bảng',
      toolsMenuSectionAppearance: 'Giao diện',
      densityMenuLabel: 'Chế độ thẻ gọn',
      densityOnState: 'Bật',
      densityOffState: 'Đầy đủ',
      languageLabel: 'Ngôn ngữ',
    },
    theme: {
      selectorAria: 'Giao diện tối',
      lightLabel: 'Sáng',
      darkLabel: 'Tối',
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
      addTabGroup: 'Tạo nhóm tab',
      allSavedTabs: 'Tất cả tab đã lưu',
      editGroupNameTitle: 'Nhấp đúp hoặc nhấn F2 để đổi tên',
      editGroupNameAria: (name) => `Đổi tên nhóm ${name}`,
      renameGroupBtn: 'Đổi tên nhóm',
      deleteGroupTitle: 'Xoá nhóm này',
      deleteGroupAria: (name) => `Xoá nhóm ${name}`,
      confirmDeleteTitle: 'Xác nhận xoá nhóm',
      closeConfirmAria: 'Đóng hộp thoại xác nhận',
      confirmDeletePromptPrefix: 'Bạn có chắc chắn muốn xoá nhóm',
      tabUnitSingular: 'tab',
      tabUnit: 'tab',
      formatTabCount: (count) => `${count} tab`,
      confirmDeleteWarning: (count) =>
        `Lưu ý: Toàn bộ ${count} tab đã lưu trong nhóm này cũng sẽ bị xoá vĩnh viễn.`,
      deleteSubgroupsWarning: (subgroupCount, totalTabCount) =>
        totalTabCount > 0
          ? `Lưu ý: Thao tác này cũng sẽ xoá vĩnh viễn ${subgroupCount} nhóm con và toàn bộ ${totalTabCount} tab bên trong.`
          : `Lưu ý: Thao tác này cũng sẽ xoá vĩnh viễn ${subgroupCount} nhóm con bên trong.`,
      subgroupCountLabel: (count) => `${count} nhóm con`,
      maxDepthReached: 'Chỉ hỗ trợ tối đa 3 cấp thư mục.',
      cancel: 'Huỷ',
      confirmDeleteBtn: 'Xoá nhóm',
      dropNewGroupLabel: 'Thả tab vào đây để tạo nhóm mới',
      dropNewGroupActive: 'Thả để tạo nhóm tab mới',
      dropNewGroupCollapsedTitle:
        'Kéo thả tab hoặc thư mục dấu trang vào đây để tạo nhóm tab mới',
      addSubfolderTitle: 'Tạo thư mục con',
      addSubfolderAria: (parentName) => `Tạo thư mục con trong ${parentName}`,
      expandGroupAria: (name) => `Mở rộng nhóm ${name}`,
      collapseGroupAria: (name) => `Thu gọn nhóm ${name}`,
      addingGroup: 'Đang thêm...',
      parentGroupLabel: 'Thuộc thư mục cha',
      topLevelGroupOption: 'Thư mục gốc (cấp 1)',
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
      openAllCount: (count) => `Mở tất cả (${count})`,
      confirmOpenAllTitle: 'Mở nhiều tab cùng lúc?',
      confirmOpenAllBody: (count, groupName) =>
        `Nhóm "${groupName}" có ${count} tab. Mở cùng lúc có thể làm chậm trình duyệt hoặc bị chặn cửa sổ bật lên.`,
      confirmOpenAllBtn: (count) => `Mở ${count} tab`,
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
      emptyBoardTitle: 'Lưu tab đầu tiên của bạn',
      emptyBoardSubtext:
        'Kéo thả tab hoặc thư mục dấu trang từ Chrome vào đây, hoặc nhấn {mod}+V để dán nhiều URL và tạo nhóm tab mới.',
      emptyBoardAddBtn: 'Thêm liên kết',
      emptyBoardImportBtn: 'Nhập nhóm tab',
      cloudLoadErrorTitle: 'Không thể tải dữ liệu từ đám mây',
      cloudLoadErrorSubtext:
        'Không thể kết nối để tải các nhóm tab đã lưu của tài khoản này. Kiểm tra mạng rồi thử đồng bộ lại.',
      dropNewGroupTitle: 'Thả để tạo nhóm tab mới',
      dropNewGroupSubtext:
        'Kéo thả tab từ Chrome hoặc thư mục dấu trang vào đây để tạo nhóm mới và sửa tên ngay.',
      dropNewGroupActive: 'Thả để tạo nhóm tab mới',
      defaultNewGroupName: 'Nhóm tab mới',
      defaultSavedGroupName: 'Tab đã lưu',
      ungroupedGroupTitle: 'Chưa phân nhóm',
      creatingGroupStatus: 'Đang tạo nhóm tab mới...',
      dismissNoticeAria: 'Đóng thông báo',
      viewGroupBtn: 'Xem nhóm',
      undoBtn: 'Hoàn tác',
      undoShortcutHint: '{mod}+Z',
      linkDeletedNotice: (title) => `Đã xoá "${title}".`,
      linkRestoredFallbackNotice: (title, folderName) =>
        `Nhóm cũ đã bị xoá. Đã khôi phục "${title}" vào "${folderName}".`,
      bulkImportSummaryNotice: (addedCount, skippedCount, groupName) =>
        addedCount > 0
          ? `Đã thêm ${addedCount} tab vào "${groupName}" (bỏ qua ${skippedCount} tab đã lưu ở nhóm khác).`
          : `Tất cả ${skippedCount} tab đều đã được lưu trước đó và được giữ nguyên ở nhóm cũ.`,
      backupImportedNotice: (addedFolders, addedLinks, skippedCount) =>
        skippedCount > 0
          ? `Đã khôi phục ${addedFolders} nhóm và ${addedLinks} tab (bỏ qua ${skippedCount} tab trùng lặp).`
          : `Đã khôi phục ${addedFolders} nhóm và ${addedLinks} tab từ bản sao lưu.`,
      popupsBlockedNotice: (blocked) =>
        `Trình duyệt đã chặn ${blocked} tab bật lên, hãy cho phép pop-up cho trang này để mở tất cả.`,
      sameWebsiteGroupedNotice: (sourceLabel, groupName) =>
        `Đã gộp cùng các tab "${sourceLabel}" khác vào nhóm "${groupName}".`,
      bookmarkFolderDropAssistTitle: (groupName) =>
        `Đã tạo cột nhóm "${groupName}". Cách lấy toàn bộ liên kết từ thư mục Chrome:`,
      bookmarkFolderDropAssistDesc:
        '(1) Mở thư mục trên Thanh dấu trang rồi kéo các liên kết vào nhóm này. (2) Mở Trình quản lý dấu trang ({bookmarkManager}), chọn thư mục, nhấn {mod}+A rồi {mod}+C, sau đó nhấn {mod}+V tại đây. (3) Tải lên tệp bookmarks.html để nhập mọi thư mục.',
      bookmarkFolderDropPasteBtn: 'Dán từ clipboard ({mod}+V)',
      bookmarkFolderDropUploadBtn: 'Chọn file bookmarks.html',
      boardDropZoneTitle: 'Thả thư mục dấu trang, file bookmarks.html hoặc tab vào bảng',
      boardDropZoneSubtitle:
        'Mỗi thư mục thành một nhóm tab. Liên kết đã lưu được bỏ qua.',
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
        zinc: 'Xám ấm',
      },
    },
    chromeImport: {
      modalTitle: 'Nhập nhóm tab vào TabFlow',
      closeAria: 'Đóng hộp thoại nhập nhóm tab',
      groupNameOptionalLabel:
        'Tên nhóm (tùy chọn, có thể đổi tên ngay sau khi tạo)',
      groupNameOptionalPlaceholder: 'VD: Nghiên cứu giao diện (tùy chọn)',
      colorLabel: 'Màu sắc nhóm',
      pasteInputLabel:
        'Dán danh sách URL hoặc dữ liệu thư mục dấu trang',
      pasteInputPlaceholder:
        'https://github.com/...\nhttps://figma.com/...\n(Hoặc kéo thả file bookmarks.html vào ô này)',
      pasteDropHint:
        'Bạn có thể kéo thả trực tiếp các tab, thư mục chứa liên kết hoặc file bookmarks.html vào ô trên.',
      pasteFromClipboardBtn: 'Dán từ clipboard',
      uploadBookmarkFileBtn: 'Chọn file bookmarks.html',
      detectedTabsCount: (count) => `Phát hiện ${count} tab hợp lệ`,
      detectedFoldersCount: (count) => `${count} thư mục dấu trang`,
      detectedGroupName: (name) => `Tên nhóm nhận diện: ${name}`,
      detectedBackupSummary: (folderCount, linkCount) =>
        `Bản sao lưu TabFlow: ${folderCount} nhóm, ${linkCount} tab`,
      createGroupSubmit: (count) =>
        count > 0 ? `Tạo nhóm tab mới (${count} tab)` : 'Tạo nhóm tab mới',
      restoreBackupSubmit: 'Khôi phục bản sao lưu',
      creatingBtn: 'Đang tạo nhóm...',
      errNoValidUrls:
        'Chưa tìm thấy URL hợp lệ (http:// hoặc https://). Vui lòng dán ít nhất 1 liên kết.',
      errClipboardBlocked:
        'Trình duyệt không cho phép đọc clipboard tự động. Hãy dán trực tiếp bằng {mod}+V vào ô bên dưới.',
      errChromeFolderBlocked:
        'Chrome không gửi danh sách liên kết khi kéo nguyên nút thư mục đóng từ Thanh dấu trang. Nhấn {bookmarkManager}, chọn thư mục, nhấn {mod}+A rồi {mod}+C và bấm "Dán từ clipboard", hoặc xuất file bookmarks.html (nút ⋮ góc phải) rồi bấm "Chọn file bookmarks.html".',
      duplicateBatchAlert: (count, groupName) =>
        `Phát hiện ${count} liên kết trùng lặp (đã có trong nhóm "${groupName}" hoặc lặp lại trong danh sách). Các bản trùng lặp sẽ được bỏ qua và tab đã lưu vẫn giữ nguyên.`,
      extBookmarkTipTitle: '2 cách nhập thư mục dấu trang từ Chrome:',
      extBookmarkTipDesc:
        'Cách 1: Mở Trình quản lý dấu trang ({bookmarkManager}), chọn thư mục, nhấn {mod}+A rồi {mod}+C và nhấn {mod}+V vào bảng. Cách 2 (tách mọi thư mục): Trong Trình quản lý dấu trang ({bookmarkManager}) bấm nút ⋮ ở góc trên bên phải, chọn "Xuất dấu trang", rồi kéo thả file bookmarks.html vào bảng.',
    },
    emptyLane: {
      noLinksIn: (name) => `Chưa có liên kết trong ${name}`,
      subtext: 'Thêm liên kết mới hoặc kéo thả tab vào nhóm này',
      pasteUrl: 'Dán URL',
      pasteUrlAria: (name) => `Dán URL vào ${name}`,
      addLink: 'Thêm liên kết',
      addLinkAria: (name) => `Thêm liên kết mới vào ${name}`,
      quickInputAria: (name) => `Nhập nhanh URL cho ${name}`,
      quickInputPlaceholder: 'https://example.com/bai-viet',
      save: 'Lưu',
      saving: 'Đang lưu...',
      saveQuickAria: (name: string) => `Lưu nhanh liên kết vào ${name}`,
      cancelQuickAria: 'Huỷ dán nhanh',
      errEmptyUrl: 'Vui lòng nhập hoặc dán một URL hợp lệ.',
      errSaveFailed: 'Không thể lưu URL. Vui lòng kiểm tra lại định dạng.',
    },
    addModal: {
      title: 'Thêm liên kết',
      closeAria: 'Đóng hộp thoại',
      urlInputLabel: 'URL',
      urlPlaceholder: 'Dán hoặc kéo thả URL vào đây',
      save: 'Lưu',
      saving: 'Đang lưu...',
      dropActiveHint: 'Thả URL để lưu ngay',
      dropIdleHint: 'Kéo thả liên kết vào ô này hoặc nhấn Enter',
      errEmptyUrl: 'Vui lòng nhập hoặc kéo thả một URL hợp lệ.',
      errInvalidDrop: 'Không đọc được URL hợp lệ từ mục vừa thả.',
    },
    auth: {
      loading: 'Đang tải...',
      accountFallback: 'Tài khoản',
      userFallback: 'Người dùng TabFlow',
      accountSyncTitle: 'Tài khoản và đồng bộ nhóm tab',
      onlineSyncStatus: 'Đang đồng bộ trực tuyến',
      accountSavedStatus: 'Đã lưu theo tài khoản',
      syncPausedStatus: 'Đồng bộ đang tạm dừng',
      retrySyncBtn: 'Thử đồng bộ lại',
      signOut: 'Đăng xuất',
      signInBtn: 'Đăng nhập',
      signInBtnMobile: 'Đăng nhập',
      signInBtnTitle: 'Đăng nhập hoặc đăng ký để đồng bộ nhóm tab trên mọi thiết bị',
      guestBtn: 'Phiên tạm',
      guestBtnMobile: 'Phiên tạm',
      guestBtnTitle:
        'Tạo phiên tạm trên đám mây không cần tài khoản. Không thể đăng nhập lại sau khi đăng xuất.',
      guestModalBtn: 'Tiếp tục bằng phiên tạm',
      guestDisplayName: 'Phiên tạm',
      guestAccountSubtext: 'Phiên tạm trên đám mây',
      switchAccountBtn: 'Đăng nhập bằng Google hoặc email',
      modalTitle: 'Đồng bộ nhóm tab của bạn',
      closeModalAria: 'Đóng hộp thoại',
      tabLogin: 'Đăng nhập',
      tabRegister: 'Đăng ký',
      googleLogin: 'Tiếp tục với Google',
      googleRegister: 'Đăng ký bằng Google',
      orUseEmail: 'hoặc dùng email',
      displayNameLabel: 'Tên hiển thị',
      displayNamePlaceholder: 'Tên của bạn',
      emailLabel: 'Email',
      emailPlaceholder: 'email@example.com',
      passwordLabel: 'Mật khẩu',
      confirmPasswordLabel: 'Xác nhận mật khẩu',
      submitLogin: 'Đăng nhập',
      submitRegister: 'Tạo tài khoản',
      errPopupClosed: 'Bạn đã đóng cửa sổ đăng nhập Google.',
      errPopupBlocked:
        'Trình duyệt đã chặn cửa sổ bật lên (popup). Vui lòng cho phép popup và thử lại.',
      errGoogleFailed: 'Không thể đăng nhập bằng Google. Vui lòng thử lại.',
      errGuestNotAllowed:
        'Cách đăng nhập này tạm thời chưa dùng được. Hãy thử cách khác hoặc quay lại sau.',
      errMissingEmailPass: 'Vui lòng nhập đầy đủ email và mật khẩu.',
      confirmGuestSignOutTitle: 'Đăng xuất khỏi phiên tạm?',
      confirmGuestSignOut:
        'Bạn đang dùng phiên tạm trên đám mây. Sau khi đăng xuất sẽ không thể đăng nhập lại phiên này và các tab đã lưu trên đó sẽ mất vĩnh viễn. Hãy đăng nhập bằng Google hoặc email trước để giữ lại. Vẫn đăng xuất?',
      confirmGuestSignOutBtn: 'Vẫn đăng xuất',
      errMissingName: 'Vui lòng nhập tên hiển thị của bạn.',
      errShortPassword: 'Mật khẩu phải có ít nhất 6 ký tự.',
      errPasswordMismatch: 'Mật khẩu xác nhận không khớp.',
      errOperationNotAllowed:
        'Đăng nhập bằng email tạm thời chưa dùng được. Hãy thử cách khác hoặc quay lại sau.',
      errInvalidCredential:
        'Email hoặc mật khẩu không chính xác. Nếu bạn từng đăng nhập bằng Google, hãy bấm "Quên hoặc đặt mật khẩu?" để tạo mật khẩu cho email này.',
      errEmailInUse:
        'Email này đã tồn tại (hoặc đã đăng nhập bằng Google). Hãy chuyển sang mục Đăng nhập hoặc bấm "Quên hoặc đặt mật khẩu?" để đặt mật khẩu.',
      errInvalidEmail: 'Địa chỉ email không hợp lệ.',
      errNetworkFailed: 'Lỗi kết nối mạng. Vui lòng kiểm tra Internet và thử lại.',
      errTooManyRequests:
        'Bạn đã thử quá nhiều lần. Vui lòng đợi một lát rồi thử lại.',
      errUserDisabled: 'Tài khoản này đã bị vô hiệu hoá.',
      errAccountExistsDifferentCredential:
        'Email này đã liên kết với phương thức đăng nhập khác.',
      errGenericAuth: 'Đã xảy ra lỗi khi xác thực. Vui lòng thử lại.',
      forgotPasswordBtn: 'Quên hoặc đặt mật khẩu?',
      errResetMissingEmail:
        'Vui lòng nhập địa chỉ email ở ô trên trước khi nhận liên kết đặt mật khẩu.',
      resetEmailSent: (targetEmail) =>
        `Đã gửi liên kết đặt mật khẩu tới ${targetEmail}. Kiểm tra hộp thư (và mục Spam) để thiết lập mật khẩu đăng nhập bằng email.`,
      setPasswordMenuBtn: 'Đặt hoặc đổi mật khẩu',
      setPasswordTitle: 'Thiết lập mật khẩu cho email này',
      newPasswordPlaceholder: 'Mật khẩu mới (ít nhất 6 ký tự)',
      savePasswordBtn: 'Lưu mật khẩu',
      sendResetLinkInsteadBtn: 'Gửi liên kết đặt mật khẩu qua email',
      passwordUpdatedSuccess:
        'Đã lưu mật khẩu. Từ giờ bạn có thể đăng nhập bằng Google hoặc bằng email và mật khẩu này.',
      errRequiresRecentLogin:
        'Phiên đăng nhập đã lâu. Bấm "Gửi liên kết đặt mật khẩu qua email" bên dưới hoặc đăng nhập lại bằng Google để đổi mật khẩu trực tiếp.',
      errUnauthorizedDomain: () =>
        'Cách đăng nhập này tạm thời chưa dùng được trên trang này. Hãy thử cách khác hoặc quay lại sau.',
      copyDomainBtn: 'Sao chép tên miền',
      domainCopiedBtn: 'Đã sao chép',
      errCopyDomainFailed:
        'Không thể sao chép tự động. Hãy chọn và sao chép tên miền thủ công.',
      errSessionResumeFailed:
        'Không thể khôi phục phiên đăng nhập trước đó. Đang mở các tab lưu trên trình duyệt này.',
      errSignOutFailed: 'Không thể đăng xuất lúc này. Vui lòng thử lại.',
      syncConnectingStatus: 'Đang kết nối đám mây...',
      retryingSyncBtn: 'Đang thử lại...',
      enteringGuest: 'Đang mở phiên tạm...',
      signingIn: 'Đang đăng nhập...',
      creatingAccount: 'Đang tạo tài khoản...',
      signingOut: 'Đang đăng xuất...',
      savingPasswordBtn: 'Đang lưu...',
      openFirebaseDomainsLink: 'Mở Firebase Authorized Domains',
    },
    storeErrors: {
      invalidUrl: 'URL không hợp lệ. Vui lòng kiểm tra lại đường dẫn.',
      urlTooLong:
        'URL quá dài (tối đa 2048 ký tự). Vui lòng rút gọn đường dẫn rồi thử lại.',
      invalidTabUpdate: 'Cập nhật tab không hợp lệ.',
      deleteFailed: 'Không thể xoá liên kết.',
      restoreFailed: 'Không thể khôi phục liên kết.',
      addFailed: 'Không thể lưu liên kết.',
      emptyGroupName: 'Tên nhóm không được để trống.',
      createGroupFailed: 'Không thể tạo nhóm tab.',
      updateGroupFailed: 'Không thể cập nhật nhóm tab. Vui lòng thử lại.',
      deleteGroupFailed: 'Không thể xoá nhóm tab. Vui lòng thử lại.',
      importGroupFailed: 'Không thể nhập nhóm tab.',
      backupImportFailed:
        'Không thể khôi phục bản sao lưu. Vui lòng kiểm tra định dạng tệp.',
      reorderFailed:
        'Không thể lưu thứ tự mới lên đám mây. Kiểm tra kết nối và thử lại.',
      invalidFolderMove:
        'Không thể di chuyển nhóm vào vị trí này (tối đa 3 cấp thư mục).',
      cloudSyncFailed: 'Đồng bộ đám mây bị gián đoạn. Thay đổi có thể chưa được lưu cho đến khi kết nối lại.',
      cloudSeedFailed:
        'Không thể tải các tab lưu trên trình duyệt này lên đám mây. Chúng vẫn được giữ trên trình duyệt này.',
      cloudSaveFailed: 'Không thể lưu tab mới lên đám mây. Kiểm tra kết nối và thử lại.',
      guestStorageBlocked:
        'Không thể đọc dữ liệu tab đã lưu trong trình duyệt; thay đổi sẽ không được lưu.',
      guestSaveFailed:
        'Không thể lưu tab vào trình duyệt (bộ nhớ đầy hoặc bị chặn). Thay đổi chỉ còn trong phiên này.',
      guestStorageCorrupt: () =>
        'Không thể đọc dữ liệu tab đã lưu trong trình duyệt này. Bảng làm việc đã được đặt lại; bản sao gốc vẫn được giữ lại.',
    },
    commandPalette: {
      triggerLabel: 'Tìm nhanh tab',
      triggerTitle: 'Tìm kiếm nhanh ({mod}+K)',
      dialogTitle: 'Tìm kiếm nhanh TabFlow',
      inputLabel: 'Tìm tab hoặc nhóm tab',
      inputPlaceholder: 'Tìm theo tiêu đề, tên miền, kênh YouTube hoặc nhóm...',
      clearSearchAria: 'Xoá từ khoá tìm kiếm',
      closeAria: 'Đóng tìm kiếm nhanh (Esc)',
      resultsAria: 'Kết quả tìm kiếm',
      sectionGroups: 'Nhóm tab',
      sectionTabs: 'Tab đã lưu',
      sectionRecentTabs: 'Tab gần đây',
      sectionActions: 'Thao tác nhanh',
      ungroupedLabel: 'Chưa phân nhóm',
      openExternalAria: (title) => `Mở "${title}" trong tab mới`,
      openExternalTitle: 'Mở trong tab mới',
      emptyWorkspaceTitle: 'Chưa có tab nào được lưu',
      emptyWorkspaceDesc: 'Thêm liên kết hoặc nhập nhóm tab để tìm kiếm nhanh tại đây.',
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
      exportedSuccess: 'Đã tải xuống',
      exportFailed: 'Không thể tạo tệp xuất dữ liệu. Vui lòng thử lại.',
    },
    background: {
      modalTitle: 'Hình nền bảng làm việc',
      closeAria: 'Đóng tùy chỉnh hình nền',
      previewAria: 'Xem trước hình nền',
      previewSolidLabel: 'Đang dùng màu nền trơn',
      presetsLabel: 'Bộ hình nền có sẵn',
      presetCrimsonCitadel: 'Thành cổ lá đỏ',
      presetCrimsonShrine: 'Cầu đá lá đỏ',
      presetInkPeaks: 'Đỉnh mây mực',
      presetNone: 'Nền trơn',
      customSectionLabel: 'Dùng ảnh hoặc video của riêng bạn',
      uploadBtn: 'Tải ảnh hoặc video từ máy',
      uploadDropActive: 'Thả ảnh hoặc video vào đây để áp dụng',
      uploadHint:
        'Ảnh JPG, PNG, WebP (tĩnh/động), AVIF, GIF (tối đa 12 MB) hoặc video MP4, WebM (tối đa 50 MB). Lưu trên trình duyệt này.',
      uploadedLabel: 'Tệp nền đã tải lên',
      useUploadedBtn: 'Dùng lại tệp này',
      removeUploadedAria: 'Xoá tệp nền đã tải lên',
      processingUpload: 'Đang xử lý tệp...',
      urlLabel: 'Hoặc dán đường dẫn ảnh / video (HTTPS)',
      urlPlaceholder: 'https://example.com/wallpaper.mp4',
      applyUrlBtn: 'Áp dụng',
      checkingUrlBtn: 'Đang kiểm tra...',
      adjustSectionLabel: 'Tinh chỉnh hiển thị',
      dimLabel: 'Độ tối nền',
      blurLabel: 'Độ mờ nền',
      groupTransparencyLabel: 'Độ trong suốt nhóm tab',
      fitLabel: 'Khung hình',
      fitCover: 'Phủ kín',
      fitContain: 'Vừa khung',
      resetBtn: 'Khôi phục mặc định',
      doneBtn: 'Xong',
      commandLabel: 'Tùy chỉnh hình nền',
      commandDesc: 'Chọn hình nền có sẵn, tải ảnh/video từ máy hoặc dán URL',
      errInvalidFileType:
        'Chỉ hỗ trợ ảnh JPG, PNG, WebP, AVIF, GIF hoặc video MP4, WebM.',
      errFileTooLarge:
        'Ảnh vượt quá giới hạn 12 MB. Hãy chọn tệp nhẹ hơn.',
      errVideoTooLarge:
        'Video vượt quá giới hạn 50 MB. Hãy chọn tệp nhẹ hơn.',
      errDecodeFailed:
        'Không thể đọc tệp ảnh hoặc video này. Vui lòng chọn tệp khác.',
      errUrlEmpty: 'Nhập đường dẫn ảnh hoặc video bắt đầu bằng https://.',
      errUrlHttpsOnly:
        'Chỉ hỗ trợ liên kết bảo mật https:// (không hỗ trợ http://).',
      errUrlTooLong: 'Đường dẫn quá dài (tối đa 2048 ký tự).',
      errUrlInvalid: 'Đường dẫn không hợp lệ. Vui lòng kiểm tra lại.',
      errUrlLoadFailed:
        'Không thể tải ảnh hoặc video từ đường dẫn này. Trang nguồn có thể chặn nhúng trực tiếp hoặc liên kết không phải tệp đa phương tiện trực tiếp.',
      errRuntimeLoad:
        'Không thể hiển thị hình nền hiện tại. Hãy chọn hình nền khác hoặc thử URL mới.',
      storageSessionOnlyNotice:
        'Trình duyệt đang hạn chế bộ nhớ cục bộ. Hình nền tùy chỉnh chỉ dùng trong phiên này.',
      pauseMotionLabel: 'Tạm dừng chuyển động nền',
      pauseMotionDesc: 'Dừng video, GIF và ảnh WebP động ở nền',
      pauseMotionPausedState: 'Đang tạm dừng',
      pauseMotionPlayingState: 'Đang phát',
    },
    errors: {
      pageErrorTitle: 'Đã xảy ra sự cố không mong muốn',
      pageErrorDescription:
        'Bảng làm việc gặp lỗi khi hiển thị. Bạn có thể thử tải lại hoặc quay về trang chính.',
      retryBtn: 'Thử lại',
      backToWorkspace: 'Về bảng làm việc',
      notFoundTitle: '404: Không tìm thấy trang',
      notFoundDescription:
        'Địa chỉ bạn mở không tồn tại hoặc đã thay đổi trên TabFlow.',
      modalLoadErrorTitle: 'Không thể mở hộp thoại',
      modalLoadErrorDescription:
        'Hộp thoại này cần tải thêm mã từ mạng hoặc gặp lỗi hiển thị. Hãy kiểm tra kết nối rồi thử lại.',
      modalCloseBtn: 'Đóng',
      modalCloseAria: 'Đóng hộp thoại',
      modalLoadingStatus: 'Đang mở hộp thoại...',
    },
    dnd: {
      screenReaderInstructions:
        'Để nhấc một mục cần kéo, nhấn phím Space. Khi đang kéo, dùng các phím mũi tên để di chuyển. Nhấn Space lần nữa để thả vào vị trí mới, hoặc nhấn Escape để huỷ.',
      tabItem: (title) => `tab "${title}"`,
      groupItem: (name) => `nhóm "${name}"`,
      newGroupTarget: 'vùng tạo nhóm tab mới',
      fallbackItem: 'mục đang kéo',
      onDragStart: (itemLabel) => `Đã nhấc ${itemLabel}.`,
      onDragOver: (itemLabel, targetLabel) =>
        targetLabel
          ? `Đang di chuyển ${itemLabel} qua ${targetLabel}.`
          : `Đang di chuyển ${itemLabel} ra ngoài vùng thả hợp lệ.`,
      onDragEnd: (itemLabel, targetLabel) =>
        targetLabel
          ? `Đã thả ${itemLabel} vào ${targetLabel}.`
          : `Đã thả ${itemLabel}.`,
      onDragCancel: (itemLabel) =>
        `Đã huỷ kéo thả, giữ nguyên vị trí của ${itemLabel}.`,
    },
  },
  en: {
    meta: {
      title: 'TabFlow: organize browser tabs on a Kanban board',
    },
    header: {
      skipToWorkspace: 'Skip to workspace',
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
      cardDensityAria: 'Card display mode',
      cardDensityRichShort: 'Full',
      cardDensityCompactShort: 'Compact',
      backgroundBtn: 'Backdrop',
      backgroundTitle: 'Customize workspace background',
      backgroundCustomHint: 'Custom',
      toolsMenuBtn: 'Options',
      toolsMenuAria: 'Workspace options',
      toolsMenuSectionWorkspace: 'Workspace',
      toolsMenuSectionAppearance: 'Appearance',
      densityMenuLabel: 'Compact cards',
      densityOnState: 'On',
      densityOffState: 'Full',
      languageLabel: 'Language',
    },
    theme: {
      selectorAria: 'Dark theme',
      lightLabel: 'Light',
      darkLabel: 'Dark',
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
      editGroupNameTitle: 'Double-click or press F2 to rename',
      editGroupNameAria: (name) => `Rename group ${name}`,
      renameGroupBtn: 'Rename group',
      deleteGroupTitle: 'Delete group',
      deleteGroupAria: (name) => `Delete group ${name}`,
      confirmDeleteTitle: 'Delete group',
      closeConfirmAria: 'Close confirmation dialog',
      confirmDeletePromptPrefix: 'Delete',
      tabUnitSingular: 'tab',
      tabUnit: 'tabs',
      formatTabCount: (count) => `${count} ${count === 1 ? 'tab' : 'tabs'}`,
      confirmDeleteWarning: (count) =>
        `Its ${count} saved tab${count === 1 ? '' : 's'} will be deleted too. This cannot be undone.`,
      deleteSubgroupsWarning: (subgroupCount, totalTabCount) =>
        totalTabCount > 0
          ? `This will also permanently delete ${subgroupCount} subgroup${subgroupCount === 1 ? '' : 's'} and ${totalTabCount} saved tab${totalTabCount === 1 ? '' : 's'}.`
          : `This will also permanently delete ${subgroupCount} subgroup${subgroupCount === 1 ? '' : 's'}.`,
      subgroupCountLabel: (count) => `${count} subgroup${count === 1 ? '' : 's'}`,
      maxDepthReached: 'Subgroups can only be nested up to 3 levels.',
      cancel: 'Cancel',
      confirmDeleteBtn: 'Delete group',
      dropNewGroupLabel: 'Drop a tab here for a new group',
      dropNewGroupActive: 'Drop to create the group',
      dropNewGroupCollapsedTitle:
        'Drop tabs or a bookmark folder here to create a tab group',
      addSubfolderTitle: 'Add subgroup',
      addSubfolderAria: (parentName) => `Add subgroup inside ${parentName}`,
      expandGroupAria: (name) => `Expand ${name}`,
      collapseGroupAria: (name) => `Collapse ${name}`,
      addingGroup: 'Adding...',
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
      openAllCount: (count) => `Open all (${count})`,
      confirmOpenAllTitle: 'Open multiple tabs?',
      confirmOpenAllBody: (count, groupName) =>
        `"${groupName}" has ${count} tabs. Opening them all at once may slow your browser or trigger pop-up blocking.`,
      confirmOpenAllBtn: (count) => `Open ${count} tabs`,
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
        'Drag tabs or bookmark folders here from Chrome, or press {mod}+V to paste a list of URLs.',
      emptyBoardAddBtn: 'Add link',
      emptyBoardImportBtn: 'Import tab group',
      cloudLoadErrorTitle: 'Could not load cloud workspace',
      cloudLoadErrorSubtext:
        'Could not connect to load the saved tab groups for this account. Check your connection and retry sync.',
      dropNewGroupTitle: 'Drop tabs for a new group',
      dropNewGroupSubtext:
        'Drag tabs or a bookmark folder from Chrome. You can rename the group right after.',
      dropNewGroupActive: 'Drop to create the group',
      defaultNewGroupName: 'New tab group',
      defaultSavedGroupName: 'Saved tabs',
      ungroupedGroupTitle: 'Ungrouped',
      creatingGroupStatus: 'Creating group…',
      dismissNoticeAria: 'Dismiss notification',
      viewGroupBtn: 'View group',
      undoBtn: 'Undo',
      undoShortcutHint: '{mod}+Z',
      linkDeletedNotice: (title) => `Deleted "${title}".`,
      linkRestoredFallbackNotice: (title, folderName) =>
        `Original group was deleted. Restored "${title}" into "${folderName}".`,
      bulkImportSummaryNotice: (addedCount, skippedCount, groupName) =>
        addedCount > 0
          ? `Added ${addedCount} tab${addedCount === 1 ? '' : 's'} to "${groupName}" (skipped ${skippedCount} already saved elsewhere).`
          : `All ${skippedCount} tab${skippedCount === 1 ? ' is' : 's are'} already saved and kept in their original groups.`,
      backupImportedNotice: (addedFolders, addedLinks, skippedCount) =>
        skippedCount > 0
          ? `Restored ${addedFolders} group${addedFolders === 1 ? '' : 's'} and ${addedLinks} tab${addedLinks === 1 ? '' : 's'} (skipped ${skippedCount} duplicate${skippedCount === 1 ? '' : 's'}).`
          : `Restored ${addedFolders} group${addedFolders === 1 ? '' : 's'} and ${addedLinks} tab${addedLinks === 1 ? '' : 's'} from backup.`,
      popupsBlockedNotice: (blocked) =>
        `Your browser blocked ${blocked} pop-up tab${blocked === 1 ? '' : 's'}. Allow pop-ups for this site to open them all.`,
      sameWebsiteGroupedNotice: (sourceLabel, groupName) =>
        `Grouped with other "${sourceLabel}" tabs in "${groupName}".`,
      bookmarkFolderDropAssistTitle: (groupName) =>
        `Created "${groupName}". Chrome does not share links inside a closed bookmark folder, so bring them in one of these ways:`,
      bookmarkFolderDropAssistDesc:
        '(1) Open the folder on your bookmarks bar and drag the links into this group. (2) Open Bookmark Manager ({bookmarkManager}), select the folder, press {mod}+A then {mod}+C, and press {mod}+V here. (3) Upload an exported bookmarks.html file to import every folder.',
      bookmarkFolderDropPasteBtn: 'Paste from clipboard ({mod}+V)',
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
        green: 'Green',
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
      detectedBackupSummary: (folderCount, linkCount) =>
        `TabFlow backup: ${folderCount} group${folderCount === 1 ? '' : 's'}, ${linkCount} tab${linkCount === 1 ? '' : 's'}`,
      createGroupSubmit: (count) =>
        count > 0 ? `Create group with ${count} tab${count === 1 ? '' : 's'}` : 'Create group',
      restoreBackupSubmit: 'Restore backup',
      creatingBtn: 'Creating group…',
      errNoValidUrls:
        'No http:// or https:// links found. Paste at least one URL.',
      errClipboardBlocked:
        'Browser clipboard access was blocked. Press {mod}+V directly inside the box below.',
      errChromeFolderBlocked:
        'Chrome does not share links inside a bookmark folder dragged from the bookmarks bar. Press {bookmarkManager}, select the folder, press {mod}+A then {mod}+C, and click "Paste from clipboard". Or export bookmarks.html (⋮ menu, top right) and click "Upload bookmarks.html".',
      duplicateBatchAlert: (count, groupName) =>
        `${count} link${count === 1 ? ' is' : 's are'} already saved (in "${groupName}" or repeated in the list) and will be skipped.`,
      extBookmarkTipTitle: 'Importing a Chrome bookmark folder',
      extBookmarkTipDesc:
        'Single folder: open Bookmark Manager ({bookmarkManager}), click the folder, press {mod}+A then {mod}+C, and press {mod}+V on the board. Every folder at once: in Bookmark Manager choose ⋮, Export bookmarks, then drop the bookmarks.html file onto the board.',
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
      saving: 'Saving...',
      saveQuickAria: (name: string) => `Save link to ${name}`,
      cancelQuickAria: 'Cancel',
      errEmptyUrl: 'Enter or paste a URL.',
      errSaveFailed: 'Could not save that URL. Check the address and try again.',
    },
    addModal: {
      title: 'Add link',
      closeAria: 'Close dialog',
      urlInputLabel: 'URL',
      urlPlaceholder: 'Paste or drop a URL',
      save: 'Save link',
      saving: 'Saving...',
      dropActiveHint: 'Drop to save',
      dropIdleHint: 'Drop a link here or press Enter',
      errEmptyUrl: 'Enter or drop a URL.',
      errInvalidDrop: 'Could not find a URL in what you dropped.',
    },
    auth: {
      loading: 'Loading…',
      accountFallback: 'Account',
      userFallback: 'TabFlow user',
      accountSyncTitle: 'Account and sync',
      onlineSyncStatus: 'Synced to the cloud',
      accountSavedStatus: 'Saved to your account',
      syncPausedStatus: 'Sync paused',
      retrySyncBtn: 'Retry sync',
      signOut: 'Sign out',
      signInBtn: 'Sign in',
      signInBtnMobile: 'Sign in',
      signInBtnTitle: 'Sign in to keep your tab groups on every device',
      guestBtn: 'Temporary session',
      guestBtnMobile: 'Temporary',
      guestBtnTitle:
        'Start a temporary cloud session without an account. You cannot sign back into it after signing out.',
      guestModalBtn: 'Continue with a temporary session',
      guestDisplayName: 'Temporary session',
      guestAccountSubtext: 'Temporary cloud session',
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
      emailPlaceholder: 'email@example.com',
      passwordLabel: 'Password',
      confirmPasswordLabel: 'Confirm password',
      submitLogin: 'Sign in',
      submitRegister: 'Create account',
      errPopupClosed: 'Google sign-in popup was closed.',
      errPopupBlocked:
        'Browser blocked the sign-in popup. Allow popups and try again.',
      errGoogleFailed: 'Could not sign in with Google. Please try again.',
      errGuestNotAllowed:
        'This sign-in method is temporarily unavailable. Try another method or come back later.',
      errMissingEmailPass: 'Enter both your email and password.',
      confirmGuestSignOutTitle: 'Sign out of temporary session?',
      confirmGuestSignOut:
        'You are using a temporary cloud session. After signing out you cannot sign back in to it, and the tabs saved in it will be lost permanently. Sign in with Google or email first to keep them. Sign out anyway?',
      confirmGuestSignOutBtn: 'Sign out anyway',
      errMissingName: 'Enter your display name.',
      errShortPassword: 'Password must be at least 6 characters.',
      errPasswordMismatch: 'Confirmation password does not match.',
      errOperationNotAllowed:
        'Email sign-in is temporarily unavailable. Try another sign-in method or come back later.',
      errInvalidCredential:
        'Incorrect email or password. If you used Google before, click "Forgot or set password?" to add a password for this email.',
      errEmailInUse:
        'This email is already registered (possibly through Google). Switch to Sign in, or click "Forgot or set password?" to set a password.',
      errInvalidEmail: 'That email address is not valid.',
      errNetworkFailed: 'Network error. Check your connection and try again.',
      errTooManyRequests: 'Too many attempts. Wait a moment and try again.',
      errUserDisabled: 'This account has been disabled.',
      errAccountExistsDifferentCredential:
        'This email is already linked to another sign-in method.',
      errGenericAuth: 'Something went wrong. Please try again.',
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
      errUnauthorizedDomain: () =>
        'This sign-in method is temporarily unavailable on this site. Try another method or come back later.',
      copyDomainBtn: 'Copy domain',
      domainCopiedBtn: 'Copied',
      errCopyDomainFailed:
        'Could not copy automatically. Select and copy the domain manually.',
      errSessionResumeFailed:
        'Could not restore your previous sign-in session. Opened the tabs saved in this browser instead.',
      errSignOutFailed: 'Could not sign out right now. Please try again.',
      syncConnectingStatus: 'Connecting to cloud...',
      retryingSyncBtn: 'Retrying...',
      enteringGuest: 'Starting temporary session...',
      signingIn: 'Signing in...',
      creatingAccount: 'Creating account...',
      signingOut: 'Signing out...',
      savingPasswordBtn: 'Saving...',
      openFirebaseDomainsLink: 'Open Firebase Authorized Domains',
    },
    storeErrors: {
      invalidUrl: 'Invalid URL. Check the address and try again.',
      urlTooLong:
        'URL is too long (maximum 2048 characters). Shorten the link and try again.',
      invalidTabUpdate: 'Invalid tab update.',
      deleteFailed: 'Failed to delete link.',
      restoreFailed: 'Failed to restore link.',
      addFailed: 'Failed to save link.',
      emptyGroupName: 'Group name cannot be empty.',
      createGroupFailed: 'Failed to create tab group.',
      updateGroupFailed: 'Could not update tab group. Please try again.',
      deleteGroupFailed: 'Could not delete tab group. Please try again.',
      importGroupFailed: 'Failed to import tab group.',
      backupImportFailed:
        'Could not restore the backup. Check the file format and try again.',
      reorderFailed:
        'Could not save the new order to the cloud. Check your connection and try again.',
      invalidFolderMove:
        'Cannot move group here (maximum 3 nesting levels).',
      cloudSyncFailed: 'Cloud sync paused. Changes may not sync until reconnected.',
      cloudSeedFailed:
        'Could not upload the tabs saved in this browser to the cloud. They are still kept in this browser.',
      cloudSaveFailed: 'Could not save the new tab to the cloud. Check your connection and try again.',
      guestStorageBlocked:
        'Browser storage is unavailable; changes will not be saved after reload.',
      guestSaveFailed:
        'Could not save tabs in this browser (storage full or blocked). Changes apply to this session only.',
      guestStorageCorrupt: () =>
        'Could not read the tabs saved in this browser. Your workspace was reset, and the original data was kept.',
    },
    commandPalette: {
      triggerLabel: 'Search tabs',
      triggerTitle: 'Search ({mod}+K)',
      dialogTitle: 'Search tabs',
      inputLabel: 'Search tabs or groups',
      inputPlaceholder: 'Title, site, YouTube channel, or group',
      clearSearchAria: 'Clear search',
      closeAria: 'Close search (Esc)',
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
      exportFailed: 'Could not create the export file. Please try again.',
    },
    background: {
      modalTitle: 'Workspace background',
      closeAria: 'Close background settings',
      previewAria: 'Background preview',
      previewSolidLabel: 'Using solid canvas',
      presetsLabel: 'Built-in backdrops',
      presetCrimsonCitadel: 'Crimson Citadel',
      presetCrimsonShrine: 'Crimson Shrine',
      presetInkPeaks: 'Ink Peaks',
      presetNone: 'Solid canvas',
      customSectionLabel: 'Use your own image or video',
      uploadBtn: 'Upload image or video',
      uploadDropActive: 'Drop image or video here to apply',
      uploadHint:
        'JPG, PNG, WebP (static/animated), AVIF, GIF (up to 12 MB) or MP4, WebM video (up to 50 MB). Stored locally in this browser.',
      uploadedLabel: 'Uploaded backdrop',
      useUploadedBtn: 'Use uploaded',
      removeUploadedAria: 'Remove uploaded file',
      processingUpload: 'Processing file...',
      urlLabel: 'Or paste an image or video URL (HTTPS)',
      urlPlaceholder: 'https://example.com/wallpaper.mp4',
      applyUrlBtn: 'Apply',
      checkingUrlBtn: 'Checking...',
      adjustSectionLabel: 'Display adjustments',
      dimLabel: 'Overlay dim',
      blurLabel: 'Background blur',
      groupTransparencyLabel: 'Tab group transparency',
      fitLabel: 'Image framing',
      fitCover: 'Fill',
      fitContain: 'Fit',
      resetBtn: 'Reset to default',
      doneBtn: 'Done',
      commandLabel: 'Customize background',
      commandDesc: 'Switch presets, upload an image or video, or paste a URL',
      errInvalidFileType:
        'Only JPG, PNG, WebP, AVIF, GIF images or MP4, WebM videos are supported.',
      errFileTooLarge:
        'Image exceeds the 12 MB limit. Choose a smaller file.',
      errVideoTooLarge:
        'Video exceeds the 50 MB limit. Choose a smaller file.',
      errDecodeFailed:
        'Could not read this image or video file. Try another file.',
      errUrlEmpty: 'Enter an image or video URL starting with https://.',
      errUrlHttpsOnly:
        'Only secure https:// URLs are supported (http:// is blocked).',
      errUrlTooLong: 'URL is too long (maximum 2048 characters).',
      errUrlInvalid: 'That URL is not valid. Check the address and try again.',
      errUrlLoadFailed:
        'Could not load an image or video from this URL. The host may block direct embedding or the link is not a direct media file.',
      errRuntimeLoad:
        'The current custom background could not be loaded. Pick another backdrop or try a different URL.',
      storageSessionOnlyNotice:
        'Browser storage is restricted. Your custom background applies to this session only.',
      pauseMotionLabel: 'Pause background motion',
      pauseMotionDesc: 'Pause looping video, GIF, and animated WebP backgrounds',
      pauseMotionPausedState: 'Paused',
      pauseMotionPlayingState: 'Playing',
    },
    errors: {
      pageErrorTitle: 'Something went wrong',
      pageErrorDescription:
        'The workspace ran into a display error. Try again or return to the main workspace.',
      retryBtn: 'Try again',
      backToWorkspace: 'Back to workspace',
      notFoundTitle: '404: Page not found',
      notFoundDescription:
        'The page you requested does not exist or has moved on TabFlow.',
      modalLoadErrorTitle: 'Could not open dialog',
      modalLoadErrorDescription:
        'This dialog could not load over the network or ran into an error. Check your connection and try again.',
      modalCloseBtn: 'Close',
      modalCloseAria: 'Close dialog',
      modalLoadingStatus: 'Opening dialog...',
    },
    dnd: {
      screenReaderInstructions:
        'To pick up a draggable item, press Space. While dragging, use the arrow keys to move it. Press Space again to drop it in the new position, or press Escape to cancel.',
      tabItem: (title) => `tab "${title}"`,
      groupItem: (name) => `group "${name}"`,
      newGroupTarget: 'new tab group drop zone',
      fallbackItem: 'draggable item',
      onDragStart: (itemLabel) => `Picked up ${itemLabel}.`,
      onDragOver: (itemLabel, targetLabel) =>
        targetLabel
          ? `Moved ${itemLabel} over ${targetLabel}.`
          : `Moved ${itemLabel} outside a valid drop target.`,
      onDragEnd: (itemLabel, targetLabel) =>
        targetLabel
          ? `Dropped ${itemLabel} onto ${targetLabel}.`
          : `Dropped ${itemLabel}.`,
      onDragCancel: (itemLabel) =>
        `Dragging cancelled. Kept ${itemLabel} in its original position.`,
    },
  },
};

export function getTranslations(lang: LanguageCode = 'vi'): Translations {
  return TRANSLATIONS[lang] ?? TRANSLATIONS.vi;
}
