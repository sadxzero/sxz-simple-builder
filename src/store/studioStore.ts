import { create, type StoreApi, type UseBoundStore } from 'zustand';
import {
  BlueprintElementSchema,
  BuildingBlueprintSchema,
  DEFAULT_DEFORM,
  DEFAULT_LIGHTING,
  ExportOptionsSchema,
  StudioStateSchema,
  createDefaultStudioState,
  type BackdropMode,
  type BlueprintElement,
  type BlueprintElementInput,
  type BuildingBlueprint,
  CaptureViewSchema,
  type CaptureView,
  type CameraPreset,
  type CustomMaterialOverride,
  type DeformConfig,
  type ElementGroup,
  type ElementOverride,
  type ExportOptions,
  type LightingConfig,
  type MaterialSlotName,
  type StudioState,
  type Vec3,
} from '../types/blueprint';
import type { ViewfinderFrameRect } from '../engine/SceneManager';
import {
  computeGroupCentroid,
  composeGroupElementTransform,
  mergeCustomMaterialOverrides,
} from '../engine/groupTransform';
import {
  bakeStudioStateIntoBlueprint,
  createBakedCopyBlueprint,
  mergeBlueprintWithStudioState,
  preserveValidOverrides,
} from '../engine/stateMerge';
import { BUNDLED_BUILDINGS, IS_PORTABLE_BUILD } from '../portable/bundledData';

export type TransformMode = 'select' | 'translate' | 'rotate' | 'scale';
export type InspectorTab = 'elements' | 'materials' | 'lighting' | 'blueprint';
export type SnapStep = 0.1 | 0.25 | 0.5 | 1;

const STORAGE_INSPECTOR_WIDTH_KEY = 'sxz_inspector_width_v1';
export const DEFAULT_INSPECTOR_WIDTH = 320;
export const MIN_INSPECTOR_WIDTH = 260;
export const MAX_INSPECTOR_WIDTH = 620;

function loadInitialInspectorWidth(): number {
  if (typeof window === 'undefined') return DEFAULT_INSPECTOR_WIDTH;
  try {
    const raw = window.localStorage.getItem(STORAGE_INSPECTOR_WIDTH_KEY);
    if (!raw) return DEFAULT_INSPECTOR_WIDTH;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_INSPECTOR_WIDTH;
    return Math.max(MIN_INSPECTOR_WIDTH, Math.min(MAX_INSPECTOR_WIDTH, Math.round(parsed)));
  } catch {
    return DEFAULT_INSPECTOR_WIDTH;
  }
}

export interface PBRPreviewMaps {
  normal: string;
  roughness: string;
  ao: string;
  height: string;
}

export interface BuildingSummary {
  slug: string;
  name: string;
  footprint: { width: number; depth: number };
  elementCount: number;
  updatedAt?: string;
}

export interface BridgeStatus {
  connected: boolean;
  wsConnected: boolean;
  connectedClients: number;
  activeSlug: string | null;
  bridgeUrl: string;
  mcpCommand: string;
  isPortableApp?: boolean;
  rootDir?: string;
  mcpLaunchCommand?: string;
  mcpConfigSnippet?: string;
}

export interface ToastNotification {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

export interface SceneController {
  resetCameraToLocked: (fit?: boolean) => void;
  fitCameraToBuilding: () => void;
  setCameraPreset: (preset: CameraPreset, fit?: boolean) => void;
  setBuildingRotationY: (degrees: number) => void;
  exportPng: (options: ExportOptions) => Promise<string>;
  capturePreview: (
    resolution?: 512 | 1024,
    view?: CaptureView,
    transparent?: boolean,
  ) => Promise<string>;
  getExportFrameRect?: (options: ExportOptions) => ViewfinderFrameRect | null;
  waitUntilReady?: (timeoutMs?: number) => Promise<void>;
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = ExportOptionsSchema.parse({
  resolution: 1024,
  includeGroundShadow: true,
  framing: 'autofit',
  marginRatio: 0.08,
  enforceLockedAngle: true,
});

export interface HistoryOptions {
  recordHistory?: boolean;
}

export interface CameraUpdateInput {
  preset?: CameraPreset;
  locked: boolean;
  target: Vec3;
  zoom: number;
  position?: Vec3;
}

export interface StudioStoreState {
  // Data
  buildings: BuildingSummary[];
  activeSlug: string | null;
  blueprint: BuildingBlueprint | null;
  studioState: StudioState | null;
  textures: string[];
  assets: string[];
  referenceUrl: string | null;

  // Selection & viewport tools
  selectedElementId: string | null;
  selectedElementIds: string[];
  selectedGroupId: string | null;
  hoveredElementId: string | null;
  transformMode: TransformMode;
  snapEnabled: boolean;
  snapStep: SnapStep;
  rotateSnapDeg: number;
  sunGizmoVisible: boolean;
  aoDebugMode: boolean;

  // UI chrome
  inspectorOpen: boolean;
  inspectorWidth: number;
  activeTab: InspectorTab;
  exportPopoverOpen: boolean;
  referencePreviewOpen: boolean;
  showViewfinder: boolean;
  exportOptions: ExportOptions;
  pbrPreviews: Record<string, PBRPreviewMaps>;

  // Bridge, portable & sync status
  portableMode: boolean;
  bridgeStatus: BridgeStatus;
  isLoading: boolean;
  isSaving: boolean;
  lastSavedAt: string | null;
  errorMessage: string | null;
  toasts: ToastNotification[];

  // Undo / Redo (max 60 steps)
  historyPast: StudioState[];
  historyFuture: StudioState[];
  canUndo: boolean;
  canRedo: boolean;

  // Imperative scene controller reference (not persisted)
  sceneController: SceneController | null;

  // Actions: loading, portable & bridge
  loadBuildingLocal: (
    blueprint: BuildingBlueprint,
    studioState?: StudioState,
    referenceUrl?: string | null,
  ) => void;
  initBridge: () => Promise<void>;
  disposeBridge: () => void;
  fetchBuildings: () => Promise<void>;
  loadBuilding: (slug: string) => Promise<boolean>;
  createNewBuilding: (opts: {
    slug: string;
    name: string;
    width: number;
    depth: number;
    cloneFromCurrent?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  saveStudioStateNow: () => Promise<void>;
  registerSceneController: (controller: SceneController | null) => void;

  // Actions: selection & tool state
  setSelectedElement: (id: string | null) => void;
  toggleSelectElement: (id: string) => void;
  setSelectedGroup: (groupId: string | null) => void;
  clearSelection: () => void;
  setHoveredElement: (id: string | null) => void;
  setTransformMode: (mode: TransformMode) => void;
  setSnapEnabled: (enabled: boolean) => void;
  setSnapStep: (step: SnapStep) => void;
  setRotateSnapDeg: (deg: number) => void;
  setSunGizmoVisible: (visible: boolean) => void;
  setAoDebugMode: (enabled: boolean) => void;
  setInspectorOpen: (open: boolean) => void;
  setInspectorWidth: (width: number) => void;
  setActiveTab: (tab: InspectorTab) => void;
  setExportPopoverOpen: (open: boolean) => void;
  setReferencePreviewOpen: (open: boolean) => void;
  toggleViewfinder: () => void;
  setShowViewfinder: (visible: boolean) => void;
  updateExportOptions: (patch: Partial<ExportOptions>) => void;
  resetExportOption: <K extends keyof ExportOptions>(key: K) => void;
  setPBRPreviews: (targetKey: string, previews: PBRPreviewMaps) => void;

  // Actions: studio state mutations (undoable)
  beginHistoryBatch: () => void;
  endHistoryBatch: () => void;
  setDetailLevel: (level: number, opts?: HistoryOptions) => void;
  setBuildingRotationY: (degrees: number, opts?: HistoryOptions) => void;
  rotateBuildingBy: (deltaDeg: number) => void;
  updateBuildingDeform: (patch: Partial<DeformConfig>, opts?: HistoryOptions) => void;
  resetBuildingDeformParam: <K extends keyof DeformConfig>(key: K) => void;
  resetBuildingDeform: () => void;
  updateElementDeform: (
    elementId: string,
    patch: Partial<DeformConfig> | null,
    opts?: HistoryOptions,
  ) => void;
  setVfxPaused: (paused: boolean) => void;
  setVfxFrame: (frame: number, opts?: { pause?: boolean }) => void;
  updateLighting: (patch: Partial<LightingConfig>, opts?: HistoryOptions) => void;
  resetLightingParam: <K extends keyof LightingConfig>(key: K) => void;
  setGridVisible: (visible: boolean) => void;
  setBackdrop: (backdrop: BackdropMode) => void;
  setCameraLocked: (locked: boolean) => void;
  setCameraPreset: (
    preset: CameraPreset,
    opts?: { fit?: boolean; recordHistory?: boolean },
  ) => void;
  updateCameraState: (camera: CameraUpdateInput) => void;

  // Actions: reference photo
  setReferenceImage: (url: string | null, opts?: HistoryOptions) => void;
  uploadReferenceImage: (file: File) => Promise<{ ok: boolean; url?: string; error?: string }>;
  clearReferenceImage: () => Promise<void>;

  // Actions: element constructor ops
  applyElementOverride: (
    elementId: string,
    patch: Partial<ElementOverride>,
    opts?: HistoryOptions,
  ) => void;
  setElementEffectiveTransform: (
    elementId: string,
    transform: { position?: Vec3; rotation?: Vec3; scale?: Vec3 },
    opts?: HistoryOptions,
  ) => void;
  resetElementTransform: (elementId: string) => void;
  resetElementTransformAxis: (
    elementId: string,
    field: 'positionDelta' | 'rotationDelta' | 'scaleMult',
    axis: 0 | 1 | 2,
  ) => void;
  resetElementOverrideField: <K extends keyof ElementOverride>(
    elementId: string,
    field: K,
  ) => void;
  toggleElementVisibility: (elementId: string) => void;
  deleteElement: (elementId: string) => void;
  duplicateElement: (elementId: string) => string | null;
  addUserElement: (input: BlueprintElementInput) => string | null;

  // Actions: named element groups (Ctrl+G) & multi-select batch ops
  createGroupFromSelection: (name?: string) => string | null;
  renameGroup: (groupId: string, name: string) => void;
  ungroup: (groupId: string) => void;
  applyGroupOverride: (
    groupId: string,
    patch: Partial<Pick<ElementGroup, 'positionDelta' | 'rotationDelta' | 'scaleMult' | 'hidden' | 'name'>>,
    opts?: HistoryOptions,
  ) => void;
  setGroupEffectiveTransform: (
    groupId: string,
    transform: { position?: Vec3; rotation?: Vec3; scale?: Vec3 },
    opts?: HistoryOptions,
  ) => void;
  resetGroupTransform: (groupId: string) => void;
  resetGroupTransformAxis: (
    groupId: string,
    field: 'positionDelta' | 'rotationDelta' | 'scaleMult',
    axis: 0 | 1 | 2,
  ) => void;
  toggleGroupVisibility: (groupId: string) => void;
  setGroupMaterialOverride: (
    groupId: string,
    override: CustomMaterialOverride | null,
    opts?: HistoryOptions,
  ) => void;
  resetGroupMaterialProperty: (
    groupId: string,
    prop: keyof CustomMaterialOverride,
  ) => void;
  deleteGroup: (groupId: string) => void;
  duplicateGroup: (groupId: string) => string | null;
  deleteSelection: () => void;
  toggleSelectionVisibility: () => void;
  duplicateSelection: () => void;

  // Actions: materials & textures
  setMaterialLabel: (
    slot: MaterialSlotName,
    label: string | null,
    opts?: HistoryOptions,
  ) => void;
  setMaterialOverride: (
    slot: MaterialSlotName,
    override: CustomMaterialOverride | null,
    opts?: HistoryOptions,
  ) => void;
  resetMaterialProperty: (
    slot: MaterialSlotName,
    prop: keyof CustomMaterialOverride,
  ) => void;
  setElementMaterialOverride: (
    elementId: string,
    override: CustomMaterialOverride | null,
    opts?: HistoryOptions,
  ) => void;
  resetElementMaterialProperty: (
    elementId: string,
    prop: keyof CustomMaterialOverride,
  ) => void;
  uploadTexture: (file: File) => Promise<{ filename: string; url: string }>;
  uploadGlbAsset: (file: File) => Promise<{ filename: string; url: string; elementId: string | null }>;

  // Actions: blueprint, non-destructive bake copy & JSON import/export
  bakeCopyToNewBuilding: (
    customName?: string,
  ) => Promise<{ ok: boolean; slug?: string; blueprint?: BuildingBlueprint; error?: string }>;
  resetManualEdits: () => void;
  applyBlueprintJson: (jsonText: string) => Promise<{ ok: boolean; error?: string }>;
  importBlueprintFile: (file: File) => Promise<{ ok: boolean; error?: string }>;
  exportBlueprintJson: () => void;
  saveExportToServer: (
    filename: string,
    dataUrl: string,
  ) => Promise<{ ok: boolean; path?: string; error?: string }>;

  // Actions: undo/redo & notifications
  undo: () => void;
  redo: () => void;
  pushToast: (kind: ToastNotification['kind'], message: string) => void;
  dismissToast: (id: string) => void;
}

const MAX_HISTORY = 60;
const AUTOSAVE_DEBOUNCE_MS = 350;

const STORAGE_BUILDINGS_KEY = 'building-studio:v1:buildings';
const STORAGE_STATES_KEY = 'building-studio:v1:states';
const STORAGE_ACTIVE_SLUG_KEY = 'building-studio:v1:activeSlug';
const STORAGE_EXPORT_OPTIONS_KEY = 'building-studio:v1:exportOptions';

function loadInitialExportOptions(): ExportOptions {
  const stored = readStorageJson<unknown>(STORAGE_EXPORT_OPTIONS_KEY, null);
  if (stored && typeof stored === 'object') {
    const parsed = ExportOptionsSchema.safeParse(stored);
    if (parsed.success) {
      return parsed.data;
    }
  }
  return { ...DEFAULT_EXPORT_OPTIONS };
}

function cloneState<T>(value: T): T {
  return structuredClone(value);
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function normalizeAngleDeg(deg: number): number {
  const mod = ((deg % 360) + 360) % 360;
  const rounded = Math.round(mod * 10) / 10;
  return rounded >= 360 || Object.is(rounded, -0) ? 0 : rounded;
}

export function countManualEdits(
  blueprint: BuildingBlueprint | null,
  studioState: StudioState | null,
): number {
  if (!blueprint || !studioState) return 0;
  let count =
    Object.keys(studioState.elementOverrides).length +
    Object.keys(studioState.materialOverrides).length +
    Object.keys(studioState.materialLabels ?? {}).length +
    Object.keys(studioState.groups ?? {}).length +
    studioState.userAddedElements.length;
  if (normalizeAngleDeg(studioState.buildingRotationY ?? 0) !== 0) {
    count += 1;
  }
  if (studioState.detailLevel !== blueprint.defaultDetailLevel) {
    count += 1;
  }
  return count;
}

function isVecEqual(a: Vec3, b: Vec3, eps = 1e-4): boolean {
  return (
    Math.abs(a[0] - b[0]) < eps &&
    Math.abs(a[1] - b[1]) < eps &&
    Math.abs(a[2] - b[2]) < eps
  );
}

function cleanOverrideObject(ov: ElementOverride): ElementOverride | null {
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(ov)) {
    if (v === undefined) continue;
    if (k === 'positionDelta' && Array.isArray(v) && isVecEqual(v as Vec3, [0, 0, 0])) continue;
    if (k === 'rotationDelta' && Array.isArray(v) && isVecEqual(v as Vec3, [0, 0, 0])) continue;
    if (k === 'scaleMult' && Array.isArray(v) && isVecEqual(v as Vec3, [1, 1, 1])) continue;
    if (k === 'deleted' && v === false) continue;
    if (k === 'hidden' && v === false) continue;
    cleaned[k] = v;
  }
  return Object.keys(cleaned).length > 0 ? (cleaned as ElementOverride) : null;
}

function cleanMaterialOverride(ov: CustomMaterialOverride | null): CustomMaterialOverride | null {
  if (!ov) return null;
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(ov)) {
    if (v !== undefined) cleaned[k] = v;
  }
  return Object.keys(cleaned).length > 0 ? (cleaned as CustomMaterialOverride) : null;
}

function cleanElementGroup(grp: ElementGroup): ElementGroup {
  const next: ElementGroup = {
    id: grp.id,
    name: grp.name,
    memberIds: [...grp.memberIds],
    pivot: [...grp.pivot] as Vec3,
  };
  if (grp.positionDelta && !isVecEqual(grp.positionDelta, [0, 0, 0])) {
    next.positionDelta = [...grp.positionDelta] as Vec3;
  }
  if (grp.rotationDelta && !isVecEqual(grp.rotationDelta, [0, 0, 0])) {
    next.rotationDelta = [...grp.rotationDelta] as Vec3;
  }
  if (grp.scaleMult && !isVecEqual(grp.scaleMult, [1, 1, 1])) {
    next.scaleMult = [...grp.scaleMult] as Vec3;
  }
  if (grp.hidden) {
    next.hidden = true;
  }
  const cleanedMat = cleanMaterialOverride(grp.customMaterial ?? null);
  if (cleanedMat) {
    next.customMaterial = cleanedMat;
  }
  return next;
}

function pruneIdsFromGroups(
  groups: Record<string, ElementGroup>,
  removedIds: Set<string>,
): Record<string, ElementGroup> {
  const nextGroups: Record<string, ElementGroup> = {};
  for (const [gid, grp] of Object.entries(groups)) {
    const kept = grp.memberIds.filter((id) => !removedIds.has(id));
    if (kept.length === 0) continue;
    nextGroups[gid] = kept.length === grp.memberIds.length ? grp : { ...grp, memberIds: kept };
  }
  return nextGroups;
}

function generateUniqueElementId(baseId: string, existingIds: Set<string>): string {
  const sanitized = baseId.replace(/[^a-zA-Z0-9_-]/g, '-');
  if (!existingIds.has(sanitized)) return sanitized;
  let counter = 2;
  while (existingIds.has(`${sanitized}-${counter}`)) {
    counter++;
  }
  return `${sanitized}-${counter}`;
}

function generateCopySlugAndName(
  source: BuildingBlueprint,
  existingSlugs: Set<string>,
  customName?: string,
): { newSlug: string; newName: string } {
  const baseSlug = source.slug.replace(/-baked-\d+$/, '').replace(/-copy(?:-\d+)?$/, '') || 'b';
  let idx = 1;
  let candidateSlug = `${baseSlug.slice(0, 56)}-baked-1`;
  while (idx <= 9999) {
    const suffix = `-baked-${idx}`;
    const maxPrefixLen = Math.max(1, 64 - suffix.length);
    const trimmedPrefix = baseSlug.slice(0, maxPrefixLen).replace(/-+$/, '') || 'b';
    const candidate = `${trimmedPrefix}${suffix}`;
    if (!existingSlugs.has(candidate)) {
      candidateSlug = candidate;
      break;
    }
    idx++;
  }

  const trimmedCustom = customName?.trim();
  const baseName =
    source.name.replace(/\s*\(копия(?:\s+#?\d+)?\)\s*$/, '').trim() || source.name;
  const newName =
    trimmedCustom && trimmedCustom.length > 0
      ? trimmedCustom.slice(0, 120)
      : `${baseName} (копия #${idx})`.slice(0, 120);

  return { newSlug: candidateSlug, newName };
}

function summaryFromBlueprint(bp: BuildingBlueprint, updatedAt?: string): BuildingSummary {
  return {
    slug: bp.slug,
    name: bp.name,
    footprint: { width: bp.footprint.width, depth: bp.footprint.depth },
    elementCount: bp.elements.length,
    updatedAt,
  };
}

function resolveEffectiveReferenceUrl(
  blueprint: BuildingBlueprint | null,
  studioState: StudioState | null,
  fallbackUrl?: string | null,
): string | null {
  if (studioState && studioState.referenceImage === null) {
    return null;
  }
  if (typeof studioState?.referenceImage === 'string' && studioState.referenceImage.length > 0) {
    return studioState.referenceImage;
  }
  if (typeof fallbackUrl === 'string' && fallbackUrl.length > 0) {
    return fallbackUrl;
  }
  if (typeof blueprint?.referenceImage === 'string' && blueprint.referenceImage.length > 0) {
    return blueprint.referenceImage;
  }
  return null;
}

function waitFrames(frames = 2, settleMs = 100): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      setTimeout(resolve, settleMs);
      return;
    }
    let remaining = frames;
    const tick = () => {
      remaining--;
      if (remaining <= 0) {
        setTimeout(resolve, settleMs);
      } else {
        window.requestAnimationFrame(tick);
      }
    };
    window.requestAnimationFrame(tick);
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
}

function getSafeStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readStorageJson<T>(key: string, fallback: T): T {
  const storage = getSafeStorage();
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStorageJson(key: string, value: unknown): boolean {
  const storage = getSafeStorage();
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function createOfflineStarterBlueprint(): BuildingBlueprint {
  return BuildingBlueprintSchema.parse({
    slug: 'starter-pavilion',
    name: 'Стартовый павильон',
    description: 'Локальный демонстрационный чертёж.',
    footprint: { width: 4, depth: 4 },
    elements: [
      {
        id: 'base-plinth',
        name: 'Каменное основание',
        type: 'masonry_base',
        category: 'structure',
        position: [0, 0, 0],
        params: { width: 4, depth: 4, height: 0.45, grassInset: true },
      },
      {
        id: 'main-hall',
        name: 'Главный корпус',
        type: 'facade_wall',
        category: 'structure',
        position: [-0.2, 0.45, 0],
        params: {
          width: 2.6,
          height: 2.1,
          depth: 2.2,
          openings: {
            front: [{ rowY: 0.65, count: 3, width: 0.34, height: 0.56, style: 'arched' }],
            right: [{ rowY: 0.65, count: 2, width: 0.34, height: 0.56, style: 'arched' }],
          },
        },
      },
      {
        id: 'main-roof',
        name: 'Черепичная крыша',
        type: 'pitched_roof',
        category: 'structure',
        position: [-0.2, 2.55, 0],
        params: { width: 2.7, depth: 2.3, height: 1.25, shingles: true, ridgeCap: true },
      },
      {
        id: 'corner-tower',
        name: 'Угловая башня',
        type: 'round_tower',
        category: 'structure',
        position: [1.15, 0.45, -0.75],
        params: { radius: 0.55, height: 2.7, spireHeight: 1.35, crenellations: true, finial: true },
      },
      {
        id: 'front-tree',
        name: 'Осеннее дерево',
        type: 'stylized_tree',
        category: 'foliage',
        minDetail: 30,
        position: [-1.45, 0.45, 1.35],
        params: { height: 1.45, canopyColor: '#e64539', seed: 3 },
      },
    ],
  });
}

export type StudioStore = UseBoundStore<StoreApi<StudioStoreState>>;

export function createStudioStore(): StudioStore {
  // Per-store runtime internals (never shared across isolated test stores)
  let bridgeEnabled = false;
  let ws: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempt = 0;
  let disposed = false;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let inFlightSaves = 0;
  let lastSavedServerUpdatedAt: string | null = null;
  let lastSentStudioJson: string | null = null;
  let toastSeq = 0;

  // Per-store local registry for portable/offline mode and unit tests
  const localBlueprints = new Map<string, BuildingBlueprint>();
  const localStates = new Map<string, StudioState>();
  const localReferences = new Map<string, string>();
  let baseReferenceFallback: string | null = null;

  const stripUpdatedAt = (st: StudioState): string => {
    const { updatedAt: _u, ...rest } = st;
    return JSON.stringify(rest);
  };

  // Slider batching state — zero deep clones during continuous drags
  let batchSnapshot: StudioState | null = null;
  let batchDirty = false;

  const store = create<StudioStoreState>()((set, get) => {
    const syncLocalBuildingsList = () => {
      const summaries: BuildingSummary[] = [];
      for (const [slug, bp] of localBlueprints.entries()) {
        summaries.push(summaryFromBlueprint(bp, localStates.get(slug)?.updatedAt));
      }
      set({ buildings: summaries });
    };

    const persistPortableBuilding = (bp: BuildingBlueprint) => {
      localBlueprints.set(bp.slug, bp);
      if (!get().portableMode) return;
      const saved = readStorageJson<Record<string, BuildingBlueprint>>(STORAGE_BUILDINGS_KEY, {});
      saved[bp.slug] = bp;
      writeStorageJson(STORAGE_BUILDINGS_KEY, saved);
    };

    const persistPortableState = (slug: string, st: StudioState) => {
      localStates.set(slug, st);
      if (!get().portableMode) return;
      const saved = readStorageJson<Record<string, StudioState>>(STORAGE_STATES_KEY, {});
      saved[slug] = st;
      const ok = writeStorageJson(STORAGE_STATES_KEY, saved);
      if (!ok) {
        get().pushToast(
          'warning',
          'Локальное хранилище браузера переполнено — часть данных не сохранена',
        );
      } else {
        set({ lastSavedAt: new Date().toISOString() });
      }
    };

    const loadBundledAndStoredBuildings = () => {
      localBlueprints.clear();
      localStates.clear();
      localReferences.clear();

      for (const entry of BUNDLED_BUILDINGS) {
        const parsed = BuildingBlueprintSchema.safeParse(entry.blueprint);
        if (!parsed.success) continue;
        localBlueprints.set(parsed.data.slug, parsed.data);
        if (entry.referenceImageDataUrl) {
          localReferences.set(parsed.data.slug, entry.referenceImageDataUrl);
        }
      }

      if (localBlueprints.size === 0) {
        const starter = createOfflineStarterBlueprint();
        localBlueprints.set(starter.slug, starter);
      }

      const storedBuildings = readStorageJson<Record<string, unknown>>(STORAGE_BUILDINGS_KEY, {});
      for (const raw of Object.values(storedBuildings)) {
        const parsed = BuildingBlueprintSchema.safeParse(raw);
        if (parsed.success) {
          localBlueprints.set(parsed.data.slug, parsed.data);
        }
      }

      const storedStates = readStorageJson<Record<string, unknown>>(STORAGE_STATES_KEY, {});
      for (const [slug, raw] of Object.entries(storedStates)) {
        const parsed = StudioStateSchema.safeParse(raw);
        if (parsed.success) {
          localStates.set(slug, parsed.data);
        }
      }

      syncLocalBuildingsList();
    };

    const pushHistorySnapshot = (snapshot: StudioState) => {
      const currentPast = get().historyPast;
      const nextPast = [...currentPast, snapshot];
      if (nextPast.length > MAX_HISTORY) {
        nextPast.splice(0, nextPast.length - MAX_HISTORY);
      }
      set({
        historyPast: nextPast,
        historyFuture: [],
        canUndo: nextPast.length > 0,
        canRedo: false,
      });
    };

    const scheduleAutoSave = () => {
      const slug = get().activeSlug;
      const st = get().studioState;
      if (!slug || !st) return;

      if (get().portableMode) {
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
          saveTimer = null;
          const activeSlug = get().activeSlug;
          const activeState = get().studioState;
          if (activeSlug && activeState) {
            persistPortableState(activeSlug, activeState);
          }
        }, 250);
        return;
      }

      if (!bridgeEnabled) return;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = null;
        void get().saveStudioStateNow();
      }, AUTOSAVE_DEBOUNCE_MS);
    };

    /**
     * Zero-lag structural-sharing studioState updater.
     * Every producer creates immutable shallow copies, so history snapshots never
     * need expensive `structuredClone` calls on any tick.
     */
    const commitStudioState = (
      producer: (current: StudioState) => StudioState | null,
      options: { recordHistory?: boolean; triggerSave?: boolean } = {},
    ) => {
      const { recordHistory = true, triggerSave = true } = options;
      const current = get().studioState;
      if (!current) return;

      const produced = producer(current);
      if (!produced) return;

      const nextState: StudioState = {
        ...produced,
        updatedAt: new Date().toISOString(),
      };

      if (recordHistory) {
        if (batchSnapshot !== null) {
          batchDirty = true;
        } else {
          pushHistorySnapshot(current);
        }
      }

      const prevRef = get().referenceUrl;
      const nextRef =
        nextState.referenceImage !== current.referenceImage
          ? resolveEffectiveReferenceUrl(get().blueprint, nextState, baseReferenceFallback)
          : prevRef;

      if (nextRef !== prevRef) {
        set({ studioState: nextState, referenceUrl: nextRef });
      } else {
        set({ studioState: nextState });
      }

      if (get().activeSlug) {
        localStates.set(get().activeSlug!, nextState);
      }

      // Defer save until endHistoryBatch when dragging sliders at 60fps
      if (triggerSave && batchSnapshot === null) {
        scheduleAutoSave();
      }
    };

    const sendWs = (payload: Record<string, unknown>) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    };

    const handleRenderRequest = async (msg: {
      requestId: string;
      kind: 'capture' | 'export';
      slug?: string;
      options?: Record<string, unknown>;
    }) => {
      try {
        // Wait for SceneManager mount & initial building bootstrap (important on fresh headless tab launch!)
        const readyDeadline = Date.now() + 12_000;
        while ((!get().sceneController || get().isLoading) && Date.now() < readyDeadline) {
          await new Promise((r) => setTimeout(r, 60));
        }

        if (msg.slug && msg.slug !== get().activeSlug) {
          const loaded = await get().loadBuilding(msg.slug);
          if (!loaded) {
            throw new Error(`Здание "${msg.slug}" не найдено`);
          }
          await waitFrames(3, 180);
        } else if (msg.slug) {
          // Refresh studioState from disk in case headless MCP updated studio-state.json between renders
          try {
            const res = await fetch(`/api/buildings/${encodeURIComponent(msg.slug)}`, {
              cache: 'no-store',
            });
            if (res.ok) {
              const data = await res.json();
              const parsedState = StudioStateSchema.safeParse(data.studioState);
              if (parsedState.success) {
                set({ studioState: parsedState.data });
              }
            }
          } catch {
            // Keep existing in-memory studioState if fetch fails
          }
          await waitFrames(2, 60);
        } else {
          await waitFrames(2, 60);
        }

        const controller = get().sceneController;
        if (!controller) {
          throw new Error('3D-вьюпорт не инициализирован');
        }

        // Ensure all asynchronous Auto-PBR textures finish loading before snapping the PNG!
        await controller.waitUntilReady?.(10_000);
        await waitFrames(2, 80);

        let dataUrl: string;
        if (msg.kind === 'capture') {
          const res = msg.options?.resolution === 512 ? 512 : 1024;
          const parsedView = CaptureViewSchema.safeParse(msg.options?.view);
          const transparent = Boolean(msg.options?.transparent);
          dataUrl = await controller.capturePreview(
            res,
            parsedView.success ? parsedView.data : undefined,
            transparent,
          );
        } else {
          const exportOpts = ExportOptionsSchema.parse(msg.options ?? {});
          dataUrl = await controller.exportPng(exportOpts);
        }

        sendWs({
          type: 'render_response',
          requestId: msg.requestId,
          ok: true,
          dataUrl,
        });
      } catch (err) {
        sendWs({
          type: 'render_response',
          requestId: msg.requestId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    };

    const connectWebSocket = () => {
      if (
        disposed ||
        get().portableMode ||
        typeof window === 'undefined' ||
        typeof WebSocket === 'undefined'
      ) {
        return;
      }
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        return;
      }

      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${wsProto}//${window.location.host}/ws`;

      try {
        const socket = new WebSocket(wsUrl);
        ws = socket;

        socket.onopen = () => {
          reconnectAttempt = 0;
          set((s) => ({
            bridgeStatus: { ...s.bridgeStatus, connected: true, wsConnected: true },
          }));
          sendWs({ type: 'hello', activeSlug: get().activeSlug ?? undefined });
        };

        socket.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data));
            if (!msg || typeof msg !== 'object') return;

            switch (msg.type) {
              case 'status': {
                set((s) => ({
                  bridgeStatus: {
                    ...s.bridgeStatus,
                    connected: true,
                    wsConnected: true,
                    connectedClients:
                      typeof msg.connectedClients === 'number'
                        ? msg.connectedClients
                        : s.bridgeStatus.connectedClients,
                    activeSlug: msg.activeSlug ?? s.bridgeStatus.activeSlug,
                  },
                }));
                break;
              }
              case 'blueprint_updated': {
                const parsedBp = BuildingBlueprintSchema.safeParse(msg.blueprint);
                const parsedStudio = StudioStateSchema.safeParse(msg.studioState);
                if (!parsedBp.success) break;
                const incomingBp = parsedBp.data;
                const incomingState = parsedStudio.success
                  ? parsedStudio.data
                  : createDefaultStudioState(incomingBp);

                const currentSlug = get().activeSlug;
                if (!currentSlug || currentSlug === msg.slug) {
                  const prevSel = get().selectedElementId;
                  const prevSelIds = get().selectedElementIds;
                  const prevGrpId = get().selectedGroupId;
                  const allIds = new Set([
                    ...incomingBp.elements.map((e) => e.id),
                    ...incomingState.userAddedElements.map((e) => e.id),
                  ]);
                  const nextRef = resolveEffectiveReferenceUrl(
                    incomingBp,
                    incomingState,
                    typeof msg.referenceUrl === 'string' ? msg.referenceUrl : baseReferenceFallback,
                  );
                  const validSelIds = prevSelIds.filter((id) => allIds.has(id));
                  const validGrpId =
                    prevGrpId && incomingState.groups?.[prevGrpId] ? prevGrpId : null;
                  set({
                    activeSlug: incomingBp.slug,
                    blueprint: incomingBp,
                    studioState: incomingState,
                    referenceUrl: nextRef,
                    selectedGroupId: validGrpId,
                    selectedElementIds: validGrpId
                      ? [...incomingState.groups[validGrpId].memberIds]
                      : validSelIds,
                    selectedElementId: validGrpId
                      ? null
                      : prevSel && allIds.has(prevSel)
                        ? prevSel
                        : (validSelIds[validSelIds.length - 1] ?? null),
                  });
                  get().pushToast('info', `Чертёж «${incomingBp.name}» обновлён`);
                }
                void get().fetchBuildings();
                break;
              }
              case 'studio_state_updated': {
                if (msg.slug !== get().activeSlug) break;
                if (batchSnapshot !== null || inFlightSaves > 0) break;
                if (
                  lastSavedServerUpdatedAt &&
                  msg.studioState?.updatedAt &&
                  msg.studioState.updatedAt === lastSavedServerUpdatedAt
                ) {
                  break;
                }
                const parsed = StudioStateSchema.safeParse(msg.studioState);
                if (parsed.success) {
                  if (lastSentStudioJson && stripUpdatedAt(parsed.data) === lastSentStudioJson) {
                    break;
                  }
                  const nextRef = resolveEffectiveReferenceUrl(
                    get().blueprint,
                    parsed.data,
                    baseReferenceFallback,
                  );
                  set({ studioState: parsed.data, referenceUrl: nextRef });
                }
                break;
              }
              case 'render_request': {
                void handleRenderRequest(msg);
                break;
              }
            }
          } catch {
            // Ignore malformed WS payloads
          }
        };

        socket.onclose = () => {
          if (ws === socket) ws = null;
          set((s) => ({
            bridgeStatus: { ...s.bridgeStatus, wsConnected: false },
          }));
          if (!disposed && !get().portableMode) {
            const delay = Math.min(5000, 1000 * Math.pow(1.6, reconnectAttempt));
            reconnectAttempt++;
            reconnectTimer = setTimeout(connectWebSocket, delay);
          }
        };

        socket.onerror = () => {
          // onclose handles reconnect
        };
      } catch {
        // Ignore WS construction failure in restricted environments
      }
    };

    const findBaseElement = (elementId: string): BlueprintElement | undefined => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return undefined;
      return (
        bp.elements.find((e) => e.id === elementId) ??
        st.userAddedElements.find((e) => e.id === elementId)
      );
    };

    const enterPortableMode = () => {
      bridgeEnabled = false;
      set((s) => ({
        portableMode: true,
        bridgeStatus: { ...s.bridgeStatus, connected: false, wsConnected: false },
        errorMessage: null,
      }));
      loadBundledAndStoredBuildings();

      const storage = getSafeStorage();
      const lastSlug = storage?.getItem(STORAGE_ACTIVE_SLUG_KEY) ?? null;
      const targetSlug =
        (lastSlug && localBlueprints.has(lastSlug) ? lastSlug : null) ??
        (localBlueprints.has('neuschwanstein') ? 'neuschwanstein' : null) ??
        localBlueprints.keys().next().value ??
        null;

      if (targetSlug) {
        const bp = localBlueprints.get(targetSlug)!;
        const st = localStates.get(targetSlug) ?? createDefaultStudioState(bp);
        const refFallback = localReferences.get(targetSlug) ?? null;
        get().loadBuildingLocal(bp, st, refFallback);
      }
    };

    return {
      buildings: [],
      activeSlug: null,
      blueprint: null,
      studioState: null,
      textures: [],
      assets: [],
      referenceUrl: null,

      selectedElementId: null,
      selectedElementIds: [],
      selectedGroupId: null,
      hoveredElementId: null,
      transformMode: 'select',
      snapEnabled: false,
      snapStep: 0.25,
      rotateSnapDeg: 15,
      sunGizmoVisible: false,
      aoDebugMode: false,

      inspectorOpen: true,
      inspectorWidth: loadInitialInspectorWidth(),
      activeTab: 'elements',
      exportPopoverOpen: false,
      referencePreviewOpen: false,
      showViewfinder: false,
      exportOptions: loadInitialExportOptions(),
      pbrPreviews: {},

      portableMode: Boolean(IS_PORTABLE_BUILD),
      bridgeStatus: {
        connected: false,
        wsConnected: false,
        connectedClients: 0,
        activeSlug: null,
        bridgeUrl: 'http://127.0.0.1:4174',
        mcpCommand: 'npm run mcp',
      },
      isLoading: false,
      isSaving: false,
      lastSavedAt: null,
      errorMessage: null,
      toasts: [],

      historyPast: [],
      historyFuture: [],
      canUndo: false,
      canRedo: false,

      sceneController: null,

      loadBuildingLocal: (blueprint, studioState, referenceUrl) => {
        const validatedBp = BuildingBlueprintSchema.parse(blueprint);
        const validatedState = studioState
          ? StudioStateSchema.parse(studioState)
          : createDefaultStudioState(validatedBp);

        localBlueprints.set(validatedBp.slug, validatedBp);
        localStates.set(validatedBp.slug, validatedState);
        if (typeof referenceUrl === 'string' && referenceUrl.length > 0) {
          localReferences.set(validatedBp.slug, referenceUrl);
        }

        baseReferenceFallback = referenceUrl ?? localReferences.get(validatedBp.slug) ?? null;
        const effectiveRef = resolveEffectiveReferenceUrl(
          validatedBp,
          validatedState,
          baseReferenceFallback,
        );

        batchSnapshot = null;
        batchDirty = false;

        const existingBuildings = get().buildings;
        const summary = summaryFromBlueprint(validatedBp, validatedState.updatedAt);
        const nextBuildings = existingBuildings.some((b) => b.slug === validatedBp.slug)
          ? existingBuildings.map((b) => (b.slug === validatedBp.slug ? summary : b))
          : [...existingBuildings, summary];

        set({
          buildings: nextBuildings,
          activeSlug: validatedBp.slug,
          blueprint: validatedBp,
          studioState: validatedState,
          referenceUrl: effectiveRef,
          referencePreviewOpen: Boolean(effectiveRef),
          selectedElementId: null,
          selectedElementIds: [],
          selectedGroupId: null,
          hoveredElementId: null,
          historyPast: [],
          historyFuture: [],
          canUndo: false,
          canRedo: false,
          errorMessage: null,
        });

        const storage = getSafeStorage();
        if (storage && get().portableMode) {
          try {
            storage.setItem(STORAGE_ACTIVE_SLUG_KEY, validatedBp.slug);
          } catch {
            // ignore storage failure
          }
        }
      },

      initBridge: async () => {
        disposed = false;
        set({ isLoading: true, errorMessage: null });

        const isFileProtocol =
          typeof window !== 'undefined' && window.location.protocol === 'file:';

        if (IS_PORTABLE_BUILD || isFileProtocol) {
          enterPortableMode();
          set({ isLoading: false });
          return;
        }

        bridgeEnabled = true;

        try {
          const [statusRes, listRes] = await Promise.all([
            fetch('/api/status'),
            fetch('/api/buildings'),
          ]);

          if (!listRes.ok && !statusRes.ok) {
            enterPortableMode();
            return;
          }

          set({ portableMode: false });

          if (statusRes.ok) {
            const statusData = await statusRes.json();
            set((s) => ({
              bridgeStatus: {
                ...s.bridgeStatus,
                connected: true,
                connectedClients: statusData.connectedClients ?? 0,
                activeSlug: statusData.activeSlug ?? null,
                bridgeUrl: statusData.bridgeUrl ?? s.bridgeStatus.bridgeUrl,
                mcpCommand: statusData.mcpCommand ?? s.bridgeStatus.mcpCommand,
                isPortableApp: Boolean(statusData.isPortableApp),
                rootDir:
                  typeof statusData.rootDir === 'string' ? statusData.rootDir : undefined,
                mcpLaunchCommand:
                  typeof statusData.mcpLaunchCommand === 'string'
                    ? statusData.mcpLaunchCommand
                    : undefined,
                mcpConfigSnippet:
                  typeof statusData.mcpConfigSnippet === 'string'
                    ? statusData.mcpConfigSnippet
                    : undefined,
              },
            }));
          }

          let buildings: BuildingSummary[] = [];
          if (listRes.ok) {
            const listData = await listRes.json();
            buildings = Array.isArray(listData.buildings) ? listData.buildings : [];
            set({ buildings });
          }

          const targetSlug =
            get().bridgeStatus.activeSlug ??
            (buildings.find((b) => b.slug === 'neuschwanstein')?.slug ?? buildings[0]?.slug ?? null);

          if (targetSlug) {
            await get().loadBuilding(targetSlug);
          } else if (!get().blueprint) {
            enterPortableMode();
            return;
          }

          connectWebSocket();
        } catch {
          enterPortableMode();
        } finally {
          set({ isLoading: false });
        }
      },

      disposeBridge: () => {
        disposed = true;
        if (saveTimer) {
          clearTimeout(saveTimer);
          saveTimer = null;
        }
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        if (ws) {
          ws.close();
          ws = null;
        }
      },

      fetchBuildings: async () => {
        if (get().portableMode || !bridgeEnabled) {
          syncLocalBuildingsList();
          return;
        }
        try {
          const res = await fetch('/api/buildings');
          if (!res.ok) return;
          const data = await res.json();
          if (Array.isArray(data.buildings)) {
            set({ buildings: data.buildings });
          }
        } catch {
          // Offline — ignore
        }
      },

      loadBuilding: async (slug) => {
        if (get().portableMode || !bridgeEnabled) {
          const bp = localBlueprints.get(slug);
          if (!bp) {
            get().pushToast('error', `Здание «${slug}» не найдено`);
            return false;
          }
          const st = localStates.get(slug) ?? createDefaultStudioState(bp);
          const refFallback = localReferences.get(slug) ?? null;
          get().loadBuildingLocal(bp, st, refFallback);
          return true;
        }

        set({ isLoading: true, errorMessage: null });
        try {
          const res = await fetch(`/api/buildings/${encodeURIComponent(slug)}`);
          if (!res.ok) {
            throw new Error(`Не удалось загрузить здание «${slug}» (HTTP ${res.status})`);
          }
          const data = await res.json();
          const bp = BuildingBlueprintSchema.parse(data.blueprint);
          const st = data.studioState
            ? StudioStateSchema.parse(data.studioState)
            : createDefaultStudioState(bp);
          const serverRef: string | null =
            typeof data.referenceUrl === 'string' && data.referenceUrl.length > 0
              ? data.referenceUrl
              : null;

          baseReferenceFallback = serverRef;
          const effectiveRef = resolveEffectiveReferenceUrl(bp, st, serverRef);

          batchSnapshot = null;
          batchDirty = false;
          set({
            activeSlug: bp.slug,
            blueprint: bp,
            studioState: st,
            textures: Array.isArray(data.textures) ? data.textures : [],
            assets: Array.isArray(data.assets) ? data.assets : [],
            referenceUrl: effectiveRef,
            referencePreviewOpen: Boolean(effectiveRef),
            selectedElementId: null,
            selectedElementIds: [],
            selectedGroupId: null,
            hoveredElementId: null,
            historyPast: [],
            historyFuture: [],
            canUndo: false,
            canRedo: false,
            isLoading: false,
          });
          sendWs({ type: 'active_building', slug: bp.slug });
          return true;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          set({ isLoading: false, errorMessage: message });
          get().pushToast('error', message);
          return false;
        }
      },

      createNewBuilding: async ({ slug, name, width, depth, cloneFromCurrent }) => {
        try {
          const currentBp = get().blueprint;
          const currentSt = get().studioState;

          let nextBp: BuildingBlueprint;
          if (cloneFromCurrent && currentBp) {
            nextBp = currentSt
              ? createBakedCopyBlueprint(currentBp, currentSt, slug, name)
              : BuildingBlueprintSchema.parse({
                  ...cloneState(currentBp),
                  slug,
                  name,
                });
          } else {
            nextBp = BuildingBlueprintSchema.parse({
              slug,
              name,
              footprint: { width, depth },
              elements: [
                {
                  id: 'base-1',
                  name: 'Каменный фундамент',
                  type: 'masonry_base',
                  category: 'structure',
                  position: [0, 0, 0],
                  params: { width, depth, height: 0.45, grassInset: true },
                },
                {
                  id: 'wall-1',
                  name: 'Основной корпус',
                  type: 'facade_wall',
                  category: 'structure',
                  position: [0, 0.45, 0],
                  params: {
                    width: Math.max(1.4, width - 1.2),
                    height: 2.0,
                    depth: Math.max(1.2, depth - 1.2),
                    openings: {
                      front: [{ rowY: 0.65, count: 2, width: 0.36, height: 0.54, style: 'arched' }],
                    },
                  },
                },
              ],
            });
          }

          if (!get().portableMode && bridgeEnabled && get().bridgeStatus.connected) {
            const res = await fetch(`/api/buildings/${encodeURIComponent(nextBp.slug)}/blueprint`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ blueprint: nextBp, resetUserOverrides: true }),
            });
            if (!res.ok) {
              const errBody = await res.json().catch(() => ({}));
              throw new Error(errBody.error || `HTTP ${res.status}`);
            }
            const data = await res.json();
            get().loadBuildingLocal(
              BuildingBlueprintSchema.parse(data.blueprint),
              StudioStateSchema.parse(data.studioState),
              null,
            );
            sendWs({ type: 'active_building', slug: nextBp.slug });
            await get().fetchBuildings();
          } else {
            const freshState = createDefaultStudioState(nextBp);
            persistPortableBuilding(nextBp);
            persistPortableState(nextBp.slug, freshState);
            syncLocalBuildingsList();
            get().loadBuildingLocal(nextBp, freshState, null);
          }

          get().pushToast('success', `Здание «${name}» создано`);
          return { ok: true };
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          get().pushToast('error', `Ошибка создания: ${error}`);
          return { ok: false, error };
        }
      },

      saveStudioStateNow: async () => {
        const slug = get().activeSlug;
        const st = get().studioState;
        if (!slug || !st) return;

        if (get().portableMode) {
          persistPortableState(slug, st);
          return;
        }

        if (!bridgeEnabled) return;

        const payload: StudioState = {
          ...st,
          updatedAt: st.updatedAt ?? new Date().toISOString(),
        };
        lastSentStudioJson = stripUpdatedAt(payload);
        inFlightSaves++;
        set({ isSaving: true });
        try {
          const res = await fetch(`/api/buildings/${encodeURIComponent(slug)}/studio-state`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          if (res.ok) {
            const body = await res.json().catch(() => null);
            if (body?.studioState?.updatedAt) {
              lastSavedServerUpdatedAt = body.studioState.updatedAt;
            }
            set({ lastSavedAt: new Date().toISOString() });
          }
        } catch {
          // Bridge might be temporarily unreachable
        } finally {
          inFlightSaves = Math.max(0, inFlightSaves - 1);
          if (inFlightSaves === 0) {
            set({ isSaving: false });
          }
        }
      },

      registerSceneController: (controller) => {
        set({ sceneController: controller });
      },

      setSelectedElement: (id) =>
        set({
          selectedElementId: id,
          selectedElementIds: id ? [id] : [],
          selectedGroupId: null,
        }),
      toggleSelectElement: (id) => {
        const state = get();
        let baseIds = state.selectedElementIds;
        if (state.selectedGroupId && state.studioState?.groups[state.selectedGroupId]) {
          baseIds = state.studioState.groups[state.selectedGroupId].memberIds;
        }
        const exists = baseIds.includes(id);
        const nextIds = exists
          ? baseIds.filter((item) => item !== id)
          : [...baseIds, id];
        set({
          selectedGroupId: null,
          selectedElementIds: nextIds,
          selectedElementId: nextIds.length > 0 ? nextIds[nextIds.length - 1] : null,
        });
      },
      setSelectedGroup: (groupId) => {
        if (!groupId) {
          set({ selectedGroupId: null, selectedElementIds: [], selectedElementId: null });
          return;
        }
        const grp = get().studioState?.groups[groupId];
        if (!grp) return;
        set({
          selectedGroupId: groupId,
          selectedElementIds: [...grp.memberIds],
          selectedElementId: null,
        });
      },
      clearSelection: () =>
        set({ selectedElementId: null, selectedElementIds: [], selectedGroupId: null }),
      setHoveredElement: (id) => set({ hoveredElementId: id }),
      setTransformMode: (mode) => set({ transformMode: mode }),
      setSnapEnabled: (enabled) => set({ snapEnabled: enabled }),
      setSnapStep: (step) => set({ snapStep: step }),
      setRotateSnapDeg: (deg) => set({ rotateSnapDeg: Math.max(0.5, Math.min(90, deg)) }),
      setSunGizmoVisible: (visible) => set({ sunGizmoVisible: visible }),
      setAoDebugMode: (enabled) => set({ aoDebugMode: enabled }),
      setInspectorOpen: (open) => set({ inspectorOpen: open }),
      setInspectorWidth: (width) => {
        const clamped = Math.max(
          MIN_INSPECTOR_WIDTH,
          Math.min(MAX_INSPECTOR_WIDTH, Math.round(width)),
        );
        if (get().inspectorWidth === clamped) return;
        set({ inspectorWidth: clamped });
        if (typeof window !== 'undefined') {
          try {
            window.localStorage.setItem(STORAGE_INSPECTOR_WIDTH_KEY, String(clamped));
          } catch {
            // ignore storage errors
          }
        }
      },
      setActiveTab: (tab) => set({ activeTab: tab, inspectorOpen: true }),
      setExportPopoverOpen: (open) => set({ exportPopoverOpen: open }),
      setReferencePreviewOpen: (open) => set({ referencePreviewOpen: open }),
      toggleViewfinder: () => set((s) => ({ showViewfinder: !s.showViewfinder })),
      setShowViewfinder: (visible) => set({ showViewfinder: visible }),
      updateExportOptions: (patch) => {
        const next = ExportOptionsSchema.parse({
          ...get().exportOptions,
          ...patch,
        });
        set({ exportOptions: next });
        writeStorageJson(STORAGE_EXPORT_OPTIONS_KEY, next);
      },
      resetExportOption: (key) => {
        const next = ExportOptionsSchema.parse({
          ...get().exportOptions,
          [key]: DEFAULT_EXPORT_OPTIONS[key],
        });
        set({ exportOptions: next });
        writeStorageJson(STORAGE_EXPORT_OPTIONS_KEY, next);
      },

      setPBRPreviews: (targetKey, previews) =>
        set((s) => ({
          pbrPreviews: { ...s.pbrPreviews, [targetKey]: previews },
        })),

      beginHistoryBatch: () => {
        const current = get().studioState;
        if (!current || batchSnapshot !== null) return;
        batchSnapshot = current;
        batchDirty = false;
      },

      endHistoryBatch: () => {
        const hadDirty = batchDirty;
        if (batchSnapshot !== null && batchDirty) {
          pushHistorySnapshot(batchSnapshot);
        }
        batchSnapshot = null;
        batchDirty = false;
        if (hadDirty) {
          scheduleAutoSave();
        }
      },

      setDetailLevel: (level, opts) => {
        const clamped = Math.max(0, Math.min(100, Math.round(level)));
        if (get().studioState?.detailLevel === clamped) return;
        commitStudioState(
          (current) => ({ ...current, detailLevel: clamped }),
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      setBuildingRotationY: (degrees, opts) => {
        const normalized = normalizeAngleDeg(degrees);
        if (normalizeAngleDeg(get().studioState?.buildingRotationY ?? 0) === normalized) return;
        commitStudioState(
          (current) => ({ ...current, buildingRotationY: normalized }),
          { recordHistory: opts?.recordHistory ?? true },
        );
        get().sceneController?.setBuildingRotationY?.(normalized);
      },

      rotateBuildingBy: (deltaDeg) => {
        const currentRot = get().studioState?.buildingRotationY ?? 0;
        get().setBuildingRotationY(currentRot + deltaDeg);
      },

      updateBuildingDeform: (patch, opts) => {
        commitStudioState(
          (current) => ({
            ...current,
            buildingDeform: { ...(current.buildingDeform ?? {}), ...patch },
          }),
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      resetBuildingDeformParam: (key) => {
        const st = get().studioState;
        if (!st) return;
        const bp = get().blueprint;
        const baseline: DeformConfig = {
          ...DEFAULT_DEFORM,
          ...(bp?.defaultDeform ?? {}),
        };
        const next = { ...(st.buildingDeform ?? {}) };
        if (next[key] === undefined && baseline[key] === DEFAULT_DEFORM[key]) return;
        next[key] = baseline[key];
        commitStudioState((current) => ({
          ...current,
          buildingDeform: next,
        }));
      },

      resetBuildingDeform: () => {
        const st = get().studioState;
        if (!st || !st.buildingDeform) return;
        commitStudioState((current) => ({
          ...current,
          buildingDeform: undefined,
        }));
      },

      updateElementDeform: (elementId, patch, opts) => {
        if (patch === null) {
          get().applyElementOverride(elementId, { deform: undefined }, opts);
          return;
        }
        const existing = get().studioState?.elementOverrides[elementId]?.deform ?? {};
        const next: Partial<DeformConfig> = { ...existing, ...patch };
        get().applyElementOverride(elementId, { deform: next }, opts);
      },

      setVfxPaused: (paused) => {
        if (get().studioState?.vfxPaused === paused) return;
        commitStudioState(
          (current) => ({ ...current, vfxPaused: paused }),
          { recordHistory: false },
        );
      },

      setVfxFrame: (frame, opts) => {
        const clamped = Math.max(0, Math.min(47, Math.round(frame)));
        const pause = opts?.pause ?? true;
        const cur = get().studioState;
        if (cur && cur.vfxFrame === clamped && cur.vfxPaused === pause) return;
        commitStudioState(
          (current) => ({
            ...current,
            vfxFrame: clamped,
            vfxPaused: pause,
          }),
          { recordHistory: false },
        );
      },

      updateLighting: (patch, opts) => {
        commitStudioState(
          (current) => ({
            ...current,
            lighting: { ...current.lighting, ...patch },
          }),
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      resetLightingParam: (key) => {
        const st = get().studioState;
        if (!st) return;
        const bp = get().blueprint;
        const baseline: LightingConfig = {
          ...DEFAULT_LIGHTING,
          ...(bp?.defaultLighting ?? {}),
        };
        const targetVal = baseline[key];
        if (st.lighting[key] === targetVal) return;
        get().updateLighting({ [key]: targetVal } as Partial<LightingConfig>);
      },

      setGridVisible: (visible) => {
        if (get().studioState?.showGrid === visible) return;
        commitStudioState(
          (current) => ({ ...current, showGrid: visible }),
          { recordHistory: false },
        );
      },

      setBackdrop: (backdrop) => {
        if (get().studioState?.backdrop === backdrop) return;
        commitStudioState(
          (current) => ({ ...current, backdrop }),
          { recordHistory: false },
        );
      },

      setCameraLocked: (locked) => {
        if (get().studioState?.camera.locked === locked) return;
        commitStudioState(
          (current) => ({
            ...current,
            camera: { ...current.camera, locked },
          }),
          { recordHistory: false },
        );
      },

      setCameraPreset: (preset, opts) => {
        const currentCam = get().studioState?.camera;
        if (currentCam && currentCam.preset === preset && currentCam.locked && !opts?.fit) {
          return;
        }
        commitStudioState(
          (current) => ({
            ...current,
            camera: {
              ...current.camera,
              preset,
              locked: true,
            },
          }),
          { recordHistory: opts?.recordHistory ?? true },
        );
        get().sceneController?.setCameraPreset?.(preset, opts?.fit ?? false);
      },

      updateCameraState: (camera) => {
        const currentCam = get().studioState?.camera;
        const nextPreset: CameraPreset = camera.preset ?? currentCam?.preset ?? 'trimetric_25_50';
        const nextTarget: Vec3 = [
          round4(camera.target[0]),
          round4(camera.target[1]),
          round4(camera.target[2]),
        ];
        const nextZoom = round4(camera.zoom);
        const nextPos: Vec3 | undefined = camera.position
          ? [round4(camera.position[0]), round4(camera.position[1]), round4(camera.position[2])]
          : undefined;

        if (
          currentCam &&
          currentCam.preset === nextPreset &&
          currentCam.locked === camera.locked &&
          Math.abs(currentCam.zoom - nextZoom) < 1e-3 &&
          isVecEqual(currentCam.target, nextTarget, 1e-3) &&
          ((!currentCam.position && !nextPos) ||
            (currentCam.position && nextPos && isVecEqual(currentCam.position, nextPos, 1e-3)))
        ) {
          return;
        }

        commitStudioState(
          (current) => ({
            ...current,
            camera: {
              preset: nextPreset,
              locked: camera.locked,
              target: nextTarget,
              zoom: nextZoom,
              position: nextPos,
            },
          }),
          { recordHistory: false, triggerSave: true },
        );
      },

      setReferenceImage: (url, opts) => {
        commitStudioState(
          (current) => ({
            ...current,
            referenceImage: url,
          }),
          { recordHistory: opts?.recordHistory ?? true },
        );
        if (url) {
          set({ referencePreviewOpen: true });
        }
      },

      uploadReferenceImage: async (file) => {
        if (!/\.(png|jpe?g|webp)$/i.test(file.name) && !file.type.startsWith('image/')) {
          const error = 'Поддерживаются изображения PNG, JPEG и WEBP';
          get().pushToast('warning', error);
          return { ok: false, error };
        }

        const slug = get().activeSlug;
        if (!get().portableMode && bridgeEnabled && slug && get().bridgeStatus.connected) {
          try {
            const formData = new FormData();
            formData.append('file', file);
            const res = await fetch(`/api/buildings/${encodeURIComponent(slug)}/reference`, {
              method: 'POST',
              body: formData,
            });
            if (res.ok) {
              const data = await res.json();
              const url = String(data.url);
              baseReferenceFallback = url;
              get().setReferenceImage(url);
              get().pushToast('success', 'Референс загружен');
              return { ok: true, url };
            }
          } catch {
            // Fall through to local Data URL fallback
          }
        }

        try {
          const dataUrl = await readFileAsDataUrl(file);
          if (slug) {
            localReferences.set(slug, dataUrl);
          }
          baseReferenceFallback = dataUrl;
          get().setReferenceImage(dataUrl);
          get().pushToast('success', 'Референс загружен локально');
          return { ok: true, url: dataUrl };
        } catch (err) {
          const error = err instanceof Error ? err.message : 'Не удалось загрузить референс';
          get().pushToast('error', error);
          return { ok: false, error };
        }
      },

      clearReferenceImage: async () => {
        const slug = get().activeSlug;
        if (!get().portableMode && bridgeEnabled && slug && get().bridgeStatus.connected) {
          try {
            await fetch(`/api/buildings/${encodeURIComponent(slug)}/reference`, {
              method: 'DELETE',
            });
          } catch {
            // Ignore network error, still clear local state
          }
        }
        if (slug) {
          localReferences.delete(slug);
        }
        baseReferenceFallback = null;
        get().setReferenceImage(null);
        get().pushToast('info', 'Референс удалён');
      },

      applyElementOverride: (elementId, patch, opts) => {
        commitStudioState(
          (current) => {
            const existing = current.elementOverrides[elementId] ?? {};
            const merged: ElementOverride = { ...existing, ...patch };
            const cleaned = cleanOverrideObject(merged);
            const nextOverrides = { ...current.elementOverrides };
            if (cleaned) {
              nextOverrides[elementId] = cleaned;
            } else {
              delete nextOverrides[elementId];
            }
            return { ...current, elementOverrides: nextOverrides };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      setElementEffectiveTransform: (elementId, transform, opts) => {
        const base = findBaseElement(elementId);
        if (!base) return;
        const patch: Partial<ElementOverride> = {};

        if (transform.position) {
          patch.positionDelta = [
            round4(transform.position[0] - base.position[0]),
            round4(transform.position[1] - base.position[1]),
            round4(transform.position[2] - base.position[2]),
          ];
        }
        if (transform.rotation) {
          patch.rotationDelta = [
            round4(transform.rotation[0] - base.rotation[0]),
            round4(transform.rotation[1] - base.rotation[1]),
            round4(transform.rotation[2] - base.rotation[2]),
          ];
        }
        if (transform.scale) {
          const sx = Math.abs(base.scale[0]) > 1e-6 ? base.scale[0] : 1;
          const sy = Math.abs(base.scale[1]) > 1e-6 ? base.scale[1] : 1;
          const sz = Math.abs(base.scale[2]) > 1e-6 ? base.scale[2] : 1;
          patch.scaleMult = [
            round4(Math.max(0.05, transform.scale[0] / sx)),
            round4(Math.max(0.05, transform.scale[1] / sy)),
            round4(Math.max(0.05, transform.scale[2] / sz)),
          ];
        }

        get().applyElementOverride(elementId, patch, opts);
      },

      resetElementTransform: (elementId) => {
        get().applyElementOverride(elementId, {
          positionDelta: undefined,
          rotationDelta: undefined,
          scaleMult: undefined,
        });
      },

      resetElementTransformAxis: (elementId, field, axis) => {
        const st = get().studioState;
        if (!st) return;
        const existing = st.elementOverrides[elementId];
        const defaultAxisVal = field === 'scaleMult' ? 1 : 0;
        const currentVec: Vec3 = existing?.[field]
          ? [existing[field]![0], existing[field]![1], existing[field]![2]]
          : field === 'scaleMult'
            ? [1, 1, 1]
            : [0, 0, 0];
        if (Math.abs(currentVec[axis] - defaultAxisVal) < 1e-4) return;
        currentVec[axis] = defaultAxisVal;
        get().applyElementOverride(elementId, { [field]: currentVec });
      },

      resetElementOverrideField: (elementId, field) => {
        const st = get().studioState;
        if (!st) return;
        const existing = st.elementOverrides[elementId];
        if (!existing || existing[field] === undefined) return;
        get().applyElementOverride(elementId, { [field]: undefined });
      },

      toggleElementVisibility: (elementId) => {
        const currentHidden = Boolean(get().studioState?.elementOverrides[elementId]?.hidden);
        get().applyElementOverride(elementId, { hidden: !currentHidden });
      },

      deleteElement: (elementId) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return;

        const isBlueprintElement = bp.elements.some((e) => e.id === elementId);
        commitStudioState((current) => {
          const nextOverrides = { ...current.elementOverrides };
          const nextGroups = pruneIdsFromGroups(current.groups ?? {}, new Set([elementId]));
          if (isBlueprintElement) {
            nextOverrides[elementId] = { ...(nextOverrides[elementId] ?? {}), deleted: true };
            return { ...current, elementOverrides: nextOverrides, groups: nextGroups };
          }
          delete nextOverrides[elementId];
          return {
            ...current,
            elementOverrides: nextOverrides,
            groups: nextGroups,
            userAddedElements: current.userAddedElements.filter((e) => e.id !== elementId),
          };
        });

        const state = get();
        const nextSelIds = state.selectedElementIds.filter((id) => id !== elementId);
        const nextGrpId =
          state.selectedGroupId && state.studioState?.groups[state.selectedGroupId]
            ? state.selectedGroupId
            : null;
        set({
          selectedGroupId: nextGrpId,
          selectedElementIds: nextGrpId
            ? [...state.studioState!.groups[nextGrpId].memberIds]
            : nextSelIds,
          selectedElementId: nextGrpId
            ? null
            : nextSelIds.length > 0
              ? nextSelIds[nextSelIds.length - 1]
              : null,
        });
      },

      duplicateElement: (elementId) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return null;

        const merged = mergeBlueprintWithStudioState(bp, st);
        const source = merged.elements.find((e) => e.id === elementId && !e.isDeleted);
        if (!source) return null;

        const existingIds = new Set<string>([
          ...bp.elements.map((e) => e.id),
          ...st.userAddedElements.map((e) => e.id),
        ]);
        const newId = generateUniqueElementId(`${source.id}-copy`, existingIds);

        const {
          effectivePosition,
          effectiveRotation,
          effectiveScale,
          isDeleted: _d,
          isHidden: _h,
          isUserAdded: _u,
          userGroupId,
          customMaterial,
          effectiveDeform,
          ...rawEl
        } = source;

        const parentGrp = userGroupId ? st.groups[userGroupId] : undefined;
        const worldTRS = parentGrp
          ? composeGroupElementTransform(
              {
                position: effectivePosition,
                rotation: effectiveRotation,
                scale: effectiveScale,
              },
              parentGrp,
            )
          : {
              position: effectivePosition,
              rotation: effectiveRotation,
              scale: effectiveScale,
            };

        const cloned = BlueprintElementSchema.parse({
          ...cloneState(rawEl),
          id: newId,
          name: `${source.name} (копия)`,
          position: [
            round4(worldTRS.position[0] + 0.5),
            round4(worldTRS.position[1]),
            round4(worldTRS.position[2]),
          ],
          rotation: [...worldTRS.rotation],
          scale: [...worldTRS.scale],
          ...(effectiveDeform ? { deform: { ...effectiveDeform } } : {}),
        });

        commitStudioState((current) => {
          const nextOverrides = customMaterial
            ? {
                ...current.elementOverrides,
                [newId]: { customMaterial: cloneState(customMaterial) },
              }
            : current.elementOverrides;
          return {
            ...current,
            userAddedElements: [...current.userAddedElements, cloned],
            elementOverrides: nextOverrides,
          };
        });

        set({ selectedElementId: newId, selectedElementIds: [newId], selectedGroupId: null });
        return newId;
      },

      addUserElement: (input) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return null;

        const existingIds = new Set<string>([
          ...bp.elements.map((e) => e.id),
          ...st.userAddedElements.map((e) => e.id),
        ]);
        const uniqueId = generateUniqueElementId(input.id || input.type, existingIds);
        const parsed = BlueprintElementSchema.parse({
          ...input,
          id: uniqueId,
        });

        commitStudioState((current) => ({
          ...current,
          userAddedElements: [...current.userAddedElements, parsed],
        }));

        set({
          selectedElementId: parsed.id,
          selectedElementIds: [parsed.id],
          selectedGroupId: null,
        });
        return parsed.id;
      },

      createGroupFromSelection: (customName) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return null;
        if (get().selectedGroupId) return null;

        const merged = mergeBlueprintWithStudioState(bp, st);
        const liveById = new Map(
          merged.elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]),
        );
        const memberIds = Array.from(new Set(get().selectedElementIds)).filter((id) =>
          liveById.has(id),
        );
        if (memberIds.length < 2) {
          get().pushToast('info', 'Выберите минимум 2 элемента (Shift+Клик), чтобы создать группу');
          return null;
        }

        const existingGroups = st.groups ?? {};
        let idx = 1;
        while (existingGroups[`group-${idx}`]) idx++;
        const groupId = `group-${idx}`;

        const usedNames = new Set(Object.values(existingGroups).map((g) => g.name));
        let nameIdx = Object.keys(existingGroups).length + 1;
        let groupName = customName?.trim() || `Группа ${nameIdx}`;
        if (!customName?.trim()) {
          while (usedNames.has(groupName)) {
            nameIdx++;
            groupName = `Группа ${nameIdx}`;
          }
        }

        const positions: Vec3[] = memberIds.map((id) => {
          const el = liveById.get(id)!;
          const prevGrp = el.userGroupId ? existingGroups[el.userGroupId] : undefined;
          if (!prevGrp) return el.effectivePosition;
          return composeGroupElementTransform(
            {
              position: el.effectivePosition,
              rotation: el.effectiveRotation,
              scale: el.effectiveScale,
            },
            prevGrp,
          ).position;
        });
        const pivot = computeGroupCentroid(positions);

        const newGroup: ElementGroup = {
          id: groupId,
          name: groupName,
          memberIds,
          pivot,
        };

        commitStudioState((current) => {
          const memberSet = new Set(memberIds);
          const nextOverrides = { ...current.elementOverrides };
          // Bake transform/material of any member moving out of an older transformed group
          for (const mid of memberIds) {
            const el = liveById.get(mid)!;
            const oldGrp = el.userGroupId ? current.groups[el.userGroupId] : undefined;
            if (!oldGrp) continue;
            const base = findBaseElement(mid);
            if (!base) continue;
            const composed = composeGroupElementTransform(
              {
                position: el.effectivePosition,
                rotation: el.effectiveRotation,
                scale: el.effectiveScale,
              },
              oldGrp,
            );
            const sx = Math.abs(base.scale[0]) > 1e-6 ? base.scale[0] : 1;
            const sy = Math.abs(base.scale[1]) > 1e-6 ? base.scale[1] : 1;
            const sz = Math.abs(base.scale[2]) > 1e-6 ? base.scale[2] : 1;
            const prevOv = nextOverrides[mid] ?? {};
            const cleaned = cleanOverrideObject({
              ...prevOv,
              positionDelta: [
                round4(composed.position[0] - base.position[0]),
                round4(composed.position[1] - base.position[1]),
                round4(composed.position[2] - base.position[2]),
              ],
              rotationDelta: [
                round4(composed.rotation[0] - base.rotation[0]),
                round4(composed.rotation[1] - base.rotation[1]),
                round4(composed.rotation[2] - base.rotation[2]),
              ],
              scaleMult: [
                round4(Math.max(0.05, composed.scale[0] / sx)),
                round4(Math.max(0.05, composed.scale[1] / sy)),
                round4(Math.max(0.05, composed.scale[2] / sz)),
              ],
              customMaterial: mergeCustomMaterialOverrides(
                oldGrp.customMaterial,
                prevOv.customMaterial,
              ),
              ...(oldGrp.hidden ? { hidden: true } : {}),
            });
            if (cleaned) nextOverrides[mid] = cleaned;
            else delete nextOverrides[mid];
          }

          const prunedGroups = pruneIdsFromGroups(current.groups ?? {}, memberSet);
          return {
            ...current,
            elementOverrides: nextOverrides,
            groups: {
              ...prunedGroups,
              [groupId]: newGroup,
            },
          };
        });

        set({
          selectedGroupId: groupId,
          selectedElementIds: [...memberIds],
          selectedElementId: null,
        });
        get().pushToast('success', `Создана группа «${groupName}» (${memberIds.length} эл.)`);
        return groupId;
      },

      renameGroup: (groupId, name) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        const grp = get().studioState?.groups[groupId];
        if (!grp || grp.name === trimmed) return;
        commitStudioState((current) => {
          const target = current.groups[groupId];
          if (!target) return current;
          return {
            ...current,
            groups: {
              ...current.groups,
              [groupId]: { ...target, name: trimmed },
            },
          };
        });
      },

      ungroup: (groupId) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return;
        const grp = st.groups[groupId];
        if (!grp) return;

        const merged = mergeBlueprintWithStudioState(bp, st);
        const byId = new Map(merged.elements.map((e) => [e.id, e]));
        const survivingMembers = grp.memberIds.filter((id) => {
          const el = byId.get(id);
          return el && !el.isDeleted;
        });

        commitStudioState((current) => {
          const target = current.groups[groupId];
          if (!target) return current;
          const nextOverrides = { ...current.elementOverrides };

          for (const mid of survivingMembers) {
            const el = byId.get(mid);
            const base = findBaseElement(mid);
            if (!el || !base) continue;

            const composed = composeGroupElementTransform(
              {
                position: el.effectivePosition,
                rotation: el.effectiveRotation,
                scale: el.effectiveScale,
              },
              target,
            );
            const sx = Math.abs(base.scale[0]) > 1e-6 ? base.scale[0] : 1;
            const sy = Math.abs(base.scale[1]) > 1e-6 ? base.scale[1] : 1;
            const sz = Math.abs(base.scale[2]) > 1e-6 ? base.scale[2] : 1;
            const prevOv = nextOverrides[mid] ?? {};

            const mergedMat = mergeCustomMaterialOverrides(
              target.customMaterial,
              prevOv.customMaterial,
            );

            const cleaned = cleanOverrideObject({
              ...prevOv,
              positionDelta: [
                round4(composed.position[0] - base.position[0]),
                round4(composed.position[1] - base.position[1]),
                round4(composed.position[2] - base.position[2]),
              ],
              rotationDelta: [
                round4(composed.rotation[0] - base.rotation[0]),
                round4(composed.rotation[1] - base.rotation[1]),
                round4(composed.rotation[2] - base.rotation[2]),
              ],
              scaleMult: [
                round4(Math.max(0.05, composed.scale[0] / sx)),
                round4(Math.max(0.05, composed.scale[1] / sy)),
                round4(Math.max(0.05, composed.scale[2] / sz)),
              ],
              customMaterial: mergedMat,
              ...(target.hidden ? { hidden: true } : {}),
            });
            if (cleaned) nextOverrides[mid] = cleaned;
            else delete nextOverrides[mid];
          }

          const nextGroups = { ...current.groups };
          delete nextGroups[groupId];
          return {
            ...current,
            elementOverrides: nextOverrides,
            groups: nextGroups,
          };
        });

        set({
          selectedGroupId: null,
          selectedElementIds: survivingMembers,
          selectedElementId:
            survivingMembers.length > 0
              ? survivingMembers[survivingMembers.length - 1]
              : null,
        });
        get().pushToast('info', `Группа «${grp.name}» разгруппирована`);
      },

      applyGroupOverride: (groupId, patch, opts) => {
        commitStudioState(
          (current) => {
            const target = current.groups[groupId];
            if (!target) return current;
            const updated = cleanElementGroup({ ...target, ...patch });
            return {
              ...current,
              groups: {
                ...current.groups,
                [groupId]: updated,
              },
            };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      setGroupEffectiveTransform: (groupId, transform, opts) => {
        const grp = get().studioState?.groups[groupId];
        if (!grp) return;
        const patch: Partial<ElementGroup> = {};
        if (transform.position) {
          patch.positionDelta = [
            round4(transform.position[0] - grp.pivot[0]),
            round4(transform.position[1] - grp.pivot[1]),
            round4(transform.position[2] - grp.pivot[2]),
          ];
        }
        if (transform.rotation) {
          patch.rotationDelta = [
            round4(transform.rotation[0]),
            round4(transform.rotation[1]),
            round4(transform.rotation[2]),
          ];
        }
        if (transform.scale) {
          patch.scaleMult = [
            round4(Math.max(0.05, transform.scale[0])),
            round4(Math.max(0.05, transform.scale[1])),
            round4(Math.max(0.05, transform.scale[2])),
          ];
        }
        get().applyGroupOverride(groupId, patch, opts);
      },

      resetGroupTransform: (groupId) => {
        get().applyGroupOverride(groupId, {
          positionDelta: undefined,
          rotationDelta: undefined,
          scaleMult: undefined,
        });
      },

      resetGroupTransformAxis: (groupId, field, axis) => {
        const grp = get().studioState?.groups[groupId];
        if (!grp) return;
        const defaultAxisVal = field === 'scaleMult' ? 1 : 0;
        const currentVec: Vec3 = grp[field]
          ? [grp[field]![0], grp[field]![1], grp[field]![2]]
          : field === 'scaleMult'
            ? [1, 1, 1]
            : [0, 0, 0];
        if (Math.abs(currentVec[axis] - defaultAxisVal) < 1e-4) return;
        currentVec[axis] = defaultAxisVal;
        get().applyGroupOverride(groupId, { [field]: currentVec });
      },

      toggleGroupVisibility: (groupId) => {
        const currentHidden = Boolean(get().studioState?.groups[groupId]?.hidden);
        get().applyGroupOverride(groupId, { hidden: !currentHidden });
      },

      setGroupMaterialOverride: (groupId, override, opts) => {
        commitStudioState(
          (current) => {
            const target = current.groups[groupId];
            if (!target) return current;
            const cleaned = cleanMaterialOverride(override);
            const updated = cleanElementGroup({
              ...target,
              customMaterial: cleaned ?? undefined,
            });
            return {
              ...current,
              groups: {
                ...current.groups,
                [groupId]: updated,
              },
            };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      resetGroupMaterialProperty: (groupId, prop) => {
        const existing = get().studioState?.groups[groupId]?.customMaterial;
        if (!existing || existing[prop] === undefined) return;
        get().setGroupMaterialOverride(groupId, { ...existing, [prop]: undefined });
      },

      deleteGroup: (groupId) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return;
        const grp = st.groups[groupId];
        if (!grp) return;

        const bpIds = new Set(bp.elements.map((e) => e.id));
        const memberSet = new Set(grp.memberIds);

        commitStudioState((current) => {
          const nextOverrides = { ...current.elementOverrides };
          for (const mid of memberSet) {
            if (bpIds.has(mid)) {
              nextOverrides[mid] = { ...(nextOverrides[mid] ?? {}), deleted: true };
            } else {
              delete nextOverrides[mid];
            }
          }
          const nextGroups = pruneIdsFromGroups(current.groups ?? {}, memberSet);
          delete nextGroups[groupId];
          return {
            ...current,
            elementOverrides: nextOverrides,
            groups: nextGroups,
            userAddedElements: current.userAddedElements.filter((e) => !memberSet.has(e.id)),
          };
        });

        set({ selectedGroupId: null, selectedElementIds: [], selectedElementId: null });
      },

      duplicateGroup: (groupId) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return null;
        const grp = st.groups[groupId];
        if (!grp) return null;

        const merged = mergeBlueprintWithStudioState(bp, st);
        const byId = new Map(merged.elements.map((e) => [e.id, e]));
        const existingIds = new Set<string>([
          ...bp.elements.map((e) => e.id),
          ...st.userAddedElements.map((e) => e.id),
        ]);

        const newElements: BlueprintElement[] = [];
        const newOverrides: Record<string, ElementOverride> = {};
        const newMemberIds: string[] = [];

        for (const mid of grp.memberIds) {
          const source = byId.get(mid);
          if (!source || source.isDeleted) continue;
          const newId = generateUniqueElementId(`${source.id}-copy`, existingIds);
          existingIds.add(newId);
          const {
            effectivePosition,
            effectiveRotation,
            effectiveScale,
            isDeleted: _d,
            isHidden: _h,
            isUserAdded: _u,
            userGroupId: _ug,
            customMaterial: _cm,
            effectiveDeform,
            ...rawEl
          } = source;

          const cloned = BlueprintElementSchema.parse({
            ...cloneState(rawEl),
            id: newId,
            name: `${source.name} (копия)`,
            position: [...effectivePosition],
            rotation: [...effectiveRotation],
            scale: [...effectiveScale],
            ...(effectiveDeform ? { deform: { ...effectiveDeform } } : {}),
          });
          newElements.push(cloned);
          newMemberIds.push(newId);

          const ownMat = st.elementOverrides[mid]?.customMaterial;
          if (ownMat) {
            newOverrides[newId] = { customMaterial: cloneState(ownMat) };
          }
        }

        if (newMemberIds.length === 0) return null;

        let idx = 1;
        while (st.groups[`group-${idx}`]) idx++;
        const newGroupId = `group-${idx}`;
        const prevPosDelta = grp.positionDelta ?? [0, 0, 0];
        const newGroup: ElementGroup = cleanElementGroup({
          ...cloneState(grp),
          id: newGroupId,
          name: `${grp.name} (копия)`,
          memberIds: newMemberIds,
          positionDelta: [
            round4(prevPosDelta[0] + 0.5),
            round4(prevPosDelta[1]),
            round4(prevPosDelta[2]),
          ],
        });

        commitStudioState((current) => ({
          ...current,
          userAddedElements: [...current.userAddedElements, ...newElements],
          elementOverrides: { ...current.elementOverrides, ...newOverrides },
          groups: { ...current.groups, [newGroupId]: newGroup },
        }));

        set({
          selectedGroupId: newGroupId,
          selectedElementIds: newMemberIds,
          selectedElementId: null,
        });
        return newGroupId;
      },

      deleteSelection: () => {
        const state = get();
        if (state.selectedGroupId) {
          state.deleteGroup(state.selectedGroupId);
          return;
        }
        const ids = state.selectedElementIds;
        if (ids.length === 0) return;
        if (ids.length === 1) {
          state.deleteElement(ids[0]);
          return;
        }
        const bp = state.blueprint;
        const st = state.studioState;
        if (!bp || !st) return;
        const bpIds = new Set(bp.elements.map((e) => e.id));
        const idSet = new Set(ids);
        commitStudioState((current) => {
          const nextOverrides = { ...current.elementOverrides };
          for (const id of idSet) {
            if (bpIds.has(id)) {
              nextOverrides[id] = { ...(nextOverrides[id] ?? {}), deleted: true };
            } else {
              delete nextOverrides[id];
            }
          }
          return {
            ...current,
            elementOverrides: nextOverrides,
            groups: pruneIdsFromGroups(current.groups ?? {}, idSet),
            userAddedElements: current.userAddedElements.filter((e) => !idSet.has(e.id)),
          };
        });
        set({ selectedGroupId: null, selectedElementIds: [], selectedElementId: null });
      },

      toggleSelectionVisibility: () => {
        const state = get();
        if (state.selectedGroupId) {
          state.toggleGroupVisibility(state.selectedGroupId);
          return;
        }
        const ids = state.selectedElementIds;
        if (ids.length === 0) return;
        if (ids.length === 1) {
          state.toggleElementVisibility(ids[0]);
          return;
        }
        const st = state.studioState;
        if (!st) return;
        const allHidden = ids.every((id) => Boolean(st.elementOverrides[id]?.hidden));
        const nextHidden = !allHidden;
        commitStudioState((current) => {
          const nextOverrides = { ...current.elementOverrides };
          for (const id of ids) {
            const cleaned = cleanOverrideObject({
              ...(nextOverrides[id] ?? {}),
              hidden: nextHidden,
            });
            if (cleaned) nextOverrides[id] = cleaned;
            else delete nextOverrides[id];
          }
          return { ...current, elementOverrides: nextOverrides };
        });
      },

      duplicateSelection: () => {
        const state = get();
        if (state.selectedGroupId) {
          state.duplicateGroup(state.selectedGroupId);
          return;
        }
        const ids = state.selectedElementIds;
        if (ids.length === 0) return;
        if (ids.length === 1) {
          state.duplicateElement(ids[0]);
          return;
        }
        const bp = state.blueprint;
        const st = state.studioState;
        if (!bp || !st) return;
        const merged = mergeBlueprintWithStudioState(bp, st);
        const byId = new Map(merged.elements.map((e) => [e.id, e]));
        const existingIds = new Set<string>([
          ...bp.elements.map((e) => e.id),
          ...st.userAddedElements.map((e) => e.id),
        ]);
        const newEls: BlueprintElement[] = [];
        const newOvs: Record<string, ElementOverride> = {};
        const newIds: string[] = [];
        for (const id of ids) {
          const source = byId.get(id);
          if (!source || source.isDeleted) continue;
          const newId = generateUniqueElementId(`${source.id}-copy`, existingIds);
          existingIds.add(newId);
          const {
            effectivePosition,
            effectiveRotation,
            effectiveScale,
            isDeleted: _d,
            isHidden: _h,
            isUserAdded: _u,
            userGroupId,
            customMaterial,
            effectiveDeform,
            ...rawEl
          } = source;
          const parentGrp = userGroupId ? st.groups[userGroupId] : undefined;
          const worldTRS = parentGrp
            ? composeGroupElementTransform(
                {
                  position: effectivePosition,
                  rotation: effectiveRotation,
                  scale: effectiveScale,
                },
                parentGrp,
              )
            : {
                position: effectivePosition,
                rotation: effectiveRotation,
                scale: effectiveScale,
              };
          const cloned = BlueprintElementSchema.parse({
            ...cloneState(rawEl),
            id: newId,
            name: `${source.name} (копия)`,
            position: [
              round4(worldTRS.position[0] + 0.5),
              round4(worldTRS.position[1]),
              round4(worldTRS.position[2]),
            ],
            rotation: [...worldTRS.rotation],
            scale: [...worldTRS.scale],
            ...(effectiveDeform ? { deform: { ...effectiveDeform } } : {}),
          });
          newEls.push(cloned);
          newIds.push(newId);
          if (customMaterial) {
            newOvs[newId] = { customMaterial: cloneState(customMaterial) };
          }
        }
        if (newIds.length === 0) return;
        commitStudioState((current) => ({
          ...current,
          userAddedElements: [...current.userAddedElements, ...newEls],
          elementOverrides: { ...current.elementOverrides, ...newOvs },
        }));
        set({
          selectedGroupId: null,
          selectedElementIds: newIds,
          selectedElementId: newIds[newIds.length - 1],
        });
      },

      setMaterialLabel: (slot, label, opts) => {
        const trimmed = label ? label.trim() : '';
        const currentLabel = get().studioState?.materialLabels?.[slot] ?? '';
        if (trimmed === currentLabel) return;
        commitStudioState(
          (current) => {
            const nextLabels = { ...(current.materialLabels ?? {}) };
            if (trimmed) {
              nextLabels[slot] = trimmed;
            } else {
              delete nextLabels[slot];
            }
            return { ...current, materialLabels: nextLabels };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      setMaterialOverride: (slot, override, opts) => {
        commitStudioState(
          (current) => {
            const cleaned = cleanMaterialOverride(override);
            const nextMaterials = { ...current.materialOverrides };
            if (cleaned) {
              nextMaterials[slot] = cleaned;
            } else {
              delete nextMaterials[slot];
            }
            return { ...current, materialOverrides: nextMaterials };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      resetMaterialProperty: (slot, prop) => {
        const st = get().studioState;
        if (!st) return;
        const existing = st.materialOverrides[slot];
        if (!existing || existing[prop] === undefined) return;
        get().setMaterialOverride(slot, { ...existing, [prop]: undefined });
      },

      setElementMaterialOverride: (elementId, override, opts) => {
        const cleaned = cleanMaterialOverride(override);
        get().applyElementOverride(
          elementId,
          { customMaterial: cleaned ?? undefined },
          opts,
        );
      },

      resetElementMaterialProperty: (elementId, prop) => {
        const st = get().studioState;
        if (!st) return;
        const existing = st.elementOverrides[elementId]?.customMaterial;
        if (!existing || existing[prop] === undefined) return;
        get().setElementMaterialOverride(elementId, { ...existing, [prop]: undefined });
      },

      uploadTexture: async (file) => {
        const slug = get().activeSlug;
        if (!get().portableMode && bridgeEnabled && slug && get().bridgeStatus.connected) {
          try {
            const formData = new FormData();
            formData.append('file', file);
            const res = await fetch(`/api/buildings/${encodeURIComponent(slug)}/textures`, {
              method: 'POST',
              body: formData,
            });
            if (res.ok) {
              const data = await res.json();
              set((s) => ({
                textures: s.textures.includes(data.filename)
                  ? s.textures
                  : [...s.textures, data.filename],
              }));
              return { filename: data.filename, url: data.url };
            }
          } catch {
            // Fall through to local data URL fallback
          }
        }
        const dataUrl = await readFileAsDataUrl(file);
        return { filename: file.name, url: dataUrl };
      },

      uploadGlbAsset: async (file) => {
        const slug = get().activeSlug;
        let url: string;
        let filename = file.name;

        if (!get().portableMode && bridgeEnabled && slug && get().bridgeStatus.connected) {
          try {
            const formData = new FormData();
            formData.append('file', file);
            const res = await fetch(`/api/buildings/${encodeURIComponent(slug)}/assets`, {
              method: 'POST',
              body: formData,
            });
            if (res.ok) {
              const data = await res.json();
              filename = data.filename;
              url = data.url;
              set((s) => ({
                assets: s.assets.includes(data.filename) ? s.assets : [...s.assets, data.filename],
              }));
            } else {
              url = URL.createObjectURL(file);
            }
          } catch {
            url = URL.createObjectURL(file);
          }
        } else {
          url = URL.createObjectURL(file);
        }

        const cleanName = filename.replace(/\.(glb|gltf)$/i, '');
        const elementId = get().addUserElement({
          id: `glb-${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'mesh'}`,
          name: `GLB: ${cleanName}`,
          type: 'glb_mesh',
          category: 'prop',
          position: [0, 0.45, 0],
          params: { url, targetHeight: 1.2, centerBottom: true },
        });
        get().pushToast('success', `Импортирована модель «${filename}»`);
        return { filename, url, elementId };
      },

      bakeCopyToNewBuilding: async (customName) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return { ok: false, error: 'Нет активного чертежа' };

        const existingSlugs = new Set<string>([
          ...get().buildings.map((b) => b.slug),
          ...localBlueprints.keys(),
          bp.slug,
        ]);
        const { newSlug, newName } = generateCopySlugAndName(bp, existingSlugs, customName);

        try {
          if (!get().portableMode && bridgeEnabled && get().bridgeStatus.connected) {
            const trimmedCustom = customName?.trim();
            const res = await fetch(`/api/buildings/${encodeURIComponent(bp.slug)}/bake-copy`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ...(trimmedCustom ? { newName: trimmedCustom } : {}),
                studioState: st,
              }),
            });
            if (!res.ok) {
              const body = await res.json().catch(() => ({}));
              throw new Error(body.error || `HTTP ${res.status}`);
            }
            const data = await res.json();
            const bakedBp = BuildingBlueprintSchema.parse(data.blueprint);
            const freshState = data.studioState
              ? StudioStateSchema.parse(data.studioState)
              : StudioStateSchema.parse({
                  ...createDefaultStudioState(bakedBp),
                  camera: cloneState(st.camera),
                  backdrop: st.backdrop,
                  showGrid: st.showGrid,
                  buildingRotationY: 0,
                });

            const inheritedRef =
              typeof data.referenceUrl === 'string' && data.referenceUrl.length > 0
                ? data.referenceUrl
                : get().referenceUrl;

            batchSnapshot = null;
            batchDirty = false;
            baseReferenceFallback = inheritedRef;

            set({
              activeSlug: bakedBp.slug,
              blueprint: bakedBp,
              studioState: freshState,
              referenceUrl: resolveEffectiveReferenceUrl(bakedBp, freshState, inheritedRef),
              selectedElementId: null,
              selectedElementIds: [],
              selectedGroupId: null,
              hoveredElementId: null,
              historyPast: [],
              historyFuture: [],
              canUndo: false,
              canRedo: false,
              lastSavedAt: new Date().toISOString(),
            });

            sendWs({ type: 'active_building', slug: bakedBp.slug });
            await get().fetchBuildings();
            get().pushToast(
              'success',
              `Создана запечённая копия «${bakedBp.name}» — исходник сохранён без изменений`,
            );
            return { ok: true, slug: bakedBp.slug, blueprint: bakedBp };
          }

          // Portable / Offline / Local non-destructive bake-as-copy
          // Ensure original stays untouched in local registry
          if (!localBlueprints.has(bp.slug)) {
            localBlueprints.set(bp.slug, bp);
          }

          const bakedBp = createBakedCopyBlueprint(bp, st, newSlug, newName);
          const inheritedRef = get().referenceUrl;
          const freshState: StudioState = StudioStateSchema.parse({
            ...createDefaultStudioState(bakedBp),
            camera: cloneState(st.camera),
            backdrop: st.backdrop,
            showGrid: st.showGrid,
            buildingRotationY: 0,
            referenceImage: st.referenceImage !== undefined ? st.referenceImage : undefined,
            updatedAt: new Date().toISOString(),
          });

          persistPortableBuilding(bakedBp);
          persistPortableState(bakedBp.slug, freshState);
          if (inheritedRef) {
            localReferences.set(bakedBp.slug, inheritedRef);
          }
          syncLocalBuildingsList();

          batchSnapshot = null;
          batchDirty = false;
          baseReferenceFallback = inheritedRef;

          set({
            activeSlug: bakedBp.slug,
            blueprint: bakedBp,
            studioState: freshState,
            referenceUrl: resolveEffectiveReferenceUrl(bakedBp, freshState, inheritedRef),
            selectedElementId: null,
            selectedElementIds: [],
            selectedGroupId: null,
            hoveredElementId: null,
            historyPast: [],
            historyFuture: [],
            canUndo: false,
            canRedo: false,
            lastSavedAt: new Date().toISOString(),
          });

          const storage = getSafeStorage();
          if (storage && get().portableMode) {
            try {
              storage.setItem(STORAGE_ACTIVE_SLUG_KEY, bakedBp.slug);
            } catch {
              // ignore
            }
          }

          get().pushToast(
            'success',
            `Создана запечённая копия «${bakedBp.name}» — исходник сохранён без изменений`,
          );
          return { ok: true, slug: bakedBp.slug, blueprint: bakedBp };
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          get().pushToast('error', `Не удалось создать запечённую копию: ${error}`);
          return { ok: false, error };
        }
      },

      resetManualEdits: () => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return;

        const clean = createDefaultStudioState(bp);
        commitStudioState((current) => ({
          ...current,
          detailLevel: clean.detailLevel,
          buildingRotationY: 0,
          lighting: clean.lighting,
          materialOverrides: {},
          materialLabels: {},
          elementOverrides: {},
          groups: {},
          userAddedElements: [],
        }));
        get().sceneController?.setBuildingRotationY?.(0);
        set({ selectedElementId: null, selectedElementIds: [], selectedGroupId: null });
        get().pushToast('info', 'Ручные правки сброшены (можно отменить Ctrl+Z)');
      },

      applyBlueprintJson: async (jsonText) => {
        try {
          const parsedRaw = JSON.parse(jsonText);
          const nextBp = BuildingBlueprintSchema.parse(parsedRaw);
          const prevSt = get().studioState;
          const nextSt = prevSt
            ? preserveValidOverrides(nextBp, prevSt)
            : createDefaultStudioState(nextBp);

          if (!get().portableMode && bridgeEnabled && get().bridgeStatus.connected) {
            const res = await fetch(`/api/buildings/${encodeURIComponent(nextBp.slug)}/blueprint`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ blueprint: nextBp, resetUserOverrides: false }),
            });
            if (!res.ok) {
              const body = await res.json().catch(() => ({}));
              throw new Error(body.error || `HTTP ${res.status}`);
            }
          } else {
            persistPortableBuilding(nextBp);
            persistPortableState(nextBp.slug, nextSt);
            syncLocalBuildingsList();
          }

          const liveJsonIds = new Set<string>([
            ...nextBp.elements.map((e) => e.id),
            ...nextSt.userAddedElements.map((e) => e.id),
          ]);
          const prevGrp = get().selectedGroupId;
          const nextGrp = prevGrp && nextSt.groups?.[prevGrp] ? prevGrp : null;
          const nextIds = nextGrp
            ? [...nextSt.groups[nextGrp].memberIds]
            : get().selectedElementIds.filter(
                (id) => liveJsonIds.has(id) && !nextSt.elementOverrides[id]?.deleted,
              );
          set({
            activeSlug: nextBp.slug,
            blueprint: nextBp,
            studioState: nextSt,
            selectedGroupId: nextGrp,
            selectedElementIds: nextIds,
            selectedElementId: nextGrp ? null : (nextIds[nextIds.length - 1] ?? null),
            lastSavedAt: new Date().toISOString(),
          });
          void get().fetchBuildings();
          get().pushToast('success', 'JSON чертежа применён');
          return { ok: true };
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          return { ok: false, error };
        }
      },

      importBlueprintFile: async (file) => {
        try {
          const text = await file.text();
          const parsedRaw = JSON.parse(text);
          const nextBp = BuildingBlueprintSchema.parse(parsedRaw);
          const freshState = createDefaultStudioState(nextBp);

          if (!get().portableMode && bridgeEnabled && get().bridgeStatus.connected) {
            const res = await fetch(`/api/buildings/${encodeURIComponent(nextBp.slug)}/blueprint`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ blueprint: nextBp, resetUserOverrides: true }),
            });
            if (!res.ok) {
              const body = await res.json().catch(() => ({}));
              throw new Error(body.error || `HTTP ${res.status}`);
            }
            const data = await res.json();
            get().loadBuildingLocal(
              BuildingBlueprintSchema.parse(data.blueprint),
              data.studioState ? StudioStateSchema.parse(data.studioState) : freshState,
              null,
            );
            sendWs({ type: 'active_building', slug: nextBp.slug });
            await get().fetchBuildings();
          } else {
            persistPortableBuilding(nextBp);
            persistPortableState(nextBp.slug, freshState);
            syncLocalBuildingsList();
            get().loadBuildingLocal(nextBp, freshState, null);
          }

          get().pushToast('success', `Чертёж «${nextBp.name}» импортирован`);
          return { ok: true };
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          get().pushToast('error', `Ошибка импорта JSON: ${error}`);
          return { ok: false, error };
        }
      },

      exportBlueprintJson: () => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || typeof document === 'undefined') return;

        // Export clean blueprint (baked with current edits if user prefers, or current blueprint)
        const payload = st ? bakeStudioStateIntoBlueprint(bp, st) : bp;
        const blob = new Blob([JSON.stringify(payload, null, 2)], {
          type: 'application/json;charset=utf-8',
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${bp.slug}.blueprint.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        get().pushToast('success', `Сохранён файл ${bp.slug}.blueprint.json`);
      },

      saveExportToServer: async (filename, dataUrl) => {
        if (get().portableMode) {
          return { ok: false, error: 'Недоступно в портативном режиме' };
        }
        try {
          const res = await fetch('/api/exports', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename, dataUrl }),
          });
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error || `HTTP ${res.status}`);
          }
          const data = await res.json();
          return { ok: true, path: data.path };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      },

      undo: () => {
        const { historyPast, historyFuture, studioState, blueprint } = get();
        if (historyPast.length === 0 || !studioState) return;

        const previous = historyPast[historyPast.length - 1];
        const nextPast = historyPast.slice(0, -1);
        const nextFuture = [studioState, ...historyFuture].slice(0, MAX_HISTORY);

        const restored: StudioState = {
          ...previous,
          updatedAt: new Date().toISOString(),
        };

        const nextRef = resolveEffectiveReferenceUrl(
          blueprint,
          restored,
          baseReferenceFallback,
        );

        const liveIds = new Set<string>([
          ...(blueprint?.elements.map((e) => e.id) ?? []),
          ...restored.userAddedElements.map((e) => e.id),
        ]);
        const prevGrp = get().selectedGroupId;
        const nextGrpId = prevGrp && restored.groups?.[prevGrp] ? prevGrp : null;
        const nextSelIds = nextGrpId
          ? [...restored.groups[nextGrpId].memberIds]
          : get().selectedElementIds.filter(
              (id) => liveIds.has(id) && !restored.elementOverrides[id]?.deleted,
            );
        set({
          studioState: restored,
          referenceUrl: nextRef,
          selectedGroupId: nextGrpId,
          selectedElementIds: nextSelIds,
          selectedElementId: nextGrpId ? null : (nextSelIds[nextSelIds.length - 1] ?? null),
          historyPast: nextPast,
          historyFuture: nextFuture,
          canUndo: nextPast.length > 0,
          canRedo: nextFuture.length > 0,
        });

        const controller = get().sceneController;
        if (controller) {
          if (restored.buildingRotationY !== studioState.buildingRotationY) {
            controller.setBuildingRotationY?.(restored.buildingRotationY ?? 0);
          }
          if (restored.camera.preset !== studioState.camera.preset) {
            controller.setCameraPreset?.(restored.camera.preset ?? 'trimetric_25_50', false);
          }
        }
        scheduleAutoSave();
      },

      redo: () => {
        const { historyPast, historyFuture, studioState, blueprint } = get();
        if (historyFuture.length === 0 || !studioState) return;

        const [next, ...restFuture] = historyFuture;
        const nextPast = [...historyPast, studioState].slice(-MAX_HISTORY);

        const restored: StudioState = {
          ...next,
          updatedAt: new Date().toISOString(),
        };

        const nextRef = resolveEffectiveReferenceUrl(
          blueprint,
          restored,
          baseReferenceFallback,
        );

        const liveIds = new Set<string>([
          ...(blueprint?.elements.map((e) => e.id) ?? []),
          ...restored.userAddedElements.map((e) => e.id),
        ]);
        const prevGrp = get().selectedGroupId;
        const nextGrpId = prevGrp && restored.groups?.[prevGrp] ? prevGrp : null;
        const nextSelIds = nextGrpId
          ? [...restored.groups[nextGrpId].memberIds]
          : get().selectedElementIds.filter(
              (id) => liveIds.has(id) && !restored.elementOverrides[id]?.deleted,
            );
        set({
          studioState: restored,
          referenceUrl: nextRef,
          selectedGroupId: nextGrpId,
          selectedElementIds: nextSelIds,
          selectedElementId: nextGrpId ? null : (nextSelIds[nextSelIds.length - 1] ?? null),
          historyPast: nextPast,
          historyFuture: restFuture,
          canUndo: nextPast.length > 0,
          canRedo: restFuture.length > 0,
        });

        const controller = get().sceneController;
        if (controller) {
          if (restored.buildingRotationY !== studioState.buildingRotationY) {
            controller.setBuildingRotationY?.(restored.buildingRotationY ?? 0);
          }
          if (restored.camera.preset !== studioState.camera.preset) {
            controller.setCameraPreset?.(restored.camera.preset ?? 'trimetric_25_50', false);
          }
        }
        scheduleAutoSave();
      },

      pushToast: (kind, message) => {
        const id = `toast-${++toastSeq}`;
        set((s) => ({
          toasts: [...s.toasts.slice(-2), { id, kind, message }],
        }));
        if (typeof window !== 'undefined') {
          window.setTimeout(() => {
            get().dismissToast(id);
          }, 3800);
        }
      },

      dismissToast: (id) => {
        set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
      },
    };
  });

  return store;
}

export const useStudioStore = createStudioStore();
