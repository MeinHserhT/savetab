'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Image as ImageIcon,
  Info,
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
  BackgroundPresetId,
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
import { IconSwap } from '@/components/IconSwap';
import { useAnimatedPresence } from '@/lib/usePresence';

const FOCUSABLE_SELECTOR =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

const MAX_PREVIEW_CANVAS_EDGE = 1280;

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
  const selectPreset = useBackgroundStore((s) => s.selectPreset);
  const setNone = useBackgroundStore((s) => s.setNone);
  const setCustomUrl = useBackgroundStore((s) => s.setCustomUrl);
  const setCustomUpload = useBackgroundStore((s) => s.setCustomUpload);
  const activateSavedUpload = useBackgroundStore((s) => s.activateSavedUpload);
  const removeCustomUpload = useBackgroundStore((s) => s.removeCustomUpload);
  const setDimOpacity = useBackgroundStore((s) => s.setDimOpacity);
  const setBlurPx = useBackgroundStore((s) => s.setBlurPx);
  const setGroupTransparency = useBackgroundStore((s) => s.setGroupTransparency);
  const setFit = useBackgroundStore((s) => s.setFit);
  const toggleMotionPaused = useBackgroundStore((s) => s.toggleMotionPaused);
  const resetToDefault = useBackgroundStore((s) => s.resetToDefault);

  const { t } = useLanguageStore();
  const themeMode = useThemeStore((s) => s.mode);

  const [urlInput, setUrlInput] = useState(config.customUrl ?? '');
  const [isCheckingUrl, setIsCheckingUrl] = useState(false);
  const [isProcessingUpload, setIsProcessingUpload] = useState(false);
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const uploadThumbVideoRef = useRef<HTMLVideoElement | null>(null);
  const urlRequestIdRef = useRef(0);

  const shouldPauseMotion = motionPaused || prefersReducedMotion;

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
    cancelPendingUrlCheck();
    setShake(false);
    onClose();
  }, [cancelPendingUrlCheck, onClose]);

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
    setUrlInput(config.customUrl ?? '');
    setFeedbackError(null);
    const frame = requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      urlRequestIdRef.current += 1;
    };
  }, [isOpen, config.customUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const reduceMotionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    const syncVideoPlayback = () => {
      const paused =
        document.hidden ||
        motionPaused ||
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
    motionPaused,
    prefersReducedMotion,
    config.kind,
    config.mediaType,
    config.customUrl,
    uploadedObjectUrl,
    uploadedMediaType,
    imageLoadError,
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
      await setCustomUpload(
        prepared.blob,
        prepared.fileName,
        prepared.mediaType
      );
      setIsProcessingUpload(false);
    },
    [cancelPendingUrlCheck, setCustomUpload, t.background]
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

    setCustomUrl(validated.url, probed.mediaType);
  };

  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(isOpen, 140);

  if (!shouldRender) return null;

  const activeSrc = resolveActiveBackgroundSrc(config, uploadedObjectUrl);
  const hasWallpaper = config.kind !== 'none' && Boolean(activeSrc);
  const showPreviewWallpaper = hasWallpaper && !imageLoadError;
  const isAtDefault = isDefaultBackgroundConfig(config) && !uploadedObjectUrl;
  const dimAlpha = config.dimOpacity / 100;
  const vignetteAlpha = Math.min(0.42, dimAlpha * 0.55 + 0.1);
  const previewTransparencyVars = getLaneTransparencyCssVars(
    config.groupTransparency,
    showPreviewWallpaper,
    0.6
  );
  const isPreviewTranslucent = Boolean(previewTransparencyVars);
  const previewGroupStyles = getTabGroupStyles(themeMode);
  const previewTeal = previewGroupStyles.teal;
  const previewCrimson = previewGroupStyles.crimson;
  const activeError =
    feedbackError ?? (imageLoadError ? t.background.errRuntimeLoad : null);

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

        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-5">
          {/* Live workspace stage preview */}
          <div
            role="img"
            aria-label={t.background.previewAria}
            data-testid="background-live-preview"
            data-has-wallpaper={showPreviewWallpaper ? 'true' : 'false'}
            data-lane-translucent={isPreviewTranslucent ? 'true' : 'false'}
            data-motion-paused={shouldPauseMotion ? 'true' : 'false'}
            style={previewTransparencyVars as React.CSSProperties | undefined}
            className="relative w-full aspect-[21/9] min-h-[120px] rounded-[var(--tf-radius-md)] border border-[var(--tf-border-strong)] bg-[var(--tf-canvas)] overflow-hidden select-none"
          >
            {showPreviewWallpaper && activeSrc ? (
              <>
                {config.mediaType === 'video' ? (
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
                      config.blurPx > 0
                        ? {
                            filter: `blur(${Math.round(config.blurPx * 0.65)}px)`,
                            transform: 'scale(1.06)',
                          }
                        : undefined
                    }
                    className={`w-full h-full ${
                      config.fit === 'contain' ? 'object-contain' : 'object-cover'
                    } object-center`}
                  />
                ) : (
                  <FreezablePreviewImage
                    src={activeSrc}
                    width={1024}
                    height={573}
                    freeze={config.kind !== 'preset' && shouldPauseMotion}
                    referrerPolicy="no-referrer"
                    canvasTestId="bg-preview-frozen-canvas"
                    style={
                      config.blurPx > 0
                        ? {
                            filter: `blur(${Math.round(config.blurPx * 0.65)}px)`,
                            transform: 'scale(1.06)',
                          }
                        : undefined
                    }
                    className={`w-full h-full ${
                      config.fit === 'contain' ? 'object-contain' : 'object-cover'
                    } object-center`}
                  />
                )}
                <div
                  aria-hidden="true"
                  className="absolute inset-0"
                  style={{
                    backgroundColor: `rgb(var(--tf-bg-scrim-rgb) / ${dimAlpha.toFixed(2)})`,
                    backgroundImage: `radial-gradient(ellipse at 50% 42%, rgb(var(--tf-bg-scrim-rgb) / 0) 38%, rgb(var(--tf-bg-scrim-rgb) / ${vignetteAlpha.toFixed(2)}) 100%)`,
                  }}
                />
              </>
            ) : (
              <div className="w-full h-full flex items-end sm:items-center justify-end p-3 sm:pr-6">
                <span className="tf-text-sm text-[var(--tf-text-muted)] text-right">
                  {t.background.previewSolidLabel}
                </span>
              </div>
            )}

            {/* Miniature board lanes matching live group tint, card opacity, and frosted glass */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-3 sm:inset-x-4 top-3 bottom-3 flex items-start gap-2.5"
            >
              <div
                style={getTabGroupCssVars(previewTeal)}
                className="tf-lane w-28 sm:w-32 rounded-[var(--tf-radius-md)] border overflow-hidden"
              >
                <div className={`h-0.5 w-full ${previewTeal.topBar}`} />
                <div className="tf-lane-header px-2 py-1 border-b flex items-center justify-between gap-1.5">
                  <span className="h-1.5 w-11 sm:w-14 rounded-[var(--tf-radius-xs)] bg-[var(--tf-group-ink)]/85" />
                  <span className="h-2.5 w-4 rounded-[var(--tf-radius-xs)] bg-[var(--tf-group-ink)]/50" />
                </div>
                <div className="tf-lane-body p-1.5 space-y-1">
                  <div className="tf-lane-card rounded-[var(--tf-radius-xs)] border border-[var(--tf-lane-card-border,transparent)] px-1.5 py-1 flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-[var(--tf-radius-xs)] shrink-0 ${previewTeal.dot}`} />
                    <div className="flex-1 min-w-0 space-y-0.5">
                      <div className="h-1.5 w-4/5 rounded-[var(--tf-radius-xs)] bg-[var(--tf-text)]/80" />
                      <div className="h-1 w-3/5 rounded-[var(--tf-radius-xs)] bg-[var(--tf-text-muted)]/60" />
                    </div>
                  </div>
                  <div className="tf-lane-card rounded-[var(--tf-radius-xs)] border border-[var(--tf-lane-card-border,transparent)] px-1.5 py-1 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-[var(--tf-radius-xs)] shrink-0 bg-[var(--tf-text-muted)]/70" />
                    <div className="flex-1 min-w-0 space-y-0.5">
                      <div className="h-1.5 w-3/4 rounded-[var(--tf-radius-xs)] bg-[var(--tf-text)]/80" />
                      <div className="h-1 w-1/2 rounded-[var(--tf-radius-xs)] bg-[var(--tf-text-muted)]/60" />
                    </div>
                  </div>
                </div>
              </div>

              <div
                style={getTabGroupCssVars(previewCrimson)}
                className="tf-lane w-28 sm:w-32 rounded-[var(--tf-radius-md)] border overflow-hidden"
              >
                <div className={`h-0.5 w-full ${previewCrimson.topBar}`} />
                <div className="tf-lane-header px-2 py-1 border-b flex items-center justify-between gap-1.5">
                  <span className="h-1.5 w-12 sm:w-14 rounded-[var(--tf-radius-xs)] bg-[var(--tf-group-ink)]/85" />
                  <span className="h-2.5 w-4 rounded-[var(--tf-radius-xs)] bg-[var(--tf-group-ink)]/50" />
                </div>
                <div className="tf-lane-body p-1.5 space-y-1">
                  <div className="tf-lane-card rounded-[var(--tf-radius-xs)] border border-[var(--tf-lane-card-border,transparent)] px-1.5 py-1 flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-[var(--tf-radius-xs)] shrink-0 ${previewCrimson.dot}`} />
                    <div className="flex-1 min-w-0 space-y-0.5">
                      <div className="h-1.5 w-5/6 rounded-[var(--tf-radius-xs)] bg-[var(--tf-text)]/80" />
                      <div className="h-1 w-2/5 rounded-[var(--tf-radius-xs)] bg-[var(--tf-text-muted)]/60" />
                    </div>
                  </div>
                  <div className="hidden sm:flex tf-lane-card rounded-[var(--tf-radius-xs)] border border-[var(--tf-lane-card-border,transparent)] px-1.5 py-1 items-center gap-1.5">
                    <span className="w-2 h-2 rounded-[var(--tf-radius-xs)] shrink-0 bg-[var(--tf-text-muted)]/70" />
                    <div className="flex-1 min-w-0 space-y-0.5">
                      <div className="h-1.5 w-2/3 rounded-[var(--tf-radius-xs)] bg-[var(--tf-text)]/80" />
                      <div className="h-1 w-1/2 rounded-[var(--tf-radius-xs)] bg-[var(--tf-text-muted)]/60" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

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
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="bg-dim-slider"
                    className={`tf-text-sm font-medium ${
                      hasWallpaper
                        ? 'text-[var(--tf-text-secondary)]'
                        : 'text-[var(--tf-text-muted)]'
                    }`}
                  >
                    {t.background.dimLabel}
                  </label>
                  <span className="tf-text-sm tf-tabular font-medium text-[var(--tf-text)]">
                    {config.dimOpacity}%
                  </span>
                </div>
                <input
                  id="bg-dim-slider"
                  data-testid="bg-dim-slider"
                  type="range"
                  min={MIN_DIM_OPACITY}
                  max={MAX_DIM_OPACITY}
                  step={1}
                  disabled={!hasWallpaper}
                  value={config.dimOpacity}
                  onChange={(e) => setDimOpacity(Number(e.target.value))}
                  className="tf-range w-full disabled:opacity-50"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="bg-blur-slider"
                    className={`tf-text-sm font-medium ${
                      hasWallpaper
                        ? 'text-[var(--tf-text-secondary)]'
                        : 'text-[var(--tf-text-muted)]'
                    }`}
                  >
                    {t.background.blurLabel}
                  </label>
                  <span className="tf-text-sm tf-tabular font-medium text-[var(--tf-text)]">
                    {config.blurPx}px
                  </span>
                </div>
                <input
                  id="bg-blur-slider"
                  data-testid="bg-blur-slider"
                  type="range"
                  min={MIN_BLUR_PX}
                  max={MAX_BLUR_PX}
                  step={1}
                  disabled={!hasWallpaper}
                  value={config.blurPx}
                  onChange={(e) => setBlurPx(Number(e.target.value))}
                  className="tf-range w-full disabled:opacity-50"
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="bg-group-transparency-slider"
                    className={`tf-text-sm font-medium ${
                      hasWallpaper
                        ? 'text-[var(--tf-text-secondary)]'
                        : 'text-[var(--tf-text-muted)]'
                    }`}
                  >
                    {t.background.groupTransparencyLabel}
                  </label>
                  <span className="tf-text-sm tf-tabular font-medium text-[var(--tf-text)]">
                    {config.groupTransparency}%
                  </span>
                </div>
                <input
                  id="bg-group-transparency-slider"
                  data-testid="bg-group-transparency-slider"
                  type="range"
                  min={MIN_GROUP_TRANSPARENCY}
                  max={MAX_GROUP_TRANSPARENCY}
                  step={1}
                  disabled={!hasWallpaper}
                  value={config.groupTransparency}
                  onChange={(e) => setGroupTransparency(Number(e.target.value))}
                  className="tf-range w-full disabled:opacity-50"
                />
              </div>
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
                  const isActive = config.fit === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      data-testid={`bg-fit-${option.value}`}
                      disabled={!hasWallpaper}
                      aria-pressed={isActive}
                      onClick={() => setFit(option.value)}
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
                aria-checked={motionPaused}
                aria-labelledby="bg-pause-motion-label"
                aria-describedby="bg-pause-motion-desc"
                onClick={toggleMotionPaused}
                className="inline-flex items-center gap-2.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-2.5 py-1.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press shrink-0"
              >
                <span className="tf-text-sm font-medium text-[var(--tf-text)]">
                  {motionPaused
                    ? t.background.pauseMotionPausedState
                    : t.background.pauseMotionPlayingState}
                </span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex items-center w-10 h-5 rounded-full p-0.5 transition-colors duration-150 ui-ease shrink-0 ${
                    motionPaused
                      ? 'bg-[var(--tf-accent)]'
                      : 'bg-[var(--tf-border-control)]'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full bg-[var(--tf-accent-fg)] transition-transform duration-150 ease-out ui-ease ${
                      motionPaused ? 'translate-x-5' : 'translate-x-0'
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
                  config.kind === 'preset' && config.presetId === preset.id;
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
                      selectPreset(preset.id);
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
                aria-pressed={config.kind === 'none'}
                onClick={() => {
                  cancelPendingUrlCheck();
                  setFeedbackError(null);
                  setNone();
                }}
                className={`group relative flex flex-col rounded-[var(--tf-radius-md)] border overflow-hidden text-left transition-colors duration-150 tf-press bg-[var(--tf-card)] ${
                  config.kind === 'none'
                    ? 'border-[var(--tf-accent)] ring-1 ring-[var(--tf-accent)]'
                    : 'border-[var(--tf-border-control)] hover:border-[var(--tf-border-strong)]'
                }`}
              >
                <div className="relative w-full aspect-video bg-[var(--tf-canvas)] flex items-center justify-center border-b border-[var(--tf-border)]">
                  <span
                    aria-hidden="true"
                    className="w-7 h-7 rounded-full border border-[var(--tf-border-strong)] bg-[var(--tf-surface)]"
                  />
                  {config.kind === 'none' && (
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
                    config.kind === 'none'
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

              {uploadedObjectUrl && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-[var(--tf-radius-md)] border border-[var(--tf-border)] bg-[var(--tf-surface)]">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    {uploadedMediaType === 'video' ? (
                      <video
                        key={uploadedObjectUrl}
                        ref={uploadThumbVideoRef}
                        src={uploadedObjectUrl}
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
                        src={uploadedObjectUrl}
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
                        {uploadedFileName || t.background.uploadedLabel}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {config.kind !== 'custom-upload' && (
                      <button
                        type="button"
                        onClick={() => {
                          cancelPendingUrlCheck();
                          setFeedbackError(null);
                          activateSavedUpload();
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
                        void removeCustomUpload();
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
            disabled={isAtDefault}
            onClick={() => {
              cancelPendingUrlCheck();
              setFeedbackError(null);
              setUrlInput('');
              void resetToDefault();
            }}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3 py-1.5 rounded-[var(--tf-radius-md)] tf-text-sm font-medium border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] enabled:hover:text-[var(--tf-text)] enabled:hover:bg-[var(--tf-card-hover)] enabled:hover:border-[var(--tf-border-strong)] transition-colors tf-press disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t.background.resetBtn}</span>
          </button>

          <button
            type="button"
            data-testid="bg-done-btn"
            onClick={handleClose}
            className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-5 py-1.5 rounded-[var(--tf-radius-md)] tf-text-sm font-semibold bg-[var(--tf-text)] text-[var(--tf-canvas)] hover:opacity-90 transition-opacity tf-press"
          >
            {t.background.doneBtn}
          </button>
        </div>
      </div>
    </div>
  );
}
