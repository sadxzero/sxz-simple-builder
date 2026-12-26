import { describe, expect, it } from 'vitest';
import {
  BuildingBlueprintSchema,
  StudioStateSchema,
  WaterSurfaceParamsSchema,
  GENERATOR_TYPES,
} from '../src/types/blueprint';
import {
  composeAncestorChainIntoGroupTransform,
  composeGroupElementTransform,
  computeGroupCentroid,
  mergeCustomMaterialOverrides,
  resolveEffectiveGroups,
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

  it('auto-derives category groups from blueprint groupId, supports nested custom subgroups, and bakes nested transforms/materials accurately', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'palace-wings',
      name: 'Palace Wings',
      footprint: { width: 8, depth: 4 },
      elements: [
        { id: 'wl-1', name: 'Left Wall', type: 'facade_wall', groupId: 'wing_l', position: [-2, 0, 0], materialSlot: 'wall' },
        { id: 'wl-2', name: 'Left Win 1', type: 'prop', groupId: 'wing_l', position: [-2, 1, 0], materialSlot: 'trim' },
        { id: 'wl-3', name: 'Left Win 2', type: 'prop', groupId: 'wing_l', position: [-1, 1, 0], materialSlot: 'trim' },
        { id: 'wr-1', name: 'Right Wall', type: 'facade_wall', groupId: 'wing_r', position: [2, 0, 0], materialSlot: 'wall' },
      ],
    });

    const st = StudioStateSchema.parse({
      groups: {
        'cat:grp:wing_l': {
          id: 'cat:grp:wing_l',
          name: 'Левое крыло',
          source: 'category',
          categoryKey: 'grp:wing_l',
          memberIds: [],
          pivot: [-1.5, 0.5, 0],
          positionDelta: [1, 0, 0],
          customMaterial: { color: '#4488cc', roughness: 0.5 },
        },
        'sub-1': {
          id: 'sub-1',
          name: 'Окна крыла',
          source: 'user',
          parentGroupId: 'cat:grp:wing_l',
          memberIds: ['wl-2', 'wl-3'],
          pivot: [-1.5, 1, 0],
          positionDelta: [0, 0.5, 0],
          customMaterial: { roughness: 0.25 },
        },
      },
      elementOverrides: {
        'wl-2': {
          positionDelta: [0, 0, 0.25],
          customMaterial: { metalness: 0.4 },
        },
      },
    });

    const merged = mergeBlueprintWithStudioState(bp, st);
    // Auto-derived wing_r + edited wing_l + nested sub-1 all exist in merged.groups
    expect(merged.groups['cat:grp:wing_l']?.name).toBe('Левое крыло');
    expect(merged.groups['cat:grp:wing_l']?.memberIds).toEqual(['wl-1']);
    expect(merged.groups['cat:grp:wing_r']?.name).toBe('wing_r');
    expect(merged.groups['cat:grp:wing_r']?.memberIds).toEqual(['wr-1']);
    expect(merged.groups['sub-1']?.parentGroupId).toBe('cat:grp:wing_l');

    // Material inheritance: element > subgroup > category group
    const wl1 = merged.elements.find((e) => e.id === 'wl-1')!;
    const wl2 = merged.elements.find((e) => e.id === 'wl-2')!;
    const wl3 = merged.elements.find((e) => e.id === 'wl-3')!;
    expect(wl1.customMaterial).toEqual({ color: '#4488cc', roughness: 0.5 });
    expect(wl3.customMaterial).toEqual({ color: '#4488cc', roughness: 0.25 });
    expect(wl2.customMaterial).toEqual({ color: '#4488cc', roughness: 0.25, metalness: 0.4 });

    // Bake composes category delta (+1,0,0) + subgroup delta (0,+0.5,0) + element delta (0,0,+0.25)
    const baked = bakeStudioStateIntoBlueprint(bp, st);
    const bakedWl2 = baked.elements.find((e) => e.id === 'wl-2')!;
    expect(bakedWl2.position[0]).toBeCloseTo(-1, 4);
    expect(bakedWl2.position[1]).toBeCloseTo(1.5, 4);
    expect(bakedWl2.position[2]).toBeCloseTo(0.25, 4);
    expect(bakedWl2.colorOverride).toBe('#4488cc');
  });

  it('allows auto-category groups to carry parentGroupId under a user super-group and preserves exact world matrices when folding ancestors', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'super-group-cats',
      name: 'Super Group Cats',
      footprint: { width: 8, depth: 4 },
      elements: [
        { id: 'wl-1', name: 'Left Wall', type: 'facade_wall', groupId: 'wing_l', position: [-2, 0, 0] },
        { id: 'wr-1', name: 'Right Wall', type: 'facade_wall', groupId: 'wing_r', position: [2, 0, 0] },
      ],
    });
    const st = StudioStateSchema.parse({
      groups: {
        'super-1': {
          id: 'super-1',
          name: 'Крылья',
          source: 'user',
          memberIds: [],
          pivot: [0, 0, 0],
          positionDelta: [1, 2, 0],
        },
        'cat:grp:wing_l': {
          id: 'cat:grp:wing_l',
          name: 'wing_l',
          source: 'category',
          categoryKey: 'grp:wing_l',
          parentGroupId: 'super-1',
          memberIds: [],
          pivot: [-2, 0, 0],
        },
        'cat:grp:wing_r': {
          id: 'cat:grp:wing_r',
          name: 'wing_r',
          source: 'category',
          categoryKey: 'grp:wing_r',
          parentGroupId: 'super-1',
          memberIds: [],
          pivot: [2, 0, 0],
        },
      },
    });

    const eff = resolveEffectiveGroups(bp, st);
    // Super-group survives even though memberIds is [] because category groups point to it
    expect(eff.groups['super-1']).toBeDefined();
    expect(eff.groups['cat:grp:wing_l']?.parentGroupId).toBe('super-1');
    expect(eff.groups['cat:grp:wing_r']?.parentGroupId).toBe('super-1');
    expect(eff.rootGroupIds).toEqual(['super-1']);
    expect(eff.childGroupIds.get('super-1')).toEqual(['cat:grp:wing_l', 'cat:grp:wing_r']);

    // preserveValidOverrides keeps the super-group and category parentGroupId intact
    const preserved = preserveValidOverrides(bp, st);
    expect(preserved.groups['super-1']).toBeDefined();
    expect(preserved.groups['cat:grp:wing_l']?.parentGroupId).toBe('super-1');

    // composeAncestorChainIntoGroupTransform matches parent*child exactly
    const child = { pivot: [2, 0, 0] as [number, number, number], positionDelta: [0, 1, 0] as [number, number, number], rotationDelta: [0, 0.3, 0] as [number, number, number], scaleMult: [1.2, 1, 1] as [number, number, number] };
    const parent = { pivot: [0, 0, 0] as [number, number, number], positionDelta: [1, 2, -1] as [number, number, number], rotationDelta: [0, Math.PI / 4, 0] as [number, number, number], scaleMult: [1.5, 1.5, 1.5] as [number, number, number] };
    const folded = composeAncestorChainIntoGroupTransform(child, [parent]);
    const viaChain = composeGroupElementTransform(
      composeGroupElementTransform(
        { position: [3, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        child,
      ),
      parent,
    );
    const viaFolded = composeGroupElementTransform(
      { position: [3, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      { pivot: child.pivot, ...folded },
    );
    expect(viaFolded.position[0]).toBeCloseTo(viaChain.position[0], 4);
    expect(viaFolded.position[1]).toBeCloseTo(viaChain.position[1], 4);
    expect(viaFolded.position[2]).toBeCloseTo(viaChain.position[2], 4);
    expect(viaFolded.rotation[1]).toBeCloseTo(viaChain.rotation[1], 4);
    expect(viaFolded.scale[0]).toBeCloseTo(viaChain.scale[0], 4);
  });
});
