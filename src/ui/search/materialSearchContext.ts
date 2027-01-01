import {
  DEFAULT_PALETTE,
  MATERIAL_SLOT_NAMES,
  migrateLegacyMaterialOverride,
  resolveEffectiveMaterialLayers,
  type BuildingBlueprint,
  type CustomMaterialOverride,
  type ElementGroup,
  type MaterialSlotName,
  type StudioState,
} from '../../types/blueprint';
import {
  getElementGroupChainIds,
  getGroupAncestorChain,
  mergeCustomMaterialOverrides,
  mergeGroupChainMaterials,
  type ResolvedEffectiveGroups,
} from '../../engine/groupTransform';
import { createStylizedMaterialConfig } from '../../engine/StylizedMaterials';
import type { MaterialSelectionTargetResult } from '../MaterialsTab';
import type {
  ResolvedMaterialSearchContext,
  SelectedElementSearchInfo,
} from './searchTypes';

export interface ResolveMaterialSearchContextInput {
  blueprint: BuildingBlueprint | null;
  studioState: StudioState | null;
  materialTarget: MaterialSelectionTargetResult;
  usedMaterialSlots: readonly MaterialSlotName[];
  selectedElement: SelectedElementSearchInfo | null;
  selectedGroup: ElementGroup | null;
  effectiveGroupsInfo: ResolvedEffectiveGroups;
  isMultiElement: boolean;
  isMultiGroup: boolean;
  batchElementIds: readonly string[];
  getSlotLabel: (slot: MaterialSlotName) => string;
}

/**
 * Resolves effective material layers, inherited baselines, and target badge text
 * for parameter search so live edits mirror MaterialsTab across scene, slot, group,
 * multi-selection, and single-element scopes.
 */
export function resolveMaterialSearchContext(
  input: ResolveMaterialSearchContextInput,
): ResolvedMaterialSearchContext | null {
  const {
    blueprint,
    studioState,
    materialTarget,
    usedMaterialSlots,
    selectedElement,
    selectedGroup,
    effectiveGroupsInfo,
    isMultiElement,
    isMultiGroup,
    batchElementIds,
    getSlotLabel,
  } = input;

  if (!blueprint || !studioState) return null;

  const scope = materialTarget.scope;
  const effectiveSlot: MaterialSlotName =
    scope === 'scene'
      ? (usedMaterialSlots[0] ?? materialTarget.activeSlot)
      : materialTarget.activeSlot;

  const blueprintSlotDefault = blueprint.defaultMaterialOverrides?.[effectiveSlot];
  const normSlotDefault = blueprintSlotDefault
    ? migrateLegacyMaterialOverride(blueprintSlotDefault)
    : undefined;
  const normSlotUser = studioState.materialOverrides[effectiveSlot]
    ? migrateLegacyMaterialOverride(studioState.materialOverrides[effectiveSlot])
    : undefined;
  const inheritedSlotOverride =
    mergeCustomMaterialOverrides(normSlotDefault, normSlotUser) ?? {};

  const ancestorGroupsForElement = selectedElement
    ? getElementGroupChainIds(
        selectedElement.id,
        effectiveGroupsInfo.elementImmediateGroup,
        effectiveGroupsInfo.groups,
      )
        .map((gid) => effectiveGroupsInfo.groups[gid])
        .filter((g): g is NonNullable<typeof g> => Boolean(g))
    : [];
  const ancestorGroupsAboveGroup = selectedGroup
    ? getGroupAncestorChain(selectedGroup.id, effectiveGroupsInfo.groups).slice(0, -1)
    : [];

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
    ancestorGroupsAboveGroup.map((g) => ({
      customMaterial: g.customMaterial
        ? migrateLegacyMaterialOverride(g.customMaterial)
        : undefined,
    })),
  );

  const inheritedGroupOverride =
    scope === 'element' && ancestorChainMatForElement
      ? (mergeCustomMaterialOverrides(inheritedSlotOverride, ancestorChainMatForElement) ??
        inheritedSlotOverride)
      : scope === 'group' && ancestorChainMatForGroup
        ? (mergeCustomMaterialOverrides(inheritedSlotOverride, ancestorChainMatForGroup) ??
          inheritedSlotOverride)
        : inheritedSlotOverride;

  const rawCurrentOverride: CustomMaterialOverride =
    scope === 'group' && selectedGroup
      ? (selectedGroup.customMaterial ?? {})
      : scope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds.length > 0
        ? (studioState.elementOverrides[batchElementIds[0]]?.customMaterial ?? {})
        : scope === 'element' && selectedElement
          ? (selectedElement.customMaterial ?? {})
          : (studioState.materialOverrides[effectiveSlot] ?? {});
  const normCurrent = migrateLegacyMaterialOverride(rawCurrentOverride);

  const slotBaseColor =
    normSlotDefault?.colorLayer?.color ??
    blueprint.palette[effectiveSlot] ??
    DEFAULT_PALETTE[effectiveSlot];
  const slotSpec = createStylizedMaterialConfig(effectiveSlot, slotBaseColor);

  const inheritedColorFallback =
    scope === 'group'
      ? (inheritedGroupOverride.colorLayer?.color ?? slotBaseColor)
      : scope === 'element' && selectedElement
        ? (inheritedGroupOverride.colorLayer?.color ??
          selectedElement.colorOverride ??
          slotBaseColor)
        : (normSlotDefault?.colorLayer?.color ?? slotBaseColor);

  const inheritedBaselineOverride =
    scope === 'slot' || scope === 'scene' ? normSlotDefault : inheritedGroupOverride;
  let baselineLayers = resolveEffectiveMaterialLayers(
    inheritedBaselineOverride,
    inheritedColorFallback,
    slotSpec,
  );
  const mergedForDisplay =
    mergeCustomMaterialOverrides(inheritedBaselineOverride, normCurrent) ??
    inheritedBaselineOverride;
  let activeLayers = resolveEffectiveMaterialLayers(
    mergedForDisplay,
    inheritedColorFallback,
    slotSpec,
  );

  // In whole-scene mode, pick the first textured slot for PBR layer display so
  // PBR controls in search match MaterialsTab even when usedMaterialSlots[0] has no texture.
  if (scope === 'scene' && !activeLayers.pbrLayer.texture?.url) {
    const scanSlots = usedMaterialSlots.length > 0 ? usedMaterialSlots : MATERIAL_SLOT_NAMES;
    for (const s of scanSlots) {
      const sDef = blueprint.defaultMaterialOverrides?.[s]
        ? migrateLegacyMaterialOverride(blueprint.defaultMaterialOverrides[s])
        : undefined;
      const sUser = studioState.materialOverrides[s]
        ? migrateLegacyMaterialOverride(studioState.materialOverrides[s])
        : undefined;
      const sMerged = mergeCustomMaterialOverrides(sDef, sUser);
      const sFallback = sDef?.colorLayer?.color ?? blueprint.palette[s] ?? DEFAULT_PALETTE[s];
      const sSpec = createStylizedMaterialConfig(s, sFallback);
      const sActive = resolveEffectiveMaterialLayers(sMerged, sFallback, sSpec).pbrLayer;
      if (sActive.texture?.url) {
        const sBase = resolveEffectiveMaterialLayers(sDef, sFallback, sSpec).pbrLayer;
        activeLayers = { ...activeLayers, pbrLayer: sActive };
        baselineLayers = { ...baselineLayers, pbrLayer: sBase };
        break;
      }
    }
  }

  const sceneCount =
    usedMaterialSlots.length > 0 ? usedMaterialSlots.length : MATERIAL_SLOT_NAMES.length;
  const badgeText =
    scope === 'scene'
      ? `Материалы → Вся сцена (${sceneCount} мат.)`
      : scope === 'group' && selectedGroup
        ? `Материалы → Группа «${selectedGroup.name}»`
        : scope === 'element' && (isMultiElement || isMultiGroup)
          ? `Материалы → ${batchElementIds.length} эл.`
          : scope === 'element' && selectedElement
            ? `Материалы → ${selectedElement.name}`
            : `Материалы → Слот «${getSlotLabel(effectiveSlot)}»`;

  return {
    scope,
    effectiveSlot,
    rawCurrentOverride,
    normCurrent,
    slotSpec,
    inheritedColorFallback,
    baselineLayers,
    activeLayers,
    badgeText,
  };
}
