import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RotateCcw,
  Sparkles,
  Waves,
  Layers,
  Folder,
  Pencil,
  Check,
  ChevronRight,
  ChevronDown,
} from 'lucide-react';
import {
  DEFAULT_PALETTE,
  HAND_PAINT_STYLES,
  MATERIAL_SLOT_NAMES,
  PROCEDURAL_SURFACE_TYPES,
  WaterSurfaceParamsSchema,
  type CustomMaterialOverride,
  type EnergyVfxParams,
  type HandPaintStyle,
  type MaterialSlotName,
  type ProceduralSurfaceType,
  type WaterSurfaceParams,
} from '../types/blueprint';
import {
  collectAllGroupMemberIds,
  getElementGroupChainIds,
  getGroupAncestorChain,
  isCategoryGroupId,
  mergeGroupChainMaterials,
  resolveEffectiveGroups,
} from '../engine/groupTransform';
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

const PROCEDURAL_SURFACE_LABELS: Record<ProceduralSurfaceType, string> = {
  none: 'Выкл',
  wood_grain: 'Дерево',
  stone_moss: 'Камень',
  plaster_stucco: 'Штукатурка',
  bark: 'Кора',
  shingle_grain: 'Черепица',
};

const DEFAULT_TOP_COVER_HEX = '#5e9c38';

/**
 * Decides whether a procedural surface edit matches its inherited baseline
 * (so we clear the sparse override instead of leaving behind a ghost edit)
 * or differs from the baseline (so we explicitly store the override, including
 * an explicit `'none'` override when a parent group/slot has a non-'none' pattern).
 */
export function computeProceduralOverrideAction<T extends string | number>(
  nextVal: T,
  defaultVal: T,
  epsilon: number = 0.005,
): 'reset' | 'update' {
  if (typeof nextVal === 'number' && typeof defaultVal === 'number') {
    return Math.abs(nextVal - defaultVal) <= epsilon ? 'reset' : 'update';
  }
  return String(nextVal).toLowerCase() === String(defaultVal).toLowerCase()
    ? 'reset'
    : 'update';
}

const WATER_SHAPE_LABELS: Record<WaterSurfaceParams['shape'], string> = {
  pond: 'Пруд',
  pool: 'Бассейн',
  waterfall: 'Водопад',
};

type MaterialEditScope = 'slot' | 'element' | 'group';

interface PaletteSlotRowProps {
  slot: MaterialSlotName;
  label: string;
  swatch: string;
  isModified: boolean;
  isActive: boolean;
  onSelect: (slot: MaterialSlotName) => void;
  onDoubleClick?: (slot: MaterialSlotName) => void;
}

const PaletteSlotRow: React.FC<PaletteSlotRowProps> = React.memo(
  ({ slot, label, swatch, isModified, isActive, onSelect, onDoubleClick }) => (
    <button
      type="button"
      onClick={() => onSelect(slot)}
      onDoubleClick={() => onDoubleClick?.(slot)}
      className={`flex items-center justify-between gap-2 h-8 px-2 rounded-lg text-[12px] transition-colors cursor-pointer ${
        isActive
          ? 'bg-[#262932] text-[#f2f3f5] ring-1 ring-inset ring-white/[0.10]'
          : 'text-[#9ea2ad] hover:bg-white/[0.04] hover:text-[#f2f3f5]'
      }`}
      title={`${label} (${slot}) · двойной клик — переименовать`}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span
          className="w-3.5 h-3.5 rounded-[4px] ring-1 ring-inset ring-white/20 shrink-0"
          style={{ backgroundColor: swatch }}
        />
        <span className="truncate">{label}</span>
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
  const [scope, setScope] = useState<MaterialEditScope>(() => {
    const st = useStudioStore.getState();
    if (st.selectedGroupId) return 'group';
    if (st.selectedElementId) return 'element';
    return 'slot';
  });
  const [activeSlot, setActiveSlot] = useState<MaterialSlotName>('wall');
  const [editingSlotLabel, setEditingSlotLabel] = useState(false);
  const [slotLabelDraft, setSlotLabelDraft] = useState('');
  const [procSectionOpen, setProcSectionOpen] = useState(false);

  // Granular selectors — NEVER subscribe to full studioState or call mergeBlueprintWithStudioState!
  const blueprint = useStudioStore((s) => s.blueprint);
  const blueprintPalette = blueprint?.palette;
  const blueprintDefaultMaterials = blueprint?.defaultMaterialOverrides;
  const blueprintDefaultLabels = blueprint?.defaultMaterialLabels;
  const blueprintElements = blueprint?.elements;
  const selectedElementId = useStudioStore((s) => s.selectedElementId);
  const selectedGroupId = useStudioStore((s) => s.selectedGroupId);
  const materialOverrides = useStudioStore((s) => s.studioState?.materialOverrides);
  const studioMaterialLabels = useStudioStore((s) => s.studioState?.materialLabels);
  const elementOverrides = useStudioStore((s) => s.studioState?.elementOverrides);
  const userGroups = useStudioStore((s) => s.studioState?.groups);
  const globalHandPaintStyle = useStudioStore(
    (s) => s.studioState?.lighting.handPaintStyle ?? s.blueprint?.defaultLighting?.handPaintStyle ?? 'combo',
  );
  const selectedElementOverride = selectedElementId ? elementOverrides?.[selectedElementId] : undefined;
  const userAddedElements = useStudioStore((s) =>
    selectedElementId || selectedGroupId ? s.studioState?.userAddedElements : undefined,
  );

  const globalPainterlyLighting = useStudioStore(
    (s) => s.studioState?.lighting.painterlyLighting ?? 0,
  );
  const setMaterialLabel = useStudioStore((s) => s.setMaterialLabel);
  const setMaterialOverride = useStudioStore((s) => s.setMaterialOverride);
  const resetMaterialProperty = useStudioStore((s) => s.resetMaterialProperty);
  const setElementMaterialOverride = useStudioStore((s) => s.setElementMaterialOverride);
  const resetElementMaterialProperty = useStudioStore((s) => s.resetElementMaterialProperty);
  const setGroupMaterialOverride = useStudioStore((s) => s.setGroupMaterialOverride);
  const resetGroupMaterialProperty = useStudioStore((s) => s.resetGroupMaterialProperty);
  const applyElementOverride = useStudioStore((s) => s.applyElementOverride);
  const uploadTexture = useStudioStore((s) => s.uploadTexture);
  const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
  const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);

  const getSlotLabel = useCallback(
    (slot: MaterialSlotName) =>
      studioMaterialLabels?.[slot] ?? blueprintDefaultLabels?.[slot] ?? SLOT_LABELS[slot],
    [studioMaterialLabels, blueprintDefaultLabels],
  );

  const getDefaultSlotLabel = useCallback(
    (slot: MaterialSlotName) => blueprintDefaultLabels?.[slot] ?? SLOT_LABELS[slot],
    [blueprintDefaultLabels],
  );

  // Automatically follow direct clicks on building objects / groups while keeping manual Palette switching free
  const prevTargetKeyRef = useRef<string>(
    selectedGroupId ? `g:${selectedGroupId}` : selectedElementId ? `e:${selectedElementId}` : '',
  );
  useEffect(() => {
    const nextKey = selectedGroupId
      ? `g:${selectedGroupId}`
      : selectedElementId
        ? `e:${selectedElementId}`
        : '';
    if (nextKey !== prevTargetKeyRef.current) {
      prevTargetKeyRef.current = nextKey;
      if (selectedGroupId) setScope('group');
      else if (selectedElementId) setScope('element');
      else setScope('slot');
    }
  }, [selectedElementId, selectedGroupId]);

  useEffect(() => {
    setEditingSlotLabel(false);
  }, [activeSlot]);

  const effectiveGroupsInfo = useMemo(() => {
    if (!blueprint || !elementOverrides || (!selectedGroupId && !selectedElementId)) {
      return resolveEffectiveGroups(null, null);
    }
    return resolveEffectiveGroups(blueprint, {
      elementOverrides,
      groups: userGroups ?? {},
      userAddedElements: userAddedElements ?? [],
    } as Parameters<typeof resolveEffectiveGroups>[1]);
  }, [blueprint, elementOverrides, userGroups, userAddedElements, selectedGroupId, selectedElementId]);

  const selectedGroup = useMemo(() => {
    if (!selectedGroupId) return null;
    return effectiveGroupsInfo.groups[selectedGroupId] ?? null;
  }, [selectedGroupId, effectiveGroupsInfo]);

  const selectedGroupMemberIds = useMemo(() => {
    if (!selectedGroup) return [];
    return collectAllGroupMemberIds(selectedGroup.id, effectiveGroupsInfo.groups);
  }, [selectedGroup, effectiveGroupsInfo]);

  const selectedElement = useMemo(() => {
    if (selectedGroupId || !selectedElementId || selectedElementOverride?.deleted) return null;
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
      baseCustomMaterial: base.customMaterial,
      paramsPatch: selectedElementOverride?.paramsPatch,
      customMaterial: selectedElementOverride?.customMaterial,
    };
  }, [selectedGroupId, selectedElementId, selectedElementOverride, blueprintElements, userAddedElements]);

  const ancestorGroupsForElement = useMemo(() => {
    if (!selectedElement) return [];
    const chainIds = getElementGroupChainIds(
      selectedElement.id,
      effectiveGroupsInfo.elementImmediateGroup,
      effectiveGroupsInfo.groups,
    );
    return chainIds
      .map((gid) => effectiveGroupsInfo.groups[gid])
      .filter((g): g is NonNullable<typeof g> => Boolean(g));
  }, [selectedElement, effectiveGroupsInfo]);

  const ancestorGroupsAboveSelectedGroup = useMemo(() => {
    if (!selectedGroup) return [];
    const chain = getGroupAncestorChain(selectedGroup.id, effectiveGroupsInfo.groups);
    return chain.slice(0, -1);
  }, [selectedGroup, effectiveGroupsInfo]);

  const groupBaseSlot = useMemo<MaterialSlotName>(() => {
    if (!selectedGroup) return activeSlot;
    for (const mid of selectedGroupMemberIds) {
      const el =
        blueprintElements?.find((e) => e.id === mid) ??
        userAddedElements?.find((e) => e.id === mid);
      if (el?.materialSlot) return el.materialSlot;
    }
    return 'wall';
  }, [selectedGroup, selectedGroupMemberIds, blueprintElements, userAddedElements, activeSlot]);

  const handleChangeTexture = useCallback(
    (nextTex: CustomMaterialOverride['texture']) => {
      const st = useStudioStore.getState();
      const sState = st.studioState;
      if (!sState) return;
      if (scope === 'group' && selectedGroupId) {
        const eff = resolveEffectiveGroups(st.blueprint, sState);
        const cur = eff.groups[selectedGroupId]?.customMaterial ?? {};
        st.setGroupMaterialOverride(selectedGroupId, { ...cur, texture: nextTex });
      } else if (scope === 'element' && selectedElementId) {
        const cur = sState.elementOverrides[selectedElementId]?.customMaterial ?? {};
        st.setElementMaterialOverride(selectedElementId, { ...cur, texture: nextTex });
      } else {
        const cur = sState.materialOverrides[activeSlot] ?? {};
        st.setMaterialOverride(activeSlot, { ...cur, texture: nextTex });
      }
    },
    [scope, selectedGroupId, selectedElementId, activeSlot],
  );

  if (!blueprintPalette || !materialOverrides) {
    return <div className="p-4 text-[12px] text-[#686c77]">Загрузка материалов...</div>;
  }

  const effectiveScope: MaterialEditScope =
    scope === 'group' && selectedGroup
      ? 'group'
      : scope === 'element' && selectedElement
        ? 'element'
        : 'slot';

  const effectiveSlot: MaterialSlotName =
    effectiveScope === 'group'
      ? groupBaseSlot
      : effectiveScope === 'element' && selectedElement
        ? (selectedElement.materialSlot ?? 'wall')
        : activeSlot;

  const isSelectedVfx =
    effectiveScope === 'element' && selectedElement?.type === 'energy_vfx';
  const isSelectedWater =
    effectiveScope === 'element' && selectedElement?.type === 'water_surface';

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

  // Dedicated stylized water shader inspector for water_surface elements
  if (isSelectedWater && selectedElement) {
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
      applyElementOverride(selectedElement.id, {
        paramsPatch: { ...(selectedElement.paramsPatch ?? {}), ...nextPatch },
      });
    };

    const resetWaterParam = (key: keyof WaterSurfaceParams) => {
      const next = { ...(selectedElement.paramsPatch ?? {}) };
      delete next[key];
      applyElementOverride(selectedElement.id, {
        paramsPatch: Object.keys(next).length > 0 ? next : undefined,
      });
    };

    const hasWaterEdit = Boolean(
      selectedElement.paramsPatch && Object.keys(selectedElement.paramsPatch).length > 0,
    );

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
                <Waves className="w-3.5 h-3.5 text-[#52e1ff] shrink-0" strokeWidth={1.6} />
                <span className="truncate">{selectedElement.name}</span>
              </div>
              <div className="text-[11px] text-[#686c77]">Стилизованный шейдер воды</div>
            </div>
            <span className="text-[10px] font-mono text-[#686c77] shrink-0">water_surface</span>
          </div>
          <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#111215] border border-white/[0.08]">
            {(['pond', 'pool', 'waterfall'] as const).map((shape) => (
              <button
                key={shape}
                type="button"
                onClick={() => updateWaterParam({ shape })}
                className={`h-6 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  curShape === shape
                    ? 'bg-[#262932] text-[#f2f3f5]'
                    : 'text-[#9ea2ad] hover:text-[#f2f3f5]'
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
              <span className="text-[12px] text-[#9ea2ad]">{c.label}</span>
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
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="text-[#9ea2ad] truncate">{s.label}</span>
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
                        textClassName="text-[10.5px] text-[#f2f3f5]"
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
            onClick={() => applyElementOverride(selectedElement.id, { paramsPatch: undefined })}
            className="w-full flex items-center justify-center gap-1.5 h-8 rounded-lg text-[12px] font-medium bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors disabled:opacity-35 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Сбросить воду</span>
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
  const ancestorChainMatForElement = mergeGroupChainMaterials(
    selectedElement?.baseCustomMaterial
      ? [{ customMaterial: selectedElement.baseCustomMaterial }, ...ancestorGroupsForElement]
      : ancestorGroupsForElement,
  );
  const ancestorChainMatForGroup = mergeGroupChainMaterials(ancestorGroupsAboveSelectedGroup);
  const inheritedGroupOverride: CustomMaterialOverride =
    effectiveScope === 'element' && ancestorChainMatForElement
      ? {
          ...inheritedSlotOverride,
          ...ancestorChainMatForElement,
          texture: ancestorChainMatForElement.texture ?? inheritedSlotOverride.texture,
        }
      : effectiveScope === 'group' && ancestorChainMatForGroup
        ? {
            ...inheritedSlotOverride,
            ...ancestorChainMatForGroup,
            texture: ancestorChainMatForGroup.texture ?? inheritedSlotOverride.texture,
          }
        : inheritedSlotOverride;

  const currentOverride: CustomMaterialOverride =
    effectiveScope === 'group' && selectedGroup
      ? (selectedGroup.customMaterial ?? {})
      : effectiveScope === 'element' && selectedElement
        ? (selectedElement.customMaterial ?? {})
        : inheritedSlotOverride;

  const userSlotOverride =
    effectiveScope === 'slot' ? materialOverrides[activeSlot] : undefined;

  const effectiveTexture =
    effectiveScope === 'group'
      ? (currentOverride.texture ?? inheritedGroupOverride.texture)
      : effectiveScope === 'element'
        ? (currentOverride.texture ?? inheritedGroupOverride.texture)
        : currentOverride.texture;
  const isTextureInherited =
    (effectiveScope === 'group' && !currentOverride.texture && Boolean(inheritedGroupOverride.texture)) ||
    (effectiveScope === 'element' && !currentOverride.texture && Boolean(inheritedGroupOverride.texture));

  const slotBaseColor =
    blueprintSlotDefault?.color ??
    blueprintPalette[effectiveSlot] ??
    DEFAULT_PALETTE[effectiveSlot];
  const slotSpec = createStylizedMaterialConfig(effectiveSlot, slotBaseColor);

  const defaultColor =
    effectiveScope === 'group'
      ? (inheritedGroupOverride.color ?? slotBaseColor)
      : effectiveScope === 'element' && selectedElement
        ? (inheritedGroupOverride.color ?? selectedElement.colorOverride ?? slotBaseColor)
        : slotBaseColor;
  const defaultRoughness =
    effectiveScope === 'group'
      ? (inheritedGroupOverride.roughness ?? effectiveTexture?.roughnessLevel ?? slotSpec.roughness)
      : effectiveScope === 'element'
        ? (inheritedGroupOverride.roughness ?? effectiveTexture?.roughnessLevel ?? slotSpec.roughness)
        : (blueprintSlotDefault?.roughness ?? blueprintSlotDefault?.texture?.roughnessLevel ?? slotSpec.roughness);
  const defaultMetalness =
    effectiveScope === 'group'
      ? (inheritedGroupOverride.metalness ?? slotSpec.metalness)
      : effectiveScope === 'element'
        ? (inheritedGroupOverride.metalness ?? slotSpec.metalness)
        : (blueprintSlotDefault?.metalness ?? slotSpec.metalness);
  const defaultHandPaint =
    effectiveScope === 'group'
      ? (currentOverride.texture?.handPaintBlend ??
          inheritedGroupOverride.handPaintBlend ??
          inheritedGroupOverride.texture?.handPaintBlend ??
          1.0)
      : effectiveScope === 'element'
        ? (currentOverride.texture?.handPaintBlend ??
            inheritedGroupOverride.handPaintBlend ??
            inheritedGroupOverride.texture?.handPaintBlend ??
            1.0)
        : (blueprintSlotDefault?.handPaintBlend ??
            blueprintSlotDefault?.texture?.handPaintBlend ??
            1.0);
  const defaultHandPaintStyle: HandPaintStyle =
    effectiveScope === 'group'
      ? (inheritedGroupOverride.handPaintStyle ?? globalHandPaintStyle)
      : effectiveScope === 'element'
        ? (inheritedGroupOverride.handPaintStyle ?? globalHandPaintStyle)
        : (blueprintSlotDefault?.handPaintStyle ?? globalHandPaintStyle);

  const defaultProcSurface: ProceduralSurfaceType =
    effectiveScope === 'slot'
      ? (blueprintSlotDefault?.proceduralSurface ?? 'none')
      : (inheritedGroupOverride.proceduralSurface ?? 'none');
  const defaultSurfaceScale =
    effectiveScope === 'slot'
      ? (blueprintSlotDefault?.surfaceScale ?? 1.0)
      : (inheritedGroupOverride.surfaceScale ?? 1.0);
  const defaultSurfaceStrength =
    effectiveScope === 'slot'
      ? (blueprintSlotDefault?.surfaceStrength ?? 0.65)
      : (inheritedGroupOverride.surfaceStrength ?? 0.65);
  const defaultEdgeWear =
    effectiveScope === 'slot'
      ? (blueprintSlotDefault?.edgeWear ?? 0)
      : (inheritedGroupOverride.edgeWear ?? 0);
  const defaultTopCover =
    effectiveScope === 'slot'
      ? (blueprintSlotDefault?.topCover ?? 0)
      : (inheritedGroupOverride.topCover ?? 0);
  const defaultTopCoverColor =
    effectiveScope === 'slot'
      ? (blueprintSlotDefault?.topCoverColor ?? DEFAULT_TOP_COVER_HEX)
      : (inheritedGroupOverride.topCoverColor ?? DEFAULT_TOP_COVER_HEX);
  const defaultHeightGradient =
    effectiveScope === 'slot'
      ? (blueprintSlotDefault?.heightGradient ?? 0)
      : (inheritedGroupOverride.heightGradient ?? 0);
  const defaultBrushNormalStrength =
    effectiveScope === 'slot'
      ? (blueprintSlotDefault?.brushNormalStrength ?? 0)
      : (inheritedGroupOverride.brushNormalStrength ?? 0);
  const defaultBrushNormalScale =
    effectiveScope === 'slot'
      ? (blueprintSlotDefault?.brushNormalScale ?? 2.0)
      : (inheritedGroupOverride.brushNormalScale ?? 2.0);
  const defaultBrushFacets =
    effectiveScope === 'slot'
      ? (blueprintSlotDefault?.brushFacets ?? 0)
      : (inheritedGroupOverride.brushFacets ?? 0);
  const defaultTranslucency =
    effectiveScope === 'slot'
      ? (blueprintSlotDefault?.translucency ?? 0)
      : (inheritedGroupOverride.translucency ?? 0);

  const currentColor = currentOverride.color ?? defaultColor;
  const currentRoughness = currentOverride.roughness ?? defaultRoughness;
  const currentMetalness = currentOverride.metalness ?? defaultMetalness;
  const currentHandPaint = currentOverride.handPaintBlend ?? defaultHandPaint;
  const currentHandPaintStyle = currentOverride.handPaintStyle ?? defaultHandPaintStyle;
  const currentProcSurface = currentOverride.proceduralSurface ?? defaultProcSurface;
  const currentSurfaceScale = currentOverride.surfaceScale ?? defaultSurfaceScale;
  const currentSurfaceStrength = currentOverride.surfaceStrength ?? defaultSurfaceStrength;
  const currentEdgeWear = currentOverride.edgeWear ?? defaultEdgeWear;
  const currentTopCover = currentOverride.topCover ?? defaultTopCover;
  const currentTopCoverColor = currentOverride.topCoverColor ?? defaultTopCoverColor;
  const currentHeightGradient = currentOverride.heightGradient ?? defaultHeightGradient;
  const currentBrushNormalStrength =
    currentOverride.brushNormalStrength ?? defaultBrushNormalStrength;
  const currentBrushNormalScale =
    currentOverride.brushNormalScale ?? defaultBrushNormalScale;
  const currentBrushFacets = currentOverride.brushFacets ?? defaultBrushFacets;
  const currentTranslucency = currentOverride.translucency ?? defaultTranslucency;

  const activeOverrideForMod =
    effectiveScope === 'slot' ? (userSlotOverride ?? {}) : currentOverride;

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
  const procSurfaceModified =
    activeOverrideForMod.proceduralSurface !== undefined &&
    currentProcSurface !== defaultProcSurface;
  const surfaceScaleModified =
    activeOverrideForMod.surfaceScale !== undefined &&
    isParamModified(currentSurfaceScale, defaultSurfaceScale, 0.01);
  const surfaceStrengthModified =
    activeOverrideForMod.surfaceStrength !== undefined &&
    isParamModified(currentSurfaceStrength, defaultSurfaceStrength, 0.005);
  const edgeWearModified =
    activeOverrideForMod.edgeWear !== undefined &&
    isParamModified(currentEdgeWear, defaultEdgeWear, 0.005);
  const topCoverModified =
    activeOverrideForMod.topCover !== undefined &&
    isParamModified(currentTopCover, defaultTopCover, 0.005);
  const topCoverColorModified =
    activeOverrideForMod.topCoverColor !== undefined &&
    isParamModified(currentTopCoverColor, defaultTopCoverColor);
  const heightGradientModified =
    activeOverrideForMod.heightGradient !== undefined &&
    isParamModified(currentHeightGradient, defaultHeightGradient, 0.005);
  const brushNormalStrengthModified =
    activeOverrideForMod.brushNormalStrength !== undefined &&
    isParamModified(currentBrushNormalStrength, defaultBrushNormalStrength, 0.005);
  const brushNormalScaleModified =
    activeOverrideForMod.brushNormalScale !== undefined &&
    isParamModified(currentBrushNormalScale, defaultBrushNormalScale, 0.01);
  const brushFacetsModified =
    activeOverrideForMod.brushFacets !== undefined &&
    isParamModified(currentBrushFacets, defaultBrushFacets, 0.005);
  const translucencyModified =
    activeOverrideForMod.translucency !== undefined &&
    isParamModified(currentTranslucency, defaultTranslucency, 0.005);

  const hasAnyProcActive =
    currentProcSurface !== 'none' ||
    currentEdgeWear > 0.005 ||
    currentTopCover > 0.005 ||
    currentHeightGradient > 0.005 ||
    currentBrushNormalStrength > 0.005 ||
    currentBrushFacets > 0.005 ||
    currentTranslucency > 0.005;

  const updateCurrent = (patch: Partial<CustomMaterialOverride>) => {
    const base = effectiveScope === 'slot' ? (userSlotOverride ?? {}) : currentOverride;
    const next: CustomMaterialOverride = { ...base, ...patch };
    if (effectiveScope === 'group' && selectedGroup) {
      setGroupMaterialOverride(selectedGroup.id, next);
    } else if (effectiveScope === 'element' && selectedElement) {
      setElementMaterialOverride(selectedElement.id, next);
    } else {
      setMaterialOverride(activeSlot, next);
    }
  };

  const resetProperty = (prop: keyof CustomMaterialOverride) => {
    if (effectiveScope === 'group' && selectedGroup) {
      resetGroupMaterialProperty(selectedGroup.id, prop);
    } else if (effectiveScope === 'element' && selectedElement) {
      resetElementMaterialProperty(selectedElement.id, prop);
    } else {
      resetMaterialProperty(activeSlot, prop);
    }
  };

  const setProceduralField = <K extends keyof CustomMaterialOverride>(
    key: K,
    nextVal: NonNullable<CustomMaterialOverride[K]>,
    defaultVal: NonNullable<CustomMaterialOverride[K]>,
    epsilon: number = 0.005,
  ) => {
    if (
      (typeof nextVal === 'string' || typeof nextVal === 'number') &&
      (typeof defaultVal === 'string' || typeof defaultVal === 'number') &&
      computeProceduralOverrideAction(nextVal, defaultVal, epsilon) === 'reset'
    ) {
      resetProperty(key);
    } else {
      updateCurrent({ [key]: nextVal } as Partial<CustomMaterialOverride>);
    }
  };

  const resetCurrent = () => {
    if (effectiveScope === 'group' && selectedGroup) {
      setGroupMaterialOverride(selectedGroup.id, null);
    } else if (effectiveScope === 'element' && selectedElement) {
      setElementMaterialOverride(selectedElement.id, null);
    } else {
      setMaterialOverride(activeSlot, null);
    }
  };

  const hasCustomOverride =
    effectiveScope === 'slot'
      ? Boolean(userSlotOverride && Object.keys(userSlotOverride).length > 0)
      : Object.keys(currentOverride).length > 0;

  const startRenameSlot = (slot: MaterialSlotName) => {
    setActiveSlot(slot);
    setSlotLabelDraft(getSlotLabel(slot));
    setEditingSlotLabel(true);
  };

  const commitSlotRename = () => {
    const trimmed = slotLabelDraft.trim();
    const defLabel = getDefaultSlotLabel(activeSlot);
    if (!trimmed || trimmed === defLabel) {
      setMaterialLabel(activeSlot, null);
    } else {
      setMaterialLabel(activeSlot, trimmed);
    }
    setEditingSlotLabel(false);
  };

  const activeSlotLabel = getSlotLabel(activeSlot);
  const activeSlotDefaultLabel = getDefaultSlotLabel(activeSlot);
  const activeSlotRenamed = Boolean(
    studioMaterialLabels?.[activeSlot] &&
      studioMaterialLabels[activeSlot] !== activeSlotDefaultLabel,
  );

  const rightTargetLabel = selectedGroup
    ? selectedGroup.name
    : selectedElement
      ? selectedElement.name
      : 'Элемент';
  const hasRightTarget = Boolean(selectedGroup || selectedElement);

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
            disabled={!hasRightTarget}
            onClick={() => setScope(selectedGroup ? 'group' : 'element')}
            className={`h-7 px-2 rounded-md text-[12px] font-medium truncate flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
              effectiveScope !== 'slot'
                ? 'bg-[#262932] text-[#f2f3f5]'
                : 'text-[#9ea2ad] hover:text-[#f2f3f5]'
            }`}
            title={
              selectedGroup
                ? `Группа: ${selectedGroup.name}`
                : selectedElement
                  ? selectedElement.name
                  : 'Сначала выберите элемент или группу'
            }
          >
            {selectedGroup && <Layers className="w-3 h-3 text-[#5b8ef0] shrink-0" strokeWidth={1.6} />}
            <span className="truncate">{rightTargetLabel}</span>
          </button>
        </div>

        {effectiveScope === 'slot' ? (
          <>
            <div className="grid grid-cols-2 gap-1">
              {MATERIAL_SLOT_NAMES.map((slot) => {
                const swatch =
                  materialOverrides[slot]?.color ??
                  blueprintPalette[slot] ??
                  DEFAULT_PALETTE[slot];
                const isModified = Boolean(
                  materialOverrides[slot] || studioMaterialLabels?.[slot],
                );
                return (
                  <PaletteSlotRow
                    key={slot}
                    slot={slot}
                    label={getSlotLabel(slot)}
                    swatch={swatch}
                    isModified={isModified}
                    isActive={slot === activeSlot}
                    onSelect={setActiveSlot}
                    onDoubleClick={startRenameSlot}
                  />
                );
              })}
            </div>

            {/* Per-building material slot display name editor */}
            <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2">
              {editingSlotLabel ? (
                <div className="flex-1 flex items-center gap-1 min-w-0">
                  <input
                    type="text"
                    autoFocus
                    value={slotLabelDraft}
                    onChange={(e) => setSlotLabelDraft(e.target.value)}
                    onBlur={commitSlotRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitSlotRename();
                      else if (e.key === 'Escape') setEditingSlotLabel(false);
                    }}
                    placeholder={activeSlotDefaultLabel}
                    aria-label="Название материала"
                    className="flex-1 min-w-0 h-7 px-2 rounded-md bg-[#111215] border border-[#5b8ef0] text-[12px] text-[#f2f3f5] outline-none"
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      commitSlotRename();
                    }}
                    className="h-7 w-7 rounded-md bg-[#262932] flex items-center justify-center text-[#5b8ef0] hover:text-[#82afff] cursor-pointer"
                    aria-label="Сохранить название материала"
                  >
                    <Check className="w-3.5 h-3.5" strokeWidth={1.8} />
                  </button>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => startRenameSlot(activeSlot)}
                    className="flex-1 min-w-0 flex items-center gap-1.5 text-left group cursor-pointer"
                    title="Переименовать этот слот материала для текущего здания"
                  >
                    <span className="text-[12px] font-medium text-[#f2f3f5] truncate group-hover:text-[#82afff] transition-colors">
                      {activeSlotLabel}
                    </span>
                    <Pencil
                      className="w-3 h-3 text-[#686c77] group-hover:text-[#9ea2ad] shrink-0"
                      strokeWidth={1.6}
                    />
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <ParamResetButton
                      modified={activeSlotRenamed}
                      onReset={() => setMaterialLabel(activeSlot, null)}
                      label="Название материала"
                      defaultLabel={activeSlotDefaultLabel}
                      paramId={`materialLabel.${activeSlot}`}
                    />
                    <span className="text-[10px] font-mono text-[#686c77]">{activeSlot}</span>
                  </div>
                </>
              )}
            </div>
          </>
        ) : effectiveScope === 'group' && selectedGroup ? (
          <div className="flex items-center justify-between gap-2 py-0.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#f2f3f5] truncate">
                {selectedGroup.source === 'category' || isCategoryGroupId(selectedGroup.id) ? (
                  <Folder className="w-3.5 h-3.5 text-[#5b8ef0] shrink-0" strokeWidth={1.6} />
                ) : (
                  <Layers className="w-3.5 h-3.5 text-[#5b8ef0] shrink-0" strokeWidth={1.6} />
                )}
                <span className="truncate">{selectedGroup.name}</span>
              </div>
              <div className="text-[11px] text-[#686c77]">
                {selectedGroup.source === 'category' || isCategoryGroupId(selectedGroup.id)
                  ? `Общий материал категории · ${selectedGroupMemberIds.length} эл.`
                  : selectedGroup.parentGroupId
                    ? `Общий материал подгруппы · ${selectedGroupMemberIds.length} эл.`
                    : `Общий материал группы · ${selectedGroupMemberIds.length} эл.`}
              </div>
            </div>
            <span className="text-[10px] font-mono text-[#686c77] shrink-0">
              {selectedGroup.source === 'category' || isCategoryGroupId(selectedGroup.id)
                ? 'category'
                : selectedGroup.parentGroupId
                  ? 'subgroup'
                  : 'group'}
            </span>
          </div>
        ) : (
          selectedElement && (
            <div className="flex items-center justify-between gap-2 py-0.5">
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-[#f2f3f5] truncate">
                  {selectedElement.name}
                </div>
                <div className="text-[11px] text-[#686c77]">
                  Локальный материал · слот «{getSlotLabel(effectiveSlot)}»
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

      {/* Collapsible 3D Triplanar Procedural Surface & Stylized Modifiers */}
      <section className="p-3">
        <button
          type="button"
          onClick={() => setProcSectionOpen((v) => !v)}
          className="w-full flex items-center justify-between gap-2 text-left cursor-pointer group"
        >
          <span className="flex items-center gap-1.5 text-[12px] font-medium text-[#d8dbe3] group-hover:text-[#f2f3f5] transition-colors">
            {procSectionOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#686c77]" strokeWidth={1.6} />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[#686c77]" strokeWidth={1.6} />
            )}
            <span>Процедурная фактура (3D)</span>
          </span>
          <span className="flex items-center gap-1.5 shrink-0">
            {currentProcSurface !== 'none' && (
              <span className="text-[10.5px] text-[#9ea2ad]">
                {PROCEDURAL_SURFACE_LABELS[currentProcSurface]}
              </span>
            )}
            {hasAnyProcActive && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-[#5b8ef0]"
                title="Активна 3D-фактура или модификатор"
              />
            )}
          </span>
        </button>

        {procSectionOpen && (
          <div className="mt-3 space-y-3">
            {/* 6-chip procedural 3D pattern selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#9ea2ad]">Паттерн (без UV-швов)</span>
                <ParamResetButton
                  modified={procSurfaceModified}
                  onReset={() => resetProperty('proceduralSurface')}
                  label="Паттерн фактуры"
                  defaultLabel={PROCEDURAL_SURFACE_LABELS[defaultProcSurface]}
                  paramId="material.proceduralSurface"
                />
              </div>
              <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#111215] border border-white/[0.08]">
                {PROCEDURAL_SURFACE_TYPES.map((surface) => {
                  const active = currentProcSurface === surface;
                  return (
                    <button
                      key={surface}
                      type="button"
                      onClick={() =>
                        setProceduralField('proceduralSurface', surface, defaultProcSurface)
                      }
                      className={`h-6 px-1 rounded-md text-[10.5px] font-medium truncate transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#262932] text-[#f2f3f5]'
                          : 'text-[#9ea2ad] hover:text-[#f2f3f5]'
                      }`}
                    >
                      {PROCEDURAL_SURFACE_LABELS[surface]}
                    </button>
                  );
                })}
              </div>
            </div>

            {currentProcSurface !== 'none' && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#9ea2ad] truncate">Сила фактуры</span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <EditableNumber
                        value={currentSurfaceStrength}
                        min={0}
                        max={1}
                        step={0.05}
                        decimals={0}
                        displayScale={100}
                        suffix="%"
                        onChange={(surfaceStrength) =>
                          setProceduralField(
                            'surfaceStrength',
                            surfaceStrength,
                            defaultSurfaceStrength,
                          )
                        }
                        ariaLabel="Сила фактуры"
                        widthClass="w-10"
                      />
                      <ParamResetButton
                        modified={surfaceStrengthModified}
                        onReset={() => resetProperty('surfaceStrength')}
                        label="Сила фактуры"
                        defaultLabel={`${Math.round(defaultSurfaceStrength * 100)}%`}
                        paramId="material.surfaceStrength"
                      />
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={currentSurfaceStrength}
                    style={{ '--slider-pct': `${currentSurfaceStrength * 100}%` } as React.CSSProperties}
                    onPointerDown={beginHistoryBatch}
                    onPointerUp={endHistoryBatch}
                    onBlur={endHistoryBatch}
                    onChange={(e) =>
                      setProceduralField(
                        'surfaceStrength',
                        parseFloat(e.target.value),
                        defaultSurfaceStrength,
                      )
                    }
                    className="studio-slider w-full"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#9ea2ad] truncate">Масштаб</span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <EditableNumber
                        value={currentSurfaceScale}
                        min={0.25}
                        max={6}
                        step={0.05}
                        decimals={2}
                        onChange={(surfaceScale) =>
                          setProceduralField(
                            'surfaceScale',
                            surfaceScale,
                            defaultSurfaceScale,
                            0.01,
                          )
                        }
                        ariaLabel="Масштаб фактуры"
                        widthClass="w-11"
                      />
                      <ParamResetButton
                        modified={surfaceScaleModified}
                        onReset={() => resetProperty('surfaceScale')}
                        label="Масштаб фактуры"
                        defaultLabel={defaultSurfaceScale.toFixed(2)}
                        paramId="material.surfaceScale"
                      />
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0.25}
                    max={6}
                    step={0.05}
                    value={currentSurfaceScale}
                    style={{
                      '--slider-pct': `${((currentSurfaceScale - 0.25) / 5.75) * 100}%`,
                    } as React.CSSProperties}
                    onPointerDown={beginHistoryBatch}
                    onPointerUp={endHistoryBatch}
                    onBlur={endHistoryBatch}
                    onChange={(e) =>
                      setProceduralField(
                        'surfaceScale',
                        parseFloat(e.target.value),
                        defaultSurfaceScale,
                        0.01,
                      )
                    }
                    className="studio-slider w-full"
                  />
                </div>
              </div>
            )}

            {/* Edge wear / curvature highlight */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#9ea2ad]">Подсветка граней</span>
                <div className="flex items-center gap-0.5">
                  <EditableNumber
                    value={currentEdgeWear}
                    min={0}
                    max={1}
                    step={0.05}
                    decimals={0}
                    displayScale={100}
                    suffix="%"
                    onChange={(edgeWear) =>
                      setProceduralField('edgeWear', edgeWear, defaultEdgeWear)
                    }
                    ariaLabel="Подсветка граней"
                  />
                  <ParamResetButton
                    modified={edgeWearModified}
                    onReset={() => resetProperty('edgeWear')}
                    label="Подсветка граней"
                    defaultLabel={`${Math.round(defaultEdgeWear * 100)}%`}
                    paramId="material.edgeWear"
                  />
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={currentEdgeWear}
                style={{ '--slider-pct': `${currentEdgeWear * 100}%` } as React.CSSProperties}
                onPointerDown={beginHistoryBatch}
                onPointerUp={endHistoryBatch}
                onBlur={endHistoryBatch}
                onChange={(e) =>
                  setProceduralField('edgeWear', parseFloat(e.target.value), defaultEdgeWear)
                }
                className="studio-slider w-full"
              />
            </div>

            {/* Upward-normal top cover (moss / snow) */}
            <div className="space-y-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#9ea2ad]">Покрытие верха (мох/снег)</span>
                  <div className="flex items-center gap-0.5">
                    <EditableNumber
                      value={currentTopCover}
                      min={0}
                      max={1}
                      step={0.05}
                      decimals={0}
                      displayScale={100}
                      suffix="%"
                      onChange={(topCover) =>
                        setProceduralField('topCover', topCover, defaultTopCover)
                      }
                      ariaLabel="Покрытие верха"
                    />
                    <ParamResetButton
                      modified={topCoverModified}
                      onReset={() => resetProperty('topCover')}
                      label="Покрытие верха"
                      defaultLabel={`${Math.round(defaultTopCover * 100)}%`}
                      paramId="material.topCover"
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={currentTopCover}
                  style={{ '--slider-pct': `${currentTopCover * 100}%` } as React.CSSProperties}
                  onPointerDown={beginHistoryBatch}
                  onPointerUp={endHistoryBatch}
                  onBlur={endHistoryBatch}
                  onChange={(e) =>
                    setProceduralField('topCover', parseFloat(e.target.value), defaultTopCover)
                  }
                  className="studio-slider w-full"
                />
              </div>

              {currentTopCover > 0.005 && (
                <div className="flex items-center justify-between gap-2 pl-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-[#9ea2ad]">Цвет покрытия</span>
                    <button
                      type="button"
                      onClick={() =>
                        setProceduralField('topCoverColor', '#5e9c38', defaultTopCoverColor)
                      }
                      className="w-3.5 h-3.5 rounded-[4px] bg-[#5e9c38] ring-1 ring-inset ring-white/25 hover:scale-110 transition-transform cursor-pointer"
                      title="Мох (#5e9c38)"
                      aria-label="Пресет цвета: мох"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setProceduralField('topCoverColor', '#f2f7ff', defaultTopCoverColor)
                      }
                      className="w-3.5 h-3.5 rounded-[4px] bg-[#f2f7ff] ring-1 ring-inset ring-black/25 hover:scale-110 transition-transform cursor-pointer"
                      title="Снег (#f2f7ff)"
                      aria-label="Пресет цвета: снег"
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    <ParamResetButton
                      modified={topCoverColorModified}
                      onReset={() => resetProperty('topCoverColor')}
                      label="Цвет покрытия"
                      defaultLabel={defaultTopCoverColor.toLowerCase()}
                      paramId="material.topCoverColor"
                    />
                    <EditableHexColor
                      value={currentTopCoverColor}
                      fallback={DEFAULT_TOP_COVER_HEX}
                      onChange={(topCoverColor) =>
                        setProceduralField('topCoverColor', topCoverColor, defaultTopCoverColor)
                      }
                      ariaLabel="Цвет покрытия"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Building-scale ground-to-crown height gradient */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#9ea2ad]">Градиент высоты</span>
                <div className="flex items-center gap-0.5">
                  <EditableNumber
                    value={currentHeightGradient}
                    min={0}
                    max={1}
                    step={0.05}
                    decimals={0}
                    displayScale={100}
                    suffix="%"
                    onChange={(heightGradient) =>
                      setProceduralField(
                        'heightGradient',
                        heightGradient,
                        defaultHeightGradient,
                      )
                    }
                    ariaLabel="Градиент высоты"
                  />
                  <ParamResetButton
                    modified={heightGradientModified}
                    onReset={() => resetProperty('heightGradient')}
                    label="Градиент высоты"
                    defaultLabel={`${Math.round(defaultHeightGradient * 100)}%`}
                    paramId="material.heightGradient"
                  />
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={currentHeightGradient}
                style={{
                  '--slider-pct': `${currentHeightGradient * 100}%`,
                } as React.CSSProperties}
                onPointerDown={beginHistoryBatch}
                onPointerUp={endHistoryBatch}
                onBlur={endHistoryBatch}
                onChange={(e) =>
                  setProceduralField(
                    'heightGradient',
                    parseFloat(e.target.value),
                    defaultHeightGradient,
                  )
                }
                className="studio-slider w-full"
              />
            </div>

            {/* 3D Voronoi Painted Normals (Impasto) & Backlit Translucency */}
            <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
              <div className="text-[11px] font-medium text-[#b6bac6]">
                Мазки нормалей (Импасто)
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#9ea2ad] truncate">Рельеф кисти</span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <EditableNumber
                        value={currentBrushNormalStrength}
                        min={0}
                        max={1}
                        step={0.05}
                        decimals={0}
                        displayScale={100}
                        suffix="%"
                        onChange={(v) =>
                          setProceduralField(
                            'brushNormalStrength',
                            v,
                            defaultBrushNormalStrength,
                          )
                        }
                        ariaLabel="Рельеф кисти"
                        widthClass="w-10"
                      />
                      <ParamResetButton
                        modified={brushNormalStrengthModified}
                        onReset={() => resetProperty('brushNormalStrength')}
                        label="Рельеф кисти"
                        defaultLabel={`${Math.round(defaultBrushNormalStrength * 100)}%`}
                        paramId="material.brushNormalStrength"
                      />
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={currentBrushNormalStrength}
                    style={{
                      '--slider-pct': `${currentBrushNormalStrength * 100}%`,
                    } as React.CSSProperties}
                    onPointerDown={beginHistoryBatch}
                    onPointerUp={endHistoryBatch}
                    onBlur={endHistoryBatch}
                    onChange={(e) =>
                      setProceduralField(
                        'brushNormalStrength',
                        parseFloat(e.target.value),
                        defaultBrushNormalStrength,
                      )
                    }
                    className="studio-slider w-full"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#9ea2ad] truncate">Плоскости</span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <EditableNumber
                        value={currentBrushFacets}
                        min={0}
                        max={1}
                        step={0.05}
                        decimals={0}
                        displayScale={100}
                        suffix="%"
                        onChange={(v) =>
                          setProceduralField('brushFacets', v, defaultBrushFacets)
                        }
                        ariaLabel="Плоскости мазков"
                        widthClass="w-10"
                      />
                      <ParamResetButton
                        modified={brushFacetsModified}
                        onReset={() => resetProperty('brushFacets')}
                        label="Плоскости мазков"
                        defaultLabel={`${Math.round(defaultBrushFacets * 100)}%`}
                        paramId="material.brushFacets"
                      />
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={currentBrushFacets}
                    style={{
                      '--slider-pct': `${currentBrushFacets * 100}%`,
                    } as React.CSSProperties}
                    onPointerDown={beginHistoryBatch}
                    onPointerUp={endHistoryBatch}
                    onBlur={endHistoryBatch}
                    onChange={(e) =>
                      setProceduralField(
                        'brushFacets',
                        parseFloat(e.target.value),
                        defaultBrushFacets,
                      )
                    }
                    className="studio-slider w-full"
                  />
                </div>
              </div>

              {(currentBrushNormalStrength > 0.005 ||
                currentBrushFacets > 0.005 ||
                globalPainterlyLighting > 0.005) && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#9ea2ad]">Размер мазка</span>
                    <div className="flex items-center gap-0.5">
                      <EditableNumber
                        value={currentBrushNormalScale}
                        min={0.25}
                        max={8}
                        step={0.05}
                        decimals={2}
                        onChange={(v) =>
                          setProceduralField(
                            'brushNormalScale',
                            v,
                            defaultBrushNormalScale,
                            0.01,
                          )
                        }
                        ariaLabel="Размер мазка"
                      />
                      <ParamResetButton
                        modified={brushNormalScaleModified}
                        onReset={() => resetProperty('brushNormalScale')}
                        label="Размер мазка"
                        defaultLabel={defaultBrushNormalScale.toFixed(2)}
                        paramId="material.brushNormalScale"
                      />
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0.25}
                    max={8}
                    step={0.05}
                    value={currentBrushNormalScale}
                    style={{
                      '--slider-pct': `${((currentBrushNormalScale - 0.25) / 7.75) * 100}%`,
                    } as React.CSSProperties}
                    onPointerDown={beginHistoryBatch}
                    onPointerUp={endHistoryBatch}
                    onBlur={endHistoryBatch}
                    onChange={(e) =>
                      setProceduralField(
                        'brushNormalScale',
                        parseFloat(e.target.value),
                        defaultBrushNormalScale,
                        0.01,
                      )
                    }
                    className="studio-slider w-full"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#9ea2ad]">Просвечивание (SSS)</span>
                  <div className="flex items-center gap-0.5">
                    <EditableNumber
                      value={currentTranslucency}
                      min={0}
                      max={1}
                      step={0.05}
                      decimals={0}
                      displayScale={100}
                      suffix="%"
                      onChange={(v) =>
                        setProceduralField('translucency', v, defaultTranslucency)
                      }
                      ariaLabel="Просвечивание (SSS)"
                    />
                    <ParamResetButton
                      modified={translucencyModified}
                      onReset={() => resetProperty('translucency')}
                      label="Просвечивание (SSS)"
                      defaultLabel={`${Math.round(defaultTranslucency * 100)}%`}
                      paramId="material.translucency"
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={currentTranslucency}
                  style={{
                    '--slider-pct': `${currentTranslucency * 100}%`,
                  } as React.CSSProperties}
                  onPointerDown={beginHistoryBatch}
                  onPointerUp={endHistoryBatch}
                  onBlur={endHistoryBatch}
                  onChange={(e) =>
                    setProceduralField(
                      'translucency',
                      parseFloat(e.target.value),
                      defaultTranslucency,
                    )
                  }
                  className="studio-slider w-full"
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Auto-PBR Texture Uploader & 5-Tile Map Strip */}
      <div>
        {isTextureInherited && (
          <div className="px-3 pt-2.5 text-[10.5px] text-[#7a8294]">
            {effectiveScope === 'group'
              ? `Унаследована текстура слота «${getSlotLabel(effectiveSlot)}» (изменения применятся ко всей группе)`
              : `Унаследована текстура слота «${getSlotLabel(effectiveSlot)}» (изменения применятся только к элементу)`}
          </div>
        )}
        <TexturePBRPanel
          targetKey={
            effectiveScope === 'group' && selectedGroup
              ? (selectedGroupMemberIds[0] ?? `group:${selectedGroup.id}`)
              : effectiveScope === 'element' && selectedElement
                ? selectedElement.id
                : activeSlot
          }
          altKeys={
            effectiveScope === 'group' && selectedGroup
              ? [
                  ...selectedGroupMemberIds.slice(1, 3),
                  `group:${selectedGroup.id}`,
                  ...(isTextureInherited ? [`slot:${effectiveSlot}`] : []),
                ]
              : effectiveScope === 'element' && selectedElement
                ? [
                    `element:${selectedElement.id}`,
                    `${selectedElement.id}:${effectiveSlot}`,
                    ...(isTextureInherited ? [`slot:${effectiveSlot}`] : []),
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
