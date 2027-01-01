import * as THREE from 'three';
import type { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import type { N8AOPass } from 'n8ao';
import {
  DEFAULT_LIGHTING,
  type CaptureView,
  type ExportOptions,
  type ExportResolution,
  type LightingConfig,
} from '../../types/blueprint';
import {
  captureSquareAlphaPNG,
  computeExportFrameRect,
  validateExportResolution,
  type ViewfinderFrameRect,
} from '../AlphaExporter';
import type { CameraRig } from '../CameraRig';
import { applyBuildingHandPaintAO } from '../HandPaintAO';
import type { LightingRig } from '../LightingRig';
import type { PainterlyPostPass } from '../PainterlyPostPass';
import {
  buildFourAngleMetadata,
  buildOrthoViewsMetadata,
  buildSpritesheetMetadata,
  exportObject3DToGlb,
  packGridAtlas,
} from '../SceneExporter';
import type { SelectiveBloomPass } from '../SelectiveBloomPass';
import type { StylizedIllustrationPass } from '../StylizedIllustrationPass';
import { resolveAoDisplayMode } from './sceneHelpers';
import {
  syncIllustrationPassHelper,
  type SceneLightingSyncState,
  type SceneLightingSyncTarget,
} from './sceneLightingSync';
import type { SceneVfxClock } from './sceneVfxClock';

export interface OrthoViewsExportResult {
  atlasDataUrl: string;
  metadataJson: string;
  cols: number;
  rows: number;
  width: number;
  height: number;
  tileSize: number;
  views: Array<{
    view: 'front' | 'rear' | 'left' | 'right' | 'top';
    label: string;
    dataUrl: string;
  }>;
}

export interface FourAnglesExportResult {
  atlasDataUrl: string;
  metadataJson: string;
  angles: Array<{ label: string; deg: number; dataUrl: string }>;
}

export interface VfxSpritesheetExportResult {
  atlasDataUrl: string;
  metadataJson: string;
  frameCount: number;
  cols: number;
  rows: number;
}

export interface SceneExportContext {
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  scene: THREE.Scene;
  container: HTMLElement;
  cameraRig: CameraRig;
  lightingRig: LightingRig;
  n8aoPass: N8AOPass;
  painterlyPass: PainterlyPostPass;
  illustrationPass: StylizedIllustrationPass;
  bloomPass: SelectiveBloomPass;
  lightingSyncTarget: SceneLightingSyncTarget;
  lightingSyncState: SceneLightingSyncState;
  vfxClock: SceneVfxClock;
  isDisposed: () => boolean;
  getBuildingRoot: () => THREE.Group;
  getHelpersToHide: () => THREE.Object3D[];
  getActiveLighting: () => LightingConfig;
  getBuildingSlug: () => string;
  getBuildingRotationYDeg: () => number;
  setBuildingRotationY: (degrees: number) => void;
  markShadowMapDirty: () => void;
  clearAoIdleTimer: () => void;
  flushPendingDeformAo: () => void;
  requestRender: (extraFrames?: number) => void;
  exportPng: (options: ExportOptions) => Promise<string>;
  capturePreview: (
    resolution?: ExportResolution,
    view?: CaptureView,
    transparent?: boolean,
  ) => Promise<string>;
}

export function getExportFrameRectForScene(
  ctx: SceneExportContext,
  options: ExportOptions,
): ViewfinderFrameRect | null {
  if (ctx.isDisposed()) return null;
  const viewportWidth =
    ctx.renderer.domElement.clientWidth || ctx.container.clientWidth;
  const viewportHeight =
    ctx.renderer.domElement.clientHeight || ctx.container.clientHeight;
  if (viewportWidth <= 0 || viewportHeight <= 0) return null;

  const sunDirection = ctx.lightingRig.sunLight.position
    .clone()
    .sub(ctx.lightingRig.sunLight.target.position)
    .normalize();

  return computeExportFrameRect({
    buildingRoot: ctx.getBuildingRoot(),
    liveCamera: ctx.cameraRig.camera,
    liveTarget: ctx.cameraRig.controls.target,
    livePreset: ctx.cameraRig.preset,
    isCameraLocked: ctx.cameraRig.isLocked,
    cameraDistance: ctx.cameraRig.distance,
    sunDirection,
    viewportWidth,
    viewportHeight,
    options,
  });
}

export async function exportScenePng(
  ctx: SceneExportContext,
  options: ExportOptions,
): Promise<string> {
  ctx.clearAoIdleTimer();
  ctx.n8aoPass.configuration.halfRes = false;
  ctx.flushPendingDeformAo();

  if (ctx.vfxClock.hasUpdaters()) {
    ctx.vfxClock.applyCurrentFrame();
  }

  const activeLighting = ctx.getActiveLighting();
  const state = ctx.lightingSyncState;
  const aoEnabled = activeLighting.aoEnabled ?? true;
  const normalTint = activeLighting.aoTint ?? DEFAULT_LIGHTING.aoTint;
  const exportAoMode = resolveAoDisplayMode(aoEnabled, state.aoDebugMode, true);
  const liveAoMode = resolveAoDisplayMode(aoEnabled, state.aoDebugMode, false);

  if (exportAoMode !== state.lastAoDisplayMode) {
    ctx.n8aoPass.setDisplayMode(exportAoMode);
    state.lastAoDisplayMode = exportAoMode;
  }
  if (state.aoDebugMode && normalTint !== state.lastAoTint) {
    ctx.n8aoPass.configuration.color = new THREE.Color(normalTint);
    state.lastAoTint = normalTint;
  }
  ctx.painterlyPass.setParams(
    activeLighting.kuwaharaStrength ?? 0,
    activeLighting.kuwaharaRadius ?? 3,
    state.aoDebugMode,
    true,
    activeLighting.brushEdgeBreakup ?? 0,
  );
  syncIllustrationPassHelper(ctx.lightingSyncTarget, state, activeLighting, true);
  ctx.bloomPass.setParams(
    activeLighting.bloomEnabled ?? DEFAULT_LIGHTING.bloomEnabled,
    activeLighting.bloomStrength ?? DEFAULT_LIGHTING.bloomStrength,
    activeLighting.bloomThreshold ?? DEFAULT_LIGHTING.bloomThreshold,
    activeLighting.bloomRadius ?? DEFAULT_LIGHTING.bloomRadius,
    state.aoDebugMode,
    true,
  );

  let dataUrl: string;
  try {
    dataUrl = await captureSquareAlphaPNG({
      renderer: ctx.renderer,
      composer: ctx.composer,
      scene: ctx.scene,
      cameraRig: ctx.cameraRig,
      lightingRig: ctx.lightingRig,
      buildingRoot: ctx.getBuildingRoot(),
      helpersToHide: ctx.getHelpersToHide(),
      options,
      bloomPass: ctx.bloomPass,
      illustrationPass: ctx.illustrationPass,
    });
  } finally {
    if (liveAoMode !== state.lastAoDisplayMode) {
      ctx.n8aoPass.setDisplayMode(liveAoMode);
      state.lastAoDisplayMode = liveAoMode;
    }
    const restoreTint = state.aoDebugMode ? '#000000' : normalTint;
    if (restoreTint !== state.lastAoTint) {
      ctx.n8aoPass.configuration.color = new THREE.Color(restoreTint);
      state.lastAoTint = restoreTint;
    }
    ctx.painterlyPass.setParams(
      activeLighting.kuwaharaStrength ?? 0,
      activeLighting.kuwaharaRadius ?? 3,
      state.aoDebugMode,
      false,
      activeLighting.brushEdgeBreakup ?? 0,
    );
    syncIllustrationPassHelper(ctx.lightingSyncTarget, state, activeLighting, false);
    ctx.bloomPass.setParams(
      activeLighting.bloomEnabled ?? DEFAULT_LIGHTING.bloomEnabled,
      activeLighting.bloomStrength ?? DEFAULT_LIGHTING.bloomStrength,
      activeLighting.bloomThreshold ?? DEFAULT_LIGHTING.bloomThreshold,
      activeLighting.bloomRadius ?? DEFAULT_LIGHTING.bloomRadius,
      state.aoDebugMode,
      false,
    );
  }
  ctx.requestRender(1);
  return dataUrl;
}

export async function exportSceneGlb(ctx: SceneExportContext): Promise<ArrayBuffer> {
  ctx.flushPendingDeformAo();
  const root = ctx.getBuildingRoot();
  root.updateMatrixWorld(true);
  return exportObject3DToGlb(root);
}

export async function exportSceneOrthoViews(
  ctx: SceneExportContext,
  options: {
    resolution: ExportResolution;
    imageName?: string;
    onProgress?: (step: number, total: number, label: string) => void;
  },
): Promise<OrthoViewsExportResult> {
  const captureRes = validateExportResolution(options.resolution);
  const tileSize = captureRes > 1024 ? 1024 : captureRes;
  const specs: Array<{ view: 'front' | 'rear' | 'left' | 'right' | 'top'; label: string }> = [
    { view: 'front', label: 'Спереди' },
    { view: 'rear', label: 'Сзади' },
    { view: 'left', label: 'Слева' },
    { view: 'right', label: 'Справа' },
    { view: 'top', label: 'Сверху' },
  ];
  const views: Array<{
    view: 'front' | 'rear' | 'left' | 'right' | 'top';
    label: string;
    dataUrl: string;
  }> = [];

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    options.onProgress?.(i + 1, specs.length, spec.label);
    const dataUrl = await ctx.capturePreview(captureRes, spec.view, true);
    views.push({ view: spec.view, label: spec.label, dataUrl });
  }

  const packed = await packGridAtlas(
    views.map((v) => ({ label: v.view, dataUrl: v.dataUrl })),
    tileSize,
    3,
  );
  const slug = ctx.getBuildingSlug();
  const imageName = options.imageName ?? `${slug}_ortho_5views_${tileSize}.png`;
  const metadata = buildOrthoViewsMetadata({
    image: imageName,
    tileSize,
    width: packed.width,
    height: packed.height,
    cols: packed.cols,
    rows: packed.rows,
    frames: packed.frames.map((frame, idx) => ({
      view: views[idx].view,
      label: views[idx].label,
      x: frame.x,
      y: frame.y,
      w: frame.w,
      h: frame.h,
    })),
  });

  return {
    atlasDataUrl: packed.atlasDataUrl,
    metadataJson: JSON.stringify(metadata, null, 2),
    cols: packed.cols,
    rows: packed.rows,
    width: packed.width,
    height: packed.height,
    tileSize,
    views,
  };
}

export async function exportSceneFourAngles(
  ctx: SceneExportContext,
  options: ExportOptions & {
    imageName?: string;
    onProgress?: (step: number, total: number, label: string) => void;
  },
): Promise<FourAnglesExportResult> {
  const prevRotationDeg = ctx.getBuildingRotationYDeg();
  const tileSize = validateExportResolution(options.resolution);
  const angleSpecs: ReadonlyArray<{ label: 'N' | 'E' | 'S' | 'W'; deg: number }> = [
    { label: 'N', deg: 0 },
    { label: 'E', deg: 90 },
    { label: 'S', deg: 180 },
    { label: 'W', deg: 270 },
  ];
  const angles: Array<{ label: string; deg: number; dataUrl: string }> = [];

  try {
    for (let i = 0; i < angleSpecs.length; i++) {
      const spec = angleSpecs[i];
      options.onProgress?.(i + 1, angleSpecs.length, spec.label);
      ctx.setBuildingRotationY(spec.deg);
      ctx.markShadowMapDirty();
      const dataUrl = await ctx.exportPng(options);
      angles.push({ label: spec.label, deg: spec.deg, dataUrl });
    }

    const packed = await packGridAtlas(
      angles.map((a) => ({ label: a.label, dataUrl: a.dataUrl })),
      tileSize,
      2,
    );
    const slug = ctx.getBuildingSlug();
    const imageName = options.imageName ?? `${slug}_4views_${tileSize}.png`;
    const metadata = buildFourAngleMetadata({
      image: imageName,
      tileSize,
      width: packed.width,
      height: packed.height,
      cols: packed.cols,
      rows: packed.rows,
      frames: packed.frames.map((frame, idx) => ({
        label: frame.label,
        deg: angles[idx].deg,
        x: frame.x,
        y: frame.y,
        w: frame.w,
        h: frame.h,
      })),
    });

    return {
      atlasDataUrl: packed.atlasDataUrl,
      metadataJson: JSON.stringify(metadata, null, 2),
      angles,
    };
  } finally {
    ctx.setBuildingRotationY(prevRotationDeg);
    ctx.clearAoIdleTimer();
    ctx.n8aoPass.configuration.halfRes = false;
    ctx.requestRender(1);
  }
}

export async function exportSceneVfxSpritesheet(
  ctx: SceneExportContext,
  options: ExportOptions & {
    frameCount: number;
    tileSize: 256 | 512;
    fps?: number;
    imageName?: string;
    onProgress?: (step: number, total: number, label: string) => void;
  },
): Promise<VfxSpritesheetExportResult> {
  const prevVfxPaused = ctx.vfxClock.isPaused;
  const prevVfxFrame = ctx.vfxClock.currentFrame;
  const frameCount = Math.max(1, Math.min(48, Math.round(options.frameCount)));
  const tileSize: 256 | 512 = options.tileSize === 256 ? 256 : 512;
  const fps =
    typeof options.fps === 'number' && Number.isFinite(options.fps) && options.fps > 0
      ? Math.round(options.fps)
      : 24;
  // AlphaExporter validates 512 | 1024 | 2048; capture at 512 and downscale cleanly for 256px tiles
  const captureResolution = 512 as const;
  const captured: Array<{ label: string; vfxFrame: number; dataUrl: string }> = [];

  try {
    ctx.vfxClock.setManualFrameState(true, prevVfxFrame);
    for (let i = 0; i < frameCount; i++) {
      const vfxFrame = Math.round((i * 48) / frameCount) % 48;
      const label = `frame_${String(i).padStart(2, '0')}`;
      options.onProgress?.(i + 1, frameCount, label);
      ctx.vfxClock.setManualFrameState(true, vfxFrame);
      const dataUrl = await ctx.exportPng({
        ...options,
        resolution: captureResolution,
      });
      captured.push({ label, vfxFrame, dataUrl });
    }

    const packed = await packGridAtlas(
      captured.map((f) => ({ label: f.label, dataUrl: f.dataUrl })),
      tileSize,
    );
    const slug = ctx.getBuildingSlug();
    const imageName = options.imageName ?? `${slug}_vfx_${frameCount}f.png`;
    const metadata = buildSpritesheetMetadata({
      image: imageName,
      tileSize,
      width: packed.width,
      height: packed.height,
      cols: packed.cols,
      rows: packed.rows,
      fps,
      loopFrames: 48,
      frames: packed.frames.map((frame, idx) => ({
        label: frame.label,
        vfxFrame: captured[idx].vfxFrame,
        x: frame.x,
        y: frame.y,
        w: frame.w,
        h: frame.h,
      })),
    });

    return {
      atlasDataUrl: packed.atlasDataUrl,
      metadataJson: JSON.stringify(metadata, null, 2),
      frameCount,
      cols: packed.cols,
      rows: packed.rows,
    };
  } finally {
    ctx.vfxClock.restoreAfterManualCapture(prevVfxPaused, prevVfxFrame);
    ctx.requestRender(1);
  }
}

export async function captureScenePreview(
  ctx: SceneExportContext,
  resolution: ExportResolution = 1024,
  view?: CaptureView,
  transparent: boolean = false,
): Promise<string> {
  const safeRes = validateExportResolution(resolution);
  const isCardinal =
    view === 'front' ||
    view === 'rear' ||
    view === 'left' ||
    view === 'right' ||
    view === 'top';
  const alphaPngDataUrl = await ctx.exportPng({
    resolution: safeRes,
    includeGroundShadow: !isCardinal,
    framing: 'autofit',
    marginRatio: isCardinal ? 0.04 : 0.08,
    enforceLockedAngle: true,
    ...(view ? { view } : {}),
  });

  if (transparent) {
    return alphaPngDataUrl;
  }

  // Composite over crisp studio white so visual inspection matches Screen 2 cleanly
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = safeRes;
      canvas.height = safeRes;
      const c2d = canvas.getContext('2d');
      if (!c2d) {
        resolve(alphaPngDataUrl);
        return;
      }
      c2d.fillStyle = '#ffffff';
      c2d.fillRect(0, 0, safeRes, safeRes);
      c2d.drawImage(img, 0, 0, safeRes, safeRes);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () =>
      reject(new Error('Failed to composite capture preview PNG'));
    img.src = alphaPngDataUrl;
  });
}

// Re-export applyBuildingHandPaintAO only if needed internally; keep unused imports zero
export function flushDeformHandPaintAO(buildingRoot: THREE.Group): void {
  applyBuildingHandPaintAO(buildingRoot);
}
