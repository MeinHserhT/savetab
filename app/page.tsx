'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { useLinkStore } from '@/store/useLinkStore';
import { useEnrichmentStore } from '@/store/link-store-enrichment';
import { usePreferencesStore } from '@/store/usePreferencesStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { Sidebar } from '@/components/Sidebar';
import { KanbanBoard } from '@/components/KanbanBoard';
import { WorkspaceDndProvider } from '@/components/WorkspaceDndProvider';
import { HeaderToolsMenu } from '@/components/HeaderToolsMenu';
import { AuthControl } from '@/components/AuthControl';
import { TabFlowLogo } from '@/components/TabFlowLogo';
import { TabFlowWordmark } from '@/components/TabFlowWordmark';
import {
  createRetryableModal,
  ModalErrorBoundary,
} from '@/components/ModalErrorBoundary';
import { toHttpUrlOrEmpty, validateUserUrlInput } from '@/lib/kanban-rules';
import {
  cleanTrackingUrl,
  stripTrailingUrlPunctuation,
} from '@/lib/url-cleaner';
import {
  type BoardStatusFilter,
  type BoardTagFilterMode,
  buildBoardFilterSearch,
  parseBoardFiltersFromSearch,
  pickNextTabGroupColor,
  remapTagFiltersAfterRename,
  removeTagFromFilterList,
  toggleTagInFilterList,
} from '@/lib/tab-ui-helpers';
import {
  SHARE_IMPORT_STORAGE_KEY,
  type ShareGroupPayload,
} from '@/lib/share-codec';
import { LinkItem, LinkStatus } from '@/lib/types';
import type { ImportModalPrefill } from '@/components/ChromeTabGroupModal';
import type { QuickSavePayload } from '@/components/QuickSaveSheet';
import type { BoardFacetFilter } from '@/components/kanban/BoardFilterBar';
import type { ApplyBoardFilterPayload } from '@/components/CommandPalette';
import type { HygieneStudioTab } from '@/components/HygieneStudioModal';
import {
  formatShortcutCopy,
  getModKey,
  useIsMacPlatform,
} from '@/lib/platform';

const HANDLED_QUERY_PARAMS = [
  'action',
  'add_url',
  'add_title',
  'share_url',
  'share_title',
  'share_text',
  'popup',
] as const;

const URL_IN_TEXT_REGEX = /https?:\/\/[^\s<>"'`]+/gi;

function extractAllHttpUrls(rawValues: ReadonlyArray<string | null>): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  const pushValid = (candidate: string) => {
    const stripped = stripTrailingUrlPunctuation(candidate.trim());
    if (!stripped) return;
    const cleaned = cleanTrackingUrl(stripped).url;
    const check = validateUserUrlInput(cleaned);
    if (!check.ok) return;
    if (seen.has(check.url)) return;
    seen.add(check.url);
    results.push(check.url);
  };

  for (const raw of rawValues) {
    if (!raw) continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^https?:\/\//i.test(trimmed) && !/\s/.test(trimmed)) {
      pushValid(trimmed);
      continue;
    }
    const matches = trimmed.match(URL_IN_TEXT_REGEX);
    if (!matches) continue;
    for (const match of matches) {
      pushValid(match);
    }
  }
  return results;
}

const AddLinkModal = createRetryableModal(
  async () => ({
    default: (await import('@/components/AddLinkModal')).AddLinkModal,
  }),
  { variant: 'modal' }
);
const EditLinkModal = createRetryableModal(
  async () => ({
    default: (await import('@/components/EditLinkModal')).EditLinkModal,
  }),
  { variant: 'modal' }
);
const ChromeTabGroupModal = createRetryableModal(
  async () => ({
    default: (await import('@/components/ChromeTabGroupModal'))
      .ChromeTabGroupModal,
  }),
  { variant: 'modal' }
);
const CommandPalette = createRetryableModal(
  async () => ({
    default: (await import('@/components/CommandPalette')).CommandPalette,
  }),
  { variant: 'palette' }
);
const BackgroundModal = createRetryableModal(
  async () => ({
    default: (await import('@/components/BackgroundModal')).BackgroundModal,
  }),
  { variant: 'modal' }
);
const QuickSaveSheet = createRetryableModal(
  async () => ({
    default: (await import('@/components/QuickSaveSheet')).QuickSaveSheet,
  }),
  { variant: 'modal' }
);
const KeyboardShortcutsModal = createRetryableModal(
  async () => ({
    default: (await import('@/components/KeyboardShortcutsModal'))
      .KeyboardShortcutsModal,
  }),
  { variant: 'modal' }
);
const HygieneStudioModal = createRetryableModal(
  async () => ({
    default: (await import('@/components/HygieneStudioModal'))
      .HygieneStudioModal,
  }),
  { variant: 'modal' }
);

function usePageModal(
  fallbackReturnFocusRef?: React.RefObject<HTMLElement | null>
) {
  const [isOpen, setIsOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const open = useCallback(() => {
    // Capture before React applies inert to <header>/<main> (which blurs activeElement).
    const active = document.activeElement;
    if (fallbackReturnFocusRef) {
      if (active instanceof HTMLElement && !active.closest('[role="dialog"]')) {
        returnFocusRef.current = active;
      } else if (fallbackReturnFocusRef.current) {
        returnFocusRef.current = fallbackReturnFocusRef.current;
      }
    } else {
      returnFocusRef.current = active instanceof HTMLElement ? active : null;
    }
    window.dispatchEvent(new CustomEvent('tabflow:close-popovers'));
    setHasOpened(true);
    setIsOpen(true);
  }, [fallbackReturnFocusRef]);

  const close = useCallback((restoreFocus = true) => {
    setIsOpen(false);
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (restoreFocus && target) {
      requestAnimationFrame(() => {
        if (target.isConnected) {
          target.focus();
        }
      });
    }
  }, []);

  const abort = useCallback(() => {
    setHasOpened(false);
    close(true);
  }, [close]);

  return { isOpen, hasOpened, open, close, abort, returnFocusRef };
}

export default function HomePage() {
  const isLoading = useLinkStore((s) => s.isLoading);
  const activeFolderId = useLinkStore((s) => s.activeFolderId);
  const cloudSyncStatus = useLinkStore((s) => s.cloudSyncStatus);
  const setActiveFolderId = useLinkStore((s) => s.setActiveFolderId);
  const fetchInitialData = useLinkStore((s) => s.fetchInitialData);
  const initCardDensity = useLinkStore((s) => s.initCardDensity);
  const initAutoTranslateCjk = useLinkStore((s) => s.initAutoTranslateCjk);
  const initTheme = useThemeStore((s) => s.initTheme);
  const { t, initLanguage } = useLanguageStore();
  const isMac = useIsMacPlatform();
  const commandPalette = usePageModal();
  const addModal = usePageModal(commandPalette.returnFocusRef);
  const editModal = usePageModal();
  const importModal = usePageModal(commandPalette.returnFocusRef);
  const backgroundModal = usePageModal(commandPalette.returnFocusRef);
  const shortcutsModal = usePageModal(commandPalette.returnFocusRef);
  const hygieneModal = usePageModal(commandPalette.returnFocusRef);
  const quickSaveModal = usePageModal();
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [externalModalCount, setExternalModalCount] = useState(0);
  const [modalDefaultStatus, setModalDefaultStatus] = useState<LinkStatus>(
    LinkStatus.UNREAD
  );
  const [modalDefaultFolderId, setModalDefaultFolderId] = useState<
    string | null
  >(null);
  const [editingLink, setEditingLink] = useState<LinkItem | null>(null);
  const [importPrefill, setImportPrefill] =
    useState<ImportModalPrefill | null>(null);
  const [quickSavePayload, setQuickSavePayload] =
    useState<QuickSavePayload | null>(null);
  const [hygieneInitialTab, setHygieneInitialTab] =
    useState<HygieneStudioTab>('health');
  const [statusFilter, setStatusFilter] = useState<BoardStatusFilter>('active');
  const [activeTags, setActiveTags] = useState<string[]>([]);
  const [tagFilterMode, setTagFilterMode] = useState<BoardTagFilterMode>('all');
  const [activeFacets, setActiveFacets] = useState<Set<BoardFacetFilter>>(
    () => new Set()
  );
  const [hasHydratedUrlFilters, setHasHydratedUrlFilters] = useState(false);
  const [shareToastMessage, setShareToastMessage] = useState<string | null>(
    null
  );
  const mobileDrawerTriggerRef = useRef<HTMLButtonElement | null>(null);
  const handledQueryIntentRef = useRef(false);
  const handledShareImportRef = useRef(false);
  const hasHydratedUrlFiltersRef = useRef(false);
  const pendingUrlFolderIdRef = useRef<string | null>(null);

  const {
    isOpen: isCommandPaletteOpen,
    open: openCommandPalette,
    close: handleCloseCommandPalette,
  } = commandPalette;
  const { open: openAddModal, close: closeAddModal } = addModal;
  const {
    open: openImportModalRaw,
    close: closeImportModalRaw,
    abort: abortImportModalRaw,
  } = importModal;
  const { open: openEditModal } = editModal;
  const { open: openShortcutsModal } = shortcutsModal;
  const { open: openHygieneModalRaw } = hygieneModal;
  const {
    open: openQuickSaveRaw,
    close: closeQuickSaveRaw,
    abort: abortQuickSaveRaw,
  } = quickSaveModal;

  const handleOpenHygieneStudio = useCallback(
    (tab: HygieneStudioTab = 'health') => {
      setHygieneInitialTab(tab);
      openHygieneModalRaw();
    },
    [openHygieneModalRaw]
  );

  const handleCloseQuickSave = useCallback(
    (restoreFocus = true) => {
      setQuickSavePayload(null);
      closeQuickSaveRaw(restoreFocus);
    },
    [closeQuickSaveRaw]
  );

  const handleAbortQuickSave = useCallback(() => {
    setQuickSavePayload(null);
    abortQuickSaveRaw();
  }, [abortQuickSaveRaw]);

  const handleOpenImportModal = useCallback(
    (prefill?: ImportModalPrefill) => {
      setImportPrefill(prefill ?? null);
      openImportModalRaw();
    },
    [openImportModalRaw]
  );

  const handleCloseImportModal = useCallback(() => {
    setImportPrefill(null);
    closeImportModalRaw();
  }, [closeImportModalRaw]);

  const handleAbortImportModal = useCallback(() => {
    setImportPrefill(null);
    abortImportModalRaw();
  }, [abortImportModalRaw]);

  const handleHandoffAddToImport = useCallback(
    (prefill: ImportModalPrefill) => {
      closeAddModal(false);
      setImportPrefill(prefill);
      openImportModalRaw();
    },
    [closeAddModal, openImportModalRaw]
  );

  const shortcutHint = `${getModKey(isMac)}+K`;

  const preloadCommandPalette = useCallback(() => {
    void CommandPalette.preload();
  }, []);

  const preloadImportModal = useCallback(() => {
    void ChromeTabGroupModal.preload();
  }, []);

  const preloadBackgroundModal = useCallback(() => {
    void BackgroundModal.preload();
  }, []);

  const preloadHygieneStudio = useCallback(() => {
    void HygieneStudioModal.preload();
  }, []);

  const handleOpenMobileDrawer = useCallback(() => {
    setIsMobileDrawerOpen(true);
  }, []);

  useEffect(() => {
    initTheme();
    initLanguage();
    initCardDensity();
    initAutoTranslateCjk();
    usePreferencesStore.getState().initViewMode();
    fetchInitialData();
  }, [
    initTheme,
    initLanguage,
    initCardDensity,
    initAutoTranslateCjk,
    fetchInitialData,
  ]);

  // Subscribe imperatively so link mutations trigger enrichment without re-rendering HomePage.
  useEffect(() => {
    const initial = useLinkStore.getState();
    let prevAuthUid = initial.authUser?.uid ?? null;
    let prevLinks = initial.links;
    let prevIsLoading = initial.isLoading;

    const syncEnrichment = (
      state: ReturnType<typeof useLinkStore.getState>,
      forceEnqueue = false
    ) => {
      const nextAuthUid = state.authUser?.uid ?? null;
      const authChanged = nextAuthUid !== prevAuthUid;
      if (authChanged) {
        prevAuthUid = nextAuthUid;
        useEnrichmentStore.getState().resetEnrichmentTracking();
      }
      const linksChanged = state.links !== prevLinks;
      prevLinks = state.links;
      if (
        !state.isLoading &&
        state.links.length > 0 &&
        (forceEnqueue || linksChanged || authChanged)
      ) {
        useEnrichmentStore.getState().enqueueLinksForEnrichment(state.links);
      }
    };

    syncEnrichment(initial, true);

    return useLinkStore.subscribe((state) => {
      const becameLoaded = prevIsLoading && !state.isLoading;
      prevIsLoading = state.isLoading;
      syncEnrichment(state, becameLoaded);
    });
  }, []);

  // Complete serverless /share#... handoff into either Guest or Signed-in workspace once hydrated.
  useEffect(() => {
    if (isLoading || handledShareImportRef.current) return;
    if (typeof window === 'undefined') return;
    let raw: string | null = null;
    try {
      raw = window.sessionStorage.getItem(SHARE_IMPORT_STORAGE_KEY);
      if (raw) {
        window.sessionStorage.removeItem(SHARE_IMPORT_STORAGE_KEY);
      }
    } catch {
      return;
    }
    if (!raw) return;
    handledShareImportRef.current = true;

    let parsed: ShareGroupPayload | null = null;
    try {
      const candidate = JSON.parse(raw) as ShareGroupPayload;
      if (
        candidate &&
        candidate.v === 1 &&
        typeof candidate.n === 'string' &&
        Array.isArray(candidate.t) &&
        candidate.t.length > 0
      ) {
        parsed = candidate;
      }
    } catch {
      parsed = null;
    }
    if (!parsed) return;

    const payload = parsed;
    void (async () => {
      const store = useLinkStore.getState();
      const tabs = payload.t
        .map((entry) => {
          const url = toHttpUrlOrEmpty(entry[1]);
          if (!url) return null;
          return {
            url,
            ...(entry[0] ? { title: entry[0] } : {}),
            ...(Array.isArray(entry[2]) ? { tags: entry[2] } : {}),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);
      if (tabs.length === 0) return;

      const created = await store.createFolderWithLinks({
        name: payload.n,
        color: payload.c ?? pickNextTabGroupColor(store.folders.length),
        tabs,
        focusInlineRename: false,
      });
      if (created) {
        setShareToastMessage(
          useLanguageStore
            .getState()
            .t.bookmarklet.shareTargetImported(created.name)
        );
      }
    })();
  }, [isLoading]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const applyFiltersFromUrl = (isInitial: boolean) => {
      const parsed = parseBoardFiltersFromSearch(window.location.search);
      setStatusFilter(parsed.status);
      setActiveTags(parsed.tags);
      setTagFilterMode(parsed.tagMode);
      if (isInitial) {
        pendingUrlFolderIdRef.current = parsed.folderId;
        if (parsed.folderId === null) {
          setActiveFolderId(null);
        }
      } else {
        pendingUrlFolderIdRef.current = null;
        const folders = useLinkStore.getState().folders;
        const nextFolderId =
          parsed.folderId && folders.some((f) => f.id === parsed.folderId)
            ? parsed.folderId
            : null;
        setActiveFolderId(nextFolderId);
      }
    };

    if (!hasHydratedUrlFiltersRef.current) {
      hasHydratedUrlFiltersRef.current = true;
      applyFiltersFromUrl(true);
      setHasHydratedUrlFilters(true);
    }

    const handlePopState = () => {
      applyFiltersFromUrl(false);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [setActiveFolderId]);

  useEffect(() => {
    if (isLoading || !hasHydratedUrlFilters || typeof window === 'undefined') {
      return;
    }

    if (pendingUrlFolderIdRef.current !== null) {
      const requestedId = pendingUrlFolderIdRef.current;
      const store = useLinkStore.getState();
      const exists = store.folders.some((f) => f.id === requestedId);
      if (exists) {
        pendingUrlFolderIdRef.current = null;
        setActiveFolderId(requestedId);
        return;
      }
      if (store.authUser && cloudSyncStatus === 'connecting') {
        return;
      }
      pendingUrlFolderIdRef.current = null;
    }

    const nextSearch = buildBoardFilterSearch(window.location.search, {
      status: statusFilter,
      tags: activeTags,
      tagMode: tagFilterMode,
      folderId: activeFolderId,
    });
    if (nextSearch === window.location.search) return;

    const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`;
    try {
      window.history.replaceState(null, '', nextUrl);
    } catch {
      // Restricted history environment: keep filters working in state.
    }
  }, [
    isLoading,
    hasHydratedUrlFilters,
    cloudSyncStatus,
    statusFilter,
    activeTags,
    tagFilterMode,
    activeFolderId,
    setActiveFolderId,
  ]);

  useEffect(() => {
    const handleExternalModal = (event: Event) => {
      const delta = (event as CustomEvent<{ delta?: number }>).detail?.delta;
      if (delta === 1 || delta === -1) {
        setExternalModalCount((count) => Math.max(0, count + delta));
      }
    };
    window.addEventListener('tabflow:external-modal', handleExternalModal);
    return () =>
      window.removeEventListener('tabflow:external-modal', handleExternalModal);
  }, []);

  const handleOpenAddModal = useCallback(
    (
      defaultStatus: LinkStatus = LinkStatus.UNREAD,
      defaultFolderId?: string
    ) => {
      setModalDefaultStatus(defaultStatus);
      setModalDefaultFolderId(defaultFolderId ?? null);
      openAddModal();
    },
    [openAddModal]
  );

  const handleOpenAddModalFromPalette = useCallback(() => {
    handleOpenAddModal(LinkStatus.UNREAD);
  }, [handleOpenAddModal]);

  const handleOpenEditModal = useCallback(
    (link: LinkItem) => {
      setEditingLink(link);
      openEditModal();
    },
    [openEditModal]
  );

  const handleFilterByTag = useCallback((tag: string) => {
    setActiveTags((prev) => toggleTagInFilterList(prev, tag));
  }, []);

  const handleTagRenamed = useCallback(
    (sourceTag: string, targetTag: string) => {
      setActiveTags((prev) =>
        remapTagFiltersAfterRename(prev, sourceTag, targetTag)
      );
    },
    []
  );

  const handleTagDeleted = useCallback((tag: string) => {
    setActiveTags((prev) => removeTagFromFilterList(prev, tag));
  }, []);

  const handleApplyBoardFilter = useCallback(
    (filter: ApplyBoardFilterPayload) => {
      if (filter.status !== undefined) {
        if (filter.status === 'archived') {
          void useLinkStore.getState().ensureArchivedLinksLoaded();
        }
        setStatusFilter(filter.status);
      }
      if (filter.tags !== undefined) {
        setActiveTags(filter.tags);
      }
      if (filter.facets !== undefined) {
        setActiveFacets(new Set(filter.facets));
      }
      if (filter.folderId !== undefined) {
        setActiveFolderId(filter.folderId);
      }
    },
    [setActiveFolderId]
  );

  useEffect(() => {
    const isEditableElement = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (target.isContentEditable) return true;
      return Boolean(target.closest('[contenteditable="true"]'));
    };

    const focusCard = (el: HTMLElement | null) => {
      if (!el) return;
      if (!el.hasAttribute('tabindex')) {
        el.tabIndex = -1;
      }
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };

    const getFocusedLinkCardEl = (): HTMLElement | null => {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement)) return null;
      return active.closest<HTMLElement>('[id^="tab-link-card-"]');
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;

      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        if (!isCommandPaletteOpen && document.querySelector('[role="dialog"]')) {
          return;
        }
        e.preventDefault();
        if (isCommandPaletteOpen) {
          handleCloseCommandPalette(true);
        } else {
          openCommandPalette();
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableElement(e.target)) return;
      if (document.querySelector('[role="dialog"]')) return;

      if (e.key === '?') {
        e.preventDefault();
        openShortcutsModal();
        return;
      }

      if (e.shiftKey) return;

      const key = e.key.toLowerCase();
      if (key === '/') {
        e.preventDefault();
        openCommandPalette();
        return;
      }
      if (key === 'n') {
        e.preventDefault();
        handleOpenAddModal(LinkStatus.UNREAD);
        return;
      }
      if (key === '1') {
        e.preventDefault();
        setStatusFilter('active');
        return;
      }
      if (key === '2') {
        e.preventDefault();
        setStatusFilter('unread');
        return;
      }
      if (key === '3') {
        e.preventDefault();
        setStatusFilter('reading');
        return;
      }
      if (key === '4') {
        e.preventDefault();
        void useLinkStore.getState().ensureArchivedLinksLoaded();
        setStatusFilter('archived');
        return;
      }
      if (key === 'v') {
        e.preventDefault();
        usePreferencesStore.getState().toggleViewMode();
        return;
      }
      if (key === '[') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('tabflow:toggle-sidebar'));
        return;
      }

      if (key === 'j' || key === 'k') {
        const currentCard = getFocusedLinkCardEl();
        const currentLane = currentCard?.closest<HTMLElement>(
          'section[id^="tab-group-col-"]'
        );
        const scope: ParentNode = currentLane ?? document;
        const cards = Array.from(
          scope.querySelectorAll<HTMLElement>('[id^="tab-link-card-"]')
        );
        if (cards.length === 0) return;
        e.preventDefault();
        const currentIdx = currentCard ? cards.indexOf(currentCard) : -1;
        const nextIdx =
          currentIdx === -1
            ? 0
            : key === 'j'
            ? Math.min(cards.length - 1, currentIdx + 1)
            : Math.max(0, currentIdx - 1);
        focusCard(cards[nextIdx] ?? null);
        return;
      }

      if (key === 'h' || key === 'l') {
        const lanes = Array.from(
          document.querySelectorAll<HTMLElement>('section[id^="tab-group-col-"]')
        ).filter((lane) => lane.querySelector('[id^="tab-link-card-"]'));
        if (lanes.length === 0) return;
        e.preventDefault();
        const currentCard = getFocusedLinkCardEl();
        const currentLane = currentCard?.closest<HTMLElement>(
          'section[id^="tab-group-col-"]'
        );
        const currentLaneIdx = currentLane ? lanes.indexOf(currentLane) : -1;
        const targetLaneIdx =
          currentLaneIdx === -1
            ? 0
            : key === 'l'
            ? Math.min(lanes.length - 1, currentLaneIdx + 1)
            : Math.max(0, currentLaneIdx - 1);
        const firstCard =
          lanes[targetLaneIdx]?.querySelector<HTMLElement>(
            '[id^="tab-link-card-"]'
          ) ?? null;
        focusCard(firstCard);
        return;
      }

      if (key === 'o' || key === 'a' || key === 'r' || key === 'p' || key === 'c') {
        const currentCard = getFocusedLinkCardEl();
        if (!currentCard) return;
        const linkId = currentCard.id.replace(/^tab-link-card-/, '');
        const store = useLinkStore.getState();
        const link = store.links.find((item) => item.id === linkId);
        if (!link) return;

        if (key === 'o') {
          const safeUrl = toHttpUrlOrEmpty(link.url);
          if (safeUrl) {
            e.preventDefault();
            window.open(safeUrl, '_blank', 'noopener,noreferrer');
          }
          return;
        }
        if (key === 'a') {
          e.preventDefault();
          const nextStatus =
            link.status === LinkStatus.ARCHIVED
              ? LinkStatus.UNREAD
              : LinkStatus.ARCHIVED;
          void store.updateLink(link.id, { status: nextStatus });
          return;
        }
        if (key === 'r') {
          e.preventDefault();
          const nextStatus =
            link.status === LinkStatus.READING
              ? LinkStatus.UNREAD
              : LinkStatus.READING;
          void store.updateLink(link.id, { status: nextStatus });
          return;
        }
        if (key === 'p') {
          e.preventDefault();
          void store.toggleLinkPinned(link.id);
          return;
        }
        if (key === 'c') {
          e.preventDefault();
          void navigator.clipboard
            ?.writeText(link.url)
            .then(() => {
              setShareToastMessage(t.board.copiedUrl);
            })
            .catch(() => {});
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isCommandPaletteOpen,
    openCommandPalette,
    handleCloseCommandPalette,
    openShortcutsModal,
    handleOpenAddModal,
    t.board.copiedUrl,
  ]);

  useEffect(() => {
    if (isLoading || handledQueryIntentRef.current) return;
    if (typeof window === 'undefined') return;

    const params = new URLSearchParams(window.location.search);
    const hasRelevantParam = HANDLED_QUERY_PARAMS.some((key) =>
      params.has(key)
    );
    if (!hasRelevantParam) return;

    handledQueryIntentRef.current = true;

    const action = params.get('action')?.trim().toLowerCase() ?? '';
    const isPopupMode = params.get('popup') === '1';
    const addUrlParam = params.get('add_url');
    const shareUrlParam = params.get('share_url');
    const shareTextParam = params.get('share_text');
    const explicitTitle =
      params.get('add_title')?.trim() ||
      params.get('share_title')?.trim() ||
      '';

    const extractedUrls = extractAllHttpUrls([
      addUrlParam,
      shareUrlParam,
      shareTextParam,
    ]);

    let resolvedTitle = explicitTitle;
    if (!resolvedTitle && shareTextParam && extractedUrls.length === 1) {
      const residual = shareTextParam
        .replace(URL_IN_TEXT_REGEX, '')
        .replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/g, '')
        .trim();
      if (residual && residual.length <= 200) {
        resolvedTitle = residual;
      }
    }

    for (const key of HANDLED_QUERY_PARAMS) {
      params.delete(key);
    }
    const remainingSearch = params.toString();
    const cleanUrl = `${window.location.pathname}${
      remainingSearch ? `?${remainingSearch}` : ''
    }${window.location.hash}`;
    try {
      window.history.replaceState(null, '', cleanUrl);
    } catch {
      // Restricted history environment: proceed without failing the action.
    }

    if (action === 'add') {
      handleOpenAddModal(LinkStatus.UNREAD);
      return;
    }

    if (action === 'search') {
      openCommandPalette();
      return;
    }

    if (extractedUrls.length === 0) return;

    const quickSaveItems = extractedUrls.map((url, idx) => ({
      url,
      ...(idx === 0 && extractedUrls.length === 1 && resolvedTitle
        ? { title: resolvedTitle }
        : {}),
    }));
    setQuickSavePayload({
      items: quickSaveItems,
      isPopupMode,
    });
    openQuickSaveRaw();
  }, [isLoading, handleOpenAddModal, openCommandPalette, openQuickSaveRaw]);

  useEffect(() => {
    if (!shareToastMessage) return;
    const timer = window.setTimeout(() => {
      setShareToastMessage(null);
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [shareToastMessage]);

  const isPageModalOpen =
    addModal.isOpen ||
    editModal.isOpen ||
    importModal.isOpen ||
    commandPalette.isOpen ||
    backgroundModal.isOpen ||
    shortcutsModal.isOpen ||
    hygieneModal.isOpen ||
    quickSaveModal.isOpen;
  const isAnyModalOpen = isPageModalOpen || externalModalCount > 0;

  return (
    <div
      suppressHydrationWarning
      className="h-dvh max-h-dvh w-full overflow-hidden flex flex-col bg-[var(--tf-canvas)] text-[var(--tf-text)] transition-colors duration-200"
    >
      <a href="#workspace-main" className="tf-skip-link">
        {t.header.skipToWorkspace}
      </a>

      <header
        inert={isAnyModalOpen}
        className="shrink-0 flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-1.5 gap-y-0 sm:gap-2 md:gap-2.5 xl:gap-3.5 px-2 sm:px-3 md:px-4 xl:px-6 py-1.5 sm:py-0 sm:h-14 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] transition-colors duration-200"
      >
        <h1 className="m-0 flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setActiveFolderId(null)}
            className="inline-flex items-center gap-1.5 sm:gap-2 min-h-[44px] sm:min-h-0 touch:min-h-[44px] py-1 rounded-[var(--tf-radius-sm)] text-[var(--tf-text)] tf-press whitespace-nowrap shrink-0"
          >
            <TabFlowLogo className="w-6 h-6 sm:w-7 sm:h-7 shrink-0" />
            <TabFlowWordmark />
          </button>
        </h1>

        <div className="hidden sm:flex sm:ml-auto sm:w-auto min-w-0 items-center justify-end gap-2">
          <button
            type="button"
            data-testid="quick-search-trigger"
            onPointerEnter={preloadCommandPalette}
            onFocus={preloadCommandPalette}
            onClick={openCommandPalette}
            title={formatShortcutCopy(t.commandPalette.triggerTitle, isMac)}
            className="inline-flex items-center justify-between gap-1.5 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:h-11 sm:w-36 md:w-44 lg:w-56 xl:w-64 px-3 md:px-2.5 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] transition-colors tf-press whitespace-nowrap"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <Search
                className="w-4 h-4 text-[var(--tf-text-muted)] shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">{t.commandPalette.triggerLabel}</span>
            </span>
            <span
              aria-hidden="true"
              className="hidden md:inline tf-text-sm tf-tabular text-[var(--tf-text-muted)] shrink-0"
            >
              {shortcutHint}
            </span>
          </button>
        </div>

        <span
          aria-hidden="true"
          className="hidden sm:block w-px h-5 bg-[var(--tf-border)] shrink-0"
        />

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <AuthControl />
          <HeaderToolsMenu
            onOpenImportModal={() => handleOpenImportModal()}
            onOpenBackgroundModal={backgroundModal.open}
            onOpenShortcutsModal={shortcutsModal.open}
            onOpenHygieneStudio={() => handleOpenHygieneStudio('health')}
            onPreloadImportModal={preloadImportModal}
            onPreloadBackgroundModal={preloadBackgroundModal}
            onPreloadHygieneStudio={preloadHygieneStudio}
          />
        </div>

        <div className="flex sm:hidden w-full min-w-0 items-center justify-between gap-2 pt-1.5 mt-1 border-t border-[var(--tf-border)]">
          <button
            type="button"
            data-testid="quick-search-trigger-mobile"
            onPointerEnter={preloadCommandPalette}
            onFocus={preloadCommandPalette}
            onClick={openCommandPalette}
            title={formatShortcutCopy(t.commandPalette.triggerTitle, isMac)}
            className="flex-1 inline-flex items-center justify-between gap-1.5 min-w-[44px] min-h-[44px] px-3 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:border-[var(--tf-border-strong)] transition-colors tf-press whitespace-nowrap"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <Search
                className="w-4 h-4 text-[var(--tf-text-muted)] shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">{t.commandPalette.triggerLabel}</span>
            </span>
          </button>
        </div>
      </header>

      <WorkspaceDndProvider>
        <main
          id="workspace-main"
          tabIndex={-1}
          inert={isAnyModalOpen}
          className="relative flex-1 flex flex-row min-h-0 overflow-hidden"
        >
          <Sidebar
            isMobileDrawerOpen={isMobileDrawerOpen}
            onMobileDrawerOpenChange={setIsMobileDrawerOpen}
            mobileDrawerTriggerRef={mobileDrawerTriggerRef}
          />
          <KanbanBoard
            onOpenAddModal={handleOpenAddModal}
            onEditLink={handleOpenEditModal}
            onOpenImportModal={handleOpenImportModal}
            onOpenHygieneStudio={handleOpenHygieneStudio}
            isMobileDrawerOpen={isMobileDrawerOpen}
            onOpenMobileDrawer={handleOpenMobileDrawer}
            mobileDrawerTriggerRef={mobileDrawerTriggerRef}
            activeTags={activeTags}
            onActiveTagsChange={setActiveTags}
            tagFilterMode={tagFilterMode}
            onTagFilterModeChange={setTagFilterMode}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            activeFacets={activeFacets}
            onActiveFacetsChange={setActiveFacets}
          />
        </main>
      </WorkspaceDndProvider>

      {shareToastMessage && (
        <div
          role="status"
          aria-live="polite"
          data-testid="share-target-imported-toast"
          className="fixed bottom-5 right-4 sm:right-6 z-40 max-w-[min(24rem,calc(100vw-2rem))] px-3.5 py-2.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover tf-pop-in flex items-center gap-2.5"
        >
          <Check
            className="w-4 h-4 text-[var(--tf-accent-text)] shrink-0"
            aria-hidden="true"
          />
          <span className="tf-text-sm font-medium min-w-0 flex-1 truncate">
            {shareToastMessage}
          </span>
          <button
            type="button"
            onClick={() => setShareToastMessage(null)}
            aria-label={t.board.dismissNoticeAria}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] -my-2 -mr-2 md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] md:my-0 md:mr-0 touch:min-w-[44px] touch:min-h-[44px] touch:-my-2 touch:-mr-2 rounded-[var(--tf-radius-sm)] text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {addModal.hasOpened && (
        <ModalErrorBoundary onClose={addModal.abort}>
          <AddLinkModal
            isOpen={addModal.isOpen}
            defaultStatus={modalDefaultStatus}
            defaultFolderId={modalDefaultFolderId}
            onClose={addModal.close}
            onHandoffToImportModal={handleHandoffAddToImport}
          />
        </ModalErrorBoundary>
      )}

      {editModal.hasOpened && (
        <ModalErrorBoundary onClose={editModal.abort}>
          <EditLinkModal
            isOpen={editModal.isOpen}
            link={editingLink}
            onClose={editModal.close}
          />
        </ModalErrorBoundary>
      )}

      {importModal.hasOpened && (
        <ModalErrorBoundary onClose={handleAbortImportModal}>
          <ChromeTabGroupModal
            isOpen={importModal.isOpen}
            initialText={importPrefill?.initialText}
            initialHtml={importPrefill?.initialHtml}
            defaultFolderId={importPrefill?.defaultFolderId}
            onClose={handleCloseImportModal}
          />
        </ModalErrorBoundary>
      )}

      {commandPalette.hasOpened && (
        <ModalErrorBoundary onClose={commandPalette.abort}>
          <CommandPalette
            isOpen={isCommandPaletteOpen}
            onClose={handleCloseCommandPalette}
            onOpenBackgroundModal={backgroundModal.open}
            onOpenAddModal={handleOpenAddModalFromPalette}
            onOpenImportModal={() => handleOpenImportModal()}
            onOpenShortcutsModal={shortcutsModal.open}
            onOpenHygieneStudio={() => handleOpenHygieneStudio('health')}
            onFilterByTag={handleFilterByTag}
            onApplyBoardFilter={handleApplyBoardFilter}
          />
        </ModalErrorBoundary>
      )}

      {backgroundModal.hasOpened && (
        <ModalErrorBoundary onClose={backgroundModal.abort}>
          <BackgroundModal
            isOpen={backgroundModal.isOpen}
            onClose={backgroundModal.close}
          />
        </ModalErrorBoundary>
      )}

      {shortcutsModal.hasOpened && (
        <ModalErrorBoundary onClose={shortcutsModal.abort}>
          <KeyboardShortcutsModal
            isOpen={shortcutsModal.isOpen}
            onClose={shortcutsModal.close}
          />
        </ModalErrorBoundary>
      )}

      {hygieneModal.hasOpened && (
        <ModalErrorBoundary onClose={hygieneModal.abort}>
          <HygieneStudioModal
            isOpen={hygieneModal.isOpen}
            initialTab={hygieneInitialTab}
            onClose={hygieneModal.close}
            onFilterByTag={handleFilterByTag}
            onTagRenamed={handleTagRenamed}
            onTagDeleted={handleTagDeleted}
          />
        </ModalErrorBoundary>
      )}

      {quickSaveModal.hasOpened && (
        <ModalErrorBoundary onClose={handleAbortQuickSave}>
          <QuickSaveSheet
            isOpen={quickSaveModal.isOpen}
            payload={quickSavePayload}
            onClose={handleCloseQuickSave}
            onSaved={(summaryLabel) =>
              setShareToastMessage(
                summaryLabel === t.quickSave.savedFallbackNotice
                  ? summaryLabel
                  : t.bookmarklet.shareTargetImported(summaryLabel)
              )
            }
          />
        </ModalErrorBoundary>
      )}
    </div>
  );
}

