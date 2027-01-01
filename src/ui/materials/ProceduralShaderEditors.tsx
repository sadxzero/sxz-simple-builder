import React from 'react';
import { RotateCcw, Sparkles, Sun, Waves } from 'lucide-react';
import {
  LIGHT_GLOW_STYLES,
  LightGlowParamsSchema,
  PARTICLE_VFX_STYLES,
  ParticleVfxParamsSchema,
  WaterSurfaceParamsSchema,
  type ElementOverride,
  type EnergyVfxParams,
  type LightGlowParams,
  type ParticleVfxParams,
  type WaterSurfaceParams,
} from '../../types/blueprint';
import { EditableHexColor, EditableNumber } from '../EditableNumber';
import { ParamResetButton, isParamModified } from '../ParamResetButton';
import { VfxPlaybackControls } from '../VfxPlaybackControls';
import {
  LIGHT_GLOW_STYLE_LABELS,
  PARTICLE_VFX_STYLE_LABELS,
  WATER_SHAPE_LABELS,
  type SelectedMaterialElement,
} from './materialHelpers';

export interface ProceduralShaderEditorProps {
  selectedElement: SelectedMaterialElement;
  targetElements?: SelectedMaterialElement[];
  groupTitle?: string;
  applyElementOverride: (elementId: string, patch: Partial<ElementOverride>) => void;
  patchElementsParams?: (
    elementIds: string[],
    patch: Record<string, unknown> | null,
    opts?: { resetKeys?: string[]; clearCustomMaterial?: boolean },
  ) => void;
  beginHistoryBatch: () => void;
  endHistoryBatch: () => void;
  headerSlot: React.ReactNode;
  shaderTabsSlot?: React.ReactNode;
}

function createShaderBatchOps(
  selectedElement: SelectedMaterialElement,
  targetElements: SelectedMaterialElement[] | undefined,
  applyElementOverride: (elementId: string, patch: Partial<ElementOverride>) => void,
  patchElementsParams: ProceduralShaderEditorProps['patchElementsParams'],
) {
  const targets = targetElements && targetElements.length > 0 ? targetElements : [selectedElement];
  const ids = targets.map((el) => el.id);
  const isBatch = targets.length > 1;

  const updateParam = (nextPatch: Record<string, unknown>) => {
    if (patchElementsParams) {
      patchElementsParams(ids, nextPatch);
      return;
    }
    for (const el of targets) {
      applyElementOverride(el.id, {
        paramsPatch: { ...(el.paramsPatch ?? {}), ...nextPatch },
      });
    }
  };

  const resetParam = (key: string, clearCustomMaterial: boolean = false) => {
    if (patchElementsParams) {
      patchElementsParams(ids, {}, { resetKeys: [key], clearCustomMaterial });
      return;
    }
    for (const el of targets) {
      const next = { ...(el.paramsPatch ?? {}) };
      delete next[key];
      applyElementOverride(el.id, {
        paramsPatch: Object.keys(next).length > 0 ? next : undefined,
        ...(clearCustomMaterial ? { customMaterial: undefined } : {}),
      });
    }
  };

  const resetAll = (clearCustomMaterial: boolean = false) => {
    if (patchElementsParams) {
      patchElementsParams(ids, null, { clearCustomMaterial });
      return;
    }
    for (const el of targets) {
      applyElementOverride(el.id, {
        paramsPatch: undefined,
        ...(clearCustomMaterial ? { customMaterial: undefined } : {}),
      });
    }
  };

  const hasAnyEdit = (checkCustomColor: boolean = false) =>
    targets.some(
      (el) =>
        Boolean(el.paramsPatch && Object.keys(el.paramsPatch).length > 0) ||
        (checkCustomColor && Boolean(el.customMaterial?.color)),
    );

  return { targets, count: targets.length, isBatch, updateParam, resetParam, resetAll, hasAnyEdit };
}

export const EnergyVfxEditor: React.FC<ProceduralShaderEditorProps> = ({
  selectedElement,
  targetElements,
  groupTitle,
  applyElementOverride,
  patchElementsParams,
  beginHistoryBatch,
  endHistoryBatch,
  headerSlot,
  shaderTabsSlot,
}) => {
  const batch = createShaderBatchOps(
    selectedElement,
    targetElements,
    applyElementOverride,
    patchElementsParams,
  );
  const baseVfx = selectedElement.baseParams as Partial<EnergyVfxParams>;
  const patch = (selectedElement.paramsPatch ?? {}) as Partial<EnergyVfxParams>;
  const defaultVfxColor = baseVfx.color ?? selectedElement.colorOverride ?? '#3dbbff';
  const defaultCoreColor = baseVfx.coreColor ?? '#eefcff';
  const defaultGlow = baseVfx.glowOpacity ?? 0.78;
  const defaultLight = baseVfx.lightIntensity ?? 3.2;
  const defaultBolts = baseVfx.boltCount ?? 10;
  const defaultSparks = baseVfx.sparkCount ?? 18;

  const curColor = patch.color ?? selectedElement.customMaterial?.color ?? defaultVfxColor;
  const curCore = patch.coreColor ?? defaultCoreColor;
  const curGlow = patch.glowOpacity ?? defaultGlow;
  const curLight = patch.lightIntensity ?? defaultLight;
  const curBolts = patch.boltCount ?? defaultBolts;
  const curSparks = patch.sparkCount ?? defaultSparks;

  const updateVfxParam = (nextPatch: Partial<EnergyVfxParams>) => {
    batch.updateParam(nextPatch as Record<string, unknown>);
  };

  const resetVfxParam = (key: keyof EnergyVfxParams) => {
    batch.resetParam(key, key === 'color');
  };

  const hasAnyVfxEdit = batch.hasAnyEdit(true);

  return (
    <div className="divide-y divide-white/[0.08]">
      {headerSlot}
      {shaderTabsSlot}
      <section className="p-3 space-y-3">
        <div className="flex items-center justify-between gap-2 py-0.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#f3f5f8] truncate">
              <Sparkles className="w-3.5 h-3.5 text-[#58c4ff] shrink-0" strokeWidth={1.6} />
              <span className="truncate">
                {batch.isBatch ? (groupTitle ?? `Энергия (${batch.count} шт.)`) : selectedElement.name}
              </span>
            </div>
            <div className="text-[13px] text-[#9aa3b2]">
              {batch.isBatch
                ? `Общие настройки VFX · ${batch.count} шт.`
                : 'Процедурный VFX-эффект'}
            </div>
          </div>
          <span className="text-[13px] tabular-nums text-[#9aa3b2] shrink-0">energy_vfx</span>
        </div>
      </section>

      <section className="p-3">
        <VfxPlaybackControls />
      </section>

      <section className="p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] text-[#9aa3b2]">Цвет разряда</span>
          <div className="flex items-center gap-1.5">
            <ParamResetButton
              modified={isParamModified(curColor, defaultVfxColor)}
              onReset={() => resetVfxParam('color')}
              label="Цвет разряда"
              defaultLabel={defaultVfxColor.toLowerCase()}
              paramId="vfx.color"
            />
            <EditableHexColor
              value={curColor}
              fallback="#3dbbff"
              onChange={(color) => updateVfxParam({ color })}
              ariaLabel="Цвет разряда"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] text-[#9aa3b2]">Цвет ядра</span>
          <div className="flex items-center gap-1.5">
            <ParamResetButton
              modified={isParamModified(curCore, defaultCoreColor)}
              onReset={() => resetVfxParam('coreColor')}
              label="Цвет ядра"
              defaultLabel={defaultCoreColor.toLowerCase()}
              paramId="vfx.coreColor"
            />
            <EditableHexColor
              value={curCore}
              fallback="#ffffff"
              onChange={(coreColor) => updateVfxParam({ coreColor })}
              ariaLabel="Цвет ядра"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[13px]">
            <span className="text-[#9aa3b2]">Сила свечения</span>
            <div className="flex items-center gap-0.5">
              <EditableNumber
                value={curGlow}
                min={0.05}
                max={1}
                step={0.05}
                decimals={0}
                displayScale={100}
                suffix="%"
                onChange={(glowOpacity) => updateVfxParam({ glowOpacity })}
                ariaLabel="Сила свечения"
              />
              <ParamResetButton
                modified={isParamModified(curGlow, defaultGlow, 0.01)}
                onReset={() => resetVfxParam('glowOpacity')}
                label="Сила свечения"
                defaultLabel={`${Math.round(defaultGlow * 100)}%`}
                paramId="vfx.glowOpacity"
              />
            </div>
          </div>
          <input
            type="range"
            min={0.05}
            max={1}
            step={0.05}
            value={curGlow}
            style={{ '--slider-pct': `${((curGlow - 0.05) / 0.95) * 100}%` } as React.CSSProperties}
            onPointerDown={beginHistoryBatch}
            onPointerUp={endHistoryBatch}
            onBlur={endHistoryBatch}
            onChange={(e) => updateVfxParam({ glowOpacity: parseFloat(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[13px]">
            <span className="text-[#9aa3b2]">Яркость подсветки</span>
            <div className="flex items-center gap-0.5">
              <EditableNumber
                value={curLight}
                min={0}
                max={8}
                step={0.2}
                decimals={1}
                onChange={(lightIntensity) => updateVfxParam({ lightIntensity })}
                ariaLabel="Яркость подсветки"
              />
              <ParamResetButton
                modified={isParamModified(curLight, defaultLight, 0.05)}
                onReset={() => resetVfxParam('lightIntensity')}
                label="Яркость подсветки"
                defaultLabel={defaultLight.toFixed(1)}
                paramId="vfx.lightIntensity"
              />
            </div>
          </div>
          <input
            type="range"
            min={0}
            max={8}
            step={0.2}
            value={curLight}
            style={{ '--slider-pct': `${(curLight / 8) * 100}%` } as React.CSSProperties}
            onPointerDown={beginHistoryBatch}
            onPointerUp={endHistoryBatch}
            onBlur={endHistoryBatch}
            onChange={(e) => updateVfxParam({ lightIntensity: parseFloat(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[13px]">
              <span className="text-[#9aa3b2]">Разряды</span>
              <div className="flex items-center gap-0.5">
                <EditableNumber
                  value={curBolts}
                  min={1}
                  max={20}
                  step={1}
                  decimals={0}
                  onChange={(v) => updateVfxParam({ boltCount: Math.round(v) })}
                  ariaLabel="Разряды"
                  widthClass="w-10"
                />
                <ParamResetButton
                  modified={curBolts !== defaultBolts}
                  onReset={() => resetVfxParam('boltCount')}
                  label="Разряды"
                  defaultLabel={String(defaultBolts)}
                  paramId="vfx.boltCount"
                />
              </div>
            </div>
            <input
              type="range"
              min={1}
              max={20}
              step={1}
              value={curBolts}
              style={{ '--slider-pct': `${((curBolts - 1) / 19) * 100}%` } as React.CSSProperties}
              onPointerDown={beginHistoryBatch}
              onPointerUp={endHistoryBatch}
              onBlur={endHistoryBatch}
              onChange={(e) => updateVfxParam({ boltCount: parseInt(e.target.value, 10) })}
              className="studio-slider w-full"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[13px]">
              <span className="text-[#9aa3b2]">Искры</span>
              <div className="flex items-center gap-0.5">
                <EditableNumber
                  value={curSparks}
                  min={0}
                  max={50}
                  step={1}
                  decimals={0}
                  onChange={(v) => updateVfxParam({ sparkCount: Math.round(v) })}
                  ariaLabel="Искры"
                  widthClass="w-10"
                />
                <ParamResetButton
                  modified={curSparks !== defaultSparks}
                  onReset={() => resetVfxParam('sparkCount')}
                  label="Искры"
                  defaultLabel={String(defaultSparks)}
                  paramId="vfx.sparkCount"
                />
              </div>
            </div>
            <input
              type="range"
              min={0}
              max={50}
              step={2}
              value={curSparks}
              style={{ '--slider-pct': `${(curSparks / 50) * 100}%` } as React.CSSProperties}
              onPointerDown={beginHistoryBatch}
              onPointerUp={endHistoryBatch}
              onBlur={endHistoryBatch}
              onChange={(e) => updateVfxParam({ sparkCount: parseInt(e.target.value, 10) })}
              className="studio-slider w-full"
            />
          </div>
        </div>
      </section>

      <section className="p-3">
        <button
          type="button"
          disabled={!hasAnyVfxEdit}
          onClick={() => batch.resetAll(true)}
          className="w-full flex items-center justify-center gap-1.5 h-8 rounded-lg text-[13px] font-medium bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span>{batch.isBatch ? `Сбросить весь VFX (${batch.count})` : 'Сбросить VFX'}</span>
        </button>
      </section>
    </div>
  );
};

export const WaterSurfaceEditor: React.FC<ProceduralShaderEditorProps> = ({
  selectedElement,
  targetElements,
  groupTitle,
  applyElementOverride,
  patchElementsParams,
  beginHistoryBatch,
  endHistoryBatch,
  headerSlot,
  shaderTabsSlot,
}) => {
  const batch = createShaderBatchOps(
    selectedElement,
    targetElements,
    applyElementOverride,
    patchElementsParams,
  );
  const baseWater = WaterSurfaceParamsSchema.parse(selectedElement.baseParams ?? {});
  const patch = (selectedElement.paramsPatch ?? {}) as Partial<WaterSurfaceParams>;
  const curShape = patch.shape ?? baseWater.shape;
  const curShallow = patch.shallowColor ?? baseWater.shallowColor;
  const curDeep = patch.deepColor ?? baseWater.deepColor;
  const curFoam = patch.foamColor ?? baseWater.foamColor;
  const curOpacity = patch.opacity ?? baseWater.opacity;
  const curFoamWidth = patch.foamWidth ?? baseWater.foamWidth;
  const curWaveScale = patch.waveScale ?? baseWater.waveScale;
  const curWaveSpeed = patch.waveSpeed ?? baseWater.waveSpeed;
  const curCaustics = patch.causticsStrength ?? baseWater.causticsStrength;
  const curSparkle = patch.sparkleStrength ?? baseWater.sparkleStrength;

  const updateWaterParam = (nextPatch: Partial<WaterSurfaceParams>) => {
    batch.updateParam(nextPatch as Record<string, unknown>);
  };

  const resetWaterParam = (key: keyof WaterSurfaceParams) => {
    batch.resetParam(key);
  };

  const hasWaterEdit = batch.hasAnyEdit(false);

  const waterSliders: Array<{
    key: 'opacity' | 'foamWidth' | 'waveScale' | 'waveSpeed' | 'causticsStrength' | 'sparkleStrength';
    label: string;
    val: number;
    def: number;
    min: number;
    max: number;
    step: number;
    decimals: number;
    scale?: number;
    suffix?: string;
  }> = [
    { key: 'opacity', label: 'Прозрачность', val: curOpacity, def: baseWater.opacity, min: 0.15, max: 1, step: 0.02, decimals: 0, scale: 100, suffix: '%' },
    { key: 'foamWidth', label: 'Ширина пены', val: curFoamWidth, def: baseWater.foamWidth, min: 0, max: 0.5, step: 0.02, decimals: 2 },
    { key: 'causticsStrength', label: 'Каустика', val: curCaustics, def: baseWater.causticsStrength, min: 0, max: 1.5, step: 0.05, decimals: 2 },
    { key: 'sparkleStrength', label: 'Блики-искры', val: curSparkle, def: baseWater.sparkleStrength, min: 0, max: 1.5, step: 0.05, decimals: 2 },
    { key: 'waveScale', label: 'Масштаб волн', val: curWaveScale, def: baseWater.waveScale, min: 0.3, max: 6, step: 0.1, decimals: 1 },
    { key: 'waveSpeed', label: 'Скорость волн', val: curWaveSpeed, def: baseWater.waveSpeed, min: 0, max: 4, step: 0.1, decimals: 1 },
  ];

  return (
    <div className="divide-y divide-white/[0.08]">
      {headerSlot}
      {shaderTabsSlot}
      <section className="p-3 space-y-3">
        <div className="flex items-center justify-between gap-2 py-0.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#f3f5f8] truncate">
              <Waves className="w-3.5 h-3.5 text-[#52e1ff] shrink-0" strokeWidth={1.6} />
              <span className="truncate">
                {batch.isBatch ? (groupTitle ?? `Вода (${batch.count} шт.)`) : selectedElement.name}
              </span>
            </div>
            <div className="text-[13px] text-[#9aa3b2]">
              {batch.isBatch
                ? `Общие настройки воды · ${batch.count} шт.`
                : 'Стилизованный шейдер воды'}
            </div>
          </div>
          <span className="text-[13px] tabular-nums text-[#9aa3b2] shrink-0">water_surface</span>
        </div>
        <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
          {(['pond', 'pool', 'waterfall'] as const).map((shape) => (
            <button
              key={shape}
              type="button"
              onClick={() => updateWaterParam({ shape })}
              className={`h-6 rounded-md text-[13px] font-medium transition-colors cursor-pointer ${
                curShape === shape
                  ? 'bg-[#272c36] text-[#f3f5f8]'
                  : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
              }`}
            >
              {WATER_SHAPE_LABELS[shape]}
            </button>
          ))}
        </div>
      </section>

      <section className="p-3">
        <VfxPlaybackControls />
      </section>

      <section className="p-3 space-y-2.5">
        {[
          { key: 'shallowColor' as const, label: 'Мелководье', val: curShallow, def: baseWater.shallowColor },
          { key: 'deepColor' as const, label: 'Глубина', val: curDeep, def: baseWater.deepColor },
          { key: 'foamColor' as const, label: 'Пена и блики', val: curFoam, def: baseWater.foamColor },
        ].map((c) => (
          <div key={c.key} className="flex items-center justify-between gap-2">
            <span className="text-[13px] text-[#9aa3b2]">{c.label}</span>
            <div className="flex items-center gap-1.5">
              <ParamResetButton
                modified={isParamModified(c.val, c.def)}
                onReset={() => resetWaterParam(c.key)}
                label={c.label}
                defaultLabel={c.def.toLowerCase()}
                paramId={`water.${c.key}`}
              />
              <EditableHexColor
                value={c.val}
                fallback={c.def}
                onChange={(hex) => updateWaterParam({ [c.key]: hex })}
                ariaLabel={c.label}
              />
            </div>
          </div>
        ))}

        <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 pt-1">
          {waterSliders.map((s) => {
            const pct = ((s.val - s.min) / (s.max - s.min)) * 100;
            return (
              <div key={s.key} className="space-y-1">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#9aa3b2] truncate">{s.label}</span>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <EditableNumber
                      value={s.val}
                      min={s.min}
                      max={s.max}
                      step={s.step}
                      decimals={s.decimals}
                      displayScale={s.scale ?? 1}
                      suffix={s.suffix}
                      onChange={(v) => updateWaterParam({ [s.key]: v })}
                      ariaLabel={s.label}
                      widthClass="w-11"
                      textClassName="text-[13px] text-[#f3f5f8]"
                    />
                    <ParamResetButton
                      modified={isParamModified(s.val, s.def, 0.005)}
                      onReset={() => resetWaterParam(s.key)}
                      label={s.label}
                      defaultLabel={
                        s.scale ? `${Math.round(s.def * s.scale)}${s.suffix ?? ''}` : s.def.toFixed(s.decimals)
                      }
                      paramId={`water.${s.key}`}
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={s.min}
                  max={s.max}
                  step={s.step}
                  value={s.val}
                  style={{ '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties}
                  onPointerDown={beginHistoryBatch}
                  onPointerUp={endHistoryBatch}
                  onBlur={endHistoryBatch}
                  onChange={(e) => updateWaterParam({ [s.key]: parseFloat(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>
            );
          })}
        </div>
      </section>

      <section className="p-3">
        <button
          type="button"
          disabled={!hasWaterEdit}
          onClick={() => batch.resetAll(false)}
          className="w-full flex items-center justify-center gap-1.5 h-8 rounded-lg text-[13px] font-medium bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span>{batch.isBatch ? `Сбросить всю воду (${batch.count})` : 'Сбросить воду'}</span>
        </button>
      </section>
    </div>
  );
};

export const LightGlowEditor: React.FC<ProceduralShaderEditorProps> = ({
  selectedElement,
  targetElements,
  groupTitle,
  applyElementOverride,
  patchElementsParams,
  beginHistoryBatch,
  endHistoryBatch,
  headerSlot,
  shaderTabsSlot,
}) => {
  const batch = createShaderBatchOps(
    selectedElement,
    targetElements,
    applyElementOverride,
    patchElementsParams,
  );
  const baseGlow = LightGlowParamsSchema.parse(selectedElement.baseParams ?? {});
  const patch = (selectedElement.paramsPatch ?? {}) as Partial<LightGlowParams>;
  const curStyle = patch.style ?? baseGlow.style;
  const curColor = patch.color ?? baseGlow.color;
  const curCore = patch.coreColor ?? baseGlow.coreColor;
  const curRadius = patch.radius ?? baseGlow.radius;
  const curIntensity = patch.intensity ?? baseGlow.intensity;
  const curOpacity = patch.haloOpacity ?? baseGlow.haloOpacity;
  const curPulseSpeed = patch.pulseSpeed ?? baseGlow.pulseSpeed;
  const curPulseAmount = patch.pulseAmount ?? baseGlow.pulseAmount;
  const curCastLight = patch.castPointLight ?? baseGlow.castPointLight;
  const curLightIntensity = patch.lightIntensity ?? baseGlow.lightIntensity;
  const curLightDistance = patch.lightDistance ?? baseGlow.lightDistance;

  const updateGlowParam = (nextPatch: Partial<LightGlowParams>) => {
    batch.updateParam(nextPatch as Record<string, unknown>);
  };

  const resetGlowParam = (key: keyof LightGlowParams) => {
    batch.resetParam(key);
  };

  const hasGlowEdit = batch.hasAnyEdit(false);

  const glowSliders: Array<{
    key: 'radius' | 'intensity' | 'haloOpacity' | 'pulseSpeed' | 'pulseAmount';
    label: string;
    val: number;
    def: number;
    min: number;
    max: number;
    step: number;
    decimals: number;
    scale?: number;
    suffix?: string;
  }> = [
    { key: 'radius', label: 'Радиус', val: curRadius, def: baseGlow.radius, min: 0.1, max: 3, step: 0.05, decimals: 2 },
    { key: 'intensity', label: 'Яркость HDR', val: curIntensity, def: baseGlow.intensity, min: 0.1, max: 5, step: 0.1, decimals: 1 },
    { key: 'haloOpacity', label: 'Плотность ореола', val: curOpacity, def: baseGlow.haloOpacity, min: 0.05, max: 1, step: 0.05, decimals: 0, scale: 100, suffix: '%' },
    { key: 'pulseSpeed', label: 'Скорость пульса', val: curPulseSpeed, def: baseGlow.pulseSpeed, min: 0, max: 6, step: 0.1, decimals: 1 },
    { key: 'pulseAmount', label: 'Амплитуда пульса', val: curPulseAmount, def: baseGlow.pulseAmount, min: 0, max: 0.8, step: 0.02, decimals: 0, scale: 100, suffix: '%' },
  ];

  return (
    <div className="divide-y divide-white/[0.08]">
      {headerSlot}
      {shaderTabsSlot}
      <section className="p-3 space-y-3">
        <div className="flex items-center justify-between gap-2 py-0.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#f3f5f8] truncate">
              <Sun className="w-3.5 h-3.5 text-[#ffbe55] shrink-0" strokeWidth={1.6} />
              <span className="truncate">
                {batch.isBatch ? (groupTitle ?? `Свечение (${batch.count} шт.)`) : selectedElement.name}
              </span>
            </div>
            <div className="text-[13px] text-[#9aa3b2]">
              {batch.isBatch
                ? `Общие настройки свечения · ${batch.count} шт.`
                : 'Объёмное свечение (Glow)'}
            </div>
          </div>
          <span className="text-[13px] tabular-nums text-[#9aa3b2] shrink-0">light_glow</span>
        </div>
        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
          {LIGHT_GLOW_STYLES.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => updateGlowParam({ style: st })}
              className={`h-6 rounded-md text-[13px] font-medium transition-colors cursor-pointer ${
                curStyle === st
                  ? 'bg-[#272c36] text-[#f3f5f8]'
                  : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
              }`}
            >
              {LIGHT_GLOW_STYLE_LABELS[st]}
            </button>
          ))}
        </div>
      </section>

      <section className="p-3">
        <VfxPlaybackControls />
      </section>

      <section className="p-3 space-y-2.5">
        {[
          { key: 'color' as const, label: 'Цвет ореола', val: curColor, def: baseGlow.color },
          { key: 'coreColor' as const, label: 'Цвет ядра', val: curCore, def: baseGlow.coreColor },
        ].map((c) => (
          <div key={c.key} className="flex items-center justify-between gap-2">
            <span className="text-[13px] text-[#9aa3b2]">{c.label}</span>
            <div className="flex items-center gap-1.5">
              <ParamResetButton
                modified={isParamModified(c.val, c.def)}
                onReset={() => resetGlowParam(c.key)}
                label={c.label}
                defaultLabel={c.def.toLowerCase()}
                paramId={`lightGlow.${c.key}`}
              />
              <EditableHexColor
                value={c.val}
                fallback={c.def}
                onChange={(hex) => updateGlowParam({ [c.key]: hex })}
                ariaLabel={c.label}
              />
            </div>
          </div>
        ))}

        <div className="space-y-2.5 pt-1">
          {glowSliders.map((s) => {
            const pct = ((s.val - s.min) / (s.max - s.min)) * 100;
            return (
              <div key={s.key} className="space-y-1">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#9aa3b2] truncate">{s.label}</span>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <EditableNumber
                      value={s.val}
                      min={s.min}
                      max={s.max}
                      step={s.step}
                      decimals={s.decimals}
                      displayScale={s.scale ?? 1}
                      suffix={s.suffix}
                      onChange={(v) => updateGlowParam({ [s.key]: v })}
                      ariaLabel={s.label}
                    />
                    <ParamResetButton
                      modified={isParamModified(s.val, s.def, 0.005)}
                      onReset={() => resetGlowParam(s.key)}
                      label={s.label}
                      defaultLabel={
                        s.scale ? `${Math.round(s.def * s.scale)}${s.suffix ?? ''}` : s.def.toFixed(s.decimals)
                      }
                      paramId={`lightGlow.${s.key}`}
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={s.min}
                  max={s.max}
                  step={s.step}
                  value={s.val}
                  style={{ '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties}
                  onPointerDown={beginHistoryBatch}
                  onPointerUp={endHistoryBatch}
                  onBlur={endHistoryBatch}
                  onChange={(e) => updateGlowParam({ [s.key]: parseFloat(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>
            );
          })}
        </div>

        <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-[13px] text-[#f3f5f8]">Точечный свет (PointLight)</span>
            <input
              type="checkbox"
              checked={curCastLight}
              onChange={(e) => updateGlowParam({ castPointLight: e.target.checked })}
              className="studio-check"
            />
          </label>
          {curCastLight && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#9aa3b2]">Сила</span>
                  <div className="flex items-center gap-0.5">
                    <EditableNumber
                      value={curLightIntensity}
                      min={0}
                      max={10}
                      step={0.1}
                      decimals={1}
                      onChange={(v) => updateGlowParam({ lightIntensity: v })}
                      ariaLabel="Сила точечного света"
                      widthClass="w-10"
                    />
                    <ParamResetButton
                      modified={isParamModified(curLightIntensity, baseGlow.lightIntensity, 0.05)}
                      onReset={() => resetGlowParam('lightIntensity')}
                      label="Сила света"
                      defaultLabel={baseGlow.lightIntensity.toFixed(1)}
                      paramId="lightGlow.lightIntensity"
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={0.1}
                  value={curLightIntensity}
                  style={{ '--slider-pct': `${(curLightIntensity / 10) * 100}%` } as React.CSSProperties}
                  onPointerDown={beginHistoryBatch}
                  onPointerUp={endHistoryBatch}
                  onBlur={endHistoryBatch}
                  onChange={(e) => updateGlowParam({ lightIntensity: parseFloat(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#9aa3b2]">Дистанция</span>
                  <div className="flex items-center gap-0.5">
                    <EditableNumber
                      value={curLightDistance}
                      min={0.5}
                      max={15}
                      step={0.25}
                      decimals={1}
                      onChange={(v) => updateGlowParam({ lightDistance: v })}
                      ariaLabel="Дистанция света"
                      widthClass="w-10"
                    />
                    <ParamResetButton
                      modified={isParamModified(curLightDistance, baseGlow.lightDistance, 0.05)}
                      onReset={() => resetGlowParam('lightDistance')}
                      label="Дистанция света"
                      defaultLabel={baseGlow.lightDistance.toFixed(1)}
                      paramId="lightGlow.lightDistance"
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={15}
                  step={0.25}
                  value={curLightDistance}
                  style={{ '--slider-pct': `${((curLightDistance - 0.5) / 14.5) * 100}%` } as React.CSSProperties}
                  onPointerDown={beginHistoryBatch}
                  onPointerUp={endHistoryBatch}
                  onBlur={endHistoryBatch}
                  onChange={(e) => updateGlowParam({ lightDistance: parseFloat(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="p-3">
        <button
          type="button"
          disabled={!hasGlowEdit}
          onClick={() => batch.resetAll(false)}
          className="w-full flex items-center justify-center gap-1.5 h-8 rounded-lg text-[13px] font-medium bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span>{batch.isBatch ? `Сбросить всё свечение (${batch.count})` : 'Сбросить свечение'}</span>
        </button>
      </section>
    </div>
  );
};

export const ParticleVfxEditor: React.FC<ProceduralShaderEditorProps> = ({
  selectedElement,
  targetElements,
  groupTitle,
  applyElementOverride,
  patchElementsParams,
  beginHistoryBatch,
  endHistoryBatch,
  headerSlot,
  shaderTabsSlot,
}) => {
  const batch = createShaderBatchOps(
    selectedElement,
    targetElements,
    applyElementOverride,
    patchElementsParams,
  );
  const basePart = ParticleVfxParamsSchema.parse(selectedElement.baseParams ?? {});
  const patch = (selectedElement.paramsPatch ?? {}) as Partial<ParticleVfxParams>;
  const curStyle = patch.style ?? basePart.style;
  const curCount = patch.count ?? basePart.count;
  const curAreaRadius = patch.areaRadius ?? basePart.areaRadius;
  const curAreaHeight = patch.areaHeight ?? basePart.areaHeight;
  const curSize = patch.size ?? basePart.size;
  const curSpeed = patch.speed ?? basePart.speed;
  const curColor = patch.color ?? basePart.color;
  const curSecondary = patch.secondaryColor ?? basePart.secondaryColor;
  const curOpacity = patch.opacity ?? basePart.opacity;
  const curWindX = patch.windX ?? basePart.windX;
  const curWindZ = patch.windZ ?? basePart.windZ;

  const updatePartParam = (nextPatch: Partial<ParticleVfxParams>) => {
    batch.updateParam(nextPatch as Record<string, unknown>);
  };

  const resetPartParam = (key: keyof ParticleVfxParams) => {
    batch.resetParam(key);
  };

  const hasPartEdit = batch.hasAnyEdit(false);

  const partSliders: Array<{
    key: 'count' | 'size' | 'speed' | 'opacity' | 'areaRadius' | 'areaHeight' | 'windX' | 'windZ';
    label: string;
    val: number;
    def: number;
    min: number;
    max: number;
    step: number;
    decimals: number;
    roundInt?: boolean;
    scale?: number;
    suffix?: string;
  }> = [
    { key: 'count', label: 'Количество', val: curCount, def: basePart.count, min: 4, max: 200, step: 2, decimals: 0, roundInt: true },
    { key: 'size', label: 'Размер', val: curSize, def: basePart.size, min: 0.04, max: 0.8, step: 0.02, decimals: 2 },
    { key: 'speed', label: 'Скорость', val: curSpeed, def: basePart.speed, min: 0.1, max: 4, step: 0.1, decimals: 1 },
    { key: 'opacity', label: 'Прозрачность', val: curOpacity, def: basePart.opacity, min: 0.1, max: 1, step: 0.05, decimals: 0, scale: 100, suffix: '%' },
    { key: 'areaRadius', label: 'Радиус зоны', val: curAreaRadius, def: basePart.areaRadius, min: 0.2, max: 8, step: 0.1, decimals: 1 },
    { key: 'areaHeight', label: 'Высота зоны', val: curAreaHeight, def: basePart.areaHeight, min: 0.2, max: 6, step: 0.1, decimals: 1 },
    { key: 'windX', label: 'Ветер X', val: curWindX, def: basePart.windX, min: -2, max: 2, step: 0.05, decimals: 2 },
    { key: 'windZ', label: 'Ветер Z', val: curWindZ, def: basePart.windZ, min: -2, max: 2, step: 0.05, decimals: 2 },
  ];

  return (
    <div className="divide-y divide-white/[0.08]">
      {headerSlot}
      {shaderTabsSlot}
      <section className="p-3 space-y-3">
        <div className="flex items-center justify-between gap-2 py-0.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#f3f5f8] truncate">
              <Sparkles className="w-3.5 h-3.5 text-[#ffd966] shrink-0" strokeWidth={1.6} />
              <span className="truncate">
                {batch.isBatch ? (groupTitle ?? `Частицы (${batch.count} шт.)`) : selectedElement.name}
              </span>
            </div>
            <div className="text-[13px] text-[#9aa3b2]">
              {batch.isBatch
                ? `Общие настройки частиц · ${batch.count} шт.`
                : 'GPU-шейдер частиц'}
            </div>
          </div>
          <span className="text-[13px] tabular-nums text-[#9aa3b2] shrink-0">particle_vfx</span>
        </div>
        <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
          {PARTICLE_VFX_STYLES.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => updatePartParam({ style: st })}
              className={`h-6 px-1 rounded-md text-[13px] font-medium truncate transition-colors cursor-pointer ${
                curStyle === st
                  ? 'bg-[#272c36] text-[#f3f5f8]'
                  : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
              }`}
            >
              {PARTICLE_VFX_STYLE_LABELS[st]}
            </button>
          ))}
        </div>
      </section>

      <section className="p-3">
        <VfxPlaybackControls />
      </section>

      <section className="p-3 space-y-2.5">
        {[
          { key: 'color' as const, label: 'Основной цвет', val: curColor, def: basePart.color },
          { key: 'secondaryColor' as const, label: 'Второй цвет', val: curSecondary, def: basePart.secondaryColor },
        ].map((c) => (
          <div key={c.key} className="flex items-center justify-between gap-2">
            <span className="text-[13px] text-[#9aa3b2]">{c.label}</span>
            <div className="flex items-center gap-1.5">
              <ParamResetButton
                modified={isParamModified(c.val, c.def)}
                onReset={() => resetPartParam(c.key)}
                label={c.label}
                defaultLabel={c.def.toLowerCase()}
                paramId={`particleVfx.${c.key}`}
              />
              <EditableHexColor
                value={c.val}
                fallback={c.def}
                onChange={(hex) => updatePartParam({ [c.key]: hex })}
                ariaLabel={c.label}
              />
            </div>
          </div>
        ))}

        <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 pt-1">
          {partSliders.map((s) => {
            const pct = ((s.val - s.min) / (s.max - s.min)) * 100;
            return (
              <div key={s.key} className="space-y-1">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#9aa3b2] truncate">{s.label}</span>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <EditableNumber
                      value={s.val}
                      min={s.min}
                      max={s.max}
                      step={s.step}
                      decimals={s.decimals}
                      displayScale={s.scale ?? 1}
                      suffix={s.suffix}
                      onChange={(v) =>
                        updatePartParam({ [s.key]: s.roundInt ? Math.round(v) : v })
                      }
                      ariaLabel={s.label}
                      widthClass="w-11"
                      textClassName="text-[13px] text-[#f3f5f8]"
                    />
                    <ParamResetButton
                      modified={isParamModified(s.val, s.def, 0.005)}
                      onReset={() => resetPartParam(s.key)}
                      label={s.label}
                      defaultLabel={
                        s.scale
                          ? `${Math.round(s.def * s.scale)}${s.suffix ?? ''}`
                          : s.roundInt
                            ? String(Math.round(s.def))
                            : s.def.toFixed(s.decimals)
                      }
                      paramId={`particleVfx.${s.key}`}
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={s.min}
                  max={s.max}
                  step={s.step}
                  value={s.val}
                  style={{ '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties}
                  onPointerDown={beginHistoryBatch}
                  onPointerUp={endHistoryBatch}
                  onBlur={endHistoryBatch}
                  onChange={(e) => {
                    const num = parseFloat(e.target.value);
                    updatePartParam({ [s.key]: s.roundInt ? Math.round(num) : num });
                  }}
                  className="studio-slider w-full"
                />
              </div>
            );
          })}
        </div>
      </section>

      <section className="p-3">
        <button
          type="button"
          disabled={!hasPartEdit}
          onClick={() => batch.resetAll(false)}
          className="w-full flex items-center justify-center gap-1.5 h-8 rounded-lg text-[13px] font-medium bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span>{batch.isBatch ? `Сбросить все частицы (${batch.count})` : 'Сбросить частицы'}</span>
        </button>
      </section>
    </div>
  );
};
