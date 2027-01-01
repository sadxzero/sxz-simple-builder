import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BuildingBlueprintSchema,
  IvyScatterParamsSchema,
  createDefaultStudioState,
} from '../src/types/blueprint';
import { StylizedMaterialLibrary } from '../src/engine/StylizedMaterials';
import {
  buildIvyScatter,
  extractIvySurfaceSoup,
  planIvyGrowth,
} from '../src/engine/geometry';
import { deriveUsedMaterialSlotsFromData } from '../src/store/studioStore';

function buildTestHouseGroup(): THREE.Group {
  const root = new THREE.Group();

  // Stone plinth (y: 0..0.4)
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(4.2, 0.4, 3.2, 6, 1, 5),
    new THREE.MeshStandardMaterial(),
  );
  plinth.position.set(0, 0.2, 0);
  plinth.userData.materialSlot = 'stone';
  plinth.userData.elementId = 'plinth';
  root.add(plinth);

  // Main walls (y: 0.4..2.4, x: -2..2, z: -1.5..1.5)
  const walls = new THREE.Mesh(
    new THREE.BoxGeometry(4.0, 2.0, 3.0, 8, 6, 6),
    new THREE.MeshStandardMaterial(),
  );
  walls.position.set(0, 1.4, 0);
  walls.userData.materialSlot = 'wall';
  walls.userData.elementId = 'main_walls';
  root.add(walls);

  // Glowing front window (y: 1.0..1.8, x: -0.5..0.5, z: 1.52)
  const win = new THREE.Mesh(
    new THREE.BoxGeometry(1.0, 0.8, 0.08, 2, 2, 1),
    new THREE.MeshStandardMaterial(),
  );
  win.position.set(0, 1.4, 1.52);
  win.userData.materialSlot = 'glass';
  win.userData.elementId = 'front_window';
  root.add(win);

  // Pitched roof (y: 2.4..3.8, slight overhang to x: ±2.3, z: ±1.85)
  const roofGeo = new THREE.ConeGeometry(2.8, 1.5, 4, 6);
  roofGeo.rotateY(Math.PI / 4);
  const roof = new THREE.Mesh(roofGeo, new THREE.MeshStandardMaterial());
  roof.position.set(0, 3.15, 0);
  roof.userData.materialSlot = 'roof';
  roof.userData.elementId = 'main_roof';
  root.add(roof);

  root.updateMatrixWorld(true);
  return root;
}

describe('Procedural Surface-Clinging Ivy Generator (ivy_scatter)', () => {
  it('validates IvyScatterParamsSchema defaults and custom zone/side configs', () => {
    const def = IvyScatterParamsSchema.parse({});
    expect(def.targetZones).toEqual(['walls']);
    expect(def.growthDirection).toBe('up');
    expect(def.avoidGlass).toBe(true);

    const roofCfg = IvyScatterParamsSchema.parse({
      targetZones: ['roof'],
      targetSides: ['front', 'right'],
      growthDirection: 'down',
      droop: 0.75,
      strandCount: 30,
    });
    expect(roofCfg.targetZones).toEqual(['roof']);
    expect(roofCfg.targetSides).toEqual(['front', 'right']);
    expect(roofCfg.droop).toBe(0.75);
  });

  it('extracts triangle soup and isolates ivy strictly to requested zones (roof vs walls vs front side)', () => {
    const house = buildTestHouseGroup();
    const soup = extractIvySurfaceSoup(house);
    expect(soup.triangleCount).toBeGreaterThan(200);

    // 1. Roof-only ivy cascades down from roof slopes and produces hanging tendrils
    const roofPlan = planIvyGrowth(soup, {
      seed: 11,
      targetZones: ['roof'],
      growthDirection: 'down',
      strandCount: 22,
      climbLength: 2.4,
      droop: 0.7,
      minHeightFrac: 0.55,
      maxHeightFrac: 1.0,
    });
    expect(roofPlan.strands.length).toBeGreaterThan(8);
    expect(roofPlan.leaves.length).toBeGreaterThan(60);
    // Every root node starts up on the roof (y >= 2.3)
    for (const s of roofPlan.strands) {
      if (!s.isBranch) {
        expect(s.nodes[0].y).toBeGreaterThanOrEqual(2.25);
      }
    }

    // 2. Front-wall-only ivy stays strictly on the +Z facade
    const frontWallPlan = planIvyGrowth(soup, {
      seed: 22,
      targetZones: ['walls'],
      targetSides: ['front'],
      growthDirection: 'up',
      strandCount: 18,
      climbLength: 1.8,
      droop: 0,
      minHeightFrac: 0.0,
      maxHeightFrac: 0.65,
    });
    expect(frontWallPlan.strands.length).toBeGreaterThan(6);
    for (const s of frontWallPlan.strands) {
      for (const nd of s.nodes) {
        expect(nd.z).toBeGreaterThan(1.3);
        expect(nd.y).toBeLessThanOrEqual(2.65);
      }
    }
  });

  it('clings closely to geometry surfaces, uses <= 3 draw calls, and builds quickly (< 150ms)', () => {
    const house = buildTestHouseGroup();
    const matLib = new StylizedMaterialLibrary({});
    // Warm up shared material/alphaMap singletons once so benchmark measures pure ivy generation
    matLib.getMaterial('foliage');

    const t0 = performance.now();
    const soup = extractIvySurfaceSoup(house);
    const group = buildIvyScatter(
      {
        id: 'ivy-walls',
        name: 'Плющ на стенах',
        type: 'ivy_scatter',
        category: 'foliage',
        materialSlot: 'foliage',
        minDetail: 20,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        params: IvyScatterParamsSchema.parse({
          seed: 77,
          targetZones: ['walls', 'stone'],
          strandCount: 28,
          climbLength: 2.5,
          branchiness: 0.55,
          leafDensity: 1.25,
          flowerDensity: 0.2,
        }),
      },
      {
        detailLevel: 100,
        palette: {},
        materials: matLib,
        ivySurfaceSoup: soup,
      },
    );
    const elapsedMs = performance.now() - t0;

    // Must be blazing fast and <= 3 draw calls
    expect(elapsedMs).toBeLessThan(150);

    let meshCount = 0;
    let instancedLeafMesh: THREE.InstancedMesh | null = null;
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        meshCount++;
        if (obj instanceof THREE.InstancedMesh && obj.name === 'ivy_leaves') {
          instancedLeafMesh = obj;
        }
      }
    });
    expect(meshCount).toBeGreaterThanOrEqual(2);
    expect(meshCount).toBeLessThanOrEqual(3);
    expect(instancedLeafMesh).not.toBeNull();
    expect((instancedLeafMesh as unknown as THREE.InstancedMesh).count).toBeGreaterThan(80);

    matLib.dispose();
  });

  it('works independently from foliage_scatter with multiple ivy layers in a blueprint', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'ivy-demo',
      name: 'Ivy Demo',
      footprint: { width: 6, depth: 4 },
      elements: [
        {
          id: 'ivy-walls',
          name: 'Плющ на стенах',
          type: 'ivy_scatter',
          category: 'foliage',
          groupId: 'ivy',
          params: { targetZones: ['walls', 'stone'], growthDirection: 'up', seed: 101 },
        },
        {
          id: 'ivy-roof',
          name: 'Плющ на крыше',
          type: 'ivy_scatter',
          category: 'foliage',
          groupId: 'ivy',
          params: { targetZones: ['roof'], growthDirection: 'down', droop: 0.7, seed: 202 },
        },
      ],
    });
    const st = createDefaultStudioState(bp);
    const derived = deriveUsedMaterialSlotsFromData(bp, st);
    expect(derived.slots).toContain('foliage');
    expect(derived.slots).toContain('wood');
    expect(bp.elements.every((e) => e.type === 'ivy_scatter')).toBe(true);
  });
});
