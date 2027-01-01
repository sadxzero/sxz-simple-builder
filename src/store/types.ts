import type { StoreApi, UseBoundStore } from 'zustand';
import {
  ExportOptionsSchema,
  type BackdropMode,
  type BlueprintElement,
  type BlueprintElementInput,
  type BuildingBlueprint,
  type CaptureView,
  type CameraPreset,
  type CustomMaterialOverride,
  type CustomTextureParamPatch,
  type DeformConfig,
  type ElementGroup,
  type ElementOverride,
  type ExportOptions,
  type ExportResolution,
  type LightingConfig,
  type MaterialSlotName,
  type StudioState,
  type Vec3,
} from '../types/blueprint';
import type { ExclusionBox2D } from '../engine/geometry';
import type { ViewfinderFrameRect } from '../engine/SceneManager';

export const IS_PORTABLE_BUILD: boolean =
  typeof __PORTABLE_BUILD__ !== 'undefined' && Boolean(__PORTABLE_BUILD__);

export type TransformMode = 'select' | 'translate' | 'rotate' | 'scale';
export type InspectorTab = 'elements' | 'materials' | 'lighting' | 'blueprint';
export type SnapStep = 0.1 | 0.25 | 0.5 | 1;

export const STORAGE_INSPECTOR_WIDTH_KEY = 'sxz_inspector_width_v1';
export const DEFAULT_INSPECTOR_WIDTH = 320;
export const MIN_INSPECTOR_WIDTH = 260;
export const MAX_INSPECTOR_WIDTH = 620;

export const MAX_HISTORY = 60;
export const AUTOSAVE_DEBOUNCE_MS = 350;
export const MAX_CLIENT_BUILDING_CACHE = 12;

export const STORAGE_BUILDINGS_KEY = 'building-studio:v1:buildings';
export const STORAGE_STATES_KEY = 'building-studio:v1:states';
export const STORAGE_ACTIVE_SLUG_KEY = 'building-studio:v1:activeSlug';
export const STORAGE_EXPORT_OPTIONS_KEY = 'building-studio:v1:exportOptions';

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

export interface FourAnglesExportOptions extends ExportOptions {
  imageName?: string;
  onProgress?: (step: number, total: number, label: string) => void;
}

export interface FourAnglesExportResult {
  atlasDataUrl: string;
  metadataJson: string;
  angles: Array<{ label: string; deg: number; dataUrl: string }>;
}

export interface OrthoViewsExportOptions {
  resolution: ExportResolution;
  imageName?: string;
  onProgress?: (step: number, total: number, label: string) => void;
}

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

export interface VfxSpritesheetExportOptions extends ExportOptions {
  frameCount: number;
  tileSize: 256 | 512;
  fps?: number;
  imageName?: string;
  onProgress?: (step: number, total: number, label: string) => void;
}

export interface VfxSpritesheetExportResult {
  atlasDataUrl: string;
  metadataJson: string;
  frameCount: number;
  cols: number;
  rows: number;
}

export interface SceneController {
  resetCameraToLocked: (fit?: boolean) => void;
  fitCameraToBuilding: () => void;
  setCameraPreset: (preset: CameraPreset, fit?: boolean) => void;
  setBuildingRotationY: (degrees: number) => void;
  exportPng: (options: ExportOptions) => Promise<string>;
  exportGlb?: () => Promise<ArrayBuffer>;
  exportFourAngles?: (options: FourAnglesExportOptions) => Promise<FourAnglesExportResult>;
  exportOrthoViews?: (options: OrthoViewsExportOptions) => Promise<OrthoViewsExportResult>;
  exportVfxSpritesheet?: (
    options: VfxSpritesheetExportOptions,
  ) => Promise<VfxSpritesheetExportResult>;
  capturePreview: (
    resolution?: 512 | 1024,
    view?: CaptureView,
    transparent?: boolean,
  ) => Promise<string>;
  getExportFrameRect?: (options: ExportOptions) => ViewfinderFrameRect | null;
  getGroundExclusionBoxes?: () => ExclusionBox2D[];
  waitUntilReady?: (timeoutMs?: number) => Promise<void>;
  setAvailableTextures?: (slug: string | null, textures: string[]) => void;
  requestPBRPreviews?: (targetKey: string, textureUrl: string) => Promise<PBRPreviewMaps | null>;
  invalidateAssetCaches?: (urlPrefix?: string) => void;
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
  selectionAnchorId: string | null;
  selectedGroupId: string | null;
  selectedGroupIds: string[];
  clearSelectionSeq: number;
  hoveredElementId: string | null;
  usedMaterialSlots: MaterialSlotName[];
  materialSlotCounts: Record<string, number>;
  hoveredMaterialSlot: MaterialSlotName | null;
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
  polygonBuilderOpen: boolean;
  showViewfinder: boolean;
  exportOptions: ExportOptions;
  pbrPreviews: Record<string, PBRPreviewMaps>;
  pbrPreviewTextureUrls: Record<string, string>;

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
  deleteBuilding: (slug: string) => Promise<{ ok: boolean; error?: string }>;
  saveStudioStateNow: () => Promise<void>;
  registerSceneController: (controller: SceneController | null) => void;

  // Actions: selection & tool state
  setSelectedElement: (id: string | null) => void;
  toggleSelectElement: (id: string) => void;
  selectElementRange: (
    targetId: string,
    orderedVisibleIds: readonly string[],
    opts?: { additive?: boolean },
  ) => void;
  setSelectedGroup: (groupId: string | null) => void;
  toggleSelectGroup: (groupId: string) => void;
  selectGroupRange: (
    targetGroupId: string,
    orderedGroupIds: readonly string[],
  ) => void;
  clearSelection: () => void;
  setHoveredElement: (id: string | null) => void;
  setUsedMaterials: (slots: MaterialSlotName[], counts: Record<string, number>) => void;
  setHoveredMaterialSlot: (slot: MaterialSlotName | null) => void;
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
  setPolygonBuilderOpen: (open: boolean) => void;
  toggleViewfinder: () => void;
  setShowViewfinder: (visible: boolean) => void;
  updateExportOptions: (patch: Partial<ExportOptions>) => void;
  resetExportOption: <K extends keyof ExportOptions>(key: K) => void;
  setPBRPreviews: (targetKey: string, previews: PBRPreviewMaps, textureUrl?: string) => void;
  requestPBRPreviews: (targetKey: string, textureUrl: string) => void;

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
  patchElementsParams: (
    elementIds: string[],
    patch: Record<string, unknown> | null,
    opts?: {
      resetKeys?: string[];
      clearCustomMaterial?: boolean;
      recordHistory?: boolean;
    },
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
  convertElementToPolygonMesh: (elementId: string) => string | null;
  bakeFoliageScatterToElements: (
    elementId: string,
    opts?: { keepGroundCover?: boolean },
  ) => { groupId: string; elementIds: string[] } | null;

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
  setElementMaterialSlot: (elementId: string, slot: MaterialSlotName | null) => void;
  setGroupMaterialSlot: (groupId: string, slot: MaterialSlotName) => void;
  setElementMaterialOverride: (
    elementId: string,
    override: CustomMaterialOverride | null,
    opts?: HistoryOptions,
  ) => void;
  setElementsMaterialOverride: (
    elementIds: readonly string[],
    override: CustomMaterialOverride | null,
    opts?: HistoryOptions,
  ) => void;
  patchElementsMaterialOverride: (
    elementIds: readonly string[],
    patch: CustomMaterialOverride,
    opts?: HistoryOptions,
  ) => void;
  patchElementsTextureParams: (
    elementIds: readonly string[],
    patch: CustomTextureParamPatch,
    opts?: HistoryOptions,
  ) => void;
  resetElementsMaterialLayerField: (
    elementIds: readonly string[],
    layerKey: 'colorLayer' | 'pbrLayer' | 'stylizedLayer',
    field: string,
    opts?: HistoryOptions,
  ) => void;
  resetElementsMaterialProperty: (
    elementIds: readonly string[],
    prop: keyof CustomMaterialOverride,
    opts?: HistoryOptions,
  ) => void;
  resetElementMaterialProperty: (
    elementId: string,
    prop: keyof CustomMaterialOverride,
  ) => void;
  patchAllMaterialsOverride: (
    patch: CustomMaterialOverride,
    opts?: HistoryOptions,
  ) => void;
  patchAllMaterialsTextureParams: (
    patch: CustomTextureParamPatch,
    opts?: HistoryOptions,
  ) => void;
  resetAllMaterialsLayerField: (
    layer: 'colorLayer' | 'pbrLayer' | 'stylizedLayer',
    field: string,
    opts?: HistoryOptions,
  ) => void;
  resetAllMaterialsOverride: (opts?: HistoryOptions) => void;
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
    content: string,
  ) => Promise<{ ok: boolean; path?: string; error?: string }>;

  // Actions: undo/redo & notifications
  undo: () => void;
  redo: () => void;
  pushToast: (kind: ToastNotification['kind'], message: string) => void;
  dismissToast: (id: string) => void;
}

export type StudioStore = UseBoundStore<StoreApi<StudioStoreState>>;

export type StoreSet = StoreApi<StudioStoreState>['setState'];
export type StoreGet = StoreApi<StudioStoreState>['getState'];

export interface CachedBuildingResponse {
  blueprint: BuildingBlueprint;
  studioState: StudioState;
  textures: string[];
  assets: string[];
  referenceUrl: string | null;
}

/**
 * Per-store mutable runtime internals (instantiated fresh per `createStudioStore()` call,
 * never shared across isolated store instances or tests).
 */
export interface StoreRuntimeContext {
  bridgeEnabled: boolean;
  ws: WebSocket | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  reconnectAttempt: number;
  disposed: boolean;
  saveTimer: ReturnType<typeof setTimeout> | null;
  inFlightSaves: number;
  lastSavedServerUpdatedAt: string | null;
  lastSentStudioJson: string | null;
  lastSaveErrorToastAt: number;
  beforeUnloadListener: (() => void) | null;
  toastSeq: number;

  localBlueprints: Map<string, BuildingBlueprint>;
  localStates: Map<string, StudioState>;
  localReferences: Map<string, string>;
  baseReferenceFallback: string | null;

  buildingResponseCache: Map<string, CachedBuildingResponse>;
  prefetchTimer: ReturnType<typeof setTimeout> | null;
  loadBuildingSeq: number;
  activeLoadAbortController: AbortController | null;

  batchSnapshot: StudioState | null;
  batchDirty: boolean;

  abortInFlightLoad: () => void;
  cacheBuildingResponse: (slug: string, entry: CachedBuildingResponse) => void;
  invalidateBuildingResponseCache: (slug?: string) => void;
}

export interface StoreSliceContext {
  set: StoreSet;
  get: StoreGet;
  runtime: StoreRuntimeContext;
  syncLocalBuildingsList: () => void;
  persistPortableBuilding: (bp: BuildingBlueprint) => void;
  persistPortableState: (slug: string, st: StudioState) => void;
  pushHistorySnapshot: (snapshot: StudioState) => void;
  scheduleAutoSave: () => void;
  commitStudioState: (
    producer: (current: StudioState) => StudioState | null,
    options?: { recordHistory?: boolean; triggerSave?: boolean },
  ) => void;
  findBaseElement: (elementId: string) => BlueprintElement | undefined;
}
