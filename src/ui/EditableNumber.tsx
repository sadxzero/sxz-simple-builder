import React, { useEffect, useRef, useState } from 'react';

export interface EditableNumberProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  decimals?: number;
  /** Scales the value for display and typing (e.g. 100 for 0..1 -> 0..100%). */
  displayScale?: number;
  prefix?: string;
  suffix?: string;
  onChange: (nextValue: number) => void;
  title?: string;
  ariaLabel?: string;
  className?: string;
  widthClass?: string;
  textClassName?: string;
}

function inferDecimals(step: number, displayScale: number): number {
  const scaled = Math.abs(step * displayScale);
  if (scaled >= 1) return 0;
  if (scaled >= 0.1) return 1;
  if (scaled >= 0.01) return 2;
  return 3;
}

function formatDisplayNumber(val: number, decimals: number): string {
  const rounded = Number(val.toFixed(decimals));
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  return decimals > 0 ? safe.toFixed(decimals) : String(Math.round(safe));
}

export const EditableNumber: React.FC<EditableNumberProps> = React.memo(
  ({
    value,
    min,
    max,
    step = 0.01,
    decimals,
    displayScale = 1,
    prefix = '',
    suffix = '',
    onChange,
    title,
    ariaLabel,
    className = '',
    widthClass,
    textClassName = 'text-[13px] text-[#f3f5f8]',
  }) => {
    const resolvedDecimals = decimals ?? inferDecimals(step, displayScale);
    const displayValue = value * displayScale;
    const formatted = formatDisplayNumber(displayValue, resolvedDecimals);

    const [focused, setFocused] = useState(false);
    const [draft, setDraft] = useState(formatted);
    const cancelledRef = useRef(false);

    useEffect(() => {
      if (!focused) {
        setDraft(formatted);
      }
    }, [formatted, focused]);

    const commit = (raw: string) => {
      const cleaned = raw
        .trim()
        .replace(/,/g, '.')
        .replace(/^[#]/, '')
        .replace(/[%°×xсs]+$/i, '')
        .trim();
      const parsed = Number(cleaned);
      if (!Number.isFinite(parsed) || cleaned === '') {
        setDraft(formatted);
        return;
      }
      const unscaled = parsed / displayScale;
      const clamped = Math.max(min, Math.min(max, unscaled));
      const finalDecimals = Math.max(resolvedDecimals, inferDecimals(step, 1), 4);
      const rounded = Number(clamped.toFixed(finalDecimals));
      const safe = Object.is(rounded, -0) ? 0 : rounded;
      if (Math.abs(safe - value) > 1e-6) {
        onChange(safe);
      }
      setDraft(formatDisplayNumber(safe * displayScale, resolvedDecimals));
    };

    // Compute fixed width from static [min, max] bounds so live slider drags NEVER shift layout!
    const maxChars =
      prefix.length +
      Math.max(
        formatDisplayNumber(min * displayScale, resolvedDecimals).length,
        formatDisplayNumber(max * displayScale, resolvedDecimals).length,
      ) +
      suffix.length;
    const autoWidth =
      widthClass ??
      (maxChars <= 4 ? 'w-11' : maxChars <= 6 ? 'w-[54px]' : 'w-16');

    return (
      <input
        type="text"
        inputMode="decimal"
        value={focused ? draft : `${prefix}${formatted}${suffix}`}
        aria-label={ariaLabel}
        title={title ?? 'Нажмите для ручного ввода значения'}
        onFocus={(e) => {
          cancelledRef.current = false;
          setFocused(true);
          setDraft(formatted);
          const el = e.currentTarget;
          requestAnimationFrame(() => el.select());
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setFocused(false);
          if (!cancelledRef.current) {
            commit(draft);
          }
          cancelledRef.current = false;
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit(draft);
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            cancelledRef.current = true;
            setDraft(formatted);
            e.currentTarget.blur();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const dir = e.key === 'ArrowUp' ? 1 : -1;
            const mult = e.shiftKey ? 5 : 1;
            const next = Math.max(min, Math.min(max, value + dir * step * mult));
            const nextRounded = Number(next.toFixed(4));
            onChange(nextRounded);
            setDraft(formatDisplayNumber(nextRounded * displayScale, resolvedDecimals));
          }
        }}
        className={`${autoWidth} shrink-0 h-6 px-1 rounded bg-transparent hover:bg-[#111317] focus:bg-[#111317] border border-transparent hover:border-white/[0.12] focus:border-[#4d88ff] tabular-nums text-right outline-none transition-colors duration-150 ${textClassName} ${className}`}
      />
    );
  },
);

function normalizeHexInput(raw: string): string | null {
  const trimmed = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [r, g, b] = trimmed.toLowerCase().split('');
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return null;
}

export interface EditableHexColorProps {
  value: string;
  fallback?: string;
  onChange: (hex: string) => void;
  compact?: boolean;
  ariaLabel?: string;
}

export const EditableHexColor: React.FC<EditableHexColorProps> = React.memo(
  ({ value, fallback = '#ffffff', onChange, compact = false, ariaLabel }) => {
    const safeHex = /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : fallback;
    const [focused, setFocused] = useState(false);
    const [draft, setDraft] = useState(safeHex);
    const cancelledRef = useRef(false);

    useEffect(() => {
      if (!focused) {
        setDraft(safeHex);
      }
    }, [safeHex, focused]);

    const commit = (raw: string) => {
      const normalized = normalizeHexInput(raw);
      if (normalized) {
        if (normalized !== safeHex) {
          onChange(normalized);
        }
        setDraft(normalized);
      } else {
        setDraft(safeHex);
      }
    };

    return (
      <div
        className={`flex items-center gap-1.5 h-7 rounded-md bg-[#111317] border border-white/[0.08] hover:border-white/[0.16] focus-within:border-[#4d88ff] transition-colors duration-150 ${
          compact ? 'px-1.5' : 'px-2'
        }`}
      >
        <input
          type="color"
          value={safeHex}
          aria-label={ariaLabel ? `${ariaLabel} (палитра)` : 'Выбрать цвет'}
          onChange={(e) => onChange(e.target.value)}
          className={`studio-color shrink-0 ${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'}`}
        />
        <input
          type="text"
          value={focused ? draft : safeHex}
          aria-label={ariaLabel ? `${ariaLabel} (HEX)` : 'HEX-код цвета'}
          title="Введите HEX-цвет (например #ffaa00)"
          onFocus={(e) => {
            cancelledRef.current = false;
            setFocused(true);
            setDraft(safeHex);
            const el = e.currentTarget;
            requestAnimationFrame(() => el.select());
          }}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            setFocused(false);
            if (!cancelledRef.current) {
              commit(draft);
            }
            cancelledRef.current = false;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit(draft);
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              cancelledRef.current = true;
              setDraft(safeHex);
              e.currentTarget.blur();
            }
          }}
          className={`bg-transparent tabular-nums text-[#f3f5f8] outline-none ${
            compact ? 'w-[60px] text-[13px]' : 'w-[64px] text-[13px]'
          }`}
        />
      </div>
    );
  },
);
