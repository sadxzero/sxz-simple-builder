import * as THREE from 'three';
import {
  DEFAULT_DEFORM,
  DEFAULT_LIGHTING,
  MATERIAL_SLOT_NAMES,
  type BuildingBlueprint,
  type CameraPreset,
  type CustomMaterialOverride,
  type DeformConfig,
  type ElementGroup,
  type LightingConfig,
  type MaterialSlotName,
  type StudioState,
  type Vec3,
} from '../../types/blueprint';
import type { ViewfinderFrameRect } from '../AlphaExporter';
import { isCategoryGroupId } from '../groupTransform';
import type { EffectiveElement } from '../stateMerge';
import {
  composeElementBuildingMatrix,
  expandBoxWithBuildingDeform,
  hasMaterialColorOverrideOrDisabled,
  isMeshGpuBuildingDeformed,
  normalizeDeformConfig,
  resolveEffectiveExclusionBoxes,
  transformExclusionBoxesToLocalSpace,
  type DeformBounds,
  type ExclusionBox2D,
} from '../geometry';

const VALID_MATERIAL_SLOT_SET = new Set<string>(MATERIAL_SLOT_NAMES);
const MATERIAL_SLOT_ORDER = new Map<string, number>(
  MATERIAL_SLOT_NAMES.map((s, idx) => [s, idx]),
);

export const MAX_VFX_POINT_LIGHTS = 5;

export function countVisibleVfxPointLights(
  buildingRoot: THREE.Object3D,
  localLightsGroup: THREE.Object3D,
): number {
  let vfxCount = 0;
  const walk = (node: THREE.Object3D): void => {
    if (!node.visible || node === localLightsGroup || node.userData?.isLocalLights) {
      return;
    }
    if (node instanceof THREE.PointLight) {
      vfxCount++;
    }
    for (let i = 0; i < node.children.length; i++) {
      walk(node.children[i]);
    }
  };
  walk(buildingRoot);
  return vfxCount;
}

export function syncVfxPointLightPaddingPool(
  buildingRoot: THREE.Object3D,
  localLightsGroup: THREE.Object3D,
  vfxPaddingLights: readonly THREE.PointLight[],
): number {
  const vfxCount = countVisibleVfxPointLights(buildingRoot, localLightsGroup);
  const needed = Math.max(0, vfxPaddingLights.length - vfxCount);
  for (let i = 0; i < vfxPaddingLights.length; i++) {
    vfxPaddingLights[i].visible = i < needed;
  }
  return vfxCount;
}

export type { ViewfinderFrameRect };

export function computeBakedVertexColorOverrideSig(
  el: Pick<EffectiveElement, 'type' | 'materialSlot' | 'customMaterial'> & {
    params?: unknown;
  },
  slotOverrides: Record<string, CustomMaterialOverride | undefined>,
): string {
  const isBakedVertexColorType =
    el.type === 'tapered_curve' ||
    el.type === 'floating_rock_island' ||
    el.type === 'stylized_tree' ||
    el.type === 'stylized_bush' ||
    el.type === 'organic_timber' ||
    el.type === 'layered_rock' ||
    el.type === 'arch_detail' ||
    el.type === 'foliage_scatter' ||
    el.type === 'ivy_scatter';
  if (!isBakedVertexColorType) return '';
  if (el.type === 'foliage_scatter' || el.type === 'ivy_scatter') {
    const grassOvr =
      hasMaterialColorOverrideOrDisabled(el.customMaterial) ||
      hasMaterialColorOverrideOrDisabled(slotOverrides.grass)
        ? '1'
        : '0';
    const foliageOvr =
      hasMaterialColorOverrideOrDisabled(el.customMaterial) ||
      hasMaterialColorOverrideOrDisabled(slotOverrides.foliage)
        ? '1'
        : '0';
    const accentOvr = hasMaterialColorOverrideOrDisabled(slotOverrides.accent) ? '1' : '0';
    return `${grassOvr}${foliageOvr}${accentOvr}`;
  }
  const slotKey =
    el.materialSlot ??
    (el.type === 'tapered_curve'
      ? 'trim'
      : el.type === 'floating_rock_island' || el.type === 'layered_rock'
        ? 'stone'
        : el.type === 'organic_timber'
          ? 'wood'
          : el.type === 'stylized_bush'
            ? 'grass'
            : el.type === 'arch_detail'
              ? ((el.params as { variant?: string })?.variant === 'ivy_vine'
                  ? 'foliage'
                  : 'stone')
              : 'foliage');
  const primaryOvr =
    hasMaterialColorOverrideOrDisabled(el.customMaterial) ||
    hasMaterialColorOverrideOrDisabled(slotOverrides[slotKey])
      ? '1'
      : '0';
  if (el.type === 'layered_rock') {
    const grassOvr = hasMaterialColorOverrideOrDisabled(slotOverrides.grass) ? '1' : '0';
    return `${primaryOvr}${grassOvr}`;
  }
  return primaryOvr;
}

export type TransformMode = 'select' | 'translate' | 'rotate' | 'scale';

export interface SceneManagerCallbacks {
  onSelectElement?: (
    elementId: string | null,
    modifiers?: { ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean },
  ) => void;
  onHoverElement?: (elementId: string | null) => void;
  onTransformCommit?: (
    elementId: string,
    delta: { positionDelta?: Vec3; rotationDelta?: Vec3; scaleMult?: Vec3 },
  ) => void;
  onGroupTransformCommit?: (
    groupId: string,
    delta: { positionDelta?: Vec3; rotationDelta?: Vec3; scaleMult?: Vec3 },
  ) => void;
  onSunDrag?: (azimuthDeg: number, elevationDeg: number) => void;
  onCameraChange?: (state: {
    locked: boolean;
    preset?: CameraPreset;
    target: Vec3;
    zoom: number;
    position?: Vec3;
  }) => void;
  onPBRPreviewsGenerated?: (
    targetKey: string,
    previews: { normal: string; roughness: string; ao: string; height: string },
  ) => void;
  onUsedMaterialsChange?: (
    slots: MaterialSlotName[],
    counts: Record<string, number>,
  ) => void;
  onViewportFrameChange?: () => void;
  onWebGLContextLost?: () => void;
  onWebGLContextRestored?: () => void;
}

export interface SubDetailNode {
  obj: THREE.Object3D;
  minDetail: number;
}

export function collectSubDetailNodes(group: THREE.Group): SubDetailNode[] {
  const nodes: SubDetailNode[] = [];
  group.traverse((child) => {
    const md = child.userData?.subMinDetail;
    if (typeof md === 'number') {
      nodes.push({ obj: child, minDetail: md });
    }
  });
  return nodes;
}

export function syncSubDetailVisibility(group: THREE.Group, detailLevel: number): boolean {
  const nodes = group.userData?.subDetailNodes as SubDetailNode[] | undefined;
  if (!nodes || nodes.length === 0) return false;
  let changed = false;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const nextVis = detailLevel >= n.minDetail;
    if (n.obj.visible !== nextVis) {
      n.obj.visible = nextVis;
      changed = true;
    }
  }
  return changed;
}

export function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function createCheckerboardBackgroundTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#dde1e8';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#c5cbd6';
    ctx.fillRect(0, 0, size / 2, size / 2);
    ctx.fillRect(size / 2, size / 2, size / 2, size / 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(20, 20);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function isObjectEffectivelyVisible(obj: THREE.Object3D | null): boolean {
  let curr: THREE.Object3D | null = obj;
  while (curr) {
    if (!curr.visible) return false;
    curr = curr.parent;
  }
  return true;
}

export function resolveElementIdFromObject(obj: THREE.Object3D | null): string | null {
  if (!isObjectEffectivelyVisible(obj)) return null;
  let curr: THREE.Object3D | null = obj;
  while (curr) {
    if (
      typeof curr.userData?.elementId === 'string' &&
      curr.userData.elementId.length > 0
    ) {
      return curr.userData.elementId;
    }
    curr = curr.parent;
  }
  return null;
}

export interface ElementHoverBoundsEntry {
  elementId: string;
  box: THREE.Box3;
  object: THREE.Object3D;
}

const SCRATCH_BOX_HIT = new THREE.Vector3();

/**
 * Two-phase hover picking: tests the ray against cached per-element world AABBs first,
 * sorts hit boxes front-to-back, and runs triangle `intersectObject` only on the closest
 * candidates with early exit once a nearer triangle hit is confirmed.
 */
export function pickHoveredElementTwoPhase(
  raycaster: THREE.Raycaster,
  entries: readonly ElementHoverBoundsEntry[],
  resolveId: (obj: THREE.Object3D | null) => string | null = resolveElementIdFromObject,
): string | null {
  const candidates: Array<{ entry: ElementHoverBoundsEntry; distSq: number }> = [];
  const ray = raycaster.ray;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry.object.visible || entry.box.isEmpty()) continue;
    if (ray.intersectBox(entry.box, SCRATCH_BOX_HIT)) {
      const distSq = ray.origin.distanceToSquared(SCRATCH_BOX_HIT);
      candidates.push({ entry, distSq });
    }
  }

  if (candidates.length === 0) return null;
  if (candidates.length > 1) {
    candidates.sort((a, b) => a.distSq - b.distSq);
  }

  let closestDist = Infinity;
  let closestId: string | null = null;

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    if (closestId !== null && cand.distSq > closestDist * closestDist) {
      break;
    }
    const hits = raycaster.intersectObject(cand.entry.object, true);
    for (let h = 0; h < hits.length; h++) {
      const hit = hits[h];
      if (hit.distance >= closestDist) break;
      const resolved = resolveId(hit.object);
      if (resolved) {
        closestDist = hit.distance;
        closestId = resolved;
        break;
      }
    }
  }

  return closestId;
}

function shallowEqualRecordValues(
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    const k = ka[i];
    const va = a[k];
    const vb = b[k];
    if (va === vb) continue;
    if (JSON.stringify(va) !== JSON.stringify(vb)) return false;
  }
  return true;
}

function vecEqualOpt(a?: Vec3, b?: Vec3): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Returns `true` only when element overrides or groups changed structurally
 * (transforms, visibility, membership, hierarchy, paramsPatch, deform, etc.).
 * Pure `customMaterial` additions, edits, or removals return `false` so SceneManager
 * can update or swap materials in-place without rebuilding geometry or recomputing AO.
 */
export function didElementStructureChange(
  prevOverrides: StudioState['elementOverrides'] | null | undefined,
  nextOverrides: StudioState['elementOverrides'] | null | undefined,
  prevGroups: StudioState['groups'] | null | undefined,
  nextGroups: StudioState['groups'] | null | undefined,
): boolean {
  if (prevOverrides === nextOverrides && prevGroups === nextGroups) {
    return false;
  }

  if (prevOverrides !== nextOverrides) {
    const pOv = prevOverrides ?? {};
    const nOv = nextOverrides ?? {};
    const allIds = new Set([...Object.keys(pOv), ...Object.keys(nOv)]);
    for (const id of allIds) {
      const a = pOv[id];
      const b = nOv[id];
      if (a === b) continue;
      if (
        Boolean(a?.deleted) !== Boolean(b?.deleted) ||
        Boolean(a?.hidden) !== Boolean(b?.hidden) ||
        a?.name !== b?.name ||
        a?.category !== b?.category ||
        a?.materialSlot !== b?.materialSlot ||
        a?.minDetail !== b?.minDetail ||
        a?.maxDetail !== b?.maxDetail ||
        !vecEqualOpt(a?.positionDelta, b?.positionDelta) ||
        !vecEqualOpt(a?.rotationDelta, b?.rotationDelta) ||
        !vecEqualOpt(a?.scaleMult, b?.scaleMult) ||
        !shallowEqualRecordValues(
          a?.paramsPatch as Record<string, unknown> | undefined,
          b?.paramsPatch as Record<string, unknown> | undefined,
        ) ||
        !shallowEqualRecordValues(
          a?.deform as Record<string, unknown> | undefined,
          b?.deform as Record<string, unknown> | undefined,
        )
      ) {
        return true;
      }
    }
  }

  if (prevGroups !== nextGroups) {
    const pGrp = prevGroups ?? {};
    const nGrp = nextGroups ?? {};
    const allGids = new Set([...Object.keys(pGrp), ...Object.keys(nGrp)]);
    for (const gid of allGids) {
      const a = pGrp[gid];
      const b = nGrp[gid];
      if (a === b) continue;
      if (!a || !b) {
        const only = a ?? b!;
        // Sparse auto-category groups may appear/disappear solely to hold customMaterial
        if (
          isCategoryGroupId(gid) &&
          !only.hidden &&
          !only.positionDelta &&
          !only.rotationDelta &&
          !only.scaleMult
        ) {
          continue;
        }
        return true;
      }
      if (
        a.name !== b.name ||
        a.parentGroupId !== b.parentGroupId ||
        a.source !== b.source ||
        a.categoryKey !== b.categoryKey ||
        Boolean(a.hidden) !== Boolean(b.hidden) ||
        !vecEqualOpt(a.pivot, b.pivot) ||
        !vecEqualOpt(a.positionDelta, b.positionDelta) ||
        !vecEqualOpt(a.rotationDelta, b.rotationDelta) ||
        !vecEqualOpt(a.scaleMult, b.scaleMult) ||
        !stringArraysEqual(a.memberIds, b.memberIds)
      ) {
        return true;
      }
    }
  }

  return false;
}

export function lightingConfigsEqual(a: LightingConfig | null, b: LightingConfig): boolean {
  if (!a) return false;
  return (
    a.sunColor === b.sunColor &&
    a.sunIntensity === b.sunIntensity &&
    a.sunAzimuth === b.sunAzimuth &&
    a.sunElevation === b.sunElevation &&
    a.shadowSoftness === b.shadowSoftness &&
    a.shadowOpacity === b.shadowOpacity &&
    a.shadowTint === b.shadowTint &&
    a.hemiSkyColor === b.hemiSkyColor &&
    a.hemiGroundColor === b.hemiGroundColor &&
    a.hemiIntensity === b.hemiIntensity &&
    a.fillColor === b.fillColor &&
    a.fillIntensity === b.fillIntensity &&
    a.aoEnabled === b.aoEnabled &&
    a.aoIntensity === b.aoIntensity &&
    a.aoRadius === b.aoRadius &&
    a.aoDistanceFalloff === b.aoDistanceFalloff &&
    a.aoTint === b.aoTint &&
    a.exposure === b.exposure &&
    a.handPaintStrength === b.handPaintStrength &&
    a.handPaintStyle === b.handPaintStyle &&
    a.envIntensity === b.envIntensity &&
    a.painterlyLighting === b.painterlyLighting &&
    a.painterlyBands === b.painterlyBands &&
    a.painterlyShadowColor === b.painterlyShadowColor &&
    a.kuwaharaStrength === b.kuwaharaStrength &&
    a.kuwaharaRadius === b.kuwaharaRadius &&
    a.brushEdgeBreakup === b.brushEdgeBreakup &&
    a.backlightHalo === b.backlightHalo &&
    a.oilRampStrength === b.oilRampStrength &&
    a.oilRampBounceColor === b.oilRampBounceColor &&
    a.inkOutlineStrength === b.inkOutlineStrength &&
    a.inkOutlineColor === b.inkOutlineColor &&
    a.localLightIntensity === b.localLightIntensity &&
    a.atmosphereStrength === b.atmosphereStrength &&
    a.atmosphereColor === b.atmosphereColor &&
    a.ssgiBounceStrength === b.ssgiBounceStrength &&
    a.terminatorSharpness === b.terminatorSharpness &&
    a.terminatorShift === b.terminatorShift &&
    a.terminatorWarmth === b.terminatorWarmth &&
    a.terminatorColor === b.terminatorColor &&
    a.rimIntensity === b.rimIntensity &&
    a.bloomEnabled === b.bloomEnabled &&
    a.bloomStrength === b.bloomStrength &&
    a.bloomThreshold === b.bloomThreshold &&
    a.bloomRadius === b.bloomRadius
  );
}

export function deformConfigsEqual(a: DeformConfig | null, b: DeformConfig): boolean {
  if (!a) return false;
  return (
    Math.abs(a.taper - b.taper) < 1e-4 &&
    Math.abs(a.flare - b.flare) < 1e-4 &&
    Math.abs(a.bulge - b.bulge) < 1e-4 &&
    Math.abs(a.bendX - b.bendX) < 1e-4 &&
    Math.abs(a.bendZ - b.bendZ) < 1e-4 &&
    Math.abs(a.leanX - b.leanX) < 1e-4 &&
    Math.abs(a.leanZ - b.leanZ) < 1e-4 &&
    Math.abs(a.sag - b.sag) < 1e-4 &&
    Math.abs(a.twist - b.twist) < 1e-4 &&
    Math.abs(a.jitter - b.jitter) < 1e-4 &&
    Math.abs(a.yStart - b.yStart) < 1e-4 &&
    a.seed === b.seed
  );
}

export function resolveMergedDeform(
  blueprint: BuildingBlueprint,
  studioDeform?: Partial<DeformConfig>,
): DeformConfig {
  return {
    ...DEFAULT_DEFORM,
    ...(blueprint.defaultDeform ?? {}),
    ...(studioDeform ?? {}),
  };
}

export function resolveMergedPalette(
  blueprintPalette: Record<string, string>,
  materialOverrides: Record<string, CustomMaterialOverride>,
): Record<string, string> {
  const palette: Record<string, string> = { ...blueprintPalette };
  for (const [slot, matOverride] of Object.entries(materialOverrides)) {
    const color =
      matOverride?.colorLayer?.enabled === false
        ? undefined
        : (matOverride?.colorLayer?.color ?? matOverride?.color);
    if (color) {
      palette[slot] = color;
    }
  }
  return palette;
}

export function resolveMergedLighting(
  blueprint: BuildingBlueprint,
  studioLighting: LightingConfig,
): LightingConfig {
  return {
    ...DEFAULT_LIGHTING,
    ...(blueprint.defaultLighting ?? {}),
    ...studioLighting,
  };
}

export type AoDisplayMode = 'Combined' | 'AO' | 'No AO';

/**
 * Resolves the N8AOPass display mode cleanly, automatically bypassing grayscale
 * AO debug visualization during transparent PNG exports so difference matting stays intact.
 */
export function resolveAoDisplayMode(
  aoEnabled: boolean,
  aoDebugMode: boolean,
  forAlphaExport: boolean = false,
): AoDisplayMode {
  if (!aoEnabled) return 'No AO';
  if (aoDebugMode && !forAlphaExport) return 'AO';
  return 'Combined';
}

export type ViewportClickAction =
  | { kind: 'clear' }
  | { kind: 'noop' }
  | { kind: 'toggle_element'; elementId: string }
  | { kind: 'select_group'; groupId: string }
  | { kind: 'select_element'; elementId: string };

/**
 * Resolves a viewport click into hierarchical group-first selection (outermost category ->
 * custom subgroup -> individual element), Alt+Click immediate member drill-down,
 * sibling element editing when already drilled down, Ctrl+Click multi-selection toggle, or clear.
 */
export function resolveViewportClickAction(params: {
  hitId: string | null;
  hitGroupId?: string | null;
  hitGroupChain?: readonly string[];
  currentGroupId: string | null;
  currentSelectedIds: readonly string[];
  currentMemberGroupId?: string | null;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey: boolean;
}): ViewportClickAction {
  const {
    hitId,
    hitGroupId = null,
    hitGroupChain,
    currentGroupId,
    currentSelectedIds,
    currentMemberGroupId = null,
    ctrlKey = false,
    altKey,
  } = params;
  if (!hitId) {
    return ctrlKey ? { kind: 'noop' } : { kind: 'clear' };
  }
  if (ctrlKey) {
    return { kind: 'toggle_element', elementId: hitId };
  }
  const chain =
    hitGroupChain && hitGroupChain.length > 0
      ? hitGroupChain
      : hitGroupId
        ? [hitGroupId]
        : [];
  if (chain.length === 0 || altKey) {
    return { kind: 'select_element', elementId: hitId };
  }
  // If user already drilled down to an individual element inside the same immediate group,
  // clicking a sibling stays at element level instead of bouncing back up to the group.
  if (
    !currentGroupId &&
    currentSelectedIds.length === 1 &&
    currentMemberGroupId &&
    currentMemberGroupId === chain[chain.length - 1]
  ) {
    return { kind: 'select_element', elementId: hitId };
  }
  const curIdx = currentGroupId ? chain.indexOf(currentGroupId) : -1;
  if (curIdx === -1) {
    return { kind: 'select_group', groupId: chain[0] };
  }
  if (curIdx < chain.length - 1) {
    return { kind: 'select_group', groupId: chain[curIdx + 1] };
  }
  return { kind: 'select_element', elementId: hitId };
}

export function getMeshLocalBoundingBox(obj: THREE.Mesh): THREE.Box3 | null {
  if (obj instanceof THREE.InstancedMesh) {
    if (obj.count === 0) return null;
    if (!obj.boundingBox) obj.computeBoundingBox();
    return obj.boundingBox && !obj.boundingBox.isEmpty() ? obj.boundingBox : null;
  }
  if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
  return obj.geometry.boundingBox && !obj.geometry.boundingBox.isEmpty()
    ? obj.geometry.boundingBox
    : null;
}

export function computeGroundExclusionBoxes(
  buildingRoot: THREE.Group,
  activeElementGroups: Map<string, { cacheKey: string; group: THREE.Group }>,
): { boxes: ExclusionBox2D[]; sig: string } {
  buildingRoot.updateWorldMatrix(true, true);
  const invRoot = new THREE.Matrix4().copy(buildingRoot.matrixWorld).invert();
  const localMat = new THREE.Matrix4();
  const meshBox = new THREE.Box3();

  const sortedIds = Array.from(activeElementGroups.keys()).sort();
  const boxes: ExclusionBox2D[] = [];
  const sigParts: string[] = [];

  for (let i = 0; i < sortedIds.length; i++) {
    const elId = sortedIds[i];
    const active = activeElementGroups.get(elId);
    if (!active) continue;
    const group = active.group;
    if (!group.visible) continue;
    if (
      group.userData?.elementType === 'foliage_scatter' ||
      group.userData?.elementType === 'ivy_scatter' ||
      group.userData?.isVfx
    ) {
      continue;
    }

    const elBox = new THREE.Box3();
    group.traverseVisible((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry || obj.userData?.isVfx) return;
      const localBb = getMeshLocalBoundingBox(obj);
      if (!localBb) return;
      localMat.multiplyMatrices(invRoot, obj.matrixWorld);
      meshBox.copy(localBb).applyMatrix4(localMat);
      elBox.union(meshBox);
    });

    if (!elBox.isEmpty() && elBox.min.y < 0.85 && elBox.max.y > -0.5) {
      const b: ExclusionBox2D = {
        minX: elBox.min.x,
        maxX: elBox.max.x,
        minZ: elBox.min.z,
        maxZ: elBox.max.z,
      };
      boxes.push(b);
      sigParts.push(
        `${Math.round(b.minX * 100)},${Math.round(b.maxX * 100)},${Math.round(b.minZ * 100)},${Math.round(b.maxZ * 100)}`,
      );
    }
  }

  return { boxes, sig: sigParts.join(';') };
}

export function computeBuildingBoundsMesh(params: {
  buildingRoot: THREE.Group;
  footprint?: { width: number; depth: number };
  buildingDeformActive: boolean;
  buildingDeformBounds: DeformBounds | null;
  appliedBuildingDeform: DeformConfig | null;
}): THREE.Box3 {
  const {
    buildingRoot,
    footprint,
    buildingDeformActive,
    buildingDeformBounds,
    appliedBuildingDeform,
  } = params;

  buildingRoot.updateWorldMatrix(true, true);
  const box = new THREE.Box3();
  const meshBox = new THREE.Box3();
  let hasVisibleMesh = false;
  const useGpuDeform =
    buildingDeformActive &&
    Boolean(buildingDeformBounds) &&
    Boolean(appliedBuildingDeform);
  const invRoot = useGpuDeform
    ? new THREE.Matrix4().copy(buildingRoot.matrixWorld).invert()
    : null;
  const toSpace = useGpuDeform ? new THREE.Matrix4() : null;
  const deformCfg =
    useGpuDeform && appliedBuildingDeform
      ? normalizeDeformConfig(appliedBuildingDeform, DEFAULT_DEFORM.yStart)
      : null;

  buildingRoot.traverseVisible((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const localBb = getMeshLocalBoundingBox(obj);
    if (!localBb) return;
    if (
      useGpuDeform &&
      !(obj instanceof THREE.InstancedMesh) &&
      !obj.userData?.isVfx &&
      isMeshGpuBuildingDeformed(obj) &&
      invRoot &&
      toSpace &&
      deformCfg &&
      buildingDeformBounds
    ) {
      toSpace.multiplyMatrices(invRoot, obj.matrixWorld);
      expandBoxWithBuildingDeform(
        localBb,
        toSpace,
        buildingRoot.matrixWorld,
        buildingDeformBounds,
        deformCfg,
        box,
      );
    } else {
      meshBox.copy(localBb).applyMatrix4(obj.matrixWorld);
      box.union(meshBox);
    }
    hasVisibleMesh = true;
  });

  if (!hasVisibleMesh || box.isEmpty()) {
    const w = footprint?.width ?? 4;
    const d = footprint?.depth ?? 4;
    box.set(
      new THREE.Vector3(-w / 2, 0, -d / 2),
      new THREE.Vector3(w / 2, 3, d / 2),
    );
  }

  return box;
}

export function computeShadowBoundsFromBox(exact: THREE.Box3): THREE.Box3 {
  const maxAbsX = Math.max(Math.abs(exact.min.x), Math.abs(exact.max.x));
  const maxAbsZ = Math.max(Math.abs(exact.min.z), Math.abs(exact.max.z));
  const radialXZ = Math.hypot(maxAbsX, maxAbsZ);
  return new THREE.Box3(
    new THREE.Vector3(-radialXZ, exact.min.y, -radialXZ),
    new THREE.Vector3(radialXZ, exact.max.y, radialXZ),
  );
}

export function collectUsedMaterialSlots(
  activeElementGroups: Map<string, { cacheKey: string; group: THREE.Group }>,
): { slots: MaterialSlotName[]; counts: Record<string, number>; sig: string } {
  const slotCounts = new Map<MaterialSlotName, number>();
  for (const active of activeElementGroups.values()) {
    if (!active.group.visible) continue;
    const elSlots = new Set<MaterialSlotName>();
    active.group.traverseVisible((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (let i = 0; i < mats.length; i++) {
        const slot = mats[i]?.userData?.materialSlot;
        if (typeof slot === 'string' && VALID_MATERIAL_SLOT_SET.has(slot)) {
          elSlots.add(slot as MaterialSlotName);
        }
      }
    });
    for (const s of elSlots) {
      slotCounts.set(s, (slotCounts.get(s) ?? 0) + 1);
    }
  }

  const slots = Array.from(slotCounts.keys()).sort(
    (a, b) => (MATERIAL_SLOT_ORDER.get(a) ?? 99) - (MATERIAL_SLOT_ORDER.get(b) ?? 99),
  );
  const counts: Record<string, number> = {};
  let sig = '';
  for (const s of slots) {
    const c = slotCounts.get(s) ?? 0;
    counts[s] = c;
    sig += `${s}:${c},`;
  }
  return { slots, counts, sig };
}

export function getScatterLocalExclusionBoxesHelper(params: {
  el: EffectiveElement;
  footprint?: { width: number; depth: number };
  lastGroundExclusionBoxes: ExclusionBox2D[];
  lastEffectiveGroups: Record<string, ElementGroup>;
}): ExclusionBox2D[] {
  const { el, footprint, lastGroundExclusionBoxes, lastEffectiveGroups } = params;
  const rawParams = (el.params ?? {}) as {
    footprintWidth?: number;
    footprintDepth?: number;
    groundY?: number;
  };
  const rootBoxes = resolveEffectiveExclusionBoxes(
    rawParams,
    footprint,
    lastGroundExclusionBoxes,
  );
  const elMat = composeElementBuildingMatrix(el, lastEffectiveGroups);
  return transformExclusionBoxesToLocalSpace(
    rootBoxes,
    elMat,
    typeof rawParams.groundY === 'number' && Number.isFinite(rawParams.groundY)
      ? rawParams.groundY
      : 0,
  );
}

export function computeElementParamsSigHelper(params: {
  el: EffectiveElement;
  paramsJsonCache: WeakMap<object, string>;
  lastMergedSlotOverrides: Record<string, CustomMaterialOverride>;
  lastEffectiveGroups: Record<string, ElementGroup>;
  footprint?: { width: number; depth: number };
  lastGroundExclusionSig: string;
  ivySurfaceVersion: number;
}): string {
  const {
    el,
    paramsJsonCache,
    lastMergedSlotOverrides,
    lastEffectiveGroups,
    footprint,
    lastGroundExclusionSig,
    ivySurfaceVersion,
  } = params;
  let paramsJson = paramsJsonCache.get(el.params as object);
  if (paramsJson === undefined) {
    paramsJson = JSON.stringify(el.params);
    paramsJsonCache.set(el.params as object, paramsJson);
  }
  const deformSig = el.effectiveDeform ? JSON.stringify(el.effectiveDeform) : '';
  const bakedColorOvr = computeBakedVertexColorOverrideSig(
    el,
    lastMergedSlotOverrides,
  );
  let scatterSuffix = '';
  if (el.type === 'foliage_scatter') {
    const elMat = composeElementBuildingMatrix(el, lastEffectiveGroups);
    const me = elMat.elements;
    const matSig = `${Math.round(me[0] * 1000)},${Math.round(me[2] * 1000)},${Math.round(me[5] * 1000)},${Math.round(me[8] * 1000)},${Math.round(me[10] * 1000)},${Math.round(me[12] * 1000)},${Math.round(me[13] * 1000)},${Math.round(me[14] * 1000)}`;
    scatterSuffix = `|fp:${footprint?.width ?? 4}x${footprint?.depth ?? 4}|ex:${lastGroundExclusionSig}|xf:${matSig}`;
  } else if (el.type === 'ivy_scatter') {
    const elMat = composeElementBuildingMatrix(el, lastEffectiveGroups);
    const me = elMat.elements;
    const matSig = `${Math.round(me[0] * 1000)},${Math.round(me[5] * 1000)},${Math.round(me[10] * 1000)},${Math.round(me[12] * 1000)},${Math.round(me[13] * 1000)},${Math.round(me[14] * 1000)}`;
    scatterSuffix = `|ivySurf:${ivySurfaceVersion}|xf:${matSig}`;
  }
  return `${el.type}|${el.materialSlot ?? ''}|${el.colorOverride ?? ''}|${bakedColorOvr}|${deformSig}|${paramsJson}${scatterSuffix}`;
}
