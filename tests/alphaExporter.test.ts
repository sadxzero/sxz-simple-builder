import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  compositeCleanAlphaBuffer,
  computeExportFrameRect,
  computeTightProjectedAutoFit,
  validateExportResolution,
} from '../src/engine/AlphaExporter';
import {
  createLockedOrthoCamera,
  restoreLockedCameraPose,
} from '../src/engine/CameraRig';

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
});
