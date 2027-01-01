import React, { useEffect, useRef, useState } from 'react';
import type { Vec3 } from '../../types/blueprint';
import { ParamResetButton } from '../ParamResetButton';
import { formatNum } from './elementSpecs';

export interface Vec3RowProps {
  label: string;
  values: Vec3;
  nudgeStep?: number;
  decimals?: number;
  unit?: string;
  axisModified?: [boolean, boolean, boolean];
  axisDefaultLabels?: [string, string, string];
  paramPrefix?: string;
  onChange: (next: Vec3) => void;
  onResetAxis?: (axis: 0 | 1 | 2) => void;
}

const AxisNumberInput: React.FC<{
  value: number;
  nudgeStep: number;
  decimals: number;
  ariaLabel: string;
  onChange: (next: number) => void;
}> = React.memo(({ value, nudgeStep, decimals, ariaLabel, onChange }) => {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => formatNum(value, decimals));
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (!focused) {
      setDraft(formatNum(value, decimals));
    }
  }, [value, decimals, focused]);

  const parseDraft = (raw: string): number | null => {
    const normalized = raw.trim().replace(',', '.');
    if (!normalized || normalized === '-' || normalized === '.' || normalized === '-.') {
      return null;
    }
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  };

  const commitDraft = () => {
    const parsed = parseDraft(draft);
    if (parsed !== null) {
      if (Math.abs(parsed - value) > 1e-6) {
        onChange(parsed);
      }
      setDraft(formatNum(parsed, decimals));
    } else {
      setDraft(formatNum(value, decimals));
    }
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      value={focused ? draft : formatNum(value, decimals)}
      onFocus={(e) => {
        cancelledRef.current = false;
        setFocused(true);
        setDraft(formatNum(value, decimals));
        e.currentTarget.select();
      }}
      onChange={(e) => {
        setDraft(e.target.value);
      }}
      onBlur={() => {
        setFocused(false);
        if (cancelledRef.current) {
          cancelledRef.current = false;
          setDraft(formatNum(value, decimals));
          return;
        }
        commitDraft();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitDraft();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancelledRef.current = true;
          setDraft(formatNum(value, decimals));
          e.currentTarget.blur();
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
          const dir = e.key === 'ArrowUp' ? 1 : -1;
          const base = parseDraft(draft) ?? value;
          const next = Number((base + dir * nudgeStep * mult).toFixed(4));
          setDraft(formatNum(next, decimals));
          onChange(next);
        }
      }}
      className="w-full min-w-0 bg-transparent text-[13px] tabular-nums text-[#f3f5f8] outline-none"
    />
  );
});

export const Vec3Row: React.FC<Vec3RowProps> = React.memo(
  ({
    label,
    values,
    nudgeStep = 0.05,
    decimals = 3,
    unit,
    axisModified,
    axisDefaultLabels,
    paramPrefix,
    onChange,
    onResetAxis,
  }) => {
    const axes: Array<{ idx: 0 | 1 | 2; axis: string; accent: string }> = [
      { idx: 0, axis: 'X', accent: 'text-[#c97078]' },
      { idx: 1, axis: 'Y', accent: 'text-[#62a87c]' },
      { idx: 2, axis: 'Z', accent: 'text-[#6694d4]' },
    ];

    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[13px] text-[#9aa3b2]">{label}</span>
          {unit && <span className="text-[13px] tabular-nums text-[#9aa3b2]">{unit}</span>}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {axes.map(({ idx, axis, accent }) => {
            const mod = Boolean(axisModified?.[idx]);
            const defLbl = axisDefaultLabels?.[idx];
            return (
              <label
                key={axis}
                className="flex items-center gap-1 h-7 px-1.5 rounded-md bg-[#111317] border border-white/[0.08] focus-within:border-[#4d88ff] transition-colors"
              >
                <span
                  onDoubleClick={(e) => {
                    if (mod && onResetAxis) {
                      e.preventDefault();
                      onResetAxis(idx);
                    }
                  }}
                  title={
                    mod && defLbl
                      ? `Двойной клик: сбросить ${label} ${axis} к ${defLbl}`
                      : undefined
                  }
                  className={`text-[13px] tabular-nums font-medium select-none shrink-0 ${accent} ${
                    mod ? 'cursor-pointer' : ''
                  }`}
                >
                  {axis}
                </span>
                <AxisNumberInput
                  value={values[idx]}
                  nudgeStep={nudgeStep}
                  decimals={decimals}
                  ariaLabel={`${label} ${axis}`}
                  onChange={(parsed) => {
                    const next: Vec3 = [values[0], values[1], values[2]];
                    next[idx] = parsed;
                    onChange(next);
                  }}
                />
                {onResetAxis && (
                  <ParamResetButton
                    modified={mod}
                    onReset={() => onResetAxis(idx)}
                    label={`${label} ${axis}`}
                    defaultLabel={defLbl}
                    paramId={paramPrefix ? `${paramPrefix}.${axis.toLowerCase()}` : undefined}
                  />
                )}
              </label>
            );
          })}
        </div>
      </div>
    );
  },
);
