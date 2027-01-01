import {
  DEFAULT_PALETTE,
  MATERIAL_SLOT_NAMES,
  migrateLegacyMaterialOverride,
  resolveEffectiveMaterialLayers,
  type BuildingBlueprint,
  type CustomMaterialOverride,
  type ElementGroup,
  type MaterialColorLayer,
  type MaterialPbrLayer,
  type MaterialSlotName,
  type MaterialStylizedLayer,
  type StudioState,
} from '../../types/blueprint';
import {
  mergeCustomMaterialOverrides,
  mergeGroupChainMaterials,
} from '../../engine/groupTransform';
import { createStylizedMaterialConfig, type StylizedMaterialSpec } from '../../engine/StylizedMaterials';
import type { MaterialEditScope, SelectedMaterialElement } from './materialHelpers';

export interface ResolveActiveMaterialContextInput {
  effectiveScope: MaterialEditScope;
  effectiveSlot: MaterialSlotName;
  activeSlot: MaterialSlotName;
  usedMaterialSlots: readonly MaterialSlotName[];
  blueprintPalette: BuildingBlueprint['palette'];
  blueprintDefaultMaterials: BuildingBlueprint['defaultMaterialOverrides'];
  materialOverrides: StudioState['materialOverrides'];
  elementOverrides: StudioState['elementOverrides'] | undefined;
  selectedGroup: ElementGroup | null;
  selectedElement: SelectedMaterialElement | null;
  ancestorGroupsForElement: readonly ElementGroup[];
  ancestorGroupsAboveSelectedGroup: readonly ElementGroup[];
  isMultiElement: boolean;
  isMultiGroup: boolean;
  batchElementIds: readonly string[];
}

export interface ActiveMaterialContext {
  userSlotOverride: CustomMaterialOverride | undefined;
  rawCurrentOverride: CustomMaterialOverride;
  normCurrent: CustomMaterialOverride;
  slotSpec: StylizedMaterialSpec;
  inheritedColorFallback: string;
  colorLayer: MaterialColorLayer;
  pbrLayer: MaterialPbrLayer;
  stylizedLayer: MaterialStylizedLayer;
  baseColorLayer: MaterialColorLayer;
  basePbrLayer: MaterialPbrLayer;
  baseStylizedLayer: MaterialStylizedLayer;
  displayPbrLayer: MaterialPbrLayer;
  displayBasePbrLayer: MaterialPbrLayer;
  sceneTexturedCount: number;
  currentOverrideColorLayer: Partial<MaterialColorLayer>;
  currentOverridePbrLayer: Partial<MaterialPbrLayer>;
  currentOverrideStylizedLayer: Partial<MaterialStylizedLayer>;
  isTextureInherited: boolean;
}

export function resolveActiveMaterialContext(
  input: ResolveActiveMaterialContextInput,
): ActiveMaterialContext {
  const {
    effectiveScope,
    effectiveSlot,
    activeSlot,
    usedMaterialSlots,
    blueprintPalette,
    blueprintDefaultMaterials,
    materialOverrides,
    elementOverrides,
    selectedGroup,
    selectedElement,
    ancestorGroupsForElement,
    ancestorGroupsAboveSelectedGroup,
    isMultiElement,
    isMultiGroup,
    batchElementIds,
  } = input;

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

  return {
    userSlotOverride,
    rawCurrentOverride,
    normCurrent,
    slotSpec,
    inheritedColorFallback,
    colorLayer,
    pbrLayer,
    stylizedLayer,
    baseColorLayer,
    basePbrLayer,
    baseStylizedLayer,
    displayPbrLayer,
    displayBasePbrLayer,
    sceneTexturedCount,
    currentOverrideColorLayer,
    currentOverridePbrLayer,
    currentOverrideStylizedLayer,
    isTextureInherited,
  };
}
