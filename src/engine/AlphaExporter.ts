import * as THREE from 'three';
import type { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import type { CameraPreset, CaptureView, DeformConfig, ExportOptions, ExportResolution } from '../types/blueprint';
import {
  evaluateDeformPoint,
  isMeshGpuBuildingDeformed,
  type DeformBounds,
} from './geometry/deformers';
import {
  applyCaptureViewPose,
  CameraRig,
  DEFAULT_CAMERA_DISTANCE,
  DEFAULT_FRUSTUM_HEIGHT,
  getCameraDirectionForPreset,
  restoreLockedCameraPose,
} from './CameraRig';
import type { LightingRig } from './LightingRig';
import type { SelectiveBloomPass } from './SelectiveBloomPass';
import type { StylizedIllustrationPass } from './StylizedIllustrationPass';

const VALID_RESOLUTIONS: readonly ExportResolution[] = [512, 1024, 2048] as const;

export function validateExportResolution(resolution: number): ExportResolution {
  if (
    resolution === 512 ||
    resolution === 1024 ||
    resolution === 2048
  ) {
    return resolution;
  }
  throw new Error(
    `Invalid export resolution ${String(resolution)}. Supported 1:1 resolutions: ${VALID_RESOLUTIONS.join(', ')}.`,
  );
}

function clampByte(v: number): number {
  if (!Number.isFinite(v)) return 0;
  const r = Math.round(v);
  return r < 0 ? 0 : r > 255 ? 255 : r;
}

/**
 * Exact difference-matting straight-alpha extraction from white-backdrop and
 * black-backdrop renders. Preserves N8AO, AgX tone mapping, anti-aliased edges,
 * and soft semi-transparent lavender ground shadow with zero white/dark fringe.
 *
 * `whiteRef` defaults to 255 (exact sRGB white). Under nonlinear tone mapping
 * (like AgX) where linear (1,1,1) maps to ~215 sRGB, pass the measured empty
 * white background luminance so empty sky extracts to exact alpha = 0.
 *
 * When `stylizedOnBlack` is provided (rendered over pure black with
 * `StylizedIllustrationPass` enabled while `beautyOnWhite`/`beautyOnBlack` were
 * rendered in matte-safe mode), alpha is extracted cleanly from the matte pair
 * while final RGB preserves full stylized ink outlines, SSGI, atmosphere, and
 * paper tooth with zero jagged halo or low-alpha edge blowout.
 */
export function compositeCleanAlphaBuffer(
  beautyOnWhite: Uint8ClampedArray,
  beautyOnBlack: Uint8ClampedArray,
  width: number,
  height: number,
  whiteRef: number = 255,
  stylizedOnBlack?: Uint8ClampedArray,
): Uint8ClampedArray<ArrayBuffer> {
  const pixelCount = Math.max(0, Math.floor(width) * Math.floor(height));
  const out = new Uint8ClampedArray(pixelCount * 4);
  const safeWhite = Math.max(16, Math.min(255, whiteRef));
  const invWhite = 1 / safeWhite;
  const colorSrc = stylizedOnBlack ?? beautyOnBlack;

  for (let i = 0; i < pixelCount; i++) {
    const p = i * 4;
    const br = beautyOnBlack[p];
    const bg = beautyOnBlack[p + 1];
    const bb = beautyOnBlack[p + 2];

    const wr = beautyOnWhite[p];
    const wg = beautyOnWhite[p + 1];
    const wb = beautyOnWhite[p + 2];

    const ar = 1 - (wr - br) * invWhite;
    const ag = 1 - (wg - bg) * invWhite;
    const ab = 1 - (wb - bb) * invWhite;

    const alpha = Math.max(0, Math.min(1, (ar + ag + ab) / 3));

    if (alpha < 0.004) {
      out[p] = 0;
      out[p + 1] = 0;
      out[p + 2] = 0;
      out[p + 3] = 0;
      continue;
    }

    const sr = colorSrc[p];
    const sg = colorSrc[p + 1];
    const sb = colorSrc[p + 2];

    if (alpha >= 0.996) {
      out[p] = sr;
      out[p + 1] = sg;
      out[p + 2] = sb;
      out[p + 3] = 255;
      continue;
    }

    // Recover straight unpremultiplied color cleanly from black-backdrop pass.
    // Darkening stylized effects (ink outlines, contact shadows) scale premultiplied
    // cleanly via sr / alpha; brightening effects (SSGI bounce, mist, gouache ridge)
    // add their un-amplified delta on top of matte straight RGB so low-alpha 1px
    // silhouette edges never blow out into a bright fringe.
    out[p] = clampByte(sr <= br ? sr / alpha : br / alpha + (sr - br));
    out[p + 1] = clampByte(sg <= bg ? sg / alpha : bg / alpha + (sg - bg));
    out[p + 2] = clampByte(sb <= bb ? sb / alpha : bb / alpha + (sb - bb));
    out[p + 3] = clampByte(alpha * 255);
  }

  return out;
}

/**
 * Alpha-safe additive HDR bloom compositing onto a straight-alpha RGBA buffer.
 * Guarantees empty sky pixels (`baseAlpha === 0 && bloom === 0`) stay strictly
 * `alpha === 0` with zero halo fringe, while luminous bloom extending past opaque
 * silhouettes acquires smooth premultiplied-free straight color and clean alpha.
 */
export function compositeBloomIntoStraightAlpha(
  baseStraightAlpha: Uint8ClampedArray,
  bloomOnBlack: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8ClampedArray<ArrayBuffer> {
  const pixelCount = Math.max(0, Math.floor(width) * Math.floor(height));
  const out = new Uint8ClampedArray(pixelCount * 4);

  for (let i = 0; i < pixelCount; i++) {
    const p = i * 4;
    const baseR = baseStraightAlpha[p] / 255;
    const baseG = baseStraightAlpha[p + 1] / 255;
    const baseB = baseStraightAlpha[p + 2] / 255;
    const baseA = baseStraightAlpha[p + 3] / 255;

    const bloomR = bloomOnBlack[p] / 255;
    const bloomG = bloomOnBlack[p + 1] / 255;
    const bloomB = bloomOnBlack[p + 2] / 255;
    const bloomMax = Math.max(bloomR, bloomG, bloomB);

    if (baseA < 0.004 && bloomMax < 0.004) {
      out[p] = 0;
      out[p + 1] = 0;
      out[p + 2] = 0;
      out[p + 3] = 0;
      continue;
    }

    const outAlpha = Math.max(0, Math.min(1, baseA + bloomMax * (1 - baseA)));
    if (outAlpha < 0.004) {
      out[p] = 0;
      out[p + 1] = 0;
      out[p + 2] = 0;
      out[p + 3] = 0;
      continue;
    }

    const preR = baseR * baseA + bloomR;
    const preG = baseG * baseA + bloomG;
    const preB = baseB * baseA + bloomB;

    const invA = 1 / outAlpha;
    out[p] = clampByte(Math.min(1, preR * invA) * 255);
    out[p + 1] = clampByte(Math.min(1, preG * invA) * 255);
    out[p + 2] = clampByte(Math.min(1, preB * invA) * 255);
    out[p + 3] = clampByte(outAlpha * 255);
  }

  return out;
}

/**
 * Viewport-identical AgX-preserving bloom compositing onto a straight-alpha buffer.
 * Unlike adding two sRGB-encoded buffers (`base + sRGB(AgX(bloom))`), which amplifies
 * soft-knee bloom by 2.5x–10x via gamma nonlinearity, this uses the true AgX-mapped
 * `beautyWithBloomOnBlack` pass (linear HDR bloom added BEFORE AgX + LinearToSRGB):
 * - Opaque pixels (`baseAlpha >= 0.996`) match `beautyWithBloomOnBlack` bit-for-bit!
 * - Empty sky (`baseAlpha === 0` and no bloom delta) stays strictly `(0, 0, 0, 0)`.
 * - Glowing halos extending over sky / semi-transparent edges / ground shadows extract
 *   clean straight RGB and smooth alpha with zero dark or white fringe.
 */
export function compositeToneMappedBloomIntoStraightAlpha(
  baseStraightAlpha: Uint8ClampedArray,
  beautyNoBloomOnBlack: Uint8ClampedArray,
  beautyWithBloomOnBlack: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8ClampedArray<ArrayBuffer> {
  const pixelCount = Math.max(0, Math.floor(width) * Math.floor(height));
  const out = new Uint8ClampedArray(pixelCount * 4);

  for (let i = 0; i < pixelCount; i++) {
    const p = i * 4;
    const baseA = baseStraightAlpha[p + 3] / 255;

    const nbR = beautyNoBloomOnBlack[p] / 255;
    const nbG = beautyNoBloomOnBlack[p + 1] / 255;
    const nbB = beautyNoBloomOnBlack[p + 2] / 255;

    const wbR = beautyWithBloomOnBlack[p] / 255;
    const wbG = beautyWithBloomOnBlack[p + 1] / 255;
    const wbB = beautyWithBloomOnBlack[p + 2] / 255;

    // 1. Opaque pixel: 100% bit-for-bit identical to the live viewport AgX + bloom frame!
    if (baseA >= 0.996) {
      out[p] = beautyWithBloomOnBlack[p];
      out[p + 1] = beautyWithBloomOnBlack[p + 1];
      out[p + 2] = beautyWithBloomOnBlack[p + 2];
      out[p + 3] = 255;
      continue;
    }

    const deltaR = Math.max(0, wbR - nbR);
    const deltaG = Math.max(0, wbG - nbG);
    const deltaB = Math.max(0, wbB - nbB);
    const deltaMax = Math.max(deltaR, deltaG, deltaB);

    // 2. Empty sky with no bloom (suppress 1-bit dithering floor): exact alpha = 0
    if (baseA < 0.004 && deltaMax < 0.008) {
      out[p] = 0;
      out[p + 1] = 0;
      out[p + 2] = 0;
      out[p + 3] = 0;
      continue;
    }

    // 3. Semi-transparent edge / ground shadow with no bloom delta: preserve exact base
    if (deltaMax < 0.004) {
      out[p] = baseStraightAlpha[p];
      out[p + 1] = baseStraightAlpha[p + 1];
      out[p + 2] = baseStraightAlpha[p + 2];
      out[p + 3] = baseStraightAlpha[p + 3];
      continue;
    }

    // 4. Transparent halo or semi-transparent pixel boosted by linear-HDR bloom
    const outAlpha = Math.max(0, Math.min(1, baseA + deltaMax * (1 - baseA)));
    if (outAlpha < 0.004) {
      out[p] = 0;
      out[p + 1] = 0;
      out[p + 2] = 0;
      out[p + 3] = 0;
      continue;
    }

    const invA = 1 / outAlpha;
    out[p] = clampByte(Math.min(1, wbR * invA) * 255);
    out[p + 1] = clampByte(Math.min(1, wbG * invA) * 255);
    out[p + 2] = clampByte(Math.min(1, wbB * invA) * 255);
    out[p + 3] = clampByte(outAlpha * 255);
  }

  return out;
}

/**
 * Computes a tight 1:1 orthographic frustum & target by projecting every visible
 * mesh's world bounding-box corners (never inflating high-altitude sky corners!).
 * When `includeGroundShadow` is true, adds ONLY `y = 0` ground-plane shadow pad
 * points so the building fills the square frame cleanly with ~`marginRatio` edges.
 */
export function computeTightProjectedAutoFit(
  buildingRoot: THREE.Object3D,
  camera: THREE.OrthographicCamera,
  options: {
    aspect?: number;
    marginRatio?: number;
    includeGroundShadow?: boolean;
    sunDirection?: THREE.Vector3;
  } = {},
): { frustumHeight: number; target: THREE.Vector3 } {
  buildingRoot.updateWorldMatrix(true, true);
  camera.updateMatrixWorld(true);

  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const back = new THREE.Vector3();
  camera.matrixWorld.extractBasis(right, up, back);
  right.normalize();
  up.normalize();

  const overallBox = new THREE.Box3();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let hasAnyMesh = false;

  const corner = new THREE.Vector3();
  const deformPt = new THREE.Vector3();
  const shadowCorner = new THREE.Vector3();
  const gpuDeform = buildingRoot.userData?.gpuBuildingDeform as
    | { bounds: DeformBounds; config: DeformConfig }
    | null
    | undefined;
  const invRoot = gpuDeform
    ? new THREE.Matrix4().copy(buildingRoot.matrixWorld).invert()
    : null;
  const toSpace = gpuDeform ? new THREE.Matrix4() : null;

  const includePoint = (pt: THREE.Vector3) => {
    const px = pt.dot(right);
    const py = pt.dot(up);
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  };

  buildingRoot.traverseVisible((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (!obj.geometry) return;

    let localBox: THREE.Box3 | null = null;
    if (obj instanceof THREE.InstancedMesh) {
      if (obj.count === 0) return;
      if (!obj.boundingBox) obj.computeBoundingBox();
      localBox = obj.boundingBox;
    } else {
      if (!obj.geometry.boundingBox) {
        obj.geometry.computeBoundingBox();
      }
      localBox = obj.geometry.boundingBox;
    }
    if (!localBox || localBox.isEmpty()) return;

    hasAnyMesh = true;

    const lxs = [localBox.min.x, localBox.max.x];
    const lys = [localBox.min.y, localBox.max.y];
    const lzs = [localBox.min.z, localBox.max.z];
    const applyGpuDeform =
      Boolean(gpuDeform) &&
      !(obj instanceof THREE.InstancedMesh) &&
      !obj.userData?.isVfx &&
      isMeshGpuBuildingDeformed(obj) &&
      Boolean(invRoot) &&
      Boolean(toSpace);
    if (applyGpuDeform && invRoot && toSpace) {
      toSpace.multiplyMatrices(invRoot, obj.matrixWorld);
    }
    const projectShadow =
      Boolean(options.includeGroundShadow) &&
      Boolean(options.sunDirection) &&
      (options.sunDirection?.y ?? 0) > 0.15;

    for (const lx of lxs) {
      for (const ly of lys) {
        for (const lz of lzs) {
          if (applyGpuDeform && gpuDeform && toSpace) {
            deformPt.set(lx, ly, lz).applyMatrix4(toSpace);
            evaluateDeformPoint(
              deformPt.x,
              deformPt.y,
              deformPt.z,
              gpuDeform.bounds,
              gpuDeform.config,
              corner,
            );
            corner.applyMatrix4(buildingRoot.matrixWorld);
          } else {
            corner.set(lx, ly, lz).applyMatrix4(obj.matrixWorld);
          }
          overallBox.expandByPoint(corner);
          includePoint(corner);

          // Project upper oriented corners onto Y=0 ground plane along sun ray so
          // rotated buildings and tall spires never clip their soft ground shadow.
          if (projectShadow && corner.y > 0.05 && options.sunDirection) {
            const t = Math.min(corner.y / options.sunDirection.y, 4.2);
            shadowCorner.set(
              corner.x - options.sunDirection.x * t,
              0,
              corner.z - options.sunDirection.z * t,
            );
            includePoint(shadowCorner);
          }
        }
      }
    }
  });

  if (!hasAnyMesh || overallBox.isEmpty()) {
    return {
      frustumHeight: DEFAULT_FRUSTUM_HEIGHT,
      target: new THREE.Vector3(0, 1, 0),
    };
  }

  // Fallback ground-plane shadow pad when no sunDirection was supplied
  if (options.includeGroundShadow && (!options.sunDirection || options.sunDirection.y <= 0.15)) {
    const size = overallBox.getSize(new THREE.Vector3());
    const basePad = Math.max(0.28, Math.min(0.85, size.y * 0.14));
    const shiftX = basePad * 0.85;
    const shiftZ = -basePad * 0.55;

    const groundShadowCorners: [number, number][] = [
      [overallBox.min.x + Math.min(0, shiftX), overallBox.min.z + Math.min(0, shiftZ)],
      [overallBox.max.x + Math.max(0, shiftX), overallBox.min.z + Math.min(0, shiftZ)],
      [overallBox.max.x + Math.max(0, shiftX), overallBox.max.z + Math.max(0, shiftZ)],
      [overallBox.min.x + Math.min(0, shiftX), overallBox.max.z + Math.max(0, shiftZ)],
    ];

    for (const [gx, gz] of groundShadowCorners) {
      corner.set(gx, 0, gz);
      includePoint(corner);
    }
  }

  const spanX = Math.max(0.01, maxX - minX);
  const spanY = Math.max(0.01, maxY - minY);
  const centerX = (minX + maxX) * 0.5;
  const centerY = (minY + maxY) * 0.5;

  // Keep target depth aligned near the overall 3D building center along camera back axis
  const centerDepth = overallBox.getCenter(new THREE.Vector3()).dot(back);
  const target = new THREE.Vector3()
    .addScaledVector(right, centerX)
    .addScaledVector(up, centerY)
    .addScaledVector(back, centerDepth);

  const clampedMargin = Math.min(0.45, Math.max(0, options.marginRatio ?? 0.08));
  const usableFraction = Math.max(0.1, 1 - 2 * clampedMargin);
  const safeAspect =
    options.aspect && Number.isFinite(options.aspect) && options.aspect > 0
      ? options.aspect
      : 1;

  const frustumHeight = Math.max(
    spanY / usableFraction,
    spanX / (usableFraction * safeAspect),
  );

  return { frustumHeight, target };
}

export interface ViewfinderFrameRect {
  x: number;
  y: number;
  size: number;
  innerMarginPx: number;
  viewportWidth: number;
  viewportHeight: number;
  cameraMatchesExport: boolean;
}

export interface ComputeExportFrameRectParams {
  buildingRoot: THREE.Object3D;
  liveCamera: THREE.OrthographicCamera;
  liveTarget: THREE.Vector3;
  livePreset: CameraPreset;
  isCameraLocked: boolean;
  cameraDistance?: number;
  sunDirection?: THREE.Vector3;
  viewportWidth: number;
  viewportHeight: number;
  options: ExportOptions;
}

const SCRATCH_EXPORT_CAM = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 500);

/**
 * Projects the exact 1:1 PNG export crop square (matching `captureSquareAlphaPNG` 1:1)
 * back into the live viewport's CSS pixel coordinates for the interactive Viewfinder overlay.
 */
export function computeExportFrameRect(
  params: ComputeExportFrameRectParams,
): ViewfinderFrameRect | null {
  const {
    buildingRoot,
    liveCamera,
    liveTarget,
    livePreset,
    isCameraLocked,
    cameraDistance = DEFAULT_CAMERA_DISTANCE,
    sunDirection,
    viewportWidth,
    viewportHeight,
    options,
  } = params;

  if (
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return null;
  }

  liveCamera.updateMatrixWorld(true);
  liveCamera.updateProjectionMatrix();

  const liveRight = new THREE.Vector3();
  const liveUp = new THREE.Vector3();
  const liveBack = new THREE.Vector3();
  liveCamera.matrixWorld.extractBasis(liveRight, liveUp, liveBack);
  liveRight.normalize();
  liveUp.normalize();
  liveBack.normalize();

  const activePreset: CameraPreset = options.cameraPreset ?? livePreset;
  const targetExportDir = getCameraDirectionForPreset(activePreset);
  const cameraMatchesExport = options.enforceLockedAngle
    ? isCameraLocked && liveBack.dot(targetExportDir) > 0.999
    : true;

  if (options.framing === 'viewport') {
    const size = Math.min(viewportWidth, viewportHeight);
    return {
      x: (viewportWidth - size) * 0.5,
      y: (viewportHeight - size) * 0.5,
      size,
      innerMarginPx: 0,
      viewportWidth,
      viewportHeight,
      cameraMatchesExport,
    };
  }

  const clampedMargin = Math.min(0.45, Math.max(0, options.marginRatio ?? 0.08));

  // When camera is unlocked (or preset differs) while enforceLockedAngle is ON,
  // export will snap back to the locked angle -> show a centered 1:1 preview square + notice flag.
  if (!cameraMatchesExport) {
    const size = Math.min(viewportWidth, viewportHeight);
    return {
      x: (viewportWidth - size) * 0.5,
      y: (viewportHeight - size) * 0.5,
      size,
      innerMarginPx: size * clampedMargin,
      viewportWidth,
      viewportHeight,
      cameraMatchesExport: false,
    };
  }

  // Match AlphaExporter's exact export camera orientation without mutating liveCamera
  if (options.enforceLockedAngle) {
    restoreLockedCameraPose(
      SCRATCH_EXPORT_CAM,
      liveTarget,
      cameraDistance,
      activePreset,
    );
  } else {
    SCRATCH_EXPORT_CAM.position.copy(liveCamera.position);
    SCRATCH_EXPORT_CAM.quaternion.copy(liveCamera.quaternion);
    SCRATCH_EXPORT_CAM.up.copy(liveCamera.up);
    SCRATCH_EXPORT_CAM.updateMatrixWorld(true);
  }

  buildingRoot.updateWorldMatrix(true, true);
  const { frustumHeight, target } = computeTightProjectedAutoFit(
    buildingRoot,
    SCRATCH_EXPORT_CAM,
    {
      aspect: 1,
      marginRatio: clampedMargin,
      includeGroundShadow: options.includeGroundShadow,
      sunDirection,
    },
  );

  // Project exact top-left & bottom-right corners of the 1:1 export frustum into live screen px
  const half = frustumHeight * 0.5;
  const topLeftWorld = target
    .clone()
    .addScaledVector(liveRight, -half)
    .addScaledVector(liveUp, half);
  const bottomRightWorld = target
    .clone()
    .addScaledVector(liveRight, half)
    .addScaledVector(liveUp, -half);

  topLeftWorld.project(liveCamera);
  bottomRightWorld.project(liveCamera);

  const tlX = (topLeftWorld.x * 0.5 + 0.5) * viewportWidth;
  const tlY = (0.5 - topLeftWorld.y * 0.5) * viewportHeight;
  const brX = (bottomRightWorld.x * 0.5 + 0.5) * viewportWidth;
  const brY = (0.5 - bottomRightWorld.y * 0.5) * viewportHeight;

  const size = (Math.abs(brX - tlX) + Math.abs(brY - tlY)) * 0.5;
  const cx = (tlX + brX) * 0.5;
  const cy = (tlY + brY) * 0.5;

  if (
    !Number.isFinite(size) ||
    size <= 0 ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy)
  ) {
    return null;
  }

  return {
    x: cx - size * 0.5,
    y: cy - size * 0.5,
    size,
    innerMarginPx: size * clampedMargin,
    viewportWidth,
    viewportHeight,
    cameraMatchesExport: true,
  };
}

export interface CaptureSquareAlphaPNGParams {
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  scene: THREE.Scene;
  cameraRig: CameraRig;
  lightingRig: LightingRig;
  buildingRoot: THREE.Group;
  helpersToHide: THREE.Object3D[];
  options: ExportOptions;
  bloomPass?: SelectiveBloomPass;
  illustrationPass?: StylizedIllustrationPass;
}

function renderAndReadCanvas(
  renderer: THREE.WebGLRenderer,
  composer: EffectComposer,
  captureCtx: CanvasRenderingContext2D,
  size: number,
): Uint8ClampedArray {
  composer.render();
  captureCtx.clearRect(0, 0, size, size);
  captureCtx.drawImage(renderer.domElement, 0, 0, size, size);
  return captureCtx.getImageData(0, 0, size, size).data;
}

/**
 * Captures a crisp 1:1 (512, 1024, or 2048) transparent PNG directly from the
 * live WebGL2 + N8AO + AgX composer pipeline, enforcing the locked 25°/50°
 * trimetric camera angle by default and restoring all viewport state in `finally`.
 */
export async function captureSquareAlphaPNG(
  params: CaptureSquareAlphaPNGParams,
): Promise<string> {
  const {
    renderer,
    composer,
    scene,
    cameraRig,
    lightingRig,
    buildingRoot,
    helpersToHide,
    options,
    bloomPass,
    illustrationPass,
  } = params;

  const size = validateExportResolution(options.resolution);

  // Snapshot all mutable viewport/renderer/scene state so finally restores cleanly
  const prevCameraPose = cameraRig.capturePose();
  const prevBackground = scene.background;
  const prevClearColor = new THREE.Color();
  renderer.getClearColor(prevClearColor);
  const prevClearAlpha = renderer.getClearAlpha();
  const prevPixelRatio = renderer.getPixelRatio();
  const prevSize = new THREE.Vector2();
  renderer.getSize(prevSize);
  const prevShadowCatcherVisible = lightingRig.shadowCatcher.visible;
  const prevBuildingVisible = buildingRoot.visible;
  const prevShadowNeedsUpdate = renderer.shadowMap.needsUpdate;
  const prevBloomEnabled = bloomPass?.enabled ?? false;
  const prevBloomOnly = bloomPass?.bloomOnly ?? false;
  const prevBloomBackdrop = bloomPass?.getBackdropColor() ?? null;
  const prevIllustrationEnabled = illustrationPass?.enabled ?? false;
  const prevIllustrationAlphaMatte = illustrationPass?.alphaMatteMode ?? false;
  let restoredShadowNeedsUpdate = false;
  const helperVisibilities = helpersToHide.map((h) => ({ obj: h, visible: h.visible }));

  try {
    // Disable bloom and put StylizedIllustrationPass in alpha-matte bypass during
    // white/black difference-matting passes so alpha extraction stays exact on 1px MSAA edges
    if (bloomPass) {
      bloomPass.enabled = false;
      bloomPass.bloomOnly = false;
    }
    if (illustrationPass) {
      illustrationPass.setAlphaMatteMode(true);
    }
    // 1. Hide all viewport helpers (grid, selection boxes, transform gizmo, sun handle)
    for (const h of helpersToHide) {
      h.visible = false;
    }

    // 2. Enforce requested view or locked camera angle (25°/50° or Isometric 30°/30°)
    const activePreset = options.cameraPreset ?? cameraRig.preset;
    const activeView: CaptureView | undefined = options.view;
    if (activeView) {
      applyCaptureViewPose(
        cameraRig.camera,
        cameraRig.controls.target,
        cameraRig.distance,
        activeView,
      );
    } else if (options.enforceLockedAngle) {
      restoreLockedCameraPose(
        cameraRig.camera,
        cameraRig.controls.target,
        cameraRig.distance,
        activePreset,
      );
    }

    const isCardinalView =
      activeView === 'front' ||
      activeView === 'rear' ||
      activeView === 'left' ||
      activeView === 'right' ||
      activeView === 'top';
    const effectiveGroundShadow = isCardinalView ? false : options.includeGroundShadow;

    // 3. Configure tight 1:1 square frustum (per-mesh projected Auto-Fit or Current Viewport)
    cameraRig.setAspect(1);
    if (options.framing === 'autofit') {
      const sunDirection = lightingRig.sunLight.position
        .clone()
        .sub(lightingRig.sunLight.target.position)
        .normalize();

      buildingRoot.updateMatrixWorld(true);
      const { frustumHeight, target } = computeTightProjectedAutoFit(
        buildingRoot,
        cameraRig.camera,
        {
          aspect: 1,
          marginRatio: options.marginRatio ?? 0.08,
          includeGroundShadow: effectiveGroundShadow,
          sunDirection,
        },
      );
      cameraRig.setFrustumHeight(frustumHeight);
      cameraRig.camera.zoom = 1;
      cameraRig.controls.target.copy(target);
      if (activeView) {
        applyCaptureViewPose(
          cameraRig.camera,
          target,
          cameraRig.distance,
          activeView,
        );
      } else if (options.enforceLockedAngle) {
        restoreLockedCameraPose(
          cameraRig.camera,
          target,
          cameraRig.distance,
          activePreset,
        );
      } else {
        const dir = cameraRig.camera.position.clone().sub(target);
        if (dir.lengthSq() > 1e-6) {
          dir.normalize();
          cameraRig.camera.position.copy(target).addScaledVector(dir, cameraRig.distance);
        }
        cameraRig.camera.lookAt(target);
      }
      cameraRig.camera.updateProjectionMatrix();
      cameraRig.camera.updateMatrixWorld(true);
    }

    // 4. Resize renderer & EffectComposer to exact square target resolution
    renderer.setPixelRatio(1);
    renderer.setSize(size, size, false);
    composer.setPixelRatio(1);
    composer.setSize(size, size);

    const captureCanvas = document.createElement('canvas');
    captureCanvas.width = size;
    captureCanvas.height = size;
    const captureCtx = captureCanvas.getContext('2d', { willReadFrequently: true });
    if (!captureCtx) {
      throw new Error('Failed to create 2D canvas context for PNG export');
    }

    // 5. Measure exact AgX-mapped white reference on an empty white frame
    // Preserve pending shadowMap.needsUpdate so the empty frame doesn't bake an empty shadow map!
    buildingRoot.visible = false;
    lightingRig.setShadowCatcherVisible(false);
    scene.background = new THREE.Color(0xffffff);
    renderer.setClearColor(0xffffff, 1);
    renderer.shadowMap.needsUpdate = false;
    composer.render();
    captureCtx.drawImage(renderer.domElement, 0, 0, size, size);
    const refPx = captureCtx.getImageData(0, 0, 1, 1).data;
    const whiteRef = Math.max(16, (refPx[0] + refPx[1] + refPx[2]) / 3);

    // 6. Restore building + shadow catcher + pending shadow map update according to export option
    buildingRoot.visible = prevBuildingVisible;
    lightingRig.setShadowCatcherVisible(effectiveGroundShadow);
    renderer.shadowMap.needsUpdate = prevShadowNeedsUpdate;
    restoredShadowNeedsUpdate = true;

    // 7. Render beauty + N8AO + AgX over pure white
    scene.background = new THREE.Color(0xffffff);
    renderer.setClearColor(0xffffff, 1);
    const beautyOnWhite = renderAndReadCanvas(renderer, composer, captureCtx, size);

    // 8. Render matte-safe beauty + N8AO + AgX over pure black
    scene.background = new THREE.Color(0x000000);
    renderer.setClearColor(0x000000, 1);
    const beautyOnBlack = renderAndReadCanvas(renderer, composer, captureCtx, size);

    // 8b. When StylizedIllustrationPass is active, render full stylized pass (ink, SSGI,
    // atmosphere, paper tooth) over pure black to pair with the clean difference-matte alpha
    let stylizedOnBlack: Uint8ClampedArray = beautyOnBlack;
    if (illustrationPass && prevIllustrationEnabled) {
      illustrationPass.setAlphaMatteMode(false);
      stylizedOnBlack = renderAndReadCanvas(renderer, composer, captureCtx, size);
    }

    // 9. Extract clean straight-alpha buffer
    let alphaPixels = compositeCleanAlphaBuffer(
      beautyOnWhite,
      beautyOnBlack,
      size,
      size,
      whiteRef,
      stylizedOnBlack,
    );

    // 9b. Viewport-identical SelectiveBloomPass over pure black (linear HDR bloom BEFORE AgX!)
    if (bloomPass && prevBloomEnabled) {
      bloomPass.setBackdropColor(null);
      bloomPass.enabled = true;
      bloomPass.bloomOnly = false;
      const beautyWithBloomOnBlack = renderAndReadCanvas(renderer, composer, captureCtx, size);
      alphaPixels = compositeToneMappedBloomIntoStraightAlpha(
        alphaPixels,
        stylizedOnBlack,
        beautyWithBloomOnBlack,
        size,
        size,
      );
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = size;
    outCanvas.height = size;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) {
      throw new Error('Failed to create output 2D canvas for PNG export');
    }
    outCtx.putImageData(
      new ImageData(new Uint8ClampedArray(alphaPixels), size, size),
      0,
      0,
    );

    return outCanvas.toDataURL('image/png');
  } finally {
    // Restore every single renderer, composer, scene, lighting, and camera property
    buildingRoot.visible = prevBuildingVisible;
    lightingRig.setShadowCatcherVisible(prevShadowCatcherVisible);
    if (!restoredShadowNeedsUpdate) {
      renderer.shadowMap.needsUpdate = prevShadowNeedsUpdate;
    }
    if (bloomPass) {
      bloomPass.bloomOnly = prevBloomOnly;
      bloomPass.enabled = prevBloomEnabled;
      bloomPass.setBackdropColor(prevBloomBackdrop);
    }
    if (illustrationPass) {
      illustrationPass.setAlphaMatteMode(prevIllustrationAlphaMatte);
      illustrationPass.enabled = prevIllustrationEnabled;
    }
    for (const item of helperVisibilities) {
      item.obj.visible = item.visible;
    }
    scene.background = prevBackground;
    renderer.setClearColor(prevClearColor, prevClearAlpha);
    cameraRig.restorePose(prevCameraPose);

    const restoreW = Math.max(1, Math.round(prevSize.x));
    const restoreH = Math.max(1, Math.round(prevSize.y));
    renderer.setPixelRatio(prevPixelRatio);
    renderer.setSize(restoreW, restoreH, false);
    composer.setPixelRatio(prevPixelRatio);
    composer.setSize(restoreW, restoreH);
    composer.render();
  }
}
