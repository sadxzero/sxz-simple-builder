import fs from 'node:fs/promises';
import path from 'node:path';
import {
  BuildingBlueprintSchema,
  CATEGORY_DEFAULT_MIN_DETAIL,
  CustomMaterialOverrideSchema,
  CustomTextureConfigSchema,
  DEFAULT_LIGHTING,
  DEFAULT_PALETTE,
  ELEMENT_CATEGORIES,
  ExportOptionsSchema,
  FoliageScatterParamsSchema,
  GENERATOR_TYPES,
  IvyScatterParamsSchema,
  MATERIAL_SLOT_NAMES,
  ORNATE_CROWN_STYLES,
  PROCEDURAL_SURFACE_TYPES,
  PROP_VARIANTS,
  StudioStateSchema,
  type BackdropMode,
  type BlueprintElementInput,
  type BuildingBlueprint,
  type BuildingBlueprintInput,
  type CameraPreset,
  type CameraState,
  type CaptureView,
  type CustomMaterialOverride,
  type CustomTextureConfigInput,
  type ElementCategory,
  type ElementGroup,
  type ExportResolution,
  type FoliageScatterParams,
  type IvyScatterParams,
  type LightingConfig,
  type MaterialColorLayer,
  type MaterialPbrLayer,
  type MaterialSlotName,
  type MaterialStylizedLayer,
  type PolygonMeshParams,
  type StudioState,
  type Vec2,
  type Vec3,
} from '../src/types/blueprint';
import { mergeBlueprintWithStudioState, type EffectiveElement } from '../src/engine/stateMerge';
import {
  computeGroupCentroid,
  isCategoryGroupId,
  mergeCustomMaterialOverrides,
} from '../src/engine/groupTransform';
import {
  computeFoliageScatterPlacements,
  estimateGroundExclusionBoxes,
} from '../src/engine/geometry/foliageScatter';
import {
  createExtrudedPolygonMeshData,
  extrudePolygonTopFace,
} from '../src/engine/geometry/polygonMesh';
import {
  BuildingStorage,
  StorageError,
  decodeBase64Payload,
  type BuildingSummary,
  type PatchOp,
} from '../server/storage';
import { HeadlessStudioRenderer } from './headlessRenderer';

// ============================================================================
// Types & Configuration
// ============================================================================

export interface McpToolsConfig {
  rootDir?: string;
  bridgeUrl?: string;
  bridgeTimeoutMs?: number;
  renderTimeoutMs?: number;
  enableHeadlessFallback?: boolean;
  headlessIdleTtlMs?: number;
  staticDir?: string;
  browserPath?: string;
}

export interface BridgeStatusInfo {
  ok: boolean;
  connectedClients: number;
  activeSlug: string | null;
  bridgeUrl: string;
  mcpCommand: string;
}

export interface ListBuildingsResult {
  buildings: BuildingSummary[];
  activeSlug: string | null;
  bridgeOnline: boolean;
  connectedClients: number;
}

export interface ActiveSceneResult {
  slug: string;
  blueprint: BuildingBlueprint;
  studioState: StudioState;
  mergedElements: EffectiveElement[];
  effectiveGroups: Record<string, ElementGroup>;
  usedMaterialSlots: Array<{ slot: MaterialSlotName; count: number; label: string }>;
  effectiveLighting: LightingConfig;
  effectiveDetailLevel: number;
  effectivePalette: Record<string, string>;
  textures: string[];
  assets: string[];
  referenceUrl: string | null;
}

export interface WriteBuildingResult {
  ok: true;
  slug: string;
  blueprint: BuildingBlueprint;
  studioState: StudioState;
  elementCount: number;
  bridgeSynced: boolean;
}

export interface BakeBuildingCopyInput {
  slug?: string;
  newSlug?: string;
  newName?: string;
}

export interface BakeBuildingCopyResult {
  ok: true;
  originalSlug: string;
  slug: string;
  blueprint: BuildingBlueprint;
  studioState: StudioState;
  elementCount: number;
  referenceUrl: string | null;
  bridgeSynced: boolean;
}

export interface SetStudioParamsInput {
  slug?: string;
  detailLevel?: number;
  lighting?: Partial<LightingConfig>;
  materialLabels?: Record<string, string>;
  showGrid?: boolean;
  backdrop?: BackdropMode;
  camera?: Partial<CameraState>;
  cameraPreset?: CameraPreset;
  buildingRotationY?: number;
  vfxPaused?: boolean;
  vfxFrame?: number;
}

export interface SetStudioParamsResult {
  ok: true;
  slug: string;
  studioState: StudioState;
  bridgeSynced: boolean;
}

export interface ApplyTextureInput {
  slug: string;
  targetType: 'element' | 'materialSlot' | 'group';
  targetId: string;
  sourcePath?: string;
  filename?: string;
  base64?: string;
  blendMode?: 'replace' | 'multiply';
  tintStrength?: number;
  textureConfig?: Partial<Omit<CustomTextureConfigInput, 'url'>>;
}

export interface ApplyTextureResult {
  ok: true;
  slug: string;
  targetType: 'element' | 'materialSlot' | 'group';
  targetId: string;
  filename: string;
  textureUrl: string;
  studioState: StudioState;
  bridgeSynced: boolean;
}

export interface SetMaterialLayersInput {
  slug?: string;
  targetType: 'materialSlot' | 'element' | 'group';
  targetId: string;
  scope?: 'studioState' | 'blueprint';
  colorLayer?: Partial<MaterialColorLayer>;
  pbrLayer?: Partial<MaterialPbrLayer>;
  stylizedLayer?: Partial<MaterialStylizedLayer>;
  materialSlot?: MaterialSlotName;
  label?: string;
  reset?: boolean;
}

export interface SetMaterialLayersResult {
  ok: true;
  slug: string;
  targetType: 'materialSlot' | 'element' | 'group';
  targetId: string;
  scope: 'studioState' | 'blueprint';
  effectiveOverride?: CustomMaterialOverride;
  bridgeSynced: boolean;
}

export interface ManageGroupsInput {
  slug?: string;
  action:
    | 'list'
    | 'create'
    | 'merge_groups'
    | 'rename'
    | 'transform'
    | 'set_visibility'
    | 'set_material_slot'
    | 'duplicate'
    | 'ungroup';
  name?: string;
  groupId?: string;
  groupIds?: string[];
  memberIds?: string[];
  parentGroupId?: string;
  positionDelta?: Vec3;
  rotationDelta?: Vec3;
  scaleMult?: Vec3;
  hidden?: boolean;
  materialSlot?: MaterialSlotName;
  offset?: Vec3;
}

export interface ManageGroupsResult {
  ok: true;
  slug: string;
  action: ManageGroupsInput['action'];
  groupId?: string;
  groups: Record<string, ElementGroup>;
  duplicatedIds?: string[];
  bridgeSynced: boolean;
}

export interface ScatterFoliageInput {
  slug?: string;
  elementId?: string;
  name?: string;
  groupId?: string;
  action?: 'upsert' | 'bake' | 'remove';
  seed?: number;
  randomizeSeed?: boolean;
  density?: number;
  grassDensity?: number;
  bushDensity?: number;
  treeDensity?: number;
  flowerDensity?: number;
  exclusionShape?: FoliageScatterParams['exclusionShape'];
  innerRadius?: number;
  innerMargin?: number;
  outerRadius?: number;
  clustering?: number;
  hugWalls?: boolean;
  treeShapes?: FoliageScatterParams['treeShapes'];
  scaleMin?: number;
  scaleMax?: number;
  groundY?: number;
  keepGroundCover?: boolean;
}

export interface ScatterFoliageResult {
  ok: true;
  slug: string;
  action: 'upsert' | 'bake' | 'remove';
  elementId: string;
  seed?: number;
  counts?: { grass: number; flowers: number; bushes: number; trees: number; total: number };
  bakedElementIds?: string[];
  bridgeSynced: boolean;
}

export interface ScatterIvyInput {
  slug?: string;
  elementId?: string;
  name?: string;
  groupId?: string;
  action?: 'upsert' | 'remove';
  seed?: number;
  randomizeSeed?: boolean;
  targetZones?: IvyScatterParams['targetZones'];
  targetSides?: IvyScatterParams['targetSides'];
  targetSlots?: MaterialSlotName[];
  targetElementIds?: string[];
  targetGroupIds?: string[];
  growthDirection?: IvyScatterParams['growthDirection'];
  strandCount?: number;
  climbLength?: number;
  branchiness?: number;
  droop?: number;
  leafDensity?: number;
  leafSize?: number;
  stemThickness?: number;
  surfaceOffset?: number;
  minHeightFrac?: number;
  maxHeightFrac?: number;
  avoidGlass?: boolean;
  flowerDensity?: number;
}

export interface ScatterIvyResult {
  ok: true;
  slug: string;
  action: 'upsert' | 'remove';
  elementId: string;
  seed?: number;
  params?: IvyScatterParams;
  bridgeSynced: boolean;
}

export interface BuildPolygonMeshInput {
  slug?: string;
  elementId: string;
  name?: string;
  groupId?: string;
  category?: ElementCategory;
  position?: Vec3;
  rotation?: Vec3;
  scale?: Vec3;
  materialSlot?: MaterialSlotName;
  colorOverride?: string;
  contour2D?: Vec2[];
  height?: number;
  taperTop?: number;
  slopeTopX?: number;
  slopeTopZ?: number;
  vertices?: Vec3[];
  faces?: number[][];
  uvs?: Vec2[];
  faceSlots?: MaterialSlotName[];
  edgeBevel?: number;
  creaseAngle?: number;
  uvMode?: 'box' | 'planar' | 'explicit';
  extrudeTop?: { height: number; scale?: number };
}

export interface BuildPolygonMeshResult {
  ok: true;
  slug: string;
  elementId: string;
  operation: 'added' | 'updated';
  vertexCount: number;
  faceCount: number;
  bridgeSynced: boolean;
}

export interface RenderToolResult {
  ok: boolean;
  path?: string;
  filename?: string;
  headless?: boolean;
  error?: string;
}

const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:4174';
const DEFAULT_BRIDGE_TIMEOUT_MS = 1500;
const DEFAULT_RENDER_TIMEOUT_MS = 35_000;

const GENERATOR_PARAM_GUIDE: Record<string, string> = {
  masonry_base:
    '{ width, depth, height, grassInset?, grassMargin?, grassHeight?, grassPads?: [{x,z,width,depth,height?}], grassTufts?, grassTuftDensity?, blockSize?, courses?, coping?, colorVariation?, mortarColor?, seed? }',
  stone_stairs: '{ width, height, depth, steps?, cheekWalls?, cheekWidth?, topLandingDepth? }',
  facade_wall:
    '{ width, height, depth, wallThickness?, openings?: { front?, right?, back?, left? }, doors?: { front?, right?, back?, left? }, quoins?, plinthHeight?, cornice?, corniceHeight?, stringCourseY?, bevelSize? }',
  pitched_roof:
    '{ width, depth, height, overhang?, ridgeAxis?: "x"|"z", steppedGable?, gableSteps?, shingles?, shingleRows?, ridgeCap?, endFinials?, gableMaterial? }',
  hip_roof:
    '{ width, depth, height, overhang?, ridgeLength?, shingles?, shingleRows?, ridgeCap?, endFinials? }',
  dormer: '{ width, height, depth, roofPitch?, windowStyle?: "arched"|"pointed"|"rect", finial?, glowing? }',
  round_tower:
    '{ radius, height, topRadius?, spireHeight?, spireOverhang?, crenellations?, merlonCount?, corbelRing?, galleryRing?, galleryRadiusMult?, finial?, windowRows?: [{rowY,count,width,height,style?,glowing?,secondary?}], shingleTiers?, basePlinthHeight?, radialSegments? }',
  bartizan: '{ radius, height, spireHeight?, corbelHeight?, windowCount?, finial? }',
  gatehouse:
    '{ width, height, depth, archWidth?, archHeight?, topStyle?: "stepped_gable"|"crenellated"|"pitched", hasDoor?, doorRecess?, hasKeystone?, upperWindow? }',
  oriel_bay: '{ width, height, depth, roofHeight?, corbels?, windowCount?, windowStyle?, finial? }',
  balcony: '{ width, depth, railingHeight?, pillars?, arched?, corbels?, canopyHeight? }',
  buttress: '{ width, height, depth, tiers?, style?: "sloped"|"stepped"|"corbel" }',
  glass_vault: '{ width, height, depth, ribs?, baseWallHeight?, ribMaterial? }',
  dome: '{ radius, height, drumHeight?, ribs?, lantern?, finial?, segments? }',
  floating_rock_island:
    '{ radius, height, rimOverhang?, radialSegments?, verticalRings?, cragCount?, fractureDepth?, rockColor?, creviceColor?, grassCap?, grassInset?, grassHeight?, grassColor?, grassTufts?, grassTuftDensity?, seed? }',
  curved_arcade_ring:
    '{ radius, height, thickness?, archCount?, arcStart?, arcAngle?, archStyle?, archWidthRatio?, archHeightRatio?, recessDepth?, openThrough?, backingColor?, glowingBacking?, backingSlot?, archTrimSlot?, archTrimColor?, pilasters?, plinthHeight?, corniceHeight?, crenellations?, merlonHeight?, merlonCount? }',
  ornate_crown:
    '{ style: "gothic_portal"|"flared_rotunda"|"gothic_chalice"|"filigree_band"|"faceted_crystal", radius?, topRadius?, width?, height?, depth?, segments?, tiers?, ribCount?, dentilCount?, crystalShape?: "diamond_crown"|"teardrop_flame"|"obelisk_cluster", hasProngs?, hasOculus?, trimSlot?, trimColor?, accentSlot?, accentColor?, seed? }',
  stylized_tree:
    '{ height, canopyRadius?, trunkRadius?, canopyColor?, canopyTipColor?, canopyShadowColor?, trunkColor?, lobes?, shape?: "round"|"layered"|"cypress"|"branching", branchCount?, branchSpread?, rootCount?, leafParticles?, leafDensity?, hangingVines?, grassTufts?, seed? }',
  stylized_bush: '{ radius, heightScale?, color?, lobes?, flowers?, flowerColor?, leafParticles?, leafDensity?, grassTufts?, seed? }',
  flower_bed: '{ width, depth, height?, borderMaterial?, flowerColors?, density?, grassTufts?, seed? }',
  prop: '{ variant: "chimney"|"finial_cross"|"finial_spire"|"lamp"|"planter"|"banner"|"fence"|"crate"|"barrel"|"bench", scale?, width?, height?, depth?, color? }',
  custom_extrude:
    '{ points: [[x,y], ...], depth?, bevelSize?, bevelThickness?, bevelSegments?, centerZ? }',
  custom_lathe: '{ profile: [[radius,y], ...], segments?, flatShaded?, uvMode?: "box"|"lathe" }',
  glb_mesh:
    '{ url, targetHeight?, centerBottom?, materialMappingMode?: "auto"|"explicit"|"preserve", materialSlotMap?: Record<string, MaterialSlot>, autoBoxUV?: boolean, uvScale?: number, lods?: [{ maxDetail: number, url: string }] } (use Sculta -> Crater -> sxz pipeline via scripts/crater-pipeline.py for pivot-centered modular GLBs, draw-call batching, 3D watertight QA, and native detailLevel multi-LOD)',
  energy_vfx:
    '{ style?: "lightning_ring"|"lightning_arcs"|"plasma_aura", radius?, outerRadius?, height?, boltCount?, branches?, thickness?, color?, coreColor?, glowOpacity?, lightIntensity?, lightDistance?, sparkCount?, animate?, seed? }',
  tapered_curve:
    '{ points: [[x,y,z], ...], radiusStart?, radiusEnd?, radiusMid?, profile?, tubularSegments?, radialSegments?, capStart?, capEnd?, flatShaded?, baseColor?, tipColor? }',
  water_surface:
    '{ shape?: "pond"|"pool"|"waterfall", width?, depth?, height?, radius?, shallowColor?, deepColor?, foamColor?, opacity?, foamWidth?, waveScale?, waveSpeed?, causticsStrength?, sparkleStrength?, segments?, seed? }',
  organic_timber:
    '{ variant?: "beam"|"truss"|"plank_deck"|"bridge_stairs", length?, width?, depth?, thickness?, height?, archHeight?, warp?, plankCount?, stepCount?, handrails?, seed? }',
  layered_rock:
    '{ variant?: "boulder"|"cluster"|"cliff_ledge", width?, depth?, height?, layers?, rockCount?, cragginess?, mossCap?, mossColor?, grassTufts?, rockColor?, creviceColor?, seed? }',
  light_glow:
    '{ style?: "orb"|"lantern_halo"|"window_beam"|"crystal_aura", color?, coreColor?, radius?, intensity?, haloOpacity?, pulseSpeed?, pulseAmount?, castPointLight?, lightIntensity?, lightDistance? }',
  particle_vfx:
    '{ style?: "fireflies"|"chimney_smoke"|"falling_leaves"|"embers"|"magic_dust"|"sparkles", count?, areaRadius?, areaHeight?, size?, speed?, color?, secondaryColor?, opacity?, windX?, windZ?, seed? }',
  chamfer_block:
    '{ width?, height?, depth?, taperTopX?, taperTopZ?, slopeTopX?, slopeTopZ?, bevelSize?, bevelStyle?: "chamfer"|"smooth", bevelSegments?, bendAngle?, bendAxis?: "x"|"y"|"z", subdivisions? }',
  profile_sweep:
    '{ points: [[x,y,z], ...], closed?, profilePreset?: "bevel_rect"|"cornice"|"arch_rib"|"molding"|"octagon"|"custom", customProfile?: [[x,y], ...], profileWidth?, profileHeight?, scaleStart?, scaleMid?, scaleEnd?, twist?, tubularSegments?, capStart?, capEnd?, flatShaded? }',
  arch_detail:
    '{ variant?: "corbel"|"shutter"|"awning"|"wall_lantern"|"quoin_column"|"roof_crest"|"catenary_chain"|"ivy_vine", width?, height?, depth?, count?, sag?, glowing?, seed? }',
  polygon_mesh:
    '{ vertices: [[x,y,z], ...], faces: [[i0,i1,i2,...], ...], uvs?: [[u,v], ...], creaseAngle?, edgeBevel?, faceSlots?: MaterialSlotName[], uvMode?: "box"|"planar"|"explicit" }',
  loft_mesh:
    '{ sections: [{ y, points: [[x,z], ...], scale?, rotationY?, offsetX?, offsetZ? }, ...], capBottom?, capTop?, flatShaded? }',
  foliage_scatter:
    '{ seed?, density?, grassDensity?, bushDensity?, treeDensity?, flowerDensity?, exclusionShape?: "circle"|"ellipse"|"box", innerRadius?, innerMargin?, outerRadius?, footprintWidth?, footprintDepth?, scaleMin?, scaleMax?, clustering?, treeShapes?: ("round"|"layered"|"cypress"|"branching")[], hugWalls?, groundY? }',
  ivy_scatter:
    '{ seed?, targetZones?: ("all"|"walls"|"roof"|"stone"|"wood")[], targetSides?: ("front"|"rear"|"left"|"right"|"top")[], targetSlots?, targetElementIds?, targetGroupIds?, growthDirection?: "up"|"down"|"spread", strandCount?, climbLength?, branchiness?, droop?, leafDensity?, leafSize?, stemThickness?, surfaceOffset?, minHeightFrac?, maxHeightFrac?, avoidGlass?, flowerDensity? }',
};

// ============================================================================
// HTTP Bridge Sync Helper
// ============================================================================

type BridgeCallResult<T> =
  | { reachable: true; status: number; ok: boolean; data: T }
  | { reachable: false; error: string };

async function callBridge<T = Record<string, unknown>>(
  bridgeUrl: string,
  pathname: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<BridgeCallResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${bridgeUrl.replace(/\/$/, '')}${pathname}`, {
      ...init,
      signal: controller.signal,
    });
    let data: unknown = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    return {
      reachable: true,
      status: res.status,
      ok: res.ok,
      data: data as T,
    };
  } catch (err) {
    return {
      reachable: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// MCP Tool Handlers Factory
// ============================================================================

export function createMcpToolHandlers(config: McpToolsConfig = {}) {
  const rootDir = config.rootDir ?? process.env.BUILDING_STUDIO_ROOT ?? process.cwd();
  const bridgeUrl = config.bridgeUrl ?? process.env.BUILDING_BRIDGE_URL ?? DEFAULT_BRIDGE_URL;
  const bridgeTimeoutMs = config.bridgeTimeoutMs ?? DEFAULT_BRIDGE_TIMEOUT_MS;
  const renderTimeoutMs = config.renderTimeoutMs ?? DEFAULT_RENDER_TIMEOUT_MS;
  const envHeadless = process.env.BUILDING_STUDIO_HEADLESS?.trim().toLowerCase();
  const enableHeadlessFallback =
    config.enableHeadlessFallback ?? (envHeadless !== '0' && envHeadless !== 'false');

  const storage = new BuildingStorage(rootDir);
  const headlessRenderer = new HeadlessStudioRenderer({
    rootDir,
    staticDir: config.staticDir,
    browserPath: config.browserPath,
    idleTtlMs: config.headlessIdleTtlMs,
  });

  async function postRenderWithHeadlessFallback<T extends { ok?: boolean; error?: string }>(
    pathname: string,
    payload: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<{ res: BridgeCallResult<T>; headless: boolean; headlessError?: string }> {
    const primary = await callBridge<T>(
      bridgeUrl,
      pathname,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      timeoutMs,
    );

    if (primary.reachable && primary.ok && primary.data?.ok !== false) {
      return { res: primary, headless: false };
    }

    const shouldTryHeadless =
      enableHeadlessFallback && (!primary.reachable || primary.status === 503);
    if (!shouldTryHeadless) {
      return { res: primary, headless: false };
    }

    const can = headlessRenderer.canLaunch();
    if (!can.ok) {
      return { res: primary, headless: false, headlessError: can.reason };
    }

    try {
      const headlessUrl = await headlessRenderer.ensureBridgeUrl();
      headlessRenderer.beginRequest();
      try {
        const fallbackRes = await callBridge<T>(
          headlessUrl,
          pathname,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          },
          timeoutMs,
        );
        return { res: fallbackRes, headless: true };
      } finally {
        headlessRenderer.endRequest();
      }
    } catch (err) {
      return {
        res: primary,
        headless: false,
        headlessError: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async function fetchBridgeStatus(): Promise<BridgeStatusInfo | null> {
    const res = await callBridge<BridgeStatusInfo>(
      bridgeUrl,
      '/api/status',
      { method: 'GET' },
      bridgeTimeoutMs,
    );
    return res.reachable && res.ok ? res.data : null;
  }

  async function resolveTargetSlug(explicitSlug?: string): Promise<string> {
    if (explicitSlug) return explicitSlug;
    const status = await fetchBridgeStatus();
    if (status?.activeSlug && (await storage.buildingExists(status.activeSlug))) {
      return status.activeSlug;
    }
    const all = await storage.listBuildings();
    if (all.length === 0) {
      throw new StorageError(
        'No buildings found in buildings/. Create one first with create_or_update_building.',
        404,
      );
    }
    return all[0].slug;
  }

  async function saveStudioStateViaBridgeOrDisk(
    slug: string,
    nextState: StudioState,
  ): Promise<{ studioState: StudioState; bridgeSynced: boolean }> {
    const validated = StudioStateSchema.parse({
      ...nextState,
      updatedAt: new Date().toISOString(),
    });
    const stateRes = await callBridge<{ studioState: StudioState; error?: string }>(
      bridgeUrl,
      `/api/buildings/${encodeURIComponent(slug)}/studio-state`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validated),
      },
      bridgeTimeoutMs,
    );
    if (stateRes.reachable) {
      if (!stateRes.ok) {
        throw new StorageError(
          stateRes.data?.error ?? `Bridge rejected studio state update (HTTP ${stateRes.status})`,
          stateRes.status,
        );
      }
      return { studioState: stateRes.data.studioState, bridgeSynced: true };
    }
    const saved = await storage.saveStudioState(slug, validated);
    return { studioState: saved, bridgeSynced: false };
  }

  function inferUsedMaterialSlotsForElements(
    elements: readonly EffectiveElement[],
    labels: Record<string, string>,
  ): Array<{ slot: MaterialSlotName; count: number; label: string }> {
    const counts = new Map<MaterialSlotName, number>();
    const bump = (slot: MaterialSlotName | undefined) => {
      if (!slot) return;
      counts.set(slot, (counts.get(slot) ?? 0) + 1);
    };
    const defaultSlotForType = (el: EffectiveElement): MaterialSlotName[] => {
      if (el.materialSlot) return [el.materialSlot];
      switch (el.type) {
        case 'masonry_base':
          return (el.params as { grassInset?: boolean; grassPads?: unknown[] }).grassInset ||
            ((el.params as { grassPads?: unknown[] }).grassPads?.length ?? 0) > 0
            ? ['stone', 'grass']
            : ['stone'];
        case 'stone_stairs':
        case 'buttress':
        case 'layered_rock':
          return ['stone'];
        case 'facade_wall':
        case 'curved_arcade_ring':
        case 'gatehouse':
        case 'oriel_bay':
        case 'balcony':
          return ['wall', 'trim', 'glass'];
        case 'pitched_roof':
        case 'hip_roof':
        case 'dome':
          return ['roof', 'trim'];
        case 'round_tower':
        case 'bartizan':
        case 'dormer':
          return ['wall', 'roof', 'glass'];
        case 'glass_vault':
          return ['glass', 'trim', 'stone'];
        case 'floating_rock_island':
          return ['accent', 'grass'];
        case 'ornate_crown':
          return ['crystal', 'gold'];
        case 'stylized_tree':
          return ['foliage', 'wood'];
        case 'stylized_bush':
        case 'flower_bed':
          return ['grass', 'accent'];
        case 'foliage_scatter':
          return ['grass', 'foliage', 'wood', 'accent'];
        case 'organic_timber':
        case 'prop':
          return ['wood'];
        case 'chamfer_block':
          return ['stone'];
        case 'profile_sweep':
          return ['trim'];
        case 'arch_detail': {
          const variant = (el.params as { variant?: string }).variant;
          if (variant === 'wall_lantern') return ['gold', 'glass'];
          if (variant === 'ivy_vine') return ['foliage', 'wood'];
          if (variant === 'awning') return ['accent', 'wood'];
          return ['stone'];
        }
        case 'polygon_mesh': {
          const faceSlots = (el.params as { faceSlots?: MaterialSlotName[] }).faceSlots;
          if (faceSlots && faceSlots.length > 0) return Array.from(new Set(faceSlots));
          return ['wall'];
        }
        case 'loft_mesh':
          return ['wall'];
        case 'water_surface':
        case 'energy_vfx':
        case 'light_glow':
        case 'particle_vfx':
          return [];
        default:
          return ['wall'];
      }
    };
    for (const el of elements) {
      if (el.isDeleted || el.isHidden) continue;
      for (const slot of defaultSlotForType(el)) {
        bump(slot);
      }
    }
    return MATERIAL_SLOT_NAMES.filter((s) => (counts.get(s) ?? 0) > 0).map((slot) => ({
      slot,
      count: counts.get(slot) ?? 0,
      label: labels[slot] ?? slot,
    }));
  }

  return {
    storage,

    async dispose(): Promise<void> {
      await headlessRenderer.close();
    },

    async list_buildings(): Promise<ListBuildingsResult> {
      const [buildings, status] = await Promise.all([
        storage.listBuildings(),
        fetchBridgeStatus(),
      ]);
      return {
        buildings,
        activeSlug: status?.activeSlug ?? buildings[0]?.slug ?? null,
        bridgeOnline: status !== null,
        connectedClients: status?.connectedClients ?? 0,
      };
    },

    async get_building_schema() {
      return {
        schemaVersion: 1,
        camera: {
          projection: 'orthographic_trimetric',
          presets: ['trimetric_25_50', 'isometric'],
          facadeAngleDeg: 25,
          rightWallAngleDeg: 50,
          isometricAngleDeg: 30,
          elevationDeg: 48.20016,
          azimuthDeg: 32.02735,
          verticalAxis: '+Y (strictly vertical on screen)',
          mainFacadeNormal: '+Z',
          mainFacadeEdgeDir: '-X (runs up-left at exact 25.00°)',
          rightWallNormal: '+X',
          rightWallEdgeDir: '-Z (runs up-right at exact 50.00°)',
          nearestCorner: '(+W/2, 0, +D/2)',
        },
        grid: {
          unitSize: 1.0,
          origin: 'center of W x D footprint on ground plane Y=0',
          xRange: '[-W/2, +W/2]',
          zRange: '[-D/2, +D/2]',
        },
        generators: [...GENERATOR_TYPES],
        generatorParams: GENERATOR_PARAM_GUIDE,
        categories: [...ELEMENT_CATEGORIES],
        categoryDefaultMinDetail: { ...CATEGORY_DEFAULT_MIN_DETAIL },
        materialSlots: [...MATERIAL_SLOT_NAMES],
        proceduralSurfaces: [...PROCEDURAL_SURFACE_TYPES],
        defaultPalette: { ...DEFAULT_PALETTE },
        propVariants: [...PROP_VARIANTS],
        ornateCrownStyles: [...ORNATE_CROWN_STYLES],
        defaultLighting: { ...DEFAULT_LIGHTING },
        exportResolutions: [512, 1024, 2048],
        foliageParticles: {
          leafParticlesDefault: true,
          grassTuftsDefault: true,
          appliesTo: ['stylized_tree', 'stylized_bush', 'flower_bed', 'masonry_base', 'floating_rock_island', 'foliage_scatter'],
          detailToggle: 'O(1) subMinDetail visibility toggles (leaves >= 30, grass tufts >= 25)',
        },
        materialLayers: {
          architecture: '3 independent toggleable layers per material override (Slot -> Category -> Subgroup -> Element)',
          colorLayer: '{ enabled, color, fillMode: "solid"|"vertical_gradient"|"radial_gradient", gradientTopColor, gradientBottomColor, gradientBias, gradientContrast, roughness, metalness }',
          pbrLayer: '{ enabled, blendMode: "replace"|"multiply", tintStrength, texture: CustomTextureConfig }',
          stylizedLayer: '{ enabled, handPaintStrength, handPaintStyle, proceduralSurface, surfaceScale, surfaceStrength, edgeWear, topCover, topCoverColor, heightGradient, brushNormalStrength, brushNormalScale, brushFacets, translucency, emissiveGlowIntensity, emissiveGlowColor, foliageHueRange, foliageSatRange, foliageValRange, foliageCrownGradient }',
          singleHandPaintNote: 'Hand-Paint is controlled strictly per-material inside stylizedLayer (never double-multiplied with global LightingTab sliders).',
        },
        lightingTerminatorAndBloom: {
          terminator: 'Artistic shadow terminator & rim light in defaultLighting / studioState.lighting: { terminatorSharpness (0..1), terminatorShift (-0.5..0.5), terminatorWarmth (0..1), terminatorColor, rimIntensity (0..1.5) }',
          selectiveBloom: 'Alpha-safe half-res Dual Kawase selective HDR bloom: { bloomEnabled, bloomThreshold (0.3..2.5), bloomStrength (0..2), bloomRadius (0.2..2.5) }. Triggered by light_glow, emissive windows/crystals, and stylizedLayer.emissiveGlowIntensity.',
        },
        foliageScatter: {
          generator: 'foliage_scatter',
          rendering: 'GPU-instanced landscaping around building footprint in <= 7 InstancedMesh draw calls with automatic ground-level exclusion boxes & per-instance HSV tone variation',
          keyParams: '{ seed, density, grassDensity, bushDensity, treeDensity, flowerDensity, innerMargin, outerRadius, clustering, hugWalls, treeShapes, scaleMin, scaleMax, groundY }',
        },
        texturePipeline: {
          blueprintField: 'defaultMaterialOverrides (auto-loaded & bundled in portable builds; element colorOverride multiplies cleanly with neutral slot textures)',
          generatorScript: 'node scripts/generate-textures.mjs --out buildings/<slug>/textures --preset medieval --size 512 --seed 42',
          builtInPresets: ['plaster_wall.png', 'stone_wall.png', 'carved_trim.png', 'roof_shingles.png', 'terracotta_tiles.png', 'cliff_rock.png', 'wood_planks.png', 'meadow_turf.png', 'amber_glass.png'],
          crystalSlotNote: 'Use materialSlot="crystal" for glowing faceted gems/crystals (dedicated Fresnel jewel shader); keep gold metalness around 0.46-0.60 with luminous warm trim.',
        },
        glbPipeline: {
          cadTool: 'tools/sculta/sculta.exe eval --strict --critique --profile visual --scene --render exports/<slug>_quad.png --view quad --size 1024 --out exports/<slug>_raw.glb sculta/<slug>.sculta',
          modularizeAndLodScript: 'node scripts/glb-pipeline.mjs exports/<slug>_raw.glb buildings/<slug>/assets --spec sculta/<slug>-modules.json --url-prefix /api/buildings/<slug>/assets --manifest sculta/<slug>-manifest.json --qa-out sculta/<slug>-qa.json --crease-angle 45',
          zeroExternalDeps: 'Pure Node.js + sculta.exe (0 Python, 0 external runtimes; runs directly inside portable via runtime/node.exe app/glb-pipeline.cjs)',
        },
        turnaroundWorkflow: {
          batchCaptureTool: 'capture_views (front, rear, left, right, top, trimetric_25_50 in one call)',
        },
        detailConsolidationRules: {
          high_70_to_100: 'Full authored opening count, mullions enabled, all secondary details visible',
          medium_35_to_69:
            '3+ window rows consolidate (~60%, min 2) and widen ~1.32x; secondary openings hide below 45%',
          low_0_to_34:
            '2+ window rows consolidate to 1 bold iconic window (~1.48-1.72x wider), mullions off, secondary doors/windows hidden',
        },
        persistenceSplit: {
          blueprintJson: 'Declarative AI-owned geometry, palette, defaultLighting & defaultMaterialOverrides (safe to regenerate)',
          studioStateJson:
            'User constructor overrides, detailLevel, lighting, custom textures (preserved across blueprint updates unless resetUserOverrides=true)',
        },
        guidePath: 'docs/BUILDING_AUTHORING_GUIDE.md',
        skillPath: '.agents/skills/building-studio-architect/SKILL.md',
      };
    },

    async get_active_scene(input: { slug?: string } = {}): Promise<ActiveSceneResult> {
      const slug = await resolveTargetSlug(input.slug);
      const loaded = await storage.getBuilding(slug);
      const merged = mergeBlueprintWithStudioState(loaded.blueprint, loaded.studioState);

      return {
        slug,
        blueprint: loaded.blueprint,
        studioState: loaded.studioState,
        mergedElements: merged.elements,
        effectiveGroups: merged.groups,
        usedMaterialSlots: inferUsedMaterialSlotsForElements(
          merged.elements,
          merged.materialLabels,
        ),
        effectiveLighting: merged.lighting,
        effectiveDetailLevel: merged.detailLevel,
        effectivePalette: merged.palette,
        textures: loaded.textures,
        assets: loaded.assets,
        referenceUrl: loaded.referenceUrl,
      };
    },

    async create_or_update_building(input: {
      blueprint: BuildingBlueprintInput;
      resetUserOverrides?: boolean;
      clearOverrides?: string[];
    }): Promise<WriteBuildingResult> {
      // Always validate locally first for crisp Zod errors even if Bridge is offline
      const validated = BuildingBlueprintSchema.parse(input.blueprint);

      const bridgeRes = await callBridge<{
        blueprint: BuildingBlueprint;
        studioState: StudioState;
        error?: string;
      }>(
        bridgeUrl,
        `/api/buildings/${encodeURIComponent(validated.slug)}/blueprint`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            blueprint: validated,
            resetUserOverrides: Boolean(input.resetUserOverrides),
            clearOverrides: input.clearOverrides,
          }),
        },
        bridgeTimeoutMs,
      );

      if (bridgeRes.reachable) {
        if (!bridgeRes.ok) {
          throw new StorageError(
            bridgeRes.data?.error ?? `Bridge rejected blueprint update (HTTP ${bridgeRes.status})`,
            bridgeRes.status,
          );
        }
        return {
          ok: true,
          slug: bridgeRes.data.blueprint.slug,
          blueprint: bridgeRes.data.blueprint,
          studioState: bridgeRes.data.studioState,
          elementCount: bridgeRes.data.blueprint.elements.length,
          bridgeSynced: true,
        };
      }

      const saved = await storage.saveBlueprint(validated, {
        resetUserOverrides: input.resetUserOverrides,
        clearOverrides: input.clearOverrides,
      });

      return {
        ok: true,
        slug: saved.blueprint.slug,
        blueprint: saved.blueprint,
        studioState: saved.studioState,
        elementCount: saved.blueprint.elements.length,
        bridgeSynced: false,
      };
    },

    async patch_elements(input: {
      slug: string;
      operations: PatchOp[];
      clearOverrides?: string[];
    }): Promise<WriteBuildingResult> {
      const bridgeRes = await callBridge<{
        blueprint: BuildingBlueprint;
        studioState: StudioState;
        error?: string;
      }>(
        bridgeUrl,
        `/api/buildings/${encodeURIComponent(input.slug)}/patch`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            operations: input.operations,
            clearOverrides: input.clearOverrides,
          }),
        },
        bridgeTimeoutMs,
      );

      if (bridgeRes.reachable) {
        if (!bridgeRes.ok) {
          throw new StorageError(
            bridgeRes.data?.error ?? `Bridge rejected patch (HTTP ${bridgeRes.status})`,
            bridgeRes.status,
          );
        }
        return {
          ok: true,
          slug: input.slug,
          blueprint: bridgeRes.data.blueprint,
          studioState: bridgeRes.data.studioState,
          elementCount: bridgeRes.data.blueprint.elements.length,
          bridgeSynced: true,
        };
      }

      const saved = await storage.patchElements(input.slug, input.operations, input.clearOverrides);
      return {
        ok: true,
        slug: input.slug,
        blueprint: saved.blueprint,
        studioState: saved.studioState,
        elementCount: saved.blueprint.elements.length,
        bridgeSynced: false,
      };
    },

    async bake_building_copy(input: BakeBuildingCopyInput = {}): Promise<BakeBuildingCopyResult> {
      const sourceSlug = await resolveTargetSlug(input.slug);

      const bridgeRes = await callBridge<{
        blueprint: BuildingBlueprint;
        studioState: StudioState;
        originalSlug: string;
        referenceUrl?: string | null;
        error?: string;
      }>(
        bridgeUrl,
        `/api/buildings/${encodeURIComponent(sourceSlug)}/bake-copy`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            newSlug: input.newSlug,
            newName: input.newName,
          }),
        },
        bridgeTimeoutMs,
      );

      if (bridgeRes.reachable) {
        if (!bridgeRes.ok) {
          throw new StorageError(
            bridgeRes.data?.error ?? `Bridge rejected bake-copy (HTTP ${bridgeRes.status})`,
            bridgeRes.status,
          );
        }
        return {
          ok: true,
          originalSlug: bridgeRes.data.originalSlug ?? sourceSlug,
          slug: bridgeRes.data.blueprint.slug,
          blueprint: bridgeRes.data.blueprint,
          studioState: bridgeRes.data.studioState,
          elementCount: bridgeRes.data.blueprint.elements.length,
          referenceUrl: bridgeRes.data.referenceUrl ?? null,
          bridgeSynced: true,
        };
      }

      const baked = await storage.bakeCopy(sourceSlug, {
        newSlug: input.newSlug,
        newName: input.newName,
      });
      return {
        ok: true,
        originalSlug: baked.originalSlug,
        slug: baked.blueprint.slug,
        blueprint: baked.blueprint,
        studioState: baked.studioState,
        elementCount: baked.blueprint.elements.length,
        referenceUrl: baked.referenceUrl,
        bridgeSynced: false,
      };
    },

    async set_studio_params(input: SetStudioParamsInput): Promise<SetStudioParamsResult> {
      const slug = await resolveTargetSlug(input.slug);
      const loaded = await storage.getBuilding(slug);

      const nextCamera = {
        ...loaded.studioState.camera,
        ...(input.camera ?? {}),
        ...(input.cameraPreset !== undefined ? { preset: input.cameraPreset } : {}),
      };

      const nextState = StudioStateSchema.parse({
        ...loaded.studioState,
        detailLevel: input.detailLevel ?? loaded.studioState.detailLevel,
        buildingRotationY: input.buildingRotationY ?? loaded.studioState.buildingRotationY,
        vfxPaused: input.vfxPaused ?? loaded.studioState.vfxPaused,
        vfxFrame: input.vfxFrame ?? loaded.studioState.vfxFrame,
        showGrid: input.showGrid ?? loaded.studioState.showGrid,
        backdrop: input.backdrop ?? loaded.studioState.backdrop,
        lighting: input.lighting
          ? { ...loaded.studioState.lighting, ...input.lighting }
          : loaded.studioState.lighting,
        materialLabels: input.materialLabels
          ? { ...loaded.studioState.materialLabels, ...input.materialLabels }
          : loaded.studioState.materialLabels,
        camera: nextCamera,
        updatedAt: new Date().toISOString(),
      });

      const saved = await saveStudioStateViaBridgeOrDisk(slug, nextState);
      return {
        ok: true,
        slug,
        studioState: saved.studioState,
        bridgeSynced: saved.bridgeSynced,
      };
    },

    async apply_texture(input: ApplyTextureInput): Promise<ApplyTextureResult> {
      const loaded = await storage.getBuilding(input.slug);
      const merged = mergeBlueprintWithStudioState(loaded.blueprint, loaded.studioState);

      // Verify target validity before writing texture file
      if (input.targetType === 'element') {
        const exists =
          loaded.blueprint.elements.some((e) => e.id === input.targetId) ||
          loaded.studioState.userAddedElements.some((e) => e.id === input.targetId);
        if (!exists) {
          throw new StorageError(
            `Element "${input.targetId}" not found in building "${input.slug}"`,
            404,
          );
        }
      } else if (input.targetType === 'group') {
        if (!merged.groups[input.targetId]) {
          throw new StorageError(
            `Group "${input.targetId}" not found in building "${input.slug}"`,
            404,
          );
        }
      } else if (input.targetType !== 'materialSlot') {
        throw new StorageError('targetType must be "element", "group", or "materialSlot"', 400);
      }

      let filename: string;
      let buffer: Buffer;
      if (input.sourcePath) {
        const resolvedSource = path.resolve(input.sourcePath);
        buffer = await fs.readFile(resolvedSource);
        filename = input.filename ?? path.basename(resolvedSource);
      } else if (input.base64) {
        buffer = decodeBase64Payload(input.base64);
        filename = input.filename ?? `${input.targetId}.png`;
      } else {
        throw new StorageError('apply_texture requires either "sourcePath" or "base64"', 400);
      }

      // Upload via Bridge if online, otherwise save directly via BuildingStorage
      let savedFilename: string;
      let textureUrl: string;
      let bridgeSynced = false;

      const uploadRes = await callBridge<{ filename: string; url: string; error?: string }>(
        bridgeUrl,
        `/api/buildings/${encodeURIComponent(input.slug)}/textures`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filename,
            base64: buffer.toString('base64'),
          }),
        },
        bridgeTimeoutMs,
      );

      if (uploadRes.reachable) {
        if (!uploadRes.ok) {
          throw new StorageError(
            uploadRes.data?.error ?? `Bridge rejected texture upload (HTTP ${uploadRes.status})`,
            uploadRes.status,
          );
        }
        savedFilename = uploadRes.data.filename;
        textureUrl = uploadRes.data.url;
        bridgeSynced = true;
      } else {
        const saved = await storage.saveTexture(input.slug, filename, buffer);
        savedFilename = saved.filename;
        textureUrl = saved.url;
      }

      const textureConfig = CustomTextureConfigSchema.parse({
        ...(input.textureConfig ?? {}),
        url: textureUrl,
      });

      const pbrPatch: Partial<CustomMaterialOverride> = {
        texture: textureConfig,
        pbrLayer: {
          enabled: true,
          blendMode: input.blendMode ?? 'multiply',
          tintStrength: input.tintStrength ?? 0.85,
          texture: textureConfig,
        },
      };

      const nextState: StudioState = structuredClone(loaded.studioState);
      if (input.targetType === 'materialSlot') {
        nextState.materialOverrides[input.targetId] =
          mergeCustomMaterialOverrides(nextState.materialOverrides[input.targetId], pbrPatch) ??
          pbrPatch;
      } else if (input.targetType === 'group') {
        const baseGrp = nextState.groups[input.targetId] ?? merged.groups[input.targetId];
        if (baseGrp) {
          nextState.groups[input.targetId] = {
            ...structuredClone(baseGrp),
            customMaterial: mergeCustomMaterialOverrides(baseGrp.customMaterial, pbrPatch),
          };
        }
      } else {
        const prevOverride = nextState.elementOverrides[input.targetId] ?? {};
        nextState.elementOverrides[input.targetId] = {
          ...prevOverride,
          customMaterial: mergeCustomMaterialOverrides(prevOverride.customMaterial, pbrPatch),
        };
      }

      const persisted = await saveStudioStateViaBridgeOrDisk(input.slug, nextState);
      bridgeSynced = persisted.bridgeSynced;

      return {
        ok: true,
        slug: input.slug,
        targetType: input.targetType,
        targetId: input.targetId,
        filename: savedFilename,
        textureUrl,
        studioState: persisted.studioState,
        bridgeSynced,
      };
    },

    async set_material_layers(input: SetMaterialLayersInput): Promise<SetMaterialLayersResult> {
      const slug = await resolveTargetSlug(input.slug);
      const loaded = await storage.getBuilding(slug);
      const merged = mergeBlueprintWithStudioState(loaded.blueprint, loaded.studioState);
      const scope = input.scope ?? 'studioState';

      if (input.targetType === 'materialSlot') {
        if (!MATERIAL_SLOT_NAMES.includes(input.targetId as MaterialSlotName)) {
          throw new StorageError(
            `Unknown materialSlot "${input.targetId}". Valid slots: ${MATERIAL_SLOT_NAMES.join(', ')}`,
            400,
          );
        }
      } else if (input.targetType === 'element') {
        const exists =
          loaded.blueprint.elements.some((e) => e.id === input.targetId) ||
          loaded.studioState.userAddedElements.some((e) => e.id === input.targetId);
        if (!exists) {
          throw new StorageError(`Element "${input.targetId}" not found in "${slug}"`, 404);
        }
      } else if (input.targetType === 'group') {
        if (!merged.groups[input.targetId]) {
          throw new StorageError(`Group "${input.targetId}" not found in "${slug}"`, 404);
        }
      }

      const layerPatchRaw: Record<string, unknown> = {};
      if (input.colorLayer) layerPatchRaw.colorLayer = input.colorLayer;
      if (input.pbrLayer) layerPatchRaw.pbrLayer = input.pbrLayer;
      if (input.stylizedLayer) layerPatchRaw.stylizedLayer = input.stylizedLayer;
      const validatedPatch =
        Object.keys(layerPatchRaw).length > 0
          ? CustomMaterialOverrideSchema.parse(layerPatchRaw)
          : undefined;

      if (scope === 'blueprint') {
        if (input.targetType !== 'materialSlot') {
          throw new StorageError(
            'scope="blueprint" is supported for targetType="materialSlot" (use patch_elements for element blueprint edits).',
            400,
          );
        }
        const nextBp: BuildingBlueprint = structuredClone(loaded.blueprint);
        nextBp.defaultMaterialOverrides = { ...(nextBp.defaultMaterialOverrides ?? {}) };
        if (input.reset) {
          delete nextBp.defaultMaterialOverrides[input.targetId];
        } else if (validatedPatch) {
          const prev = nextBp.defaultMaterialOverrides[input.targetId];
          nextBp.defaultMaterialOverrides[input.targetId] =
            mergeCustomMaterialOverrides(prev, validatedPatch) ?? validatedPatch;
        }
        if (input.label !== undefined) {
          nextBp.defaultMaterialLabels = {
            ...(nextBp.defaultMaterialLabels ?? {}),
            [input.targetId]: input.label,
          };
        }
        const bpRes = await this.create_or_update_building({ blueprint: nextBp });
        return {
          ok: true,
          slug,
          targetType: input.targetType,
          targetId: input.targetId,
          scope: 'blueprint',
          effectiveOverride: bpRes.blueprint.defaultMaterialOverrides?.[input.targetId],
          bridgeSynced: bpRes.bridgeSynced,
        };
      }

      const nextState: StudioState = structuredClone(loaded.studioState);
      let effectiveOverride: CustomMaterialOverride | undefined;

      if (input.targetType === 'materialSlot') {
        if (input.reset) {
          delete nextState.materialOverrides[input.targetId];
        } else if (validatedPatch) {
          const mergedOverride =
            mergeCustomMaterialOverrides(nextState.materialOverrides[input.targetId], validatedPatch) ??
            validatedPatch;
          nextState.materialOverrides[input.targetId] = mergedOverride;
          effectiveOverride = mergedOverride;
        }
        if (input.label !== undefined) {
          nextState.materialLabels[input.targetId] = input.label;
        }
      } else if (input.targetType === 'element') {
        const prev = nextState.elementOverrides[input.targetId] ?? {};
        const nextOv = { ...prev };
        if (input.reset) {
          delete nextOv.customMaterial;
        } else if (validatedPatch) {
          const mergedOverride =
            mergeCustomMaterialOverrides(prev.customMaterial, validatedPatch) ?? validatedPatch;
          nextOv.customMaterial = mergedOverride;
          effectiveOverride = mergedOverride;
        }
        if (input.materialSlot !== undefined) {
          nextOv.materialSlot = input.materialSlot;
        }
        nextState.elementOverrides[input.targetId] = nextOv;
      } else {
        // group (works uniformly for both custom groups and materialized auto-categories)
        const baseGrp = nextState.groups[input.targetId] ?? merged.groups[input.targetId];
        if (baseGrp) {
          const nextGrp: ElementGroup = structuredClone(baseGrp);
          if (input.reset) {
            delete nextGrp.customMaterial;
          } else if (validatedPatch) {
            const mergedOverride =
              mergeCustomMaterialOverrides(baseGrp.customMaterial, validatedPatch) ??
              validatedPatch;
            nextGrp.customMaterial = mergedOverride;
            effectiveOverride = mergedOverride;
          }
          nextState.groups[input.targetId] = nextGrp;

          // If materialSlot is reassigned on a group, apply to all member elements
          if (input.materialSlot !== undefined) {
            for (const mid of baseGrp.memberIds) {
              nextState.elementOverrides[mid] = {
                ...(nextState.elementOverrides[mid] ?? {}),
                materialSlot: input.materialSlot,
              };
            }
          }
        }
      }

      const persisted = await saveStudioStateViaBridgeOrDisk(slug, nextState);
      return {
        ok: true,
        slug,
        targetType: input.targetType,
        targetId: input.targetId,
        scope: 'studioState',
        effectiveOverride,
        bridgeSynced: persisted.bridgeSynced,
      };
    },

    async manage_groups(input: ManageGroupsInput): Promise<ManageGroupsResult> {
      const slug = await resolveTargetSlug(input.slug);
      const loaded = await storage.getBuilding(slug);
      const merged = mergeBlueprintWithStudioState(loaded.blueprint, loaded.studioState);

      if (input.action === 'list') {
        return {
          ok: true,
          slug,
          action: 'list',
          groups: merged.groups,
          bridgeSynced: false,
        };
      }

      const nextState: StudioState = structuredClone(loaded.studioState);
      let resultGroupId = input.groupId;
      let duplicatedIds: string[] | undefined;

      const makeGroupId = (prefix = 'grp') =>
        `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

      if (input.action === 'create') {
        const memberIds = Array.from(new Set(input.memberIds ?? [])).filter((id) =>
          merged.elements.some((e) => e.id === id && !e.isDeleted),
        );
        if (memberIds.length === 0) {
          throw new StorageError('manage_groups(create) requires at least 1 valid memberId.', 400);
        }
        const id = makeGroupId('grp');
        const positions = memberIds.map((mid) => {
          const el = merged.elements.find((e) => e.id === mid)!;
          return el.effectivePosition;
        });
        nextState.groups[id] = {
          id,
          name: input.name?.trim() || 'Группа',
          memberIds,
          pivot: computeGroupCentroid(positions),
          positionDelta: [0, 0, 0],
          rotationDelta: [0, 0, 0],
          scaleMult: [1, 1, 1],
          ...(input.parentGroupId ? { parentGroupId: input.parentGroupId } : {}),
        };
        resultGroupId = id;
      } else if (input.action === 'merge_groups') {
        const sourceIds = Array.from(new Set(input.groupIds ?? [])).filter(
          (gid) => Boolean(merged.groups[gid]),
        );
        if (sourceIds.length < 2) {
          throw new StorageError(
            'manage_groups(merge_groups) requires at least 2 valid groupIds.',
            400,
          );
        }
        const superId = makeGroupId('supergrp');
        const pivots = sourceIds.map((gid) => merged.groups[gid].pivot);
        nextState.groups[superId] = {
          id: superId,
          name: input.name?.trim() || 'Общая группа',
          memberIds: [],
          pivot: computeGroupCentroid(pivots),
          positionDelta: [0, 0, 0],
          rotationDelta: [0, 0, 0],
          scaleMult: [1, 1, 1],
        };
        for (const gid of sourceIds) {
          const baseGrp = nextState.groups[gid] ?? merged.groups[gid];
          if (baseGrp) {
            nextState.groups[gid] = {
              ...structuredClone(baseGrp),
              parentGroupId: superId,
            };
          }
        }
        resultGroupId = superId;
      } else if (
        input.action === 'rename' ||
        input.action === 'transform' ||
        input.action === 'set_visibility' ||
        input.action === 'set_material_slot'
      ) {
        const gid = input.groupId;
        if (!gid || !merged.groups[gid]) {
          throw new StorageError(`Group "${gid ?? ''}" not found in "${slug}"`, 404);
        }
        const baseGrp = nextState.groups[gid] ?? merged.groups[gid];
        const nextGrp: ElementGroup = structuredClone(baseGrp);
        if (input.action === 'rename' && input.name) nextGrp.name = input.name.trim();
        if (input.action === 'transform') {
          if (input.positionDelta) nextGrp.positionDelta = input.positionDelta;
          if (input.rotationDelta) nextGrp.rotationDelta = input.rotationDelta;
          if (input.scaleMult) nextGrp.scaleMult = input.scaleMult;
        }
        if (input.action === 'set_visibility' && input.hidden !== undefined) {
          nextGrp.hidden = input.hidden;
        }
        nextState.groups[gid] = nextGrp;
        if (input.action === 'set_material_slot' && input.materialSlot !== undefined) {
          for (const mid of baseGrp.memberIds) {
            nextState.elementOverrides[mid] = {
              ...(nextState.elementOverrides[mid] ?? {}),
              materialSlot: input.materialSlot,
            };
          }
        }
      } else if (input.action === 'ungroup') {
        const gid = input.groupId;
        if (!gid || !nextState.groups[gid] || isCategoryGroupId(gid)) {
          throw new StorageError(
            `Custom group "${gid ?? ''}" not found (auto-category groups cannot be ungrouped).`,
            404,
          );
        }
        const parentOfDeleted = nextState.groups[gid].parentGroupId;
        delete nextState.groups[gid];
        for (const [cid, cg] of Object.entries(nextState.groups)) {
          if (cg.parentGroupId === gid) {
            const updated: ElementGroup = { ...cg };
            if (parentOfDeleted) updated.parentGroupId = parentOfDeleted;
            else delete updated.parentGroupId;
            nextState.groups[cid] = updated;
          }
        }
      } else if (input.action === 'duplicate') {
        const offset: Vec3 = input.offset ?? [0.6, 0, 0.6];
        const targetGroup = input.groupId ? merged.groups[input.groupId] : undefined;
        const targetMemberIds = targetGroup
          ? targetGroup.memberIds
          : (input.memberIds ?? []);
        if (targetMemberIds.length === 0) {
          throw new StorageError(
            'manage_groups(duplicate) requires a valid groupId or non-empty memberIds.',
            400,
          );
        }
        const cloneIds: string[] = [];
        for (const mid of targetMemberIds) {
          const src = merged.elements.find((e) => e.id === mid && !e.isDeleted);
          if (!src) continue;
          const cloneId = `${src.id}-copy-${Math.random().toString(36).slice(2, 6)}`;
          cloneIds.push(cloneId);
          nextState.userAddedElements.push({
            id: cloneId,
            name: `${src.name} (копия)`,
            type: src.type,
            category: src.category,
            position: [
              src.effectivePosition[0] + offset[0],
              src.effectivePosition[1] + offset[1],
              src.effectivePosition[2] + offset[2],
            ],
            rotation: [...src.effectiveRotation],
            scale: [...src.effectiveScale],
            ...(src.materialSlot ? { materialSlot: src.materialSlot } : {}),
            ...(src.colorOverride ? { colorOverride: src.colorOverride } : {}),
            ...(src.customMaterial ? { customMaterial: structuredClone(src.customMaterial) } : {}),
            ...(src.effectiveDeform ? { deform: structuredClone(src.effectiveDeform) } : {}),
            params: structuredClone(src.params),
          } as StudioState['userAddedElements'][number]);
        }
        duplicatedIds = cloneIds;
        if (targetGroup && cloneIds.length > 0) {
          const cloneGrpId = makeGroupId('grp');
          nextState.groups[cloneGrpId] = {
            id: cloneGrpId,
            name: `${targetGroup.name} (копия)`,
            memberIds: cloneIds,
            pivot: [
              targetGroup.pivot[0] + offset[0],
              targetGroup.pivot[1] + offset[1],
              targetGroup.pivot[2] + offset[2],
            ],
            positionDelta: [0, 0, 0],
            rotationDelta: [0, 0, 0],
            scaleMult: [1, 1, 1],
            ...(targetGroup.customMaterial
              ? { customMaterial: structuredClone(targetGroup.customMaterial) }
              : {}),
          };
          resultGroupId = cloneGrpId;
        }
      }

      const persisted = await saveStudioStateViaBridgeOrDisk(slug, nextState);
      const afterMerged = mergeBlueprintWithStudioState(loaded.blueprint, persisted.studioState);
      return {
        ok: true,
        slug,
        action: input.action,
        ...(resultGroupId ? { groupId: resultGroupId } : {}),
        groups: afterMerged.groups,
        ...(duplicatedIds ? { duplicatedIds } : {}),
        bridgeSynced: persisted.bridgeSynced,
      };
    },

    async scatter_foliage(input: ScatterFoliageInput): Promise<ScatterFoliageResult> {
      const slug = await resolveTargetSlug(input.slug);
      const loaded = await storage.getBuilding(slug);
      const merged = mergeBlueprintWithStudioState(loaded.blueprint, loaded.studioState);
      const action = input.action ?? 'upsert';
      const elementId = input.elementId?.trim() || 'foliage-scatter';

      if (action === 'remove') {
        const exists = loaded.blueprint.elements.some((e) => e.id === elementId);
        if (!exists) {
          return { ok: true, slug, action: 'remove', elementId, bridgeSynced: false };
        }
        const res = await this.patch_elements({
          slug,
          operations: [{ op: 'remove', id: elementId }],
        });
        return {
          ok: true,
          slug,
          action: 'remove',
          elementId,
          bridgeSynced: res.bridgeSynced,
        };
      }

      const existingEl = loaded.blueprint.elements.find(
        (e) => e.id === elementId && e.type === 'foliage_scatter',
      );
      const prevParams = existingEl ? (existingEl.params as Partial<FoliageScatterParams>) : {};

      const seed = input.randomizeSeed
        ? Math.floor(1 + Math.random() * 999999)
        : (input.seed ?? prevParams.seed ?? 42);

      const scatterParams = FoliageScatterParamsSchema.parse({
        ...prevParams,
        seed,
        ...(input.density !== undefined ? { density: input.density } : {}),
        ...(input.grassDensity !== undefined ? { grassDensity: input.grassDensity } : {}),
        ...(input.bushDensity !== undefined ? { bushDensity: input.bushDensity } : {}),
        ...(input.treeDensity !== undefined ? { treeDensity: input.treeDensity } : {}),
        ...(input.flowerDensity !== undefined ? { flowerDensity: input.flowerDensity } : {}),
        ...(input.exclusionShape !== undefined ? { exclusionShape: input.exclusionShape } : {}),
        ...(input.innerRadius !== undefined ? { innerRadius: input.innerRadius } : {}),
        ...(input.innerMargin !== undefined ? { innerMargin: input.innerMargin } : {}),
        ...(input.outerRadius !== undefined ? { outerRadius: input.outerRadius } : {}),
        ...(input.clustering !== undefined ? { clustering: input.clustering } : {}),
        ...(input.hugWalls !== undefined ? { hugWalls: input.hugWalls } : {}),
        ...(input.treeShapes !== undefined ? { treeShapes: input.treeShapes } : {}),
        ...(input.scaleMin !== undefined ? { scaleMin: input.scaleMin } : {}),
        ...(input.scaleMax !== undefined ? { scaleMax: input.scaleMax } : {}),
        ...(input.groundY !== undefined ? { groundY: input.groundY } : {}),
      });

      const exclusionBoxes = estimateGroundExclusionBoxes(
        merged.elements,
        loaded.blueprint.footprint,
      );
      const placements = computeFoliageScatterPlacements(
        scatterParams,
        loaded.blueprint.footprint,
        exclusionBoxes,
      );
      const counts = {
        grass: placements.grassTufts.length,
        flowers: placements.flowers.length,
        bushes: placements.bushes.length,
        trees: placements.trees.length,
        total:
          placements.grassTufts.length +
          placements.flowers.length +
          placements.bushes.length +
          placements.trees.length,
      };

      if (action === 'bake') {
        const ops: PatchOp[] = [];
        const bakedElementIds: string[] = [];
        const bakeGroupId = input.groupId ?? 'foliage_baked';

        placements.trees.forEach((t, idx) => {
          const id = `${elementId}-tree-${idx + 1}`;
          bakedElementIds.push(id);
          ops.push({
            op: 'add',
            element: {
              id,
              name: `Дерево ${idx + 1}`,
              type: 'stylized_tree',
              category: 'foliage',
              groupId: bakeGroupId,
              position: [t.x, t.y, t.z],
              rotation: [0, t.rotationY, 0],
              scale: [1, 1, 1],
              params: {
                height: Number((1.75 * t.scale).toFixed(3)),
                shape: t.shape,
                leafParticles: true,
                grassTufts: true,
                seed: scatterParams.seed + idx * 17 + 1,
              },
            },
          });
        });

        placements.bushes.forEach((b, idx) => {
          const id = `${elementId}-bush-${idx + 1}`;
          bakedElementIds.push(id);
          ops.push({
            op: 'add',
            element: {
              id,
              name: `Куст ${idx + 1}`,
              type: 'stylized_bush',
              category: 'foliage',
              groupId: bakeGroupId,
              position: [b.x, b.y, b.z],
              rotation: [0, b.rotationY, 0],
              scale: [1, 1, 1],
              params: {
                radius: Number((0.36 * b.scale).toFixed(3)),
                leafParticles: true,
                grassTufts: true,
                seed: scatterParams.seed + idx * 31 + 101,
              },
            },
          });
        });

        if (input.keepGroundCover !== false) {
          const groundOnlyParams = {
            ...scatterParams,
            treeDensity: 0,
            bushDensity: 0,
          };
          if (existingEl) {
            ops.push({ op: 'update', id: elementId, patch: { params: groundOnlyParams } });
          } else {
            ops.push({
              op: 'add',
              element: {
                id: elementId,
                name: input.name ?? 'Авто-озеленение (трава и цветы)',
                type: 'foliage_scatter',
                category: 'foliage',
                groupId: input.groupId ?? 'foliage',
                position: [0, 0, 0],
                params: groundOnlyParams,
              },
            });
          }
        } else if (existingEl) {
          ops.push({ op: 'remove', id: elementId });
        }

        const res = await this.patch_elements({ slug, operations: ops });
        return {
          ok: true,
          slug,
          action: 'bake',
          elementId,
          seed: scatterParams.seed,
          counts,
          bakedElementIds,
          bridgeSynced: res.bridgeSynced,
        };
      }

      // Default: upsert foliage_scatter element
      const op: PatchOp = existingEl
        ? {
            op: 'update',
            id: elementId,
            patch: {
              ...(input.name ? { name: input.name } : {}),
              ...(input.groupId ? { groupId: input.groupId } : {}),
              params: scatterParams,
            },
            clearOverride: true,
          }
        : {
            op: 'add',
            element: {
              id: elementId,
              name: input.name ?? 'Авто-озеленение вокруг здания',
              type: 'foliage_scatter',
              category: 'foliage',
              groupId: input.groupId ?? 'foliage',
              position: [0, 0, 0],
              params: scatterParams,
            },
          };

      const res = await this.patch_elements({ slug, operations: [op] });
      return {
        ok: true,
        slug,
        action: 'upsert',
        elementId,
        seed: scatterParams.seed,
        counts,
        bridgeSynced: res.bridgeSynced,
      };
    },

    async scatter_ivy(input: ScatterIvyInput): Promise<ScatterIvyResult> {
      const slug = await resolveTargetSlug(input.slug);
      const loaded = await storage.getBuilding(slug);
      const action = input.action ?? 'upsert';
      const elementId = input.elementId?.trim() || 'ivy-scatter';

      if (action === 'remove') {
        const exists = loaded.blueprint.elements.some((e) => e.id === elementId);
        if (!exists) {
          return { ok: true, slug, action: 'remove', elementId, bridgeSynced: false };
        }
        const res = await this.patch_elements({
          slug,
          operations: [{ op: 'remove', id: elementId }],
        });
        return {
          ok: true,
          slug,
          action: 'remove',
          elementId,
          bridgeSynced: res.bridgeSynced,
        };
      }

      const existingEl = loaded.blueprint.elements.find(
        (e) => e.id === elementId && e.type === 'ivy_scatter',
      );
      const prevParams = existingEl ? (existingEl.params as Partial<IvyScatterParams>) : {};

      const seed = input.randomizeSeed
        ? Math.floor(1 + Math.random() * 999999)
        : (input.seed ?? prevParams.seed ?? 108);

      const ivyParams = IvyScatterParamsSchema.parse({
        ...prevParams,
        seed,
        ...(input.targetZones !== undefined ? { targetZones: input.targetZones } : {}),
        ...(input.targetSides !== undefined ? { targetSides: input.targetSides } : {}),
        ...(input.targetSlots !== undefined ? { targetSlots: input.targetSlots } : {}),
        ...(input.targetElementIds !== undefined ? { targetElementIds: input.targetElementIds } : {}),
        ...(input.targetGroupIds !== undefined ? { targetGroupIds: input.targetGroupIds } : {}),
        ...(input.growthDirection !== undefined ? { growthDirection: input.growthDirection } : {}),
        ...(input.strandCount !== undefined ? { strandCount: input.strandCount } : {}),
        ...(input.climbLength !== undefined ? { climbLength: input.climbLength } : {}),
        ...(input.branchiness !== undefined ? { branchiness: input.branchiness } : {}),
        ...(input.droop !== undefined ? { droop: input.droop } : {}),
        ...(input.leafDensity !== undefined ? { leafDensity: input.leafDensity } : {}),
        ...(input.leafSize !== undefined ? { leafSize: input.leafSize } : {}),
        ...(input.stemThickness !== undefined ? { stemThickness: input.stemThickness } : {}),
        ...(input.surfaceOffset !== undefined ? { surfaceOffset: input.surfaceOffset } : {}),
        ...(input.minHeightFrac !== undefined ? { minHeightFrac: input.minHeightFrac } : {}),
        ...(input.maxHeightFrac !== undefined ? { maxHeightFrac: input.maxHeightFrac } : {}),
        ...(input.avoidGlass !== undefined ? { avoidGlass: input.avoidGlass } : {}),
        ...(input.flowerDensity !== undefined ? { flowerDensity: input.flowerDensity } : {}),
      });

      const op: PatchOp = existingEl
        ? {
            op: 'update',
            id: elementId,
            patch: {
              ...(input.name ? { name: input.name } : {}),
              ...(input.groupId ? { groupId: input.groupId } : {}),
              params: ivyParams,
            },
            clearOverride: true,
          }
        : {
            op: 'add',
            element: {
              id: elementId,
              name: input.name ?? 'Процедурный плющ на здании',
              type: 'ivy_scatter',
              category: 'foliage',
              groupId: input.groupId ?? 'ivy',
              position: [0, 0, 0],
              params: ivyParams,
            },
          };

      const res = await this.patch_elements({ slug, operations: [op] });
      return {
        ok: true,
        slug,
        action: 'upsert',
        elementId,
        seed: ivyParams.seed,
        params: ivyParams,
        bridgeSynced: res.bridgeSynced,
      };
    },

    async build_polygon_mesh(input: BuildPolygonMeshInput): Promise<BuildPolygonMeshResult> {
      const slug = await resolveTargetSlug(input.slug);
      const loaded = await storage.getBuilding(slug);
      const existing = loaded.blueprint.elements.find((e) => e.id === input.elementId);

      let polyParams: PolygonMeshParams;
      if (input.extrudeTop) {
        if (!existing || existing.type !== 'polygon_mesh') {
          throw new StorageError(
            `Cannot extrudeTop: polygon_mesh element "${input.elementId}" not found in "${slug}".`,
            404,
          );
        }
        polyParams = extrudePolygonTopFace(
          existing.params as PolygonMeshParams,
          input.extrudeTop.height,
          input.extrudeTop.scale ?? 1.0,
        );
      } else if (input.contour2D && input.contour2D.length >= 3) {
        const base = createExtrudedPolygonMeshData({
          points: input.contour2D,
          height: input.height ?? 1.0,
          taperTop: input.taperTop ?? 1.0,
          slopeTopX: input.slopeTopX ?? 0,
          slopeTopZ: input.slopeTopZ ?? 0,
          edgeBevel: input.edgeBevel ?? 0.03,
          creaseAngle: input.creaseAngle ?? 35,
        });
        polyParams = {
          ...base,
          ...(input.faceSlots ? { faceSlots: input.faceSlots } : {}),
          ...(input.uvMode ? { uvMode: input.uvMode } : {}),
        };
      } else if (input.vertices && input.faces) {
        polyParams = {
          vertices: input.vertices,
          faces: input.faces,
          ...(input.uvs ? { uvs: input.uvs } : {}),
          creaseAngle: input.creaseAngle ?? 35,
          edgeBevel: input.edgeBevel ?? 0,
          ...(input.faceSlots ? { faceSlots: input.faceSlots } : {}),
          uvMode: input.uvMode ?? (input.uvs ? 'explicit' : 'box'),
        };
      } else {
        throw new StorageError(
          'build_polygon_mesh requires either "contour2D" (>=3 XZ points), explicit "vertices" + "faces", or "extrudeTop".',
          400,
        );
      }

      const op: PatchOp = existing
        ? {
            op: 'update',
            id: input.elementId,
            patch: {
              ...(input.name ? { name: input.name } : {}),
              ...(input.groupId ? { groupId: input.groupId } : {}),
              ...(input.position ? { position: input.position } : {}),
              ...(input.rotation ? { rotation: input.rotation } : {}),
              ...(input.scale ? { scale: input.scale } : {}),
              ...(input.materialSlot ? { materialSlot: input.materialSlot } : {}),
              ...(input.colorOverride ? { colorOverride: input.colorOverride } : {}),
              params: polyParams,
            },
            clearOverride: true,
          }
        : {
            op: 'add',
            element: {
              id: input.elementId,
              name: input.name ?? 'Полигональный объект',
              type: 'polygon_mesh',
              category: input.category ?? 'structure',
              ...(input.groupId ? { groupId: input.groupId } : {}),
              position: input.position ?? [0, 0, 0],
              rotation: input.rotation ?? [0, 0, 0],
              scale: input.scale ?? [1, 1, 1],
              ...(input.materialSlot ? { materialSlot: input.materialSlot } : {}),
              ...(input.colorOverride ? { colorOverride: input.colorOverride } : {}),
              params: polyParams,
            } as BlueprintElementInput,
          };

      const res = await this.patch_elements({ slug, operations: [op] });
      return {
        ok: true,
        slug,
        elementId: input.elementId,
        operation: existing ? 'updated' : 'added',
        vertexCount: polyParams.vertices.length,
        faceCount: polyParams.faces.length,
        bridgeSynced: res.bridgeSynced,
      };
    },

    async capture_preview(
      input: {
        slug?: string;
        resolution?: 512 | 1024;
        view?: CaptureView;
        transparent?: boolean;
        filename?: string;
      } = {},
    ): Promise<RenderToolResult> {
      const resolution = input.resolution ?? 512;
      if (resolution !== 512 && resolution !== 1024) {
        return { ok: false, error: 'capture_preview resolution must be 512 or 1024' };
      }

      const { res: bridgeRes, headless, headlessError } =
        await postRenderWithHeadlessFallback<RenderToolResult>(
          '/api/render/capture',
          {
            slug: input.slug,
            resolution,
            view: input.view,
            transparent: input.transparent ?? false,
            filename: input.filename,
          },
          renderTimeoutMs,
        );

      if (!bridgeRes.reachable) {
        return {
          ok: false,
          error: `Studio Bridge server is offline (${bridgeUrl})${headlessError ? ` and automatic headless fallback was unavailable (${headlessError})` : ''}. Start the Studio with \`npm run dev\` and open http://localhost:5173 to capture previews.`,
        };
      }
      if (!bridgeRes.ok || !bridgeRes.data.ok) {
        return {
          ok: false,
          error:
            bridgeRes.data?.error ??
            'Studio browser tab is not connected — open http://localhost:5173 to capture previews.',
        };
      }
      return {
        ok: true,
        path: bridgeRes.data.path,
        filename: bridgeRes.data.filename,
        ...(headless ? { headless: true } : {}),
      };
    },

    async capture_views(
      input: {
        slug?: string;
        resolution?: 512 | 1024;
        views?: CaptureView[];
        transparent?: boolean;
        prefix?: string;
      } = {},
    ): Promise<{
      ok: boolean;
      slug?: string | null;
      views?: Record<string, { path: string; filename: string }>;
      headless?: boolean;
      error?: string;
    }> {
      const resolution = input.resolution ?? 512;
      if (resolution !== 512 && resolution !== 1024) {
        return { ok: false, error: 'capture_views resolution must be 512 or 1024' };
      }
      const views = input.views ?? ['front', 'rear', 'left', 'right', 'top', 'trimetric_25_50'];
      const { res: bridgeRes, headless, headlessError } = await postRenderWithHeadlessFallback<{
        ok: boolean;
        slug?: string | null;
        views?: Record<string, { path: string; filename: string }>;
        error?: string;
      }>(
        '/api/render/capture-views',
        {
          slug: input.slug,
          resolution,
          views,
          transparent: input.transparent ?? true,
          prefix: input.prefix,
        },
        Math.max(renderTimeoutMs, 60_000),
      );
      if (!bridgeRes.reachable) {
        return {
          ok: false,
          error: `Studio Bridge server is offline (${bridgeUrl})${headlessError ? ` (${headlessError})` : ''}.`,
        };
      }
      if (!bridgeRes.ok || !bridgeRes.data.ok) {
        return {
          ok: false,
          error: bridgeRes.data?.error ?? 'Studio browser tab is not connected.',
        };
      }
      return {
        ok: true,
        slug: bridgeRes.data.slug,
        views: bridgeRes.data.views,
        ...(headless ? { headless: true } : {}),
      };
    },

    async export_png(
      input: {
        slug?: string;
        resolution?: ExportResolution;
        includeGroundShadow?: boolean;
        framing?: 'autofit' | 'viewport';
        marginRatio?: number;
        enforceLockedAngle?: boolean;
        cameraPreset?: CameraPreset;
        filename?: string;
      } = {},
    ): Promise<RenderToolResult> {
      const parsedOpts = ExportOptionsSchema.safeParse({
        resolution: input.resolution ?? 1024,
        includeGroundShadow: input.includeGroundShadow,
        framing: input.framing,
        marginRatio: input.marginRatio,
        enforceLockedAngle: input.enforceLockedAngle,
        ...(input.cameraPreset !== undefined ? { cameraPreset: input.cameraPreset } : {}),
      });
      if (!parsedOpts.success) {
        return {
          ok: false,
          error: `Invalid export_png options: ${parsedOpts.error.issues.map((i) => i.message).join('; ')}`,
        };
      }

      const { res: bridgeRes, headless, headlessError } =
        await postRenderWithHeadlessFallback<RenderToolResult>(
          '/api/render/export',
          {
            slug: input.slug,
            filename: input.filename,
            ...parsedOpts.data,
          },
          renderTimeoutMs,
        );

      if (!bridgeRes.reachable) {
        return {
          ok: false,
          error: `Studio Bridge server is offline (${bridgeUrl})${headlessError ? ` and automatic headless fallback was unavailable (${headlessError})` : ''}. Start the Studio with \`npm run dev\` and open http://localhost:5173 to export PNGs.`,
        };
      }
      if (!bridgeRes.ok || !bridgeRes.data.ok) {
        return {
          ok: false,
          error:
            bridgeRes.data?.error ??
            'Studio browser tab is not connected — open http://localhost:5173 to export PNGs.',
        };
      }
      return {
        ok: true,
        path: bridgeRes.data.path,
        filename: bridgeRes.data.filename,
        ...(headless ? { headless: true } : {}),
      };
    },
  };
}
