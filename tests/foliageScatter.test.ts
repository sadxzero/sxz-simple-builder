import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  BuildingBlueprintSchema,
  DEFAULT_PALETTE,
  FoliageScatterParamsSchema,
  type MaterialSlotName,
} from '../src/types/blueprint';
import {
  GENERATOR_REGISTRY,
  applyBuildingDeform,
  buildElementObject,
  buildFoliageScatter,
  composeElementBuildingMatrix,
  computeFoliageScatterPlacements,
  disposeObject3D,
  minDistToExclusionBoxes,
  signedDistToBox2D,
  transformExclusionBoxesToLocalSpace,
  type ExclusionBox2D,
  type GeometryBuildContext,
  type MaterialOptions,
  type MaterialProvider,
  type PrimaryMaterialBinding,
} from '../src/engine/geometry';
import { applyBuildingHandPaintAO, HAND_PAINT_AO_ATTRIBUTE } from '../src/engine/HandPaintAO';
import { computeTightProjectedAutoFit } from '../src/engine/AlphaExporter';
import { StylizedMaterialLibrary } from '../src/engine/StylizedMaterials';
import { getElementDetailBucket } from '../src/engine/DetailResolver';
import { createStudioStore } from '../src/store/studioStore';

function createMockMaterials(palette: Record<string, string>): MaterialProvider {
  return {
    getMaterial(slot: MaterialSlotName, options?: MaterialOptions) {
      const mat = new THREE.MeshStandardMaterial({
        color: options?.colorOverride ?? palette[slot] ?? '#cccccc',
        vertexColors: Boolean(options?.vertexColors),
        alphaMap: options?.alphaMap ?? null,
        alphaTest: options?.alphaTest ?? 0,
        side: options?.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      });
      mat.userData.materialSlot = slot;
      return mat;
    },
  };
}

function makeCtx(
  detailLevel = 100,
  overrides: Partial<GeometryBuildContext> = {},
): GeometryBuildContext {
  const palette = { ...DEFAULT_PALETTE };
  return {
    detailLevel,
    palette,
    materials: createMockMaterials(palette),
    footprint: { width: 4, depth: 3 },
    ...overrides,
  };
}

describe('Phase 6: FoliageScatterParamsSchema', () => {
  it('applies calibrated defaults and validates ranges strictly', () => {
    const p = FoliageScatterParamsSchema.parse({});
    expect(p.seed).toBe(42);
    expect(p.density).toBe(1.0);
    expect(p.grassDensity).toBe(1.0);
    expect(p.bushDensity).toBe(0.8);
    expect(p.treeDensity).toBe(0.6);
    expect(p.flowerDensity).toBe(0.7);
    expect(p.exclusionShape).toBe('circle');
    expect(p.innerRadius).toBeUndefined();
    expect(p.innerMargin).toBeCloseTo(0.12, 4);
    expect(p.outerRadius).toBeCloseTo(2.6, 4);
    expect(p.scaleMin).toBeCloseTo(0.7, 4);
    expect(p.scaleMax).toBeCloseTo(1.35, 4);
    expect(p.clustering).toBeCloseTo(0.55, 4);
    expect(p.treeShapes).toEqual(['round', 'layered', 'cypress']);
    expect(p.hugWalls).toBe(true);
    expect(p.groundY).toBe(0);

    expect(() => FoliageScatterParamsSchema.parse({ density: -0.1 })).toThrow();
    expect(() => FoliageScatterParamsSchema.parse({ density: 2.5 })).toThrow();
    expect(() => FoliageScatterParamsSchema.parse({ outerRadius: 0.1 })).toThrow();
    expect(() => FoliageScatterParamsSchema.parse({ outerRadius: 15 })).toThrow();
    expect(() => FoliageScatterParamsSchema.parse({ clustering: 1.5 })).toThrow();
    expect(() => FoliageScatterParamsSchema.parse({ treeShapes: ['palm'] })).toThrow();
  });

  it('registers foliage_scatter in GENERATOR_REGISTRY and DetailResolver buckets', () => {
    expect(GENERATOR_REGISTRY.foliage_scatter).toBe(buildFoliageScatter);

    const bp = BuildingBlueprintSchema.parse({
      slug: 'scatter-bucket',
      name: 'Scatter Bucket',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'sc1',
          name: 'Scatter',
          type: 'foliage_scatter',
          category: 'foliage',
          position: [0, 0, 0],
          params: {},
        },
      ],
    });
    expect(getElementDetailBucket(bp.elements[0], 100)).toBe('scatter:hi');
    expect(getElementDetailBucket(bp.elements[0], 50)).toBe('scatter:mid');
    expect(getElementDetailBucket(bp.elements[0], 20)).toBe('scatter:lo');
  });
});

describe('Phase 6: computeFoliageScatterPlacements determinism, density & strict exclusion', () => {
  it('is 100% deterministic for a given seed and produces distinct layouts for different seeds', () => {
    const footprint = { width: 4, depth: 3 };
    const planA = computeFoliageScatterPlacements({ seed: 123, density: 1.0 }, footprint);
    const planB = computeFoliageScatterPlacements({ seed: 123, density: 1.0 }, footprint);
    const planC = computeFoliageScatterPlacements({ seed: 987, density: 1.0 }, footprint);

    expect(planA).toEqual(planB);
    expect(planA.trees.length).toBeGreaterThan(0);
    expect(planA.bushes.length).toBeGreaterThan(0);
    expect(planA.grassTufts.length).toBeGreaterThan(100);
    expect(planA.flowers.length).toBeGreaterThan(10);

    // Different seed changes coordinates
    const posA = planA.trees.map((t) => `${t.x.toFixed(3)},${t.z.toFixed(3)}`).join('|');
    const posC = planC.trees.map((t) => `${t.x.toFixed(3)},${t.z.toFixed(3)}`).join('|');
    expect(posA).not.toBe(posC);
  });

  it('scales cleanly with density (0 -> empty, 2 > 1 > 0.4) and honors per-layer zeros', () => {
    const fp = { width: 4, depth: 4 };
    const zero = computeFoliageScatterPlacements({ seed: 42, density: 0 }, fp);
    expect(zero.trees).toHaveLength(0);
    expect(zero.bushes).toHaveLength(0);
    expect(zero.grassTufts).toHaveLength(0);
    expect(zero.flowers).toHaveLength(0);

    const low = computeFoliageScatterPlacements({ seed: 42, density: 0.4 }, fp);
    const med = computeFoliageScatterPlacements({ seed: 42, density: 1.0 }, fp);
    const high = computeFoliageScatterPlacements({ seed: 42, density: 2.0 }, fp);

    const totalLow = low.trees.length + low.bushes.length + low.grassTufts.length + low.flowers.length;
    const totalMed = med.trees.length + med.bushes.length + med.grassTufts.length + med.flowers.length;
    const totalHigh = high.trees.length + high.bushes.length + high.grassTufts.length + high.flowers.length;

    expect(totalLow).toBeGreaterThan(0);
    expect(totalMed).toBeGreaterThan(totalLow);
    expect(totalHigh).toBeGreaterThan(totalMed);

    const grassOnly = computeFoliageScatterPlacements(
      { seed: 42, density: 1.0, treeDensity: 0, bushDensity: 0, flowerDensity: 0, grassDensity: 1.2 },
      fp,
    );
    expect(grassOnly.trees).toHaveLength(0);
    expect(grassOnly.bushes).toHaveLength(0);
    expect(grassOnly.flowers).toHaveLength(0);
    expect(grassOnly.grassTufts.length).toBeGreaterThan(100);
  });

  it('strictly enforces ZERO overlap with multi-box building exclusion zones (walls, stairs, pond) and stays within outerRadius', () => {
    const exclusionBoxes: ExclusionBox2D[] = [
      { minX: -2.0, maxX: 2.0, minZ: -1.5, maxZ: 1.5 }, // main building hall
      { minX: -0.6, maxX: 0.6, minZ: 1.5, maxZ: 2.4 }, // front stone stairs
      { minX: 2.0, maxX: 3.4, minZ: -0.8, maxZ: 0.9 }, // side wing / pond
    ];
    const innerMargin = 0.16;
    const outerRadius = 2.8;

    const plan = computeFoliageScatterPlacements(
      {
        seed: 77,
        density: 2.0,
        exclusionShape: 'box',
        innerMargin,
        outerRadius,
        hugWalls: true,
      },
      { width: 4, depth: 3 },
      exclusionBoxes,
    );

    const allItems = [
      ...plan.trees,
      ...plan.bushes,
      ...plan.flowers,
      ...plan.grassTufts,
    ];
    expect(allItems.length).toBeGreaterThan(500);

    for (const item of allItems) {
      for (const box of exclusionBoxes) {
        const d = signedDistToBox2D(item.x, item.z, box);
        expect(d).toBeGreaterThanOrEqual(innerMargin + item.radius - 1e-6);
      }
      const dUnion = minDistToExclusionBoxes(item.x, item.z, exclusionBoxes);
      expect(dUnion).toBeLessThanOrEqual(outerRadius + 1e-6);
    }

    // Wall-hugging mode places lush bushes & grass right along the perimeter band
    const huggingGrass = plan.grassTufts.filter((g) => g.wallHugging);
    expect(huggingGrass.length).toBeGreaterThan(40);
  });

  it('defaults to smooth circular clearing (circle), supports explicit innerRadius, negative innerMargin, and ellipse mode', () => {
    // Round castle AABB 4x4 -> auto circle radius = 2.0 (no rectangular corner void!)
    const roundBox: ExclusionBox2D[] = [{ minX: -2, maxX: 2, minZ: -2, maxZ: 2 }];
    const circlePlan = computeFoliageScatterPlacements(
      {
        seed: 51,
        density: 1.8,
        innerMargin: 0.1,
        outerRadius: 2.4,
        hugWalls: true,
      },
      { width: 4, depth: 4 },
      roundBox,
    );
    expect(circlePlan.trees.length).toBeGreaterThan(0);
    expect(circlePlan.bushes.length).toBeGreaterThan(0);
    expect(circlePlan.grassTufts.length).toBeGreaterThan(150);

    // Every tree & bush stays outside circular clearing (r >= 2.1 + radius) and inside outer circle (r <= 4.5)
    for (const t of circlePlan.trees) {
      const r = Math.hypot(t.x, t.z);
      expect(r).toBeGreaterThanOrEqual(2.1 + t.radius - 1e-5);
      expect(r).toBeLessThanOrEqual(2.1 + 2.4 + 1e-5);
    }

    // Grass populates the diagonal corner area of the square AABB (where box mode left a square hole!)
    const insideSquareCorner = circlePlan.grassTufts.filter(
      (g) => Math.abs(g.x) < 2.1 && Math.abs(g.z) < 2.1 && Math.hypot(g.x, g.z) >= 2.0,
    );
    expect(insideSquareCorner.length).toBeGreaterThan(5);

    // Negative innerMargin lets grass tuck softly inside the building rim
    const tuckedPlan = computeFoliageScatterPlacements(
      {
        seed: 51,
        density: 1.5,
        exclusionShape: 'circle',
        innerRadius: 2.0,
        innerMargin: -0.6,
        outerRadius: 2.0,
      },
      { width: 4, depth: 4 },
      roundBox,
    );
    const tuckedGrass = tuckedPlan.grassTufts.filter((g) => Math.hypot(g.x, g.z) < 1.9);
    expect(tuckedGrass.length).toBeGreaterThan(10);

    // Explicit innerRadius: 0 with innerMargin: 0 allows grass across the center too
    const fullMeadow = computeFoliageScatterPlacements(
      {
        seed: 51,
        density: 1.2,
        exclusionShape: 'circle',
        innerRadius: 0,
        innerMargin: 0,
        outerRadius: 2.5,
      },
      { width: 4, depth: 4 },
      roundBox,
    );
    expect(fullMeadow.grassTufts.some((g) => Math.hypot(g.x, g.z) < 0.8)).toBe(true);

    // Ellipse mode follows 6x3 rectangular aspect cleanly
    const rectBox: ExclusionBox2D[] = [{ minX: -3, maxX: 3, minZ: -1.5, maxZ: 1.5 }];
    const ellipsePlan = computeFoliageScatterPlacements(
      {
        seed: 51,
        density: 1.5,
        exclusionShape: 'ellipse',
        innerMargin: 0.1,
        outerRadius: 2.0,
      },
      { width: 6, depth: 3 },
      rectBox,
    );
    for (const b of ellipsePlan.bushes) {
      const rx = 3.1;
      const rz = 1.6;
      const normEll = Math.hypot(b.x / rx, b.z / rz);
      expect(normEll).toBeGreaterThanOrEqual(0.98);
    }
  });
});

describe('Phase 6: buildFoliageScatter InstancedMesh rendering, draw calls & engine compatibility', () => {
  it('renders dense flora via <= 8 InstancedMesh draw calls with finite vertices, aLeafSeed, and detailLevel scaling', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'dense-meadow',
      name: 'Dense Meadow',
      footprint: { width: 5, depth: 4 },
      elements: [
        {
          id: 'scatter-1',
          name: 'Авто-озеленение',
          type: 'foliage_scatter',
          category: 'foliage',
          position: [0, 0, 0],
          params: {
            seed: 42,
            density: 2.0,
            grassDensity: 2.0,
            bushDensity: 1.6,
            treeDensity: 1.5,
            flowerDensity: 1.5,
            outerRadius: 3.2,
          },
        },
      ],
    });

    const hiCtx = makeCtx(100, { footprint: bp.footprint });
    const groupHi = buildFoliageScatter(bp.elements[0], hiCtx);

    const instancedMeshes: THREE.InstancedMesh[] = [];
    groupHi.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        expect(obj).toBeInstanceOf(THREE.InstancedMesh);
        instancedMeshes.push(obj as THREE.InstancedMesh);
      }
    });

    expect(instancedMeshes.length).toBeGreaterThanOrEqual(4);
    expect(instancedMeshes.length).toBeLessThanOrEqual(8);

    const matCheck = new THREE.Matrix4();
    let totalInstancesHi = 0;

    for (const im of instancedMeshes) {
      expect(im.count).toBeGreaterThan(0);
      totalInstancesHi += im.count;
      expect(im.boundingBox).not.toBeNull();
      expect(im.boundingSphere).not.toBeNull();
      expect(Number.isFinite(im.boundingSphere!.radius)).toBe(true);

      const pos = im.geometry.getAttribute('position');
      const norm = im.geometry.getAttribute('normal');
      const uv = im.geometry.getAttribute('uv');
      const ao = im.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE);
      expect(pos.count).toBeGreaterThan(0);
      expect(norm.count).toBe(pos.count);
      expect(uv.count).toBe(pos.count);
      expect(ao).toBeDefined();

      // Foliage, grass, bush, and tree canopy instanced meshes carry aLeafSeed in [0, 1]
      if (im.name !== 'scatter_trees_trunks') {
        const leafSeed = im.geometry.getAttribute('aLeafSeed');
        expect(leafSeed).toBeDefined();
        expect(leafSeed.itemSize).toBe(3);
        for (let i = 0; i < leafSeed.count; i++) {
          expect(leafSeed.getX(i)).toBeGreaterThanOrEqual(0);
          expect(leafSeed.getX(i)).toBeLessThanOrEqual(1);
          expect(leafSeed.getY(i)).toBeGreaterThanOrEqual(0);
          expect(leafSeed.getY(i)).toBeLessThanOrEqual(1);
          expect(leafSeed.getZ(i)).toBeGreaterThanOrEqual(0);
          expect(leafSeed.getZ(i)).toBeLessThanOrEqual(1);
        }
      }

      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i))).toBe(true);
        expect(Number.isFinite(pos.getY(i))).toBe(true);
        expect(Number.isFinite(pos.getZ(i))).toBe(true);
      }

      for (let idx = 0; idx < im.count; idx++) {
        im.getMatrixAt(idx, matCheck);
        for (let k = 0; k < 16; k++) {
          expect(Number.isFinite(matCheck.elements[k])).toBe(true);
        }
      }
    }

    // Lower detailLevel scales instance counts down cleanly
    const loCtx = makeCtx(25, { footprint: bp.footprint });
    const groupLo = buildFoliageScatter(bp.elements[0], loCtx);
    let totalInstancesLo = 0;
    groupLo.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        totalInstancesLo += obj.count;
      }
    });
    expect(totalInstancesLo).toBeGreaterThan(0);
    expect(totalInstancesLo).toBeLessThan(totalInstancesHi * 0.5);

    disposeObject3D(groupHi);
    disposeObject3D(groupLo);
  });

  it('integrates safely with HandPaintAO, Deformers, AlphaExporter auto-fit, and StylizedMaterials instancing shader', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'compat-test',
      name: 'Compat Test',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'wall-1',
          name: 'Hall',
          type: 'facade_wall',
          category: 'structure',
          position: [0, 0, 0],
          params: { width: 3, height: 2, depth: 2.5 },
        },
        {
          id: 'scatter-1',
          name: 'Meadow',
          type: 'foliage_scatter',
          category: 'foliage',
          position: [0, 0, 0],
          params: { seed: 99, density: 1.0, outerRadius: 2.5 },
        },
      ],
    });

    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const ctx: GeometryBuildContext = {
      detailLevel: 100,
      palette: { ...DEFAULT_PALETTE },
      materials: lib,
      footprint: bp.footprint,
      exclusionBoxes: [{ minX: -1.5, maxX: 1.5, minZ: -1.25, maxZ: 1.25 }],
    };

    const root = new THREE.Group();
    for (const el of bp.elements) {
      const obj = buildElementObject(
        {
          ...el,
          effectivePosition: [...el.position],
          effectiveRotation: [...el.rotation],
          effectiveScale: [...el.scale],
          isDeleted: false,
          isHidden: false,
          isUserAdded: false,
        },
        ctx,
      );
      root.add(obj);
    }

    // 1. HandPaintAO runs cleanly and keeps InstancedMesh aHandPaintAO bright/finite (never dark building-origin crevice!)
    expect(() => applyBuildingHandPaintAO(root, true)).not.toThrow();
    root.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        const ao = obj.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE);
        expect(ao).toBeDefined();
        for (let i = 0; i < ao.count; i++) {
          expect(ao.getX(i)).toBeGreaterThanOrEqual(0.55);
          expect(Number.isFinite(ao.getX(i))).toBe(true);
          expect(Number.isFinite(ao.getY(i))).toBe(true);
        }
      }
    });

    // 2. Whole-building deform runs cleanly without mutating or throwing on InstancedMesh
    expect(() => applyBuildingDeform(root, { taper: 0.2, bendX: 0.1 })).not.toThrow();
    expect(() => applyBuildingDeform(root, { taper: 0, bendX: 0 })).not.toThrow();

    // 3. AlphaExporter tight projected auto-fit accounts for full InstancedMesh bounds
    const cam = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
    cam.position.set(10, 10, 10);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);
    const fit = computeTightProjectedAutoFit(root, cam, {
      aspect: 1,
      marginRatio: 0.08,
      includeGroundShadow: true,
    });
    expect(Number.isFinite(fit.frustumHeight)).toBe(true);
    // Frustum must expand beyond the 3x2.5 building to encompass the 2.5m outer meadow ring!
    expect(fit.frustumHeight).toBeGreaterThan(6.5);

    // 4. StylizedMaterials vertex shader includes per-instance leafSeed hashing inside #ifdef USE_INSTANCING
    const foliageMat = lib.getMaterial('foliage');
    const mockShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: `#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>`,
      fragmentShader: `#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>`,
    };
    foliageMat.onBeforeCompile(
      mockShader as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );
    expect(mockShader.vertexShader).toContain('#ifdef USE_INSTANCING');
    expect(mockShader.vertexShader).toContain('hpIm');
    expect(mockShader.vertexShader).toContain('hpInstHash');
    expect(mockShader.vertexShader).toContain('instanceMatrix[3].xyz');

    disposeObject3D(root);
    lib.dispose();
  });

  it('calls InstancedMesh.prototype.dispose in disposeObject3D and preserves shared materials', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'dispose-test',
      name: 'Dispose Test',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'sc-disp',
          name: 'Scatter',
          type: 'foliage_scatter',
          category: 'foliage',
          position: [0, 0, 0],
          params: { seed: 7, density: 1.0 },
        },
      ],
    });
    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const group = buildFoliageScatter(bp.elements[0], {
      detailLevel: 100,
      palette: { ...DEFAULT_PALETTE },
      materials: lib,
      footprint: bp.footprint,
    });

    let instCount = 0;
    const sharedMats = new Set<THREE.Material>();
    group.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        instCount++;
        if (!Array.isArray(obj.material)) sharedMats.add(obj.material);
      }
    });
    expect(instCount).toBeGreaterThanOrEqual(4);

    const instDisposeSpy = vi.spyOn(THREE.InstancedMesh.prototype, 'dispose');
    const matDisposeSpies = Array.from(sharedMats).map((m) => vi.spyOn(m, 'dispose'));
    try {
      disposeObject3D(group);
      expect(instDisposeSpy).toHaveBeenCalledTimes(instCount);
      for (const spy of matDisposeSpies) {
        expect(spy).not.toHaveBeenCalled();
      }
    } finally {
      instDisposeSpy.mockRestore();
      for (const spy of matDisposeSpies) spy.mockRestore();
      lib.dispose();
    }
  });

  it('applies element-level customMaterial to tree canopy & leaves, registers primaryMaterialBindings, and neutralizes grass vertex tint', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'custom-mat-scatter',
      name: 'Custom Mat Scatter',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'sc-mat',
          name: 'Autumn Scatter',
          type: 'foliage_scatter',
          category: 'foliage',
          position: [0, 0, 0],
          customMaterial: {
            colorLayer: { enabled: true, color: '#cc5522' },
          },
          params: {
            seed: 19,
            density: 1.0,
            treeDensity: 1.0,
            bushDensity: 1.0,
            grassDensity: 1.0,
            flowerDensity: 0.5,
          },
        },
      ],
    });

    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const el = bp.elements[0];
    const obj = buildElementObject(
      {
        ...el,
        effectivePosition: [...el.position],
        effectiveRotation: [...el.rotation],
        effectiveScale: [...el.scale],
        isDeleted: false,
        isHidden: false,
        isUserAdded: false,
      },
      {
        detailLevel: 100,
        palette: { ...DEFAULT_PALETTE },
        materials: lib,
        footprint: bp.footprint,
      },
    );

    const canopy = obj.getObjectByName('scatter_trees_canopy') as THREE.InstancedMesh;
    const treeLeaves = obj.getObjectByName('scatter_trees_leaves') as THREE.InstancedMesh;
    const grass = obj.getObjectByName('scatter_grass_tufts') as THREE.InstancedMesh;
    expect(canopy).toBeDefined();
    expect(treeLeaves).toBeDefined();
    expect(grass).toBeDefined();

    // Tree canopy and tree leaves both receive element-level customMaterial color (#cc5522)
    expect('#' + (canopy.material as THREE.MeshStandardMaterial).color.getHexString()).toBe('#cc5522');
    expect('#' + (treeLeaves.material as THREE.MeshStandardMaterial).color.getHexString()).toBe('#cc5522');

    // primaryMaterialBindings includes tree canopy & tree leaves for zero-rebuild in-place material swaps
    const bindings = obj.userData.primaryMaterialBindings as PrimaryMaterialBinding[];
    const boundNames = new Set(bindings.map((b) => b.mesh.name));
    expect(boundNames.has('scatter_trees_canopy')).toBe(true);
    expect(boundNames.has('scatter_trees_leaves')).toBe(true);
    expect(boundNames.has('scatter_grass_tufts')).toBe(true);
    expect(boundNames.has('scatter_bushes_core')).toBe(true);

    // Grass vertex colors stay neutral grayscale (r === g === b) when user overrides color
    const gCol = grass.geometry.getAttribute('color');
    for (let i = 0; i < Math.min(30, gCol.count); i++) {
      expect(gCol.getX(i)).toBeCloseTo(gCol.getY(i), 4);
      expect(gCol.getY(i)).toBeCloseTo(gCol.getZ(i), 4);
    }

    disposeObject3D(obj);
    lib.dispose();
  });
});

describe('Phase 6: studioStore bakeFoliageScatterToElements & non-convertible guard', () => {
  it('bakes scattered trees & bushes into grouped editable elements in one undoable step', () => {
    const store = createStudioStore();
    const bp = BuildingBlueprintSchema.parse({
      slug: 'bake-garden',
      name: 'Bake Garden',
      footprint: { width: 4, depth: 3 },
      elements: [
        {
          id: 'base-1',
          name: 'Base',
          type: 'masonry_base',
          category: 'structure',
          position: [0, 0, 0],
          params: { width: 4, depth: 3, height: 0.45 },
        },
      ],
    });

    store.getState().loadBuildingLocal(bp);
    const scatterId = store.getState().addUserElement({
      id: 'foliage-scatter',
      name: 'Авто-озеленение',
      type: 'foliage_scatter',
      category: 'foliage',
      position: [0, 0, 0],
      params: {
        seed: 55,
        density: 1.0,
        grassDensity: 1.0,
        bushDensity: 0.8,
        treeDensity: 0.8,
        flowerDensity: 0.7,
        exclusionShape: 'box',
        outerRadius: 2.5,
      },
    });
    expect(scatterId).toBeTruthy();

    // convertElementToPolygonMesh must refuse foliage_scatter cleanly
    expect(store.getState().convertElementToPolygonMesh(scatterId!)).toBeNull();

    const beforeAddedCount = store.getState().studioState!.userAddedElements.length;
    const beforeGroupCount = Object.keys(store.getState().studioState!.groups).length;

    const baked = store.getState().bakeFoliageScatterToElements(scatterId!);
    expect(baked).not.toBeNull();
    expect(baked!.elementIds.length).toBeGreaterThan(2);

    const afterState = store.getState().studioState!;
    expect(afterState.userAddedElements.length).toBe(beforeAddedCount + baked!.elementIds.length);
    expect(Object.keys(afterState.groups).length).toBe(beforeGroupCount + 1);

    const bakedGroup = afterState.groups[baked!.groupId];
    expect(bakedGroup).toBeDefined();
    expect(bakedGroup.memberIds).toEqual(baked!.elementIds);
    expect(store.getState().selectedGroupId).toBe(baked!.groupId);

    // Every baked element is a real stylized_tree or stylized_bush outside the 4x3 plinth
    const bakedEls = afterState.userAddedElements.filter((e) =>
      baked!.elementIds.includes(e.id),
    );
    const trees = bakedEls.filter((e) => e.type === 'stylized_tree');
    const bushes = bakedEls.filter((e) => e.type === 'stylized_bush');
    expect(trees.length).toBeGreaterThan(0);
    expect(bushes.length).toBeGreaterThan(0);

    const baseBox: ExclusionBox2D = { minX: -2, maxX: 2, minZ: -1.5, maxZ: 1.5 };
    for (const el of bakedEls) {
      expect(signedDistToBox2D(el.position[0], el.position[2], baseBox)).toBeGreaterThan(0.1);
    }

    // By default, ground cover (grass & flowers) stays alive while treeDensity/bushDensity are zeroed
    const scatterOv = afterState.elementOverrides[scatterId!];
    expect(scatterOv?.deleted).toBeFalsy();
    expect(scatterOv?.paramsPatch?.treeDensity).toBe(0);
    expect(scatterOv?.paramsPatch?.bushDensity).toBe(0);

    // Single Ctrl+Z undo reverts the ENTIRE bake atomically!
    store.getState().undo();
    const undoneState = store.getState().studioState!;
    expect(undoneState.userAddedElements.length).toBe(beforeAddedCount);
    expect(Object.keys(undoneState.groups).length).toBe(beforeGroupCount);
    expect(undoneState.groups[baked!.groupId]).toBeUndefined();
    expect(undoneState.elementOverrides[scatterId!]?.paramsPatch?.treeDensity).toBeUndefined();

    // Baking with keepGroundCover: false removes the scatter node completely
    const bakedRemove = store.getState().bakeFoliageScatterToElements(scatterId!, {
      keepGroundCover: false,
    });
    expect(bakedRemove).not.toBeNull();
    expect(store.getState().studioState!.elementOverrides[scatterId!]?.deleted).toBe(true);
  });

  it('preserves exact world placement and zero overlap when baking foliage_scatter inside a transformed parent group', () => {
    const store = createStudioStore();
    const bp = BuildingBlueprintSchema.parse({
      slug: 'grouped-scatter',
      name: 'Grouped Scatter',
      footprint: { width: 4, depth: 3 },
      elements: [
        {
          id: 'base-1',
          name: 'Base',
          type: 'masonry_base',
          category: 'structure',
          position: [0, 0, 0],
          params: { width: 4, depth: 3, height: 0.45 },
        },
        {
          id: 'prop-1',
          name: 'Anchor',
          type: 'prop',
          category: 'prop',
          position: [3, 0, 3],
          params: { variant: 'crate', scale: 1 },
        },
      ],
    });

    store.getState().loadBuildingLocal(bp);
    const scatterId = store.getState().addUserElement({
      id: 'foliage-scatter',
      name: 'Авто-озеленение',
      type: 'foliage_scatter',
      category: 'foliage',
      position: [0.5, 0, -0.3],
      params: {
        seed: 73,
        density: 1.0,
        grassDensity: 0.5,
        bushDensity: 0.8,
        treeDensity: 0.8,
        flowerDensity: 0.5,
        exclusionShape: 'box',
        innerMargin: 0.14,
        outerRadius: 2.6,
      },
    });
    expect(scatterId).toBeTruthy();

    // Put foliage_scatter + prop-1 into a user group and apply translation + Y-rotation + scale
    store.getState().setSelectedElement(scatterId!);
    store.getState().toggleSelectElement('prop-1');
    const parentGroupId = store.getState().createGroupFromSelection('Сад');
    expect(parentGroupId).toBeTruthy();

    store.getState().applyGroupOverride(parentGroupId!, {
      positionDelta: [1.2, 0, -0.8],
      rotationDelta: [0, Math.PI / 4, 0],
      scaleMult: [1.25, 1.25, 1.25],
    });

    // Compute expected world positions using the exact same composeElementBuildingMatrix + transformExclusionBoxesToLocalSpace
    const stBefore = store.getState().studioState!;
    const baseBox: ExclusionBox2D = { minX: -2, maxX: 2, minZ: -1.5, maxZ: 1.5 };
    const parentGrp = stBefore.groups[parentGroupId!];
    const scatterEl = stBefore.userAddedElements.find((e) => e.id === scatterId!)!;
    const expectedMat = composeElementBuildingMatrix(
      {
        userGroupId: parentGroupId!,
        effectivePosition: [...scatterEl.position],
        effectiveRotation: [...scatterEl.rotation],
        effectiveScale: [...scatterEl.scale],
      },
      { [parentGroupId!]: parentGrp },
    );
    const localBoxes = transformExclusionBoxesToLocalSpace([baseBox], expectedMat, 0);
    const expectedPlan = computeFoliageScatterPlacements(
      FoliageScatterParamsSchema.parse(scatterEl.params),
      bp.footprint,
      localBoxes,
      100,
    );

    const baked = store.getState().bakeFoliageScatterToElements(scatterId!);
    expect(baked).not.toBeNull();
    expect(baked!.elementIds.length).toBe(
      expectedPlan.trees.length + expectedPlan.bushes.length,
    );

    const bakedEls = store
      .getState()
      .studioState!.userAddedElements.filter((e) => baked!.elementIds.includes(e.id));
    const bakedTrees = bakedEls.filter((e) => e.type === 'stylized_tree');
    expect(bakedTrees.length).toBe(expectedPlan.trees.length);

    // Every baked tree matches expected world position (including parent group TRS!) and sits outside the building plinth
    const pt = new THREE.Vector3();
    for (let i = 0; i < expectedPlan.trees.length; i++) {
      const t = expectedPlan.trees[i];
      pt.set(t.x, t.y, t.z).applyMatrix4(expectedMat);
      expect(bakedTrees[i].position[0]).toBeCloseTo(pt.x, 2);
      expect(bakedTrees[i].position[1]).toBeCloseTo(pt.y, 2);
      expect(bakedTrees[i].position[2]).toBeCloseTo(pt.z, 2);
      expect(
        signedDistToBox2D(bakedTrees[i].position[0], bakedTrees[i].position[2], baseBox),
      ).toBeGreaterThan(0.05);
    }

    // Confirm baked heights also picked up parent group's 1.25x scale!
    if (expectedPlan.trees.length > 0) {
      const t0 = expectedPlan.trees[0];
      const expectedHeight = Math.max(0.55, Math.round(1.5 * t0.scale * 1.25 * 1000) / 1000);
      expect((bakedTrees[0].params as { height: number }).height).toBeCloseTo(
        expectedHeight,
        2,
      );
    }
  });
});
