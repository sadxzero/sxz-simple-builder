import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  StylizedIllustrationPass,
  resolveIllustrationPassEnabled,
} from '../src/engine/StylizedIllustrationPass';
import type { SharedBuildingDeformGlobals } from '../src/engine/StylizedMaterials';

function createDeformGlobals(): SharedBuildingDeformGlobals {
  return {
    enabled: { value: 0 },
    boundsMin: { value: new THREE.Vector3(-2, 0, -2) },
    boundsMax: { value: new THREE.Vector3(2, 4, 2) },
    paramsA: { value: new THREE.Vector4(0, 0, 0, 0) },
    paramsB: { value: new THREE.Vector4(0, 0, 0, 0) },
    paramsC: { value: new THREE.Vector4(0, 0, 0, 1) },
  };
}

function createTestPass(width = 800, height = 600) {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 500);
  camera.position.set(60, 50, 60);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);

  const depthTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const buildingRotCS = { value: new THREE.Vector2(1, 0) };
  const deformGlobals = createDeformGlobals();

  const pass = new StylizedIllustrationPass(
    width,
    height,
    scene,
    camera,
    () => depthTex,
    buildingRotCS,
    deformGlobals,
  );

  return { pass, scene, camera, depthTex, buildingRotCS, deformGlobals };
}

function createMockRenderer(options?: { throwOnSceneRender?: boolean }) {
  const renderedTargets: Array<THREE.WebGLRenderTarget | null> = [];
  const renderCalls: Array<{
    isScene: boolean;
    overrideMaterial: THREE.Material | null;
    background: THREE.Scene['background'];
    visibleNames: string[];
  }> = [];

  let currentTarget: THREE.WebGLRenderTarget | null = null;
  let clearColor = new THREE.Color(0x112233);
  let clearAlpha = 0.75;

  const renderer = {
    autoClear: true,
    setRenderTarget: vi.fn((rt: THREE.WebGLRenderTarget | null) => {
      currentTarget = rt;
      renderedTargets.push(rt);
    }),
    getRenderTarget: vi.fn(() => currentTarget),
    getClearColor: vi.fn((target: THREE.Color) => target.copy(clearColor)),
    getClearAlpha: vi.fn(() => clearAlpha),
    setClearColor: vi.fn((color: THREE.Color | number | string, alpha?: number) => {
      clearColor = color instanceof THREE.Color ? color.clone() : new THREE.Color(color);
      if (typeof alpha === 'number') clearAlpha = alpha;
    }),
    clear: vi.fn(),
    render: vi.fn((sceneObj: THREE.Scene) => {
      const isScene = sceneObj.children.some((c) => c.name.length > 0);
      if (isScene) {
        const visibleNames: string[] = [];
        sceneObj.traverse((o) => {
          if (o.name && o.visible) visibleNames.push(o.name);
        });
        renderCalls.push({
          isScene: true,
          overrideMaterial: sceneObj.overrideMaterial,
          background: sceneObj.background,
          visibleNames,
        });
        if (options?.throwOnSceneRender) {
          throw new Error('simulated WebGL failure');
        }
      } else {
        renderCalls.push({
          isScene: false,
          overrideMaterial: sceneObj.overrideMaterial,
          background: sceneObj.background,
          visibleNames: [],
        });
      }
    }),
  } as unknown as THREE.WebGLRenderer;

  return {
    renderer,
    renderedTargets,
    renderCalls,
    getClearState: () => ({ color: clearColor.clone(), alpha: clearAlpha }),
  };
}

describe('StylizedIllustrationPass — Enable Logic', () => {
  it('returns false when all strengths are zero/sub-threshold or non-finite', () => {
    expect(resolveIllustrationPassEnabled(0, 0, 0, false)).toBe(false);
    expect(resolveIllustrationPassEnabled(0.001, 0.0005, 0.0009, false)).toBe(false);
    expect(resolveIllustrationPassEnabled(Number.NaN, Number.POSITIVE_INFINITY, 0, false)).toBe(false);
  });

  it('enables when any of ink, ssgi, or atmosphere exceeds 0.001', () => {
    expect(resolveIllustrationPassEnabled(0.4, 0, 0, false)).toBe(true);
    expect(resolveIllustrationPassEnabled(0, 0.35, 0, false)).toBe(true);
    expect(resolveIllustrationPassEnabled(0, 0, 0.25, false)).toBe(true);
  });

  it('disables in aoDebugMode for viewport, but re-enables during beauty export', () => {
    expect(resolveIllustrationPassEnabled(0.6, 0.5, 0.4, true, false)).toBe(false);
    expect(resolveIllustrationPassEnabled(0.6, 0.5, 0.4, true, true)).toBe(true);
    expect(resolveIllustrationPassEnabled(0, 0, 0, true, true)).toBe(false);
  });
});

describe('StylizedIllustrationPass — Uniform Sync & Shared Deform Wiring', () => {
  it('initializes disabled with safe defaults and wires shared GPU building deform uniforms by reference', () => {
    const { pass, depthTex, buildingRotCS, deformGlobals } = createTestPass(1024, 768);

    expect(pass.enabled).toBe(false);
    expect(pass.uniforms.uResolution.value.x).toBe(1024);
    expect(pass.uniforms.uResolution.value.y).toBe(768);
    expect(pass.uniforms.uInkOutlineStrength.value).toBe(0);
    expect(pass.uniforms.uSsgiBounceStrength.value).toBe(0);
    expect(pass.uniforms.uAtmosphereStrength.value).toBe(0);
    expect(pass.uniforms.uDepthRange.value.x).toBeCloseTo(0.32, 5);
    expect(pass.uniforms.uDepthRange.value.y).toBeCloseTo(0.68, 5);

    // Exact uniform reference sharing for O(1) GPU Space Warp
    expect(pass.gBufferMaterial.uniforms.uBuildingRotCS).toBe(buildingRotCS);
    expect(pass.gBufferMaterial.uniforms.uDeformEnabled).toBe(deformGlobals.enabled);
    expect(pass.gBufferMaterial.uniforms.uDeformBoundsMin).toBe(deformGlobals.boundsMin);
    expect(pass.gBufferMaterial.uniforms.uDeformBoundsMax).toBe(deformGlobals.boundsMax);
    expect(pass.gBufferMaterial.uniforms.uDeformParamsA).toBe(deformGlobals.paramsA);
    expect(pass.gBufferMaterial.uniforms.uDeformParamsB).toBe(deformGlobals.paramsB);
    expect(pass.gBufferMaterial.uniforms.uDeformParamsC).toBe(deformGlobals.paramsC);

    pass.dispose();
    depthTex.dispose();
  });

  it('syncs params, clamps values, converts sun direction to view/screen space, and respects depthNear/depthFar', () => {
    const { pass, depthTex } = createTestPass(800, 600);

    pass.setParams({
      inkOutlineStrength: 0.72,
      inkOutlineColor: '#2a1d3a',
      ssgiBounceStrength: 0.55,
      atmosphereStrength: 0.38,
      atmosphereColor: '#7ea2d6',
      sunDirectionWorld: new THREE.Vector3(-0.6, 0.75, 0.28),
      depthNear: 0.18,
      depthFar: 0.24,
      aoDebugMode: false,
    });

    expect(pass.enabled).toBe(true);
    expect(pass.uniforms.uInkOutlineStrength.value).toBeCloseTo(0.72, 5);
    expect(pass.uniforms.uInkColor.value.getHexString()).toBe('2a1d3a');
    expect(pass.uniforms.uSsgiBounceStrength.value).toBeCloseTo(0.55, 5);
    expect(pass.uniforms.uAtmosphereStrength.value).toBeCloseTo(0.38, 5);
    expect(pass.uniforms.uAtmosphereColor.value.getHexString()).toBe('7ea2d6');
    expect(pass.uniforms.uDepthRange.value.x).toBeCloseTo(0.18, 5);
    expect(pass.uniforms.uDepthRange.value.y).toBeCloseTo(0.24, 5);
    expect(pass.uniforms.uSunDirView.value.length()).toBeCloseTo(1.0, 4);
    expect(pass.uniforms.uSunScreenDir.value.length()).toBeCloseTo(1.0, 4);
    expect(pass.uniforms.uIsOrtho.value).toBe(1);

    // Out-of-range & invalid depth range fallback to safe defaults
    pass.setParams({
      inkOutlineStrength: 2.5,
      inkOutlineColor: '#1f1628',
      ssgiBounceStrength: -0.3,
      atmosphereStrength: Number.NaN,
      atmosphereColor: '#91a8cf',
      sunDirectionWorld: new THREE.Vector3(0, 1, 0),
      depthNear: 0.5,
      depthFar: 0.4,
      aoDebugMode: true,
      isExport: false,
    });

    expect(pass.enabled).toBe(false);
    expect(pass.uniforms.uInkOutlineStrength.value).toBe(1);
    expect(pass.uniforms.uSsgiBounceStrength.value).toBe(0);
    expect(pass.uniforms.uAtmosphereStrength.value).toBe(0);
    expect(pass.uniforms.uDepthRange.value.x).toBeCloseTo(0.32, 5);
    expect(pass.uniforms.uDepthRange.value.y).toBeCloseTo(0.68, 5);

    pass.setSize(1920, 1080);
    expect(pass.uniforms.uResolution.value.x).toBe(1920);
    expect(pass.uniforms.uResolution.value.y).toBe(1080);

    pass.dispose();
    depthTex.dispose();
  });
});

describe('StylizedIllustrationPass — Shader Safety & Feature Contracts', () => {
  it('contains zero NaN pow() hazards across all subpass shaders', () => {
    const { pass, depthTex } = createTestPass();
    const allShaders = [
      pass.gBufferVertexShader,
      pass.gBufferFragmentShader,
      pass.giBlurHFragmentShader,
      pass.giBlurVFragmentShader,
      pass.fragmentShader,
    ];

    for (const src of allShaders) {
      const codeOnly = src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '');
      expect(codeOnly).not.toMatch(/\bpow\s*\(/);
      expect(codeOnly).not.toMatch(/pow\(\s*clamp\([^;]*,\s*0\.0\s*,/);
    }

    pass.dispose();
    depthTex.dispose();
  });

  it('enforces exact alpha-export background bypass, depth-masked GI blur, and all 4 illustration features', () => {
    const { pass, depthTex } = createTestPass();
    const frag = pass.fragmentShader;

    // Critical alpha-export & background safety
    expect(frag).toContain('0.9999');
    expect(frag).toMatch(/rawCenterDepth\s*>=\s*0\.9999[\s\S]*gl_FragColor\s*=\s*center;\s*return;/);
    expect(frag).toContain('gl_FragColor = vec4( col, center.a );');

    // Depth-masked separable GI blur (white vs black export invariance)
    expect(pass.giBlurHFragmentShader).toContain('0.9999');
    expect(pass.giBlurVFragmentShader).toContain('0.9999');

    // G-Buffer supports instancing + shared GPU building deform + deterministic partId
    expect(pass.gBufferVertexShader).toContain('#ifdef USE_INSTANCING');
    expect(pass.gBufferVertexShader).toContain('uDeformEnabled');
    expect(pass.gBufferVertexShader).toContain('bdEvaluateDeform');
    expect(pass.gBufferVertexShader).toContain('bdTransformNormal');
    expect(pass.gBufferFragmentShader).toContain('clamp( vPartId, 0.08, 0.96 )');

    // Feature 1: 6-tap contact shadows + colored SSGI bounce
    expect(frag).toContain('uSunScreenDir');
    expect(frag).toContain('0.0012');
    expect(frag).toContain('0.022');
    expect(frag).toContain('tGiBlur');
    expect(frag).toContain('uSunDirView');

    // Feature 2: World-anchored 3x3 Sobel outlines + convex sunlit gouache ridge catch
    expect(frag).toContain('tNormalId');
    expect(frag).toContain('uInvViewProj');
    expect(frag).toContain('illNoise3');
    expect(frag).toContain('smoothstep( 0.26, 0.78, sobelNormal )');
    expect(frag).toContain('convexity');
    expect(frag).toContain('gouacheRidgeCol');
    expect(frag).toContain('uInkColor');

    // Feature 3: Depth atmospheric aerial perspective
    expect(frag).toContain('uDepthRange');
    expect(frag).toContain('uAtmosphereColor');

    // Feature 4: World-anchored illustration paper tooth
    expect(frag).toContain('0.014');

    pass.dispose();
    depthTex.dispose();
  });
});

describe('StylizedIllustrationPass — Subpass Scheduling, G-Buffer Filtering & Dispose', () => {
  it('skips G-Buffer and GI blur when only atmosphereStrength is active', () => {
    const { pass, scene, depthTex } = createTestPass(640, 480);
    const solidMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial(),
    );
    solidMesh.name = 'solid_wall';
    scene.add(solidMesh);

    pass.setParams({
      inkOutlineStrength: 0,
      inkOutlineColor: '#231b2e',
      ssgiBounceStrength: 0,
      atmosphereStrength: 0.45,
      atmosphereColor: '#8fa8d4',
      sunDirectionWorld: new THREE.Vector3(0.5, 0.7, 0.5),
      aoDebugMode: false,
    });

    const mock = createMockRenderer();
    const readRT = new THREE.WebGLRenderTarget(640, 480);
    const writeRT = new THREE.WebGLRenderTarget(640, 480);

    pass.render(mock.renderer, writeRT, readRT);

    // Only 1 render call: final composite fullscreen quad (no G-Buffer, no GI blur)
    expect(mock.renderCalls.length).toBe(1);
    expect(mock.renderCalls[0].isScene).toBe(false);
    expect(pass.uniforms.uHasGBuffer.value).toBe(0);
    expect(pass.uniforms.uHasGiBlur.value).toBe(0);

    readRT.dispose();
    writeRT.dispose();
    solidMesh.geometry.dispose();
    (solidMesh.material as THREE.Material).dispose();
    pass.dispose();
    depthTex.dispose();
  });

  it('filters helper/shadowCatcher/vfx/transparent/alphaTest/alphaMap meshes in G-Buffer and restores all scene & renderer state even on throw', () => {
    const { pass, scene, depthTex } = createTestPass(512, 512);
    const origBg = new THREE.Color('#ddeeff');
    scene.background = origBg;

    const geo = new THREE.BoxGeometry(1, 1, 1);
    const solidMat = new THREE.MeshStandardMaterial();
    const transMat = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.5 });
    const cutoutMat = new THREE.MeshStandardMaterial({ alphaTest: 0.5 });
    const alphaTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const alphaMapMat = new THREE.MeshStandardMaterial({ alphaMap: alphaTex });

    const solidMesh = new THREE.Mesh(geo, solidMat);
    solidMesh.name = 'solid_roof';

    const alreadyHiddenSolid = new THREE.Mesh(geo, solidMat);
    alreadyHiddenSolid.name = 'already_hidden';
    alreadyHiddenSolid.visible = false;

    const helperObj = new THREE.Mesh(geo, solidMat);
    helperObj.name = 'helper_gizmo';
    helperObj.userData.isHelper = true;

    const shadowObj = new THREE.Mesh(geo, solidMat);
    shadowObj.name = 'shadow_catcher';
    shadowObj.userData.isShadowCatcher = true;

    const vfxObj = new THREE.Mesh(geo, solidMat);
    vfxObj.name = 'vfx_mesh';
    vfxObj.userData.isVfx = true;

    const transMesh = new THREE.Mesh(geo, transMat);
    transMesh.name = 'glass_mesh';

    const leafCard = new THREE.Mesh(geo, cutoutMat);
    leafCard.name = 'foliage_card';

    const alphaMappedMesh = new THREE.Mesh(geo, alphaMapMat);
    alphaMappedMesh.name = 'alpha_map_card';

    const glowSprite = new THREE.Sprite(new THREE.SpriteMaterial());
    glowSprite.name = 'light_glow_sprite';

    scene.add(
      solidMesh,
      alreadyHiddenSolid,
      helperObj,
      shadowObj,
      vfxObj,
      transMesh,
      leafCard,
      alphaMappedMesh,
      glowSprite,
    );

    pass.setParams({
      inkOutlineStrength: 0.65,
      inkOutlineColor: '#231b2e',
      ssgiBounceStrength: 0.4,
      atmosphereStrength: 0.2,
      atmosphereColor: '#8fa8d4',
      sunDirectionWorld: new THREE.Vector3(0.4, 0.8, 0.4),
      aoDebugMode: false,
    });

    const mock = createMockRenderer();
    const readRT = new THREE.WebGLRenderTarget(512, 512);
    const writeRT = new THREE.WebGLRenderTarget(512, 512);

    pass.render(mock.renderer, writeRT, readRT);

    // 4 subpasses: G-Buffer + GI Blur H + GI Blur V + Composite
    expect(mock.renderCalls.length).toBe(4);
    expect(mock.renderCalls[0].isScene).toBe(true);
    expect(mock.renderCalls[0].overrideMaterial).toBe(pass.gBufferMaterial);
    expect(mock.renderCalls[0].background).toBeNull();
    expect(mock.renderCalls[0].visibleNames).toEqual(['solid_roof']);

    // Check G-Buffer target configuration (RGBA8 + NearestFilter + depthBuffer)
    const normalIdRT = mock.renderedTargets[0];
    expect(normalIdRT).not.toBeNull();
    expect(normalIdRT!.width).toBe(512);
    expect(normalIdRT!.height).toBe(512);
    expect(normalIdRT!.texture.minFilter).toBe(THREE.NearestFilter);
    expect(normalIdRT!.texture.magFilter).toBe(THREE.NearestFilter);
    expect(normalIdRT!.depthBuffer).toBe(true);

    // Check quarter-res GI blur targets (128x128, LinearFilter)
    const giTempRT = mock.renderedTargets[1];
    const giBlurRT = mock.renderedTargets[2];
    expect(giTempRT!.width).toBe(128);
    expect(giTempRT!.height).toBe(128);
    expect(giTempRT!.texture.minFilter).toBe(THREE.LinearFilter);
    expect(giBlurRT!.width).toBe(128);
    expect(giBlurRT!.height).toBe(128);

    // All state restored after render
    expect(scene.overrideMaterial).toBeNull();
    expect(scene.background).toBe(origBg);
    expect(mock.renderer.autoClear).toBe(true);
    expect(mock.getClearState().color.getHex()).toBe(0x112233);
    expect(mock.getClearState().alpha).toBeCloseTo(0.75, 5);
    expect(solidMesh.visible).toBe(true);
    expect(alreadyHiddenSolid.visible).toBe(false);
    expect(helperObj.visible).toBe(true);
    expect(shadowObj.visible).toBe(true);
    expect(vfxObj.visible).toBe(true);
    expect(transMesh.visible).toBe(true);
    expect(leafCard.visible).toBe(true);
    expect(alphaMappedMesh.visible).toBe(true);
    expect(glowSprite.visible).toBe(true);

    // Verify finally block restores everything even when renderer.render throws
    const failingMock = createMockRenderer({ throwOnSceneRender: true });
    expect(() => pass.render(failingMock.renderer, writeRT, readRT)).toThrow(
      'simulated WebGL failure',
    );
    expect(scene.overrideMaterial).toBeNull();
    expect(scene.background).toBe(origBg);
    expect(failingMock.renderer.autoClear).toBe(true);
    expect(helperObj.visible).toBe(true);
    expect(leafCard.visible).toBe(true);
    expect(alreadyHiddenSolid.visible).toBe(false);

    // Verify setSize resizes allocated targets cleanly and dispose() is idempotent
    pass.setSize(1024, 768);
    expect(normalIdRT!.width).toBe(1024);
    expect(normalIdRT!.height).toBe(768);
    expect(giTempRT!.width).toBe(256);
    expect(giTempRT!.height).toBe(192);

    pass.dispose();
    expect(() => pass.dispose()).not.toThrow();

    readRT.dispose();
    writeRT.dispose();
    geo.dispose();
    solidMat.dispose();
    transMat.dispose();
    cutoutMat.dispose();
    alphaMapMat.dispose();
    alphaTex.dispose();
    glowSprite.material.dispose();
    depthTex.dispose();
  });
});
