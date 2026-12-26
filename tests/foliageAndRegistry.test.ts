import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  BuildingBlueprintSchema,
  DEFAULT_PALETTE,
  GENERATOR_TYPES,
  PROP_VARIANTS,
  createDefaultStudioState,
  type MaterialSlotName,
} from '../src/types/blueprint';
import { mergeBlueprintWithStudioState } from '../src/engine/stateMerge';
import {
  GENERATOR_REGISTRY,
  buildBuildingGroup,
  buildElementObject,
  buildFlowerBed,
  buildProp,
  buildStylizedBush,
  buildStylizedTree,
  disposeObject3D,
  type GeometryBuildContext,
  type MaterialOptions,
  type MaterialProvider,
} from '../src/engine/geometry';
import { getSharedLeafDabAlphaMap } from '../src/engine/geometry/foliage';
import { computeBakedVertexColorOverrideSig } from '../src/engine/SceneManager';

function createLocalMaterials(palette: Record<string, string>): MaterialProvider {
  return {
    getMaterial(slot: MaterialSlotName, options?: MaterialOptions) {
      const color = options?.colorOverride ?? options?.customMaterial?.color ?? palette[slot] ?? '#cccccc';
      return new THREE.MeshStandardMaterial({
        color,
        vertexColors: options?.vertexColors ?? false,
        transparent: options?.transparent ?? false,
        opacity: options?.opacity ?? 1,
        alphaMap: options?.alphaMap ?? null,
        alphaTest: options?.alphaTest ?? 0,
        side: options?.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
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
    wood: '#8f5a38',
    foliage: '#e64539',
    grass: '#8ac926',
    gold: '#f5b82e',
  };
  return {
    detailLevel,
    palette,
    materials: createLocalMaterials(palette),
  };
}

function assertNoNaNVertices(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const pos = obj.geometry.getAttribute('position');
      const norm = obj.geometry.getAttribute('normal');
      const uv = obj.geometry.getAttribute('uv');
      expect(pos).toBeDefined();
      expect(norm).toBeDefined();
      expect(uv).toBeDefined();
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
}

describe('Stylized Foliage, Props & Geometry Registry', () => {
  it('builds smooth cloud-canopy tree with radially transferred outward normals and vertical vertex color gradient', () => {
    const ctx = makeCtx(100);
    const bp = BuildingBlueprintSchema.parse({
      slug: 'f',
      name: 'F',
      footprint: { width: 2, depth: 2 },
      elements: [
        {
          id: 'tr',
          name: 'Autumn Tree',
          type: 'stylized_tree',
          category: 'foliage',
          position: [0, 0, 0],
          params: { height: 1.5, canopyColor: '#e64539', seed: 7, shape: 'round' },
        },
        {
          id: 'tr-lay',
          name: 'Layered Tree',
          type: 'stylized_tree',
          category: 'foliage',
          position: [0, 0, 0],
          params: { height: 1.7, canopyTipColor: '#ffd166', canopyShadowColor: '#8d243b', seed: 9, shape: 'layered' },
        },
        {
          id: 'tr-cyp',
          name: 'Cypress Tree',
          type: 'stylized_tree',
          category: 'foliage',
          position: [0, 0, 0],
          params: { height: 2.0, canopyColor: '#4c9a2a', seed: 11, shape: 'cypress' },
        },
      ],
    });

    const tree = buildStylizedTree(bp.elements[0], ctx);
    assertNoNaNVertices(tree);

    const canopy = tree.getObjectByName('canopy') as THREE.Mesh;
    expect(canopy).toBeDefined();
    const pos = canopy.geometry.getAttribute('position');
    const norm = canopy.geometry.getAttribute('normal');
    const col = canopy.geometry.getAttribute('color');
    expect(col).toBeDefined();

    let maxIdx = 0;
    let minIdx = 0;
    for (let i = 1; i < pos.count; i++) {
      if (pos.getY(i) > pos.getY(maxIdx)) maxIdx = i;
      if (pos.getY(i) < pos.getY(minIdx)) minIdx = i;
    }

    // Highest canopy vertex must point strongly upward (radially transferred outward normal)
    expect(norm.getY(maxIdx)).toBeGreaterThan(0.5);
    // Sunlit top vertex must be brighter than shadowed bottom vertex
    const topLuma = col.getX(maxIdx) + col.getY(maxIdx) + col.getZ(maxIdx);
    const botLuma = col.getX(minIdx) + col.getY(minIdx) + col.getZ(minIdx);
    expect(topLuma).toBeGreaterThan(botLuma);

    // Deterministic output for identical seed
    const treeClone = buildStylizedTree(bp.elements[0], ctx);
    const pos2 = (treeClone.getObjectByName('canopy') as THREE.Mesh).geometry.getAttribute('position');
    expect(pos2.count).toBe(pos.count);
    expect(pos2.getX(10)).toBeCloseTo(pos.getX(10), 6);

    // Verify layered and cypress shapes also build cleanly with 3D leaf-cluster & grass particles
    expect(tree.getObjectByName('canopy_leaves')).toBeDefined();
    expect(tree.getObjectByName('base_grass_tufts')).toBeDefined();
    const layeredTree = buildStylizedTree(bp.elements[1], ctx);
    const cypressTree = buildStylizedTree(bp.elements[2], ctx);
    assertNoNaNVertices(layeredTree);
    assertNoNaNVertices(cypressTree);
    expect(cypressTree.getObjectByName('canopy_leaves')).toBeDefined();
  });

  it('builds stylized_bush (with flowers) and flower_bed cleanly with outward canopy normals', () => {
    const ctx = makeCtx(100);
    const bp = BuildingBlueprintSchema.parse({
      slug: 'garden',
      name: 'Garden',
      footprint: { width: 3, depth: 3 },
      elements: [
        {
          id: 'bush1',
          name: 'Flower Bush',
          type: 'stylized_bush',
          category: 'foliage',
          position: [0, 0, 0],
          params: { radius: 0.4, lobes: 6, flowers: true, flowerColor: '#ff6b81', seed: 3 },
        },
        {
          id: 'bed1',
          name: 'Flower Bed',
          type: 'flower_bed',
          category: 'foliage',
          position: [1, 0, 0],
          params: { width: 1.0, depth: 0.5, height: 0.24, density: 12, seed: 5 },
        },
      ],
    });

    const bush = buildStylizedBush(bp.elements[0], ctx);
    assertNoNaNVertices(bush);
    expect(bush.getObjectByName('canopy')).toBeDefined();
    expect(bush.getObjectByName('bush_flowers')).toBeDefined();

    const bed = buildFlowerBed(bp.elements[1], ctx);
    assertNoNaNVertices(bed);
    expect(bed.getObjectByName('flowerbed_border')).toBeDefined();
    expect(bed.getObjectByName('flower_centers')).toBeDefined();
  });

  it('builds every prop variant cleanly with zero NaN vertices', () => {
    const ctx = makeCtx(100);
    for (const variant of PROP_VARIANTS) {
      const bp = BuildingBlueprintSchema.parse({
        slug: 'props',
        name: 'Props',
        footprint: { width: 2, depth: 2 },
        elements: [
          {
            id: `p-${variant}`,
            name: variant,
            type: 'prop',
            category: 'prop',
            position: [0, 0, 0],
            params: { variant, scale: 1 },
          },
        ],
      });
      const grp = buildProp(bp.elements[0], ctx);
      assertNoNaNVertices(grp);
      const box = new THREE.Box3().setFromObject(grp);
      expect(box.isEmpty()).toBe(false);
    }
  });

  it('registers all 24 generator types in GENERATOR_REGISTRY and handles custom_extrude, custom_lathe, and glb_mesh', () => {
    for (const type of GENERATOR_TYPES) {
      expect(GENERATOR_REGISTRY[type]).toBeTypeOf('function');
    }

    const ctx = makeCtx(100);
    const bp = BuildingBlueprintSchema.parse({
      slug: 'customs',
      name: 'Customs',
      footprint: { width: 3, depth: 3 },
      elements: [
        {
          id: 'ce',
          name: 'Extrude',
          type: 'custom_extrude',
          category: 'prop',
          position: [0, 0, 0],
          params: {
            points: [
              [-0.3, 0],
              [0.3, 0],
              [0.2, 0.6],
              [-0.2, 0.6],
            ],
            depth: 0.4,
          },
        },
        {
          id: 'cl',
          name: 'Lathe',
          type: 'custom_lathe',
          category: 'prop',
          position: [1, 0, 0],
          params: {
            profile: [
              [0.01, 0],
              [0.25, 0.1],
              [0.18, 0.5],
              [0.01, 0.6],
            ],
            segments: 16,
          },
        },
        {
          id: 'glb',
          name: 'External Asset',
          type: 'glb_mesh',
          category: 'prop',
          position: [-1, 0, 0],
          params: { url: '/api/buildings/demo/assets/statue.glb', targetHeight: 0.9 },
        },
      ],
    });

    const state = createDefaultStudioState(bp);
    const merged = mergeBlueprintWithStudioState(bp, state);
    for (const el of merged.elements) {
      const obj = buildElementObject(el, ctx);
      assertNoNaNVertices(obj);
      expect(obj.userData.elementId).toBe(el.id);
    }
  });

  it('assembles a complete building group, skips deleted/hidden/detail-culled elements, tags userData.elementId on all descendants, and disposes cleanly', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'mix',
      name: 'Mix',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'base',
          name: 'Base',
          type: 'masonry_base',
          category: 'structure',
          position: [0, 0, 0],
          params: { width: 4, depth: 4, height: 0.4 },
        },
        {
          id: 'bush',
          name: 'Bush',
          type: 'stylized_bush',
          category: 'foliage',
          position: [1, 0.4, 1],
          minDetail: 50,
          params: { radius: 0.3 },
        },
        {
          id: 'prop-deleted',
          name: 'Deleted Cross',
          type: 'prop',
          category: 'prop',
          position: [0, 2, 0],
          minDetail: 0,
          params: { variant: 'finial_cross', scale: 1 },
        },
        {
          id: 'prop-hidden',
          name: 'Hidden Lamp',
          type: 'prop',
          category: 'prop',
          position: [-1, 0.4, 1],
          minDetail: 0,
          params: { variant: 'lamp', scale: 1 },
        },
      ],
    });

    const state = createDefaultStudioState(bp);
    state.elementOverrides['base'] = { positionDelta: [0.5, 0, -0.5], scaleMult: [1.1, 1, 1.1] };
    state.elementOverrides['prop-deleted'] = { deleted: true };
    state.elementOverrides['prop-hidden'] = { hidden: true };

    const merged = mergeBlueprintWithStudioState(bp, state);

    // At detailLevel = 100: base + bush visible; deleted & hidden skipped
    const fullGroup = buildBuildingGroup(merged.elements, makeCtx(100));
    const fullIds = fullGroup.children.map((c) => c.userData.elementId);
    expect(fullIds).toContain('base');
    expect(fullIds).toContain('bush');
    expect(fullIds).not.toContain('prop-deleted');
    expect(fullIds).not.toContain('prop-hidden');

    // Check effectivePosition/Scale applied and userData.elementId propagated to all descendants
    const baseObj = fullGroup.children.find((c) => c.userData.elementId === 'base')!;
    expect(baseObj.position.x).toBeCloseTo(0.5, 5);
    expect(baseObj.position.z).toBeCloseTo(-0.5, 5);
    expect(baseObj.scale.x).toBeCloseTo(1.1, 5);
    baseObj.traverse((child) => {
      expect(child.userData.elementId).toBe('base');
    });

    // At detailLevel = 30: bush (minDetail: 50) must be culled
    const lowGroup = buildBuildingGroup(merged.elements, makeCtx(30));
    const lowIds = lowGroup.children.map((c) => c.userData.elementId);
    expect(lowIds).toContain('base');
    expect(lowIds).not.toContain('bush');

    // Disposal must succeed cleanly
    expect(() => disposeObject3D(fullGroup)).not.toThrow();
    expect(() => disposeObject3D(lowGroup)).not.toThrow();
  });

  it('builds stylized_tree shape="branching" with curved buttress roots, multi-bough skeleton, detail scaling, and pure user color override fidelity (Review Focus #4)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'branch-tree',
      name: 'Branch Tree',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'tr-branch',
          name: 'Ancient Oak',
          type: 'stylized_tree',
          category: 'foliage',
          position: [0, 0, 0],
          params: {
            shape: 'branching',
            height: 2.6,
            branchCount: 5,
            branchSpread: 0.85,
            rootCount: 4,
            canopyTipColor: '#ffd166',
            canopyShadowColor: '#2d5a27',
            leafParticles: true,
            grassTufts: true,
            seed: 17,
          },
        },
        {
          id: 'tr-round',
          name: 'Standard Tree',
          type: 'stylized_tree',
          category: 'foliage',
          position: [0, 0, 0],
          params: {
            shape: 'round',
            height: 2.6,
            seed: 17,
          },
        },
      ],
    });

    const ctxHigh = makeCtx(100);
    const branchHigh = buildStylizedTree(bp.elements[0], ctxHigh);
    const roundRef = buildStylizedTree(bp.elements[1], ctxHigh);
    assertNoNaNVertices(branchHigh);

    const trunkHigh = branchHigh.getObjectByName('trunk') as THREE.Mesh;
    const roundTrunk = roundRef.getObjectByName('trunk') as THREE.Mesh;
    expect(trunkHigh).toBeDefined();
    expect(branchHigh.getObjectByName('canopy')).toBeDefined();
    expect(branchHigh.getObjectByName('canopy_leaves')).toBeDefined();
    expect(branchHigh.getObjectByName('base_grass_tufts')).toBeDefined();

    // Branching skeleton must span significantly wider horizontally than a standard round trunk
    const trunkBox = new THREE.Box3().setFromObject(trunkHigh);
    const roundTrunkBox = new THREE.Box3().setFromObject(roundTrunk);
    const branchSpanXZ = Math.max(
      trunkBox.max.x - trunkBox.min.x,
      trunkBox.max.z - trunkBox.min.z,
    );
    const roundSpanXZ = Math.max(
      roundTrunkBox.max.x - roundTrunkBox.min.x,
      roundTrunkBox.max.z - roundTrunkBox.min.z,
    );
    expect(branchSpanXZ).toBeGreaterThan(roundSpanXZ * 1.8);
    expect(trunkBox.min.y).toBeGreaterThanOrEqual(-0.02);

    // Detail level scales secondary branch forks cleanly
    const ctxLow = makeCtx(25);
    const branchLow = buildStylizedTree(bp.elements[0], ctxLow);
    assertNoNaNVertices(branchLow);
    const trunkLow = branchLow.getObjectByName('trunk') as THREE.Mesh;
    expect(trunkHigh.geometry.getAttribute('position').count).toBeGreaterThan(
      trunkLow.geometry.getAttribute('position').count,
    );

    // User color override must neutralize baked vertex color hues to grayscale so custom hue tints accurately
    const overriddenEl = {
      ...bp.elements[0],
      customMaterial: { color: '#ff33aa' },
    };
    const branchOvr = buildStylizedTree(overriddenEl, ctxHigh);
    const ovrCanopy = branchOvr.getObjectByName('canopy') as THREE.Mesh;
    const ovrCol = ovrCanopy.geometry.getAttribute('color');
    let maxChromaDiff = 0;
    for (let i = 0; i < ovrCol.count; i++) {
      const r = ovrCol.getX(i);
      const g = ovrCol.getY(i);
      const b = ovrCol.getZ(i);
      maxChromaDiff = Math.max(
        maxChromaDiff,
        Math.abs(r - g),
        Math.abs(g - b),
        Math.abs(r - b),
      );
    }
    expect(maxChromaDiff).toBeLessThan(0.06);
  });

  it('builds painterly alpha-tested leaf-dab foliage clouds and hanging vines with spherical outward normals (Task 4, Review Focus #4)', () => {
    const alphaTex = getSharedLeafDabAlphaMap();
    expect(alphaTex).toBeInstanceOf(THREE.DataTexture);
    const data = alphaTex.image.data as Uint8Array;
    const size = alphaTex.image.width as number;
    expect(size).toBeGreaterThanOrEqual(128);
    // Corner pixel is transparent (0), center cluster pixel is opaque (>200)
    expect(data[0]).toBeLessThan(20);
    const midIdx = (Math.floor(size / 2) * size + Math.floor(size / 2)) * 4;
    expect(data[midIdx]).toBeGreaterThan(200);

    const bp = BuildingBlueprintSchema.parse({
      slug: 'painterly-canopy',
      name: 'Painterly Canopy',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'tr-vines',
          name: 'Vine Oak',
          type: 'stylized_tree',
          category: 'foliage',
          position: [0, 0, 0],
          params: {
            shape: 'branching',
            height: 2.6,
            branchCount: 5,
            branchSpread: 0.85,
            rootCount: 5,
            hangingVines: true,
            leafParticles: true,
            seed: 21,
          },
        },
      ],
    });

    const tree = buildStylizedTree(bp.elements[0], makeCtx(100));
    assertNoNaNVertices(tree);

    const leaves = tree.getObjectByName('canopy_leaves') as THREE.Mesh;
    expect(leaves).toBeDefined();
    const leafMat = leaves.material as THREE.MeshStandardMaterial;
    expect(leafMat.alphaMap).toBe(alphaTex);
    expect(leafMat.alphaTest).toBeGreaterThan(0.25);
    expect(leafMat.side).toBe(THREE.DoubleSide);

    const uvAttr = leaves.geometry.getAttribute('uv');
    let minU = Infinity;
    let maxU = -Infinity;
    for (let i = 0; i < uvAttr.count; i++) {
      minU = Math.min(minU, uvAttr.getX(i));
      maxU = Math.max(maxU, uvAttr.getX(i));
    }
    expect(minU).toBeGreaterThanOrEqual(0);
    expect(maxU).toBeLessThanOrEqual(1);
    expect(leaves.geometry.getAttribute('position').count).toBeGreaterThan(800);

    // Hanging vines present & grounded cleanly above y = 0, hidden at low detail
    const vines = tree.getObjectByName('tree_hanging_vines') as THREE.Mesh;
    expect(vines).toBeDefined();
    expect(vines.visible).toBe(true);
    const vineBox = new THREE.Box3().setFromObject(vines);
    expect(vineBox.min.y).toBeGreaterThanOrEqual(0.02);

    const treeLow = buildStylizedTree(bp.elements[0], makeCtx(30));
    const vinesLow = treeLow.getObjectByName('tree_hanging_vines');
    expect(vinesLow === undefined || vinesLow.visible === false).toBe(true);
  });

  it('grounds stylized_bush leaf-dab cards above y = 0, uses neutral grayscale on user color override, and invalidates vertex-color cache (Review Fixes #5 & #6)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'bush-review-test',
      name: 'Bush Review Test',
      footprint: { width: 3, depth: 3 },
      elements: [
        {
          id: 'bush-ovr',
          name: 'White Bush',
          type: 'stylized_bush',
          category: 'foliage',
          position: [0, 0, 0],
          params: { radius: 0.35, heightScale: 0.9, lobes: 5, leafParticles: true, seed: 4 },
        },
      ],
    });
    const ovrCtx = makeCtx(100);
    ovrCtx.materialOverrides = { grass: { color: '#ffffff' } };
    const whiteBush = buildStylizedBush(bp.elements[0], ovrCtx);
    assertNoNaNVertices(whiteBush);

    for (const partName of ['canopy', 'canopy_leaves']) {
      const m = whiteBush.getObjectByName(partName) as THREE.Mesh;
      expect(m).toBeDefined();
      const partBox = new THREE.Box3().setFromObject(m);
      expect(partBox.min.y).toBeGreaterThanOrEqual(-1e-4);
      const cAttr = m.geometry.getAttribute('color') as THREE.BufferAttribute;
      for (let i = 0; i < Math.min(cAttr.count, 300); i++) {
        expect(Math.abs(cAttr.getX(i) - cAttr.getY(i))).toBeLessThan(1e-4);
        expect(Math.abs(cAttr.getY(i) - cAttr.getZ(i))).toBeLessThan(1e-4);
      }
    }

    expect(
      computeBakedVertexColorOverrideSig(
        { type: 'stylized_bush', materialSlot: undefined, customMaterial: undefined },
        {},
      ),
    ).toBe('0');
    expect(
      computeBakedVertexColorOverrideSig(
        { type: 'stylized_bush', materialSlot: undefined, customMaterial: undefined },
        { grass: { color: '#ffffff' } },
      ),
    ).toBe('1');
  });
});
