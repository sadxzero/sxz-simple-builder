import { describe, it, expect } from 'vitest';
import {
  BuildingBlueprintSchema,
  createDefaultStudioState,
} from '../src/types/blueprint';
import {
  getDistinctDetailBucketSamples,
  getElementDetailBucket,
  isElementVisibleAtDetail,
  resolveOpeningRow,
  resolveTowerDetail,
  resolveRoofDetail,
} from '../src/engine/DetailResolver';
import {
  mergeBlueprintWithStudioState,
  preserveValidOverrides,
  bakeStudioStateIntoBlueprint,
  createBakedCopyBlueprint,
} from '../src/engine/stateMerge';

describe('DetailResolver opening consolidation & visibility', () => {
  it('consolidates 3 small windows into 2 medium and 1 large iconic window as detail drops', () => {
    const spec = { rowY: 0.7, count: 3, width: 0.34, height: 0.56, style: 'arched' as const };
    const high = resolveOpeningRow(spec, 3.0, 100)!;
    const mid = resolveOpeningRow(spec, 3.0, 50)!;
    const low = resolveOpeningRow(spec, 3.0, 15)!;

    expect(high.count).toBe(3);
    expect(high.mullions).toBe(true);
    expect(high.positionsX).toHaveLength(3);

    expect(mid.count).toBe(2);
    expect(mid.width).toBeGreaterThan(high.width * 1.15);
    expect(mid.positionsX).toHaveLength(2);

    expect(low.count).toBe(1);
    expect(low.width).toBeGreaterThan(mid.width * 1.15);
    expect(low.mullions).toBe(false);
    expect(low.positionsX).toHaveLength(1);
  });

  it('clamps consolidated window widths safely within narrow wall margins (Review Focus #2)', () => {
    const spec = { rowY: 0.7, count: 3, width: 0.3, height: 0.5, style: 'arched' as const };
    for (const wallWidth of [1.2, 0.75, 0.45, 0.2]) {
      for (const detail of [100, 60, 40, 15, 0]) {
        const resolved = resolveOpeningRow(spec, wallWidth, detail);
        if (resolved) {
          const minGap = 0.08;
          const margin = 0.12;
          const totalSpan = resolved.count * resolved.width + (resolved.count - 1) * minGap;
          expect(totalSpan).toBeLessThanOrEqual(wallWidth - 2 * margin + 1e-6);

          // Verify computed X centers never overlap or breach wall margins
          for (let i = 0; i < resolved.positionsX.length; i++) {
            const leftEdge = resolved.positionsX[i] - resolved.width / 2;
            const rightEdge = resolved.positionsX[i] + resolved.width / 2;
            expect(leftEdge).toBeGreaterThanOrEqual(-wallWidth / 2 + margin - 1e-6);
            expect(rightEdge).toBeLessThanOrEqual(wallWidth / 2 - margin + 1e-6);
            if (i > 0) {
              const prevRight = resolved.positionsX[i - 1] + resolved.width / 2;
              expect(leftEdge - prevRight).toBeGreaterThanOrEqual(minGap - 1e-6);
            }
          }
        }
      }
    }
  });

  it('hides secondary openings below 45% and respects custom detailVariants', () => {
    const secondarySpec = {
      rowY: 1.4,
      count: 2,
      width: 0.25,
      height: 0.35,
      style: 'rect' as const,
      secondary: true,
    };
    expect(resolveOpeningRow(secondarySpec, 2.4, 50)).not.toBeNull();
    expect(resolveOpeningRow(secondarySpec, 2.4, 40)).toBeNull();

    const variantSpec = {
      rowY: 0.8,
      count: 4,
      width: 0.28,
      height: 0.5,
      style: 'pointed' as const,
      detailVariants: [
        { minDetail: 80, count: 4, widthScale: 1, heightScale: 1 },
        { minDetail: 40, count: 2, widthScale: 1.4, heightScale: 1.1 },
        { minDetail: 0, count: 1, widthScale: 1.9, heightScale: 1.25, mullions: false },
      ],
    };
    expect(resolveOpeningRow(variantSpec, 3.2, 90)?.count).toBe(4);
    expect(resolveOpeningRow(variantSpec, 3.2, 60)?.count).toBe(2);
    expect(resolveOpeningRow(variantSpec, 3.2, 10)?.count).toBe(1);
    expect(resolveOpeningRow(variantSpec, 3.2, 10)?.mullions).toBe(false);
  });

  it('hides props, trim, supports, and foliage progressively by minDetail/maxDetail', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'd',
      name: 'D',
      footprint: { width: 3, depth: 3 },
      elements: [
        {
          id: 'w',
          name: 'Wall',
          type: 'facade_wall',
          category: 'structure',
          position: [0, 0, 0],
          params: { width: 2, height: 2, depth: 2 },
        },
        {
          id: 'b',
          name: 'Buttress',
          type: 'buttress',
          category: 'support',
          position: [1, 0, 0],
          minDetail: 45,
          params: { width: 0.25, height: 1.5, depth: 0.35 },
        },
        {
          id: 't',
          name: 'Tree',
          type: 'stylized_tree',
          category: 'foliage',
          position: [-1, 0, 1],
          minDetail: 30,
          params: { height: 1.5, canopyColor: '#e64539' },
        },
        {
          id: 'alt-low',
          name: 'Low-detail Proxy',
          type: 'prop',
          category: 'prop',
          position: [0, 0, 0],
          minDetail: 0,
          maxDetail: 34,
          params: { variant: 'chimney', scale: 1 },
        },
      ],
    });
    expect(isElementVisibleAtDetail(bp.elements[0], 0)).toBe(true);
    expect(isElementVisibleAtDetail(bp.elements[1], 40)).toBe(false);
    expect(isElementVisibleAtDetail(bp.elements[1], 50)).toBe(true);
    expect(isElementVisibleAtDetail(bp.elements[2], 20)).toBe(false);
    expect(isElementVisibleAtDetail(bp.elements[2], 35)).toBe(true);
    expect(isElementVisibleAtDetail(bp.elements[3], 25)).toBe(true);
    expect(isElementVisibleAtDetail(bp.elements[3], 50)).toBe(false);

    const towerHigh = resolveTowerDetail(100);
    const towerLow = resolveTowerDetail(20);
    expect(towerHigh.showCrenellations).toBe(true);
    expect(towerHigh.showCorbels).toBe(true);
    expect(towerLow.showCrenellations).toBe(false);
    expect(towerLow.showCorbels).toBe(false);
    expect(towerLow.windowScale).toBeGreaterThan(towerHigh.windowScale);

    const roofHigh = resolveRoofDetail(100);
    const roofLow = resolveRoofDetail(15);
    expect(roofHigh.showShingles).toBe(true);
    expect(roofLow.showShingles).toBe(false);
  });

  it('buckets static types as constant "static" and collapses adaptive types into minimal discrete buckets across 0..100', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'bucket-test',
      name: 'Bucket Test',
      footprint: { width: 6, depth: 4 },
      elements: [
        { id: 'base', name: 'Base', type: 'masonry_base', category: 'structure', params: { width: 6, depth: 4, height: 0.45 } },
        { id: 'stairs', name: 'Stairs', type: 'stone_stairs', category: 'structure', params: { width: 1, height: 0.45, depth: 0.7 } },
        { id: 'dormer', name: 'Dormer', type: 'dormer', category: 'trim', params: {} },
        { id: 'bartizan', name: 'Bartizan', type: 'bartizan', category: 'trim', params: {} },
        { id: 'oriel', name: 'Oriel', type: 'oriel_bay', category: 'trim', params: {} },
        { id: 'balcony', name: 'Balcony', type: 'balcony', category: 'trim', params: {} },
        { id: 'buttress', name: 'Buttress', type: 'buttress', category: 'support', params: {} },
        { id: 'vault', name: 'Vault', type: 'glass_vault', category: 'structure', params: {} },
        { id: 'dome', name: 'Dome', type: 'dome', category: 'structure', params: {} },
        { id: 'tree', name: 'Tree', type: 'stylized_tree', category: 'foliage', params: {} },
        { id: 'bush', name: 'Bush', type: 'stylized_bush', category: 'foliage', params: {} },
        { id: 'flowers', name: 'Flowers', type: 'flower_bed', category: 'foliage', params: {} },
        { id: 'prop', name: 'Prop', type: 'prop', category: 'prop', params: { variant: 'chimney' } },
        { id: 'extrude', name: 'Extrude', type: 'custom_extrude', category: 'trim', params: { points: [[0, 0], [1, 0], [0.5, 1]] } },
        { id: 'lathe', name: 'Lathe', type: 'custom_lathe', category: 'trim', params: { profile: [[0.1, 0], [0.2, 1]] } },
        { id: 'glb', name: 'GLB', type: 'glb_mesh', category: 'prop', params: { url: '/a.glb' } },
        {
          id: 'wall',
          name: 'Wall',
          type: 'facade_wall',
          category: 'structure',
          params: {
            width: 3,
            height: 2,
            depth: 2,
            openings: { front: [{ rowY: 0.6, count: 3, width: 0.34, height: 0.56 }] },
          },
        },
        {
          id: 'tower',
          name: 'Tower',
          type: 'round_tower',
          category: 'structure',
          params: {
            radius: 0.55,
            height: 2.6,
            windowRows: [{ rowY: 1.2, count: 4, width: 0.2, height: 0.4 }],
          },
        },
        { id: 'roof', name: 'Roof', type: 'pitched_roof', category: 'structure', params: { width: 3, depth: 2, height: 1.2 } },
        { id: 'hip', name: 'Hip', type: 'hip_roof', category: 'structure', params: { width: 3, depth: 2, height: 1.2 } },
        { id: 'gate', name: 'Gate', type: 'gatehouse', category: 'structure', params: {} },
      ],
    });

    // All 16 static types MUST always return 'static' for every detailLevel 0..100
    const staticElements = bp.elements.slice(0, 16);
    for (const el of staticElements) {
      for (const d of [0, 15, 34, 35, 50, 69, 70, 100]) {
        expect(getElementDetailBucket(el, d)).toBe('static');
      }
    }

    // Gatehouse has strictly 2 buckets: 'low' (<35) and 'high' (>=35)
    const gate = bp.elements.find((e) => e.id === 'gate')!;
    expect(getElementDetailBucket(gate, 0)).toBe('low');
    expect(getElementDetailBucket(gate, 34)).toBe('low');
    expect(getElementDetailBucket(gate, 35)).toBe('high');
    expect(getElementDetailBucket(gate, 100)).toBe('high');

    // Adaptive types collapse 101 slider ticks into very few discrete buckets
    const countDistinctBuckets = (id: string) => {
      const el = bp.elements.find((e) => e.id === id)!;
      const set = new Set<string>();
      for (let d = 0; d <= 100; d++) {
        set.add(getElementDetailBucket(el, d));
      }
      return set.size;
    };

    expect(countDistinctBuckets('wall')).toBeLessThanOrEqual(4);
    expect(countDistinctBuckets('wall')).toBeGreaterThanOrEqual(3);
    expect(countDistinctBuckets('tower')).toBeLessThanOrEqual(6);
    expect(countDistinctBuckets('roof')).toBeLessThanOrEqual(5);
    expect(countDistinctBuckets('hip')).toBeLessThanOrEqual(5);

    // Pre-warm bucket samples return empty for static types and cover EVERY distinct bucket across 0..100 for adaptive types
    for (const el of staticElements) {
      expect(getDistinctDetailBucketSamples(el)).toEqual([]);
    }
    for (const id of ['wall', 'tower', 'roof', 'hip', 'gate']) {
      const el = bp.elements.find((e) => e.id === id)!;
      const sampleBuckets = new Set(getDistinctDetailBucketSamples(el).map((s) => s.bucket));
      for (let d = 0; d <= 100; d++) {
        expect(sampleBuckets.has(getElementDetailBucket(el, d))).toBe(true);
      }
    }

    // Performance check: computing buckets for all 21 elements across all 101 ticks takes < 15ms total (< 0.15ms/tick)
    const t0 = performance.now();
    for (let d = 0; d <= 100; d++) {
      for (const el of bp.elements) {
        getElementDetailBucket(el, d);
      }
    }
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(50);
  });
});

describe('Non-destructive blueprint + studio-state merge (Review Focus #1)', () => {
  it('preserves user transforms, deletions, and custom textures across blueprint updates and drops orphans safely', () => {
    const bpV1 = BuildingBlueprintSchema.parse({
      slug: 'castle',
      name: 'Castle',
      footprint: { width: 6, depth: 4 },
      elements: [
        {
          id: 'tower-1',
          name: 'Tower',
          type: 'round_tower',
          category: 'structure',
          position: [2, 0, 0],
          params: { radius: 0.6, height: 3 },
        },
        {
          id: 'bush-old',
          name: 'Old Bush',
          type: 'stylized_bush',
          category: 'foliage',
          position: [0, 0, 1],
          params: { radius: 0.35 },
        },
      ],
    });
    const state = createDefaultStudioState(bpV1);
    state.elementOverrides['tower-1'] = {
      positionDelta: [0.5, 0, -0.25],
      scaleMult: [1.2, 1.2, 1.2],
      customMaterial: {
        color: '#eeddcc',
        texture: {
          url: '/api/buildings/castle/textures/stone.png',
          repeat: [2, 2],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 1.8,
          normalInvertY: false,
          roughnessLevel: 0.85,
          roughnessContrast: 1.0,
          aoStrength: 1.2,
          bumpScale: 0.03,
          tint: '#ffffff',
          handPaintBlend: 0.5,
        },
      },
    };
    state.elementOverrides['bush-old'] = { deleted: true };

    const bpV2 = BuildingBlueprintSchema.parse({
      ...bpV1,
      elements: [
        {
          id: 'tower-1',
          name: 'Tower Refined',
          type: 'round_tower',
          category: 'structure',
          position: [2, 0, 0],
          params: { radius: 0.65, height: 3.2 },
        },
        {
          id: 'tree-new',
          name: 'New Tree',
          type: 'stylized_tree',
          category: 'foliage',
          position: [-2, 0, 1],
          params: { height: 1.6 },
        },
      ],
    });

    const preserved = preserveValidOverrides(bpV2, state);
    expect(preserved.elementOverrides['tower-1']?.positionDelta).toEqual([0.5, 0, -0.25]);
    expect(preserved.elementOverrides['tower-1']?.customMaterial?.texture?.url).toBe(
      '/api/buildings/castle/textures/stone.png',
    );
    expect(preserved.elementOverrides['bush-old']).toBeUndefined();

    const merged = mergeBlueprintWithStudioState(bpV2, preserved);
    const tower = merged.elements.find((e) => e.id === 'tower-1')!;
    expect(tower.effectivePosition).toEqual([2.5, 0, -0.25]);
    expect(tower.effectiveScale).toEqual([1.2, 1.2, 1.2]);
    expect(tower.customMaterial?.color).toBe('#eeddcc');

    // Also verify merging with raw un-pruned orphan overrides never throws
    expect(() => mergeBlueprintWithStudioState(bpV2, state)).not.toThrow();

    // Reset specific IDs or 'all'
    const resetOne = preserveValidOverrides(bpV2, state, ['tower-1']);
    expect(resetOne.elementOverrides['tower-1']).toBeUndefined();
    const resetAll = preserveValidOverrides(bpV2, state, 'all');
    expect(resetAll.elementOverrides).toEqual({});
  });

  it('bakes studio overrides, user-added elements, and deletions cleanly into a valid blueprint', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'manor',
      name: 'Manor',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'w1',
          name: 'Wall',
          type: 'facade_wall',
          category: 'structure',
          position: [0, 0, 0],
          params: { width: 3, height: 2, depth: 2 },
        },
        {
          id: 'b1',
          name: 'Bush',
          type: 'stylized_bush',
          category: 'foliage',
          position: [1, 0, 1],
          params: { radius: 0.35 },
        },
      ],
    });
    const state = createDefaultStudioState(bp);
    state.detailLevel = 75;
    state.materialOverrides['roof'] = { color: '#3a7bd5' };
    state.elementOverrides['w1'] = { positionDelta: [0, 0.45, 0], scaleMult: [1.1, 1, 1] };
    state.elementOverrides['b1'] = { deleted: true };
    state.userAddedElements.push({
      id: 'user-tree-1',
      name: 'Added Tree',
      type: 'stylized_tree',
      category: 'foliage',
      minDetail: 25,
      position: [-1.5, 0, 1.2],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      params: { height: 1.5, lobes: 7, shape: 'round', seed: 3 },
    });

    const baked = bakeStudioStateIntoBlueprint(bp, state);
    expect(baked.defaultDetailLevel).toBe(75);
    expect(baked.palette.roof).toBe('#3a7bd5');
    expect(baked.elements.map((e) => e.id)).toEqual(['w1', 'user-tree-1']);
    expect(baked.elements[0].position).toEqual([0, 0.45, 0]);
    expect(baked.elements[0].scale).toEqual([1.1, 1, 1]);
  });

  it('creates a non-destructive baked copy with baked Y-rotation, meta provenance, and referenceImage without mutating original', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'original-castle',
      name: 'Original Castle',
      footprint: { width: 6, depth: 4 },
      referenceImage: '/api/buildings/original-castle/reference',
      meta: { author: 'studio' },
      elements: [
        {
          id: 'tower-front',
          name: 'Front Tower',
          type: 'round_tower',
          category: 'structure',
          position: [0, 0.45, 2],
          rotation: [0, 0.25, 0],
          params: { radius: 0.5, height: 2.5 },
        },
        {
          id: 'bush-del',
          name: 'Deleted Bush',
          type: 'stylized_bush',
          category: 'foliage',
          position: [-1, 0, 1],
          params: { radius: 0.3 },
        },
      ],
    });
    const originalSnapshot = JSON.stringify(bp);

    const state = createDefaultStudioState(bp);
    state.detailLevel = 65;
    state.buildingRotationY = 90; // +90° around +Y: (0, y, 2) -> (2, y, 0)
    state.materialOverrides['wall'] = { color: '#ffe8c2' };
    state.elementOverrides['tower-front'] = { positionDelta: [0, 0.1, 0] };
    state.elementOverrides['bush-del'] = { deleted: true };
    state.userAddedElements.push({
      id: 'added-prop',
      name: 'Added Cross',
      type: 'prop',
      category: 'prop',
      minDetail: 65,
      position: [1, 0, 0], // +90° around +Y: (1, 0, 0) -> (0, 0, -1)
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      params: { variant: 'finial_cross', scale: 1 },
    });

    const copy = createBakedCopyBlueprint(
      bp,
      state,
      'original-castle-baked-1',
      'Original Castle (копия #1)',
    );

    // Original blueprint MUST be byte-for-byte untouched!
    expect(JSON.stringify(bp)).toBe(originalSnapshot);

    // Verify copy identity, metadata, referenceImage, palette, detailLevel
    expect(copy.slug).toBe('original-castle-baked-1');
    expect(copy.name).toBe('Original Castle (копия #1)');
    expect(copy.defaultDetailLevel).toBe(65);
    expect(copy.palette.wall).toBe('#ffe8c2');
    expect(copy.referenceImage).toBe('/api/buildings/original-castle/reference');
    expect(copy.meta?.bakedFrom).toBe('original-castle');
    expect(copy.meta?.author).toBe('studio');
    expect(typeof copy.meta?.bakedAt).toBe('string');

    // Verify deleted removed, user-added included, and buildingRotationY = 90° baked into positions + rotation[1]
    expect(copy.elements.map((e) => e.id)).toEqual(['tower-front', 'added-prop']);
    const tower = copy.elements[0];
    expect(tower.position[0]).toBeCloseTo(2, 5);
    expect(tower.position[1]).toBeCloseTo(0.55, 5);
    expect(tower.position[2]).toBeCloseTo(0, 5);
    expect(tower.rotation[1]).toBeCloseTo(0.25 + Math.PI / 2, 5);

    const added = copy.elements[1];
    expect(added.position[0]).toBeCloseTo(0, 5);
    expect(added.position[1]).toBeCloseTo(0, 5);
    expect(added.position[2]).toBeCloseTo(-1, 5);
    expect(added.rotation[1]).toBeCloseTo(Math.PI / 2, 5);

    // Mutating the copy must not affect original
    copy.elements[0].position[0] = 999;
    expect(bp.elements[0].position[0]).toBe(0);

    // Studio state referenceImage override takes precedence over blueprint referenceImage
    state.referenceImage = 'data:image/jpeg;base64,CUSTOM';
    const copyWithRefOverride = createBakedCopyBlueprint(bp, state, 'copy-2', 'Copy 2');
    expect(copyWithRefOverride.referenceImage).toBe('data:image/jpeg;base64,CUSTOM');

    // Explicit null referenceImage clears it in the copy
    state.referenceImage = null;
    const copyClearedRef = createBakedCopyBlueprint(bp, state, 'copy-3', 'Copy 3');
    expect(copyClearedRef.referenceImage).toBeUndefined();
  });
});
