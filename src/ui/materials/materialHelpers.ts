import {
  LightGlowParamsSchema,
  ParticleVfxParamsSchema,
  WaterSurfaceParamsSchema,
  type BuildingBlueprint,
  type CustomMaterialOverride,
  type HandPaintStyle,
  type LightGlowParams,
  type MaterialColorFillMode,
  type MaterialSlotName,
  type ParticleVfxParams,
  type ProceduralSurfaceType,
  type StudioState,
  type WaterSurfaceParams,
} from '../../types/blueprint';
import {
  collectAllGroupMemberIds,
  resolveEffectiveGroups,
} from '../../engine/groupTransform';
import { getPrimaryMaterialSlot } from '../../store/studioStore';

export const HAND_PAINT_STYLE_LABELS: Record<HandPaintStyle, string> = {
  combo: 'Комбо',
  brush: 'Мазки',
  hatch: 'Штрихи',
  halftone: 'Растр',
};

export const PROCEDURAL_SURFACE_LABELS: Record<ProceduralSurfaceType, string> = {
  none: 'Выкл',
  wood_grain: 'Дерево',
  stone_moss: 'Камень',
  plaster_stucco: 'Штукатурка',
  bark: 'Кора',
  shingle_grain: 'Черепица',
};

export const FILL_MODE_LABELS: Record<MaterialColorFillMode, string> = {
  solid: 'Сплошной',
  vertical_gradient: 'Вертикаль',
  radial_gradient: 'Радиальный',
};

export const DEFAULT_TOP_COVER_HEX = '#5e9c38';

export const WATER_SHAPE_LABELS: Record<WaterSurfaceParams['shape'], string> = {
  pond: 'Пруд',
  pool: 'Бассейн',
  waterfall: 'Водопад',
};

export const LIGHT_GLOW_STYLE_LABELS: Record<LightGlowParams['style'], string> = {
  orb: 'Сфера',
  lantern_halo: 'Фонарь',
  window_beam: 'Луч окна',
  crystal_aura: 'Аура',
};

export const PARTICLE_VFX_STYLE_LABELS: Record<ParticleVfxParams['style'], string> = {
  fireflies: 'Светлячки',
  chimney_smoke: 'Дым',
  falling_leaves: 'Листья',
  embers: 'Угольки',
  magic_dust: 'Маг. пыль',
  sparkles: 'Искры',
};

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

export const PROCEDURAL_SHADER_TYPE_ORDER: readonly ProceduralShaderElementType[] = [
  'water_surface',
  'particle_vfx',
  'light_glow',
  'energy_vfx',
];

export const PROCEDURAL_SHADER_TYPE_LABELS: Record<ProceduralShaderElementType, string> = {
  water_surface: 'Вода',
  particle_vfx: 'Частицы',
  light_glow: 'Свечение',
  energy_vfx: 'Энергия',
};

export interface SelectionProceduralGroup {
  type: ProceduralShaderElementType;
  label: string;
  elements: SelectedMaterialElement[];
}

export interface SelectionShaderBreakdown {
  proceduralGroups: SelectionProceduralGroup[];
  nonProceduralCount: number;
  totalCount: number;
}

export interface ProjectShaderPaletteItem {
  id: string;
  name: string;
  type: ProceduralShaderElementType;
  typeBadge: string;
  swatch: string;
  isModified: boolean;
}

export interface SelectedMaterialElement {
  id: string;
  name: string;
  type: string;
  materialSlot: MaterialSlotName | undefined;
  baseMaterialSlot: MaterialSlotName | undefined;
  colorOverride: string | undefined;
  baseParams: Record<string, unknown>;
  baseCustomMaterial: CustomMaterialOverride | undefined;
  paramsPatch: Record<string, unknown> | undefined;
  customMaterial: CustomMaterialOverride | undefined;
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

/**
 * Groups selected member element IDs (from a group, multi-group, or multi-element selection)
 * into per-type procedural shader buckets (`water_surface`, `particle_vfx`, `light_glow`, `energy_vfx`)
 * plus a count of regular (non-procedural) material elements.
 */
export function groupSelectionProceduralShaders(
  memberIds: readonly string[],
  blueprintElements: readonly BuildingBlueprint['elements'][number][] | undefined,
  userAddedElements: readonly BuildingBlueprint['elements'][number][] | undefined,
  elementOverrides: StudioState['elementOverrides'] | undefined,
): SelectionShaderBreakdown {
  const byType = new Map<ProceduralShaderElementType, SelectedMaterialElement[]>();
  const seen = new Set<string>();
  let nonProceduralCount = 0;
  let totalCount = 0;

  const findBase = (id: string) =>
    blueprintElements?.find((e) => e.id === id) ??
    userAddedElements?.find((e) => e.id === id);

  for (const id of memberIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const ov = elementOverrides?.[id];
    if (ov?.deleted) continue;
    const base = findBase(id);
    if (!base) continue;

    totalCount += 1;
    if (isProceduralShaderElementType(base.type)) {
      const shaderType = base.type as ProceduralShaderElementType;
      const baseSlot = getPrimaryMaterialSlot(base);
      const effectiveSlot = ov?.materialSlot ?? baseSlot;
      const entry: SelectedMaterialElement = {
        id: base.id,
        name: ov?.name ?? base.name,
        type: base.type,
        materialSlot: effectiveSlot ?? undefined,
        baseMaterialSlot: baseSlot ?? undefined,
        colorOverride: base.colorOverride,
        baseParams: base.params as Record<string, unknown>,
        baseCustomMaterial: base.customMaterial,
        paramsPatch: ov?.paramsPatch,
        customMaterial: ov?.customMaterial,
      };
      const list = byType.get(shaderType);
      if (list) list.push(entry);
      else byType.set(shaderType, [entry]);
    } else {
      nonProceduralCount += 1;
    }
  }

  const proceduralGroups: SelectionProceduralGroup[] = [];
  for (const shaderType of PROCEDURAL_SHADER_TYPE_ORDER) {
    const elements = byType.get(shaderType);
    if (elements && elements.length > 0) {
      proceduralGroups.push({
        type: shaderType,
        label: PROCEDURAL_SHADER_TYPE_LABELS[shaderType],
        elements,
      });
    }
  }

  return { proceduralGroups, nonProceduralCount, totalCount };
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
    const shaderBreakdown = groupSelectionProceduralShaders(
      members,
      blueprint.elements,
      studioState.userAddedElements,
      studioState.elementOverrides,
    );
    if (shaderBreakdown.proceduralGroups.length > 0 && shaderBreakdown.nonProceduralCount === 0) {
      return { scope: 'group', activeSlot: pickValidSlot(null) };
    }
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
    const shaderBreakdown = groupSelectionProceduralShaders(
      batchIds,
      blueprint.elements,
      studioState.userAddedElements,
      studioState.elementOverrides,
    );
    if (shaderBreakdown.proceduralGroups.length > 0 && shaderBreakdown.nonProceduralCount === 0) {
      return { scope: 'element', activeSlot: pickValidSlot(null) };
    }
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
    const shaderBreakdown = groupSelectionProceduralShaders(
      batchIds,
      blueprint.elements,
      studioState.userAddedElements,
      studioState.elementOverrides,
    );
    if (shaderBreakdown.proceduralGroups.length > 0 && shaderBreakdown.nonProceduralCount === 0) {
      return { scope: 'element', activeSlot: pickValidSlot(null) };
    }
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
