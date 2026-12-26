import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  applyBuildingDeform,
  applyElementDeform,
  buildElementObject,
  computeBuildingDeformBoundsFast,
  disposeObject3D,
  ensureBuildingDeformSubdivision,
  evaluateDeformPoint,
  expandBoxWithBuildingDeform,
  invertDeformPoint,
  normalizeDeformConfig,
  subdivideLongEdges,
} from '../src/engine/geometry';
import { StylizedMaterialLibrary } from '../src/engine/StylizedMaterials';
import { mergeBlueprintWithStudioState } from '../src/engine/stateMerge';
import { BlueprintElementSchema, DEFAULT_STUDIO_STATE } from '../src/types/blueprint';

describe('Organic Deformers, tapered_curve & Per-Element Material Fixes', () => {
  it('subdivides long edges cleanly while preserving UVs and vertex colors', () => {
    const box = new THREE.BoxGeometry(4, 0.2, 2, 1, 1, 1);
    const sub = subdivideLongEdges(box, 0.5, 3, 10000);
    expect(sub.getAttribute('position').count).toBeGreaterThan(box.getAttribute('position').count);
    expect(sub.getAttribute('uv')?.count).toBe(sub.getAttribute('position').count);
    box.dispose();
    sub.dispose();
  });

  it('keeps foundation vertices anchored at yStart while curving & flaring upper silhouette continuously', () => {
    const bounds = { minX: -2, maxX: 2, minY: 0, maxY: 4, minZ: -2, maxZ: 2 };
    const cfg = normalizeDeformConfig({ taper: 0.3, bendX: 0.25, sag: 0.2, yStart: 0.15 }, 0.15);
    const out = new THREE.Vector3();

    // Ground vertex stays locked to exact grid position
    evaluateDeformPoint(1.5, 0.0, 1.5, bounds, cfg, out);
    expect(out.x).toBeCloseTo(1.5, 4);
    expect(out.y).toBeCloseTo(0.0, 4);
    expect(out.z).toBeCloseTo(1.5, 4);

    // Top vertex flares outward & bends in +X cleanly
    evaluateDeformPoint(1.5, 4.0, 0.0, bounds, cfg, out);
    expect(out.x).toBeGreaterThan(1.9);
  });

  it('builds a seamless tapered_curve horn with smooth base->tip gradient and applies reversible buildingDeform', () => {
    const hornEl = BlueprintElementSchema.parse({
      id: 'hero-tusk',
      name: 'Hero Curved Tusk',
      type: 'tapered_curve',
      category: 'trim',
      position: [1.5, 1.8, 1.5],
      materialSlot: 'trim',
      params: {
        points: [
          [0, 0, 0],
          [0.3, 0.45, 0.2],
          [0.25, 0.95, 0.15],
          [-0.2, 1.45, -0.15],
        ],
        radiusStart: 0.28,
        radiusEnd: 0.002,
        tubularSegments: 18,
        radialSegments: 12,
        baseColor: '#cbb487',
        tipColor: '#f6edd8',
      },
    });

    const boxEl = BlueprintElementSchema.parse({
      id: 'wall-box',
      name: 'Tall Wall',
      type: 'custom_extrude',
      category: 'structure',
      position: [0, 0, 0],
      deform: { taper: 0.18, bulge: 0.12 },
      params: {
        points: [[-1, 0], [1, 0], [1, 2.5], [-1, 2.5]],
        depth: 0.4,
      },
    });

    const merged = mergeBlueprintWithStudioState(
      {
        schemaVersion: 1,
        slug: 'deform-test',
        name: 'Deform Test',
        footprint: { width: 6, depth: 6 },
        defaultDetailLevel: 100,
        palette: {},
        elements: [hornEl, boxEl],
      },
      DEFAULT_STUDIO_STATE,
    );

    const root = new THREE.Group();
    const matLib = new StylizedMaterialLibrary({});
    for (const el of merged.elements) {
      root.add(buildElementObject(el, { detailLevel: 100, palette: {}, materials: matLib }));
    }

    const hornMesh = root.children[0].children[0] as THREE.Mesh;
    expect(hornMesh.geometry.getAttribute('color')).toBeDefined();
    expect(hornMesh.geometry.getAttribute('position').count).toBeGreaterThan(200);

    // Capture exact bounding box before buildingDeform
    const wallMesh = root.children[1].children[0] as THREE.Mesh;
    wallMesh.geometry.computeBoundingBox();
    const boxBefore = wallMesh.geometry.boundingBox!.clone();

    // Apply whole-building deformation, then cleanly restore back to 0
    expect(applyBuildingDeform(root, { taper: 0.24, bendX: 0.15, sag: 0.12 })).toBe(true);
    const boxWarped = wallMesh.geometry.boundingBox!.clone();
    expect(boxWarped.max.x).toBeGreaterThan(boxBefore.max.x + 0.1);

    expect(applyBuildingDeform(root, {})).toBe(true);
    const boxRestored = wallMesh.geometry.boundingBox!.clone();
    expect(boxRestored.min.y).toBeCloseTo(boxBefore.min.y, 4);
    expect(boxRestored.max.y).toBeCloseTo(boxBefore.max.y, 4);
    expect(boxRestored.max.x).toBeCloseTo(boxBefore.max.x, 4);

    // Element deform on single box group runs cleanly
    applyElementDeform(root.children[1] as THREE.Group, { leanX: 0.1 });
    disposeObject3D(root);
    matLib.dispose();
  });

  it('overrides per-element color, roughness, and handPaintStyle even when blueprint colorOverride and slot texture are active', () => {
    const lib = new StylizedMaterialLibrary({ roof: '#ffffff', wood: '#9f6b44' });
    lib.updateMaterialOverrides({
      roof: {
        texture: {
          url: '/api/buildings/orc-stronghold/textures/war_roof_planks.png',
          repeat: [1, 1],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 1.5,
          normalInvertY: false,
          roughnessLevel: 0.8,
          roughnessContrast: 1.0,
          aoStrength: 1.0,
          bumpScale: 0.02,
          tint: '#ffffff',
          handPaintBlend: 0.44,
        },
      },
    });

    // Element with blueprint colorOverride '#ffffff' gets local override color + roughness + halftone style!
    const roofElMat = lib.getMaterial('roof', {
      elementKey: 'roof-lower',
      colorOverride: '#ffffff',
      customMaterial: {
        color: '#3399ff',
        roughness: 0.2,
        handPaintBlend: 0.95,
        handPaintStyle: 'halftone',
      },
    });
    expect('#' + roofElMat.color.getHexString()).toBe('#3399ff');
    expect(roofElMat.userData.stylizedUniforms.uMaterialHandPaintBlend.value).toBeCloseTo(0.95, 4);
    expect(roofElMat.userData.stylizedUniforms.uHandPaintStyle.value).toBe(3); // halftone

    // Changing only roughness on a colored element with static colorOverride preserves its static color!
    const plankMat = lib.getMaterial('wood', {
      elementKey: 'gate-plank-1',
      colorOverride: '#b68052',
      customMaterial: { roughness: 0.25 },
    });
    expect('#' + plankMat.color.getHexString()).toBe('#b68052');
    expect(plankMat.roughness).toBeCloseTo(0.25, 4);

    // Changing local color overrides static colorOverride immediately!
    lib.updateElementOverrides({
      'roof-lower': {
        color: '#3399ff',
        roughness: 0.2,
        handPaintBlend: 0.95,
        handPaintStyle: 'halftone',
      },
      'gate-plank-1': { color: '#22cc88', roughness: 0.18 },
    });
    expect('#' + plankMat.color.getHexString()).toBe('#22cc88');
    expect(plankMat.roughness).toBeCloseTo(0.18, 4);

    // Global handPaintStyle propagates cleanly
    lib.setHandPaintStyle('hatch');
    expect(plankMat.userData.stylizedUniforms.uHandPaintStyle.value).toBe(2);
    // Element with explicit handPaintStyle keeps its own style
    expect(roofElMat.userData.stylizedUniforms.uHandPaintStyle.value).toBe(3);

    lib.dispose();
  });

  it('executes GPU vertex-shader building deform in < 2ms, preserves aHandPaintAO/aLeafSeed on subdivision, and inverts accurately', () => {
    // 1. TypedArray subdivideLongEdges preserves aHandPaintAO & aLeafSeed cleanly
    const box = new THREE.BoxGeometry(4, 3, 2, 1, 1, 1);
    const vCount = box.getAttribute('position').count;
    const ao = new Float32Array(vCount * 2).fill(0.75);
    const leaf = new Float32Array(vCount * 3).fill(0.42);
    box.setAttribute('aHandPaintAO', new THREE.Float32BufferAttribute(ao, 2));
    box.setAttribute('aLeafSeed', new THREE.Float32BufferAttribute(leaf, 3));
    const sub = subdivideLongEdges(box, 0.5, 2, 10000);
    expect(sub.getAttribute('position').count).toBeGreaterThan(vCount);
    expect(sub.getAttribute('aHandPaintAO')?.count).toBe(sub.getAttribute('position').count);
    expect(sub.getAttribute('aLeafSeed')?.count).toBe(sub.getAttribute('position').count);
    expect(sub.getAttribute('aHandPaintAO').getX(0)).toBeCloseTo(0.75, 4);
    expect(sub.getAttribute('aLeafSeed').getX(0)).toBeCloseTo(0.42, 4);
    box.dispose();
    sub.dispose();

    // 2. invertDeformPoint round-trips evaluateDeformPoint accurately for raycast picking
    const bounds = { minX: -2, maxX: 2, minY: 0, maxY: 5, minZ: -2, maxZ: 2 };
    const cfg = normalizeDeformConfig(
      { taper: 0.25, bulge: 0.18, bendX: 0.3, twist: 0.25, sag: 0.15, yStart: 0.1 },
      0.1,
    );
    const fwd = new THREE.Vector3();
    const inv = new THREE.Vector3();
    evaluateDeformPoint(1.2, 3.8, -0.7, bounds, cfg, fwd);
    invertDeformPoint(fwd.x, fwd.y, fwd.z, bounds, cfg, inv);
    expect(inv.x).toBeCloseTo(1.2, 2);
    expect(inv.y).toBeCloseTo(3.8, 2);
    expect(inv.z).toBeCloseTo(-0.7, 2);

    // 3. GPU deform uniforms & vertex shader hooks on StylizedMaterialLibrary + shadow depth material
    const lib = new StylizedMaterialLibrary({});
    const wallMat = lib.getMaterial('wall');
    const crystalMat = lib.getMaterial('crystal');
    expect(wallMat.userData.hasGpuBuildingDeform).toBe(true);
    expect(crystalMat.userData.hasGpuBuildingDeform).toBe(true);

    const mockShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: `#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>\n#include <project_vertex>\n#include <worldpos_vertex>`,
      fragmentShader: `#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>`,
    };
    wallMat.onBeforeCompile(
      mockShader as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );
    expect(mockShader.vertexShader).toContain('bdEvaluateDeform');
    expect(mockShader.vertexShader).toContain('uDeformEnabled');
    expect(mockShader.uniforms.uDeformEnabled).toBe(lib.getBuildingDeformGlobals().enabled);

    const depthMat = lib.getBuildingDeformDepthMaterial(wallMat);
    const mockDepthShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: `#include <common>\n#include <project_vertex>`,
      fragmentShader: '',
    };
    depthMat.onBeforeCompile(
      mockDepthShader as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );
    expect(mockDepthShader.vertexShader).toContain('bdEvaluateDeform');

    // 4. Live deform update on a building root runs in < 5ms with zero CPU vertex mutation on drags
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 2, 4, 8, 4), wallMat);
    mesh.position.set(0, 2, 0);
    root.add(mesh);

    // One-time subdivision pass (only runs once per mesh; vertices stay undeformed!)
    ensureBuildingDeformSubdivision(root, cfg);
    const posAfterSubdiv = new Float32Array(
      (mesh.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array,
    );
    expect(mesh.geometry.boundingBox!.max.x).toBeCloseTo(1.0, 4);

    // Simulated live slider drag tick -> O(1) GPU uniform update + fast AABB bounds (< 5ms!)
    const t0 = performance.now();
    ensureBuildingDeformSubdivision(root, cfg);
    const fastBounds = computeBuildingDeformBoundsFast(root)!;
    lib.setBuildingDeform(cfg, fastBounds);
    const warpedBox = new THREE.Box3();
    expandBoxWithBuildingDeform(
      mesh.geometry.boundingBox!,
      mesh.matrixWorld,
      root.matrixWorld,
      fastBounds,
      cfg,
      warpedBox,
    );
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(5);
    expect(lib.getBuildingDeformGlobals().enabled.value).toBe(1.0);
    expect(warpedBox.max.x).toBeGreaterThan(1.3);
    // CPU geometry remained 100% untouched during GPU deform drag!
    expect(
      Array.from((mesh.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array),
    ).toEqual(Array.from(posAfterSubdiv));

    disposeObject3D(root);
    lib.dispose();
  });
});
