import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { N8AOPass } from 'n8ao';
import {
  DEFAULT_DEFORM,
  DEFAULT_LIGHTING,
  DEFAULT_PALETTE,
  type BackdropMode,
  type BlueprintElement,
  type BuildingBlueprint,
  type CameraPreset,
  type CaptureView,
  type CustomMaterialOverride,
  type DeformConfig,
  type ElementGroup,
  type ExportOptions,
  type LightingConfig,
  type StudioState,
  type Vec3,
} from '../types/blueprint';
import { CameraRig, createReferenceGrid, updateReferenceGridCenter } from './CameraRig';
import {
  getDistinctDetailBucketSamples,
  getElementDetailBucket,
  isElementVisibleAtDetail,
} from './DetailResolver';
import { LightingRig, vectorToSunAngles } from './LightingRig';
import { PainterlyPostPass } from './PainterlyPostPass';
import { StylizedMaterialLibrary } from './StylizedMaterials';
import {
  mergeBlueprintWithStudioState,
  resolveMergedMaterialOverrides,
  type EffectiveElement,
} from './stateMerge';
import {
  captureSquareAlphaPNG,
  computeExportFrameRect,
  validateExportResolution,
  type ViewfinderFrameRect,
} from './AlphaExporter';
import { applyBuildingHandPaintAO } from './HandPaintAO';
import {
  applyBuildingDeform,
  buildElementObject,
  disposeObject3D,
  isDeformActive,
} from './geometry';

export type { ViewfinderFrameRect };

export function computeBakedVertexColorOverrideSig(
  el: Pick<EffectiveElement, 'type' | 'materialSlot' | 'customMaterial'>,
  slotOverrides: Record<string, CustomMaterialOverride | undefined>,
): string {
  const isBakedVertexColorType =
    el.type === 'tapered_curve' ||
    el.type === 'floating_rock_island' ||
    el.type === 'stylized_tree' ||
    el.type === 'stylized_bush' ||
    el.type === 'organic_timber' ||
    el.type === 'layered_rock';
  if (!isBakedVertexColorType) return '';
  const slotKey =
    el.materialSlot ??
    (el.type === 'tapered_curve'
      ? 'trim'
      : el.type === 'floating_rock_island' || el.type === 'layered_rock'
        ? 'stone'
        : el.type === 'organic_timber'
          ? 'wood'
          : el.type === 'stylized_bush'
            ? 'grass'
            : 'foliage');
  const primaryOvr = el.customMaterial?.color || slotOverrides[slotKey]?.color ? '1' : '0';
  if (el.type === 'layered_rock') {
    const grassOvr = slotOverrides.grass?.color ? '1' : '0';
    return `${primaryOvr}${grassOvr}`;
  }
  return primaryOvr;
}

export type TransformMode = 'select' | 'translate' | 'rotate' | 'scale';

export interface SceneManagerCallbacks {
  onSelectElement?: (
    elementId: string | null,
    modifiers?: { shiftKey?: boolean; altKey?: boolean },
  ) => void;
  onHoverElement?: (elementId: string | null) => void;
  onTransformCommit?: (
    elementId: string,
    delta: { positionDelta?: Vec3; rotationDelta?: Vec3; scaleMult?: Vec3 },
  ) => void;
  onGroupTransformCommit?: (
    groupId: string,
    delta: { positionDelta?: Vec3; rotationDelta?: Vec3; scaleMult?: Vec3 },
  ) => void;
  onSunDrag?: (azimuthDeg: number, elevationDeg: number) => void;
  onCameraChange?: (state: {
    locked: boolean;
    preset?: CameraPreset;
    target: Vec3;
    zoom: number;
    position?: Vec3;
  }) => void;
  onPBRPreviewsGenerated?: (
    targetKey: string,
    previews: { normal: string; roughness: string; ao: string; height: string },
  ) => void;
  onViewportFrameChange?: () => void;
}

interface CacheMeta {
  elementId: string;
  paramsSig: string;
}

interface PrewarmTask {
  element: EffectiveElement;
  paramsSig: string;
  cacheKey: string;
  buildDetail: number;
}

interface SubDetailNode {
  obj: THREE.Object3D;
  minDetail: number;
}

function collectSubDetailNodes(group: THREE.Group): SubDetailNode[] {
  const nodes: SubDetailNode[] = [];
  group.traverse((child) => {
    const md = child.userData?.subMinDetail;
    if (typeof md === 'number') {
      nodes.push({ obj: child, minDetail: md });
    }
  });
  return nodes;
}

function syncSubDetailVisibility(group: THREE.Group, detailLevel: number): boolean {
  const nodes = group.userData?.subDetailNodes as SubDetailNode[] | undefined;
  if (!nodes || nodes.length === 0) return false;
  let changed = false;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const nextVis = detailLevel >= n.minDetail;
    if (n.obj.visible !== nextVis) {
      n.obj.visible = nextVis;
      changed = true;
    }
  }
  return changed;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function createCheckerboardBackgroundTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#dde1e8';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#c5cbd6';
    ctx.fillRect(0, 0, size / 2, size / 2);
    ctx.fillRect(size / 2, size / 2, size / 2, size / 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(20, 20);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function isObjectEffectivelyVisible(obj: THREE.Object3D | null): boolean {
  let curr: THREE.Object3D | null = obj;
  while (curr) {
    if (!curr.visible) return false;
    curr = curr.parent;
  }
  return true;
}

function resolveElementIdFromObject(obj: THREE.Object3D | null): string | null {
  if (!isObjectEffectivelyVisible(obj)) return null;
  let curr: THREE.Object3D | null = obj;
  while (curr) {
    if (
      typeof curr.userData?.elementId === 'string' &&
      curr.userData.elementId.length > 0
    ) {
      return curr.userData.elementId;
    }
    curr = curr.parent;
  }
  return null;
}

function lightingConfigsEqual(a: LightingConfig | null, b: LightingConfig): boolean {
  if (!a) return false;
  return (
    a.sunColor === b.sunColor &&
    a.sunIntensity === b.sunIntensity &&
    a.sunAzimuth === b.sunAzimuth &&
    a.sunElevation === b.sunElevation &&
    a.shadowSoftness === b.shadowSoftness &&
    a.shadowOpacity === b.shadowOpacity &&
    a.shadowTint === b.shadowTint &&
    a.hemiSkyColor === b.hemiSkyColor &&
    a.hemiGroundColor === b.hemiGroundColor &&
    a.hemiIntensity === b.hemiIntensity &&
    a.fillColor === b.fillColor &&
    a.fillIntensity === b.fillIntensity &&
    a.aoEnabled === b.aoEnabled &&
    a.aoIntensity === b.aoIntensity &&
    a.aoRadius === b.aoRadius &&
    a.aoDistanceFalloff === b.aoDistanceFalloff &&
    a.aoTint === b.aoTint &&
    a.exposure === b.exposure &&
    a.handPaintStrength === b.handPaintStrength &&
    a.handPaintStyle === b.handPaintStyle &&
    a.envIntensity === b.envIntensity &&
    a.painterlyLighting === b.painterlyLighting &&
    a.painterlyBands === b.painterlyBands &&
    a.painterlyShadowColor === b.painterlyShadowColor &&
    a.kuwaharaStrength === b.kuwaharaStrength &&
    a.kuwaharaRadius === b.kuwaharaRadius &&
    a.foliageTranslucency === b.foliageTranslucency
  );
}

function deformConfigsEqual(a: DeformConfig | null, b: DeformConfig): boolean {
  if (!a) return false;
  return (
    Math.abs(a.taper - b.taper) < 1e-4 &&
    Math.abs(a.flare - b.flare) < 1e-4 &&
    Math.abs(a.bulge - b.bulge) < 1e-4 &&
    Math.abs(a.bendX - b.bendX) < 1e-4 &&
    Math.abs(a.bendZ - b.bendZ) < 1e-4 &&
    Math.abs(a.leanX - b.leanX) < 1e-4 &&
    Math.abs(a.leanZ - b.leanZ) < 1e-4 &&
    Math.abs(a.sag - b.sag) < 1e-4 &&
    Math.abs(a.twist - b.twist) < 1e-4 &&
    Math.abs(a.jitter - b.jitter) < 1e-4 &&
    Math.abs(a.yStart - b.yStart) < 1e-4 &&
    a.seed === b.seed
  );
}

function resolveMergedDeform(
  blueprint: BuildingBlueprint,
  studioDeform?: Partial<DeformConfig>,
): DeformConfig {
  return {
    ...DEFAULT_DEFORM,
    ...(blueprint.defaultDeform ?? {}),
    ...(studioDeform ?? {}),
  };
}

function resolveMergedPalette(
  blueprintPalette: Record<string, string>,
  materialOverrides: Record<string, CustomMaterialOverride>,
): Record<string, string> {
  const palette: Record<string, string> = { ...blueprintPalette };
  for (const [slot, matOverride] of Object.entries(materialOverrides)) {
    if (matOverride?.color) {
      palette[slot] = matOverride.color;
    }
  }
  return palette;
}

function resolveMergedLighting(
  blueprint: BuildingBlueprint,
  studioLighting: LightingConfig,
): LightingConfig {
  return {
    ...DEFAULT_LIGHTING,
    ...(blueprint.defaultLighting ?? {}),
    ...studioLighting,
  };
}

export type AoDisplayMode = 'Combined' | 'AO' | 'No AO';

/**
 * Resolves the N8AOPass display mode cleanly, automatically bypassing grayscale
 * AO debug visualization during transparent PNG exports so difference matting stays intact.
 */
export function resolveAoDisplayMode(
  aoEnabled: boolean,
  aoDebugMode: boolean,
  forAlphaExport: boolean = false,
): AoDisplayMode {
  if (!aoEnabled) return 'No AO';
  if (aoDebugMode && !forAlphaExport) return 'AO';
  return 'Combined';
}

export type ViewportClickAction =
  | { kind: 'clear' }
  | { kind: 'noop' }
  | { kind: 'toggle_element'; elementId: string }
  | { kind: 'select_group'; groupId: string }
  | { kind: 'select_element'; elementId: string };

/**
 * Resolves a viewport click into hierarchical group-first selection (outermost category ->
 * custom subgroup -> individual element), Alt+Click immediate member drill-down,
 * sibling element editing when already drilled down, Shift+Click multi-selection toggle, or clear.
 */
export function resolveViewportClickAction(params: {
  hitId: string | null;
  hitGroupId?: string | null;
  hitGroupChain?: readonly string[];
  currentGroupId: string | null;
  currentSelectedIds: readonly string[];
  currentMemberGroupId?: string | null;
  shiftKey: boolean;
  altKey: boolean;
}): ViewportClickAction {
  const {
    hitId,
    hitGroupId = null,
    hitGroupChain,
    currentGroupId,
    currentSelectedIds,
    currentMemberGroupId = null,
    shiftKey,
    altKey,
  } = params;
  if (!hitId) {
    return shiftKey ? { kind: 'noop' } : { kind: 'clear' };
  }
  if (shiftKey) {
    return { kind: 'toggle_element', elementId: hitId };
  }
  const chain =
    hitGroupChain && hitGroupChain.length > 0
      ? hitGroupChain
      : hitGroupId
        ? [hitGroupId]
        : [];
  if (chain.length === 0 || altKey) {
    return { kind: 'select_element', elementId: hitId };
  }
  // If user already drilled down to an individual element inside the same immediate group,
  // clicking a sibling stays at element level instead of bouncing back up to the group.
  if (
    !currentGroupId &&
    currentSelectedIds.length === 1 &&
    currentMemberGroupId &&
    currentMemberGroupId === chain[chain.length - 1]
  ) {
    return { kind: 'select_element', elementId: hitId };
  }
  const curIdx = currentGroupId ? chain.indexOf(currentGroupId) : -1;
  if (curIdx === -1) {
    return { kind: 'select_group', groupId: chain[0] };
  }
  if (curIdx < chain.length - 1) {
    return { kind: 'select_group', groupId: chain[curIdx + 1] };
  }
  return { kind: 'select_element', elementId: hitId };
}

export class SceneManager {
  private readonly container: HTMLElement;
  private readonly callbacks: SceneManagerCallbacks;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly cameraRig: CameraRig;
  private readonly lightingRig: LightingRig;
  private readonly materialLibrary: StylizedMaterialLibrary;
  private readonly composer: EffectComposer;
  private readonly n8aoPass: N8AOPass;
  private readonly painterlyPass: PainterlyPostPass;
  private readonly outputPass: OutputPass;
  private readonly transformControls: TransformControls;
  private readonly transformHelper: THREE.Object3D;

  private buildingRoot: THREE.Group;
  private referenceGrid: THREE.Group;
  private selectionBox: THREE.BoxHelper | null = null;
  private extraSelectionBoxes: THREE.BoxHelper[] = [];
  private hoverBox: THREE.BoxHelper | null = null;
  private checkerboardBgTexture: THREE.CanvasTexture | null = null;

  private currentBlueprint: BuildingBlueprint | null = null;
  private currentStudioState: StudioState | null = null;
  private currentSlug: string | null = null;
  private lastFootprintKey: string = '';
  private lastAppliedLighting: LightingConfig | null = null;
  private lastAoDisplayMode: AoDisplayMode | null = null;
  private aoDebugMode: boolean = false;
  private lastAoTint: string = '';
  private buildingRotationYDeg: number = 0;

  // Fast-path reference memoization so material/rotation/lighting ticks skip merge & element reconciliation!
  private lastBlueprintRef: BuildingBlueprint | null = null;
  private lastElementOverridesRef: StudioState['elementOverrides'] | null = null;
  private lastGroupsRef: StudioState['groups'] | null = null;
  private lastUserAddedRef: StudioState['userAddedElements'] | null = null;
  private lastMaterialOverridesRef: StudioState['materialOverrides'] | null = null;
  private lastPaletteRef: Record<string, string> | null = null;
  private lastDetailLevel: number = NaN;
  private lastSlotColorMask: string = '';
  private lastMergedElements: EffectiveElement[] = [];
  private lastEffectiveGroups: Record<string, ElementGroup> = {};
  private lastElementMatOverrides: Record<string, CustomMaterialOverride | undefined> = {};
  private lastMergedSlotOverrides: Record<string, CustomMaterialOverride> = {};
  private lastMergedPalette: Record<string, string> = { ...DEFAULT_PALETTE };

  // Cached exact bounds & rotation-invariant shadow bounds (avoids per-degree mesh traversal!)
  private cachedBuildingBounds: THREE.Box3 | null = null;
  private cachedRotationInvariantBounds: THREE.Box3 | null = null;

  // Incremental reconciler & per-element geometry cache (`elId|paramsSig|detailBucket` -> Group)
  private readonly elementGroupCache = new Map<string, THREE.Group>();
  private readonly elementCacheMeta = new Map<string, CacheMeta>();
  private readonly activeElementGroups = new Map<
    string,
    { cacheKey: string; group: THREE.Group }
  >();
  private readonly groupContainers = new Map<
    string,
    { root: THREE.Group; offset: THREE.Group; pivot: Vec3 }
  >();
  private readonly paramsJsonCache = new WeakMap<object, string>();
  private readonly baseElementsById = new Map<string, BlueprintElement>();
  private vfxUpdaters: Array<(timeSec: number) => void> = [];
  private readonly vfxStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  private vfxPaused = false;
  private vfxFrame = 0;
  private lastRenderedVfxFrame = -1;
  private lastAppliedBuildingDeform: DeformConfig | null = null;
  private deformAoTimerId: ReturnType<typeof setTimeout> | null = null;

  // Idle pre-warming queue for remaining adaptive detail buckets (eliminates cold drag spikes!)
  private prewarmQueue: PrewarmTask[] = [];
  private prewarmTimerId: ReturnType<typeof setTimeout> | null = null;
  private prewarmIdleId: number | null = null;
  private prewarmGeneration: number = 0;

  private selectedElementId: string | null = null;
  private selectedElementIds: string[] = [];
  private selectedGroupId: string | null = null;
  private hoveredElementId: string | null = null;
  private transformMode: TransformMode = 'select';
  private gridVisible: boolean = true;
  private sunGizmoVisible: boolean = false;
  private backdropMode: BackdropMode = 'white';

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNDC = new THREE.Vector2();
  private pointerDownPos: { x: number; y: number } | null = null;
  private isDraggingGizmo = false;
  private isDraggingSun = false;
  private forceTransformReconcile = false;

  // On-demand render scheduler (0% idle GPU usage, instant response on changes)
  private resizeObserver: ResizeObserver | null = null;
  private animationFrameId: number | null = null;
  private isRenderScheduled = false;
  private needsRender = true;
  private viewportFrameDirty = true;
  private dampingFramesRemaining = 0;
  private disposed = false;

  constructor(container: HTMLElement, callbacks: SceneManagerCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    const width = Math.max(1, container.clientWidth || 800);
    const height = Math.max(1, container.clientHeight || 600);

    // 1. WebGL2 Renderer with AgX tone mapping & soft shadows
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = DEFAULT_LIGHTING.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.container.appendChild(this.renderer.domElement);

    // 2. Scene, CameraRig (exact 25°/50° & Isometric 30°/30°), LightingRig & MaterialLibrary
    this.scene = new THREE.Scene();
    this.cameraRig = new CameraRig(this.renderer.domElement, {
      aspect: width / height,
      frustumHeight: 10,
    });
    this.cameraRig.controls.addEventListener('change', this.handleCameraControlChange);
    this.cameraRig.controls.addEventListener('end', this.handleCameraControlEnd);

    this.lightingRig = new LightingRig(this.scene);
    this.lightingRig.initStudioEnvironment(this.renderer, this.scene);

    this.materialLibrary = new StylizedMaterialLibrary(DEFAULT_PALETTE);
    this.materialLibrary.onPreviewsReady = (targetKey, previews) => {
      this.callbacks.onPBRPreviewsGenerated?.(targetKey, previews);
    };
    this.materialLibrary.onMaterialDirty = () => {
      this.requestRender(1);
    };

    // 3. Building root & default 6x4 reference grid
    this.buildingRoot = new THREE.Group();
    this.buildingRoot.name = 'building_root';
    this.scene.add(this.buildingRoot);

    this.referenceGrid = createReferenceGrid(6, 4);
    this.lastFootprintKey = '6x4';
    this.scene.add(this.referenceGrid);

    // 4. Post-processing: EffectComposer + N8AOPass (ortho-calibrated) + OutputPass (AgX)
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.composer.setSize(width, height);

    this.n8aoPass = new N8AOPass(
      this.scene,
      this.cameraRig.camera,
      width,
      height,
    );
    this.n8aoPass.configuration.gammaCorrection = false;
    this.n8aoPass.configuration.halfRes = false;
    this.n8aoPass.configuration.aoRadius = DEFAULT_LIGHTING.aoRadius;
    this.n8aoPass.configuration.distanceFalloff = DEFAULT_LIGHTING.aoDistanceFalloff;
    this.n8aoPass.configuration.intensity = DEFAULT_LIGHTING.aoIntensity;
    this.n8aoPass.configuration.color = new THREE.Color(DEFAULT_LIGHTING.aoTint);
    this.lastAoTint = DEFAULT_LIGHTING.aoTint;
    this.lastAoDisplayMode = resolveAoDisplayMode(DEFAULT_LIGHTING.aoEnabled, false, false);
    this.n8aoPass.setDisplayMode(this.lastAoDisplayMode);
    this.n8aoPass.setQualityMode('Medium');
    this.composer.addPass(this.n8aoPass);

    const pr = Math.min(window.devicePixelRatio || 1, 2);
    this.painterlyPass = new PainterlyPostPass(
      Math.max(1, Math.round(width * pr)),
      Math.max(1, Math.round(height * pr)),
      () =>
        (
          this.n8aoPass as unknown as {
            beautyRenderTarget?: { depthTexture?: THREE.Texture | null };
          }
        ).beautyRenderTarget?.depthTexture ?? null,
    );
    this.composer.addPass(this.painterlyPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    // 5. TransformControls (Three r187 extends Controls; add getHelper() to scene)
    this.transformControls = new TransformControls(
      this.cameraRig.camera,
      this.renderer.domElement,
    );
    this.transformControls.setSpace('world');
    this.transformControls.addEventListener('change', this.handleTransformChange);
    this.transformControls.addEventListener(
      'dragging-changed',
      this.handleTransformDraggingChanged,
    );
    this.transformControls.addEventListener(
      'objectChange',
      this.handleTransformObjectChange,
    );

    this.transformHelper = this.transformControls.getHelper();
    this.transformHelper.userData.isHelper = true;
    this.transformHelper.visible = false;
    this.scene.add(this.transformHelper);

    // 6. Backdrop & interactive pointer / resize listeners
    this.setBackdrop('white');

    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
    }

    this.requestRender(2);
  }

  public requestRender(extraFrames: number = 0): void {
    if (this.disposed) return;
    this.needsRender = true;
    if (extraFrames > this.dampingFramesRemaining) {
      this.dampingFramesRemaining = extraFrames;
    }
    if (!this.isRenderScheduled) {
      this.isRenderScheduled = true;
      this.animationFrameId = window.requestAnimationFrame(this.renderFrame);
    }
  }

  private markViewportFrameDirty(): void {
    this.viewportFrameDirty = true;
  }

  private renderFrame = (): void => {
    this.isRenderScheduled = false;
    this.animationFrameId = null;
    if (this.disposed) return;

    const hasLiveVfx = this.vfxUpdaters.length > 0 && !this.vfxPaused;
    if (this.needsRender || this.dampingFramesRemaining > 0 || hasLiveVfx) {
      let shouldComposite = this.needsRender || this.dampingFramesRemaining > 0;
      this.needsRender = false;

      if (this.vfxUpdaters.length > 0) {
        if (this.vfxPaused) {
          if (this.lastRenderedVfxFrame !== this.vfxFrame) {
            const tSec = this.vfxFrame / 24;
            for (let i = 0; i < this.vfxUpdaters.length; i++) {
              this.vfxUpdaters[i](tSec);
            }
            this.lastRenderedVfxFrame = this.vfxFrame;
            shouldComposite = true;
          }
        } else {
          // Quantized 24 FPS monotonic playback (continuous for water/VFX with zero 2s jump!)
          const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
          const frameIdx = Math.floor(((nowMs - this.vfxStartMs) / 1000) * 24);
          if (frameIdx !== this.lastRenderedVfxFrame) {
            const tSec = frameIdx / 24;
            for (let i = 0; i < this.vfxUpdaters.length; i++) {
              this.vfxUpdaters[i](tSec);
            }
            this.lastRenderedVfxFrame = frameIdx;
            shouldComposite = true;
          }
        }
      }

      if (shouldComposite) {
        this.cameraRig.update();
        if (this.selectionBox) {
          this.selectionBox.update();
        }
        for (let i = 0; i < this.extraSelectionBoxes.length; i++) {
          this.extraSelectionBoxes[i].update();
        }
        this.composer.render();

        if (this.viewportFrameDirty) {
          this.viewportFrameDirty = false;
          this.callbacks.onViewportFrameChange?.();
        }
      }

      const keepVfxAlive =
        hasLiveVfx &&
        (typeof document === 'undefined' || document.visibilityState !== 'hidden');
      if (this.dampingFramesRemaining > 0 || keepVfxAlive) {
        if (this.dampingFramesRemaining > 0) {
          this.dampingFramesRemaining--;
        }
        this.isRenderScheduled = true;
        this.animationFrameId = window.requestAnimationFrame(this.renderFrame);
      }
    }
  };

  private computeElementParamsSig(el: EffectiveElement): string {
    let paramsJson = this.paramsJsonCache.get(el.params as object);
    if (paramsJson === undefined) {
      paramsJson = JSON.stringify(el.params);
      this.paramsJsonCache.set(el.params as object, paramsJson);
    }
    const deformSig = el.effectiveDeform ? JSON.stringify(el.effectiveDeform) : '';
    const bakedColorOvr = computeBakedVertexColorOverrideSig(
      el,
      this.lastMergedSlotOverrides,
    );
    return `${el.type}|${el.materialSlot ?? ''}|${el.colorOverride ?? ''}|${el.customMaterial ? '1' : '0'}|${bakedColorOvr}|${deformSig}|${paramsJson}`;
  }

  private cancelPrewarm(): void {
    this.prewarmGeneration++;
    this.prewarmQueue = [];
    if (this.prewarmTimerId !== null) {
      clearTimeout(this.prewarmTimerId);
      this.prewarmTimerId = null;
    }
    if (
      this.prewarmIdleId !== null &&
      typeof window !== 'undefined' &&
      'cancelIdleCallback' in window
    ) {
      (window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(
        this.prewarmIdleId,
      );
      this.prewarmIdleId = null;
    }
  }

  /**
   * Pre-warms all remaining discrete detail buckets (and any currently hidden static elements)
   * in tiny non-blocking idle slices right after initial building load so even the VERY FIRST
   * cold 100 -> 0 -> 100 Detail Level drag runs at < 0.2ms/tick with zero spikes!
   */
  private enqueueDetailBucketPrewarm(elements: EffectiveElement[]): void {
    this.cancelPrewarm();
    const gen = this.prewarmGeneration;
    const queuedKeys = new Set<string>();
    const tasks: PrewarmTask[] = [];

    for (const el of elements) {
      if (el.isDeleted) continue;
      const paramsSig = this.computeElementParamsSig(el);
      const samples = getDistinctDetailBucketSamples(el);

      if (samples.length === 0) {
        // Static element: if not yet cached (e.g. loaded at detail < minDetail), pre-warm once at 100
        const cacheKey = `${el.id}|${paramsSig}|static`;
        if (!this.elementGroupCache.has(cacheKey) && !queuedKeys.has(cacheKey)) {
          queuedKeys.add(cacheKey);
          tasks.push({ element: el, paramsSig, cacheKey, buildDetail: 100 });
        }
      } else {
        for (const { bucket, sampleDetail } of samples) {
          const cacheKey = `${el.id}|${paramsSig}|${bucket}`;
          if (!this.elementGroupCache.has(cacheKey) && !queuedKeys.has(cacheKey)) {
            queuedKeys.add(cacheKey);
            tasks.push({ element: el, paramsSig, cacheKey, buildDetail: sampleDetail });
          }
        }
      }
    }

    if (tasks.length === 0) return;
    this.prewarmQueue = tasks;
    this.scheduleNextPrewarmSlice(gen);
  }

  private scheduleNextPrewarmSlice(gen: number): void {
    if (this.disposed || gen !== this.prewarmGeneration || this.prewarmQueue.length === 0) {
      return;
    }

    const runSlice = () => {
      this.prewarmTimerId = null;
      this.prewarmIdleId = null;
      if (this.disposed || gen !== this.prewarmGeneration) return;

      const sliceBudgetMs = 12;
      const start = performance.now();
      const palette = this.lastMergedPalette;
      const materialOverrides = this.lastMergedSlotOverrides;

      while (this.prewarmQueue.length > 0) {
        const task = this.prewarmQueue.shift()!;
        if (!this.elementGroupCache.has(task.cacheKey)) {
          const group = buildElementObject(task.element, {
            detailLevel: task.buildDetail,
            palette,
            materials: this.materialLibrary,
            materialOverrides,
            includeSubDetailNodes: true,
            onAsyncAssetLoaded: () => {
              if (this.disposed) return;
              this.cachedBuildingBounds = null;
              this.cachedRotationInvariantBounds = null;
              applyBuildingHandPaintAO(this.buildingRoot);
              if (this.currentStudioState) {
                this.lightingRig.applyConfig(
                  this.currentStudioState.lighting,
                  this.getShadowBounds(),
                );
              }
              this.refreshSelectionVisuals();
              this.markViewportFrameDirty();
              this.requestRender(1);
            },
          });
          group.userData.subDetailNodes = collectSubDetailNodes(group);
          group.visible = false;
          this.elementGroupCache.set(task.cacheKey, group);
          this.elementCacheMeta.set(task.cacheKey, {
            elementId: task.element.id,
            paramsSig: task.paramsSig,
          });
        }
        if (performance.now() - start >= sliceBudgetMs) {
          break;
        }
      }

      if (this.prewarmQueue.length > 0 && !this.disposed && gen === this.prewarmGeneration) {
        this.scheduleNextPrewarmSlice(gen);
      }
    };

    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      this.prewarmIdleId = (
        window as unknown as {
          requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
        }
      ).requestIdleCallback(runSlice, { timeout: 30 });
    } else {
      this.prewarmTimerId = setTimeout(runSlice, 4);
    }
  }

  private clearElementCache(): void {
    this.cancelPrewarm();
    this.transformControls.detach();
    this.transformHelper.visible = false;
    this.clearBoxHelper('selection');
    this.clearBoxHelper('hover');

    for (const active of this.activeElementGroups.values()) {
      active.group.parent?.remove(active.group);
    }
    this.activeElementGroups.clear();

    for (const container of this.groupContainers.values()) {
      this.buildingRoot.remove(container.root);
    }
    this.groupContainers.clear();

    for (const group of this.elementGroupCache.values()) {
      disposeObject3D(group);
    }
    this.elementGroupCache.clear();
    this.elementCacheMeta.clear();
    this.cachedBuildingBounds = null;
    this.cachedRotationInvariantBounds = null;
  }

  public setSceneData(
    blueprint: BuildingBlueprint,
    studioState: StudioState,
  ): void {
    const isNewBuilding = this.currentSlug !== blueprint.slug;
    this.currentBlueprint = blueprint;
    this.currentStudioState = studioState;
    this.currentSlug = blueprint.slug;

    if (isNewBuilding) {
      this.clearElementCache();
      this.lastBlueprintRef = null;
      this.lastElementOverridesRef = null;
      this.lastGroupsRef = null;
      this.lastUserAddedRef = null;
      this.lastMaterialOverridesRef = null;
      this.lastPaletteRef = null;
      this.lastDetailLevel = NaN;
      this.lastSlotColorMask = '';
      this.lastMergedElements = [];
      this.lastEffectiveGroups = {};
      this.lastElementMatOverrides = {};
      this.lastAppliedBuildingDeform = null;
    }

    const clampedDetail = Math.max(0, Math.min(100, studioState.detailLevel));
    const elementsStructureChanged =
      isNewBuilding ||
      blueprint !== this.lastBlueprintRef ||
      studioState.elementOverrides !== this.lastElementOverridesRef ||
      studioState.groups !== this.lastGroupsRef ||
      studioState.userAddedElements !== this.lastUserAddedRef;
    const detailChanged = clampedDetail !== this.lastDetailLevel;
    const materialsChanged =
      isNewBuilding ||
      elementsStructureChanged ||
      blueprint.palette !== this.lastPaletteRef ||
      studioState.materialOverrides !== this.lastMaterialOverridesRef;

    // 1. Re-merge elements ONLY when blueprint / elementOverrides / userAddedElements changed!
    // (Skipped completely on material, lighting, rotation, camera, and detailLevel-only ticks!)
    if (elementsStructureChanged) {
      const merged = mergeBlueprintWithStudioState(blueprint, studioState);
      this.lastMergedElements = merged.elements;
      this.lastEffectiveGroups = merged.groups;
      this.lastMergedPalette = merged.palette;
      this.lastMergedSlotOverrides = merged.materialOverrides;

      this.baseElementsById.clear();
      for (const el of blueprint.elements) {
        this.baseElementsById.set(el.id, el);
      }
      for (const el of studioState.userAddedElements) {
        if (!this.baseElementsById.has(el.id)) {
          this.baseElementsById.set(el.id, el);
        }
      }

      const elementMatOverrides: Record<string, CustomMaterialOverride | undefined> = {};
      for (const el of merged.elements) {
        if (el.customMaterial) {
          elementMatOverrides[el.id] = el.customMaterial;
        }
      }
      this.lastElementMatOverrides = elementMatOverrides;
    } else if (materialsChanged) {
      this.lastMergedSlotOverrides = resolveMergedMaterialOverrides(
        blueprint.defaultMaterialOverrides,
        studioState.materialOverrides,
      );
      this.lastMergedPalette = resolveMergedPalette(
        blueprint.palette,
        this.lastMergedSlotOverrides,
      );
    }

    const mergedLighting = resolveMergedLighting(blueprint, studioState.lighting);

    // 2. Update materials IN PLACE ONLY when palette/overrides changed (0 geometry rebuilds!)
    let slotColorPresenceChanged = false;
    if (materialsChanged) {
      this.materialLibrary.syncAllOverrides(
        this.lastMergedPalette,
        this.lastMergedSlotOverrides,
        this.lastElementMatOverrides,
      );
      this.lastPaletteRef = blueprint.palette;
      this.lastMaterialOverridesRef = studioState.materialOverrides;
      const nextSlotColorMask = Object.entries(this.lastMergedSlotOverrides)
        .filter(([, ov]) => Boolean(ov?.color))
        .map(([slot]) => slot)
        .sort()
        .join(',');
      if (nextSlotColorMask !== this.lastSlotColorMask) {
        this.lastSlotColorMask = nextSlotColorMask;
        slotColorPresenceChanged = true;
      }
    }

    const lightingChanged = !lightingConfigsEqual(
      this.lastAppliedLighting,
      mergedLighting,
    );
    if (lightingChanged) {
      this.materialLibrary.setHandPaintStrength(mergedLighting.handPaintStrength);
      this.materialLibrary.setHandPaintStyle(mergedLighting.handPaintStyle ?? 'combo');
      this.materialLibrary.setPainterlyLightingConfig(mergedLighting);
    }

    // 3. Whole-building Y-axis rotation in place (0 geometry rebuilds, 0 bounds traversal!)
    const nextRotDeg = Number.isFinite(studioState.buildingRotationY)
      ? studioState.buildingRotationY
      : 0;
    let rotChanged = false;
    let frameRectDirty = isNewBuilding || lightingChanged;
    if (nextRotDeg !== this.buildingRotationYDeg || isNewBuilding) {
      this.buildingRotationYDeg = nextRotDeg;
      this.buildingRoot.rotation.y = THREE.MathUtils.degToRad(nextRotDeg);
      this.buildingRoot.updateMatrixWorld(true);
      this.materialLibrary.setBuildingRotationY(nextRotDeg);
      // Invalidate exact camera-fit bounds lazily; keep rotation-invariant shadow bounds intact!
      this.cachedBuildingBounds = null;
      rotChanged = true;
      frameRectDirty = true;
    }

    // 4. Backdrop, Grid, Camera Preset & Lock (only mutate when actually changed)
    if (studioState.backdrop !== this.backdropMode) {
      this.setBackdrop(studioState.backdrop);
    }
    if (studioState.showGrid !== this.gridVisible) {
      this.setGridVisible(studioState.showGrid);
    }
    const nextPreset: CameraPreset = studioState.camera.preset ?? 'trimetric_25_50';
    if (nextPreset !== this.cameraRig.preset) {
      this.cameraRig.setPreset(nextPreset);
      frameRectDirty = true;
    }
    if (studioState.camera.locked !== this.cameraRig.isLocked) {
      this.cameraRig.setLocked(studioState.camera.locked);
      frameRectDirty = true;
    }

    // Update footprint grid only if footprint dimensions changed
    const footprintKey = `${blueprint.footprint.width}x${blueprint.footprint.depth}`;
    if (footprintKey !== this.lastFootprintKey) {
      this.scene.remove(this.referenceGrid);
      disposeObject3D(this.referenceGrid);
      this.referenceGrid = createReferenceGrid(
        blueprint.footprint.width,
        blueprint.footprint.depth,
      );
      this.referenceGrid.visible = this.gridVisible;
      updateReferenceGridCenter(
        this.referenceGrid,
        this.cameraRig.controls.target.x,
        this.cameraRig.controls.target.z,
        this.backdropMode,
      );
      this.scene.add(this.referenceGrid);
      this.lastFootprintKey = footprintKey;
    }

    // 5. Incremental Element Reconciler (SKIPPED COMPLETELY on material/lighting/rotation-only ticks!)
    let geometryBoundsChanged = isNewBuilding;
    let handPaintAoDirty = isNewBuilding;
    let selectedGroupSwapped = false;

    if (elementsStructureChanged || detailChanged || slotColorPresenceChanged) {
      const elements = this.lastMergedElements;
      const liveIds = elementsStructureChanged ? new Set<string>() : null;
      const liveParamsSigById = elementsStructureChanged
        ? new Map<string, string>()
        : null;

      // Reconcile hierarchical group pivot containers (auto-categories + custom groups & subgroups)
      const liveGroups = this.lastEffectiveGroups;

      // Pass 1: ensure containers exist for every active effective group
      for (const [gid, grp] of Object.entries(liveGroups)) {
        let container = this.groupContainers.get(gid);
        if (!container) {
          const root = new THREE.Group();
          root.name = `user_group_${gid}`;
          root.userData.userGroupId = gid;
          const offset = new THREE.Group();
          offset.name = `user_group_offset_${gid}`;
          root.add(offset);
          this.buildingRoot.add(root);
          container = { root, offset, pivot: [...grp.pivot] as Vec3 };
          this.groupContainers.set(gid, container);
          if (gid === this.selectedGroupId) selectedGroupSwapped = true;
        }
      }

      // Pass 2: attach nested parent hierarchy & apply local pivot / TRS transforms
      for (const [gid, grp] of Object.entries(liveGroups)) {
        const container = this.groupContainers.get(gid)!;
        const desiredParent =
          grp.parentGroupId && this.groupContainers.has(grp.parentGroupId)
            ? this.groupContainers.get(grp.parentGroupId)!.offset
            : this.buildingRoot;
        if (container.root.parent !== desiredParent) {
          desiredParent.add(container.root);
          container.root.updateMatrixWorld(true);
          this.cachedBuildingBounds = null;
          geometryBoundsChanged = true;
          handPaintAoDirty = true;
          frameRectDirty = true;
          if (gid === this.selectedGroupId) selectedGroupSwapped = true;
        }

        container.pivot = [...grp.pivot] as Vec3;
        const [gx, gy, gz] = grp.pivot;
        const [dx, dy, dz] = grp.positionDelta ?? [0, 0, 0];
        const [rx, ry, rz] = grp.rotationDelta ?? [0, 0, 0];
        const [sx, sy, sz] = grp.scaleMult ?? [1, 1, 1];
        const tx = gx + dx;
        const ty = gy + dy;
        const tz = gz + dz;
        if (
          container.offset.position.x !== -gx ||
          container.offset.position.y !== -gy ||
          container.offset.position.z !== -gz
        ) {
          container.offset.position.set(-gx, -gy, -gz);
        }
        if (
          container.root.position.x !== tx ||
          container.root.position.y !== ty ||
          container.root.position.z !== tz ||
          container.root.rotation.x !== rx ||
          container.root.rotation.y !== ry ||
          container.root.rotation.z !== rz ||
          container.root.scale.x !== sx ||
          container.root.scale.y !== sy ||
          container.root.scale.z !== sz
        ) {
          container.root.position.set(tx, ty, tz);
          container.root.rotation.set(rx, ry, rz);
          container.root.scale.set(sx, sy, sz);
          container.root.updateMatrixWorld(true);
          this.cachedBuildingBounds = null;
          geometryBoundsChanged = true;
          handPaintAoDirty = true;
          frameRectDirty = true;
        }
      }

      for (const [gid, container] of Array.from(this.groupContainers.entries())) {
        if (!liveGroups[gid]) {
          while (container.offset.children.length > 0) {
            this.buildingRoot.add(container.offset.children[0]);
          }
          container.root.parent?.remove(container.root);
          this.groupContainers.delete(gid);
          this.cachedBuildingBounds = null;
          geometryBoundsChanged = true;
          frameRectDirty = true;
          if (gid === this.selectedGroupId) selectedGroupSwapped = true;
        }
      }

      for (let i = 0; i < elements.length; i++) {
        const el = elements[i];
        if (liveIds) liveIds.add(el.id);

        const visible =
          !el.isDeleted &&
          !el.isHidden &&
          isElementVisibleAtDetail(el, clampedDetail);
        const active = this.activeElementGroups.get(el.id);

        if (!visible) {
          if (active) {
            const selectedContainerOffset = this.selectedGroupId
              ? this.groupContainers.get(this.selectedGroupId)?.offset
              : undefined;
            let wasInSelectedGroup = false;
            if (selectedContainerOffset) {
              let p: THREE.Object3D | null = active.group.parent;
              while (p) {
                if (p === selectedContainerOffset) {
                  wasInSelectedGroup = true;
                  break;
                }
                p = p.parent;
              }
            }

            // Detach hidden/deleted/ungrouped members from group containers so BoxHelper encloses ONLY visible meshes
            if (active.group.parent && active.group.parent !== this.buildingRoot) {
              this.buildingRoot.add(active.group);
              selectedGroupSwapped = selectedGroupSwapped || wasInSelectedGroup;
            }
            if (active.group.visible) {
              active.group.visible = false;
              this.cachedBuildingBounds = null;
              handPaintAoDirty = true;
              frameRectDirty = true;
              if (
                el.id === this.selectedElementId ||
                this.selectedElementIds.includes(el.id) ||
                (el.userGroupId && el.userGroupId === this.selectedGroupId) ||
                wasInSelectedGroup
              ) {
                selectedGroupSwapped = true;
              }
            }
          }
          continue;
        }

        const detailBucket = getElementDetailBucket(el, clampedDetail);
        const paramsSig = this.computeElementParamsSig(el);
        if (liveParamsSigById) liveParamsSigById.set(el.id, paramsSig);
        const cacheKey = `${el.id}|${paramsSig}|${detailBucket}`;

        let targetGroup = this.elementGroupCache.get(cacheKey);
        if (!targetGroup) {
          const buildDetail = detailBucket === 'static' ? 100 : clampedDetail;
          targetGroup = buildElementObject(el, {
            detailLevel: buildDetail,
            palette: this.lastMergedPalette,
            materials: this.materialLibrary,
            materialOverrides: this.lastMergedSlotOverrides,
            includeSubDetailNodes: true,
            onAsyncAssetLoaded: () => {
              if (this.disposed) return;
              this.cachedBuildingBounds = null;
              this.cachedRotationInvariantBounds = null;
              applyBuildingHandPaintAO(this.buildingRoot);
              if (this.currentStudioState) {
                this.lightingRig.applyConfig(
                  this.currentStudioState.lighting,
                  this.getShadowBounds(),
                );
              }
              this.refreshSelectionVisuals();
              this.markViewportFrameDirty();
              this.requestRender(1);
            },
          });
          targetGroup.userData.subDetailNodes = collectSubDetailNodes(targetGroup);
          this.elementGroupCache.set(cacheKey, targetGroup);
          this.elementCacheMeta.set(cacheKey, { elementId: el.id, paramsSig });
        }

        // Toggle pure show/hide sub-detail meshes (shingles, ridge caps, finials, corbels, stringcourses) in O(1)
        if (syncSubDetailVisibility(targetGroup, clampedDetail)) {
          handPaintAoDirty = true;
          frameRectDirty = true;
        }

        const desiredParent =
          el.userGroupId && this.groupContainers.has(el.userGroupId)
            ? this.groupContainers.get(el.userGroupId)!.offset
            : this.buildingRoot;

        if (!active || active.group !== targetGroup) {
          if (active) {
            active.group.visible = false;
            active.group.parent?.remove(active.group);
          }
          desiredParent.add(targetGroup);
          this.activeElementGroups.set(el.id, { cacheKey, group: targetGroup });
          this.cachedBuildingBounds = null;
          handPaintAoDirty = true;
          frameRectDirty = true;
          if (elementsStructureChanged) geometryBoundsChanged = true;
          if (
            el.id === this.selectedElementId ||
            this.selectedElementIds.includes(el.id) ||
            (el.userGroupId && el.userGroupId === this.selectedGroupId)
          ) {
            selectedGroupSwapped = true;
          }
        } else if (targetGroup.parent !== desiredParent) {
          desiredParent.add(targetGroup);
          targetGroup.updateMatrixWorld(true);
          this.cachedBuildingBounds = null;
          geometryBoundsChanged = true;
          handPaintAoDirty = true;
          frameRectDirty = true;
          if (
            el.id === this.selectedElementId ||
            this.selectedElementIds.includes(el.id) ||
            (el.userGroupId && el.userGroupId === this.selectedGroupId)
          ) {
            selectedGroupSwapped = true;
          }
        }

        if (!targetGroup.visible) {
          targetGroup.visible = true;
          this.cachedBuildingBounds = null;
          handPaintAoDirty = true;
          frameRectDirty = true;
          if (
            el.id === this.selectedElementId ||
            this.selectedElementIds.includes(el.id) ||
            (el.userGroupId && el.userGroupId === this.selectedGroupId)
          ) {
            selectedGroupSwapped = true;
          }
        }

        // Fast transform-only update in place (0 geometry rebuilds!)
        const [px, py, pz] = el.effectivePosition;
        const [rx, ry, rz] = el.effectiveRotation;
        const [sx, sy, sz] = el.effectiveScale;
        if (
          targetGroup.position.x !== px ||
          targetGroup.position.y !== py ||
          targetGroup.position.z !== pz ||
          targetGroup.rotation.x !== rx ||
          targetGroup.rotation.y !== ry ||
          targetGroup.rotation.z !== rz ||
          targetGroup.scale.x !== sx ||
          targetGroup.scale.y !== sy ||
          targetGroup.scale.z !== sz
        ) {
          targetGroup.position.set(px, py, pz);
          targetGroup.rotation.set(rx, ry, rz);
          targetGroup.scale.set(sx, sy, sz);
          targetGroup.updateMatrixWorld(true);
          this.cachedBuildingBounds = null;
          geometryBoundsChanged = true;
          handPaintAoDirty = true;
          frameRectDirty = true;
        }
      }

      if (elementsStructureChanged && liveIds && liveParamsSigById) {
        // Unmount removed elements
        for (const [elId, active] of this.activeElementGroups.entries()) {
          if (!liveIds.has(elId)) {
            active.group.parent?.remove(active.group);
            this.activeElementGroups.delete(elId);
            this.cachedBuildingBounds = null;
            geometryBoundsChanged = true;
            handPaintAoDirty = true;
            frameRectDirty = true;
            if (elId === this.selectedElementId || this.selectedElementIds.includes(elId)) {
              selectedGroupSwapped = true;
            }
          }
        }

        // Prune cache entries whose element was deleted or whose params changed
        for (const [cacheKey, meta] of this.elementCacheMeta.entries()) {
          const liveSig = liveParamsSigById.get(meta.elementId);
          const isGone = !liveIds.has(meta.elementId);
          const paramsChanged = liveSig !== undefined && liveSig !== meta.paramsSig;
          if (isGone || paramsChanged) {
            const group = this.elementGroupCache.get(cacheKey);
            if (group) {
              group.parent?.remove(group);
              disposeObject3D(group);
            }
            this.elementGroupCache.delete(cacheKey);
            this.elementCacheMeta.delete(cacheKey);
          }
        }

        // Schedule idle pre-warming for all remaining discrete detail buckets!
        this.enqueueDetailBucketPrewarm(elements);
      }

      this.lastBlueprintRef = blueprint;
      this.lastElementOverridesRef = studioState.elementOverrides;
      this.lastGroupsRef = studioState.groups;
      this.lastUserAddedRef = studioState.userAddedElements;
      this.lastDetailLevel = clampedDetail;
    }

    if (this.forceTransformReconcile) {
      this.forceTransformReconcile = false;
      this.cachedBuildingBounds = null;
      geometryBoundsChanged = true;
      handPaintAoDirty = true;
      frameRectDirty = true;
    }

    // 5a. Whole-building continuous Space Warp deformation (keeps ALL joints welded!)
    const mergedBuildingDeform = resolveMergedDeform(blueprint, studioState.buildingDeform);
    const buildingDeformChanged = !deformConfigsEqual(
      this.lastAppliedBuildingDeform,
      mergedBuildingDeform,
    );
    const buildingDeformActive = isDeformActive(mergedBuildingDeform);
    if (
      buildingDeformChanged ||
      (buildingDeformActive && (geometryBoundsChanged || handPaintAoDirty))
    ) {
      applyBuildingDeform(this.buildingRoot, mergedBuildingDeform);
      this.lastAppliedBuildingDeform = { ...mergedBuildingDeform };
      this.cachedBuildingBounds = null;
      this.cachedRotationInvariantBounds = null;
      geometryBoundsChanged = true;
      frameRectDirty = true;
      if (isNewBuilding) {
        handPaintAoDirty = true;
      } else if (buildingDeformChanged && !handPaintAoDirty) {
        // Defer expensive AO recompute until slider drag settles (~160ms) so live drags stay 60fps!
        if (this.deformAoTimerId !== null) clearTimeout(this.deformAoTimerId);
        this.deformAoTimerId = setTimeout(() => {
          this.deformAoTimerId = null;
          if (this.disposed) return;
          applyBuildingHandPaintAO(this.buildingRoot);
          this.requestRender(1);
        }, 160);
      }
    }

    // 5b. Independent Geometry-Driven Hand-Paint Crevice/Joint AO (skipped on material/lighting/Y-rotation ticks!)
    if (handPaintAoDirty) {
      if (this.deformAoTimerId !== null) {
        clearTimeout(this.deformAoTimerId);
        this.deformAoTimerId = null;
      }
      applyBuildingHandPaintAO(this.buildingRoot);
      this.vfxUpdaters = [];
      for (const entry of this.activeElementGroups.values()) {
        if (typeof entry.group.userData?.vfxUpdate === 'function' && entry.group.visible) {
          this.vfxUpdaters.push(entry.group.userData.vfxUpdate as (timeSec: number) => void);
        }
      }
      this.lastRenderedVfxFrame = -1;
    }

    // 5c. Sync VFX playback pause & chosen 24 FPS render frame
    const nextVfxPaused = Boolean(studioState.vfxPaused);
    const nextVfxFrame = Math.max(0, Math.min(47, Math.round(studioState.vfxFrame ?? 0)));
    if (
      nextVfxPaused !== this.vfxPaused ||
      nextVfxFrame !== this.vfxFrame ||
      this.lastRenderedVfxFrame === -1
    ) {
      this.vfxPaused = nextVfxPaused;
      this.vfxFrame = nextVfxFrame;
      if (this.vfxUpdaters.length > 0 && this.vfxPaused) {
        const tSec = this.vfxFrame / 24;
        for (let i = 0; i < this.vfxUpdaters.length; i++) {
          this.vfxUpdaters[i](tSec);
        }
        this.lastRenderedVfxFrame = this.vfxFrame;
      } else {
        this.lastRenderedVfxFrame = -1;
      }
    }

    if (selectedGroupSwapped) {
      this.refreshSelectionVisuals();
    } else if ((geometryBoundsChanged || rotChanged) && this.selectionBox) {
      this.selectionBox.update();
    }

    if (geometryBoundsChanged) {
      this.cachedRotationInvariantBounds = null;
      const b = this.getShadowBounds();
      this.materialLibrary.setBuildingHeight(Math.max(1.0, b.max.y - b.min.y));
    }

    // 6. Update Lighting & N8AO ONLY when lighting actually changed or geometry structure changed!
    // (Skipped on Y-rotation, detailLevel, and material-only ticks!)
    if (lightingChanged) {
      this.applyLightingAndAO(mergedLighting, this.getShadowBounds());
      this.lastAppliedLighting = { ...mergedLighting };
    } else if (geometryBoundsChanged) {
      this.lightingRig.applyConfig(mergedLighting, this.getShadowBounds());
    }

    // Auto-fit locked camera cleanly when switching to a new building
    if (isNewBuilding) {
      this.cameraRig.resetToLocked(this.computeBuildingBounds(), 0.12);
      frameRectDirty = true;
    }

    if (frameRectDirty || geometryBoundsChanged) {
      this.markViewportFrameDirty();
    }

    this.requestRender(1);
  }

  private applyLightingAndAO(lighting: LightingConfig, bounds: THREE.Box3): void {
    this.renderer.toneMappingExposure = lighting.exposure;
    this.n8aoPass.configuration.aoRadius = lighting.aoRadius;
    this.n8aoPass.configuration.distanceFalloff = lighting.aoDistanceFalloff;
    this.n8aoPass.configuration.intensity = lighting.aoIntensity;
    const effectiveAoTint = this.aoDebugMode ? '#000000' : lighting.aoTint;
    if (effectiveAoTint !== this.lastAoTint) {
      this.n8aoPass.configuration.color = new THREE.Color(effectiveAoTint);
      this.lastAoTint = effectiveAoTint;
    }
    const nextAoMode = resolveAoDisplayMode(lighting.aoEnabled, this.aoDebugMode, false);
    if (nextAoMode !== this.lastAoDisplayMode) {
      this.n8aoPass.setDisplayMode(nextAoMode);
      this.lastAoDisplayMode = nextAoMode;
    }
    this.painterlyPass.setParams(
      lighting.kuwaharaStrength ?? 0,
      lighting.kuwaharaRadius ?? 3,
      this.aoDebugMode,
    );
    this.lightingRig.applyConfig(lighting, bounds);
  }

  public setAoDebugMode(enabled: boolean): void {
    if (enabled === this.aoDebugMode) return;
    this.aoDebugMode = enabled;
    const aoEnabled =
      this.lastAppliedLighting?.aoEnabled ??
      this.currentStudioState?.lighting.aoEnabled ??
      true;
    const tintHex = enabled
      ? '#000000'
      : (this.lastAppliedLighting?.aoTint ??
          this.currentStudioState?.lighting.aoTint ??
          DEFAULT_LIGHTING.aoTint);
    if (tintHex !== this.lastAoTint) {
      this.n8aoPass.configuration.color = new THREE.Color(tintHex);
      this.lastAoTint = tintHex;
    }
    const nextAoMode = resolveAoDisplayMode(aoEnabled, this.aoDebugMode, false);
    if (nextAoMode !== this.lastAoDisplayMode) {
      this.n8aoPass.setDisplayMode(nextAoMode);
      this.lastAoDisplayMode = nextAoMode;
    }
    const activeLighting = this.lastAppliedLighting ?? this.currentStudioState?.lighting;
    this.painterlyPass.setParams(
      activeLighting?.kuwaharaStrength ?? 0,
      activeLighting?.kuwaharaRadius ?? 3,
      this.aoDebugMode,
    );
    this.requestRender(1);
  }

  /**
   * Computes a rotation-invariant bounding box around the Y-axis so whole-building
   * Y-rotation (`0..360°`) NEVER requires re-traversing meshes or recomputing shadow frustums.
   */
  private getShadowBounds(): THREE.Box3 {
    if (this.cachedRotationInvariantBounds) {
      return this.cachedRotationInvariantBounds;
    }
    const exact = this.computeBuildingBounds();
    const maxAbsX = Math.max(Math.abs(exact.min.x), Math.abs(exact.max.x));
    const maxAbsZ = Math.max(Math.abs(exact.min.z), Math.abs(exact.max.z));
    const radialXZ = Math.hypot(maxAbsX, maxAbsZ);
    const invBox = new THREE.Box3(
      new THREE.Vector3(-radialXZ, exact.min.y, -radialXZ),
      new THREE.Vector3(radialXZ, exact.max.y, radialXZ),
    );
    this.cachedRotationInvariantBounds = invBox;
    return invBox;
  }

  private computeBuildingBounds(): THREE.Box3 {
    if (this.cachedBuildingBounds) {
      return this.cachedBuildingBounds;
    }

    this.buildingRoot.updateWorldMatrix(true, true);
    const box = new THREE.Box3();
    const meshBox = new THREE.Box3();
    let hasVisibleMesh = false;

    this.buildingRoot.traverseVisible((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
      if (!obj.geometry.boundingBox) {
        obj.geometry.computeBoundingBox();
      }
      if (!obj.geometry.boundingBox || obj.geometry.boundingBox.isEmpty()) return;
      meshBox.copy(obj.geometry.boundingBox).applyMatrix4(obj.matrixWorld);
      box.union(meshBox);
      hasVisibleMesh = true;
    });

    if (!hasVisibleMesh || box.isEmpty()) {
      const w = this.currentBlueprint?.footprint.width ?? 4;
      const d = this.currentBlueprint?.footprint.depth ?? 4;
      box.set(
        new THREE.Vector3(-w / 2, 0, -d / 2),
        new THREE.Vector3(w / 2, 3, d / 2),
      );
    }

    this.cachedBuildingBounds = box;
    return box;
  }

  private findElementObject(elementId: string | null): THREE.Object3D | null {
    if (!elementId) return null;
    const active = this.activeElementGroups.get(elementId);
    if (active && active.group.visible) {
      return active.group;
    }
    return null;
  }

  private clearBoxHelper(which: 'selection' | 'hover'): void {
    const current = which === 'selection' ? this.selectionBox : this.hoverBox;
    if (current) {
      this.scene.remove(current);
      current.geometry.dispose();
      (current.material as THREE.Material).dispose();
      if (which === 'selection') this.selectionBox = null;
      else this.hoverBox = null;
    }
    if (which === 'selection' && this.extraSelectionBoxes.length > 0) {
      for (const extra of this.extraSelectionBoxes) {
        this.scene.remove(extra);
        extra.geometry.dispose();
        (extra.material as THREE.Material).dispose();
      }
      this.extraSelectionBoxes = [];
    }
  }

  private createSelectionBox(target: THREE.Object3D, color: number = 0x38bdf8): THREE.BoxHelper {
    const boxHelper = new THREE.BoxHelper(target, color);
    boxHelper.name = 'selection_box_helper';
    boxHelper.userData.isHelper = true;
    boxHelper.raycast = () => {};
    this.scene.add(boxHelper);
    return boxHelper;
  }

  private hasVisibleMeshDescendant(node: THREE.Object3D): boolean {
    if (!node.visible) return false;
    if (node instanceof THREE.Mesh) return true;
    for (let i = 0; i < node.children.length; i++) {
      if (this.hasVisibleMeshDescendant(node.children[i])) return true;
    }
    return false;
  }

  private refreshSelectionVisuals(): void {
    this.clearBoxHelper('selection');

    // 1. Category group or custom group/subgroup selected -> unified bounding box + group pivot TransformControls!
    if (this.selectedGroupId) {
      const container = this.groupContainers.get(this.selectedGroupId);
      const hasVisibleMember =
        container && this.hasVisibleMeshDescendant(container.offset);
      if (!container || !hasVisibleMember) {
        this.transformControls.detach();
        this.transformHelper.visible = false;
        return;
      }
      this.selectionBox = this.createSelectionBox(container.root, 0x38bdf8);
      if (this.transformMode !== 'select') {
        this.transformControls.setMode(this.transformMode);
        this.transformControls.attach(container.root);
        this.transformHelper.visible = true;
      } else {
        this.transformControls.detach();
        this.transformHelper.visible = false;
      }
      return;
    }

    // 2. Multi-selection (2+ ungrouped/mixed elements) -> highlight every selected mesh
    if (this.selectedElementIds.length > 1) {
      for (const id of this.selectedElementIds) {
        const obj = this.findElementObject(id);
        if (!obj) continue;
        const box = this.createSelectionBox(obj, 0x38bdf8);
        if (!this.selectionBox) {
          this.selectionBox = box;
        } else {
          this.extraSelectionBoxes.push(box);
        }
      }
      this.transformControls.detach();
      this.transformHelper.visible = false;
      return;
    }

    // 3. Single element selected (either standalone or drilled-down inside a group)
    const singleId = this.selectedElementIds[0] ?? this.selectedElementId;
    const selectedObj = this.findElementObject(singleId);

    if (!selectedObj) {
      this.transformControls.detach();
      this.transformHelper.visible = false;
      return;
    }

    this.selectionBox = this.createSelectionBox(selectedObj, 0x38bdf8);

    if (this.transformMode !== 'select') {
      this.transformControls.setMode(this.transformMode);
      this.transformControls.attach(selectedObj);
      this.transformHelper.visible = true;
    } else {
      this.transformControls.detach();
      this.transformHelper.visible = false;
    }
  }

  private refreshHoverVisuals(): void {
    this.clearBoxHelper('hover');
    if (
      !this.hoveredElementId ||
      this.hoveredElementId === this.selectedElementId ||
      this.selectedElementIds.includes(this.hoveredElementId) ||
      this.isDraggingGizmo ||
      this.isDraggingSun
    ) {
      return;
    }
    const hoverObj = this.findElementObject(this.hoveredElementId);
    if (!hoverObj) return;

    const helper = new THREE.BoxHelper(hoverObj, 0x94a3b8);
    helper.name = 'hover_box_helper';
    helper.userData.isHelper = true;
    helper.raycast = () => {};
    const mat = helper.material as THREE.LineBasicMaterial;
    mat.transparent = true;
    mat.opacity = 0.55;
    this.hoverBox = helper;
    this.scene.add(helper);
  }

  public setSelection(
    selectedElementIds: string[],
    selectedGroupId: string | null = null,
  ): void {
    const nextPrimary = selectedGroupId
      ? null
      : selectedElementIds.length > 0
        ? selectedElementIds[selectedElementIds.length - 1]
        : null;
    const sameIds =
      selectedElementIds.length === this.selectedElementIds.length &&
      selectedElementIds.every((id, idx) => id === this.selectedElementIds[idx]);
    if (
      sameIds &&
      selectedGroupId === this.selectedGroupId &&
      nextPrimary === this.selectedElementId &&
      (selectedElementIds.length === 0 || this.selectionBox !== null)
    ) {
      return;
    }
    this.selectedElementIds = [...selectedElementIds];
    this.selectedGroupId = selectedGroupId;
    this.selectedElementId = nextPrimary;
    this.refreshSelectionVisuals();
    this.refreshHoverVisuals();
    this.requestRender(1);
  }

  public setSelectedElement(elementId: string | null): void {
    this.setSelection(elementId ? [elementId] : [], null);
  }

  public setTransformMode(mode: TransformMode): void {
    if (mode === this.transformMode) return;
    this.transformMode = mode;
    this.refreshSelectionVisuals();
    this.requestRender(1);
  }

  public setSnapSettings(
    enabled: boolean,
    translateStep: number = 0.25,
    rotateDeg: number = 15,
  ): void {
    this.transformControls.setTranslationSnap(enabled ? translateStep : null);
    this.transformControls.setRotationSnap(
      enabled ? THREE.MathUtils.degToRad(rotateDeg) : null,
    );
    this.transformControls.setScaleSnap(enabled ? 0.05 : null);
  }

  public setCameraLocked(locked: boolean): void {
    if (locked === this.cameraRig.isLocked) return;
    this.cameraRig.setLocked(locked);
    this.emitCameraState();
    this.markViewportFrameDirty();
    this.requestRender(1);
  }

  public setCameraPreset(preset: CameraPreset, fit: boolean = false): void {
    if (preset === this.cameraRig.preset && !fit) return;
    this.cameraRig.setPreset(
      preset,
      fit ? this.computeBuildingBounds() : undefined,
      0.12,
    );
    this.emitCameraState();
    this.markViewportFrameDirty();
    this.requestRender(1);
  }

  public setBuildingRotationY(degrees: number): void {
    const safeDeg = Number.isFinite(degrees) ? degrees : 0;
    if (safeDeg === this.buildingRotationYDeg) return;
    this.buildingRotationYDeg = safeDeg;
    this.buildingRoot.rotation.y = THREE.MathUtils.degToRad(safeDeg);
    this.buildingRoot.updateMatrixWorld(true);
    this.materialLibrary.setBuildingRotationY(safeDeg);
    // Invalidate exact camera-fit bounds lazily; rotation-invariant shadow bounds stay valid!
    this.cachedBuildingBounds = null;
    if (this.selectionBox) {
      this.selectionBox.update();
    }
    this.markViewportFrameDirty();
    this.requestRender(1);
  }

  public resetCameraToLocked(fit: boolean = true): void {
    this.cameraRig.resetToLocked(
      fit ? this.computeBuildingBounds() : undefined,
      0.12,
    );
    this.emitCameraState();
    this.markViewportFrameDirty();
    this.requestRender(1);
  }

  public fitCameraToBuilding(): void {
    this.cameraRig.fitToBox(this.computeBuildingBounds(), 0.12);
    this.emitCameraState();
    this.markViewportFrameDirty();
    this.requestRender(1);
  }

  public setGridVisible(visible: boolean): void {
    this.gridVisible = visible;
    this.referenceGrid.visible = visible;
    this.requestRender(1);
  }

  public setSunGizmoVisible(visible: boolean): void {
    this.sunGizmoVisible = visible;
    this.lightingRig.setSunGizmoVisible(visible);
    this.requestRender(1);
  }

  public setBackdrop(mode: BackdropMode): void {
    this.backdropMode = mode;
    if (mode === 'white') {
      // Bright studio white under AgX while preserving soft lavender ShadowMaterial visibility
      this.scene.background = new THREE.Color(2.4, 2.4, 2.4);
    } else if (mode === 'cream') {
      // Warm HDR cream maps through AgXToneMapping to soft bright cream
      this.scene.background = new THREE.Color(2.35, 2.12, 1.78);
    } else if (mode === 'dark') {
      this.scene.background = new THREE.Color('#161922');
    } else {
      if (!this.checkerboardBgTexture && typeof document !== 'undefined') {
        this.checkerboardBgTexture = createCheckerboardBackgroundTexture();
      }
      if (this.checkerboardBgTexture) {
        const w = Math.max(1, this.container.clientWidth);
        const h = Math.max(1, this.container.clientHeight);
        this.checkerboardBgTexture.repeat.set(
          Math.max(8, Math.round(w / 32)),
          Math.max(8, Math.round(h / 32)),
        );
      }
      this.scene.background =
        this.checkerboardBgTexture ?? new THREE.Color('#d8dce3');
    }
    updateReferenceGridCenter(
      this.referenceGrid,
      this.cameraRig.controls.target.x,
      this.cameraRig.controls.target.z,
      mode,
    );
    this.requestRender(1);
  }

  private getHelpersToHide(): THREE.Object3D[] {
    const list: THREE.Object3D[] = [
      this.referenceGrid,
      this.transformHelper,
      this.lightingRig.sunGizmo,
    ];
    if (this.selectionBox) list.push(this.selectionBox);
    if (this.extraSelectionBoxes.length > 0) list.push(...this.extraSelectionBoxes);
    if (this.hoverBox) list.push(this.hoverBox);
    return list;
  }

  /**
   * Computes the exact 1:1 PNG export viewfinder rectangle in live CSS viewport pixels,
   * matching `AlphaExporter.ts` 1:1 for both `autofit` and `viewport` framing modes.
   */
  public getExportFrameRect(options: ExportOptions): ViewfinderFrameRect | null {
    if (this.disposed) return null;
    const viewportWidth =
      this.renderer.domElement.clientWidth || this.container.clientWidth;
    const viewportHeight =
      this.renderer.domElement.clientHeight || this.container.clientHeight;
    if (viewportWidth <= 0 || viewportHeight <= 0) return null;

    const sunDirection = this.lightingRig.sunLight.position
      .clone()
      .sub(this.lightingRig.sunLight.target.position)
      .normalize();

    return computeExportFrameRect({
      buildingRoot: this.buildingRoot,
      liveCamera: this.cameraRig.camera,
      liveTarget: this.cameraRig.controls.target,
      livePreset: this.cameraRig.preset,
      isCameraLocked: this.cameraRig.isLocked,
      cameraDistance: this.cameraRig.distance,
      sunDirection,
      viewportWidth,
      viewportHeight,
      options,
    });
  }

  public async exportPng(options: ExportOptions): Promise<string> {
    if (this.deformAoTimerId !== null) {
      clearTimeout(this.deformAoTimerId);
      this.deformAoTimerId = null;
      applyBuildingHandPaintAO(this.buildingRoot);
    }
    if (this.vfxUpdaters.length > 0) {
      const exportTimeSec = this.vfxFrame / 24;
      for (let i = 0; i < this.vfxUpdaters.length; i++) {
        this.vfxUpdaters[i](exportTimeSec);
      }
      this.lastRenderedVfxFrame = this.vfxFrame;
    }
    const activeLighting =
      this.lastAppliedLighting ?? this.currentStudioState?.lighting ?? DEFAULT_LIGHTING;
    const aoEnabled = activeLighting.aoEnabled ?? true;
    const normalTint = activeLighting.aoTint ?? DEFAULT_LIGHTING.aoTint;
    const exportAoMode = resolveAoDisplayMode(aoEnabled, this.aoDebugMode, true);
    const liveAoMode = resolveAoDisplayMode(aoEnabled, this.aoDebugMode, false);
    if (exportAoMode !== this.lastAoDisplayMode) {
      this.n8aoPass.setDisplayMode(exportAoMode);
      this.lastAoDisplayMode = exportAoMode;
    }
    if (this.aoDebugMode && normalTint !== this.lastAoTint) {
      this.n8aoPass.configuration.color = new THREE.Color(normalTint);
      this.lastAoTint = normalTint;
    }
    this.painterlyPass.setParams(
      activeLighting.kuwaharaStrength ?? 0,
      activeLighting.kuwaharaRadius ?? 3,
      this.aoDebugMode,
      true,
    );

    let dataUrl: string;
    try {
      dataUrl = await captureSquareAlphaPNG({
        renderer: this.renderer,
        composer: this.composer,
        scene: this.scene,
        cameraRig: this.cameraRig,
        lightingRig: this.lightingRig,
        buildingRoot: this.buildingRoot,
        helpersToHide: this.getHelpersToHide(),
        options,
      });
    } finally {
      if (liveAoMode !== this.lastAoDisplayMode) {
        this.n8aoPass.setDisplayMode(liveAoMode);
        this.lastAoDisplayMode = liveAoMode;
      }
      const restoreTint = this.aoDebugMode ? '#000000' : normalTint;
      if (restoreTint !== this.lastAoTint) {
        this.n8aoPass.configuration.color = new THREE.Color(restoreTint);
        this.lastAoTint = restoreTint;
      }
      this.painterlyPass.setParams(
        activeLighting.kuwaharaStrength ?? 0,
        activeLighting.kuwaharaRadius ?? 3,
        this.aoDebugMode,
        false,
      );
    }
    this.requestRender(1);
    return dataUrl;
  }

  public async capturePreview(
    resolution: 512 | 1024 = 1024,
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
    const alphaPngDataUrl = await this.exportPng({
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
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(alphaPngDataUrl);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, safeRes, safeRes);
        ctx.drawImage(img, 0, 0, safeRes, safeRes);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () =>
        reject(new Error('Failed to composite capture preview PNG'));
      img.src = alphaPngDataUrl;
    });
  }

  public resize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const pr = Math.min(window.devicePixelRatio || 1, 2);

    this.cameraRig.setAspect(width / height);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(width, height, false);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(width, height);

    if (this.checkerboardBgTexture) {
      const tilesY = Math.max(8, Math.round(height / 32));
      const tilesX = Math.max(8, Math.round(width / 32));
      this.checkerboardBgTexture.repeat.set(tilesX, tilesY);
    }
    this.markViewportFrameDirty();
    this.requestRender(1);
  }

  private emitCameraState(): void {
    this.callbacks.onCameraChange?.(this.cameraRig.getState());
  }

  private updatePointerNDC(event: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointerNDC.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private handleCameraControlChange = (): void => {
    updateReferenceGridCenter(
      this.referenceGrid,
      this.cameraRig.controls.target.x,
      this.cameraRig.controls.target.z,
      this.backdropMode,
    );
    this.markViewportFrameDirty();
    this.requestRender(3);
  };

  private handleCameraControlEnd = (): void => {
    this.emitCameraState();
    this.markViewportFrameDirty();
    this.requestRender(2);
  };

  private handleTransformChange = (): void => {
    this.requestRender(1);
  };

  private handleTransformDraggingChanged = (event: { value: unknown }): void => {
    const dragging = Boolean(event.value);
    this.isDraggingGizmo = dragging;
    this.cameraRig.controls.enabled = !dragging;

    if (!dragging && this.selectedGroupId) {
      const container = this.groupContainers.get(this.selectedGroupId);
      if (container) {
        this.forceTransformReconcile = true;
        const root = container.root;
        const [px, py, pz] = container.pivot;
        const positionDelta: Vec3 = [
          round4(root.position.x - px),
          round4(root.position.y - py),
          round4(root.position.z - pz),
        ];
        const rotationDelta: Vec3 = [
          round4(root.rotation.x),
          round4(root.rotation.y),
          round4(root.rotation.z),
        ];
        const scaleMult: Vec3 = [
          round4(Math.max(0.05, root.scale.x)),
          round4(Math.max(0.05, root.scale.y)),
          round4(Math.max(0.05, root.scale.z)),
        ];
        this.callbacks.onGroupTransformCommit?.(this.selectedGroupId, {
          positionDelta,
          rotationDelta,
          scaleMult,
        });
      }
    } else if (!dragging && this.selectedElementId) {
      const obj = this.findElementObject(this.selectedElementId);
      const baseEl = this.baseElementsById.get(this.selectedElementId);
      if (obj && baseEl) {
        this.forceTransformReconcile = true;
        const positionDelta: Vec3 = [
          round4(obj.position.x - baseEl.position[0]),
          round4(obj.position.y - baseEl.position[1]),
          round4(obj.position.z - baseEl.position[2]),
        ];
        const rotationDelta: Vec3 = [
          round4(obj.rotation.x - baseEl.rotation[0]),
          round4(obj.rotation.y - baseEl.rotation[1]),
          round4(obj.rotation.z - baseEl.rotation[2]),
        ];
        const safeDiv = (a: number, b: number) =>
          Math.abs(b) > 1e-6 ? round4(a / b) : round4(a);
        const scaleMult: Vec3 = [
          safeDiv(obj.scale.x, baseEl.scale[0]),
          safeDiv(obj.scale.y, baseEl.scale[1]),
          safeDiv(obj.scale.z, baseEl.scale[2]),
        ];

        this.callbacks.onTransformCommit?.(this.selectedElementId, {
          positionDelta,
          rotationDelta,
          scaleMult,
        });
      }
    }
    this.markViewportFrameDirty();
    this.requestRender(2);
  };

  private handleTransformObjectChange = (): void => {
    this.cachedBuildingBounds = null;
    if (this.selectionBox) {
      this.selectionBox.update();
    }
    this.markViewportFrameDirty();
    this.requestRender(1);
  };

  private handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.isDraggingGizmo) return;

    this.pointerDownPos = { x: event.clientX, y: event.clientY };
    this.updatePointerNDC(event);
    this.raycaster.setFromCamera(this.pointerNDC, this.cameraRig.camera);

    // Check interactive 3D sun handle first when visible
    if (this.sunGizmoVisible && this.lightingRig.sunGizmo.visible) {
      const sunHits = this.raycaster.intersectObjects(
        this.lightingRig.sunGizmo.children,
        true,
      );
      if (sunHits.some((h) => h.object.userData?.isSunHandle)) {
        this.isDraggingSun = true;
        this.cameraRig.controls.enabled = false;
        event.stopPropagation();
        this.requestRender(1);
        return;
      }
    }
  };

  private handlePointerMove = (event: PointerEvent): void => {
    if (this.disposed) return;

    if (this.isDraggingSun) {
      this.updatePointerNDC(event);
      this.raycaster.setFromCamera(this.pointerNDC, this.cameraRig.camera);
      const center = this.lightingRig.sunGizmoCenter;
      const radius = this.lightingRig.sunGizmoOrbitRadius;
      const sphere = new THREE.Sphere(center, radius);
      const hitPoint = new THREE.Vector3();

      if (this.raycaster.ray.intersectSphere(sphere, hitPoint)) {
        const dir = hitPoint.sub(center);
        const { azimuthDeg, elevationDeg } = vectorToSunAngles(dir);
        const currentCfg = this.lightingRig.getConfig();
        this.lightingRig.applyConfig({
          ...currentCfg,
          sunAzimuth: azimuthDeg,
          sunElevation: elevationDeg,
        });
        this.callbacks.onSunDrag?.(azimuthDeg, elevationDeg);
        this.markViewportFrameDirty();
        this.requestRender(1);
      } else {
        const plane = new THREE.Plane(
          new THREE.Vector3(0, 1, 0),
          -center.y - radius * 0.4,
        );
        const planeHit = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(plane, planeHit)) {
          const dir = planeHit.sub(center);
          const { azimuthDeg, elevationDeg } = vectorToSunAngles(dir);
          const currentCfg = this.lightingRig.getConfig();
          this.lightingRig.applyConfig({
            ...currentCfg,
            sunAzimuth: azimuthDeg,
            sunElevation: elevationDeg,
          });
          this.callbacks.onSunDrag?.(azimuthDeg, elevationDeg);
          this.markViewportFrameDirty();
          this.requestRender(1);
        }
      }
      return;
    }

    if (this.isDraggingGizmo) return;

    // Hover raycast only when pointer is inside the viewport canvas
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    ) {
      if (this.hoveredElementId !== null) {
        this.hoveredElementId = null;
        this.refreshHoverVisuals();
        this.callbacks.onHoverElement?.(null);
        this.requestRender(1);
      }
      return;
    }

    this.updatePointerNDC(event);
    this.raycaster.setFromCamera(this.pointerNDC, this.cameraRig.camera);
    const hits = this.raycaster.intersectObjects(this.buildingRoot.children, true);
    let hitId: string | null = null;
    for (const hit of hits) {
      const resolved = resolveElementIdFromObject(hit.object);
      if (resolved) {
        hitId = resolved;
        break;
      }
    }

    if (hitId !== this.hoveredElementId) {
      this.hoveredElementId = hitId;
      this.renderer.domElement.style.cursor = hitId ? 'pointer' : 'default';
      this.refreshHoverVisuals();
      this.callbacks.onHoverElement?.(hitId);
      this.requestRender(1);
    }
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (this.isDraggingSun) {
      this.isDraggingSun = false;
      this.cameraRig.controls.enabled = true;
      this.pointerDownPos = null;
      this.requestRender(1);
      return;
    }

    if (!this.pointerDownPos || event.button !== 0) {
      this.pointerDownPos = null;
      return;
    }

    const dx = event.clientX - this.pointerDownPos.x;
    const dy = event.clientY - this.pointerDownPos.y;
    this.pointerDownPos = null;

    // Ignore drags (orbit, pan, or transform gizmo drag)
    if (Math.hypot(dx, dy) > 4 || this.isDraggingGizmo) return;

    this.updatePointerNDC(event);
    this.raycaster.setFromCamera(this.pointerNDC, this.cameraRig.camera);
    const hits = this.raycaster.intersectObjects(this.buildingRoot.children, true);
    let hitId: string | null = null;
    for (const hit of hits) {
      const resolved = resolveElementIdFromObject(hit.object);
      if (resolved) {
        hitId = resolved;
        break;
      }
    }

    if (this.callbacks.onSelectElement) {
      this.callbacks.onSelectElement(hitId, {
        shiftKey: event.shiftKey,
        altKey: event.altKey,
      });
    } else if (hitId !== this.selectedElementId) {
      this.setSelectedElement(hitId);
    }
  };

  public async waitUntilReady(timeoutMs: number = 10_000): Promise<void> {
    if (this.disposed) return;
    await this.materialLibrary.waitForPendingTextures(timeoutMs);
    if (this.deformAoTimerId !== null) {
      clearTimeout(this.deformAoTimerId);
      this.deformAoTimerId = null;
      applyBuildingHandPaintAO(this.buildingRoot);
    }
    // Lock VFX to the chosen 24 FPS frame before headless capture / export!
    const exportTimeSec = this.vfxFrame / 24;
    for (let i = 0; i < this.vfxUpdaters.length; i++) {
      this.vfxUpdaters[i](exportTimeSec);
    }
    this.lastRenderedVfxFrame = this.vfxFrame;
    this.requestRender(1);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.cancelPrewarm();
    if (this.deformAoTimerId !== null) {
      clearTimeout(this.deformAoTimerId);
      this.deformAoTimerId = null;
    }

    if (this.animationFrameId !== null) {
      window.cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    this.isRenderScheduled = false;

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);

    this.cameraRig.controls.removeEventListener('change', this.handleCameraControlChange);
    this.cameraRig.controls.removeEventListener('end', this.handleCameraControlEnd);
    this.transformControls.removeEventListener('change', this.handleTransformChange);
    this.transformControls.removeEventListener(
      'dragging-changed',
      this.handleTransformDraggingChanged,
    );
    this.transformControls.removeEventListener(
      'objectChange',
      this.handleTransformObjectChange,
    );
    this.transformControls.detach();
    this.transformControls.dispose();
    this.scene.remove(this.transformHelper);

    this.clearElementCache();
    this.scene.remove(this.buildingRoot);

    this.scene.remove(this.referenceGrid);
    disposeObject3D(this.referenceGrid);

    if (this.checkerboardBgTexture) {
      this.checkerboardBgTexture.dispose();
      this.checkerboardBgTexture = null;
    }

    this.lightingRig.dispose();
    this.materialLibrary.dispose();
    this.cameraRig.dispose();
    this.n8aoPass.dispose();
    this.painterlyPass.dispose();
    this.outputPass.dispose();
    this.composer.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
