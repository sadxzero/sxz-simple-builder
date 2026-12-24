import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { BackdropMode, CameraPreset, CaptureView, Vec3 } from '../types/blueprint';

export const TRIMETRIC_FACADE_ANGLE_DEG = 25;
export const TRIMETRIC_RIGHT_ANGLE_DEG = 50;
export const DEFAULT_CAMERA_DISTANCE = 100;
export const DEFAULT_FRUSTUM_HEIGHT = 10;

export interface TrimetricAngles {
  elevationRad: number;
  azimuthRad: number;
  direction: THREE.Vector3;
}

/**
 * Computes the exact distortion-free 3D orthographic camera elevation, azimuth,
 * and unit direction vector from target to camera such that:
 * - Main facade (-X from front-right corner) projects up-left at facadeDeg (default 25.00°)
 * - Right wall (-Z from front-right corner) projects up-right at rightDeg (default 50.00°)
 * - Vertical (+Y) projects strictly vertically (screen Δx = 0)
 */
export function computeTrimetricAngles(
  facadeDeg: number = TRIMETRIC_FACADE_ANGLE_DEG,
  rightDeg: number = TRIMETRIC_RIGHT_ANGLE_DEG,
): TrimetricAngles {
  const tanFacade = Math.tan(THREE.MathUtils.degToRad(facadeDeg));
  const tanRight = Math.tan(THREE.MathUtils.degToRad(rightDeg));
  const sinPhiSq = tanFacade * tanRight;

  if (sinPhiSq <= 0 || sinPhiSq >= 1) {
    throw new Error(
      `Angles (${facadeDeg}°, ${rightDeg}°) cannot form a valid orthographic trimetric projection (tan(a)*tan(b) must be in (0, 1))`,
    );
  }

  const sinPhi = Math.sqrt(sinPhiSq);
  const elevationRad = Math.asin(sinPhi);
  const cosPhi = Math.cos(elevationRad);
  const azimuthRad = Math.atan(tanFacade / sinPhi);

  const direction = new THREE.Vector3(
    cosPhi * Math.sin(azimuthRad),
    sinPhi,
    cosPhi * Math.cos(azimuthRad),
  ).normalize();

  return { elevationRad, azimuthRad, direction };
}

const DEFAULT_TRIMETRIC = computeTrimetricAngles(
  TRIMETRIC_FACADE_ANGLE_DEG,
  TRIMETRIC_RIGHT_ANGLE_DEG,
);

export const TRIMETRIC_ELEVATION_RAD: number = DEFAULT_TRIMETRIC.elevationRad;
export const TRIMETRIC_AZIMUTH_RAD: number = DEFAULT_TRIMETRIC.azimuthRad;
export const TRIMETRIC_DIRECTION: THREE.Vector3 = DEFAULT_TRIMETRIC.direction.clone();

export const ISOMETRIC_ELEVATION_RAD: number = Math.atan(1 / Math.SQRT2);
export const ISOMETRIC_AZIMUTH_RAD: number = Math.PI / 4;
export const ISOMETRIC_DIRECTION: THREE.Vector3 = new THREE.Vector3(
  Math.cos(ISOMETRIC_ELEVATION_RAD) * Math.sin(ISOMETRIC_AZIMUTH_RAD),
  Math.sin(ISOMETRIC_ELEVATION_RAD),
  Math.cos(ISOMETRIC_ELEVATION_RAD) * Math.cos(ISOMETRIC_AZIMUTH_RAD),
).normalize();

/**
 * Returns the exact unit direction vector from target to camera for the requested preset:
 * - `'trimetric_25_50'`: -X projects up-left at 25.00°, -Z projects up-right at 50.00°, +Y strictly vertical
 * - `'isometric'`: BOTH -X up-left and -Z up-right project at exact 30.00°, +Y strictly vertical
 */
export function getCameraDirectionForPreset(
  preset: CameraPreset = 'trimetric_25_50',
): THREE.Vector3 {
  return preset === 'isometric'
    ? ISOMETRIC_DIRECTION.clone()
    : TRIMETRIC_DIRECTION.clone();
}

/**
 * Applies exact locked orthographic projection pose (`trimetric_25_50` or `isometric`)
 * to an OrthographicCamera. Always resets camera.up = (0, 1, 0) to eliminate any roll/drift.
 */
export function restoreLockedCameraPose(
  camera: THREE.OrthographicCamera,
  target: THREE.Vector3 = new THREE.Vector3(0, 0, 0),
  distance: number = DEFAULT_CAMERA_DISTANCE,
  preset: CameraPreset = 'trimetric_25_50',
): void {
  const dir = getCameraDirectionForPreset(preset);
  camera.up.set(0, 1, 0);
  camera.position.copy(target).addScaledVector(dir, distance);
  camera.lookAt(target);
  camera.updateMatrixWorld(true);
}

/**
 * Applies an orthographic camera pose for any supported inspection/export view:
 * - 'trimetric_25_50' / 'isometric': standard locked axonometric presets
 * - 'front' (+Z), 'rear' (-Z), 'left' (-X), 'right' (+X): horizontal orthographic elevations
 * - 'top' (+Y looking down with up=(0,0,-1) so +Z front sits at bottom of image)
 */
export function applyCaptureViewPose(
  camera: THREE.OrthographicCamera,
  target: THREE.Vector3 = new THREE.Vector3(0, 0, 0),
  distance: number = DEFAULT_CAMERA_DISTANCE,
  view: CaptureView = 'trimetric_25_50',
): void {
  if (view === 'trimetric_25_50' || view === 'isometric') {
    restoreLockedCameraPose(camera, target, distance, view);
    return;
  }
  const dir = new THREE.Vector3();
  if (view === 'front') {
    dir.set(0, 0, 1);
    camera.up.set(0, 1, 0);
  } else if (view === 'rear') {
    dir.set(0, 0, -1);
    camera.up.set(0, 1, 0);
  } else if (view === 'left') {
    dir.set(-1, 0, 0);
    camera.up.set(0, 1, 0);
  } else if (view === 'right') {
    dir.set(1, 0, 0);
    camera.up.set(0, 1, 0);
  } else {
    // 'top': looking straight down -Y with +Z (front) at the bottom of the image
    dir.set(0, 1, 0);
    camera.up.set(0, 0, -1);
  }
  camera.position.copy(target).addScaledVector(dir, distance);
  camera.lookAt(target);
  camera.updateMatrixWorld(true);
}

/**
 * Creates an OrthographicCamera already locked to the exact requested preset pose.
 */
export function createLockedOrthoCamera(
  aspect: number = 1,
  frustumHeight: number = DEFAULT_FRUSTUM_HEIGHT,
  target: THREE.Vector3 = new THREE.Vector3(0, 0, 0),
  distance: number = DEFAULT_CAMERA_DISTANCE,
  preset: CameraPreset = 'trimetric_25_50',
): THREE.OrthographicCamera {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const halfH = frustumHeight / 2;
  const halfW = halfH * safeAspect;
  const camera = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.1, 500);
  restoreLockedCameraPose(camera, target, distance, preset);
  camera.updateProjectionMatrix();
  return camera;
}

/**
 * Projects a world-space direction vector into the camera's 2D screen plane (right, up),
 * independent of camera pan position and viewport aspect ratio.
 */
export function projectDirectionToScreen(
  camera: THREE.OrthographicCamera,
  worldDir: THREE.Vector3,
): THREE.Vector2 {
  camera.updateMatrixWorld(true);
  const viewRotation = new THREE.Matrix3().setFromMatrix4(camera.matrixWorldInverse);
  const camDir = worldDir.clone().applyMatrix3(viewRotation);
  return new THREE.Vector2(camDir.x, camDir.y);
}

/**
 * Computes the tight orthographic frustumHeight and target point that encloses all
 * 8 corners of `box` within the camera's current view basis with `marginRatio`
 * padding on every side (e.g., 0.08 = 8% margin on each edge, content spans 84%).
 */
export function computeAutoFitFrustum(
  box: THREE.Box3,
  camera: THREE.OrthographicCamera,
  aspect: number = 1,
  marginRatio: number = 0.08,
): { frustumHeight: number; target: THREE.Vector3 } {
  if (box.isEmpty()) {
    return {
      frustumHeight: DEFAULT_FRUSTUM_HEIGHT,
      target: new THREE.Vector3(0, 1, 0),
    };
  }

  camera.updateMatrixWorld(true);
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const back = new THREE.Vector3();
  camera.matrixWorld.extractBasis(right, up, back);
  right.normalize();
  up.normalize();

  const boxCenter = box.getCenter(new THREE.Vector3());
  const xs = [box.min.x, box.max.x];
  const ys = [box.min.y, box.max.y];
  const zs = [box.min.z, box.max.z];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const corner = new THREE.Vector3();

  for (const x of xs) {
    for (const y of ys) {
      for (const z of zs) {
        corner.set(x, y, z).sub(boxCenter);
        const px = corner.dot(right);
        const py = corner.dot(up);
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
    }
  }

  const spanX = Math.max(0.01, maxX - minX);
  const spanY = Math.max(0.01, maxY - minY);
  const shiftX = (minX + maxX) * 0.5;
  const shiftY = (minY + maxY) * 0.5;

  const target = boxCenter
    .clone()
    .addScaledVector(right, shiftX)
    .addScaledVector(up, shiftY);

  const clampedMargin = Math.min(0.45, Math.max(0, marginRatio));
  const usableFraction = Math.max(0.1, 1 - 2 * clampedMargin);
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;

  const frustumHeight = Math.max(
    spanY / usableFraction,
    spanX / (usableFraction * safeAspect),
  );

  return { frustumHeight, target };
}

function disableRaycast(obj: THREE.Object3D): void {
  obj.raycast = () => {};
  obj.userData.isHelper = true;
}

const INFINITE_GRID_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const INFINITE_GRID_FRAGMENT_SHADER = /* glsl */ `
  uniform vec2 uGridOffset;
  uniform vec2 uPlaneCenter;
  uniform vec3 uLineColor;
  uniform vec3 uMajorColor;
  uniform float uOpacity;

  varying vec3 vWorldPos;

  float computeGridLine(vec2 coord, float lineWidth) {
    vec2 deriv = max(fwidth(coord), vec2(1e-4));
    vec2 grid = abs(fract(coord - 0.5) - 0.5) / deriv;
    float d = min(grid.x, grid.y);
    return 1.0 - min(d / max(lineWidth, 0.5), 1.0);
  }

  void main() {
    vec2 coord = vWorldPos.xz + uGridOffset;
    float minor = computeGridLine(coord, 1.05);
    float major = computeGridLine(coord * 0.2, 1.2);

    // Fade only near the distant 1200x1200 plane boundary so ortho views stay edge-to-edge infinite
    float dist = length(vWorldPos.xz - uPlaneCenter);
    float edgeFade = 1.0 - smoothstep(420.0, 580.0, dist);

    float lineStrength = max(minor * uOpacity, major * min(1.0, uOpacity * 1.45));
    float alpha = lineStrength * edgeFade;
    if (alpha < 0.004) discard;

    vec3 col = mix(uLineColor, uMajorColor, major * 0.55);
    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * Updates the infinite shader grid plane center to follow camera pan targets
 * seamlessly so grid lines always extend past every viewport edge while keeping
 * the building footprint border anchored at world origin `(0, 0, 0)`.
 */
export function updateReferenceGridCenter(
  grid: THREE.Group,
  targetX: number,
  targetZ: number,
  backdropMode?: BackdropMode,
): void {
  const plane = grid.getObjectByName('infinite_grid_plane') as THREE.Mesh | undefined;
  if (!plane) return;
  const cx = Math.floor(Number.isFinite(targetX) ? targetX : 0);
  const cz = Math.floor(Number.isFinite(targetZ) ? targetZ : 0);
  plane.position.set(cx, 0.003, cz);

  const mat = plane.material as THREE.ShaderMaterial;
  if (mat?.uniforms?.uPlaneCenter) {
    mat.uniforms.uPlaneCenter.value.set(cx, cz);
  }
  if (backdropMode && mat?.uniforms?.uLineColor && mat?.uniforms?.uOpacity) {
    if (backdropMode === 'dark') {
      mat.uniforms.uLineColor.value.set(0x7c8aa3);
      mat.uniforms.uMajorColor.value.set(0x9fb0cc);
      mat.uniforms.uOpacity.value = 0.26;
    } else {
      mat.uniforms.uLineColor.value.set(0x7d899a);
      mat.uniforms.uMajorColor.value.set(0x5b6a80);
      mat.uniforms.uOpacity.value = 0.34;
    }
  }
}

/**
 * Builds a crisp infinite integer-cell Y=0 reference grid centered around the
 * building footprint with a highlighted border on `[-W/2, +W/2] × [-D/2, +D/2]`.
 * Always tagged as a helper and excluded from raycasting & PNG exports.
 */
export function createReferenceGrid(
  widthCells: number,
  depthCells: number,
  _outerPaddingCells: number = 8,
): THREE.Group {
  const w = Math.max(1, Math.round(widthCells));
  const d = Math.max(1, Math.round(depthCells));

  const halfW = w / 2;
  const halfD = d / 2;

  const group = new THREE.Group();
  group.name = 'reference_grid';
  disableRaycast(group);

  // 1. Infinite GPU shader grid aligned strictly to footprint cell intervals
  const planeGeo = new THREE.PlaneGeometry(1200, 1200, 1, 1);
  planeGeo.rotateX(-Math.PI / 2);
  const planeMat = new THREE.ShaderMaterial({
    uniforms: {
      uGridOffset: { value: new THREE.Vector2(halfW, halfD) },
      uPlaneCenter: { value: new THREE.Vector2(0, 0) },
      uLineColor: { value: new THREE.Color(0x7d899a) },
      uMajorColor: { value: new THREE.Color(0x5b6a80) },
      uOpacity: { value: 0.34 },
    },
    vertexShader: INFINITE_GRID_VERTEX_SHADER,
    fragmentShader: INFINITE_GRID_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  planeMat.userData.disposeWithObject = true;
  const infinitePlane = new THREE.Mesh(planeGeo, planeMat);
  infinitePlane.name = 'infinite_grid_plane';
  infinitePlane.position.set(0, 0.003, 0);
  infinitePlane.frustumCulled = false;
  infinitePlane.renderOrder = -1;
  disableRaycast(infinitePlane);
  group.add(infinitePlane);

  // 2. Interior footprint cell lines (slightly higher contrast)
  const innerPositions: number[] = [];
  const innerY = 0.005;
  for (let i = 1; i < w; i++) {
    const x = -halfW + i;
    innerPositions.push(x, innerY, -halfD, x, innerY, halfD);
  }
  for (let j = 1; j < d; j++) {
    const z = -halfD + j;
    innerPositions.push(-halfW, innerY, z, halfW, innerY, z);
  }
  if (innerPositions.length > 0) {
    const innerGeo = new THREE.BufferGeometry();
    innerGeo.setAttribute('position', new THREE.Float32BufferAttribute(innerPositions, 3));
    const innerMat = new THREE.LineBasicMaterial({
      color: 0x5c6b80,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    innerMat.userData.disposeWithObject = true;
    const innerLines = new THREE.LineSegments(innerGeo, innerMat);
    innerLines.name = 'footprint_cells';
    disableRaycast(innerLines);
    group.add(innerLines);
  }

  // 3. Highlighted crisp footprint perimeter border
  const borderY = 0.006;
  const borderGeo = new THREE.BufferGeometry();
  borderGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        -halfW, borderY, -halfD,
        halfW, borderY, -halfD,
        halfW, borderY, halfD,
        -halfW, borderY, halfD,
      ],
      3,
    ),
  );
  const borderMat = new THREE.LineBasicMaterial({
    color: 0x3b82f6,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  borderMat.userData.disposeWithObject = true;
  const borderLoop = new THREE.LineLoop(borderGeo, borderMat);
  borderLoop.name = 'footprint_border';
  disableRaycast(borderLoop);
  group.add(borderLoop);

  // 4. Subtle anchor corner indicator at front-right (+W/2, +D/2) along 25° (-X) and 50° (-Z)
  const tickY = 0.007;
  const tickLen = Math.min(0.65, w * 0.4, d * 0.4);
  const tickGeo = new THREE.BufferGeometry();
  tickGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        halfW, tickY, halfD,
        halfW - tickLen, tickY, halfD,
        halfW, tickY, halfD,
        halfW, tickY, halfD - tickLen,
      ],
      3,
    ),
  );
  const tickMat = new THREE.LineBasicMaterial({
    color: 0x0ea5e9,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  });
  tickMat.userData.disposeWithObject = true;
  const tickLines = new THREE.LineSegments(tickGeo, tickMat);
  tickLines.name = 'front_corner_anchor';
  disableRaycast(tickLines);
  group.add(tickLines);

  return group;
}

export interface CameraRigOptions {
  aspect?: number;
  frustumHeight?: number;
  distance?: number;
  preset?: CameraPreset;
}

export interface CameraPoseSnapshot {
  position: THREE.Vector3;
  target: THREE.Vector3;
  up: THREE.Vector3;
  zoom: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  frustumHeight: number;
  aspect: number;
  isLocked: boolean;
  preset: CameraPreset;
}

export class CameraRig {
  public readonly camera: THREE.OrthographicCamera;
  public readonly controls: OrbitControls;
  public isLocked: boolean = true;
  public preset: CameraPreset = 'trimetric_25_50';
  public aspect: number;
  public frustumHeight: number;
  public readonly distance: number;

  constructor(
    domElement?: HTMLElement | null,
    options: CameraRigOptions | number = {},
  ) {
    const resolved: CameraRigOptions =
      typeof options === 'number' ? { aspect: options } : options;

    this.aspect =
      resolved.aspect && Number.isFinite(resolved.aspect) && resolved.aspect > 0
        ? resolved.aspect
        : 1;
    this.frustumHeight =
      resolved.frustumHeight && resolved.frustumHeight > 0
        ? resolved.frustumHeight
        : DEFAULT_FRUSTUM_HEIGHT;
    this.distance =
      resolved.distance && resolved.distance > 0
        ? resolved.distance
        : DEFAULT_CAMERA_DISTANCE;
    this.preset = resolved.preset ?? 'trimetric_25_50';

    const initialTarget = new THREE.Vector3(0, 1, 0);
    this.camera = createLockedOrthoCamera(
      this.aspect,
      this.frustumHeight,
      initialTarget,
      this.distance,
      this.preset,
    );

    this.controls = new OrbitControls(this.camera, domElement ?? undefined);
    this.controls.target.copy(initialTarget);
    this.controls.enableDamping = false;
    this.controls.enablePan = true;
    this.controls.enableZoom = true;
    this.controls.screenSpacePanning = true;
    this.controls.minZoom = 0.25;
    this.controls.maxZoom = 8;
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.PAN,
    };

    this.setLocked(true);
    this.controls.update();
  }

  public setPreset(
    preset: CameraPreset,
    fitBox?: THREE.Box3,
    marginRatio: number = 0.1,
  ): void {
    this.preset = preset;
    restoreLockedCameraPose(
      this.camera,
      this.controls.target,
      this.distance,
      this.preset,
    );
    if (fitBox && !fitBox.isEmpty()) {
      this.fitToBox(fitBox, marginRatio);
      return;
    }
    this.controls.update();
  }

  public setLocked(locked: boolean): void {
    this.isLocked = locked;
    this.controls.enableRotate = !locked;
    if (locked) {
      restoreLockedCameraPose(
        this.camera,
        this.controls.target,
        this.distance,
        this.preset,
      );
      this.controls.update();
    }
  }

  public resetToLocked(fitBox?: THREE.Box3, marginRatio: number = 0.1): void {
    this.isLocked = true;
    this.controls.enableRotate = false;
    if (fitBox && !fitBox.isEmpty()) {
      this.fitToBox(fitBox, marginRatio);
      return;
    }
    this.controls.target.set(0, 1, 0);
    this.camera.zoom = 1;
    this.updateFrustumProjection();
    restoreLockedCameraPose(
      this.camera,
      this.controls.target,
      this.distance,
      this.preset,
    );
    this.controls.update();
  }

  public fitToBox(box: THREE.Box3, marginRatio: number = 0.1): void {
    if (this.isLocked) {
      restoreLockedCameraPose(
        this.camera,
        this.controls.target,
        this.distance,
        this.preset,
      );
    }
    const { frustumHeight, target } = computeAutoFitFrustum(
      box,
      this.camera,
      this.aspect,
      marginRatio,
    );
    this.frustumHeight = frustumHeight;
    this.camera.zoom = 1;
    this.controls.target.copy(target);
    this.updateFrustumProjection();
    if (this.isLocked) {
      restoreLockedCameraPose(
        this.camera,
        this.controls.target,
        this.distance,
        this.preset,
      );
    } else {
      const currentDir = this.camera.position.clone().sub(this.controls.target);
      if (currentDir.lengthSq() < 1e-6) {
        restoreLockedCameraPose(
          this.camera,
          this.controls.target,
          this.distance,
          this.preset,
        );
      } else {
        currentDir.normalize();
        this.camera.position
          .copy(this.controls.target)
          .addScaledVector(currentDir, this.distance);
        this.camera.lookAt(this.controls.target);
        this.camera.updateMatrixWorld(true);
      }
    }
    this.controls.update();
  }

  public setAspect(aspect: number): void {
    if (!Number.isFinite(aspect) || aspect <= 0) return;
    this.aspect = aspect;
    this.updateFrustumProjection();
  }

  public setFrustumHeight(frustumHeight: number): void {
    if (!Number.isFinite(frustumHeight) || frustumHeight <= 0) return;
    this.frustumHeight = frustumHeight;
    this.updateFrustumProjection();
  }

  public update(): void {
    this.controls.update();
  }

  public getState(): {
    locked: boolean;
    preset: CameraPreset;
    target: Vec3;
    zoom: number;
    position: Vec3;
  } {
    return {
      locked: this.isLocked,
      preset: this.preset,
      target: [this.controls.target.x, this.controls.target.y, this.controls.target.z],
      zoom: this.camera.zoom,
      position: [this.camera.position.x, this.camera.position.y, this.camera.position.z],
    };
  }

  public applyState(state: {
    locked?: boolean;
    preset?: CameraPreset;
    target?: Vec3;
    zoom?: number;
    position?: Vec3;
  }): void {
    if (state.preset) {
      this.preset = state.preset;
    }
    if (state.target) {
      this.controls.target.set(state.target[0], state.target[1], state.target[2]);
    }
    if (state.zoom && state.zoom > 0) {
      this.camera.zoom = state.zoom;
      this.camera.updateProjectionMatrix();
    }
    if (state.locked === false) {
      this.isLocked = false;
      this.controls.enableRotate = true;
      if (state.position) {
        this.camera.position.set(
          state.position[0],
          state.position[1],
          state.position[2],
        );
        this.camera.lookAt(this.controls.target);
        this.camera.updateMatrixWorld(true);
      }
      this.controls.update();
    } else if (state.locked === true || this.isLocked) {
      this.setLocked(true);
    }
  }

  public capturePose(): CameraPoseSnapshot {
    return {
      position: this.camera.position.clone(),
      target: this.controls.target.clone(),
      up: this.camera.up.clone(),
      zoom: this.camera.zoom,
      left: this.camera.left,
      right: this.camera.right,
      top: this.camera.top,
      bottom: this.camera.bottom,
      frustumHeight: this.frustumHeight,
      aspect: this.aspect,
      isLocked: this.isLocked,
      preset: this.preset,
    };
  }

  public restorePose(snapshot: CameraPoseSnapshot): void {
    this.frustumHeight = snapshot.frustumHeight;
    this.aspect = snapshot.aspect;
    this.isLocked = snapshot.isLocked;
    this.preset = snapshot.preset;
    this.controls.enableRotate = !snapshot.isLocked;
    this.camera.left = snapshot.left;
    this.camera.right = snapshot.right;
    this.camera.top = snapshot.top;
    this.camera.bottom = snapshot.bottom;
    this.camera.zoom = snapshot.zoom;
    this.camera.up.copy(snapshot.up);
    this.camera.position.copy(snapshot.position);
    this.controls.target.copy(snapshot.target);
    this.camera.lookAt(this.controls.target);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
    this.controls.update();
  }

  public createReferenceGrid(
    widthCells: number,
    depthCells: number,
    outerPaddingCells: number = 8,
  ): THREE.Group {
    return createReferenceGrid(widthCells, depthCells, outerPaddingCells);
  }

  public dispose(): void {
    if (this.controls.domElement) {
      this.controls.dispose();
    }
  }

  private updateFrustumProjection(): void {
    const halfH = this.frustumHeight / 2;
    const halfW = halfH * this.aspect;
    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.updateProjectionMatrix();
  }
}
