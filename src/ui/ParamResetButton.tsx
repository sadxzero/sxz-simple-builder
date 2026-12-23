import React from 'react';
import { RotateCcw } from 'lucide-react';

/**
 * Checks whether an editable parameter value differs from its original baseline.
 * Handles numbers (with epsilon tolerance), case-insensitive strings/hex colors, and booleans.
 */
export function isParamModified(
  value: number | string | boolean | undefined,
  baseline: number | string | boolean | undefined,
  eps = 1e-3,
): boolean {
  if (value === baseline) return false;
  if (typeof value === 'number' && typeof baseline === 'number') {
    if (Number.isNaN(value) && Number.isNaN(baseline)) return false;
    return Math.abs(value - baseline) > eps;
  }
  if (typeof value === 'string' && typeof baseline === 'string') {
    return value.trim().toLowerCase() !== baseline.trim().toLowerCase();
  }
  return value !== baseline;
}

export interface ParamResetButtonProps {
  modified: boolean;
  onReset: () => void;
  label: string;
  defaultLabel?: string;
  paramId?: string;
  className?: string;
  /** Keep a fixed 16px placeholder slot when untouched so adjacent sliders never shift horizontally. */
  reserveSpace?: boolean;
}

/**
 * Dynamic per-parameter reset control.
 * Renders nothing when untouched (or an invisible fixed-width spacer when `reserveSpace` is set);
 * fades in as a sleek cobalt reset icon button only when the parameter deviates from its baseline.
 */
export const ParamResetButton: React.FC<ParamResetButtonProps> = React.memo(
  ({ modified, onReset, label, defaultLabel, paramId, className = '', reserveSpace = false }) => {
    if (!modified) {
      return reserveSpace ? (
        <span className={`inline-block w-4 h-4 shrink-0 ${className}`} aria-hidden="true" />
      ) : null;
    }

    const title = defaultLabel
      ? `Сбросить «${label}» к исходному (${defaultLabel})`
      : `Сбросить «${label}» к исходному`;

    return (
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onReset();
        }}
        title={title}
        aria-label={`Сбросить ${label}`}
        data-reset-param={paramId ?? label}
        className={`inline-flex items-center justify-center w-4 h-4 rounded shrink-0 text-[#5b8ef0]/85 hover:text-[#96bcff] hover:bg-[#5b8ef0]/15 active:scale-95 transition-colors cursor-pointer ${className}`}
      >
        <RotateCcw className="w-[11px] h-[11px]" strokeWidth={2} />
      </button>
    );
  },
);
