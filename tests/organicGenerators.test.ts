import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  BuildingBlueprintSchema,
  DEFAULT_PALETTE,
  GENERATOR_TYPES,
  LayeredRockParamsSchema,
  OrganicTimberParamsSchema,
  type MaterialSlotName,
} from '../src/types/blueprint';
import {
  GENERATOR_REGISTRY,
  buildLayeredRock,
  buildOrganicTimber,
  type GeometryBuildContext,
  type MaterialOptions,
  type MaterialProvider,
} from '../src/engine/geometry';

function createLocalMaterials(palette: Record<string, string>): MaterialProvider {
  return {
    getMaterial(slot: MaterialSlotName, options?: MaterialOptions) {
      const color =
        options?.colorOverride ??
        options?.customMaterial?.color ??
        palette[slot] ??
        '#cccccc';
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
  return {
    detailLevel,
    palette: { ...DEFAULT_PALETTE },
    materials: createLocalMaterials(DEFAULT_PALETTE),
  };
}

function assertCleanFiniteMeshTree(root: THREE.Object3D): {
  meshCount: number;
  vertexCount: number;
  box: THREE.Box3;
} {
  let meshCount = 0;
  let vertexCount = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      meshCount++;
      const pos = obj.geometry.getAttribute('position');
      const norm = obj.geometry.getAttribute('normal');
      const uv = obj.geometry.getAttribute('uv');
      expect(pos).toBeDefined();
      expect(norm).toBeDefined();
      expect(uv).toBeDefined();
      vertexCount += pos.count;
      let nonFinite = 0;
      for (let i = 0; i < pos.count; i++) {
        if (
          !Number.isFinite(pos.getX(i)) ||
          !Number.isFinite(pos.getY(i)) ||
          !Number.isFinite(pos.getZ(i)) ||
          !Number.isFinite(norm.getX(i)) ||
          !Number.isFinite(norm.getY(i)) ||
          !Number.isFinite(norm.getZ(i)) ||
          !Number.isFinite(uv.getX(i)) ||
          !Number.isFinite(uv.getY(i))
        ) {
          nonFinite++;
        }
      }
      expect(nonFinite).toBe(0);
    }
  });
  expect(meshCount).toBeGreaterThan(0);
  expect(vertexCount).toBeGreaterThan(0);
  const box = new THREE.Box3().setFromObject(root);
  expect(box.isEmpty()).toBe(false);
  return { meshCount, vertexCount, box };
}

describe('Organic Timber Generator #28 (Task 4)', () => {
  it('registers organic_timber in GENERATOR_TYPES and validates OrganicTimberParamsSchema', () => {
    expect(GENERATOR_TYPES).toContain('organic_timber');
    expect(GENERATOR_REGISTRY.organic_timber).toBeTypeOf('function');

    const defaults = OrganicTimberParamsSchema.parse({});
    expect(defaults.variant).toBe('beam');
    expect(defaults.length).toBeGreaterThan(0);

    expect(() => OrganicTimberParamsSchema.parse({ width: -1 })).toThrow();
    expect(() => OrganicTimberParamsSchema.parse({ thickness: 0 })).toThrow();
  });

  it('builds all 4 variants (beam, truss, plank_deck, bridge_stairs) cleanly grounded with accurate bounds (Review Focus #4)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'timber-test',
      name: 'Timber Test',
      footprint: { width: 6, depth: 6 },
      elements: [
        {
          id: 'tm-beam',
          name: 'Hewn Beam',
          type: 'organic_timber',
          category: 'structure',
          params: { variant: 'beam', length: 2.8, thickness: 0.18, archHeight: 0.14, warp: 0.12, seed: 3 },
        },
        {
          id: 'tm-truss',
          name: 'Conservatory Truss',
          type: 'organic_timber',
          category: 'structure',
          params: { variant: 'truss', width: 3.2, height: 1.4, thickness: 0.16, archHeight: 0.12, warp: 0.08, seed: 5 },
        },
        {
          id: 'tm-deck',
          name: 'Plank Deck',
          type: 'organic_timber',
          category: 'structure',
          params: { variant: 'plank_deck', width: 2.6, depth: 1.8, thickness: 0.08, plankCount: 8, warp: 0.1, seed: 7 },
        },
        {
          id: 'tm-stairs',
          name: 'Stilt Bridge Stairs',
          type: 'organic_timber',
          category: 'support',
          params: { variant: 'bridge_stairs', width: 1.1, height: 1.5, depth: 2.0, stepCount: 7, handrails: true, warp: 0.12, seed: 9 },
        },
      ],
    });

    const ctxHigh = makeCtx(100);

    // 1. Beam
    const beam = buildOrganicTimber(bp.elements[0], ctxHigh);
    const beamInfo = assertCleanFiniteMeshTree(beam);
    expect(beamInfo.box.min.y).toBeGreaterThanOrEqual(-0.02);
    expect(beamInfo.box.max.x - beamInfo.box.min.x).toBeGreaterThan(2.5);

    // 2. Truss
    const truss = buildOrganicTimber(bp.elements[1], ctxHigh);
    const trussInfo = assertCleanFiniteMeshTree(truss);
    expect(trussInfo.box.min.y).toBeGreaterThanOrEqual(-0.02);
    expect(trussInfo.box.max.x - trussInfo.box.min.x).toBeGreaterThan(2.8);
    expect(trussInfo.box.max.y).toBeGreaterThan(1.2);

    // 3. Plank Deck
    const deck = buildOrganicTimber(bp.elements[2], ctxHigh);
    const deckInfo = assertCleanFiniteMeshTree(deck);
    expect(deckInfo.box.min.y).toBeGreaterThanOrEqual(-0.02);
    expect(deckInfo.box.max.x - deckInfo.box.min.x).toBeGreaterThan(2.3);
    expect(deckInfo.box.max.z - deckInfo.box.min.z).toBeGreaterThan(1.5);

    // 4. Bridge Stairs + handrails detail gating
    const stairsHigh = buildOrganicTimber(bp.elements[3], ctxHigh);
    const stairsInfo = assertCleanFiniteMeshTree(stairsHigh);
    expect(stairsInfo.box.min.y).toBeGreaterThanOrEqual(-0.02);
    expect(stairsInfo.box.max.y).toBeGreaterThan(1.4);
    const handrails = stairsHigh.getObjectByName('timber_handrails');
    expect(handrails).toBeDefined();

    const stairsLow = buildOrganicTimber(bp.elements[3], makeCtx(25));
    assertCleanFiniteMeshTree(stairsLow);
    const lowRail = stairsLow.getObjectByName('timber_handrails');
    expect(lowRail === undefined || lowRail.visible === false).toBe(true);
  });

  it('keeps vertex colors neutral grayscale when user applies a custom color override on plank_deck (Review Focus #4)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'timber-ovr',
      name: 'Timber Override',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'tm-deck-ovr',
          name: 'Painted Deck',
          type: 'organic_timber',
          category: 'structure',
          params: { variant: 'plank_deck', width: 2.2, depth: 1.5, plankCount: 7, seed: 11 },
        },
      ],
    });

    const elWithOvr = {
      ...bp.elements[0],
      customMaterial: { color: '#33aaff' },
    };
    const deck = buildOrganicTimber(elWithOvr, makeCtx(100));
    let checked = false;
    deck.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const col = obj.geometry.getAttribute('color');
        if (col) {
          checked = true;
          let maxDiff = 0;
          for (let i = 0; i < col.count; i++) {
            const r = col.getX(i);
            const g = col.getY(i);
            const b = col.getZ(i);
            maxDiff = Math.max(maxDiff, Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
          }
          expect(maxDiff).toBeLessThan(0.06);
        }
      }
    });
    expect(checked).toBe(true);
  });
});


describe('Layered Rock Generator #29 (Task 5)', () => {
  it('registers layered_rock in GENERATOR_TYPES and validates LayeredRockParamsSchema', () => {
    expect(GENERATOR_TYPES).toContain('layered_rock');
    expect(GENERATOR_REGISTRY.layered_rock).toBeTypeOf('function');

    const defaults = LayeredRockParamsSchema.parse({});
    expect(defaults.variant).toBe('boulder');
    expect(defaults.layers).toBeGreaterThanOrEqual(2);
    expect(() => LayeredRockParamsSchema.parse({ width: 0 })).toThrow();
    expect(() => LayeredRockParamsSchema.parse({ cragginess: 2 })).toThrow();
  });

  it('builds boulder, cluster, and cliff_ledge variants grounded cleanly with mossCap and detail-gated grassTufts (Review Focus #4)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'rocks-test',
      name: 'Rocks Test',
      footprint: { width: 6, depth: 6 },
      elements: [
        {
          id: 'rk-boulder',
          name: 'Mossy Boulder',
          type: 'layered_rock',
          category: 'prop',
          params: { variant: 'boulder', width: 1.4, depth: 1.1, height: 0.9, layers: 4, cragginess: 0.35, mossCap: true, grassTufts: true, seed: 3 },
        },
        {
          id: 'rk-cluster',
          name: 'Rock Cluster',
          type: 'layered_rock',
          category: 'prop',
          params: { variant: 'cluster', width: 2.2, depth: 1.8, height: 1.3, layers: 4, rockCount: 5, mossCap: true, grassTufts: true, seed: 7 },
        },
        {
          id: 'rk-cliff',
          name: 'Waterfall Cliff Ledge',
          type: 'layered_rock',
          category: 'structure',
          params: { variant: 'cliff_ledge', width: 2.6, depth: 1.6, height: 1.8, layers: 5, mossCap: true, grassTufts: true, seed: 11 },
        },
      ],
    });

    const ctxHigh = makeCtx(100);

    for (const el of bp.elements) {
      const rock = buildLayeredRock(el, ctxHigh);
      const info = assertCleanFiniteMeshTree(rock);
      expect(info.box.min.y).toBeGreaterThanOrEqual(-0.02);
      expect(rock.getObjectByName('moss_cap')).toBeDefined();
      const tufts = rock.getObjectByName('rock_grass_tufts');
      expect(tufts).toBeDefined();
      expect(tufts?.visible).toBe(true);
    }

    // Grass tufts toggle off at low detailLevel
    const lowRock = buildLayeredRock(bp.elements[0], makeCtx(25));
    assertCleanFiniteMeshTree(lowRock);
    const lowTufts = lowRock.getObjectByName('rock_grass_tufts');
    expect(lowTufts === undefined || lowTufts.visible === false).toBe(true);
  });

  it('produces deterministic distinct geometry per seed and neutralizes baked rock color on user color override (Review Focus #4)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'rocks-seed',
      name: 'Rocks Seed',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'rk-a',
          name: 'Rock A',
          type: 'layered_rock',
          category: 'prop',
          params: { variant: 'boulder', width: 1.5, depth: 1.2, height: 1.0, rockColor: '#8d7b68', creviceColor: '#3a3028', seed: 1 },
        },
        {
          id: 'rk-b',
          name: 'Rock B',
          type: 'layered_rock',
          category: 'prop',
          params: { variant: 'boulder', width: 1.5, depth: 1.2, height: 1.0, rockColor: '#8d7b68', creviceColor: '#3a3028', seed: 42 },
        },
      ],
    });

    const ctx = makeCtx(100);
    const rockA1 = buildLayeredRock(bp.elements[0], ctx);
    const rockA2 = buildLayeredRock(bp.elements[0], ctx);
    const rockB = buildLayeredRock(bp.elements[1], ctx);

    const posA1 = (rockA1.getObjectByName('layered_rock_mass') as THREE.Mesh).geometry.getAttribute('position');
    const posA2 = (rockA2.getObjectByName('layered_rock_mass') as THREE.Mesh).geometry.getAttribute('position');
    const posB = (rockB.getObjectByName('layered_rock_mass') as THREE.Mesh).geometry.getAttribute('position');

    expect(posA1.getX(5)).toBeCloseTo(posA2.getX(5), 6);
    expect(Math.abs(posA1.getX(5) - posB.getX(5)) + Math.abs(posA1.getZ(5) - posB.getZ(5))).toBeGreaterThan(0.001);

    // User color override neutralizes rockColor/creviceColor to grayscale luminance
    const ovrRock = buildLayeredRock(
      { ...bp.elements[0], customMaterial: { color: '#5588ff' } },
      ctx,
    );
    const ovrMesh = ovrRock.getObjectByName('layered_rock_mass') as THREE.Mesh;
    const ovrCol = ovrMesh.geometry.getAttribute('color');
    let maxChromaDiff = 0;
    for (let i = 0; i < ovrCol.count; i++) {
      const r = ovrCol.getX(i);
      const g = ovrCol.getY(i);
      const b = ovrCol.getZ(i);
      maxChromaDiff = Math.max(maxChromaDiff, Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
    }
    expect(maxChromaDiff).toBeLessThan(0.06);
  });
});


describe('Review Fix Regressions (Critical #1 & Important #4)', () => {
  it('emits outward CCW normals on layered_rock_mass and moss_cap across all variants (Critical #1)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'rock-winding',
      name: 'Rock Winding',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'rk-b',
          name: 'Boulder',
          type: 'layered_rock',
          params: { variant: 'boulder', width: 1.6, depth: 1.4, height: 1.1, layers: 4, mossCap: true, seed: 5 },
        },
        {
          id: 'rk-c',
          name: 'Cliff',
          type: 'layered_rock',
          params: { variant: 'cliff_ledge', width: 2.4, depth: 1.6, height: 1.6, layers: 4, mossCap: true, seed: 9 },
        },
      ],
    });

    const ctx = makeCtx(100);
    for (const el of bp.elements) {
      const grp = buildLayeredRock(el, ctx);
      for (const meshName of ['layered_rock_mass', 'moss_cap'] as const) {
        const mesh = grp.getObjectByName(meshName) as THREE.Mesh;
        expect(mesh).toBeDefined();
        const pos = mesh.geometry.getAttribute('position');
        const norm = mesh.geometry.getAttribute('normal');
        const idxAttr = mesh.geometry.getIndex();

        // Exact topological proof of outward CCW winding: signed volume V = 1/6 * sum(v0 · (v1 × v2)) > 0
        let signedVol6 = 0;
        const va = new THREE.Vector3();
        const vb = new THREE.Vector3();
        const vc = new THREE.Vector3();
        const cross = new THREE.Vector3();
        const triCount = idxAttr ? idxAttr.count / 3 : pos.count / 3;
        for (let t = 0; t < triCount; t++) {
          const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
          const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
          const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
          va.fromBufferAttribute(pos, i0);
          vb.fromBufferAttribute(pos, i1);
          vc.fromBufferAttribute(pos, i2);
          cross.crossVectors(vb, vc);
          signedVol6 += va.dot(cross);
        }
        expect(signedVol6).toBeGreaterThan(0);

        // Peak crown vertex must point strongly upward (+Y, not inside-out -Y)
        let peakIdx = 0;
        for (let i = 1; i < pos.count; i++) {
          if (pos.getY(i) > pos.getY(peakIdx)) peakIdx = i;
        }
        expect(norm.getY(peakIdx)).toBeGreaterThan(0.5);
      }
    }
  });

  it('clamps organic_timber truss archHeight against interior rise so tie-beam never punches above ridge (Important #4)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'truss-arch-clamp',
      name: 'Truss Arch Clamp',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'tr-high-arch',
          name: 'Extreme Arch Truss',
          type: 'organic_timber',
          params: {
            variant: 'truss',
            width: 2.8,
            height: 0.9,
            thickness: 0.14,
            archHeight: 1.0,
            warp: 0.05,
            seed: 3,
          },
        },
      ],
    });

    const truss = buildOrganicTimber(bp.elements[0], makeCtx(100));
    const info = assertCleanFiniteMeshTree(truss);
    expect(info.box.min.y).toBeGreaterThanOrEqual(-0.02);
    // Ridge sits at height ~0.9; tie-beam arch must stay well below ridge (never punching up to ~1.15+)
    expect(info.box.max.y).toBeLessThanOrEqual(1.0);
  });
});
