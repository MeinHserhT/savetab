'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  resolveActiveBackgroundSrc,
  useBackgroundStore,
} from '@/store/useBackgroundStore';

const MAX_FROZEN_CANVAS_EDGE = 2560;

export function WorkspaceBackgroundLayer() {
  const kind = useBackgroundStore((s) => s.config.kind);
  const presetId = useBackgroundStore((s) => s.config.presetId);
  const customUrl = useBackgroundStore((s) => s.config.customUrl);
  const mediaType = useBackgroundStore((s) => s.config.mediaType);
  const dimOpacity = useBackgroundStore((s) => s.config.dimOpacity);
  const blurPx = useBackgroundStore((s) => s.config.blurPx);
  const fit = useBackgroundStore((s) => s.config.fit);
  const motionPaused = useBackgroundStore((s) => s.motionPaused);
  const uploadedObjectUrl = useBackgroundStore((s) => s.uploadedObjectUrl);
  const imageLoadError = useBackgroundStore((s) => s.imageLoadError);
  const initBackground = useBackgroundStore((s) => s.initBackground);
  const setImageLoadError = useBackgroundStore((s) => s.setImageLoadError);

  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [frozenSrc, setFrozenSrc] = useState<string | null>(null);
  const [freezeFailedSrc, setFreezeFailedSrc] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    void initBackground();
  }, [initBackground]);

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

  const activeSrc = resolveActiveBackgroundSrc(
    { kind, presetId, customUrl },
    uploadedObjectUrl
  );
  const showMedia = Boolean(activeSrc) && !imageLoadError;
  const isVideo = showMedia && mediaType === 'video';
  const shouldPauseMotion = motionPaused || prefersReducedMotion;
  const canBeAnimatedImage = showMedia && !isVideo && kind !== 'preset';
  const shouldFreezeImage = canBeAnimatedImage && shouldPauseMotion;

  const drawFirstFrameToCanvas = useCallback(
    (img: HTMLImageElement, src: string) => {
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
          MAX_FROZEN_CANVAS_EDGE / Math.max(img.naturalWidth, img.naturalHeight)
        );
        const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
        const targetH = Math.max(1, Math.round(img.naturalHeight * scale));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setFreezeFailedSrc(src);
          return;
        }
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);
        setFreezeFailedSrc((prev) => (prev === src ? null : prev));
        setFrozenSrc(src);
      } catch {
        setFrozenSrc((prev) => (prev === src ? null : prev));
        setFreezeFailedSrc(src);
      }
    },
    []
  );

  useEffect(() => {
    if (!isVideo) return;
    const video = videoRef.current;
    if (!video) return;

    const reduceMotionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    const syncPlayback = () => {
      video.muted = true;
      if (
        document.hidden ||
        motionPaused ||
        prefersReducedMotion ||
        reduceMotionQuery?.matches
      ) {
        video.pause();
      } else {
        void video.play().catch(() => {});
      }
    };

    syncPlayback();
    document.addEventListener('visibilitychange', syncPlayback);
    reduceMotionQuery?.addEventListener?.('change', syncPlayback);
    return () => {
      document.removeEventListener('visibilitychange', syncPlayback);
      reduceMotionQuery?.removeEventListener?.('change', syncPlayback);
    };
  }, [isVideo, activeSrc, motionPaused, prefersReducedMotion]);

  useEffect(() => {
    if (!shouldFreezeImage || !activeSrc) {
      setFrozenSrc(null);
      setFreezeFailedSrc(null);
      return;
    }
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      drawFirstFrameToCanvas(img, activeSrc);
    } else {
      setFrozenSrc((prev) => (prev === activeSrc ? prev : null));
    }
  }, [shouldFreezeImage, activeSrc, drawFirstFrameToCanvas]);

  if (!showMedia || !activeSrc) {
    return null;
  }

  const dimAlpha = dimOpacity / 100;
  const vignetteAlpha = Math.min(0.42, dimAlpha * 0.55 + 0.1);
  const fitClass = fit === 'contain' ? 'object-contain' : 'object-cover';
  const mediaStyle: React.CSSProperties =
    blurPx > 0
      ? {
          filter: `blur(${blurPx}px)`,
          transform: 'scale(1.06)',
        }
      : {};
  const showFrozenCanvas = shouldFreezeImage && frozenSrc === activeSrc;
  const hideImgWhileFreezing =
    shouldFreezeImage && freezeFailedSrc !== activeSrc;

  return (
    <div
      aria-hidden="true"
      data-testid="workspace-background-layer"
      data-bg-kind={kind}
      data-bg-media={mediaType}
      data-bg-preset={kind === 'preset' ? presetId : undefined}
      data-motion-paused={shouldPauseMotion ? 'true' : 'false'}
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden select-none bg-[var(--tf-canvas)]"
    >
      {isVideo ? (
        <video
          key={activeSrc}
          ref={videoRef}
          src={activeSrc}
          width={1024}
          height={573}
          autoPlay={!shouldPauseMotion}
          loop
          muted
          playsInline
          disablePictureInPicture
          disableRemotePlayback
          preload="auto"
          tabIndex={-1}
          onLoadedData={(e) => {
            setImageLoadError(false);
            if (shouldPauseMotion || document.hidden) {
              e.currentTarget.pause();
            }
          }}
          onPlay={(e) => {
            if (shouldPauseMotion || document.hidden) {
              e.currentTarget.pause();
            }
          }}
          onError={() => setImageLoadError(true)}
          style={mediaStyle}
          className={`tf-workspace-bg-img w-full h-full ${fitClass} object-center transition-[opacity,transform] duration-200 ease-out`}
        />
      ) : (
        <>
          {shouldFreezeImage && (
            <canvas
              ref={canvasRef}
              aria-hidden="true"
              data-testid="workspace-bg-frozen-canvas"
              style={mediaStyle}
              className={`tf-workspace-bg-img w-full h-full ${fitClass} object-center transition-[opacity,transform] duration-200 ease-out ${
                showFrozenCanvas ? '' : 'hidden'
              }`}
            />
          )}
          <img
            key={activeSrc}
            ref={imgRef}
            src={activeSrc}
            alt=""
            width={1024}
            height={573}
            decoding="async"
            fetchPriority={kind === 'preset' ? 'high' : 'auto'}
            referrerPolicy="no-referrer"
            onLoad={(e) => {
              setImageLoadError(false);
              if (shouldFreezeImage) {
                drawFirstFrameToCanvas(e.currentTarget, activeSrc);
              }
            }}
            onError={() => setImageLoadError(true)}
            style={mediaStyle}
            className={`tf-workspace-bg-img w-full h-full ${fitClass} object-center transition-[opacity,transform] duration-200 ease-out ${
              showFrozenCanvas
                ? 'hidden'
                : hideImgWhileFreezing
                ? 'opacity-0'
                : ''
            }`}
          />
        </>
      )}

      {/* Theme-calibrated atmospheric scrim keeps lanes and overlays legible in both dark and light modes. */}
      <div
        data-bg-scrim="true"
        className="absolute inset-0 transition-opacity duration-200 ease-out"
        style={{
          backgroundColor: `rgb(var(--tf-bg-scrim-rgb) / ${dimAlpha.toFixed(2)})`,
          backgroundImage: `radial-gradient(ellipse at 50% 42%, rgb(var(--tf-bg-scrim-rgb) / 0) 38%, rgb(var(--tf-bg-scrim-rgb) / ${vignetteAlpha.toFixed(2)}) 100%)`,
        }}
      />
    </div>
  );
}
