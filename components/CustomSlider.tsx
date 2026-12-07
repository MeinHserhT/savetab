'use client';

import React, { useCallback, useEffect, useId, useRef } from 'react';

export type CustomSliderVariant = 'default' | 'dim' | 'blur' | 'transparency';

export interface CustomSliderProps {
  id: string;
  testId?: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  largeStep?: number;
  defaultValue?: number;
  disabled?: boolean;
  formatValue?: (value: number) => string;
  icon?: React.ReactNode;
  variant?: CustomSliderVariant;
  className?: string;
  onChange: (value: number) => void;
  onScrubStart?: () => void;
  onScrubEnd?: (finalValue: number) => void;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function snapToStep(raw: number, min: number, max: number, step: number): number {
  if (!Number.isFinite(raw)) return min;
  const safeStep = step > 0 ? step : 1;
  const snapped = min + Math.round((raw - min) / safeStep) * safeStep;
  // Guard against IEEE-754 decimals when step is fractional.
  const precision = Math.max(0, (String(safeStep).split('.')[1] ?? '').length);
  const rounded =
    precision > 0 ? Number(snapped.toFixed(precision)) : Math.round(snapped);
  return clamp(rounded, min, max);
}

function toRatio(value: number, min: number, max: number): number {
  if (max <= min) return 0;
  return clamp((value - min) / (max - min), 0, 1);
}

export const CustomSlider = React.memo(function CustomSlider({
  id,
  testId,
  label,
  value,
  min,
  max,
  step = 1,
  largeStep,
  defaultValue,
  disabled = false,
  formatValue,
  icon,
  variant = 'default',
  className,
  onChange,
  onScrubStart,
  onScrubEnd,
}: CustomSliderProps) {
  const generatedLabelId = useId();
  const labelId = `${id}-label-${generatedLabelId}`;

  const rootRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const valueDisplayRef = useRef<HTMLSpanElement>(null);

  const isDraggingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const cachedRailRectRef = useRef<DOMRect | null>(null);
  const currentValueRef = useRef(value);
  const pendingValueRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);

  const onChangeRef = useRef(onChange);
  const onScrubStartRef = useRef(onScrubStart);
  const onScrubEndRef = useRef(onScrubEnd);
  const formatValueRef = useRef(formatValue);

  useEffect(() => {
    onChangeRef.current = onChange;
    onScrubStartRef.current = onScrubStart;
    onScrubEndRef.current = onScrubEnd;
    formatValueRef.current = formatValue;
  }, [onChange, onScrubStart, onScrubEnd, formatValue]);

  const formatDisplay = useCallback((v: number): string => {
    return formatValueRef.current ? formatValueRef.current(v) : String(v);
  }, []);

  const applyVisualValue = useCallback(
    (nextVal: number) => {
      const clamped = snapToStep(nextVal, min, max, step);
      const ratio = toRatio(clamped, min, max);
      currentValueRef.current = clamped;

      if (rootRef.current) {
        rootRef.current.style.setProperty('--tf-slider-pct', String(ratio));
      }
      if (valueDisplayRef.current) {
        valueDisplayRef.current.textContent = formatDisplay(clamped);
      }
      if (sliderRef.current) {
        sliderRef.current.setAttribute('aria-valuenow', String(clamped));
        sliderRef.current.setAttribute('aria-valuetext', formatDisplay(clamped));
      }
    },
    [min, max, step, formatDisplay]
  );

  // Sync external prop changes (e.g. Reset to default or store hydration) when not scrubbing.
  useEffect(() => {
    if (!isDraggingRef.current) {
      applyVisualValue(value);
    }
  }, [value, applyVisualValue]);

  const flushPendingFrame = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (pendingValueRef.current !== null) {
      const queued = pendingValueRef.current;
      pendingValueRef.current = null;
      onChangeRef.current(queued);
    }
  }, []);

  const scheduleChange = useCallback((nextVal: number) => {
    pendingValueRef.current = nextVal;
    if (rafIdRef.current !== null) return;
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = null;
      const latest = pendingValueRef.current;
      pendingValueRef.current = null;
      if (latest !== null) {
        onChangeRef.current(latest);
      }
    });
  }, []);

  const finishScrub = useCallback(() => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    activePointerIdRef.current = null;
    cachedRailRectRef.current = null;
    if (rootRef.current) {
      rootRef.current.setAttribute('data-scrubbing', 'false');
    }
    flushPendingFrame();
    onScrubEndRef.current?.(currentValueRef.current);
  }, [flushPendingFrame]);

  useEffect(() => {
    if (disabled && isDraggingRef.current) {
      finishScrub();
    }
  }, [disabled, finishScrub]);

  // Ensure scrubbing flag and pending rAF are always cleaned up if unmounted mid-drag.
  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (isDraggingRef.current) {
        isDraggingRef.current = false;
        activePointerIdRef.current = null;
        cachedRailRectRef.current = null;
        onScrubEndRef.current?.(currentValueRef.current);
      }
    };
  }, []);

  const valueFromClientX = useCallback(
    (clientX: number): number => {
      const rect =
        cachedRailRectRef.current ?? railRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return currentValueRef.current;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      const raw = min + ratio * (max - min);
      return snapToStep(raw, min, max, step);
    },
    [min, max, step]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    e.preventDefault();
    sliderRef.current?.focus({ preventScroll: true });

    const rect = railRef.current?.getBoundingClientRect() ?? null;
    cachedRailRectRef.current = rect;
    isDraggingRef.current = true;
    activePointerIdRef.current = e.pointerId;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without an active pointer.
    }

    if (rootRef.current) {
      rootRef.current.setAttribute('data-scrubbing', 'true');
    }

    onScrubStartRef.current?.();

    const nextVal = valueFromClientX(e.clientX);
    const changed = nextVal !== currentValueRef.current;
    applyVisualValue(nextVal);
    if (changed) {
      scheduleChange(nextVal);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    if (
      activePointerIdRef.current !== null &&
      e.pointerId !== activePointerIdRef.current
    ) {
      return;
    }

    const nextVal = valueFromClientX(e.clientX);
    if (nextVal === currentValueRef.current) return;

    applyVisualValue(nextVal);
    scheduleChange(nextVal);
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    if (
      activePointerIdRef.current !== null &&
      e.pointerId !== activePointerIdRef.current
    ) {
      return;
    }

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore if capture was already released.
    }

    finishScrub();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;

    const effectiveLargeStep =
      largeStep ?? Math.max(step * 5, Math.round((max - min) / 10));
    let nextVal: number | null = null;

    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        nextVal = snapToStep(currentValueRef.current + step, min, max, step);
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        nextVal = snapToStep(currentValueRef.current - step, min, max, step);
        break;
      case 'PageUp':
        nextVal = snapToStep(
          currentValueRef.current + effectiveLargeStep,
          min,
          max,
          step
        );
        break;
      case 'PageDown':
        nextVal = snapToStep(
          currentValueRef.current - effectiveLargeStep,
          min,
          max,
          step
        );
        break;
      case 'Home':
        nextVal = min;
        break;
      case 'End':
        nextVal = max;
        break;
      default:
        return;
    }

    e.preventDefault();
    if (nextVal === currentValueRef.current) return;

    applyVisualValue(nextVal);
    onChangeRef.current(nextVal);
    onScrubEndRef.current?.(nextVal);
  };

  const handleDoubleClick = () => {
    if (disabled || defaultValue === undefined) return;
    const target = snapToStep(defaultValue, min, max, step);
    if (target === currentValueRef.current) return;
    applyVisualValue(target);
    onChangeRef.current(target);
    onScrubEndRef.current?.(target);
  };

  const clampedInitial = snapToStep(value, min, max, step);
  const initialRatio = toRatio(clampedInitial, min, max);
  const initialText = formatValue ? formatValue(clampedInitial) : String(clampedInitial);

  const showDefaultDetent =
    defaultValue !== undefined && defaultValue > min && defaultValue < max;
  const defaultRatio = showDefaultDetent ? toRatio(defaultValue, min, max) : 0;

  return (
    <div
      ref={rootRef}
      data-scrubbing="false"
      data-disabled={disabled ? 'true' : 'false'}
      style={
        {
          '--tf-slider-pct': String(initialRatio),
        } as React.CSSProperties
      }
      className={`tf-slider-field space-y-1.5 ${className ?? ''}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          id={labelId}
          onClick={() => {
            if (!disabled) sliderRef.current?.focus();
          }}
          className={`tf-slider-label inline-flex items-center gap-1.5 tf-text-sm font-medium select-none transition-colors duration-150 ${
            disabled
              ? 'text-[var(--tf-text-muted)] cursor-not-allowed'
              : 'text-[var(--tf-text-secondary)] cursor-pointer hover:text-[var(--tf-text)]'
          }`}
        >
          {icon && (
            <span
              aria-hidden="true"
              className="tf-slider-icon inline-flex items-center justify-center shrink-0 text-[var(--tf-text-muted)] transition-colors duration-150"
            >
              {icon}
            </span>
          )}
          <span>{label}</span>
        </span>
        <span
          ref={valueDisplayRef}
          className="tf-slider-value tf-text-sm tf-tabular font-semibold px-1.5 py-0.5 -mr-1.5 rounded-[var(--tf-radius-sm)] border border-transparent text-[var(--tf-text)] transition-colors duration-150 select-none"
        >
          {initialText}
        </span>
      </div>

      <div
        ref={sliderRef}
        id={id}
        data-testid={testId}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-labelledby={labelId}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={clampedInitial}
        aria-valuetext={initialText}
        aria-orientation="horizontal"
        aria-disabled={disabled || undefined}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
        onLostPointerCapture={finishScrub}
        onKeyDown={handleKeyDown}
        onDoubleClick={handleDoubleClick}
        className="tf-slider-control"
      >
        <div
          className="tf-slider-track"
          data-variant={variant}
          aria-hidden="true"
        >
          <div className="tf-slider-fill" />
        </div>

        {showDefaultDetent && (
          <span
            aria-hidden="true"
            className="tf-slider-default-mark"
            style={
              {
                '--tf-slider-default-pct': String(defaultRatio),
              } as React.CSSProperties
            }
          />
        )}

        <div ref={railRef} className="tf-slider-rail" aria-hidden="true">
          <div className="tf-slider-thumb-carrier">
            <span className="tf-slider-thumb" />
          </div>
        </div>
      </div>
    </div>
  );
});
