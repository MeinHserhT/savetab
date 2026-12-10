'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildBackgroundScrimStyle,
  drawImageFirstFrameToCanvas,
} from '@/lib/background-presets';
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
  // Render default preset in SSR HTML for instant LCP discovery; html[data-bg-pending="true"] hides it pre-paint for custom backgrounds.
  const showMedia = Boolean(activeSrc) && !imageLoadError;
  const isVideo = showMedia && mediaType === 'video';
  const shouldPauseMotion = motionPaused || prefersReducedMotion;
  const canBeAnimatedImage = showMedia && !isVideo && kind !== 'preset';
  const shouldFreezeImage = canBeAnimatedImage && shouldPauseMotion;

  const drawFirstFrameToCanvas = useCallback(
    (img: HTMLImageElement, src: string) => {
      const result = drawImageFirstFrameToCanvas(
        img,
        canvasRef.current,
        MAX_FROZEN_CANVAS_EDGE
      );
      if (result === 'not-ready') return;
      if (result === 'drawn') {
        setFreezeFailedSrc((prev) => (prev === src ? null : prev));
        setFrozenSrc(src);
      } else {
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

    const syncPlayback = () => {
      video.muted = true;
      if (document.hidden || shouldPauseMotion) {
        video.pause();
      } else {
        void video.play().catch(() => {});
      }
    };

    syncPlayback();
    document.addEventListener('visibilitychange', syncPlayback);
    return () => {
      document.removeEventListener('visibilitychange', syncPlayback);
    };
  }, [isVideo, activeSrc, shouldPauseMotion]);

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
        style={buildBackgroundScrimStyle(dimOpacity)}
      />
    </div>
  );
}
