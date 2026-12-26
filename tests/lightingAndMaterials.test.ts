import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { DEFAULT_LIGHTING } from '../src/types/blueprint';
import { computeSunPosition, LightingRig } from '../src/engine/LightingRig';
import {
  createStylizedMaterialConfig,
  StylizedMaterialLibrary,
} from '../src/engine/StylizedMaterials';
import { buildTaperedCurve } from '../src/engine/geometry/taperedCurve';

describe('LightingRig & StylizedMaterials', () => {
  it('computes accurate sun position from azimuth and elevation degrees', () => {
    const pos = computeSunPosition(0, 45, 20);
    expect(pos.y).toBeCloseTo(20 * Math.SQRT1_2, 4);
    expect(pos.z).toBeCloseTo(20 * Math.SQRT1_2, 4);
    expect(pos.x).toBeCloseTo(0, 4);

    // Default front-left-top key light (-42° azimuth, 52° elevation)
    const keyPos = computeSunPosition(
      DEFAULT_LIGHTING.sunAzimuth,
      DEFAULT_LIGHTING.sunElevation,
      24,
    );
    expect(keyPos.x).toBeLessThan(0);
    expect(keyPos.y).toBeGreaterThan(0);
    expect(keyPos.z).toBeGreaterThan(0);
    expect(keyPos.length()).toBeCloseTo(24, 4);
  });

  it('fits key directional shadow frustum tightly around scene bounds and updates shadow tint', () => {
    const scene = new THREE.Scene();
    const rig = new LightingRig(scene);
    const bounds = new THREE.Box3(
      new THREE.Vector3(-3, 0, -2),
      new THREE.Vector3(3, 6, 2),
    );
    rig.applyConfig(
      { ...DEFAULT_LIGHTING, shadowTint: '#7c6d9c', shadowOpacity: 0.3 },
      bounds,
    );

    expect(rig.sunLight.shadow.camera.right).toBeGreaterThanOrEqual(4.5);
    expect(rig.sunLight.shadow.camera.right).toBeLessThanOrEqual(12);
    const mat = rig.shadowCatcher.material as THREE.ShadowMaterial;
    expect(mat.opacity).toBeCloseTo(0.3, 4);
    expect('#' + mat.color.getHexString()).toBe('#7c6d9c');

    rig.setSunGizmoVisible(true);
    expect(rig.sunGizmo.visible).toBe(true);
    rig.setSunGizmoVisible(false);
    expect(rig.sunGizmo.visible).toBe(false);

    rig.setShadowCatcherVisible(false);
    expect(rig.shadowCatcher.visible).toBe(false);
    rig.dispose();
  });

  it('assigns velvety matte roughness to plaster/stone/roof and satin metallic to gold', () => {
    const plaster = createStylizedMaterialConfig('wall', '#f3e6cf');
    const stone = createStylizedMaterialConfig('stone', '#cfc0aa');
    const roof = createStylizedMaterialConfig('roof', '#2c72c4');
    const gold = createStylizedMaterialConfig('gold', '#f5b82e');
    const glass = createStylizedMaterialConfig('glass', '#ffd97d');

    expect(plaster.roughness).toBeGreaterThanOrEqual(0.78);
    expect(plaster.roughness).toBeLessThanOrEqual(0.92);
    expect(stone.roughness).toBeGreaterThanOrEqual(0.78);
    expect(roof.roughness).toBeGreaterThanOrEqual(0.78);
    expect(gold.metalness).toBeGreaterThanOrEqual(0.6);
    expect(glass.emissiveIntensity).toBeGreaterThan(0.3);

    const crystal = createStylizedMaterialConfig('crystal', '#f464e8');
    expect(crystal.roughness).toBeLessThanOrEqual(0.2);
    expect(crystal.emissiveIntensity).toBeGreaterThan(0.1);
  });

  it('caches palette materials in StylizedMaterialLibrary and updates palette/hand-paint strength cleanly in Node', () => {
    const lib = new StylizedMaterialLibrary({
      wall: '#f3e6cf',
      roof: '#2c72c4',
      gold: '#f5b82e',
    });
    const m1 = lib.getMaterial('wall');
    const m2 = lib.getMaterial('wall');
    expect(m1).toBe(m2);
    expect('#' + m1.color.getHexString()).toBe('#f3e6cf');

    // Override color & vertexColors create distinct cached instances
    const mOverride = lib.getMaterial('wall', { colorOverride: '#e6d3b3', vertexColors: true });
    expect(mOverride).not.toBe(m1);
    expect(mOverride.vertexColors).toBe(true);
    expect('#' + mOverride.color.getHexString()).toBe('#e6d3b3');

    // Palette update refreshes base slot materials cleanly
    lib.updatePalette({ wall: '#ffffff', roof: '#1d4f91' });
    expect('#' + m1.color.getHexString()).toBe('#ffffff');
    lib.setHandPaintStrength(0.8);
    lib.dispose();
  });

  it('mutates cached materials in place for GPU-driven normalScale, normalInvertY, aoMapIntensity, bumpScale, roughness, metalness, and tint', () => {
    const lib = new StylizedMaterialLibrary({
      wall: '#f3e6cf',
      roof: '#2c72c4',
    });

    const wallMat = lib.getMaterial('wall');
    const initialVersion = wallMat.version;

    // 1. Update scalar slot overrides in place -> SAME instance, ZERO shader recompile!
    lib.updateMaterialOverrides({
      wall: {
        color: '#e8d4b0',
        roughness: 0.62,
        metalness: 0.15,
        handPaintBlend: 0.3,
      },
    });
    expect(lib.getMaterial('wall')).toBe(wallMat);
    expect('#' + wallMat.color.getHexString()).toBe('#e8d4b0');
    expect(wallMat.roughness).toBeCloseTo(0.62, 4);
    expect(wallMat.metalness).toBeCloseTo(0.15, 4);
    expect(wallMat.userData.stylizedUniforms.uMaterialHandPaintBlend.value).toBeCloseTo(0.3, 4);
    expect(wallMat.version).toBe(initialVersion);

    // 2. Drive normalStrength, normalInvertY, aoStrength, bumpScale, tint purely on GPU uniforms!
    lib.updateMaterialOverrides({
      wall: {
        texture: {
          url: '/api/buildings/demo/textures/brick.png',
          repeat: [2, 2],
          offset: [0.1, 0.2],
          rotation: 0.5,
          normalStrength: 2.4,
          normalInvertY: false,
          roughnessLevel: 0.82,
          roughnessContrast: 1.1,
          aoStrength: 1.75,
          bumpScale: 0.045,
          tint: '#ffe9d6',
          handPaintBlend: 0.55,
        },
      },
    });
    expect(lib.getMaterial('wall')).toBe(wallMat);
    expect(wallMat.normalScale.x).toBeCloseTo(2.4, 4);
    expect(wallMat.normalScale.y).toBeCloseTo(2.4, 4);
    expect(wallMat.aoMapIntensity).toBeCloseTo(1.75, 4);
    expect(wallMat.bumpScale).toBeCloseTo(0.045, 4);
    expect('#' + wallMat.color.getHexString()).toBe('#ffe9d6');

    // Flip normalInvertY -> purely flips normalScale.y sign on GPU, zero recompile!
    lib.updateMaterialOverrides({
      wall: {
        texture: {
          url: '/api/buildings/demo/textures/brick.png',
          repeat: [3, 3],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 3.1,
          normalInvertY: true,
          roughnessLevel: 0.82,
          roughnessContrast: 1.1,
          aoStrength: 0.9,
          bumpScale: 0.02,
          tint: '#ffffff',
          handPaintBlend: 0.4,
        },
      },
    });
    expect(lib.getMaterial('wall')).toBe(wallMat);
    expect(wallMat.normalScale.x).toBeCloseTo(3.1, 4);
    expect(wallMat.normalScale.y).toBeCloseTo(-3.1, 4);
    expect(wallMat.aoMapIntensity).toBeCloseTo(0.9, 4);
    expect(wallMat.bumpScale).toBeCloseTo(0.02, 4);
    expect(wallMat.version).toBe(initialVersion);

    // 3. Per-element overrides mutate the same element-keyed material in place
    const elMat = lib.getMaterial('roof', {
      elementKey: 'roof-main',
      customMaterial: { color: '#1b5cb8', roughness: 0.75 },
    });
    lib.updateElementOverrides({
      'roof-main': { color: '#3b82f6', roughness: 0.5, metalness: 0.25 },
    });
    expect(lib.getMaterial('roof', { elementKey: 'roof-main' })).toBe(elMat);
    expect('#' + elMat.color.getHexString()).toBe('#3b82f6');
    expect(elMat.roughness).toBeCloseTo(0.5, 4);
    expect(elMat.metalness).toBeCloseTo(0.25, 4);

    lib.dispose();
  });

  it('drives single-source uMaterialHandPaintBlend gated by uStylizedEnabled with zero recompiles and injects brushstroke + aHandPaintAO shader chunks', () => {
    const lib = new StylizedMaterialLibrary({
      wall: '#f3e6cf',
      roof: '#2c72c4',
    });

    const wallMat = lib.getMaterial('wall');
    const roofMat = lib.getMaterial('roof');
    const initialWallVersion = wallMat.version;
    const initialRoofVersion = roofMat.version;

    // Layer 3 defaults to OFF (clean flat/matte Layer 1 with zero stylization interference!)
    expect(wallMat.userData.stylizedUniforms.uStylizedEnabled.value).toBe(0);
    expect(wallMat.userData.stylizedUniforms.uMaterialHandPaintBlend.value).toBe(0);
    expect(roofMat.userData.stylizedUniforms.uStylizedEnabled.value).toBe(0);
    expect(roofMat.userData.stylizedUniforms.uMaterialHandPaintBlend.value).toBe(0);
    expect(wallMat.map).toBeNull();
    expect(wallMat.bumpMap).toBeNull();

    // 1. Single Hand-Paint source: enabling stylizedLayer drives uMaterialHandPaintBlend directly
    // (no hidden multiplication with global lighting.handPaintStrength!)
    lib.setHandPaintStrength(0.2);
    lib.updateMaterialOverrides({
      wall: { stylizedLayer: { enabled: true, handPaintStrength: 0.85 } },
    });
    expect(wallMat.userData.stylizedUniforms.uStylizedEnabled.value).toBe(1);
    expect(wallMat.userData.stylizedUniforms.uMaterialHandPaintBlend.value).toBeCloseTo(0.85, 4);
    expect(roofMat.userData.stylizedUniforms.uStylizedEnabled.value).toBe(0);
    expect(roofMat.userData.stylizedUniforms.uMaterialHandPaintBlend.value).toBe(0);

    // Turning stylizedLayer OFF zeroes uStylizedEnabled & uMaterialHandPaintBlend cleanly
    lib.updateMaterialOverrides({
      wall: { stylizedLayer: { enabled: false, handPaintStrength: 0.85 } },
    });
    expect(wallMat.userData.stylizedUniforms.uStylizedEnabled.value).toBe(0);
    expect(wallMat.userData.stylizedUniforms.uMaterialHandPaintBlend.value).toBe(0);

    // Legacy flat handPaintBlend migrates cleanly into Layer 3
    lib.updateMaterialOverrides({ wall: { handPaintBlend: 0.65 } });
    expect(wallMat.userData.stylizedUniforms.uStylizedEnabled.value).toBe(1);
    expect(wallMat.userData.stylizedUniforms.uMaterialHandPaintBlend.value).toBeCloseTo(0.65, 4);

    // 2. Per-element override updates independently of slot override
    const turretMat = lib.getMaterial('wall', {
      elementKey: 'turret-1',
      customMaterial: { stylizedLayer: { enabled: true, handPaintStrength: 0.25 } },
    });
    expect(turretMat.userData.stylizedUniforms.uMaterialHandPaintBlend.value).toBeCloseTo(0.25, 4);
    expect(wallMat.userData.stylizedUniforms.uMaterialHandPaintBlend.value).toBeCloseTo(0.65, 4);

    // 3. Whole-building Y-rotation uniform updates in place
    lib.setBuildingRotationY(90);
    expect(wallMat.userData.stylizedUniforms.uBuildingRotCS.value.x).toBeCloseTo(0, 5);
    expect(wallMat.userData.stylizedUniforms.uBuildingRotCS.value.y).toBeCloseTo(1, 5);

    // Zero shader recompilations across all uniform mutations!
    expect(wallMat.version).toBe(initialWallVersion);
    expect(roofMat.version).toBe(initialRoofVersion);

    // 4. Inspect compiled shader hook output to verify aHandPaintAO, triplanar brushstrokes, single-source gating & roughness modulation
    const mockShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: `#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>`,
      fragmentShader: `#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <opaque_fragment>`,
    };
    wallMat.onBeforeCompile(mockShader as never, {} as never);

    expect(mockShader.uniforms.uStylizedEnabled).toBe(
      wallMat.userData.stylizedUniforms.uStylizedEnabled,
    );
    expect(mockShader.uniforms.uMaterialHandPaintBlend).toBe(
      wallMat.userData.stylizedUniforms.uMaterialHandPaintBlend,
    );
    expect(mockShader.vertexShader).toContain('attribute vec2 aHandPaintAO;');
    expect(mockShader.vertexShader).toContain('varying vec3 vWorldPos;');
    expect(mockShader.vertexShader).toContain('varying vec3 vWorldNormal;');
    expect(mockShader.vertexShader).toContain('varying vec3 vLocalPos;');
    expect(mockShader.vertexShader).toContain('varying vec2 vHpAO;');
    expect(mockShader.fragmentShader).toContain('hpTriplanarBrush');
    expect(mockShader.fragmentShader).toContain(
      'uStylizedEnabled * clamp( uMaterialHandPaintBlend, 0.0, 1.0 )',
    );
    expect(mockShader.fragmentShader).not.toContain('uGlobalHandPaint * uMaterialHandPaintBlend');
    expect(mockShader.fragmentShader).toContain('vHpAO.x');
    expect(mockShader.fragmentShader).toContain('vHpAO.y');
    expect(mockShader.fragmentShader).toContain('roughnessFactor');

    lib.dispose();
  });

  it('applies Palette slot and per-element color overrides to chains (static colorOverride) and tapered_curve tusks (vertexColors) while preserving locked shadow recesses', () => {
    const lib = new StylizedMaterialLibrary({
      gold: '#7c879c',
      trim: '#e4d6b4',
      stone: '#9ea8b8',
    });

    // 1. Chain link on `gold` slot with blueprint static `colorOverride`
    const chainMat = lib.getMaterial('gold', { colorOverride: '#646e80' });
    const recessMat = lib.getMaterial('stone', {
      colorOverride: '#4d4354',
      lockStaticColor: true,
    });
    expect('#' + chainMat.color.getHexString()).toBe('#646e80');
    expect('#' + recessMat.color.getHexString()).toBe('#4d4354');

    // User changes `gold` and `stone` colors in Palette selector
    lib.updateMaterialOverrides({
      gold: { color: '#f5b82e' },
      stone: { color: '#33aa55' },
    });
    // Chain link MUST update to the picked gold color, while locked shadow recess stays dark
    expect('#' + chainMat.color.getHexString()).toBe('#f5b82e');
    expect('#' + recessMat.color.getHexString()).toBe('#4d4354');

    // 2. Tapered curve tusk with baseColor -> tipColor gradient:
    // Default unoverridden uses warm bone RGB vertex colors and white tint
    const tuskBaseEl = {
      id: 'pillar-fl-tusk',
      name: 'Front-Left Horn Pillar Tusk',
      type: 'tapered_curve' as const,
      category: 'trim' as const,
      minDetail: 0,
      position: [0, 0, 0] as [number, number, number],
      rotation: [0, 0, 0] as [number, number, number],
      scale: [1, 1, 1] as [number, number, number],
      materialSlot: 'trim' as const,
      params: {
        points: [
          [0, 0, 0] as [number, number, number],
          [0.3, 0.8, 0] as [number, number, number],
          [0.1, 1.5, 0] as [number, number, number],
        ],
        radiusStart: 0.25,
        radiusEnd: 0.02,
        tubularSegments: 16,
        radialSegments: 10,
        capStart: true,
        capEnd: true,
        flatShaded: false,
        baseColor: '#d0bc92',
        tipColor: '#f4ebd2',
      },
    };

    const defaultGroup = buildTaperedCurve(tuskBaseEl, {
      detailLevel: 100,
      palette: { trim: '#e4d6b4' },
      materials: lib,
      materialOverrides: {},
    });
    const defaultMesh = defaultGroup.children[0] as THREE.Mesh;
    const defaultColAttr = defaultMesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    // Warm bone has R > B
    expect(defaultColAttr.getX(0)).toBeGreaterThan(defaultColAttr.getZ(0) + 0.05);

    // When user overrides `trim` color in Palette selector -> neutral grayscale vertex shading + exact picked color!
    lib.updateMaterialOverrides({
      gold: { color: '#f5b82e' },
      trim: { color: '#2266ff' },
    });
    const slotColoredGroup = buildTaperedCurve(tuskBaseEl, {
      detailLevel: 100,
      palette: { trim: '#2266ff' },
      materials: lib,
      materialOverrides: { trim: { color: '#2266ff' } },
    });
    const slotMesh = slotColoredGroup.children[0] as THREE.Mesh;
    const slotMat = slotMesh.material as THREE.MeshStandardMaterial;
    const slotColAttr = slotMesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    expect('#' + slotMat.color.getHexString()).toBe('#2266ff');
    // Neutral grayscale vertex ramp: R === G === B so picked blue is NOT crushed by warm bone RGB
    expect(slotColAttr.getX(0)).toBeCloseTo(slotColAttr.getZ(0), 5);

    // Per-element override takes priority over Palette slot override
    const elColoredGroup = buildTaperedCurve(
      { ...tuskBaseEl, customMaterial: { color: '#ff3355' } },
      {
        detailLevel: 100,
        palette: { trim: '#2266ff' },
        materials: lib,
        materialOverrides: { trim: { color: '#2266ff' } },
      },
    );
    const elMesh = elColoredGroup.children[0] as THREE.Mesh;
    const elMat = elMesh.material as THREE.MeshStandardMaterial;
    expect('#' + elMat.color.getHexString()).toBe('#ff3355');

    lib.dispose();
  });
});
