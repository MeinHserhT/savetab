'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Contrast,
  Droplets,
  Image as ImageIcon,
  Info,
  Layers,
  Link2,
  Loader2,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ACCEPTED_BG_INPUT_ACCEPT,
  BackgroundFit,
  BackgroundMediaType,
  BackgroundPresetId,
  DEFAULT_BACKGROUND_CONFIG,
  DEFAULT_BLUR_PX,
  DEFAULT_DIM_OPACITY,
  DEFAULT_GROUP_TRANSPARENCY,
  getLaneTransparencyCssVars,
  isDefaultBackgroundConfig,
  MAX_BLUR_PX,
  MAX_CUSTOM_BG_URL_LENGTH,
  MAX_DIM_OPACITY,
  MAX_GROUP_TRANSPARENCY,
  MIN_BLUR_PX,
  MIN_DIM_OPACITY,
  MIN_GROUP_TRANSPARENCY,
  validateCustomBackgroundUrl,
  WORKSPACE_BACKGROUND_PRESETS,
  WorkspaceBackgroundConfig,
} from '@/lib/background-presets';
import {
  prepareUploadedBackgroundFile,
  probeExternalMediaUrl,
} from '@/lib/background-storage';
import {
  getTabGroupCssVars,
  getTabGroupStyles,
} from '@/components/kanban/tab-group-styles';
import {
  resolveActiveBackgroundSrc,
  useBackgroundStore,
} from '@/store/useBackgroundStore';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useThemeStore } from '@/store/useThemeStore';
import { CustomSlider } from '@/components/CustomSlider';
import { IconSwap } from '@/components/IconSwap';
import { useAnimatedPresence } from '@/lib/usePresence';
import type { TabGroupColor } from '@/lib/types';

const FOCUSABLE_SELECTOR =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

const MAX_PREVIEW_CANVAS_EDGE = 1280;
const PREVIEW_LANE_BLUR_SCALE = 0.75;

const LANE_TRANSPARENCY_CSS_VARS = [
  '--tf-lane-bg-alpha',
  '--tf-lane-header-alpha',
  '--tf-lane-card-alpha',
  '--tf-lane-card-hover-alpha',
  '--tf-lane-subgroup-alpha',
  '--tf-lane-blur',
] as const;

const formatPercentValue = (v: number) => `${v}%`;
const formatPxValue = (v: number) => `${v}px`;

const DIM_SLIDER_ICON = <Contrast className="w-3.5 h-3.5" />;
const BLUR_SLIDER_ICON = <Droplets className="w-3.5 h-3.5" />;
const TRANSPARENCY_SLIDER_ICON = <Layers className="w-3.5 h-3.5" />;

interface DemoCardSpec {
  titleWidth: string;
  metaWidth: string;
  useGroupDot?: boolean;
  desktopOnly?: boolean;
}

interface DemoLaneSpec {
  id: string;
  color: TabGroupColor;
  headerWidth: string;
  desktopOnly?: boolean;
  subgroupCards?: readonly DemoCardSpec[];
  cards: readonly DemoCardSpec[];
}

const DEMO_PREVIEW_LANES: readonly DemoLaneSpec[] = [
  {
    id: 'teal',
    color: 'teal',
    headerWidth: 'w-11 sm:w-14',
    cards: [
      { titleWidth: 'w-4/5', metaWidth: 'w-3/5', useGroupDot: true },
      { titleWidth: 'w-3/4', metaWidth: 'w-1/2' },
      { titleWidth: 'w-5/6', metaWidth: 'w-2/5', useGroupDot: true },
      { titleWidth: 'w-2/3', metaWidth: 'w-1/2', desktopOnly: true },
    ],
  },
  {
    id: 'crimson',
    color: 'crimson',
    headerWidth: 'w-12 sm:w-14',
    subgroupCards: [
      { titleWidth: 'w-5/6', metaWidth: 'w-2/5', useGroupDot: true },
      { titleWidth: 'w-3/4', metaWidth: 'w-1/2' },
    ],
    cards: [
      { titleWidth: 'w-4/5', metaWidth: 'w-3/5', useGroupDot: true },
      { titleWidth: 'w-2/3', metaWidth: 'w-1/2', desktopOnly: true },
    ],
  },
  {
    id: 'amber',
    color: 'amber',
    headerWidth: 'w-10 sm:w-12',
    cards: [
      { titleWidth: 'w-3/4', metaWidth: 'w-1/2', useGroupDot: true },
      { titleWidth: 'w-5/6', metaWidth: 'w-3/5' },
      { titleWidth: 'w-2/3', metaWidth: 'w-2/5', useGroupDot: true },
      { titleWidth: 'w-4/5', metaWidth: 'w-1/2', desktopOnly: true },
    ],
  },
  {
    id: 'indigo',
    color: 'indigo',
    headerWidth: 'w-12',
    desktopOnly: true,
    cards: [
      { titleWidth: 'w-4/5', metaWidth: 'w-1/2', useGroupDot: true },
      { titleWidth: 'w-3/4', metaWidth: 'w-3/5' },
      { titleWidth: 'w-5/6', metaWidth: 'w-2/5', useGroupDot: true },
    ],
  },
];

function configsEqual(
  a: WorkspaceBackgroundConfig,
  b: WorkspaceBackgroundConfig
): boolean {
  return (
    a.kind === b.kind &&
    a.presetId === b.presetId &&
    a.customUrl === b.customUrl &&
    a.customFileName === b.customFileName &&
    a.mediaType === b.mediaType &&
    a.dimOpacity === b.dimOpacity &&
    a.blurPx === b.blurPx &&
    a.groupTransparency === b.groupTransparency &&
    a.fit === b.fit
  );
}

function applyDimToScrimElement(el: HTMLElement | null, dimOpacity: number) {
  if (!el) return;
  const dimAlpha = dimOpacity / 100;
  const vignetteAlpha = Math.min(0.42, dimAlpha * 0.55 + 0.1);
  el.style.backgroundColor = `rgb(var(--tf-bg-scrim-rgb) / ${dimAlpha.toFixed(2)})`;
  el.style.backgroundImage = `radial-gradient(ellipse at 50% 42%, rgb(var(--tf-bg-scrim-rgb) / 0) 38%, rgb(var(--tf-bg-scrim-rgb) / ${vignetteAlpha.toFixed(2)}) 100%)`;
}

function applyBlurToMediaElements(
  root: ParentNode | null,
  selector: string,
  blurPx: number
) {
  if (!root) return;
  const nodes = root.querySelectorAll<HTMLElement>(selector);
  for (const node of nodes) {
    if (blurPx > 0) {
      node.style.filter = `blur(${blurPx}px)`;
      node.style.transform = 'scale(1.06)';
    } else {
      node.style.filter = '';
      node.style.transform = '';
    }
  }
}

function applyLaneTransparencyToElement(
  el: HTMLElement | null,
  groupTransparency: number,
  hasWallpaper: boolean,
  blurScale: number
) {
  if (!el) return;
  const vars = getLaneTransparencyCssVars(
    groupTransparency,
    hasWallpaper,
    blurScale
  );
  if (!vars) {
    el.setAttribute('data-lane-translucent', 'false');
    for (const key of LANE_TRANSPARENCY_CSS_VARS) {
      el.style.removeProperty(key);
    }
    return;
  }

  el.setAttribute('data-lane-translucent', 'true');
  for (const key of LANE_TRANSPARENCY_CSS_VARS) {
    el.style.setProperty(key, vars[key]);
  }
}

interface FreezablePreviewImageProps {
  src: string;
  width: number;
  height: number;
  freeze: boolean;
  maxCanvasEdge?: number;
  referrerPolicy?: React.HTMLAttributeReferrerPolicy;
  style?: React.CSSProperties;
  className: string;
  canvasTestId?: string;
}

function FreezablePreviewImage({
  src,
  width,
  height,
  freeze,
  maxCanvasEdge = MAX_PREVIEW_CANVAS_EDGE,
  referrerPolicy,
  style,
  className,
  canvasTestId,
}: FreezablePreviewImageProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [frozenSrc, setFrozenSrc] = useState<string | null>(null);
  const [freezeFailedSrc, setFreezeFailedSrc] = useState<string | null>(null);

  const drawFirstFrame = useCallback(
    (img: HTMLImageElement, targetSrc: string) => {
      const canvas = canvasRef.current;
      if (
        !canvas ||
        !img.complete ||
        img.naturalWidth <= 0 ||
        img.naturalHeight <= 0
      ) {
        return;
      }
      try {
        const scale = Math.min(
          1,
          maxCanvasEdge / Math.max(img.naturalWidth, img.naturalHeight)
        );
        const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
        const targetH = Math.max(1, Math.round(img.naturalHeight * scale));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setFreezeFailedSrc(targetSrc);
          return;
        }
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);
        setFreezeFailedSrc((prev) => (prev === targetSrc ? null : prev));
        setFrozenSrc(targetSrc);
      } catch {
        setFrozenSrc((prev) => (prev === targetSrc ? null : prev));
        setFreezeFailedSrc(targetSrc);
      }
    },
    [maxCanvasEdge]
  );

  useEffect(() => {
    if (!freeze) {
      setFrozenSrc(null);
      setFreezeFailedSrc(null);
      return;
    }
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      drawFirstFrame(img, src);
    } else {
      setFrozenSrc((prev) => (prev === src ? prev : null));
    }
  }, [freeze, src, drawFirstFrame]);

  const showCanvas = freeze && frozenSrc === src;
  const hideImgWhileFreezing = freeze && freezeFailedSrc !== src;

  return (
    <>
      {freeze && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          data-testid={canvasTestId}
          style={style}
          className={`${className} ${showCanvas ? '' : 'hidden'}`}
        />
      )}
      <img
        key={src}
        ref={imgRef}
        src={src}
        alt=""
        width={width}
        height={height}
        referrerPolicy={referrerPolicy}
        onLoad={(e) => {
          if (freeze) {
            drawFirstFrame(e.currentTarget, src);
          }
        }}
        style={style}
        className={`${className} ${
          showCanvas ? 'hidden' : hideImgWhileFreezing ? 'opacity-0' : ''
        }`}
      />
    </>
  );
}

interface LocalPendingUpload {
  blob: Blob;
  fileName: string;
  mediaType: BackgroundMediaType;
  previewUrl: string;
}

interface BackgroundModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function BackgroundModal({ isOpen, onClose }: BackgroundModalProps) {
  const config = useBackgroundStore((s) => s.config);
  const motionPaused = useBackgroundStore((s) => s.motionPaused);
  const uploadedObjectUrl = useBackgroundStore((s) => s.uploadedObjectUrl);
  const uploadedFileName = useBackgroundStore((s) => s.uploadedFileName);
  const uploadedMediaType = useBackgroundStore((s) => s.uploadedMediaType);
  const imageLoadError = useBackgroundStore((s) => s.imageLoadError);
  const storageWarning = useBackgroundStore((s) => s.storageWarning);
  const applyBackgroundSettings = useBackgroundStore(
    (s) => s.applyBackgroundSettings
  );

  const { t } = useLanguageStore();
  const themeMode = useThemeStore((s) => s.mode);

  const [draftConfig, setDraftConfig] = useState<WorkspaceBackgroundConfig>(
    () => ({ ...config })
  );
  const [draftMotionPaused, setDraftMotionPaused] = useState(motionPaused);
  const [pendingUpload, setPendingUpload] = useState<LocalPendingUpload | null>(
    null
  );
  const [pendingRemoveUpload, setPendingRemoveUpload] = useState(false);
  const [urlInput, setUrlInput] = useState(config.customUrl ?? '');
  const [isCheckingUrl, setIsCheckingUrl] = useState(false);
  const [isProcessingUpload, setIsProcessingUpload] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewStageRef = useRef<HTMLDivElement>(null);
  const previewScrimRef = useRef<HTMLDivElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const uploadThumbVideoRef = useRef<HTMLVideoElement | null>(null);
  const urlRequestIdRef = useRef(0);
  const showPreviewWallpaperRef = useRef(false);
  const pendingUploadUrlRef = useRef<string | null>(null);

  const shouldPauseMotion = draftMotionPaused || prefersReducedMotion;

  const revokePendingUploadUrl = useCallback(() => {
    if (pendingUploadUrlRef.current && typeof URL !== 'undefined') {
      URL.revokeObjectURL(pendingUploadUrlRef.current);
      pendingUploadUrlRef.current = null;
    }
  }, []);

  const handleSliderScrubStart = useCallback(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-bg-scrubbing', 'true');
    }
  }, []);

  const handleSliderScrubCleanup = useCallback(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.removeAttribute('data-bg-scrubbing');
    }
  }, []);

  useEffect(() => {
    return () => {
      handleSliderScrubCleanup();
      revokePendingUploadUrl();
    };
  }, [handleSliderScrubCleanup, revokePendingUploadUrl]);

  // Scrubbing updates ONLY the modal demo stage so dragging never touches the full workspace board.
  const handleDimScrub = useCallback((nextDim: number) => {
    applyDimToScrimElement(previewScrimRef.current, nextDim);
  }, []);

  const handleDimCommit = useCallback(
    (finalDim: number) => {
      handleDimScrub(finalDim);
      handleSliderScrubCleanup();
      setDraftConfig((prev) =>
        prev.dimOpacity === finalDim ? prev : { ...prev, dimOpacity: finalDim }
      );
    },
    [handleDimScrub, handleSliderScrubCleanup]
  );

  const handleBlurScrub = useCallback((nextBlur: number) => {
    const previewBlur = nextBlur > 0 ? Math.round(nextBlur * 0.65) : 0;
    applyBlurToMediaElements(
      previewStageRef.current,
      '.tf-preview-bg-media',
      previewBlur
    );
  }, []);

  const handleBlurCommit = useCallback(
    (finalBlur: number) => {
      handleBlurScrub(finalBlur);
      handleSliderScrubCleanup();
      setDraftConfig((prev) =>
        prev.blurPx === finalBlur ? prev : { ...prev, blurPx: finalBlur }
      );
    },
    [handleBlurScrub, handleSliderScrubCleanup]
  );

  const handleGroupTransparencyScrub = useCallback(
    (nextTransparency: number) => {
      applyLaneTransparencyToElement(
        previewStageRef.current,
        nextTransparency,
        showPreviewWallpaperRef.current,
        PREVIEW_LANE_BLUR_SCALE
      );
    },
    []
  );

  const handleGroupTransparencyCommit = useCallback(
    (finalTransparency: number) => {
      handleSliderScrubCleanup();
      applyLaneTransparencyToElement(
        previewStageRef.current,
        finalTransparency,
        showPreviewWallpaperRef.current,
        PREVIEW_LANE_BLUR_SCALE
      );
      setDraftConfig((prev) =>
        prev.groupTransparency === finalTransparency
          ? prev
          : { ...prev, groupTransparency: finalTransparency }
      );
    },
    [handleSliderScrubCleanup]
  );

  const effectiveUploadedUrl = pendingRemoveUpload
    ? null
    : pendingUpload
    ? pendingUpload.previewUrl
    : uploadedObjectUrl;
  const effectiveUploadedFileName = pendingRemoveUpload
    ? null
    : pendingUpload
    ? pendingUpload.fileName
    : uploadedFileName;
  const effectiveUploadedMediaType = pendingRemoveUpload
    ? 'image'
    : pendingUpload
    ? pendingUpload.mediaType
    : uploadedMediaType;

  const activeSrc = resolveActiveBackgroundSrc(
    draftConfig,
    effectiveUploadedUrl
  );
  const hasWallpaper = draftConfig.kind !== 'none' && Boolean(activeSrc);
  const isShowingCommittedSource =
    draftConfig.kind === config.kind &&
    draftConfig.presetId === config.presetId &&
    draftConfig.customUrl === config.customUrl &&
    !pendingUpload &&
    !pendingRemoveUpload;
  const showPreviewWallpaper =
    hasWallpaper && !(isShowingCommittedSource && imageLoadError);

  useEffect(() => {
    showPreviewWallpaperRef.current = showPreviewWallpaper;
  }, [showPreviewWallpaper]);

  const presetLabel = useCallback(
    (id: BackgroundPresetId): string => {
      if (id === 'white-dragon') return t.background.presetWhiteDragon;
      if (id === 'shadow-dragon') return t.background.presetShadowDragon;
      return t.background.presetRainReflection;
    },
    [t.background]
  );

  const cancelPendingUrlCheck = useCallback(() => {
    urlRequestIdRef.current += 1;
    setIsCheckingUrl(false);
  }, []);

  const handleClose = useCallback(() => {
    handleSliderScrubCleanup();
    cancelPendingUrlCheck();
    revokePendingUploadUrl();
    setPendingUpload(null);
    setPendingRemoveUpload(false);
    setShake(false);
    onClose();
  }, [
    handleSliderScrubCleanup,
    cancelPendingUrlCheck,
    revokePendingUploadUrl,
    onClose,
  ]);

  const handleSave = useCallback(async () => {
    if (isSaving) return;
    handleSliderScrubCleanup();
    cancelPendingUrlCheck();
    setIsSaving(true);
    try {
      await applyBackgroundSettings(draftConfig, {
        motionPaused: draftMotionPaused,
        pendingUpload: pendingUpload
          ? {
              blob: pendingUpload.blob,
              fileName: pendingUpload.fileName,
              mediaType: pendingUpload.mediaType,
            }
          : null,
        clearCustomUpload: pendingRemoveUpload && !pendingUpload,
      });
      revokePendingUploadUrl();
      setPendingUpload(null);
      setPendingRemoveUpload(false);
      setShake(false);
      onClose();
    } finally {
      setIsSaving(false);
    }
  }, [
    isSaving,
    handleSliderScrubCleanup,
    cancelPendingUrlCheck,
    applyBackgroundSettings,
    draftConfig,
    draftMotionPaused,
    pendingUpload,
    pendingRemoveUpload,
    revokePendingUploadUrl,
    onClose,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const syncPreference = () => setPrefersReducedMotion(query.matches);
    syncPreference();
    query.addEventListener?.('change', syncPreference);
    return () => {
      query.removeEventListener?.('change', syncPreference);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const latest = useBackgroundStore.getState();
    revokePendingUploadUrl();
    setDraftConfig({ ...latest.config });
    setDraftMotionPaused(latest.motionPaused);
    setPendingUpload(null);
    setPendingRemoveUpload(false);
    setUrlInput(latest.config.customUrl ?? '');
    setFeedbackError(null);
    const frame = requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      urlRequestIdRef.current += 1;
    };
  }, [isOpen, revokePendingUploadUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const reduceMotionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    const syncVideoPlayback = () => {
      const paused =
        document.hidden ||
        draftMotionPaused ||
        prefersReducedMotion ||
        Boolean(reduceMotionQuery?.matches);
      const videos = [previewVideoRef.current, uploadThumbVideoRef.current];
      for (const video of videos) {
        if (!video) continue;
        video.muted = true;
        if (paused) {
          video.pause();
        } else {
          void video.play().catch(() => {});
        }
      }
    };

    syncVideoPlayback();
    document.addEventListener('visibilitychange', syncVideoPlayback);
    reduceMotionQuery?.addEventListener?.('change', syncVideoPlayback);
    return () => {
      document.removeEventListener('visibilitychange', syncVideoPlayback);
      reduceMotionQuery?.removeEventListener?.('change', syncVideoPlayback);
    };
  }, [
    isOpen,
    draftMotionPaused,
    prefersReducedMotion,
    draftConfig.kind,
    draftConfig.mediaType,
    draftConfig.customUrl,
    effectiveUploadedUrl,
    effectiveUploadedMediaType,
    showPreviewWallpaper,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const activeEl = document.activeElement;
      const isInsideFocusable =
        activeEl instanceof HTMLElement && focusables.includes(activeEl);
      if (!isInsideFocusable) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && activeEl === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && activeEl === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, handleClose]);

  const handleUploadFile = useCallback(
    async (file: File | null | undefined) => {
      if (!file) return;
      cancelPendingUrlCheck();
      setFeedbackError(null);
      setIsProcessingUpload(true);
      const prepared = await prepareUploadedBackgroundFile(file);
      if (!prepared.ok) {
        setIsProcessingUpload(false);
        setFeedbackError(
          prepared.reason === 'invalid-type'
            ? t.background.errInvalidFileType
            : prepared.reason === 'too-large-image'
            ? t.background.errFileTooLarge
            : prepared.reason === 'too-large-video'
            ? t.background.errVideoTooLarge
            : t.background.errDecodeFailed
        );
        setShake(true);
        return;
      }
      revokePendingUploadUrl();
      const previewUrl =
        typeof URL !== 'undefined' ? URL.createObjectURL(prepared.blob) : '';
      pendingUploadUrlRef.current = previewUrl || null;
      setPendingUpload({
        blob: prepared.blob,
        fileName: prepared.fileName,
        mediaType: prepared.mediaType,
        previewUrl,
      });
      setPendingRemoveUpload(false);
      setDraftConfig((prev) => ({
        ...prev,
        kind: 'custom-upload',
        customFileName: prepared.fileName,
        mediaType: prepared.mediaType,
      }));
      setIsProcessingUpload(false);
    },
    [cancelPendingUrlCheck, revokePendingUploadUrl, t.background]
  );

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    void handleUploadFile(file);
  };

  const handleUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackError(null);

    const validated = validateCustomBackgroundUrl(urlInput);
    if (!validated.ok) {
      setFeedbackError(
        validated.reason === 'empty'
          ? t.background.errUrlEmpty
          : validated.reason === 'https-required'
          ? t.background.errUrlHttpsOnly
          : validated.reason === 'too-long'
          ? t.background.errUrlTooLong
          : t.background.errUrlInvalid
      );
      setShake(true);
      return;
    }

    const requestId = ++urlRequestIdRef.current;
    setIsCheckingUrl(true);
    const probed = await probeExternalMediaUrl(validated.url);
    if (requestId !== urlRequestIdRef.current) return;
    setIsCheckingUrl(false);

    if (!probed.ok) {
      setFeedbackError(t.background.errUrlLoadFailed);
      setShake(true);
      return;
    }

    setDraftConfig((prev) => ({
      ...prev,
      kind: 'custom-url',
      customUrl: validated.url,
      mediaType: probed.mediaType,
    }));
  };

  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(isOpen, 140);

  if (!shouldRender) return null;

  const isDraftAtDefault =
    isDefaultBackgroundConfig(draftConfig) && !effectiveUploadedUrl;
  const hasUnsavedChanges =
    !configsEqual(draftConfig, config) ||
    draftMotionPaused !== motionPaused ||
    pendingUpload !== null ||
    pendingRemoveUpload;
  const dimAlpha = draftConfig.dimOpacity / 100;
  const vignetteAlpha = Math.min(0.42, dimAlpha * 0.55 + 0.1);
  const previewTransparencyVars = getLaneTransparencyCssVars(
    draftConfig.groupTransparency,
    showPreviewWallpaper,
    PREVIEW_LANE_BLUR_SCALE
  );
  const isPreviewTranslucent = Boolean(previewTransparencyVars);
  const previewGroupStyles = getTabGroupStyles(themeMode);
  const activeError =
    feedbackError ??
    (isShowingCommittedSource && imageLoadError
      ? t.background.errRuntimeLoad
      : null);

  return (
    <div
      role={isClosing ? undefined : 'dialog'}
      aria-modal={isClosing ? undefined : true}
      aria-labelledby={isClosing ? undefined : 'background-modal-title'}
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      data-testid="background-customizer-modal"
      data-state={dataState}
      onClick={(e) => {
        if (!isClosing && e.target === e.currentTarget) handleClose();
      }}
      className={`fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[var(--tf-scrim)] ${
        isClosing ? 'tf-fade-out pointer-events-none' : 'tf-fade-in'
      }`}
    >
      <div
        ref={dialogRef}
        data-state={dataState}
        onAnimationEnd={handleAnimationEnd}
        className={`w-full max-w-2xl max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2.5rem)] flex flex-col rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden ${
          isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
      >
        <div className="shrink-0 px-4 sm:px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-2">
          <h2
            id="background-modal-title"
            className="tf-heading text-[var(--tf-text)] flex items-center gap-2 min-w-0"
          >
            <ImageIcon
              className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
              aria-hidden="true"
            />
            <span className="truncate">{t.background.modalTitle}</span>
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={handleClose}
            aria-label={t.background.closeAria}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Pinned live workspace stage preview — stays visible while scrolling to display sliders */}
        <div className="shrink-0 px-4 sm:px-5 py-3 border-b border-[var(--tf-border)] bg-[var(--tf-surface)]/65">
          <div
            ref={previewStageRef}
            role="img"
            aria-label={t.background.previewAria}
            data-testid="background-live-preview"
            data-has-wallpaper={showPreviewWallpaper ? 'true' : 'false'}
            data-lane-translucent={isPreviewTranslucent ? 'true' : 'false'}
            data-motion-paused={shouldPauseMotion ? 'true' : 'false'}
            style={previewTransparencyVars as React.CSSProperties | undefined}
            className="relative w-full h-[156px] sm:h-[204px] rounded-[var(--tf-radius-md)] border border-[var(--tf-border-strong)] bg-[var(--tf-canvas)] overflow-hidden select-none"
          >
            {showPreviewWallpaper && activeSrc ? (
              <>
                {draftConfig.mediaType === 'video' ? (
                  <video
                    key={activeSrc}
                    ref={previewVideoRef}
                    src={activeSrc}
                    width={1024}
                    height={573}
                    autoPlay={!shouldPauseMotion}
                    loop
                    muted
                    playsInline
                    disablePictureInPicture
                    disableRemotePlayback
                    tabIndex={-1}
                    onLoadedData={(e) => {
                      if (shouldPauseMotion || document.hidden) {
                        e.currentTarget.pause();
                      }
                    }}
                    onPlay={(e) => {
                      if (shouldPauseMotion || document.hidden) {
                        e.currentTarget.pause();
                      }
                    }}
                    style={
                      draftConfig.blurPx > 0
                        ? {
                            filter: `blur(${Math.round(draftConfig.blurPx * 0.65)}px)`,
                            transform: 'scale(1.06)',
                          }
                        : undefined
                    }
                    className={`tf-preview-bg-media w-full h-full ${
                      draftConfig.fit === 'contain' ? 'object-contain' : 'object-cover'
                    } object-center`}
                  />
                ) : (
                  <FreezablePreviewImage
                    src={activeSrc}
                    width={1024}
                    height={573}
                    freeze={draftConfig.kind !== 'preset' && shouldPauseMotion}
                    referrerPolicy="no-referrer"
                    canvasTestId="bg-preview-frozen-canvas"
                    style={
                      draftConfig.blurPx > 0
                        ? {
                            filter: `blur(${Math.round(draftConfig.blurPx * 0.65)}px)`,
                            transform: 'scale(1.06)',
                          }
                        : undefined
                    }
                    className={`tf-preview-bg-media w-full h-full ${
                      draftConfig.fit === 'contain' ? 'object-contain' : 'object-cover'
                    } object-center`}
                  />
                )}
                <div
                  ref={previewScrimRef}
                  data-bg-scrim="true"
                  aria-hidden="true"
                  className="absolute inset-0"
                  style={{
                    backgroundColor: `rgb(var(--tf-bg-scrim-rgb) / ${dimAlpha.toFixed(2)})`,
                    backgroundImage: `radial-gradient(ellipse at 50% 42%, rgb(var(--tf-bg-scrim-rgb) / 0) 38%, rgb(var(--tf-bg-scrim-rgb) / ${vignetteAlpha.toFixed(2)}) 100%)`,
                  }}
                />
              </>
            ) : (
              <div className="w-full h-full flex items-end justify-end p-2.5 sm:p-3">
                <span className="tf-text-sm text-[var(--tf-text-muted)] text-right">
                  {t.background.previewSolidLabel}
                </span>
              </div>
            )}

            {/* Miniature multi-group workspace demo matching live group tint, subgroups, card opacity, and frosted glass */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-2.5 sm:inset-x-3.5 top-2.5 bottom-2.5 grid grid-cols-3 sm:grid-cols-4 gap-2 sm:gap-2.5 items-start"
            >
              {DEMO_PREVIEW_LANES.map((lane) => {
                const laneStyle = previewGroupStyles[lane.color];
                return (
                  <div
                    key={lane.id}
                    style={getTabGroupCssVars(laneStyle)}
                    className={`tf-lane rounded-[var(--tf-radius-md)] border overflow-hidden flex-col ${
                      lane.desktopOnly ? 'hidden sm:flex' : 'flex'
                    }`}
                  >
                    <div className={`h-0.5 w-full ${laneStyle.topBar}`} />
                    <div className="tf-lane-header px-1.5 sm:px-2 py-1 border-b flex items-center justify-between gap-1">
                      <span
                        className={`h-1.5 ${lane.headerWidth} rounded-[var(--tf-radius-xs)] bg-[var(--tf-group-ink)]/85`}
                      />
                      <span className="h-2.5 w-3.5 rounded-[var(--tf-radius-xs)] bg-[var(--tf-group-ink)]/45 shrink-0" />
                    </div>
                    <div
                      className={`tf-lane-body p-1.5 space-y-1 ${
                        lane.id === 'indigo' ? 'pb-4' : ''
                      }`}
                    >
                      {lane.subgroupCards && (
                        <div className="tf-lane-subgroup rounded-[var(--tf-radius-xs)] p-1 space-y-1 border border-[var(--tf-lane-subgroup-border)]">
                          {lane.subgroupCards.map((card, idx) => (
                            <div
                              key={`${lane.id}-sub-${idx}`}
                              className="tf-lane-card rounded-[var(--tf-radius-xs)] border border-[var(--tf-lane-card-border,transparent)] px-1.5 py-1 flex items-center gap-1.5"
                            >
                              <span
                                className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-[var(--tf-radius-xs)] shrink-0 ${
                                  card.useGroupDot
                                    ? laneStyle.dot
                                    : 'bg-[var(--tf-text-muted)]/70'
                                }`}
                              />
                              <div className="flex-1 min-w-0 space-y-0.5">
                                <div
                                  className={`h-1.5 ${card.titleWidth} rounded-[var(--tf-radius-xs)] bg-[var(--tf-text)]/80`}
                                />
                                <div
                                  className={`h-1 ${card.metaWidth} rounded-[var(--tf-radius-xs)] bg-[var(--tf-text-muted)]/60`}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {lane.cards.map((card, idx) => (
                        <div
                          key={`${lane.id}-card-${idx}`}
                          className={`tf-lane-card rounded-[var(--tf-radius-xs)] border border-[var(--tf-lane-card-border,transparent)] px-1.5 py-1 items-center gap-1.5 ${
                            card.desktopOnly ? 'hidden sm:flex' : 'flex'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-[var(--tf-radius-xs)] shrink-0 ${
                              card.useGroupDot
                                ? laneStyle.dot
                                : 'bg-[var(--tf-text-muted)]/70'
                            }`}
                          />
                          <div className="flex-1 min-w-0 space-y-0.5">
                            <div
                              className={`h-1.5 ${card.titleWidth} rounded-[var(--tf-radius-xs)] bg-[var(--tf-text)]/80`}
                            />
                            <div
                              className={`h-1 ${card.metaWidth} rounded-[var(--tf-radius-xs)] bg-[var(--tf-text-muted)]/60`}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-5">
          {/* Display adjustments */}
          <section
            aria-labelledby="bg-adjust-heading"
            className="space-y-3.5"
          >
            <h3
              id="bg-adjust-heading"
              className="tf-text-sm font-semibold text-[var(--tf-text)]"
            >
              {t.background.adjustSectionLabel}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <CustomSlider
                id="bg-dim-slider"
                testId="bg-dim-slider"
                label={t.background.dimLabel}
                icon={DIM_SLIDER_ICON}
                variant="dim"
                min={MIN_DIM_OPACITY}
                max={MAX_DIM_OPACITY}
                step={1}
                defaultValue={DEFAULT_DIM_OPACITY}
                disabled={!hasWallpaper}
                value={draftConfig.dimOpacity}
                formatValue={formatPercentValue}
                onScrubStart={handleSliderScrubStart}
                onChange={handleDimScrub}
                onScrubEnd={handleDimCommit}
              />

              <CustomSlider
                id="bg-blur-slider"
                testId="bg-blur-slider"
                label={t.background.blurLabel}
                icon={BLUR_SLIDER_ICON}
                variant="blur"
                min={MIN_BLUR_PX}
                max={MAX_BLUR_PX}
                step={1}
                largeStep={2}
                defaultValue={DEFAULT_BLUR_PX}
                disabled={!hasWallpaper}
                value={draftConfig.blurPx}
                formatValue={formatPxValue}
                onScrubStart={handleSliderScrubStart}
                onChange={handleBlurScrub}
                onScrubEnd={handleBlurCommit}
              />

              <CustomSlider
                id="bg-group-transparency-slider"
                testId="bg-group-transparency-slider"
                label={t.background.groupTransparencyLabel}
                icon={TRANSPARENCY_SLIDER_ICON}
                variant="transparency"
                min={MIN_GROUP_TRANSPARENCY}
                max={MAX_GROUP_TRANSPARENCY}
                step={1}
                defaultValue={DEFAULT_GROUP_TRANSPARENCY}
                disabled={!hasWallpaper}
                value={draftConfig.groupTransparency}
                formatValue={formatPercentValue}
                className="sm:col-span-2"
                onScrubStart={handleSliderScrubStart}
                onChange={handleGroupTransparencyScrub}
                onScrubEnd={handleGroupTransparencyCommit}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <span
                id="bg-fit-label"
                className={`tf-text-sm font-medium ${
                  hasWallpaper
                    ? 'text-[var(--tf-text-secondary)]'
                    : 'text-[var(--tf-text-muted)]'
                }`}
              >
                {t.background.fitLabel}
              </span>
              <div
                role="group"
                aria-labelledby="bg-fit-label"
                className="inline-flex items-center gap-1 p-0.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-canvas)]"
              >
                {(
                  [
                    { value: 'cover', label: t.background.fitCover },
                    { value: 'contain', label: t.background.fitContain },
                  ] as const
                ).map((option: { value: BackgroundFit; label: string }) => {
                  const isActive = draftConfig.fit === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      data-testid={`bg-fit-${option.value}`}
                      disabled={!hasWallpaper}
                      aria-pressed={isActive}
                      onClick={() =>
                        setDraftConfig((prev) =>
                          prev.fit === option.value
                            ? prev
                            : { ...prev, fit: option.value }
                        )
                      }
                      className={`min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-3 py-1 rounded-[var(--tf-radius-sm)] tf-text-sm transition-colors tf-press disabled:opacity-50 ${
                        isActive
                          ? 'bg-[var(--tf-elevated)] border border-[var(--tf-border-strong)] font-semibold text-[var(--tf-text)]'
                          : 'border border-transparent font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-[var(--tf-border)]">
              <div className="min-w-0 flex-1 space-y-0.5">
                <span
                  id="bg-pause-motion-label"
                  className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
                >
                  {t.background.pauseMotionLabel}
                </span>
                <p
                  id="bg-pause-motion-desc"
                  className="tf-text-sm text-[var(--tf-text-muted)]"
                >
                  {t.background.pauseMotionDesc}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                data-testid="bg-pause-motion-switch"
                aria-checked={draftMotionPaused}
                aria-labelledby="bg-pause-motion-label"
                aria-describedby="bg-pause-motion-desc"
                onClick={() => setDraftMotionPaused((prev) => !prev)}
                className="inline-flex items-center gap-2.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-2.5 py-1.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press shrink-0"
              >
                <span className="tf-text-sm font-medium text-[var(--tf-text)]">
                  {draftMotionPaused
                    ? t.background.pauseMotionPausedState
                    : t.background.pauseMotionPlayingState}
                </span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex items-center w-10 h-5 rounded-full p-0.5 transition-colors duration-150 ui-ease shrink-0 ${
                    draftMotionPaused
                      ? 'bg-[var(--tf-accent)]'
                      : 'bg-[var(--tf-border-control)]'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full bg-[var(--tf-accent-fg)] transition-transform duration-150 ease-out ui-ease ${
                      draftMotionPaused ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            </div>
          </section>
          {/* Preset gallery */}
          <section
            aria-labelledby="bg-presets-heading"
            className="pt-4 border-t border-[var(--tf-border)] space-y-2.5"
          >
            <h3
              id="bg-presets-heading"
              className="tf-text-sm font-semibold text-[var(--tf-text)]"
            >
              {t.background.presetsLabel}
            </h3>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {WORKSPACE_BACKGROUND_PRESETS.map((preset) => {
                const isSelected =
                  draftConfig.kind === 'preset' &&
                  draftConfig.presetId === preset.id;
                const label = presetLabel(preset.id);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`bg-preset-${preset.id}`}
                    aria-pressed={isSelected}
                    onClick={() => {
                      cancelPendingUrlCheck();
                      setFeedbackError(null);
                      setDraftConfig((prev) => ({
                        ...prev,
                        kind: 'preset',
                        presetId: preset.id,
                        mediaType: 'image',
                      }));
                    }}
                    className={`group relative flex flex-col rounded-[var(--tf-radius-md)] border overflow-hidden text-left transition-colors duration-150 tf-press bg-[var(--tf-card)] ${
                      isSelected
                        ? 'border-[var(--tf-accent)] ring-1 ring-[var(--tf-accent)]'
                        : 'border-[var(--tf-border-control)] hover:border-[var(--tf-border-strong)]'
                    }`}
                  >
                    <div className="relative w-full aspect-video bg-[var(--tf-canvas)] overflow-hidden">
                      <img
                        src={preset.thumbSrc}
                        alt=""
                        width={preset.thumbWidth}
                        height={preset.thumbHeight}
                        decoding="async"
                        className="w-full h-full object-cover transition-transform duration-200 ease-out group-hover:scale-[1.03]"
                      />
                      {isSelected && (
                        <span
                          aria-hidden="true"
                          className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-[var(--tf-accent)] text-[var(--tf-accent-fg)] inline-flex items-center justify-center"
                        >
                          <Check className="w-3 h-3 stroke-[2.75]" />
                        </span>
                      )}
                    </div>
                    <span
                      title={label}
                      className={`px-2 py-2 tf-text-sm truncate min-h-[36px] flex items-center ${
                        isSelected
                          ? 'font-semibold text-[var(--tf-text)]'
                          : 'font-medium text-[var(--tf-text-secondary)] group-hover:text-[var(--tf-text)]'
                      }`}
                    >
                      {label}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                data-testid="bg-preset-none"
                aria-pressed={draftConfig.kind === 'none'}
                onClick={() => {
                  cancelPendingUrlCheck();
                  setFeedbackError(null);
                  setDraftConfig((prev) => ({
                    ...prev,
                    kind: 'none',
                    mediaType: 'image',
                  }));
                }}
                className={`group relative flex flex-col rounded-[var(--tf-radius-md)] border overflow-hidden text-left transition-colors duration-150 tf-press bg-[var(--tf-card)] ${
                  draftConfig.kind === 'none'
                    ? 'border-[var(--tf-accent)] ring-1 ring-[var(--tf-accent)]'
                    : 'border-[var(--tf-border-control)] hover:border-[var(--tf-border-strong)]'
                }`}
              >
                <div className="relative w-full aspect-video bg-[var(--tf-canvas)] flex items-center justify-center border-b border-[var(--tf-border)]">
                  <span
                    aria-hidden="true"
                    className="w-7 h-7 rounded-full border border-[var(--tf-border-strong)] bg-[var(--tf-surface)]"
                  />
                  {draftConfig.kind === 'none' && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-[var(--tf-accent)] text-[var(--tf-accent-fg)] inline-flex items-center justify-center"
                    >
                      <Check className="w-3 h-3 stroke-[2.75]" />
                    </span>
                  )}
                </div>
                <span
                  className={`px-2 py-2 tf-text-sm truncate min-h-[36px] flex items-center ${
                    draftConfig.kind === 'none'
                      ? 'font-semibold text-[var(--tf-text)]'
                      : 'font-medium text-[var(--tf-text-secondary)] group-hover:text-[var(--tf-text)]'
                  }`}
                >
                  {t.background.presetNone}
                </span>
              </button>
            </div>
          </section>

          {/* Custom image upload & HTTPS URL */}
          <section
            aria-labelledby="bg-custom-heading"
            onAnimationEnd={(e) => {
              if (e.animationName === 'tf-shake') setShake(false);
            }}
            className={`pt-4 border-t border-[var(--tf-border)] space-y-3.5 ${
              shake ? 'tf-shake' : ''
            }`}
          >
            <h3
              id="bg-custom-heading"
              className="tf-text-sm font-semibold text-[var(--tf-text)]"
            >
              {t.background.customSectionLabel}
            </h3>

            <div className="space-y-2.5">
              <input
                ref={fileInputRef}
                id="bg-upload-file"
                type="file"
                accept={ACCEPTED_BG_INPUT_ACCEPT}
                onChange={handleFileInputChange}
                className="hidden"
              />

              <button
                type="button"
                data-testid="bg-upload-trigger"
                disabled={isProcessingUpload}
                aria-busy={isProcessingUpload}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!isFileDragOver) setIsFileDragOver(true);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setIsFileDragOver(false);
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsFileDragOver(false);
                  const droppedFile = e.dataTransfer.files?.[0];
                  void handleUploadFile(droppedFile);
                }}
                className={`w-full min-h-[52px] px-3.5 py-2.5 rounded-[var(--tf-radius-md)] border border-dashed flex items-center justify-center gap-2 tf-text-sm font-medium transition-colors duration-150 tf-press disabled:opacity-50 ${
                  isFileDragOver
                    ? 'border-[var(--tf-accent)] bg-[var(--tf-accent-soft)] text-[var(--tf-text)]'
                    : 'border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)]'
                }`}
              >
                <IconSwap
                  active={isProcessingUpload}
                  idle={
                    <Upload
                      className={`w-4 h-4 ${
                        isFileDragOver
                          ? 'text-[var(--tf-accent)]'
                          : 'text-[var(--tf-text-secondary)]'
                      }`}
                    />
                  }
                  busy={
                    <Loader2
                      className={`w-4 h-4 text-[var(--tf-accent)]${
                        isProcessingUpload ? ' animate-spin' : ''
                      }`}
                    />
                  }
                />
                <span>
                  {isProcessingUpload
                    ? t.background.processingUpload
                    : isFileDragOver
                    ? t.background.uploadDropActive
                    : t.background.uploadBtn}
                </span>
              </button>

              <p className="tf-text-body text-[var(--tf-text-muted)] max-w-[65ch]">
                {t.background.uploadHint}
              </p>

              {effectiveUploadedUrl && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-surface)]">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    {effectiveUploadedMediaType === 'video' ? (
                      <video
                        key={effectiveUploadedUrl}
                        ref={uploadThumbVideoRef}
                        src={effectiveUploadedUrl}
                        width={48}
                        height={27}
                        muted
                        loop
                        autoPlay={!shouldPauseMotion}
                        playsInline
                        disablePictureInPicture
                        disableRemotePlayback
                        tabIndex={-1}
                        aria-hidden="true"
                        onLoadedData={(e) => {
                          if (shouldPauseMotion || document.hidden) {
                            e.currentTarget.pause();
                          }
                        }}
                        onPlay={(e) => {
                          if (shouldPauseMotion || document.hidden) {
                            e.currentTarget.pause();
                          }
                        }}
                        className="w-12 h-[27px] rounded-[var(--tf-radius-sm)] object-cover border border-[var(--tf-border)] shrink-0"
                      />
                    ) : (
                      <FreezablePreviewImage
                        src={effectiveUploadedUrl}
                        width={48}
                        height={27}
                        maxCanvasEdge={192}
                        freeze={shouldPauseMotion}
                        canvasTestId="bg-upload-thumb-frozen-canvas"
                        className="w-12 h-[27px] rounded-[var(--tf-radius-sm)] object-cover border border-[var(--tf-border)] shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="tf-text-sm font-medium text-[var(--tf-text)] truncate">
                        {effectiveUploadedFileName || t.background.uploadedLabel}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {draftConfig.kind !== 'custom-upload' && (
                      <button
                        type="button"
                        onClick={() => {
                          cancelPendingUrlCheck();
                          setFeedbackError(null);
                          setDraftConfig((prev) => ({
                            ...prev,
                            kind: 'custom-upload',
                            customFileName: effectiveUploadedFileName,
                            mediaType: effectiveUploadedMediaType,
                          }));
                        }}
                        className="min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-2.5 py-1 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] tf-text-sm font-medium text-[var(--tf-text)] transition-colors tf-press"
                      >
                        {t.background.useUploadedBtn}
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="bg-remove-upload-btn"
                      onClick={() => {
                        cancelPendingUrlCheck();
                        setFeedbackError(null);
                        revokePendingUploadUrl();
                        setPendingUpload(null);
                        setPendingRemoveUpload(Boolean(uploadedObjectUrl));
                        setDraftConfig((prev) => ({
                          ...prev,
                          kind:
                            prev.kind === 'custom-upload' ? 'preset' : prev.kind,
                          customFileName: null,
                          mediaType:
                            prev.kind === 'custom-upload'
                              ? 'image'
                              : prev.mediaType,
                        }));
                      }}
                      aria-label={t.background.removeUploadedAria}
                      title={t.background.removeUploadedAria}
                      className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 rounded-[var(--tf-radius-sm)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-danger)] hover:bg-[var(--tf-card-hover)] transition-colors tf-press"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            <form onSubmit={handleUrlSubmit} className="space-y-1.5">
              <label
                htmlFor="bg-custom-url"
                className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
              >
                {t.background.urlLabel}
              </label>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Link2
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--tf-text-muted)]"
                    aria-hidden="true"
                  />
                  <input
                    id="bg-custom-url"
                    data-testid="bg-custom-url-input"
                    type="text"
                    inputMode="url"
                    maxLength={MAX_CUSTOM_BG_URL_LENGTH}
                    value={urlInput}
                    onChange={(e) => {
                      setUrlInput(e.target.value.slice(0, MAX_CUSTOM_BG_URL_LENGTH));
                      if (feedbackError) setFeedbackError(null);
                    }}
                    placeholder={t.background.urlPlaceholder}
                    className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] pl-9 pr-3 py-1.5 tf-text-body bg-[var(--tf-card)] border border-[var(--tf-border-control)] rounded-[var(--tf-radius-md)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
                  />
                </div>
                <button
                  type="submit"
                  data-testid="bg-apply-url-btn"
                  disabled={isCheckingUrl}
                  aria-busy={isCheckingUrl}
                  className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-1.5 tf-text-sm font-semibold rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] transition-colors tf-press inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <IconSwap
                    active={isCheckingUrl}
                    idle={<Check className="w-4 h-4" />}
                    busy={
                      <Loader2
                        className={`w-4 h-4 text-[var(--tf-accent)]${
                          isCheckingUrl ? ' animate-spin' : ''
                        }`}
                      />
                    }
                  />
                  <span>
                    {isCheckingUrl
                      ? t.background.checkingUrlBtn
                      : t.background.applyUrlBtn}
                  </span>
                </button>
              </div>
            </form>

            {activeError && (
              <p
                role="alert"
                data-testid="bg-error-alert"
                className="p-3 rounded-[var(--tf-radius-md)] bg-[var(--tf-danger-soft)] border border-[var(--tf-danger-border)] text-[var(--tf-danger)] tf-text-sm flex items-start gap-2"
              >
                <AlertCircle
                  className="w-4 h-4 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{activeError}</span>
              </p>
            )}

            {storageWarning === 'session-only' && (
              <p
                role="status"
                className="p-2.5 rounded-[var(--tf-radius-md)] bg-[var(--tf-surface)] border border-[var(--tf-border)] text-[var(--tf-text-secondary)] tf-text-sm flex items-start gap-2 max-w-[65ch]"
              >
                <Info
                  className="w-4 h-4 shrink-0 mt-0.5 text-[var(--tf-text-secondary)]"
                  aria-hidden="true"
                />
                <span>{t.background.storageSessionOnlyNotice}</span>
              </p>
            )}
          </section>
        </div>

        <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-2">
          <button
            type="button"
            data-testid="bg-reset-btn"
            disabled={isDraftAtDefault || isSaving}
            onClick={() => {
              cancelPendingUrlCheck();
              setFeedbackError(null);
              setUrlInput('');
              revokePendingUploadUrl();
              setPendingUpload(null);
              setPendingRemoveUpload(Boolean(uploadedObjectUrl));
              setDraftConfig({ ...DEFAULT_BACKGROUND_CONFIG });
            }}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3 py-1.5 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] enabled:hover:text-[var(--tf-text)] enabled:hover:bg-[var(--tf-card-hover)] enabled:hover:border-[var(--tf-border-strong)] transition-colors tf-press disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t.background.resetBtn}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="bg-cancel-btn"
              disabled={isSaving}
              onClick={handleClose}
              className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-1.5 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors tf-press disabled:opacity-50"
            >
              {t.background.cancelBtn}
            </button>

            <button
              type="button"
              data-testid="bg-done-btn"
              disabled={isSaving}
              aria-busy={isSaving}
              onClick={() => {
                void handleSave();
              }}
              className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-5 py-1.5 rounded-[var(--tf-radius-md)] tf-text-sm font-semibold transition-opacity tf-press disabled:opacity-50 ${
                hasUnsavedChanges
                  ? 'bg-[var(--tf-accent)] text-[var(--tf-accent-fg)] hover:opacity-90'
                  : 'bg-[var(--tf-text)] text-[var(--tf-canvas)] hover:opacity-90'
              }`}
            >
              <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t.background.saveBtn}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
