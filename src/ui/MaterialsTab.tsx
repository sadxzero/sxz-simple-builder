import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, Sparkles } from 'lucide-react';
import {
  DEFAULT_PALETTE,
  HAND_PAINT_STYLES,
  MATERIAL_SLOT_NAMES,
  type CustomMaterialOverride,
  type EnergyVfxParams,
  type HandPaintStyle,
  type MaterialSlotName,
} from '../types/blueprint';
import { createStylizedMaterialConfig } from '../engine/StylizedMaterials';
import { useStudioStore } from '../store/studioStore';
import { TexturePBRPanel } from './TexturePBRPanel';
import { ParamResetButton, isParamModified } from './ParamResetButton';
import { VfxPlaybackControls } from './VfxPlaybackControls';
import { EditableHexColor, EditableNumber } from './EditableNumber';

const SLOT_LABELS: Record<MaterialSlotName, string> = {
  wall: 'Стены',
  roof: 'Крыша',
  stone: 'Камень',
  trim: 'Отделка',
  wood: 'Дерево',
  glass: 'Стёкла',
  crystal: 'Кристалл',
  gold: 'Золото',
  foliage: 'Листва',
  grass: 'Трава',
  accent: 'Акцент',
};

const HAND_PAINT_STYLE_LABELS: Record<HandPaintStyle, string> = {
  combo: 'Комбо',
  brush: 'Мазки',
  hatch: 'Штрихи',
  halftone: 'Растр',
};

type MaterialEditScope = 'slot' | 'element';

interface PaletteSlotRowProps {
  slot: MaterialSlotName;
  swatch: string;
  isModified: boolean;
  isActive: boolean;
  onSelect: (slot: MaterialSlotName) => void;
}

const PaletteSlotRow: React.FC<PaletteSlotRowProps> = React.memo(
  ({ slot, swatch, isModified, isActive, onSelect }) => (
    <button
      type="button"
      onClick={() => onSelect(slot)}
      className={`flex items-center justify-between gap-2 h-8 px-2 rounded-lg text-[12px] transition-colors cursor-pointer ${
        isActive
          ? 'bg-[#262932] text-[#f2f3f5] ring-1 ring-inset ring-white/[0.10]'
          : 'text-[#9ea2ad] hover:bg-white/[0.04] hover:text-[#f2f3f5]'
      }`}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span
          className="w-3.5 h-3.5 rounded-[4px] ring-1 ring-inset ring-white/20 shrink-0"
          style={{ backgroundColor: swatch }}
        />
        <span className="truncate">{SLOT_LABELS[slot]}</span>
      </span>
      {isModified && (
        <span
          className="w-1.5 h-1.5 rounded-full bg-[#5b8ef0] shrink-0"
          title="Переопределён вручную"
        />
      )}
    </button>
  ),
);

export const MaterialsTab: React.FC = React.memo(() => {
  const [scope, setScope] = useState<MaterialEditScope>(() =>
    useStudioStore.getState().selectedElementId ? 'element' : 'slot',
  );
  const [activeSlot, setActiveSlot] = useState<MaterialSlotName>('wall');

  // Granular selectors — NEVER subscribe to full studioState or call mergeBlueprintWithStudioState!
  const blueprintPalette = useStudioStore((s) => s.blueprint?.palette);
  const blueprintDefaultMaterials = useStudioStore((s) => s.blueprint?.defaultMaterialOverrides);
  const blueprintElements = useStudioStore((s) => s.blueprint?.elements);
  const selectedElementId = useStudioStore((s) => s.selectedElementId);
  const materialOverrides = useStudioStore((s) => s.studioState?.materialOverrides);
  const globalHandPaintStyle = useStudioStore(
    (s) => s.studioState?.lighting.handPaintStyle ?? s.blueprint?.defaultLighting?.handPaintStyle ?? 'combo',
  );
  const selectedElementOverride = useStudioStore((s) =>
    selectedElementId ? s.studioState?.elementOverrides[selectedElementId] : undefined,
  );
  const userAddedElements = useStudioStore((s) =>
    selectedElementId ? s.studioState?.userAddedElements : undefined,
  );

  const setMaterialOverride = useStudioStore((s) => s.setMaterialOverride);
  const resetMaterialProperty = useStudioStore((s) => s.resetMaterialProperty);
  const setElementMaterialOverride = useStudioStore((s) => s.setElementMaterialOverride);
  const resetElementMaterialProperty = useStudioStore((s) => s.resetElementMaterialProperty);
  const applyElementOverride = useStudioStore((s) => s.applyElementOverride);
  const uploadTexture = useStudioStore((s) => s.uploadTexture);
  const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
  const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);

  // Automatically follow direct clicks on building objects while keeping manual Palette switching free
  const prevSelectedRef = useRef<string | null>(selectedElementId);
  useEffect(() => {
    if (selectedElementId !== prevSelectedRef.current) {
      prevSelectedRef.current = selectedElementId;
      if (selectedElementId) {
        setScope('element');
      } else {
        setScope('slot');
      }
    }
  }, [selectedElementId]);

  const selectedElement = useMemo(() => {
    if (!selectedElementId || selectedElementOverride?.deleted) return null;
    const base =
      blueprintElements?.find((e) => e.id === selectedElementId) ??
      userAddedElements?.find((e) => e.id === selectedElementId);
    if (!base) return null;
    return {
      id: base.id,
      name: selectedElementOverride?.name ?? base.name,
      type: base.type,
      materialSlot: base.materialSlot,
      colorOverride: base.colorOverride,
      baseParams: base.params as Record<string, unknown>,
      paramsPatch: selectedElementOverride?.paramsPatch,
      customMaterial: selectedElementOverride?.customMaterial,
    };
  }, [selectedElementId, selectedElementOverride, blueprintElements, userAddedElements]);

  const handleChangeTexture = useCallback(
    (nextTex: CustomMaterialOverride['texture']) => {
      const st = useStudioStore.getState();
      const sState = st.studioState;
      if (!sState) return;
      if (scope === 'element' && selectedElementId) {
        const cur = sState.elementOverrides[selectedElementId]?.customMaterial ?? {};
        st.setElementMaterialOverride(selectedElementId, { ...cur, texture: nextTex });
      } else {
        const cur = sState.materialOverrides[activeSlot] ?? {};
        st.setMaterialOverride(activeSlot, { ...cur, texture: nextTex });
      }
    },
    [scope, selectedElementId, activeSlot],
  );

  if (!blueprintPalette || !materialOverrides) {
    return <div className="p-4 text-[12px] text-[#686c77]">Загрузка материалов...</div>;
  }

  const effectiveScope: MaterialEditScope =
    scope === 'element' && selectedElement ? 'element' : 'slot';

  const effectiveSlot: MaterialSlotName =
    effectiveScope === 'element' && selectedElement
      ? (selectedElement.materialSlot ?? 'wall')
      : activeSlot;

  const isSelectedVfx =
    effectiveScope === 'element' && selectedElement?.type === 'energy_vfx';

  // Dedicated VFX inspector for procedural energy_vfx elements (instead of inert PBR controls)
  if (isSelectedVfx && selectedElement) {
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
      const merged = { ...(selectedElement.paramsPatch ?? {}), ...nextPatch };
      applyElementOverride(selectedElement.id, { paramsPatch: merged });
    };

    const resetVfxParam = (key: keyof EnergyVfxParams) => {
      const next = { ...(selectedElement.paramsPatch ?? {}) };
      delete next[key];
      applyElementOverride(selectedElement.id, {
        paramsPatch: Object.keys(next).length > 0 ? next : undefined,
        ...(key === 'color' ? { customMaterial: undefined } : {}),
      });
    };

    const hasAnyVfxEdit =
      Boolean(selectedElement.paramsPatch && Object.keys(selectedElement.paramsPatch).length > 0) ||
      Boolean(selectedElement.customMaterial?.color);

    return (
      <div className="divide-y divide-white/[0.08]">
        <section className="p-3 space-y-3">
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#111215] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setScope('slot')}
              className="h-7 rounded-md text-[12px] font-medium text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors cursor-pointer"
            >
              Палитра
            </button>
            <button
              type="button"
              onClick={() => setScope('element')}
              className="h-7 px-2 rounded-md text-[12px] font-medium truncate bg-[#262932] text-[#f2f3f5] cursor-pointer"
            >
              {selectedElement.name}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 py-0.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#f2f3f5] truncate">
                <Sparkles className="w-3.5 h-3.5 text-[#58c4ff] shrink-0" strokeWidth={1.6} />
                <span className="truncate">{selectedElement.name}</span>
              </div>
              <div className="text-[11px] text-[#686c77]">Процедурный VFX-эффект</div>
            </div>
            <span className="text-[10px] font-mono text-[#686c77] shrink-0">energy_vfx</span>
          </div>
        </section>

        <section className="p-3">
          <VfxPlaybackControls />
        </section>

        <section className="p-3 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] text-[#9ea2ad]">Цвет разряда</span>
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
            <span className="text-[12px] text-[#9ea2ad]">Цвет ядра</span>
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
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#9ea2ad]">Сила свечения</span>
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
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#9ea2ad]">Яркость подсветки</span>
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
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#9ea2ad]">Разряды</span>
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
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#9ea2ad]">Искры</span>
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
            onClick={() =>
              applyElementOverride(selectedElement.id, {
                paramsPatch: undefined,
                customMaterial: undefined,
              })
            }
            className="w-full flex items-center justify-center gap-1.5 h-8 rounded-lg text-[12px] font-medium bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors disabled:opacity-35 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Сбросить VFX</span>
          </button>
        </section>
      </div>
    );
  }

  const blueprintSlotDefault = blueprintDefaultMaterials?.[effectiveSlot];
  const inheritedSlotOverride: CustomMaterialOverride = {
    ...(blueprintSlotDefault ?? {}),
    ...(materialOverrides[effectiveSlot] ?? {}),
    texture: materialOverrides[effectiveSlot]?.texture ?? blueprintSlotDefault?.texture,
  };

  const currentOverride: CustomMaterialOverride =
    effectiveScope === 'element' && selectedElement
      ? (selectedElement.customMaterial ?? {})
      : inheritedSlotOverride;

  const userSlotOverride =
    effectiveScope === 'slot' ? materialOverrides[activeSlot] : undefined;

  const effectiveTexture =
    effectiveScope === 'element'
      ? (currentOverride.texture ?? inheritedSlotOverride.texture)
      : currentOverride.texture;
  const isTextureInherited =
    effectiveScope === 'element' && !currentOverride.texture && Boolean(inheritedSlotOverride.texture);

  const slotBaseColor =
    blueprintSlotDefault?.color ??
    blueprintPalette[effectiveSlot] ??
    DEFAULT_PALETTE[effectiveSlot];
  const slotSpec = createStylizedMaterialConfig(effectiveSlot, slotBaseColor);

  const defaultColor =
    effectiveScope === 'element' && selectedElement
      ? (inheritedSlotOverride.color ?? selectedElement.colorOverride ?? slotBaseColor)
      : slotBaseColor;
  const defaultRoughness =
    effectiveScope === 'element'
      ? (inheritedSlotOverride.roughness ?? effectiveTexture?.roughnessLevel ?? slotSpec.roughness)
      : (blueprintSlotDefault?.roughness ?? blueprintSlotDefault?.texture?.roughnessLevel ?? slotSpec.roughness);
  const defaultMetalness =
    effectiveScope === 'element'
      ? (inheritedSlotOverride.metalness ?? slotSpec.metalness)
      : (blueprintSlotDefault?.metalness ?? slotSpec.metalness);
  const defaultHandPaint =
    effectiveScope === 'element'
      ? (currentOverride.texture?.handPaintBlend ??
          inheritedSlotOverride.handPaintBlend ??
          inheritedSlotOverride.texture?.handPaintBlend ??
          1.0)
      : (blueprintSlotDefault?.handPaintBlend ??
          blueprintSlotDefault?.texture?.handPaintBlend ??
          1.0);
  const defaultHandPaintStyle: HandPaintStyle =
    effectiveScope === 'element'
      ? (inheritedSlotOverride.handPaintStyle ?? globalHandPaintStyle)
      : (blueprintSlotDefault?.handPaintStyle ?? globalHandPaintStyle);

  const currentColor = currentOverride.color ?? defaultColor;
  const currentRoughness = currentOverride.roughness ?? defaultRoughness;
  const currentMetalness = currentOverride.metalness ?? defaultMetalness;
  const currentHandPaint = currentOverride.handPaintBlend ?? defaultHandPaint;
  const currentHandPaintStyle = currentOverride.handPaintStyle ?? defaultHandPaintStyle;

  const activeOverrideForMod =
    effectiveScope === 'element' ? currentOverride : (userSlotOverride ?? {});

  const colorModified =
    activeOverrideForMod.color !== undefined && isParamModified(currentColor, defaultColor);
  const roughnessModified =
    activeOverrideForMod.roughness !== undefined &&
    isParamModified(currentRoughness, defaultRoughness, 0.005);
  const metalnessModified =
    activeOverrideForMod.metalness !== undefined &&
    isParamModified(currentMetalness, defaultMetalness, 0.005);
  const handPaintModified =
    activeOverrideForMod.handPaintBlend !== undefined &&
    isParamModified(currentHandPaint, defaultHandPaint, 0.005);
  const handPaintStyleModified =
    activeOverrideForMod.handPaintStyle !== undefined &&
    currentHandPaintStyle !== defaultHandPaintStyle;

  const updateCurrent = (patch: Partial<CustomMaterialOverride>) => {
    const base = effectiveScope === 'element' ? currentOverride : (userSlotOverride ?? {});
    const next: CustomMaterialOverride = { ...base, ...patch };
    if (effectiveScope === 'element' && selectedElement) {
      setElementMaterialOverride(selectedElement.id, next);
    } else {
      setMaterialOverride(activeSlot, next);
    }
  };

  const resetProperty = (prop: keyof CustomMaterialOverride) => {
    if (effectiveScope === 'element' && selectedElement) {
      resetElementMaterialProperty(selectedElement.id, prop);
    } else {
      resetMaterialProperty(activeSlot, prop);
    }
  };

  const resetCurrent = () => {
    if (effectiveScope === 'element' && selectedElement) {
      setElementMaterialOverride(selectedElement.id, null);
    } else {
      setMaterialOverride(activeSlot, null);
    }
  };

  const hasCustomOverride =
    effectiveScope === 'element'
      ? Object.keys(currentOverride).length > 0
      : Boolean(userSlotOverride && Object.keys(userSlotOverride).length > 0);

  return (
    <div className="divide-y divide-white/[0.08]">
      {/* Scope Switcher + Palette Grid */}
      <section className="p-3 space-y-3">
        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#111215] border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setScope('slot')}
            className={`h-7 rounded-md text-[12px] font-medium transition-colors cursor-pointer ${
              effectiveScope === 'slot'
                ? 'bg-[#262932] text-[#f2f3f5]'
                : 'text-[#9ea2ad] hover:text-[#f2f3f5]'
            }`}
          >
            Палитра
          </button>
          <button
            type="button"
            disabled={!selectedElement}
            onClick={() => setScope('element')}
            className={`h-7 px-2 rounded-md text-[12px] font-medium truncate transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
              effectiveScope === 'element'
                ? 'bg-[#262932] text-[#f2f3f5]'
                : 'text-[#9ea2ad] hover:text-[#f2f3f5]'
            }`}
            title={selectedElement ? selectedElement.name : 'Сначала выберите элемент'}
          >
            {selectedElement ? selectedElement.name : 'Элемент'}
          </button>
        </div>

        {effectiveScope === 'slot' ? (
          <div className="grid grid-cols-2 gap-1">
            {MATERIAL_SLOT_NAMES.map((slot) => {
              const swatch =
                materialOverrides[slot]?.color ??
                blueprintPalette[slot] ??
                DEFAULT_PALETTE[slot];
              const isModified = Boolean(materialOverrides[slot]);
              return (
                <PaletteSlotRow
                  key={slot}
                  slot={slot}
                  swatch={swatch}
                  isModified={isModified}
                  isActive={slot === activeSlot}
                  onSelect={setActiveSlot}
                />
              );
            })}
          </div>
        ) : (
          selectedElement && (
            <div className="flex items-center justify-between gap-2 py-0.5">
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-[#f2f3f5] truncate">
                  {selectedElement.name}
                </div>
                <div className="text-[11px] text-[#686c77]">
                  Локальный материал · слот «{SLOT_LABELS[effectiveSlot]}»
                </div>
              </div>
              <span className="text-[10px] font-mono text-[#686c77] shrink-0">
                {selectedElement.type}
              </span>
            </div>
          )
        )}
      </section>

      {/* Surface Parameters */}
      <section className="p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] text-[#9ea2ad]">Базовый цвет</span>
          <div className="flex items-center gap-1.5">
            <ParamResetButton
              modified={colorModified}
              onReset={() => resetProperty('color')}
              label="Базовый цвет"
              defaultLabel={defaultColor.toLowerCase()}
              paramId="material.color"
            />
            <EditableHexColor
              value={currentColor}
              fallback="#f3e6cf"
              onChange={(color) => updateCurrent({ color })}
              ariaLabel="Базовый цвет"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#9ea2ad]">Шероховатость</span>
            <div className="flex items-center gap-0.5">
              <EditableNumber
                value={currentRoughness}
                min={0}
                max={1}
                step={0.02}
                decimals={2}
                onChange={(roughness) => updateCurrent({ roughness })}
                ariaLabel="Шероховатость"
              />
              <ParamResetButton
                modified={roughnessModified}
                onReset={() => resetProperty('roughness')}
                label="Шероховатость"
                defaultLabel={defaultRoughness.toFixed(2)}
                paramId="material.roughness"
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
            onPointerDown={beginHistoryBatch}
            onPointerUp={endHistoryBatch}
            onBlur={endHistoryBatch}
            onChange={(e) => updateCurrent({ roughness: parseFloat(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#9ea2ad]">Металличность</span>
            <div className="flex items-center gap-0.5">
              <EditableNumber
                value={currentMetalness}
                min={0}
                max={1}
                step={0.02}
                decimals={2}
                onChange={(metalness) => updateCurrent({ metalness })}
                ariaLabel="Металличность"
              />
              <ParamResetButton
                modified={metalnessModified}
                onReset={() => resetProperty('metalness')}
                label="Металличность"
                defaultLabel={defaultMetalness.toFixed(2)}
                paramId="material.metalness"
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
            onPointerDown={beginHistoryBatch}
            onPointerUp={endHistoryBatch}
            onBlur={endHistoryBatch}
            onChange={(e) => updateCurrent({ metalness: parseFloat(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#9ea2ad]">Стилизация Hand-Paint</span>
            <div className="flex items-center gap-0.5">
              <EditableNumber
                value={currentHandPaint}
                min={0}
                max={1}
                step={0.05}
                decimals={0}
                displayScale={100}
                suffix="%"
                onChange={(handPaintBlend) => updateCurrent({ handPaintBlend })}
                ariaLabel="Стилизация Hand-Paint"
              />
              <ParamResetButton
                modified={handPaintModified}
                onReset={() => resetProperty('handPaintBlend')}
                label="Стилизация Hand-Paint"
                defaultLabel={`${Math.round(defaultHandPaint * 100)}%`}
                paramId="material.handPaintBlend"
              />
            </div>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={currentHandPaint}
            style={{ '--slider-pct': `${currentHandPaint * 100}%` } as React.CSSProperties}
            onPointerDown={beginHistoryBatch}
            onPointerUp={endHistoryBatch}
            onBlur={endHistoryBatch}
            onChange={(e) => updateCurrent({ handPaintBlend: parseFloat(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#9ea2ad]">Характер мазков</span>
            <ParamResetButton
              modified={handPaintStyleModified}
              onReset={() => resetProperty('handPaintStyle')}
              label="Характер мазков"
              defaultLabel={HAND_PAINT_STYLE_LABELS[defaultHandPaintStyle]}
              paramId="material.handPaintStyle"
            />
          </div>
          <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-[#111215] border border-white/[0.08]">
            {HAND_PAINT_STYLES.map((style) => {
              const active = currentHandPaintStyle === style;
              return (
                <button
                  key={style}
                  type="button"
                  onClick={() => updateCurrent({ handPaintStyle: style })}
                  className={`h-6 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#262932] text-[#f2f3f5]'
                      : 'text-[#9ea2ad] hover:text-[#f2f3f5]'
                  }`}
                >
                  {HAND_PAINT_STYLE_LABELS[style]}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Auto-PBR Texture Uploader & 5-Tile Map Strip */}
      <div>
        {isTextureInherited && (
          <div className="px-3 pt-2.5 text-[10.5px] text-[#7a8294]">
            Унаследована текстура слота «{SLOT_LABELS[effectiveSlot]}» (изменения применятся только к элементу)
          </div>
        )}
        <TexturePBRPanel
          targetKey={
            effectiveScope === 'element' && selectedElement ? selectedElement.id : activeSlot
          }
          altKeys={
            effectiveScope === 'element' && selectedElement
              ? [
                  `slot:${effectiveSlot}`,
                  `element:${selectedElement.id}`,
                  `${selectedElement.id}:${effectiveSlot}`,
                ]
              : [`slot:${activeSlot}`]
          }
          texture={effectiveTexture}
          onChangeTexture={handleChangeTexture}
          onUploadFile={uploadTexture}
          onBeginBatch={beginHistoryBatch}
          onEndBatch={endHistoryBatch}
        />
      </div>

      {/* Reset Action */}
      <section className="p-3">
        <button
          type="button"
          disabled={!hasCustomOverride}
          onClick={resetCurrent}
          className="w-full flex items-center justify-center gap-1.5 h-8 rounded-lg text-[12px] font-medium bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors disabled:opacity-35 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span>Сбросить материал</span>
        </button>
      </section>
    </div>
  );
});
