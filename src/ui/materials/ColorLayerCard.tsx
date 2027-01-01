import React from 'react';
import type { MaterialColorLayer } from '../../types/blueprint';
import { EditableHexColor, EditableNumber } from '../EditableNumber';
import { ParamResetButton, isParamModified } from '../ParamResetButton';
import { FILL_MODE_LABELS } from './materialHelpers';

export interface ColorLayerCardProps {
  title: string;
  texturedRoughnessNotice: string;
  colorLayer: MaterialColorLayer;
  baseColorLayer: MaterialColorLayer;
  currentOverrideColorLayer: Partial<MaterialColorLayer>;
  inheritedColorFallback: string;
  slotDefaultRoughness: number;
  slotDefaultMetalness: number;
  hasActivePbrTexture: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  onPatchColorLayer: (patch: Partial<MaterialColorLayer>) => void;
  onResetColorField: (field: string) => void;
  onBeginHistoryBatch: () => void;
  onEndHistoryBatch: () => void;
}

export const ColorLayerCard: React.FC<ColorLayerCardProps> = React.memo(
  ({
    title,
    texturedRoughnessNotice,
    colorLayer,
    baseColorLayer,
    currentOverrideColorLayer,
    inheritedColorFallback,
    slotDefaultRoughness,
    slotDefaultMetalness,
    hasActivePbrTexture,
    onToggleEnabled,
    onPatchColorLayer,
    onResetColorField,
    onBeginHistoryBatch,
    onEndHistoryBatch,
  }) => {
    const currentRoughness = colorLayer.roughness ?? slotDefaultRoughness;
    const defaultRoughness = baseColorLayer.roughness ?? slotDefaultRoughness;
    const currentMetalness = colorLayer.metalness ?? slotDefaultMetalness;
    const defaultMetalness = baseColorLayer.metalness ?? slotDefaultMetalness;

    const colorModified =
      currentOverrideColorLayer.color !== undefined &&
      isParamModified(
        colorLayer.color ?? inheritedColorFallback,
        baseColorLayer.color ?? inheritedColorFallback,
      );
    const fillModeModified =
      currentOverrideColorLayer.fillMode !== undefined &&
      colorLayer.fillMode !== baseColorLayer.fillMode;
    const gradTopModified =
      currentOverrideColorLayer.gradientTopColor !== undefined &&
      isParamModified(
        colorLayer.gradientTopColor ?? inheritedColorFallback,
        baseColorLayer.gradientTopColor ?? inheritedColorFallback,
      );
    const gradBottomModified =
      currentOverrideColorLayer.gradientBottomColor !== undefined &&
      isParamModified(
        colorLayer.gradientBottomColor ?? inheritedColorFallback,
        baseColorLayer.gradientBottomColor ?? inheritedColorFallback,
      );
    const gradBiasModified =
      currentOverrideColorLayer.gradientBias !== undefined &&
      isParamModified(colorLayer.gradientBias, baseColorLayer.gradientBias, 0.005);
    const gradContrastModified =
      currentOverrideColorLayer.gradientContrast !== undefined &&
      isParamModified(colorLayer.gradientContrast, baseColorLayer.gradientContrast, 0.005);
    const roughnessModified =
      currentOverrideColorLayer.roughness !== undefined &&
      isParamModified(currentRoughness, defaultRoughness, 0.005);
    const metalnessModified =
      currentOverrideColorLayer.metalness !== undefined &&
      isParamModified(currentMetalness, defaultMetalness, 0.005);

    return (
      <section>
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
            <input
              type="checkbox"
              checked={colorLayer.enabled}
              onChange={(e) => onToggleEnabled(e.target.checked)}
              className="studio-check shrink-0"
              aria-label={title}
            />
            <span className="text-[15px] font-semibold text-[#f3f5f8] truncate">
              {title}
            </span>
          </label>
          <span className="text-[13px] text-[#9aa3b2] shrink-0">
            {colorLayer.enabled ? FILL_MODE_LABELS[colorLayer.fillMode] : 'Выкл'}
          </span>
        </div>

        {colorLayer.enabled && (
          <div className="px-4 pb-4 space-y-3">
            {/* Fill mode selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-[#9aa3b2]">Режим заливки</span>
                <ParamResetButton
                  modified={fillModeModified}
                  onReset={() => onResetColorField('fillMode')}
                  label="Режим заливки"
                  defaultLabel={FILL_MODE_LABELS[baseColorLayer.fillMode]}
                  paramId="colorLayer.fillMode"
                />
              </div>
              <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                {(['solid', 'vertical_gradient', 'radial_gradient'] as const).map((mode) => {
                  const active = colorLayer.fillMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onPatchColorLayer({ fillMode: mode })}
                      className={`h-6 px-1 rounded-md text-[13px] font-medium truncate transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#272c36] text-[#f3f5f8]'
                          : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                      }`}
                    >
                      {FILL_MODE_LABELS[mode]}
                    </button>
                  );
                })}
              </div>
            </div>

            {colorLayer.fillMode === 'solid' ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] text-[#9aa3b2]">Базовый цвет</span>
                <div className="flex items-center gap-1.5">
                  <ParamResetButton
                    modified={colorModified}
                    onReset={() => onResetColorField('color')}
                    label="Базовый цвет"
                    defaultLabel={(baseColorLayer.color ?? inheritedColorFallback).toLowerCase()}
                    paramId="colorLayer.color"
                  />
                  <EditableHexColor
                    value={colorLayer.color ?? inheritedColorFallback}
                    fallback="#f3e6cf"
                    onChange={(color) => onPatchColorLayer({ color })}
                    ariaLabel="Базовый цвет"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] text-[#9aa3b2]">
                    {colorLayer.fillMode === 'vertical_gradient' ? 'Верхний цвет' : 'Внешний цвет'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <ParamResetButton
                      modified={gradTopModified}
                      onReset={() => onResetColorField('gradientTopColor')}
                      label="Верхний цвет"
                      defaultLabel={(baseColorLayer.gradientTopColor ?? inheritedColorFallback).toLowerCase()}
                      paramId="colorLayer.gradientTopColor"
                    />
                    <EditableHexColor
                      value={colorLayer.gradientTopColor ?? inheritedColorFallback}
                      fallback="#ffffff"
                      compact
                      onChange={(gradientTopColor) =>
                        onPatchColorLayer({ gradientTopColor })
                      }
                      ariaLabel="Верхний цвет градиента"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] text-[#9aa3b2]">
                    {colorLayer.fillMode === 'vertical_gradient' ? 'Нижний цвет' : 'Центр'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <ParamResetButton
                      modified={gradBottomModified}
                      onReset={() => onResetColorField('gradientBottomColor')}
                      label="Нижний цвет"
                      defaultLabel={(baseColorLayer.gradientBottomColor ?? inheritedColorFallback).toLowerCase()}
                      paramId="colorLayer.gradientBottomColor"
                    />
                    <EditableHexColor
                      value={colorLayer.gradientBottomColor ?? inheritedColorFallback}
                      fallback="#808080"
                      compact
                      onChange={(gradientBottomColor) =>
                        onPatchColorLayer({ gradientBottomColor })
                      }
                      ariaLabel="Нижний цвет градиента"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#9aa3b2]">Смещение</span>
                      <div className="flex items-center gap-0.5">
                        <EditableNumber
                          value={colorLayer.gradientBias}
                          min={-1}
                          max={1}
                          step={0.05}
                          decimals={2}
                          onChange={(gradientBias) =>
                            onPatchColorLayer({ gradientBias })
                          }
                          ariaLabel="Смещение градиента"
                          widthClass="w-11"
                        />
                        <ParamResetButton
                          modified={gradBiasModified}
                          onReset={() => onResetColorField('gradientBias')}
                          label="Смещение градиента"
                          defaultLabel={baseColorLayer.gradientBias.toFixed(2)}
                          paramId="colorLayer.gradientBias"
                        />
                      </div>
                    </div>
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={colorLayer.gradientBias}
                      style={{ '--slider-pct': `${((colorLayer.gradientBias + 1) / 2) * 100}%` } as React.CSSProperties}
                      onPointerDown={onBeginHistoryBatch}
                      onPointerUp={onEndHistoryBatch}
                      onBlur={onEndHistoryBatch}
                      onChange={(e) =>
                        onPatchColorLayer({
                          gradientBias: parseFloat(e.target.value),
                        })
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#9aa3b2]">Контраст</span>
                      <div className="flex items-center gap-0.5">
                        <EditableNumber
                          value={colorLayer.gradientContrast}
                          min={0.2}
                          max={3}
                          step={0.05}
                          decimals={2}
                          onChange={(gradientContrast) =>
                            onPatchColorLayer({ gradientContrast })
                          }
                          ariaLabel="Контраст градиента"
                          widthClass="w-11"
                        />
                        <ParamResetButton
                          modified={gradContrastModified}
                          onReset={() => onResetColorField('gradientContrast')}
                          label="Контраст градиента"
                          defaultLabel={baseColorLayer.gradientContrast.toFixed(2)}
                          paramId="colorLayer.gradientContrast"
                        />
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={3}
                      step={0.05}
                      value={colorLayer.gradientContrast}
                      style={{ '--slider-pct': `${((colorLayer.gradientContrast - 0.2) / 2.8) * 100}%` } as React.CSSProperties}
                      onPointerDown={onBeginHistoryBatch}
                      onPointerUp={onEndHistoryBatch}
                      onBlur={onEndHistoryBatch}
                      onChange={(e) =>
                        onPatchColorLayer({
                          gradientContrast: parseFloat(e.target.value),
                        })
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                </div>
              </div>
            )}

            {hasActivePbrTexture ? (
              <div className="text-[13px] text-[#9aa3b2] py-0.5">
                {texturedRoughnessNotice}
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#9aa3b2]">Шероховатость</span>
                  <div className="flex items-center gap-0.5">
                    <EditableNumber
                      value={currentRoughness}
                      min={0}
                      max={1}
                      step={0.02}
                      decimals={2}
                      onChange={(roughness) => onPatchColorLayer({ roughness })}
                      ariaLabel="Шероховатость"
                    />
                    <ParamResetButton
                      modified={roughnessModified}
                      onReset={() => onResetColorField('roughness')}
                      label="Шероховатость"
                      defaultLabel={defaultRoughness.toFixed(2)}
                      paramId="colorLayer.roughness"
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={currentRoughness}
                  style={{ '--slider-pct': `${currentRoughness * 100}%` } as React.CSSProperties}
                  onPointerDown={onBeginHistoryBatch}
                  onPointerUp={onEndHistoryBatch}
                  onBlur={onEndHistoryBatch}
                  onChange={(e) =>
                    onPatchColorLayer({ roughness: parseFloat(e.target.value) })
                  }
                  className="studio-slider w-full"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-[#9aa3b2]">Металличность</span>
                <div className="flex items-center gap-0.5">
                  <EditableNumber
                    value={currentMetalness}
                    min={0}
                    max={1}
                    step={0.02}
                    decimals={2}
                    onChange={(metalness) => onPatchColorLayer({ metalness })}
                    ariaLabel="Металличность"
                  />
                  <ParamResetButton
                    modified={metalnessModified}
                    onReset={() => onResetColorField('metalness')}
                    label="Металличность"
                    defaultLabel={defaultMetalness.toFixed(2)}
                    paramId="colorLayer.metalness"
                  />
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={currentMetalness}
                style={{ '--slider-pct': `${currentMetalness * 100}%` } as React.CSSProperties}
                onPointerDown={onBeginHistoryBatch}
                onPointerUp={onEndHistoryBatch}
                onBlur={onEndHistoryBatch}
                onChange={(e) =>
                  onPatchColorLayer({ metalness: parseFloat(e.target.value) })
                }
                className="studio-slider w-full"
              />
            </div>
          </div>
        )}
      </section>
    );
  },
);
