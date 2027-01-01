import * as THREE from 'three';
import type { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import type { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { N8AOPass } from 'n8ao';
import {
  DEFAULT_LIGHTING,
  DEFAULT_PALETTE,
  type BackdropMode,
  type BuildingBlueprint,
  type CameraPreset,
  type CaptureView,
  type CustomMaterialOverride,
  type ExportOptions,
  type ExportResolution,
  type LightingConfig,
  type MaterialSlotName,
  type StudioState,
} from '../types/blueprint';
import { updateReferenceGridCenter, type CameraRig } from './CameraRig';
import type { LightingRig } from './LightingRig';
import type { LocalLightsRig } from './LocalLightsRig';
import type { PainterlyPostPass } from './PainterlyPostPass';
import type { SelectiveBloomPass } from './SelectiveBloomPass';
import type { StylizedIllustrationPass } from './StylizedIllustrationPass';
import {
  StylizedMaterialLibrary,
  createSharedTexturePool,
  disposeSharedTexturePool,
  type SharedTexturePool,
} from './StylizedMaterials';
import type { GeneratedPBRPreviewUrls } from './TexturePBRGenerator';
import {
  resolveMergedMaterialOverrides,
  type EffectiveElement,
} from './stateMerge';
import { resolveEffectiveGroups } from './groupTransform';
import type { ViewfinderFrameRect } from './AlphaExporter';
import { applyBuildingHandPaintAO } from './HandPaintAO';
import {
  composeElementBuildingMatrix,
  extractIvySurfaceSoup,
  type ExclusionBox2D,
  type IvySurfaceTriangleSoup,
} from './geometry';

import {
  collectUsedMaterialSlots,
  computeBakedVertexColorOverrideSig,
  computeBuildingBoundsMesh,
  computeElementParamsSigHelper,
  computeGroundExclusionBoxes,
  computeShadowBoundsFromBox,
  getScatterLocalExclusionBoxesHelper,
  isObjectEffectivelyVisible,
  lightingConfigsEqual,
  resolveMergedLighting,
  resolveMergedPalette,
  syncVfxPointLightPaddingPool,
  type ElementHoverBoundsEntry,
  type SceneManagerCallbacks,
  type TransformMode,
} from './scene/sceneHelpers';
import {
  AsyncAssetTracker,
  CommonShaderPrewarmer,
  DetailBucketPrewarmer,
  MAX_CACHED_BUILDINGS,
  clearBuildingStateElements,
  createEmptyBuildingState,
  disposeAllCachedBuildings,
  invalidateAllAssetCaches,
  transitionBuildingSceneInCache,
  type CachedBuildingScene,
  type DetailPrewarmHost,
  type ShaderPrewarmHost,
} from './scene/sceneCache';
import { SceneVfxClock } from './scene/sceneVfxClock';
import {
  applyAoDebugModeHelper,
  applyBackdropModeHelper,
  applyLightingAndAOHelper,
  createSceneRenderPipeline,
  disposeSceneRenderPipeline,
  rebuildLocalLightsHelper,
  resizeSceneRenderPipeline,
  syncSceneViewportOptionsHelper,
  type SceneLightingSyncState,
  type SceneLightingSyncTarget,
} from './scene/sceneLightingSync';
import {
  applySunDragPointerMove,
  bindSceneEventListeners,
  clearBoxHelperVisuals,
  collectHelpersToHide,
  computeElementTransformDelta,
  computeGroupTransformDelta,
  createHoverOverlayMaterial,
  performHoverRaycastStep,
  pickClickedElementId,
  pickElementDeformAwareHelper,
  rebuildElementWorldBoxesHelper,
  refreshHoverVisualsHelper,
  refreshSelectionVisualsHelper,
  resolveNextSelectionUpdate,
  type SelectionVisualState,
} from './scene/sceneSelection';
import {
  applyFullBlueprintMergeToState,
  detectSceneDataChanges,
  finalizeAsyncAssetBatch,
  rebuildActiveIvyElementsHelper,
  reconcileBuildingElementsHelper,
  resolveElementMaterialUpdate,
  syncBuildingDeformIfNeeded,
  syncMaterialsAndLightingOnLibrary,
  type PendingPrimarySwap,
} from './scene/sceneReconciler';
import {
  captureScenePreview,
  exportSceneFourAngles,
  exportSceneGlb,
  exportSceneOrthoViews,
  exportScenePng,
  exportSceneVfxSpritesheet,
  getExportFrameRectForScene,
  type FourAnglesExportResult,
  type OrthoViewsExportResult,
  type SceneExportContext,
  type VfxSpritesheetExportResult,
} from './scene/sceneExport';

// Re-export all 15 pure helpers & types for 100% backward compatibility
export {
  MAX_VFX_POINT_LIGHTS,
  countVisibleVfxPointLights,
  syncVfxPointLightPaddingPool,
  computeBakedVertexColorOverrideSig,
  pickHoveredElementTwoPhase,
  didElementStructureChange,
  lightingConfigsEqual,
  resolveAoDisplayMode,
  resolveViewportClickAction,
} from './scene/sceneHelpers';
export type {
  ViewfinderFrameRect,
  TransformMode,
  SceneManagerCallbacks,
  ElementHoverBoundsEntry,
  AoDisplayMode,
  ViewportClickAction,
} from './scene/sceneHelpers';

export class SceneManager {
  private readonly container: HTMLElement;
  private readonly callbacks: SceneManagerCallbacks;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly cameraRig: CameraRig;
  private readonly lightingRig: LightingRig;
  private readonly sharedTexturePool: SharedTexturePool = createSharedTexturePool();
  private readonly availableTexturesBySlug = new Map<string, string[]>();
  private readonly composer: EffectComposer;
  private readonly n8aoPass: N8AOPass;
  private readonly painterlyPass: PainterlyPostPass;
  private readonly illustrationPass: StylizedIllustrationPass;
  private readonly bloomPass: SelectiveBloomPass;
  private readonly localLightsRig: LocalLightsRig;
  private readonly vfxPaddingLights: THREE.PointLight[];
  private readonly outputPass: OutputPass;
  private readonly transformControls: TransformControls;
  private readonly transformHelper: THREE.Object3D;

  private referenceGrid: THREE.Group;
  private readonly visuals: SelectionVisualState = {
    selectionBox: null,
    extraSelectionBoxes: [],
    hoverBox: null,
    hoverOverlayGroup: null,
  };
  private readonly hoverOverlayMaterial: THREE.ShaderMaterial;

  private readonly lightingSyncState: SceneLightingSyncState;
  private readonly lightingSyncTarget: SceneLightingSyncTarget;
  private readonly vfxClock = new SceneVfxClock();
  private readonly detailPrewarmer = new DetailBucketPrewarmer();
  private readonly shaderPrewarmer = new CommonShaderPrewarmer();

  // Per-building runtime scene state + LRU building cache
  private buildingState: CachedBuildingScene;
  private readonly buildingSceneCache = new Map<string, CachedBuildingScene>();
  private readonly paramsJsonCache = new WeakMap<object, string>();

  private currentBlueprint: BuildingBlueprint | null = null;
  private currentStudioState: StudioState | null = null;
  private currentSlug: string | null = null;
  private lastFootprintKey: string = '6x4';
  private lastUnlockedCameraSig: string = '';
  private lastAppliedLighting: LightingConfig | null = null;

  private readonly elementWorldBoxes = new Map<string, THREE.Box3>();
  private hoverBoxesDirty = true;

  // Adaptive N8AO half-res timer & hover RAF coalescing
  private aoIdleTimerId: ReturnType<typeof setTimeout> | null = null;
  private deformAoTimerId: ReturnType<typeof setTimeout> | null = null;
  private hoverRafId: number | null = null;
  private pendingHoverClient: { x: number; y: number } | null = null;
  private isPointerDown = false;
  private isOrbiting = false;
  private contextLost = false;

  // Deterministic async GLB/asset readiness tracking + coalesced batch finalization
  private buildingLoadGeneration = 0;
  private readonly asyncAssets = new AsyncAssetTracker();

  private selectedElementId: string | null = null;
  private selectedElementIds: string[] = [];
  private selectedGroupId: string | null = null;
  private selectedGroupIds: string[] = [];
  private hoveredElementId: string | null = null;
  private hoveredMaterialSlot: MaterialSlotName | null = null;
  private lastEmittedUsedSlotsSig: string = '';
  private transformMode: TransformMode = 'select';
  private gridVisible: boolean = true;
  private sunGizmoVisible: boolean = false;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNDC = new THREE.Vector2();
  private pointerDownPos: { x: number; y: number } | null = null;
  private isDraggingGizmo = false;
  private isDraggingSun = false;
  private forceTransformReconcile = false;

  // On-demand render scheduler (0% idle GPU usage, instant response on changes)
  private readonly unbindListeners: () => void;
  private animationFrameId: number | null = null;
  private isRenderScheduled = false;
  private needsRender = true;
  private viewportFrameDirty = true;
  private dampingFramesRemaining = 0;
  private disposed = false;

  private get buildingRoot(): THREE.Group {
    return this.buildingState.buildingRoot;
  }

  private get materialLibrary(): StylizedMaterialLibrary {
    return this.buildingState.materialLibrary;
  }

  private get lastMergedSlotOverrides(): Record<string, CustomMaterialOverride> {
    return this.buildingState.lastMergedSlotOverrides;
  }

  constructor(container: HTMLElement, callbacks: SceneManagerCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    const width = Math.max(1, container.clientWidth || 800);
    const height = Math.max(1, container.clientHeight || 600);

    this.buildingState = createEmptyBuildingState(
      '',
      this.createBuildingMaterialLibrary(null),
    );

    const pipeline = createSceneRenderPipeline({
      container,
      width,
      height,
      materialLibrary: this.materialLibrary,
      buildingRoot: this.buildingRoot,
    });

    this.renderer = pipeline.renderer;
    this.scene = pipeline.scene;
    this.cameraRig = pipeline.cameraRig;
    this.lightingRig = pipeline.lightingRig;
    this.localLightsRig = pipeline.localLightsRig;
    this.vfxPaddingLights = pipeline.vfxPaddingLights;
    this.referenceGrid = pipeline.referenceGrid;
    this.composer = pipeline.composer;
    this.n8aoPass = pipeline.n8aoPass;
    this.bloomPass = pipeline.bloomPass;
    this.outputPass = pipeline.outputPass;
    this.painterlyPass = pipeline.painterlyPass;
    this.illustrationPass = pipeline.illustrationPass;

    this.syncVfxPointLightPadding();

    this.transformControls = new TransformControls(
      this.cameraRig.camera,
      this.renderer.domElement,
    );
    this.transformControls.setSpace('world');
    this.transformHelper = this.transformControls.getHelper();
    this.transformHelper.userData.isHelper = true;
    this.transformHelper.visible = false;
    this.scene.add(this.transformHelper);

    this.hoverOverlayMaterial = createHoverOverlayMaterial(this.materialLibrary);

    this.lightingSyncState = {
      lastAoDisplayMode: pipeline.initialAoMode,
      lastAoTint: DEFAULT_LIGHTING.aoTint,
      aoDebugMode: false,
      backdropMode: 'white',
      checkerboardBgTexture: null,
    };

    this.lightingSyncTarget = {
      renderer: this.renderer,
      scene: this.scene,
      container: this.container,
      cameraRig: this.cameraRig,
      lightingRig: this.lightingRig,
      localLightsRig: this.localLightsRig,
      n8aoPass: this.n8aoPass,
      painterlyPass: this.painterlyPass,
      illustrationPass: this.illustrationPass,
      bloomPass: this.bloomPass,
      hoverOverlayMaterial: this.hoverOverlayMaterial,
      getReferenceGrid: () => this.referenceGrid,
      getHoverBox: () => this.visuals.hoverBox,
      computeBuildingBounds: () => this.computeBuildingBounds(),
      markShadowMapDirty: () => this.markShadowMapDirty(),
    };

    this.setBackdrop('white');

    this.unbindListeners = bindSceneEventListeners({
      container: this.container,
      domElement: this.renderer.domElement,
      cameraRig: this.cameraRig,
      transformControls: this.transformControls,
      onPointerDown: this.handlePointerDown,
      onPointerMove: this.handlePointerMove,
      onPointerUp: this.handlePointerUp,
      onContextLost: this.handleWebGLContextLost,
      onContextRestored: this.handleWebGLContextRestored,
      onVisibilityChange: this.handleVisibilityChange,
      onResize: () => this.resize(),
      onCameraStart: this.handleCameraControlStart,
      onCameraChange: this.handleCameraControlChange,
      onCameraEnd: this.handleCameraControlEnd,
      onTransformChange: this.handleTransformChange,
      onTransformDraggingChanged: this.handleTransformDraggingChanged,
      onTransformObjectChange: this.handleTransformObjectChange,
    });

    this.requestRender(2);
  }

  public isContextLost(): boolean {
    return this.contextLost;
  }

  public invalidateAssetCaches(urlPrefix?: string): void {
    invalidateAllAssetCaches(urlPrefix);
  }

  private getShaderPrewarmHost(): ShaderPrewarmHost {
    return {
      renderer: this.renderer,
      camera: this.cameraRig.camera,
      scene: this.scene,
      sharedTexturePool: this.sharedTexturePool,
      isDisposed: () => this.disposed,
    };
  }

  private getDetailPrewarmHost(): DetailPrewarmHost {
    return {
      isDisposed: () => this.disposed,
      getLoadGeneration: () => this.buildingLoadGeneration,
      getMergedPalette: () => this.buildingState.lastMergedPalette,
      getMergedSlotOverrides: () => this.buildingState.lastMergedSlotOverrides,
      getMaterialLibrary: () => this.materialLibrary,
      getFootprint: () => this.currentBlueprint?.footprint,
      getElementGroupCache: () => this.buildingState.elementGroupCache,
      getElementCacheMeta: () => this.buildingState.elementCacheMeta,
      computeElementParamsSig: (el) => this.computeElementParamsSig(el),
      getScatterLocalExclusionBoxes: (el) => this.getScatterLocalExclusionBoxes(el),
      onAsyncAssetStart: (loadGen) => {
        if (!this.disposed && loadGen === this.buildingLoadGeneration) {
          this.asyncAssets.markStart();
        }
      },
      onAsyncAssetLoaded: (elementId, loadGen) => {
        if (!this.disposed && loadGen === this.buildingLoadGeneration) {
          this.asyncAssets.recordLoadedElement(elementId);
          this.finishAsyncAssetItem(loadGen);
        }
      },
      onAsyncAssetFailed: (loadGen) => {
        if (!this.disposed && loadGen === this.buildingLoadGeneration) {
          this.finishAsyncAssetItem(loadGen);
        }
      },
    };
  }

  private getExportContext(): SceneExportContext {
    return {
      renderer: this.renderer,
      composer: this.composer,
      scene: this.scene,
      container: this.container,
      cameraRig: this.cameraRig,
      lightingRig: this.lightingRig,
      n8aoPass: this.n8aoPass,
      painterlyPass: this.painterlyPass,
      illustrationPass: this.illustrationPass,
      bloomPass: this.bloomPass,
      lightingSyncTarget: this.lightingSyncTarget,
      lightingSyncState: this.lightingSyncState,
      vfxClock: this.vfxClock,
      isDisposed: () => this.disposed,
      getBuildingRoot: () => this.buildingRoot,
      getHelpersToHide: () => this.getHelpersToHide(),
      getActiveLighting: () =>
        this.lastAppliedLighting ?? this.currentStudioState?.lighting ?? DEFAULT_LIGHTING,
      getBuildingSlug: () => this.currentBlueprint?.slug ?? 'building',
      getBuildingRotationYDeg: () => this.buildingState.buildingRotationYDeg,
      setBuildingRotationY: (deg) => this.setBuildingRotationY(deg),
      markShadowMapDirty: () => this.markShadowMapDirty(),
      clearAoIdleTimer: () => {
        if (this.aoIdleTimerId !== null) {
          clearTimeout(this.aoIdleTimerId);
          this.aoIdleTimerId = null;
        }
      },
      flushPendingDeformAo: () => {
        if (this.deformAoTimerId !== null) {
          clearTimeout(this.deformAoTimerId);
          this.deformAoTimerId = null;
          applyBuildingHandPaintAO(this.buildingRoot);
        }
      },
      requestRender: (frames) => this.requestRender(frames),
      exportPng: (opts) => this.exportPng(opts),
      capturePreview: (res, view, transparent) =>
        this.capturePreview(res, view, transparent),
    };
  }

  private handleVisibilityChange = (): void => {
    if (this.disposed) return;
    const isHidden =
      typeof document !== 'undefined' && document.visibilityState === 'hidden';
    if (this.vfxClock.handleVisibilityChange(isHidden) && !this.contextLost) {
      this.requestRender(1);
    }
  };

  private handleWebGLContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    if (this.animationFrameId !== null) {
      window.cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    this.isRenderScheduled = false;
    if (this.hoverRafId !== null) {
      window.cancelAnimationFrame(this.hoverRafId);
      this.hoverRafId = null;
    }
    this.pendingHoverClient = null;
    this.callbacks.onWebGLContextLost?.();
  };

  private handleWebGLContextRestored = (): void => {
    this.contextLost = false;
    if (this.disposed) return;
    this.vfxClock.onContextRestored();
    this.markShadowMapDirty();
    this.resize();
    this.callbacks.onWebGLContextRestored?.();
    this.requestRender(2);
  };

  public requestRender(extraFrames: number = 0): void {
    if (this.disposed || this.contextLost) return;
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
    if (this.disposed || this.contextLost) return;

    const hasLiveVfx = this.vfxClock.hasLiveVfx();
    if (this.needsRender || this.dampingFramesRemaining > 0 || hasLiveVfx) {
      let shouldComposite = this.needsRender || this.dampingFramesRemaining > 0;
      this.needsRender = false;

      if (this.vfxClock.tick()) {
        shouldComposite = true;
      }

      if (shouldComposite) {
        this.cameraRig.update();
        if (this.visuals.selectionBox) this.visuals.selectionBox.update();
        for (let i = 0; i < this.visuals.extraSelectionBoxes.length; i++) {
          this.visuals.extraSelectionBoxes[i].update();
        }
        if (this.visuals.hoverBox) this.visuals.hoverBox.update();
        this.syncHoverOverlayMatrices();
        this.composer.render();

        this.shaderPrewarmer.startIfNeeded(this.getShaderPrewarmHost(), 1200);

        if (this.viewportFrameDirty) {
          this.viewportFrameDirty = false;
          this.callbacks.onViewportFrameChange?.();
        }
      }

      const keepVfxAlive =
        hasLiveVfx &&
        (typeof document === 'undefined' || document.visibilityState !== 'hidden');
      if (this.dampingFramesRemaining > 0 || keepVfxAlive) {
        if (this.dampingFramesRemaining > 0) this.dampingFramesRemaining--;
        this.isRenderScheduled = true;
        this.animationFrameId = window.requestAnimationFrame(this.renderFrame);
      }
    }
  };

  private markShadowMapDirty(): void {
    this.renderer.shadowMap.needsUpdate = true;
  }

  private activateInteractiveAoHalfRes(): void {
    if (this.disposed) return;
    if (!this.n8aoPass.configuration.halfRes) {
      this.n8aoPass.configuration.halfRes = true;
    }
    if (this.aoIdleTimerId !== null) clearTimeout(this.aoIdleTimerId);
    this.aoIdleTimerId = setTimeout(() => {
      this.aoIdleTimerId = null;
      if (!this.disposed && this.n8aoPass.configuration.halfRes) {
        this.n8aoPass.configuration.halfRes = false;
        this.requestRender(1);
      }
    }, 140);
  }

  private recomputeGroundExclusionBoxes(): void {
    const res = computeGroundExclusionBoxes(
      this.buildingRoot,
      this.buildingState.activeElementGroups,
    );
    this.buildingState.lastGroundExclusionBoxes = res.boxes;
    this.buildingState.lastGroundExclusionSig = res.sig;
  }

  public getGroundExclusionBoxes(): ExclusionBox2D[] {
    this.recomputeGroundExclusionBoxes();
    return this.buildingState.lastGroundExclusionBoxes.map((b) => ({ ...b }));
  }

  private pickElementDeformAware(
    entries: readonly ElementHoverBoundsEntry[],
  ): string | null {
    return pickElementDeformAwareHelper({
      raycaster: this.raycaster,
      entries,
      buildingRoot: this.buildingRoot,
      buildingDeformActive: this.buildingState.lastBuildingDeformActive,
      buildingDeformBounds: this.buildingState.lastBuildingDeformBounds,
      appliedBuildingDeform: this.buildingState.lastAppliedBuildingDeform,
    });
  }

  private ensureElementWorldBoxes(): ElementHoverBoundsEntry[] {
    if (this.hoverBoxesDirty) {
      rebuildElementWorldBoxesHelper({
        buildingRoot: this.buildingRoot,
        activeElementGroups: this.buildingState.activeElementGroups,
        elementWorldBoxes: this.elementWorldBoxes,
        buildingDeformActive: this.buildingState.lastBuildingDeformActive,
        buildingDeformBounds: this.buildingState.lastBuildingDeformBounds,
        appliedBuildingDeform: this.buildingState.lastAppliedBuildingDeform,
      });
      this.hoverBoxesDirty = false;
    }
    const entries: ElementHoverBoundsEntry[] = [];
    for (const [elId, box] of this.elementWorldBoxes.entries()) {
      const active = this.buildingState.activeElementGroups.get(elId);
      if (active && active.group.visible) {
        entries.push({ elementId: elId, box, object: active.group });
      }
    }
    return entries;
  }

  private clearPointerHover(): void {
    if (this.hoverRafId !== null) {
      window.cancelAnimationFrame(this.hoverRafId);
      this.hoverRafId = null;
    }
    this.pendingHoverClient = null;
    if (this.hoveredElementId !== null) {
      this.hoveredElementId = null;
      this.renderer.domElement.style.cursor = 'default';
      this.refreshHoverVisuals();
      this.callbacks.onHoverElement?.(null);
      this.requestRender(1);
    } else if (this.renderer.domElement.style.cursor !== 'default') {
      this.renderer.domElement.style.cursor = 'default';
    }
  }

  private flushHoverRaycast = (): void => {
    this.hoverRafId = null;
    if (
      this.disposed ||
      this.isDraggingGizmo ||
      this.isDraggingSun ||
      this.isPointerDown ||
      this.isOrbiting
    ) {
      this.pendingHoverClient = null;
      return;
    }
    if (
      typeof document !== 'undefined' &&
      document.querySelector('[data-studio-modal="true"]')
    ) {
      this.clearPointerHover();
      return;
    }
    const pt = this.pendingHoverClient;
    this.pendingHoverClient = null;
    if (!pt) return;

    const res = performHoverRaycastStep({
      point: pt,
      domElement: this.renderer.domElement,
      pointerNDC: this.pointerNDC,
      raycaster: this.raycaster,
      camera: this.cameraRig.camera,
      pickElement: () => this.pickElementDeformAware(this.ensureElementWorldBoxes()),
    });
    if (res.outOfBounds) {
      if (this.hoveredElementId !== null) {
        this.hoveredElementId = null;
        this.refreshHoverVisuals();
        this.callbacks.onHoverElement?.(null);
        this.requestRender(1);
      }
      return;
    }
    if (res.hitId !== this.hoveredElementId) {
      this.hoveredElementId = res.hitId;
      this.renderer.domElement.style.cursor = res.hitId ? 'pointer' : 'default';
      this.refreshHoverVisuals();
      this.callbacks.onHoverElement?.(res.hitId);
      this.requestRender(1);
    }
  };

  private getScatterLocalExclusionBoxes(el: EffectiveElement): ExclusionBox2D[] {
    return getScatterLocalExclusionBoxesHelper({
      el,
      footprint: this.currentBlueprint?.footprint,
      lastGroundExclusionBoxes: this.buildingState.lastGroundExclusionBoxes,
      lastEffectiveGroups: this.buildingState.lastEffectiveGroups,
    });
  }

  private computeElementParamsSig(el: EffectiveElement): string {
    return computeElementParamsSigHelper({
      el,
      paramsJsonCache: this.paramsJsonCache,
      lastMergedSlotOverrides: this.buildingState.lastMergedSlotOverrides,
      lastEffectiveGroups: this.buildingState.lastEffectiveGroups,
      footprint: this.currentBlueprint?.footprint,
      lastGroundExclusionSig: this.buildingState.lastGroundExclusionSig,
      ivySurfaceVersion: this.buildingState.ivySurfaceVersion,
    });
  }

  private createBuildingMaterialLibrary(slug: string | null): StylizedMaterialLibrary {
    const lib = new StylizedMaterialLibrary(DEFAULT_PALETTE, this.sharedTexturePool);
    lib.onPreviewsReady = (targetKey, previews) => {
      this.callbacks.onPBRPreviewsGenerated?.(targetKey, previews);
    };
    lib.onMaterialDirty = () => {
      this.requestRender(1);
    };
    if (slug && this.availableTexturesBySlug.has(slug)) {
      lib.setAvailableTextures(slug, this.availableTexturesBySlug.get(slug)!);
    }
    return lib;
  }

  private clearElementCache(): void {
    this.detailPrewarmer.cancel();
    this.transformControls.detach();
    this.transformHelper.visible = false;
    this.hoveredElementId = null;
    this.renderer.domElement.style.cursor = 'default';
    this.clearBoxHelper('selection');
    this.clearBoxHelper('hover');
    clearBuildingStateElements(this.buildingState);
    this.elementWorldBoxes.clear();
    this.hoverBoxesDirty = true;
  }

  public setAvailableTextures(slug: string | null, filenames: readonly string[]): void {
    if (slug) this.availableTexturesBySlug.set(slug, [...filenames]);
    this.materialLibrary.setAvailableTextures(slug, filenames);
  }

  public requestPBRPreviews(
    targetKey: string,
    textureUrl: string,
  ): Promise<GeneratedPBRPreviewUrls | null> {
    return this.materialLibrary.requestPreviews(targetKey, textureUrl);
  }

  private ensureIvySurfaceSoup(forceRebuild: boolean): IvySurfaceTriangleSoup {
    if (forceRebuild || !this.buildingState.cachedIvySurfaceSoup) {
      this.buildingState.cachedIvySurfaceSoup = extractIvySurfaceSoup(this.buildingRoot);
      this.buildingState.ivySurfaceVersion++;
    }
    return this.buildingState.cachedIvySurfaceSoup;
  }

  private getIvyTargetToLocalMatrix(el: EffectiveElement): THREE.Matrix4 {
    return composeElementBuildingMatrix(
      el,
      this.buildingState.lastEffectiveGroups,
    ).invert();
  }

  private rebuildActiveIvyElements(): void {
    const rebuilt = rebuildActiveIvyElementsHelper({
      blueprint: this.currentBlueprint,
      bs: this.buildingState,
      ensureIvySurfaceSoup: (force) => this.ensureIvySurfaceSoup(force),
      computeElementParamsSig: (el) => this.computeElementParamsSig(el),
      getIvyTargetToLocalMatrix: (el) => this.getIvyTargetToLocalMatrix(el),
    });
    if (rebuilt) {
      this.buildingState.cachedBuildingBounds = null;
      this.hoverBoxesDirty = true;
      this.markShadowMapDirty();
    }
  }

  private switchBuildingScene(prevSlug: string | null, nextSlug: string): boolean {
    this.detailPrewarmer.cancel();
    this.shaderPrewarmer.cancel();
    if (this.deformAoTimerId !== null) {
      clearTimeout(this.deformAoTimerId);
      this.deformAoTimerId = null;
    }
    this.transformControls.detach();
    this.transformHelper.visible = false;
    this.hoveredElementId = null;
    this.renderer.domElement.style.cursor = 'default';
    this.clearBoxHelper('selection');
    this.clearBoxHelper('hover');
    this.elementWorldBoxes.clear();
    this.hoverBoxesDirty = true;

    this.buildingLoadGeneration++;
    const hadPendingAsync = this.asyncAssets.reset();

    const { nextState, switchedFromCache } = transitionBuildingSceneInCache({
      cache: this.buildingSceneCache,
      currentState: this.buildingState,
      prevSlug,
      nextSlug,
      hadPendingAsync,
      scene: this.scene,
      localLightsGroup: this.localLightsRig.group,
      availableTexturesBySlug: this.availableTexturesBySlug,
      maxCachedBuildings: MAX_CACHED_BUILDINGS,
      clearCurrentElements: () => this.clearElementCache(),
      createMaterialLibrary: (slug) => this.createBuildingMaterialLibrary(slug),
    });

    this.buildingState = nextState;
    this.lastAppliedLighting = null;
    this.lastEmittedUsedSlotsSig = '';
    if (switchedFromCache) {
      this.vfxClock.collectFromActiveGroups(this.buildingState.activeElementGroups);
      this.rebuildLocalLights();
      this.syncVfxPointLightPadding();
      this.hoverBoxesDirty = true;
      this.markShadowMapDirty();
    } else {
      this.vfxClock.clear();
    }
    return switchedFromCache;
  }

  public setSceneData(
    blueprint: BuildingBlueprint,
    studioState: StudioState,
  ): void {
    const prevSlug = this.currentSlug;
    const isNewBuilding = prevSlug !== blueprint.slug;
    this.currentBlueprint = blueprint;
    this.currentStudioState = studioState;
    this.currentSlug = blueprint.slug;

    const switchedFromCache = isNewBuilding
      ? this.switchBuildingScene(prevSlug, blueprint.slug)
      : false;
    const bs = this.buildingState;

    const delta = detectSceneDataChanges({
      bs,
      blueprint,
      studioState,
      isNewBuilding,
      switchedFromCache,
    });
    const { clampedDetail, detailChanged, materialsChanged, materialOverridesOnlyChanged } = delta;
    let { elementsStructureChanged } = delta;

    const pendingPrimarySwaps: PendingPrimarySwap[] = [];

    // 1. Re-merge elements ONLY when blueprint / structural overrides changed
    if (elementsStructureChanged) {
      applyFullBlueprintMergeToState(bs, blueprint, studioState);
    } else if (materialOverridesOnlyChanged) {
      const prevSlotOverrides = this.lastMergedSlotOverrides;
      bs.lastMergedSlotOverrides = resolveMergedMaterialOverrides(
        blueprint.defaultMaterialOverrides,
        studioState.materialOverrides,
      );
      bs.lastMergedPalette = resolveMergedPalette(
        blueprint.palette,
        bs.lastMergedSlotOverrides,
      );
      const { groups: nextGroups, elementImmediateGroup } = resolveEffectiveGroups(
        blueprint,
        studioState,
      );
      const nextElementMatOverrides: Record<string, CustomMaterialOverride | undefined> = {};
      let bakedVcColorFlipped = false;

      for (let i = 0; i < bs.lastMergedElements.length; i++) {
        const el = bs.lastMergedElements[i];
        const prevBakedSig = computeBakedVertexColorOverrideSig(
          el,
          prevSlotOverrides,
        );
        const upd = resolveElementMaterialUpdate(
          el,
          bs.baseElementsById.get(el.id),
          studioState.elementOverrides[el.id],
          elementImmediateGroup.get(el.id),
          nextGroups,
        );
        if (
          computeBakedVertexColorOverrideSig(el, bs.lastMergedSlotOverrides) !==
          prevBakedSig
        ) {
          bakedVcColorFlipped = true;
        }
        if (upd.nextCustom) {
          nextElementMatOverrides[upd.nextOwnerKey ?? el.id] = upd.nextCustom;
        }
        if (upd.needsPrimarySwap) {
          pendingPrimarySwaps.push({
            elementId: el.id,
            customMaterial: upd.nextCustom,
            ownerKey: upd.nextOwnerKey,
          });
        }
      }

      bs.lastEffectiveGroups = nextGroups;
      bs.lastElementMatOverrides = nextElementMatOverrides;
      bs.lastElementOverridesRef = studioState.elementOverrides;
      bs.lastGroupsRef = studioState.groups;
      if (bakedVcColorFlipped) elementsStructureChanged = true;
    } else if (materialsChanged) {
      bs.lastMergedSlotOverrides = resolveMergedMaterialOverrides(
        blueprint.defaultMaterialOverrides,
        studioState.materialOverrides,
      );
      bs.lastMergedPalette = resolveMergedPalette(
        blueprint.palette,
        bs.lastMergedSlotOverrides,
      );
    }

    const mergedLighting = resolveMergedLighting(blueprint, studioState.lighting);
    const lightingChanged = !lightingConfigsEqual(
      this.lastAppliedLighting,
      mergedLighting,
    );

    // 2. Update materials IN PLACE ONLY when palette/overrides changed
    const { slotColorPresenceChanged } = syncMaterialsAndLightingOnLibrary({
      bs,
      blueprint,
      studioState,
      materialsChanged,
      lightingChanged,
      mergedLighting,
      pendingPrimarySwaps,
    });
    if (lightingChanged && !isNewBuilding) {
      this.activateInteractiveAoHalfRes();
    }

    // 3. Whole-building Y-axis rotation in place
    const nextRotDeg = Number.isFinite(studioState.buildingRotationY)
      ? studioState.buildingRotationY
      : 0;
    let rotChanged = false;
    let frameRectDirty = isNewBuilding || lightingChanged;
    if (nextRotDeg !== bs.buildingRotationYDeg || isNewBuilding) {
      bs.buildingRotationYDeg = nextRotDeg;
      this.buildingRoot.rotation.y = THREE.MathUtils.degToRad(nextRotDeg);
      this.buildingRoot.updateMatrixWorld(true);
      this.materialLibrary.setBuildingRotationY(nextRotDeg);
      bs.cachedBuildingBounds = null;
      this.hoverBoxesDirty = true;
      this.markShadowMapDirty();
      rotChanged = true;
      frameRectDirty = true;
      if (!isNewBuilding) this.activateInteractiveAoHalfRes();
    }

    // 4. Backdrop, Grid, Camera Preset & Footprint Grid
    const vpSync = syncSceneViewportOptionsHelper({
      blueprint,
      studioState,
      isNewBuilding,
      cameraRig: this.cameraRig,
      scene: this.scene,
      referenceGrid: this.referenceGrid,
      gridVisible: this.gridVisible,
      backdropMode: this.lightingSyncState.backdropMode,
      lastFootprintKey: this.lastFootprintKey,
      lastUnlockedCameraSig: this.lastUnlockedCameraSig,
      setBackdrop: (mode) => this.setBackdrop(mode),
      setGridVisible: (vis) => this.setGridVisible(vis),
    });
    this.referenceGrid = vpSync.referenceGrid;
    this.lastFootprintKey = vpSync.lastFootprintKey;
    this.lastUnlockedCameraSig = vpSync.lastUnlockedCameraSig;
    frameRectDirty = frameRectDirty || vpSync.frameRectDirty;

    // 5. Incremental Element Reconciler
    let geometryBoundsChanged = isNewBuilding && !switchedFromCache;
    let nonScatterGeometryChanged = isNewBuilding && !switchedFromCache;
    let handPaintAoDirty = isNewBuilding && !switchedFromCache;
    let selectedGroupSwapped = false;
    let dirtyAoElementIds = new Set<string>();
    let fullAoRecompute = isNewBuilding && !switchedFromCache;

    if (elementsStructureChanged || detailChanged || slotColorPresenceChanged) {
      const loadGen = this.buildingLoadGeneration;
      this.asyncAssets.markStart();
      try {
        const res = reconcileBuildingElementsHelper({
          blueprint,
          bs,
          clampedDetail,
          elementsStructureChanged,
          isNewBuilding,
          selectedElementId: this.selectedElementId,
          selectedElementIds: this.selectedElementIds,
          selectedGroupId: this.selectedGroupId,
          selectedGroupIds: this.selectedGroupIds,
          computeElementParamsSig: (el) => this.computeElementParamsSig(el),
          recomputeGroundExclusionBoxes: () => this.recomputeGroundExclusionBoxes(),
          getScatterLocalExclusionBoxes: (el) => this.getScatterLocalExclusionBoxes(el),
          ensureIvySurfaceSoup: (force) => this.ensureIvySurfaceSoup(force),
          getIvyTargetToLocalMatrix: (el) => this.getIvyTargetToLocalMatrix(el),
          onAsyncAssetStart: () => {
            if (!this.disposed && loadGen === this.buildingLoadGeneration) {
              this.asyncAssets.markStart();
            }
          },
          onAsyncAssetLoaded: (elId) => {
            if (!this.disposed && loadGen === this.buildingLoadGeneration) {
              this.asyncAssets.recordLoadedElement(elId);
              this.finishAsyncAssetItem(loadGen);
            }
          },
          onAsyncAssetFailed: () => {
            if (!this.disposed && loadGen === this.buildingLoadGeneration) {
              this.finishAsyncAssetItem(loadGen);
            }
          },
        });

        geometryBoundsChanged = geometryBoundsChanged || res.geometryBoundsChanged;
        nonScatterGeometryChanged =
          nonScatterGeometryChanged || res.nonScatterGeometryChanged;
        handPaintAoDirty = handPaintAoDirty || res.handPaintAoDirty;
        fullAoRecompute = fullAoRecompute || res.fullAoRecompute;
        frameRectDirty = frameRectDirty || res.frameRectDirty;
        selectedGroupSwapped = selectedGroupSwapped || res.selectedGroupSwapped;
        dirtyAoElementIds = res.dirtyAoElementIds;

        if (elementsStructureChanged) {
          this.detailPrewarmer.enqueue(bs.lastMergedElements, this.getDetailPrewarmHost());
        }
        bs.lastBlueprintRef = blueprint;
        bs.lastElementOverridesRef = studioState.elementOverrides;
        bs.lastGroupsRef = studioState.groups;
        bs.lastUserAddedRef = studioState.userAddedElements;
        bs.lastDetailLevel = clampedDetail;
      } finally {
        this.finishAsyncAssetItem(loadGen);
      }
    }

    if (this.forceTransformReconcile) {
      this.forceTransformReconcile = false;
      bs.cachedBuildingBounds = null;
      geometryBoundsChanged = true;
      nonScatterGeometryChanged = true;
      handPaintAoDirty = true;
      fullAoRecompute = true;
      frameRectDirty = true;
    }

    // 5a. Whole-building continuous Space Warp deformation (GPU vertex shader)
    const deformRes = syncBuildingDeformIfNeeded({
      bs,
      blueprint,
      studioState,
      nonScatterGeometryChanged,
    });
    if (deformRes.synced) {
      geometryBoundsChanged = true;
      frameRectDirty = true;
      if (isNewBuilding) {
        handPaintAoDirty = true;
        fullAoRecompute = true;
      } else if (deformRes.buildingDeformChanged) {
        this.activateInteractiveAoHalfRes();
      }
    }

    if (geometryBoundsChanged || handPaintAoDirty || detailChanged) {
      this.hoverBoxesDirty = true;
      this.markShadowMapDirty();
    }

    // 5b. Hand-Paint Crevice/Joint AO & Local Lights
    if (handPaintAoDirty) {
      if (this.deformAoTimerId !== null) {
        clearTimeout(this.deformAoTimerId);
        this.deformAoTimerId = null;
      }
      applyBuildingHandPaintAO(
        this.buildingRoot,
        false,
        !fullAoRecompute && dirtyAoElementIds.size > 0 ? dirtyAoElementIds : undefined,
      );
      this.rebuildLocalLights();
      this.vfxClock.collectFromActiveGroups(bs.activeElementGroups);
    }

    // 5c. Sync VFX playback pause & chosen 24 FPS render frame
    this.vfxClock.syncPlaybackState(
      Boolean(studioState.vfxPaused),
      studioState.vfxFrame ?? 0,
    );

    if (selectedGroupSwapped) {
      this.refreshSelectionVisuals();
    } else if ((geometryBoundsChanged || rotChanged) && this.visuals.selectionBox) {
      this.visuals.selectionBox.update();
      for (let i = 0; i < this.visuals.extraSelectionBoxes.length; i++) {
        this.visuals.extraSelectionBoxes[i].update();
      }
    }

    if (
      this.hoveredElementId &&
      (elementsStructureChanged || detailChanged || slotColorPresenceChanged)
    ) {
      this.refreshHoverVisuals();
    }

    if (geometryBoundsChanged || switchedFromCache) {
      bs.cachedRotationInvariantBounds = null;
      const b = this.getShadowBounds();
      this.materialLibrary.setBuildingHeight(Math.max(1.0, b.max.y - b.min.y));
    }

    // 6. Update Lighting & N8AO ONLY when lighting or geometry structure changed
    if (lightingChanged) {
      this.applyLightingAndAO(mergedLighting, this.getShadowBounds());
      this.lastAppliedLighting = { ...mergedLighting };
    } else if (geometryBoundsChanged) {
      if (this.lightingRig.applyConfig(mergedLighting, this.getShadowBounds())) {
        this.markShadowMapDirty();
      }
    }

    if (isNewBuilding && !(studioState.camera.locked === false && studioState.camera.position)) {
      this.cameraRig.resetToLocked(this.computeBuildingBounds(), 0.12);
      frameRectDirty = true;
    }

    if (frameRectDirty || geometryBoundsChanged) this.markViewportFrameDirty();
    if (elementsStructureChanged || detailChanged || isNewBuilding) {
      this.emitUsedMaterials();
    }

    this.syncVfxPointLightPadding();

    if (
      isNewBuilding &&
      this.shaderPrewarmer.hasStarted &&
      !this.shaderPrewarmer.isComplete
    ) {
      this.shaderPrewarmer.schedule(this.getShaderPrewarmHost(), 1200);
    }

    this.requestRender(1);
  }

  private syncVfxPointLightPadding(): void {
    syncVfxPointLightPaddingPool(
      this.buildingRoot,
      this.localLightsRig.group,
      this.vfxPaddingLights,
    );
  }

  public emitUsedMaterials(): void {
    const { slots, counts, sig } = collectUsedMaterialSlots(
      this.buildingState.activeElementGroups,
    );
    if (sig !== this.lastEmittedUsedSlotsSig) {
      this.lastEmittedUsedSlotsSig = sig;
      this.callbacks.onUsedMaterialsChange?.(slots, counts);
    }
  }

  public setHoveredMaterialSlot(slot: MaterialSlotName | null): void {
    if (this.hoveredMaterialSlot === slot) return;
    this.hoveredMaterialSlot = slot;
    this.materialLibrary.setHoveredMaterialSlot(slot);
    this.requestRender(1);
  }

  private rebuildLocalLights(): void {
    const activeLighting =
      this.lastAppliedLighting ?? this.currentStudioState?.lighting ?? DEFAULT_LIGHTING;
    rebuildLocalLightsHelper(this.buildingRoot, this.localLightsRig, activeLighting);
  }

  private applyLightingAndAO(lighting: LightingConfig, bounds: THREE.Box3): void {
    applyLightingAndAOHelper(
      this.lightingSyncTarget,
      this.lightingSyncState,
      lighting,
      bounds,
    );
  }

  public setAoDebugMode(enabled: boolean): void {
    const activeLighting = this.lastAppliedLighting ?? this.currentStudioState?.lighting;
    if (
      applyAoDebugModeHelper(
        this.lightingSyncTarget,
        this.lightingSyncState,
        enabled,
        activeLighting,
      )
    ) {
      this.requestRender(1);
    }
  }

  private getShadowBounds(): THREE.Box3 {
    if (this.buildingState.cachedRotationInvariantBounds) {
      return this.buildingState.cachedRotationInvariantBounds;
    }
    const invBox = computeShadowBoundsFromBox(this.computeBuildingBounds());
    this.buildingState.cachedRotationInvariantBounds = invBox;
    return invBox;
  }

  private computeBuildingBounds(): THREE.Box3 {
    if (this.buildingState.cachedBuildingBounds) {
      return this.buildingState.cachedBuildingBounds;
    }
    const box = computeBuildingBoundsMesh({
      buildingRoot: this.buildingRoot,
      footprint: this.currentBlueprint?.footprint,
      buildingDeformActive: this.buildingState.lastBuildingDeformActive,
      buildingDeformBounds: this.buildingState.lastBuildingDeformBounds,
      appliedBuildingDeform: this.buildingState.lastAppliedBuildingDeform,
    });
    this.buildingState.cachedBuildingBounds = box;
    return box;
  }

  private findElementObject(elementId: string | null): THREE.Object3D | null {
    if (!elementId) return null;
    const active = this.buildingState.activeElementGroups.get(elementId);
    return active && active.group.visible ? active.group : null;
  }

  private syncHoverOverlayMatrices(): void {
    if (!this.visuals.hoverOverlayGroup) return;
    this.buildingRoot.updateWorldMatrix(true, true);
    const children = this.visuals.hoverOverlayGroup.children;
    for (let i = 0; i < children.length; i++) {
      const overlay = children[i];
      const src = overlay.userData?.sourceMesh as THREE.Mesh | undefined;
      if (!src) {
        overlay.visible = false;
        continue;
      }
      let reachesRoot = false;
      let curr: THREE.Object3D | null = src;
      while (curr) {
        if (curr === this.buildingRoot) {
          reachesRoot = true;
          break;
        }
        curr = curr.parent;
      }
      if (!reachesRoot || !isObjectEffectivelyVisible(src)) {
        overlay.visible = false;
        continue;
      }
      overlay.visible = true;
      overlay.matrix.copy(src.matrixWorld);
      overlay.matrixWorld.copy(src.matrixWorld);
    }
  }

  private clearBoxHelper(which: 'selection' | 'hover'): void {
    clearBoxHelperVisuals(this.scene, this.visuals, which);
  }

  private refreshSelectionVisuals(): void {
    refreshSelectionVisualsHelper({
      scene: this.scene,
      visuals: this.visuals,
      transformControls: this.transformControls,
      transformHelper: this.transformHelper,
      transformMode: this.transformMode,
      selectedElementId: this.selectedElementId,
      selectedElementIds: this.selectedElementIds,
      selectedGroupId: this.selectedGroupId,
      selectedGroupIds: this.selectedGroupIds,
      groupContainers: this.buildingState.groupContainers,
      findElementObject: (id) => this.findElementObject(id),
    });
  }

  private refreshHoverVisuals(): void {
    refreshHoverVisualsHelper({
      scene: this.scene,
      visuals: this.visuals,
      buildingRoot: this.buildingRoot,
      hoverOverlayMaterial: this.hoverOverlayMaterial,
      backdropMode: this.lightingSyncState.backdropMode,
      hoveredElementId: this.hoveredElementId,
      selectedElementId: this.selectedElementId,
      selectedElementIds: this.selectedElementIds,
      isDraggingGizmo: this.isDraggingGizmo,
      isDraggingSun: this.isDraggingSun,
      findElementObject: (id) => this.findElementObject(id),
    });
  }

  public setHoveredElement(elementId: string | null): void {
    if (this.hoveredElementId === elementId) return;
    this.hoveredElementId = elementId;
    this.renderer.domElement.style.cursor = elementId ? 'pointer' : 'default';
    this.refreshHoverVisuals();
    this.requestRender(1);
  }

  public setSelection(
    selectedElementIds: string[],
    selectedGroupId: string | null = null,
    selectedGroupIds?: string[],
  ): void {
    const upd = resolveNextSelectionUpdate({
      selectedElementIds,
      selectedGroupId,
      selectedGroupIds,
      prevSelectedElementId: this.selectedElementId,
      prevSelectedElementIds: this.selectedElementIds,
      prevSelectedGroupId: this.selectedGroupId,
      prevSelectedGroupIds: this.selectedGroupIds,
      hasSelectionBox: this.visuals.selectionBox !== null,
    });
    if (!upd.changed) return;
    this.selectedElementIds = upd.nextElementIds;
    this.selectedGroupIds = upd.nextGroupIds;
    this.selectedGroupId = upd.nextSingleGroupId;
    this.selectedElementId = upd.nextPrimary;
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
    if (safeDeg === this.buildingState.buildingRotationYDeg) return;
    this.buildingState.buildingRotationYDeg = safeDeg;
    this.buildingRoot.rotation.y = THREE.MathUtils.degToRad(safeDeg);
    this.buildingRoot.updateMatrixWorld(true);
    this.materialLibrary.setBuildingRotationY(safeDeg);
    this.buildingState.cachedBuildingBounds = null;
    this.hoverBoxesDirty = true;
    this.markShadowMapDirty();
    this.activateInteractiveAoHalfRes();
    if (this.visuals.selectionBox) this.visuals.selectionBox.update();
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
    applyBackdropModeHelper(this.lightingSyncTarget, this.lightingSyncState, mode);
    this.requestRender(1);
  }

  private getHelpersToHide(): THREE.Object3D[] {
    return collectHelpersToHide({
      referenceGrid: this.referenceGrid,
      transformHelper: this.transformHelper,
      sunGizmo: this.lightingRig.sunGizmo,
      visuals: this.visuals,
    });
  }

  public getExportFrameRect(options: ExportOptions): ViewfinderFrameRect | null {
    return getExportFrameRectForScene(this.getExportContext(), options);
  }

  public async exportPng(options: ExportOptions): Promise<string> {
    const prevHoverSlot = this.hoveredMaterialSlot;
    this.materialLibrary.setHoveredMaterialSlot(null);
    try {
      return await exportScenePng(this.getExportContext(), options);
    } finally {
      this.materialLibrary.setHoveredMaterialSlot(prevHoverSlot);
    }
  }

  public async exportGlb(): Promise<ArrayBuffer> {
    return exportSceneGlb(this.getExportContext());
  }

  public async exportOrthoViews(options: {
    resolution: ExportResolution;
    imageName?: string;
    onProgress?: (step: number, total: number, label: string) => void;
  }): Promise<OrthoViewsExportResult> {
    return exportSceneOrthoViews(this.getExportContext(), options);
  }

  public async exportFourAngles(
    options: ExportOptions & {
      imageName?: string;
      onProgress?: (step: number, total: number, label: string) => void;
    },
  ): Promise<FourAnglesExportResult> {
    return exportSceneFourAngles(this.getExportContext(), options);
  }

  public async exportVfxSpritesheet(
    options: ExportOptions & {
      frameCount: number;
      tileSize: 256 | 512;
      fps?: number;
      imageName?: string;
      onProgress?: (step: number, total: number, label: string) => void;
    },
  ): Promise<VfxSpritesheetExportResult> {
    return exportSceneVfxSpritesheet(this.getExportContext(), options);
  }

  public async capturePreview(
    resolution: ExportResolution = 1024,
    view?: CaptureView,
    transparent: boolean = false,
  ): Promise<string> {
    return captureScenePreview(this.getExportContext(), resolution, view, transparent);
  }

  public resize(): void {
    if (this.disposed) return;
    resizeSceneRenderPipeline({
      container: this.container,
      cameraRig: this.cameraRig,
      renderer: this.renderer,
      composer: this.composer,
      lightingSyncState: this.lightingSyncState,
    });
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

  private handleCameraControlStart = (): void => {
    this.isOrbiting = true;
    this.activateInteractiveAoHalfRes();
  };

  private handleCameraControlChange = (): void => {
    updateReferenceGridCenter(
      this.referenceGrid,
      this.cameraRig.controls.target.x,
      this.cameraRig.controls.target.z,
      this.lightingSyncState.backdropMode,
    );
    this.activateInteractiveAoHalfRes();
    this.markViewportFrameDirty();
    this.requestRender(3);
  };

  private handleCameraControlEnd = (): void => {
    this.isOrbiting = false;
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
    this.refreshHoverVisuals();

    if (!dragging && this.selectedGroupId) {
      const container = this.buildingState.groupContainers.get(this.selectedGroupId);
      if (container) {
        this.forceTransformReconcile = true;
        this.callbacks.onGroupTransformCommit?.(
          this.selectedGroupId,
          computeGroupTransformDelta(container),
        );
      }
    } else if (!dragging && this.selectedElementId) {
      const obj = this.findElementObject(this.selectedElementId);
      const baseEl = this.buildingState.baseElementsById.get(this.selectedElementId);
      if (obj && baseEl) {
        this.forceTransformReconcile = true;
        this.callbacks.onTransformCommit?.(
          this.selectedElementId,
          computeElementTransformDelta(obj, baseEl),
        );
      }
    }
    this.markViewportFrameDirty();
    this.requestRender(2);
  };

  private handleTransformObjectChange = (): void => {
    this.buildingState.cachedBuildingBounds = null;
    this.hoverBoxesDirty = true;
    this.markShadowMapDirty();
    this.activateInteractiveAoHalfRes();
    if (this.visuals.selectionBox) this.visuals.selectionBox.update();
    this.markViewportFrameDirty();
    this.requestRender(1);
  };

  private handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.isDraggingGizmo) return;

    this.isPointerDown = true;
    this.pointerDownPos = { x: event.clientX, y: event.clientY };
    this.updatePointerNDC(event);
    this.raycaster.setFromCamera(this.pointerNDC, this.cameraRig.camera);

    if (this.sunGizmoVisible && this.lightingRig.sunGizmo.visible) {
      const sunHits = this.raycaster.intersectObjects(
        this.lightingRig.sunGizmo.children,
        true,
      );
      if (sunHits.some((h) => h.object.userData?.isSunHandle)) {
        this.isDraggingSun = true;
        this.cameraRig.controls.enabled = false;
        this.refreshHoverVisuals();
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
      applySunDragPointerMove({
        ray: this.raycaster.ray,
        lightingRig: this.lightingRig,
        markShadowMapDirty: () => this.markShadowMapDirty(),
        activateInteractiveAoHalfRes: () => this.activateInteractiveAoHalfRes(),
        onSunDrag: this.callbacks.onSunDrag,
        markViewportFrameDirty: () => this.markViewportFrameDirty(),
        requestRender: (f) => this.requestRender(f),
      });
      return;
    }

    if (this.isDraggingGizmo || this.isPointerDown || this.isOrbiting) return;

    if (
      event.target !== this.renderer.domElement ||
      (typeof document !== 'undefined' &&
        Boolean(document.querySelector('[data-studio-modal="true"]')))
    ) {
      this.clearPointerHover();
      return;
    }

    this.pendingHoverClient = { x: event.clientX, y: event.clientY };
    if (this.hoverRafId === null) {
      this.hoverRafId = window.requestAnimationFrame(this.flushHoverRaycast);
    }
  };

  private handlePointerUp = (event: PointerEvent): void => {
    this.isPointerDown = false;
    if (this.isDraggingSun) {
      this.isDraggingSun = false;
      this.cameraRig.controls.enabled = true;
      this.pointerDownPos = null;
      this.refreshHoverVisuals();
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

    if (Math.hypot(dx, dy) > 4 || this.isDraggingGizmo) return;

    this.updatePointerNDC(event);
    this.raycaster.setFromCamera(this.pointerNDC, this.cameraRig.camera);
    const hitId = pickClickedElementId({
      raycaster: this.raycaster,
      buildingRoot: this.buildingRoot,
      buildingDeformActive: this.buildingState.lastBuildingDeformActive,
      pickDeformAware: () => this.pickElementDeformAware(this.ensureElementWorldBoxes()),
    });

    if (this.callbacks.onSelectElement) {
      this.callbacks.onSelectElement(hitId, {
        ctrlKey: event.ctrlKey || event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
      });
    } else if (hitId !== this.selectedElementId) {
      this.setSelectedElement(hitId);
    }
  };

  private finishAsyncAssetItem(loadGen: number): void {
    if (this.disposed || loadGen !== this.buildingLoadGeneration) return;
    if (this.asyncAssets.decrementPending()) return;
    try {
      const dirtyIds = this.asyncAssets.takeDirtyElementIds();
      if (dirtyIds) {
        finalizeAsyncAssetBatch({
          bs: this.buildingState,
          dirtyIds,
          blueprint: this.currentBlueprint,
          studioState: this.currentStudioState,
          lightingRig: this.lightingRig,
          getShadowBounds: () => this.getShadowBounds(),
          rebuildActiveIvyElements: () => this.rebuildActiveIvyElements(),
          rebuildLocalLights: () => this.rebuildLocalLights(),
          collectVfxUpdaters: () =>
            this.vfxClock.collectFromActiveGroups(this.buildingState.activeElementGroups),
          markHoverBoxesDirty: () => {
            this.hoverBoxesDirty = true;
          },
          markShadowMapDirty: () => this.markShadowMapDirty(),
          emitUsedMaterials: () => this.emitUsedMaterials(),
          syncVfxPointLightPadding: () => this.syncVfxPointLightPadding(),
          refreshSelectionVisuals: () => this.refreshSelectionVisuals(),
          markViewportFrameDirty: () => this.markViewportFrameDirty(),
          requestRender: (f) => this.requestRender(f),
        });
      }
    } finally {
      this.asyncAssets.markDone();
    }
  }

  public async waitUntilReady(timeoutMs: number = 10_000): Promise<void> {
    if (this.disposed) return;
    await Promise.all([
      this.materialLibrary.waitForPendingTextures(timeoutMs),
      this.asyncAssets.waitForPending(timeoutMs, () => this.disposed),
    ]);
    await this.materialLibrary.waitForPendingTextures(timeoutMs);
    if (this.deformAoTimerId !== null) {
      clearTimeout(this.deformAoTimerId);
      this.deformAoTimerId = null;
      applyBuildingHandPaintAO(this.buildingRoot);
    }
    this.vfxClock.applyCurrentFrame();
    this.requestRender(1);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.asyncAssets.reset();

    this.detailPrewarmer.cancel();
    this.shaderPrewarmer.dispose();
    if (this.deformAoTimerId !== null) {
      clearTimeout(this.deformAoTimerId);
      this.deformAoTimerId = null;
    }
    if (this.aoIdleTimerId !== null) {
      clearTimeout(this.aoIdleTimerId);
      this.aoIdleTimerId = null;
    }
    if (this.hoverRafId !== null) {
      window.cancelAnimationFrame(this.hoverRafId);
      this.hoverRafId = null;
    }
    this.pendingHoverClient = null;
    if (this.animationFrameId !== null) {
      window.cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    this.isRenderScheduled = false;

    this.unbindListeners();
    this.transformControls.detach();
    this.transformControls.dispose();
    this.scene.remove(this.transformHelper);

    this.clearElementCache();
    disposeAllCachedBuildings(this.buildingSceneCache);
    this.hoverOverlayMaterial.dispose();
    this.scene.remove(this.buildingRoot);
    this.materialLibrary.dispose();
    disposeSharedTexturePool(this.sharedTexturePool);

    disposeSceneRenderPipeline({
      container: this.container,
      scene: this.scene,
      referenceGrid: this.referenceGrid,
      lightingSyncState: this.lightingSyncState,
      lightingRig: this.lightingRig,
      localLightsRig: this.localLightsRig,
      vfxPaddingLights: this.vfxPaddingLights,
      cameraRig: this.cameraRig,
      n8aoPass: this.n8aoPass,
      painterlyPass: this.painterlyPass,
      illustrationPass: this.illustrationPass,
      bloomPass: this.bloomPass,
      outputPass: this.outputPass,
      composer: this.composer,
      renderer: this.renderer,
    });
  }
}
