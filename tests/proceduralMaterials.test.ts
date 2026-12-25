import { describe, expect, it } from 'vitest';
import {
  BuildingBlueprintSchema,
  CustomMaterialOverrideSchema,
  PROCEDURAL_SURFACE_TYPES,
  StudioStateSchema,
  StylizedTreeParamsSchema,
} from '../src/types/blueprint';
import { mergeGroupChainMaterials } from '../src/engine/groupTransform';
import {
  createBakedCopyBlueprint,
  mergeBlueprintWithStudioState,
} from '../src/engine/stateMerge';

describe('Procedural 3D Surface Schema & Inheritance (Task 1)', () => {
  it('exports all 6 procedural surface types and keeps optional CustomMaterialOverride fields undefined by default (Review Focus #1)', () => {
    expect(PROCEDURAL_SURFACE_TYPES).toEqual([
      'none',
      'wood_grain',
      'stone_moss',
      'plaster_stucco',
      'bark',
      'shingle_grain',
    ]);

    const empty = CustomMaterialOverrideSchema.parse({});
    expect(empty.proceduralSurface).toBeUndefined();
    expect(empty.surfaceScale).toBeUndefined();
    expect(empty.surfaceStrength).toBeUndefined();
    expect(empty.edgeWear).toBeUndefined();
    expect(empty.topCover).toBeUndefined();
    expect(empty.topCoverColor).toBeUndefined();
    expect(empty.heightGradient).toBeUndefined();
  });

  it('validates procedural surface override parameters and rejects out-of-range values', () => {
    const valid = CustomMaterialOverrideSchema.parse({
      proceduralSurface: 'stone_moss',
      surfaceScale: 1.8,
      surfaceStrength: 0.75,
      edgeWear: 0.45,
      topCover: 0.6,
      topCoverColor: '#5e9c38',
      heightGradient: 0.35,
    });
    expect(valid.proceduralSurface).toBe('stone_moss');
    expect(valid.surfaceScale).toBe(1.8);
    expect(valid.surfaceStrength).toBe(0.75);
    expect(valid.edgeWear).toBe(0.45);
    expect(valid.topCover).toBe(0.6);
    expect(valid.topCoverColor).toBe('#5e9c38');
    expect(valid.heightGradient).toBe(0.35);

    expect(() =>
      CustomMaterialOverrideSchema.parse({ surfaceScale: 0.05 }),
    ).toThrow();
    expect(() =>
      CustomMaterialOverrideSchema.parse({ edgeWear: 1.5 }),
    ).toThrow();
    expect(() =>
      CustomMaterialOverrideSchema.parse({ topCover: -0.1 }),
    ).toThrow();
  });

  it('accepts branching shape and branch/root params on StylizedTreeParamsSchema', () => {
    const parsed = StylizedTreeParamsSchema.parse({
      shape: 'branching',
      height: 2.4,
      branchCount: 5,
      branchSpread: 0.75,
      rootCount: 4,
    });
    expect(parsed.shape).toBe('branching');
    expect(parsed.branchCount).toBe(5);
    expect(parsed.branchSpread).toBe(0.75);
    expect(parsed.rootCount).toBe(4);
  });

  it('inherits procedural surface fields cleanly through Category -> Subgroup -> Element and persists slot defaults on bake (Review Focus #5)', () => {
    const merged = mergeGroupChainMaterials(
      [
        {
          customMaterial: {
            proceduralSurface: 'stone_moss',
            surfaceStrength: 0.7,
            edgeWear: 0.4,
            topCover: 0.5,
            topCoverColor: '#5e9c38',
          },
        },
        {
          customMaterial: {
            topCover: 0.85,
            topCoverColor: '#f2f7ff',
          },
        },
      ],
      { edgeWear: 0.2 },
    );

    expect(merged).toEqual({
      proceduralSurface: 'stone_moss',
      surfaceStrength: 0.7,
      edgeWear: 0.2,
      topCover: 0.85,
      topCoverColor: '#f2f7ff',
    });

    const bp = BuildingBlueprintSchema.parse({
      slug: 'proc-inherit-test',
      name: 'Proc Inherit Test',
      footprint: { width: 4, depth: 4 },
      elements: [
        { id: 'w1', name: 'Wall', type: 'facade_wall', materialSlot: 'wall', groupId: 'main' },
      ],
    });
    const st = StudioStateSchema.parse({
      materialOverrides: {
        wall: {
          proceduralSurface: 'plaster_stucco',
          surfaceStrength: 0.65,
          edgeWear: 0.35,
          heightGradient: 0.4,
        },
      },
    });

    const scene = mergeBlueprintWithStudioState(bp, st);
    expect(scene.materialOverrides.wall?.proceduralSurface).toBe('plaster_stucco');
    expect(scene.materialOverrides.wall?.edgeWear).toBe(0.35);

    const baked = createBakedCopyBlueprint(bp, st, 'proc-inherit-copy', 'Copy');
    expect(baked.defaultMaterialOverrides?.wall?.proceduralSurface).toBe('plaster_stucco');
    expect(baked.defaultMaterialOverrides?.wall?.heightGradient).toBe(0.4);
  });
});
