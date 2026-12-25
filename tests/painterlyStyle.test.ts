import { describe, expect, it } from 'vitest';
import {
  BuildingBlueprintSchema,
  CustomMaterialOverrideSchema,
  DEFAULT_LIGHTING,
  LightingConfigSchema,
  StudioStateSchema,
  StylizedTreeParamsSchema,
  createDefaultStudioState,
} from '../src/types/blueprint';
import {
  createBakedCopyBlueprint,
  mergeBlueprintWithStudioState,
} from '../src/engine/stateMerge';
import { countManualEdits } from '../src/store/studioStore';

describe('Painterly Gouache & Impasto Schema Defaults & Bake (Task 1)', () => {
  it('defaults all new lighting and material painterly fields to exact no-ops (Review Focus #1)', () => {
    expect(DEFAULT_LIGHTING.painterlyLighting).toBe(0);
    expect(DEFAULT_LIGHTING.painterlyBands).toBe(0);
    expect(DEFAULT_LIGHTING.painterlyShadowColor).toBe('#3d6fa8');
    expect(DEFAULT_LIGHTING.kuwaharaStrength).toBe(0);
    expect(DEFAULT_LIGHTING.kuwaharaRadius).toBe(3);
    expect(DEFAULT_LIGHTING.foliageTranslucency).toBe(0);

    const emptyMat = CustomMaterialOverrideSchema.parse({});
    expect(emptyMat.brushNormalStrength).toBeUndefined();
    expect(emptyMat.brushNormalScale).toBeUndefined();
    expect(emptyMat.brushFacets).toBeUndefined();
    expect(emptyMat.translucency).toBeUndefined();
  });

  it('validates painted normal, translucency, gouache lighting, and hangingVines params and rejects out-of-range values', () => {
    const mat = CustomMaterialOverrideSchema.parse({
      brushNormalStrength: 0.72,
      brushNormalScale: 2.5,
      brushFacets: 0.6,
      translucency: 0.8,
    });
    expect(mat.brushNormalStrength).toBe(0.72);
    expect(mat.brushNormalScale).toBe(2.5);
    expect(mat.brushFacets).toBe(0.6);
    expect(mat.translucency).toBe(0.8);

    expect(() => CustomMaterialOverrideSchema.parse({ brushNormalStrength: 1.5 })).toThrow();
    expect(() => CustomMaterialOverrideSchema.parse({ brushNormalScale: 0.1 })).toThrow();
    expect(() => LightingConfigSchema.parse({ kuwaharaRadius: 1 })).toThrow();
    expect(() => LightingConfigSchema.parse({ kuwaharaRadius: 9 })).toThrow();

    const tree = StylizedTreeParamsSchema.parse({
      shape: 'branching',
      hangingVines: true,
    });
    expect(tree.hangingVines).toBe(true);
  });

  it('preserves impasto painted normals and painterly lighting cleanly through createBakedCopyBlueprint (Review Focus #5)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'gouache-bake',
      name: 'Gouache Bake',
      footprint: { width: 4, depth: 4 },
      elements: [
        { id: 't1', name: 'White Tower', type: 'round_tower', materialSlot: 'wall', groupId: 'tower' },
      ],
    });
    const st = StudioStateSchema.parse({
      lighting: {
        painterlyLighting: 0.85,
        painterlyBands: 0.6,
        painterlyShadowColor: '#3d6fa8',
        kuwaharaStrength: 0.45,
        kuwaharaRadius: 4,
        foliageTranslucency: 0.7,
      },
      elementOverrides: {
        t1: {
          customMaterial: {
            brushNormalStrength: 0.7,
            brushNormalScale: 2.2,
            brushFacets: 0.55,
          },
        },
      },
    });

    const baked = createBakedCopyBlueprint(bp, st, 'gouache-bake-copy', 'Gouache Copy');
    const fresh = createDefaultStudioState(baked);
    expect(countManualEdits(baked, fresh)).toBe(0);

    const merged = mergeBlueprintWithStudioState(baked, fresh);
    expect(merged.lighting.painterlyLighting).toBe(0.85);
    expect(merged.lighting.painterlyBands).toBe(0.6);
    expect(merged.lighting.kuwaharaStrength).toBe(0.45);
    expect(merged.lighting.kuwaharaRadius).toBe(4);
    expect(merged.lighting.foliageTranslucency).toBe(0.7);
    expect(merged.elements[0].customMaterial?.brushNormalStrength).toBe(0.7);
    expect(merged.elements[0].customMaterial?.brushFacets).toBe(0.55);
  });
});
