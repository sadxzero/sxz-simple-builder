import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  captureSquareAlphaPNG,
  compositeBloomIntoStraightAlpha,
  compositeCleanAlphaBuffer,
  compositeToneMappedBloomIntoStraightAlpha,
  computeExportFrameRect,
  computeTightProjectedAutoFit,
  validateExportResolution,
} from '../src/engine/AlphaExporter';
import {
  CameraRig,
  createLockedOrthoCamera,
  restoreLockedCameraPose,
} from '../src/engine/CameraRig';
import { LightingRig } from '../src/engine/LightingRig';
import { SelectiveBloomPass } from '../src/engine/SelectiveBloomPass';
import { StylizedIllustrationPass } from '../src/engine/StylizedIllustrationPass';
import { clearParsedGltfCache } from '../src/engine/geometry/primitives';
import {
  clearSharedPbrCache,
  createSharedTexturePool,
  disposeSharedTexturePool,
} from '../src/engine/StylizedMaterials';
import {
  clearPBRImageCache,
  computeBasePBRFromRGBA,
} from '../src/engine/TexturePBRGenerator';

describe('AlphaExporter clean straight-alpha extraction', () => {
  it('recovers exact opaque, transparent, and soft semi-transparent lavender shadow pixels with zero fringe', () => {
    // 3 pixels: opaque cream (240,220,200,a=1), soft lavender shadow (138,123,168,a=0.25), pure empty (a=0)
    const onBlack = new Uint8ClampedArray([
      240, 220, 200, 255,
      35, 31, 42, 255,
      0, 0, 0, 255,
    ]);
    const onWhite = new Uint8ClampedArray([
      240, 220, 200, 255,
      226, 222, 233, 255,
      255, 255, 255, 255,
    ]);
    const out = compositeCleanAlphaBuffer(onWhite, onBlack, 3, 1);

    // Pixel 0: opaque cream
    expect(out[0]).toBe(240);
    expect(out[1]).toBe(220);
    expect(out[2]).toBe(200);
    expect(out[3]).toBe(255);

    // Pixel 1: ~25% lavender shadow recovered cleanly
    expect(out[7]).toBeGreaterThanOrEqual(58);
    expect(out[7]).toBeLessThanOrEqual(70);
    expect(out[6]).toBeGreaterThan(out[4]); // lavender has higher B than R

    // Pixel 2: fully transparent
    expect(out[11]).toBe(0);
  });

  it('handles AgX-calibrated whiteRef (< 255) so empty sky extracts to exact zero alpha', () => {
    // Under AgX tone mapping, linear white (1,1,1) tone-maps to ~215 in sRGB.
    const agxWhite = 215;
    const onBlack = new Uint8ClampedArray([
      210, 190, 165, 255, // opaque pixel
      0, 0, 0, 255, // empty background
    ]);
    const onWhite = new Uint8ClampedArray([
      210, 190, 165, 255, // opaque pixel unchanged on white
      agxWhite, agxWhite, agxWhite, 255, // empty background under AgX
    ]);
    const out = compositeCleanAlphaBuffer(onWhite, onBlack, 2, 1, agxWhite);

    expect(out[0]).toBe(210);
    expect(out[3]).toBe(255);
    expect(out[7]).toBe(0);
  });

  it('accepts strictly 512, 1024, and 2048 square resolutions', () => {
    expect(validateExportResolution(512)).toBe(512);
    expect(validateExportResolution(1024)).toBe(1024);
    expect(validateExportResolution(2048)).toBe(2048);
    expect(() => validateExportResolution(777 as never)).toThrow();
    expect(() => validateExportResolution(0 as never)).toThrow();
  });

  it('frames tall spire + wide plinth tightly in 1:1 square without inflating phantom sky corners', () => {
    const root = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(6, 0.5, 4));
    base.position.set(0, 0.25, 0);
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.4, 5.5, 12));
    tower.position.set(-0.9, 3.25, -1.2);
    root.add(base, tower);

    const cam = createLockedOrthoCamera(1, 10);
    const fit = computeTightProjectedAutoFit(root, cam, {
      aspect: 1,
      marginRatio: 0.08,
      includeGroundShadow: true,
      sunDirection: new THREE.Vector3(-0.5, 0.72, 0.45).normalize(),
    });

    restoreLockedCameraPose(cam, fit.target, 100);
    const half = fit.frustumHeight / 2;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.updateProjectionMatrix();

    // Spire tip should sit near the upper edge (NDC y ~ 0.65..0.88, NOT pushed down by phantom sky corners!)
    const spireTop = new THREE.Vector3(-0.9, 6.0, -1.2).project(cam);
    expect(spireTop.y).toBeGreaterThan(0.65);
    expect(spireTop.y).toBeLessThanOrEqual(0.86);
  });

  it('respects rotated buildingRoot and excludes invisible cached child groups in auto-fit (isometric & trimetric)', () => {
    const root = new THREE.Group();
    const visibleGroup = new THREE.Group();
    const wall = new THREE.Mesh(new THREE.BoxGeometry(4, 2, 1));
    wall.position.set(0, 1, 0);
    visibleGroup.add(wall);

    // Hidden cached group far away must NOT inflate frustum!
    const hiddenGroup = new THREE.Group();
    hiddenGroup.visible = false;
    const farProp = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
    farProp.position.set(50, 20, 50);
    hiddenGroup.add(farProp);

    root.add(visibleGroup, hiddenGroup);
    root.rotation.y = Math.PI / 2; // 90 deg whole-building Y rotation
    root.updateMatrixWorld(true);

    const isoCam = createLockedOrthoCamera(1, 10, new THREE.Vector3(0, 0, 0), 100, 'isometric');
    const fit = computeTightProjectedAutoFit(root, isoCam, {
      aspect: 1,
      marginRatio: 0.08,
      includeGroundShadow: false,
    });

    // Frustum must tightly fit the 4x2x1 rotated wall (< 10), NOT the hidden far prop at (50, 20, 50)!
    expect(fit.frustumHeight).toBeLessThan(10);
    expect(fit.target.length()).toBeLessThan(5);
  });

  it('computes exact 1:1 export viewfinder rect matching AlphaExporter in viewport, locked autofit, zoomed/panned autofit, and unlocked fallback modes', () => {
    const root = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(4, 0.5, 3));
    base.position.set(0, 0.25, 0);
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.35, 4.2, 10));
    spire.position.set(-0.6, 2.6, -0.4);
    root.add(base, spire);
    root.updateMatrixWorld(true);

    const vw = 1280;
    const vh = 720;
    const aspect = vw / vh;
    const sunDir = new THREE.Vector3(-0.5, 0.72, 0.45).normalize();
    const liveTarget = new THREE.Vector3(0, 1.5, 0);
    const liveCam = createLockedOrthoCamera(aspect, 10, liveTarget, 100, 'trimetric_25_50');

    // 1. Viewport framing -> exact centered square Math.min(vw, vh), innerMarginPx = 0
    const viewportRect = computeExportFrameRect({
      buildingRoot: root,
      liveCamera: liveCam,
      liveTarget,
      livePreset: 'trimetric_25_50',
      isCameraLocked: true,
      sunDirection: sunDir,
      viewportWidth: vw,
      viewportHeight: vh,
      options: {
        resolution: 1024,
        includeGroundShadow: true,
        framing: 'viewport',
        marginRatio: 0.08,
        enforceLockedAngle: true,
      },
    });
    expect(viewportRect).not.toBeNull();
    expect(viewportRect!.size).toBe(720);
    expect(viewportRect!.x).toBeCloseTo((1280 - 720) / 2, 4);
    expect(viewportRect!.y).toBeCloseTo(0, 4);
    expect(viewportRect!.innerMarginPx).toBe(0);
    expect(viewportRect!.cameraMatchesExport).toBe(true);

    // 2. Autofit locked framing -> normalized projection of EVERY test vertex inside viewfinder matches export camera 1:1!
    const autofitRect = computeExportFrameRect({
      buildingRoot: root,
      liveCamera: liveCam,
      liveTarget,
      livePreset: 'trimetric_25_50',
      isCameraLocked: true,
      sunDirection: sunDir,
      viewportWidth: vw,
      viewportHeight: vh,
      options: {
        resolution: 1024,
        includeGroundShadow: true,
        framing: 'autofit',
        marginRatio: 0.08,
        enforceLockedAngle: true,
      },
    });
    expect(autofitRect).not.toBeNull();
    expect(autofitRect!.cameraMatchesExport).toBe(true);
    expect(autofitRect!.innerMarginPx).toBeCloseTo(autofitRect!.size * 0.08, 4);

    // Compare against AlphaExporter's exact export camera!
    const exportCam = createLockedOrthoCamera(1, 10, liveTarget, 100, 'trimetric_25_50');
    const fit = computeTightProjectedAutoFit(root, exportCam, {
      aspect: 1,
      marginRatio: 0.08,
      includeGroundShadow: true,
      sunDirection: sunDir,
    });
    restoreLockedCameraPose(exportCam, fit.target, 100, 'trimetric_25_50');
    const half = fit.frustumHeight / 2;
    exportCam.left = -half;
    exportCam.right = half;
    exportCam.top = half;
    exportCam.bottom = -half;
    exportCam.updateProjectionMatrix();

    const samplePoints = [
      new THREE.Vector3(-0.6, 4.7, -0.4), // spire tip
      new THREE.Vector3(2, 0, 1.5), // front-right plinth corner
      new THREE.Vector3(-2, 0.5, -1.5), // back-left plinth corner
    ];
    for (const pt of samplePoints) {
      const expNdc = pt.clone().project(exportCam);
      const expU = expNdc.x * 0.5 + 0.5;
      const expV = 0.5 - expNdc.y * 0.5;

      const liveNdc = pt.clone().project(liveCam);
      const livePxX = (liveNdc.x * 0.5 + 0.5) * vw;
      const livePxY = (0.5 - liveNdc.y * 0.5) * vh;

      const vfU = (livePxX - autofitRect!.x) / autofitRect!.size;
      const vfV = (livePxY - autofitRect!.y) / autofitRect!.size;

      expect(vfU).toBeCloseTo(expU, 4);
      expect(vfV).toBeCloseTo(expV, 4);
    }

    // 3. Zooming & panning in locked mode scales viewfinder size by zoom and tracks building seamlessly!
    liveCam.zoom = 1.75;
    liveCam.updateProjectionMatrix();
    const pannedTarget = new THREE.Vector3(1.2, 0.8, -0.5);
    restoreLockedCameraPose(liveCam, pannedTarget, 100, 'trimetric_25_50');

    const zoomedRect = computeExportFrameRect({
      buildingRoot: root,
      liveCamera: liveCam,
      liveTarget: pannedTarget,
      livePreset: 'trimetric_25_50',
      isCameraLocked: true,
      sunDirection: sunDir,
      viewportWidth: vw,
      viewportHeight: vh,
      options: {
        resolution: 1024,
        includeGroundShadow: true,
        framing: 'autofit',
        marginRatio: 0.08,
        enforceLockedAngle: true,
      },
    });
    expect(zoomedRect).not.toBeNull();
    expect(zoomedRect!.size).toBeCloseTo(autofitRect!.size * 1.75, 3);
    expect(zoomedRect!.x).not.toBeCloseTo(autofitRect!.x, 1);

    // Spire tip STILL maps to the exact same normalized coordinate inside zoomedRect!
    const spireLiveNdc = new THREE.Vector3(-0.6, 4.7, -0.4).project(liveCam);
    const spireExpNdc = new THREE.Vector3(-0.6, 4.7, -0.4).project(exportCam);
    expect(((spireLiveNdc.x * 0.5 + 0.5) * vw - zoomedRect!.x) / zoomedRect!.size).toBeCloseTo(
      spireExpNdc.x * 0.5 + 0.5,
      4,
    );
    expect(((0.5 - spireLiveNdc.y * 0.5) * vh - zoomedRect!.y) / zoomedRect!.size).toBeCloseTo(
      0.5 - spireExpNdc.y * 0.5,
      4,
    );

    // 4. Unlocked camera with enforceLockedAngle = true -> centered 1:1 fallback & cameraMatchesExport = false
    const unlockedFallback = computeExportFrameRect({
      buildingRoot: root,
      liveCamera: liveCam,
      liveTarget: pannedTarget,
      livePreset: 'trimetric_25_50',
      isCameraLocked: false,
      sunDirection: sunDir,
      viewportWidth: vw,
      viewportHeight: vh,
      options: {
        resolution: 1024,
        includeGroundShadow: true,
        framing: 'autofit',
        marginRatio: 0.08,
        enforceLockedAngle: true,
      },
    });
    expect(unlockedFallback).not.toBeNull();
    expect(unlockedFallback!.cameraMatchesExport).toBe(false);
    expect(unlockedFallback!.size).toBe(720);
    expect(unlockedFallback!.x).toBeCloseTo((1280 - 720) / 2, 4);
    expect(unlockedFallback!.y).toBeCloseTo(0, 4);
    expect(unlockedFallback!.innerMarginPx).toBeCloseTo(720 * 0.08, 4);

    // 5. Unlocked camera with enforceLockedAngle = false -> tracks building at live angle with cameraMatchesExport = true
    const unlockedFree = computeExportFrameRect({
      buildingRoot: root,
      liveCamera: liveCam,
      liveTarget: pannedTarget,
      livePreset: 'trimetric_25_50',
      isCameraLocked: false,
      sunDirection: sunDir,
      viewportWidth: vw,
      viewportHeight: vh,
      options: {
        resolution: 1024,
        includeGroundShadow: true,
        framing: 'autofit',
        marginRatio: 0.08,
        enforceLockedAngle: false,
      },
    });
    expect(unlockedFree).not.toBeNull();
    expect(unlockedFree!.cameraMatchesExport).toBe(true);
    expect(unlockedFree!.size).toBeCloseTo(zoomedRect!.size, 3);

    // 6. Invalid viewport dimensions return null cleanly
    expect(
      computeExportFrameRect({
        buildingRoot: root,
        liveCamera: liveCam,
        liveTarget: pannedTarget,
        livePreset: 'trimetric_25_50',
        isCameraLocked: true,
        viewportWidth: 0,
        viewportHeight: vh,
        options: {
          resolution: 1024,
          includeGroundShadow: true,
          framing: 'autofit',
          marginRatio: 0.08,
          enforceLockedAngle: true,
        },
      }),
    ).toBeNull();
  });

  it('preserves pending renderer.shadowMap.needsUpdate across the empty white-reference render pass', async () => {
    const prevDocument = globalThis.document;
    const prevImageData = globalThis.ImageData;
    const size = 512;
    const whitePixel = new Uint8ClampedArray(size * size * 4).fill(255);
    const makeCanvas = () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage: () => {},
        clearRect: () => {},
        getImageData: () => ({ data: whitePixel }),
        putImageData: () => {},
      }),
      toDataURL: () => 'data:image/png;base64,stub',
    });

    (globalThis as unknown as { document: unknown }).document = {
      createElement: () => makeCanvas(),
    };
    (globalThis as unknown as { ImageData: unknown }).ImageData = class {
      public data: Uint8ClampedArray;
      public width: number;
      public height: number;
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    };

    try {
      const scene = new THREE.Scene();
      // Simulate checkerboard texture backdrop (not instanceof THREE.Color!)
      scene.background = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      const lightingRig = new LightingRig(scene);
      const bloomPass = new SelectiveBloomPass(size, size);
      bloomPass.setBackdropColor(new THREE.Color('#d8dce3'));
      const buildingRoot = new THREE.Group();
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
      buildingRoot.add(mesh);
      scene.add(buildingRoot);

      const cam = createLockedOrthoCamera(1, 10);
      const cameraRig = {
        camera: cam,
        controls: { target: new THREE.Vector3(0, 1, 0) },
        distance: 100,
        preset: 'trimetric_25_50' as const,
        capturePose: () => ({}),
        restorePose: () => {},
        setAspect: () => {},
        setFrustumHeight: () => {},
      } as unknown as CameraRig;

      const renderer = {
        domElement: {},
        shadowMap: { needsUpdate: true },
        getClearColor: (target: THREE.Color) => target.set(0xffffff),
        getClearAlpha: () => 1,
        getPixelRatio: () => 1,
        getSize: (target: THREE.Vector2) => target.set(size, size),
        setClearColor: () => {},
        setPixelRatio: () => {},
        setSize: () => {},
      } as unknown as THREE.WebGLRenderer;

      const renderSnapshots: Array<{ buildingVisible: boolean; shadowNeedsUpdate: boolean }> = [];
      const composer = {
        setPixelRatio: () => {},
        setSize: () => {},
        render: () => {
          renderSnapshots.push({
            buildingVisible: buildingRoot.visible,
            shadowNeedsUpdate: renderer.shadowMap.needsUpdate,
          });
          // Simulate Three.js consuming shadowMap.needsUpdate on render
          renderer.shadowMap.needsUpdate = false;
        },
      } as unknown as import('three/examples/jsm/postprocessing/EffectComposer.js').EffectComposer;

      await captureSquareAlphaPNG({
        renderer,
        composer,
        scene,
        cameraRig,
        lightingRig,
        buildingRoot,
        helpersToHide: [],
        bloomPass,
        options: {
          resolution: 512,
          includeGroundShadow: true,
          framing: 'autofit',
          marginRatio: 0.08,
          enforceLockedAngle: true,
        },
      });

      // Render 0: empty white-ref frame (building hidden) MUST NOT consume needsUpdate
      // Render 1: beautyOnWhite (building visible) MUST receive needsUpdate = true
      expect(renderSnapshots.length).toBeGreaterThanOrEqual(4);
      expect(renderSnapshots[0]).toEqual({ buildingVisible: false, shadowNeedsUpdate: false });
      expect(renderSnapshots[1]).toEqual({ buildingVisible: true, shadowNeedsUpdate: true });
      expect(renderSnapshots[2]).toEqual({ buildingVisible: true, shadowNeedsUpdate: false });

      // Checkerboard backdrop suppression color on bloomPass MUST be preserved after export!
      const restoredBg = bloomPass.getBackdropColor();
      expect(restoredBg).not.toBeNull();
      expect('#' + restoredBg!.getHexString()).toBe('#d8dce3');
      expect(bloomPass.enabled).toBe(true);
      expect(bloomPass.bloomOnly).toBe(false);

      bloomPass.dispose();
      (scene.background as THREE.Texture).dispose();
      lightingRig.dispose();
      mesh.geometry.dispose();
    } finally {
      (globalThis as unknown as { document: unknown }).document = prevDocument;
      (globalThis as unknown as { ImageData: unknown }).ImageData = prevImageData;
    }
  });

  it('composites HDR bloom onto straight-alpha buffer with exact alpha === 0 on empty sky and zero dark fringe on glowing halos', () => {
    // Pixel 0: empty sky (base a=0, bloom=0) -> stays strictly (0,0,0,0)
    // Pixel 1: luminous golden bloom halo over transparent sky (base a=0, bloom=(128,64,0)) -> alpha=128, straight RGB=(255,128,0)
    // Pixel 2: opaque wall pixel with warm bloom boost (base=(200,180,140,255), bloom=(60,40,10)) -> RGB=(255,220,150,255)
    // Pixel 3: semi-transparent glass edge with warm bloom (base=(200,150,50,128), bloom=(100,50,0)) -> smooth alpha & unpremultiplied RGB
    const base = new Uint8ClampedArray([
      0, 0, 0, 0,
      0, 0, 0, 0,
      200, 180, 140, 255,
      200, 150, 50, 128,
    ]);
    const bloom = new Uint8ClampedArray([
      0, 0, 0, 255,
      128, 64, 0, 255,
      60, 40, 10, 255,
      100, 50, 0, 255,
    ]);

    const out = compositeBloomIntoStraightAlpha(base, bloom, 4, 1);

    // Pixel 0: 100% halo-free empty sky
    expect(out[0]).toBe(0);
    expect(out[1]).toBe(0);
    expect(out[2]).toBe(0);
    expect(out[3]).toBe(0);

    // Pixel 1: bloom over transparent sky preserves full golden hue without dark fringe!
    expect(out[4]).toBe(255);
    expect(out[5]).toBeGreaterThanOrEqual(126);
    expect(out[5]).toBeLessThanOrEqual(129);
    expect(out[6]).toBe(0);
    expect(out[7]).toBe(128);

    // Pixel 2: opaque pixel adds bloom and stays opaque
    expect(out[8]).toBe(255);
    expect(out[9]).toBe(220);
    expect(out[10]).toBe(150);
    expect(out[11]).toBe(255);

    // Pixel 3: semi-transparent edge smoothly increases alpha and keeps warm straight color
    expect(out[15]).toBeGreaterThan(128);
    expect(out[15]).toBeLessThanOrEqual(255);
    expect(out[12]).toBeGreaterThan(220);
    expect(out[13]).toBeGreaterThan(out[14]);
  });

  it('compositeToneMappedBloomIntoStraightAlpha matches live viewport AgX+bloom bit-for-bit on opaque pixels with clean transparent halos', () => {
    // 4 pixels:
    // 0: empty sky (base a=0, no bloom, 1-bit dither noise=1) -> exact (0,0,0,0)
    // 1: opaque sunlit window (base a=255, nb=(210,190,150), wb=(224,205,168)) -> EXACT wb=(224,205,168,255) (no sRGB blowout!)
    // 2: empty sky with warm bloom halo outside window (base a=0, nb=(0,0,0), wb=(100,60,10)) -> alpha=100, straight RGB=(255,153,26)
    // 3: lavender ground shadow with no bloom (base=(138,123,168,64), nb=(35,31,42), wb=(35,31,42)) -> preserved exactly!
    const baseStraight = new Uint8ClampedArray([
      0, 0, 0, 0,
      210, 190, 150, 255,
      0, 0, 0, 0,
      138, 123, 168, 64,
    ]);
    const noBloomOnBlack = new Uint8ClampedArray([
      0, 0, 0, 255,
      210, 190, 150, 255,
      0, 0, 0, 255,
      35, 31, 42, 255,
    ]);
    const withBloomOnBlack = new Uint8ClampedArray([
      1, 1, 1, 255,
      224, 205, 168, 255,
      100, 60, 10, 255,
      35, 31, 42, 255,
    ]);

    const out = compositeToneMappedBloomIntoStraightAlpha(
      baseStraight,
      noBloomOnBlack,
      withBloomOnBlack,
      4,
      1,
    );

    // Pixel 0: exact clean alpha = 0 despite 1-bit noise
    expect(Array.from(out.slice(0, 4))).toEqual([0, 0, 0, 0]);
    // Pixel 1: bit-for-bit identical to live viewport AgX+bloom!
    expect(Array.from(out.slice(4, 8))).toEqual([224, 205, 168, 255]);
    // Pixel 2: smooth golden bloom halo over transparent sky (unpremultiplied straight RGB)
    expect(out[8]).toBe(255);
    expect(out[9]).toBeGreaterThanOrEqual(152);
    expect(out[9]).toBeLessThanOrEqual(154);
    expect(out[11]).toBe(100);
    // Pixel 3: lavender ground shadow untouched
    expect(Array.from(out.slice(12, 16))).toEqual([138, 123, 168, 64]);
  });

  it('compositeCleanAlphaBuffer pairs clean matte alpha with stylizedOnBlack without dark halo or low-alpha blowout', () => {
    // 4 pixels (whiteRef = 200 for exact arithmetic):
    // 0: empty sky (matteW=200, matteB=0, stylizedB=0) -> (0,0,0,0)
    // 1: opaque interior with ink crease (matteW=200, matteB=200, stylizedB=(80,68,94)) -> (80,68,94,255)
    // 2: 50% MSAA silhouette edge darkened by ink (matteB=(100,90,80), matteW=(200,190,180) => alpha=0.5, stylizedB=(35,28,44))
    //    -> alpha~128 (NOT inflated to 255!), straight ink RGB=(70,56,88)
    // 3: 25% MSAA edge brightened by atmosphere/SSGI (matteB=(50,45,40), matteW=(200,195,190) => alpha=0.25, stylizedB=(80,75,70))
    //    -> alpha~64, straight RGB=(230,210,190) (NO white blowout to 255!)
    const matteWhite = new Uint8ClampedArray([
      200, 200, 200, 255,
      200, 180, 160, 255,
      200, 190, 180, 255,
      200, 195, 190, 255,
    ]);
    const matteBlack = new Uint8ClampedArray([
      0, 0, 0, 255,
      200, 180, 160, 255,
      100, 90, 80, 255,
      50, 45, 40, 255,
    ]);
    const stylizedBlack = new Uint8ClampedArray([
      0, 0, 0, 255,
      80, 68, 94, 255,
      35, 28, 44, 255,
      80, 75, 70, 255,
    ]);

    const out = compositeCleanAlphaBuffer(
      matteWhite,
      matteBlack,
      4,
      1,
      200,
      stylizedBlack,
    );

    // Pixel 0: exact transparent sky
    expect(Array.from(out.slice(0, 4))).toEqual([0, 0, 0, 0]);
    // Pixel 1: exact stylized opaque pixel
    expect(Array.from(out.slice(4, 8))).toEqual([80, 68, 94, 255]);
    // Pixel 2: smooth 50% alpha with clean unpremultiplied ink color
    expect(out[11]).toBeGreaterThanOrEqual(126);
    expect(out[11]).toBeLessThanOrEqual(129);
    expect(out[8]).toBe(70);
    expect(out[9]).toBe(56);
    expect(out[10]).toBe(88);
    // Pixel 3: smooth 25% alpha with un-amplified atmosphere/SSGI brightening (no 255 blowout)
    expect(out[15]).toBeGreaterThanOrEqual(63);
    expect(out[15]).toBeLessThanOrEqual(65);
    expect(out[12]).toBe(230);
    expect(out[13]).toBe(210);
    expect(out[14]).toBe(190);
  });

  it('StylizedIllustrationPass alphaMatteMode bypasses ink/SSGI/atmosphere/paperTooth and restores enabled state cleanly', () => {
    const scene = new THREE.Scene();
    const solid = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial(),
    );
    solid.name = 'solid_cube';
    scene.add(solid);

    const cam = createLockedOrthoCamera(1, 10);
    const depthTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const pass = new StylizedIllustrationPass(
      512,
      512,
      scene,
      cam,
      () => depthTex,
      { value: new THREE.Vector2(1, 0) },
      {
        enabled: { value: 0 },
        boundsMin: { value: new THREE.Vector3(-2, 0, -2) },
        boundsMax: { value: new THREE.Vector3(2, 4, 2) },
        paramsA: { value: new THREE.Vector4(0, 0, 0, 0) },
        paramsB: { value: new THREE.Vector4(0, 0, 0, 0) },
        paramsC: { value: new THREE.Vector4(0, 0, 0, 1) },
      },
    );

    pass.setParams({
      inkOutlineStrength: 0.75,
      inkOutlineColor: '#231b2e',
      ssgiBounceStrength: 0.55,
      atmosphereStrength: 0.4,
      atmosphereColor: '#8fa8d4',
      sunDirectionWorld: new THREE.Vector3(0.45, 0.72, 0.53),
      aoDebugMode: false,
    });

    expect(pass.enabled).toBe(true);
    expect(pass.alphaMatteMode).toBe(false);
    expect(pass.uniforms.uAlphaMatteMode.value).toBe(0);
    expect(pass.fragmentShader).toMatch(/uAlphaMatteMode\s*>\s*0\.5[\s\S]*gl_FragColor\s*=\s*center;\s*return;/);

    pass.setAlphaMatteMode(true);
    expect(pass.alphaMatteMode).toBe(true);
    expect(pass.enabled).toBe(false);
    expect(pass.uniforms.uAlphaMatteMode.value).toBe(1);

    // Idempotent second enable must not overwrite saved enabled state
    pass.setAlphaMatteMode(true);

    // Direct render() in alphaMatteMode skips G-Buffer and GI blur (single passthrough quad)
    let renderCount = 0;
    const mockRenderer = {
      autoClear: true,
      setRenderTarget: () => {},
      getClearColor: (t: THREE.Color) => t.set(0x000000),
      getClearAlpha: () => 1,
      setClearColor: () => {},
      clear: () => {},
      render: () => {
        renderCount++;
      },
    } as unknown as THREE.WebGLRenderer;
    const readRT = new THREE.WebGLRenderTarget(256, 256);
    const writeRT = new THREE.WebGLRenderTarget(256, 256);
    pass.render(mockRenderer, writeRT, readRT);
    expect(renderCount).toBe(1);
    expect(pass.uniforms.uHasGBuffer.value).toBe(0);
    expect(pass.uniforms.uHasGiBlur.value).toBe(0);

    // Disabling alphaMatteMode restores pass.enabled = true cleanly
    pass.setAlphaMatteMode(false);
    expect(pass.alphaMatteMode).toBe(false);
    expect(pass.enabled).toBe(true);
    expect(pass.uniforms.uAlphaMatteMode.value).toBe(0);

    readRT.dispose();
    writeRT.dispose();
    pass.dispose();
    depthTex.dispose();
    solid.geometry.dispose();
    (solid.material as THREE.Material).dispose();
  });

  it('captureSquareAlphaPNG isolates StylizedIllustrationPass during white/black matte pair and renders full stylized pass over black', async () => {
    const prevDocument = globalThis.document;
    const prevImageData = globalThis.ImageData;
    const size = 512;
    const fillBuf = new Uint8ClampedArray(size * size * 4).fill(215);
    const makeCanvas = () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage: () => {},
        clearRect: () => {},
        getImageData: () => ({ data: fillBuf }),
        putImageData: () => {},
      }),
      toDataURL: () => 'data:image/png;base64,stub',
    });

    (globalThis as unknown as { document: unknown }).document = {
      createElement: () => makeCanvas(),
    };
    (globalThis as unknown as { ImageData: unknown }).ImageData = class {
      public data: Uint8ClampedArray;
      public width: number;
      public height: number;
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    };

    try {
      const scene = new THREE.Scene();
      const lightingRig = new LightingRig(scene);
      const cam = createLockedOrthoCamera(1, 10);
      const depthTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      const illustrationPass = new StylizedIllustrationPass(
        size,
        size,
        scene,
        cam,
        () => depthTex,
        { value: new THREE.Vector2(1, 0) },
        {
          enabled: { value: 0 },
          boundsMin: { value: new THREE.Vector3(-2, 0, -2) },
          boundsMax: { value: new THREE.Vector3(2, 4, 2) },
          paramsA: { value: new THREE.Vector4(0, 0, 0, 0) },
          paramsB: { value: new THREE.Vector4(0, 0, 0, 0) },
          paramsC: { value: new THREE.Vector4(0, 0, 0, 1) },
        },
      );
      illustrationPass.setParams({
        inkOutlineStrength: 0.65,
        inkOutlineColor: '#231b2e',
        ssgiBounceStrength: 0.45,
        atmosphereStrength: 0.3,
        atmosphereColor: '#8fa8d4',
        sunDirectionWorld: new THREE.Vector3(0.45, 0.72, 0.53),
        aoDebugMode: false,
        isExport: true,
      });

      const bloomPass = new SelectiveBloomPass(size, size);
      bloomPass.enabled = true;

      const buildingRoot = new THREE.Group();
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
      buildingRoot.add(mesh);
      scene.add(buildingRoot);

      const cameraRig = {
        camera: cam,
        controls: { target: new THREE.Vector3(0, 1, 0) },
        distance: 100,
        preset: 'trimetric_25_50' as const,
        capturePose: () => ({}),
        restorePose: () => {},
        setAspect: () => {},
        setFrustumHeight: () => {},
      } as unknown as CameraRig;

      const renderer = {
        domElement: {},
        shadowMap: { needsUpdate: false },
        getClearColor: (target: THREE.Color) => target.set(0xffffff),
        getClearAlpha: () => 1,
        getPixelRatio: () => 1,
        getSize: (target: THREE.Vector2) => target.set(size, size),
        setClearColor: () => {},
        setPixelRatio: () => {},
        setSize: () => {},
      } as unknown as THREE.WebGLRenderer;

      const calls: Array<{
        buildingVisible: boolean;
        bgHex: number | null;
        illustrationAlphaMatte: boolean;
        illustrationEnabled: boolean;
        bloomEnabled: boolean;
      }> = [];

      const composer = {
        setPixelRatio: () => {},
        setSize: () => {},
        render: () => {
          calls.push({
            buildingVisible: buildingRoot.visible,
            bgHex: scene.background instanceof THREE.Color ? scene.background.getHex() : null,
            illustrationAlphaMatte: illustrationPass.alphaMatteMode,
            illustrationEnabled: illustrationPass.enabled,
            bloomEnabled: bloomPass.enabled,
          });
        },
      } as unknown as import('three/examples/jsm/postprocessing/EffectComposer.js').EffectComposer;

      await captureSquareAlphaPNG({
        renderer,
        composer,
        scene,
        cameraRig,
        lightingRig,
        buildingRoot,
        helpersToHide: [],
        bloomPass,
        illustrationPass,
        options: {
          resolution: 512,
          includeGroundShadow: true,
          framing: 'autofit',
          marginRatio: 0.08,
          enforceLockedAngle: true,
        },
      });

      // 0: whiteRef (matte-safe), 1: matteOnWhite, 2: matteOnBlack, 3: stylizedOnBlack, 4: bloomOnBlack, 5: finally restore
      expect(calls.length).toBe(6);
      expect(calls[0]).toEqual({
        buildingVisible: false,
        bgHex: 0xffffff,
        illustrationAlphaMatte: true,
        illustrationEnabled: false,
        bloomEnabled: false,
      });
      expect(calls[1]).toEqual({
        buildingVisible: true,
        bgHex: 0xffffff,
        illustrationAlphaMatte: true,
        illustrationEnabled: false,
        bloomEnabled: false,
      });
      expect(calls[2]).toEqual({
        buildingVisible: true,
        bgHex: 0x000000,
        illustrationAlphaMatte: true,
        illustrationEnabled: false,
        bloomEnabled: false,
      });
      expect(calls[3]).toEqual({
        buildingVisible: true,
        bgHex: 0x000000,
        illustrationAlphaMatte: false,
        illustrationEnabled: true,
        bloomEnabled: false,
      });
      expect(calls[4]).toEqual({
        buildingVisible: true,
        bgHex: 0x000000,
        illustrationAlphaMatte: false,
        illustrationEnabled: true,
        bloomEnabled: true,
      });

      // State fully restored in finally
      expect(illustrationPass.alphaMatteMode).toBe(false);
      expect(illustrationPass.enabled).toBe(true);
      expect(bloomPass.enabled).toBe(true);

      illustrationPass.dispose();
      bloomPass.dispose();
      depthTex.dispose();
      lightingRig.dispose();
      mesh.geometry.dispose();
    } finally {
      (globalThis as unknown as { document: unknown }).document = prevDocument;
      (globalThis as unknown as { ImageData: unknown }).ImageData = prevImageData;
    }
  });

  it('prefix-based 3-layer cache invalidation clears only matching URLs and disposes GPU resources', () => {
    const pool = createSharedTexturePool();
    let disposedA = 0;
    let disposedB = 0;
    const makeBundle = (url: string, onDispose: () => void) => ({
      url,
      albedoCanvas: {} as HTMLCanvasElement,
      albedoTexture: { dispose: onDispose } as unknown as THREE.CanvasTexture,
      pbr: { dispose: onDispose } as unknown as import('../src/engine/TexturePBRGenerator').GeneratedPBRTextures,
      roughnessLevel: 0.84,
      roughnessContrast: 1.0,
      repeatX: 1,
      repeatY: 1,
      offsetX: 0,
      offsetY: 0,
      rotation: 0,
    });

    pool.sharedPbrByUrl.set(
      '/api/buildings/alpha/textures/stone.png',
      makeBundle('/api/buildings/alpha/textures/stone.png', () => {
        disposedA++;
      }),
    );
    pool.sharedPbrByUrl.set(
      '/api/buildings/beta/textures/wood.png',
      makeBundle('/api/buildings/beta/textures/wood.png', () => {
        disposedB++;
      }),
    );
    pool.previewCache.set('stone|/api/buildings/alpha/textures/stone.png', {
      normal: 'a',
      roughness: 'a',
      ao: 'a',
      height: 'a',
    });
    pool.previewCache.set('wood|/api/buildings/beta/textures/wood.png', {
      normal: 'b',
      roughness: 'b',
      ao: 'b',
      height: 'b',
    });

    // Prefix invalidation clears only alpha and disposes both albedoTexture + pbr
    clearSharedPbrCache('/api/buildings/alpha/');
    expect(pool.sharedPbrByUrl.has('/api/buildings/alpha/textures/stone.png')).toBe(false);
    expect(pool.sharedPbrByUrl.has('/api/buildings/beta/textures/wood.png')).toBe(true);
    expect(pool.previewCache.has('stone|/api/buildings/alpha/textures/stone.png')).toBe(false);
    expect(pool.previewCache.has('wood|/api/buildings/beta/textures/wood.png')).toBe(true);
    expect(disposedA).toBe(2);
    expect(disposedB).toBe(0);

    // Other two cache clearers accept optional urlPrefix cleanly without throwing
    expect(() => clearParsedGltfCache('/api/buildings/alpha/')).not.toThrow();
    expect(() => clearPBRImageCache('/api/buildings/alpha/')).not.toThrow();
    expect(computeBasePBRFromRGBA({ width: 4, height: 4, data: new Uint8ClampedArray(64).fill(128) }, 16).width).toBe(4);

    disposeSharedTexturePool(pool);
    expect(disposedB).toBe(2);
  });
});
