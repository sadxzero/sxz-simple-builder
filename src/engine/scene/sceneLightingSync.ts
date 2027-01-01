import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { N8AOPass } from 'n8ao';
import {
  DEFAULT_LIGHTING,
  type BackdropMode,
  type BuildingBlueprint,
  type CameraPreset,
  type LightingConfig,
  type StudioState,
} from '../../types/blueprint';
import {
  CameraRig,
  createReferenceGrid,
  updateReferenceGridCenter,
} from '../CameraRig';
import { LightingRig, computeSunPosition } from '../LightingRig';
import { LocalLightsRig } from '../LocalLightsRig';
import { PainterlyPostPass } from '../PainterlyPostPass';
import { SelectiveBloomPass } from '../SelectiveBloomPass';
import { StylizedIllustrationPass } from '../StylizedIllustrationPass';
import type { StylizedMaterialLibrary } from '../StylizedMaterials';
import { disposeObject3D } from '../geometry';
import {
  MAX_VFX_POINT_LIGHTS,
  createCheckerboardBackgroundTexture,
  resolveAoDisplayMode,
  type AoDisplayMode,
} from './sceneHelpers';

export interface SceneLightingSyncState {
  lastAoDisplayMode: AoDisplayMode | null;
  lastAoTint: string;
  aoDebugMode: boolean;
  backdropMode: BackdropMode;
  checkerboardBgTexture: THREE.CanvasTexture | null;
}

export interface SceneLightingSyncTarget {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  container: HTMLElement;
  cameraRig: CameraRig;
  lightingRig: LightingRig;
  localLightsRig: LocalLightsRig;
  n8aoPass: N8AOPass;
  painterlyPass: PainterlyPostPass;
  illustrationPass: StylizedIllustrationPass;
  bloomPass: SelectiveBloomPass;
  hoverOverlayMaterial: THREE.ShaderMaterial;
  getReferenceGrid: () => THREE.Group;
  getHoverBox: () => THREE.BoxHelper | null;
  computeBuildingBounds: () => THREE.Box3;
  markShadowMapDirty: () => void;
}

export function getHoverAccentColors(mode: BackdropMode): {
  rim: string;
  fill: string;
  box: number;
} {
  if (mode === 'dark') {
    return { rim: '#fbbf24', fill: '#f59e0b', box: 0xfbbf24 };
  }
  return { rim: '#f59e0b', fill: '#fbbf24', box: 0xf59e0b };
}

export function rebuildLocalLightsHelper(
  buildingRoot: THREE.Group,
  localLightsRig: LocalLightsRig,
  activeLighting: LightingConfig,
): void {
  if (localLightsRig.group.parent !== buildingRoot) {
    buildingRoot.add(localLightsRig.group);
  }
  localLightsRig.rebuildFromBuilding(buildingRoot);
  localLightsRig.setIntensityScale(activeLighting.localLightIntensity ?? 0);
}

export function computeBuildingCameraDepthRange(
  bounds: THREE.Box3,
  camera: THREE.Camera,
): { depthNear: number; depthFar: number } {
  if (bounds.isEmpty()) {
    return { depthNear: 0.32, depthFar: 0.68 };
  }
  camera.updateMatrixWorld();
  const corner = new THREE.Vector3();
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        corner.set(
          ix === 0 ? bounds.min.x : bounds.max.x,
          iy === 0 ? bounds.min.y : bounds.max.y,
          iz === 0 ? bounds.min.z : bounds.max.z,
        );
        corner.project(camera);
        const d = corner.z * 0.5 + 0.5;
        if (Number.isFinite(d)) {
          if (d < minZ) minZ = d;
          if (d > maxZ) maxZ = d;
        }
      }
    }
  }
  if (!Number.isFinite(minZ) || !Number.isFinite(maxZ) || maxZ - minZ < 1e-4) {
    return { depthNear: 0.32, depthFar: 0.68 };
  }
  return {
    depthNear: Math.max(0.01, Math.min(0.95, minZ)),
    depthFar: Math.max(minZ + 0.01, Math.min(0.99, maxZ)),
  };
}

export function syncIllustrationPassHelper(
  target: SceneLightingSyncTarget,
  state: SceneLightingSyncState,
  lighting: Partial<LightingConfig> | undefined,
  isExport: boolean,
): void {
  const sunDir = computeSunPosition(
    lighting?.sunAzimuth ?? DEFAULT_LIGHTING.sunAzimuth,
    lighting?.sunElevation ?? DEFAULT_LIGHTING.sunElevation,
    1.0,
  ).normalize();
  const { depthNear, depthFar } = computeBuildingCameraDepthRange(
    target.computeBuildingBounds(),
    target.cameraRig.camera,
  );
  target.illustrationPass.setParams({
    inkOutlineStrength: lighting?.inkOutlineStrength ?? 0,
    inkOutlineColor: lighting?.inkOutlineColor ?? DEFAULT_LIGHTING.inkOutlineColor,
    ssgiBounceStrength: lighting?.ssgiBounceStrength ?? 0,
    atmosphereStrength: lighting?.atmosphereStrength ?? 0,
    atmosphereColor: lighting?.atmosphereColor ?? DEFAULT_LIGHTING.atmosphereColor,
    sunDirectionWorld: sunDir,
    depthNear,
    depthFar,
    aoDebugMode: state.aoDebugMode,
    isExport,
  });
}

export function applyLightingAndAOHelper(
  target: SceneLightingSyncTarget,
  state: SceneLightingSyncState,
  lighting: LightingConfig,
  bounds: THREE.Box3,
): void {
  target.renderer.toneMappingExposure = lighting.exposure;
  target.n8aoPass.configuration.aoRadius = lighting.aoRadius;
  target.n8aoPass.configuration.distanceFalloff = lighting.aoDistanceFalloff;
  target.n8aoPass.configuration.intensity = lighting.aoIntensity;
  const effectiveAoTint = state.aoDebugMode ? '#000000' : lighting.aoTint;
  if (effectiveAoTint !== state.lastAoTint) {
    target.n8aoPass.configuration.color = new THREE.Color(effectiveAoTint);
    state.lastAoTint = effectiveAoTint;
  }
  const nextAoMode = resolveAoDisplayMode(lighting.aoEnabled, state.aoDebugMode, false);
  if (nextAoMode !== state.lastAoDisplayMode) {
    target.n8aoPass.setDisplayMode(nextAoMode);
    state.lastAoDisplayMode = nextAoMode;
  }
  target.painterlyPass.setParams(
    lighting.kuwaharaStrength ?? 0,
    lighting.kuwaharaRadius ?? 3,
    state.aoDebugMode,
    false,
    lighting.brushEdgeBreakup ?? 0,
  );
  syncIllustrationPassHelper(target, state, lighting, false);
  target.localLightsRig.setIntensityScale(lighting.localLightIntensity ?? 0);
  target.bloomPass.setParams(
    lighting.bloomEnabled ?? true,
    lighting.bloomStrength ?? DEFAULT_LIGHTING.bloomStrength,
    lighting.bloomThreshold ?? DEFAULT_LIGHTING.bloomThreshold,
    lighting.bloomRadius ?? DEFAULT_LIGHTING.bloomRadius,
    state.aoDebugMode,
  );
  if (target.lightingRig.applyConfig(lighting, bounds)) {
    target.markShadowMapDirty();
  }
}

export function applyAoDebugModeHelper(
  target: SceneLightingSyncTarget,
  state: SceneLightingSyncState,
  enabled: boolean,
  activeLighting: LightingConfig | undefined,
): boolean {
  if (enabled === state.aoDebugMode) return false;
  state.aoDebugMode = enabled;
  const aoEnabled = activeLighting?.aoEnabled ?? true;
  const tintHex = enabled
    ? '#000000'
    : (activeLighting?.aoTint ?? DEFAULT_LIGHTING.aoTint);
  if (tintHex !== state.lastAoTint) {
    target.n8aoPass.configuration.color = new THREE.Color(tintHex);
    state.lastAoTint = tintHex;
  }
  const nextAoMode = resolveAoDisplayMode(aoEnabled, state.aoDebugMode, false);
  if (nextAoMode !== state.lastAoDisplayMode) {
    target.n8aoPass.setDisplayMode(nextAoMode);
    state.lastAoDisplayMode = nextAoMode;
  }
  target.painterlyPass.setParams(
    activeLighting?.kuwaharaStrength ?? 0,
    activeLighting?.kuwaharaRadius ?? 3,
    state.aoDebugMode,
    false,
    activeLighting?.brushEdgeBreakup ?? 0,
  );
  syncIllustrationPassHelper(target, state, activeLighting, false);
  target.bloomPass.setParams(
    activeLighting?.bloomEnabled ?? DEFAULT_LIGHTING.bloomEnabled,
    activeLighting?.bloomStrength ?? DEFAULT_LIGHTING.bloomStrength,
    activeLighting?.bloomThreshold ?? DEFAULT_LIGHTING.bloomThreshold,
    activeLighting?.bloomRadius ?? DEFAULT_LIGHTING.bloomRadius,
    state.aoDebugMode,
  );
  return true;
}

export function applyBackdropModeHelper(
  target: SceneLightingSyncTarget,
  state: SceneLightingSyncState,
  mode: BackdropMode,
): void {
  state.backdropMode = mode;
  if (mode === 'white') {
    // Bright studio white under AgX while preserving soft lavender ShadowMaterial visibility
    const whiteCol = new THREE.Color(2.4, 2.4, 2.4);
    target.scene.background = whiteCol;
    target.bloomPass.setBackdropColor(whiteCol);
  } else if (mode === 'cream') {
    // Warm HDR cream maps through AgXToneMapping to soft bright cream
    const creamCol = new THREE.Color(2.35, 2.12, 1.78);
    target.scene.background = creamCol;
    target.bloomPass.setBackdropColor(creamCol);
  } else if (mode === 'dark') {
    target.scene.background = new THREE.Color('#161922');
    target.bloomPass.setBackdropColor(null);
  } else {
    if (!state.checkerboardBgTexture && typeof document !== 'undefined') {
      state.checkerboardBgTexture = createCheckerboardBackgroundTexture();
    }
    if (state.checkerboardBgTexture) {
      const w = Math.max(1, target.container.clientWidth);
      const h = Math.max(1, target.container.clientHeight);
      state.checkerboardBgTexture.repeat.set(
        Math.max(8, Math.round(w / 32)),
        Math.max(8, Math.round(h / 32)),
      );
    }
    target.scene.background =
      state.checkerboardBgTexture ?? new THREE.Color('#d8dce3');
    target.bloomPass.setBackdropColor(new THREE.Color('#d8dce3'));
  }
  updateReferenceGridCenter(
    target.getReferenceGrid(),
    target.cameraRig.controls.target.x,
    target.cameraRig.controls.target.z,
    mode,
  );
  const accent = getHoverAccentColors(mode);
  target.hoverOverlayMaterial.uniforms.uRimColor.value.set(accent.rim);
  target.hoverOverlayMaterial.uniforms.uFillColor.value.set(accent.fill);
  const hoverBox = target.getHoverBox();
  if (hoverBox) {
    (hoverBox.material as THREE.LineBasicMaterial).color.setHex(accent.box);
  }
}

export interface SceneRenderPipeline {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  cameraRig: CameraRig;
  lightingRig: LightingRig;
  localLightsRig: LocalLightsRig;
  vfxPaddingLights: THREE.PointLight[];
  referenceGrid: THREE.Group;
  composer: EffectComposer;
  n8aoPass: N8AOPass;
  bloomPass: SelectiveBloomPass;
  outputPass: OutputPass;
  painterlyPass: PainterlyPostPass;
  illustrationPass: StylizedIllustrationPass;
  initialAoMode: AoDisplayMode;
}

export function createSceneRenderPipeline(params: {
  container: HTMLElement;
  width: number;
  height: number;
  materialLibrary: StylizedMaterialLibrary;
  buildingRoot: THREE.Group;
}): SceneRenderPipeline {
  const { container, width, height, materialLibrary, buildingRoot } = params;

  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    alpha: true,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  });
  renderer.debug.checkShaderErrors =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as { __SXZ_CHECK_SHADERS__?: boolean })
        .__SXZ_CHECK_SHADERS__,
    );
  const pr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pr);
  renderer.setSize(width, height, false);
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.display = 'block';
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = DEFAULT_LIGHTING.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const cameraRig = new CameraRig(renderer.domElement, {
    aspect: width / height,
    frustumHeight: 10,
  });

  const lightingRig = new LightingRig(scene);
  lightingRig.initStudioEnvironment(renderer, scene);

  scene.add(buildingRoot);
  const localLightsRig = new LocalLightsRig();
  buildingRoot.add(localLightsRig.group);

  const vfxPaddingLights: THREE.PointLight[] = [];
  for (let i = 0; i < MAX_VFX_POINT_LIGHTS; i++) {
    const pad = new THREE.PointLight(0x000000, 0, 0.001, 2);
    pad.name = `vfx_padding_light_${i}`;
    pad.position.set(0, -10000, 0);
    pad.castShadow = false;
    pad.visible = true;
    pad.userData.isPaddingLight = true;
    vfxPaddingLights.push(pad);
    scene.add(pad);
  }

  const referenceGrid = createReferenceGrid(6, 4);
  scene.add(referenceGrid);

  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(pr);
  composer.setSize(width, height);

  const n8aoPass = new N8AOPass(scene, cameraRig.camera, width, height);
  n8aoPass.configuration.gammaCorrection = false;
  n8aoPass.configuration.halfRes = false;
  n8aoPass.configuration.aoRadius = DEFAULT_LIGHTING.aoRadius;
  n8aoPass.configuration.distanceFalloff = DEFAULT_LIGHTING.aoDistanceFalloff;
  n8aoPass.configuration.intensity = DEFAULT_LIGHTING.aoIntensity;
  n8aoPass.configuration.color = new THREE.Color(DEFAULT_LIGHTING.aoTint);
  const initialAoMode = resolveAoDisplayMode(DEFAULT_LIGHTING.aoEnabled, false, false);
  n8aoPass.setDisplayMode(initialAoMode);
  n8aoPass.setQualityMode('Medium');
  composer.addPass(n8aoPass);

  const getBeautyDepth = () =>
    (
      n8aoPass as unknown as {
        beautyRenderTarget?: { depthTexture?: THREE.Texture | null };
      }
    ).beautyRenderTarget?.depthTexture ?? null;

  const pw = Math.max(1, Math.round(width * pr));
  const ph = Math.max(1, Math.round(height * pr));

  const bloomPass = new SelectiveBloomPass(pw, ph, getBeautyDepth);
  bloomPass.setParams(
    DEFAULT_LIGHTING.bloomEnabled,
    DEFAULT_LIGHTING.bloomStrength,
    DEFAULT_LIGHTING.bloomThreshold,
    DEFAULT_LIGHTING.bloomRadius,
    false,
  );
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const painterlyPass = new PainterlyPostPass(pw, ph, getBeautyDepth);
  composer.addPass(painterlyPass);

  const illustrationPass = new StylizedIllustrationPass(
    pw,
    ph,
    scene,
    cameraRig.camera,
    getBeautyDepth,
    materialLibrary.getBuildingRotCSUniform(),
    materialLibrary.getBuildingDeformGlobals(),
  );
  composer.addPass(illustrationPass);

  return {
    renderer,
    scene,
    cameraRig,
    lightingRig,
    localLightsRig,
    vfxPaddingLights,
    referenceGrid,
    composer,
    n8aoPass,
    bloomPass,
    outputPass,
    painterlyPass,
    illustrationPass,
    initialAoMode,
  };
}

export function syncSceneViewportOptionsHelper(params: {
  blueprint: BuildingBlueprint;
  studioState: StudioState;
  isNewBuilding: boolean;
  cameraRig: CameraRig;
  scene: THREE.Scene;
  referenceGrid: THREE.Group;
  gridVisible: boolean;
  backdropMode: BackdropMode;
  lastFootprintKey: string;
  lastUnlockedCameraSig: string;
  setBackdrop: (mode: BackdropMode) => void;
  setGridVisible: (visible: boolean) => void;
}): {
  referenceGrid: THREE.Group;
  lastFootprintKey: string;
  lastUnlockedCameraSig: string;
  frameRectDirty: boolean;
} {
  const {
    blueprint,
    studioState,
    isNewBuilding,
    cameraRig,
    scene,
    gridVisible,
    backdropMode,
    setBackdrop,
    setGridVisible,
  } = params;
  let referenceGrid = params.referenceGrid;
  let lastFootprintKey = params.lastFootprintKey;
  let lastUnlockedCameraSig = params.lastUnlockedCameraSig;
  let frameRectDirty = false;

  if (studioState.backdrop !== backdropMode) {
    setBackdrop(studioState.backdrop);
  }
  if (studioState.showGrid !== gridVisible) {
    setGridVisible(studioState.showGrid);
  }
  const nextPreset: CameraPreset = studioState.camera.preset ?? 'trimetric_25_50';
  if (nextPreset !== cameraRig.preset) {
    cameraRig.setPreset(nextPreset);
    frameRectDirty = true;
  }
  if (studioState.camera.locked !== cameraRig.isLocked) {
    cameraRig.setLocked(studioState.camera.locked);
    frameRectDirty = true;
  }
  const unlockedCamSig =
    studioState.camera.locked === false && studioState.camera.position
      ? `${studioState.camera.position.join(',')}|${(studioState.camera.target ?? []).join(',')}|${studioState.camera.zoom ?? 1}`
      : '';
  if (unlockedCamSig && (unlockedCamSig !== lastUnlockedCameraSig || isNewBuilding)) {
    cameraRig.setFrustumHeight(10);
    cameraRig.applyState(studioState.camera);
    lastUnlockedCameraSig = unlockedCamSig;
    frameRectDirty = true;
  } else if (!unlockedCamSig) {
    lastUnlockedCameraSig = '';
  }

  const footprintKey = `${blueprint.footprint.width}x${blueprint.footprint.depth}`;
  if (footprintKey !== lastFootprintKey) {
    scene.remove(referenceGrid);
    disposeObject3D(referenceGrid);
    referenceGrid = createReferenceGrid(
      blueprint.footprint.width,
      blueprint.footprint.depth,
    );
    referenceGrid.visible = studioState.showGrid;
    updateReferenceGridCenter(
      referenceGrid,
      cameraRig.controls.target.x,
      cameraRig.controls.target.z,
      studioState.backdrop,
    );
    scene.add(referenceGrid);
    lastFootprintKey = footprintKey;
  }

  return {
    referenceGrid,
    lastFootprintKey,
    lastUnlockedCameraSig,
    frameRectDirty,
  };
}

export function disposeSceneRenderPipeline(params: {
  container: HTMLElement;
  scene: THREE.Scene;
  referenceGrid: THREE.Group;
  lightingSyncState: SceneLightingSyncState;
  lightingRig: LightingRig;
  localLightsRig: LocalLightsRig;
  vfxPaddingLights: THREE.PointLight[];
  cameraRig: CameraRig;
  n8aoPass: N8AOPass;
  painterlyPass: PainterlyPostPass;
  illustrationPass: StylizedIllustrationPass;
  bloomPass: SelectiveBloomPass;
  outputPass: OutputPass;
  composer: EffectComposer;
  renderer: THREE.WebGLRenderer;
}): void {
  const {
    container,
    scene,
    referenceGrid,
    lightingSyncState,
    lightingRig,
    localLightsRig,
    vfxPaddingLights,
    cameraRig,
    n8aoPass,
    painterlyPass,
    illustrationPass,
    bloomPass,
    outputPass,
    composer,
    renderer,
  } = params;

  scene.remove(referenceGrid);
  disposeObject3D(referenceGrid);

  if (lightingSyncState.checkerboardBgTexture) {
    lightingSyncState.checkerboardBgTexture.dispose();
    lightingSyncState.checkerboardBgTexture = null;
  }

  lightingRig.dispose();
  localLightsRig.dispose();
  for (let i = 0; i < vfxPaddingLights.length; i++) {
    const pad = vfxPaddingLights[i];
    pad.visible = false;
    scene.remove(pad);
    if (typeof pad.dispose === 'function') {
      pad.dispose();
    }
  }
  vfxPaddingLights.length = 0;
  cameraRig.dispose();
  n8aoPass.dispose();
  painterlyPass.dispose();
  illustrationPass.dispose();
  bloomPass.dispose();
  outputPass.dispose();
  composer.dispose();
  renderer.dispose();

  if (renderer.domElement.parentNode === container) {
    container.removeChild(renderer.domElement);
  }
}

export function resizeSceneRenderPipeline(params: {
  container: HTMLElement;
  cameraRig: CameraRig;
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  lightingSyncState: SceneLightingSyncState;
}): void {
  const { container, cameraRig, renderer, composer, lightingSyncState } = params;
  const width = Math.max(1, container.clientWidth);
  const height = Math.max(1, container.clientHeight);
  const pr = Math.min(window.devicePixelRatio || 1, 2);

  cameraRig.setAspect(width / height);
  renderer.setPixelRatio(pr);
  renderer.setSize(width, height, false);
  composer.setPixelRatio(pr);
  composer.setSize(width, height);

  if (lightingSyncState.checkerboardBgTexture) {
    lightingSyncState.checkerboardBgTexture.repeat.set(
      Math.max(8, Math.round(width / 32)),
      Math.max(8, Math.round(height / 32)),
    );
  }
}
