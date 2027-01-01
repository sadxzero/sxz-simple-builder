import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  HAND_PAINT_STYLES,
  PROCEDURAL_SURFACE_TYPES,
  type MaterialColorLayer,
  type MaterialStylizedLayer,
} from '../../types/blueprint';
import { EditableHexColor, EditableNumber } from '../EditableNumber';
import { ParamResetButton, isParamModified } from '../ParamResetButton';
import {
  DEFAULT_TOP_COVER_HEX,
  HAND_PAINT_STYLE_LABELS,
  PROCEDURAL_SURFACE_LABELS,
} from './materialHelpers';

type NumericStylizedKey = {
  [K in keyof MaterialStylizedLayer]-?: MaterialStylizedLayer[K] extends number ? K : never;
}[keyof MaterialStylizedLayer];

interface StylizedSliderProps {
  field: NumericStylizedKey;
  label: string;
  ariaLabel?: string;
  resetLabel?: string;
  value: number;
  baseValue: number;
  overrideDefined: boolean;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  displayScale?: number;
  suffix?: string;
  epsilon?: number;
  compact?: boolean;
  widthClass?: string;
  textClassName?: string;
  onSetField: <K extends keyof MaterialStylizedLayer>(
    key: K,
    nextVal: MaterialStylizedLayer[K],
    defaultVal: MaterialStylizedLayer[K],
    epsilon?: number,
  ) => void;
  onResetField: (field: string) => void;
  onBeginHistoryBatch: () => void;
  onEndHistoryBatch: () => void;
}

const StylizedSlider: React.FC<StylizedSliderProps> = ({
  field,
  label,
  ariaLabel,
  resetLabel,
  value,
  baseValue,
  overrideDefined,
  min = 0,
  max = 1,
  step = 0.05,
  decimals = 0,
  displayScale = 100,
  suffix = '%',
  epsilon = 0.005,
  compact = false,
  widthClass,
  textClassName,
  onSetField,
  onResetField,
  onBeginHistoryBatch,
  onEndHistoryBatch,
}) => {
  const modified = overrideDefined && isParamModified(value, baseValue, epsilon);
  const pct = ((value - min) / (max - min)) * 100;
  const defaultLabel =
    displayScale !== 1
      ? `${Math.round(baseValue * displayScale)}${suffix}`
      : `${baseValue.toFixed(decimals)}${suffix}`;

  return (
    <div className={compact ? 'space-y-1' : 'space-y-1.5'}>
      <div className="flex items-center justify-between text-[13px]">
        <span className={compact || widthClass ? 'text-[#9aa3b2] truncate' : 'text-[#9aa3b2]'}>
          {label}
        </span>
        <div className={compact || widthClass ? 'flex items-center gap-0.5 shrink-0' : 'flex items-center gap-0.5'}>
          <EditableNumber
            value={value}
            min={min}
            max={max}
            step={step}
            decimals={decimals}
            displayScale={displayScale}
            suffix={suffix || undefined}
            onChange={(v) => onSetField(field, v, baseValue, epsilon)}
            ariaLabel={ariaLabel ?? label}
            widthClass={widthClass}
            textClassName={textClassName}
          />
          <ParamResetButton
            modified={modified}
            onReset={() => onResetField(field)}
            label={resetLabel ?? ariaLabel ?? label}
            defaultLabel={defaultLabel}
            paramId={`stylizedLayer.${field}`}
          />
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--slider-pct': `${pct}%` } as React.CSSProperties}
        onPointerDown={onBeginHistoryBatch}
        onPointerUp={onEndHistoryBatch}
        onBlur={onEndHistoryBatch}
        onChange={(e) => onSetField(field, parseFloat(e.target.value), baseValue, epsilon)}
        className="studio-slider w-full"
      />
    </div>
  );
};

export interface StylizedLayerCardProps {
  title: string;
  handPaintLabel: string;
  stylizedLayer: MaterialStylizedLayer;
  baseStylizedLayer: MaterialStylizedLayer;
  currentOverrideStylizedLayer: Partial<MaterialStylizedLayer>;
  colorLayer: MaterialColorLayer;
  baseColorLayer: MaterialColorLayer;
  inheritedColorFallback: string;
  allowSurfaceDetail: boolean;
  showFoliageToneRange: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  onSetStylizedField: <K extends keyof MaterialStylizedLayer>(
    key: K,
    nextVal: MaterialStylizedLayer[K],
    defaultVal: MaterialStylizedLayer[K],
    epsilon?: number,
  ) => void;
  onPatchStylizedLayer: (patch: Partial<MaterialStylizedLayer>) => void;
  onResetStylizedField: (field: string) => void;
  onBeginHistoryBatch: () => void;
  onEndHistoryBatch: () => void;
}

export const StylizedLayerCard: React.FC<StylizedLayerCardProps> = React.memo(
  ({
    title,
    handPaintLabel,
    stylizedLayer,
    baseStylizedLayer,
    currentOverrideStylizedLayer,
    colorLayer,
    baseColorLayer,
    inheritedColorFallback,
    allowSurfaceDetail,
    showFoliageToneRange,
    onToggleEnabled,
    onSetStylizedField,
    onPatchStylizedLayer,
    onResetStylizedField,
    onBeginHistoryBatch,
    onEndHistoryBatch,
  }) => {
    const [styleSurfaceOpen, setStyleSurfaceOpen] = useState(true);
    const [styleBrushOpen, setStyleBrushOpen] = useState(false);
    const [styleGlowOpen, setStyleGlowOpen] = useState(false);

    const handPaintStyleModified =
      currentOverrideStylizedLayer.handPaintStyle !== undefined &&
      stylizedLayer.handPaintStyle !== baseStylizedLayer.handPaintStyle;
    const procSurfaceModified =
      currentOverrideStylizedLayer.proceduralSurface !== undefined &&
      stylizedLayer.proceduralSurface !== baseStylizedLayer.proceduralSurface;
    const topCoverColorModified =
      currentOverrideStylizedLayer.topCoverColor !== undefined &&
      isParamModified(stylizedLayer.topCoverColor, baseStylizedLayer.topCoverColor);
    const chippedUndercoatModified =
      currentOverrideStylizedLayer.chippedUndercoatColor !== undefined &&
      isParamModified(stylizedLayer.chippedUndercoatColor, baseStylizedLayer.chippedUndercoatColor);

    const curEmissiveGlow = stylizedLayer.emissiveGlowIntensity ?? 0;
    const baseEmissiveGlow = baseStylizedLayer.emissiveGlowIntensity ?? 0;
    const emissiveGlowModified =
      currentOverrideStylizedLayer.emissiveGlowIntensity !== undefined &&
      isParamModified(curEmissiveGlow, baseEmissiveGlow, 0.02);
    const curEmissiveColor =
      stylizedLayer.emissiveGlowColor ?? colorLayer.color ?? inheritedColorFallback;
    const baseEmissiveColor =
      baseStylizedLayer.emissiveGlowColor ?? baseColorLayer.color ?? inheritedColorFallback;
    const emissiveColorModified =
      currentOverrideStylizedLayer.emissiveGlowColor !== undefined &&
      isParamModified(curEmissiveColor, baseEmissiveColor);

    const sharedSliderCallbacks = {
      onSetField: onSetStylizedField,
      onResetField: onResetStylizedField,
      onBeginHistoryBatch,
      onEndHistoryBatch,
    };

    const showBrushScale =
      stylizedLayer.brushNormalStrength > 0.005 ||
      stylizedLayer.brushFacets > 0.005 ||
      stylizedLayer.paintedSpecular > 0.005 ||
      stylizedLayer.chromaticSplash > 0.005 ||
      stylizedLayer.chiselSculpt > 0.005 ||
      stylizedLayer.chippedPaint > 0.005;

    return (
      <section>
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
            <input
              type="checkbox"
              checked={stylizedLayer.enabled}
              onChange={(e) => onToggleEnabled(e.target.checked)}
              className="studio-check shrink-0"
              aria-label={title}
            />
            <span className="text-[15px] font-semibold text-[#f3f5f8] truncate">
              {title}
            </span>
          </label>
          <span className="text-[13px] text-[#9aa3b2] shrink-0">
            {stylizedLayer.enabled
              ? stylizedLayer.proceduralSurface !== 'none'
                ? PROCEDURAL_SURFACE_LABELS[stylizedLayer.proceduralSurface]
                : HAND_PAINT_STYLE_LABELS[stylizedLayer.handPaintStyle]
              : 'Выкл'}
          </span>
        </div>

        {stylizedLayer.enabled && (
          <div className="px-4 pb-4 space-y-3">
            {/* Collapsible Sub-group A: Поверхность, роспись и износ */}
            <div className="border-t border-white/[0.08] pt-2.5 space-y-2.5">
              <button
                type="button"
                onClick={() => setStyleSurfaceOpen((v) => !v)}
                className="w-full flex items-center justify-between text-[14px] font-medium text-[#f3f5f8] cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  {styleSurfaceOpen ? (
                    <ChevronDown className="w-4 h-4 text-[#9aa3b2]" strokeWidth={1.6} />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-[#9aa3b2]" strokeWidth={1.6} />
                  )}
                  <span>Роспись, фактура и износ</span>
                </span>
              </button>
              {styleSurfaceOpen && (
                <div className="space-y-3 pt-1">
                  {/* Single Hand-Paint Control */}
                  <StylizedSlider
                    {...sharedSliderCallbacks}
                    field="handPaintStrength"
                    label={handPaintLabel}
                    value={stylizedLayer.handPaintStrength}
                    baseValue={baseStylizedLayer.handPaintStrength}
                    overrideDefined={currentOverrideStylizedLayer.handPaintStrength !== undefined}
                  />

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#9aa3b2]">Стиль мазков</span>
                      <ParamResetButton
                        modified={handPaintStyleModified}
                        onReset={() => onResetStylizedField('handPaintStyle')}
                        label="Стиль мазков"
                        defaultLabel={HAND_PAINT_STYLE_LABELS[baseStylizedLayer.handPaintStyle]}
                        paramId="stylizedLayer.handPaintStyle"
                      />
                    </div>
                    <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                      {HAND_PAINT_STYLES.map((style) => {
                        const active = stylizedLayer.handPaintStyle === style;
                        return (
                          <button
                            key={style}
                            type="button"
                            onClick={() =>
                              onSetStylizedField(
                                'handPaintStyle',
                                style,
                                baseStylizedLayer.handPaintStyle,
                              )
                            }
                            className={`h-6 rounded-md text-[13px] font-medium transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#272c36] text-[#f3f5f8]'
                                : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                            }`}
                          >
                            {HAND_PAINT_STYLE_LABELS[style]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 6-chip procedural 3D pattern selector (hidden on faceted crystal slot) */}
                  {allowSurfaceDetail && (
                    <>
                      <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                        <div className="flex items-center justify-between text-[13px]">
                          <span className="text-[#9aa3b2]">Фактура поверхности</span>
                          <ParamResetButton
                            modified={procSurfaceModified}
                            onReset={() => onResetStylizedField('proceduralSurface')}
                            label="Паттерн фактуры"
                            defaultLabel={PROCEDURAL_SURFACE_LABELS[baseStylizedLayer.proceduralSurface]}
                            paramId="stylizedLayer.proceduralSurface"
                          />
                        </div>
                        <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                          {PROCEDURAL_SURFACE_TYPES.map((surface) => {
                            const active = stylizedLayer.proceduralSurface === surface;
                            return (
                              <button
                                key={surface}
                                type="button"
                                onClick={() =>
                                  onSetStylizedField(
                                    'proceduralSurface',
                                    surface,
                                    baseStylizedLayer.proceduralSurface,
                                  )
                                }
                                className={`h-6 px-1 rounded-md text-[13px] font-medium truncate transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-[#272c36] text-[#f3f5f8]'
                                    : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                                }`}
                              >
                                {PROCEDURAL_SURFACE_LABELS[surface]}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {stylizedLayer.proceduralSurface !== 'none' && (
                        <div className="grid grid-cols-2 gap-3">
                          <StylizedSlider
                            {...sharedSliderCallbacks}
                            field="surfaceStrength"
                            label="Сила фактуры"
                            value={stylizedLayer.surfaceStrength}
                            baseValue={baseStylizedLayer.surfaceStrength}
                            overrideDefined={currentOverrideStylizedLayer.surfaceStrength !== undefined}
                            widthClass="w-10"
                          />
                          <StylizedSlider
                            {...sharedSliderCallbacks}
                            field="surfaceScale"
                            label="Масштаб"
                            ariaLabel="Масштаб фактуры"
                            value={stylizedLayer.surfaceScale}
                            baseValue={baseStylizedLayer.surfaceScale}
                            overrideDefined={currentOverrideStylizedLayer.surfaceScale !== undefined}
                            min={0.25}
                            max={6}
                            step={0.05}
                            decimals={2}
                            displayScale={1}
                            suffix=""
                            epsilon={0.01}
                            widthClass="w-11"
                          />
                        </div>
                      )}
                    </>
                  )}

                  {/* Edge wear */}
                  <StylizedSlider
                    {...sharedSliderCallbacks}
                    field="edgeWear"
                    label="Подсветка граней"
                    value={stylizedLayer.edgeWear}
                    baseValue={baseStylizedLayer.edgeWear}
                    overrideDefined={currentOverrideStylizedLayer.edgeWear !== undefined}
                  />

                  {/* Upward-normal top cover (moss / snow) */}
                  <div className="space-y-2">
                    <StylizedSlider
                      {...sharedSliderCallbacks}
                      field="topCover"
                      label="Покрытие верха (мох/снег)"
                      ariaLabel="Покрытие верха"
                      value={stylizedLayer.topCover}
                      baseValue={baseStylizedLayer.topCover}
                      overrideDefined={currentOverrideStylizedLayer.topCover !== undefined}
                    />

                    {stylizedLayer.topCover > 0.005 && (
                      <div className="flex items-center justify-between gap-2 pl-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] text-[#9aa3b2]">Цвет покрытия</span>
                          <button
                            type="button"
                            onClick={() =>
                              onSetStylizedField(
                                'topCoverColor',
                                '#5e9c38',
                                baseStylizedLayer.topCoverColor,
                              )
                            }
                            className="w-3.5 h-3.5 rounded-[4px] bg-[#5e9c38] ring-1 ring-inset ring-white/25 hover:scale-110 transition-transform cursor-pointer"
                            title="Мох (#5e9c38)"
                            aria-label="Пресет цвета: мох"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              onSetStylizedField(
                                'topCoverColor',
                                '#f2f7ff',
                                baseStylizedLayer.topCoverColor,
                              )
                            }
                            className="w-3.5 h-3.5 rounded-[4px] bg-[#f2f7ff] ring-1 ring-inset ring-black/25 hover:scale-110 transition-transform cursor-pointer"
                            title="Снег (#f2f7ff)"
                            aria-label="Пресет цвета: снег"
                          />
                        </div>
                        <div className="flex items-center gap-1">
                          <ParamResetButton
                            modified={topCoverColorModified}
                            onReset={() => onResetStylizedField('topCoverColor')}
                            label="Цвет покрытия"
                            defaultLabel={baseStylizedLayer.topCoverColor.toLowerCase()}
                            paramId="stylizedLayer.topCoverColor"
                          />
                          <EditableHexColor
                            value={stylizedLayer.topCoverColor}
                            fallback={DEFAULT_TOP_COVER_HEX}
                            onChange={(v) =>
                              onSetStylizedField('topCoverColor', v, baseStylizedLayer.topCoverColor)
                            }
                            ariaLabel="Цвет покрытия"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Height gradient */}
                  <StylizedSlider
                    {...sharedSliderCallbacks}
                    field="heightGradient"
                    label="Градиент высоты"
                    value={stylizedLayer.heightGradient}
                    baseValue={baseStylizedLayer.heightGradient}
                    overrideDefined={currentOverrideStylizedLayer.heightGradient !== undefined}
                  />

                  {/* Architectural Height-Lerp Weathering: Ground Dampness, Rain Grime Drips & Macro Painterly Wash */}
                  {allowSurfaceDetail && (
                    <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
                      <div className="text-[13px] font-medium text-[#f3f5f8]">
                        Архитектурный везеринг
                      </div>
                      <StylizedSlider
                        {...sharedSliderCallbacks}
                        field="groundDampness"
                        label="Сырость цоколя (по швам)"
                        ariaLabel="Сырость цоколя"
                        value={stylizedLayer.groundDampness}
                        baseValue={baseStylizedLayer.groundDampness}
                        overrideDefined={currentOverrideStylizedLayer.groundDampness !== undefined}
                      />
                      <div className="grid grid-cols-2 gap-3">
                        <StylizedSlider
                          {...sharedSliderCallbacks}
                          field="grimeDrips"
                          label="Потёки дождя"
                          value={stylizedLayer.grimeDrips}
                          baseValue={baseStylizedLayer.grimeDrips}
                          overrideDefined={currentOverrideStylizedLayer.grimeDrips !== undefined}
                          widthClass="w-10"
                        />
                        <StylizedSlider
                          {...sharedSliderCallbacks}
                          field="macroWash"
                          label="Макро-отмывка"
                          value={stylizedLayer.macroWash}
                          baseValue={baseStylizedLayer.macroWash}
                          overrideDefined={currentOverrideStylizedLayer.macroWash !== undefined}
                          widthClass="w-10"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Collapsible Sub-group B: Мазки, блики и рельеф */}
            <div className="pt-2.5 border-t border-white/[0.08] space-y-2.5">
              <button
                type="button"
                onClick={() => setStyleBrushOpen((v) => !v)}
                className="w-full flex items-center justify-between text-[14px] font-medium text-[#f3f5f8] cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  {styleBrushOpen ? (
                    <ChevronDown className="w-4 h-4 text-[#9aa3b2]" strokeWidth={1.6} />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-[#9aa3b2]" strokeWidth={1.6} />
                  )}
                  <span>Мазки, блики и рельеф</span>
                </span>
              </button>
              {styleBrushOpen && (
                <div className="space-y-3 pt-1">
                  {allowSurfaceDetail && (
                    <>
                      <div className="text-[13px] font-medium text-[#f3f5f8]">
                        Мазки рельефа
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <StylizedSlider
                          {...sharedSliderCallbacks}
                          field="brushNormalStrength"
                          label="Рельеф кисти"
                          value={stylizedLayer.brushNormalStrength}
                          baseValue={baseStylizedLayer.brushNormalStrength}
                          overrideDefined={currentOverrideStylizedLayer.brushNormalStrength !== undefined}
                          widthClass="w-10"
                        />
                        <StylizedSlider
                          {...sharedSliderCallbacks}
                          field="brushFacets"
                          label="Плоскости"
                          ariaLabel="Плоскости мазков"
                          value={stylizedLayer.brushFacets}
                          baseValue={baseStylizedLayer.brushFacets}
                          overrideDefined={currentOverrideStylizedLayer.brushFacets !== undefined}
                          widthClass="w-10"
                        />
                      </div>

                      {showBrushScale && (
                        <StylizedSlider
                          {...sharedSliderCallbacks}
                          field="brushNormalScale"
                          label="Размер мазка"
                          value={stylizedLayer.brushNormalScale}
                          baseValue={baseStylizedLayer.brushNormalScale}
                          overrideDefined={currentOverrideStylizedLayer.brushNormalScale !== undefined}
                          min={0.25}
                          max={8}
                          step={0.05}
                          decimals={2}
                          displayScale={1}
                          suffix=""
                          epsilon={0.01}
                        />
                      )}

                      {/* Graphic Brush & Painted Specular */}
                      <div className="pt-2 border-t border-white/[0.08] space-y-2">
                        <div className="text-[13px] font-medium text-[#f3f5f8]">
                          Графичный мазок и блик
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <StylizedSlider
                            {...sharedSliderCallbacks}
                            field="paintedSpecular"
                            label="Рисованный блик"
                            value={stylizedLayer.paintedSpecular}
                            baseValue={baseStylizedLayer.paintedSpecular}
                            overrideDefined={currentOverrideStylizedLayer.paintedSpecular !== undefined}
                            widthClass="w-10"
                          />
                          <StylizedSlider
                            {...sharedSliderCallbacks}
                            field="chromaticSplash"
                            label="Цветовые акценты"
                            value={stylizedLayer.chromaticSplash}
                            baseValue={baseStylizedLayer.chromaticSplash}
                            overrideDefined={currentOverrideStylizedLayer.chromaticSplash !== undefined}
                            widthClass="w-10"
                          />
                        </div>
                      </div>

                      {/* Sculpted Clay, Chisel Marks & Chipped Paint */}
                      <div className="pt-2 border-t border-white/[0.08] space-y-2">
                        <div className="text-[13px] font-medium text-[#f3f5f8]">
                          Рельеф и сколы краски
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <StylizedSlider
                            {...sharedSliderCallbacks}
                            field="chiselSculpt"
                            label="Стамеска / Глина"
                            ariaLabel="Рельеф стамески"
                            value={stylizedLayer.chiselSculpt}
                            baseValue={baseStylizedLayer.chiselSculpt}
                            overrideDefined={currentOverrideStylizedLayer.chiselSculpt !== undefined}
                            widthClass="w-10"
                          />
                          <StylizedSlider
                            {...sharedSliderCallbacks}
                            field="chippedPaint"
                            label="Сколы краски"
                            value={stylizedLayer.chippedPaint}
                            baseValue={baseStylizedLayer.chippedPaint}
                            overrideDefined={currentOverrideStylizedLayer.chippedPaint !== undefined}
                            widthClass="w-10"
                          />
                        </div>
                        {stylizedLayer.chippedPaint > 0.005 && (
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13px] text-[#9aa3b2]">Цвет подложки скола</span>
                            <div className="flex items-center gap-1 shrink-0">
                              <ParamResetButton
                                modified={chippedUndercoatModified}
                                onReset={() => onResetStylizedField('chippedUndercoatColor')}
                                label="Цвет подложки скола"
                                defaultLabel={baseStylizedLayer.chippedUndercoatColor.toLowerCase()}
                                paramId="stylizedLayer.chippedUndercoatColor"
                              />
                              <EditableHexColor
                                value={stylizedLayer.chippedUndercoatColor}
                                fallback="#c9a67c"
                                compact
                                onChange={(hex) =>
                                  onSetStylizedField('chippedUndercoatColor', hex, baseStylizedLayer.chippedUndercoatColor)
                                }
                                ariaLabel="Цвет подложки скола"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Collapsible Sub-group C: Просвечивание, листва и свечение */}
            <div className="pt-2.5 border-t border-white/[0.08] space-y-2.5">
              <button
                type="button"
                onClick={() => setStyleGlowOpen((v) => !v)}
                className="w-full flex items-center justify-between text-[14px] font-medium text-[#f3f5f8] cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  {styleGlowOpen ? (
                    <ChevronDown className="w-4 h-4 text-[#9aa3b2]" strokeWidth={1.6} />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-[#9aa3b2]" strokeWidth={1.6} />
                  )}
                  <span>Просвечивание, листва и свечение</span>
                </span>
              </button>
              {styleGlowOpen && (
                <div className="space-y-3 pt-1">
                  <StylizedSlider
                    {...sharedSliderCallbacks}
                    field="translucency"
                    label="Просвечивание листвы"
                    value={stylizedLayer.translucency}
                    baseValue={baseStylizedLayer.translucency}
                    overrideDefined={currentOverrideStylizedLayer.translucency !== undefined}
                  />

                  {/* Foliage Tone Range (shown on foliage/grass slots & foliage elements) */}
                  {showFoliageToneRange && (
                    <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
                      <div className="text-[13px] font-medium text-[#f3f5f8]">
                        Диапазон тонов листвы
                      </div>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
                        <StylizedSlider
                          {...sharedSliderCallbacks}
                          field="foliageHueRange"
                          label="Разброс оттенка"
                          value={stylizedLayer.foliageHueRange}
                          baseValue={baseStylizedLayer.foliageHueRange}
                          overrideDefined={currentOverrideStylizedLayer.foliageHueRange !== undefined}
                          min={0}
                          max={0.25}
                          step={0.005}
                          decimals={0}
                          displayScale={360}
                          suffix="°"
                          epsilon={0.002}
                          compact
                          widthClass="w-10"
                          textClassName="text-[13px] text-[#f3f5f8]"
                        />
                        <StylizedSlider
                          {...sharedSliderCallbacks}
                          field="foliageSatRange"
                          label="Насыщенность"
                          ariaLabel="Разброс насыщенности"
                          value={stylizedLayer.foliageSatRange}
                          baseValue={baseStylizedLayer.foliageSatRange}
                          overrideDefined={currentOverrideStylizedLayer.foliageSatRange !== undefined}
                          min={0}
                          max={0.5}
                          step={0.02}
                          compact
                          widthClass="w-10"
                          textClassName="text-[13px] text-[#f3f5f8]"
                        />
                        <StylizedSlider
                          {...sharedSliderCallbacks}
                          field="foliageValRange"
                          label="Разброс яркости"
                          value={stylizedLayer.foliageValRange}
                          baseValue={baseStylizedLayer.foliageValRange}
                          overrideDefined={currentOverrideStylizedLayer.foliageValRange !== undefined}
                          min={0}
                          max={0.5}
                          step={0.02}
                          compact
                          widthClass="w-10"
                          textClassName="text-[13px] text-[#f3f5f8]"
                        />
                        <StylizedSlider
                          {...sharedSliderCallbacks}
                          field="foliageCrownGradient"
                          label="Градиент кроны"
                          value={stylizedLayer.foliageCrownGradient}
                          baseValue={baseStylizedLayer.foliageCrownGradient}
                          overrideDefined={currentOverrideStylizedLayer.foliageCrownGradient !== undefined}
                          compact
                          widthClass="w-10"
                          textClassName="text-[13px] text-[#f3f5f8]"
                        />
                      </div>
                    </div>
                  )}

                  {/* Layer 3 Emissive HDR Glow (triggers SelectiveBloomPass cleanly!) */}
                  <div className="pt-2 border-t border-white/[0.06] space-y-2">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2]">Свечение материала</span>
                        <div className="flex items-center gap-0.5">
                          <EditableNumber
                            value={curEmissiveGlow}
                            min={0}
                            max={4}
                            step={0.1}
                            decimals={1}
                            onChange={(v) => {
                              if (Math.abs(v - baseEmissiveGlow) <= 0.02) {
                                onResetStylizedField('emissiveGlowIntensity');
                              } else {
                                onPatchStylizedLayer({ emissiveGlowIntensity: v });
                              }
                            }}
                            ariaLabel="Свечение материала"
                          />
                          <ParamResetButton
                            modified={emissiveGlowModified}
                            onReset={() => onResetStylizedField('emissiveGlowIntensity')}
                            label="Свечение материала"
                            defaultLabel={baseEmissiveGlow.toFixed(1)}
                            paramId="stylizedLayer.emissiveGlowIntensity"
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={4}
                        step={0.1}
                        value={curEmissiveGlow}
                        style={{ '--slider-pct': `${(curEmissiveGlow / 4) * 100}%` } as React.CSSProperties}
                        onPointerDown={onBeginHistoryBatch}
                        onPointerUp={onEndHistoryBatch}
                        onBlur={onEndHistoryBatch}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (Math.abs(v - baseEmissiveGlow) <= 0.02) {
                            onResetStylizedField('emissiveGlowIntensity');
                          } else {
                            onPatchStylizedLayer({ emissiveGlowIntensity: v });
                          }
                        }}
                        className="studio-slider w-full"
                      />
                    </div>

                    {curEmissiveGlow > 0.01 && (
                      <div className="flex items-center justify-between gap-2 pl-1">
                        <span className="text-[13px] text-[#9aa3b2]">Цвет свечения</span>
                        <div className="flex items-center gap-1">
                          <ParamResetButton
                            modified={emissiveColorModified}
                            onReset={() => onResetStylizedField('emissiveGlowColor')}
                            label="Цвет свечения"
                            defaultLabel={baseEmissiveColor.toLowerCase()}
                            paramId="stylizedLayer.emissiveGlowColor"
                          />
                          <EditableHexColor
                            value={curEmissiveColor}
                            fallback="#ffbe55"
                            compact
                            onChange={(hex) =>
                              onPatchStylizedLayer({ emissiveGlowColor: hex })
                            }
                            ariaLabel="Цвет свечения"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    );
  },
);
