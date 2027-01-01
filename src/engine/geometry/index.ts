import * as THREE from 'three';
import type {
  GeneratorType,
  MaterialSlotName,
} from '../../types/blueprint';
import { isElementVisibleAtDetail } from '../DetailResolver';
import type { EffectiveElement } from '../stateMerge';
import {
  buildBalcony,
  buildButtress,
  buildDome,
  buildGlassVault,
  buildOrielBay,
} from './archFeatures';
import { buildCurvedArcadeRing } from './curvedArcadeRing';
import { applyElementDeform } from './deformers';
import { buildEnergyVfx } from './energyVfx';
import { buildFloatingRockIsland } from './floatingRockIsland';
import { buildTaperedCurve } from './taperedCurve';
import { buildWaterSurface } from './waterSurface';
import { buildOrganicTimber } from './organicTimber';
import { buildLayeredRock } from './layeredRock';
import { buildLightGlow } from './lightGlow';
import { buildParticleVfx } from './particleVfx';
import { buildChamferBlock } from './chamferBlock';
import { buildProfileSweep } from './profileSweep';
import { buildArchDetail } from './archDetail';
import { buildPolygonMesh } from './polygonMesh';
import { buildLoftMesh } from './loftMesh';
import { buildFlowerBed, buildStylizedBush, buildStylizedTree } from './foliage';
import { buildFoliageScatter } from './foliageScatter';
import { buildIvyScatter } from './ivyScatter';
import { buildGatehouse } from './gatehouse';
import { buildMasonryBase, buildStoneStairs } from './masonryBase';
import { buildOrnateCrown } from './ornateCrown';
import { buildDormer, buildHipRoof, buildPitchedRoof } from './pitchedRoof';
import {
  buildCustomExtrude,
  buildCustomLathe,
  buildGlbMesh,
  buildProp,
} from './primitives';
import { buildBartizan, buildRoundTower } from './roundTower';
import type {
  BuildableElement,
  ElementBuilder,
  ExclusionBox2D,
  GeneratorRegistry,
  GeometryBuildContext,
  IvySurfaceTriangleSoup,
  MaterialOptions,
  MaterialProvider,
} from './types';
import { buildFacadeWall } from './wallFacade';

export type {
  BuildableElement,
  ElementBuilder,
  ExclusionBox2D,
  GeneratorRegistry,
  GeometryBuildContext,
  IvySurfaceTriangleSoup,
  MaterialOptions,
  MaterialProvider,
};

export { hasMaterialColorOverrideOrDisabled } from './types';
export * from './bevelUtils';
export * from './deformers';
export { buildMasonryBase, buildStoneStairs } from './masonryBase';
export { buildFacadeWall } from './wallFacade';
export { buildPitchedRoof, buildHipRoof, buildDormer } from './pitchedRoof';
export { buildRoundTower, buildBartizan } from './roundTower';
export { buildGatehouse } from './gatehouse';
export {
  buildOrielBay,
  buildBalcony,
  buildButtress,
  buildGlassVault,
  buildDome,
} from './archFeatures';
export { buildFloatingRockIsland } from './floatingRockIsland';
export { buildCurvedArcadeRing } from './curvedArcadeRing';
export { buildEnergyVfx } from './energyVfx';
export { buildTaperedCurve } from './taperedCurve';
export { buildWaterSurface } from './waterSurface';
export { buildOrganicTimber } from './organicTimber';
export { buildLayeredRock } from './layeredRock';
export { buildLightGlow } from './lightGlow';
export { buildParticleVfx } from './particleVfx';
export { buildChamferBlock } from './chamferBlock';
export { buildProfileSweep } from './profileSweep';
export { buildArchDetail } from './archDetail';
export {
  buildPolygonMesh,
  splitNormalsByCreaseAngle,
  insertVertexOnNearestEdge,
  createPolyhedronPolygonMeshData,
  createExtrudedPolygonMeshData,
  extrudePolygonTopFace,
  extractPolygonMeshDataFromObject,
  type NearestEdgeInsertionResult,
  type PolyhedronOptions,
  type PolyhedronPreset,
} from './polygonMesh';
export { buildLoftMesh } from './loftMesh';
export { buildOrnateCrown } from './ornateCrown';
export { buildStylizedTree, buildStylizedBush, buildFlowerBed } from './foliage';
export {
  buildFoliageScatter,
  composeElementBuildingMatrix,
  computeFoliageScatterPlacements,
  estimateGroundExclusionBoxes,
  minDistToExclusionBoxes,
  resolveEffectiveExclusionBoxes,
  signedDistToBox2D,
  transformExclusionBoxesToLocalSpace,
  type FoliageScatterPlan,
  type ScatterBushPlacement,
  type ScatterFlowerPlacement,
  type ScatterGrassPlacement,
  type ScatterTreePlacement,
} from './foliageScatter';
export {
  buildIvyScatter,
  extractIvySurfaceSoup,
  planIvyGrowth,
  type IvyFlowerInstance,
  type IvyGrowthPlan,
  type IvyLeafInstance,
  type IvyNode,
  type IvyStrand,
} from './ivyScatter';
export {
  buildProp,
  buildCustomExtrude,
  buildCustomLathe,
  buildGlbMesh,
  clearParsedGltfCache,
  resolveGlbMaterialSlot,
  applyGlbMaterialSlotMapping,
} from './primitives';
export { applyRoofContinuousUVs, applyWorldBoxUVs } from './bevelUtils';

export const GENERATOR_REGISTRY: GeneratorRegistry = {
  masonry_base: buildMasonryBase,
  stone_stairs: buildStoneStairs,
  facade_wall: buildFacadeWall,
  pitched_roof: buildPitchedRoof,
  hip_roof: buildHipRoof,
  dormer: buildDormer,
  round_tower: buildRoundTower,
  bartizan: buildBartizan,
  gatehouse: buildGatehouse,
  oriel_bay: buildOrielBay,
  balcony: buildBalcony,
  buttress: buildButtress,
  glass_vault: buildGlassVault,
  dome: buildDome,
  floating_rock_island: buildFloatingRockIsland,
  curved_arcade_ring: buildCurvedArcadeRing,
  ornate_crown: buildOrnateCrown,
  stylized_tree: buildStylizedTree,
  stylized_bush: buildStylizedBush,
  flower_bed: buildFlowerBed,
  prop: buildProp,
  custom_extrude: buildCustomExtrude,
  custom_lathe: buildCustomLathe,
  glb_mesh: buildGlbMesh,
  energy_vfx: buildEnergyVfx,
  tapered_curve: buildTaperedCurve,
  water_surface: buildWaterSurface,
  organic_timber: buildOrganicTimber,
  layered_rock: buildLayeredRock,
  light_glow: buildLightGlow,
  particle_vfx: buildParticleVfx,
  chamfer_block: buildChamferBlock,
  profile_sweep: buildProfileSweep,
  arch_detail: buildArchDetail,
  polygon_mesh: buildPolygonMesh,
  loft_mesh: buildLoftMesh,
  foliage_scatter: buildFoliageScatter,
  ivy_scatter: buildIvyScatter,
};

export interface PrimaryMaterialBinding {
  mesh: THREE.Mesh;
  slot: MaterialSlotName;
  options: MaterialOptions;
}

/**
 * Builds a single top-level selectable element group, applies its effective transform,
 * tags `userData.elementId` on root & every descendant for O(1) raycast resolution,
 * records primary material bindings for zero-rebuild material swaps,
 * and enforces uniform shadow casting/receiving on every mesh.
 */
export function buildElementObject(
  element: EffectiveElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const builder: ElementBuilder | undefined =
    GENERATOR_REGISTRY[element.type as GeneratorType];

  const trackedPrimaryMats = new Map<
    THREE.Material,
    { slot: MaterialSlotName; options: MaterialOptions }
  >();
  const buildCtx: GeometryBuildContext = {
    ...ctx,
    onPrimaryMaterial: (mat, slot, options) => {
      if (!trackedPrimaryMats.has(mat)) {
        trackedPrimaryMats.set(mat, { slot, options });
      }
      ctx.onPrimaryMaterial?.(mat, slot, options);
    },
  };

  const obj = builder ? builder(element, buildCtx) : new THREE.Group();
  obj.name = element.name || element.id;

  // Apply non-destructive element-level organic deformation in element local space
  // BEFORE placing at world position so all child sub-meshes (windows, shingles, trims) stay welded!
  const elDeform = element.effectiveDeform ?? element.deform;
  if (elDeform) {
    applyElementDeform(obj, elDeform);
  }

  const [px, py, pz] = element.effectivePosition;
  const [rx, ry, rz] = element.effectiveRotation;
  const [sx, sy, sz] = element.effectiveScale;
  obj.position.set(px, py, pz);
  obj.rotation.set(rx, ry, rz);
  obj.scale.set(sx, sy, sz);

  obj.userData.elementId = element.id;
  obj.userData.elementType = element.type;
  const primaryBindings: PrimaryMaterialBinding[] = [];
  obj.traverse((child) => {
    child.userData.elementId = element.id;
    if (child instanceof THREE.Mesh) {
      const isVfx = Boolean(child.userData?.isVfx || obj.userData?.isVfx);
      child.castShadow = !isVfx;
      child.receiveShadow = !isVfx;
      const meta = trackedPrimaryMats.get(child.material as THREE.Material);
      if (meta) {
        primaryBindings.push({
          mesh: child,
          slot: meta.slot,
          options: meta.options,
        });
      }
    }
  });
  obj.userData.primaryMaterialBindings = primaryBindings;

  return obj;
}

/**
 * Assembles the complete visible 3D building group from merged EffectiveElements,
 * skipping deleted, hidden, and detail-threshold-culled elements.
 */
export function buildBuildingGroup(
  elements: EffectiveElement[],
  ctx: GeometryBuildContext,
): THREE.Group {
  const root = new THREE.Group();
  root.name = 'building_root';

  for (const el of elements) {
    if (el.isDeleted || el.isHidden) continue;
    if (!isElementVisibleAtDetail(el, ctx.detailLevel)) continue;
    root.add(buildElementObject(el, ctx));
  }

  return root;
}

/**
 * Safely disposes all BufferGeometries under an Object3D tree (plus any owned per-object
 * materials such as externally loaded GLB materials, while preserving shared cached
 * StylizedMaterialLibrary materials).
 */
export function disposeObject3D(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (
      child instanceof THREE.Mesh ||
      child instanceof THREE.Line ||
      child instanceof THREE.Points
    ) {
      if (child instanceof THREE.InstancedMesh) {
        child.dispose();
      }
      if (child.geometry && child.geometry.userData?.sharedCachedGeometry !== true) {
        child.geometry.dispose();
      }
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (
          m &&
          m.userData?.disposeWithObject === true &&
          m.userData?.sharedCachedMaterial !== true
        ) {
          if (m instanceof THREE.PointsMaterial && m.map) {
            m.map.dispose();
          }
          m.dispose();
        }
      }
    }
  });
}
