import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RotateCcw,
  Sparkles,
  Sun,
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
  LIGHT_GLOW_STYLES,
  LightGlowParamsSchema,
  MATERIAL_SLOT_LABELS,
  MATERIAL_SLOT_NAMES,
  PARTICLE_VFX_STYLES,
  ParticleVfxParamsSchema,
  PROCEDURAL_SURFACE_TYPES,
  WaterSurfaceParamsSchema,
  migrateLegacyMaterialOverride,
  resolveEffectiveMaterialLayers,
  type BuildingBlueprint,
  type CustomMaterialOverride,
  type EnergyVfxParams,
  type HandPaintStyle,
  type LightGlowParams,
  type MaterialColorFillMode,
  type MaterialColorLayer,
  type MaterialPbrBlendMode,
  type MaterialPbrLayer,
  type MaterialSlotName,
  type MaterialStylizedLayer,
  type ParticleVfxParams,
  type ProceduralSurfaceType,
  type StudioState,
  type WaterSurfaceParams,
} from '../types/blueprint';
import {
  collectAllGroupMemberIds,
  getElementGroupChainIds,
  getGroupAncestorChain,
  isCategoryGroupId,
  mergeCustomMaterialOverrides,
  mergeGroupChainMaterials,
  resolveEffectiveGroups,
} from '../engine/groupTransform';
import { createStylizedMaterialConfig } from '../engine/StylizedMaterials';
import { getPrimaryMaterialSlot, useStudioStore } from '../store/studioStore';
import { TexturePBRPanel } from './TexturePBRPanel';
import { ParamResetButton, isParamModified } from './ParamResetButton';
import { VfxPlaybackControls } from './VfxPlaybackControls';
import { EditableHexColor, EditableNumber } from './EditableNumber';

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

const FILL_MODE_LABELS: Record<MaterialColorFillMode, string> = {
  solid: 'Сплошной',
  vertical_gradient: 'Вертикаль',
  radial_gradient: 'Радиальный',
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

const LIGHT_GLOW_STYLE_LABELS: Record<LightGlowParams['style'], string> = {
  orb: 'Сфера',
  lantern_halo: 'Фонарь',
  window_beam: 'Луч окна',
  crystal_aura: 'Аура',
};

const PARTICLE_VFX_STYLE_LABELS: Record<ParticleVfxParams['style'], string> = {
  fireflies: 'Светлячки',
  chimney_smoke: 'Дым',
  falling_leaves: 'Листья',
  embers: 'Угольки',
  magic_dust: 'Маг. пыль',
  sparkles: 'Искры',
};

export type MaterialEditScope = 'scene' | 'slot' | 'element' | 'group';

export function isProceduralShaderElementType(type: string | undefined): boolean {
  return (
    type === 'energy_vfx' ||
    type === 'water_surface' ||
    type === 'light_glow' ||
    type === 'particle_vfx'
  );
}

export type ProceduralShaderElementType =
  | 'water_surface'
  | 'particle_vfx'
  | 'light_glow'
  | 'energy_vfx';

export interface ProjectShaderPaletteItem {
  id: string;
  name: string;
  type: ProceduralShaderElementType;
  typeBadge: string;
  swatch: string;
  isModified: boolean;
}

/**
 * Collects all visible (non-deleted, non-hidden) procedural shader / SFX elements
 * (`water_surface`, `particle_vfx`, `light_glow`, `energy_vfx`) currently in the project
 * so they appear directly in the Materials tab «Палитра проекта» for 1-click selection.
 */
export function collectProjectShaderItems(
  blueprintElements: readonly BuildingBlueprint['elements'][number][] | undefined,
  userAddedElements: readonly BuildingBlueprint['elements'][number][] | undefined,
  elementOverrides: StudioState['elementOverrides'] | undefined,
): ProjectShaderPaletteItem[] {
  const out: ProjectShaderPaletteItem[] = [];
  const seen = new Set<string>();
  const all = [...(blueprintElements ?? []), ...(userAddedElements ?? [])];

  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (seen.has(el.id)) continue;
    seen.add(el.id);
    if (!isProceduralShaderElementType(el.type)) continue;

    const ov = elementOverrides?.[el.id];
    if (ov?.deleted || ov?.hidden) continue;

    const name = ov?.name ?? el.name;
    const baseParams = (el.params ?? {}) as Record<string, unknown>;
    const patch = (ov?.paramsPatch ?? {}) as Record<string, unknown>;
    const isModified =
      Boolean(ov?.paramsPatch && Object.keys(ov.paramsPatch).length > 0) ||
      Boolean(ov?.customMaterial?.color);

    let typeBadge = 'VFX';
    let swatch = '#58c4ff';

    if (el.type === 'water_surface') {
      const parsed = WaterSurfaceParamsSchema.parse({ ...baseParams, ...patch });
      typeBadge = WATER_SHAPE_LABELS[parsed.shape] ?? 'Вода';
      swatch = parsed.shallowColor || parsed.deepColor || '#4fc3e8';
    } else if (el.type === 'particle_vfx') {
      const parsed = ParticleVfxParamsSchema.parse({ ...baseParams, ...patch });
      typeBadge = PARTICLE_VFX_STYLE_LABELS[parsed.style] ?? 'Частицы';
      swatch = parsed.color || '#ffe28a';
    } else if (el.type === 'light_glow') {
      const parsed = LightGlowParamsSchema.parse({ ...baseParams, ...patch });
      typeBadge = LIGHT_GLOW_STYLE_LABELS[parsed.style] ?? 'Свечение';
      swatch = parsed.color || '#ffcb6b';
    } else if (el.type === 'energy_vfx') {
      typeBadge = 'Энергия';
      swatch =
        (typeof patch.color === 'string' && patch.color) ||
        ov?.customMaterial?.color ||
        (typeof baseParams.color === 'string' && baseParams.color) ||
        el.colorOverride ||
        '#3dbbff';
    }

    out.push({
      id: el.id,
      name,
      type: el.type as ProceduralShaderElementType,
      typeBadge,
      swatch,
      isModified,
    });
  }

  return out;
}

export interface MaterialSelectionTargetInput {
  blueprint: BuildingBlueprint | null;
  studioState: StudioState | null;
  usedMaterialSlots: readonly MaterialSlotName[];
  selectedElementId: string | null;
  selectedElementIds: readonly string[];
  selectedGroupId: string | null;
  selectedGroupIds: readonly string[];
}

export interface MaterialSelectionTargetResult {
  scope: MaterialEditScope;
  activeSlot: MaterialSlotName;
}

/**
 * Pure resolver for initial and selection-driven `(scope, activeSlot)` in `MaterialsTab`.
 * - Single `energy_vfx` / `water_surface` elements default immediately to `'element'` so their
 *   dedicated procedural inspectors open without an extra click.
 * - Non-procedural elements/groups sync `activeSlot` directly to the selected object's primary
 *   material slot (even on initial tab mount!) and default to `'slot'` unless a local override
 *   already exists.
 */
export function resolveMaterialSelectionTarget(
  input: MaterialSelectionTargetInput,
  fallbackSlot: MaterialSlotName = 'wall',
): MaterialSelectionTargetResult {
  const {
    blueprint,
    studioState,
    usedMaterialSlots,
    selectedElementId,
    selectedElementIds,
    selectedGroupId,
    selectedGroupIds,
  } = input;

  const pickValidSlot = (preferred: MaterialSlotName | null): MaterialSlotName => {
    if (preferred && (usedMaterialSlots.length === 0 || usedMaterialSlots.includes(preferred))) {
      return preferred;
    }
    if (usedMaterialSlots.length === 0 || usedMaterialSlots.includes(fallbackSlot)) {
      return fallbackSlot;
    }
    return usedMaterialSlots[0] ?? 'wall';
  };

  if (!blueprint || !studioState) {
    return { scope: 'scene', activeSlot: pickValidSlot(null) };
  }

  if (
    !selectedElementId &&
    selectedElementIds.length === 0 &&
    !selectedGroupId &&
    selectedGroupIds.length === 0
  ) {
    return { scope: 'scene', activeSlot: pickValidSlot(null) };
  }

  const findEl = (id: string) =>
    blueprint.elements.find((e) => e.id === id) ??
    studioState.userAddedElements.find((e) => e.id === id);

  const firstSlotOfIds = (ids: readonly string[]): MaterialSlotName | null => {
    for (const id of ids) {
      if (studioState.elementOverrides[id]?.deleted) continue;
      const el = findEl(id);
      if (!el) continue;
      const s = studioState.elementOverrides[id]?.materialSlot ?? getPrimaryMaterialSlot(el);
      if (s) return s;
    }
    return null;
  };

  if (selectedGroupId) {
    const eff = resolveEffectiveGroups(blueprint, studioState);
    const grp = eff.groups[selectedGroupId];
    const members = grp ? collectAllGroupMemberIds(selectedGroupId, eff.groups) : [];
    const slot = firstSlotOfIds(members);
    const grpMat = grp?.customMaterial;
    const scope: MaterialEditScope =
      grpMat && Object.keys(grpMat).length > 0 ? 'group' : 'slot';
    return { scope, activeSlot: pickValidSlot(slot) };
  }

  if (selectedGroupIds.length > 1) {
    const eff = resolveEffectiveGroups(blueprint, studioState);
    const batchIds = Array.from(
      new Set(
        selectedGroupIds.flatMap((gid) =>
          eff.groups[gid] ? collectAllGroupMemberIds(gid, eff.groups) : [],
        ),
      ),
    );
    const slot = firstSlotOfIds(batchIds);
    const allHave =
      batchIds.length > 0 &&
      batchIds.every((id) => {
        const cm = studioState.elementOverrides[id]?.customMaterial;
        return Boolean(cm && Object.keys(cm).length > 0);
      });
    return { scope: allHave ? 'element' : 'slot', activeSlot: pickValidSlot(slot) };
  }

  if (selectedElementIds.length > 1) {
    const batchIds = selectedElementIds.filter(
      (id) => !studioState.elementOverrides[id]?.deleted,
    );
    const slot = firstSlotOfIds(batchIds);
    const allHave =
      batchIds.length > 0 &&
      batchIds.every((id) => {
        const cm = studioState.elementOverrides[id]?.customMaterial;
        return Boolean(cm && Object.keys(cm).length > 0);
      });
    return { scope: allHave ? 'element' : 'slot', activeSlot: pickValidSlot(slot) };
  }

  if (selectedElementId && !studioState.elementOverrides[selectedElementId]?.deleted) {
    const el = findEl(selectedElementId);
    if (el && isProceduralShaderElementType(el.type)) {
      return { scope: 'element', activeSlot: pickValidSlot(null) };
    }
    const slot = el
      ? (studioState.elementOverrides[selectedElementId]?.materialSlot ??
          getPrimaryMaterialSlot(el))
      : null;
    const cm = studioState.elementOverrides[selectedElementId]?.customMaterial;
    const scope: MaterialEditScope =
      cm && Object.keys(cm).length > 0 ? 'element' : 'slot';
    return { scope, activeSlot: pickValidSlot(slot) };
  }

  return { scope: 'scene', activeSlot: pickValidSlot(null) };
}

interface PaletteSlotRowProps {
  slot: MaterialSlotName;
  label: string;
  swatch: string;
  count: number;
  isModified: boolean;
  isActive: boolean;
  onSelect: (slot: MaterialSlotName) => void;
  onHover: (slot: MaterialSlotName | null) => void;
  onDoubleClick?: (slot: MaterialSlotName) => void;
}

const PaletteSlotRow: React.FC<PaletteSlotRowProps> = React.memo(
  ({ slot, label, swatch, count, isModified, isActive, onSelect, onHover, onDoubleClick }) => (
    <button
      type="button"
      onClick={() => onSelect(slot)}
      onMouseEnter={() => onHover(slot)}
      onMouseLeave={() => onHover(null)}
      onDoubleClick={() => onDoubleClick?.(slot)}
      className={`flex items-center justify-between gap-2 h-8 px-2.5 rounded-lg text-[13px] transition-colors duration-150 cursor-pointer ${
        isActive
          ? 'bg-[#272c36] text-[#f3f5f8] ring-1 ring-inset ring-[#4d88ff]/45'
          : 'text-[#9aa3b2] hover:bg-[#1f232b] hover:text-[#f3f5f8]'
      }`}
      title={`${label} (${slot}), ${count} эл., двойной клик для переименования`}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span
          className="w-3.5 h-3.5 rounded-[4px] ring-1 ring-inset ring-white/20 shrink-0"
          style={{ backgroundColor: swatch }}
        />
        <span className={`truncate ${isModified ? 'font-medium text-[#f3f5f8]' : ''}`}>{label}</span>
      </span>
      <span className="text-[13px] tabular-nums text-[#9aa3b2] min-w-[16px] text-right shrink-0">
        {count}
      </span>
    </button>
  ),
);

const PaletteShaderRow: React.FC<{
  item: ProjectShaderPaletteItem;
  isActive: boolean;
  onSelect: (elementId: string) => void;
  onHoverClearSlot: () => void;
}> = React.memo(({ item, isActive, onSelect, onHoverClearSlot }) => {
  const Icon =
    item.type === 'water_surface'
      ? Waves
      : item.type === 'light_glow'
        ? Sun
        : Sparkles;
  const iconColor =
    item.type === 'water_surface'
      ? 'text-[#52e1ff]'
      : item.type === 'light_glow'
        ? 'text-[#ffbe55]'
        : item.type === 'particle_vfx'
          ? 'text-[#ffd966]'
          : 'text-[#58c4ff]';

  return (
    <button
      type="button"
      onClick={() => onSelect(item.id)}
      onMouseEnter={onHoverClearSlot}
      className={`flex items-center justify-between gap-2 h-8 px-2.5 rounded-lg text-[13px] transition-colors duration-150 cursor-pointer ${
        isActive
          ? 'bg-[#272c36] text-[#f3f5f8] ring-1 ring-inset ring-[#4d88ff]/45'
          : 'text-[#9aa3b2] hover:bg-[#1f232b] hover:text-[#f3f5f8]'
      }`}
      title={`${item.name} · ${item.typeBadge}`}
    >
      <span className="flex items-center gap-1.5 min-w-0">
        <span
          className="w-3.5 h-3.5 rounded-full ring-1 ring-inset ring-white/25 shrink-0"
          style={{ backgroundColor: item.swatch }}
        />
        <Icon className={`w-3.5 h-3.5 shrink-0 ${iconColor}`} strokeWidth={1.7} />
        <span className={`truncate ${item.isModified ? 'font-medium text-[#f3f5f8]' : ''}`}>
          {item.name}
        </span>
      </span>
      <span className="text-[13px] text-[#9aa3b2] truncate max-w-[68px] shrink-0">
        {item.typeBadge}
      </span>
    </button>
  );
});

export const MaterialsTab: React.FC = React.memo(() => {
  // Initialize both scope and activeSlot directly from the current selection so opening MaterialsTab
  // while a roof/stone/VFX/water element is selected immediately targets the right slot or inspector!
  const [initialTarget] = useState<MaterialSelectionTargetResult>(() => {
    const st = useStudioStore.getState();
    return resolveMaterialSelectionTarget(
      {
        blueprint: st.blueprint,
        studioState: st.studioState,
        usedMaterialSlots: st.usedMaterialSlots,
        selectedElementId: st.selectedElementId,
        selectedElementIds: st.selectedElementIds,
        selectedGroupId: st.selectedGroupId,
        selectedGroupIds: st.selectedGroupIds,
      },
      st.usedMaterialSlots[0] ?? 'wall',
    );
  });
  const [scope, setScope] = useState<MaterialEditScope>(initialTarget.scope);
  const [activeSlot, setActiveSlot] = useState<MaterialSlotName>(initialTarget.activeSlot);
  const [editingSlotLabel, setEditingSlotLabel] = useState(false);
  const [slotLabelDraft, setSlotLabelDraft] = useState('');
  const [styleSurfaceOpen, setStyleSurfaceOpen] = useState(true);
  const [styleBrushOpen, setStyleBrushOpen] = useState(false);
  const [styleGlowOpen, setStyleGlowOpen] = useState(false);

  // Granular selectors: NEVER subscribe to full studioState or call mergeBlueprintWithStudioState!
  const blueprint = useStudioStore((s) => s.blueprint);
  const blueprintPalette = blueprint?.palette;
  const blueprintDefaultMaterials = blueprint?.defaultMaterialOverrides;
  const blueprintDefaultLabels = blueprint?.defaultMaterialLabels;
  const blueprintElements = blueprint?.elements;
  const usedMaterialSlots = useStudioStore((s) => s.usedMaterialSlots);
  const materialSlotCounts = useStudioStore((s) => s.materialSlotCounts);
  const selectedElementId = useStudioStore((s) => s.selectedElementId);
  const selectedElementIds = useStudioStore((s) => s.selectedElementIds);
  const selectedGroupId = useStudioStore((s) => s.selectedGroupId);
  const selectedGroupIds = useStudioStore((s) => s.selectedGroupIds);
  const clearSelectionSeq = useStudioStore((s) => s.clearSelectionSeq);
  const materialOverrides = useStudioStore((s) => s.studioState?.materialOverrides);
  const studioMaterialLabels = useStudioStore((s) => s.studioState?.materialLabels);
  const elementOverrides = useStudioStore((s) => s.studioState?.elementOverrides);
  const userGroups = useStudioStore((s) => s.studioState?.groups);
  const selectedElementOverride = selectedElementId ? elementOverrides?.[selectedElementId] : undefined;
  const hasAnySelection =
    selectedGroupIds.length > 0 || Boolean(selectedGroupId) || selectedElementIds.length > 0;
  const userAddedElements = useStudioStore((s) => s.studioState?.userAddedElements);

  const setSelectedElement = useStudioStore((s) => s.setSelectedElement);
  const setHoveredMaterialSlot = useStudioStore((s) => s.setHoveredMaterialSlot);
  const setMaterialLabel = useStudioStore((s) => s.setMaterialLabel);
  const setMaterialOverride = useStudioStore((s) => s.setMaterialOverride);
  const patchAllMaterialsOverride = useStudioStore((s) => s.patchAllMaterialsOverride);
  const patchAllMaterialsTextureParams = useStudioStore((s) => s.patchAllMaterialsTextureParams);
  const resetAllMaterialsLayerField = useStudioStore((s) => s.resetAllMaterialsLayerField);
  const resetAllMaterialsOverride = useStudioStore((s) => s.resetAllMaterialsOverride);
  const setElementMaterialOverride = useStudioStore((s) => s.setElementMaterialOverride);
  const setElementsMaterialOverride = useStudioStore((s) => s.setElementsMaterialOverride);
  const patchElementsMaterialOverride = useStudioStore((s) => s.patchElementsMaterialOverride);
  const patchElementsTextureParams = useStudioStore((s) => s.patchElementsTextureParams);
  const resetElementsMaterialLayerField = useStudioStore((s) => s.resetElementsMaterialLayerField);
  const setGroupMaterialOverride = useStudioStore((s) => s.setGroupMaterialOverride);
  const setElementMaterialSlot = useStudioStore((s) => s.setElementMaterialSlot);
  const setGroupMaterialSlot = useStudioStore((s) => s.setGroupMaterialSlot);
  const applyElementOverride = useStudioStore((s) => s.applyElementOverride);
  const uploadTexture = useStudioStore((s) => s.uploadTexture);
  const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
  const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);

  // Clear 3D hover Fresnel highlight on unmount (e.g. tab switch)
  useEffect(() => {
    return () => {
      useStudioStore.getState().setHoveredMaterialSlot(null);
    };
  }, []);

  // Keep activeSlot and hoveredMaterialSlot inside reactive usedMaterialSlots when elements are added/deleted
  useEffect(() => {
    if (usedMaterialSlots.length > 0 && !usedMaterialSlots.includes(activeSlot)) {
      setActiveSlot(usedMaterialSlots[0]);
    }
    const hovered = useStudioStore.getState().hoveredMaterialSlot;
    if (hovered !== null && !usedMaterialSlots.includes(hovered)) {
      setHoveredMaterialSlot(null);
    }
  }, [usedMaterialSlots, activeSlot, setHoveredMaterialSlot]);

  const getSlotLabel = useCallback(
    (slot: MaterialSlotName) =>
      studioMaterialLabels?.[slot] ??
      blueprintDefaultLabels?.[slot] ??
      MATERIAL_SLOT_LABELS[slot],
    [studioMaterialLabels, blueprintDefaultLabels],
  );

  const getDefaultSlotLabel = useCallback(
    (slot: MaterialSlotName) =>
      blueprintDefaultLabels?.[slot] ?? MATERIAL_SLOT_LABELS[slot],
    [blueprintDefaultLabels],
  );

  const effectiveGroupsInfo = useMemo(() => {
    if (!blueprint || !elementOverrides || !hasAnySelection) {
      return resolveEffectiveGroups(null, null);
    }
    return resolveEffectiveGroups(blueprint, {
      elementOverrides,
      groups: userGroups ?? {},
      userAddedElements: userAddedElements ?? [],
    } as Parameters<typeof resolveEffectiveGroups>[1]);
  }, [blueprint, elementOverrides, userGroups, userAddedElements, hasAnySelection]);

  const selectedGroup = useMemo(() => {
    if (!selectedGroupId) return null;
    return effectiveGroupsInfo.groups[selectedGroupId] ?? null;
  }, [selectedGroupId, effectiveGroupsInfo]);

  const selectedGroupMemberIds = useMemo(() => {
    if (!selectedGroup) return [];
    return collectAllGroupMemberIds(selectedGroup.id, effectiveGroupsInfo.groups);
  }, [selectedGroup, effectiveGroupsInfo]);

  const isMultiGroup = selectedGroupIds.length > 1;
  const isMultiElement = !selectedGroupId && !isMultiGroup && selectedElementIds.length > 1;

  const batchElementIds = useMemo(() => {
    if (isMultiGroup) {
      return Array.from(
        new Set(
          selectedGroupIds.flatMap((gid) =>
            effectiveGroupsInfo.groups[gid]
              ? collectAllGroupMemberIds(gid, effectiveGroupsInfo.groups)
              : [],
          ),
        ),
      );
    }
    if (isMultiElement) {
      return selectedElementIds.filter((id) => !elementOverrides?.[id]?.deleted);
    }
    return [];
  }, [isMultiGroup, isMultiElement, selectedGroupIds, selectedElementIds, effectiveGroupsInfo, elementOverrides]);

  const selectedElement = useMemo(() => {
    if (selectedGroupId || isMultiGroup || isMultiElement || !selectedElementId || selectedElementOverride?.deleted) {
      return null;
    }
    const base =
      blueprintElements?.find((e) => e.id === selectedElementId) ??
      userAddedElements?.find((e) => e.id === selectedElementId);
    if (!base) return null;
    const baseSlot = getPrimaryMaterialSlot(base);
    const effectiveSlot = selectedElementOverride?.materialSlot ?? baseSlot;
    return {
      id: base.id,
      name: selectedElementOverride?.name ?? base.name,
      type: base.type,
      materialSlot: effectiveSlot ?? undefined,
      baseMaterialSlot: baseSlot ?? undefined,
      colorOverride: base.colorOverride,
      baseParams: base.params as Record<string, unknown>,
      baseCustomMaterial: base.customMaterial,
      paramsPatch: selectedElementOverride?.paramsPatch,
      customMaterial: selectedElementOverride?.customMaterial,
    };
  }, [
    selectedGroupId,
    isMultiGroup,
    isMultiElement,
    selectedElementId,
    selectedElementOverride,
    blueprintElements,
    userAddedElements,
  ]);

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

  const findBaseById = useCallback(
    (id: string) =>
      blueprintElements?.find((e) => e.id === id) ??
      userAddedElements?.find((e) => e.id === id),
    [blueprintElements, userAddedElements],
  );

  const selectionSlotInfo = useMemo<{
    slot: MaterialSlotName | null;
    mixed: boolean;
  }>(() => {
    if (selectedGroup) {
      const slots = new Set<MaterialSlotName>();
      for (const mid of selectedGroupMemberIds) {
        const el = findBaseById(mid);
        if (!el) continue;
        const s = elementOverrides?.[mid]?.materialSlot ?? getPrimaryMaterialSlot(el);
        if (s) slots.add(s);
      }
      const first = slots.values().next().value ?? null;
      return { slot: first, mixed: slots.size > 1 };
    }
    if (isMultiGroup || isMultiElement) {
      const slots = new Set<MaterialSlotName>();
      for (const mid of batchElementIds) {
        const el = findBaseById(mid);
        if (!el) continue;
        const s = elementOverrides?.[mid]?.materialSlot ?? getPrimaryMaterialSlot(el);
        if (s) slots.add(s);
      }
      const first = slots.values().next().value ?? null;
      return { slot: first, mixed: slots.size > 1 };
    }
    if (selectedElement) {
      return { slot: selectedElement.materialSlot ?? null, mixed: false };
    }
    return { slot: null, mixed: false };
  }, [
    selectedGroup,
    selectedGroupMemberIds,
    isMultiGroup,
    isMultiElement,
    batchElementIds,
    selectedElement,
    findBaseById,
    elementOverrides,
  ]);

  const groupBaseSlot: MaterialSlotName = selectionSlotInfo.slot ?? activeSlot;

  // On selection change (or empty-space click): sync activeSlot & scope via the same pure resolver used on mount.
  const selectionKey = selectedGroupId
    ? `g:${selectedGroupId}`
    : isMultiGroup
      ? `gs:${selectedGroupIds.join(',')}`
      : isMultiElement
        ? `es:${selectedElementIds.join(',')}`
        : selectedElementId
          ? `e:${selectedElementId}`
          : `scene:${clearSelectionSeq}`;
  const prevTargetKeyRef = useRef<string>(selectionKey);
  useEffect(() => {
    if (selectionKey === prevTargetKeyRef.current) return;
    prevTargetKeyRef.current = selectionKey;

    const st = useStudioStore.getState();
    const resolved = resolveMaterialSelectionTarget(
      {
        blueprint: st.blueprint,
        studioState: st.studioState,
        usedMaterialSlots: st.usedMaterialSlots,
        selectedElementId: st.selectedElementId,
        selectedElementIds: st.selectedElementIds,
        selectedGroupId: st.selectedGroupId,
        selectedGroupIds: st.selectedGroupIds,
      },
      activeSlot,
    );
    setScope(resolved.scope);
    if (resolved.activeSlot !== activeSlot) {
      setActiveSlot(resolved.activeSlot);
    }
  }, [selectionKey, activeSlot]);

  useEffect(() => {
    setEditingSlotLabel(false);
  }, [activeSlot]);

  const handleChangeTexture = useCallback(
    (nextTex: CustomMaterialOverride['texture']) => {
      const st = useStudioStore.getState();
      const sState = st.studioState;
      if (!sState) return;
      const write = (
        rawCur: CustomMaterialOverride | undefined,
        setter: (next: CustomMaterialOverride) => void,
      ) => {
        const migrated = migrateLegacyMaterialOverride(rawCur);
        const prevPbr = migrated.pbrLayer ?? {};
        const nextPbr: Partial<MaterialPbrLayer> = { ...prevPbr };
        if (nextTex) {
          nextPbr.enabled = true;
          nextPbr.texture = nextTex;
        } else {
          nextPbr.enabled = false;
          delete nextPbr.texture;
        }
        const next: CustomMaterialOverride = { ...(rawCur ?? {}), pbrLayer: nextPbr };
        delete next.texture;
        setter(next);
      };

      if (scope === 'scene') {
        // In whole-scene mode, texture files remain strictly locked to each material/element.
        return;
      } else if (scope === 'group' && selectedGroupId) {
        const eff = resolveEffectiveGroups(st.blueprint, sState);
        write(eff.groups[selectedGroupId]?.customMaterial, (next) =>
          st.setGroupMaterialOverride(selectedGroupId, next),
        );
      } else if (scope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds.length > 0) {
        if (nextTex) {
          st.patchElementsMaterialOverride(batchElementIds, {
            pbrLayer: { enabled: true, texture: nextTex },
          });
        } else {
          st.beginHistoryBatch();
          st.resetElementsMaterialLayerField(batchElementIds, 'pbrLayer', 'texture');
          st.patchElementsMaterialOverride(batchElementIds, {
            pbrLayer: { enabled: false },
          });
          st.endHistoryBatch();
        }
      } else if (scope === 'element' && selectedElementId) {
        write(sState.elementOverrides[selectedElementId]?.customMaterial, (next) =>
          st.setElementMaterialOverride(selectedElementId, next),
        );
      } else {
        write(sState.materialOverrides[activeSlot], (next) =>
          st.setMaterialOverride(activeSlot, next),
        );
      }
    },
    [scope, selectedGroupId, isMultiElement, isMultiGroup, batchElementIds, selectedElementId, activeSlot],
  );

  const projectShaderItems = useMemo(
    () => collectProjectShaderItems(blueprintElements, userAddedElements, elementOverrides),
    [blueprintElements, userAddedElements, elementOverrides],
  );

  const handleSelectShaderItem = useCallback(
    (elementId: string) => {
      setHoveredMaterialSlot(null);
      setSelectedElement(elementId);
      setScope('element');
    },
    [setHoveredMaterialSlot, setSelectedElement],
  );

  const handleClearHoverSlot = useCallback(() => {
    setHoveredMaterialSlot(null);
  }, [setHoveredMaterialSlot]);

  const startRenameSlot = useCallback(
    (slot: MaterialSlotName) => {
      setActiveSlot(slot);
      setSlotLabelDraft(getSlotLabel(slot));
      setEditingSlotLabel(true);
    },
    [getSlotLabel],
  );

  const commitSlotRename = useCallback(() => {
    const trimmed = slotLabelDraft.trim();
    const defLabel = getDefaultSlotLabel(activeSlot);
    if (!trimmed || trimmed === defLabel) {
      setMaterialLabel(activeSlot, null);
    } else {
      setMaterialLabel(activeSlot, trimmed);
    }
    setEditingSlotLabel(false);
  }, [slotLabelDraft, getDefaultSlotLabel, activeSlot, setMaterialLabel]);

  if (!blueprintPalette || !materialOverrides) {
    return <div className="p-4 text-[13px] text-[#9aa3b2]">Загрузка материалов...</div>;
  }

  const effectiveScope: MaterialEditScope =
    scope === 'scene'
      ? 'scene'
      : scope === 'group' && selectedGroup
        ? 'group'
        : scope === 'element' && (selectedElement || ((isMultiElement || isMultiGroup) && batchElementIds.length > 0))
          ? 'element'
          : 'slot';

  const effectiveSlot: MaterialSlotName =
    effectiveScope === 'scene'
      ? (usedMaterialSlots[0] ?? activeSlot)
      : effectiveScope === 'group'
        ? groupBaseSlot
        : effectiveScope === 'element' && (isMultiElement || isMultiGroup)
          ? (selectionSlotInfo.slot ?? activeSlot)
          : effectiveScope === 'element' && selectedElement
            ? (selectedElement.materialSlot ?? activeSlot)
            : activeSlot;

  const isSelectedVfx =
    !isMultiElement &&
    !isMultiGroup &&
    effectiveScope === 'element' &&
    selectedElement?.type === 'energy_vfx';
  const isSelectedWater =
    !isMultiElement &&
    !isMultiGroup &&
    effectiveScope === 'element' &&
    selectedElement?.type === 'water_surface';
  const isSelectedLightGlow =
    !isMultiElement &&
    !isMultiGroup &&
    effectiveScope === 'element' &&
    selectedElement?.type === 'light_glow';
  const isSelectedParticleVfx =
    !isMultiElement &&
    !isMultiGroup &&
    effectiveScope === 'element' &&
    selectedElement?.type === 'particle_vfx';

  const activeShaderElementId =
    (isSelectedVfx || isSelectedWater || isSelectedLightGlow || isSelectedParticleVfx) &&
    selectedElement
      ? selectedElement.id
      : null;

  const sceneSlotCount =
    usedMaterialSlots.length > 0 ? usedMaterialSlots.length : MATERIAL_SLOT_NAMES.length;
  const activeSlotLabel = getSlotLabel(activeSlot);
  const activeSlotDefaultLabel = getDefaultSlotLabel(activeSlot);
  const activeSlotRenamed = Boolean(
    studioMaterialLabels?.[activeSlot] &&
      studioMaterialLabels[activeSlot] !== activeSlotDefaultLabel,
  );

  const projectPaletteSection = (
    <section className="p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-[#f3f5f8]">
          Палитра материалов
        </h2>
        <button
          type="button"
          onClick={() => setScope('scene')}
          className={`text-[13px] font-medium tabular-nums transition-colors duration-150 cursor-pointer ${
            effectiveScope === 'scene'
              ? 'text-[#4d88ff]'
              : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
          }`}
          title="Редактировать все материалы сцены одновременно"
        >
          Выбрать всю сцену ({sceneSlotCount})
        </button>
      </div>

      {usedMaterialSlots.length === 0 && projectShaderItems.length === 0 ? (
        <div className="py-3 text-center text-[13px] text-[#9aa3b2]">
          На сцене нет видимых материалов
        </div>
      ) : (
        <>
          {usedMaterialSlots.length > 0 && (
            <div className="grid grid-cols-2 gap-1">
              {usedMaterialSlots.map((slot) => {
                const slotOv = materialOverrides[slot];
                const swatch =
                  slotOv?.colorLayer?.color ??
                  slotOv?.color ??
                  blueprintPalette[slot] ??
                  DEFAULT_PALETTE[slot];
                const isModified = Boolean(slotOv || studioMaterialLabels?.[slot]);
                return (
                  <PaletteSlotRow
                    key={slot}
                    slot={slot}
                    label={getSlotLabel(slot)}
                    swatch={swatch}
                    count={materialSlotCounts[slot] ?? 0}
                    isModified={isModified}
                    isActive={effectiveScope === 'slot' && slot === activeSlot}
                    onSelect={(nextSlot) => {
                      setActiveSlot(nextSlot);
                      setScope('slot');
                    }}
                    onHover={setHoveredMaterialSlot}
                    onDoubleClick={startRenameSlot}
                  />
                );
              })}
            </div>
          )}

          {projectShaderItems.length > 0 && (
            <div className="pt-2.5 border-t border-white/[0.08] space-y-2">
              <div className="flex items-center justify-between text-[13px] text-[#9aa3b2]">
                <span className="font-medium">Свет и вода</span>
                <span className="tabular-nums">{projectShaderItems.length}</span>
              </div>
              <div className="grid grid-cols-2 gap-1">
                {projectShaderItems.map((item) => (
                  <PaletteShaderRow
                    key={item.id}
                    item={item}
                    isActive={activeShaderElementId === item.id}
                    onSelect={handleSelectShaderItem}
                    onHoverClearSlot={handleClearHoverSlot}
                  />
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Per-building material slot display name editor */}
      {effectiveScope === 'slot' && usedMaterialSlots.length > 0 && (
        <div className="pt-2.5 border-t border-white/[0.08] flex items-center justify-between gap-2">
          {editingSlotLabel ? (
            <div className="flex-1 flex items-center gap-1.5 min-w-0">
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
                className="flex-1 min-w-0 h-8 px-2.5 rounded-md bg-[#111317] border border-[#4d88ff] text-[13px] text-[#f3f5f8] outline-none"
              />
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  commitSlotRename();
                }}
                className="h-8 w-8 rounded-md bg-[#272c36] flex items-center justify-center text-[#4d88ff] hover:text-[#8eb5ff] cursor-pointer"
                aria-label="Сохранить название материала"
              >
                <Check className="w-4 h-4" strokeWidth={1.8} />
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
                <span className="text-[14px] font-medium text-[#f3f5f8] truncate group-hover:text-[#4d88ff] transition-colors duration-150">
                  {activeSlotLabel}
                </span>
                <Pencil
                  className="w-3.5 h-3.5 text-[#9aa3b2] group-hover:text-[#f3f5f8] shrink-0"
                  strokeWidth={1.6}
                />
              </button>
              <div className="flex items-center gap-1.5 shrink-0">
                <ParamResetButton
                  modified={activeSlotRenamed}
                  onReset={() => setMaterialLabel(activeSlot, null)}
                  label="Название материала"
                  defaultLabel={activeSlotDefaultLabel}
                  paramId={`materialLabel.${activeSlot}`}
                />
                <span className="text-[13px] text-[#9aa3b2]">{activeSlot}</span>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );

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
        {projectPaletteSection}
        <section className="p-3 space-y-3">
          <div className="flex items-center justify-between gap-2 py-0.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#f3f5f8] truncate">
                <Sparkles className="w-3.5 h-3.5 text-[#58c4ff] shrink-0" strokeWidth={1.6} />
                <span className="truncate">{selectedElement.name}</span>
              </div>
              <div className="text-[13px] text-[#9aa3b2]">Процедурный VFX-эффект</div>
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
            onClick={() =>
              applyElementOverride(selectedElement.id, {
                paramsPatch: undefined,
                customMaterial: undefined,
              })
            }
            className="w-full flex items-center justify-center gap-1.5 h-8 rounded-lg text-[13px] font-medium bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer"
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
        {projectPaletteSection}
        <section className="p-3 space-y-3">
          <div className="flex items-center justify-between gap-2 py-0.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#f3f5f8] truncate">
                <Waves className="w-3.5 h-3.5 text-[#52e1ff] shrink-0" strokeWidth={1.6} />
                <span className="truncate">{selectedElement.name}</span>
              </div>
              <div className="text-[13px] text-[#9aa3b2]">Стилизованный шейдер воды</div>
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
            onClick={() => applyElementOverride(selectedElement.id, { paramsPatch: undefined })}
            className="w-full flex items-center justify-center gap-1.5 h-8 rounded-lg text-[13px] font-medium bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Сбросить воду</span>
          </button>
        </section>
      </div>
    );
  }

  // Dedicated volumetric light-source glow inspector for light_glow elements
  if (isSelectedLightGlow && selectedElement) {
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
      applyElementOverride(selectedElement.id, {
        paramsPatch: { ...(selectedElement.paramsPatch ?? {}), ...nextPatch },
      });
    };

    const resetGlowParam = (key: keyof LightGlowParams) => {
      const next = { ...(selectedElement.paramsPatch ?? {}) };
      delete next[key];
      applyElementOverride(selectedElement.id, {
        paramsPatch: Object.keys(next).length > 0 ? next : undefined,
      });
    };

    const hasGlowEdit = Boolean(
      selectedElement.paramsPatch && Object.keys(selectedElement.paramsPatch).length > 0,
    );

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
        {projectPaletteSection}
        <section className="p-3 space-y-3">
          <div className="flex items-center justify-between gap-2 py-0.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#f3f5f8] truncate">
                <Sun className="w-3.5 h-3.5 text-[#ffbe55] shrink-0" strokeWidth={1.6} />
                <span className="truncate">{selectedElement.name}</span>
              </div>
              <div className="text-[13px] text-[#9aa3b2]">Объёмное свечение (Glow)</div>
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
            onClick={() => applyElementOverride(selectedElement.id, { paramsPatch: undefined })}
            className="w-full flex items-center justify-center gap-1.5 h-8 rounded-lg text-[13px] font-medium bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Сбросить свечение</span>
          </button>
        </section>
      </div>
    );
  }

  // Dedicated GPU instanced particle shader inspector for particle_vfx elements
  if (isSelectedParticleVfx && selectedElement) {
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
      applyElementOverride(selectedElement.id, {
        paramsPatch: { ...(selectedElement.paramsPatch ?? {}), ...nextPatch },
      });
    };

    const resetPartParam = (key: keyof ParticleVfxParams) => {
      const next = { ...(selectedElement.paramsPatch ?? {}) };
      delete next[key];
      applyElementOverride(selectedElement.id, {
        paramsPatch: Object.keys(next).length > 0 ? next : undefined,
      });
    };

    const hasPartEdit = Boolean(
      selectedElement.paramsPatch && Object.keys(selectedElement.paramsPatch).length > 0,
    );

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
        {projectPaletteSection}
        <section className="p-3 space-y-3">
          <div className="flex items-center justify-between gap-2 py-0.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#f3f5f8] truncate">
                <Sparkles className="w-3.5 h-3.5 text-[#ffd966] shrink-0" strokeWidth={1.6} />
                <span className="truncate">{selectedElement.name}</span>
              </div>
              <div className="text-[13px] text-[#9aa3b2]">GPU-шейдер частиц</div>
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
            onClick={() => applyElementOverride(selectedElement.id, { paramsPatch: undefined })}
            className="w-full flex items-center justify-center gap-1.5 h-8 rounded-lg text-[13px] font-medium bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Сбросить частицы</span>
          </button>
        </section>
      </div>
    );
  }

  const blueprintSlotDefault = blueprintDefaultMaterials?.[effectiveSlot];
  const userSlotOverride =
    effectiveScope === 'slot'
      ? materialOverrides[activeSlot]
      : effectiveScope === 'scene'
        ? materialOverrides[effectiveSlot]
        : undefined;

  const normSlotDefault = blueprintSlotDefault
    ? migrateLegacyMaterialOverride(blueprintSlotDefault)
    : undefined;
  const normSlotUser = materialOverrides[effectiveSlot]
    ? migrateLegacyMaterialOverride(materialOverrides[effectiveSlot])
    : undefined;
  const inheritedSlotOverride =
    mergeCustomMaterialOverrides(normSlotDefault, normSlotUser) ?? {};

  const ancestorChainMatForElement = mergeGroupChainMaterials(
    selectedElement?.baseCustomMaterial
      ? [
          { customMaterial: migrateLegacyMaterialOverride(selectedElement.baseCustomMaterial) },
          ...ancestorGroupsForElement.map((g) => ({
            customMaterial: g.customMaterial
              ? migrateLegacyMaterialOverride(g.customMaterial)
              : undefined,
          })),
        ]
      : ancestorGroupsForElement.map((g) => ({
          customMaterial: g.customMaterial
            ? migrateLegacyMaterialOverride(g.customMaterial)
            : undefined,
        })),
  );
  const ancestorChainMatForGroup = mergeGroupChainMaterials(
    ancestorGroupsAboveSelectedGroup.map((g) => ({
      customMaterial: g.customMaterial
        ? migrateLegacyMaterialOverride(g.customMaterial)
        : undefined,
    })),
  );
  const inheritedGroupOverride =
    effectiveScope === 'element' && ancestorChainMatForElement
      ? (mergeCustomMaterialOverrides(inheritedSlotOverride, ancestorChainMatForElement) ??
        inheritedSlotOverride)
      : effectiveScope === 'group' && ancestorChainMatForGroup
        ? (mergeCustomMaterialOverrides(inheritedSlotOverride, ancestorChainMatForGroup) ??
          inheritedSlotOverride)
        : inheritedSlotOverride;

  const rawCurrentOverride: CustomMaterialOverride =
    effectiveScope === 'group' && selectedGroup
      ? (selectedGroup.customMaterial ?? {})
      : effectiveScope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds.length > 0
        ? (elementOverrides?.[batchElementIds[0]]?.customMaterial ?? {})
        : effectiveScope === 'element' && selectedElement
          ? (selectedElement.customMaterial ?? {})
          : (userSlotOverride ?? {});
  const normCurrent = migrateLegacyMaterialOverride(rawCurrentOverride);

  const slotBaseColor =
    normSlotDefault?.colorLayer?.color ??
    blueprintPalette[effectiveSlot] ??
    DEFAULT_PALETTE[effectiveSlot];
  const slotSpec = createStylizedMaterialConfig(effectiveSlot, slotBaseColor);

  const inheritedColorFallback =
    effectiveScope === 'group'
      ? (inheritedGroupOverride.colorLayer?.color ?? slotBaseColor)
      : effectiveScope === 'element' && selectedElement
        ? (inheritedGroupOverride.colorLayer?.color ?? selectedElement.colorOverride ?? slotBaseColor)
        : (normSlotDefault?.colorLayer?.color ?? slotBaseColor);

  const inheritedBaselineOverride =
    effectiveScope === 'slot' || effectiveScope === 'scene' ? normSlotDefault : inheritedGroupOverride;
  const baselineLayers = resolveEffectiveMaterialLayers(
    inheritedBaselineOverride,
    inheritedColorFallback,
    slotSpec,
  );
  const mergedForDisplay =
    mergeCustomMaterialOverrides(inheritedBaselineOverride, normCurrent) ?? inheritedBaselineOverride;
  const activeLayers = resolveEffectiveMaterialLayers(
    mergedForDisplay,
    inheritedColorFallback,
    slotSpec,
  );

  const { colorLayer, pbrLayer, stylizedLayer } = activeLayers;
  const baseColorLayer = baselineLayers.colorLayer;
  const basePbrLayer = baselineLayers.pbrLayer;
  const baseStylizedLayer = baselineLayers.stylizedLayer;

  // In whole-scene mode, find the first textured material in the scene so Auto-PBR sliders
  // stay visible and representative even when usedMaterialSlots[0] has no texture.
  let displayPbrLayer = pbrLayer;
  let displayBasePbrLayer = basePbrLayer;
  let sceneTexturedCount = 0;
  if (effectiveScope === 'scene') {
    const scanSlots = usedMaterialSlots.length > 0 ? usedMaterialSlots : MATERIAL_SLOT_NAMES;
    let repPbr: MaterialPbrLayer | null = null;
    let repBasePbr: MaterialPbrLayer | null = null;
    for (const s of scanSlots) {
      const sDef = blueprintDefaultMaterials?.[s]
        ? migrateLegacyMaterialOverride(blueprintDefaultMaterials[s])
        : undefined;
      const sUser = materialOverrides[s]
        ? migrateLegacyMaterialOverride(materialOverrides[s])
        : undefined;
      const sMerged = mergeCustomMaterialOverrides(sDef, sUser);
      const sFallback = sDef?.colorLayer?.color ?? blueprintPalette[s] ?? DEFAULT_PALETTE[s];
      const sSpec = createStylizedMaterialConfig(s, sFallback);
      const sActive = resolveEffectiveMaterialLayers(sMerged, sFallback, sSpec).pbrLayer;
      if (sActive.texture?.url) {
        sceneTexturedCount += 1;
        if (!repPbr) {
          repPbr = sActive;
          repBasePbr = resolveEffectiveMaterialLayers(sDef, sFallback, sSpec).pbrLayer;
        }
      }
    }
    if (repPbr && repBasePbr) {
      displayPbrLayer = repPbr;
      displayBasePbrLayer = repBasePbr;
    }
  }

  const currentOverrideColorLayer = normCurrent.colorLayer ?? {};
  const currentOverridePbrLayer = normCurrent.pbrLayer ?? {};
  const currentOverrideStylizedLayer = normCurrent.stylizedLayer ?? {};

  const isTextureInherited =
    (effectiveScope === 'group' || effectiveScope === 'element') &&
    !currentOverridePbrLayer.texture &&
    Boolean(basePbrLayer.texture);

  const writeTargetOverride = (next: CustomMaterialOverride | null) => {
    if (effectiveScope === 'scene') {
      if (next === null) {
        resetAllMaterialsOverride();
      } else {
        patchAllMaterialsOverride(next);
      }
    } else if (effectiveScope === 'group' && selectedGroup) {
      setGroupMaterialOverride(selectedGroup.id, next);
    } else if (effectiveScope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds.length > 0) {
      setElementsMaterialOverride(batchElementIds, next);
    } else if (effectiveScope === 'element' && selectedElement) {
      setElementMaterialOverride(selectedElement.id, next);
    } else {
      setMaterialOverride(activeSlot, next);
    }
  };

  const commitLayerPatch = <
    L extends 'colorLayer' | 'pbrLayer' | 'stylizedLayer',
    P extends L extends 'colorLayer'
      ? Partial<MaterialColorLayer>
      : L extends 'pbrLayer'
        ? Partial<MaterialPbrLayer>
        : Partial<MaterialStylizedLayer>,
  >(
    layerKey: L,
    patch: P,
  ) => {
    if (effectiveScope === 'scene') {
      const cleanPatch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) cleanPatch[k] = v;
      }
      if (Object.keys(cleanPatch).length > 0) {
        patchAllMaterialsOverride({
          [layerKey]: cleanPatch,
        } as CustomMaterialOverride);
      }
      return;
    }
    if (effectiveScope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds.length > 0) {
      const cleanPatch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) cleanPatch[k] = v;
      }
      if (Object.keys(cleanPatch).length > 0) {
        patchElementsMaterialOverride(batchElementIds, {
          [layerKey]: cleanPatch,
        } as CustomMaterialOverride);
      }
      return;
    }
    const existingLayer = (normCurrent[layerKey] ?? {}) as Record<string, unknown>;
    const nextLayer: Record<string, unknown> = { ...existingLayer, ...patch };
    for (const [k, v] of Object.entries(nextLayer)) {
      if (v === undefined) delete nextLayer[k];
    }
    const next: CustomMaterialOverride = {
      ...rawCurrentOverride,
      [layerKey]: Object.keys(nextLayer).length > 0 ? nextLayer : undefined,
    };
    writeTargetOverride(next);
  };

  const resetLayerField = <
    L extends 'colorLayer' | 'pbrLayer' | 'stylizedLayer',
  >(
    layerKey: L,
    field: string,
  ) => {
    if (effectiveScope === 'scene') {
      resetAllMaterialsLayerField(layerKey, field);
      return;
    }
    if (effectiveScope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds.length > 0) {
      resetElementsMaterialLayerField(batchElementIds, layerKey, field);
      return;
    }
    const existingLayer = (normCurrent[layerKey] ?? {}) as Record<string, unknown>;
    if (!(field in existingLayer)) return;
    const nextLayer = { ...existingLayer };
    delete nextLayer[field];
    const next: CustomMaterialOverride = {
      ...rawCurrentOverride,
      [layerKey]: Object.keys(nextLayer).length > 0 ? nextLayer : undefined,
    };
    // Clear matching legacy flat field when resetting a migrated field so it doesn't ghost back
    if (layerKey === 'colorLayer' && (field === 'color' || field === 'roughness' || field === 'metalness')) {
      delete next[field];
    } else if (layerKey === 'stylizedLayer') {
      if (field === 'handPaintStrength') delete next.handPaintBlend;
      else if (field in next) delete next[field as keyof CustomMaterialOverride];
    } else if (layerKey === 'pbrLayer' && field === 'texture') {
      delete next.texture;
    }
    writeTargetOverride(next);
  };

  const setStylizedField = <K extends keyof MaterialStylizedLayer>(
    key: K,
    nextVal: MaterialStylizedLayer[K],
    defaultVal: MaterialStylizedLayer[K],
    epsilon: number = 0.005,
  ) => {
    if (
      (typeof nextVal === 'string' || typeof nextVal === 'number') &&
      (typeof defaultVal === 'string' || typeof defaultVal === 'number') &&
      computeProceduralOverrideAction(nextVal, defaultVal, epsilon) === 'reset'
    ) {
      resetLayerField('stylizedLayer', key);
    } else {
      commitLayerPatch('stylizedLayer', { [key]: nextVal } as Partial<MaterialStylizedLayer>);
    }
  };

  const toggleLayerEnabled = (
    layerKey: 'colorLayer' | 'pbrLayer' | 'stylizedLayer',
    enabled: boolean,
  ) => {
    // Preserve all currently saved fields inside the layer when toggling OFF/ON!
    if (layerKey === 'colorLayer') {
      commitLayerPatch('colorLayer', { enabled });
    } else if (layerKey === 'pbrLayer') {
      const isMultiBatch =
        effectiveScope === 'scene' ||
        (effectiveScope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds.length > 0);
      commitLayerPatch('pbrLayer', {
        enabled,
        ...(!isMultiBatch && currentOverridePbrLayer.texture
          ? { texture: currentOverridePbrLayer.texture }
          : {}),
      });
    } else {
      commitLayerPatch('stylizedLayer', { enabled });
    }
  };

  const resetCurrent = () => {
    writeTargetOverride(null);
  };

  const hasCustomOverride =
    effectiveScope === 'scene'
      ? Object.values(materialOverrides).some((ov) => Boolean(ov && Object.keys(ov).length > 0)) ||
        Object.values(elementOverrides ?? {}).some((ov) =>
          Boolean(ov?.customMaterial && Object.keys(ov.customMaterial).length > 0),
        ) ||
        Object.values(userGroups ?? {}).some((g) =>
          Boolean(g?.customMaterial && Object.keys(g.customMaterial).length > 0),
        )
      : effectiveScope === 'slot'
        ? Boolean(userSlotOverride && Object.keys(userSlotOverride).length > 0)
        : effectiveScope === 'element' && (isMultiElement || isMultiGroup)
          ? batchElementIds.some((id) =>
              Boolean(
                elementOverrides?.[id]?.customMaterial &&
                  Object.keys(elementOverrides[id]!.customMaterial!).length > 0,
              ),
            )
          : Object.keys(rawCurrentOverride).length > 0;

  const ctxSlot: MaterialSlotName = selectionSlotInfo.slot ?? activeSlot;
  const ctxSlotLabel = getSlotLabel(ctxSlot);
  const ctxSlotCount = materialSlotCounts[ctxSlot] ?? 0;
  const ctxSlotSwatch =
    materialOverrides[ctxSlot]?.colorLayer?.color ??
    materialOverrides[ctxSlot]?.color ??
    blueprintPalette[ctxSlot] ??
    DEFAULT_PALETTE[ctxSlot];
  const ctxTargetTitle = selectedGroup
    ? selectedGroup.name
    : isMultiGroup
      ? `${selectedGroupIds.length} групп (${batchElementIds.length} эл.)`
      : isMultiElement
        ? `${batchElementIds.length} элементов`
        : selectedElement
          ? selectedElement.name
          : '';
  const isProceduralSingleElement = Boolean(
    !selectedGroup &&
      !isMultiGroup &&
      !isMultiElement &&
      selectedElement &&
      isProceduralShaderElementType(selectedElement.type),
  );
  const showSelectionBanner = Boolean(
    selectedGroup ||
      selectedElement ||
      ((isMultiElement || isMultiGroup) && batchElementIds.length > 0),
  );
  const handleReassignSelectionSlot = (nextSlot: MaterialSlotName) => {
    if (selectedGroup) {
      setGroupMaterialSlot(selectedGroup.id, nextSlot);
    } else if (isMultiGroup) {
      const st = useStudioStore.getState();
      st.beginHistoryBatch();
      for (const gid of selectedGroupIds) {
        st.setGroupMaterialSlot(gid, nextSlot);
      }
      st.endHistoryBatch();
    } else if (isMultiElement) {
      const st = useStudioStore.getState();
      st.beginHistoryBatch();
      for (const id of batchElementIds) {
        st.setElementMaterialSlot(id, nextSlot);
      }
      st.endHistoryBatch();
    } else if (selectedElement) {
      setElementMaterialSlot(selectedElement.id, nextSlot);
    }
    setActiveSlot(nextSlot);
  };

  const currentRoughness = colorLayer.roughness ?? slotSpec.roughness;
  const defaultRoughness = baseColorLayer.roughness ?? slotSpec.roughness;
  const currentMetalness = colorLayer.metalness ?? slotSpec.metalness;
  const defaultMetalness = baseColorLayer.metalness ?? slotSpec.metalness;

  const colorModified =
    currentOverrideColorLayer.color !== undefined &&
    isParamModified(colorLayer.color ?? inheritedColorFallback, baseColorLayer.color ?? inheritedColorFallback);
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

  const handPaintModified =
    currentOverrideStylizedLayer.handPaintStrength !== undefined &&
    isParamModified(stylizedLayer.handPaintStrength, baseStylizedLayer.handPaintStrength, 0.005);
  const handPaintStyleModified =
    currentOverrideStylizedLayer.handPaintStyle !== undefined &&
    stylizedLayer.handPaintStyle !== baseStylizedLayer.handPaintStyle;
  const procSurfaceModified =
    currentOverrideStylizedLayer.proceduralSurface !== undefined &&
    stylizedLayer.proceduralSurface !== baseStylizedLayer.proceduralSurface;
  const surfaceScaleModified =
    currentOverrideStylizedLayer.surfaceScale !== undefined &&
    isParamModified(stylizedLayer.surfaceScale, baseStylizedLayer.surfaceScale, 0.01);
  const surfaceStrengthModified =
    currentOverrideStylizedLayer.surfaceStrength !== undefined &&
    isParamModified(stylizedLayer.surfaceStrength, baseStylizedLayer.surfaceStrength, 0.005);
  const edgeWearModified =
    currentOverrideStylizedLayer.edgeWear !== undefined &&
    isParamModified(stylizedLayer.edgeWear, baseStylizedLayer.edgeWear, 0.005);
  const topCoverModified =
    currentOverrideStylizedLayer.topCover !== undefined &&
    isParamModified(stylizedLayer.topCover, baseStylizedLayer.topCover, 0.005);
  const topCoverColorModified =
    currentOverrideStylizedLayer.topCoverColor !== undefined &&
    isParamModified(stylizedLayer.topCoverColor, baseStylizedLayer.topCoverColor);
  const heightGradientModified =
    currentOverrideStylizedLayer.heightGradient !== undefined &&
    isParamModified(stylizedLayer.heightGradient, baseStylizedLayer.heightGradient, 0.005);
  const brushNormalStrengthModified =
    currentOverrideStylizedLayer.brushNormalStrength !== undefined &&
    isParamModified(stylizedLayer.brushNormalStrength, baseStylizedLayer.brushNormalStrength, 0.005);
  const brushNormalScaleModified =
    currentOverrideStylizedLayer.brushNormalScale !== undefined &&
    isParamModified(stylizedLayer.brushNormalScale, baseStylizedLayer.brushNormalScale, 0.01);
  const brushFacetsModified =
    currentOverrideStylizedLayer.brushFacets !== undefined &&
    isParamModified(stylizedLayer.brushFacets, baseStylizedLayer.brushFacets, 0.005);
  const paintedSpecularModified =
    currentOverrideStylizedLayer.paintedSpecular !== undefined &&
    isParamModified(stylizedLayer.paintedSpecular, baseStylizedLayer.paintedSpecular, 0.005);
  const chromaticSplashModified =
    currentOverrideStylizedLayer.chromaticSplash !== undefined &&
    isParamModified(stylizedLayer.chromaticSplash, baseStylizedLayer.chromaticSplash, 0.005);
  const chiselSculptModified =
    currentOverrideStylizedLayer.chiselSculpt !== undefined &&
    isParamModified(stylizedLayer.chiselSculpt, baseStylizedLayer.chiselSculpt, 0.005);
  const chippedPaintModified =
    currentOverrideStylizedLayer.chippedPaint !== undefined &&
    isParamModified(stylizedLayer.chippedPaint, baseStylizedLayer.chippedPaint, 0.005);
  const chippedUndercoatModified =
    currentOverrideStylizedLayer.chippedUndercoatColor !== undefined &&
    isParamModified(stylizedLayer.chippedUndercoatColor, baseStylizedLayer.chippedUndercoatColor);
  const groundDampnessModified =
    currentOverrideStylizedLayer.groundDampness !== undefined &&
    isParamModified(stylizedLayer.groundDampness, baseStylizedLayer.groundDampness, 0.005);
  const grimeDripsModified =
    currentOverrideStylizedLayer.grimeDrips !== undefined &&
    isParamModified(stylizedLayer.grimeDrips, baseStylizedLayer.grimeDrips, 0.005);
  const macroWashModified =
    currentOverrideStylizedLayer.macroWash !== undefined &&
    isParamModified(stylizedLayer.macroWash, baseStylizedLayer.macroWash, 0.005);
  const translucencyModified =
    currentOverrideStylizedLayer.translucency !== undefined &&
    isParamModified(stylizedLayer.translucency, baseStylizedLayer.translucency, 0.005);
  const foliageHueModified =
    currentOverrideStylizedLayer.foliageHueRange !== undefined &&
    isParamModified(stylizedLayer.foliageHueRange, baseStylizedLayer.foliageHueRange, 0.002);
  const foliageSatModified =
    currentOverrideStylizedLayer.foliageSatRange !== undefined &&
    isParamModified(stylizedLayer.foliageSatRange, baseStylizedLayer.foliageSatRange, 0.005);
  const foliageValModified =
    currentOverrideStylizedLayer.foliageValRange !== undefined &&
    isParamModified(stylizedLayer.foliageValRange, baseStylizedLayer.foliageValRange, 0.005);
  const foliageCrownModified =
    currentOverrideStylizedLayer.foliageCrownGradient !== undefined &&
    isParamModified(
      stylizedLayer.foliageCrownGradient,
      baseStylizedLayer.foliageCrownGradient,
      0.005,
    );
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
  const showFoliageToneRange =
    effectiveScope === 'scene' ||
    effectiveSlot === 'foliage' ||
    effectiveSlot === 'grass' ||
    selectedElement?.type === 'stylized_tree' ||
    selectedElement?.type === 'stylized_bush' ||
    selectedElement?.type === 'flower_bed' ||
    selectedElement?.type === 'foliage_scatter' ||
    selectedElement?.type === 'ivy_scatter';

  return (
    <div className="divide-y divide-white/[0.08]">
      {/* 1. Global Project Palette (ALWAYS visible: material slots + SFX/shader elements) */}
      {projectPaletteSection}

      {/* 2. Whole-Scene Material Banner when editing all scene materials */}
      {effectiveScope === 'scene' && (
        <section className="px-4 py-3 space-y-1 bg-[#1f232b]/60">
          <div className="flex items-center gap-2 text-[14px] font-medium text-[#f3f5f8]">
            <Layers className="w-4 h-4 text-[#4d88ff] shrink-0" strokeWidth={1.7} />
            <span>Вся сцена ({sceneSlotCount} материалов)</span>
          </div>
          <p className="text-[13px] text-[#9aa3b2] leading-snug">
            Изменения ниже применяются сразу ко всем элементам здания
          </p>
        </section>
      )}

      {/* 2b. Active Selection Context Banner (explicit Shared Palette vs Unique Override toggle) */}
      {showSelectionBanner && (
        <section className="p-3 space-y-2.5 bg-[#181b21]/80">
          {isProceduralSingleElement && selectedElement ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0 text-[13px]">
                  {selectedElement.type === 'energy_vfx' ? (
                    <Sparkles className="w-3.5 h-3.5 text-[#58c4ff] shrink-0" strokeWidth={1.6} />
                  ) : selectedElement.type === 'light_glow' ? (
                    <Sun className="w-3.5 h-3.5 text-[#ffbe55] shrink-0" strokeWidth={1.6} />
                  ) : selectedElement.type === 'particle_vfx' ? (
                    <Sparkles className="w-3.5 h-3.5 text-[#ffd966] shrink-0" strokeWidth={1.6} />
                  ) : (
                    <Waves className="w-3.5 h-3.5 text-[#52e1ff] shrink-0" strokeWidth={1.6} />
                  )}
                  <span className="text-[#9aa3b2] shrink-0">Выбрано:</span>
                  <span className="font-medium text-[#f3f5f8] truncate">{ctxTargetTitle}</span>
                </div>
                <span className="text-[13px] tabular-nums text-[#9aa3b2] shrink-0">
                  {selectedElement.type}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setScope('element')}
                className="w-full h-7 px-2.5 rounded-md text-[13px] font-medium bg-[#272c36] hover:bg-[#2f3340] text-[#f3f5f8] ring-1 ring-inset ring-[#4d88ff]/35 transition-colors cursor-pointer"
              >
                {selectedElement.type === 'energy_vfx'
                  ? 'Открыть настройки VFX'
                  : selectedElement.type === 'light_glow'
                    ? 'Открыть настройки свечения'
                    : selectedElement.type === 'particle_vfx'
                      ? 'Открыть настройки частиц'
                      : 'Открыть настройки воды'}
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0 text-[13px]">
                  {selectedGroup ? (
                    selectedGroup.source === 'category' || isCategoryGroupId(selectedGroup.id) ? (
                      <Folder className="w-3.5 h-3.5 text-[#4d88ff] shrink-0" strokeWidth={1.6} />
                    ) : (
                      <Layers className="w-3.5 h-3.5 text-[#4d88ff] shrink-0" strokeWidth={1.6} />
                    )
                  ) : isMultiGroup ? (
                    <Layers className="w-3.5 h-3.5 text-[#4d88ff] shrink-0" strokeWidth={1.6} />
                  ) : null}
                  <span className="text-[#9aa3b2] shrink-0">Выбрано:</span>
                  <span className="font-medium text-[#f3f5f8] truncate">{ctxTargetTitle}</span>
                </div>
              </div>

              {selectionSlotInfo.slot !== null && (
                <>
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="flex items-center gap-1.5 text-[#9aa3b2] min-w-0">
                      <span>Материал:</span>
                      <span
                        className="w-2.5 h-2.5 rounded-full ring-1 ring-inset ring-white/25 shrink-0"
                        style={{ backgroundColor: ctxSlotSwatch }}
                      />
                      <span className="text-[#f3f5f8] font-medium truncate">
                        {selectionSlotInfo.mixed ? `Смешанные (${ctxSlotLabel}…)` : ctxSlotLabel}
                      </span>
                    </span>
                    <select
                      value={selectionSlotInfo.mixed ? '' : (selectionSlotInfo.slot ?? '')}
                      onChange={(e) => {
                        const next = e.target.value as MaterialSlotName;
                        if (next) handleReassignSelectionSlot(next);
                      }}
                      aria-label="Сменить слот материала для выбранного"
                      className="h-6 px-1.5 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff] shrink-0"
                    >
                      {selectionSlotInfo.mixed && (
                        <option value="" className="bg-[#181b21] text-[#9aa3b2]">
                          Назначить…
                        </option>
                      )}
                      {MATERIAL_SLOT_NAMES.map((slot) => (
                        <option key={slot} value={slot} className="bg-[#181b21] text-[#f3f5f8]">
                          {getSlotLabel(slot)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => {
                        if (selectionSlotInfo.slot) {
                          setActiveSlot(selectionSlotInfo.slot);
                        }
                        setScope('slot');
                      }}
                      className={`min-h-[30px] px-2 py-1 rounded-md text-[13px] font-medium leading-tight text-center transition-colors cursor-pointer ${
                        effectiveScope === 'slot' && activeSlot === ctxSlot
                          ? 'bg-[#272c36] text-[#f3f5f8] ring-1 ring-inset ring-white/[0.10]'
                          : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                      }`}
                      title={`Редактировать общий материал «${ctxSlotLabel}» для всех объектов в этом слоте`}
                    >
                      Общий материал «{ctxSlotLabel}» ({ctxSlotCount} об.)
                    </button>
                    <button
                      type="button"
                      onClick={() => setScope(selectedGroup ? 'group' : 'element')}
                      className={`min-h-[30px] px-2 py-1 rounded-md text-[13px] font-medium leading-tight text-center transition-colors cursor-pointer ${
                        effectiveScope === 'group' || effectiveScope === 'element'
                          ? 'bg-[#272c36] text-[#f3f5f8] ring-1 ring-inset ring-[#4d88ff]/40'
                          : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                      }`}
                      title="Создать или изменить уникальный локальный материал только для выбранного"
                    >
                      Уникальный для выбранного
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </section>
      )}

      {/* 3-Step Flat Material Editor: Цвет и тон -> Текстура поверхности -> Художественные эффекты */}
      {/* Step 1: Цвет и тон */}
      <section>
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
            <input
              type="checkbox"
              checked={colorLayer.enabled}
              onChange={(e) => toggleLayerEnabled('colorLayer', e.target.checked)}
              className="studio-check shrink-0"
              aria-label="Цвет и тон"
            />
            <span className="text-[15px] font-semibold text-[#f3f5f8] truncate">
              Цвет и тон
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
                    onReset={() => resetLayerField('colorLayer', 'fillMode')}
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
                        onClick={() => commitLayerPatch('colorLayer', { fillMode: mode })}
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
                      onReset={() => resetLayerField('colorLayer', 'color')}
                      label="Базовый цвет"
                      defaultLabel={(baseColorLayer.color ?? inheritedColorFallback).toLowerCase()}
                      paramId="colorLayer.color"
                    />
                    <EditableHexColor
                      value={colorLayer.color ?? inheritedColorFallback}
                      fallback="#f3e6cf"
                      onChange={(color) => commitLayerPatch('colorLayer', { color })}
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
                        onReset={() => resetLayerField('colorLayer', 'gradientTopColor')}
                        label="Верхний цвет"
                        defaultLabel={(baseColorLayer.gradientTopColor ?? inheritedColorFallback).toLowerCase()}
                        paramId="colorLayer.gradientTopColor"
                      />
                      <EditableHexColor
                        value={colorLayer.gradientTopColor ?? inheritedColorFallback}
                        fallback="#ffffff"
                        compact
                        onChange={(gradientTopColor) =>
                          commitLayerPatch('colorLayer', { gradientTopColor })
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
                        onReset={() => resetLayerField('colorLayer', 'gradientBottomColor')}
                        label="Нижний цвет"
                        defaultLabel={(baseColorLayer.gradientBottomColor ?? inheritedColorFallback).toLowerCase()}
                        paramId="colorLayer.gradientBottomColor"
                      />
                      <EditableHexColor
                        value={colorLayer.gradientBottomColor ?? inheritedColorFallback}
                        fallback="#808080"
                        compact
                        onChange={(gradientBottomColor) =>
                          commitLayerPatch('colorLayer', { gradientBottomColor })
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
                              commitLayerPatch('colorLayer', { gradientBias })
                            }
                            ariaLabel="Смещение градиента"
                            widthClass="w-11"
                          />
                          <ParamResetButton
                            modified={gradBiasModified}
                            onReset={() => resetLayerField('colorLayer', 'gradientBias')}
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
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) =>
                          commitLayerPatch('colorLayer', {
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
                              commitLayerPatch('colorLayer', { gradientContrast })
                            }
                            ariaLabel="Контраст градиента"
                            widthClass="w-11"
                          />
                          <ParamResetButton
                            modified={gradContrastModified}
                            onReset={() => resetLayerField('colorLayer', 'gradientContrast')}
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
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) =>
                          commitLayerPatch('colorLayer', {
                            gradientContrast: parseFloat(e.target.value),
                          })
                        }
                        className="studio-slider w-full"
                      />
                    </div>
                  </div>
                </div>
              )}

              {displayPbrLayer.enabled && Boolean(displayPbrLayer.texture?.url) ? (
                <div className="text-[13px] text-[#9aa3b2] py-0.5">
                  Шероховатость настраивается в разделе «Текстура поверхности».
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
                        onChange={(roughness) => commitLayerPatch('colorLayer', { roughness })}
                        ariaLabel="Шероховатость"
                      />
                      <ParamResetButton
                        modified={roughnessModified}
                        onReset={() => resetLayerField('colorLayer', 'roughness')}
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
                    onPointerDown={beginHistoryBatch}
                    onPointerUp={endHistoryBatch}
                    onBlur={endHistoryBatch}
                    onChange={(e) =>
                      commitLayerPatch('colorLayer', { roughness: parseFloat(e.target.value) })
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
                      onChange={(metalness) => commitLayerPatch('colorLayer', { metalness })}
                      ariaLabel="Металличность"
                    />
                    <ParamResetButton
                      modified={metalnessModified}
                      onReset={() => resetLayerField('colorLayer', 'metalness')}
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
                  onPointerDown={beginHistoryBatch}
                  onPointerUp={endHistoryBatch}
                  onBlur={endHistoryBatch}
                  onChange={(e) =>
                    commitLayerPatch('colorLayer', { metalness: parseFloat(e.target.value) })
                  }
                  className="studio-slider w-full"
                />
              </div>
            </div>
        )}
      </section>

      {/* Step 2: Текстура поверхности */}
      <section>
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
            <input
              type="checkbox"
              checked={displayPbrLayer.enabled}
              onChange={(e) => toggleLayerEnabled('pbrLayer', e.target.checked)}
              className="studio-check shrink-0"
              aria-label="Текстура поверхности"
            />
            <span className="text-[15px] font-semibold text-[#f3f5f8] truncate">
              Текстура поверхности
            </span>
          </label>
          <span className="text-[13px] text-[#9aa3b2] shrink-0">
            {displayPbrLayer.enabled
              ? displayPbrLayer.texture
                ? displayPbrLayer.blendMode === 'replace'
                  ? 'Замена'
                  : 'Умножение'
                : 'Не задана'
              : 'Выкл'}
          </span>
        </div>

        {displayPbrLayer.enabled && (
          <div className="px-4 pb-4 space-y-2.5">
              {isTextureInherited && (
                <div className="text-[13px] text-[#9aa3b2]">
                  {effectiveScope === 'group'
                    ? `Унаследована текстура слота «${getSlotLabel(effectiveSlot)}» (изменения применятся ко всей группе)`
                    : isMultiElement || isMultiGroup
                      ? `Унаследована текстура слота «${getSlotLabel(effectiveSlot)}» (изменения применятся ко всем ${batchElementIds.length} эл.)`
                      : `Унаследована текстура слота «${getSlotLabel(effectiveSlot)}» (изменения применятся только к элементу)`}
                </div>
              )}
              <TexturePBRPanel
                embedded
                lockTextureFile={effectiveScope === 'scene'}
                texturedTargetCount={effectiveScope === 'scene' ? sceneTexturedCount : undefined}
                targetKey={
                  effectiveScope === 'group' && selectedGroup
                    ? (selectedGroupMemberIds[0] ?? `group:${selectedGroup.id}`)
                    : effectiveScope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds[0]
                      ? batchElementIds[0]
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
                    : effectiveScope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds[0]
                      ? [
                          ...batchElementIds.slice(1, 3),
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
                texture={displayPbrLayer.texture}
                blendMode={displayPbrLayer.blendMode}
                tintStrength={displayPbrLayer.tintStrength}
                defaultBlendMode={displayBasePbrLayer.blendMode}
                defaultTintStrength={displayBasePbrLayer.tintStrength}
                colorLayerEnabled={colorLayer.enabled}
                onChangeTexture={handleChangeTexture}
                onPatchTextureParams={
                  effectiveScope === 'scene'
                    ? patchAllMaterialsTextureParams
                    : effectiveScope === 'element' &&
                        (isMultiElement || isMultiGroup) &&
                        batchElementIds.length > 0
                      ? (texPatch) => patchElementsTextureParams(batchElementIds, texPatch)
                      : undefined
                }
                onChangeBlendMode={(blendMode: MaterialPbrBlendMode) =>
                  commitLayerPatch('pbrLayer', { blendMode })
                }
                onResetBlendMode={() => resetLayerField('pbrLayer', 'blendMode')}
                onChangeTintStrength={(tintStrength: number) =>
                  commitLayerPatch('pbrLayer', { tintStrength })
                }
                onResetTintStrength={() => resetLayerField('pbrLayer', 'tintStrength')}
                onUploadFile={uploadTexture}
                onBeginBatch={beginHistoryBatch}
                onEndBatch={endHistoryBatch}
              />
          </div>
        )}
      </section>

      {/* Step 3: Художественные эффекты */}
      <section>
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
            <input
              type="checkbox"
              checked={stylizedLayer.enabled}
              onChange={(e) => toggleLayerEnabled('stylizedLayer', e.target.checked)}
              className="studio-check shrink-0"
              aria-label="Художественные эффекты"
            />
            <span className="text-[15px] font-semibold text-[#f3f5f8] truncate">
              Художественные эффекты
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
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#9aa3b2]">Ручная роспись</span>
                  <div className="flex items-center gap-0.5">
                    <EditableNumber
                      value={stylizedLayer.handPaintStrength}
                      min={0}
                      max={1}
                      step={0.05}
                      decimals={0}
                      displayScale={100}
                      suffix="%"
                      onChange={(handPaintStrength) =>
                        setStylizedField(
                          'handPaintStrength',
                          handPaintStrength,
                          baseStylizedLayer.handPaintStrength,
                        )
                      }
                      ariaLabel="Ручная роспись"
                    />
                    <ParamResetButton
                      modified={handPaintModified}
                      onReset={() => resetLayerField('stylizedLayer', 'handPaintStrength')}
                      label="Ручная роспись"
                      defaultLabel={`${Math.round(baseStylizedLayer.handPaintStrength * 100)}%`}
                      paramId="stylizedLayer.handPaintStrength"
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={stylizedLayer.handPaintStrength}
                  style={{ '--slider-pct': `${stylizedLayer.handPaintStrength * 100}%` } as React.CSSProperties}
                  onPointerDown={beginHistoryBatch}
                  onPointerUp={endHistoryBatch}
                  onBlur={endHistoryBatch}
                  onChange={(e) =>
                    setStylizedField(
                      'handPaintStrength',
                      parseFloat(e.target.value),
                      baseStylizedLayer.handPaintStrength,
                    )
                  }
                  className="studio-slider w-full"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#9aa3b2]">Стиль мазков</span>
                  <ParamResetButton
                    modified={handPaintStyleModified}
                    onReset={() => resetLayerField('stylizedLayer', 'handPaintStyle')}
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
                          setStylizedField(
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
              {(effectiveScope === 'scene' || effectiveSlot !== 'crystal') && (
                <>
                  <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#9aa3b2]">Фактура поверхности</span>
                      <ParamResetButton
                        modified={procSurfaceModified}
                        onReset={() => resetLayerField('stylizedLayer', 'proceduralSurface')}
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
                              setStylizedField(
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
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[13px]">
                          <span className="text-[#9aa3b2] truncate">Сила фактуры</span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <EditableNumber
                              value={stylizedLayer.surfaceStrength}
                              min={0}
                              max={1}
                              step={0.05}
                              decimals={0}
                              displayScale={100}
                              suffix="%"
                              onChange={(v) =>
                                setStylizedField(
                                  'surfaceStrength',
                                  v,
                                  baseStylizedLayer.surfaceStrength,
                                )
                              }
                              ariaLabel="Сила фактуры"
                              widthClass="w-10"
                            />
                            <ParamResetButton
                              modified={surfaceStrengthModified}
                              onReset={() => resetLayerField('stylizedLayer', 'surfaceStrength')}
                              label="Сила фактуры"
                              defaultLabel={`${Math.round(baseStylizedLayer.surfaceStrength * 100)}%`}
                              paramId="stylizedLayer.surfaceStrength"
                            />
                          </div>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={stylizedLayer.surfaceStrength}
                          style={{ '--slider-pct': `${stylizedLayer.surfaceStrength * 100}%` } as React.CSSProperties}
                          onPointerDown={beginHistoryBatch}
                          onPointerUp={endHistoryBatch}
                          onBlur={endHistoryBatch}
                          onChange={(e) =>
                            setStylizedField(
                              'surfaceStrength',
                              parseFloat(e.target.value),
                              baseStylizedLayer.surfaceStrength,
                            )
                          }
                          className="studio-slider w-full"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[13px]">
                          <span className="text-[#9aa3b2] truncate">Масштаб</span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <EditableNumber
                              value={stylizedLayer.surfaceScale}
                              min={0.25}
                              max={6}
                              step={0.05}
                              decimals={2}
                              onChange={(v) =>
                                setStylizedField(
                                  'surfaceScale',
                                  v,
                                  baseStylizedLayer.surfaceScale,
                                  0.01,
                                )
                              }
                              ariaLabel="Масштаб фактуры"
                              widthClass="w-11"
                            />
                            <ParamResetButton
                              modified={surfaceScaleModified}
                              onReset={() => resetLayerField('stylizedLayer', 'surfaceScale')}
                              label="Масштаб фактуры"
                              defaultLabel={baseStylizedLayer.surfaceScale.toFixed(2)}
                              paramId="stylizedLayer.surfaceScale"
                            />
                          </div>
                        </div>
                        <input
                          type="range"
                          min={0.25}
                          max={6}
                          step={0.05}
                          value={stylizedLayer.surfaceScale}
                          style={{
                            '--slider-pct': `${((stylizedLayer.surfaceScale - 0.25) / 5.75) * 100}%`,
                          } as React.CSSProperties}
                          onPointerDown={beginHistoryBatch}
                          onPointerUp={endHistoryBatch}
                          onBlur={endHistoryBatch}
                          onChange={(e) =>
                            setStylizedField(
                              'surfaceScale',
                              parseFloat(e.target.value),
                              baseStylizedLayer.surfaceScale,
                              0.01,
                            )
                          }
                          className="studio-slider w-full"
                        />
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* Edge wear */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#9aa3b2]">Подсветка граней</span>
                  <div className="flex items-center gap-0.5">
                    <EditableNumber
                      value={stylizedLayer.edgeWear}
                      min={0}
                      max={1}
                      step={0.05}
                      decimals={0}
                      displayScale={100}
                      suffix="%"
                      onChange={(v) =>
                        setStylizedField('edgeWear', v, baseStylizedLayer.edgeWear)
                      }
                      ariaLabel="Подсветка граней"
                    />
                    <ParamResetButton
                      modified={edgeWearModified}
                      onReset={() => resetLayerField('stylizedLayer', 'edgeWear')}
                      label="Подсветка граней"
                      defaultLabel={`${Math.round(baseStylizedLayer.edgeWear * 100)}%`}
                      paramId="stylizedLayer.edgeWear"
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={stylizedLayer.edgeWear}
                  style={{ '--slider-pct': `${stylizedLayer.edgeWear * 100}%` } as React.CSSProperties}
                  onPointerDown={beginHistoryBatch}
                  onPointerUp={endHistoryBatch}
                  onBlur={endHistoryBatch}
                  onChange={(e) =>
                    setStylizedField(
                      'edgeWear',
                      parseFloat(e.target.value),
                      baseStylizedLayer.edgeWear,
                    )
                  }
                  className="studio-slider w-full"
                />
              </div>

              {/* Upward-normal top cover (moss / snow) */}
              <div className="space-y-2">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-[#9aa3b2]">Покрытие верха (мох/снег)</span>
                    <div className="flex items-center gap-0.5">
                      <EditableNumber
                        value={stylizedLayer.topCover}
                        min={0}
                        max={1}
                        step={0.05}
                        decimals={0}
                        displayScale={100}
                        suffix="%"
                        onChange={(v) =>
                          setStylizedField('topCover', v, baseStylizedLayer.topCover)
                        }
                        ariaLabel="Покрытие верха"
                      />
                      <ParamResetButton
                        modified={topCoverModified}
                        onReset={() => resetLayerField('stylizedLayer', 'topCover')}
                        label="Покрытие верха"
                        defaultLabel={`${Math.round(baseStylizedLayer.topCover * 100)}%`}
                        paramId="stylizedLayer.topCover"
                      />
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={stylizedLayer.topCover}
                    style={{ '--slider-pct': `${stylizedLayer.topCover * 100}%` } as React.CSSProperties}
                    onPointerDown={beginHistoryBatch}
                    onPointerUp={endHistoryBatch}
                    onBlur={endHistoryBatch}
                    onChange={(e) =>
                      setStylizedField(
                        'topCover',
                        parseFloat(e.target.value),
                        baseStylizedLayer.topCover,
                      )
                    }
                    className="studio-slider w-full"
                  />
                </div>

                {stylizedLayer.topCover > 0.005 && (
                  <div className="flex items-center justify-between gap-2 pl-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[13px] text-[#9aa3b2]">Цвет покрытия</span>
                      <button
                        type="button"
                        onClick={() =>
                          setStylizedField(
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
                          setStylizedField(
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
                        onReset={() => resetLayerField('stylizedLayer', 'topCoverColor')}
                        label="Цвет покрытия"
                        defaultLabel={baseStylizedLayer.topCoverColor.toLowerCase()}
                        paramId="stylizedLayer.topCoverColor"
                      />
                      <EditableHexColor
                        value={stylizedLayer.topCoverColor}
                        fallback={DEFAULT_TOP_COVER_HEX}
                        onChange={(v) =>
                          setStylizedField('topCoverColor', v, baseStylizedLayer.topCoverColor)
                        }
                        ariaLabel="Цвет покрытия"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Height gradient */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#9aa3b2]">Градиент высоты</span>
                  <div className="flex items-center gap-0.5">
                    <EditableNumber
                      value={stylizedLayer.heightGradient}
                      min={0}
                      max={1}
                      step={0.05}
                      decimals={0}
                      displayScale={100}
                      suffix="%"
                      onChange={(v) =>
                        setStylizedField(
                          'heightGradient',
                          v,
                          baseStylizedLayer.heightGradient,
                        )
                      }
                      ariaLabel="Градиент высоты"
                    />
                    <ParamResetButton
                      modified={heightGradientModified}
                      onReset={() => resetLayerField('stylizedLayer', 'heightGradient')}
                      label="Градиент высоты"
                      defaultLabel={`${Math.round(baseStylizedLayer.heightGradient * 100)}%`}
                      paramId="stylizedLayer.heightGradient"
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={stylizedLayer.heightGradient}
                  style={{ '--slider-pct': `${stylizedLayer.heightGradient * 100}%` } as React.CSSProperties}
                  onPointerDown={beginHistoryBatch}
                  onPointerUp={endHistoryBatch}
                  onBlur={endHistoryBatch}
                  onChange={(e) =>
                    setStylizedField(
                      'heightGradient',
                      parseFloat(e.target.value),
                      baseStylizedLayer.heightGradient,
                    )
                  }
                  className="studio-slider w-full"
                />
              </div>

              {/* Architectural Height-Lerp Weathering: Ground Dampness, Rain Grime Drips & Macro Painterly Wash */}
              {(effectiveScope === 'scene' || effectiveSlot !== 'crystal') && (
                <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
                  <div className="text-[13px] font-medium text-[#f3f5f8]">
                    Архитектурный везеринг
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#9aa3b2]">Сырость цоколя (по швам)</span>
                      <div className="flex items-center gap-0.5">
                        <EditableNumber
                          value={stylizedLayer.groundDampness}
                          min={0}
                          max={1}
                          step={0.05}
                          decimals={0}
                          displayScale={100}
                          suffix="%"
                          onChange={(v) =>
                            setStylizedField('groundDampness', v, baseStylizedLayer.groundDampness)
                          }
                          ariaLabel="Сырость цоколя"
                        />
                        <ParamResetButton
                          modified={groundDampnessModified}
                          onReset={() => resetLayerField('stylizedLayer', 'groundDampness')}
                          label="Сырость цоколя"
                          defaultLabel={`${Math.round(baseStylizedLayer.groundDampness * 100)}%`}
                          paramId="stylizedLayer.groundDampness"
                        />
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={stylizedLayer.groundDampness}
                      style={{ '--slider-pct': `${stylizedLayer.groundDampness * 100}%` } as React.CSSProperties}
                      onPointerDown={beginHistoryBatch}
                      onPointerUp={endHistoryBatch}
                      onBlur={endHistoryBatch}
                      onChange={(e) =>
                        setStylizedField(
                          'groundDampness',
                          parseFloat(e.target.value),
                          baseStylizedLayer.groundDampness,
                        )
                      }
                      className="studio-slider w-full"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Потёки дождя</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={stylizedLayer.grimeDrips}
                            min={0}
                            max={1}
                            step={0.05}
                            decimals={0}
                            displayScale={100}
                            suffix="%"
                            onChange={(v) =>
                              setStylizedField('grimeDrips', v, baseStylizedLayer.grimeDrips)
                            }
                            ariaLabel="Потёки дождя"
                            widthClass="w-10"
                          />
                          <ParamResetButton
                            modified={grimeDripsModified}
                            onReset={() => resetLayerField('stylizedLayer', 'grimeDrips')}
                            label="Потёки дождя"
                            defaultLabel={`${Math.round(baseStylizedLayer.grimeDrips * 100)}%`}
                            paramId="stylizedLayer.grimeDrips"
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={stylizedLayer.grimeDrips}
                        style={{ '--slider-pct': `${stylizedLayer.grimeDrips * 100}%` } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) =>
                          setStylizedField(
                            'grimeDrips',
                            parseFloat(e.target.value),
                            baseStylizedLayer.grimeDrips,
                          )
                        }
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Макро-отмывка</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={stylizedLayer.macroWash}
                            min={0}
                            max={1}
                            step={0.05}
                            decimals={0}
                            displayScale={100}
                            suffix="%"
                            onChange={(v) =>
                              setStylizedField('macroWash', v, baseStylizedLayer.macroWash)
                            }
                            ariaLabel="Макро-отмывка"
                            widthClass="w-10"
                          />
                          <ParamResetButton
                            modified={macroWashModified}
                            onReset={() => resetLayerField('stylizedLayer', 'macroWash')}
                            label="Макро-отмывка"
                            defaultLabel={`${Math.round(baseStylizedLayer.macroWash * 100)}%`}
                            paramId="stylizedLayer.macroWash"
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={stylizedLayer.macroWash}
                        style={{ '--slider-pct': `${stylizedLayer.macroWash * 100}%` } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) =>
                          setStylizedField(
                            'macroWash',
                            parseFloat(e.target.value),
                            baseStylizedLayer.macroWash,
                          )
                        }
                        className="studio-slider w-full"
                      />
                    </div>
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
                    {(effectiveScope === 'scene' || effectiveSlot !== 'crystal') && (
                      <>
                        <div className="text-[13px] font-medium text-[#f3f5f8]">
                          Мазки рельефа
                        </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[13px]">
                          <span className="text-[#9aa3b2] truncate">Рельеф кисти</span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <EditableNumber
                              value={stylizedLayer.brushNormalStrength}
                              min={0}
                              max={1}
                              step={0.05}
                              decimals={0}
                              displayScale={100}
                              suffix="%"
                              onChange={(v) =>
                                setStylizedField(
                                  'brushNormalStrength',
                                  v,
                                  baseStylizedLayer.brushNormalStrength,
                                )
                              }
                              ariaLabel="Рельеф кисти"
                              widthClass="w-10"
                            />
                            <ParamResetButton
                              modified={brushNormalStrengthModified}
                              onReset={() => resetLayerField('stylizedLayer', 'brushNormalStrength')}
                              label="Рельеф кисти"
                              defaultLabel={`${Math.round(baseStylizedLayer.brushNormalStrength * 100)}%`}
                              paramId="stylizedLayer.brushNormalStrength"
                            />
                          </div>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={stylizedLayer.brushNormalStrength}
                          style={{
                            '--slider-pct': `${stylizedLayer.brushNormalStrength * 100}%`,
                          } as React.CSSProperties}
                          onPointerDown={beginHistoryBatch}
                          onPointerUp={endHistoryBatch}
                          onBlur={endHistoryBatch}
                          onChange={(e) =>
                            setStylizedField(
                              'brushNormalStrength',
                              parseFloat(e.target.value),
                              baseStylizedLayer.brushNormalStrength,
                            )
                          }
                          className="studio-slider w-full"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[13px]">
                          <span className="text-[#9aa3b2] truncate">Плоскости</span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <EditableNumber
                              value={stylizedLayer.brushFacets}
                              min={0}
                              max={1}
                              step={0.05}
                              decimals={0}
                              displayScale={100}
                              suffix="%"
                              onChange={(v) =>
                                setStylizedField('brushFacets', v, baseStylizedLayer.brushFacets)
                              }
                              ariaLabel="Плоскости мазков"
                              widthClass="w-10"
                            />
                            <ParamResetButton
                              modified={brushFacetsModified}
                              onReset={() => resetLayerField('stylizedLayer', 'brushFacets')}
                              label="Плоскости мазков"
                              defaultLabel={`${Math.round(baseStylizedLayer.brushFacets * 100)}%`}
                              paramId="stylizedLayer.brushFacets"
                            />
                          </div>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={stylizedLayer.brushFacets}
                          style={{
                            '--slider-pct': `${stylizedLayer.brushFacets * 100}%`,
                          } as React.CSSProperties}
                          onPointerDown={beginHistoryBatch}
                          onPointerUp={endHistoryBatch}
                          onBlur={endHistoryBatch}
                          onChange={(e) =>
                            setStylizedField(
                              'brushFacets',
                              parseFloat(e.target.value),
                              baseStylizedLayer.brushFacets,
                            )
                          }
                          className="studio-slider w-full"
                        />
                      </div>
                    </div>

                    {(stylizedLayer.brushNormalStrength > 0.005 ||
                      stylizedLayer.brushFacets > 0.005 ||
                      stylizedLayer.paintedSpecular > 0.005 ||
                      stylizedLayer.chromaticSplash > 0.005 ||
                      stylizedLayer.chiselSculpt > 0.005 ||
                      stylizedLayer.chippedPaint > 0.005) && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[13px]">
                          <span className="text-[#9aa3b2]">Размер мазка</span>
                          <div className="flex items-center gap-0.5">
                            <EditableNumber
                              value={stylizedLayer.brushNormalScale}
                              min={0.25}
                              max={8}
                              step={0.05}
                              decimals={2}
                              onChange={(v) =>
                                setStylizedField(
                                  'brushNormalScale',
                                  v,
                                  baseStylizedLayer.brushNormalScale,
                                  0.01,
                                )
                              }
                              ariaLabel="Размер мазка"
                            />
                            <ParamResetButton
                              modified={brushNormalScaleModified}
                              onReset={() => resetLayerField('stylizedLayer', 'brushNormalScale')}
                              label="Размер мазка"
                              defaultLabel={baseStylizedLayer.brushNormalScale.toFixed(2)}
                              paramId="stylizedLayer.brushNormalScale"
                            />
                          </div>
                        </div>
                        <input
                          type="range"
                          min={0.25}
                          max={8}
                          step={0.05}
                          value={stylizedLayer.brushNormalScale}
                          style={{
                            '--slider-pct': `${((stylizedLayer.brushNormalScale - 0.25) / 7.75) * 100}%`,
                          } as React.CSSProperties}
                          onPointerDown={beginHistoryBatch}
                          onPointerUp={endHistoryBatch}
                          onBlur={endHistoryBatch}
                          onChange={(e) =>
                            setStylizedField(
                              'brushNormalScale',
                              parseFloat(e.target.value),
                              baseStylizedLayer.brushNormalScale,
                              0.01,
                            )
                          }
                          className="studio-slider w-full"
                        />
                      </div>
                    )}

                    {/* Graphic Brush & Painted Specular */}
                    <div className="pt-2 border-t border-white/[0.08] space-y-2">
                      <div className="text-[13px] font-medium text-[#f3f5f8]">
                        Графичный мазок и блик
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[13px]">
                            <span className="text-[#9aa3b2] truncate">Рисованный блик</span>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <EditableNumber
                                value={stylizedLayer.paintedSpecular}
                                min={0}
                                max={1}
                                step={0.05}
                                decimals={0}
                                displayScale={100}
                                suffix="%"
                                onChange={(v) =>
                                  setStylizedField('paintedSpecular', v, baseStylizedLayer.paintedSpecular)
                                }
                                ariaLabel="Рисованный блик"
                                widthClass="w-10"
                              />
                              <ParamResetButton
                                modified={paintedSpecularModified}
                                onReset={() => resetLayerField('stylizedLayer', 'paintedSpecular')}
                                label="Рисованный блик"
                                defaultLabel={`${Math.round(baseStylizedLayer.paintedSpecular * 100)}%`}
                                paramId="stylizedLayer.paintedSpecular"
                              />
                            </div>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={stylizedLayer.paintedSpecular}
                            style={{ '--slider-pct': `${stylizedLayer.paintedSpecular * 100}%` } as React.CSSProperties}
                            onPointerDown={beginHistoryBatch}
                            onPointerUp={endHistoryBatch}
                            onBlur={endHistoryBatch}
                            onChange={(e) =>
                              setStylizedField('paintedSpecular', parseFloat(e.target.value), baseStylizedLayer.paintedSpecular)
                            }
                            className="studio-slider w-full"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[13px]">
                            <span className="text-[#9aa3b2] truncate">Цветовые акценты</span>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <EditableNumber
                                value={stylizedLayer.chromaticSplash}
                                min={0}
                                max={1}
                                step={0.05}
                                decimals={0}
                                displayScale={100}
                                suffix="%"
                                onChange={(v) =>
                                  setStylizedField('chromaticSplash', v, baseStylizedLayer.chromaticSplash)
                                }
                                ariaLabel="Цветовые акценты"
                                widthClass="w-10"
                              />
                              <ParamResetButton
                                modified={chromaticSplashModified}
                                onReset={() => resetLayerField('stylizedLayer', 'chromaticSplash')}
                                label="Цветовые акценты"
                                defaultLabel={`${Math.round(baseStylizedLayer.chromaticSplash * 100)}%`}
                                paramId="stylizedLayer.chromaticSplash"
                              />
                            </div>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={stylizedLayer.chromaticSplash}
                            style={{ '--slider-pct': `${stylizedLayer.chromaticSplash * 100}%` } as React.CSSProperties}
                            onPointerDown={beginHistoryBatch}
                            onPointerUp={endHistoryBatch}
                            onBlur={endHistoryBatch}
                            onChange={(e) =>
                              setStylizedField('chromaticSplash', parseFloat(e.target.value), baseStylizedLayer.chromaticSplash)
                            }
                            className="studio-slider w-full"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Sculpted Clay, Chisel Marks & Chipped Paint */}
                    <div className="pt-2 border-t border-white/[0.08] space-y-2">
                      <div className="text-[13px] font-medium text-[#f3f5f8]">
                        Рельеф и сколы краски
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[13px]">
                            <span className="text-[#9aa3b2] truncate">Стамеска / Глина</span>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <EditableNumber
                                value={stylizedLayer.chiselSculpt}
                                min={0}
                                max={1}
                                step={0.05}
                                decimals={0}
                                displayScale={100}
                                suffix="%"
                                onChange={(v) =>
                                  setStylizedField('chiselSculpt', v, baseStylizedLayer.chiselSculpt)
                                }
                                ariaLabel="Рельеф стамески"
                                widthClass="w-10"
                              />
                              <ParamResetButton
                                modified={chiselSculptModified}
                                onReset={() => resetLayerField('stylizedLayer', 'chiselSculpt')}
                                label="Рельеф стамески"
                                defaultLabel={`${Math.round(baseStylizedLayer.chiselSculpt * 100)}%`}
                                paramId="stylizedLayer.chiselSculpt"
                              />
                            </div>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={stylizedLayer.chiselSculpt}
                            style={{ '--slider-pct': `${stylizedLayer.chiselSculpt * 100}%` } as React.CSSProperties}
                            onPointerDown={beginHistoryBatch}
                            onPointerUp={endHistoryBatch}
                            onBlur={endHistoryBatch}
                            onChange={(e) =>
                              setStylizedField('chiselSculpt', parseFloat(e.target.value), baseStylizedLayer.chiselSculpt)
                            }
                            className="studio-slider w-full"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[13px]">
                            <span className="text-[#9aa3b2] truncate">Сколы краски</span>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <EditableNumber
                                value={stylizedLayer.chippedPaint}
                                min={0}
                                max={1}
                                step={0.05}
                                decimals={0}
                                displayScale={100}
                                suffix="%"
                                onChange={(v) =>
                                  setStylizedField('chippedPaint', v, baseStylizedLayer.chippedPaint)
                                }
                                ariaLabel="Сколы краски"
                                widthClass="w-10"
                              />
                              <ParamResetButton
                                modified={chippedPaintModified}
                                onReset={() => resetLayerField('stylizedLayer', 'chippedPaint')}
                                label="Сколы краски"
                                defaultLabel={`${Math.round(baseStylizedLayer.chippedPaint * 100)}%`}
                                paramId="stylizedLayer.chippedPaint"
                              />
                            </div>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={stylizedLayer.chippedPaint}
                            style={{ '--slider-pct': `${stylizedLayer.chippedPaint * 100}%` } as React.CSSProperties}
                            onPointerDown={beginHistoryBatch}
                            onPointerUp={endHistoryBatch}
                            onBlur={endHistoryBatch}
                            onChange={(e) =>
                              setStylizedField('chippedPaint', parseFloat(e.target.value), baseStylizedLayer.chippedPaint)
                            }
                            className="studio-slider w-full"
                          />
                        </div>
                      </div>
                      {stylizedLayer.chippedPaint > 0.005 && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] text-[#9aa3b2]">Цвет подложки скола</span>
                          <div className="flex items-center gap-1 shrink-0">
                            <ParamResetButton
                              modified={chippedUndercoatModified}
                              onReset={() => resetLayerField('stylizedLayer', 'chippedUndercoatColor')}
                              label="Цвет подложки скола"
                              defaultLabel={baseStylizedLayer.chippedUndercoatColor.toLowerCase()}
                              paramId="stylizedLayer.chippedUndercoatColor"
                            />
                            <EditableHexColor
                              value={stylizedLayer.chippedUndercoatColor}
                              fallback="#c9a67c"
                              compact
                              onChange={(hex) =>
                                setStylizedField('chippedUndercoatColor', hex, baseStylizedLayer.chippedUndercoatColor)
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
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-[#9aa3b2]">Просвечивание листвы</span>
                    <div className="flex items-center gap-0.5">
                      <EditableNumber
                        value={stylizedLayer.translucency}
                        min={0}
                        max={1}
                        step={0.05}
                        decimals={0}
                        displayScale={100}
                        suffix="%"
                        onChange={(v) =>
                          setStylizedField('translucency', v, baseStylizedLayer.translucency)
                        }
                        ariaLabel="Просвечивание листвы"
                      />
                      <ParamResetButton
                        modified={translucencyModified}
                        onReset={() => resetLayerField('stylizedLayer', 'translucency')}
                        label="Просвечивание листвы"
                        defaultLabel={`${Math.round(baseStylizedLayer.translucency * 100)}%`}
                        paramId="stylizedLayer.translucency"
                      />
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={stylizedLayer.translucency}
                    style={{
                      '--slider-pct': `${stylizedLayer.translucency * 100}%`,
                    } as React.CSSProperties}
                    onPointerDown={beginHistoryBatch}
                    onPointerUp={endHistoryBatch}
                    onBlur={endHistoryBatch}
                    onChange={(e) =>
                      setStylizedField(
                        'translucency',
                        parseFloat(e.target.value),
                        baseStylizedLayer.translucency,
                      )
                    }
                    className="studio-slider w-full"
                  />
                </div>

              {/* Foliage Tone Range (shown on foliage/grass slots & foliage elements) */}
              {showFoliageToneRange && (
                <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
                  <div className="text-[13px] font-medium text-[#f3f5f8]">
                    Диапазон тонов листвы
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Разброс оттенка</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={stylizedLayer.foliageHueRange}
                            min={0}
                            max={0.25}
                            step={0.005}
                            decimals={0}
                            displayScale={360}
                            suffix="°"
                            onChange={(v) =>
                              setStylizedField(
                                'foliageHueRange',
                                v,
                                baseStylizedLayer.foliageHueRange,
                                0.002,
                              )
                            }
                            ariaLabel="Разброс оттенка"
                            widthClass="w-10"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={foliageHueModified}
                            onReset={() => resetLayerField('stylizedLayer', 'foliageHueRange')}
                            label="Разброс оттенка"
                            defaultLabel={`${Math.round(baseStylizedLayer.foliageHueRange * 360)}°`}
                            paramId="stylizedLayer.foliageHueRange"
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={0.25}
                        step={0.005}
                        value={stylizedLayer.foliageHueRange}
                        style={{
                          '--slider-pct': `${(stylizedLayer.foliageHueRange / 0.25) * 100}%`,
                        } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) =>
                          setStylizedField(
                            'foliageHueRange',
                            parseFloat(e.target.value),
                            baseStylizedLayer.foliageHueRange,
                            0.002,
                          )
                        }
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Насыщенность</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={stylizedLayer.foliageSatRange}
                            min={0}
                            max={0.5}
                            step={0.02}
                            decimals={0}
                            displayScale={100}
                            suffix="%"
                            onChange={(v) =>
                              setStylizedField(
                                'foliageSatRange',
                                v,
                                baseStylizedLayer.foliageSatRange,
                              )
                            }
                            ariaLabel="Разброс насыщенности"
                            widthClass="w-10"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={foliageSatModified}
                            onReset={() => resetLayerField('stylizedLayer', 'foliageSatRange')}
                            label="Разброс насыщенности"
                            defaultLabel={`${Math.round(baseStylizedLayer.foliageSatRange * 100)}%`}
                            paramId="stylizedLayer.foliageSatRange"
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={0.5}
                        step={0.02}
                        value={stylizedLayer.foliageSatRange}
                        style={{
                          '--slider-pct': `${(stylizedLayer.foliageSatRange / 0.5) * 100}%`,
                        } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) =>
                          setStylizedField(
                            'foliageSatRange',
                            parseFloat(e.target.value),
                            baseStylizedLayer.foliageSatRange,
                          )
                        }
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Разброс яркости</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={stylizedLayer.foliageValRange}
                            min={0}
                            max={0.5}
                            step={0.02}
                            decimals={0}
                            displayScale={100}
                            suffix="%"
                            onChange={(v) =>
                              setStylizedField(
                                'foliageValRange',
                                v,
                                baseStylizedLayer.foliageValRange,
                              )
                            }
                            ariaLabel="Разброс яркости"
                            widthClass="w-10"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={foliageValModified}
                            onReset={() => resetLayerField('stylizedLayer', 'foliageValRange')}
                            label="Разброс яркости"
                            defaultLabel={`${Math.round(baseStylizedLayer.foliageValRange * 100)}%`}
                            paramId="stylizedLayer.foliageValRange"
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={0.5}
                        step={0.02}
                        value={stylizedLayer.foliageValRange}
                        style={{
                          '--slider-pct': `${(stylizedLayer.foliageValRange / 0.5) * 100}%`,
                        } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) =>
                          setStylizedField(
                            'foliageValRange',
                            parseFloat(e.target.value),
                            baseStylizedLayer.foliageValRange,
                          )
                        }
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Градиент кроны</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={stylizedLayer.foliageCrownGradient}
                            min={0}
                            max={1}
                            step={0.05}
                            decimals={0}
                            displayScale={100}
                            suffix="%"
                            onChange={(v) =>
                              setStylizedField(
                                'foliageCrownGradient',
                                v,
                                baseStylizedLayer.foliageCrownGradient,
                              )
                            }
                            ariaLabel="Градиент кроны"
                            widthClass="w-10"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={foliageCrownModified}
                            onReset={() => resetLayerField('stylizedLayer', 'foliageCrownGradient')}
                            label="Градиент кроны"
                            defaultLabel={`${Math.round(baseStylizedLayer.foliageCrownGradient * 100)}%`}
                            paramId="stylizedLayer.foliageCrownGradient"
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={stylizedLayer.foliageCrownGradient}
                        style={{
                          '--slider-pct': `${stylizedLayer.foliageCrownGradient * 100}%`,
                        } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) =>
                          setStylizedField(
                            'foliageCrownGradient',
                            parseFloat(e.target.value),
                            baseStylizedLayer.foliageCrownGradient,
                          )
                        }
                        className="studio-slider w-full"
                      />
                    </div>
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
                            resetLayerField('stylizedLayer', 'emissiveGlowIntensity');
                          } else {
                            commitLayerPatch('stylizedLayer', { emissiveGlowIntensity: v });
                          }
                        }}
                        ariaLabel="Свечение материала"
                      />
                      <ParamResetButton
                        modified={emissiveGlowModified}
                        onReset={() => resetLayerField('stylizedLayer', 'emissiveGlowIntensity')}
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
                    onPointerDown={beginHistoryBatch}
                    onPointerUp={endHistoryBatch}
                    onBlur={endHistoryBatch}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      if (Math.abs(v - baseEmissiveGlow) <= 0.02) {
                        resetLayerField('stylizedLayer', 'emissiveGlowIntensity');
                      } else {
                        commitLayerPatch('stylizedLayer', { emissiveGlowIntensity: v });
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
                        onReset={() => resetLayerField('stylizedLayer', 'emissiveGlowColor')}
                        label="Цвет свечения"
                        defaultLabel={baseEmissiveColor.toLowerCase()}
                        paramId="stylizedLayer.emissiveGlowColor"
                      />
                      <EditableHexColor
                        value={curEmissiveColor}
                        fallback="#ffbe55"
                        compact
                        onChange={(hex) =>
                          commitLayerPatch('stylizedLayer', { emissiveGlowColor: hex })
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

      {/* Reset Action */}
      <section className="p-4">
        <button
          type="button"
          disabled={!hasCustomOverride}
          onClick={resetCurrent}
          className="w-full flex items-center justify-center gap-1.5 h-9 rounded-lg text-[14px] font-medium bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#f3f5f8] transition-colors duration-150 disabled:opacity-35 cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" strokeWidth={1.6} />
          <span>{effectiveScope === 'scene' ? 'Сбросить все материалы' : 'Сбросить материал'}</span>
        </button>
      </section>
    </div>
  );
});
