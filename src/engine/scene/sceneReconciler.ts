import * as THREE from 'three';
import {
  DEFAULT_DEFORM,
  type BlueprintElement,
  type BuildingBlueprint,
  type CustomMaterialOverride,
  type DeformConfig,
  type ElementGroup,
  type LightingConfig,
  type StudioState,
  type Vec3,
} from '../../types/blueprint';
import {
  getElementDetailBucket,
  isElementVisibleAtDetail,
} from '../DetailResolver';
import { applyBuildingHandPaintAO } from '../HandPaintAO';
import type { LightingRig } from '../LightingRig';
import type { StylizedMaterialLibrary } from '../StylizedMaterials';
import {
  mergeBlueprintWithStudioState,
  type EffectiveElement,
} from '../stateMerge';
import {
  getGroupAncestorChain,
  mergeGroupChainMaterials,
} from '../groupTransform';
import {
  applyBuildingDeform,
  buildElementObject,
  computeBuildingDeformBoundsFast,
  disposeObject3D,
  ensureBuildingDeformSubdivision,
  hasMaterialColorOverrideOrDisabled,
  isDeformActive,
  isMeshGpuBuildingDeformed,
  normalizeDeformConfig,
  type DeformBounds,
  type ExclusionBox2D,
  type IvySurfaceTriangleSoup,
  type PrimaryMaterialBinding,
} from '../geometry';
import type { CacheMeta, CachedBuildingScene } from './sceneCache';
import {
  collectSubDetailNodes,
  deformConfigsEqual,
  didElementStructureChange,
  resolveMergedDeform,
  resolveMergedLighting,
  syncSubDetailVisibility,
} from './sceneHelpers';

export function swapElementPrimaryMaterialsHelper(params: {
  elementId: string;
  customMaterial: CustomMaterialOverride | undefined;
  ownerKey: string | undefined;
  lastMergedSlotOverrides: Record<string, CustomMaterialOverride>;
  materialLibrary: StylizedMaterialLibrary;
  activeElementGroups: Map<string, { cacheKey: string; group: THREE.Group }>;
  elementGroupCache: Map<string, THREE.Group>;
  elementCacheMeta: Map<string, CacheMeta>;
}): void {
  const {
    elementId,
    customMaterial,
    ownerKey,
    lastMergedSlotOverrides,
    materialLibrary,
    activeElementGroups,
    elementGroupCache,
    elementCacheMeta,
  } = params;

  const applyToGroup = (group: THREE.Group) => {
    const bindings = group.userData?.primaryMaterialBindings as PrimaryMaterialBinding[] | undefined;
    if (!bindings || bindings.length === 0) return;
    for (let i = 0; i < bindings.length; i++) {
      const b = bindings[i];
      const slotOverride = lastMergedSlotOverrides[b.slot];
      const nextMat = materialLibrary.getMaterial(b.slot, {
        ...b.options,
        customMaterial: customMaterial ?? slotOverride,
        elementKey: customMaterial ? (ownerKey ?? elementId) : undefined,
      });
      if (b.mesh.material !== nextMat) {
        b.mesh.material = nextMat;
      }
    }
  };

  const active = activeElementGroups.get(elementId);
  if (active) applyToGroup(active.group);
  for (const [cacheKey, meta] of elementCacheMeta.entries()) {
    if (meta.elementId === elementId) {
      const cached = elementGroupCache.get(cacheKey);
      if (cached && cached !== active?.group) applyToGroup(cached);
    }
  }
}

export function syncGpuDeformMeshHooksHelper(
  buildingRoot: THREE.Group,
  materialLibrary: StylizedMaterialLibrary,
  active: boolean,
): void {
  buildingRoot.traverseVisible((obj) => {
    if (
      obj.userData?.isVfx ||
      obj.userData?.elementType === 'foliage_scatter' ||
      obj.userData?.elementType === 'ivy_scatter'
    ) {
      return;
    }
    if (obj instanceof THREE.Mesh && !(obj instanceof THREE.InstancedMesh)) {
      if (!isMeshGpuBuildingDeformed(obj)) return;
      if (active) {
        obj.customDepthMaterial = materialLibrary.getBuildingDeformDepthMaterial(obj.material);
        obj.frustumCulled = false;
      } else {
        if (obj.customDepthMaterial) {
          obj.customDepthMaterial = undefined as unknown as THREE.Material;
        }
        obj.frustumCulled = true;
      }
    }
  });
}

export interface RebuildIvyContext {
  blueprint: BuildingBlueprint | null;
  bs: CachedBuildingScene;
  ensureIvySurfaceSoup: (forceRebuild: boolean) => IvySurfaceTriangleSoup;
  computeElementParamsSig: (el: EffectiveElement) => string;
  getIvyTargetToLocalMatrix: (el: EffectiveElement) => THREE.Matrix4;
}

export function rebuildActiveIvyElementsHelper(ctx: RebuildIvyContext): boolean {
  const { bs } = ctx;
  const ivyEls = bs.lastMergedElements.filter(
    (e) =>
      e.type === 'ivy_scatter' &&
      !e.isDeleted &&
      !e.isHidden &&
      isElementVisibleAtDetail(e, bs.lastDetailLevel),
  );
  if (ivyEls.length === 0) return false;

  const soup = ctx.ensureIvySurfaceSoup(true);
  const blueprint = ctx.blueprint;
  if (!blueprint) return false;

  for (let i = 0; i < ivyEls.length; i++) {
    const el = ivyEls[i];
    const detailBucket = getElementDetailBucket(el, bs.lastDetailLevel);
    const paramsSig = ctx.computeElementParamsSig(el);
    const cacheKey = `${el.id}|${paramsSig}|${detailBucket}`;
    const targetGroup = buildElementObject(el, {
      detailLevel: detailBucket === 'static' ? 100 : bs.lastDetailLevel,
      palette: bs.lastMergedPalette,
      materials: bs.materialLibrary,
      materialOverrides: bs.lastMergedSlotOverrides,
      footprint: blueprint.footprint,
      ivySurfaceSoup: soup,
      ivyTargetToLocal: ctx.getIvyTargetToLocalMatrix(el),
      includeSubDetailNodes: true,
    });
    targetGroup.userData.subDetailNodes = collectSubDetailNodes(targetGroup);

    const prev = bs.activeElementGroups.get(el.id);
    const desiredParent =
      el.userGroupId && bs.groupContainers.has(el.userGroupId)
        ? bs.groupContainers.get(el.userGroupId)!.offset
        : bs.buildingRoot;

    if (prev) {
      prev.group.parent?.remove(prev.group);
      disposeObject3D(prev.group);
      bs.elementGroupCache.delete(prev.cacheKey);
      bs.elementCacheMeta.delete(prev.cacheKey);
    }
    desiredParent.add(targetGroup);
    bs.elementGroupCache.set(cacheKey, targetGroup);
    bs.elementCacheMeta.set(cacheKey, { elementId: el.id, paramsSig });
    bs.activeElementGroups.set(el.id, { cacheKey, group: targetGroup });
  }
  return true;
}

export interface ReconcileElementsContext {
  blueprint: BuildingBlueprint;
  bs: CachedBuildingScene;
  clampedDetail: number;
  elementsStructureChanged: boolean;
  isNewBuilding: boolean;
  selectedElementId: string | null;
  selectedElementIds: readonly string[];
  selectedGroupId: string | null;
  selectedGroupIds: readonly string[];
  computeElementParamsSig: (el: EffectiveElement) => string;
  recomputeGroundExclusionBoxes: () => void;
  getScatterLocalExclusionBoxes: (el: EffectiveElement) => ExclusionBox2D[];
  ensureIvySurfaceSoup: (forceRebuild: boolean) => IvySurfaceTriangleSoup;
  getIvyTargetToLocalMatrix: (el: EffectiveElement) => THREE.Matrix4;
  onAsyncAssetStart: () => void;
  onAsyncAssetLoaded: (elementId: string) => void;
  onAsyncAssetFailed: () => void;
}

export interface ReconcileElementsResult {
  geometryBoundsChanged: boolean;
  nonScatterGeometryChanged: boolean;
  handPaintAoDirty: boolean;
  fullAoRecompute: boolean;
  frameRectDirty: boolean;
  selectedGroupSwapped: boolean;
  dirtyAoElementIds: Set<string>;
}

export function reconcileBuildingElementsHelper(
  ctx: ReconcileElementsContext,
): ReconcileElementsResult {
  let geometryBoundsChanged = false;
  let nonScatterGeometryChanged = false;
  let handPaintAoDirty = false;
  let fullAoRecompute = false;
  let frameRectDirty = false;
  let selectedGroupSwapped = false;
  const dirtyAoElementIds = new Set<string>();

  const {
    blueprint,
    bs,
    clampedDetail,
    elementsStructureChanged,
    isNewBuilding,
  } = ctx;
  const elements = bs.lastMergedElements;
  const liveGroups = bs.lastEffectiveGroups;
  const buildingRoot = bs.buildingRoot;
  const groupContainers = bs.groupContainers;
  const activeElementGroups = bs.activeElementGroups;
  const elementGroupCache = bs.elementGroupCache;
  const elementCacheMeta = bs.elementCacheMeta;
  const invalidateBuildingBounds = () => {
    bs.cachedBuildingBounds = null;
  };

  const liveIds = elementsStructureChanged ? new Set<string>() : null;
  const liveParamsSigById = elementsStructureChanged ? new Map<string, string>() : null;

  // Pass 1: ensure containers exist for every active effective group
  for (const [gid, grp] of Object.entries(liveGroups)) {
    let container = groupContainers.get(gid);
    if (!container) {
      const root = new THREE.Group();
      root.name = `user_group_${gid}`;
      root.userData.userGroupId = gid;
      const offset = new THREE.Group();
      offset.name = `user_group_offset_${gid}`;
      root.add(offset);
      buildingRoot.add(root);
      container = { root, offset, pivot: [...grp.pivot] as Vec3 };
      groupContainers.set(gid, container);
      if (gid === ctx.selectedGroupId || ctx.selectedGroupIds.includes(gid)) {
        selectedGroupSwapped = true;
      }
    }
  }

  // Pass 2: attach nested parent hierarchy & apply local pivot / TRS transforms
  for (const [gid, grp] of Object.entries(liveGroups)) {
    const container = groupContainers.get(gid)!;
    const desiredParent =
      grp.parentGroupId && groupContainers.has(grp.parentGroupId)
        ? groupContainers.get(grp.parentGroupId)!.offset
        : buildingRoot;
    if (container.root.parent !== desiredParent) {
      desiredParent.add(container.root);
      container.root.updateMatrixWorld(true);
      invalidateBuildingBounds();
      geometryBoundsChanged = true;
      handPaintAoDirty = true;
      fullAoRecompute = true;
      frameRectDirty = true;
      if (gid === ctx.selectedGroupId || ctx.selectedGroupIds.includes(gid)) {
        selectedGroupSwapped = true;
      }
    }

    container.pivot = [...grp.pivot] as Vec3;
    const [gx, gy, gz] = grp.pivot;
    const [dx, dy, dz] = grp.positionDelta ?? [0, 0, 0];
    const [rx, ry, rz] = grp.rotationDelta ?? [0, 0, 0];
    const [sx, sy, sz] = grp.scaleMult ?? [1, 1, 1];
    const tx = gx + dx;
    const ty = gy + dy;
    const tz = gz + dz;
    if (
      container.offset.position.x !== -gx ||
      container.offset.position.y !== -gy ||
      container.offset.position.z !== -gz
    ) {
      container.offset.position.set(-gx, -gy, -gz);
    }
    if (
      container.root.position.x !== tx ||
      container.root.position.y !== ty ||
      container.root.position.z !== tz ||
      container.root.rotation.x !== rx ||
      container.root.rotation.y !== ry ||
      container.root.rotation.z !== rz ||
      container.root.scale.x !== sx ||
      container.root.scale.y !== sy ||
      container.root.scale.z !== sz
    ) {
      container.root.position.set(tx, ty, tz);
      container.root.rotation.set(rx, ry, rz);
      container.root.scale.set(sx, sy, sz);
      container.root.updateMatrixWorld(true);
      invalidateBuildingBounds();
      geometryBoundsChanged = true;
      handPaintAoDirty = true;
      fullAoRecompute = true;
      frameRectDirty = true;
    }
  }

  for (const [gid, container] of Array.from(groupContainers.entries())) {
    if (!liveGroups[gid]) {
      while (container.offset.children.length > 0) {
        buildingRoot.add(container.offset.children[0]);
      }
      container.root.parent?.remove(container.root);
      groupContainers.delete(gid);
      invalidateBuildingBounds();
      geometryBoundsChanged = true;
      frameRectDirty = true;
      if (gid === ctx.selectedGroupId || ctx.selectedGroupIds.includes(gid)) {
        selectedGroupSwapped = true;
      }
    }
  }

  // Unmount removed elements FIRST so ground exclusion boxes never include deleted walls/stairs
  if (elementsStructureChanged && liveIds) {
    const incomingIds = new Set<string>();
    for (let i = 0; i < elements.length; i++) {
      incomingIds.add(elements[i].id);
    }
    for (const [elId, active] of Array.from(activeElementGroups.entries())) {
      if (!incomingIds.has(elId)) {
        active.group.parent?.remove(active.group);
        activeElementGroups.delete(elId);
        invalidateBuildingBounds();
        geometryBoundsChanged = true;
        handPaintAoDirty = true;
        dirtyAoElementIds.add(elId);
        frameRectDirty = true;
        if (elId === ctx.selectedElementId || ctx.selectedElementIds.includes(elId)) {
          selectedGroupSwapped = true;
        }
      }
    }
  }

  // Reconcile solid building elements first, then foliage_scatter, then geometry-clinging ivy_scatter
  const nonScatterIndices: number[] = [];
  const scatterIndices: number[] = [];
  const ivyIndices: number[] = [];
  for (let i = 0; i < elements.length; i++) {
    if (elements[i].type === 'foliage_scatter') {
      scatterIndices.push(i);
    } else if (elements[i].type === 'ivy_scatter') {
      ivyIndices.push(i);
    } else {
      nonScatterIndices.push(i);
    }
  }

  const reconcileElementAt = (idx: number) => {
    const el = elements[idx];
    const isScatterEl = el.type === 'foliage_scatter' || el.type === 'ivy_scatter';
    if (liveIds) liveIds.add(el.id);

    const visible =
      !el.isDeleted &&
      !el.isHidden &&
      isElementVisibleAtDetail(el, clampedDetail);
    const active = activeElementGroups.get(el.id);

    if (!visible) {
      if (active) {
        const selectedContainerOffset = ctx.selectedGroupId
          ? groupContainers.get(ctx.selectedGroupId)?.offset
          : undefined;
        let wasInSelectedGroup = false;
        if (selectedContainerOffset) {
          let p: THREE.Object3D | null = active.group.parent;
          while (p) {
            if (p === selectedContainerOffset) {
              wasInSelectedGroup = true;
              break;
            }
            p = p.parent;
          }
        }

        // Detach hidden/deleted/ungrouped members from group containers so BoxHelper encloses ONLY visible meshes
        if (active.group.parent && active.group.parent !== buildingRoot) {
          buildingRoot.add(active.group);
          selectedGroupSwapped = selectedGroupSwapped || wasInSelectedGroup;
        }
        if (active.group.visible) {
          active.group.visible = false;
          invalidateBuildingBounds();
          if (!isScatterEl) {
            nonScatterGeometryChanged = true;
            handPaintAoDirty = true;
            dirtyAoElementIds.add(el.id);
          }
          frameRectDirty = true;
          if (
            el.id === ctx.selectedElementId ||
            ctx.selectedElementIds.includes(el.id) ||
            (el.userGroupId && el.userGroupId === ctx.selectedGroupId) ||
            wasInSelectedGroup
          ) {
            selectedGroupSwapped = true;
          }
        }
      }
      return;
    }

    const detailBucket = getElementDetailBucket(el, clampedDetail);
    const paramsSig = ctx.computeElementParamsSig(el);
    if (liveParamsSigById) liveParamsSigById.set(el.id, paramsSig);
    const cacheKey = `${el.id}|${paramsSig}|${detailBucket}`;

    let targetGroup = elementGroupCache.get(cacheKey);
    if (!targetGroup) {
      const buildDetail = detailBucket === 'static' ? 100 : clampedDetail;
      targetGroup = buildElementObject(el, {
        detailLevel: buildDetail,
        palette: bs.lastMergedPalette,
        materials: bs.materialLibrary,
        materialOverrides: bs.lastMergedSlotOverrides,
        footprint: blueprint.footprint,
        exclusionBoxes:
          el.type === 'foliage_scatter'
            ? ctx.getScatterLocalExclusionBoxes(el)
            : undefined,
        ivySurfaceSoup:
          el.type === 'ivy_scatter'
            ? ctx.ensureIvySurfaceSoup(false)
            : undefined,
        ivyTargetToLocal:
          el.type === 'ivy_scatter'
            ? ctx.getIvyTargetToLocalMatrix(el)
            : undefined,
        includeSubDetailNodes: true,
        onAsyncAssetStart: ctx.onAsyncAssetStart,
        onAsyncAssetLoaded: () => ctx.onAsyncAssetLoaded(el.id),
        onAsyncAssetFailed: ctx.onAsyncAssetFailed,
      });
      targetGroup.userData.subDetailNodes = collectSubDetailNodes(targetGroup);
      elementGroupCache.set(cacheKey, targetGroup);
      elementCacheMeta.set(cacheKey, { elementId: el.id, paramsSig });
    }

    // Toggle pure show/hide sub-detail meshes (shingles, ridge caps, finials, corbels, stringcourses) in O(1)
    if (syncSubDetailVisibility(targetGroup, clampedDetail)) {
      if (!isScatterEl) {
        nonScatterGeometryChanged = true;
        handPaintAoDirty = true;
        dirtyAoElementIds.add(el.id);
      }
      frameRectDirty = true;
    }

    const desiredParent =
      el.userGroupId && groupContainers.has(el.userGroupId)
        ? groupContainers.get(el.userGroupId)!.offset
        : buildingRoot;

    if (!active || active.group !== targetGroup) {
      if (active) {
        active.group.visible = false;
        active.group.parent?.remove(active.group);
      }
      desiredParent.add(targetGroup);
      activeElementGroups.set(el.id, { cacheKey, group: targetGroup });
      invalidateBuildingBounds();
      if (!isScatterEl) {
        nonScatterGeometryChanged = true;
        handPaintAoDirty = true;
        dirtyAoElementIds.add(el.id);
      }
      frameRectDirty = true;
      if (elementsStructureChanged) geometryBoundsChanged = true;
      if (
        el.id === ctx.selectedElementId ||
        ctx.selectedElementIds.includes(el.id) ||
        (el.userGroupId && el.userGroupId === ctx.selectedGroupId)
      ) {
        selectedGroupSwapped = true;
      }
    } else if (targetGroup.parent !== desiredParent) {
      desiredParent.add(targetGroup);
      targetGroup.updateMatrixWorld(true);
      invalidateBuildingBounds();
      geometryBoundsChanged = true;
      if (!isScatterEl) {
        nonScatterGeometryChanged = true;
        handPaintAoDirty = true;
        dirtyAoElementIds.add(el.id);
      }
      frameRectDirty = true;
      if (
        el.id === ctx.selectedElementId ||
        ctx.selectedElementIds.includes(el.id) ||
        (el.userGroupId && el.userGroupId === ctx.selectedGroupId)
      ) {
        selectedGroupSwapped = true;
      }
    }

    if (!targetGroup.visible) {
      targetGroup.visible = true;
      invalidateBuildingBounds();
      if (!isScatterEl) {
        nonScatterGeometryChanged = true;
        handPaintAoDirty = true;
        dirtyAoElementIds.add(el.id);
      }
      frameRectDirty = true;
      if (
        el.id === ctx.selectedElementId ||
        ctx.selectedElementIds.includes(el.id) ||
        (el.userGroupId && el.userGroupId === ctx.selectedGroupId)
      ) {
        selectedGroupSwapped = true;
      }
    }

    // Fast transform-only update in place (0 geometry rebuilds!)
    const [px, py, pz] = el.effectivePosition;
    const [rx, ry, rz] = el.effectiveRotation;
    const [sx, sy, sz] = el.effectiveScale;
    if (
      targetGroup.position.x !== px ||
      targetGroup.position.y !== py ||
      targetGroup.position.z !== pz ||
      targetGroup.rotation.x !== rx ||
      targetGroup.rotation.y !== ry ||
      targetGroup.rotation.z !== rz ||
      targetGroup.scale.x !== sx ||
      targetGroup.scale.y !== sy ||
      targetGroup.scale.z !== sz
    ) {
      targetGroup.position.set(px, py, pz);
      targetGroup.rotation.set(rx, ry, rz);
      targetGroup.scale.set(sx, sy, sz);
      targetGroup.updateMatrixWorld(true);
      invalidateBuildingBounds();
      geometryBoundsChanged = true;
      if (!isScatterEl) {
        nonScatterGeometryChanged = true;
        handPaintAoDirty = true;
        dirtyAoElementIds.add(el.id);
      }
      frameRectDirty = true;
    }
  };

  for (let i = 0; i < nonScatterIndices.length; i++) {
    reconcileElementAt(nonScatterIndices[i]);
  }

  if (scatterIndices.length > 0) {
    ctx.recomputeGroundExclusionBoxes();
    for (let i = 0; i < scatterIndices.length; i++) {
      reconcileElementAt(scatterIndices[i]);
    }
  }

  if (ivyIndices.length > 0) {
    ctx.ensureIvySurfaceSoup(nonScatterGeometryChanged || isNewBuilding);
    for (let i = 0; i < ivyIndices.length; i++) {
      reconcileElementAt(ivyIndices[i]);
    }
  }

  if (elementsStructureChanged && liveIds && liveParamsSigById) {
    // Unmount removed elements
    for (const [elId, active] of activeElementGroups.entries()) {
      if (!liveIds.has(elId)) {
        const wasScatter =
          active.group.userData?.elementType === 'foliage_scatter' ||
          active.group.userData?.elementType === 'ivy_scatter';
        active.group.parent?.remove(active.group);
        activeElementGroups.delete(elId);
        invalidateBuildingBounds();
        geometryBoundsChanged = true;
        if (!wasScatter) {
          nonScatterGeometryChanged = true;
          handPaintAoDirty = true;
          dirtyAoElementIds.add(elId);
        }
        frameRectDirty = true;
        if (elId === ctx.selectedElementId || ctx.selectedElementIds.includes(elId)) {
          selectedGroupSwapped = true;
        }
      }
    }

    // Prune cache entries whose element was deleted or whose params changed
    for (const [cacheKey, meta] of elementCacheMeta.entries()) {
      const liveSig = liveParamsSigById.get(meta.elementId);
      const isGone = !liveIds.has(meta.elementId);
      const paramsChanged = liveSig !== undefined && liveSig !== meta.paramsSig;
      if (isGone || paramsChanged) {
        const group = elementGroupCache.get(cacheKey);
        if (group) {
          group.parent?.remove(group);
          disposeObject3D(group);
        }
        elementGroupCache.delete(cacheKey);
        elementCacheMeta.delete(cacheKey);
      }
    }
  }

  return {
    geometryBoundsChanged,
    nonScatterGeometryChanged,
    handPaintAoDirty,
    fullAoRecompute,
    frameRectDirty,
    selectedGroupSwapped,
    dirtyAoElementIds,
  };
}

export function applyBuildingDeformSyncHelper(params: {
  buildingRoot: THREE.Group;
  materialLibrary: StylizedMaterialLibrary;
  mergedBuildingDeform: DeformConfig;
  buildingDeformActive: boolean;
}): DeformBounds | null {
  const {
    buildingRoot,
    materialLibrary,
    mergedBuildingDeform,
    buildingDeformActive,
  } = params;

  if (buildingDeformActive) {
    // 1. Subdivide ONLY newly-added/unchecked long-edge meshes once (preserves aHandPaintAO!)
    ensureBuildingDeformSubdivision(buildingRoot, mergedBuildingDeform);
    // 2. O(meshes) AABB bounds (~0.04ms instead of scanning ~1M vertices!)
    const bounds = computeBuildingDeformBoundsFast(buildingRoot);
    // 3. O(1) shared GPU uniform update (~0.005ms!) — instant 120 FPS silhouette warping!
    materialLibrary.setBuildingDeform(mergedBuildingDeform, bounds);
    // 4. Attach GPU-deformed shadow depth material & prevent frustum pop-out on warped meshes
    syncGpuDeformMeshHooksHelper(buildingRoot, materialLibrary, true);
    // 5. Fallback CPU deform ONLY for rare non-stylized meshes (e.g. imported GLBs)
    applyBuildingDeform(buildingRoot, mergedBuildingDeform, {
      skipGpuDeformedMeshes: true,
      boundsOverride: bounds,
    });
    buildingRoot.userData.gpuBuildingDeform = bounds
      ? {
          bounds,
          config: normalizeDeformConfig(mergedBuildingDeform, DEFAULT_DEFORM.yStart),
        }
      : null;
    return bounds;
  }

  materialLibrary.setBuildingDeform(null, null);
  syncGpuDeformMeshHooksHelper(buildingRoot, materialLibrary, false);
  applyBuildingDeform(buildingRoot, mergedBuildingDeform, {
    skipGpuDeformedMeshes: true,
  });
  buildingRoot.userData.gpuBuildingDeform = null;
  return null;
}

export interface PendingPrimarySwap {
  elementId: string;
  customMaterial: CustomMaterialOverride | undefined;
  ownerKey: string | undefined;
}

export function applyFullBlueprintMergeToState(
  bs: CachedBuildingScene,
  blueprint: BuildingBlueprint,
  studioState: StudioState,
): void {
  const merged = mergeBlueprintWithStudioState(blueprint, studioState);
  bs.lastMergedElements = merged.elements;
  bs.lastEffectiveGroups = merged.groups;
  bs.lastMergedPalette = merged.palette;
  bs.lastMergedSlotOverrides = merged.materialOverrides;

  bs.baseElementsById.clear();
  for (const el of blueprint.elements) bs.baseElementsById.set(el.id, el);
  for (const el of studioState.userAddedElements) {
    if (!bs.baseElementsById.has(el.id)) bs.baseElementsById.set(el.id, el);
  }

  const elementMatOverrides: Record<string, CustomMaterialOverride | undefined> = {};
  for (const el of merged.elements) {
    if (el.customMaterial) {
      elementMatOverrides[el.materialOwnerKey ?? el.id] = el.customMaterial;
    }
  }
  bs.lastElementMatOverrides = elementMatOverrides;
}

export function resolveElementMaterialUpdate(
  el: EffectiveElement,
  baseEl: BlueprintElement | undefined,
  ov: StudioState['elementOverrides'][string] | undefined,
  immediateGroupId: string | undefined,
  nextGroups: Record<string, ElementGroup>,
): {
  nextCustom: CustomMaterialOverride | undefined;
  nextOwnerKey: string | undefined;
  needsPrimarySwap: boolean;
} {
  const groupChain = immediateGroupId
    ? getGroupAncestorChain(immediateGroupId, nextGroups)
    : [];
  const hasOwn = Boolean(baseEl?.customMaterial || ov?.customMaterial);
  let nextOwnerKey: string | undefined;
  if (!hasOwn && groupChain.length > 0) {
    for (let g = groupChain.length - 1; g >= 0; g--) {
      if (groupChain[g].customMaterial) {
        nextOwnerKey = `group:${groupChain[g].id}`;
        break;
      }
    }
  }
  const prevCustom = el.customMaterial;
  const prevOwnerKey = el.materialOwnerKey;
  const nextCustom = mergeGroupChainMaterials(
    baseEl?.customMaterial
      ? [{ customMaterial: baseEl.customMaterial }, ...groupChain]
      : groupChain,
    ov?.customMaterial,
  );
  el.customMaterial = nextCustom;
  if (nextOwnerKey) el.materialOwnerKey = nextOwnerKey;
  else delete el.materialOwnerKey;

  return {
    nextCustom,
    nextOwnerKey,
    needsPrimarySwap:
      Boolean(prevCustom) !== Boolean(nextCustom) || prevOwnerKey !== nextOwnerKey,
  };
}

export function syncMaterialsAndLightingOnLibrary(params: {
  bs: CachedBuildingScene;
  blueprint: BuildingBlueprint;
  studioState: StudioState;
  materialsChanged: boolean;
  lightingChanged: boolean;
  mergedLighting: LightingConfig;
  pendingPrimarySwaps: readonly PendingPrimarySwap[];
}): { slotColorPresenceChanged: boolean } {
  const {
    bs,
    blueprint,
    studioState,
    materialsChanged,
    lightingChanged,
    mergedLighting,
    pendingPrimarySwaps,
  } = params;

  let slotColorPresenceChanged = false;
  if (materialsChanged) {
    bs.materialLibrary.syncAllOverrides(
      bs.lastMergedPalette,
      bs.lastMergedSlotOverrides,
      bs.lastElementMatOverrides,
    );
    for (let i = 0; i < pendingPrimarySwaps.length; i++) {
      const swap = pendingPrimarySwaps[i];
      swapElementPrimaryMaterialsHelper({
        elementId: swap.elementId,
        customMaterial: swap.customMaterial,
        ownerKey: swap.ownerKey,
        lastMergedSlotOverrides: bs.lastMergedSlotOverrides,
        materialLibrary: bs.materialLibrary,
        activeElementGroups: bs.activeElementGroups,
        elementGroupCache: bs.elementGroupCache,
        elementCacheMeta: bs.elementCacheMeta,
      });
    }
    bs.lastPaletteRef = blueprint.palette;
    bs.lastMaterialOverridesRef = studioState.materialOverrides;
    const nextSlotColorMask = Object.entries(bs.lastMergedSlotOverrides)
      .filter(([, ov]) => hasMaterialColorOverrideOrDisabled(ov))
      .map(([slot]) => slot)
      .sort()
      .join(',');
    if (nextSlotColorMask !== bs.lastSlotColorMask) {
      bs.lastSlotColorMask = nextSlotColorMask;
      slotColorPresenceChanged = true;
    }
  }

  if (lightingChanged) {
    bs.materialLibrary.setHandPaintStrength(mergedLighting.handPaintStrength);
    bs.materialLibrary.setHandPaintStyle(mergedLighting.handPaintStyle ?? 'combo');
    bs.materialLibrary.setPainterlyLightingConfig(mergedLighting);
  }

  return { slotColorPresenceChanged };
}

export function syncBuildingDeformIfNeeded(params: {
  bs: CachedBuildingScene;
  blueprint: BuildingBlueprint;
  studioState: StudioState;
  nonScatterGeometryChanged: boolean;
}): { synced: boolean; buildingDeformChanged: boolean } {
  const { bs, blueprint, studioState, nonScatterGeometryChanged } = params;
  const mergedBuildingDeform = resolveMergedDeform(blueprint, studioState.buildingDeform);
  const buildingDeformChanged = !deformConfigsEqual(
    bs.lastAppliedBuildingDeform,
    mergedBuildingDeform,
  );
  const buildingDeformActive = isDeformActive(mergedBuildingDeform);
  if (
    !buildingDeformChanged &&
    !(buildingDeformActive && (nonScatterGeometryChanged || !bs.lastBuildingDeformBounds))
  ) {
    return { synced: false, buildingDeformChanged: false };
  }

  bs.lastBuildingDeformBounds = applyBuildingDeformSyncHelper({
    buildingRoot: bs.buildingRoot,
    materialLibrary: bs.materialLibrary,
    mergedBuildingDeform,
    buildingDeformActive,
  });
  bs.lastAppliedBuildingDeform = { ...mergedBuildingDeform };
  bs.lastBuildingDeformActive = buildingDeformActive;
  bs.cachedBuildingBounds = null;
  bs.cachedRotationInvariantBounds = null;
  return { synced: true, buildingDeformChanged };
}

export function detectSceneDataChanges(params: {
  bs: CachedBuildingScene;
  blueprint: BuildingBlueprint;
  studioState: StudioState;
  isNewBuilding: boolean;
  switchedFromCache: boolean;
}): {
  clampedDetail: number;
  elementsStructureChanged: boolean;
  materialOverridesOnlyChanged: boolean;
  detailChanged: boolean;
  materialsChanged: boolean;
} {
  const { bs, blueprint, studioState, isNewBuilding, switchedFromCache } = params;
  const clampedDetail = Math.max(0, Math.min(100, studioState.detailLevel));
  const overridesOrGroupsRefChanged =
    studioState.elementOverrides !== bs.lastElementOverridesRef ||
    studioState.groups !== bs.lastGroupsRef;
  let elementsStructureChanged =
    !switchedFromCache && isNewBuilding
      ? true
      : blueprint !== bs.lastBlueprintRef ||
        studioState.userAddedElements !== bs.lastUserAddedRef;
  let materialOverridesOnlyChanged = false;
  if (!elementsStructureChanged && overridesOrGroupsRefChanged) {
    if (
      didElementStructureChange(
        bs.lastElementOverridesRef,
        studioState.elementOverrides,
        bs.lastGroupsRef,
        studioState.groups,
      )
    ) {
      elementsStructureChanged = true;
    } else {
      materialOverridesOnlyChanged = true;
    }
  }
  const detailChanged = clampedDetail !== bs.lastDetailLevel;
  const materialsChanged =
    (!switchedFromCache && isNewBuilding) ||
    elementsStructureChanged ||
    materialOverridesOnlyChanged ||
    blueprint.palette !== bs.lastPaletteRef ||
    studioState.materialOverrides !== bs.lastMaterialOverridesRef;
  return {
    clampedDetail,
    elementsStructureChanged,
    materialOverridesOnlyChanged,
    detailChanged,
    materialsChanged,
  };
}

export function finalizeAsyncAssetBatch(params: {
  bs: CachedBuildingScene;
  dirtyIds: Set<string>;
  blueprint: BuildingBlueprint | null;
  studioState: StudioState | null;
  lightingRig: LightingRig;
  getShadowBounds: () => THREE.Box3;
  rebuildActiveIvyElements: () => void;
  rebuildLocalLights: () => void;
  collectVfxUpdaters: () => void;
  markHoverBoxesDirty: () => void;
  markShadowMapDirty: () => void;
  emitUsedMaterials: () => void;
  syncVfxPointLightPadding: () => void;
  refreshSelectionVisuals: () => void;
  markViewportFrameDirty: () => void;
  requestRender: (frames?: number) => void;
}): void {
  const { bs, dirtyIds, blueprint, studioState, lightingRig } = params;
  bs.cachedBuildingBounds = null;
  bs.cachedRotationInvariantBounds = null;
  bs.cachedIvySurfaceSoup = null;
  applyBuildingHandPaintAO(bs.buildingRoot, false, dirtyIds);
  params.rebuildActiveIvyElements();
  params.rebuildLocalLights();
  params.collectVfxUpdaters();
  params.markHoverBoxesDirty();
  params.markShadowMapDirty();
  const shadowBounds = params.getShadowBounds();
  bs.materialLibrary.setBuildingHeight(
    Math.max(1.0, shadowBounds.max.y - shadowBounds.min.y),
  );
  if (blueprint && studioState) {
    const mergedLighting = resolveMergedLighting(blueprint, studioState.lighting);
    lightingRig.applyConfig(mergedLighting, shadowBounds);
  }
  params.emitUsedMaterials();
  params.syncVfxPointLightPadding();
  params.refreshSelectionVisuals();
  params.markViewportFrameDirty();
  params.requestRender(1);
}
