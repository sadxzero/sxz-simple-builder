import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { N8AOPass } from 'n8ao';
import {
  DEFAULT_DEFORM,
  DEFAULT_LIGHTING,
  DEFAULT_PALETTE,
  MATERIAL_SLOT_NAMES,
  type BackdropMode,
  type BlueprintElement,
  type BuildingBlueprint,
  type CameraPreset,
  type CaptureView,
  type CustomMaterialOverride,
  type DeformConfig,
  type ElementGroup,
  type ExportOptions,
  type ExportResolution,
  type LightingConfig,
  type MaterialSlotName,
  type StudioState,
  type Vec3,
} from '../types/blueprint';

const VALID_MATERIAL_SLOT_SET = new Set<string>(MATERIAL_SLOT_NAMES);
const MATERIAL_SLOT_ORDER = new Map<string, number>(
  MATERIAL_SLOT_NAMES.map((s, idx) => [s, idx]),
);
import { CameraRig, createReferenceGrid, updateReferenceGridCenter } from './CameraRig';
import {
  getDistinctDetailBucketSamples,
  getElementDetailBucket,
  isElementVisibleAtDetail,
} from './DetailResolver';
import { LightingRig, computeSunPosition, vectorToSunAngles } from './LightingRig';
import { LocalLightsRig } from './LocalLightsRig';
import { PainterlyPostPass } from './PainterlyPostPass';
import { SelectiveBloomPass } from './SelectiveBloomPass';
import { StylizedIllustrationPass } from './StylizedIllustrationPass';
import {
  StylizedMaterialLibrary,
  clearSharedPbrCache,
  createSharedTexturePool,
  disposeSharedTexturePool,
  getPlaceholderPBRMaps,
  type SharedTexturePool,
} from './StylizedMaterials';
import {
  clearPBRImageCache,
  type GeneratedPBRPreviewUrls,
} from './TexturePBRGenerator';
import {
  mergeBlueprintWithStudioState,
  resolveMergedMaterialOverrides,
  type EffectiveElement,
} from './stateMerge';
import {
  getGroupAncestorChain,
  isCategoryGroupId,
  mergeGroupChainMaterials,
  resolveEffectiveGroups,
} from './groupTransform';
import {
  captureSquareAlphaPNG,
  computeExportFrameRect,
  validateExportResolution,
  type ViewfinderFrameRect,
} from './AlphaExporter';
import {
  buildFourAngleMetadata,
  buildOrthoViewsMetadata,
  buildSpritesheetMetadata,
  exportObject3DToGlb,
  packGridAtlas,
} from './SceneExporter';
import { applyBuildingHandPaintAO } from './HandPaintAO';
import {
  BUILDING_DEFORM_GLSL_HELPERS,
  applyBuildingDeform,
  buildElementObject,
  clearParsedGltfCache,
  composeElementBuildingMatrix,
  computeBuildingDeformBoundsFast,
  disposeObject3D,
  ensureBuildingDeformSubdivision,
  expandBoxWithBuildingDeform,
  extractIvySurfaceSoup,
  hasMaterialColorOverrideOrDisabled,
  invertDeformPoint,
  isDeformActive,
  isMeshGpuBuildingDeformed,
  normalizeDeformConfig,
  resolveEffectiveExclusionBoxes,
  transformExclusionBoxesToLocalSpace,
  type DeformBounds,
  type ExclusionBox2D,
  type IvySurfaceTriangleSoup,
  type PrimaryMaterialBinding,
} from './geometry';
import { getSharedLeafDabAlphaMap } from './geometry/foliage';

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

interface CacheMeta {
  elementId: string;
  paramsSig: string;
}

interface PrewarmTask {
  element: EffectiveElement;
  paramsSig: string;
  cacheKey: string;
  buildDetail: number;
}

const MAX_CACHED_BUILDINGS = 12;

interface CachedBuildingEntry {
  slug: string;
  buildingRoot: THREE.Group;
  materialLibrary: StylizedMaterialLibrary;
  activeElementGroups: Map<string, { cacheKey: string; group: THREE.Group }>;
  elementGroupCache: Map<string, THREE.Group>;
  elementCacheMeta: Map<string, CacheMeta>;
  groupContainers: Map<string, { root: THREE.Group; offset: THREE.Group; pivot: Vec3 }>;
  baseElementsById: Map<string, BlueprintElement>;
  lastBlueprintRef: BuildingBlueprint | null;
  lastElementOverridesRef: StudioState['elementOverrides'] | null;
  lastGroupsRef: StudioState['groups'] | null;
  lastUserAddedRef: StudioState['userAddedElements'] | null;
  lastMaterialOverridesRef: StudioState['materialOverrides'] | null;
  lastPaletteRef: Record<string, string> | null;
  lastDetailLevel: number;
  lastSlotColorMask: string;
  lastMergedElements: EffectiveElement[];
  lastEffectiveGroups: Record<string, ElementGroup>;
  lastElementMatOverrides: Record<string, CustomMaterialOverride | undefined>;
  lastMergedSlotOverrides: Record<string, CustomMaterialOverride>;
  lastMergedPalette: Record<string, string>;
  lastAppliedBuildingDeform: DeformConfig | null;
  lastBuildingDeformBounds: DeformBounds | null;
  lastBuildingDeformActive: boolean;
  cachedBuildingBounds: THREE.Box3 | null;
  cachedRotationInvariantBounds: THREE.Box3 | null;
  lastGroundExclusionBoxes: ExclusionBox2D[];
  lastGroundExclusionSig: string;
  cachedIvySurfaceSoup: IvySurfaceTriangleSoup | null;
  ivySurfaceVersion: number;
  buildingRotationYDeg: number;
}

interface SubDetailNode {
  obj: THREE.Object3D;
  minDetail: number;
}

function collectSubDetailNodes(group: THREE.Group): SubDetailNode[] {
  const nodes: SubDetailNode[] = [];
  group.traverse((child) => {
    const md = child.userData?.subMinDetail;
    if (typeof md === 'number') {
      nodes.push({ obj: child, minDetail: md });
    }
  });
  return nodes;
}

function syncSubDetailVisibility(group: THREE.Group, detailLevel: number): boolean {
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

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function createCheckerboardBackgroundTexture(): THREE.CanvasTexture {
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

function isObjectEffectivelyVisible(obj: THREE.Object3D | null): boolean {
  let curr: THREE.Object3D | null = obj;
  while (curr) {
    if (!curr.visible) return false;
    curr = curr.parent;
  }
  return true;
}

function resolveElementIdFromObject(obj: THREE.Object3D | null): string | null {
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

function deformConfigsEqual(a: DeformConfig | null, b: DeformConfig): boolean {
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

function resolveMergedDeform(
  blueprint: BuildingBlueprint,
  studioDeform?: Partial<DeformConfig>,
): DeformConfig {
  return {
    ...DEFAULT_DEFORM,
    ...(blueprint.defaultDeform ?? {}),
    ...(studioDeform ?? {}),
  };
}

function resolveMergedPalette(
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

function resolveMergedLighting(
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

export class SceneManager {
  private readonly container: HTMLElement;
  private readonly callbacks: SceneManagerCallbacks;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly cameraRig: CameraRig;
  private readonly lightingRig: LightingRig;
  private readonly sharedTexturePool: SharedTexturePool = createSharedTexturePool();
  private materialLibrary: StylizedMaterialLibrary;
  private readonly availableTexturesBySlug = new Map<string, string[]>();
  private readonly composer: EffectComposer;
  private readonly n8aoPass: N8AOPass;
  private readonly painterlyPass: PainterlyPostPass;
  private readonly illustrationPass: StylizedIllustrationPass;
  private readonly bloomPass: SelectiveBloomPass;
  private readonly localLightsRig: LocalLightsRig;
  private readonly vfxPaddingLights: THREE.PointLight[] = [];
  private readonly outputPass: OutputPass;
  private readonly transformControls: TransformControls;
  private readonly transformHelper: THREE.Object3D;

  private buildingRoot: THREE.Group;
  private referenceGrid: THREE.Group;
  private selectionBox: THREE.BoxHelper | null = null;
  private extraSelectionBoxes: THREE.BoxHelper[] = [];
  private hoverBox: THREE.BoxHelper | null = null;
  private hoverOverlayGroup: THREE.Group | null = null;
  private readonly hoverOverlayMaterial: THREE.ShaderMaterial;
  private checkerboardBgTexture: THREE.CanvasTexture | null = null;

  private currentBlueprint: BuildingBlueprint | null = null;
  private currentStudioState: StudioState | null = null;
  private currentSlug: string | null = null;
  private lastFootprintKey: string = '';
  private lastUnlockedCameraSig: string = '';
  private lastAppliedLighting: LightingConfig | null = null;
  private lastAoDisplayMode: AoDisplayMode | null = null;
  private aoDebugMode: boolean = false;
  private lastAoTint: string = '';
  private buildingRotationYDeg: number = 0;

  // Fast-path reference memoization so material/rotation/lighting ticks skip merge & element reconciliation!
  private lastBlueprintRef: BuildingBlueprint | null = null;
  private lastElementOverridesRef: StudioState['elementOverrides'] | null = null;
  private lastGroupsRef: StudioState['groups'] | null = null;
  private lastUserAddedRef: StudioState['userAddedElements'] | null = null;
  private lastMaterialOverridesRef: StudioState['materialOverrides'] | null = null;
  private lastPaletteRef: Record<string, string> | null = null;
  private lastDetailLevel: number = NaN;
  private lastSlotColorMask: string = '';
  private lastMergedElements: EffectiveElement[] = [];
  private lastEffectiveGroups: Record<string, ElementGroup> = {};
  private lastElementMatOverrides: Record<string, CustomMaterialOverride | undefined> = {};
  private lastMergedSlotOverrides: Record<string, CustomMaterialOverride> = {};
  private lastMergedPalette: Record<string, string> = { ...DEFAULT_PALETTE };

  // Cached exact bounds & rotation-invariant shadow bounds (avoids per-degree mesh traversal!)
  private cachedBuildingBounds: THREE.Box3 | null = null;
  private cachedRotationInvariantBounds: THREE.Box3 | null = null;
  private readonly elementWorldBoxes = new Map<string, THREE.Box3>();
  private hoverBoxesDirty = true;
  private lastGroundExclusionBoxes: ExclusionBox2D[] = [];
  private lastGroundExclusionSig: string = '';
  private cachedIvySurfaceSoup: IvySurfaceTriangleSoup | null = null;
  private ivySurfaceVersion = 0;

  // Adaptive N8AO half-res timer & hover RAF coalescing
  private aoIdleTimerId: ReturnType<typeof setTimeout> | null = null;
  private hoverRafId: number | null = null;
  private pendingHoverClient: { x: number; y: number } | null = null;
  private isPointerDown = false;
  private isOrbiting = false;

  // Incremental reconciler & per-element geometry cache (`elId|paramsSig|detailBucket` -> Group)
  private elementGroupCache = new Map<string, THREE.Group>();
  private elementCacheMeta = new Map<string, CacheMeta>();
  private activeElementGroups = new Map<
    string,
    { cacheKey: string; group: THREE.Group }
  >();
  private groupContainers = new Map<
    string,
    { root: THREE.Group; offset: THREE.Group; pivot: Vec3 }
  >();
  private readonly paramsJsonCache = new WeakMap<object, string>();
  private baseElementsById = new Map<string, BlueprintElement>();
  private readonly buildingSceneCache = new Map<string, CachedBuildingEntry>();
  private vfxUpdaters: Array<(timeSec: number) => void> = [];
  private vfxStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  private vfxHiddenAtMs: number | null = null;
  private lastVfxTickMs: number | null = null;
  private vfxPaused = false;
  private vfxFrame = 0;
  private lastRenderedVfxFrame = -1;
  private contextLost = false;
  private lastAppliedBuildingDeform: DeformConfig | null = null;
  private lastBuildingDeformBounds: DeformBounds | null = null;
  private lastBuildingDeformActive = false;
  private deformAoTimerId: ReturnType<typeof setTimeout> | null = null;

  // Idle pre-warming queue for remaining adaptive detail buckets (eliminates cold drag spikes!)
  private prewarmQueue: PrewarmTask[] = [];
  private prewarmTimerId: ReturnType<typeof setTimeout> | null = null;
  private prewarmIdleId: number | null = null;
  private prewarmGeneration: number = 0;

  // Deterministic async GLB/asset readiness tracking + coalesced batch finalization
  private buildingLoadGeneration = 0;
  private pendingAsyncAssets = 0;
  private pendingAsyncLoadedElementIds = new Set<string>();
  private asyncAssetWaiters: Array<() => void> = [];

  private selectedElementId: string | null = null;
  private selectedElementIds: string[] = [];
  private selectedGroupId: string | null = null;
  private selectedGroupIds: string[] = [];
  private hoveredElementId: string | null = null;
  private hoveredMaterialSlot: MaterialSlotName | null = null;
  private lastEmittedUsedSlotsSig: string = '';
  private transformMode: TransformMode = 'select';
  private gridVisible: boolean = true;
  private sunGizmoVisible: boolean = false;
  private backdropMode: BackdropMode = 'white';

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNDC = new THREE.Vector2();
  private pointerDownPos: { x: number; y: number } | null = null;
  private isDraggingGizmo = false;
  private isDraggingSun = false;
  private forceTransformReconcile = false;

  // On-demand render scheduler (0% idle GPU usage, instant response on changes)
  private resizeObserver: ResizeObserver | null = null;
  private animationFrameId: number | null = null;
  private isRenderScheduled = false;
  private needsRender = true;
  private viewportFrameDirty = true;
  private dampingFramesRemaining = 0;
  private shaderPrewarmStarted = false;
  private shaderPrewarmTimerId: ReturnType<typeof setTimeout> | null = null;
  private shaderPrewarmIndex = 0;
  private shaderPrewarmGen = 0;
  private prewarmMaterialLibrary: StylizedMaterialLibrary | null = null;
  private disposed = false;

  constructor(container: HTMLElement, callbacks: SceneManagerCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    const width = Math.max(1, container.clientWidth || 800);
    const height = Math.max(1, container.clientHeight || 600);

    // 1. WebGL2 Renderer with AgX tone mapping & on-demand soft shadows
    // Disable default-framebuffer MSAA & preserveDrawingBuffer (EffectComposer renders to its own FBO;
    // AlphaExporter reads pixels synchronously right after composer.render()).
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    this.renderer.debug.checkShaderErrors =
      typeof window !== 'undefined' &&
      Boolean(
        (window as unknown as { __SXZ_CHECK_SHADERS__?: boolean })
          .__SXZ_CHECK_SHADERS__,
      );
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = DEFAULT_LIGHTING.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.container.appendChild(this.renderer.domElement);

    // 2. Scene, CameraRig (exact 25°/50° & Isometric 30°/30°), LightingRig & MaterialLibrary
    this.scene = new THREE.Scene();
    this.cameraRig = new CameraRig(this.renderer.domElement, {
      aspect: width / height,
      frustumHeight: 10,
    });
    this.cameraRig.controls.addEventListener('start', this.handleCameraControlStart);
    this.cameraRig.controls.addEventListener('change', this.handleCameraControlChange);
    this.cameraRig.controls.addEventListener('end', this.handleCameraControlEnd);

    this.lightingRig = new LightingRig(this.scene);
    this.lightingRig.initStudioEnvironment(this.renderer, this.scene);

    this.materialLibrary = this.createBuildingMaterialLibrary(null);

    // 3. Building root & default 6x4 reference grid
    this.buildingRoot = new THREE.Group();
    this.buildingRoot.name = 'building_root';
    this.scene.add(this.buildingRoot);

    this.localLightsRig = new LocalLightsRig();
    this.buildingRoot.add(this.localLightsRig.group);

    for (let i = 0; i < MAX_VFX_POINT_LIGHTS; i++) {
      const pad = new THREE.PointLight(0x000000, 0, 0.001, 2);
      pad.name = `vfx_padding_light_${i}`;
      pad.position.set(0, -10000, 0);
      pad.castShadow = false;
      pad.visible = true;
      pad.userData.isPaddingLight = true;
      this.vfxPaddingLights.push(pad);
      this.scene.add(pad);
    }
    this.syncVfxPointLightPadding();

    this.referenceGrid = createReferenceGrid(6, 4);
    this.lastFootprintKey = '6x4';
    this.scene.add(this.referenceGrid);

    // 4. Post-processing: EffectComposer + N8AOPass (ortho-calibrated) + OutputPass (AgX)
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.composer.setSize(width, height);

    this.n8aoPass = new N8AOPass(
      this.scene,
      this.cameraRig.camera,
      width,
      height,
    );
    this.n8aoPass.configuration.gammaCorrection = false;
    this.n8aoPass.configuration.halfRes = false;
    this.n8aoPass.configuration.aoRadius = DEFAULT_LIGHTING.aoRadius;
    this.n8aoPass.configuration.distanceFalloff = DEFAULT_LIGHTING.aoDistanceFalloff;
    this.n8aoPass.configuration.intensity = DEFAULT_LIGHTING.aoIntensity;
    this.n8aoPass.configuration.color = new THREE.Color(DEFAULT_LIGHTING.aoTint);
    this.lastAoTint = DEFAULT_LIGHTING.aoTint;
    this.lastAoDisplayMode = resolveAoDisplayMode(DEFAULT_LIGHTING.aoEnabled, false, false);
    this.n8aoPass.setDisplayMode(this.lastAoDisplayMode);
    this.n8aoPass.setQualityMode('Medium');
    this.composer.addPass(this.n8aoPass);

    const getBeautyDepth = () =>
      (
        this.n8aoPass as unknown as {
          beautyRenderTarget?: { depthTexture?: THREE.Texture | null };
        }
      ).beautyRenderTarget?.depthTexture ?? null;

    const pr = Math.min(window.devicePixelRatio || 1, 2);
    this.bloomPass = new SelectiveBloomPass(
      Math.max(1, Math.round(width * pr)),
      Math.max(1, Math.round(height * pr)),
      getBeautyDepth,
    );
    this.bloomPass.setParams(
      DEFAULT_LIGHTING.bloomEnabled,
      DEFAULT_LIGHTING.bloomStrength,
      DEFAULT_LIGHTING.bloomThreshold,
      DEFAULT_LIGHTING.bloomRadius,
      false,
    );
    this.composer.addPass(this.bloomPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    // Post-AgX perceptual LDR space: Anisotropic 8-sector Kuwahara runs AFTER AgX tone mapping
    // so sector variance stays bounded in [0, 1] without HDR highlight explosions!
    this.painterlyPass = new PainterlyPostPass(
      Math.max(1, Math.round(width * pr)),
      Math.max(1, Math.round(height * pr)),
      getBeautyDepth,
    );
    this.composer.addPass(this.painterlyPass);

    // Post-Kuwahara G-Buffer Illustration Pass: Broken Dry-Brush Ink Outlines, Sunlit Gouache
    // Ridge Catch, Screen-Space Contact Shadows, Colored SSGI Bounce, Depth Mist & Paper Tooth.
    this.illustrationPass = new StylizedIllustrationPass(
      Math.max(1, Math.round(width * pr)),
      Math.max(1, Math.round(height * pr)),
      this.scene,
      this.cameraRig.camera,
      getBeautyDepth,
      this.materialLibrary.getBuildingRotCSUniform(),
      this.materialLibrary.getBuildingDeformGlobals(),
    );
    this.composer.addPass(this.illustrationPass);

    // 5. TransformControls (Three r187 extends Controls; add getHelper() to scene)
    this.transformControls = new TransformControls(
      this.cameraRig.camera,
      this.renderer.domElement,
    );
    this.transformControls.setSpace('world');
    this.transformControls.addEventListener('change', this.handleTransformChange);
    this.transformControls.addEventListener(
      'dragging-changed',
      this.handleTransformDraggingChanged,
    );
    this.transformControls.addEventListener(
      'objectChange',
      this.handleTransformObjectChange,
    );

    this.transformHelper = this.transformControls.getHelper();
    this.transformHelper.userData.isHelper = true;
    this.transformHelper.visible = false;
    this.scene.add(this.transformHelper);

    // Lightweight dedicated Fresnel rim/tint overlay material for single-element hover
    // (shares target BufferGeometry with zero VRAM copy and never mutates shared slot materials!)
    this.hoverOverlayMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uRimColor: { value: new THREE.Color('#f59e0b') },
        uFillColor: { value: new THREE.Color('#fbbf24') },
        uOpacity: { value: 0.72 },
        uBuildingRotCS: this.materialLibrary.getBuildingRotCSUniform(),
        uDeformEnabled: this.materialLibrary.getBuildingDeformGlobals().enabled,
        uDeformBoundsMin: this.materialLibrary.getBuildingDeformGlobals().boundsMin,
        uDeformBoundsMax: this.materialLibrary.getBuildingDeformGlobals().boundsMax,
        uDeformParamsA: this.materialLibrary.getBuildingDeformGlobals().paramsA,
        uDeformParamsB: this.materialLibrary.getBuildingDeformGlobals().paramsB,
        uDeformParamsC: this.materialLibrary.getBuildingDeformGlobals().paramsC,
      },
      vertexShader: /* glsl */ `
        uniform vec2 uBuildingRotCS;
        ${BUILDING_DEFORM_GLSL_HELPERS}
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          vec4 localPos = vec4(position, 1.0);
          vec3 localNorm = normal;
          #ifdef USE_INSTANCING
            localPos = instanceMatrix * localPos;
            mat3 hovIm = mat3( instanceMatrix );
            localNorm /= max( vec3( dot( hovIm[ 0 ], hovIm[ 0 ] ), dot( hovIm[ 1 ], hovIm[ 1 ] ), dot( hovIm[ 2 ], hovIm[ 2 ] ) ), vec3( 1e-6 ) );
            localNorm = hovIm * localNorm;
            vec4 mvPos = modelViewMatrix * localPos;
            vNormalView = normalize(normalMatrix * localNorm);
          #else
            vec4 mvPos;
            if ( uDeformEnabled > 0.5 ) {
              vec4 wp = modelMatrix * localPos;
              vec3 bPos = bdWorldToBuilding( wp.xyz );
              vec3 bDef = bdEvaluateDeform( bPos );
              vec3 wNorm = normalize( mat3( modelMatrix ) * localNorm );
              vec3 bDefNorm = bdTransformNormal( bPos, bDef, bdWorldToBuilding( wNorm ) );
              vec3 wDefNorm = normalize( bdBuildingToWorld( bDefNorm ) );
              vNormalView = normalize( mat3( viewMatrix ) * wDefNorm );
              mvPos = viewMatrix * vec4( bdBuildingToWorld( bDef ), 1.0 );
            } else {
              mvPos = modelViewMatrix * localPos;
              vNormalView = normalize(normalMatrix * localNorm);
            }
          #endif
          vViewPos = -mvPos.xyz;
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uRimColor;
        uniform vec3 uFillColor;
        uniform float uOpacity;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          vec3 n = normalize(vNormalView);
          vec3 v = normalize(vViewPos);
          float fres = pow(clamp(1.0 - abs(dot(n, v)), 0.0, 1.0), 1.85);
          vec3 col = mix(uFillColor, uRimColor, fres);
          float alpha = clamp((0.18 + fres * 0.68) * uOpacity, 0.0, 0.92);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      toneMapped: false,
    });

    // 6. Backdrop & interactive pointer / resize listeners
    this.setBackdrop('white');

    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener(
      'webglcontextlost',
      this.handleWebGLContextLost,
      false,
    );
    this.renderer.domElement.addEventListener(
      'webglcontextrestored',
      this.handleWebGLContextRestored,
      false,
    );
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    if (
      typeof document !== 'undefined' &&
      typeof document.addEventListener === 'function'
    ) {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
    }

    this.requestRender(2);
  }

  public isContextLost(): boolean {
    return this.contextLost;
  }

  /**
   * Invalidates all 3 asset cache layers (parsed GLB templates, shared GPU PBR
   * texture bundles, and CPU base-PBR image buffers), optionally scoped to a URL prefix.
   */
  public invalidateAssetCaches(urlPrefix?: string): void {
    clearParsedGltfCache(urlPrefix);
    clearSharedPbrCache(urlPrefix);
    clearPBRImageCache(urlPrefix);
  }

  private handleVisibilityChange = (): void => {
    if (this.disposed) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      if (this.vfxHiddenAtMs === null) {
        this.vfxHiddenAtMs = nowMs;
      }
      return;
    }
    // Tab returned to foreground: shift vfxStartMs by the hidden duration so water,
    // particles, and energy VFX resume seamlessly with zero jump or stall.
    if (this.vfxHiddenAtMs !== null) {
      const hiddenMs = Math.max(0, nowMs - this.vfxHiddenAtMs);
      this.vfxStartMs += hiddenMs;
      this.vfxHiddenAtMs = null;
    }
    this.lastVfxTickMs = nowMs;
    if (this.vfxUpdaters.length > 0 && !this.vfxPaused && !this.contextLost) {
      this.requestRender(1);
    }
  };

  private handleWebGLContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    if (this.animationFrameId !== null) {
      window.cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    this.isRenderScheduled = false;
    if (this.hoverRafId !== null) {
      window.cancelAnimationFrame(this.hoverRafId);
      this.hoverRafId = null;
    }
    this.pendingHoverClient = null;
    this.callbacks.onWebGLContextLost?.();
  };

  private handleWebGLContextRestored = (): void => {
    this.contextLost = false;
    if (this.disposed) return;
    this.lastVfxTickMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.markShadowMapDirty();
    this.resize();
    this.callbacks.onWebGLContextRestored?.();
    this.requestRender(2);
  };

  public requestRender(extraFrames: number = 0): void {
    if (this.disposed || this.contextLost) return;
    this.needsRender = true;
    if (extraFrames > this.dampingFramesRemaining) {
      this.dampingFramesRemaining = extraFrames;
    }
    if (!this.isRenderScheduled) {
      this.isRenderScheduled = true;
      this.animationFrameId = window.requestAnimationFrame(this.renderFrame);
    }
  }

  private markViewportFrameDirty(): void {
    this.viewportFrameDirty = true;
  }

  private renderFrame = (): void => {
    this.isRenderScheduled = false;
    this.animationFrameId = null;
    if (this.disposed || this.contextLost) return;

    const hasLiveVfx = this.vfxUpdaters.length > 0 && !this.vfxPaused;
    if (this.needsRender || this.dampingFramesRemaining > 0 || hasLiveVfx) {
      let shouldComposite = this.needsRender || this.dampingFramesRemaining > 0;
      this.needsRender = false;

      if (this.vfxUpdaters.length > 0) {
        if (this.vfxPaused) {
          this.lastVfxTickMs = null;
          if (this.lastRenderedVfxFrame !== this.vfxFrame) {
            const tSec = this.vfxFrame / 24;
            for (let i = 0; i < this.vfxUpdaters.length; i++) {
              this.vfxUpdaters[i](tSec);
            }
            this.lastRenderedVfxFrame = this.vfxFrame;
            shouldComposite = true;
          }
        } else {
          // Quantized 24 FPS monotonic playback with clamped delta so tab switches or
          // background throttling never cause water/particles/energy VFX to jump!
          const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
          if (this.lastVfxTickMs !== null) {
            const dtMs = nowMs - this.lastVfxTickMs;
            if (dtMs > 250) {
              this.vfxStartMs += dtMs - 1000 / 24;
            }
          }
          this.lastVfxTickMs = nowMs;
          const frameIdx = Math.max(0, Math.floor(((nowMs - this.vfxStartMs) / 1000) * 24));
          if (frameIdx !== this.lastRenderedVfxFrame) {
            const tSec = frameIdx / 24;
            for (let i = 0; i < this.vfxUpdaters.length; i++) {
              this.vfxUpdaters[i](tSec);
            }
            this.lastRenderedVfxFrame = frameIdx;
            shouldComposite = true;
          }
        }
      }

      if (shouldComposite) {
        this.cameraRig.update();
        if (this.selectionBox) {
          this.selectionBox.update();
        }
        for (let i = 0; i < this.extraSelectionBoxes.length; i++) {
          this.extraSelectionBoxes[i].update();
        }
        if (this.hoverBox) {
          this.hoverBox.update();
        }
        this.syncHoverOverlayMatrices();
        this.composer.render();

        if (!this.shaderPrewarmStarted && !this.disposed) {
          this.shaderPrewarmStarted = true;
          this.schedulePrewarmCommonShaders(1200);
        }

        if (this.viewportFrameDirty) {
          this.viewportFrameDirty = false;
          this.callbacks.onViewportFrameChange?.();
        }
      }

      const keepVfxAlive =
        hasLiveVfx &&
        (typeof document === 'undefined' || document.visibilityState !== 'hidden');
      if (this.dampingFramesRemaining > 0 || keepVfxAlive) {
        if (this.dampingFramesRemaining > 0) {
          this.dampingFramesRemaining--;
        }
        this.isRenderScheduled = true;
        this.animationFrameId = window.requestAnimationFrame(this.renderFrame);
      }
    }
  };

  private markShadowMapDirty(): void {
    this.renderer.shadowMap.needsUpdate = true;
  }

  private activateInteractiveAoHalfRes(): void {
    if (this.disposed) return;
    if (!this.n8aoPass.configuration.halfRes) {
      this.n8aoPass.configuration.halfRes = true;
    }
    if (this.aoIdleTimerId !== null) {
      clearTimeout(this.aoIdleTimerId);
    }
    this.aoIdleTimerId = setTimeout(() => {
      this.aoIdleTimerId = null;
      if (this.disposed) return;
      if (this.n8aoPass.configuration.halfRes) {
        this.n8aoPass.configuration.halfRes = false;
        this.requestRender(1);
      }
    }, 140);
  }

  private getMeshLocalBoundingBox(obj: THREE.Mesh): THREE.Box3 | null {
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

  private recomputeGroundExclusionBoxes(): void {
    this.buildingRoot.updateWorldMatrix(true, true);
    const invRoot = new THREE.Matrix4().copy(this.buildingRoot.matrixWorld).invert();
    const localMat = new THREE.Matrix4();
    const meshBox = new THREE.Box3();

    const sortedIds = Array.from(this.activeElementGroups.keys()).sort();
    const boxes: ExclusionBox2D[] = [];
    const sigParts: string[] = [];

    for (let i = 0; i < sortedIds.length; i++) {
      const elId = sortedIds[i];
      const active = this.activeElementGroups.get(elId);
      if (!active) continue;
      const group = active.group;
      if (!group.visible) continue;
      if (
        group.userData?.elementType === 'foliage_scatter' ||
        group.userData?.elementType === 'ivy_scatter' ||
        group.userData?.isVfx
      ) continue;

      const elBox = new THREE.Box3();
      group.traverseVisible((obj) => {
        if (!(obj instanceof THREE.Mesh) || !obj.geometry || obj.userData?.isVfx) return;
        const localBb = this.getMeshLocalBoundingBox(obj);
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

    this.lastGroundExclusionBoxes = boxes;
    this.lastGroundExclusionSig = sigParts.join(';');
  }

  public getGroundExclusionBoxes(): ExclusionBox2D[] {
    this.recomputeGroundExclusionBoxes();
    return this.lastGroundExclusionBoxes.map((b) => ({ ...b }));
  }

  private syncGpuDeformMeshHooks(active: boolean): void {
    this.buildingRoot.traverseVisible((obj) => {
      if (
        obj.userData?.isVfx ||
        obj.userData?.elementType === 'foliage_scatter' ||
        obj.userData?.elementType === 'ivy_scatter'
      ) return;
      if (obj instanceof THREE.Mesh && !(obj instanceof THREE.InstancedMesh)) {
        if (!isMeshGpuBuildingDeformed(obj)) return;
        if (active) {
          obj.customDepthMaterial = this.materialLibrary.getBuildingDeformDepthMaterial(obj.material);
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

  private pickElementDeformAware(
    entries: readonly ElementHoverBoundsEntry[],
  ): string | null {
    if (
      !this.lastBuildingDeformActive ||
      !this.lastBuildingDeformBounds ||
      !this.lastAppliedBuildingDeform
    ) {
      return pickHoveredElementTwoPhase(this.raycaster, entries, resolveElementIdFromObject);
    }

    const bounds = this.lastBuildingDeformBounds;
    const cfg = normalizeDeformConfig(this.lastAppliedBuildingDeform, DEFAULT_DEFORM.yStart);
    const ray = this.raycaster.ray;
    const hitPoint = new THREE.Vector3();

    const candidates: Array<{ entry: ElementHoverBoundsEntry; distSq: number; hitPoint: THREE.Vector3 }> = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!entry.object.visible || entry.box.isEmpty()) continue;
      if (ray.intersectBox(entry.box, hitPoint)) {
        candidates.push({
          entry,
          distSq: ray.origin.distanceToSquared(hitPoint),
          hitPoint: hitPoint.clone(),
        });
      }
    }
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.distSq - b.distSq);

    this.buildingRoot.updateWorldMatrix(true, false);
    const invRoot = new THREE.Matrix4().copy(this.buildingRoot.matrixWorld).invert();
    const rootWorld = this.buildingRoot.matrixWorld;
    const p1 = new THREE.Vector3();
    const p2 = new THREE.Vector3();
    const u1 = new THREE.Vector3();
    const u2 = new THREE.Vector3();
    const invRaycaster = new THREE.Raycaster();
    invRaycaster.near = this.raycaster.near;
    invRaycaster.far = this.raycaster.far;

    let bestId: string | null = null;
    let bestDist = Infinity;

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      if (cand.distSq > bestDist * bestDist) break;

      const isScatter =
        cand.entry.object.userData?.elementType === 'foliage_scatter' ||
        cand.entry.object.userData?.elementType === 'ivy_scatter';
      let hits: THREE.Intersection[];
      if (isScatter) {
        hits = this.raycaster.intersectObject(cand.entry.object, true);
      } else {
        // Un-warp two points along the ray near the deformed hit so Raycaster hits undeformed GPU meshes accurately
        const dCenter = Math.max(0.1, ray.origin.distanceTo(cand.hitPoint));
        const span = Math.max(0.5, cand.entry.box.getSize(p1).length() * 0.5);
        const tNear = Math.max(0.05, dCenter - span);
        const tFar = dCenter + span;

        p1.copy(ray.origin).addScaledVector(ray.direction, tNear).applyMatrix4(invRoot);
        p2.copy(ray.origin).addScaledVector(ray.direction, tFar).applyMatrix4(invRoot);
        invertDeformPoint(p1.x, p1.y, p1.z, bounds, cfg, u1).applyMatrix4(rootWorld);
        invertDeformPoint(p2.x, p2.y, p2.z, bounds, cfg, u2).applyMatrix4(rootWorld);
        const dir = u2.sub(u1);
        if (dir.lengthSq() > 1e-8) {
          dir.normalize();
          invRaycaster.ray.set(u1.addScaledVector(dir, -tNear), dir);
          hits = invRaycaster.intersectObject(cand.entry.object, true);
        } else {
          hits = this.raycaster.intersectObject(cand.entry.object, true);
        }
      }

      for (let h = 0; h < hits.length; h++) {
        if (hits[h].distance < bestDist) {
          const resolved = resolveElementIdFromObject(hits[h].object);
          if (resolved) {
            bestDist = hits[h].distance;
            bestId = resolved;
          }
        }
      }
    }
    return bestId;
  }

  private ensureElementWorldBoxes(): ElementHoverBoundsEntry[] {
    if (this.hoverBoxesDirty) {
      this.buildingRoot.updateWorldMatrix(true, true);
      this.elementWorldBoxes.clear();
      const meshBox = new THREE.Box3();
      const useGpuDeform =
        this.lastBuildingDeformActive &&
        Boolean(this.lastBuildingDeformBounds) &&
        Boolean(this.lastAppliedBuildingDeform);
      const invRoot = useGpuDeform
        ? new THREE.Matrix4().copy(this.buildingRoot.matrixWorld).invert()
        : null;
      const toSpace = useGpuDeform ? new THREE.Matrix4() : null;
      const deformCfg =
        useGpuDeform && this.lastAppliedBuildingDeform
          ? normalizeDeformConfig(this.lastAppliedBuildingDeform, DEFAULT_DEFORM.yStart)
          : null;

      for (const [elId, active] of this.activeElementGroups.entries()) {
        const group = active.group;
        if (!group.visible) continue;
        const box = new THREE.Box3();
        const isScatter =
          group.userData?.elementType === 'foliage_scatter' ||
          group.userData?.elementType === 'ivy_scatter';
        group.traverseVisible((obj) => {
          if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
          const localBb = this.getMeshLocalBoundingBox(obj);
          if (!localBb) return;
          if (
            useGpuDeform &&
            !isScatter &&
            !(obj instanceof THREE.InstancedMesh) &&
            !obj.userData?.isVfx &&
            isMeshGpuBuildingDeformed(obj) &&
            invRoot &&
            toSpace &&
            deformCfg &&
            this.lastBuildingDeformBounds
          ) {
            toSpace.multiplyMatrices(invRoot, obj.matrixWorld);
            expandBoxWithBuildingDeform(
              localBb,
              toSpace,
              this.buildingRoot.matrixWorld,
              this.lastBuildingDeformBounds,
              deformCfg,
              box,
            );
          } else {
            meshBox.copy(localBb).applyMatrix4(obj.matrixWorld);
            box.union(meshBox);
          }
        });
        if (!box.isEmpty()) {
          this.elementWorldBoxes.set(elId, box);
        }
      }
      this.hoverBoxesDirty = false;
    }

    const entries: ElementHoverBoundsEntry[] = [];
    for (const [elId, box] of this.elementWorldBoxes.entries()) {
      const active = this.activeElementGroups.get(elId);
      if (active && active.group.visible) {
        entries.push({ elementId: elId, box, object: active.group });
      }
    }
    return entries;
  }

  private clearPointerHover(): void {
    if (this.hoverRafId !== null) {
      window.cancelAnimationFrame(this.hoverRafId);
      this.hoverRafId = null;
    }
    this.pendingHoverClient = null;
    if (this.hoveredElementId !== null) {
      this.hoveredElementId = null;
      this.renderer.domElement.style.cursor = 'default';
      this.refreshHoverVisuals();
      this.callbacks.onHoverElement?.(null);
      this.requestRender(1);
    } else if (this.renderer.domElement.style.cursor !== 'default') {
      this.renderer.domElement.style.cursor = 'default';
    }
  }

  private flushHoverRaycast = (): void => {
    this.hoverRafId = null;
    if (this.disposed || this.isDraggingGizmo || this.isDraggingSun || this.isPointerDown || this.isOrbiting) {
      this.pendingHoverClient = null;
      return;
    }
    if (
      typeof document !== 'undefined' &&
      document.querySelector('[data-studio-modal="true"]')
    ) {
      this.clearPointerHover();
      return;
    }
    const pt = this.pendingHoverClient;
    this.pendingHoverClient = null;
    if (!pt) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    if (pt.x < rect.left || pt.x > rect.right || pt.y < rect.top || pt.y > rect.bottom) {
      if (this.hoveredElementId !== null) {
        this.hoveredElementId = null;
        this.refreshHoverVisuals();
        this.callbacks.onHoverElement?.(null);
        this.requestRender(1);
      }
      return;
    }

    this.pointerNDC.x = ((pt.x - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((pt.y - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.cameraRig.camera);

    const entries = this.ensureElementWorldBoxes();
    const hitId = this.pickElementDeformAware(entries);

    if (hitId !== this.hoveredElementId) {
      this.hoveredElementId = hitId;
      this.renderer.domElement.style.cursor = hitId ? 'pointer' : 'default';
      this.refreshHoverVisuals();
      this.callbacks.onHoverElement?.(hitId);
      this.requestRender(1);
    }
  };

  private swapElementPrimaryMaterialsInPlace(
    elementId: string,
    customMaterial: CustomMaterialOverride | undefined,
    ownerKey: string | undefined,
  ): void {
    const applyToGroup = (group: THREE.Group) => {
      const bindings = group.userData?.primaryMaterialBindings as PrimaryMaterialBinding[] | undefined;
      if (!bindings || bindings.length === 0) return;
      for (let i = 0; i < bindings.length; i++) {
        const b = bindings[i];
        const slotOverride = this.lastMergedSlotOverrides[b.slot];
        const nextMat = this.materialLibrary.getMaterial(b.slot, {
          ...b.options,
          customMaterial: customMaterial ?? slotOverride,
          elementKey: customMaterial ? (ownerKey ?? elementId) : undefined,
        });
        if (b.mesh.material !== nextMat) {
          b.mesh.material = nextMat;
        }
      }
    };

    const active = this.activeElementGroups.get(elementId);
    if (active) applyToGroup(active.group);
    for (const [cacheKey, meta] of this.elementCacheMeta.entries()) {
      if (meta.elementId === elementId) {
        const cached = this.elementGroupCache.get(cacheKey);
        if (cached && cached !== active?.group) applyToGroup(cached);
      }
    }
  }

  private getScatterLocalExclusionBoxes(el: EffectiveElement): ExclusionBox2D[] {
    const rawParams = (el.params ?? {}) as {
      footprintWidth?: number;
      footprintDepth?: number;
      groundY?: number;
    };
    const rootBoxes = resolveEffectiveExclusionBoxes(
      rawParams,
      this.currentBlueprint?.footprint,
      this.lastGroundExclusionBoxes,
    );
    const elMat = composeElementBuildingMatrix(el, this.lastEffectiveGroups);
    return transformExclusionBoxesToLocalSpace(
      rootBoxes,
      elMat,
      typeof rawParams.groundY === 'number' && Number.isFinite(rawParams.groundY)
        ? rawParams.groundY
        : 0,
    );
  }

  private computeElementParamsSig(el: EffectiveElement): string {
    let paramsJson = this.paramsJsonCache.get(el.params as object);
    if (paramsJson === undefined) {
      paramsJson = JSON.stringify(el.params);
      this.paramsJsonCache.set(el.params as object, paramsJson);
    }
    const deformSig = el.effectiveDeform ? JSON.stringify(el.effectiveDeform) : '';
    const bakedColorOvr = computeBakedVertexColorOverrideSig(
      el,
      this.lastMergedSlotOverrides,
    );
    let scatterSuffix = '';
    if (el.type === 'foliage_scatter') {
      const elMat = composeElementBuildingMatrix(el, this.lastEffectiveGroups);
      const me = elMat.elements;
      const matSig = `${Math.round(me[0] * 1000)},${Math.round(me[2] * 1000)},${Math.round(me[5] * 1000)},${Math.round(me[8] * 1000)},${Math.round(me[10] * 1000)},${Math.round(me[12] * 1000)},${Math.round(me[13] * 1000)},${Math.round(me[14] * 1000)}`;
      scatterSuffix = `|fp:${this.currentBlueprint?.footprint.width ?? 4}x${this.currentBlueprint?.footprint.depth ?? 4}|ex:${this.lastGroundExclusionSig}|xf:${matSig}`;
    } else if (el.type === 'ivy_scatter') {
      const elMat = composeElementBuildingMatrix(el, this.lastEffectiveGroups);
      const me = elMat.elements;
      const matSig = `${Math.round(me[0] * 1000)},${Math.round(me[5] * 1000)},${Math.round(me[10] * 1000)},${Math.round(me[12] * 1000)},${Math.round(me[13] * 1000)},${Math.round(me[14] * 1000)}`;
      scatterSuffix = `|ivySurf:${this.ivySurfaceVersion}|xf:${matSig}`;
    }
    return `${el.type}|${el.materialSlot ?? ''}|${el.colorOverride ?? ''}|${bakedColorOvr}|${deformSig}|${paramsJson}${scatterSuffix}`;
  }

  private cancelPrewarm(): void {
    this.prewarmGeneration++;
    this.prewarmQueue = [];
    if (this.prewarmTimerId !== null) {
      clearTimeout(this.prewarmTimerId);
      this.prewarmTimerId = null;
    }
    if (
      this.prewarmIdleId !== null &&
      typeof window !== 'undefined' &&
      'cancelIdleCallback' in window
    ) {
      (window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(
        this.prewarmIdleId,
      );
      this.prewarmIdleId = null;
    }
  }

  /**
   * Pre-warms remaining discrete detail buckets in tiny 5ms idle slices AFTER initial render
   * settles (1200ms delay), cancelled immediately on building switch.
   */
  private enqueueDetailBucketPrewarm(elements: EffectiveElement[]): void {
    this.cancelPrewarm();
    const gen = this.prewarmGeneration;
    const queuedKeys = new Set<string>();
    const tasks: PrewarmTask[] = [];

    for (const el of elements) {
      if (el.isDeleted) continue;
      // Avoid speculative background HTTP fetches for unrequested glb_mesh LOD tiers on cold load
      if (el.type === 'glb_mesh' && el.params.lods && el.params.lods.length > 0) continue;
      const paramsSig = this.computeElementParamsSig(el);
      const samples = getDistinctDetailBucketSamples(el);

      if (samples.length === 0) {
        // Static element: if not yet cached (e.g. loaded at detail < minDetail), pre-warm once at 100
        const cacheKey = `${el.id}|${paramsSig}|static`;
        if (!this.elementGroupCache.has(cacheKey) && !queuedKeys.has(cacheKey)) {
          queuedKeys.add(cacheKey);
          tasks.push({ element: el, paramsSig, cacheKey, buildDetail: 100 });
        }
      } else {
        for (const { bucket, sampleDetail } of samples) {
          const cacheKey = `${el.id}|${paramsSig}|${bucket}`;
          if (!this.elementGroupCache.has(cacheKey) && !queuedKeys.has(cacheKey)) {
            queuedKeys.add(cacheKey);
            tasks.push({ element: el, paramsSig, cacheKey, buildDetail: sampleDetail });
          }
        }
      }
    }

    if (tasks.length === 0) return;
    this.prewarmQueue = tasks;
    this.prewarmTimerId = setTimeout(() => {
      this.prewarmTimerId = null;
      this.scheduleNextPrewarmSlice(gen);
    }, 1200);
  }

  private scheduleNextPrewarmSlice(gen: number): void {
    if (this.disposed || gen !== this.prewarmGeneration || this.prewarmQueue.length === 0) {
      return;
    }

    const loadGen = this.buildingLoadGeneration;
    const runSlice = () => {
      this.prewarmTimerId = null;
      this.prewarmIdleId = null;
      if (
        this.disposed ||
        gen !== this.prewarmGeneration ||
        loadGen !== this.buildingLoadGeneration
      ) {
        return;
      }

      const sliceBudgetMs = 5;
      const start = performance.now();
      const palette = this.lastMergedPalette;
      const materialOverrides = this.lastMergedSlotOverrides;

      while (this.prewarmQueue.length > 0) {
        const task = this.prewarmQueue.shift()!;
        if (!this.elementGroupCache.has(task.cacheKey)) {
          const group = buildElementObject(task.element, {
            detailLevel: task.buildDetail,
            palette,
            materials: this.materialLibrary,
            materialOverrides,
            footprint: this.currentBlueprint?.footprint,
            exclusionBoxes:
              task.element.type === 'foliage_scatter'
                ? this.getScatterLocalExclusionBoxes(task.element)
                : undefined,
            includeSubDetailNodes: true,
            onAsyncAssetStart: () => {
              if (this.disposed || loadGen !== this.buildingLoadGeneration) return;
              this.markAsyncAssetStart();
            },
            onAsyncAssetLoaded: () => {
              if (this.disposed || loadGen !== this.buildingLoadGeneration) return;
              this.pendingAsyncLoadedElementIds.add(task.element.id);
              this.finishAsyncAssetItem(loadGen);
            },
            onAsyncAssetFailed: () => {
              if (this.disposed || loadGen !== this.buildingLoadGeneration) return;
              this.finishAsyncAssetItem(loadGen);
            },
          });
          group.userData.subDetailNodes = collectSubDetailNodes(group);
          group.visible = false;
          this.elementGroupCache.set(task.cacheKey, group);
          this.elementCacheMeta.set(task.cacheKey, {
            elementId: task.element.id,
            paramsSig: task.paramsSig,
          });
        }
        if (performance.now() - start >= sliceBudgetMs) {
          break;
        }
      }

      if (this.prewarmQueue.length > 0 && !this.disposed && gen === this.prewarmGeneration) {
        this.scheduleNextPrewarmSlice(gen);
      }
    };

    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      this.prewarmIdleId = (
        window as unknown as {
          requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
        }
      ).requestIdleCallback(runSlice, { timeout: 30 });
    } else {
      this.prewarmTimerId = setTimeout(runSlice, 4);
    }
  }

  private createBuildingMaterialLibrary(slug: string | null): StylizedMaterialLibrary {
    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE, this.sharedTexturePool);
    lib.onPreviewsReady = (targetKey, previews) => {
      this.callbacks.onPBRPreviewsGenerated?.(targetKey, previews);
    };
    lib.onMaterialDirty = () => {
      this.requestRender(1);
    };
    if (slug && this.availableTexturesBySlug.has(slug)) {
      lib.setAvailableTextures(slug, this.availableTexturesBySlug.get(slug)!);
    }
    return lib;
  }

  private disposeCachedBuildingEntry(entry: CachedBuildingEntry): void {
    for (const active of entry.activeElementGroups.values()) {
      active.group.parent?.remove(active.group);
    }
    entry.activeElementGroups.clear();
    for (const container of entry.groupContainers.values()) {
      entry.buildingRoot.remove(container.root);
    }
    entry.groupContainers.clear();
    for (const group of entry.elementGroupCache.values()) {
      group.userData.aborted = true;
      disposeObject3D(group);
    }
    entry.elementGroupCache.clear();
    entry.elementCacheMeta.clear();
    entry.baseElementsById.clear();
    entry.buildingRoot.clear();
    entry.materialLibrary.dispose();
  }

  private clearElementCache(): void {
    this.cancelPrewarm();
    this.transformControls.detach();
    this.transformHelper.visible = false;
    this.hoveredElementId = null;
    this.renderer.domElement.style.cursor = 'default';
    this.clearBoxHelper('selection');
    this.clearBoxHelper('hover');

    for (const active of this.activeElementGroups.values()) {
      active.group.parent?.remove(active.group);
    }
    this.activeElementGroups.clear();

    for (const container of this.groupContainers.values()) {
      this.buildingRoot.remove(container.root);
    }
    this.groupContainers.clear();

    for (const group of this.elementGroupCache.values()) {
      group.userData.aborted = true;
      disposeObject3D(group);
    }
    this.elementGroupCache.clear();
    this.elementCacheMeta.clear();
    this.elementWorldBoxes.clear();
    this.hoverBoxesDirty = true;
    this.cachedBuildingBounds = null;
    this.cachedRotationInvariantBounds = null;
    this.lastGroundExclusionBoxes = [];
    this.lastGroundExclusionSig = '';
    this.cachedIvySurfaceSoup = null;
    this.ivySurfaceVersion++;
  }

  public setAvailableTextures(slug: string | null, filenames: readonly string[]): void {
    if (slug) {
      this.availableTexturesBySlug.set(slug, [...filenames]);
    }
    this.materialLibrary.setAvailableTextures(slug, filenames);
  }

  public requestPBRPreviews(
    targetKey: string,
    textureUrl: string,
  ): Promise<GeneratedPBRPreviewUrls | null> {
    return this.materialLibrary.requestPreviews(targetKey, textureUrl);
  }

  private ensureIvySurfaceSoup(forceRebuild: boolean): IvySurfaceTriangleSoup {
    if (forceRebuild || !this.cachedIvySurfaceSoup) {
      this.cachedIvySurfaceSoup = extractIvySurfaceSoup(this.buildingRoot);
      this.ivySurfaceVersion++;
    }
    return this.cachedIvySurfaceSoup;
  }

  private getIvyTargetToLocalMatrix(el: EffectiveElement): THREE.Matrix4 {
    return composeElementBuildingMatrix(el, this.lastEffectiveGroups).invert();
  }

  private rebuildActiveIvyElements(): void {
    const ivyEls = this.lastMergedElements.filter(
      (e) =>
        e.type === 'ivy_scatter' &&
        !e.isDeleted &&
        !e.isHidden &&
        isElementVisibleAtDetail(e, this.lastDetailLevel),
    );
    if (ivyEls.length === 0) return;

    const soup = this.ensureIvySurfaceSoup(true);
    const blueprint = this.currentBlueprint;
    if (!blueprint) return;

    for (let i = 0; i < ivyEls.length; i++) {
      const el = ivyEls[i];
      const detailBucket = getElementDetailBucket(el, this.lastDetailLevel);
      const paramsSig = this.computeElementParamsSig(el);
      const cacheKey = `${el.id}|${paramsSig}|${detailBucket}`;
      const targetGroup = buildElementObject(el, {
        detailLevel: detailBucket === 'static' ? 100 : this.lastDetailLevel,
        palette: this.lastMergedPalette,
        materials: this.materialLibrary,
        materialOverrides: this.lastMergedSlotOverrides,
        footprint: blueprint.footprint,
        ivySurfaceSoup: soup,
        ivyTargetToLocal: this.getIvyTargetToLocalMatrix(el),
        includeSubDetailNodes: true,
      });
      targetGroup.userData.subDetailNodes = collectSubDetailNodes(targetGroup);

      const prev = this.activeElementGroups.get(el.id);
      const desiredParent =
        el.userGroupId && this.groupContainers.has(el.userGroupId)
          ? this.groupContainers.get(el.userGroupId)!.offset
          : this.buildingRoot;

      if (prev) {
        prev.group.parent?.remove(prev.group);
        disposeObject3D(prev.group);
        this.elementGroupCache.delete(prev.cacheKey);
        this.elementCacheMeta.delete(prev.cacheKey);
      }
      desiredParent.add(targetGroup);
      this.elementGroupCache.set(cacheKey, targetGroup);
      this.elementCacheMeta.set(cacheKey, { elementId: el.id, paramsSig });
      this.activeElementGroups.set(el.id, { cacheKey, group: targetGroup });
    }
    this.cachedBuildingBounds = null;
    this.hoverBoxesDirty = true;
    this.markShadowMapDirty();
  }

  public setSceneData(
    blueprint: BuildingBlueprint,
    studioState: StudioState,
  ): void {
    const prevSlug = this.currentSlug;
    const isNewBuilding = prevSlug !== blueprint.slug;
    this.currentBlueprint = blueprint;
    this.currentStudioState = studioState;
    this.currentSlug = blueprint.slug;

    let switchedFromCache = false;
    if (isNewBuilding) {
      this.cancelPrewarm();
      this.cancelShaderPrewarm();
      if (this.deformAoTimerId !== null) {
        clearTimeout(this.deformAoTimerId);
        this.deformAoTimerId = null;
      }
      this.transformControls.detach();
      this.transformHelper.visible = false;
      this.hoveredElementId = null;
      this.renderer.domElement.style.cursor = 'default';
      this.clearBoxHelper('selection');
      this.clearBoxHelper('hover');
      this.elementWorldBoxes.clear();
      this.hoverBoxesDirty = true;

      this.buildingLoadGeneration++;
      const hadPendingAsync = this.pendingAsyncAssets > 0;
      this.pendingAsyncAssets = 0;
      this.pendingAsyncLoadedElementIds.clear();
      if (this.asyncAssetWaiters.length > 0) {
        const waiters = this.asyncAssetWaiters.splice(0, this.asyncAssetWaiters.length);
        for (let i = 0; i < waiters.length; i++) waiters[i]();
      }

      if (prevSlug) {
        if (hadPendingAsync) {
          // Do not cache an incomplete building whose GLBs are still loading
          this.clearElementCache();
          this.scene.remove(this.buildingRoot);
          this.materialLibrary.dispose();
        } else {
          if (this.localLightsRig.group.parent === this.buildingRoot) {
            this.buildingRoot.remove(this.localLightsRig.group);
          }
          this.scene.remove(this.buildingRoot);

          if (this.buildingSceneCache.has(prevSlug)) {
            this.buildingSceneCache.delete(prevSlug);
          }
          this.buildingSceneCache.set(prevSlug, {
            slug: prevSlug,
            buildingRoot: this.buildingRoot,
            materialLibrary: this.materialLibrary,
            activeElementGroups: this.activeElementGroups,
            elementGroupCache: this.elementGroupCache,
            elementCacheMeta: this.elementCacheMeta,
            groupContainers: this.groupContainers,
            baseElementsById: this.baseElementsById,
            lastBlueprintRef: this.lastBlueprintRef,
            lastElementOverridesRef: this.lastElementOverridesRef,
            lastGroupsRef: this.lastGroupsRef,
            lastUserAddedRef: this.lastUserAddedRef,
            lastMaterialOverridesRef: this.lastMaterialOverridesRef,
            lastPaletteRef: this.lastPaletteRef,
            lastDetailLevel: this.lastDetailLevel,
            lastSlotColorMask: this.lastSlotColorMask,
            lastMergedElements: this.lastMergedElements,
            lastEffectiveGroups: this.lastEffectiveGroups,
            lastElementMatOverrides: this.lastElementMatOverrides,
            lastMergedSlotOverrides: this.lastMergedSlotOverrides,
            lastMergedPalette: this.lastMergedPalette,
            lastAppliedBuildingDeform: this.lastAppliedBuildingDeform,
            lastBuildingDeformBounds: this.lastBuildingDeformBounds,
            lastBuildingDeformActive: this.lastBuildingDeformActive,
            cachedBuildingBounds: this.cachedBuildingBounds,
            cachedRotationInvariantBounds: this.cachedRotationInvariantBounds,
            lastGroundExclusionBoxes: this.lastGroundExclusionBoxes,
            lastGroundExclusionSig: this.lastGroundExclusionSig,
            cachedIvySurfaceSoup: this.cachedIvySurfaceSoup,
            ivySurfaceVersion: this.ivySurfaceVersion,
            buildingRotationYDeg: this.buildingRotationYDeg,
          });

          while (this.buildingSceneCache.size > MAX_CACHED_BUILDINGS) {
            const oldestKey = this.buildingSceneCache.keys().next().value;
            if (oldestKey === undefined) break;
            const evicted = this.buildingSceneCache.get(oldestKey);
            this.buildingSceneCache.delete(oldestKey);
            if (evicted) {
              this.disposeCachedBuildingEntry(evicted);
            }
          }
        }
      } else {
        this.clearElementCache();
        this.scene.remove(this.buildingRoot);
      }

      const cachedTarget = this.buildingSceneCache.get(blueprint.slug);
      if (cachedTarget) {
        this.buildingSceneCache.delete(blueprint.slug);
        switchedFromCache = true;

        this.buildingRoot = cachedTarget.buildingRoot;
        this.materialLibrary = cachedTarget.materialLibrary;
        if (this.availableTexturesBySlug.has(blueprint.slug)) {
          this.materialLibrary.setAvailableTextures(
            blueprint.slug,
            this.availableTexturesBySlug.get(blueprint.slug)!,
          );
        }
        this.scene.add(this.buildingRoot);
        this.buildingRoot.add(this.localLightsRig.group);

        this.activeElementGroups = cachedTarget.activeElementGroups;
        this.elementGroupCache = cachedTarget.elementGroupCache;
        this.elementCacheMeta = cachedTarget.elementCacheMeta;
        this.groupContainers = cachedTarget.groupContainers;
        this.baseElementsById = cachedTarget.baseElementsById;

        this.lastBlueprintRef = cachedTarget.lastBlueprintRef;
        this.lastElementOverridesRef = cachedTarget.lastElementOverridesRef;
        this.lastGroupsRef = cachedTarget.lastGroupsRef;
        this.lastUserAddedRef = cachedTarget.lastUserAddedRef;
        this.lastMaterialOverridesRef = cachedTarget.lastMaterialOverridesRef;
        this.lastPaletteRef = cachedTarget.lastPaletteRef;
        this.lastDetailLevel = cachedTarget.lastDetailLevel;
        this.lastSlotColorMask = cachedTarget.lastSlotColorMask;
        this.lastMergedElements = cachedTarget.lastMergedElements;
        this.lastEffectiveGroups = cachedTarget.lastEffectiveGroups;
        this.lastElementMatOverrides = cachedTarget.lastElementMatOverrides;
        this.lastMergedSlotOverrides = cachedTarget.lastMergedSlotOverrides;
        this.lastMergedPalette = cachedTarget.lastMergedPalette;
        this.lastAppliedBuildingDeform = cachedTarget.lastBuildingDeformActive
          ? null
          : cachedTarget.lastAppliedBuildingDeform;
        this.lastBuildingDeformBounds = cachedTarget.lastBuildingDeformBounds;
        this.lastBuildingDeformActive = cachedTarget.lastBuildingDeformActive;
        if (!cachedTarget.lastBuildingDeformActive) {
          this.materialLibrary.setBuildingDeform(null, null);
        }
        this.cachedBuildingBounds = cachedTarget.cachedBuildingBounds;
        this.cachedRotationInvariantBounds = cachedTarget.cachedRotationInvariantBounds;
        this.lastGroundExclusionBoxes = cachedTarget.lastGroundExclusionBoxes;
        this.lastGroundExclusionSig = cachedTarget.lastGroundExclusionSig;
        this.cachedIvySurfaceSoup = cachedTarget.cachedIvySurfaceSoup;
        this.ivySurfaceVersion = cachedTarget.ivySurfaceVersion;
        this.buildingRotationYDeg = cachedTarget.buildingRotationYDeg;

        // Re-collect VFX updaters & rebuild local lights for the restored building
        this.vfxUpdaters = [];
        for (const entry of this.activeElementGroups.values()) {
          if (typeof entry.group.userData?.vfxUpdate === 'function' && entry.group.visible) {
            this.vfxUpdaters.push(entry.group.userData.vfxUpdate as (timeSec: number) => void);
          }
        }
        this.lastRenderedVfxFrame = -1;
        this.rebuildLocalLights();
        this.syncVfxPointLightPadding();
        this.lastAppliedLighting = null;
        this.lastEmittedUsedSlotsSig = '';
        this.hoverBoxesDirty = true;
        this.markShadowMapDirty();
      } else {
        if (prevSlug !== null) {
          this.materialLibrary = this.createBuildingMaterialLibrary(blueprint.slug);
        } else if (this.availableTexturesBySlug.has(blueprint.slug)) {
          this.materialLibrary.setAvailableTextures(
            blueprint.slug,
            this.availableTexturesBySlug.get(blueprint.slug)!,
          );
        }
        this.buildingRoot = new THREE.Group();
        this.buildingRoot.name = 'building_root';
        this.scene.add(this.buildingRoot);
        this.buildingRoot.add(this.localLightsRig.group);

        this.activeElementGroups = new Map();
        this.elementGroupCache = new Map();
        this.elementCacheMeta = new Map();
        this.groupContainers = new Map();
        this.baseElementsById = new Map();

        this.lastEmittedUsedSlotsSig = '';
        this.lastBlueprintRef = null;
        this.lastElementOverridesRef = null;
        this.lastGroupsRef = null;
        this.lastUserAddedRef = null;
        this.lastMaterialOverridesRef = null;
        this.lastPaletteRef = null;
        this.lastDetailLevel = NaN;
        this.lastSlotColorMask = '';
        this.lastMergedElements = [];
        this.lastEffectiveGroups = {};
        this.lastElementMatOverrides = {};
        this.lastMergedSlotOverrides = {};
        this.lastMergedPalette = { ...DEFAULT_PALETTE };
        this.lastAppliedBuildingDeform = null;
        this.lastBuildingDeformBounds = null;
        this.lastBuildingDeformActive = false;
        this.cachedBuildingBounds = null;
        this.cachedRotationInvariantBounds = null;
        this.lastGroundExclusionBoxes = [];
        this.lastGroundExclusionSig = '';
        this.cachedIvySurfaceSoup = null;
        this.ivySurfaceVersion = 0;
        this.vfxUpdaters = [];
        this.lastRenderedVfxFrame = -1;
        this.lastAppliedLighting = null;
        this.buildingRotationYDeg = 0;
        this.materialLibrary.setBuildingDeform(null, null);
        this.buildingRoot.userData.gpuBuildingDeform = null;
      }
    }

    const clampedDetail = Math.max(0, Math.min(100, studioState.detailLevel));
    const overridesOrGroupsRefChanged =
      studioState.elementOverrides !== this.lastElementOverridesRef ||
      studioState.groups !== this.lastGroupsRef;
    let elementsStructureChanged =
      !switchedFromCache && isNewBuilding
        ? true
        : blueprint !== this.lastBlueprintRef ||
          studioState.userAddedElements !== this.lastUserAddedRef;
    let materialOverridesOnlyChanged = false;
    if (!elementsStructureChanged && overridesOrGroupsRefChanged) {
      if (
        didElementStructureChange(
          this.lastElementOverridesRef,
          studioState.elementOverrides,
          this.lastGroupsRef,
          studioState.groups,
        )
      ) {
        elementsStructureChanged = true;
      } else {
        materialOverridesOnlyChanged = true;
      }
    }
    const detailChanged = clampedDetail !== this.lastDetailLevel;
    const materialsChanged =
      (!switchedFromCache && isNewBuilding) ||
      elementsStructureChanged ||
      materialOverridesOnlyChanged ||
      blueprint.palette !== this.lastPaletteRef ||
      studioState.materialOverrides !== this.lastMaterialOverridesRef;

    const pendingPrimarySwaps: Array<{
      elementId: string;
      customMaterial: CustomMaterialOverride | undefined;
      ownerKey: string | undefined;
    }> = [];

    // 1. Re-merge elements ONLY when blueprint / structural elementOverrides / userAddedElements changed!
    if (elementsStructureChanged) {
      const merged = mergeBlueprintWithStudioState(blueprint, studioState);
      this.lastMergedElements = merged.elements;
      this.lastEffectiveGroups = merged.groups;
      this.lastMergedPalette = merged.palette;
      this.lastMergedSlotOverrides = merged.materialOverrides;

      this.baseElementsById.clear();
      for (const el of blueprint.elements) {
        this.baseElementsById.set(el.id, el);
      }
      for (const el of studioState.userAddedElements) {
        if (!this.baseElementsById.has(el.id)) {
          this.baseElementsById.set(el.id, el);
        }
      }

      const elementMatOverrides: Record<string, CustomMaterialOverride | undefined> = {};
      for (const el of merged.elements) {
        if (el.customMaterial) {
          elementMatOverrides[el.materialOwnerKey ?? el.id] = el.customMaterial;
        }
      }
      this.lastElementMatOverrides = elementMatOverrides;
    } else if (materialOverridesOnlyChanged) {
      const prevSlotOverrides = this.lastMergedSlotOverrides;
      this.lastMergedSlotOverrides = resolveMergedMaterialOverrides(
        blueprint.defaultMaterialOverrides,
        studioState.materialOverrides,
      );
      this.lastMergedPalette = resolveMergedPalette(
        blueprint.palette,
        this.lastMergedSlotOverrides,
      );
      const { groups: nextGroups, elementImmediateGroup } = resolveEffectiveGroups(
        blueprint,
        studioState,
      );
      const nextElementMatOverrides: Record<string, CustomMaterialOverride | undefined> = {};
      let bakedVcColorFlipped = false;

      for (let i = 0; i < this.lastMergedElements.length; i++) {
        const el = this.lastMergedElements[i];
        const baseEl = this.baseElementsById.get(el.id);
        const ov = studioState.elementOverrides[el.id];
        const imm = elementImmediateGroup.get(el.id);
        const groupChain = imm ? getGroupAncestorChain(imm, nextGroups) : [];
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
        const prevBakedSig = computeBakedVertexColorOverrideSig(
          el,
          prevSlotOverrides,
        );
        const nextCustom = mergeGroupChainMaterials(
          baseEl?.customMaterial
            ? [{ customMaterial: baseEl.customMaterial }, ...groupChain]
            : groupChain,
          ov?.customMaterial,
        );
        el.customMaterial = nextCustom;
        if (nextOwnerKey) el.materialOwnerKey = nextOwnerKey;
        else delete el.materialOwnerKey;

        const nextBakedSig = computeBakedVertexColorOverrideSig(
          el,
          this.lastMergedSlotOverrides,
        );
        if (nextBakedSig !== prevBakedSig) {
          bakedVcColorFlipped = true;
        }
        if (nextCustom) {
          nextElementMatOverrides[nextOwnerKey ?? el.id] = nextCustom;
        }
        if (
          Boolean(prevCustom) !== Boolean(nextCustom) ||
          prevOwnerKey !== nextOwnerKey
        ) {
          pendingPrimarySwaps.push({
            elementId: el.id,
            customMaterial: nextCustom,
            ownerKey: nextOwnerKey,
          });
        }
      }

      this.lastEffectiveGroups = nextGroups;
      this.lastElementMatOverrides = nextElementMatOverrides;
      this.lastElementOverridesRef = studioState.elementOverrides;
      this.lastGroupsRef = studioState.groups;

      if (bakedVcColorFlipped) {
        elementsStructureChanged = true;
      }
    } else if (materialsChanged) {
      this.lastMergedSlotOverrides = resolveMergedMaterialOverrides(
        blueprint.defaultMaterialOverrides,
        studioState.materialOverrides,
      );
      this.lastMergedPalette = resolveMergedPalette(
        blueprint.palette,
        this.lastMergedSlotOverrides,
      );
    }

    const mergedLighting = resolveMergedLighting(blueprint, studioState.lighting);

    // 2. Update materials IN PLACE ONLY when palette/overrides changed (0 geometry rebuilds!)
    let slotColorPresenceChanged = false;
    if (materialsChanged) {
      this.materialLibrary.syncAllOverrides(
        this.lastMergedPalette,
        this.lastMergedSlotOverrides,
        this.lastElementMatOverrides,
      );
      for (let i = 0; i < pendingPrimarySwaps.length; i++) {
        const swap = pendingPrimarySwaps[i];
        this.swapElementPrimaryMaterialsInPlace(
          swap.elementId,
          swap.customMaterial,
          swap.ownerKey,
        );
      }
      this.lastPaletteRef = blueprint.palette;
      this.lastMaterialOverridesRef = studioState.materialOverrides;
      const nextSlotColorMask = Object.entries(this.lastMergedSlotOverrides)
        .filter(([, ov]) => hasMaterialColorOverrideOrDisabled(ov))
        .map(([slot]) => slot)
        .sort()
        .join(',');
      if (nextSlotColorMask !== this.lastSlotColorMask) {
        this.lastSlotColorMask = nextSlotColorMask;
        slotColorPresenceChanged = true;
      }
    }

    const lightingChanged = !lightingConfigsEqual(
      this.lastAppliedLighting,
      mergedLighting,
    );
    if (lightingChanged) {
      this.materialLibrary.setHandPaintStrength(mergedLighting.handPaintStrength);
      this.materialLibrary.setHandPaintStyle(mergedLighting.handPaintStyle ?? 'combo');
      this.materialLibrary.setPainterlyLightingConfig(mergedLighting);
      if (!isNewBuilding) {
        this.activateInteractiveAoHalfRes();
      }
    }

    // 3. Whole-building Y-axis rotation in place (0 geometry rebuilds, 0 bounds traversal!)
    const nextRotDeg = Number.isFinite(studioState.buildingRotationY)
      ? studioState.buildingRotationY
      : 0;
    let rotChanged = false;
    let frameRectDirty = isNewBuilding || lightingChanged;
    if (nextRotDeg !== this.buildingRotationYDeg || isNewBuilding) {
      this.buildingRotationYDeg = nextRotDeg;
      this.buildingRoot.rotation.y = THREE.MathUtils.degToRad(nextRotDeg);
      this.buildingRoot.updateMatrixWorld(true);
      this.materialLibrary.setBuildingRotationY(nextRotDeg);
      // Invalidate exact camera-fit bounds lazily; keep rotation-invariant shadow bounds intact!
      this.cachedBuildingBounds = null;
      this.hoverBoxesDirty = true;
      this.markShadowMapDirty();
      rotChanged = true;
      frameRectDirty = true;
      if (!isNewBuilding) {
        this.activateInteractiveAoHalfRes();
      }
    }

    // 4. Backdrop, Grid, Camera Preset & Lock (only mutate when actually changed)
    if (studioState.backdrop !== this.backdropMode) {
      this.setBackdrop(studioState.backdrop);
    }
    if (studioState.showGrid !== this.gridVisible) {
      this.setGridVisible(studioState.showGrid);
    }
    const nextPreset: CameraPreset = studioState.camera.preset ?? 'trimetric_25_50';
    if (nextPreset !== this.cameraRig.preset) {
      this.cameraRig.setPreset(nextPreset);
      frameRectDirty = true;
    }
    if (studioState.camera.locked !== this.cameraRig.isLocked) {
      this.cameraRig.setLocked(studioState.camera.locked);
      frameRectDirty = true;
    }
    const unlockedCamSig =
      studioState.camera.locked === false && studioState.camera.position
        ? `${studioState.camera.position.join(',')}|${(studioState.camera.target ?? []).join(',')}|${studioState.camera.zoom ?? 1}`
        : '';
    if (unlockedCamSig && (unlockedCamSig !== this.lastUnlockedCameraSig || isNewBuilding)) {
      this.cameraRig.setFrustumHeight(10);
      this.cameraRig.applyState(studioState.camera);
      this.lastUnlockedCameraSig = unlockedCamSig;
      frameRectDirty = true;
    } else if (!unlockedCamSig) {
      this.lastUnlockedCameraSig = '';
    }

    // Update footprint grid only if footprint dimensions changed
    const footprintKey = `${blueprint.footprint.width}x${blueprint.footprint.depth}`;
    if (footprintKey !== this.lastFootprintKey) {
      this.scene.remove(this.referenceGrid);
      disposeObject3D(this.referenceGrid);
      this.referenceGrid = createReferenceGrid(
        blueprint.footprint.width,
        blueprint.footprint.depth,
      );
      this.referenceGrid.visible = this.gridVisible;
      updateReferenceGridCenter(
        this.referenceGrid,
        this.cameraRig.controls.target.x,
        this.cameraRig.controls.target.z,
        this.backdropMode,
      );
      this.scene.add(this.referenceGrid);
      this.lastFootprintKey = footprintKey;
    }

    // 5. Incremental Element Reconciler (SKIPPED COMPLETELY on material/lighting/rotation-only ticks & warm cache hits!)
    let geometryBoundsChanged = isNewBuilding && !switchedFromCache;
    let nonScatterGeometryChanged = isNewBuilding && !switchedFromCache;
    let handPaintAoDirty = isNewBuilding && !switchedFromCache;
    let selectedGroupSwapped = false;
    const dirtyAoElementIds = new Set<string>();
    let fullAoRecompute = isNewBuilding && !switchedFromCache;

    if (elementsStructureChanged || detailChanged || slotColorPresenceChanged) {
      const loadGen = this.buildingLoadGeneration;
      this.markAsyncAssetStart();
      try {
      const elements = this.lastMergedElements;
      const liveIds = elementsStructureChanged ? new Set<string>() : null;
      const liveParamsSigById = elementsStructureChanged
        ? new Map<string, string>()
        : null;

      // Reconcile hierarchical group pivot containers (auto-categories + custom groups & subgroups)
      const liveGroups = this.lastEffectiveGroups;

      // Pass 1: ensure containers exist for every active effective group
      for (const [gid, grp] of Object.entries(liveGroups)) {
        let container = this.groupContainers.get(gid);
        if (!container) {
          const root = new THREE.Group();
          root.name = `user_group_${gid}`;
          root.userData.userGroupId = gid;
          const offset = new THREE.Group();
          offset.name = `user_group_offset_${gid}`;
          root.add(offset);
          this.buildingRoot.add(root);
          container = { root, offset, pivot: [...grp.pivot] as Vec3 };
          this.groupContainers.set(gid, container);
          if (gid === this.selectedGroupId || this.selectedGroupIds.includes(gid)) {
            selectedGroupSwapped = true;
          }
        }
      }

      // Pass 2: attach nested parent hierarchy & apply local pivot / TRS transforms
      for (const [gid, grp] of Object.entries(liveGroups)) {
        const container = this.groupContainers.get(gid)!;
        const desiredParent =
          grp.parentGroupId && this.groupContainers.has(grp.parentGroupId)
            ? this.groupContainers.get(grp.parentGroupId)!.offset
            : this.buildingRoot;
        if (container.root.parent !== desiredParent) {
          desiredParent.add(container.root);
          container.root.updateMatrixWorld(true);
          this.cachedBuildingBounds = null;
          geometryBoundsChanged = true;
          handPaintAoDirty = true;
          fullAoRecompute = true;
          frameRectDirty = true;
          if (gid === this.selectedGroupId || this.selectedGroupIds.includes(gid)) {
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
          this.cachedBuildingBounds = null;
          geometryBoundsChanged = true;
          handPaintAoDirty = true;
          fullAoRecompute = true;
          frameRectDirty = true;
        }
      }

      for (const [gid, container] of Array.from(this.groupContainers.entries())) {
        if (!liveGroups[gid]) {
          while (container.offset.children.length > 0) {
            this.buildingRoot.add(container.offset.children[0]);
          }
          container.root.parent?.remove(container.root);
          this.groupContainers.delete(gid);
          this.cachedBuildingBounds = null;
          geometryBoundsChanged = true;
          frameRectDirty = true;
          if (gid === this.selectedGroupId || this.selectedGroupIds.includes(gid)) {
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
        for (const [elId, active] of Array.from(this.activeElementGroups.entries())) {
          if (!incomingIds.has(elId)) {
            active.group.parent?.remove(active.group);
            this.activeElementGroups.delete(elId);
            this.cachedBuildingBounds = null;
            geometryBoundsChanged = true;
            handPaintAoDirty = true;
            dirtyAoElementIds.add(elId);
            frameRectDirty = true;
            if (elId === this.selectedElementId || this.selectedElementIds.includes(elId)) {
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
        const active = this.activeElementGroups.get(el.id);

        if (!visible) {
          if (active) {
            const selectedContainerOffset = this.selectedGroupId
              ? this.groupContainers.get(this.selectedGroupId)?.offset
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
            if (active.group.parent && active.group.parent !== this.buildingRoot) {
              this.buildingRoot.add(active.group);
              selectedGroupSwapped = selectedGroupSwapped || wasInSelectedGroup;
            }
            if (active.group.visible) {
              active.group.visible = false;
              this.cachedBuildingBounds = null;
              if (!isScatterEl) {
                nonScatterGeometryChanged = true;
                handPaintAoDirty = true;
                dirtyAoElementIds.add(el.id);
              }
              frameRectDirty = true;
              if (
                el.id === this.selectedElementId ||
                this.selectedElementIds.includes(el.id) ||
                (el.userGroupId && el.userGroupId === this.selectedGroupId) ||
                wasInSelectedGroup
              ) {
                selectedGroupSwapped = true;
              }
            }
          }
          return;
        }

        const detailBucket = getElementDetailBucket(el, clampedDetail);
        const paramsSig = this.computeElementParamsSig(el);
        if (liveParamsSigById) liveParamsSigById.set(el.id, paramsSig);
        const cacheKey = `${el.id}|${paramsSig}|${detailBucket}`;

        let targetGroup = this.elementGroupCache.get(cacheKey);
        if (!targetGroup) {
          const buildDetail = detailBucket === 'static' ? 100 : clampedDetail;
          targetGroup = buildElementObject(el, {
            detailLevel: buildDetail,
            palette: this.lastMergedPalette,
            materials: this.materialLibrary,
            materialOverrides: this.lastMergedSlotOverrides,
            footprint: blueprint.footprint,
            exclusionBoxes:
              el.type === 'foliage_scatter'
                ? this.getScatterLocalExclusionBoxes(el)
                : undefined,
            ivySurfaceSoup:
              el.type === 'ivy_scatter'
                ? this.ensureIvySurfaceSoup(false)
                : undefined,
            ivyTargetToLocal:
              el.type === 'ivy_scatter'
                ? this.getIvyTargetToLocalMatrix(el)
                : undefined,
            includeSubDetailNodes: true,
            onAsyncAssetStart: () => {
              if (this.disposed || loadGen !== this.buildingLoadGeneration) return;
              this.markAsyncAssetStart();
            },
            onAsyncAssetLoaded: () => {
              if (this.disposed || loadGen !== this.buildingLoadGeneration) return;
              this.pendingAsyncLoadedElementIds.add(el.id);
              this.finishAsyncAssetItem(loadGen);
            },
            onAsyncAssetFailed: () => {
              if (this.disposed || loadGen !== this.buildingLoadGeneration) return;
              this.finishAsyncAssetItem(loadGen);
            },
          });
          targetGroup.userData.subDetailNodes = collectSubDetailNodes(targetGroup);
          this.elementGroupCache.set(cacheKey, targetGroup);
          this.elementCacheMeta.set(cacheKey, { elementId: el.id, paramsSig });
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
          el.userGroupId && this.groupContainers.has(el.userGroupId)
            ? this.groupContainers.get(el.userGroupId)!.offset
            : this.buildingRoot;

        if (!active || active.group !== targetGroup) {
          if (active) {
            active.group.visible = false;
            active.group.parent?.remove(active.group);
          }
          desiredParent.add(targetGroup);
          this.activeElementGroups.set(el.id, { cacheKey, group: targetGroup });
          this.cachedBuildingBounds = null;
          if (!isScatterEl) {
            nonScatterGeometryChanged = true;
            handPaintAoDirty = true;
            dirtyAoElementIds.add(el.id);
          }
          frameRectDirty = true;
          if (elementsStructureChanged) geometryBoundsChanged = true;
          if (
            el.id === this.selectedElementId ||
            this.selectedElementIds.includes(el.id) ||
            (el.userGroupId && el.userGroupId === this.selectedGroupId)
          ) {
            selectedGroupSwapped = true;
          }
        } else if (targetGroup.parent !== desiredParent) {
          desiredParent.add(targetGroup);
          targetGroup.updateMatrixWorld(true);
          this.cachedBuildingBounds = null;
          geometryBoundsChanged = true;
          if (!isScatterEl) {
            nonScatterGeometryChanged = true;
            handPaintAoDirty = true;
            dirtyAoElementIds.add(el.id);
          }
          frameRectDirty = true;
          if (
            el.id === this.selectedElementId ||
            this.selectedElementIds.includes(el.id) ||
            (el.userGroupId && el.userGroupId === this.selectedGroupId)
          ) {
            selectedGroupSwapped = true;
          }
        }

        if (!targetGroup.visible) {
          targetGroup.visible = true;
          this.cachedBuildingBounds = null;
          if (!isScatterEl) {
            nonScatterGeometryChanged = true;
            handPaintAoDirty = true;
            dirtyAoElementIds.add(el.id);
          }
          frameRectDirty = true;
          if (
            el.id === this.selectedElementId ||
            this.selectedElementIds.includes(el.id) ||
            (el.userGroupId && el.userGroupId === this.selectedGroupId)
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
          this.cachedBuildingBounds = null;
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
        this.recomputeGroundExclusionBoxes();
        for (let i = 0; i < scatterIndices.length; i++) {
          reconcileElementAt(scatterIndices[i]);
        }
      }

      if (ivyIndices.length > 0) {
        this.ensureIvySurfaceSoup(nonScatterGeometryChanged || isNewBuilding);
        for (let i = 0; i < ivyIndices.length; i++) {
          reconcileElementAt(ivyIndices[i]);
        }
      }

      if (elementsStructureChanged && liveIds && liveParamsSigById) {
        // Unmount removed elements
        for (const [elId, active] of this.activeElementGroups.entries()) {
          if (!liveIds.has(elId)) {
            const wasScatter =
              active.group.userData?.elementType === 'foliage_scatter' ||
              active.group.userData?.elementType === 'ivy_scatter';
            active.group.parent?.remove(active.group);
            this.activeElementGroups.delete(elId);
            this.cachedBuildingBounds = null;
            geometryBoundsChanged = true;
            if (!wasScatter) {
              nonScatterGeometryChanged = true;
              handPaintAoDirty = true;
              dirtyAoElementIds.add(elId);
            }
            frameRectDirty = true;
            if (elId === this.selectedElementId || this.selectedElementIds.includes(elId)) {
              selectedGroupSwapped = true;
            }
          }
        }

        // Prune cache entries whose element was deleted or whose params changed
        for (const [cacheKey, meta] of this.elementCacheMeta.entries()) {
          const liveSig = liveParamsSigById.get(meta.elementId);
          const isGone = !liveIds.has(meta.elementId);
          const paramsChanged = liveSig !== undefined && liveSig !== meta.paramsSig;
          if (isGone || paramsChanged) {
            const group = this.elementGroupCache.get(cacheKey);
            if (group) {
              group.parent?.remove(group);
              disposeObject3D(group);
            }
            this.elementGroupCache.delete(cacheKey);
            this.elementCacheMeta.delete(cacheKey);
          }
        }

        // Schedule idle pre-warming for all remaining discrete detail buckets!
        this.enqueueDetailBucketPrewarm(elements);
      }

      this.lastBlueprintRef = blueprint;
      this.lastElementOverridesRef = studioState.elementOverrides;
      this.lastGroupsRef = studioState.groups;
      this.lastUserAddedRef = studioState.userAddedElements;
      this.lastDetailLevel = clampedDetail;
      } finally {
        this.finishAsyncAssetItem(loadGen);
      }
    }

    if (this.forceTransformReconcile) {
      this.forceTransformReconcile = false;
      this.cachedBuildingBounds = null;
      geometryBoundsChanged = true;
      nonScatterGeometryChanged = true;
      handPaintAoDirty = true;
      fullAoRecompute = true;
      frameRectDirty = true;
    }

    // 5a. Whole-building continuous Space Warp deformation (GPU vertex shader = ~0.05ms, 100x-1000x faster!)
    const mergedBuildingDeform = resolveMergedDeform(blueprint, studioState.buildingDeform);
    const buildingDeformChanged = !deformConfigsEqual(
      this.lastAppliedBuildingDeform,
      mergedBuildingDeform,
    );
    const buildingDeformActive = isDeformActive(mergedBuildingDeform);
    const needsDeformSync =
      buildingDeformChanged ||
      (buildingDeformActive &&
        (nonScatterGeometryChanged || !this.lastBuildingDeformBounds));

    if (needsDeformSync) {
      if (buildingDeformActive) {
        // 1. Subdivide ONLY newly-added/unchecked long-edge meshes once (preserves aHandPaintAO!)
        ensureBuildingDeformSubdivision(this.buildingRoot, mergedBuildingDeform);
        // 2. O(meshes) AABB bounds (~0.04ms instead of scanning ~1M vertices!)
        const bounds = computeBuildingDeformBoundsFast(this.buildingRoot);
        this.lastBuildingDeformBounds = bounds;
        // 3. O(1) shared GPU uniform update (~0.005ms!) — instant 120 FPS silhouette warping!
        this.materialLibrary.setBuildingDeform(mergedBuildingDeform, bounds);
        // 4. Attach GPU-deformed shadow depth material & prevent frustum pop-out on warped meshes
        this.syncGpuDeformMeshHooks(true);
        // 5. Fallback CPU deform ONLY for rare non-stylized meshes (e.g. imported GLBs)
        applyBuildingDeform(this.buildingRoot, mergedBuildingDeform, {
          skipGpuDeformedMeshes: true,
          boundsOverride: bounds,
        });
        this.buildingRoot.userData.gpuBuildingDeform = bounds
          ? {
              bounds,
              config: normalizeDeformConfig(mergedBuildingDeform, DEFAULT_DEFORM.yStart),
            }
          : null;
      } else {
        this.lastBuildingDeformBounds = null;
        this.materialLibrary.setBuildingDeform(null, null);
        this.syncGpuDeformMeshHooks(false);
        applyBuildingDeform(this.buildingRoot, mergedBuildingDeform, {
          skipGpuDeformedMeshes: true,
        });
        this.buildingRoot.userData.gpuBuildingDeform = null;
      }

      this.lastAppliedBuildingDeform = { ...mergedBuildingDeform };
      this.lastBuildingDeformActive = buildingDeformActive;
      this.cachedBuildingBounds = null;
      this.cachedRotationInvariantBounds = null;
      geometryBoundsChanged = true;
      frameRectDirty = true;
      if (isNewBuilding) {
        handPaintAoDirty = true;
        fullAoRecompute = true;
      } else if (buildingDeformChanged) {
        this.activateInteractiveAoHalfRes();
      }
    }

    if (geometryBoundsChanged || handPaintAoDirty || detailChanged) {
      this.hoverBoxesDirty = true;
      this.markShadowMapDirty();
    }

    // 5b. Independent Geometry-Driven Hand-Paint Crevice/Joint AO (incremental for dirty elements!)
    if (handPaintAoDirty) {
      if (this.deformAoTimerId !== null) {
        clearTimeout(this.deformAoTimerId);
        this.deformAoTimerId = null;
      }
      applyBuildingHandPaintAO(
        this.buildingRoot,
        false,
        !fullAoRecompute && dirtyAoElementIds.size > 0 ? dirtyAoElementIds : undefined,
      );
      this.rebuildLocalLights();
      this.vfxUpdaters = [];
      for (const entry of this.activeElementGroups.values()) {
        if (typeof entry.group.userData?.vfxUpdate === 'function' && entry.group.visible) {
          this.vfxUpdaters.push(entry.group.userData.vfxUpdate as (timeSec: number) => void);
        }
      }
      this.lastRenderedVfxFrame = -1;
    }

    // 5c. Sync VFX playback pause & chosen 24 FPS render frame
    const nextVfxPaused = Boolean(studioState.vfxPaused);
    const nextVfxFrame = Math.max(0, Math.min(47, Math.round(studioState.vfxFrame ?? 0)));
    if (
      nextVfxPaused !== this.vfxPaused ||
      nextVfxFrame !== this.vfxFrame ||
      this.lastRenderedVfxFrame === -1
    ) {
      this.vfxPaused = nextVfxPaused;
      this.vfxFrame = nextVfxFrame;
      if (this.vfxUpdaters.length > 0 && this.vfxPaused) {
        this.lastVfxTickMs = null;
        const tSec = this.vfxFrame / 24;
        for (let i = 0; i < this.vfxUpdaters.length; i++) {
          this.vfxUpdaters[i](tSec);
        }
        this.lastRenderedVfxFrame = this.vfxFrame;
      } else {
        this.lastVfxTickMs =
          typeof performance !== 'undefined' ? performance.now() : Date.now();
        this.lastRenderedVfxFrame = -1;
      }
    }

    if (selectedGroupSwapped) {
      this.refreshSelectionVisuals();
    } else if ((geometryBoundsChanged || rotChanged) && this.selectionBox) {
      this.selectionBox.update();
      for (let i = 0; i < this.extraSelectionBoxes.length; i++) {
        this.extraSelectionBoxes[i].update();
      }
    }

    if (
      this.hoveredElementId &&
      (elementsStructureChanged || detailChanged || slotColorPresenceChanged)
    ) {
      this.refreshHoverVisuals();
    }

    if (geometryBoundsChanged || switchedFromCache) {
      this.cachedRotationInvariantBounds = null;
      const b = this.getShadowBounds();
      this.materialLibrary.setBuildingHeight(Math.max(1.0, b.max.y - b.min.y));
    }

    // 6. Update Lighting & N8AO ONLY when lighting actually changed or geometry structure changed!
    // (Skipped on Y-rotation, detailLevel, and material-only ticks!)
    if (lightingChanged) {
      this.applyLightingAndAO(mergedLighting, this.getShadowBounds());
      this.lastAppliedLighting = { ...mergedLighting };
    } else if (geometryBoundsChanged) {
      if (this.lightingRig.applyConfig(mergedLighting, this.getShadowBounds())) {
        this.markShadowMapDirty();
      }
    }

    // Auto-fit locked camera cleanly when switching to a new building (preserve explicit unlocked pose)
    if (isNewBuilding && !(studioState.camera.locked === false && studioState.camera.position)) {
      this.cameraRig.resetToLocked(this.computeBuildingBounds(), 0.12);
      frameRectDirty = true;
    }

    if (frameRectDirty || geometryBoundsChanged) {
      this.markViewportFrameDirty();
    }

    if (elementsStructureChanged || detailChanged || isNewBuilding) {
      this.emitUsedMaterials();
    }

    this.syncVfxPointLightPadding();

    if (
      isNewBuilding &&
      this.shaderPrewarmStarted &&
      this.shaderPrewarmIndex < 6
    ) {
      this.schedulePrewarmCommonShaders(1200);
    }

    this.requestRender(1);
  }

  private syncVfxPointLightPadding(): void {
    syncVfxPointLightPaddingPool(
      this.buildingRoot,
      this.localLightsRig.group,
      this.vfxPaddingLights,
    );
  }

  private cancelShaderPrewarm(): void {
    this.shaderPrewarmGen++;
    if (this.shaderPrewarmTimerId !== null) {
      clearTimeout(this.shaderPrewarmTimerId);
      this.shaderPrewarmTimerId = null;
    }
  }

  private schedulePrewarmCommonShaders(delayMs: number): void {
    if (this.disposed || this.shaderPrewarmIndex >= 6) return;
    if (this.shaderPrewarmTimerId !== null) {
      clearTimeout(this.shaderPrewarmTimerId);
      this.shaderPrewarmTimerId = null;
    }
    const gen = this.shaderPrewarmGen;
    this.shaderPrewarmTimerId = setTimeout(() => {
      this.shaderPrewarmTimerId = null;
      void this.prewarmCommonShaders(gen);
    }, delayMs);
  }

  private async prewarmCommonShaders(gen: number): Promise<void> {
    if (this.disposed || gen !== this.shaderPrewarmGen || this.shaderPrewarmIndex >= 6) {
      return;
    }
    const rendererAny = this.renderer as unknown as {
      compileAsync?: (
        object: THREE.Object3D,
        camera: THREE.Camera,
        targetScene?: THREE.Scene,
      ) => Promise<THREE.Object3D>;
    };
    if (typeof rendererAny.compileAsync !== 'function') return;

    if (!this.prewarmMaterialLibrary) {
      this.prewarmMaterialLibrary = new StylizedMaterialLibrary(
        DEFAULT_PALETTE,
        this.sharedTexturePool,
      );
    }
    const prewarmLib = this.prewarmMaterialLibrary;
    const stepIndex = this.shaderPrewarmIndex++;

    const stepGroup = new THREE.Group();
    stepGroup.name = `__shader_prewarm_${stepIndex}__`;
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const vcBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    const vcCount = vcBoxGeo.getAttribute('position').count;
    vcBoxGeo.setAttribute(
      'color',
      new THREE.BufferAttribute(new Float32Array(vcCount * 3).fill(1), 3),
    );

    const ph = getPlaceholderPBRMaps();
    const attachPlaceholderPbr = (mat: THREE.MeshStandardMaterial) => {
      mat.map = ph.albedo;
      mat.normalMap = ph.normal;
      mat.roughnessMap = ph.roughness;
      mat.aoMap = ph.ao;
      mat.bumpMap = ph.bump;
      mat.needsUpdate = true;
    };

    try {
      let obj: THREE.Mesh | null = null;
      if (stepIndex === 0) {
        const mat = prewarmLib.getMaterial('wall');
        attachPlaceholderPbr(mat);
        obj = new THREE.Mesh(boxGeo, mat);
      } else if (stepIndex === 1) {
        const mat = prewarmLib.getMaterial('foliage', { doubleSided: true });
        attachPlaceholderPbr(mat);
        obj = new THREE.Mesh(boxGeo, mat);
      } else if (stepIndex === 2) {
        const mat = prewarmLib.getMaterial('stone', { vertexColors: true });
        attachPlaceholderPbr(mat);
        obj = new THREE.Mesh(vcBoxGeo, mat);
      } else if (stepIndex === 3) {
        const mat = prewarmLib.getMaterial('foliage', {
          vertexColors: true,
          alphaMap: getSharedLeafDabAlphaMap(),
          alphaTest: 0.42,
          doubleSided: true,
        });
        const inst = new THREE.InstancedMesh(vcBoxGeo, mat, 1);
        inst.setMatrixAt(0, new THREE.Matrix4());
        inst.instanceMatrix.needsUpdate = true;
        obj = inst;
      } else if (stepIndex === 4) {
        const mat = prewarmLib.getMaterial('glass', {
          transparent: true,
          opacity: 0.75,
        });
        obj = new THREE.Mesh(boxGeo, mat);
      } else if (stepIndex === 5) {
        const mat = prewarmLib.getMaterial('crystal');
        obj = new THREE.Mesh(boxGeo, mat);
      }

      if (obj) {
        obj.receiveShadow = true;
        obj.castShadow = true;
        stepGroup.add(obj);
        await rendererAny.compileAsync(
          stepGroup,
          this.cameraRig.camera,
          this.scene,
        );
      }
    } catch {
      // Safe fallback for partial/mock WebGL contexts
    } finally {
      boxGeo.dispose();
      vcBoxGeo.dispose();
      stepGroup.clear();
    }

    if (!this.disposed && gen === this.shaderPrewarmGen && this.shaderPrewarmIndex < 6) {
      this.schedulePrewarmCommonShaders(32);
    }
  }

  public emitUsedMaterials(): void {
    const slotCounts = new Map<MaterialSlotName, number>();
    for (const active of this.activeElementGroups.values()) {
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

    if (sig !== this.lastEmittedUsedSlotsSig) {
      this.lastEmittedUsedSlotsSig = sig;
      this.callbacks.onUsedMaterialsChange?.(slots, counts);
    }
  }

  public setHoveredMaterialSlot(slot: MaterialSlotName | null): void {
    if (this.hoveredMaterialSlot === slot) return;
    this.hoveredMaterialSlot = slot;
    this.materialLibrary.setHoveredMaterialSlot(slot);
    this.requestRender(1);
  }

  private rebuildLocalLights(): void {
    if (this.localLightsRig.group.parent !== this.buildingRoot) {
      this.buildingRoot.add(this.localLightsRig.group);
    }
    this.localLightsRig.rebuildFromBuilding(this.buildingRoot);
    const activeLighting =
      this.lastAppliedLighting ?? this.currentStudioState?.lighting ?? DEFAULT_LIGHTING;
    this.localLightsRig.setIntensityScale(activeLighting.localLightIntensity ?? 0);
  }

  private computeBuildingCameraDepthRange(): { depthNear: number; depthFar: number } {
    const bounds = this.computeBuildingBounds();
    if (bounds.isEmpty()) {
      return { depthNear: 0.32, depthFar: 0.68 };
    }
    const cam = this.cameraRig.camera;
    cam.updateMatrixWorld();
    const corner = new THREE.Vector3();
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let ix = 0; ix < 2; ix++) {
      for (let iy = 0; iy < 2; iy++) {
        for (let iz = 0; iz < 2; iz++) {
          corner.set(
            ix === 0 ? bounds.min.x : bounds.max.x,
            iy === 0 ? bounds.min.y : bounds.max.y,
            iz === 0 ? bounds.min.z : bounds.max.z,
          );
          corner.project(cam);
          const d = corner.z * 0.5 + 0.5;
          if (Number.isFinite(d)) {
            if (d < minZ) minZ = d;
            if (d > maxZ) maxZ = d;
          }
        }
      }
    }
    if (!Number.isFinite(minZ) || !Number.isFinite(maxZ) || maxZ - minZ < 1e-4) {
      return { depthNear: 0.32, depthFar: 0.68 };
    }
    return {
      depthNear: Math.max(0.01, Math.min(0.95, minZ)),
      depthFar: Math.max(minZ + 0.01, Math.min(0.99, maxZ)),
    };
  }

  private syncIllustrationPass(
    lighting: Partial<LightingConfig> | undefined,
    isExport: boolean,
  ): void {
    const sunDir = computeSunPosition(
      lighting?.sunAzimuth ?? DEFAULT_LIGHTING.sunAzimuth,
      lighting?.sunElevation ?? DEFAULT_LIGHTING.sunElevation,
      1.0,
    ).normalize();
    const { depthNear, depthFar } = this.computeBuildingCameraDepthRange();
    this.illustrationPass.setParams({
      inkOutlineStrength: lighting?.inkOutlineStrength ?? 0,
      inkOutlineColor: lighting?.inkOutlineColor ?? DEFAULT_LIGHTING.inkOutlineColor,
      ssgiBounceStrength: lighting?.ssgiBounceStrength ?? 0,
      atmosphereStrength: lighting?.atmosphereStrength ?? 0,
      atmosphereColor: lighting?.atmosphereColor ?? DEFAULT_LIGHTING.atmosphereColor,
      sunDirectionWorld: sunDir,
      depthNear,
      depthFar,
      aoDebugMode: this.aoDebugMode,
      isExport,
    });
  }

  private applyLightingAndAO(lighting: LightingConfig, bounds: THREE.Box3): void {
    this.renderer.toneMappingExposure = lighting.exposure;
    this.n8aoPass.configuration.aoRadius = lighting.aoRadius;
    this.n8aoPass.configuration.distanceFalloff = lighting.aoDistanceFalloff;
    this.n8aoPass.configuration.intensity = lighting.aoIntensity;
    const effectiveAoTint = this.aoDebugMode ? '#000000' : lighting.aoTint;
    if (effectiveAoTint !== this.lastAoTint) {
      this.n8aoPass.configuration.color = new THREE.Color(effectiveAoTint);
      this.lastAoTint = effectiveAoTint;
    }
    const nextAoMode = resolveAoDisplayMode(lighting.aoEnabled, this.aoDebugMode, false);
    if (nextAoMode !== this.lastAoDisplayMode) {
      this.n8aoPass.setDisplayMode(nextAoMode);
      this.lastAoDisplayMode = nextAoMode;
    }
    this.painterlyPass.setParams(
      lighting.kuwaharaStrength ?? 0,
      lighting.kuwaharaRadius ?? 3,
      this.aoDebugMode,
      false,
      lighting.brushEdgeBreakup ?? 0,
    );
    this.syncIllustrationPass(lighting, false);
    this.localLightsRig.setIntensityScale(lighting.localLightIntensity ?? 0);
    this.bloomPass.setParams(
      lighting.bloomEnabled ?? true,
      lighting.bloomStrength ?? DEFAULT_LIGHTING.bloomStrength,
      lighting.bloomThreshold ?? DEFAULT_LIGHTING.bloomThreshold,
      lighting.bloomRadius ?? DEFAULT_LIGHTING.bloomRadius,
      this.aoDebugMode,
    );
    if (this.lightingRig.applyConfig(lighting, bounds)) {
      this.markShadowMapDirty();
    }
  }

  public setAoDebugMode(enabled: boolean): void {
    if (enabled === this.aoDebugMode) return;
    this.aoDebugMode = enabled;
    const aoEnabled =
      this.lastAppliedLighting?.aoEnabled ??
      this.currentStudioState?.lighting.aoEnabled ??
      true;
    const tintHex = enabled
      ? '#000000'
      : (this.lastAppliedLighting?.aoTint ??
          this.currentStudioState?.lighting.aoTint ??
          DEFAULT_LIGHTING.aoTint);
    if (tintHex !== this.lastAoTint) {
      this.n8aoPass.configuration.color = new THREE.Color(tintHex);
      this.lastAoTint = tintHex;
    }
    const nextAoMode = resolveAoDisplayMode(aoEnabled, this.aoDebugMode, false);
    if (nextAoMode !== this.lastAoDisplayMode) {
      this.n8aoPass.setDisplayMode(nextAoMode);
      this.lastAoDisplayMode = nextAoMode;
    }
    const activeLighting = this.lastAppliedLighting ?? this.currentStudioState?.lighting;
    this.painterlyPass.setParams(
      activeLighting?.kuwaharaStrength ?? 0,
      activeLighting?.kuwaharaRadius ?? 3,
      this.aoDebugMode,
      false,
      activeLighting?.brushEdgeBreakup ?? 0,
    );
    this.syncIllustrationPass(activeLighting, false);
    this.bloomPass.setParams(
      activeLighting?.bloomEnabled ?? DEFAULT_LIGHTING.bloomEnabled,
      activeLighting?.bloomStrength ?? DEFAULT_LIGHTING.bloomStrength,
      activeLighting?.bloomThreshold ?? DEFAULT_LIGHTING.bloomThreshold,
      activeLighting?.bloomRadius ?? DEFAULT_LIGHTING.bloomRadius,
      this.aoDebugMode,
    );
    this.requestRender(1);
  }

  /**
   * Computes a rotation-invariant bounding box around the Y-axis so whole-building
   * Y-rotation (`0..360°`) NEVER requires re-traversing meshes or recomputing shadow frustums.
   */
  private getShadowBounds(): THREE.Box3 {
    if (this.cachedRotationInvariantBounds) {
      return this.cachedRotationInvariantBounds;
    }
    const exact = this.computeBuildingBounds();
    const maxAbsX = Math.max(Math.abs(exact.min.x), Math.abs(exact.max.x));
    const maxAbsZ = Math.max(Math.abs(exact.min.z), Math.abs(exact.max.z));
    const radialXZ = Math.hypot(maxAbsX, maxAbsZ);
    const invBox = new THREE.Box3(
      new THREE.Vector3(-radialXZ, exact.min.y, -radialXZ),
      new THREE.Vector3(radialXZ, exact.max.y, radialXZ),
    );
    this.cachedRotationInvariantBounds = invBox;
    return invBox;
  }

  private computeBuildingBounds(): THREE.Box3 {
    if (this.cachedBuildingBounds) {
      return this.cachedBuildingBounds;
    }

    this.buildingRoot.updateWorldMatrix(true, true);
    const box = new THREE.Box3();
    const meshBox = new THREE.Box3();
    let hasVisibleMesh = false;
    const useGpuDeform =
      this.lastBuildingDeformActive &&
      Boolean(this.lastBuildingDeformBounds) &&
      Boolean(this.lastAppliedBuildingDeform);
    const invRoot = useGpuDeform
      ? new THREE.Matrix4().copy(this.buildingRoot.matrixWorld).invert()
      : null;
    const toSpace = useGpuDeform ? new THREE.Matrix4() : null;
    const deformCfg =
      useGpuDeform && this.lastAppliedBuildingDeform
        ? normalizeDeformConfig(this.lastAppliedBuildingDeform, DEFAULT_DEFORM.yStart)
        : null;

    this.buildingRoot.traverseVisible((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
      const localBb = this.getMeshLocalBoundingBox(obj);
      if (!localBb) return;
      if (
        useGpuDeform &&
        !(obj instanceof THREE.InstancedMesh) &&
        !obj.userData?.isVfx &&
        isMeshGpuBuildingDeformed(obj) &&
        invRoot &&
        toSpace &&
        deformCfg &&
        this.lastBuildingDeformBounds
      ) {
        toSpace.multiplyMatrices(invRoot, obj.matrixWorld);
        expandBoxWithBuildingDeform(
          localBb,
          toSpace,
          this.buildingRoot.matrixWorld,
          this.lastBuildingDeformBounds,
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
      const w = this.currentBlueprint?.footprint.width ?? 4;
      const d = this.currentBlueprint?.footprint.depth ?? 4;
      box.set(
        new THREE.Vector3(-w / 2, 0, -d / 2),
        new THREE.Vector3(w / 2, 3, d / 2),
      );
    }

    this.cachedBuildingBounds = box;
    return box;
  }

  private findElementObject(elementId: string | null): THREE.Object3D | null {
    if (!elementId) return null;
    const active = this.activeElementGroups.get(elementId);
    if (active && active.group.visible) {
      return active.group;
    }
    return null;
  }

  private clearHoverOverlay(): void {
    if (!this.hoverOverlayGroup) return;
    this.scene.remove(this.hoverOverlayGroup);
    // Clear references WITHOUT disposing shared BufferGeometry owned by element meshes!
    this.hoverOverlayGroup.clear();
    this.hoverOverlayGroup = null;
  }

  private syncHoverOverlayMatrices(): void {
    if (!this.hoverOverlayGroup) return;
    this.buildingRoot.updateWorldMatrix(true, true);
    const children = this.hoverOverlayGroup.children;
    for (let i = 0; i < children.length; i++) {
      const overlay = children[i];
      const src = overlay.userData?.sourceMesh as THREE.Mesh | undefined;
      if (!src) {
        overlay.visible = false;
        continue;
      }
      let reachesRoot = false;
      let curr: THREE.Object3D | null = src;
      while (curr) {
        if (curr === this.buildingRoot) {
          reachesRoot = true;
          break;
        }
        curr = curr.parent;
      }
      if (!reachesRoot || !isObjectEffectivelyVisible(src)) {
        overlay.visible = false;
        continue;
      }
      overlay.visible = true;
      overlay.matrix.copy(src.matrixWorld);
      overlay.matrixWorld.copy(src.matrixWorld);
    }
  }

  private getHoverAccentHex(): { rim: string; fill: string; box: number } {
    if (this.backdropMode === 'dark') {
      return { rim: '#fbbf24', fill: '#f59e0b', box: 0xfbbf24 };
    }
    return { rim: '#f59e0b', fill: '#fbbf24', box: 0xf59e0b };
  }

  private clearBoxHelper(which: 'selection' | 'hover'): void {
    const current = which === 'selection' ? this.selectionBox : this.hoverBox;
    if (current) {
      this.scene.remove(current);
      current.geometry.dispose();
      (current.material as THREE.Material).dispose();
      if (which === 'selection') this.selectionBox = null;
      else this.hoverBox = null;
    }
    if (which === 'hover') {
      this.clearHoverOverlay();
    }
    if (which === 'selection' && this.extraSelectionBoxes.length > 0) {
      for (const extra of this.extraSelectionBoxes) {
        this.scene.remove(extra);
        extra.geometry.dispose();
        (extra.material as THREE.Material).dispose();
      }
      this.extraSelectionBoxes = [];
    }
  }

  private createSelectionBox(target: THREE.Object3D, color: number = 0x38bdf8): THREE.BoxHelper {
    const boxHelper = new THREE.BoxHelper(target, color);
    boxHelper.name = 'selection_box_helper';
    boxHelper.userData.isHelper = true;
    boxHelper.raycast = () => {};
    this.scene.add(boxHelper);
    return boxHelper;
  }

  private hasVisibleMeshDescendant(node: THREE.Object3D): boolean {
    if (!node.visible) return false;
    if (node instanceof THREE.Mesh) return true;
    for (let i = 0; i < node.children.length; i++) {
      if (this.hasVisibleMeshDescendant(node.children[i])) return true;
    }
    return false;
  }

  private refreshSelectionVisuals(): void {
    this.clearBoxHelper('selection');

    // 1a. Multi-group selection (2+ groups selected via Ctrl/Shift+Click) -> BoxHelper on EVERY selected group!
    if (this.selectedGroupIds.length > 1) {
      for (const gid of this.selectedGroupIds) {
        const container = this.groupContainers.get(gid);
        if (!container || !this.hasVisibleMeshDescendant(container.offset)) continue;
        const box = this.createSelectionBox(container.root, 0x38bdf8);
        if (!this.selectionBox) {
          this.selectionBox = box;
        } else {
          this.extraSelectionBoxes.push(box);
        }
      }
      this.transformControls.detach();
      this.transformHelper.visible = false;
      return;
    }

    // 1b. Single category group or custom group/subgroup selected -> unified bounding box + group pivot TransformControls!
    if (this.selectedGroupId) {
      const container = this.groupContainers.get(this.selectedGroupId);
      const hasVisibleMember =
        container && this.hasVisibleMeshDescendant(container.offset);
      if (!container || !hasVisibleMember) {
        this.transformControls.detach();
        this.transformHelper.visible = false;
        return;
      }
      this.selectionBox = this.createSelectionBox(container.root, 0x38bdf8);
      if (this.transformMode !== 'select') {
        this.transformControls.setMode(this.transformMode);
        this.transformControls.attach(container.root);
        this.transformHelper.visible = true;
      } else {
        this.transformControls.detach();
        this.transformHelper.visible = false;
      }
      return;
    }

    // 2. Multi-selection (2+ ungrouped/mixed elements) -> highlight every selected mesh
    if (this.selectedElementIds.length > 1) {
      for (const id of this.selectedElementIds) {
        const obj = this.findElementObject(id);
        if (!obj) continue;
        const box = this.createSelectionBox(obj, 0x38bdf8);
        if (!this.selectionBox) {
          this.selectionBox = box;
        } else {
          this.extraSelectionBoxes.push(box);
        }
      }
      this.transformControls.detach();
      this.transformHelper.visible = false;
      return;
    }

    // 3. Single element selected (either standalone or drilled-down inside a group)
    const singleId = this.selectedElementIds[0] ?? this.selectedElementId;
    const selectedObj = this.findElementObject(singleId);

    if (!selectedObj) {
      this.transformControls.detach();
      this.transformHelper.visible = false;
      return;
    }

    this.selectionBox = this.createSelectionBox(selectedObj, 0x38bdf8);

    if (this.transformMode !== 'select') {
      this.transformControls.setMode(this.transformMode);
      this.transformControls.attach(selectedObj);
      this.transformHelper.visible = true;
    } else {
      this.transformControls.detach();
      this.transformHelper.visible = false;
    }
  }

  private refreshHoverVisuals(): void {
    this.clearBoxHelper('hover');
    if (
      !this.hoveredElementId ||
      this.hoveredElementId === this.selectedElementId ||
      this.selectedElementIds.includes(this.hoveredElementId) ||
      this.isDraggingGizmo ||
      this.isDraggingSun
    ) {
      return;
    }
    const hoverObj = this.findElementObject(this.hoveredElementId);
    if (!hoverObj) return;

    const accent = this.getHoverAccentHex();
    this.hoverOverlayMaterial.uniforms.uRimColor.value.set(accent.rim);
    this.hoverOverlayMaterial.uniforms.uFillColor.value.set(accent.fill);

    // Lightweight Fresnel rim-overlay meshes sharing BufferGeometry (zero bleed onto sibling meshes!)
    this.buildingRoot.updateWorldMatrix(true, true);
    const overlayGroup = new THREE.Group();
    overlayGroup.name = 'hover_rim_overlay';
    overlayGroup.userData.isHelper = true;
    overlayGroup.matrixAutoUpdate = false;

    hoverObj.traverseVisible((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
      if (obj instanceof THREE.InstancedMesh) {
        const inst = new THREE.InstancedMesh(
          obj.geometry,
          this.hoverOverlayMaterial,
          obj.count,
        );
        inst.instanceMatrix = obj.instanceMatrix;
        inst.matrixAutoUpdate = false;
        inst.matrix.copy(obj.matrixWorld);
        inst.matrixWorld.copy(obj.matrixWorld);
        inst.frustumCulled = false;
        inst.raycast = () => {};
        inst.renderOrder = 20;
        inst.userData.sourceMesh = obj;
        inst.userData.isHelper = true;
        overlayGroup.add(inst);
      } else {
        const mesh = new THREE.Mesh(obj.geometry, this.hoverOverlayMaterial);
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(obj.matrixWorld);
        mesh.matrixWorld.copy(obj.matrixWorld);
        mesh.frustumCulled = false;
        mesh.raycast = () => {};
        mesh.renderOrder = 20;
        mesh.userData.sourceMesh = obj;
        mesh.userData.isHelper = true;
        overlayGroup.add(mesh);
      }
    });

    if (overlayGroup.children.length > 0) {
      this.hoverOverlayGroup = overlayGroup;
      this.scene.add(overlayGroup);
    }

    const helper = new THREE.BoxHelper(hoverObj, accent.box);
    helper.name = 'hover_box_helper';
    helper.userData.isHelper = true;
    helper.raycast = () => {};
    const mat = helper.material as THREE.LineBasicMaterial;
    mat.transparent = true;
    mat.opacity = 0.9;
    this.hoverBox = helper;
    this.scene.add(helper);
  }

  public setHoveredElement(elementId: string | null): void {
    if (this.hoveredElementId === elementId) return;
    this.hoveredElementId = elementId;
    this.renderer.domElement.style.cursor = elementId ? 'pointer' : 'default';
    this.refreshHoverVisuals();
    this.requestRender(1);
  }

  public setSelection(
    selectedElementIds: string[],
    selectedGroupId: string | null = null,
    selectedGroupIds?: string[],
  ): void {
    const nextGroupIds = selectedGroupIds
      ? [...selectedGroupIds]
      : selectedGroupId
        ? [selectedGroupId]
        : [];
    const nextSingleGroupId =
      nextGroupIds.length === 1
        ? nextGroupIds[0]
        : nextGroupIds.length === 0
          ? selectedGroupId
          : null;
    const nextPrimary =
      nextGroupIds.length > 0
        ? null
        : selectedElementIds.length > 0
          ? selectedElementIds[selectedElementIds.length - 1]
          : null;
    const sameIds =
      selectedElementIds.length === this.selectedElementIds.length &&
      selectedElementIds.every((id, idx) => id === this.selectedElementIds[idx]);
    const sameGroups =
      nextGroupIds.length === this.selectedGroupIds.length &&
      nextGroupIds.every((gid, idx) => gid === this.selectedGroupIds[idx]);
    if (
      sameIds &&
      sameGroups &&
      nextSingleGroupId === this.selectedGroupId &&
      nextPrimary === this.selectedElementId &&
      (selectedElementIds.length === 0 && nextGroupIds.length === 0
        ? true
        : this.selectionBox !== null)
    ) {
      return;
    }
    this.selectedElementIds = [...selectedElementIds];
    this.selectedGroupIds = nextGroupIds;
    this.selectedGroupId = nextSingleGroupId;
    this.selectedElementId = nextPrimary;
    this.refreshSelectionVisuals();
    this.refreshHoverVisuals();
    this.requestRender(1);
  }

  public setSelectedElement(elementId: string | null): void {
    this.setSelection(elementId ? [elementId] : [], null);
  }

  public setTransformMode(mode: TransformMode): void {
    if (mode === this.transformMode) return;
    this.transformMode = mode;
    this.refreshSelectionVisuals();
    this.requestRender(1);
  }

  public setSnapSettings(
    enabled: boolean,
    translateStep: number = 0.25,
    rotateDeg: number = 15,
  ): void {
    this.transformControls.setTranslationSnap(enabled ? translateStep : null);
    this.transformControls.setRotationSnap(
      enabled ? THREE.MathUtils.degToRad(rotateDeg) : null,
    );
    this.transformControls.setScaleSnap(enabled ? 0.05 : null);
  }

  public setCameraLocked(locked: boolean): void {
    if (locked === this.cameraRig.isLocked) return;
    this.cameraRig.setLocked(locked);
    this.emitCameraState();
    this.markViewportFrameDirty();
    this.requestRender(1);
  }

  public setCameraPreset(preset: CameraPreset, fit: boolean = false): void {
    if (preset === this.cameraRig.preset && !fit) return;
    this.cameraRig.setPreset(
      preset,
      fit ? this.computeBuildingBounds() : undefined,
      0.12,
    );
    this.emitCameraState();
    this.markViewportFrameDirty();
    this.requestRender(1);
  }

  public setBuildingRotationY(degrees: number): void {
    const safeDeg = Number.isFinite(degrees) ? degrees : 0;
    if (safeDeg === this.buildingRotationYDeg) return;
    this.buildingRotationYDeg = safeDeg;
    this.buildingRoot.rotation.y = THREE.MathUtils.degToRad(safeDeg);
    this.buildingRoot.updateMatrixWorld(true);
    this.materialLibrary.setBuildingRotationY(safeDeg);
    // Invalidate exact camera-fit bounds lazily; rotation-invariant shadow bounds stay valid!
    this.cachedBuildingBounds = null;
    this.hoverBoxesDirty = true;
    this.markShadowMapDirty();
    this.activateInteractiveAoHalfRes();
    if (this.selectionBox) {
      this.selectionBox.update();
    }
    this.markViewportFrameDirty();
    this.requestRender(1);
  }

  public resetCameraToLocked(fit: boolean = true): void {
    this.cameraRig.resetToLocked(
      fit ? this.computeBuildingBounds() : undefined,
      0.12,
    );
    this.emitCameraState();
    this.markViewportFrameDirty();
    this.requestRender(1);
  }

  public fitCameraToBuilding(): void {
    this.cameraRig.fitToBox(this.computeBuildingBounds(), 0.12);
    this.emitCameraState();
    this.markViewportFrameDirty();
    this.requestRender(1);
  }

  public setGridVisible(visible: boolean): void {
    this.gridVisible = visible;
    this.referenceGrid.visible = visible;
    this.requestRender(1);
  }

  public setSunGizmoVisible(visible: boolean): void {
    this.sunGizmoVisible = visible;
    this.lightingRig.setSunGizmoVisible(visible);
    this.requestRender(1);
  }

  public setBackdrop(mode: BackdropMode): void {
    this.backdropMode = mode;
    if (mode === 'white') {
      // Bright studio white under AgX while preserving soft lavender ShadowMaterial visibility
      const whiteCol = new THREE.Color(2.4, 2.4, 2.4);
      this.scene.background = whiteCol;
      this.bloomPass.setBackdropColor(whiteCol);
    } else if (mode === 'cream') {
      // Warm HDR cream maps through AgXToneMapping to soft bright cream
      const creamCol = new THREE.Color(2.35, 2.12, 1.78);
      this.scene.background = creamCol;
      this.bloomPass.setBackdropColor(creamCol);
    } else if (mode === 'dark') {
      this.scene.background = new THREE.Color('#161922');
      this.bloomPass.setBackdropColor(null);
    } else {
      if (!this.checkerboardBgTexture && typeof document !== 'undefined') {
        this.checkerboardBgTexture = createCheckerboardBackgroundTexture();
      }
      if (this.checkerboardBgTexture) {
        const w = Math.max(1, this.container.clientWidth);
        const h = Math.max(1, this.container.clientHeight);
        this.checkerboardBgTexture.repeat.set(
          Math.max(8, Math.round(w / 32)),
          Math.max(8, Math.round(h / 32)),
        );
      }
      this.scene.background =
        this.checkerboardBgTexture ?? new THREE.Color('#d8dce3');
      this.bloomPass.setBackdropColor(new THREE.Color('#d8dce3'));
    }
    updateReferenceGridCenter(
      this.referenceGrid,
      this.cameraRig.controls.target.x,
      this.cameraRig.controls.target.z,
      mode,
    );
    const accent = this.getHoverAccentHex();
    this.hoverOverlayMaterial.uniforms.uRimColor.value.set(accent.rim);
    this.hoverOverlayMaterial.uniforms.uFillColor.value.set(accent.fill);
    if (this.hoverBox) {
      (this.hoverBox.material as THREE.LineBasicMaterial).color.setHex(accent.box);
    }
    this.requestRender(1);
  }

  private getHelpersToHide(): THREE.Object3D[] {
    const list: THREE.Object3D[] = [
      this.referenceGrid,
      this.transformHelper,
      this.lightingRig.sunGizmo,
    ];
    if (this.selectionBox) list.push(this.selectionBox);
    if (this.extraSelectionBoxes.length > 0) list.push(...this.extraSelectionBoxes);
    if (this.hoverBox) list.push(this.hoverBox);
    if (this.hoverOverlayGroup) list.push(this.hoverOverlayGroup);
    return list;
  }

  /**
   * Computes the exact 1:1 PNG export viewfinder rectangle in live CSS viewport pixels,
   * matching `AlphaExporter.ts` 1:1 for both `autofit` and `viewport` framing modes.
   */
  public getExportFrameRect(options: ExportOptions): ViewfinderFrameRect | null {
    if (this.disposed) return null;
    const viewportWidth =
      this.renderer.domElement.clientWidth || this.container.clientWidth;
    const viewportHeight =
      this.renderer.domElement.clientHeight || this.container.clientHeight;
    if (viewportWidth <= 0 || viewportHeight <= 0) return null;

    const sunDirection = this.lightingRig.sunLight.position
      .clone()
      .sub(this.lightingRig.sunLight.target.position)
      .normalize();

    return computeExportFrameRect({
      buildingRoot: this.buildingRoot,
      liveCamera: this.cameraRig.camera,
      liveTarget: this.cameraRig.controls.target,
      livePreset: this.cameraRig.preset,
      isCameraLocked: this.cameraRig.isLocked,
      cameraDistance: this.cameraRig.distance,
      sunDirection,
      viewportWidth,
      viewportHeight,
      options,
    });
  }

  public async exportPng(options: ExportOptions): Promise<string> {
    if (this.aoIdleTimerId !== null) {
      clearTimeout(this.aoIdleTimerId);
      this.aoIdleTimerId = null;
    }
    this.n8aoPass.configuration.halfRes = false;
    if (this.deformAoTimerId !== null) {
      clearTimeout(this.deformAoTimerId);
      this.deformAoTimerId = null;
      applyBuildingHandPaintAO(this.buildingRoot);
    }
    if (this.vfxUpdaters.length > 0) {
      const exportTimeSec = this.vfxFrame / 24;
      for (let i = 0; i < this.vfxUpdaters.length; i++) {
        this.vfxUpdaters[i](exportTimeSec);
      }
      this.lastRenderedVfxFrame = this.vfxFrame;
    }
    const activeLighting =
      this.lastAppliedLighting ?? this.currentStudioState?.lighting ?? DEFAULT_LIGHTING;
    const aoEnabled = activeLighting.aoEnabled ?? true;
    const normalTint = activeLighting.aoTint ?? DEFAULT_LIGHTING.aoTint;
    const exportAoMode = resolveAoDisplayMode(aoEnabled, this.aoDebugMode, true);
    const liveAoMode = resolveAoDisplayMode(aoEnabled, this.aoDebugMode, false);
    if (exportAoMode !== this.lastAoDisplayMode) {
      this.n8aoPass.setDisplayMode(exportAoMode);
      this.lastAoDisplayMode = exportAoMode;
    }
    if (this.aoDebugMode && normalTint !== this.lastAoTint) {
      this.n8aoPass.configuration.color = new THREE.Color(normalTint);
      this.lastAoTint = normalTint;
    }
    this.painterlyPass.setParams(
      activeLighting.kuwaharaStrength ?? 0,
      activeLighting.kuwaharaRadius ?? 3,
      this.aoDebugMode,
      true,
      activeLighting.brushEdgeBreakup ?? 0,
    );
    this.syncIllustrationPass(activeLighting, true);
    this.bloomPass.setParams(
      activeLighting.bloomEnabled ?? DEFAULT_LIGHTING.bloomEnabled,
      activeLighting.bloomStrength ?? DEFAULT_LIGHTING.bloomStrength,
      activeLighting.bloomThreshold ?? DEFAULT_LIGHTING.bloomThreshold,
      activeLighting.bloomRadius ?? DEFAULT_LIGHTING.bloomRadius,
      this.aoDebugMode,
      true,
    );

    const prevHoverSlot = this.hoveredMaterialSlot;
    this.materialLibrary.setHoveredMaterialSlot(null);

    let dataUrl: string;
    try {
      dataUrl = await captureSquareAlphaPNG({
        renderer: this.renderer,
        composer: this.composer,
        scene: this.scene,
        cameraRig: this.cameraRig,
        lightingRig: this.lightingRig,
        buildingRoot: this.buildingRoot,
        helpersToHide: this.getHelpersToHide(),
        options,
        bloomPass: this.bloomPass,
        illustrationPass: this.illustrationPass,
      });
    } finally {
      this.materialLibrary.setHoveredMaterialSlot(prevHoverSlot);
      if (liveAoMode !== this.lastAoDisplayMode) {
        this.n8aoPass.setDisplayMode(liveAoMode);
        this.lastAoDisplayMode = liveAoMode;
      }
      const restoreTint = this.aoDebugMode ? '#000000' : normalTint;
      if (restoreTint !== this.lastAoTint) {
        this.n8aoPass.configuration.color = new THREE.Color(restoreTint);
        this.lastAoTint = restoreTint;
      }
      this.painterlyPass.setParams(
        activeLighting.kuwaharaStrength ?? 0,
        activeLighting.kuwaharaRadius ?? 3,
        this.aoDebugMode,
        false,
        activeLighting.brushEdgeBreakup ?? 0,
      );
      this.syncIllustrationPass(activeLighting, false);
      this.bloomPass.setParams(
        activeLighting.bloomEnabled ?? DEFAULT_LIGHTING.bloomEnabled,
        activeLighting.bloomStrength ?? DEFAULT_LIGHTING.bloomStrength,
        activeLighting.bloomThreshold ?? DEFAULT_LIGHTING.bloomThreshold,
        activeLighting.bloomRadius ?? DEFAULT_LIGHTING.bloomRadius,
        this.aoDebugMode,
        false,
      );
    }
    this.requestRender(1);
    return dataUrl;
  }

  public async exportGlb(): Promise<ArrayBuffer> {
    if (this.deformAoTimerId !== null) {
      clearTimeout(this.deformAoTimerId);
      this.deformAoTimerId = null;
      applyBuildingHandPaintAO(this.buildingRoot);
    }
    this.buildingRoot.updateMatrixWorld(true);
    return exportObject3DToGlb(this.buildingRoot);
  }

  public async exportOrthoViews(options: {
    resolution: ExportResolution;
    imageName?: string;
    onProgress?: (step: number, total: number, label: string) => void;
  }): Promise<{
    atlasDataUrl: string;
    metadataJson: string;
    cols: number;
    rows: number;
    width: number;
    height: number;
    tileSize: number;
    views: Array<{
      view: 'front' | 'rear' | 'left' | 'right' | 'top';
      label: string;
      dataUrl: string;
    }>;
  }> {
    const captureRes = validateExportResolution(options.resolution);
    const tileSize = captureRes > 1024 ? 1024 : captureRes;
    const specs: Array<{ view: 'front' | 'rear' | 'left' | 'right' | 'top'; label: string }> = [
      { view: 'front', label: 'Спереди' },
      { view: 'rear', label: 'Сзади' },
      { view: 'left', label: 'Слева' },
      { view: 'right', label: 'Справа' },
      { view: 'top', label: 'Сверху' },
    ];
    const views: Array<{
      view: 'front' | 'rear' | 'left' | 'right' | 'top';
      label: string;
      dataUrl: string;
    }> = [];

    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i];
      options.onProgress?.(i + 1, specs.length, spec.label);
      const dataUrl = await this.capturePreview(captureRes, spec.view, true);
      views.push({ view: spec.view, label: spec.label, dataUrl });
    }

    const packed = await packGridAtlas(
      views.map((v) => ({ label: v.view, dataUrl: v.dataUrl })),
      tileSize,
      3,
    );
    const slug = this.currentBlueprint?.slug ?? 'building';
    const imageName = options.imageName ?? `${slug}_ortho_5views_${tileSize}.png`;
    const metadata = buildOrthoViewsMetadata({
      image: imageName,
      tileSize,
      width: packed.width,
      height: packed.height,
      cols: packed.cols,
      rows: packed.rows,
      frames: packed.frames.map((frame, idx) => ({
        view: views[idx].view,
        label: views[idx].label,
        x: frame.x,
        y: frame.y,
        w: frame.w,
        h: frame.h,
      })),
    });

    return {
      atlasDataUrl: packed.atlasDataUrl,
      metadataJson: JSON.stringify(metadata, null, 2),
      cols: packed.cols,
      rows: packed.rows,
      width: packed.width,
      height: packed.height,
      tileSize,
      views,
    };
  }

  public async exportFourAngles(
    options: ExportOptions & {
      imageName?: string;
      onProgress?: (step: number, total: number, label: string) => void;
    },
  ): Promise<{
    atlasDataUrl: string;
    metadataJson: string;
    angles: Array<{ label: string; deg: number; dataUrl: string }>;
  }> {
    const prevRotationDeg = this.buildingRotationYDeg;
    const tileSize = validateExportResolution(options.resolution);
    const angleSpecs: ReadonlyArray<{ label: 'N' | 'E' | 'S' | 'W'; deg: number }> = [
      { label: 'N', deg: 0 },
      { label: 'E', deg: 90 },
      { label: 'S', deg: 180 },
      { label: 'W', deg: 270 },
    ];
    const angles: Array<{ label: string; deg: number; dataUrl: string }> = [];

    try {
      for (let i = 0; i < angleSpecs.length; i++) {
        const spec = angleSpecs[i];
        options.onProgress?.(i + 1, angleSpecs.length, spec.label);
        this.setBuildingRotationY(spec.deg);
        this.markShadowMapDirty();
        const dataUrl = await this.exportPng(options);
        angles.push({ label: spec.label, deg: spec.deg, dataUrl });
      }

      const packed = await packGridAtlas(
        angles.map((a) => ({ label: a.label, dataUrl: a.dataUrl })),
        tileSize,
        2,
      );
      const slug = this.currentBlueprint?.slug ?? 'building';
      const imageName = options.imageName ?? `${slug}_4views_${tileSize}.png`;
      const metadata = buildFourAngleMetadata({
        image: imageName,
        tileSize,
        width: packed.width,
        height: packed.height,
        cols: packed.cols,
        rows: packed.rows,
        frames: packed.frames.map((frame, idx) => ({
          label: frame.label,
          deg: angles[idx].deg,
          x: frame.x,
          y: frame.y,
          w: frame.w,
          h: frame.h,
        })),
      });

      return {
        atlasDataUrl: packed.atlasDataUrl,
        metadataJson: JSON.stringify(metadata, null, 2),
        angles,
      };
    } finally {
      this.setBuildingRotationY(prevRotationDeg);
      if (this.aoIdleTimerId !== null) {
        clearTimeout(this.aoIdleTimerId);
        this.aoIdleTimerId = null;
      }
      this.n8aoPass.configuration.halfRes = false;
      this.requestRender(1);
    }
  }

  public async exportVfxSpritesheet(
    options: ExportOptions & {
      frameCount: number;
      tileSize: 256 | 512;
      fps?: number;
      imageName?: string;
      onProgress?: (step: number, total: number, label: string) => void;
    },
  ): Promise<{
    atlasDataUrl: string;
    metadataJson: string;
    frameCount: number;
    cols: number;
    rows: number;
  }> {
    const prevVfxPaused = this.vfxPaused;
    const prevVfxFrame = this.vfxFrame;
    const frameCount = Math.max(1, Math.min(48, Math.round(options.frameCount)));
    const tileSize: 256 | 512 = options.tileSize === 256 ? 256 : 512;
    const fps =
      typeof options.fps === 'number' && Number.isFinite(options.fps) && options.fps > 0
        ? Math.round(options.fps)
        : 24;
    // AlphaExporter validates 512 | 1024 | 2048; capture at 512 and downscale cleanly for 256px tiles
    const captureResolution = 512 as const;
    const captured: Array<{ label: string; vfxFrame: number; dataUrl: string }> = [];

    try {
      this.vfxPaused = true;
      for (let i = 0; i < frameCount; i++) {
        const vfxFrame = Math.round((i * 48) / frameCount) % 48;
        const label = `frame_${String(i).padStart(2, '0')}`;
        options.onProgress?.(i + 1, frameCount, label);
        this.vfxFrame = vfxFrame;
        const dataUrl = await this.exportPng({
          ...options,
          resolution: captureResolution,
        });
        captured.push({ label, vfxFrame, dataUrl });
      }

      const packed = await packGridAtlas(
        captured.map((f) => ({ label: f.label, dataUrl: f.dataUrl })),
        tileSize,
      );
      const slug = this.currentBlueprint?.slug ?? 'building';
      const imageName = options.imageName ?? `${slug}_vfx_${frameCount}f.png`;
      const metadata = buildSpritesheetMetadata({
        image: imageName,
        tileSize,
        width: packed.width,
        height: packed.height,
        cols: packed.cols,
        rows: packed.rows,
        fps,
        loopFrames: 48,
        frames: packed.frames.map((frame, idx) => ({
          label: frame.label,
          vfxFrame: captured[idx].vfxFrame,
          x: frame.x,
          y: frame.y,
          w: frame.w,
          h: frame.h,
        })),
      });

      return {
        atlasDataUrl: packed.atlasDataUrl,
        metadataJson: JSON.stringify(metadata, null, 2),
        frameCount,
        cols: packed.cols,
        rows: packed.rows,
      };
    } finally {
      this.vfxPaused = prevVfxPaused;
      this.vfxFrame = prevVfxFrame;
      this.lastRenderedVfxFrame = -1;
      if (this.vfxUpdaters.length > 0 && this.vfxPaused) {
        const tSec = this.vfxFrame / 24;
        for (let i = 0; i < this.vfxUpdaters.length; i++) {
          this.vfxUpdaters[i](tSec);
        }
        this.lastRenderedVfxFrame = this.vfxFrame;
      }
      this.requestRender(1);
    }
  }

  public async capturePreview(
    resolution: ExportResolution = 1024,
    view?: CaptureView,
    transparent: boolean = false,
  ): Promise<string> {
    const safeRes = validateExportResolution(resolution);
    const isCardinal =
      view === 'front' ||
      view === 'rear' ||
      view === 'left' ||
      view === 'right' ||
      view === 'top';
    const alphaPngDataUrl = await this.exportPng({
      resolution: safeRes,
      includeGroundShadow: !isCardinal,
      framing: 'autofit',
      marginRatio: isCardinal ? 0.04 : 0.08,
      enforceLockedAngle: true,
      ...(view ? { view } : {}),
    });

    if (transparent) {
      return alphaPngDataUrl;
    }

    // Composite over crisp studio white so visual inspection matches Screen 2 cleanly
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = safeRes;
        canvas.height = safeRes;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(alphaPngDataUrl);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, safeRes, safeRes);
        ctx.drawImage(img, 0, 0, safeRes, safeRes);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () =>
        reject(new Error('Failed to composite capture preview PNG'));
      img.src = alphaPngDataUrl;
    });
  }

  public resize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const pr = Math.min(window.devicePixelRatio || 1, 2);

    this.cameraRig.setAspect(width / height);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(width, height, false);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(width, height);

    if (this.checkerboardBgTexture) {
      const tilesY = Math.max(8, Math.round(height / 32));
      const tilesX = Math.max(8, Math.round(width / 32));
      this.checkerboardBgTexture.repeat.set(tilesX, tilesY);
    }
    this.markViewportFrameDirty();
    this.requestRender(1);
  }

  private emitCameraState(): void {
    this.callbacks.onCameraChange?.(this.cameraRig.getState());
  }

  private updatePointerNDC(event: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointerNDC.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private handleCameraControlStart = (): void => {
    this.isOrbiting = true;
    this.activateInteractiveAoHalfRes();
  };

  private handleCameraControlChange = (): void => {
    updateReferenceGridCenter(
      this.referenceGrid,
      this.cameraRig.controls.target.x,
      this.cameraRig.controls.target.z,
      this.backdropMode,
    );
    this.activateInteractiveAoHalfRes();
    this.markViewportFrameDirty();
    this.requestRender(3);
  };

  private handleCameraControlEnd = (): void => {
    this.isOrbiting = false;
    this.emitCameraState();
    this.markViewportFrameDirty();
    this.requestRender(2);
  };

  private handleTransformChange = (): void => {
    this.requestRender(1);
  };

  private handleTransformDraggingChanged = (event: { value: unknown }): void => {
    const dragging = Boolean(event.value);
    this.isDraggingGizmo = dragging;
    this.cameraRig.controls.enabled = !dragging;
    this.refreshHoverVisuals();

    if (!dragging && this.selectedGroupId) {
      const container = this.groupContainers.get(this.selectedGroupId);
      if (container) {
        this.forceTransformReconcile = true;
        const root = container.root;
        const [px, py, pz] = container.pivot;
        const positionDelta: Vec3 = [
          round4(root.position.x - px),
          round4(root.position.y - py),
          round4(root.position.z - pz),
        ];
        const rotationDelta: Vec3 = [
          round4(root.rotation.x),
          round4(root.rotation.y),
          round4(root.rotation.z),
        ];
        const scaleMult: Vec3 = [
          round4(Math.max(0.05, root.scale.x)),
          round4(Math.max(0.05, root.scale.y)),
          round4(Math.max(0.05, root.scale.z)),
        ];
        this.callbacks.onGroupTransformCommit?.(this.selectedGroupId, {
          positionDelta,
          rotationDelta,
          scaleMult,
        });
      }
    } else if (!dragging && this.selectedElementId) {
      const obj = this.findElementObject(this.selectedElementId);
      const baseEl = this.baseElementsById.get(this.selectedElementId);
      if (obj && baseEl) {
        this.forceTransformReconcile = true;
        const positionDelta: Vec3 = [
          round4(obj.position.x - baseEl.position[0]),
          round4(obj.position.y - baseEl.position[1]),
          round4(obj.position.z - baseEl.position[2]),
        ];
        const rotationDelta: Vec3 = [
          round4(obj.rotation.x - baseEl.rotation[0]),
          round4(obj.rotation.y - baseEl.rotation[1]),
          round4(obj.rotation.z - baseEl.rotation[2]),
        ];
        const safeDiv = (a: number, b: number) =>
          Math.abs(b) > 1e-6 ? round4(a / b) : round4(a);
        const scaleMult: Vec3 = [
          safeDiv(obj.scale.x, baseEl.scale[0]),
          safeDiv(obj.scale.y, baseEl.scale[1]),
          safeDiv(obj.scale.z, baseEl.scale[2]),
        ];

        this.callbacks.onTransformCommit?.(this.selectedElementId, {
          positionDelta,
          rotationDelta,
          scaleMult,
        });
      }
    }
    this.markViewportFrameDirty();
    this.requestRender(2);
  };

  private handleTransformObjectChange = (): void => {
    this.cachedBuildingBounds = null;
    this.hoverBoxesDirty = true;
    this.markShadowMapDirty();
    this.activateInteractiveAoHalfRes();
    if (this.selectionBox) {
      this.selectionBox.update();
    }
    this.markViewportFrameDirty();
    this.requestRender(1);
  };

  private handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.isDraggingGizmo) return;

    this.isPointerDown = true;
    this.pointerDownPos = { x: event.clientX, y: event.clientY };
    this.updatePointerNDC(event);
    this.raycaster.setFromCamera(this.pointerNDC, this.cameraRig.camera);

    // Check interactive 3D sun handle first when visible
    if (this.sunGizmoVisible && this.lightingRig.sunGizmo.visible) {
      const sunHits = this.raycaster.intersectObjects(
        this.lightingRig.sunGizmo.children,
        true,
      );
      if (sunHits.some((h) => h.object.userData?.isSunHandle)) {
        this.isDraggingSun = true;
        this.cameraRig.controls.enabled = false;
        this.refreshHoverVisuals();
        event.stopPropagation();
        this.requestRender(1);
        return;
      }
    }
  };

  private handlePointerMove = (event: PointerEvent): void => {
    if (this.disposed) return;

    if (this.isDraggingSun) {
      this.updatePointerNDC(event);
      this.raycaster.setFromCamera(this.pointerNDC, this.cameraRig.camera);
      const center = this.lightingRig.sunGizmoCenter;
      const radius = this.lightingRig.sunGizmoOrbitRadius;
      const sphere = new THREE.Sphere(center, radius);
      const hitPoint = new THREE.Vector3();

      if (this.raycaster.ray.intersectSphere(sphere, hitPoint)) {
        const dir = hitPoint.sub(center);
        const { azimuthDeg, elevationDeg } = vectorToSunAngles(dir);
        const currentCfg = this.lightingRig.getConfig();
        if (
          this.lightingRig.applyConfig({
            ...currentCfg,
            sunAzimuth: azimuthDeg,
            sunElevation: elevationDeg,
          })
        ) {
          this.markShadowMapDirty();
        }
        this.activateInteractiveAoHalfRes();
        this.callbacks.onSunDrag?.(azimuthDeg, elevationDeg);
        this.markViewportFrameDirty();
        this.requestRender(1);
      } else {
        const plane = new THREE.Plane(
          new THREE.Vector3(0, 1, 0),
          -center.y - radius * 0.4,
        );
        const planeHit = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(plane, planeHit)) {
          const dir = planeHit.sub(center);
          const { azimuthDeg, elevationDeg } = vectorToSunAngles(dir);
          const currentCfg = this.lightingRig.getConfig();
          if (
            this.lightingRig.applyConfig({
              ...currentCfg,
              sunAzimuth: azimuthDeg,
              sunElevation: elevationDeg,
            })
          ) {
            this.markShadowMapDirty();
          }
          this.activateInteractiveAoHalfRes();
          this.callbacks.onSunDrag?.(azimuthDeg, elevationDeg);
          this.markViewportFrameDirty();
          this.requestRender(1);
        }
      }
      return;
    }

    if (this.isDraggingGizmo || this.isPointerDown || this.isOrbiting) return;

    if (
      event.target !== this.renderer.domElement ||
      (typeof document !== 'undefined' &&
        Boolean(document.querySelector('[data-studio-modal="true"]')))
    ) {
      this.clearPointerHover();
      return;
    }

    // Coalesce hover raycasting to at most 1 two-phase AABB raycast per animation frame
    this.pendingHoverClient = { x: event.clientX, y: event.clientY };
    if (this.hoverRafId === null) {
      this.hoverRafId = window.requestAnimationFrame(this.flushHoverRaycast);
    }
  };

  private handlePointerUp = (event: PointerEvent): void => {
    this.isPointerDown = false;
    if (this.isDraggingSun) {
      this.isDraggingSun = false;
      this.cameraRig.controls.enabled = true;
      this.pointerDownPos = null;
      this.refreshHoverVisuals();
      this.requestRender(1);
      return;
    }

    if (!this.pointerDownPos || event.button !== 0) {
      this.pointerDownPos = null;
      return;
    }

    const dx = event.clientX - this.pointerDownPos.x;
    const dy = event.clientY - this.pointerDownPos.y;
    this.pointerDownPos = null;

    // Ignore drags (orbit, pan, or transform gizmo drag)
    if (Math.hypot(dx, dy) > 4 || this.isDraggingGizmo) return;

    this.updatePointerNDC(event);
    this.raycaster.setFromCamera(this.pointerNDC, this.cameraRig.camera);
    let hitId: string | null = null;
    if (this.lastBuildingDeformActive) {
      hitId = this.pickElementDeformAware(this.ensureElementWorldBoxes());
    } else {
      const hits = this.raycaster.intersectObjects(this.buildingRoot.children, true);
      for (const hit of hits) {
        const resolved = resolveElementIdFromObject(hit.object);
        if (resolved) {
          hitId = resolved;
          break;
        }
      }
    }

    if (this.callbacks.onSelectElement) {
      this.callbacks.onSelectElement(hitId, {
        ctrlKey: event.ctrlKey || event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
      });
    } else if (hitId !== this.selectedElementId) {
      this.setSelectedElement(hitId);
    }
  };

  private markAsyncAssetStart(): void {
    this.pendingAsyncAssets++;
  }

  private finishAsyncAssetItem(loadGen: number): void {
    if (this.disposed || loadGen !== this.buildingLoadGeneration) return;
    if (this.pendingAsyncAssets > 1) {
      this.pendingAsyncAssets--;
      return;
    }
    // Keep pendingAsyncAssets > 0 while running the single coalesced finalization pass
    // so waitUntilReady() never resolves before AO, ivy, local lights, and shadows settle.
    try {
      if (this.pendingAsyncLoadedElementIds.size > 0) {
        const dirtyIds = new Set(this.pendingAsyncLoadedElementIds);
        this.pendingAsyncLoadedElementIds.clear();
        this.cachedBuildingBounds = null;
        this.cachedRotationInvariantBounds = null;
        this.cachedIvySurfaceSoup = null;
        applyBuildingHandPaintAO(this.buildingRoot, false, dirtyIds);
        this.rebuildActiveIvyElements();
        this.rebuildLocalLights();
        this.vfxUpdaters = [];
        for (const entry of this.activeElementGroups.values()) {
          if (typeof entry.group.userData?.vfxUpdate === 'function' && entry.group.visible) {
            this.vfxUpdaters.push(entry.group.userData.vfxUpdate as (timeSec: number) => void);
          }
        }
        this.hoverBoxesDirty = true;
        this.markShadowMapDirty();
        const shadowBounds = this.getShadowBounds();
        this.materialLibrary.setBuildingHeight(
          Math.max(1.0, shadowBounds.max.y - shadowBounds.min.y),
        );
        if (this.currentBlueprint && this.currentStudioState) {
          const mergedLighting = resolveMergedLighting(
            this.currentBlueprint,
            this.currentStudioState.lighting,
          );
          this.lightingRig.applyConfig(mergedLighting, shadowBounds);
        }
        this.emitUsedMaterials();
        this.syncVfxPointLightPadding();
        this.refreshSelectionVisuals();
        this.markViewportFrameDirty();
        this.requestRender(1);
      }
    } finally {
      this.markAsyncAssetDone();
    }
  }

  private markAsyncAssetDone(): void {
    this.pendingAsyncAssets = Math.max(0, this.pendingAsyncAssets - 1);
    if (this.pendingAsyncAssets === 0 && this.asyncAssetWaiters.length > 0) {
      const waiters = this.asyncAssetWaiters.splice(0, this.asyncAssetWaiters.length);
      for (let i = 0; i < waiters.length; i++) {
        waiters[i]();
      }
    }
  }

  private waitForPendingAsyncAssets(timeoutMs: number = 10_000): Promise<void> {
    if (this.pendingAsyncAssets === 0 || this.disposed) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, Math.max(50, timeoutMs));
      this.asyncAssetWaiters.push(done);
    });
  }

  public async waitUntilReady(timeoutMs: number = 10_000): Promise<void> {
    if (this.disposed) return;
    await Promise.all([
      this.materialLibrary.waitForPendingTextures(timeoutMs),
      this.waitForPendingAsyncAssets(timeoutMs),
    ]);
    // Flush any textures triggered after an async GLB finished mapping onto material slots
    await this.materialLibrary.waitForPendingTextures(timeoutMs);
    if (this.deformAoTimerId !== null) {
      clearTimeout(this.deformAoTimerId);
      this.deformAoTimerId = null;
      applyBuildingHandPaintAO(this.buildingRoot);
    }
    // Lock VFX to the chosen 24 FPS frame before headless capture / export!
    const exportTimeSec = this.vfxFrame / 24;
    for (let i = 0; i < this.vfxUpdaters.length; i++) {
      this.vfxUpdaters[i](exportTimeSec);
    }
    this.lastRenderedVfxFrame = this.vfxFrame;
    this.requestRender(1);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pendingAsyncAssets = 0;
    if (this.asyncAssetWaiters.length > 0) {
      const waiters = this.asyncAssetWaiters.splice(0, this.asyncAssetWaiters.length);
      for (let i = 0; i < waiters.length; i++) waiters[i]();
    }

    this.cancelPrewarm();
    this.cancelShaderPrewarm();
    if (this.prewarmMaterialLibrary) {
      this.prewarmMaterialLibrary.dispose();
      this.prewarmMaterialLibrary = null;
    }
    if (this.deformAoTimerId !== null) {
      clearTimeout(this.deformAoTimerId);
      this.deformAoTimerId = null;
    }

    if (this.aoIdleTimerId !== null) {
      clearTimeout(this.aoIdleTimerId);
      this.aoIdleTimerId = null;
    }
    if (this.hoverRafId !== null) {
      window.cancelAnimationFrame(this.hoverRafId);
      this.hoverRafId = null;
    }
    this.pendingHoverClient = null;
    if (this.animationFrameId !== null) {
      window.cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    this.isRenderScheduled = false;

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener(
      'webglcontextlost',
      this.handleWebGLContextLost,
      false,
    );
    this.renderer.domElement.removeEventListener(
      'webglcontextrestored',
      this.handleWebGLContextRestored,
      false,
    );
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    if (
      typeof document !== 'undefined' &&
      typeof document.removeEventListener === 'function'
    ) {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }

    this.cameraRig.controls.removeEventListener('start', this.handleCameraControlStart);
    this.cameraRig.controls.removeEventListener('change', this.handleCameraControlChange);
    this.cameraRig.controls.removeEventListener('end', this.handleCameraControlEnd);
    this.transformControls.removeEventListener('change', this.handleTransformChange);
    this.transformControls.removeEventListener(
      'dragging-changed',
      this.handleTransformDraggingChanged,
    );
    this.transformControls.removeEventListener(
      'objectChange',
      this.handleTransformObjectChange,
    );
    this.transformControls.detach();
    this.transformControls.dispose();
    this.scene.remove(this.transformHelper);

    this.clearElementCache();
    for (const cached of this.buildingSceneCache.values()) {
      this.disposeCachedBuildingEntry(cached);
    }
    this.buildingSceneCache.clear();
    this.hoverOverlayMaterial.dispose();
    this.scene.remove(this.buildingRoot);

    this.scene.remove(this.referenceGrid);
    disposeObject3D(this.referenceGrid);

    if (this.checkerboardBgTexture) {
      this.checkerboardBgTexture.dispose();
      this.checkerboardBgTexture = null;
    }

    this.lightingRig.dispose();
    this.localLightsRig.dispose();
    for (let i = 0; i < this.vfxPaddingLights.length; i++) {
      const pad = this.vfxPaddingLights[i];
      pad.visible = false;
      this.scene.remove(pad);
      if (typeof pad.dispose === 'function') {
        pad.dispose();
      }
    }
    this.vfxPaddingLights.length = 0;
    this.materialLibrary.dispose();
    disposeSharedTexturePool(this.sharedTexturePool);
    this.cameraRig.dispose();
    this.n8aoPass.dispose();
    this.painterlyPass.dispose();
    this.illustrationPass.dispose();
    this.bloomPass.dispose();
    this.outputPass.dispose();
    this.composer.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
