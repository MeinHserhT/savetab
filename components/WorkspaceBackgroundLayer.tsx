'use client';

import React, { useEffect, useRef } from 'react';
import {
  resolveActiveBackgroundSrc,
  useBackgroundStore,
} from '@/store/useBackgroundStore';

export function WorkspaceBackgroundLayer() {
  const config = useBackgroundStore((s) => s.config);
  const uploadedObjectUrl = useBackgroundStore((s) => s.uploadedObjectUrl);
  const imageLoadError = useBackgroundStore((s) => s.imageLoadError);
  const initBackground = useBackgroundStore((s) => s.initBackground);
  const setImageLoadError = useBackgroundStore((s) => s.setImageLoadError);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    void initBackground();
  }, [initBackground]);

  const activeSrc = resolveActiveBackgroundSrc(config, uploadedObjectUrl);
  const showMedia = Boolean(activeSrc) && !imageLoadError;
  const isVideo = showMedia && config.mediaType === 'video';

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
      if (document.hidden || reduceMotionQuery?.matches) {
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
  }, [isVideo, activeSrc]);

  if (!showMedia || !activeSrc) {
    return null;
  }

  const dimAlpha = config.dimOpacity / 100;
  const vignetteAlpha = Math.min(0.42, dimAlpha * 0.55 + 0.1);
  const fitClass = config.fit === 'contain' ? 'object-contain' : 'object-cover';
  const mediaStyle: React.CSSProperties =
    config.blurPx > 0
      ? {
          filter: `blur(${config.blurPx}px)`,
          transform: 'scale(1.06)',
        }
      : {};

  return (
    <div
      aria-hidden="true"
      data-testid="workspace-background-layer"
      data-bg-kind={config.kind}
      data-bg-media={config.mediaType}
      data-bg-preset={config.kind === 'preset' ? config.presetId : undefined}
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden select-none bg-[var(--tf-canvas)]"
    >
      {isVideo ? (
        <video
          key={activeSrc}
          ref={videoRef}
          src={activeSrc}
          width={1376}
          height={768}
          autoPlay
          loop
          muted
          playsInline
          disablePictureInPicture
          disableRemotePlayback
          preload="auto"
          tabIndex={-1}
          onLoadedData={() => setImageLoadError(false)}
          onError={() => setImageLoadError(true)}
          style={mediaStyle}
          className={`tf-workspace-bg-img w-full h-full ${fitClass} object-center transition-[opacity,filter,transform] duration-200 ease-out`}
        />
      ) : (
        <img
          key={activeSrc}
          src={activeSrc}
          alt=""
          width={1376}
          height={768}
          decoding="async"
          fetchPriority={config.kind === 'preset' ? 'high' : 'auto'}
          referrerPolicy="no-referrer"
          onLoad={() => setImageLoadError(false)}
          onError={() => setImageLoadError(true)}
          style={mediaStyle}
          className={`tf-workspace-bg-img w-full h-full ${fitClass} object-center transition-[opacity,filter,transform] duration-200 ease-out`}
        />
      )}

      {/* Theme-calibrated atmospheric scrim keeps lanes and overlays legible in both dark and light modes. */}
      <div
        className="absolute inset-0 transition-opacity duration-200 ease-out"
        style={{
          backgroundColor: `rgb(var(--tf-bg-scrim-rgb) / ${dimAlpha.toFixed(2)})`,
          backgroundImage: `radial-gradient(ellipse at 50% 42%, rgb(var(--tf-bg-scrim-rgb) / 0) 38%, rgb(var(--tf-bg-scrim-rgb) / ${vignetteAlpha.toFixed(2)}) 100%)`,
        }}
      />
    </div>
  );
}
