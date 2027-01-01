import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  BlueprintElementSchema,
  BuildingBlueprintSchema,
  createDefaultStudioState,
  CustomMaterialOverrideSchema,
  CustomTextureConfigSchema,
  DEFAULT_PALETTE,
  MaterialColorLayerSchema,
  MaterialPbrLayerSchema,
  MaterialStylizedLayerSchema,
  migrateLegacyMaterialOverride,
  normalizeMaterialLayers,
  resolveEffectiveMaterialLayers,
} from '../src/types/blueprint';
import {
  mergeCustomMaterialOverrides,
  mergeGroupChainMaterials,
} from '../src/engine/groupTransform';
import { resolveMergedMaterialOverrides } from '../src/engine/stateMerge';
import {
  StylizedMaterialLibrary,
  type StylizedUniforms,
} from '../src/engine/StylizedMaterials';
import {
  createStudioStore,
  deriveUsedMaterialSlotsFromData,
} from '../src/store/studioStore';
import { computeBakedVertexColorOverrideSig } from '../src/engine/SceneManager';
import { buildStylizedBush, buildStylizedTree } from '../src/engine/geometry/foliage';
import {
  collectProjectShaderItems,
  groupSelectionProceduralShaders,
  isProceduralShaderElementType,
  resolveMaterialSelectionTarget,
} from '../src/ui/MaterialsTab';

const REPO_ROOT = path.resolve(__dirname, '..');

describe('Phase 2: 3-Layer Material Schema & Legacy Migration', () => {
  it('provides clean independent defaults for Color, Auto-PBR, and Stylized layers', () => {
    const color = MaterialColorLayerSchema.parse({});
    expect(color).toEqual({
      enabled: true,
      fillMode: 'solid',
      gradientBias: 0,
      gradientContrast: 1,
    });

    const pbr = MaterialPbrLayerSchema.parse({});
    expect(pbr).toEqual({
      enabled: false,
      blendMode: 'multiply',
      tintStrength: 0.35,
    });

    const stylized = MaterialStylizedLayerSchema.parse({});
    expect(stylized).toEqual({
      enabled: false,
      handPaintStrength: 0.65,
      handPaintStyle: 'combo',
      proceduralSurface: 'none',
      surfaceScale: 1.0,
      surfaceStrength: 0.65,
      edgeWear: 0,
      topCover: 0,
      topCoverColor: '#5e9c38',
      heightGradient: 0,
      brushNormalStrength: 0,
      brushNormalScale: 2.0,
      brushFacets: 0,
      paintedSpecular: 0,
      chromaticSplash: 0,
      chiselSculpt: 0,
      chippedPaint: 0,
      chippedUndercoatColor: '#c9a67c',
      groundDampness: 0,
      grimeDrips: 0,
      macroWash: 0,
      translucency: 0,
      foliageHueRange: 0.045,
      foliageSatRange: 0.12,
      foliageValRange: 0.16,
      foliageCrownGradient: 0.35,
    });

    // Rejects invalid ranges
    expect(() => MaterialColorLayerSchema.parse({ gradientBias: 2 })).toThrow();
    expect(() => MaterialColorLayerSchema.parse({ gradientContrast: 0.1 })).toThrow();
    expect(() => MaterialPbrLayerSchema.parse({ tintStrength: 1.5 })).toThrow();
    expect(() => MaterialStylizedLayerSchema.parse({ handPaintStrength: -0.1 })).toThrow();

    // Legacy handPaintBlend inside CustomTextureConfigSchema remains optional for JSON read compat
    const tex = CustomTextureConfigSchema.parse({ url: '/tex/brick.png', handPaintBlend: 0.7 });
    expect(tex.handPaintBlend).toBe(0.7);
    const texClean = CustomTextureConfigSchema.parse({ url: '/tex/clean.png' });
    expect(texClean.handPaintBlend).toBeUndefined();
  });

  it('migrates legacy flat fields transparently and respects explicit layer enabled=false', () => {
    expect(normalizeMaterialLayers).toBe(migrateLegacyMaterialOverride);

    const legacy = CustomMaterialOverrideSchema.parse({
      color: '#d4a373',
      roughness: 0.55,
      metalness: 0.2,
      handPaintBlend: 0.8,
      handPaintStyle: 'brush',
      proceduralSurface: 'stone_moss',
      topCover: 0.6,
      texture: {
        url: '/api/buildings/demo/textures/stone.png',
        repeat: [2, 2],
        offset: [0, 0],
        rotation: 0,
        normalStrength: 1.8,
        normalInvertY: false,
        roughnessLevel: 0.82,
        roughnessContrast: 1.1,
        aoStrength: 1.2,
        bumpScale: 0.03,
        tint: '#ffe9d6',
        handPaintBlend: 0.15, // deprecated — MUST NOT override handPaintStrength!
      },
    });

    const migrated = migrateLegacyMaterialOverride(legacy);
    expect(migrated.colorLayer?.color).toBe('#d4a373');
    expect(migrated.colorLayer?.roughness).toBe(0.55);
    expect(migrated.colorLayer?.metalness).toBe(0.2);
    expect(migrated.pbrLayer?.enabled).toBe(true);
    expect(migrated.pbrLayer?.blendMode).toBe('multiply');
    expect(migrated.pbrLayer?.tintStrength).toBe(1.0);
    expect(migrated.pbrLayer?.texture?.url).toBe('/api/buildings/demo/textures/stone.png');
    expect(migrated.stylizedLayer?.enabled).toBe(true);
    expect(migrated.stylizedLayer?.handPaintStrength).toBe(0.8);
    expect(migrated.stylizedLayer?.handPaintStyle).toBe('brush');
    expect(migrated.stylizedLayer?.proceduralSurface).toBe('stone_moss');
    expect(migrated.stylizedLayer?.topCover).toBe(0.6);

    // Explicit texture.handPaintBlend MUST NEVER drive Layer 3 handPaintStrength
    const onlyTexHandPaint = resolveEffectiveMaterialLayers(
      {
        texture: {
          url: '/tex/test.png',
          repeat: [1, 1],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 1.5,
          normalInvertY: false,
          roughnessLevel: 0.8,
          roughnessContrast: 1,
          aoStrength: 1,
          bumpScale: 0.02,
          tint: '#ffffff',
          handPaintBlend: 0.99,
        },
      },
      '#cccccc',
    );
    expect(onlyTexHandPaint.pbrLayer.enabled).toBe(true);
    expect(onlyTexHandPaint.stylizedLayer.enabled).toBe(false);
    expect(onlyTexHandPaint.stylizedLayer.handPaintStrength).toBe(0.65);

    // Explicit enabled=false ALWAYS overrides legacy flat fields while preserving config
    const explicitOff = resolveEffectiveMaterialLayers(
      {
        color: '#ff0000',
        handPaintBlend: 0.9,
        texture: {
          url: '/tex/kept.png',
          repeat: [1, 1],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 1.6,
          normalInvertY: false,
          roughnessLevel: 0.84,
          roughnessContrast: 1,
          aoStrength: 1.1,
          bumpScale: 0.025,
          tint: '#ffffff',
        },
        colorLayer: { enabled: false },
        pbrLayer: { enabled: false },
        stylizedLayer: { enabled: false },
      },
      '#eeeeee',
    );
    expect(explicitOff.colorLayer.enabled).toBe(false);
    expect(explicitOff.colorLayer.color).toBe('#ff0000');
    expect(explicitOff.pbrLayer.enabled).toBe(false);
    expect(explicitOff.pbrLayer.texture?.url).toBe('/tex/kept.png');
    expect(explicitOff.stylizedLayer.enabled).toBe(false);
    expect(explicitOff.stylizedLayer.handPaintStrength).toBe(0.9);
  });
});

describe('Phase 2: Deep Nested 3-Layer Inheritance', () => {
  it('deep-merges colorLayer, pbrLayer, and stylizedLayer across Category -> Subgroup -> Element', () => {
    const merged = mergeGroupChainMaterials(
      [
        {
          customMaterial: {
            colorLayer: { enabled: true, color: '#aa8866', fillMode: 'vertical_gradient', gradientTopColor: '#ffeecc', gradientBottomColor: '#554433' },
            pbrLayer: { enabled: true, blendMode: 'multiply', tintStrength: 0.5, texture: { url: '/tex/stone.png', repeat: [2, 2], offset: [0, 0], rotation: 0, normalStrength: 1.6, normalInvertY: false, roughnessLevel: 0.84, roughnessContrast: 1, aoStrength: 1.1, bumpScale: 0.025, tint: '#ffffff' } },
            stylizedLayer: { enabled: true, proceduralSurface: 'stone_moss', topCover: 0.5, edgeWear: 0.3 },
          },
        },
        {
          customMaterial: {
            colorLayer: { gradientTopColor: '#ddeeff' },
            pbrLayer: { enabled: false }, // disable PBR on subgroup WITHOUT dropping texture config!
            stylizedLayer: { topCover: 0.85, topCoverColor: '#f2f7ff' },
          },
        },
      ],
      {
        stylizedLayer: { handPaintStrength: 0.4, edgeWear: 0.6 },
      },
    );

    expect(merged?.colorLayer).toEqual({
      enabled: true,
      color: '#aa8866',
      fillMode: 'vertical_gradient',
      gradientTopColor: '#ddeeff',
      gradientBottomColor: '#554433',
    });
    expect(merged?.pbrLayer?.enabled).toBe(false);
    expect(merged?.pbrLayer?.blendMode).toBe('multiply');
    expect(merged?.pbrLayer?.tintStrength).toBe(0.5);
    expect(merged?.pbrLayer?.texture?.url).toBe('/tex/stone.png');
    expect(merged?.stylizedLayer).toEqual({
      enabled: true,
      proceduralSurface: 'stone_moss',
      topCover: 0.85,
      topCoverColor: '#f2f7ff',
      edgeWear: 0.6,
      handPaintStrength: 0.4,
    });

    // Sibling layers remain completely independent
    const onlyToggle = mergeCustomMaterialOverrides(
      { colorLayer: { color: '#112233' }, stylizedLayer: { enabled: true, edgeWear: 0.7 } },
      { stylizedLayer: { enabled: false } },
    );
    expect(onlyToggle?.colorLayer?.color).toBe('#112233');
    expect(onlyToggle?.stylizedLayer).toEqual({ enabled: false, edgeWear: 0.7 });
  });
});

describe('Phase 2: 3-Layer Shader Independence, Crystal & GPU Hover Highlight', () => {
  it('keeps Layer 1 clean (zero secret Canvas2D textures), supports gradients, and gates Layer 2 & Layer 3 independently', () => {
    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const wall = lib.getMaterial('wall');
    const crystal = lib.getMaterial('crystal');
    const stone = lib.getMaterial('stone');

    // Every created material is stamped with its exact materialSlot
    expect(wall.userData.materialSlot).toBe('wall');
    expect(crystal.userData.materialSlot).toBe('crystal');
    expect(stone.userData.materialSlot).toBe('stone');

    // NO secret Canvas2D maps forced onto Layer 1!
    expect(wall.map).toBeNull();
    expect(wall.bumpMap).toBeNull();
    expect(stone.map).toBeNull();
    expect(stone.bumpMap).toBeNull();

    const wu = wall.userData.stylizedUniforms as StylizedUniforms;
    const cu = crystal.userData.stylizedUniforms as StylizedUniforms;

    // Layer 1 OFF -> neutral white #ffffff
    lib.updateMaterialOverrides({
      wall: { colorLayer: { enabled: false, color: '#ff0000' } },
    });
    expect('#' + wall.color.getHexString()).toBe('#ffffff');
    expect(wu.uColorFillMode.value).toBe(0);
    expect(wu.uPbrTintStrength.value).toBe(0);

    // Layer 1 vertical_gradient & radial_gradient
    lib.updateMaterialOverrides({
      wall: {
        colorLayer: {
          enabled: true,
          fillMode: 'vertical_gradient',
          gradientTopColor: '#ffeeaa',
          gradientBottomColor: '#224466',
          gradientBias: 0.25,
          gradientContrast: 1.5,
        },
      },
      crystal: {
        colorLayer: {
          enabled: true,
          fillMode: 'radial_gradient',
          gradientTopColor: '#ff55dd',
          gradientBottomColor: '#331166',
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.5,
          edgeWear: 0.4,
          translucency: 0.7,
        },
      },
    });
    expect('#' + wall.color.getHexString()).toBe('#ffffff');
    expect(wu.uColorFillMode.value).toBe(1);
    expect('#' + wu.uGradTopColor.value.getHexString()).toBe('#ffeeaa');
    expect('#' + wu.uGradBottomColor.value.getHexString()).toBe('#224466');
    expect(wu.uGradBias.value).toBeCloseTo(0.25, 4);
    expect(wu.uGradContrast.value).toBeCloseTo(1.5, 4);
    expect(wu.uPbrTintStrength.value).toBeCloseTo(1.0, 4);

    // Crystal receives gradient & stylized layer uniforms properly
    expect(cu.uColorFillMode.value).toBe(2);
    expect(cu.uStylizedEnabled.value).toBe(1);
    expect(cu.uMaterialHandPaintBlend.value).toBeCloseTo(0.5, 4);
    expect(cu.uEdgeWear.value).toBeCloseTo(0.4, 4);
    expect(cu.uTranslucency.value).toBeCloseTo(0.7, 4);

    // Layer 2 replace vs multiply blending
    lib.updateMaterialOverrides({
      stone: {
        colorLayer: { enabled: true, color: '#0000ff', fillMode: 'solid' },
        pbrLayer: {
          enabled: true,
          blendMode: 'replace',
          tintStrength: 0.5,
          texture: {
            url: '/tex/rock.png',
            repeat: [1, 1],
            offset: [0, 0],
            rotation: 0,
            normalStrength: 1.5,
            normalInvertY: false,
            roughnessLevel: 0.85,
            roughnessContrast: 1,
            aoStrength: 1,
            bumpScale: 0.02,
            tint: '#ff00ff', // ignored in Layer 2!
          },
        },
      },
    });
    expect('#' + stone.color.getHexString()).toBe('#ffffff');

    lib.updateMaterialOverrides({
      stone: {
        colorLayer: { enabled: true, color: '#0000ff', fillMode: 'solid' },
        pbrLayer: {
          enabled: true,
          blendMode: 'multiply',
          tintStrength: 0.5,
          texture: {
            url: '/tex/rock.png',
            repeat: [1, 1],
            offset: [0, 0],
            rotation: 0,
            normalStrength: 1.5,
            normalInvertY: false,
            roughnessLevel: 0.85,
            roughnessContrast: 1,
            aoStrength: 1,
            bumpScale: 0.02,
            tint: '#ff00ff',
          },
        },
      },
    });
    // Halfway between #ffffff and #0000ff in linear RGB -> blue stays 1.0, R & G are ~0.5 linear (~0.735 sRGB)
    expect(stone.color.r).toBeCloseTo(0.5, 2);
    expect(stone.color.g).toBeCloseTo(0.5, 2);
    expect(stone.color.b).toBeCloseTo(1.0, 2);

    // Disabling Layer 3 zeroes EVERY stylization uniform cleanly
    lib.updateMaterialOverrides({
      crystal: {
        stylizedLayer: {
          enabled: false,
          handPaintStrength: 0.9,
          proceduralSurface: 'stone_moss',
          surfaceStrength: 0.8,
          edgeWear: 0.7,
          topCover: 0.6,
          heightGradient: 0.5,
          brushNormalStrength: 0.4,
          brushFacets: 0.3,
          translucency: 0.9,
        },
      },
    });
    expect(cu.uStylizedEnabled.value).toBe(0);
    expect(cu.uMaterialHandPaintBlend.value).toBe(0);
    expect(cu.uProcSurfaceKind.value).toBe(0);
    expect(cu.uProcSurfaceStrength.value).toBe(0);
    expect(cu.uEdgeWear.value).toBe(0);
    expect(cu.uTopCover.value).toBe(0);
    expect(cu.uHeightGradStrength.value).toBe(0);
    expect(cu.uBrushNormalStrength.value).toBe(0);
    expect(cu.uBrushFacets.value).toBe(0);
    expect(cu.uTranslucency.value).toBe(0);

    // Verify compiled GLSL for BOTH standard and crystal shaders gates cleanly & includes uHoverHighlight
    for (const mat of [wall, crystal]) {
      const mockShader = {
        uniforms: {} as Record<string, { value: unknown }>,
        vertexShader: `#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>`,
        fragmentShader: `#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>`,
      };
      mat.onBeforeCompile(
        mockShader as unknown as THREE.WebGLProgramParametersWithUniforms,
        {} as THREE.WebGLRenderer,
      );
      expect(mockShader.uniforms.uHoverHighlight).toBeDefined();
      expect(mockShader.uniforms.uColorFillMode).toBeDefined();
      expect(mockShader.uniforms.uStylizedEnabled).toBeDefined();
      expect(mockShader.fragmentShader).toContain('uHoverHighlight');
      expect(mockShader.fragmentShader).toContain('uColorFillMode');
      expect(mockShader.fragmentShader).toContain('uStylizedEnabled');
      expect(mockShader.fragmentShader).not.toMatch(/pow\(\s*clamp\([^;]*,\s*0\.0\s*,/);
    }

    // Standard shader gates hpAutoBrushNormal / hpAutoBrushFacets by uStylizedEnabled -> completely removed!
    const stdShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: `#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>`,
      fragmentShader: `#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>`,
    };
    wall.onBeforeCompile(
      stdShader as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );
    expect(stdShader.fragmentShader).not.toContain('hpAutoBrushNormal');
    expect(stdShader.fragmentShader).not.toContain('hpAutoBrushFacets');
    expect(stdShader.fragmentShader).toContain('uStylizedEnabled * clamp( uBrushNormalStrength, 0.0, 1.0 )');
    expect(stdShader.fragmentShader).toContain('uStylizedEnabled * clamp( uBrushFacets, 0.0, 1.0 )');
    expect(stdShader.fragmentShader).toContain('uStylizedEnabled * clamp( uTranslucency, 0.0, 1.0 )');
    expect(stdShader.fragmentShader).not.toContain('uGlobalFoliageSSS');

    // Crystal shader wires uHandPaintStyle and drops dead uniform bindings
    const crystalShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: `#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>`,
      fragmentShader: `#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>`,
    };
    crystal.onBeforeCompile(
      crystalShader as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );
    expect(crystalShader.uniforms.uHandPaintStyle).toBeDefined();
    expect(crystalShader.fragmentShader).toContain('uHandPaintStyle');
    expect(crystalShader.uniforms.uGlobalHandPaint).toBeUndefined();
    expect(crystalShader.uniforms.uNoiseLUT).toBeUndefined();
    expect(crystalShader.uniforms.uGradientTop).toBeUndefined();
    expect(crystalShader.uniforms.uGradientBottom).toBeUndefined();

    // Turning colorLayer OFF on emissive slots (glass / crystal) disables default white self-glow
    const glass = lib.getMaterial('glass');
    lib.updateMaterialOverrides({
      glass: { colorLayer: { enabled: false } },
      crystal: { colorLayer: { enabled: false } },
    });
    expect(glass.emissiveIntensity).toBe(0);
    expect('#' + glass.emissive.getHexString()).toBe('#000000');
    expect(crystal.emissiveIntensity).toBe(0);
    expect('#' + crystal.emissive.getHexString()).toBe('#000000');

    // GPU Hover Highlight toggles strictly on matching slot materials (warm soft golden-amber)
    lib.setHoveredMaterialSlot('crystal');
    expect(cu.uHoverHighlight.value.w).toBeCloseTo(0.72, 4);
    expect(cu.uHoverHighlight.value.x).toBeCloseTo(0.97, 4);
    expect(cu.uHoverHighlight.value.y).toBeCloseTo(0.72, 4);
    expect(cu.uHoverHighlight.value.z).toBeCloseTo(0.24, 4);
    expect(wu.uHoverHighlight.value.w).toBe(0);
    expect((stone.userData.stylizedUniforms as StylizedUniforms).uHoverHighlight.value.w).toBe(0);

    lib.setHoveredMaterialSlot('wall');
    expect(wu.uHoverHighlight.value.w).toBeCloseTo(0.72, 4);
    expect(cu.uHoverHighlight.value.w).toBe(0);

    lib.setHoveredMaterialSlot(null);
    expect(wu.uHoverHighlight.value.w).toBe(0);
    expect(cu.uHoverHighlight.value.w).toBe(0);

    lib.dispose();
  });
});

describe('Phase 2: Reactive Used-Only Palette & Store Hover State', () => {
  it('updates usedMaterialSlots and counts dynamically on element add, hide, and delete', () => {
    const store = createStudioStore();
    const bp = BuildingBlueprintSchema.parse({
      slug: 'reactive-pal-test',
      name: 'Reactive Palette Test',
      footprint: { width: 4, depth: 4 },
      elements: [
        { id: 'base-1', name: 'Base', type: 'masonry_base', category: 'structure', position: [0, 0, 0] },
      ],
    });

    store.getState().loadBuildingLocal(bp);
    expect(store.getState().usedMaterialSlots).toEqual(['stone']);
    expect(store.getState().materialSlotCounts).toEqual({ stone: 1 });

    // Adding an ornate_crown introduces `gold` and `crystal` immediately
    const crownId = store.getState().addUserElement({
      id: 'crown-1',
      name: 'Crystal Crown',
      type: 'ornate_crown',
      category: 'trim',
      position: [0, 1, 0],
      params: { style: 'faceted_crystal', trimSlot: 'gold', accentSlot: 'crystal' },
    });
    expect(crownId).toBe('crown-1');
    expect(store.getState().usedMaterialSlots).toContain('gold');
    expect(store.getState().usedMaterialSlots).toContain('crystal');
    expect(store.getState().materialSlotCounts.crystal).toBe(1);

    // Hiding the crystal crown removes `gold` and `crystal` from visible palette
    store.getState().toggleElementVisibility('crown-1');
    expect(store.getState().usedMaterialSlots).toEqual(['stone']);

    // Showing restores them; deleting removes them permanently
    store.getState().toggleElementVisibility('crown-1');
    expect(store.getState().usedMaterialSlots).toContain('crystal');

    store.getState().deleteElement('crown-1');
    expect(store.getState().usedMaterialSlots).toEqual(['stone']);
    expect(store.getState().materialSlotCounts.crystal).toBeUndefined();

    // Hover state transitions cleanly
    store.getState().setHoveredMaterialSlot('stone');
    expect(store.getState().hoveredMaterialSlot).toBe('stone');
    store.getState().setHoveredMaterialSlot(null);
    expect(store.getState().hoveredMaterialSlot).toBeNull();

    // Helper matches store output
    const derived = deriveUsedMaterialSlotsFromData(
      store.getState().blueprint,
      store.getState().studioState,
    );
    expect(derived.slots).toEqual(['stone']);
  });
});

describe('Phase 2: Single Hand-Paint UI Cleanup Audit', () => {
  it('removes duplicate Hand-Paint and foliage SSS controls from LightingTab.tsx', () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/LightingTab.tsx'), 'utf8');
    expect(src).not.toContain('Сила Hand-Paint');
    expect(src).not.toContain('Стиль Hand-Paint');
    expect(src).not.toContain('Просвечивание листвы');
    expect(src).not.toContain('lighting.handPaintStrength');
    expect(src).not.toContain('lighting.handPaintStyle');
    expect(src).not.toContain('lighting.foliageTranslucency');
  });

  it('removes conflicting tint color picker, deprecated handPaintBlend, and dead bumpScale from TexturePBRPanel.tsx', () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/TexturePBRPanel.tsx'), 'utf8');
    expect(src).not.toContain('Оттенок текстуры');
    expect(src).not.toContain('texture.tint');
    expect(src).not.toContain('handPaintBlend');
    expect(src).not.toContain('Рельеф Bump');
    expect(src).not.toContain('texture.bumpScale');
    expect(src).toContain('Режим наложения');
    expect(src).toContain('Сила тонировки');
  });

  it('houses the single Hand-Paint control inside Layer 3 of MaterialsTab.tsx with 3 independent accordion layers', () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/MaterialsTab.tsx'), 'utf8');
    expect(src).toContain('Цвет и тон');
    expect(src).toContain('Текстура поверхности');
    expect(src).toContain('Художественные эффекты');
    expect(src).toContain('Ручная роспись');
    expect(src).not.toContain('texture.handPaintBlend');
    expect(src).not.toContain('lighting.handPaintStrength');
    expect(src).toContain('usedMaterialSlots');
    expect(src).toContain('setHoveredMaterialSlot');
    // Hides inert 3D surface pattern & impasto normals on crystal slot and clears stale hover slot
    expect(src).toContain("effectiveSlot !== 'crystal'");
    expect(src).toContain('!usedMaterialSlots.includes(hovered)');
  });

  it('guards exportPng against hover highlight leaks and preserves prevSlotOverrides for baked vertex-color signatures', () => {
    const smSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/engine/SceneManager.ts'), 'utf8');
    expect(smSrc).toContain('const prevHoverSlot = this.hoveredMaterialSlot;');
    expect(smSrc).toContain('this.materialLibrary.setHoveredMaterialSlot(null);');
    expect(smSrc).toContain('this.materialLibrary.setHoveredMaterialSlot(prevHoverSlot);');
    expect(smSrc).toContain('const prevSlotOverrides = this.lastMergedSlotOverrides;');
    expect(smSrc).toMatch(/computeBakedVertexColorOverrideSig\(\s*el,\s*prevSlotOverrides/);

    // Verify computeBakedVertexColorOverrideSig flips to '1' when colorLayer.enabled=false (so baked vertex colors switch to clean neutral grayscale)
    const rockEl = {
      type: 'layered_rock' as const,
      materialSlot: 'stone' as const,
      customMaterial: { color: '#ff0000', colorLayer: { enabled: false } },
    };
    expect(computeBakedVertexColorOverrideSig(rockEl, {})).toBe('10');
    expect(
      computeBakedVertexColorOverrideSig(
        { type: 'layered_rock', materialSlot: 'stone' },
        {
          stone: { color: '#223344', colorLayer: { enabled: false } },
          grass: { color: '#ffffff', colorLayer: { enabled: false } },
        },
      ),
    ).toBe('11');
    expect(
      computeBakedVertexColorOverrideSig(
        { type: 'layered_rock', materialSlot: 'stone' },
        {
          stone: { color: '#223344', colorLayer: { enabled: true } },
          grass: { colorLayer: { color: '#88dd44' } },
        },
      ),
    ).toBe('11');
    expect(
      computeBakedVertexColorOverrideSig(
        { type: 'layered_rock', materialSlot: 'stone' },
        {},
      ),
    ).toBe('00');
  });

  it('syncs MaterialsTab activeSlot on mount, defaults VFX/water to element scope, and guards banner highlight & hover lifecycle (Phase 3 Fixes #1-#5)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'mat-tab-sync',
      name: 'Mat Tab Sync',
      footprint: { width: 6, depth: 6 },
      elements: [
        { id: 'w1', name: 'Wall', type: 'facade_wall', materialSlot: 'wall', position: [0, 0, 0] },
        { id: 'r1', name: 'Roof', type: 'pitched_roof', materialSlot: 'roof', position: [0, 2, 0] },
        { id: 's1', name: 'Stone', type: 'masonry_base', materialSlot: 'stone', groupId: 'base', position: [0, 0, 0] },
        { id: 'vfx1', name: 'Aura', type: 'energy_vfx', position: [0, 3, 0], params: {} },
        { id: 'wat1', name: 'Pond', type: 'water_surface', position: [2, 0, 0], params: {} },
      ],
    });
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp);

    // Fix #2: Selecting a roof element BEFORE opening MaterialsTab resolves activeSlot = 'roof' immediately!
    store.getState().setSelectedElement('r1');
    const st1 = store.getState();
    const roofTarget = resolveMaterialSelectionTarget(
      {
        blueprint: st1.blueprint,
        studioState: st1.studioState,
        usedMaterialSlots: st1.usedMaterialSlots,
        selectedElementId: st1.selectedElementId,
        selectedElementIds: st1.selectedElementIds,
        selectedGroupId: st1.selectedGroupId,
        selectedGroupIds: st1.selectedGroupIds,
      },
      'wall',
    );
    expect(roofTarget).toEqual({ scope: 'slot', activeSlot: 'roof' });

    // Selecting a group of stone elements resolves activeSlot = 'stone'
    store.getState().setSelectedGroup('cat:grp:base');
    const stGrp = store.getState();
    expect(
      resolveMaterialSelectionTarget(
        {
          blueprint: stGrp.blueprint,
          studioState: stGrp.studioState,
          usedMaterialSlots: stGrp.usedMaterialSlots,
          selectedElementId: stGrp.selectedElementId,
          selectedElementIds: stGrp.selectedElementIds,
          selectedGroupId: stGrp.selectedGroupId,
          selectedGroupIds: stGrp.selectedGroupIds,
        },
        'wall',
      ),
    ).toEqual({ scope: 'slot', activeSlot: 'stone' });

    // Fix #3: Single energy_vfx and water_surface elements default immediately to 'element' scope
    expect(isProceduralShaderElementType('energy_vfx')).toBe(true);
    expect(isProceduralShaderElementType('water_surface')).toBe(true);
    expect(isProceduralShaderElementType('facade_wall')).toBe(false);

    store.getState().setSelectedElement('vfx1');
    const stVfx = store.getState();
    expect(
      resolveMaterialSelectionTarget(
        {
          blueprint: stVfx.blueprint,
          studioState: stVfx.studioState,
          usedMaterialSlots: stVfx.usedMaterialSlots,
          selectedElementId: stVfx.selectedElementId,
          selectedElementIds: stVfx.selectedElementIds,
          selectedGroupId: stVfx.selectedGroupId,
          selectedGroupIds: stVfx.selectedGroupIds,
        },
        'roof',
      ),
    ).toEqual({ scope: 'element', activeSlot: 'roof' });

    store.getState().setSelectedElement('wat1');
    const stWat = store.getState();
    expect(
      resolveMaterialSelectionTarget(
        {
          blueprint: stWat.blueprint,
          studioState: stWat.studioState,
          usedMaterialSlots: stWat.usedMaterialSlots,
          selectedElementId: stWat.selectedElementId,
          selectedElementIds: stWat.selectedElementIds,
          selectedGroupId: stWat.selectedGroupId,
          selectedGroupIds: stWat.selectedGroupIds,
        },
        'stone',
      ),
    ).toEqual({ scope: 'element', activeSlot: 'stone' });

    // Fix #4 & #5 source contracts in MaterialsTab.tsx
    const matTabSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/MaterialsTab.tsx'), 'utf8');
    expect(matTabSrc).toContain("effectiveScope === 'slot' && activeSlot === ctxSlot");
    expect(matTabSrc).toContain('patchElementsMaterialOverride');
    expect(matTabSrc).toContain('resetElementsMaterialLayerField');
    expect(matTabSrc).toContain('batchElementIds.some(');

    // Fix #1 source contracts in SceneManager.ts
    const smSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/engine/SceneManager.ts'), 'utf8');
    expect(smSrc).toContain('this.hoveredElementId = null;');
    expect(smSrc).toContain('if (curr === this.buildingRoot)');
    expect(smSrc).toMatch(/this\.hoveredElementId\s*&&\s*\(elementsStructureChanged\s*\|\|\s*detailChanged/);
    expect(smSrc).toMatch(/this\.isDraggingGizmo\s*=\s*dragging;[\s\S]{0,120}this\.refreshHoverVisuals\(\);/);
    expect(smSrc).toMatch(/this\.isDraggingSun\s*=\s*true;[\s\S]{0,120}this\.refreshHoverVisuals\(\);/);
  });
});

describe('Whole-Scene Material Editing (Empty Selection Scope & Atomic Store Actions)', () => {
  it('resolves empty viewport selection to scene scope cleanly', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'scene-scope-test',
      name: 'Scene Scope Test',
      footprint: { width: 4, depth: 4 },
      elements: [
        { id: 'w1', name: 'Wall', type: 'facade_wall', materialSlot: 'wall', position: [0, 0, 0] },
        { id: 'r1', name: 'Roof', type: 'pitched_roof', materialSlot: 'roof', position: [0, 2, 0] },
      ],
    });
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp);

    // Nothing selected -> scope === 'scene'
    const stEmpty = store.getState();
    expect(
      resolveMaterialSelectionTarget(
        {
          blueprint: stEmpty.blueprint,
          studioState: stEmpty.studioState,
          usedMaterialSlots: stEmpty.usedMaterialSlots,
          selectedElementId: stEmpty.selectedElementId,
          selectedElementIds: stEmpty.selectedElementIds,
          selectedGroupId: stEmpty.selectedGroupId,
          selectedGroupIds: stEmpty.selectedGroupIds,
        },
        'wall',
      ),
    ).toEqual({ scope: 'scene', activeSlot: 'wall' });

    // Select an element -> switches to 'slot', then clearSelection() -> returns to 'scene'
    store.getState().setSelectedElement('r1');
    const stSel = store.getState();
    expect(
      resolveMaterialSelectionTarget(
        {
          blueprint: stSel.blueprint,
          studioState: stSel.studioState,
          usedMaterialSlots: stSel.usedMaterialSlots,
          selectedElementId: stSel.selectedElementId,
          selectedElementIds: stSel.selectedElementIds,
          selectedGroupId: stSel.selectedGroupId,
          selectedGroupIds: stSel.selectedGroupIds,
        },
        'wall',
      ),
    ).toEqual({ scope: 'slot', activeSlot: 'roof' });

    store.getState().clearSelection();
    const stCleared = store.getState();
    expect(
      resolveMaterialSelectionTarget(
        {
          blueprint: stCleared.blueprint,
          studioState: stCleared.studioState,
          usedMaterialSlots: stCleared.usedMaterialSlots,
          selectedElementId: stCleared.selectedElementId,
          selectedElementIds: stCleared.selectedElementIds,
          selectedGroupId: stCleared.selectedGroupId,
          selectedGroupIds: stCleared.selectedGroupIds,
        },
        'roof',
      ),
    ).toEqual({ scope: 'scene', activeSlot: 'roof' });
  });

  it('deep-merges patchAllMaterialsOverride across all used slots + matching element/group layers, supports resetAllMaterialsLayerField & resetAllMaterialsOverride with single-step undo', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'whole-scene-mat-ops',
      name: 'Whole Scene Mat Ops',
      footprint: { width: 4, depth: 4 },
      elements: [
        { id: 'w1', name: 'Wall', type: 'facade_wall', materialSlot: 'wall', groupId: 'main', position: [0, 0, 0] },
        { id: 'r1', name: 'Roof', type: 'pitched_roof', materialSlot: 'roof', position: [0, 2, 0] },
        { id: 'b1', name: 'Base', type: 'masonry_base', materialSlot: 'stone', position: [0, 0, 0] },
      ],
    });
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp);

    // Pre-existing per-slot, per-element, and per-group overrides
    store.getState().setMaterialOverride('wall', {
      colorLayer: { color: '#ffaa55', roughness: 0.7 },
    });
    store.getState().setElementMaterialOverride('r1', {
      stylizedLayer: { enabled: true, edgeWear: 0.25, topCover: 0.4 },
    });
    store.getState().setElementMaterialOverride('b1', {
      colorLayer: { color: '#556677' },
    });
    store.getState().setGroupMaterialOverride('cat:grp:main', {
      stylizedLayer: { enabled: true, handPaintStrength: 0.3 },
    });

    // 1. patchAllMaterialsOverride deep-merges stylizedLayer across all used slots,
    // preserves wall's colorLayer, updates r1 & group (which already define stylizedLayer),
    // and does NOT create an unwanted stylizedLayer override on b1 (which only defined colorLayer)!
    store.getState().patchAllMaterialsOverride({
      stylizedLayer: { enabled: true, handPaintStrength: 0.85, edgeWear: 0.6 },
    });

    const stAfterPatch = store.getState().studioState!;
    for (const slot of store.getState().usedMaterialSlots) {
      expect(stAfterPatch.materialOverrides[slot]?.stylizedLayer).toEqual({
        enabled: true,
        handPaintStrength: 0.85,
        edgeWear: 0.6,
      });
    }
    // Preserved sibling layer on wall
    expect(stAfterPatch.materialOverrides.wall?.colorLayer).toEqual({
      color: '#ffaa55',
      roughness: 0.7,
    });
    // Updated r1 stylizedLayer while preserving r1.topCover
    expect(stAfterPatch.elementOverrides.r1?.customMaterial?.stylizedLayer).toEqual({
      enabled: true,
      edgeWear: 0.6,
      topCover: 0.4,
      handPaintStrength: 0.85,
    });
    // Updated group stylizedLayer so it doesn't mask whole-scene handPaintStrength
    expect(stAfterPatch.groups['cat:grp:main']?.customMaterial?.stylizedLayer).toEqual({
      enabled: true,
      handPaintStrength: 0.85,
      edgeWear: 0.6,
    });
    // b1 only had colorLayer, so stylizedLayer was NOT added to b1 (it inherits cleanly from stone slot)
    expect(stAfterPatch.elementOverrides.b1?.customMaterial?.stylizedLayer).toBeUndefined();
    expect(stAfterPatch.elementOverrides.b1?.customMaterial?.colorLayer).toEqual({ color: '#556677' });

    // Single undo reverts patchAllMaterialsOverride atomically
    store.getState().undo();
    expect(store.getState().studioState!.materialOverrides.roof).toBeUndefined();
    expect(store.getState().studioState!.elementOverrides.r1?.customMaterial?.stylizedLayer?.edgeWear).toBe(0.25);
    expect(store.getState().studioState!.groups['cat:grp:main']?.customMaterial?.stylizedLayer?.handPaintStrength).toBe(0.3);

    // Redo restores it
    store.getState().redo();
    expect(store.getState().studioState!.materialOverrides.roof?.stylizedLayer?.edgeWear).toBe(0.6);

    // 2. resetAllMaterialsLayerField removes a single field across slots, elements, and groups in one undoable step
    store.getState().resetAllMaterialsLayerField('stylizedLayer', 'edgeWear');
    const stAfterFieldReset = store.getState().studioState!;
    expect(stAfterFieldReset.materialOverrides.wall?.stylizedLayer?.edgeWear).toBeUndefined();
    expect(stAfterFieldReset.materialOverrides.wall?.stylizedLayer?.handPaintStrength).toBe(0.85);
    expect(stAfterFieldReset.elementOverrides.r1?.customMaterial?.stylizedLayer?.edgeWear).toBeUndefined();
    expect(stAfterFieldReset.elementOverrides.r1?.customMaterial?.stylizedLayer?.topCover).toBe(0.4);
    expect(stAfterFieldReset.groups['cat:grp:main']?.customMaterial?.stylizedLayer?.edgeWear).toBeUndefined();

    store.getState().undo();
    expect(store.getState().studioState!.materialOverrides.wall?.stylizedLayer?.edgeWear).toBe(0.6);
    expect(store.getState().studioState!.elementOverrides.r1?.customMaterial?.stylizedLayer?.edgeWear).toBe(0.6);

    // 3. resetAllMaterialsOverride clears all material overrides across slots, elements, and groups in one undoable step
    store.getState().resetAllMaterialsOverride();
    const stCleared = store.getState().studioState!;
    expect(stCleared.materialOverrides).toEqual({});
    expect(stCleared.elementOverrides.r1).toBeUndefined();
    expect(stCleared.elementOverrides.b1).toBeUndefined();
    expect(stCleared.groups['cat:grp:main']).toBeUndefined();

    store.getState().undo();
    expect(store.getState().studioState!.materialOverrides.wall?.colorLayer?.color).toBe('#ffaa55');
    expect(store.getState().studioState!.elementOverrides.r1?.customMaterial?.stylizedLayer?.topCover).toBe(0.4);
  });
});

describe('Legacy Procedural Foliage Material Parity (3-Layer colorLayer + Neutral Vertex Colors)', () => {
  it('flips computeBakedVertexColorOverrideSig to "1" for stylized_tree when foliage colorLayer is disabled, overridden, or gradient', () => {
    const treeEl = {
      type: 'stylized_tree' as const,
      materialSlot: 'foliage' as const,
    };
    expect(computeBakedVertexColorOverrideSig(treeEl, {})).toBe('0');
    expect(
      computeBakedVertexColorOverrideSig(treeEl, {
        foliage: { colorLayer: { enabled: false } },
      }),
    ).toBe('1');
    expect(
      computeBakedVertexColorOverrideSig(treeEl, {
        foliage: { colorLayer: { enabled: true, color: '#ffffff' } },
      }),
    ).toBe('1');
    expect(
      computeBakedVertexColorOverrideSig(treeEl, {
        foliage: { colorLayer: { enabled: true, fillMode: 'vertical_gradient' } },
      }),
    ).toBe('1');
  });

  it('switches legacy authored stylized_tree & stylized_bush vertex colors to pure neutral grayscale when foliage colorLayer is disabled or overridden', () => {
    const assertMeshNeutralGrayscale = (group: THREE.Group, meshName: string) => {
      const mesh = group.getObjectByName(meshName) as THREE.Mesh | undefined;
      expect(mesh).toBeDefined();
      const colAttr = mesh!.geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
      expect(colAttr).toBeDefined();
      expect(colAttr!.count).toBeGreaterThan(0);
      for (let i = 0; i < colAttr!.count; i++) {
        const r = colAttr!.getX(i);
        const g = colAttr!.getY(i);
        const b = colAttr!.getZ(i);
        expect(r).toBeCloseTo(g, 5);
        expect(g).toBeCloseTo(b, 5);
      }
    };

    const legacyTreeElement = {
      id: 'tree-fl-1',
      name: 'Autumn Tree',
      type: 'stylized_tree' as const,
      category: 'foliage' as const,
      minDetail: 0,
      position: [0, 0, 0] as [number, number, number],
      rotation: [0, 0, 0] as [number, number, number],
      scale: [1, 1, 1] as [number, number, number],
      materialSlot: 'foliage' as const,
      params: {
        height: 2.2,
        canopyRadius: 0.72,
        lobes: 8,
        shape: 'round' as const,
        canopyColor: '#d93126',
        canopyTipColor: '#f5563d',
        canopyShadowColor: '#8c151c',
        leafParticles: true,
        leafDensity: 1.0,
        grassTufts: true,
        seed: 12,
      },
    };

    // Baseline (no overrides): authored autumn red/orange ramp is preserved in vertex colors
    const baseLib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    const baseTree = buildStylizedTree(legacyTreeElement, {
      detailLevel: 100,
      palette: DEFAULT_PALETTE,
      materials: baseLib,
      materialOverrides: {},
    });
    const baseCanopy = baseTree.getObjectByName('canopy') as THREE.Mesh;
    const baseCol = baseCanopy.geometry.getAttribute('color') as THREE.BufferAttribute;
    let maxChromaDiff = 0;
    for (let i = 0; i < baseCol.count; i++) {
      const r = baseCol.getX(i);
      const g = baseCol.getY(i);
      const b = baseCol.getZ(i);
      maxChromaDiff = Math.max(maxChromaDiff, Math.abs(r - g), Math.abs(g - b));
    }
    expect(maxChromaDiff).toBeGreaterThan(0.2);
    baseLib.dispose();

    // Case 1: Layer 1 disabled (white clay across whole scene) -> pure neutral grayscale + #ffffff material color
    const clayOverrides = {
      foliage: { colorLayer: { enabled: false } },
      grass: { colorLayer: { enabled: false } },
    };
    const clayLib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    clayLib.updateMaterialOverrides(clayOverrides);
    const clayTree = buildStylizedTree(legacyTreeElement, {
      detailLevel: 100,
      palette: DEFAULT_PALETTE,
      materials: clayLib,
      materialOverrides: clayOverrides,
    });
    assertMeshNeutralGrayscale(clayTree, 'canopy');
    assertMeshNeutralGrayscale(clayTree, 'canopy_leaves');
    assertMeshNeutralGrayscale(clayTree, 'base_grass_tufts');
    const clayCanopyMat = (clayTree.getObjectByName('canopy') as THREE.Mesh)
      .material as THREE.MeshStandardMaterial;
    expect('#' + clayCanopyMat.color.getHexString()).toBe('#ffffff');
    clayLib.dispose();

    // Case 2: Layer 1 colorLayer.color override on foliage -> pure neutral grayscale + exact user hue
    const overrideColor = {
      foliage: { colorLayer: { enabled: true, color: '#3399ff' } },
    };
    const ovLib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    ovLib.updateMaterialOverrides(overrideColor);
    const ovTree = buildStylizedTree(legacyTreeElement, {
      detailLevel: 100,
      palette: DEFAULT_PALETTE,
      materials: ovLib,
      materialOverrides: overrideColor,
    });
    assertMeshNeutralGrayscale(ovTree, 'canopy');
    assertMeshNeutralGrayscale(ovTree, 'canopy_leaves');
    const ovCanopyMat = (ovTree.getObjectByName('canopy') as THREE.Mesh)
      .material as THREE.MeshStandardMaterial;
    expect('#' + ovCanopyMat.color.getHexString()).toBe('#3399ff');
    ovLib.dispose();

    // Case 3: Stylized bush with grass colorLayer disabled -> pure neutral grayscale
    const bushOverrides = {
      grass: { colorLayer: { enabled: false } },
    };
    const bushLib = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    bushLib.updateMaterialOverrides(bushOverrides);
    const clayBush = buildStylizedBush(
      {
        id: 'bush-1',
        name: 'Garden Bush',
        type: 'stylized_bush',
        category: 'foliage',
        minDetail: 0,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        materialSlot: 'grass',
        params: {
          radius: 0.45,
          heightScale: 0.8,
          color: '#5fa82a',
          lobes: 5,
          flowers: false,
          leafParticles: true,
          leafDensity: 1.0,
          grassTufts: true,
          seed: 7,
        },
      },
      {
        detailLevel: 100,
        palette: DEFAULT_PALETTE,
        materials: bushLib,
        materialOverrides: bushOverrides,
      },
    );
    assertMeshNeutralGrayscale(clayBush, 'canopy');
    assertMeshNeutralGrayscale(clayBush, 'canopy_leaves');
    assertMeshNeutralGrayscale(clayBush, 'base_grass_tufts');
    bushLib.dispose();
  });

  it('editing shared foliage slot clears conflicting stale group/element colorLayer.enabled so plinth trees and foliage_scatter respond identically', () => {
    const store = createStudioStore();
    const bp = BuildingBlueprintSchema.parse({
      slug: 'neuschwanstein-foliage-sync',
      name: 'Foliage Sync Test',
      footprint: { width: 6, depth: 4 },
      palette: { foliage: '#cd2e23', grass: '#79bc3d' },
      elements: [
        {
          id: 'tree-1',
          name: 'Golden Amber Tree',
          type: 'stylized_tree',
          category: 'foliage',
          groupId: 'foliage',
          position: [1, 0.48, 1],
          params: {
            height: 1.26,
            canopyColor: '#f2ab16',
            canopyTipColor: '#ffd647',
            canopyShadowColor: '#a86208',
          },
        },
        {
          id: 'scatter-1',
          name: 'Авто-озеленение',
          type: 'foliage_scatter',
          category: 'foliage',
          position: [0, 0, 0],
          params: { seed: 42, density: 0.5 },
        },
      ],
    });
    const st = createDefaultStudioState(bp);
    st.groups['cat:grp:foliage'] = {
      id: 'cat:grp:foliage',
      name: 'foliage',
      memberIds: ['tree-1'],
      source: 'category',
      categoryKey: 'grp:foliage',
      pivot: [1, 0.48, 1],
      customMaterial: {
        colorLayer: { enabled: true, fillMode: 'solid', gradientBias: 0, gradientContrast: 1 },
      },
    };
    store.setState({
      blueprint: bp,
      studioState: st,
      usedMaterialSlots: ['foliage', 'grass', 'wood'],
    });

    store.getState().setMaterialOverride('foliage', {
      colorLayer: { enabled: false },
    });

    const after = store.getState().studioState!;
    expect(after.materialOverrides.foliage?.colorLayer?.enabled).toBe(false);
    expect(after.groups['cat:grp:foliage']?.customMaterial?.colorLayer?.enabled).toBeUndefined();
  });

  it('CustomMaterialOverrideSchema & StudioStateSchema stay strictly sparse on layer toggles (never injecting tintStrength=0.35 over blueprint PBR defaults)', () => {
    // 1. Direct schema parse must NEVER inject defaults into sparse layer patches
    const parsedPbr = CustomMaterialOverrideSchema.parse({ pbrLayer: { enabled: false } });
    expect(parsedPbr).toEqual({ pbrLayer: { enabled: false } });
    expect(parsedPbr.pbrLayer?.tintStrength).toBeUndefined();
    expect(parsedPbr.pbrLayer?.blendMode).toBeUndefined();

    const parsedColor = CustomMaterialOverrideSchema.parse({ colorLayer: { enabled: false } });
    expect(parsedColor).toEqual({ colorLayer: { enabled: false } });
    expect(parsedColor.colorLayer?.fillMode).toBeUndefined();

    const parsedSty = CustomMaterialOverrideSchema.parse({ stylizedLayer: { enabled: true } });
    expect(parsedSty).toEqual({ stylizedLayer: { enabled: true } });
    expect(parsedSty.stylizedLayer?.handPaintStrength).toBeUndefined();

    // 2. Round-trip whole-scene layer toggling across all combinations preserves blueprint PBR tintStrength=1.0!
    const bpDefaultRoof = migrateLegacyMaterialOverride({
      texture: CustomTextureConfigSchema.parse({ url: '/api/buildings/demo/textures/painted_dome.png' }),
    });
    expect(bpDefaultRoof.pbrLayer?.tintStrength).toBe(1.0);
    expect(bpDefaultRoof.pbrLayer?.blendMode).toBe('multiply');

    // Simulate StudioStateSchema.parse on save after toggling PBR OFF then back ON in whole-scene mode
    const afterOff = CustomMaterialOverrideSchema.parse({
      colorLayer: { enabled: false },
      pbrLayer: { enabled: false },
    });
    const afterBackOn = CustomMaterialOverrideSchema.parse({
      colorLayer: { enabled: true },
      pbrLayer: { enabled: true },
    });
    const mergedOff = mergeCustomMaterialOverrides(bpDefaultRoof, afterOff);
    const mergedBackOn = mergeCustomMaterialOverrides(bpDefaultRoof, afterBackOn);
    const resolvedOff = resolveEffectiveMaterialLayers(mergedOff, '#2c72c4', {});
    const resolvedOn = resolveEffectiveMaterialLayers(mergedBackOn, '#2c72c4', {});

    expect(resolvedOff.pbrLayer.enabled).toBe(false);
    expect(resolvedOff.pbrLayer.tintStrength).toBe(1.0);
    expect(resolvedOn.pbrLayer.enabled).toBe(true);
    expect(resolvedOn.pbrLayer.blendMode).toBe('multiply');
    expect(resolvedOn.pbrLayer.tintStrength).toBe(1.0);
  });

  it('resolveMergedMaterialOverrides + StylizedMaterialLibrary keep legacy blueprint tintStrength=1.0 across OFF/ON layer toggle cycles', () => {
    const rawBpDefaults = {
      roof: {
        texture: CustomTextureConfigSchema.parse({
          url: '/api/buildings/orc-stronghold/textures/war_roof_planks.png',
        }),
      },
    };
    const palette = { ...DEFAULT_PALETTE, roof: '#8f3024' };
    const lib = new StylizedMaterialLibrary(palette);

    // 1. Initial load (no user studioOverrides yet): roof gets 100% tint (#8f3024)
    const mergedInit = resolveMergedMaterialOverrides(rawBpDefaults, {});
    lib.syncAllOverrides(palette, mergedInit, {});
    const roofMat = lib.getMaterial('roof');
    const initColorHex = '#' + roofMat.color.getHexString();
    const uniforms = roofMat.userData.stylizedUniforms as StylizedUniforms;
    expect(initColorHex).toBe('#8f3024');
    expect(uniforms.uPbrTintStrength.value).toBeCloseTo(1.0, 5);

    // 2. Toggle PBR OFF, then Color OFF, then Color ON, then PBR back ON (exact whole-scene sparse patches)
    const steps = [
      { roof: CustomMaterialOverrideSchema.parse({ pbrLayer: { enabled: false } }) },
      {
        roof: CustomMaterialOverrideSchema.parse({
          colorLayer: { enabled: false },
          pbrLayer: { enabled: false },
        }),
      },
      {
        roof: CustomMaterialOverrideSchema.parse({
          colorLayer: { enabled: false },
          pbrLayer: { enabled: true },
        }),
      },
      {
        roof: CustomMaterialOverrideSchema.parse({
          colorLayer: { enabled: true },
          pbrLayer: { enabled: true },
        }),
      },
    ];

    for (const step of steps) {
      const mergedStep = resolveMergedMaterialOverrides(rawBpDefaults, step);
      expect(mergedStep.roof?.pbrLayer?.tintStrength).toBe(1.0);
      expect(mergedStep.roof?.pbrLayer?.blendMode).toBe('multiply');
      lib.syncAllOverrides(palette, mergedStep, {});
    }

    // Final (Color ON, PBR ON) must match initial 100% roof color bit-for-bit (NOT washed out to 35%!)
    expect('#' + roofMat.color.getHexString()).toBe(initColorHex);
    expect(uniforms.uPbrTintStrength.value).toBeCloseTo(1.0, 5);

    lib.dispose();
  });

  it('patchAllMaterialsTextureParams & patchElementsTextureParams lock each material/element texture URL while updating PBR params + undo', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'locked-pbr-test',
      name: 'Locked PBR Test',
      footprint: { width: 4, depth: 4 },
      defaultMaterialOverrides: {
        roof: {
          texture: {
            url: '/api/buildings/locked-pbr-test/textures/war_roof_planks.png',
            repeat: [2, 3],
            aoStrength: 1.1,
          },
        },
        stone: {
          texture: {
            url: '/api/buildings/locked-pbr-test/textures/orc_stone_wall.png',
            repeat: [1, 4],
            aoStrength: 0.9,
          },
        },
      },
      elements: [
        { id: 'el_roof', name: 'Roof', type: 'pitched_roof', position: [0, 2, 0], materialSlot: 'roof' },
        { id: 'el_stone', name: 'Stone', type: 'facade_wall', position: [0, 0, 0], materialSlot: 'stone' },
        { id: 'el_wall', name: 'Wall', type: 'facade_wall', position: [1, 0, 0], materialSlot: 'wall' },
        { id: 'el_banner', name: 'Banner', type: 'facade_wall', position: [2, 0, 0], materialSlot: 'accent' },
      ],
    });
    const st = createDefaultStudioState(bp);
    st.elementOverrides['el_banner'] = {
      customMaterial: {
        pbrLayer: {
          enabled: true,
          texture: CustomTextureConfigSchema.parse({
            url: '/api/buildings/locked-pbr-test/textures/custom_banner.png',
            repeat: [1, 2],
            aoStrength: 1.0,
          }),
        },
      },
    };

    const store = createStudioStore();
    store.setState({
      blueprint: bp,
      studioState: st,
      usedMaterialSlots: ['roof', 'stone', 'wall', 'accent'],
    });

    // 1. Whole-scene AO & Repeat X edit must NEVER copy roof's texture URL onto stone, wall, or banner
    store.getState().patchAllMaterialsTextureParams({ aoStrength: 1.5, repeatX: 3.5 });

    const afterScenePatch = store.getState().studioState!;
    const mergedAfter = resolveMergedMaterialOverrides(
      bp.defaultMaterialOverrides,
      afterScenePatch.materialOverrides,
    );

    expect(mergedAfter.roof?.pbrLayer?.texture?.url).toBe(
      '/api/buildings/locked-pbr-test/textures/war_roof_planks.png',
    );
    expect(mergedAfter.roof?.pbrLayer?.texture?.aoStrength).toBe(1.5);
    expect(mergedAfter.roof?.pbrLayer?.texture?.repeat).toEqual([3.5, 3]);
    expect(mergedAfter.roof?.pbrLayer?.tintStrength).toBe(1.0);

    expect(mergedAfter.stone?.pbrLayer?.texture?.url).toBe(
      '/api/buildings/locked-pbr-test/textures/orc_stone_wall.png',
    );
    expect(mergedAfter.stone?.pbrLayer?.texture?.aoStrength).toBe(1.5);
    expect(mergedAfter.stone?.pbrLayer?.texture?.repeat).toEqual([3.5, 4]);
    expect(mergedAfter.stone?.pbrLayer?.tintStrength).toBe(1.0);

    // Untextured slot stays untextured!
    expect(afterScenePatch.materialOverrides.wall).toBeUndefined();
    expect(mergedAfter.wall?.pbrLayer?.texture).toBeUndefined();

    // Custom element texture keeps its own URL and gets the updated AO & Repeat X
    expect(afterScenePatch.elementOverrides.el_banner?.customMaterial?.pbrLayer?.texture?.url).toBe(
      '/api/buildings/locked-pbr-test/textures/custom_banner.png',
    );
    expect(
      afterScenePatch.elementOverrides.el_banner?.customMaterial?.pbrLayer?.texture?.aoStrength,
    ).toBe(1.5);
    expect(
      afterScenePatch.elementOverrides.el_banner?.customMaterial?.pbrLayer?.texture?.repeat,
    ).toEqual([3.5, 2]);

    // 2. Single undo reverts the whole-scene PBR parameter change cleanly
    store.getState().undo();
    const afterUndo = store.getState().studioState!;
    expect(afterUndo.materialOverrides.roof).toBeUndefined();
    expect(afterUndo.materialOverrides.stone).toBeUndefined();
    expect(
      afterUndo.elementOverrides.el_banner?.customMaterial?.pbrLayer?.texture?.aoStrength,
    ).toBe(1.0);

    // 3. Multi-element PBR parameter patch locks each element's own inherited/custom texture URL
    store
      .getState()
      .patchElementsTextureParams(['el_roof', 'el_stone', 'el_wall'], { normalStrength: 2.8 });
    const afterElPatch = store.getState().studioState!;
    expect(afterElPatch.elementOverrides.el_roof?.customMaterial?.pbrLayer?.texture?.url).toBe(
      '/api/buildings/locked-pbr-test/textures/war_roof_planks.png',
    );
    expect(
      afterElPatch.elementOverrides.el_roof?.customMaterial?.pbrLayer?.texture?.normalStrength,
    ).toBe(2.8);
    expect(afterElPatch.elementOverrides.el_stone?.customMaterial?.pbrLayer?.texture?.url).toBe(
      '/api/buildings/locked-pbr-test/textures/orc_stone_wall.png',
    );
    expect(
      afterElPatch.elementOverrides.el_stone?.customMaterial?.pbrLayer?.texture?.normalStrength,
    ).toBe(2.8);
    // Untextured element stays untouched
    expect(afterElPatch.elementOverrides.el_wall).toBeUndefined();
  });

  it('collectProjectShaderItems exposes live water, particle, light_glow, and energy_vfx shaders in the project palette and filters hidden/deleted ones', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'sfx-palette-test',
      name: 'SFX Palette Test',
      footprint: { width: 4, depth: 4 },
      elements: [
        { id: 'wall-1', name: 'Wall', type: 'facade_wall', position: [0, 0, 0], materialSlot: 'wall' },
        {
          id: 'wf-1',
          name: 'Водопад',
          type: 'water_surface',
          position: [1, 0, 0],
          params: { shape: 'waterfall', shallowColor: '#36c9f0' },
        },
        {
          id: 'glow-1',
          name: 'Фонарный ореол',
          type: 'light_glow',
          position: [0, 2, 0],
          params: { style: 'lantern_halo', color: '#ffbb55' },
        },
        {
          id: 'hidden-vfx',
          name: 'Скрытая аура',
          type: 'energy_vfx',
          position: [0, 1, 0],
          params: { color: '#aa66ff' },
        },
      ],
    });
    const userAdded = [
      BlueprintElementSchema.parse({
        id: 'parts-1',
        name: 'Светлячки у пруда',
        type: 'particle_vfx',
        position: [1, 0.5, 1],
        params: { style: 'fireflies', color: '#ffe066' },
      }),
    ];
    const overrides = {
      'wf-1': { paramsPatch: { shallowColor: '#12a8d6' } },
      'hidden-vfx': { hidden: true },
    };

    const items = collectProjectShaderItems(bp.elements, userAdded, overrides);
    expect(items.map((i) => i.id)).toEqual(['wf-1', 'glow-1', 'parts-1']);
    expect(items[0]).toMatchObject({
      type: 'water_surface',
      typeBadge: 'Водопад',
      swatch: '#12a8d6',
      isModified: true,
    });
    expect(items[1]).toMatchObject({
      type: 'light_glow',
      typeBadge: 'Фонарь',
      swatch: '#ffbb55',
      isModified: false,
    });
    expect(items[2]).toMatchObject({
      type: 'particle_vfx',
      typeBadge: 'Светлячки',
      swatch: '#ffe066',
      isModified: false,
    });
  });

  it('groups procedural shaders by type for group & multi-selection editing and applies patchElementsParams atomically with single-step undo', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'grouped-shaders-test',
      name: 'Grouped Shaders Test',
      footprint: { width: 6, depth: 6 },
      elements: [
        { id: 'w1', name: 'Wall', type: 'facade_wall', materialSlot: 'wall', position: [0, 0, 0] },
        { id: 'water-1', name: 'Пруд 1', type: 'water_surface', position: [1, 0, 0], params: { shape: 'pond', shallowColor: '#4fc3e8' } },
        { id: 'water-2', name: 'Пруд 2', type: 'water_surface', position: [2, 0, 0], params: { shape: 'pool', shallowColor: '#3aa0d0' } },
        { id: 'part-1', name: 'Дым 1', type: 'particle_vfx', position: [0, 2, 0], params: { style: 'chimney_smoke', count: 24 } },
        { id: 'part-2', name: 'Искры', type: 'particle_vfx', position: [1, 2, 0], params: { style: 'sparkles', count: 16 } },
      ],
    });
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp);

    // 1. Group of identical shader types (2 waters) -> 1 bucket, scope defaults to 'group'
    store.getState().setSelectedElement('water-1');
    store.getState().toggleSelectElement('water-2');
    const waterGroupId = store.getState().createGroupFromSelection('Водоёмы');
    expect(waterGroupId).toBeTruthy();

    const stWaterGrp = store.getState();
    const waterBreakdown = groupSelectionProceduralShaders(
      ['water-1', 'water-2'],
      stWaterGrp.blueprint?.elements,
      stWaterGrp.studioState?.userAddedElements,
      stWaterGrp.studioState?.elementOverrides,
    );
    expect(waterBreakdown.nonProceduralCount).toBe(0);
    expect(waterBreakdown.proceduralGroups).toHaveLength(1);
    expect(waterBreakdown.proceduralGroups[0].type).toBe('water_surface');
    expect(waterBreakdown.proceduralGroups[0].elements.map((e) => e.id)).toEqual(['water-1', 'water-2']);

    expect(
      resolveMaterialSelectionTarget({
        blueprint: stWaterGrp.blueprint,
        studioState: stWaterGrp.studioState,
        usedMaterialSlots: stWaterGrp.usedMaterialSlots,
        selectedElementId: stWaterGrp.selectedElementId,
        selectedElementIds: stWaterGrp.selectedElementIds,
        selectedGroupId: stWaterGrp.selectedGroupId,
        selectedGroupIds: stWaterGrp.selectedGroupIds,
      }),
    ).toMatchObject({ scope: 'group' });

    // 2. Atomic batch patch across both water instances + single-step Undo/Redo
    store.getState().patchElementsParams(['water-1', 'water-2'], { waveSpeed: 2.5, foamWidth: 0.3 });
    expect(store.getState().studioState?.elementOverrides['water-1']?.paramsPatch).toEqual({
      waveSpeed: 2.5,
      foamWidth: 0.3,
    });
    expect(store.getState().studioState?.elementOverrides['water-2']?.paramsPatch).toEqual({
      waveSpeed: 2.5,
      foamWidth: 0.3,
    });

    // Partial key reset across the whole batch
    store.getState().patchElementsParams(['water-1', 'water-2'], {}, { resetKeys: ['foamWidth'] });
    expect(store.getState().studioState?.elementOverrides['water-1']?.paramsPatch).toEqual({ waveSpeed: 2.5 });
    expect(store.getState().studioState?.elementOverrides['water-2']?.paramsPatch).toEqual({ waveSpeed: 2.5 });

    // Undo restores foamWidth on BOTH elements in 1 step
    store.getState().undo();
    expect(store.getState().studioState?.elementOverrides['water-1']?.paramsPatch).toEqual({
      waveSpeed: 2.5,
      foamWidth: 0.3,
    });
    expect(store.getState().studioState?.elementOverrides['water-2']?.paramsPatch).toEqual({
      waveSpeed: 2.5,
      foamWidth: 0.3,
    });

    // Full reset clears paramsPatch cleanly on both
    store.getState().patchElementsParams(['water-1', 'water-2'], null);
    expect(store.getState().studioState?.elementOverrides['water-1']?.paramsPatch).toBeUndefined();
    expect(store.getState().studioState?.elementOverrides['water-2']?.paramsPatch).toBeUndefined();

    // 3. Mixed shader types (2 waters + 2 particles) -> 2 separate buckets, never merged!
    const mixedShaderBreakdown = groupSelectionProceduralShaders(
      ['water-1', 'part-1', 'water-2', 'part-2'],
      store.getState().blueprint?.elements,
      store.getState().studioState?.userAddedElements,
      store.getState().studioState?.elementOverrides,
    );
    expect(mixedShaderBreakdown.nonProceduralCount).toBe(0);
    expect(mixedShaderBreakdown.proceduralGroups.map((g) => [g.type, g.elements.length])).toEqual([
      ['water_surface', 2],
      ['particle_vfx', 2],
    ]);

    // 4. Mixed group with regular wall + shaders -> tracks nonProceduralCount and keeps regular slot default
    const mixedAllBreakdown = groupSelectionProceduralShaders(
      ['w1', 'water-1', 'part-1'],
      store.getState().blueprint?.elements,
      store.getState().studioState?.userAddedElements,
      store.getState().studioState?.elementOverrides,
    );
    expect(mixedAllBreakdown.nonProceduralCount).toBe(1);
    expect(mixedAllBreakdown.proceduralGroups.map((g) => g.type)).toEqual([
      'water_surface',
      'particle_vfx',
    ]);
  });
});
