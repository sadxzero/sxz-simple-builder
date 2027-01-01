import * as THREE from 'three';
import {
  DEFAULT_PALETTE,
  type BlueprintElement,
  type BuildingBlueprint,
  type CustomMaterialOverride,
  type DeformConfig,
  type ElementGroup,
  type StudioState,
  type Vec3,
} from '../../types/blueprint';
import { getDistinctDetailBucketSamples } from '../DetailResolver';
import {
  StylizedMaterialLibrary,
  clearSharedPbrCache,
  getPlaceholderPBRMaps,
  type SharedTexturePool,
} from '../StylizedMaterials';
import { clearPBRImageCache } from '../TexturePBRGenerator';
import type { EffectiveElement } from '../stateMerge';
import {
  buildElementObject,
  clearParsedGltfCache,
  disposeObject3D,
  type DeformBounds,
  type ExclusionBox2D,
  type IvySurfaceTriangleSoup,
} from '../geometry';
import { getSharedLeafDabAlphaMap } from '../geometry/foliage';
import { collectSubDetailNodes } from './sceneHelpers';

export const MAX_CACHED_BUILDINGS = 12;

export interface CacheMeta {
  elementId: string;
  paramsSig: string;
}

export interface PrewarmTask {
  element: EffectiveElement;
  paramsSig: string;
  cacheKey: string;
  buildDetail: number;
}

export interface GroupContainerEntry {
  root: THREE.Group;
  offset: THREE.Group;
  pivot: Vec3;
}

export interface CachedBuildingScene {
  slug: string;
  buildingRoot: THREE.Group;
  materialLibrary: StylizedMaterialLibrary;
  activeElementGroups: Map<string, { cacheKey: string; group: THREE.Group }>;
  elementGroupCache: Map<string, THREE.Group>;
  elementCacheMeta: Map<string, CacheMeta>;
  groupContainers: Map<string, GroupContainerEntry>;
  baseElementsById: Map<string, BlueprintElement>;
  lastBlueprintRef: BuildingBlueprint | null;
  lastElementOverridesRef: StudioState['elementOverrides'] | null;
  lastGroupsRef: StudioState['groups'] | null;
  lastUserAddedRef: StudioState['userAddedElements'] | null;
  lastMaterialOverridesRef: StudioState['materialOverrides'] | null;
  lastPaletteRef: Record<string, string> | null;
  lastDetailLevel: number;
  lastSlotColorMask: string;
  lastMergedElements: EffectiveElement[];
  lastEffectiveGroups: Record<string, ElementGroup>;
  lastElementMatOverrides: Record<string, CustomMaterialOverride | undefined>;
  lastMergedSlotOverrides: Record<string, CustomMaterialOverride>;
  lastMergedPalette: Record<string, string>;
  lastAppliedBuildingDeform: DeformConfig | null;
  lastBuildingDeformBounds: DeformBounds | null;
  lastBuildingDeformActive: boolean;
  cachedBuildingBounds: THREE.Box3 | null;
  cachedRotationInvariantBounds: THREE.Box3 | null;
  lastGroundExclusionBoxes: ExclusionBox2D[];
  lastGroundExclusionSig: string;
  cachedIvySurfaceSoup: IvySurfaceTriangleSoup | null;
  ivySurfaceVersion: number;
  buildingRotationYDeg: number;
}

export type CachedBuildingEntry = CachedBuildingScene;

export function createEmptyBuildingState(
  slug: string,
  materialLibrary: StylizedMaterialLibrary,
  buildingRoot?: THREE.Group,
): CachedBuildingScene {
  const root = buildingRoot ?? new THREE.Group();
  root.name = 'building_root';
  return {
    slug,
    buildingRoot: root,
    materialLibrary,
    activeElementGroups: new Map(),
    elementGroupCache: new Map(),
    elementCacheMeta: new Map(),
    groupContainers: new Map(),
    baseElementsById: new Map(),
    lastBlueprintRef: null,
    lastElementOverridesRef: null,
    lastGroupsRef: null,
    lastUserAddedRef: null,
    lastMaterialOverridesRef: null,
    lastPaletteRef: null,
    lastDetailLevel: NaN,
    lastSlotColorMask: '',
    lastMergedElements: [],
    lastEffectiveGroups: {},
    lastElementMatOverrides: {},
    lastMergedSlotOverrides: {},
    lastMergedPalette: { ...DEFAULT_PALETTE },
    lastAppliedBuildingDeform: null,
    lastBuildingDeformBounds: null,
    lastBuildingDeformActive: false,
    cachedBuildingBounds: null,
    cachedRotationInvariantBounds: null,
    lastGroundExclusionBoxes: [],
    lastGroundExclusionSig: '',
    cachedIvySurfaceSoup: null,
    ivySurfaceVersion: 0,
    buildingRotationYDeg: 0,
  };
}

export function clearBuildingStateElements(state: CachedBuildingScene): void {
  for (const active of state.activeElementGroups.values()) {
    active.group.parent?.remove(active.group);
  }
  state.activeElementGroups.clear();

  for (const container of state.groupContainers.values()) {
    state.buildingRoot.remove(container.root);
  }
  state.groupContainers.clear();

  for (const group of state.elementGroupCache.values()) {
    group.userData.aborted = true;
    disposeObject3D(group);
  }
  state.elementGroupCache.clear();
  state.elementCacheMeta.clear();
  state.cachedBuildingBounds = null;
  state.cachedRotationInvariantBounds = null;
  state.lastGroundExclusionBoxes = [];
  state.lastGroundExclusionSig = '';
  state.cachedIvySurfaceSoup = null;
  state.ivySurfaceVersion++;
}

export function disposeCachedBuildingEntry(entry: CachedBuildingScene): void {
  for (const active of entry.activeElementGroups.values()) {
    active.group.parent?.remove(active.group);
  }
  entry.activeElementGroups.clear();
  for (const container of entry.groupContainers.values()) {
    entry.buildingRoot.remove(container.root);
  }
  entry.groupContainers.clear();
  for (const group of entry.elementGroupCache.values()) {
    group.userData.aborted = true;
    disposeObject3D(group);
  }
  entry.elementGroupCache.clear();
  entry.elementCacheMeta.clear();
  entry.baseElementsById.clear();
  entry.buildingRoot.clear();
  entry.materialLibrary.dispose();
}

export function evictOverflowCachedBuildings(
  cache: Map<string, CachedBuildingScene>,
  maxSize: number = MAX_CACHED_BUILDINGS,
): void {
  while (cache.size > maxSize) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = cache.get(oldestKey);
    cache.delete(oldestKey);
    if (evicted) {
      disposeCachedBuildingEntry(evicted);
    }
  }
}

export function disposeAllCachedBuildings(cache: Map<string, CachedBuildingScene>): void {
  for (const cached of cache.values()) {
    disposeCachedBuildingEntry(cached);
  }
  cache.clear();
}

export function transitionBuildingSceneInCache(params: {
  cache: Map<string, CachedBuildingScene>;
  currentState: CachedBuildingScene;
  prevSlug: string | null;
  nextSlug: string;
  hadPendingAsync: boolean;
  scene: THREE.Scene;
  localLightsGroup: THREE.Object3D;
  availableTexturesBySlug: ReadonlyMap<string, string[]>;
  maxCachedBuildings: number;
  clearCurrentElements: () => void;
  createMaterialLibrary: (slug: string | null) => StylizedMaterialLibrary;
}): { nextState: CachedBuildingScene; switchedFromCache: boolean } {
  const {
    cache,
    currentState,
    prevSlug,
    nextSlug,
    hadPendingAsync,
    scene,
    localLightsGroup,
    availableTexturesBySlug,
    maxCachedBuildings,
    clearCurrentElements,
    createMaterialLibrary,
  } = params;

  if (prevSlug) {
    if (hadPendingAsync) {
      clearCurrentElements();
      scene.remove(currentState.buildingRoot);
      currentState.materialLibrary.dispose();
    } else {
      if (localLightsGroup.parent === currentState.buildingRoot) {
        currentState.buildingRoot.remove(localLightsGroup);
      }
      scene.remove(currentState.buildingRoot);
      currentState.slug = prevSlug;
      cache.delete(prevSlug);
      cache.set(prevSlug, currentState);
      evictOverflowCachedBuildings(cache, maxCachedBuildings);
    }
  } else {
    clearCurrentElements();
    scene.remove(currentState.buildingRoot);
  }

  const cachedTarget = cache.get(nextSlug);
  if (cachedTarget) {
    cache.delete(nextSlug);
    if (availableTexturesBySlug.has(nextSlug)) {
      cachedTarget.materialLibrary.setAvailableTextures(
        nextSlug,
        availableTexturesBySlug.get(nextSlug)!,
      );
    }
    scene.add(cachedTarget.buildingRoot);
    cachedTarget.buildingRoot.add(localLightsGroup);
    if (cachedTarget.lastBuildingDeformActive) {
      cachedTarget.lastAppliedBuildingDeform = null;
    } else {
      cachedTarget.materialLibrary.setBuildingDeform(null, null);
    }
    return { nextState: cachedTarget, switchedFromCache: true };
  }

  const nextLib =
    prevSlug !== null
      ? createMaterialLibrary(nextSlug)
      : currentState.materialLibrary;
  if (prevSlug === null && availableTexturesBySlug.has(nextSlug)) {
    nextLib.setAvailableTextures(nextSlug, availableTexturesBySlug.get(nextSlug)!);
  }
  const freshState = createEmptyBuildingState(nextSlug, nextLib);
  scene.add(freshState.buildingRoot);
  freshState.buildingRoot.add(localLightsGroup);
  freshState.materialLibrary.setBuildingDeform(null, null);
  freshState.buildingRoot.userData.gpuBuildingDeform = null;
  return { nextState: freshState, switchedFromCache: false };
}

/**
 * Invalidates all 3 asset cache layers (parsed GLB templates, shared GPU PBR
 * texture bundles, and CPU base-PBR image buffers), optionally scoped to a URL prefix.
 */
export function invalidateAllAssetCaches(urlPrefix?: string): void {
  clearParsedGltfCache(urlPrefix);
  clearSharedPbrCache(urlPrefix);
  clearPBRImageCache(urlPrefix);
}

export interface DetailPrewarmHost {
  isDisposed: () => boolean;
  getLoadGeneration: () => number;
  getMergedPalette: () => Record<string, string>;
  getMergedSlotOverrides: () => Record<string, CustomMaterialOverride>;
  getMaterialLibrary: () => StylizedMaterialLibrary;
  getFootprint: () => { width: number; depth: number } | undefined;
  getElementGroupCache: () => Map<string, THREE.Group>;
  getElementCacheMeta: () => Map<string, CacheMeta>;
  computeElementParamsSig: (el: EffectiveElement) => string;
  getScatterLocalExclusionBoxes: (el: EffectiveElement) => ExclusionBox2D[];
  onAsyncAssetStart: (loadGen: number) => void;
  onAsyncAssetLoaded: (elementId: string, loadGen: number) => void;
  onAsyncAssetFailed: (loadGen: number) => void;
}

/**
 * Idle pre-warming scheduler for remaining discrete detail buckets in tiny 5ms slices
 * AFTER initial render settles (1200ms delay), cancelled immediately on building switch.
 */
export class DetailBucketPrewarmer {
  private queue: PrewarmTask[] = [];
  private timerId: ReturnType<typeof setTimeout> | null = null;
  private idleId: number | null = null;
  private generation: number = 0;

  public cancel(): void {
    this.generation++;
    this.queue = [];
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (
      this.idleId !== null &&
      typeof window !== 'undefined' &&
      'cancelIdleCallback' in window
    ) {
      (window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(
        this.idleId,
      );
      this.idleId = null;
    }
  }

  public enqueue(elements: EffectiveElement[], host: DetailPrewarmHost): void {
    this.cancel();
    const gen = this.generation;
    const queuedKeys = new Set<string>();
    const tasks: PrewarmTask[] = [];
    const groupCache = host.getElementGroupCache();

    for (const el of elements) {
      if (el.isDeleted) continue;
      // Avoid speculative background HTTP fetches for unrequested glb_mesh LOD tiers on cold load
      if (el.type === 'glb_mesh' && el.params.lods && el.params.lods.length > 0) continue;
      const paramsSig = host.computeElementParamsSig(el);
      const samples = getDistinctDetailBucketSamples(el);

      if (samples.length === 0) {
        const cacheKey = `${el.id}|${paramsSig}|static`;
        if (!groupCache.has(cacheKey) && !queuedKeys.has(cacheKey)) {
          queuedKeys.add(cacheKey);
          tasks.push({ element: el, paramsSig, cacheKey, buildDetail: 100 });
        }
      } else {
        for (const { bucket, sampleDetail } of samples) {
          const cacheKey = `${el.id}|${paramsSig}|${bucket}`;
          if (!groupCache.has(cacheKey) && !queuedKeys.has(cacheKey)) {
            queuedKeys.add(cacheKey);
            tasks.push({ element: el, paramsSig, cacheKey, buildDetail: sampleDetail });
          }
        }
      }
    }

    if (tasks.length === 0) return;
    this.queue = tasks;
    this.timerId = setTimeout(() => {
      this.timerId = null;
      this.scheduleNextSlice(gen, host);
    }, 1200);
  }

  private scheduleNextSlice(gen: number, host: DetailPrewarmHost): void {
    if (host.isDisposed() || gen !== this.generation || this.queue.length === 0) {
      return;
    }

    const loadGen = host.getLoadGeneration();
    const runSlice = () => {
      this.timerId = null;
      this.idleId = null;
      if (
        host.isDisposed() ||
        gen !== this.generation ||
        loadGen !== host.getLoadGeneration()
      ) {
        return;
      }

      const sliceBudgetMs = 5;
      const start = performance.now();
      const palette = host.getMergedPalette();
      const materialOverrides = host.getMergedSlotOverrides();
      const groupCache = host.getElementGroupCache();
      const cacheMeta = host.getElementCacheMeta();
      const materialLibrary = host.getMaterialLibrary();
      const footprint = host.getFootprint();

      while (this.queue.length > 0) {
        const task = this.queue.shift()!;
        if (!groupCache.has(task.cacheKey)) {
          const group = buildElementObject(task.element, {
            detailLevel: task.buildDetail,
            palette,
            materials: materialLibrary,
            materialOverrides,
            footprint,
            exclusionBoxes:
              task.element.type === 'foliage_scatter'
                ? host.getScatterLocalExclusionBoxes(task.element)
                : undefined,
            includeSubDetailNodes: true,
            onAsyncAssetStart: () => {
              host.onAsyncAssetStart(loadGen);
            },
            onAsyncAssetLoaded: () => {
              host.onAsyncAssetLoaded(task.element.id, loadGen);
            },
            onAsyncAssetFailed: () => {
              host.onAsyncAssetFailed(loadGen);
            },
          });
          group.userData.subDetailNodes = collectSubDetailNodes(group);
          group.visible = false;
          groupCache.set(task.cacheKey, group);
          cacheMeta.set(task.cacheKey, {
            elementId: task.element.id,
            paramsSig: task.paramsSig,
          });
        }
        if (performance.now() - start >= sliceBudgetMs) {
          break;
        }
      }

      if (this.queue.length > 0 && !host.isDisposed() && gen === this.generation) {
        this.scheduleNextSlice(gen, host);
      }
    };

    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      this.idleId = (
        window as unknown as {
          requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
        }
      ).requestIdleCallback(runSlice, { timeout: 30 });
    } else {
      this.timerId = setTimeout(runSlice, 4);
    }
  }
}

export interface ShaderPrewarmHost {
  renderer: THREE.WebGLRenderer;
  camera: THREE.Camera;
  scene: THREE.Scene;
  sharedTexturePool: SharedTexturePool;
  isDisposed: () => boolean;
}

/**
 * Incrementally compiles the 6 most common stylized material permutations asynchronously
 * after first paint so later building switches avoid WebGL shader compile stalls.
 */
export class CommonShaderPrewarmer {
  private started = false;
  private timerId: ReturnType<typeof setTimeout> | null = null;
  private index = 0;
  private gen = 0;
  private library: StylizedMaterialLibrary | null = null;

  public get hasStarted(): boolean {
    return this.started;
  }

  public get isComplete(): boolean {
    return this.index >= 6;
  }

  public startIfNeeded(host: ShaderPrewarmHost, delayMs: number = 1200): void {
    if (!this.started && !host.isDisposed()) {
      this.started = true;
      this.schedule(host, delayMs);
    }
  }

  public cancel(): void {
    this.gen++;
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  public schedule(host: ShaderPrewarmHost, delayMs: number): void {
    if (host.isDisposed() || this.index >= 6) return;
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    const gen = this.gen;
    this.timerId = setTimeout(() => {
      this.timerId = null;
      void this.runStep(gen, host);
    }, delayMs);
  }

  private async runStep(gen: number, host: ShaderPrewarmHost): Promise<void> {
    if (host.isDisposed() || gen !== this.gen || this.index >= 6) {
      return;
    }
    const rendererAny = host.renderer as unknown as {
      compileAsync?: (
        object: THREE.Object3D,
        camera: THREE.Camera,
        targetScene?: THREE.Scene,
      ) => Promise<THREE.Object3D>;
    };
    if (typeof rendererAny.compileAsync !== 'function') return;

    if (!this.library) {
      this.library = new StylizedMaterialLibrary(
        DEFAULT_PALETTE,
        host.sharedTexturePool,
      );
    }
    const prewarmLib = this.library;
    const stepIndex = this.index++;

    const stepGroup = new THREE.Group();
    stepGroup.name = `__shader_prewarm_${stepIndex}__`;
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const vcBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    const vcCount = vcBoxGeo.getAttribute('position').count;
    vcBoxGeo.setAttribute(
      'color',
      new THREE.BufferAttribute(new Float32Array(vcCount * 3).fill(1), 3),
    );

    const ph = getPlaceholderPBRMaps();
    const attachPlaceholderPbr = (mat: THREE.MeshStandardMaterial) => {
      mat.map = ph.albedo;
      mat.normalMap = ph.normal;
      mat.roughnessMap = ph.roughness;
      mat.aoMap = ph.ao;
      mat.bumpMap = ph.bump;
      mat.needsUpdate = true;
    };

    try {
      let obj: THREE.Mesh | null = null;
      if (stepIndex === 0) {
        const mat = prewarmLib.getMaterial('wall');
        attachPlaceholderPbr(mat);
        obj = new THREE.Mesh(boxGeo, mat);
      } else if (stepIndex === 1) {
        const mat = prewarmLib.getMaterial('foliage', { doubleSided: true });
        attachPlaceholderPbr(mat);
        obj = new THREE.Mesh(boxGeo, mat);
      } else if (stepIndex === 2) {
        const mat = prewarmLib.getMaterial('stone', { vertexColors: true });
        attachPlaceholderPbr(mat);
        obj = new THREE.Mesh(vcBoxGeo, mat);
      } else if (stepIndex === 3) {
        const mat = prewarmLib.getMaterial('foliage', {
          vertexColors: true,
          alphaMap: getSharedLeafDabAlphaMap(),
          alphaTest: 0.42,
          doubleSided: true,
        });
        const inst = new THREE.InstancedMesh(vcBoxGeo, mat, 1);
        inst.setMatrixAt(0, new THREE.Matrix4());
        inst.instanceMatrix.needsUpdate = true;
        obj = inst;
      } else if (stepIndex === 4) {
        const mat = prewarmLib.getMaterial('glass', {
          transparent: true,
          opacity: 0.75,
        });
        obj = new THREE.Mesh(boxGeo, mat);
      } else if (stepIndex === 5) {
        const mat = prewarmLib.getMaterial('crystal');
        obj = new THREE.Mesh(boxGeo, mat);
      }

      if (obj) {
        obj.receiveShadow = true;
        obj.castShadow = true;
        stepGroup.add(obj);
        await rendererAny.compileAsync(stepGroup, host.camera, host.scene);
      }
    } catch {
      // Safe fallback for partial/mock WebGL contexts
    } finally {
      boxGeo.dispose();
      vcBoxGeo.dispose();
      stepGroup.clear();
    }

    if (!host.isDisposed() && gen === this.gen && this.index < 6) {
      this.schedule(host, 32);
    }
  }

  public dispose(): void {
    this.cancel();
    if (this.library) {
      this.library.dispose();
      this.library = null;
    }
  }
}

/**
 * Tracks deterministic async GLB/asset load readiness and coalesces loaded element IDs
 * into a single finalization batch before resolving waitUntilReady() waiters.
 */
export class AsyncAssetTracker {
  private pending = 0;
  private readonly loadedElementIds = new Set<string>();
  private readonly waiters: Array<() => void> = [];

  public get hasPending(): boolean {
    return this.pending > 0;
  }

  public get pendingCount(): number {
    return this.pending;
  }

  public markStart(): void {
    this.pending++;
  }

  public recordLoadedElement(elementId: string): void {
    this.loadedElementIds.add(elementId);
  }

  public takeDirtyElementIds(): Set<string> | null {
    if (this.loadedElementIds.size === 0) return null;
    const dirty = new Set(this.loadedElementIds);
    this.loadedElementIds.clear();
    return dirty;
  }

  public decrementPending(): boolean {
    if (this.pending > 1) {
      this.pending--;
      return true;
    }
    return false;
  }

  public markDone(): void {
    this.pending = Math.max(0, this.pending - 1);
    if (this.pending === 0 && this.waiters.length > 0) {
      const list = this.waiters.splice(0, this.waiters.length);
      for (let i = 0; i < list.length; i++) list[i]();
    }
  }

  public reset(): boolean {
    const hadPending = this.pending > 0;
    this.pending = 0;
    this.loadedElementIds.clear();
    if (this.waiters.length > 0) {
      const list = this.waiters.splice(0, this.waiters.length);
      for (let i = 0; i < list.length; i++) list[i]();
    }
    return hadPending;
  }

  public waitForPending(timeoutMs: number, isDisposed: () => boolean): Promise<void> {
    if (this.pending === 0 || isDisposed()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, Math.max(50, timeoutMs));
      this.waiters.push(done);
    });
  }
}
