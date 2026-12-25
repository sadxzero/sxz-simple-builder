import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  BuildingBlueprintSchema,
  CustomMaterialOverrideSchema,
  DEFAULT_PALETTE,
  PROCEDURAL_SURFACE_TYPES,
  StudioStateSchema,
  StylizedTreeParamsSchema,
  createDefaultStudioState,
} from '../src/types/blueprint';
import { mergeGroupChainMaterials } from '../src/engine/groupTransform';
import {
  createBakedCopyBlueprint,
  mergeBlueprintWithStudioState,
} from '../src/engine/stateMerge';
import {
  PROCEDURAL_SURFACE_INDEX,
  StylizedMaterialLibrary,
  type StylizedUniforms,
} from '../src/engine/StylizedMaterials';
import { computeBakedVertexColorOverrideSig } from '../src/engine/SceneManager';
import { computeProceduralOverrideAction } from '../src/ui/MaterialsTab';
import { countManualEdits } from '../src/store/studioStore';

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


describe('3D Triplanar Procedural Surface Shader & Uniforms (Task 2)', () => {
  it('defaults all procedural surface uniforms to exact no-ops on fresh materials (Review Focus #1)', () => {
    expect(PROCEDURAL_SURFACE_INDEX).toEqual({
      none: 0,
      wood_grain: 1,
      stone_moss: 2,
      plaster_stucco: 3,
      bark: 4,
      shingle_grain: 5,
    });

    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const mat = lib.getMaterial('stone');
    const u = mat.userData.stylizedUniforms as StylizedUniforms;
    expect(u.uProcSurfaceKind.value).toBe(0);
    expect(u.uProcSurfaceStrength.value).toBe(0);
    expect(u.uEdgeWear.value).toBe(0);
    expect(u.uTopCover.value).toBe(0);
    expect(u.uHeightGradStrength.value).toBe(0);
    expect(u.uBuildingHeight.value).toBeGreaterThanOrEqual(0.5);
    lib.dispose();
  });

  it('syncs slot and element procedural overrides in place with inheritance and clean reset to no-ops', () => {
    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const slotMat = lib.getMaterial('wood');
    const elMat = lib.getMaterial('wood', { elementKey: 'beam-1' });

    lib.syncAllOverrides(
      DEFAULT_PALETTE,
      {
        wood: {
          proceduralSurface: 'wood_grain',
          surfaceScale: 2.2,
          surfaceStrength: 0.8,
          edgeWear: 0.5,
          topCover: 0.4,
          topCoverColor: '#55aa33',
          heightGradient: 0.6,
        },
      },
      {
        'beam-1': {
          topCover: 0.9,
          topCoverColor: '#ffffff',
        },
      },
    );

    const su = slotMat.userData.stylizedUniforms as StylizedUniforms;
    expect(su.uProcSurfaceKind.value).toBe(PROCEDURAL_SURFACE_INDEX.wood_grain);
    expect(su.uProcSurfaceScale.value).toBeCloseTo(2.2, 4);
    expect(su.uProcSurfaceStrength.value).toBeCloseTo(0.8, 4);
    expect(su.uEdgeWear.value).toBeCloseTo(0.5, 4);
    expect(su.uTopCover.value).toBeCloseTo(0.4, 4);
    expect(su.uTopCoverColor.value.getHexString()).toBe('55aa33');
    expect(su.uHeightGradStrength.value).toBeCloseTo(0.6, 4);

    const eu = elMat.userData.stylizedUniforms as StylizedUniforms;
    expect(eu.uProcSurfaceKind.value).toBe(PROCEDURAL_SURFACE_INDEX.wood_grain);
    expect(eu.uEdgeWear.value).toBeCloseTo(0.5, 4);
    expect(eu.uTopCover.value).toBeCloseTo(0.9, 4);
    expect(eu.uTopCoverColor.value.getHexString()).toBe('ffffff');

    // Clearing overrides returns uniforms to exact no-ops
    lib.syncAllOverrides(DEFAULT_PALETTE, {}, {});
    expect(su.uProcSurfaceKind.value).toBe(0);
    expect(su.uProcSurfaceStrength.value).toBe(0);
    expect(su.uEdgeWear.value).toBe(0);
    expect(su.uTopCover.value).toBe(0);
    expect(su.uHeightGradStrength.value).toBe(0);
    lib.dispose();
  });

  it('updates shared uBuildingHeight via setBuildingHeight and clamps values < 0.5 safely', () => {
    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const matA = lib.getMaterial('wall');
    const matB = lib.getMaterial('stone');

    lib.setBuildingHeight(8.5);
    expect((matA.userData.stylizedUniforms as StylizedUniforms).uBuildingHeight.value).toBeCloseTo(8.5, 4);
    expect((matB.userData.stylizedUniforms as StylizedUniforms).uBuildingHeight.value).toBeCloseTo(8.5, 4);

    lib.setBuildingHeight(0.05);
    expect((matA.userData.stylizedUniforms as StylizedUniforms).uBuildingHeight.value).toBe(0.5);

    lib.setBuildingHeight(Number.NaN);
    expect((matA.userData.stylizedUniforms as StylizedUniforms).uBuildingHeight.value).toBeGreaterThanOrEqual(0.5);
    lib.dispose();
  });

  it('injects rotation-invariant hpPos/hpNrm, clamped fwidth edge wear, top cover, height gradient, and bump perturbation into fragment GLSL (Review Focus #2)', () => {
    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const mat = lib.getMaterial('stone');
    const mockShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: `#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>`,
      fragmentShader: `#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>`,
    };

    mat.onBeforeCompile(mockShader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);

    expect(mat.customProgramCacheKey()).toBe('stylized_hand_paint_pbr_v5');
    expect(mockShader.uniforms.uProcSurfaceKind).toBeDefined();
    expect(mockShader.uniforms.uEdgeWear).toBeDefined();
    expect(mockShader.uniforms.uTopCover).toBeDefined();
    expect(mockShader.uniforms.uTopCoverColor).toBeDefined();
    expect(mockShader.uniforms.uHeightGradStrength).toBeDefined();
    expect(mockShader.uniforms.uBuildingHeight).toBeDefined();

    // Rotation invariance & NaN-safe fwidth denominator
    expect(mockShader.fragmentShader).toContain('uBuildingRotCS');
    expect(mockShader.fragmentShader).toContain('hpEvalSurface');
    expect(mockShader.fragmentShader).toContain('max( length( fwidth( vWorldPos ) ), 1e-4 )');
    expect(mockShader.fragmentShader).toContain('dFdx( hpSurfHeight )');
    expect(mockShader.fragmentShader).toContain('uTopCoverColor');
    expect(mockShader.fragmentShader).toContain('uHeightGradStrength');
    lib.dispose();
  });
});


describe('Review Fix Regressions (Critical #2 & Important #1, #2, #3)', () => {
  it('persists Category Group, Custom Subgroup, and Element procedural surface overrides through createBakedCopyBlueprint (Critical #2)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'bake-proc-groups',
      name: 'Bake Proc Groups',
      footprint: { width: 4, depth: 4 },
      elements: [
        { id: 'r1', name: 'Rock 1', type: 'layered_rock', materialSlot: 'stone', groupId: 'rocks', position: [-1, 0, 0] },
        { id: 'r2', name: 'Rock 2', type: 'layered_rock', materialSlot: 'stone', groupId: 'rocks', position: [1, 0, 0] },
        { id: 'w1', name: 'Wall 1', type: 'facade_wall', materialSlot: 'wall', groupId: 'main', position: [0, 0, 0] },
      ],
    });

    const st = StudioStateSchema.parse({
      groups: {
        'cat:grp:rocks': {
          id: 'cat:grp:rocks',
          name: 'rocks',
          source: 'category',
          categoryKey: 'rocks',
          memberIds: ['r1', 'r2'],
          pivot: [0, 0, 0],
          customMaterial: {
            proceduralSurface: 'stone_moss',
            surfaceScale: 1.7,
            surfaceStrength: 0.8,
            topCover: 0.6,
            topCoverColor: '#5e9c38',
          },
        },
        'sub-snow': {
          id: 'sub-snow',
          name: 'Подгруппа 1',
          source: 'user',
          parentGroupId: 'cat:grp:rocks',
          memberIds: ['r2'],
          pivot: [1, 0, 0],
          customMaterial: {
            topCoverColor: '#f2f7ff',
            edgeWear: 0.55,
          },
        },
      },
      elementOverrides: {
        w1: {
          customMaterial: {
            proceduralSurface: 'plaster_stucco',
            heightGradient: 0.45,
          },
        },
      },
    });

    const baked = createBakedCopyBlueprint(bp, st, 'bake-proc-copy', 'Baked Copy');
    const freshState = createDefaultStudioState(baked);
    expect(countManualEdits(baked, freshState)).toBe(0);

    const reloaded = mergeBlueprintWithStudioState(baked, freshState);
    const r1 = reloaded.elements.find((e) => e.id === 'r1')!;
    const r2 = reloaded.elements.find((e) => e.id === 'r2')!;
    const w1 = reloaded.elements.find((e) => e.id === 'w1')!;

    expect(r1.customMaterial?.proceduralSurface).toBe('stone_moss');
    expect(r1.customMaterial?.topCover).toBe(0.6);
    expect(r1.customMaterial?.topCoverColor).toBe('#5e9c38');

    expect(r2.customMaterial?.proceduralSurface).toBe('stone_moss');
    expect(r2.customMaterial?.topCoverColor).toBe('#f2f7ff');
    expect(r2.customMaterial?.edgeWear).toBe(0.55);

    expect(w1.customMaterial?.proceduralSurface).toBe('plaster_stucco');
    expect(w1.customMaterial?.heightGradient).toBe(0.45);
  });

  it('includes grass slot color override in baked vertex-color cache signature for layered_rock (Important #1)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'sig-grass',
      name: 'Sig Grass',
      footprint: { width: 4, depth: 4 },
      elements: [
        { id: 'rk1', name: 'Rock', type: 'layered_rock', materialSlot: 'stone' },
      ],
    });
    const el = mergeBlueprintWithStudioState(bp, createDefaultStudioState(bp)).elements[0];
    const sigBefore = computeBakedVertexColorOverrideSig(el, {});
    const sigWithGrass = computeBakedVertexColorOverrideSig(el, {
      grass: { color: '#f2f7ff' },
    });
    expect(sigWithGrass).not.toBe(sigBefore);
  });

  it('clears procedural override when selecting inherited default ("Выкл" / 0%) while preserving explicit child overrides (Important #2)', () => {
    expect(computeProceduralOverrideAction('none', 'none')).toBe('reset');
    expect(computeProceduralOverrideAction('none', 'stone_moss')).toBe('update');
    expect(computeProceduralOverrideAction(0, 0)).toBe('reset');
    expect(computeProceduralOverrideAction(0, 0.5)).toBe('update');
    expect(computeProceduralOverrideAction(0.45, 0.45)).toBe('reset');
    expect(computeProceduralOverrideAction(0.65, 0.45)).toBe('update');
  });

  it('guards non-integer pow() calls in stone_moss and bark GLSL against pow(0.0, y) NaN risk (Important #3)', () => {
    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const mat = lib.getMaterial('stone');
    const mockShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: `#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>`,
      fragmentShader: `#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>`,
    };
    mat.onBeforeCompile(
      mockShader as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );

    expect(mockShader.fragmentShader).not.toMatch(/pow\(\s*clamp\([^;]*,\s*0\.0\s*,/);
    lib.dispose();
  });
});
