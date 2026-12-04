'use client';

import React, { useEffect } from 'react';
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

  useEffect(() => {
    void initBackground();
  }, [initBackground]);

  const activeSrc = resolveActiveBackgroundSrc(config, uploadedObjectUrl);
  const showImage = Boolean(activeSrc) && !imageLoadError;

  if (!showImage || !activeSrc) {
    return null;
  }

  const dimAlpha = config.dimOpacity / 100;
  const vignetteAlpha = Math.min(0.42, dimAlpha * 0.55 + 0.1);
  const fitClass = config.fit === 'contain' ? 'object-contain' : 'object-cover';
  const imgStyle: React.CSSProperties =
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
      data-bg-preset={config.kind === 'preset' ? config.presetId : undefined}
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden select-none bg-[var(--tf-canvas)]"
    >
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
        style={imgStyle}
        className={`tf-workspace-bg-img w-full h-full ${fitClass} object-center transition-[opacity,filter,transform] duration-200 ease-out`}
      />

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
