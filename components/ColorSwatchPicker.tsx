'use client';

import { useMemo } from 'react';
import { TAB_GROUP_COLORS, TabGroupColor } from '@/lib/types';
import { getTabGroupStyles } from '@/components/kanban/tab-group-styles';
import { useThemeStore } from '@/store/useThemeStore';
import { useLanguageStore } from '@/store/useLanguageStore';

export interface ColorSwatchPickerProps {
  selectedColor: TabGroupColor;
  onSelect: (color: TabGroupColor) => void;
  getColorLabel: (color: TabGroupColor) => string;
  groupAriaLabel: string;
  ringOffsetClass?: string;
  columnsClass?: string;
  buttonTestIdPrefix?: string;
  disabled?: boolean;
  className?: string;
}

export function ColorSwatchPicker({
  selectedColor,
  onSelect,
  getColorLabel,
  groupAriaLabel,
  ringOffsetClass = 'ring-offset-[var(--tf-elevated)]',
  columnsClass = 'grid-cols-6 gap-0.5 md:gap-1 touch:gap-0.5',
  buttonTestIdPrefix,
  disabled = false,
  className = '',
}: ColorSwatchPickerProps) {
  const mode = useThemeStore((s) => s.mode);
  const setColorAria = useLanguageStore((s) => s.t.board.setColorAria);
  const groupStyles = useMemo(() => getTabGroupStyles(mode), [mode]);

  return (
    <div
      role="group"
      aria-label={groupAriaLabel}
      className={`grid ${columnsClass}${className ? ` ${className}` : ''}`}
    >
      {TAB_GROUP_COLORS.map((cKey) => {
        const isSelected = selectedColor === cKey;
        const colorName = getColorLabel(cKey);
        return (
          <button
            key={cKey}
            type="button"
            disabled={disabled}
            title={colorName}
            aria-label={setColorAria(colorName)}
            aria-pressed={isSelected}
            data-testid={
              buttonTestIdPrefix ? `${buttonTestIdPrefix}-${cKey}` : undefined
            }
            onClick={(e) => {
              e.stopPropagation();
              onSelect(cKey);
            }}
            className="group w-11 h-11 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-sm)] md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 rounded-full inline-flex items-center justify-center hover:bg-[var(--tf-card-hover)] transition-colors tf-press disabled:opacity-50 disabled:pointer-events-none"
          >
            <span
              aria-hidden="true"
              className={`w-5 h-5 md:w-4 md:h-4 touch:w-5 touch:h-5 rounded-full ${groupStyles[cKey].dot} transition-[transform,opacity] duration-150 ease-out ${
                isSelected
                  ? `ring-2 ring-[var(--tf-text)] ring-offset-2 ${ringOffsetClass} scale-110`
                  : 'ring-1 ring-inset ring-[var(--tf-border)] opacity-80 group-hover:opacity-100'
              }`}
            />
          </button>
        );
      })}
    </div>
  );
}
