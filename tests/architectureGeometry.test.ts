import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  BuildingBlueprintSchema,
  DEFAULT_PALETTE,
  type MaterialSlotName,
} from '../src/types/blueprint';
import type {
  GeometryBuildContext,
  MaterialOptions,
  MaterialProvider,
} from '../src/engine/geometry/types';
import { buildMasonryBase, buildStoneStairs } from '../src/engine/geometry/masonryBase';
import { buildFacadeWall } from '../src/engine/geometry/wallFacade';
import { buildDormer, buildHipRoof, buildPitchedRoof } from '../src/engine/geometry/pitchedRoof';
import { buildBartizan, buildRoundTower } from '../src/engine/geometry/roundTower';
import { buildGatehouse } from '../src/engine/geometry/gatehouse';
import {
  buildBalcony,
  buildButtress,
  buildDome,
  buildGlassVault,
  buildOrielBay,
} from '../src/engine/geometry/archFeatures';
import { buildFloatingRockIsland } from '../src/engine/geometry/floatingRockIsland';
import { buildCurvedArcadeRing } from '../src/engine/geometry/curvedArcadeRing';
import { buildOrnateCrown } from '../src/engine/geometry/ornateCrown';

function createTestMaterialProvider(palette: Record<string, string>): MaterialProvider {
  return {
    getMaterial(slot: MaterialSlotName, options?: MaterialOptions) {
      const color = options?.colorOverride ?? options?.customMaterial?.color ?? palette[slot] ?? '#cccccc';
      return new THREE.MeshStandardMaterial({
        color,
        vertexColors: options?.vertexColors ?? false,
        transparent: options?.transparent ?? false,
        opacity: options?.opacity ?? 1,
      });
    },
  };
}

function makeCtx(detailLevel = 100): GeometryBuildContext {
  const palette = {
    ...DEFAULT_PALETTE,
    wall: '#f3e6cf',
    roof: '#2c72c4',
    stone: '#cfc0aa',
    trim: '#efe1c8',
    wood: '#8f5a38',
    glass: '#f6b84c',
    gold: '#f5b82e',
    grass: '#8ac926',
  };
  return {
    detailLevel,
    palette,
    materials: createTestMaterialProvider(palette),
  };
}

function assertCleanGeometryTree(root: THREE.Object3D): {
  meshCount: number;
  vertexCount: number;
} {
  let meshCount = 0;
  let vertexCount = 0;

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      meshCount++;
      expect(obj.castShadow).toBe(true);
      expect(obj.receiveShadow).toBe(true);

      const pos = obj.geometry.getAttribute('position');
      expect(pos).toBeDefined();
      expect(pos.count).toBeGreaterThan(0);
      vertexCount += pos.count;

      const uv = obj.geometry.getAttribute('uv');
      expect(uv).toBeDefined();
      expect(uv.count).toBe(pos.count);

      const norm = obj.geometry.getAttribute('normal');
      expect(norm).toBeDefined();

      let nonFinite = 0;
      for (let i = 0; i < pos.count; i++) {
        if (
          !Number.isFinite(pos.getX(i)) ||
          !Number.isFinite(pos.getY(i)) ||
          !Number.isFinite(pos.getZ(i)) ||
          !Number.isFinite(uv.getX(i)) ||
          !Number.isFinite(uv.getY(i)) ||
          !Number.isFinite(norm.getX(i)) ||
          !Number.isFinite(norm.getY(i)) ||
          !Number.isFinite(norm.getZ(i))
        ) {
          nonFinite++;
        }
      }
      expect(nonFinite).toBe(0);
    }
  });

  expect(meshCount).toBeGreaterThan(0);
  return { meshCount, vertexCount };
}

describe('Parametric Stylized Architectural Generators', () => {
  it('builds beveled masonry_base with individual ashlar blocks, coping, grass terrace, and valid UVs', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 't',
      name: 'T',
      footprint: { width: 6, depth: 4 },
      elements: [
        {
          id: 'b',
          name: 'Base',
          type: 'masonry_base',
          category: 'structure',
          position: [0, 0, 0],
          params: {
            width: 6,
            depth: 4,
            height: 0.45,
            grassInset: true,
            grassPads: [{ x: -1.5, z: 1.0, width: 1.2, depth: 0.9, height: 0.06 }],
          },
        },
      ],
    });

    const group = buildMasonryBase(bp.elements[0], makeCtx(100));
    const { meshCount } = assertCleanGeometryTree(group);
    expect(meshCount).toBeGreaterThanOrEqual(4); // mortar_core, ashlar_blocks, coping_stones, grass_terrace

    const ashlar = group.getObjectByName('ashlar_blocks') as THREE.Mesh;
    expect(ashlar).toBeDefined();
    expect(ashlar.geometry.getAttribute('color')).toBeDefined();
    expect(ashlar.geometry.getAttribute('position').count).toBeGreaterThan(200);
  });

  it('builds facade_wall with real recessed arched/pointed/rect openings and consolidates cleanly on narrow walls (Review Focus #2)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 't',
      name: 'T',
      footprint: { width: 4, depth: 3 },
      elements: [
        {
          id: 'w',
          name: 'Wall',
          type: 'facade_wall',
          category: 'structure',
          position: [0, 0, 0],
          params: {
            width: 1.4,
            height: 2.2,
            depth: 1.8,
            quoins: true,
            cornice: true,
            stringCourseY: [1.1],
            openings: {
              front: [{ rowY: 0.48, count: 3, width: 0.3, height: 0.52, style: 'arched' }],
              right: [{ rowY: 1.25, count: 2, width: 0.28, height: 0.48, style: 'pointed' }],
            },
            doors: {
              right: [{ offsetX: 0, width: 0.52, height: 0.92, style: 'arched', doubleDoor: true }],
            },
          },
        },
      ],
    });

    const countNamed = (g: THREE.Group, prefix: string) => {
      let n = 0;
      g.traverse((o) => {
        if (o.name.startsWith(prefix)) n++;
      });
      return n;
    };

    const high = buildFacadeWall(bp.elements[0], makeCtx(100));
    const mid = buildFacadeWall(bp.elements[0], makeCtx(50));
    const low = buildFacadeWall(bp.elements[0], makeCtx(15));

    expect(countNamed(high, 'opening_front_')).toBe(3);
    expect(countNamed(mid, 'opening_front_')).toBe(2);
    expect(countNamed(low, 'opening_front_')).toBe(1);
    expect(countNamed(high, 'opening_right_door_')).toBe(1);

    // Also stress test ultra-narrow 1.2 wall across all detail steps
    const narrowBp = BuildingBlueprintSchema.parse({
      slug: 'narrow',
      name: 'Narrow',
      footprint: { width: 2, depth: 2 },
      elements: [
        {
          id: 'wn',
          name: 'Narrow Wall',
          type: 'facade_wall',
          category: 'structure',
          position: [0, 0, 0],
          params: {
            width: 1.2,
            height: 2.0,
            depth: 1.2,
            openings: {
              front: [{ rowY: 0.6, count: 3, width: 0.32, height: 0.5, style: 'rect' }],
            },
          },
        },
      ],
    });

    for (const d of [100, 60, 40, 15, 0]) {
      const grp = buildFacadeWall(narrowBp.elements[0], makeCtx(d));
      assertCleanGeometryTree(grp);
    }

    assertCleanGeometryTree(high);
    assertCleanGeometryTree(mid);
    assertCleanGeometryTree(low);
  });

  it('builds round_tower with crenellations, corbels, scalloped spire, and finial at high detail and simplifies cleanly at low detail', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 't',
      name: 'T',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'tw',
          name: 'Tower',
          type: 'round_tower',
          category: 'structure',
          position: [0, 0, 0],
          params: {
            radius: 0.55,
            height: 2.6,
            spireHeight: 1.35,
            crenellations: true,
            corbelRing: true,
            galleryRing: true,
            finial: true,
            shingleTiers: 5,
            windowRows: [
              { rowY: 1.2, count: 4, width: 0.2, height: 0.4, style: 'arched', glowing: true },
              { rowY: 2.25, count: 6, width: 0.16, height: 0.28, style: 'arched', glowing: true },
            ],
          },
        },
      ],
    });

    const high = buildRoundTower(bp.elements[0], makeCtx(100));
    const low = buildRoundTower(bp.elements[0], makeCtx(20));

    const highStats = assertCleanGeometryTree(high);
    const lowStats = assertCleanGeometryTree(low);

    expect(highStats.vertexCount).toBeGreaterThan(lowStats.vertexCount);
    expect(high.getObjectByName('tower_crenellations')).toBeDefined();
    expect(low.getObjectByName('tower_crenellations')).toBeUndefined();
    expect(high.getObjectByName('tower_finial')).toBeDefined();
    expect(low.getObjectByName('tower_finial')).toBeUndefined();
    expect(high.getObjectByName('tower_spire')).toBeDefined();

    // Regression: curved tower windows must sit strictly proud of the shaft radius (never sliced into || slits)
    const firstWindow = high.getObjectByName('opening_tower_0_0')!;
    expect(firstWindow).toBeDefined();
    const winGlass = firstWindow.getObjectByName('tower_win_glass') as THREE.Mesh;
    expect(winGlass).toBeDefined();
    high.updateMatrixWorld(true);
    const glassCenter = new THREE.Vector3();
    new THREE.Box3().setFromObject(winGlass).getCenter(glassCenter);
    const glassRadialDist = Math.hypot(glassCenter.x, glassCenter.z);
    expect(glassRadialDist).toBeGreaterThan(0.53);

    // Regression: spire base must seat above crenellations so merlons read clearly
    const crenBox = new THREE.Box3().setFromObject(high.getObjectByName('tower_crenellations')!);
    const spireBox = new THREE.Box3().setFromObject(high.getObjectByName('tower_spire')!);
    expect(spireBox.min.y).toBeGreaterThanOrEqual(crenBox.min.y + (crenBox.max.y - crenBox.min.y) * 0.7);
  });

  it('builds pitched_roof, hip_roof, dormer, stone_stairs, gatehouse, bartizan, oriel_bay, balcony, buttress, glass_vault, and dome cleanly', () => {
    const ctx = makeCtx(100);
    const bp = BuildingBlueprintSchema.parse({
      slug: 't',
      name: 'T',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'r',
          name: 'Roof',
          type: 'pitched_roof',
          category: 'structure',
          position: [0, 2, 0],
          params: { width: 3.2, depth: 2.0, height: 1.4, steppedGable: true, endFinials: true },
        },
        {
          id: 'hr',
          name: 'Hip Roof',
          type: 'hip_roof',
          category: 'structure',
          position: [0, 2, 0],
          params: { width: 2.6, depth: 2.0, height: 1.1, shingles: true, endFinials: true },
        },
        {
          id: 'dm',
          name: 'Dormer',
          type: 'dormer',
          category: 'trim',
          position: [0, 2.4, 0.7],
          params: { width: 0.55, height: 0.65, depth: 0.55, finial: true },
        },
        {
          id: 'st',
          name: 'Stairs',
          type: 'stone_stairs',
          category: 'structure',
          position: [0, 0, 2],
          params: { width: 1.1, height: 0.45, depth: 0.7, steps: 4 },
        },
        {
          id: 'gh',
          name: 'Gate',
          type: 'gatehouse',
          category: 'structure',
          position: [2, 0, 0],
          params: { width: 1.3, height: 1.7, depth: 0.8, topStyle: 'stepped_gable' },
        },
        {
          id: 'bz',
          name: 'Bartizan',
          type: 'bartizan',
          category: 'trim',
          position: [1, 2, 1],
          params: { radius: 0.24, height: 0.85, spireHeight: 0.65 },
        },
        {
          id: 'ob',
          name: 'Oriel',
          type: 'oriel_bay',
          category: 'trim',
          position: [0, 1.4, 1],
          params: { width: 0.7, height: 0.75, depth: 0.42, finial: true },
        },
        {
          id: 'bal',
          name: 'Balcony',
          type: 'balcony',
          category: 'trim',
          position: [0, 1.2, 1],
          params: { width: 1.2, depth: 0.45, railingHeight: 0.32, pillars: 4, arched: true, canopyHeight: 0.25 },
        },
        {
          id: 'bt',
          name: 'Buttress',
          type: 'buttress',
          category: 'support',
          position: [1, 0, 1],
          params: { width: 0.25, height: 1.2, depth: 0.35, style: 'sloped' },
        },
        {
          id: 'gv',
          name: 'Vault',
          type: 'glass_vault',
          category: 'structure',
          position: [0, 0, 0],
          params: { width: 2.4, height: 1.6, depth: 1.8, ribs: 5 },
        },
        {
          id: 'dm2',
          name: 'Dome',
          type: 'dome',
          category: 'structure',
          position: [0, 2, 0],
          params: { radius: 0.9, height: 0.95, drumHeight: 0.3, ribs: 8, lantern: true, finial: true },
        },
      ],
    });

    const builders = [
      buildPitchedRoof,
      buildHipRoof,
      buildDormer,
      buildStoneStairs,
      buildGatehouse,
      buildBartizan,
      buildOrielBay,
      buildBalcony,
      buildButtress,
      buildGlassVault,
      buildDome,
    ];

    bp.elements.forEach((el, idx) => {
      const grp = builders[idx](el, ctx);
      assertCleanGeometryTree(grp);
      const box = new THREE.Box3().setFromObject(grp);
      expect(box.isEmpty()).toBe(false);
    });
  });

  it('supports all gatehouse top styles and buttress variants without NaN vertices', () => {
    const ctx = makeCtx(100);
    const bp = BuildingBlueprintSchema.parse({
      slug: 'variants',
      name: 'Variants',
      footprint: { width: 4, depth: 4 },
      elements: [
        { id: 'gh-c', name: 'Gate Cren', type: 'gatehouse', category: 'structure', position: [0, 0, 0], params: { width: 1.3, height: 1.7, depth: 0.8, topStyle: 'crenellated' } },
        { id: 'gh-p', name: 'Gate Pitch', type: 'gatehouse', category: 'structure', position: [0, 0, 0], params: { width: 1.3, height: 1.7, depth: 0.8, topStyle: 'pitched' } },
        { id: 'bt-s', name: 'Buttress Step', type: 'buttress', category: 'support', position: [0, 0, 0], params: { width: 0.25, height: 1.2, depth: 0.35, style: 'stepped' } },
        { id: 'bt-c', name: 'Buttress Corbel', type: 'buttress', category: 'support', position: [0, 0, 0], params: { width: 0.25, height: 0.6, depth: 0.35, style: 'corbel' } },
      ],
    });

    assertCleanGeometryTree(buildGatehouse(bp.elements[0], ctx));
    assertCleanGeometryTree(buildGatehouse(bp.elements[1], ctx));
    assertCleanGeometryTree(buildButtress(bp.elements[2], ctx));
    assertCleanGeometryTree(buildButtress(bp.elements[3], ctx));
  });

  it('builds floating_rock_island, curved_arcade_ring, and all 5 ornate_crown styles cleanly with zero NaN vertices and grass particles', () => {
    const ctx = makeCtx(100);
    const bp = BuildingBlueprintSchema.parse({
      slug: 'new-gens',
      name: 'New Gens',
      footprint: { width: 5, depth: 5 },
      elements: [
        {
          id: 'island',
          name: 'Floating Island',
          type: 'floating_rock_island',
          category: 'structure',
          position: [0, 0.2, 0],
          params: { radius: 2.3, height: 1.25, cragCount: 8, grassCap: true, grassTufts: true },
        },
        {
          id: 'arcade-full',
          name: '360 Arcade',
          type: 'curved_arcade_ring',
          category: 'structure',
          position: [0, 1.45, 0],
          params: { radius: 2.0, height: 0.48, archCount: 18, archStyle: 'arched', crenellations: true },
        },
        {
          id: 'arcade-partial',
          name: 'Open C-Arc Colonnade',
          type: 'curved_arcade_ring',
          category: 'structure',
          position: [0, 1.45, 0],
          params: { radius: 0.8, height: 0.55, archCount: 6, arcStart: -0.5, arcAngle: 2.4, archStyle: 'pointed', glowingBacking: true, archTrimSlot: 'gold' },
        },
        {
          id: 'crys-diamond',
          name: 'Diamond Crown',
          type: 'ornate_crown',
          category: 'trim',
          materialSlot: 'crystal',
          position: [0, 4.0, 0],
          params: { style: 'faceted_crystal', crystalShape: 'diamond_crown', radius: 0.36, height: 0.56, hasProngs: true },
        },
        {
          id: 'crys-flame',
          name: 'Flame Spire',
          type: 'ornate_crown',
          category: 'trim',
          materialSlot: 'crystal',
          position: [-1, 3.0, 0],
          params: { style: 'faceted_crystal', crystalShape: 'teardrop_flame', radius: 0.2, height: 0.95, hasProngs: true },
        },
        {
          id: 'filigree',
          name: 'Filigree Band',
          type: 'ornate_crown',
          category: 'trim',
          materialSlot: 'gold',
          position: [0.7, 2.4, 0],
          params: { style: 'filigree_band', radius: 0.52, topRadius: 0.48, height: 0.16, ribCount: 14 },
        },
        {
          id: 'rotunda',
          name: 'Flared Rotunda',
          type: 'ornate_crown',
          category: 'structure',
          position: [0.7, 1.0, 0],
          params: { style: 'flared_rotunda', radius: 0.34, topRadius: 0.62, height: 1.48, dentilCount: 12, tiers: 2 },
        },
        {
          id: 'chalice',
          name: 'Gothic Chalice',
          type: 'ornate_crown',
          category: 'structure',
          position: [0, 2.1, -0.5],
          params: { style: 'gothic_chalice', radius: 0.36, topRadius: 0.52, height: 1.1, ribCount: 6 },
        },
        {
          id: 'portal',
          name: 'Gothic Portal',
          type: 'ornate_crown',
          category: 'structure',
          position: [0, 1.5, 0.7],
          params: { style: 'gothic_portal', width: 0.96, height: 1.62, depth: 0.56, tiers: 2, hasOculus: true },
        },
      ],
    });

    const island = buildFloatingRockIsland(bp.elements[0], ctx);
    assertCleanGeometryTree(island);
    expect(island.getObjectByName('rock_mass')).toBeDefined();
    expect(island.getObjectByName('grass_terrace')).toBeDefined();
    expect(island.getObjectByName('grass_blades')).toBeDefined();

    const arcFull = buildCurvedArcadeRing(bp.elements[1], ctx);
    assertCleanGeometryTree(arcFull);
    expect(arcFull.getObjectByName('arcade_wall')).toBeDefined();
    expect(arcFull.getObjectByName('arcade_backing')).toBeDefined();
    expect(arcFull.getObjectByName('arcade_crenellations')).toBeDefined();

    const arcPart = buildCurvedArcadeRing(bp.elements[2], ctx);
    assertCleanGeometryTree(arcPart);
    expect(arcPart.getObjectByName('arcade_trim')).toBeDefined();

    for (let i = 3; i < bp.elements.length; i++) {
      const grp = buildOrnateCrown(bp.elements[i], ctx);
      assertCleanGeometryTree(grp);
    }
  });
});
