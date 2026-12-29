'use client';

import React, { useMemo, useState } from 'react';
import { Globe } from 'lucide-react';
import { getFaviconCandidates } from '@/lib/tab-ui-helpers';

export interface LinkFaviconProps {
  favicon?: string | null;
  domain: string;
  url: string;
  size?: number;
  className?: string;
  globeClassName?: string;
}

export const LinkFavicon = React.memo(function LinkFavicon({
  favicon,
  domain,
  url,
  size = 14,
  className = 'w-3.5 h-3.5 rounded-[var(--tf-radius-xs)] object-contain',
  globeClassName = 'w-3.5 h-3.5 text-[var(--tf-text-muted)]',
}: LinkFaviconProps) {
  const candidates = useMemo(
    () => getFaviconCandidates(favicon, domain, url),
    [favicon, domain, url]
  );
  const candidateKey = `${favicon ?? ''}\0${domain}\0${url}`;
  const [stageState, setStageState] = useState<{ key: string; stage: number }>({
    key: candidateKey,
    stage: 0,
  });

  const stage = stageState.key === candidateKey ? stageState.stage : 0;
  const activeUrl = candidates[stage] ?? '';

  if (!activeUrl) {
    return <Globe className={globeClassName} aria-hidden="true" />;
  }

  return (
    <img
      src={activeUrl}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      draggable={false}
      referrerPolicy="no-referrer"
      onError={() => {
        setStageState((prev) => {
          const current = prev.key === candidateKey ? prev.stage : 0;
          const next = current < candidates.length ? current + 1 : current;
          return { key: candidateKey, stage: next };
        });
      }}
      className={className}
    />
  );
});
