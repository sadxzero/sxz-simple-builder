import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  TRIMETRIC_FACADE_ANGLE_DEG,
  TRIMETRIC_RIGHT_ANGLE_DEG,
  ISOMETRIC_ELEVATION_RAD,
  ISOMETRIC_AZIMUTH_RAD,
  getCameraDirectionForPreset,
  computeTrimetricAngles,
  projectDirectionToScreen,
  computeAutoFitFrustum,
  createLockedOrthoCamera,
  restoreLockedCameraPose,
  createReferenceGrid,
  updateReferenceGridCenter,
  CameraRig,
} from '../src/engine/CameraRig';

describe('Trimetric 25°/50° Orthographic Camera Math', () => {
  it('computes exact elevation (~48.1994°), azimuth (~32.0268°), and unit direction vector', () => {
    const { elevationRad, azimuthRad, direction } = computeTrimetricAngles(
      TRIMETRIC_FACADE_ANGLE_DEG,
      TRIMETRIC_RIGHT_ANGLE_DEG,
    );
    expect(THREE.MathUtils.radToDeg(elevationRad)).toBeCloseTo(48.1994, 3);
    expect(THREE.MathUtils.radToDeg(azimuthRad)).toBeCloseTo(32.0268, 3);
    expect(direction.length()).toBeCloseTo(1.0, 6);
    expect(direction.x).toBeCloseTo(0.353495, 4);
    expect(direction.y).toBeCloseTo(0.745469, 4);
    expect(direction.z).toBeCloseTo(0.565088, 4);
  });

  it('projects -X at 25.00° up-left, -Z at 50.00° up-right, and +Y strictly vertically', () => {
    const cam = createLockedOrthoCamera(1, 10);
    const facade = projectDirectionToScreen(cam, new THREE.Vector3(-1, 0, 0));
    const rightWall = projectDirectionToScreen(cam, new THREE.Vector3(0, 0, -1));
    const vertical = projectDirectionToScreen(cam, new THREE.Vector3(0, 1, 0));

    expect(facade.x).toBeLessThan(0);
    expect(facade.y).toBeGreaterThan(0);
    expect(THREE.MathUtils.radToDeg(Math.atan2(facade.y, -facade.x))).toBeCloseTo(25.0, 2);

    expect(rightWall.x).toBeGreaterThan(0);
    expect(rightWall.y).toBeGreaterThan(0);
    expect(THREE.MathUtils.radToDeg(Math.atan2(rightWall.y, rightWall.x))).toBeCloseTo(50.0, 2);

    expect(Math.abs(vertical.x)).toBeLessThan(1e-6);
    expect(vertical.y).toBeGreaterThan(0);
  });

  it('restores exact locked angles within 0.01° after arbitrary orbit and pan drift (Review Focus #3)', () => {
    const cam = createLockedOrthoCamera(1, 10);
    cam.position.set(-40, 12, -25);
    cam.up.set(0.2, 0.9, -0.3).normalize();
    cam.lookAt(5, 3, -2);
    cam.updateMatrixWorld();

    const target = new THREE.Vector3(0, 1.5, 0);
    restoreLockedCameraPose(cam, target, 100);

    const facade = projectDirectionToScreen(cam, new THREE.Vector3(-1, 0, 0));
    const rightWall = projectDirectionToScreen(cam, new THREE.Vector3(0, 0, -1));
    const vertical = projectDirectionToScreen(cam, new THREE.Vector3(0, 1, 0));

    expect(THREE.MathUtils.radToDeg(Math.atan2(facade.y, -facade.x))).toBeCloseTo(25.0, 2);
    expect(THREE.MathUtils.radToDeg(Math.atan2(rightWall.y, rightWall.x))).toBeCloseTo(50.0, 2);
    expect(Math.abs(vertical.x)).toBeLessThan(1e-6);
  });

  it('computes 1:1 auto-fit frustum enclosing all 8 corners of bounding box with margin', () => {
    const cam = createLockedOrthoCamera(1, 10);
    const box = new THREE.Box3(new THREE.Vector3(-3, 0, -2), new THREE.Vector3(3, 5, 2));
    const { frustumHeight, target } = computeAutoFitFrustum(box, cam, 1, 0.08);

    restoreLockedCameraPose(cam, target, 100);
    const half = frustumHeight / 2;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.updateProjectionMatrix();

    // Every corner must project inside [-0.93, +0.93] NDC (with ~8% margin)
    for (const x of [-3, 3]) {
      for (const y of [0, 5]) {
        for (const z of [-2, 2]) {
          const p = new THREE.Vector3(x, y, z).project(cam);
          expect(Math.abs(p.x)).toBeLessThanOrEqual(0.93);
          expect(Math.abs(p.y)).toBeLessThanOrEqual(0.93);
        }
      }
    }
  });

  it('locks/unlocks OrbitControls cleanly, recovers exact angles on resetToLocked, and builds aligned reference grid', () => {
    const rig = new CameraRig(undefined, { aspect: 16 / 9, frustumHeight: 10 });
    expect(rig.isLocked).toBe(true);
    expect(rig.controls.enableRotate).toBe(false);

    rig.setLocked(false);
    expect(rig.isLocked).toBe(false);
    expect(rig.controls.enableRotate).toBe(true);

    // Simulate arbitrary orbit drift while unlocked
    rig.camera.position.set(-30, 8, -45);
    rig.controls.target.set(3, 2, -4);
    rig.camera.lookAt(rig.controls.target);
    rig.camera.updateMatrixWorld(true);

    const box = new THREE.Box3(new THREE.Vector3(-3, 0, -2), new THREE.Vector3(3, 4.5, 2));
    rig.resetToLocked(box);
    expect(rig.isLocked).toBe(true);
    expect(rig.controls.enableRotate).toBe(false);

    const facade = projectDirectionToScreen(rig.camera, new THREE.Vector3(-1, 0, 0));
    const rightWall = projectDirectionToScreen(rig.camera, new THREE.Vector3(0, 0, -1));
    expect(THREE.MathUtils.radToDeg(Math.atan2(facade.y, -facade.x))).toBeCloseTo(25.0, 2);
    expect(THREE.MathUtils.radToDeg(Math.atan2(rightWall.y, rightWall.x))).toBeCloseTo(50.0, 2);

    // Verify reference grid for even (6x4) and odd (3x5) footprints
    const gridEven = rig.createReferenceGrid(6, 4);
    const borderEven = gridEven.getObjectByName('footprint_border') as THREE.LineLoop;
    expect(borderEven).toBeDefined();
    const borderBoxEven = new THREE.Box3().setFromObject(borderEven);
    expect(borderBoxEven.min.x).toBeCloseTo(-3, 4);
    expect(borderBoxEven.max.x).toBeCloseTo(3, 4);
    expect(borderBoxEven.min.z).toBeCloseTo(-2, 4);
    expect(borderBoxEven.max.z).toBeCloseTo(2, 4);

    const gridOdd = createReferenceGrid(3, 5);
    const borderOdd = gridOdd.getObjectByName('footprint_border') as THREE.LineLoop;
    const borderBoxOdd = new THREE.Box3().setFromObject(borderOdd);
    expect(borderBoxOdd.min.x).toBeCloseTo(-1.5, 4);
    expect(borderBoxOdd.max.x).toBeCloseTo(1.5, 4);
    expect(borderBoxOdd.min.z).toBeCloseTo(-2.5, 4);
    expect(borderBoxOdd.max.z).toBeCloseTo(2.5, 4);

    rig.dispose();
  });

  it('projects Standard Isometric preset at exact 30.00°/30.00° with strictly vertical +Y and toggles cleanly on CameraRig', () => {
    expect(THREE.MathUtils.radToDeg(ISOMETRIC_ELEVATION_RAD)).toBeCloseTo(35.2644, 3);
    expect(THREE.MathUtils.radToDeg(ISOMETRIC_AZIMUTH_RAD)).toBeCloseTo(45.0, 4);

    const isoDir = getCameraDirectionForPreset('isometric');
    expect(isoDir.length()).toBeCloseTo(1.0, 6);
    expect(isoDir.x).toBeCloseTo(1 / Math.sqrt(3), 5);
    expect(isoDir.y).toBeCloseTo(1 / Math.sqrt(3), 5);
    expect(isoDir.z).toBeCloseTo(1 / Math.sqrt(3), 5);

    const cam = createLockedOrthoCamera(1, 10, new THREE.Vector3(0, 0, 0), 100, 'isometric');
    const facade = projectDirectionToScreen(cam, new THREE.Vector3(-1, 0, 0));
    const rightWall = projectDirectionToScreen(cam, new THREE.Vector3(0, 0, -1));
    const vertical = projectDirectionToScreen(cam, new THREE.Vector3(0, 1, 0));

    expect(facade.x).toBeLessThan(0);
    expect(facade.y).toBeGreaterThan(0);
    expect(THREE.MathUtils.radToDeg(Math.atan2(facade.y, -facade.x))).toBeCloseTo(30.0, 2);

    expect(rightWall.x).toBeGreaterThan(0);
    expect(rightWall.y).toBeGreaterThan(0);
    expect(THREE.MathUtils.radToDeg(Math.atan2(rightWall.y, rightWall.x))).toBeCloseTo(30.0, 2);

    expect(Math.abs(vertical.x)).toBeLessThan(1e-6);
    expect(vertical.y).toBeGreaterThan(0);

    // Toggle preset on CameraRig and verify capture/restore + resetToLocked preserve preset
    const rig = new CameraRig(undefined, { aspect: 16 / 9, frustumHeight: 10 });
    expect(rig.preset).toBe('trimetric_25_50');

    const box = new THREE.Box3(new THREE.Vector3(-3, 0, -2), new THREE.Vector3(3, 5, 2));
    rig.setPreset('isometric', box);
    expect(rig.preset).toBe('isometric');
    expect(rig.getState().preset).toBe('isometric');

    const isoFacade = projectDirectionToScreen(rig.camera, new THREE.Vector3(-1, 0, 0));
    const isoRight = projectDirectionToScreen(rig.camera, new THREE.Vector3(0, 0, -1));
    expect(THREE.MathUtils.radToDeg(Math.atan2(isoFacade.y, -isoFacade.x))).toBeCloseTo(30.0, 2);
    expect(THREE.MathUtils.radToDeg(Math.atan2(isoRight.y, isoRight.x))).toBeCloseTo(30.0, 2);

    // Drift camera & restore via resetToLocked -> must preserve isometric 30/30!
    const snap = rig.capturePose();
    expect(snap.preset).toBe('isometric');
    rig.setLocked(false);
    rig.camera.position.set(-20, 5, -30);
    rig.camera.lookAt(0, 0, 0);
    rig.resetToLocked(box);
    const afterReset = projectDirectionToScreen(rig.camera, new THREE.Vector3(-1, 0, 0));
    expect(THREE.MathUtils.radToDeg(Math.atan2(afterReset.y, -afterReset.x))).toBeCloseTo(30.0, 2);

    // Switch back to trimetric 25/50
    rig.setPreset('trimetric_25_50');
    const triFacade = projectDirectionToScreen(rig.camera, new THREE.Vector3(-1, 0, 0));
    const triRight = projectDirectionToScreen(rig.camera, new THREE.Vector3(0, 0, -1));
    expect(THREE.MathUtils.radToDeg(Math.atan2(triFacade.y, -triFacade.x))).toBeCloseTo(25.0, 2);
    expect(THREE.MathUtils.radToDeg(Math.atan2(triRight.y, triRight.x))).toBeCloseTo(50.0, 2);

    // Restore captured isometric snapshot
    rig.restorePose(snap);
    expect(rig.preset).toBe('isometric');
    rig.dispose();
  });

  it('builds an infinite procedural GPU shader grid aligned to footprint cells and recentered with camera target', () => {
    const grid = createReferenceGrid(4, 6);
    const plane = grid.getObjectByName('infinite_grid_plane') as THREE.Mesh;
    const border = grid.getObjectByName('footprint_border') as THREE.LineLoop;

    expect(plane).toBeDefined();
    expect(plane.userData.isHelper).toBe(true);
    expect(plane.material).toBeInstanceOf(THREE.ShaderMaterial);

    const mat = plane.material as THREE.ShaderMaterial;
    expect(mat.uniforms.uGridOffset.value.x).toBeCloseTo(2, 5);
    expect(mat.uniforms.uGridOffset.value.y).toBeCloseTo(3, 5);

    // Recenter infinite grid plane under far camera pan while keeping footprint border at origin
    updateReferenceGridCenter(grid, 142.7, -89.3, 'dark');
    expect(plane.position.x).toBe(142);
    expect(plane.position.z).toBe(-90);
    expect(border.position.x).toBe(0);
    expect(border.position.z).toBe(0);
  });
});
