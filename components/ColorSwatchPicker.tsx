'use client';

import { useCallback, useMemo, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Check } from 'lucide-react';
import { TAB_GROUP_COLORS, TabGroupColor } from '@/lib/types';
import { getTabGroupStyles } from '@/components/kanban/tab-group-styles';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';

const GRID_COLUMNS = 6;

export interface ColorSwatchPickerProps {
  selectedColor: TabGroupColor;
  onSelect: (color: TabGroupColor) => void;
  getColorLabel: (color: TabGroupColor) => string;
  groupAriaLabel: string;
  surfaceBgVar?: string;
  headerLabel?: string;
  columnsClass?: string;
  className?: string;
}

export function ColorSwatchPicker({
  selectedColor,
  onSelect,
  getColorLabel,
  groupAriaLabel,
  surfaceBgVar = 'var(--tf-elevated)',
  headerLabel,
  columnsClass = 'grid-cols-6 gap-1 md:gap-1.5 touch:gap-1 justify-items-center',
  className = '',
}: ColorSwatchPickerProps) {
  const mode = useThemeStore((s) => s.mode);
  const setColorAria = useLanguageStore((s) => s.t.board.setColorAria);
  const groupStyles = useMemo(() => getTabGroupStyles(mode), [mode]);
  const [previewColor, setPreviewColor] = useState<TabGroupColor | null>(null);

  const activeColor = previewColor ?? selectedColor;
  const activeStyle = groupStyles[activeColor] ?? groupStyles.blue;
  const activeColorName = getColorLabel(activeColor);

  const handleGridKeyDown = useCallback((e: KeyboardEvent<HTMLDivElement>) => {
    const key = e.key;
    if (
      key !== 'ArrowRight' &&
      key !== 'ArrowLeft' &&
      key !== 'ArrowDown' &&
      key !== 'ArrowUp' &&
      key !== 'Home' &&
      key !== 'End'
    ) {
      return;
    }
    const buttons = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-swatch-color]')
    );
    if (buttons.length === 0) return;
    const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (currentIndex === -1) return;

    e.preventDefault();
    let nextIndex = currentIndex;
    if (key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % buttons.length;
    } else if (key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + buttons.length) % buttons.length;
    } else if (key === 'ArrowDown') {
      nextIndex = (currentIndex + GRID_COLUMNS) % buttons.length;
    } else if (key === 'ArrowUp') {
      nextIndex = (currentIndex - GRID_COLUMNS + buttons.length) % buttons.length;
    } else if (key === 'Home') {
      nextIndex = 0;
    } else if (key === 'End') {
      nextIndex = buttons.length - 1;
    }
    buttons[nextIndex]?.focus();
  }, []);

  return (
    <div className={className}>
      {headerLabel && (
        <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-[var(--tf-border)]">
          <span className="inline-flex items-center gap-2 min-w-0">
            <span
              aria-hidden="true"
              style={
                {
                  '--tf-swatch-color': activeStyle.hex,
                  '--tf-swatch-offset': surfaceBgVar,
                } as CSSProperties
              }
              className={`tf-color-swatch-dot w-3.5 h-3.5 rounded-full shrink-0 ${activeStyle.dot}`}
            />
            <span className="tf-text-sm font-semibold text-[var(--tf-text)] truncate">
              {activeColorName}
            </span>
          </span>
          <span className="tf-card-meta font-medium text-[var(--tf-text-muted)] shrink-0">
            {headerLabel}
          </span>
        </div>
      )}

      <div
        role="group"
        aria-label={groupAriaLabel}
        onKeyDown={handleGridKeyDown}
        onMouseLeave={headerLabel ? () => setPreviewColor(null) : undefined}
        className={`grid ${columnsClass}`}
      >
        {TAB_GROUP_COLORS.map((cKey) => {
          const isSelected = selectedColor === cKey;
          const colorName = getColorLabel(cKey);
          const entry = groupStyles[cKey];
          return (
            <button
              key={cKey}
              type="button"
              data-swatch-color={cKey}
              title={colorName}
              aria-label={setColorAria(colorName)}
              aria-pressed={isSelected}
              onMouseEnter={
                headerLabel ? () => setPreviewColor(cKey) : undefined
              }
              onFocus={headerLabel ? () => setPreviewColor(cKey) : undefined}
              onBlur={
                headerLabel
                  ? () => setPreviewColor((prev) => (prev === cKey ? null : prev))
                  : undefined
              }
              onClick={(e) => {
                e.stopPropagation();
                onSelect(cKey);
              }}
              className="tf-color-swatch-btn w-11 h-11 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 rounded-full inline-flex items-center justify-center transition-colors duration-150 tf-press"
            >
              <span
                aria-hidden="true"
                data-selected={isSelected ? 'true' : undefined}
                style={
                  {
                    '--tf-swatch-color': entry.hex,
                    '--tf-swatch-offset': surfaceBgVar,
                  } as CSSProperties
                }
                className={`tf-color-swatch-dot w-6 h-6 md:w-5 md:h-5 touch:w-6 touch:h-6 rounded-full inline-flex items-center justify-center ${entry.dot}`}
              >
                {isSelected && (
                  <Check
                    aria-hidden="true"
                    strokeWidth={2.75}
                    style={{ color: entry.checkInk }}
                    className="w-3.5 h-3.5 md:w-3 md:h-3 touch:w-3.5 touch:h-3.5"
                  />
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
