import {
  BuildingBlueprintSchema,
  DEFAULT_DEFORM,
  DEFAULT_LIGHTING,
  createDefaultStudioState,
  migrateLegacyMaterialOverride,
  type BlueprintElement,
  type BuildingBlueprint,
  type CustomMaterialOverride,
  type DeformConfig,
  type ElementGroup,
  type ElementOverride,
  type LightingConfig,
  type StudioState,
  type Vec3,
} from '../types/blueprint';
import {
  composeGroupChainElementTransform,
  getGroupAncestorChain,
  isCategoryGroupId,
  mergeCustomMaterialOverrides,
  mergeGroupChainMaterials,
  resolveEffectiveGroups,
} from './groupTransform';

export type EffectiveElement = BlueprintElement & {
  effectivePosition: Vec3;
  effectiveRotation: Vec3;
  effectiveScale: Vec3;
  isDeleted: boolean;
  isHidden: boolean;
  isUserAdded: boolean;
  userGroupId?: string;
  customMaterial?: CustomMaterialOverride;
  /** Shared material owner key (e.g. `group:<groupId>`) when inheriting a group material with no element-own override. */
  materialOwnerKey?: string;
  effectiveDeform?: Partial<DeformConfig>;
};

export interface MergedSceneState {
  elements: EffectiveElement[];
  lighting: LightingConfig;
  buildingDeform: DeformConfig;
  detailLevel: number;
  palette: Record<string, string>;
  materialOverrides: Record<string, CustomMaterialOverride>;
  materialLabels: Record<string, string>;
  groups: Record<string, ElementGroup>;
}

function addVec3(a: Vec3, b?: Vec3): Vec3 {
  if (!b) return [a[0], a[1], a[2]];
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function mulVec3(a: Vec3, b?: Vec3): Vec3 {
  if (!b) return [a[0], a[1], a[2]];
  return [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
}

function applyOverrideToElement(
  el: BlueprintElement,
  override: ElementOverride | undefined,
  isUserAdded: boolean,
  groupChain: readonly ElementGroup[] = [],
): EffectiveElement {
  const effectivePosition = addVec3(el.position, override?.positionDelta);
  const effectiveRotation = addVec3(el.rotation, override?.rotationDelta);
  const effectiveScale = mulVec3(el.scale, override?.scaleMult);

  const maxDetail =
    override?.maxDetail === null
      ? undefined
      : (override?.maxDetail ?? el.maxDetail);

  const mergedParams =
    override?.paramsPatch && Object.keys(override.paramsPatch).length > 0
      ? ({ ...(el.params as Record<string, unknown>), ...override.paramsPatch } as BlueprintElement['params'])
      : el.params;

  const effectiveDeform =
    el.deform || override?.deform
      ? { ...(el.deform ?? {}), ...(override?.deform ?? {}) }
      : undefined;

  const hasOwnCustomMaterial = Boolean(el.customMaterial || override?.customMaterial);
  let materialOwnerKey: string | undefined;
  if (!hasOwnCustomMaterial && groupChain.length > 0) {
    for (let i = groupChain.length - 1; i >= 0; i--) {
      if (groupChain[i].customMaterial) {
        materialOwnerKey = `group:${groupChain[i].id}`;
        break;
      }
    }
  }

  const customMaterial = mergeGroupChainMaterials(
    el.customMaterial ? [{ customMaterial: el.customMaterial }, ...groupChain] : groupChain,
    override?.customMaterial,
  );
  const immediateGroup = groupChain.length > 0 ? groupChain[groupChain.length - 1] : undefined;
  const hiddenByGroup = groupChain.some((g) => Boolean(g.hidden));

  return {
    ...el,
    params: mergedParams,
    name: override?.name ?? el.name,
    category: override?.category ?? el.category,
    materialSlot: override?.materialSlot ?? el.materialSlot,
    minDetail: override?.minDetail ?? el.minDetail,
    maxDetail,
    effectivePosition,
    effectiveRotation,
    effectiveScale,
    isDeleted: Boolean(override?.deleted),
    isHidden: Boolean(override?.hidden || hiddenByGroup),
    isUserAdded,
    ...(immediateGroup ? { userGroupId: immediateGroup.id } : {}),
    customMaterial,
    ...(materialOwnerKey ? { materialOwnerKey } : {}),
    effectiveDeform,
  } as EffectiveElement;
}

export function resolveMergedMaterialOverrides(
  blueprintDefaults: Record<string, CustomMaterialOverride> | undefined,
  studioOverrides: Record<string, CustomMaterialOverride>,
): Record<string, CustomMaterialOverride> {
  if (!blueprintDefaults || Object.keys(blueprintDefaults).length === 0) {
    return { ...studioOverrides };
  }
  const merged: Record<string, CustomMaterialOverride> = {};
  const keys = new Set([
    ...Object.keys(blueprintDefaults),
    ...Object.keys(studioOverrides),
  ]);
  for (const slot of keys) {
    const base = blueprintDefaults[slot];
    const user = studioOverrides[slot];
    if (!base) {
      merged[slot] = user;
    } else if (!user) {
      merged[slot] = migrateLegacyMaterialOverride(base);
    } else {
      const normBase = migrateLegacyMaterialOverride(base);
      const normUser = migrateLegacyMaterialOverride(user);
      merged[slot] = mergeCustomMaterialOverrides(normBase, normUser) ?? normUser;
    }
  }
  return merged;
}

/**
 * Pure non-destructive merge of declarative `blueprint.json` + user `studio-state.json`.
 * Gracefully ignores orphaned element override IDs without throwing.
 */
export function mergeBlueprintWithStudioState(
  blueprint: BuildingBlueprint,
  studioState: StudioState,
): MergedSceneState {
  const seenIds = new Set<string>();
  const elements: EffectiveElement[] = [];
  const { groups, elementImmediateGroup } = resolveEffectiveGroups(blueprint, studioState);

  const chainFor = (elId: string): ElementGroup[] => {
    const imm = elementImmediateGroup.get(elId);
    return imm ? getGroupAncestorChain(imm, groups) : [];
  };

  for (const el of blueprint.elements) {
    seenIds.add(el.id);
    const override = studioState.elementOverrides[el.id];
    elements.push(applyOverrideToElement(el, override, false, chainFor(el.id)));
  }

  for (const userEl of studioState.userAddedElements) {
    if (seenIds.has(userEl.id)) continue;
    seenIds.add(userEl.id);
    const override = studioState.elementOverrides[userEl.id];
    elements.push(applyOverrideToElement(userEl, override, true, chainFor(userEl.id)));
  }

  const palette: Record<string, string> = { ...blueprint.palette };
  const materialOverrides = resolveMergedMaterialOverrides(
    blueprint.defaultMaterialOverrides,
    studioState.materialOverrides,
  );
  for (const [slot, matOverride] of Object.entries(materialOverrides)) {
    const color =
      matOverride?.colorLayer?.enabled === false
        ? undefined
        : (matOverride?.colorLayer?.color ?? matOverride?.color);
    if (color) {
      palette[slot] = color;
    }
  }

  const materialLabels: Record<string, string> = {
    ...(blueprint.defaultMaterialLabels ?? {}),
    ...(studioState.materialLabels ?? {}),
  };

  const lighting: LightingConfig = {
    ...DEFAULT_LIGHTING,
    ...(blueprint.defaultLighting ?? {}),
    ...studioState.lighting,
  };

  const buildingDeform: DeformConfig = {
    ...DEFAULT_DEFORM,
    ...(blueprint.defaultDeform ?? {}),
    ...(studioState.buildingDeform ?? {}),
  };

  const detailLevel = Math.max(0, Math.min(100, studioState.detailLevel));

  return {
    elements,
    lighting,
    buildingDeform,
    detailLevel,
    palette,
    materialOverrides,
    materialLabels,
    groups,
  };
}

/**
 * Preserves valid user constructor overrides across a blueprint reload or MCP update,
 * dropping orphaned element IDs safely. Pass `resetIds: 'all'` to reset completely,
 * or an array of specific element IDs to reset selectively.
 */
export function preserveValidOverrides(
  nextBlueprint: BuildingBlueprint,
  prevStudioState: StudioState,
  resetIds?: string[] | 'all',
): StudioState {
  if (resetIds === 'all') {
    return createDefaultStudioState(nextBlueprint);
  }

  const resetSet = new Set<string>(resetIds ?? []);
  const blueprintIds = new Set<string>(nextBlueprint.elements.map((e) => e.id));

  // Keep user-added elements that do not collide with newly authored blueprint IDs
  // and were not explicitly requested to be reset.
  const keptUserElements = prevStudioState.userAddedElements.filter(
    (el) => !blueprintIds.has(el.id) && !resetSet.has(el.id),
  );

  const validIds = new Set<string>(blueprintIds);
  for (const el of keptUserElements) {
    validIds.add(el.id);
  }

  const nextOverrides: Record<string, ElementOverride> = {};
  for (const [id, override] of Object.entries(prevStudioState.elementOverrides)) {
    if (!validIds.has(id) || resetSet.has(id)) continue;
    nextOverrides[id] = structuredClone(override);
  }

  const nextGroups: Record<string, ElementGroup> = {};
  const keptUserGroups = new Map<string, ElementGroup>();
  for (const [groupId, grp] of Object.entries(prevStudioState.groups ?? {})) {
    if (grp.source === 'category' || isCategoryGroupId(groupId)) continue;
    const keptMembers = grp.memberIds.filter(
      (id) => validIds.has(id) && !resetSet.has(id) && !nextOverrides[id]?.deleted,
    );
    keptUserGroups.set(groupId, { ...structuredClone(grp), memberIds: keptMembers });
  }
  // Keep user groups with >=1 live member OR a surviving child subgroup (including auto-categories!)
  const liveBlueprintAndUser = [...nextBlueprint.elements, ...keptUserElements].filter(
    (e) => !nextOverrides[e.id]?.deleted,
  );
  const useGrpIds = liveBlueprintAndUser.some((e) => Boolean(e.groupId));
  const activeCatIds = new Set<string>();
  for (const el of liveBlueprintAndUser) {
    const effCat = nextOverrides[el.id]?.category ?? el.category;
    activeCatIds.add(useGrpIds && el.groupId ? `cat:grp:${el.groupId}` : `cat:type:${effCat}`);
  }

  const survivingUserIds = new Set<string>();
  let progress = true;
  while (progress) {
    progress = false;
    for (const [gid, grp] of keptUserGroups.entries()) {
      if (survivingUserIds.has(gid)) continue;
      if (
        grp.memberIds.length > 0 ||
        Array.from(survivingUserIds).some((kid) => keptUserGroups.get(kid)?.parentGroupId === gid) ||
        Array.from(activeCatIds).some((catId) => prevStudioState.groups?.[catId]?.parentGroupId === gid)
      ) {
        survivingUserIds.add(gid);
        progress = true;
      }
    }
  }
  for (const gid of survivingUserIds) {
    nextGroups[gid] = keptUserGroups.get(gid)!;
  }

  // Keep category group overrides whose blueprint category still has live elements or child subgroups
  for (const gid of survivingUserIds) {
    const pid = nextGroups[gid].parentGroupId;
    if (pid && isCategoryGroupId(pid)) activeCatIds.add(pid);
  }
  for (const [groupId, grp] of Object.entries(prevStudioState.groups ?? {})) {
    if ((grp.source === 'category' || isCategoryGroupId(groupId)) && activeCatIds.has(groupId)) {
      nextGroups[groupId] = structuredClone(grp);
    }
  }
  // Drop dangling parentGroupId references on all surviving groups
  for (const grp of Object.values(nextGroups)) {
    if (grp.parentGroupId && !nextGroups[grp.parentGroupId] && !activeCatIds.has(grp.parentGroupId)) {
      delete grp.parentGroupId;
    }
  }

  return {
    detailLevel: prevStudioState.detailLevel,
    buildingRotationY: prevStudioState.buildingRotationY ?? 0,
    ...(prevStudioState.buildingDeform
      ? { buildingDeform: { ...prevStudioState.buildingDeform } }
      : {}),
    vfxPaused: prevStudioState.vfxPaused ?? false,
    vfxFrame: prevStudioState.vfxFrame ?? 0,
    referenceImage: prevStudioState.referenceImage,
    lighting: { ...prevStudioState.lighting },
    camera: {
      locked: prevStudioState.camera.locked,
      preset: prevStudioState.camera.preset ?? 'trimetric_25_50',
      target: [...prevStudioState.camera.target] as Vec3,
      zoom: prevStudioState.camera.zoom,
      position: prevStudioState.camera.position
        ? ([...prevStudioState.camera.position] as Vec3)
        : undefined,
    },
    backdrop: prevStudioState.backdrop,
    showGrid: prevStudioState.showGrid,
    materialOverrides: structuredClone(prevStudioState.materialOverrides),
    materialLabels: { ...(prevStudioState.materialLabels ?? {}) },
    elementOverrides: nextOverrides,
    groups: nextGroups,
    userAddedElements: structuredClone(keptUserElements),
    updatedAt: new Date().toISOString(),
  };
}

function round6(n: number): number {
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

function rotatePositionAroundY(pos: Vec3, angleRad: number): Vec3 {
  if (Math.abs(angleRad) < 1e-9) {
    return [pos[0], pos[1], pos[2]];
  }
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  // Matches Three.js right-handed +Y rotation matrix: x' = x*cos + z*sin, z' = -x*sin + z*cos
  return [
    round6(pos[0] * cos + pos[2] * sin),
    pos[1],
    round6(-pos[0] * sin + pos[2] * cos),
  ];
}

function bakeMergedElements(
  merged: MergedSceneState,
  buildingRotationYDeg: number,
): BlueprintElement[] {
  const rotRad = (buildingRotationYDeg * Math.PI) / 180;
  const hasRot = Math.abs(rotRad) >= 1e-9;

  return merged.elements
    .filter((el) => !el.isDeleted)
    .map((el) => {
      const {
        effectivePosition,
        effectiveRotation,
        effectiveScale,
        isDeleted: _isDeleted,
        isHidden: _isHidden,
        isUserAdded: _isUserAdded,
        userGroupId,
        customMaterial,
        materialOwnerKey: _materialOwnerKey,
        effectiveDeform,
        ...rest
      } = el;

      const groupChain = userGroupId
        ? getGroupAncestorChain(userGroupId, merged.groups)
        : [];
      const composed =
        groupChain.length > 0
          ? composeGroupChainElementTransform(
              {
                position: effectivePosition,
                rotation: effectiveRotation,
                scale: effectiveScale,
              },
              groupChain,
            )
          : {
              position: effectivePosition,
              rotation: effectiveRotation,
              scale: effectiveScale,
            };

      const bakedPos = rotatePositionAroundY(composed.position, rotRad);
      const bakedRot: Vec3 = [
        composed.rotation[0],
        hasRot ? round6(composed.rotation[1] + rotRad) : composed.rotation[1],
        composed.rotation[2],
      ];

      return {
        ...structuredClone(rest),
        position: bakedPos,
        rotation: bakedRot,
        scale: [composed.scale[0], composed.scale[1], composed.scale[2]] as Vec3,
        colorOverride: customMaterial?.color ?? rest.colorOverride,
        ...(customMaterial && Object.keys(customMaterial).length > 0
          ? { customMaterial: structuredClone(customMaterial) }
          : {}),
        ...(effectiveDeform ? { deform: { ...effectiveDeform } } : {}),
      } as BlueprintElement;
    });
}

function resolveBakedReferenceImage(
  blueprint: BuildingBlueprint,
  studioState: StudioState,
): string | undefined {
  if (studioState.referenceImage !== undefined) {
    return studioState.referenceImage === null
      ? undefined
      : studioState.referenceImage;
  }
  return blueprint.referenceImage;
}

/**
 * Bakes active studio overrides (transforms, deletions, user-added elements,
 * material colors, detail level, lighting, and whole-building Y-rotation)
 * into a clean validated blueprint without mutating the input blueprint.
 */
export function bakeStudioStateIntoBlueprint(
  blueprint: BuildingBlueprint,
  studioState: StudioState,
): BuildingBlueprint {
  const merged = mergeBlueprintWithStudioState(blueprint, studioState);
  const bakedElements = bakeMergedElements(
    merged,
    studioState.buildingRotationY ?? 0,
  );
  const referenceImage = resolveBakedReferenceImage(blueprint, studioState);

  return BuildingBlueprintSchema.parse({
    ...blueprint,
    footprint: { ...blueprint.footprint },
    palette: { ...merged.palette },
    defaultDetailLevel: merged.detailLevel,
    defaultLighting: { ...merged.lighting },
    ...(blueprint.defaultDeform || studioState.buildingDeform
      ? { defaultDeform: { ...merged.buildingDeform } }
      : {}),
    ...(Object.keys(merged.materialOverrides).length > 0
      ? { defaultMaterialOverrides: structuredClone(merged.materialOverrides) }
      : {}),
    ...(Object.keys(merged.materialLabels).length > 0
      ? { defaultMaterialLabels: { ...merged.materialLabels } }
      : {}),
    elements: bakedElements,
    ...(referenceImage !== undefined ? { referenceImage } : {}),
    ...(blueprint.meta ? { meta: structuredClone(blueprint.meta) } : {}),
  });
}

/**
 * Non-destructive Bake-as-Copy: creates a brand-new validated `BuildingBlueprint`
 * with `newSlug` and `newName`, baking effective transforms, deletions,
 * `userAddedElements`, palette, lighting, `detailLevel`, AND `buildingRotationY`
 * (so the copy stands cleanly at `buildingRotationY = 0`), while NEVER mutating
 * the original `blueprint` or `studioState`.
 */
export function createBakedCopyBlueprint(
  blueprint: BuildingBlueprint,
  studioState: StudioState,
  newSlug: string,
  newName: string,
): BuildingBlueprint {
  const merged = mergeBlueprintWithStudioState(blueprint, studioState);
  const bakedElements = bakeMergedElements(
    merged,
    studioState.buildingRotationY ?? 0,
  );
  const referenceImage = resolveBakedReferenceImage(blueprint, studioState);
  const prevMeta = blueprint.meta ? structuredClone(blueprint.meta) : {};

  return BuildingBlueprintSchema.parse({
    schemaVersion: blueprint.schemaVersion,
    slug: newSlug,
    name: newName,
    description: blueprint.description,
    footprint: { ...blueprint.footprint },
    palette: { ...merged.palette },
    defaultDetailLevel: merged.detailLevel,
    defaultLighting: { ...merged.lighting },
    ...(blueprint.defaultDeform || studioState.buildingDeform
      ? { defaultDeform: { ...merged.buildingDeform } }
      : {}),
    ...(Object.keys(merged.materialOverrides).length > 0
      ? { defaultMaterialOverrides: structuredClone(merged.materialOverrides) }
      : {}),
    ...(Object.keys(merged.materialLabels).length > 0
      ? { defaultMaterialLabels: { ...merged.materialLabels } }
      : {}),
    elements: bakedElements,
    ...(referenceImage !== undefined ? { referenceImage } : {}),
    meta: {
      ...prevMeta,
      bakedFrom: blueprint.slug,
      bakedAt: new Date().toISOString(),
    },
  });
}
