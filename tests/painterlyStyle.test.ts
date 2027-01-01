import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  BuildingBlueprintSchema,
  CustomMaterialOverrideSchema,
  DEFAULT_LIGHTING,
  DEFAULT_PALETTE,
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
import {
  StylizedMaterialLibrary,
  type StylizedUniforms,
} from '../src/engine/StylizedMaterials';
import { deriveSiblingPBRUrls } from '../src/engine/TexturePBRGenerator';
import {
  PainterlyPostPass,
  resolvePainterlyPassEnabled,
} from '../src/engine/PainterlyPostPass';
import { lightingConfigsEqual } from '../src/engine/SceneManager';

describe('Painterly Gouache & Impasto Schema Defaults & Bake (Task 1)', () => {
  it('defaults all new lighting and material painterly fields to exact no-ops (Review Focus #1)', () => {
    expect(DEFAULT_LIGHTING.painterlyLighting).toBe(0);
    expect(DEFAULT_LIGHTING.painterlyBands).toBe(0);
    expect(DEFAULT_LIGHTING.painterlyShadowColor).toBe('#3d6fa8');
    expect(DEFAULT_LIGHTING.kuwaharaStrength).toBe(0);
    expect(DEFAULT_LIGHTING.kuwaharaRadius).toBe(3);
    expect(DEFAULT_LIGHTING.foliageTranslucency).toBeUndefined();
    expect(LightingConfigSchema.parse({ foliageTranslucency: 0.5 }).foliageTranslucency).toBe(0.5);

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


describe('3D Voronoi Painted Normals, Hue-Shifted Gouache Light Ramp & Backlit SSS (Task 2)', () => {
  it('initializes painterly & impasto uniforms to exact no-ops and tags foliage/grass slots cleanly (Review Focus #1)', () => {
    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const wallMat = lib.getMaterial('wall');
    const foliageMat = lib.getMaterial('foliage');
    const grassMat = lib.getMaterial('grass');

    const wu = wallMat.userData.stylizedUniforms as StylizedUniforms;
    const fu = foliageMat.userData.stylizedUniforms as StylizedUniforms;
    const gu = grassMat.userData.stylizedUniforms as StylizedUniforms;

    expect(wu.uBrushNormalStrength.value).toBe(0);
    expect(wu.uBrushNormalScale.value).toBeCloseTo(2.0, 4);
    expect(wu.uBrushFacets.value).toBe(0);
    expect(wu.uTranslucency.value).toBe(0);
    expect(wu.uGlobalPainterly.value).toBe(0);
    expect(wu.uGlobalPainterlyBands.value).toBe(0);
    expect((wu as unknown as Record<string, unknown>).uGlobalFoliageSSS).toBeUndefined();
    expect(wu.uIsFoliageSlot.value).toBe(0);
    expect(fu.uIsFoliageSlot.value).toBe(1);
    expect(gu.uIsFoliageSlot.value).toBe(1);
    lib.dispose();
  });

  it('syncs per-material painted normals & global gouache lighting uniforms in place', () => {
    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const slotMat = lib.getMaterial('wall');
    const elMat = lib.getMaterial('wall', { elementKey: 'cone-1' });

    lib.syncAllOverrides(
      DEFAULT_PALETTE,
      {
        wall: {
          brushNormalStrength: 0.75,
          brushNormalScale: 3.2,
          brushFacets: 0.55,
          translucency: 0.2,
        },
      },
      {
        'cone-1': {
          brushFacets: 0.85,
        },
      },
    );

    lib.setPainterlyLightingConfig({
      painterlyLighting: 0.82,
      painterlyBands: 0.58,
      painterlyShadowColor: '#3d6fa8',
      foliageTranslucency: 0.72,
      sunAzimuth: -48,
      sunElevation: 45,
    });

    const su = slotMat.userData.stylizedUniforms as StylizedUniforms;
    const eu = elMat.userData.stylizedUniforms as StylizedUniforms;

    expect(su.uBrushNormalStrength.value).toBeCloseTo(0.75, 4);
    expect(su.uBrushNormalScale.value).toBeCloseTo(3.2, 4);
    expect(su.uBrushFacets.value).toBeCloseTo(0.55, 4);
    expect(su.uTranslucency.value).toBeCloseTo(0.2, 4);
    expect(eu.uBrushNormalStrength.value).toBeCloseTo(0.75, 4);
    expect(eu.uBrushFacets.value).toBeCloseTo(0.85, 4);

    expect(su.uGlobalPainterly.value).toBeCloseTo(0.82, 4);
    expect(su.uGlobalPainterlyBands.value).toBeCloseTo(0.58, 4);
    expect(su.uGlobalPainterlyShadow.value.getHexString()).toBe('3d6fa8');
    expect(su.uSunDirection.value.length()).toBeCloseTo(1.0, 4);
    expect(su.uSunDirection.value.y).toBeGreaterThan(0.5);
    lib.dispose();
  });

  it('injects 3D Voronoi painted normals, gouache ramp, backlit SSS, and NaN-safe pow guards into v5 GLSL (Review Focus #3)', () => {
    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const mat = lib.getMaterial('wall');
    const mockShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: `#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>`,
      fragmentShader: `#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>`,
    };
    mat.onBeforeCompile(
      mockShader as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );

    expect(mat.customProgramCacheKey()).toBe('stylized_hand_paint_pbr_v5');
    expect(mockShader.uniforms.uBrushNormalStrength).toBeDefined();
    expect(mockShader.uniforms.uBrushFacets).toBeDefined();
    expect(mockShader.uniforms.uGlobalPainterly).toBeDefined();
    expect(mockShader.uniforms.uGlobalPainterlyShadow).toBeDefined();
    expect(mockShader.uniforms.uSunDirection).toBeDefined();
    expect(mockShader.fragmentShader).toContain('hpVoronoi3D');
    expect(mockShader.fragmentShader).toContain('uBrushFacets');
    expect(mockShader.fragmentShader).toContain('uGlobalPainterlyShadow');
    expect(mockShader.fragmentShader).toContain('uTranslucency');
    expect(mockShader.fragmentShader).not.toContain('uGlobalFoliageSSS');
    expect(mockShader.fragmentShader).not.toMatch(/pow\(\s*clamp\([^;]*,\s*0\.0\s*,/);
    lib.dispose();
  });
});


describe('Edge-Preserving Anisotropic Kuwahara Post-Pass (Task 3)', () => {
  it('bypasses completely at strength 0 or during aoDebugMode (Review Focus #1 & #2)', () => {
    expect(resolvePainterlyPassEnabled(0, false)).toBe(false);
    expect(resolvePainterlyPassEnabled(0.0005, false)).toBe(false);
    expect(resolvePainterlyPassEnabled(0.65, true)).toBe(false);
    expect(resolvePainterlyPassEnabled(0.65, false)).toBe(true);

    const pass = new PainterlyPostPass(800, 600);
    expect(pass.enabled).toBe(false);
    expect(pass.uniforms.uStrength.value).toBe(0);
    expect(pass.uniforms.uRadius.value).toBe(3);
    expect(pass.uniforms.uResolution.value.x).toBe(800);
    expect(pass.uniforms.uResolution.value.y).toBe(600);

    pass.setParams(0.55, 4, false);
    expect(pass.enabled).toBe(true);
    expect(pass.uniforms.uStrength.value).toBeCloseTo(0.55, 4);
    expect(pass.uniforms.uRadius.value).toBe(4);

    pass.setParams(0.55, 4, true);
    expect(pass.enabled).toBe(false);

    pass.setParams(0, 9, false);
    expect(pass.enabled).toBe(false);
    expect(pass.uniforms.uRadius.value).toBe(6);

    pass.setSize(1024, 1024);
    expect(pass.uniforms.uResolution.value.x).toBe(1024);
    expect(pass.uniforms.uResolution.value.y).toBe(1024);

    expect(pass.fragmentShader).toContain('tDiffuse');
    expect(pass.fragmentShader).toContain('uResolution');
    expect(pass.fragmentShader).toContain('center.a');
    expect(pass.fragmentShader).not.toMatch(/pow\(\s*clamp\([^;]*,\s*0\.0\s*,/);
    pass.dispose();
  });

  it('masks Kuwahara by scene depth texture, rotates after tangent-axis scaling, clamps variance, and re-enables during export under aoDebugMode (Review Fixes #1, #3, #7)', () => {
    const fakeDepth = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const pass = new PainterlyPostPass(512, 512, () => fakeDepth);
    expect(pass.uniforms.tDepth).toBeDefined();
    expect(pass.uniforms.uHasDepth).toBeDefined();

    // Critical #1: depth-based background + 3x3 silhouette boundary bypass & tap substitution
    expect(pass.fragmentShader).toContain('tDepth');
    expect(pass.fragmentShader).toContain('uHasDepth');
    expect(pass.fragmentShader).toContain('0.9999');

    // Important #3: scale BEFORE rotating (compress along gradient normal sx, stretch along contour tangent sy),
    // gradient-magnitude anisotropy coherence, and variance upper clamp before 4th power
    expect(pass.fragmentShader).toContain('fx * invStretch');
    expect(pass.fragmentShader).toContain('fy * stretch');
    expect(pass.fragmentShader).toContain('smoothstep');
    expect(pass.fragmentShader).toContain('min(');

    // Important #7: beauty PNG export re-enables Kuwahara even while viewport aoDebugMode is true
    expect(resolvePainterlyPassEnabled(0.45, true, false)).toBe(false);
    expect(resolvePainterlyPassEnabled(0.45, true, true)).toBe(true);
    expect(resolvePainterlyPassEnabled(0, true, true)).toBe(false);

    pass.dispose();
    fakeDepth.dispose();
  });

  it('unflips DOUBLE_SIDED foliage normals, preserves backlit SSS after gouache mix, preserves metallic specular, and keeps glossy glass smooth (Review Fixes #2, #4, #8)', () => {
    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const mat = lib.getMaterial('wall');
    const mockShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: `#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>`,
      fragmentShader: `#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>`,
    };
    mat.onBeforeCompile(
      mockShader as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );
    const frag = mockShader.fragmentShader;

    // Critical #2: unflip DOUBLE_SIDED spherical outward normals on foliage slots
    expect(frag).toContain('#ifdef DOUBLE_SIDED');
    expect(frag).toMatch(/uIsFoliageSlot\s*>\s*0\.5[\s\S]*normal\s*\*=\s*faceDirection/);

    // Important #4a: backlit SSS applied AFTER gouache mix so preset doesn't crush 72% of leaf glow
    const gouacheMixIdx = frag.indexOf('outgoingLight = mix( outgoingLight, painterlyOut');
    const sssIdx = frag.indexOf('hpEffSSS');
    expect(gouacheMixIdx).toBeGreaterThan(-1);
    expect(sssIdx).toBeGreaterThan(gouacheMixIdx);

    // Important #4b: metalness-aware gouache lighting & preserved indirectSpecular
    expect(frag).toContain('1.0 - metalnessFactor');
    expect(frag).toContain('reflectedLight.indirectSpecular');

    // Important #8: roughness-gated brush relief strictly driven by Layer 3 user sliders (no hidden global auto-injection)
    expect(frag).toMatch(/smoothstep\([^)]*roughnessFactor/);
    expect(frag).toContain('uStylizedEnabled * clamp( uBrushNormalStrength, 0.0, 1.0 )');
    expect(frag).toContain('uStylizedEnabled * clamp( uBrushFacets, 0.0, 1.0 )');
    expect(frag).not.toContain('hpAutoBrushNormal');
    expect(frag).not.toContain('hpAutoBrushFacets');

    // Solace / Arcane / Wicked brushstroke terminator perturbation, dark-rock luminance gate & dual-temp rim
    expect(frag).toContain('brushTermPerturb');
    expect(frag).toContain('lumGate');
    expect(frag).toContain('coolRimCol');
    expect(frag).toContain('warmRimCol');
    expect(frag).toContain('strokeChroma');

    // Shaders #1, #2, #5, #6 GLSL hooks (Arcane painted specular/splash, Solace halo, 5-stop oil ramp, Clay chisel/chips)
    expect(frag).toContain('uPaintedSpecular');
    expect(frag).toContain('uChromaticSplash');
    expect(frag).toContain('uChiselSculpt');
    expect(frag).toContain('uChippedPaint');
    expect(frag).toContain('uChippedUndercoat');
    expect(frag).toContain('uOilRampStrength');
    expect(frag).toContain('uOilRampBounceColor');
    expect(frag).toContain('uBacklightHalo');

    lib.dispose();
  });

  it('defaults Shaders #1, #2, #5, #6 to exact no-ops and syncs uniforms & Brush-Edge post-pass cleanly', () => {
    expect(DEFAULT_LIGHTING.oilRampStrength).toBe(0);
    expect(DEFAULT_LIGHTING.oilRampBounceColor).toBe('#5b4d96');
    expect(DEFAULT_LIGHTING.backlightHalo).toBe(0);
    expect(DEFAULT_LIGHTING.brushEdgeBreakup).toBe(0);

    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const mat = lib.getMaterial('wall');
    const u = mat.userData.stylizedUniforms as StylizedUniforms;
    expect(u.uPaintedSpecular.value).toBe(0);
    expect(u.uChromaticSplash.value).toBe(0);
    expect(u.uChiselSculpt.value).toBe(0);
    expect(u.uChippedPaint.value).toBe(0);
    expect(u.uOilRampStrength.value).toBe(0);
    expect(u.uBacklightHalo.value).toBe(0);

    lib.syncAllOverrides(
      DEFAULT_PALETTE,
      {
        wall: {
          stylizedLayer: {
            enabled: true,
            paintedSpecular: 0.65,
            chromaticSplash: 0.42,
            chiselSculpt: 0.55,
            chippedPaint: 0.35,
            chippedUndercoatColor: '#d4ab78',
          },
        },
      },
      {},
    );
    lib.setArtisticLightingConfig({
      oilRampStrength: 0.58,
      oilRampBounceColor: '#4c4696',
      backlightHalo: 0.62,
    });

    expect(u.uPaintedSpecular.value).toBeCloseTo(0.65, 4);
    expect(u.uChromaticSplash.value).toBeCloseTo(0.42, 4);
    expect(u.uChiselSculpt.value).toBeCloseTo(0.55, 4);
    expect(u.uChippedPaint.value).toBeCloseTo(0.35, 4);
    expect(u.uChippedUndercoat.value.getHexString()).toBe('d4ab78');
    expect(u.uOilRampStrength.value).toBeCloseTo(0.58, 4);
    expect(u.uOilRampBounceColor.value.getHexString()).toBe('4c4696');
    expect(u.uBacklightHalo.value).toBeCloseTo(0.62, 4);

    // PainterlyPostPass enables cleanly when only brushEdgeBreakup > 0 (kuwaharaStrength === 0)
    expect(resolvePainterlyPassEnabled(0, false, false, 0.35)).toBe(true);
    expect(resolvePainterlyPassEnabled(0, true, false, 0.35)).toBe(false);
    expect(resolvePainterlyPassEnabled(0, true, true, 0.35)).toBe(true);

    const pass = new PainterlyPostPass(512, 512);
    pass.setParams(0, 3, false, false, 0.4);
    expect(pass.enabled).toBe(true);
    expect(pass.uniforms.uBrushEdgeBreakup.value).toBeCloseTo(0.4, 4);
    expect(pass.fragmentShader).toContain('uBrushEdgeBreakup');
    pass.dispose();
    lib.dispose();

    // Regression guard: lightingConfigsEqual MUST detect changes on all new lighting sliders!
    expect(lightingConfigsEqual(DEFAULT_LIGHTING, { ...DEFAULT_LIGHTING })).toBe(true);
    expect(lightingConfigsEqual(DEFAULT_LIGHTING, { ...DEFAULT_LIGHTING, oilRampStrength: 0.5 })).toBe(false);
    expect(lightingConfigsEqual(DEFAULT_LIGHTING, { ...DEFAULT_LIGHTING, oilRampBounceColor: '#3344aa' })).toBe(false);
    expect(lightingConfigsEqual(DEFAULT_LIGHTING, { ...DEFAULT_LIGHTING, backlightHalo: 0.4 })).toBe(false);
    expect(lightingConfigsEqual(DEFAULT_LIGHTING, { ...DEFAULT_LIGHTING, brushEdgeBreakup: 0.3 })).toBe(false);
    expect(lightingConfigsEqual(DEFAULT_LIGHTING, { ...DEFAULT_LIGHTING, inkOutlineStrength: 0.5 })).toBe(false);
    expect(lightingConfigsEqual(DEFAULT_LIGHTING, { ...DEFAULT_LIGHTING, inkOutlineColor: '#1a1026' })).toBe(false);
    expect(lightingConfigsEqual(DEFAULT_LIGHTING, { ...DEFAULT_LIGHTING, localLightIntensity: 1.1 })).toBe(false);
    expect(lightingConfigsEqual(DEFAULT_LIGHTING, { ...DEFAULT_LIGHTING, atmosphereStrength: 0.3 })).toBe(false);
    expect(lightingConfigsEqual(DEFAULT_LIGHTING, { ...DEFAULT_LIGHTING, atmosphereColor: '#5577aa' })).toBe(false);
    expect(lightingConfigsEqual(DEFAULT_LIGHTING, { ...DEFAULT_LIGHTING, ssgiBounceStrength: 0.6 })).toBe(false);
  });

  it('wires OKLab lighting, Multi-Bounce AO, Specular Occlusion, 3-tier anisotropic specular, Height-Lerp weathering & sibling PBR URLs', () => {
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
    const frag = mockShader.fragmentShader;

    expect(frag).toContain('hpLinearToOklab');
    expect(frag).toContain('hpOklabToLinear');
    expect(frag).toContain('hpMultiBounceAO');
    expect(frag).toContain('hpSpecularOcclusion');
    expect(frag).toContain('hpHeightLerpMask');
    expect(frag).toContain('specTier');
    expect(frag).toContain('anisoLobe');
    expect(frag).toContain('tightFres');
    expect(frag).toContain('uGroundDampness');
    expect(frag).toContain('uGrimeDrips');
    expect(frag).toContain('uMacroWash');

    const u = mat.userData.stylizedUniforms as StylizedUniforms;
    expect(u.uGroundDampness.value).toBe(0);
    expect(u.uGrimeDrips.value).toBe(0);
    expect(u.uMacroWash.value).toBe(0);

    lib.syncAllOverrides(
      DEFAULT_PALETTE,
      {
        stone: {
          stylizedLayer: {
            enabled: true,
            groundDampness: 0.65,
            grimeDrips: 0.4,
            macroWash: 0.55,
          },
        },
      },
      {},
    );
    expect(u.uGroundDampness.value).toBeCloseTo(0.65, 4);
    expect(u.uGrimeDrips.value).toBeCloseTo(0.4, 4);
    expect(u.uMacroWash.value).toBeCloseTo(0.55, 4);
    lib.dispose();

    expect(deriveSiblingPBRUrls('/api/buildings/goldshire/textures/cobble_stone.png')).toEqual({
      normalUrl: '/api/buildings/goldshire/textures/cobble_stone_normal.png',
      ormUrl: '/api/buildings/goldshire/textures/cobble_stone_orm.png',
    });
    expect(deriveSiblingPBRUrls('/api/buildings/goldshire/textures/cobble_stone.png?v=2')).toEqual({
      normalUrl: '/api/buildings/goldshire/textures/cobble_stone_normal.png?v=2',
      ormUrl: '/api/buildings/goldshire/textures/cobble_stone_orm.png?v=2',
    });
    expect(deriveSiblingPBRUrls('data:image/png;base64,AAA')).toBeNull();
    expect(deriveSiblingPBRUrls('/api/tex/foo_normal.png')).toBeNull();
    expect(deriveSiblingPBRUrls('/api/tex/foo_orm.png')).toBeNull();
  });
});
