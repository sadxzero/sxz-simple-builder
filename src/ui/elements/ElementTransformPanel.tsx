import React, { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import { DEFAULT_DEFORM, type DeformConfig } from '../../types/blueprint';
import { useStudioStore } from '../../store/studioStore';
import { EditableNumber } from '../EditableNumber';
import { ParamResetButton, isParamModified } from '../ParamResetButton';
import {
  DEG_TO_RAD,
  ELEMENT_DEFORM_SLIDERS,
  RAD_TO_DEG,
  formatNum,
  type OutlinerElementItem,
} from './elementSpecs';
import { Vec3Row } from './Vec3Row';

export interface ElementTransformPanelProps {
  selectedElement: OutlinerElementItem;
  deformSection?: React.ReactNode;
}

export const ElementTransformPanel: React.FC<ElementTransformPanelProps> = React.memo(
  ({ selectedElement, deformSection }) => {
    const setElementEffectiveTransform = useStudioStore((s) => s.setElementEffectiveTransform);
    const resetElementTransform = useStudioStore((s) => s.resetElementTransform);
    const resetElementTransformAxis = useStudioStore((s) => s.resetElementTransformAxis);

    const posDelta = selectedElement.positionDelta ?? [0, 0, 0];
    const rotDelta = selectedElement.rotationDelta ?? [0, 0, 0];
    const sclMult = selectedElement.scaleMult ?? [1, 1, 1];

    const posModified: [boolean, boolean, boolean] = [
      isParamModified(posDelta[0], 0, 1e-3),
      isParamModified(posDelta[1], 0, 1e-3),
      isParamModified(posDelta[2], 0, 1e-3),
    ];
    const rotModified: [boolean, boolean, boolean] = [
      isParamModified(rotDelta[0], 0, 1e-3),
      isParamModified(rotDelta[1], 0, 1e-3),
      isParamModified(rotDelta[2], 0, 1e-3),
    ];
    const scaleModified: [boolean, boolean, boolean] = [
      isParamModified(sclMult[0], 1, 1e-3),
      isParamModified(sclMult[1], 1, 1e-3),
      isParamModified(sclMult[2], 1, 1e-3),
    ];
    const anyTransformModified =
      posModified.some(Boolean) || rotModified.some(Boolean) || scaleModified.some(Boolean);

    return (
      <>
        <div className="space-y-2.5 pt-3 border-t border-white/[0.08]">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[#f3f5f8]">Трансформация</span>
            <button
              type="button"
              disabled={!anyTransformModified}
              onClick={() => resetElementTransform(selectedElement.id)}
              className="flex items-center gap-1 text-[13px] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer"
              title="Сбросить смещение, поворот и масштаб"
            >
              <RotateCcw className="w-3 h-3" strokeWidth={1.6} />
              <span>Сбросить</span>
            </button>
          </div>

          <Vec3Row
            label="Позиция"
            unit="кл."
            values={selectedElement.effectivePosition}
            nudgeStep={0.05}
            decimals={3}
            axisModified={posModified}
            axisDefaultLabels={[
              formatNum(selectedElement.basePosition[0], 2),
              formatNum(selectedElement.basePosition[1], 2),
              formatNum(selectedElement.basePosition[2], 2),
            ]}
            paramPrefix="element.position"
            onChange={(position) => setElementEffectiveTransform(selectedElement.id, { position })}
            onResetAxis={(axis) =>
              resetElementTransformAxis(selectedElement.id, 'positionDelta', axis)
            }
          />

          <Vec3Row
            label="Поворот"
            unit="°"
            values={[
              selectedElement.effectiveRotation[0] * RAD_TO_DEG,
              selectedElement.effectiveRotation[1] * RAD_TO_DEG,
              selectedElement.effectiveRotation[2] * RAD_TO_DEG,
            ]}
            nudgeStep={1}
            decimals={2}
            axisModified={rotModified}
            axisDefaultLabels={[
              `${formatNum(selectedElement.baseRotation[0] * RAD_TO_DEG, 1)}°`,
              `${formatNum(selectedElement.baseRotation[1] * RAD_TO_DEG, 1)}°`,
              `${formatNum(selectedElement.baseRotation[2] * RAD_TO_DEG, 1)}°`,
            ]}
            paramPrefix="element.rotation"
            onChange={(deg) =>
              setElementEffectiveTransform(selectedElement.id, {
                rotation: [deg[0] * DEG_TO_RAD, deg[1] * DEG_TO_RAD, deg[2] * DEG_TO_RAD],
              })
            }
            onResetAxis={(axis) =>
              resetElementTransformAxis(selectedElement.id, 'rotationDelta', axis)
            }
          />

          <Vec3Row
            label="Масштаб"
            unit="×"
            values={selectedElement.effectiveScale}
            nudgeStep={0.05}
            decimals={3}
            axisModified={scaleModified}
            axisDefaultLabels={[
              formatNum(selectedElement.baseScale[0], 2),
              formatNum(selectedElement.baseScale[1], 2),
              formatNum(selectedElement.baseScale[2], 2),
            ]}
            paramPrefix="element.scale"
            onChange={(scale) => setElementEffectiveTransform(selectedElement.id, { scale })}
            onResetAxis={(axis) => resetElementTransformAxis(selectedElement.id, 'scaleMult', axis)}
          />
        </div>

        {deformSection}
      </>
    );
  },
);

export interface ElementDeformSectionProps {
  selectedElement: OutlinerElementItem;
  title?: string;
}

export const ElementDeformSection: React.FC<ElementDeformSectionProps> = React.memo(
  ({ selectedElement, title = 'Форма элемента (изгиб)' }) => {
    const updateElementDeform = useStudioStore((s) => s.updateElementDeform);
    const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
    const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);
    const [deformOpen, setDeformOpen] = useState(false);

    return (
      <div className="pt-2.5 border-t border-white/[0.08] space-y-2">
        <button
          type="button"
          onClick={() => setDeformOpen((v) => !v)}
          className="w-full flex items-center justify-between text-[13px] font-medium text-[#f3f5f8] hover:text-[#f3f5f8] cursor-pointer"
        >
          <span className="flex items-center gap-1">
            {deformOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.6} />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.6} />
            )}
            <span>{title}</span>
          </span>
          {selectedElement.deformOverride && (
            <span className="text-[13px] text-[#4d88ff]">изменено</span>
          )}
        </button>

        {deformOpen && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              {ELEMENT_DEFORM_SLIDERS.map((s) => {
                const baseVal = (selectedElement.baseDeform?.[s.key] ??
                  DEFAULT_DEFORM[s.key]) as number;
                const curVal = (selectedElement.deformOverride?.[s.key] ?? baseVal) as number;
                const mod = isParamModified(curVal, baseVal, 0.002);
                const pct = ((curVal - s.min) / (s.max - s.min)) * 100;
                return (
                  <div key={s.key} className="space-y-1">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#9aa3b2] truncate">{s.label}</span>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <EditableNumber
                          value={curVal}
                          min={s.min}
                          max={s.max}
                          step={s.step}
                          decimals={s.step < 0.01 ? 3 : 2}
                          onChange={(nextVal) =>
                            updateElementDeform(selectedElement.id, {
                              [s.key]: nextVal,
                            } as Partial<DeformConfig>)
                          }
                          ariaLabel={s.label}
                          widthClass="w-11"
                          textClassName="text-[13px] text-[#f3f5f8]"
                        />
                        <ParamResetButton
                          modified={mod}
                          onReset={() =>
                            updateElementDeform(selectedElement.id, {
                              [s.key]: baseVal,
                            } as Partial<DeformConfig>)
                          }
                          label={s.label}
                          defaultLabel={baseVal.toFixed(2)}
                          paramId={`elementDeform.${s.key}`}
                        />
                      </div>
                    </div>
                    <input
                      type="range"
                      min={s.min}
                      max={s.max}
                      step={s.step}
                      value={curVal}
                      style={
                        { '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties
                      }
                      onPointerDown={beginHistoryBatch}
                      onPointerUp={endHistoryBatch}
                      onBlur={endHistoryBatch}
                      onChange={(e) =>
                        updateElementDeform(selectedElement.id, {
                          [s.key]: parseFloat(e.target.value),
                        } as Partial<DeformConfig>)
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                );
              })}
            </div>
            {selectedElement.deformOverride && (
              <button
                type="button"
                onClick={() => updateElementDeform(selectedElement.id, null)}
                className="w-full flex items-center justify-center gap-1 h-7 rounded-md text-[13px] bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" strokeWidth={1.5} />
                <span>Сбросить форму</span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  },
);
