import React from 'react';
import { EditableHexColor, EditableNumber } from '../EditableNumber';
import { ParamResetButton, isParamModified } from '../ParamResetButton';
import type { LiveParamEntry } from './searchTypes';

export const HighlightedLabel: React.FC<{ text: string; indices: readonly number[] }> = React.memo(
  ({ text, indices }) => {
    if (indices.length === 0) return <>{text}</>;
    const hitSet = new Set(indices);
    const parts: React.ReactNode[] = [];
    let runStart = 0;
    let runHighlighted = hitSet.has(0);

    for (let i = 1; i <= text.length; i++) {
      const isHit = i < text.length ? hitSet.has(i) : !runHighlighted;
      if (isHit !== runHighlighted || i === text.length) {
        const chunk = text.slice(runStart, i);
        parts.push(
          runHighlighted ? (
            <span key={runStart} className="text-[#4d88ff] font-semibold">
              {chunk}
            </span>
          ) : (
            <React.Fragment key={runStart}>{chunk}</React.Fragment>
          ),
        );
        runStart = i;
        runHighlighted = isHit;
      }
    }

    return <>{parts}</>;
  },
);

export interface ParamSearchResultRowProps {
  item: LiveParamEntry;
  indices: readonly number[];
  beginHistoryBatch: () => void;
  endHistoryBatch: () => void;
}

export const ParamSearchResultRow: React.FC<ParamSearchResultRowProps> = React.memo(
  ({ item, indices, beginHistoryBatch, endHistoryBatch }) => {
    const ctrl = item.control;

    return (
      <div className="px-4 py-3 space-y-2 hover:bg-[#1f232b]/35 transition-colors duration-150">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[13px] text-[#9aa3b2] shrink-0">
              {item.group} ·
            </span>
            <span className="text-[13px] font-medium text-[#f3f5f8] truncate">
              <HighlightedLabel text={item.label} indices={indices} />
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {ctrl.kind === 'slider' && (() => {
              const eps =
                ctrl.epsilon ?? (ctrl.step >= 1 ? 0.5 : Math.min(0.005, ctrl.step / 2));
              const modified = isParamModified(ctrl.value, ctrl.defaultValue, eps);
              const dec = ctrl.decimals ?? (ctrl.step >= 1 ? 0 : 2);
              const scale = ctrl.displayScale ?? 1;
              const defLbl = `${(ctrl.defaultValue * scale).toFixed(dec)}${ctrl.suffix ?? ''}`;
              return (
                <>
                  <EditableNumber
                    value={ctrl.value}
                    min={ctrl.min}
                    max={ctrl.max}
                    step={ctrl.step}
                    decimals={dec}
                    displayScale={scale}
                    suffix={ctrl.suffix}
                    onChange={(v) => ctrl.onChange(ctrl.roundInt ? Math.round(v) : v)}
                    ariaLabel={item.label}
                  />
                  <ParamResetButton
                    modified={modified}
                    onReset={ctrl.onReset}
                    label={item.label}
                    defaultLabel={defLbl}
                    paramId={`search.${item.id}`}
                  />
                </>
              );
            })()}

            {ctrl.kind === 'toggle' && (
              <>
                <ParamResetButton
                  modified={isParamModified(ctrl.value, ctrl.defaultValue)}
                  onReset={ctrl.onReset}
                  label={item.label}
                  defaultLabel={ctrl.defaultValue ? 'Вкл' : 'Выкл'}
                  paramId={`search.${item.id}`}
                />
                <input
                  type="checkbox"
                  checked={ctrl.value}
                  onChange={(e) => ctrl.onChange(e.target.checked)}
                  aria-label={item.label}
                  className="studio-check"
                />
              </>
            )}

            {ctrl.kind === 'color' && (
              <>
                <ParamResetButton
                  modified={isParamModified(ctrl.value, ctrl.defaultValue)}
                  onReset={ctrl.onReset}
                  label={item.label}
                  defaultLabel={ctrl.defaultValue.toLowerCase()}
                  paramId={`search.${item.id}`}
                />
                <EditableHexColor
                  value={ctrl.value}
                  fallback={ctrl.fallback}
                  compact
                  onChange={ctrl.onChange}
                  ariaLabel={item.label}
                />
              </>
            )}

            {ctrl.kind === 'select' && (
              <ParamResetButton
                modified={isParamModified(ctrl.value, ctrl.defaultValue)}
                onReset={ctrl.onReset}
                label={item.label}
                defaultLabel={
                  ctrl.options.find((o) => o.value === ctrl.defaultValue)?.label ??
                  ctrl.defaultValue
                }
                paramId={`search.${item.id}`}
              />
            )}
          </div>
        </div>

        {ctrl.kind === 'slider' && (() => {
          const pct =
            ctrl.max > ctrl.min
              ? ((ctrl.value - ctrl.min) / (ctrl.max - ctrl.min)) * 100
              : 0;
          return (
            <input
              type="range"
              min={ctrl.min}
              max={ctrl.max}
              step={ctrl.step}
              value={ctrl.value}
              style={{
                '--slider-pct': `${Math.max(0, Math.min(100, pct))}%`,
              } as React.CSSProperties}
              onPointerDown={beginHistoryBatch}
              onPointerUp={endHistoryBatch}
              onBlur={endHistoryBatch}
              onChange={(e) => {
                const parsed = parseFloat(e.target.value);
                ctrl.onChange(ctrl.roundInt ? Math.round(parsed) : parsed);
              }}
              aria-label={item.label}
              className="studio-slider w-full"
            />
          );
        })()}

        {ctrl.kind === 'select' && (
          ctrl.options.length <= 4 ? (
            <div
              className="grid gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]"
              style={{
                gridTemplateColumns: `repeat(${ctrl.options.length}, minmax(0, 1fr))`,
              }}
            >
              {ctrl.options.map((opt) => {
                const active = ctrl.value === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => ctrl.onChange(opt.value)}
                    className={`h-6 px-1 rounded-md text-[13px] font-medium truncate transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#272c36] text-[#f3f5f8]'
                        : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <select
              value={ctrl.value}
              onChange={(e) => ctrl.onChange(e.target.value)}
              aria-label={item.label}
              className="w-full h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff]"
            >
              {ctrl.options.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-[#181b21]">
                  {opt.label}
                </option>
              ))}
            </select>
          )
        )}
      </div>
    );
  },
);
