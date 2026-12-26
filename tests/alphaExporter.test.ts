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
});
