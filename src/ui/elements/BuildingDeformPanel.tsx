import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import { DEFAULT_DEFORM, type DeformConfig } from '../../types/blueprint';
import { useStudioStore } from '../../store/studioStore';
import { EditableNumber } from '../EditableNumber';
import { ParamResetButton, isParamModified } from '../ParamResetButton';
import {
  BUILDING_DEFORM_SLIDERS,
  STRICT_SILHOUETTE_VALUES,
  STYLIZED_SILHOUETTE_VALUES,
} from './elementSpecs';

export const BuildingDeformPanel: React.FC = React.memo(() => {
  const [open, setOpen] = useState(false);
  const blueprintDeform = useStudioStore((s) => s.blueprint?.defaultDeform);
  const studioDeform = useStudioStore((s) => s.studioState?.buildingDeform);
  const updateBuildingDeform = useStudioStore((s) => s.updateBuildingDeform);
  const resetBuildingDeformParam = useStudioStore((s) => s.resetBuildingDeformParam);
  const resetBuildingDeform = useStudioStore((s) => s.resetBuildingDeform);
  const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
  const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);

  const baseline = useMemo<DeformConfig>(
    () => ({ ...DEFAULT_DEFORM, ...(blueprintDeform ?? {}) }),
    [blueprintDeform],
  );
  const current = useMemo<DeformConfig>(
    () => ({ ...baseline, ...(studioDeform ?? {}) }),
    [baseline, studioDeform],
  );

  const anyModified = BUILDING_DEFORM_SLIDERS.some((s) =>
    isParamModified(current[s.key] as number, baseline[s.key] as number, 0.002),
  );
  const isActive = BUILDING_DEFORM_SLIDERS.some((s) => Math.abs(current[s.key] as number) > 1e-4);

  return (
    <div className="border-b border-white/[0.08] shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-3 h-8 text-[13px] font-medium text-[#f3f5f8] hover:text-[#f3f5f8] hover:bg-white/[0.03] transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-1.5">
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.6} />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.6} />
          )}
          <span>Силуэт здания (изгибы)</span>
        </span>
        {isActive && <span className="text-[13px] text-[#4d88ff]">вкл</span>}
      </button>

      {open && (
        <div className="px-3 pb-3 pt-1 space-y-2.5">
          <button
            type="button"
            role="switch"
            aria-checked={isActive}
            onClick={() =>
              updateBuildingDeform(
                isActive ? STRICT_SILHOUETTE_VALUES : STYLIZED_SILHOUETTE_VALUES,
              )
            }
            className="w-full flex items-center justify-between gap-2 h-8 px-2.5 rounded-lg bg-[#111317] border border-white/[0.08] hover:border-white/[0.16] transition-colors cursor-pointer"
          >
            <span className="text-[13px] font-medium text-[#f3f5f8]">
              Стилизованный силуэт
            </span>
            <span
              className={`w-8 h-4.5 rounded-full p-0.5 transition-colors flex items-center ${
                isActive ? 'bg-[#4d88ff] justify-end' : 'bg-[#2a2d36] justify-start'
              }`}
            >
              <span className="w-3.5 h-3.5 rounded-full bg-white shadow-sm" />
            </span>
          </button>

          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            {BUILDING_DEFORM_SLIDERS.map((s) => {
              const val = current[s.key] as number;
              const def = baseline[s.key] as number;
              const mod = isParamModified(val, def, 0.002);
              const pct = ((val - s.min) / (s.max - s.min)) * 100;
              return (
                <div key={s.key} className="space-y-1">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-[#9aa3b2] truncate">{s.label}</span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <EditableNumber
                        value={val}
                        min={s.min}
                        max={s.max}
                        step={s.step}
                        decimals={s.step < 0.01 ? 3 : 2}
                        onChange={(nextVal) =>
                          updateBuildingDeform({ [s.key]: nextVal } as Partial<DeformConfig>)
                        }
                        ariaLabel={s.label}
                        widthClass="w-11"
                        textClassName="text-[13px] text-[#f3f5f8]"
                      />
                      <ParamResetButton
                        modified={mod}
                        onReset={() => resetBuildingDeformParam(s.key)}
                        label={s.label}
                        defaultLabel={def.toFixed(2)}
                        paramId={`buildingDeform.${s.key}`}
                      />
                    </div>
                  </div>
                  <input
                    type="range"
                    min={s.min}
                    max={s.max}
                    step={s.step}
                    value={val}
                    style={
                      { '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties
                    }
                    onPointerDown={beginHistoryBatch}
                    onPointerUp={endHistoryBatch}
                    onBlur={endHistoryBatch}
                    onChange={(e) =>
                      updateBuildingDeform({
                        [s.key]: parseFloat(e.target.value),
                      } as Partial<DeformConfig>)
                    }
                    className="studio-slider w-full"
                  />
                </div>
              );
            })}
          </div>

          {anyModified && (
            <button
              type="button"
              onClick={resetBuildingDeform}
              className="w-full flex items-center justify-center gap-1 h-7 rounded-md text-[13px] bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" strokeWidth={1.5} />
              <span>Сбросить силуэт</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
});
