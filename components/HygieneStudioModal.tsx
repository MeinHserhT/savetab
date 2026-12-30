'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Filter,
  Globe,
  History,
  Link2,
  Loader2,
  Merge,
  Pencil,
  Pin,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Square,
  Tag,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import { useLinkStore } from '@/store/useLinkStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { getTabGroupStyles } from '@/components/kanban/tab-group-styles';
import { IconSwap } from '@/components/IconSwap';
import { LinkItem, LinkStatus, MAX_TAG_LENGTH, TabGroupColor } from '@/lib/types';
import { truncateUtf8 } from '@/lib/kanban-rules';
import { getVisibleLinkTags } from '@/lib/tab-ui-helpers';
import {
  buildDuplicateClusters,
  buildWaybackUrl,
  collectWorkspaceTagStats,
  findSimilarTagPairs,
  type HealthScanScope,
  isLinkBroken,
  type LinkHealthKind,
  type LinkHealthProbeResult,
  planDuplicateClusterMerge,
  sanitizeWorkspaceTagName,
  selectHealthScanTargets,
} from '@/lib/workspace-hygiene';
import { useAnimatedPresence } from '@/lib/usePresence';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';

export type HygieneStudioTab = 'health' | 'duplicates' | 'tags';

export interface HygieneStudioModalProps {
  isOpen: boolean;
  initialTab?: HygieneStudioTab;
  onClose: () => void;
  onFilterByTag?: (tag: string) => void;
  onTagRenamed?: (sourceTag: string, targetTag: string) => void;
  onTagDeleted?: (tag: string) => void;
}

type HealthResultFilter =
  | 'issues'
  | 'broken'
  | 'unreachable'
  | 'restricted'
  | 'redirected'
  | 'ok';

const HEALTH_BATCH_SIZE = 10;
const HEALTH_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_429_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 1500;

interface CachedProbeEntry {
  result: LinkHealthProbeResult;
  checkedAt: number;
}

// Module-level session cache avoids re-probing identical URLs if the user reopens the modal quickly.
const sessionHealthCache = new Map<string, CachedProbeEntry>();

function readCachedProbe(url: string, nowMs: number): LinkHealthProbeResult | null {
  const cached = sessionHealthCache.get(url);
  if (!cached) return null;
  if (nowMs - cached.checkedAt > HEALTH_CACHE_TTL_MS) {
    sessionHealthCache.delete(url);
    return null;
  }
  return cached.result;
}

function isIssueHealthKind(kind: LinkHealthKind): boolean {
  return kind !== 'ok';
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchHealthBatch(
  urls: string[],
  signal: AbortSignal
): Promise<{ ok: true; results: LinkHealthProbeResult[] } | { ok: false; rateLimited: boolean }> {
  for (let attempt = 0; attempt <= MAX_429_RETRIES; attempt += 1) {
    if (signal.aborted) return { ok: false, rateLimited: false };
    try {
      const response = await fetch('/api/links/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls }),
        signal,
      });
      if (response.status === 429) {
        if (attempt < MAX_429_RETRIES) {
          const retryAfterHeader = response.headers.get('retry-after');
          const parsedRetrySec = retryAfterHeader ? Number(retryAfterHeader) : Number.NaN;
          const delayMs =
            Number.isFinite(parsedRetrySec) && parsedRetrySec > 0
              ? Math.min(parsedRetrySec * 1000, 6000)
              : RETRY_BASE_DELAY_MS * (attempt + 1);
          const waited = await sleepWithAbort(delayMs, signal);
          if (!waited) return { ok: false, rateLimited: false };
          continue;
        }
        return { ok: false, rateLimited: true };
      }
      if (!response.ok) {
        return { ok: false, rateLimited: false };
      }
      const data = (await response.json()) as {
        results?: LinkHealthProbeResult[];
      };
      if (!Array.isArray(data.results)) {
        return { ok: false, rateLimited: false };
      }
      return { ok: true, results: data.results };
    } catch {
      return { ok: false, rateLimited: false };
    }
  }
  return { ok: false, rateLimited: true };
}

export function HygieneStudioModal(props: HygieneStudioModalProps) {
  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(props.isOpen, 140);

  if (!shouldRender) return null;

  return (
    <HygieneStudioModalBody
      {...props}
      isClosing={isClosing}
      dataState={dataState}
      handleAnimationEnd={handleAnimationEnd}
    />
  );
}

interface HygieneStudioModalBodyProps extends HygieneStudioModalProps {
  isClosing: boolean;
  dataState: 'open' | 'closing';
  handleAnimationEnd: (e: React.AnimationEvent<HTMLElement>) => void;
}

function HygieneStudioModalBody({
  isOpen,
  initialTab = 'health',
  isClosing,
  dataState,
  handleAnimationEnd,
  onClose,
  onFilterByTag,
  onTagRenamed,
  onTagDeleted,
}: HygieneStudioModalBodyProps) {
  const links = useLinkStore((s) => s.links);
  const folders = useLinkStore((s) => s.folders);
  const activeFolderId = useLinkStore((s) => s.activeFolderId);
  const archivedLoaded = useLinkStore((s) => s.archivedLoaded);
  const authUser = useLinkStore((s) => s.authUser);
  const ensureArchivedLinksLoaded = useLinkStore(
    (s) => s.ensureArchivedLinksLoaded
  );
  const applyLinkHealthResults = useLinkStore((s) => s.applyLinkHealthResults);
  const applyLinkPatchesBatch = useLinkStore((s) => s.applyLinkPatchesBatch);
  const bulkUpdateLinksStatus = useLinkStore((s) => s.bulkUpdateLinksStatus);
  const bulkDeleteLinks = useLinkStore((s) => s.bulkDeleteLinks);
  const mergeDuplicateGroups = useLinkStore((s) => s.mergeDuplicateGroups);
  const renameWorkspaceTag = useLinkStore((s) => s.renameWorkspaceTag);
  const deleteWorkspaceTag = useLinkStore((s) => s.deleteWorkspaceTag);

  const mode = useThemeStore((s) => s.mode);
  const t = useLanguageStore((s) => s.t);
  const groupStyles = useMemo(() => getTabGroupStyles(mode), [mode]);

  const [activeTab, setActiveTab] = useState<HygieneStudioTab>(initialTab);
  const [isLoadingArchived, setIsLoadingArchived] = useState(false);

  // --- Link Health state ---
  const [scanScope, setScanScope] = useState<HealthScanScope>('active');
  const [lastScannedScope, setLastScannedScope] =
    useState<HealthScanScope | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number } | null>(null);
  const [scanResultsByLinkId, setScanResultsByLinkId] = useState<
    Record<string, LinkHealthProbeResult>
  >({});
  const [usedCacheOnly, setUsedCacheOnly] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [healthFilter, setHealthFilter] = useState<HealthResultFilter>('issues');
  const [selectedHealthIds, setSelectedHealthIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [retryingLinkId, setRetryingLinkId] = useState<string | null>(null);
  const [updatingRedirectId, setUpdatingRedirectId] = useState<string | null>(null);
  const [healthBulkBusy, setHealthBulkBusy] = useState(false);

  // --- Duplicate Merger state ---
  const [selectedKeepByKey, setSelectedKeepByKey] = useState<Record<string, string>>(
    {}
  );
  const [mergeTagsOpt, setMergeTagsOpt] = useState(true);
  const [preservePinnedOpt, setPreservePinnedOpt] = useState(true);
  const [preserveActiveOpt, setPreserveActiveOpt] = useState(true);
  const [mergingKey, setMergingKey] = useState<string | null>(null);
  const [isMergingAll, setIsMergingAll] = useState(false);

  // --- Tag Manager state ---
  const [tagSearch, setTagSearch] = useState('');
  const [editingTagKey, setEditingTagKey] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [confirmDeleteTagKey, setConfirmDeleteTagKey] = useState<string | null>(
    null
  );
  const [busyTagKey, setBusyTagKey] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const isMountedRef = useRef(true);

  const stopActiveScan = useCallback(() => {
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setIsScanning(false);
  }, []);

  const handleClose = useCallback(() => {
    stopActiveScan();
    onClose();
  }, [stopActiveScan, onClose]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      scanAbortRef.current?.abort();
      scanAbortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    setScanNotice(null);
    setRenameError(null);
    setEditingTagKey(null);
    setConfirmDeleteTagKey(null);

    if (authUser && !archivedLoaded) {
      setIsLoadingArchived(true);
      void ensureArchivedLinksLoaded().finally(() => {
        if (isMountedRef.current) {
          setIsLoadingArchived(false);
        }
      });
    }
  }, [isOpen, initialTab, authUser, archivedLoaded, ensureArchivedLinksLoaded]);

  // Hydrate previously cached session probe results for currently mounted links.
  useEffect(() => {
    if (!isOpen) return;
    const nowMs = Date.now();
    const hydrated: Record<string, LinkHealthProbeResult> = {};
    let count = 0;
    for (const link of links) {
      const cached = readCachedProbe(link.url, nowMs);
      if (cached) {
        hydrated[link.id] = cached;
        count += 1;
      }
    }
    if (count > 0) {
      setScanResultsByLinkId((prev) => ({ ...hydrated, ...prev }));
      setUsedCacheOnly((prev) => prev || Object.keys(hydrated).length > 0);
    }
  }, [isOpen, links]);

  useModalFocusTrap({
    isOpen,
    dialogRef,
    onClose: handleClose,
  });

  const folderById = useMemo(() => {
    const map = new Map(folders.map((f) => [f.id, f]));
    return map;
  }, [folders]);

  const linkById = useMemo(() => {
    const map = new Map(links.map((l) => [l.id, l]));
    return map;
  }, [links]);

  const brokenBoardCount = useMemo(
    () => links.filter((l) => isLinkBroken(l)).length,
    [links]
  );

  // --- Duplicate clusters ---
  const duplicateClusters = useMemo(
    () =>
      buildDuplicateClusters(
        links,
        folders,
        t.board.ungroupedGroupTitle
      ),
    [links, folders, t.board.ungroupedGroupTitle]
  );

  const totalExtraDuplicates = useMemo(
    () =>
      duplicateClusters.reduce(
        (sum, cluster) => sum + Math.max(0, cluster.copies.length - 1),
        0
      ),
    [duplicateClusters]
  );

  // --- Tag stats ---
  const tagStats = useMemo(() => collectWorkspaceTagStats(links), [links]);
  const similarTagPairs = useMemo(() => findSimilarTagPairs(tagStats), [tagStats]);

  const filteredTagStats = useMemo(() => {
    const needle = tagSearch.trim().replace(/^#+/, '').toLowerCase();
    if (!needle) return tagStats;
    return tagStats.filter(
      (entry) =>
        entry.normalized.includes(needle) ||
        entry.sampleDomains.some((domain) =>
          domain.toLowerCase().includes(needle)
        )
    );
  }, [tagStats, tagSearch]);

  const tagCountByNormalized = useMemo(() => {
    const map = new Map<string, { tag: string; totalCount: number }>();
    for (const entry of tagStats) {
      map.set(entry.normalized, {
        tag: entry.tag,
        totalCount: entry.totalCount,
      });
    }
    return map;
  }, [tagStats]);

  // --- Health scan rows & counts ---
  const activeScannedEntries = useMemo(() => {
    const rows: Array<{ link: LinkItem; result: LinkHealthProbeResult }> = [];
    for (const link of links) {
      const result = scanResultsByLinkId[link.id];
      if (!result) continue;
      rows.push({ link, result });
    }
    const kindOrder: Record<LinkHealthKind, number> = {
      broken: 0,
      unreachable: 1,
      redirected: 2,
      restricted: 3,
      ok: 4,
    };
    return rows.sort((a, b) => {
      const diff = kindOrder[a.result.kind] - kindOrder[b.result.kind];
      if (diff !== 0) return diff;
      return (a.link.title || a.link.domain).localeCompare(
        b.link.title || b.link.domain
      );
    });
  }, [links, scanResultsByLinkId]);

  const healthCounts = useMemo(() => {
    let issues = 0;
    let broken = 0;
    let unreachable = 0;
    let restricted = 0;
    let redirected = 0;
    let ok = 0;
    for (const row of activeScannedEntries) {
      if (row.result.kind === 'broken') broken += 1;
      else if (row.result.kind === 'unreachable') unreachable += 1;
      else if (row.result.kind === 'restricted') restricted += 1;
      else if (row.result.kind === 'redirected') redirected += 1;
      else ok += 1;
      if (isIssueHealthKind(row.result.kind)) issues += 1;
    }
    return { issues, broken, unreachable, restricted, redirected, ok };
  }, [activeScannedEntries]);

  const filteredHealthRows = useMemo(() => {
    if (healthFilter === 'issues') {
      return activeScannedEntries.filter((row) =>
        isIssueHealthKind(row.result.kind)
      );
    }
    return activeScannedEntries.filter((row) => row.result.kind === healthFilter);
  }, [activeScannedEntries, healthFilter]);

  const selectableDeadRows = useMemo(
    () =>
      activeScannedEntries.filter(
        (row) =>
          row.result.kind === 'broken' || row.result.kind === 'unreachable'
      ),
    [activeScannedEntries]
  );

  // Prune selection when links are deleted/changed
  const validSelectedHealthIds = useMemo(() => {
    const next: string[] = [];
    for (const id of selectedHealthIds) {
      if (linkById.has(id)) next.push(id);
    }
    return next;
  }, [selectedHealthIds, linkById]);

  const persistProbeResultsToStore = useCallback(
    async (
      pairs: ReadonlyArray<{ linkId: string; result: LinkHealthProbeResult }>
    ) => {
      const updates: Array<{
        id: string;
        scrape_status: 'ok' | 'degraded';
        http_status: number | null;
      }> = [];
      for (const { linkId, result } of pairs) {
        if (result.kind === 'broken') {
          updates.push({
            id: linkId,
            scrape_status: 'degraded',
            http_status: result.httpStatus,
          });
        } else if (result.kind === 'ok' || result.kind === 'redirected') {
          const existing = useLinkStore
            .getState()
            .links.find((l) => l.id === linkId);
          if (
            existing &&
            (existing.scrape_status === 'degraded' ||
              (typeof existing.http_status === 'number' &&
                existing.http_status >= 400))
          ) {
            updates.push({
              id: linkId,
              scrape_status: 'ok',
              http_status: result.httpStatus ?? 200,
            });
          }
        }
      }
      if (updates.length > 0) {
        await applyLinkHealthResults(updates);
      }
    },
    [applyLinkHealthResults]
  );

  const runHealthScan = useCallback(
    async (forceRescan = false) => {
      if (isScanning) return;
      if (scanScope === 'all' && authUser && !archivedLoaded) {
        await ensureArchivedLinksLoaded();
      }
      const currentLinks = useLinkStore.getState().links;
      const targetBatch = selectHealthScanTargets(
        currentLinks,
        scanScope,
        activeFolderId
      );
      if (targetBatch.uniqueUrls.length === 0) {
        setScanNotice(t.hygiene.scanNoTargets);
        return;
      }

      const nowMs = Date.now();
      const urlsToProbe: string[] = [];
      const initialResults: Record<string, LinkHealthProbeResult> = {};
      let cachedCount = 0;

      for (const url of targetBatch.uniqueUrls) {
        const cached = forceRescan ? null : readCachedProbe(url, nowMs);
        if (cached) {
          cachedCount += 1;
          for (const linkId of targetBatch.linkIdsByUrl.get(url) ?? []) {
            initialResults[linkId] = cached;
          }
        } else {
          urlsToProbe.push(url);
        }
      }

      setScanNotice(null);
      setLastScannedScope(scanScope);
      setSelectedHealthIds(new Set());
      if (Object.keys(initialResults).length > 0) {
        setScanResultsByLinkId((prev) => ({ ...prev, ...initialResults }));
      }

      if (urlsToProbe.length === 0) {
        setUsedCacheOnly(true);
        setScanProgress({
          done: targetBatch.uniqueUrls.length,
          total: targetBatch.uniqueUrls.length,
        });
        return;
      }

      setUsedCacheOnly(false);
      scanAbortRef.current?.abort();
      const controller = new AbortController();
      scanAbortRef.current = controller;
      setIsScanning(true);

      let doneUrls = cachedCount;
      const totalUrls = targetBatch.uniqueUrls.length;
      setScanProgress({ done: doneUrls, total: totalUrls });

      let hadRateLimitError = false;

      try {
        for (let i = 0; i < urlsToProbe.length; i += HEALTH_BATCH_SIZE) {
          if (controller.signal.aborted || !isMountedRef.current) break;
          const batch = urlsToProbe.slice(i, i + HEALTH_BATCH_SIZE);
          const response = await fetchHealthBatch(batch, controller.signal);
          if (controller.signal.aborted || !isMountedRef.current) break;

          if (!response.ok) {
            if (response.rateLimited) {
              hadRateLimitError = true;
            }
            doneUrls += batch.length;
            setScanProgress({ done: Math.min(doneUrls, totalUrls), total: totalUrls });
            continue;
          }

          const checkedAt = Date.now();
          const nextMap: Record<string, LinkHealthProbeResult> = {};
          const storePairs: Array<{
            linkId: string;
            result: LinkHealthProbeResult;
          }> = [];

          for (const probe of response.results) {
            sessionHealthCache.set(probe.url, { result: probe, checkedAt });
            const ids = targetBatch.linkIdsByUrl.get(probe.url) ?? [];
            for (const linkId of ids) {
              nextMap[linkId] = probe;
              storePairs.push({ linkId, result: probe });
            }
          }

          if (Object.keys(nextMap).length > 0) {
            setScanResultsByLinkId((prev) => ({ ...prev, ...nextMap }));
            await persistProbeResultsToStore(storePairs);
          }

          doneUrls += batch.length;
          if (isMountedRef.current) {
            setScanProgress({
              done: Math.min(doneUrls, totalUrls),
              total: totalUrls,
            });
          }
        }
      } finally {
        if (scanAbortRef.current === controller) {
          scanAbortRef.current = null;
        }
        if (isMountedRef.current) {
          setIsScanning(false);
          if (hadRateLimitError) {
            setScanNotice(t.hygiene.scanErrorNotice);
          }
        }
      }
    },
    [
      isScanning,
      scanScope,
      authUser,
      archivedLoaded,
      ensureArchivedLinksLoaded,
      activeFolderId,
      persistProbeResultsToStore,
      t.hygiene.scanNoTargets,
      t.hygiene.scanErrorNotice,
    ]
  );

  const handleRetrySingleLink = useCallback(
    async (link: LinkItem) => {
      if (retryingLinkId || isScanning) return;
      setRetryingLinkId(link.id);
      setScanNotice(null);
      const controller = new AbortController();
      try {
        const res = await fetchHealthBatch([link.url], controller.signal);
        if (!isMountedRef.current) return;
        if (res.ok && res.results[0]) {
          const probe = res.results[0];
          sessionHealthCache.set(link.url, {
            result: probe,
            checkedAt: Date.now(),
          });
          setScanResultsByLinkId((prev) => ({ ...prev, [link.id]: probe }));
          await persistProbeResultsToStore([{ linkId: link.id, result: probe }]);
        } else if (!res.ok && res.rateLimited) {
          setScanNotice(t.hygiene.scanErrorNotice);
        }
      } finally {
        if (isMountedRef.current) {
          setRetryingLinkId(null);
        }
      }
    },
    [retryingLinkId, isScanning, persistProbeResultsToStore, t.hygiene.scanErrorNotice]
  );

  const handleUpdateRedirectUrl = useCallback(
    async (link: LinkItem, finalUrl: string) => {
      if (updatingRedirectId) return;
      setUpdatingRedirectId(link.id);
      setScanNotice(null);
      try {
        const ok = await applyLinkPatchesBatch([
          {
            id: link.id,
            patch: { url: finalUrl, scrape_status: 'ok', http_status: 200 },
          },
        ]);
        if (!isMountedRef.current) return;
        if (!ok) {
          setScanNotice(t.hygiene.updateRedirectDuplicateErr);
          return;
        }
        const okResult: LinkHealthProbeResult = {
          url: finalUrl,
          kind: 'ok',
          httpStatus: 200,
          finalUrl: null,
        };
        sessionHealthCache.set(finalUrl, {
          result: okResult,
          checkedAt: Date.now(),
        });
        setScanResultsByLinkId((prev) => ({ ...prev, [link.id]: okResult }));
        setScanNotice(t.hygiene.updatedRedirectNotice);
      } finally {
        if (isMountedRef.current) {
          setUpdatingRedirectId(null);
        }
      }
    },
    [
      updatingRedirectId,
      applyLinkPatchesBatch,
      t.hygiene.updateRedirectDuplicateErr,
      t.hygiene.updatedRedirectNotice,
    ]
  );

  const handleToggleSelectHealth = useCallback((linkId: string) => {
    setSelectedHealthIds((prev) => {
      const next = new Set(prev);
      if (next.has(linkId)) next.delete(linkId);
      else next.add(linkId);
      return next;
    });
  }, []);

  const handleToggleSelectAllDead = useCallback(() => {
    if (
      selectableDeadRows.length > 0 &&
      selectableDeadRows.every((row) => selectedHealthIds.has(row.link.id))
    ) {
      setSelectedHealthIds(new Set());
    } else {
      setSelectedHealthIds(
        new Set(selectableDeadRows.map((row) => row.link.id))
      );
    }
  }, [selectableDeadRows, selectedHealthIds]);

  const handleBulkArchiveSelected = useCallback(async () => {
    if (healthBulkBusy || validSelectedHealthIds.length === 0) return;
    setHealthBulkBusy(true);
    try {
      await bulkUpdateLinksStatus(validSelectedHealthIds, LinkStatus.ARCHIVED);
      if (isMountedRef.current) {
        setSelectedHealthIds(new Set());
      }
    } finally {
      if (isMountedRef.current) {
        setHealthBulkBusy(false);
      }
    }
  }, [healthBulkBusy, validSelectedHealthIds, bulkUpdateLinksStatus]);

  const handleBulkDeleteSelected = useCallback(async () => {
    if (healthBulkBusy || validSelectedHealthIds.length === 0) return;
    setHealthBulkBusy(true);
    try {
      await bulkDeleteLinks(validSelectedHealthIds);
      if (isMountedRef.current) {
        setSelectedHealthIds(new Set());
      }
    } finally {
      if (isMountedRef.current) {
        setHealthBulkBusy(false);
      }
    }
  }, [healthBulkBusy, validSelectedHealthIds, bulkDeleteLinks]);

  // --- Duplicate Merger handlers ---
  const handleMergeSingleCluster = useCallback(
    async (urlKey: string) => {
      if (mergingKey || isMergingAll) return;
      const cluster = duplicateClusters.find((c) => c.urlKey === urlKey);
      if (!cluster) return;
      const keepId =
        selectedKeepByKey[urlKey] &&
        cluster.copies.some((c) => c.link.id === selectedKeepByKey[urlKey])
          ? selectedKeepByKey[urlKey]
          : cluster.recommendedKeepId;
      const plan = planDuplicateClusterMerge(
        cluster.copies.map((c) => c.link),
        keepId,
        {
          mergeTags: mergeTagsOpt,
          preservePinned: preservePinnedOpt,
          preserveActiveStatus: preserveActiveOpt,
        }
      );
      if (!plan) return;
      setMergingKey(urlKey);
      try {
        await mergeDuplicateGroups([plan]);
      } finally {
        if (isMountedRef.current) {
          setMergingKey(null);
        }
      }
    },
    [
      mergingKey,
      isMergingAll,
      duplicateClusters,
      selectedKeepByKey,
      mergeTagsOpt,
      preservePinnedOpt,
      preserveActiveOpt,
      mergeDuplicateGroups,
    ]
  );

  const handleMergeAllClusters = useCallback(async () => {
    if (isMergingAll || mergingKey || duplicateClusters.length === 0) return;
    const plans = duplicateClusters
      .map((cluster) => {
        const keepId =
          selectedKeepByKey[cluster.urlKey] &&
          cluster.copies.some(
            (c) => c.link.id === selectedKeepByKey[cluster.urlKey]
          )
            ? selectedKeepByKey[cluster.urlKey]
            : cluster.recommendedKeepId;
        return planDuplicateClusterMerge(
          cluster.copies.map((c) => c.link),
          keepId,
          {
            mergeTags: mergeTagsOpt,
            preservePinned: preservePinnedOpt,
            preserveActiveStatus: preserveActiveOpt,
          }
        );
      })
      .filter((plan): plan is NonNullable<typeof plan> => plan !== null);

    if (plans.length === 0) return;
    setIsMergingAll(true);
    try {
      await mergeDuplicateGroups(plans);
    } finally {
      if (isMountedRef.current) {
        setIsMergingAll(false);
      }
    }
  }, [
    isMergingAll,
    mergingKey,
    duplicateClusters,
    selectedKeepByKey,
    mergeTagsOpt,
    preservePinnedOpt,
    preserveActiveOpt,
    mergeDuplicateGroups,
  ]);

  // --- Tag Manager handlers ---
  const handleStartRenameTag = useCallback((tag: string, normalized: string) => {
    setConfirmDeleteTagKey(null);
    setEditingTagKey(normalized);
    setRenameDraft(tag);
    setRenameError(null);
  }, []);

  const handleCommitRenameTag = useCallback(
    async (sourceTag: string, normalizedKey: string) => {
      if (busyTagKey) return;
      const cleanTarget = sanitizeWorkspaceTagName(renameDraft);
      if (!cleanTarget) {
        setRenameError(t.hygiene.tagInvalidErr);
        return;
      }
      if (cleanTarget === sourceTag) {
        setEditingTagKey(null);
        setRenameError(null);
        return;
      }
      setBusyTagKey(normalizedKey);
      setRenameError(null);
      try {
        const res = await renameWorkspaceTag(sourceTag, cleanTarget);
        if (isMountedRef.current && res.updatedCount > 0) {
          onTagRenamed?.(sourceTag, cleanTarget);
          setEditingTagKey(null);
          setRenameDraft('');
        }
      } finally {
        if (isMountedRef.current) {
          setBusyTagKey(null);
        }
      }
    },
    [busyTagKey, renameDraft, renameWorkspaceTag, onTagRenamed, t.hygiene.tagInvalidErr]
  );

  const handleMergeSimilarPair = useCallback(
    async (sourceTag: string, targetTag: string) => {
      if (busyTagKey) return;
      const key = sourceTag.toLowerCase();
      setBusyTagKey(key);
      try {
        const res = await renameWorkspaceTag(sourceTag, targetTag);
        if (isMountedRef.current && res.updatedCount > 0) {
          onTagRenamed?.(sourceTag, targetTag);
        }
      } finally {
        if (isMountedRef.current) {
          setBusyTagKey(null);
        }
      }
    },
    [busyTagKey, renameWorkspaceTag, onTagRenamed]
  );

  const handleDeleteTag = useCallback(
    async (tag: string, normalizedKey: string) => {
      if (busyTagKey) return;
      setBusyTagKey(normalizedKey);
      try {
        const removedCount = await deleteWorkspaceTag(tag);
        if (isMountedRef.current && removedCount > 0) {
          onTagDeleted?.(tag);
          setConfirmDeleteTagKey(null);
        }
      } finally {
        if (isMountedRef.current) {
          setBusyTagKey(null);
        }
      }
    },
    [busyTagKey, deleteWorkspaceTag, onTagDeleted]
  );

  const progressPercent =
    scanProgress && scanProgress.total > 0
      ? Math.round((scanProgress.done / scanProgress.total) * 100)
      : 0;

  const hasCurrentFolderScope = Boolean(
    activeFolderId &&
      (activeFolderId === '__ungrouped__' || folderById.has(activeFolderId))
  );

  const allDeadSelected =
    selectableDeadRows.length > 0 &&
    selectableDeadRows.every((row) => selectedHealthIds.has(row.link.id));

  return (
    <div
      role={isClosing ? undefined : 'dialog'}
      aria-modal={isClosing ? undefined : true}
      aria-labelledby={isClosing ? undefined : 'hygiene-studio-title'}
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      data-testid="hygiene-studio-modal"
      data-state={dataState}
      onClick={(e) => {
        if (!isClosing && e.target === e.currentTarget) {
          handleClose();
        }
      }}
      className={`fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-[var(--tf-scrim)] ${
        isClosing ? 'tf-fade-out pointer-events-none' : 'tf-fade-in'
      }`}
    >
      <div
        ref={dialogRef}
        data-state={dataState}
        onAnimationEnd={handleAnimationEnd}
        className={`w-full max-w-3xl max-h-[90dvh] flex flex-col rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden ${
          isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
      >
        {/* Header */}
        <div className="shrink-0 px-4 sm:px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="hygiene-studio-title"
              className="tf-heading text-[var(--tf-text)] flex items-center gap-2"
            >
              <Sparkles
                className="w-4 h-4 text-[var(--tf-accent-text)] shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">{t.hygiene.modalTitle}</span>
            </h2>
            <p className="tf-text-sm text-[var(--tf-text-muted)] mt-0.5">
              {t.hygiene.modalSubtitle}
            </p>
          </div>
          <button
            type="button"
            data-testid="hygiene-studio-close-btn"
            onClick={handleClose}
            aria-label={t.hygiene.closeAria}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors tf-press shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="shrink-0 px-4 sm:px-5 py-2.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)]/70 flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label={t.hygiene.modalTitle}
            className="inline-flex items-center gap-1 p-0.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-canvas)]"
          >
            <button
              type="button"
              role="tab"
              data-testid="hygiene-tab-health"
              aria-selected={activeTab === 'health'}
              onClick={() => setActiveTab('health')}
              className={`inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-sm)] tf-text-sm font-medium transition-colors tf-press ${
                activeTab === 'health'
                  ? 'bg-[var(--tf-elevated)] text-[var(--tf-text)] font-semibold shadow-xs'
                  : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
              }`}
            >
              <Unlink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t.hygiene.tabHealth}</span>
              {(healthCounts.broken > 0 || brokenBoardCount > 0) && (
                <span className="px-1.5 py-0.5 rounded-full bg-[var(--tf-danger-soft)] text-[var(--tf-danger)] tf-card-meta tf-tabular font-semibold">
                  {Math.max(healthCounts.broken, brokenBoardCount)}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              data-testid="hygiene-tab-duplicates"
              aria-selected={activeTab === 'duplicates'}
              onClick={() => setActiveTab('duplicates')}
              className={`inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-sm)] tf-text-sm font-medium transition-colors tf-press ${
                activeTab === 'duplicates'
                  ? 'bg-[var(--tf-elevated)] text-[var(--tf-text)] font-semibold shadow-xs'
                  : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
              }`}
            >
              <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t.hygiene.tabDuplicates}</span>
              {duplicateClusters.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] tf-card-meta tf-tabular font-semibold">
                  {duplicateClusters.length}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              data-testid="hygiene-tab-tags"
              aria-selected={activeTab === 'tags'}
              onClick={() => setActiveTab('tags')}
              className={`inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-sm)] tf-text-sm font-medium transition-colors tf-press ${
                activeTab === 'tags'
                  ? 'bg-[var(--tf-elevated)] text-[var(--tf-text)] font-semibold shadow-xs'
                  : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
              }`}
            >
              <Tag className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t.hygiene.tabTags}</span>
              <span className="tf-card-meta tf-tabular text-[var(--tf-text-muted)]">
                {tagStats.length}
              </span>
            </button>
          </div>

          {isLoadingArchived && (
            <span className="inline-flex items-center gap-1.5 tf-card-meta text-[var(--tf-text-muted)]">
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              <span>{t.hygiene.loadingArchived}</span>
            </span>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* TAB 1: LINK HEALTH SCANNER */}
          {activeTab === 'health' && (
            <div data-testid="hygiene-panel-health" className="space-y-4">
              <div className="p-3.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-surface)] space-y-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <label
                    htmlFor="hygiene-health-scope"
                    className="tf-text-sm font-medium text-[var(--tf-text-secondary)] shrink-0"
                  >
                    {t.hygiene.scopeLabel}
                  </label>
                  <select
                    id="hygiene-health-scope"
                    data-testid="hygiene-health-scope-select"
                    disabled={isScanning}
                    value={scanScope}
                    onChange={(e) =>
                      setScanScope(e.target.value as HealthScanScope)
                    }
                    className="min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] tf-text-sm focus:border-[var(--tf-accent)] disabled:opacity-50"
                  >
                    <option value="active">{t.hygiene.scopeActive}</option>
                    <option value="all">{t.hygiene.scopeAll}</option>
                    {hasCurrentFolderScope && (
                      <option value="folder">
                        {t.hygiene.scopeCurrentFolder}
                      </option>
                    )}
                    <option value="broken-only">
                      {t.hygiene.scopeBrokenOnly}
                    </option>
                  </select>

                  <div className="ml-auto flex items-center gap-2">
                    {isScanning ? (
                      <button
                        type="button"
                        data-testid="hygiene-stop-scan-btn"
                        onClick={stopActiveScan}
                        className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3.5 py-1.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-danger-border)] bg-[var(--tf-danger-soft)] text-[var(--tf-danger)] tf-text-sm font-semibold hover:opacity-90 transition-opacity tf-press"
                      >
                        <Square className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{t.hygiene.stopScanBtn}</span>
                      </button>
                    ) : activeScannedEntries.length > 0 &&
                      lastScannedScope === scanScope ? (
                      <button
                        type="button"
                        data-testid="hygiene-rescan-btn"
                        onClick={() => void runHealthScan(true)}
                        className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3.5 py-1.5 rounded-[var(--tf-radius-md)] bg-[var(--tf-text)] text-[var(--tf-canvas)] hover:opacity-90 tf-text-sm font-semibold transition-opacity tf-press"
                      >
                        <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{t.hygiene.rescanBtn}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-testid="hygiene-start-scan-btn"
                        onClick={() => void runHealthScan(false)}
                        className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3.5 py-1.5 rounded-[var(--tf-radius-md)] bg-[var(--tf-text)] text-[var(--tf-canvas)] hover:opacity-90 tf-text-sm font-semibold transition-opacity tf-press"
                      >
                        <Play className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{t.hygiene.startScanBtn}</span>
                      </button>
                    )}
                  </div>
                </div>

                {isScanning && scanProgress && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 tf-card-meta text-[var(--tf-text-secondary)]">
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2
                          className="w-3.5 h-3.5 animate-spin text-[var(--tf-accent)] shrink-0"
                          aria-hidden="true"
                        />
                        <span className="tf-tabular">
                          {t.hygiene.scanningProgress(
                            scanProgress.done,
                            scanProgress.total
                          )}
                        </span>
                      </span>
                      <span className="tf-tabular font-semibold">
                        {progressPercent}%
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-valuenow={progressPercent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      className="h-1.5 w-full rounded-full bg-[var(--tf-border)] overflow-hidden"
                    >
                      <div
                        className="h-full bg-[var(--tf-accent)] transition-[width] duration-200 ease-out"
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                  </div>
                )}

                {!isScanning && activeScannedEntries.length === 0 && (
                  <p className="tf-text-sm text-[var(--tf-text-muted)]">
                    {t.hygiene.scanEmptyHint}
                  </p>
                )}

                {!isScanning && activeScannedEntries.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 tf-text-sm text-[var(--tf-text-secondary)]">
                    <span className="tf-tabular font-medium">
                      {t.hygiene.scanCompleteSummary(
                        activeScannedEntries.length,
                        healthCounts.issues
                      )}
                    </span>
                    {usedCacheOnly && (
                      <span className="tf-card-meta text-[var(--tf-text-muted)]">
                        {t.hygiene.scanCachedHint}
                      </span>
                    )}
                  </div>
                )}

                {scanNotice && (
                  <p
                    role="status"
                    aria-live="polite"
                    className="px-3 py-2 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-strong)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] tf-text-sm"
                  >
                    {scanNotice}
                  </p>
                )}
              </div>

              {activeScannedEntries.length > 0 && (
                <>
                  {/* Category filter pills + bulk bar */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        {
                          key: 'issues' as const,
                          label: t.hygiene.filterIssues,
                          count: healthCounts.issues,
                        },
                        {
                          key: 'broken' as const,
                          label: t.hygiene.filterBroken,
                          count: healthCounts.broken,
                        },
                        {
                          key: 'unreachable' as const,
                          label: t.hygiene.filterUnreachable,
                          count: healthCounts.unreachable,
                        },
                        {
                          key: 'restricted' as const,
                          label: t.hygiene.filterRestricted,
                          count: healthCounts.restricted,
                        },
                        {
                          key: 'redirected' as const,
                          label: t.hygiene.filterRedirected,
                          count: healthCounts.redirected,
                        },
                        {
                          key: 'ok' as const,
                          label: t.hygiene.filterHealthy,
                          count: healthCounts.ok,
                        },
                      ] as const
                    ).map((item) => {
                      const active = healthFilter === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          data-testid={`hygiene-health-filter-${item.key}`}
                          aria-pressed={active}
                          onClick={() => setHealthFilter(item.key)}
                          className={`inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-full border tf-card-meta font-medium transition-colors tf-press ${
                            active
                              ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-accent-text)] font-semibold'
                              : 'border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
                          }`}
                        >
                          <span>{item.label}</span>
                          <span className="tf-tabular opacity-80">
                            {item.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {selectableDeadRows.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-surface)]">
                      <button
                        type="button"
                        data-testid="hygiene-select-all-dead-btn"
                        onClick={handleToggleSelectAllDead}
                        className="min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2 rounded-[var(--tf-radius-sm)] tf-text-sm font-medium text-[var(--tf-accent-text)] hover:underline"
                      >
                        {allDeadSelected
                          ? t.hygiene.deselectAllIssues
                          : t.hygiene.selectAllIssues}
                      </button>

                      {validSelectedHealthIds.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            data-testid="hygiene-bulk-archive-btn"
                            disabled={healthBulkBusy}
                            onClick={() => void handleBulkArchiveSelected()}
                            className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-text)] tf-text-sm font-medium disabled:opacity-50 tf-press"
                          >
                            <Archive className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span className="tf-tabular">
                              {t.hygiene.archiveSelectedBtn(
                                validSelectedHealthIds.length
                              )}
                            </span>
                          </button>
                          <button
                            type="button"
                            data-testid="hygiene-bulk-delete-btn"
                            disabled={healthBulkBusy}
                            onClick={() => void handleBulkDeleteSelected()}
                            className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-danger-border)] bg-[var(--tf-danger-soft)] text-[var(--tf-danger)] tf-text-sm font-semibold hover:opacity-90 disabled:opacity-50 tf-press"
                          >
                            <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span className="tf-tabular">
                              {t.hygiene.deleteSelectedBtn(
                                validSelectedHealthIds.length
                              )}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {filteredHealthRows.length === 0 ? (
                    <div className="py-8 text-center tf-text-sm text-[var(--tf-text-muted)]">
                      {t.hygiene.noFilterMatches}
                    </div>
                  ) : (
                    <ul className="space-y-2">
                      {filteredHealthRows.map(({ link, result }) => {
                        const folder = link.folder_id
                          ? folderById.get(link.folder_id) ?? null
                          : null;
                        const isDeadOrUnreachable =
                          result.kind === 'broken' ||
                          result.kind === 'unreachable';
                        const isSelected = selectedHealthIds.has(link.id);
                        const waybackHref = isDeadOrUnreachable
                          ? buildWaybackUrl(link.url)
                          : '';
                        const statusLabel =
                          result.kind === 'broken'
                            ? t.hygiene.statusBroken(result.httpStatus ?? 404)
                            : result.kind === 'restricted'
                            ? t.hygiene.statusRestricted(
                                result.httpStatus ?? 403
                              )
                            : result.kind === 'redirected'
                            ? t.hygiene.statusRedirected
                            : result.kind === 'unreachable'
                            ? result.errorCode === 'timeout'
                              ? t.hygiene.statusTimeout
                              : t.hygiene.statusUnreachable
                            : t.hygiene.statusHealthy(result.httpStatus ?? 200);

                        const badgeClass =
                          result.kind === 'broken' ||
                          result.kind === 'unreachable'
                            ? 'border-[var(--tf-danger-border)] bg-[var(--tf-danger-soft)] text-[var(--tf-danger)]'
                            : result.kind === 'ok'
                            ? 'border-[var(--tf-success-border)] bg-[var(--tf-success-soft)] text-[var(--tf-success)]'
                            : 'border-[var(--tf-border-strong)] bg-[var(--tf-surface)] text-[var(--tf-text-secondary)]';

                        return (
                          <li
                            key={link.id}
                            data-testid={`hygiene-health-row-${link.id}`}
                            className="p-3 rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-card)] space-y-2"
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              {isDeadOrUnreachable && (
                                <label className="mt-0.5 inline-flex items-center justify-center min-w-[44px] min-h-[44px] -m-2.5 md:min-w-0 md:min-h-0 md:m-0 md:w-5 md:h-5 touch:min-w-[44px] touch:min-h-[44px] touch:-m-2.5 cursor-pointer shrink-0">
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() =>
                                      handleToggleSelectHealth(link.id)
                                    }
                                    aria-label={t.bulk.selectCardAria(
                                      link.title || link.domain
                                    )}
                                    className="w-4 h-4 accent-[var(--tf-accent)] cursor-pointer"
                                  />
                                </label>
                              )}

                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <a
                                    href={link.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="tf-text-body font-medium text-[var(--tf-text)] hover:text-[var(--tf-accent-text)] hover:underline truncate max-w-full"
                                  >
                                    {link.title || link.domain}
                                  </a>
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border tf-card-meta font-semibold tf-tabular shrink-0 ${badgeClass}`}
                                  >
                                    {result.kind === 'broken' ||
                                    result.kind === 'unreachable' ? (
                                      <AlertCircle
                                        className="w-3 h-3 shrink-0"
                                        aria-hidden="true"
                                      />
                                    ) : result.kind === 'restricted' ? (
                                      <ShieldAlert
                                        className="w-3 h-3 shrink-0"
                                        aria-hidden="true"
                                      />
                                    ) : result.kind === 'ok' ? (
                                      <CheckCircle2
                                        className="w-3 h-3 shrink-0"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <ArrowRight
                                        className="w-3 h-3 shrink-0"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span>{statusLabel}</span>
                                  </span>
                                </div>

                                <div className="flex flex-wrap items-center gap-2 tf-card-meta text-[var(--tf-text-muted)]">
                                  <span className="truncate max-w-[260px]">
                                    {(link.domain || '').replace(/^www\./i, '')}
                                  </span>
                                  {folder && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border border-[var(--tf-border)] bg-[var(--tf-surface)] text-[var(--tf-text-secondary)]">
                                      <span
                                        aria-hidden="true"
                                        className={`w-2 h-2 rounded-full ${
                                          (
                                            groupStyles[
                                              (folder.color ??
                                                'blue') as TabGroupColor
                                            ] ?? groupStyles.blue
                                          ).dot
                                        }`}
                                      />
                                      <span className="truncate max-w-[140px]">
                                        {folder.name}
                                      </span>
                                    </span>
                                  )}
                                </div>

                                {result.kind === 'restricted' && (
                                  <p className="tf-card-meta text-[var(--tf-text-muted)]">
                                    {t.hygiene.restrictedHint}
                                  </p>
                                )}

                                {result.kind === 'redirected' &&
                                  result.finalUrl && (
                                    <p className="tf-card-meta text-[var(--tf-accent-text)] truncate">
                                      {t.hygiene.redirectTargetLabel(
                                        result.finalUrl
                                      )}
                                    </p>
                                  )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                {result.kind === 'redirected' &&
                                  result.finalUrl && (
                                    <button
                                      type="button"
                                      data-testid={`hygiene-update-redirect-${link.id}`}
                                      disabled={updatingRedirectId === link.id}
                                      onClick={() =>
                                        void handleUpdateRedirectUrl(
                                          link,
                                          result.finalUrl!
                                        )
                                      }
                                      className="inline-flex items-center gap-1 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] bg-[var(--tf-text)] text-[var(--tf-canvas)] hover:opacity-90 disabled:opacity-50 tf-card-meta font-semibold tf-press"
                                    >
                                      <Link2
                                        className="w-3 h-3 shrink-0"
                                        aria-hidden="true"
                                      />
                                      <span>{t.hygiene.updateRedirectBtn}</span>
                                    </button>
                                  )}

                                {waybackHref && (
                                  <a
                                    href={waybackHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    data-testid={`hygiene-wayback-${link.id}`}
                                    className="inline-flex items-center gap-1 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] tf-card-meta font-medium transition-colors"
                                  >
                                    <History
                                      className="w-3 h-3 shrink-0"
                                      aria-hidden="true"
                                    />
                                    <span>{t.hygiene.waybackBtn}</span>
                                    <ExternalLink
                                      className="w-2.5 h-2.5 shrink-0 opacity-75"
                                      aria-hidden="true"
                                    />
                                  </a>
                                )}

                                <button
                                  type="button"
                                  data-testid={`hygiene-retry-one-${link.id}`}
                                  disabled={
                                    isScanning || retryingLinkId === link.id
                                  }
                                  onClick={() =>
                                    void handleRetrySingleLink(link)
                                  }
                                  className="inline-flex items-center gap-1 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] tf-card-meta font-medium disabled:opacity-50 transition-colors tf-press"
                                >
                                  <IconSwap
                                    active={retryingLinkId === link.id}
                                    className="w-3 h-3 shrink-0"
                                    idle={<RefreshCw className="w-3 h-3" />}
                                    busy={
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    }
                                  />
                                  <span>{t.hygiene.retryOneBtn}</span>
                                </button>
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              )}
            </div>
          )}

          {/* TAB 2: DUPLICATE MERGER */}
          {activeTab === 'duplicates' && (
            <div data-testid="hygiene-panel-duplicates" className="space-y-4">
              {duplicateClusters.length === 0 ? (
                <div
                  data-testid="hygiene-duplicates-empty"
                  className="py-10 px-4 text-center rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-surface)] space-y-2"
                >
                  <CheckCircle2
                    className="w-8 h-8 mx-auto text-[var(--tf-success)]"
                    aria-hidden="true"
                  />
                  <h3 className="tf-heading text-[var(--tf-text)]">
                    {t.hygiene.duplicatesEmptyTitle}
                  </h3>
                  <p className="tf-text-sm text-[var(--tf-text-muted)] max-w-sm mx-auto">
                    {t.hygiene.duplicatesEmptyDesc}
                  </p>
                </div>
              ) : (
                <>
                  {/* Merge options + Merge All CTA */}
                  <div className="p-3.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-surface)] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <label className="inline-flex items-center gap-2 min-h-[44px] md:min-h-0 touch:min-h-[44px] tf-text-sm text-[var(--tf-text-secondary)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={mergeTagsOpt}
                          onChange={(e) => setMergeTagsOpt(e.target.checked)}
                          className="w-4 h-4 accent-[var(--tf-accent)] cursor-pointer"
                        />
                        <span>{t.hygiene.mergeTagsOption}</span>
                      </label>
                      <label className="inline-flex items-center gap-2 min-h-[44px] md:min-h-0 touch:min-h-[44px] tf-text-sm text-[var(--tf-text-secondary)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={preservePinnedOpt}
                          onChange={(e) =>
                            setPreservePinnedOpt(e.target.checked)
                          }
                          className="w-4 h-4 accent-[var(--tf-accent)] cursor-pointer"
                        />
                        <span>{t.hygiene.preservePinnedOption}</span>
                      </label>
                      <label className="inline-flex items-center gap-2 min-h-[44px] md:min-h-0 touch:min-h-[44px] tf-text-sm text-[var(--tf-text-secondary)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={preserveActiveOpt}
                          onChange={(e) =>
                            setPreserveActiveOpt(e.target.checked)
                          }
                          className="w-4 h-4 accent-[var(--tf-accent)] cursor-pointer"
                        />
                        <span>{t.hygiene.preserveActiveOption}</span>
                      </label>
                    </div>

                    <button
                      type="button"
                      data-testid="hygiene-merge-all-btn"
                      disabled={isMergingAll || Boolean(mergingKey)}
                      onClick={() => void handleMergeAllClusters()}
                      className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3.5 py-1.5 rounded-[var(--tf-radius-md)] bg-[var(--tf-text)] text-[var(--tf-canvas)] hover:opacity-90 disabled:opacity-50 tf-text-sm font-semibold transition-opacity tf-press"
                    >
                      <IconSwap
                        active={isMergingAll}
                        className="w-3.5 h-3.5 shrink-0"
                        idle={<Merge className="w-3.5 h-3.5" />}
                        busy={<Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      />
                      <span className="tf-tabular">
                        {isMergingAll
                          ? t.hygiene.mergingBtn
                          : t.hygiene.mergeAllBtn(totalExtraDuplicates)}
                      </span>
                    </button>
                  </div>

                  {/* Duplicate Clusters List */}
                  <ul className="space-y-3">
                    {duplicateClusters.map((cluster) => {
                      const activeKeepId =
                        selectedKeepByKey[cluster.urlKey] &&
                        cluster.copies.some(
                          (c) => c.link.id === selectedKeepByKey[cluster.urlKey]
                        )
                          ? selectedKeepByKey[cluster.urlKey]
                          : cluster.recommendedKeepId;
                      const isClusterBusy =
                        isMergingAll || mergingKey === cluster.urlKey;

                      return (
                        <li
                          key={cluster.urlKey}
                          data-testid={`hygiene-dup-cluster-${cluster.urlKey}`}
                          className="rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-card)] overflow-hidden"
                        >
                          <div className="px-3.5 py-2.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)]/70 flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <p className="tf-text-body font-semibold text-[var(--tf-text)] truncate">
                                {cluster.displayTitle}
                              </p>
                              <p className="tf-card-meta text-[var(--tf-text-muted)] truncate flex items-center gap-1.5">
                                <Globe
                                  className="w-3 h-3 shrink-0"
                                  aria-hidden="true"
                                />
                                <span className="truncate">
                                  {cluster.domain}
                                </span>
                                <span>·</span>
                                <span className="tf-tabular font-semibold text-[var(--tf-accent-text)]">
                                  {t.hygiene.copiesBadge(cluster.copies.length)}
                                </span>
                              </p>
                            </div>

                            <button
                              type="button"
                              data-testid={`hygiene-merge-cluster-${cluster.urlKey}`}
                              disabled={isClusterBusy}
                              onClick={() =>
                                void handleMergeSingleCluster(cluster.urlKey)
                              }
                              className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] tf-card-meta font-semibold disabled:opacity-50 transition-colors tf-press shrink-0"
                            >
                              <Merge
                                className="w-3 h-3 shrink-0"
                                aria-hidden="true"
                              />
                              <span>{t.hygiene.mergeClusterBtn}</span>
                            </button>
                          </div>

                          <div className="p-2.5 space-y-1.5">
                            {cluster.copies.map((copy) => {
                              const isKept = copy.link.id === activeKeepId;
                              const folderObj = copy.folderId
                                ? folderById.get(copy.folderId) ?? null
                                : null;
                              const dotClass = (
                                groupStyles[
                                  (folderObj?.color ?? 'blue') as TabGroupColor
                                ] ?? groupStyles.blue
                              ).dot;
                              const visibleTags = getVisibleLinkTags(
                                copy.link.tags
                              );

                              return (
                                <button
                                  key={copy.link.id}
                                  type="button"
                                  aria-pressed={isKept}
                                  aria-label={t.hygiene.selectToKeepAria(
                                    copy.folderPath || copy.folderName
                                  )}
                                  onClick={() =>
                                    setSelectedKeepByKey((prev) => ({
                                      ...prev,
                                      [cluster.urlKey]: copy.link.id,
                                    }))
                                  }
                                  className={`w-full min-h-[44px] px-3 py-2 rounded-[var(--tf-radius-sm)] border text-left flex flex-wrap items-center justify-between gap-2 transition-colors tf-press ${
                                    isKept
                                      ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)]'
                                      : 'border-[var(--tf-border)] bg-[var(--tf-surface)]/40 hover:bg-[var(--tf-card-hover)]'
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                                    <span
                                      aria-hidden="true"
                                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotClass}`}
                                    />
                                    <span className="tf-text-sm font-medium text-[var(--tf-text)] truncate max-w-[220px]">
                                      {copy.folderPath || copy.folderName}
                                    </span>

                                    {copy.link.pinned && (
                                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[var(--tf-card)] border border-[var(--tf-border)] tf-card-meta text-[var(--tf-accent-text)]">
                                        <Pin
                                          className="w-2.5 h-2.5"
                                          aria-hidden="true"
                                        />
                                        <span>{t.board.pinnedBadge}</span>
                                      </span>
                                    )}

                                    {copy.link.status !== LinkStatus.UNREAD && (
                                      <span className="px-1.5 py-0.5 rounded-full bg-[var(--tf-card)] border border-[var(--tf-border)] tf-card-meta text-[var(--tf-text-muted)]">
                                        {copy.link.status === LinkStatus.READING
                                          ? t.filters.readingBadge
                                          : t.filters.archivedBadge}
                                      </span>
                                    )}

                                    {visibleTags.slice(0, 4).map((tag) => (
                                      <span
                                        key={tag}
                                        className="px-1.5 py-0.5 rounded-full bg-[var(--tf-card)] border border-[var(--tf-border)] tf-card-meta text-[var(--tf-text-secondary)]"
                                      >
                                        #{tag}
                                      </span>
                                    ))}
                                  </div>

                                  {isKept && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--tf-accent)] text-[var(--tf-accent-fg)] tf-card-meta font-semibold shrink-0">
                                      <Check
                                        className="w-3 h-3"
                                        aria-hidden="true"
                                      />
                                      <span>{t.hygiene.keepBadge}</span>
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>
          )}

          {/* TAB 3: TAG MANAGER */}
          {activeTab === 'tags' && (
            <div data-testid="hygiene-panel-tags" className="space-y-4">
              {tagStats.length === 0 ? (
                <div
                  data-testid="hygiene-tags-empty"
                  className="py-10 px-4 text-center rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-surface)] space-y-2"
                >
                  <Tag
                    className="w-8 h-8 mx-auto text-[var(--tf-text-muted)]"
                    aria-hidden="true"
                  />
                  <h3 className="tf-heading text-[var(--tf-text)]">
                    {t.hygiene.tagsEmptyTitle}
                  </h3>
                  <p className="tf-text-sm text-[var(--tf-text-muted)] max-w-sm mx-auto">
                    {t.hygiene.tagsEmptyDesc}
                  </p>
                </div>
              ) : (
                <>
                  {/* Similar tag merge hints */}
                  {similarTagPairs.length > 0 && (
                    <div
                      data-testid="hygiene-similar-tags-box"
                      className="p-3 rounded-[var(--tf-radius-md)] border border-[color-mix(in_srgb,var(--tf-accent)_40%,var(--tf-border))] bg-[var(--tf-accent-soft)] space-y-2"
                    >
                      <p className="tf-text-sm font-semibold text-[var(--tf-text)] flex items-center gap-1.5">
                        <Merge
                          className="w-3.5 h-3.5 text-[var(--tf-accent-text)] shrink-0"
                          aria-hidden="true"
                        />
                        <span>{t.hygiene.similarTagsTitle}</span>
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {similarTagPairs.map((pair) => (
                          <button
                            key={`${pair.sourceTag}->${pair.targetTag}`}
                            type="button"
                            disabled={Boolean(busyTagKey)}
                            onClick={() =>
                              void handleMergeSimilarPair(
                                pair.sourceTag,
                                pair.targetTag
                              )
                            }
                            className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-full border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] hover:border-[var(--tf-accent)] text-[var(--tf-text)] tf-card-meta font-medium disabled:opacity-50 transition-colors tf-press"
                          >
                            <span>
                              {t.hygiene.mergeSimilarBtn(
                                pair.sourceTag,
                                pair.targetTag
                              )}
                            </span>
                            <span className="tf-tabular text-[var(--tf-text-muted)]">
                              ({pair.sourceCount} → {pair.targetCount})
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Search tags input */}
                  <div className="relative">
                    <Search
                      className="w-4 h-4 text-[var(--tf-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      data-testid="hygiene-tag-search-input"
                      value={tagSearch}
                      onChange={(e) => setTagSearch(e.target.value)}
                      placeholder={t.hygiene.tagsSearchPlaceholder}
                      className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] pl-9 pr-3 py-1.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] tf-text-body focus:border-[var(--tf-accent)] transition-colors"
                    />
                  </div>

                  {/* Tag rows */}
                  <ul className="space-y-2">
                    {filteredTagStats.map((entry) => {
                      const isEditing = editingTagKey === entry.normalized;
                      const isConfirmingDelete =
                        confirmDeleteTagKey === entry.normalized;
                      const isBusy = busyTagKey === entry.normalized;

                      const sanitizedDraft = sanitizeWorkspaceTagName(renameDraft);
                      const mergeTargetInfo =
                        isEditing &&
                        sanitizedDraft &&
                        sanitizedDraft.toLowerCase() !== entry.normalized
                          ? tagCountByNormalized.get(
                              sanitizedDraft.toLowerCase()
                            ) ?? null
                          : null;

                      return (
                        <li
                          key={entry.normalized}
                          data-testid={`hygiene-tag-row-${entry.normalized}`}
                          className="p-3 rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-card)] space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full border border-[var(--tf-border-control)] bg-[var(--tf-surface)] tf-text-sm font-semibold text-[var(--tf-text)]">
                                  #{entry.tag}
                                </span>
                                <span className="tf-card-meta tf-tabular text-[var(--tf-text-secondary)]">
                                  {t.hygiene.tagUsageMeta(
                                    entry.activeCount,
                                    entry.archivedCount
                                  )}
                                </span>
                              </div>
                              {entry.sampleDomains.length > 0 && (
                                <p className="tf-card-meta text-[var(--tf-text-muted)] truncate">
                                  {entry.sampleDomains.join(' · ')}
                                </p>
                              )}
                            </div>

                            {!isEditing && !isConfirmingDelete && (
                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                {onFilterByTag && (
                                  <button
                                    type="button"
                                    data-testid={`hygiene-tag-filter-${entry.normalized}`}
                                    onClick={() => {
                                      onFilterByTag(entry.tag);
                                      handleClose();
                                    }}
                                    className="inline-flex items-center gap-1 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] tf-card-meta font-medium transition-colors tf-press"
                                  >
                                    <Filter
                                      className="w-3 h-3 shrink-0"
                                      aria-hidden="true"
                                    />
                                    <span>{t.hygiene.filterBoardBtn}</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  data-testid={`hygiene-tag-rename-${entry.normalized}`}
                                  disabled={Boolean(busyTagKey)}
                                  onClick={() =>
                                    handleStartRenameTag(
                                      entry.tag,
                                      entry.normalized
                                    )
                                  }
                                  className="inline-flex items-center gap-1 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] tf-card-meta font-medium disabled:opacity-50 transition-colors tf-press"
                                >
                                  <Pencil
                                    className="w-3 h-3 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span>{t.hygiene.renameTagBtn}</span>
                                </button>

                                <button
                                  type="button"
                                  data-testid={`hygiene-tag-delete-${entry.normalized}`}
                                  disabled={Boolean(busyTagKey)}
                                  onClick={() => {
                                    setEditingTagKey(null);
                                    setConfirmDeleteTagKey(entry.normalized);
                                  }}
                                  className="inline-flex items-center gap-1 min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-danger-border)] bg-[var(--tf-danger-soft)] text-[var(--tf-danger)] tf-card-meta font-medium hover:opacity-90 disabled:opacity-50 transition-opacity tf-press"
                                >
                                  <Trash2
                                    className="w-3 h-3 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span>{t.hygiene.deleteTagBtn}</span>
                                </button>
                              </div>
                            )}
                          </div>

                          {/* Inline Rename / Merge Editor */}
                          {isEditing && (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                void handleCommitRenameTag(
                                  entry.tag,
                                  entry.normalized
                                );
                              }}
                              className="pt-2 border-t border-[var(--tf-border)] space-y-2"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="text"
                                  autoFocus
                                  data-testid={`hygiene-tag-rename-input-${entry.normalized}`}
                                  value={renameDraft}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    if (
                                      (e.nativeEvent as InputEvent).isComposing
                                    ) {
                                      setRenameDraft(raw);
                                    } else {
                                      setRenameDraft(
                                        truncateUtf8(raw, MAX_TAG_LENGTH)
                                      );
                                    }
                                    if (renameError) setRenameError(null);
                                  }}
                                  onCompositionEnd={(e) => {
                                    setRenameDraft(
                                      truncateUtf8(
                                        e.currentTarget.value,
                                        MAX_TAG_LENGTH
                                      )
                                    );
                                  }}
                                  placeholder={t.hygiene.renameInputPlaceholder}
                                  className="flex-1 min-w-[180px] min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] text-[var(--tf-text)] tf-text-sm focus:border-[var(--tf-accent)]"
                                />
                                <button
                                  type="submit"
                                  data-testid={`hygiene-tag-rename-save-${entry.normalized}`}
                                  disabled={isBusy}
                                  className="min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-sm)] bg-[var(--tf-text)] text-[var(--tf-canvas)] hover:opacity-90 disabled:opacity-50 tf-text-sm font-semibold tf-press"
                                >
                                  {mergeTargetInfo
                                    ? t.hygiene.mergeSaveBtn
                                    : t.hygiene.renameSaveBtn}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setEditingTagKey(null);
                                    setRenameError(null);
                                  }}
                                  className="min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] tf-text-sm font-medium tf-press"
                                >
                                  {t.hygiene.cancelBtn}
                                </button>
                              </div>

                              {mergeTargetInfo && (
                                <p className="tf-card-meta text-[var(--tf-accent-text)] font-medium">
                                  {t.hygiene.mergePreviewHint(
                                    entry.tag,
                                    mergeTargetInfo.tag,
                                    entry.totalCount
                                  )}
                                </p>
                              )}

                              {renameError && (
                                <p
                                  role="alert"
                                  className="tf-card-meta text-[var(--tf-danger)]"
                                >
                                  {renameError}
                                </p>
                              )}
                            </form>
                          )}

                          {/* Inline Delete Confirmation */}
                          {isConfirmingDelete && (
                            <div className="pt-2 border-t border-[var(--tf-border)] flex flex-wrap items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteTagKey(null)}
                                className="min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-surface)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] tf-card-meta font-medium tf-press"
                              >
                                {t.hygiene.cancelBtn}
                              </button>
                              <button
                                type="button"
                                data-testid={`hygiene-tag-delete-confirm-${entry.normalized}`}
                                disabled={isBusy}
                                onClick={() =>
                                  void handleDeleteTag(
                                    entry.tag,
                                    entry.normalized
                                  )
                                }
                                className="min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-sm)] bg-[var(--tf-danger)] text-[var(--tf-danger-fg)] hover:opacity-90 disabled:opacity-50 tf-card-meta font-semibold tf-press"
                              >
                                {t.hygiene.confirmDeleteTagBtn}
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
