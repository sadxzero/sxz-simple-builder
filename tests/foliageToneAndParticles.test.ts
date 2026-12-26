import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  BuildingBlueprintSchema,
  DEFAULT_LIGHTING,
  DEFAULT_PALETTE,
  LIGHT_GLOW_STYLES,
  LightGlowParamsSchema,
  LightingConfigSchema,
  MaterialStylizedLayerSchema,
  PARTICLE_VFX_STYLES,
  ParticleVfxParamsSchema,
  type MaterialSlotName,
} from '../src/types/blueprint';
import {
  StylizedMaterialLibrary,
  type StylizedUniforms,
} from '../src/engine/StylizedMaterials';
import {
  SelectiveBloomPass,
  resolveSelectiveBloomEnabled,
} from '../src/engine/SelectiveBloomPass';
import { compositeBloomIntoStraightAlpha } from '../src/engine/AlphaExporter';
import { mergeGeometriesSafe, mulberry32 } from '../src/engine/geometry/bevelUtils';
import {
  buildStylizedBush,
  buildStylizedTree,
  createGrassTuftsGeometry,
} from '../src/engine/geometry/foliage';
import { buildLightGlow } from '../src/engine/geometry/lightGlow';
import { buildParticleVfx } from '../src/engine/geometry/particleVfx';
import {
  GENERATOR_REGISTRY,
  disposeObject3D,
  type GeometryBuildContext,
  type MaterialOptions,
  type MaterialProvider,
} from '../src/engine/geometry';
import { isProceduralShaderElementType } from '../src/ui/MaterialsTab';

function makeMaterials(palette: Record<string, string>): MaterialProvider {
  return {
    getMaterial(slot: MaterialSlotName, options?: MaterialOptions) {
      return new THREE.MeshStandardMaterial({
        color: options?.colorOverride ?? palette[slot] ?? '#cccccc',
        vertexColors: Boolean(options?.vertexColors),
        alphaMap: options?.alphaMap ?? null,
        alphaTest: options?.alphaTest ?? 0,
        side: options?.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      });
    },
  };
}

function makeCtx(detailLevel = 100): GeometryBuildContext {
  return {
    detailLevel,
    palette: { ...DEFAULT_PALETTE },
    materials: makeMaterials(DEFAULT_PALETTE),
  };
}

function assertFiniteGeometry(root: THREE.Object3D): number {
  let meshCount = 0;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    meshCount++;
    const pos = obj.geometry.getAttribute('position');
    expect(pos).toBeDefined();
    expect(pos.count).toBeGreaterThan(0);
    for (let i = 0; i < pos.count; i++) {
      expect(Number.isFinite(pos.getX(i))).toBe(true);
      expect(Number.isFinite(pos.getY(i))).toBe(true);
      expect(Number.isFinite(pos.getZ(i))).toBe(true);
    }
  });
  return meshCount;
}

describe('Phase 4: Artistic Terminator Lighting Schema, Uniforms & GLSL NaN Guards', () => {
  it('provides calibrated artistic terminator and bloom defaults in LightingConfigSchema', () => {
    const cfg = LightingConfigSchema.parse({});
    expect(cfg.terminatorSharpness).toBeCloseTo(0.35, 4);
    expect(cfg.terminatorShift).toBeCloseTo(0.0, 4);
    expect(cfg.terminatorWarmth).toBeCloseTo(0.45, 4);
    expect(cfg.terminatorColor).toBe('#e8783a');
    expect(cfg.rimIntensity).toBeCloseTo(0.28, 4);
    expect(cfg.bloomEnabled).toBe(true);
    expect(cfg.bloomStrength).toBeCloseTo(0.45, 4);
    expect(cfg.bloomThreshold).toBeCloseTo(0.92, 4);
    expect(cfg.bloomRadius).toBeCloseTo(1.0, 4);

    expect(() => LightingConfigSchema.parse({ terminatorSharpness: 1.5 })).toThrow();
    expect(() => LightingConfigSchema.parse({ terminatorShift: -0.9 })).toThrow();
    expect(() => LightingConfigSchema.parse({ rimIntensity: 2.5 })).toThrow();
    expect(() => LightingConfigSchema.parse({ bloomThreshold: 0.1 })).toThrow();
  });

  it('wires artistic terminator uniforms and NaN-safe GLSL into StylizedMaterials without breaking Layer 1/2 separation', () => {
    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const wall = lib.getMaterial('wall');
    const wu = wall.userData.stylizedUniforms as StylizedUniforms;

    expect(wu.uTerminatorSharpness.value).toBeCloseTo(DEFAULT_LIGHTING.terminatorSharpness, 4);
    expect(wu.uTerminatorShift.value).toBeCloseTo(DEFAULT_LIGHTING.terminatorShift, 4);
    expect(wu.uTerminatorWarmth.value).toBeCloseTo(DEFAULT_LIGHTING.terminatorWarmth, 4);
    expect('#' + wu.uTerminatorColor.value.getHexString()).toBe('#e8783a');
    expect(wu.uRimIntensity.value).toBeCloseTo(DEFAULT_LIGHTING.rimIntensity, 4);
    expect('#' + wu.uShadowTintColor.value.getHexString()).toBe(DEFAULT_LIGHTING.shadowTint);

    lib.setArtisticLightingConfig({
      terminatorSharpness: 0.65,
      terminatorShift: 0.12,
      terminatorWarmth: 0.8,
      terminatorColor: '#f06a2b',
      rimIntensity: 0.55,
      shadowTint: '#554488',
    });

    expect(wu.uTerminatorSharpness.value).toBeCloseTo(0.65, 4);
    expect(wu.uTerminatorShift.value).toBeCloseTo(0.12, 4);
    expect(wu.uTerminatorWarmth.value).toBeCloseTo(0.8, 4);
    expect('#' + wu.uTerminatorColor.value.getHexString()).toBe('#f06a2b');
    expect(wu.uRimIntensity.value).toBeCloseTo(0.55, 4);
    expect('#' + wu.uShadowTintColor.value.getHexString()).toBe('#554488');

    const mockShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: `#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>`,
      fragmentShader: `#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>`,
    };
    wall.onBeforeCompile(
      mockShader as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );

    expect(mockShader.uniforms.uTerminatorSharpness).toBeDefined();
    expect(mockShader.uniforms.uTerminatorShift).toBeDefined();
    expect(mockShader.uniforms.uTerminatorWarmth).toBeDefined();
    expect(mockShader.uniforms.uTerminatorColor).toBeDefined();
    expect(mockShader.uniforms.uRimIntensity).toBeDefined();
    expect(mockShader.uniforms.uShadowTintColor).toBeDefined();
    expect(mockShader.fragmentShader).toContain('uTerminatorWarmth');
    expect(mockShader.fragmentShader).toContain('uTerminatorColor');
    expect(mockShader.fragmentShader).toContain('uRimIntensity');
    expect(mockShader.fragmentShader).toContain('pow( max( 1.0 - ndotv, 1e-4 ), 3.0 )');
    // Zero unsafe pow(clamp(..., 0.0, ...)) patterns
    expect(mockShader.fragmentShader).not.toMatch(/pow\(\s*clamp\([^;]*,\s*0\.0\s*,/);

    lib.dispose();
  });
});

describe('Phase 4: Foliage aLeafSeed Generation, mergeGeometriesSafe Preservation & HSV Tone Range', () => {
  it('generates valid [0,1] aLeafSeed attributes on trees, bushes, hanging vines, and grass tufts', () => {
    const ctx = makeCtx(100);
    const bp = BuildingBlueprintSchema.parse({
      slug: 'foliage-seed-test',
      name: 'Foliage Seed Test',
      footprint: { width: 4, depth: 4 },
      elements: [
        {
          id: 'tree-1',
          name: 'Oak',
          type: 'stylized_tree',
          category: 'foliage',
          position: [0, 0, 0],
          params: { shape: 'branching', height: 2.2, hangingVines: true, leafParticles: true, grassTufts: true, seed: 7 },
        },
        {
          id: 'bush-1',
          name: 'Shrub',
          type: 'stylized_bush',
          category: 'foliage',
          position: [1.5, 0, 0],
          params: { radius: 0.4, lobes: 5, leafParticles: true, grassTufts: true, seed: 3 },
        },
      ],
    });

    const tree = buildStylizedTree(bp.elements[0], ctx);
    const bush = buildStylizedBush(bp.elements[1], ctx);

    const checkSeedAttr = (mesh: THREE.Mesh) => {
      const pos = mesh.geometry.getAttribute('position');
      const seed = mesh.geometry.getAttribute('aLeafSeed');
      expect(seed).toBeDefined();
      expect(seed.itemSize).toBe(3);
      expect(seed.count).toBe(pos.count);

      let minZ = Infinity;
      let maxZ = -Infinity;
      const distinctX = new Set<number>();
      for (let i = 0; i < seed.count; i++) {
        const x = seed.getX(i);
        const y = seed.getY(i);
        const z = seed.getZ(i);
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(1);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(1);
        expect(z).toBeGreaterThanOrEqual(0);
        expect(z).toBeLessThanOrEqual(1);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
        distinctX.add(Math.round(x * 1000));
      }
      expect(distinctX.size).toBeGreaterThan(2);
      expect(maxZ - minZ).toBeGreaterThan(0.3);
    };

    checkSeedAttr(tree.getObjectByName('canopy') as THREE.Mesh);
    checkSeedAttr(tree.getObjectByName('canopy_leaves') as THREE.Mesh);
    checkSeedAttr(tree.getObjectByName('tree_hanging_vines') as THREE.Mesh);
    checkSeedAttr(tree.getObjectByName('base_grass_tufts') as THREE.Mesh);
    checkSeedAttr(bush.getObjectByName('canopy') as THREE.Mesh);
    checkSeedAttr(bush.getObjectByName('canopy_leaves') as THREE.Mesh);

    const grassGeo = createGrassTuftsGeometry(
      [
        { x: 0, y: 0, z: 0 },
        { x: 0.5, y: 0, z: 0.5 },
      ],
      mulberry32(11),
    );
    const gSeed = grassGeo.getAttribute('aLeafSeed');
    expect(gSeed).toBeDefined();
    expect(gSeed.itemSize).toBe(3);
    expect(gSeed.count).toBe(grassGeo.getAttribute('position').count);

    disposeObject3D(tree);
    disposeObject3D(bush);
    grassGeo.dispose();
  });

  it('preserves aLeafSeed through mergeGeometriesSafe and fills [0.5, 0.5, 0.5] on geometries without it', () => {
    const gWithSeed = new THREE.BoxGeometry(1, 1, 1);
    const vCountA = gWithSeed.getAttribute('position').count;
    const seedArr = new Float32Array(vCountA * 3);
    for (let i = 0; i < vCountA; i++) {
      seedArr[i * 3] = 0.2;
      seedArr[i * 3 + 1] = 0.8;
      seedArr[i * 3 + 2] = 0.9;
    }
    gWithSeed.setAttribute('aLeafSeed', new THREE.Float32BufferAttribute(seedArr, 3));

    const gWithoutSeed = new THREE.SphereGeometry(0.5, 8, 6);
    const vCountB = gWithoutSeed.getAttribute('position').count;

    const merged = mergeGeometriesSafe([gWithSeed, gWithoutSeed]);
    expect(merged.index).not.toBeNull();
    const mergedSeed = merged.getAttribute('aLeafSeed');
    expect(mergedSeed).toBeDefined();
    expect(mergedSeed.itemSize).toBe(3);
    expect(mergedSeed.count).toBe(vCountA + vCountB);

    // First geometry keeps exact values
    expect(mergedSeed.getX(0)).toBeCloseTo(0.2, 5);
    expect(mergedSeed.getY(0)).toBeCloseTo(0.8, 5);
    expect(mergedSeed.getZ(0)).toBeCloseTo(0.9, 5);
    // Second geometry receives neutral [0.5, 0.5, 0.5] fallback
    expect(mergedSeed.getX(vCountA)).toBeCloseTo(0.5, 5);
    expect(mergedSeed.getY(vCountA)).toBeCloseTo(0.5, 5);
    expect(mergedSeed.getZ(vCountA)).toBeCloseTo(0.5, 5);

    merged.dispose();
  });

  it('gates foliage HSV tone range and Layer 3 emissive glow strictly behind Layer 3 stylizedLayer.enabled', () => {
    const defaults = MaterialStylizedLayerSchema.parse({});
    expect(defaults.foliageHueRange).toBeCloseTo(0.045, 4);
    expect(defaults.foliageSatRange).toBeCloseTo(0.12, 4);
    expect(defaults.foliageValRange).toBeCloseTo(0.16, 4);
    expect(defaults.foliageCrownGradient).toBeCloseTo(0.35, 4);

    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const foliage = lib.getMaterial('foliage');
    const glass = lib.getMaterial('glass');
    const fu = foliage.userData.stylizedUniforms as StylizedUniforms;

    // Layer 3 OFF -> all foliage tone uniforms strictly zeroed!
    expect(fu.uStylizedEnabled.value).toBe(0);
    expect(fu.uFoliageHueRange.value).toBe(0);
    expect(fu.uFoliageSatRange.value).toBe(0);
    expect(fu.uFoliageValRange.value).toBe(0);
    expect(fu.uFoliageCrownGradient.value).toBe(0);

    // Layer 3 ON -> default visible leaf tone spread kicks in immediately
    lib.updateMaterialOverrides({
      foliage: {
        stylizedLayer: {
          enabled: true,
          foliageHueRange: 0.08,
          foliageSatRange: 0.2,
          foliageValRange: 0.25,
          foliageCrownGradient: 0.55,
        },
      },
      glass: {
        stylizedLayer: {
          enabled: true,
          emissiveGlowIntensity: 2.4,
          emissiveGlowColor: '#ffd466',
        },
      },
    });
    expect(fu.uStylizedEnabled.value).toBe(1);
    expect(fu.uFoliageHueRange.value).toBeCloseTo(0.08, 4);
    expect(fu.uFoliageSatRange.value).toBeCloseTo(0.2, 4);
    expect(fu.uFoliageValRange.value).toBeCloseTo(0.25, 4);
    expect(fu.uFoliageCrownGradient.value).toBeCloseTo(0.55, 4);
    expect(glass.emissiveIntensity).toBeCloseTo(2.4, 4);
    expect('#' + glass.emissive.getHexString()).toBe('#ffd466');

    // Verify GLSL includes aLeafSeed, hpRgbToHsv, hpHsvToRgb gated by uIsFoliageSlot & uStylizedEnabled
    const mockShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: `#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>`,
      fragmentShader: `#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>`,
    };
    foliage.onBeforeCompile(
      mockShader as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );
    expect(mockShader.vertexShader).toContain('attribute vec3 aLeafSeed;');
    expect(mockShader.vertexShader).toContain('varying vec3 vLeafSeed;');
    expect(mockShader.fragmentShader).toContain('hpRgbToHsv');
    expect(mockShader.fragmentShader).toContain('hpHsvToRgb');
    expect(mockShader.fragmentShader).toContain('uIsFoliageSlot > 0.5 && uStylizedEnabled > 0.5');

    // Disabling Layer 3 reverts foliage tone uniforms to 0 and glass emissive to slot default
    lib.updateMaterialOverrides({
      foliage: { stylizedLayer: { enabled: false, foliageHueRange: 0.1 } },
      glass: { stylizedLayer: { enabled: false, emissiveGlowIntensity: 2.4 } },
    });
    expect(fu.uFoliageHueRange.value).toBe(0);
    expect(fu.uFoliageCrownGradient.value).toBe(0);
    expect(glass.emissiveIntensity).toBeCloseTo(0.85, 4);

    lib.dispose();
  });
});

describe('Phase 4: SelectiveBloomPass & Alpha-Safe Bloom Compositing', () => {
  it('creates, toggles, resizes, and disposes SelectiveBloomPass cleanly with zero-cost bypass when disabled or in aoDebugMode', () => {
    expect(resolveSelectiveBloomEnabled(false, 0.5, false)).toBe(false);
    expect(resolveSelectiveBloomEnabled(true, 0.0, false)).toBe(false);
    expect(resolveSelectiveBloomEnabled(true, 0.5, true, false)).toBe(false);
    expect(resolveSelectiveBloomEnabled(true, 0.5, true, true)).toBe(true);
    expect(resolveSelectiveBloomEnabled(true, 0.45, false, false)).toBe(true);

    const pass = new SelectiveBloomPass(1024, 768);
    expect(pass.enabled).toBe(true);
    expect(pass.thresholdShader).toContain('uThreshold');
    expect(pass.compositeShader).toContain('uBloomOnly');

    pass.setParams(true, 0.65, 0.85, 1.4, false);
    expect(pass.enabled).toBe(true);
    expect(pass.compositeUniforms.uStrength.value).toBeCloseTo(0.65, 4);
    expect(pass.thresholdUniforms.uThreshold.value).toBeCloseTo(0.85, 4);

    pass.setParams(true, 0.65, 0.85, 1.4, true, false);
    expect(pass.enabled).toBe(false);

    pass.setParams(false, 0.65, 0.85, 1.4, false);
    expect(pass.enabled).toBe(false);

    pass.setBackdropColor(new THREE.Color(2.4, 2.4, 2.4));
    expect(pass.thresholdUniforms.uHasLightBackdrop.value).toBe(1);
    const savedBg = pass.getBackdropColor();
    expect(savedBg).not.toBeNull();
    expect(savedBg!.r).toBeCloseTo(2.4, 4);
    // Returned color is a defensive clone (mutating it does not mutate pass uniform)
    savedBg!.setRGB(0, 0, 0);
    expect(pass.getBackdropColor()!.r).toBeCloseTo(2.4, 4);

    pass.setBackdropColor(null);
    expect(pass.thresholdUniforms.uHasLightBackdrop.value).toBe(0);
    expect(pass.getBackdropColor()).toBeNull();

    // Per-tap full-resolution depth-masked 4-tap downsampling prevents white/cream silhouette halos
    expect(pass.thresholdUniforms.uFullTexelSize.value.x).toBeCloseTo(1 / 1024, 6);
    expect(pass.thresholdUniforms.uFullTexelSize.value.y).toBeCloseTo(1 / 768, 6);
    expect(pass.thresholdShader).toContain('uFullTexelSize');
    expect(pass.thresholdShader).toContain('bloomSampleMaskedTap');

    expect(() => pass.setSize(512, 512)).not.toThrow();
    expect(pass.thresholdUniforms.uFullTexelSize.value.x).toBeCloseTo(1 / 512, 6);
    expect(pass.thresholdUniforms.uFullTexelSize.value.y).toBeCloseTo(1 / 512, 6);
    expect(pass.getBloomTexture()).toBeDefined();
    expect(() => pass.dispose()).not.toThrow();
  });

  it('keeps alpha === 0 on empty pixels and composites glowing pixels with zero dark fringe', () => {
    const base = new Uint8ClampedArray([
      0, 0, 0, 0, // empty sky
      0, 0, 0, 0, // glow-only over empty sky
    ]);
    const bloom = new Uint8ClampedArray([
      0, 0, 0, 255, // empty sky
      200, 100, 20, 255, // warm glow
    ]);
    const out = compositeBloomIntoStraightAlpha(base, bloom, 2, 1);

    expect(out[3]).toBe(0);
    expect(out[0]).toBe(0);
    expect(out[7]).toBe(200);
    expect(out[4]).toBe(255);
    expect(out[5]).toBeGreaterThanOrEqual(126);
    expect(out[5]).toBeLessThanOrEqual(130);
  });
});

describe('Phase 4: light_glow & particle_vfx Generators', () => {
  it('registers light_glow and particle_vfx in GENERATOR_REGISTRY and isProceduralShaderElementType', () => {
    expect(GENERATOR_REGISTRY.light_glow).toBe(buildLightGlow);
    expect(GENERATOR_REGISTRY.particle_vfx).toBe(buildParticleVfx);
    expect(isProceduralShaderElementType('light_glow')).toBe(true);
    expect(isProceduralShaderElementType('particle_vfx')).toBe(true);
  });

  it('builds all 4 light_glow styles with finite geometry, PointLight, and synchronized vfxUpdate', () => {
    const ctx = makeCtx(100);
    for (const style of LIGHT_GLOW_STYLES) {
      const params = LightGlowParamsSchema.parse({ style, radius: 0.5, castPointLight: true, lightIntensity: 2.5 });
      const group = buildLightGlow(
        {
          id: `glow-${style}`,
          name: `Glow ${style}`,
          type: 'light_glow',
          category: 'prop',
          minDetail: 0,
          position: [0, 1, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          params,
        },
        ctx,
      );

      expect(group.userData.isVfx).toBe(true);
      expect(assertFiniteGeometry(group)).toBe(2); // halo + hot core

      const light = group.getObjectByName('light_glow_point_light') as THREE.PointLight;
      expect(light).toBeInstanceOf(THREE.PointLight);
      expect(light.intensity).toBeCloseTo(2.5, 4);

      const halo = group.getObjectByName('light_glow_halo') as THREE.Mesh;
      const haloMat = halo.material as THREE.ShaderMaterial;
      expect(haloMat.fragmentShader).toContain('pow( max( ndv, 1e-4 ), 2.2 )');

      expect(typeof group.userData.vfxUpdate).toBe('function');
      (group.userData.vfxUpdate as (t: number) => void)(0.42);
      expect(haloMat.uniforms.uTime.value).toBeCloseTo(0.42, 4);
      expect(Number.isFinite(light.intensity)).toBe(true);

      disposeObject3D(group);
    }
  });

  it('builds all 6 particle_vfx styles as a single InstancedBufferGeometry draw call with GPU-only vfxUpdate', () => {
    const ctx = makeCtx(100);
    for (const style of PARTICLE_VFX_STYLES) {
      const params = ParticleVfxParamsSchema.parse({ style, count: 36, seed: 5 });
      const group = buildParticleVfx(
        {
          id: `part-${style}`,
          name: `Particles ${style}`,
          type: 'particle_vfx',
          category: 'prop',
          minDetail: 0,
          position: [0, 0.5, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          params,
        },
        ctx,
      );

      expect(group.userData.isVfx).toBe(true);
      // Single draw call: exactly 1 Mesh with InstancedBufferGeometry!
      expect(assertFiniteGeometry(group)).toBe(1);
      const mesh = group.getObjectByName('particle_vfx_instances') as THREE.Mesh;
      expect(mesh.geometry).toBeInstanceOf(THREE.InstancedBufferGeometry);
      const instGeo = mesh.geometry as THREE.InstancedBufferGeometry;
      expect(instGeo.instanceCount).toBe(36);
      expect(instGeo.getAttribute('aOrigin').count).toBe(36);
      expect(instGeo.getAttribute('aPhase').count).toBe(36);
      expect(instGeo.getAttribute('aScale').count).toBe(36);
      expect(instGeo.getAttribute('aColorMix').count).toBe(36);
      expect(instGeo.boundingBox).not.toBeNull();

      const mat = mesh.material as THREE.ShaderMaterial;
      expect(mat.uniforms.uTime.value).toBe(0);
      expect(mat.vertexShader).not.toMatch(/pow\(\s*clamp\([^;]*,\s*0\.0\s*,/);
      expect(mat.fragmentShader).not.toMatch(/pow\(\s*clamp\([^;]*,\s*0\.0\s*,/);

      // Calling vfxUpdate updates ONLY uTime (zero CPU buffer mutations!)
      const originAttr = instGeo.getAttribute('aOrigin') as THREE.InstancedBufferAttribute;
      const beforeVersion = originAttr.version;
      (group.userData.vfxUpdate as (t: number) => void)(1.25);
      expect(mat.uniforms.uTime.value).toBeCloseTo(1.25, 4);
      expect(originAttr.version).toBe(beforeVersion);

      disposeObject3D(group);
    }
  });

  it('never uses reversed GLSL smoothstep(hi, lo, x) where hi >= lo in lightGlow or particleVfx shaders (GLSL ES 3.00 UB guard)', () => {
    const assertOrderedSmoothsteps = (glsl: string, label: string) => {
      const re = /smoothstep\s*\(\s*([-+]?\d*\.?\d+)\s*,\s*([-+]?\d*\.?\d+)\s*,/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(glsl)) !== null) {
        const edge0 = Number(match[1]);
        const edge1 = Number(match[2]);
        expect(
          edge0,
          `${label} has reversed smoothstep(${match[1]}, ${match[2]}, ...)`,
        ).toBeLessThan(edge1);
      }
    };

    const ctx = makeCtx(100);
    const glowGroup = buildLightGlow(
      {
        id: 'glow-check',
        name: 'Glow Check',
        type: 'light_glow',
        category: 'prop',
        minDetail: 0,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        params: LightGlowParamsSchema.parse({ style: 'window_beam' }),
      },
      ctx,
    );
    const haloMat = (glowGroup.getObjectByName('light_glow_halo') as THREE.Mesh)
      .material as THREE.ShaderMaterial;
    const coreMat = (glowGroup.getObjectByName('light_glow_core') as THREE.Mesh)
      .material as THREE.ShaderMaterial;
    assertOrderedSmoothsteps(haloMat.vertexShader, 'lightGlow halo vert');
    assertOrderedSmoothsteps(haloMat.fragmentShader, 'lightGlow halo frag');
    assertOrderedSmoothsteps(coreMat.fragmentShader, 'lightGlow core frag');
    disposeObject3D(glowGroup);

    const partGroup = buildParticleVfx(
      {
        id: 'part-check',
        name: 'Part Check',
        type: 'particle_vfx',
        category: 'prop',
        minDetail: 0,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        params: ParticleVfxParamsSchema.parse({ style: 'chimney_smoke' }),
      },
      ctx,
    );
    const partMat = (partGroup.getObjectByName('particle_vfx_instances') as THREE.Mesh)
      .material as THREE.ShaderMaterial;
    assertOrderedSmoothsteps(partMat.vertexShader, 'particleVfx vert');
    assertOrderedSmoothsteps(partMat.fragmentShader, 'particleVfx frag');
    disposeObject3D(partGroup);
  });
});
