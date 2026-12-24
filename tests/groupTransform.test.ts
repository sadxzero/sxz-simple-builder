import { describe, expect, it } from 'vitest';
import {
  BuildingBlueprintSchema,
  StudioStateSchema,
  WaterSurfaceParamsSchema,
  GENERATOR_TYPES,
} from '../src/types/blueprint';
import {
  computeGroupCentroid,
  composeGroupElementTransform,
  mergeCustomMaterialOverrides,
} from '../src/engine/groupTransform';
import {
  bakeStudioStateIntoBlueprint,
  createBakedCopyBlueprint,
  mergeBlueprintWithStudioState,
  preserveValidOverrides,
} from '../src/engine/stateMerge';

describe('groupTransform & schema extensions (Task 1)', () => {
  it('registers water_surface generator and parses default WaterSurfaceParams', () => {
    expect(GENERATOR_TYPES).toContain('water_surface');
    const params = WaterSurfaceParamsSchema.parse({});
    expect(params.shape).toBe('pond');
    expect(params.shallowColor).toBe('#72f2ff');
    expect(params.deepColor).toBe('#1aa7ec');
    expect(params.foamColor).toBe('#f4feff');
    expect(params.opacity).toBeCloseTo(0.88, 4);
  });

  it('computes group centroid accurately and returns origin for empty list', () => {
    expect(computeGroupCentroid([])).toEqual([0, 0, 0]);
    expect(
      computeGroupCentroid([
        [0, 0, 0],
        [2, 4, 6],
      ]),
    ).toEqual([1, 2, 3]);
  });

  it('composes group pivot rotation around Y so member orbits around centroid', () => {
    const res = composeGroupElementTransform(
      { position: [2, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      {
        pivot: [1, 0, 0],
        rotationDelta: [0, Math.PI / 2, 0],
      },
    );
    expect(res.position[0]).toBeCloseTo(1, 5);
    expect(res.position[1]).toBeCloseTo(0, 5);
    expect(res.position[2]).toBeCloseTo(-1, 5);
    expect(res.rotation[1]).toBeCloseTo(Math.PI / 2, 5);
    expect(res.scale[0]).toBeCloseTo(1, 5);
  });

  it('composes group pivot scaling and translation cleanly', () => {
    const res = composeGroupElementTransform(
      { position: [2, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      {
        pivot: [1, 0, 0],
        positionDelta: [0.5, 1, -0.5],
        scaleMult: [2, 2, 2],
      },
    );
    expect(res.position[0]).toBeCloseTo(3.5, 5);
    expect(res.position[1]).toBeCloseTo(1, 5);
    expect(res.position[2]).toBeCloseTo(-0.5, 5);
    expect(res.scale[0]).toBeCloseTo(2, 5);
    expect(res.scale[1]).toBeCloseTo(2, 5);
    expect(res.scale[2]).toBeCloseTo(2, 5);
  });

  it('merges group and element material overrides with element winning per property', () => {
    const merged = mergeCustomMaterialOverrides(
      { color: '#ff0000', roughness: 0.4, metalness: 0.2 },
      { roughness: 0.9 },
    );
    expect(merged).toEqual({
      color: '#ff0000',
      roughness: 0.9,
      metalness: 0.2,
    });
    expect(mergeCustomMaterialOverrides(undefined, undefined)).toBeUndefined();
  });

  it('propagates group hidden, group material (under element override), and materialLabels in merge & bake', () => {
    const blueprint = BuildingBlueprintSchema.parse({
      slug: 'group-test-house',
      name: 'Group Test House',
      footprint: { width: 4, depth: 4 },
      defaultMaterialLabels: { stone: 'Базальт' },
      elements: [
        {
          id: 'a',
          name: 'Block A',
          type: 'facade_wall',
          position: [2, 0, 0],
          materialSlot: 'wall',
        },
        {
          id: 'b',
          name: 'Block B',
          type: 'facade_wall',
          position: [0, 0, 0],
          materialSlot: 'wall',
        },
      ],
    });

    const studioState = StudioStateSchema.parse({
      materialLabels: { wall: 'Штукатурка' },
      groups: {
        g1: {
          id: 'g1',
          name: 'Крыло',
          memberIds: ['a', 'b'],
          pivot: [1, 0, 0],
          positionDelta: [0, 1, 0],
          rotationDelta: [0, Math.PI / 2, 0],
          hidden: true,
          customMaterial: { color: '#3366ff', roughness: 0.35 },
        },
      },
      elementOverrides: {
        a: {
          customMaterial: { roughness: 0.85 },
        },
      },
    });

    const merged = mergeBlueprintWithStudioState(blueprint, studioState);
    const elA = merged.elements.find((e) => e.id === 'a')!;
    const elB = merged.elements.find((e) => e.id === 'b')!;

    expect(elA.userGroupId).toBe('g1');
    expect(elA.isHidden).toBe(true);
    expect(elB.isHidden).toBe(true);
    expect(elA.customMaterial?.color).toBe('#3366ff');
    expect(elA.customMaterial?.roughness).toBe(0.85);
    expect(elB.customMaterial?.color).toBe('#3366ff');
    expect(elB.customMaterial?.roughness).toBe(0.35);
    expect(merged.materialLabels).toEqual({
      stone: 'Базальт',
      wall: 'Штукатурка',
    });

    const baked = bakeStudioStateIntoBlueprint(blueprint, studioState);
    const bakedA = baked.elements.find((e) => e.id === 'a')!;
    expect(bakedA.position[0]).toBeCloseTo(1, 4);
    expect(bakedA.position[1]).toBeCloseTo(1, 4);
    expect(bakedA.position[2]).toBeCloseTo(-1, 4);
    expect(bakedA.colorOverride).toBe('#3366ff');
    expect(baked.defaultMaterialLabels).toEqual({
      stone: 'Базальт',
      wall: 'Штукатурка',
    });

    const copy = createBakedCopyBlueprint(blueprint, studioState, 'group-test-copy', 'Copy');
    expect(copy.defaultMaterialLabels).toEqual({
      stone: 'Базальт',
      wall: 'Штукатурка',
    });
    // Source blueprint unmutated
    expect(blueprint.elements[0].position).toEqual([2, 0, 0]);
    expect(blueprint.defaultMaterialLabels).toEqual({ stone: 'Базальт' });
  });

  it('prunes missing memberIds and removes empty groups in preserveValidOverrides while keeping materialLabels', () => {
    const nextBp = BuildingBlueprintSchema.parse({
      slug: 'prune-test',
      name: 'Prune Test',
      footprint: { width: 4, depth: 4 },
      elements: [{ id: 'a', name: 'A', type: 'facade_wall' }],
    });

    const prevState = StudioStateSchema.parse({
      materialLabels: { roof: 'Черепица' },
      groups: {
        g1: { id: 'g1', name: 'Partial', memberIds: ['a', 'gone'] },
        g2: { id: 'g2', name: 'Empty', memberIds: ['gone-1', 'gone-2'] },
      },
    });

    const preserved = preserveValidOverrides(nextBp, prevState);
    expect(preserved.materialLabels).toEqual({ roof: 'Черепица' });
    expect(preserved.groups.g1.memberIds).toEqual(['a']);
    expect(preserved.groups.g2).toBeUndefined();
  });
});
