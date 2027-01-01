import * as THREE from 'three';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import {
  BlueprintElementSchema,
  BuildingBlueprintSchema,
  DEFAULT_DEFORM,
  DEFAULT_LIGHTING,
  ExportOptionsSchema,
  FoliageScatterParamsSchema,
  MATERIAL_SLOT_NAMES,
  StudioStateSchema,
  applyCustomTextureParamPatch,
  createDefaultStudioState,
  migrateLegacyMaterialOverride,
  type BackdropMode,
  type BlueprintElement,
  type BlueprintElementInput,
  type BuildingBlueprint,
  CaptureViewSchema,
  type CaptureView,
  type CameraPreset,
  type CustomMaterialOverride,
  type CustomTextureParamPatch,
  type DeformConfig,
  type ElementGroup,
  type ElementOverride,
  type ExportOptions,
  type ExportResolution,
  type FoliageScatterParams,
  type LightingConfig,
  type MaterialSlotName,
  type StudioState,
  type Vec3,
} from '../types/blueprint';
import { isElementVisibleAtDetail } from '../engine/DetailResolver';
import {
  buildElementObject,
  clearParsedGltfCache,
  composeElementBuildingMatrix,
  computeFoliageScatterPlacements,
  disposeObject3D,
  estimateGroundExclusionBoxes,
  extractPolygonMeshDataFromObject,
  resolveEffectiveExclusionBoxes,
  transformExclusionBoxesToLocalSpace,
  type ExclusionBox2D,
} from '../engine/geometry';
import { clearPBRImageCache } from '../engine/TexturePBRGenerator';
import type { ViewfinderFrameRect } from '../engine/SceneManager';
import {
  collectAllGroupMemberIds,
  collectChildGroupMap,
  collectDescendantGroupIds,
  composeAncestorChainIntoGroupTransform,
  composeGroupChainElementTransform,
  composeGroupElementTransform,
  computeGroupCentroid,
  decomposeWorldTransformIntoGroupChain,
  findLowestCommonAncestorGroup,
  getCategoryDescriptorForElement,
  getElementGroupChainIds,
  getGroupAncestorChain,
  getGroupAncestorChainIds,
  isCategoryGroupId,
  isGroupIdentityTransform,
  mergeCustomMaterialOverrides,
  mergeGroupChainMaterials,
  resolveEffectiveGroups,
} from '../engine/groupTransform';
import {
  bakeStudioStateIntoBlueprint,
  createBakedCopyBlueprint,
  mergeBlueprintWithStudioState,
  preserveValidOverrides,
} from '../engine/stateMerge';
import type { BundledBuildingEntry } from '../portable/bundledData';

const IS_PORTABLE_BUILD: boolean =
  typeof __PORTABLE_BUILD__ !== 'undefined' && Boolean(__PORTABLE_BUILD__);

async function loadBundledBuildingsData(): Promise<BundledBuildingEntry[]> {
  if (typeof __PORTABLE_BUILD__ !== 'undefined' && __PORTABLE_BUILD__) {
    const mod = await import('../portable/bundledData');
    return mod.BUNDLED_BUILDINGS;
  }
  return [];
}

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

function parseTrustedServerBlueprint(raw: unknown): BuildingBlueprint {
  if (
    raw &&
    typeof raw === 'object' &&
    (raw as { schemaVersion?: unknown }).schemaVersion === 1 &&
    Array.isArray((raw as { elements?: unknown }).elements)
  ) {
    return raw as BuildingBlueprint;
  }
  return BuildingBlueprintSchema.parse(raw);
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

function cleanNestedLayer<T extends Record<string, unknown>>(obj: T | undefined): T | undefined {
  if (!obj || typeof obj !== 'object') return undefined;
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) cleaned[k] = v;
  }
  return Object.keys(cleaned).length > 0 ? (cleaned as T) : undefined;
}

function cleanMaterialOverride(ov: CustomMaterialOverride | null): CustomMaterialOverride | null {
  if (!ov) return null;
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(ov)) {
    if (v === undefined) continue;
    if (k === 'colorLayer' || k === 'pbrLayer' || k === 'stylizedLayer') {
      const nested = cleanNestedLayer(v as Record<string, unknown>);
      if (nested) cleaned[k] = nested;
    } else {
      cleaned[k] = v;
    }
  }
  return Object.keys(cleaned).length > 0 ? (cleaned as CustomMaterialOverride) : null;
}

const VALID_SLOT_SET = new Set<string>(MATERIAL_SLOT_NAMES);
const SLOT_ORDER_MAP = new Map<string, number>(MATERIAL_SLOT_NAMES.map((s, i) => [s, i]));

function inferElementMaterialSlots(el: BlueprintElement): MaterialSlotName[] {
  const slots = new Set<MaterialSlotName>();
  if (el.materialSlot && VALID_SLOT_SET.has(el.materialSlot)) {
    slots.add(el.materialSlot);
  }
  const p = el.params as Record<string, unknown>;
  switch (el.type) {
    case 'masonry_base':
      slots.add('stone');
      if (p.grassInset) slots.add('grass');
      break;
    case 'stone_stairs':
      slots.add('stone');
      break;
    case 'facade_wall':
      slots.add('wall');
      slots.add('trim');
      if (p.quoins !== false || (typeof p.plinthHeight === 'number' && p.plinthHeight > 0)) slots.add('stone');
      if (p.openings && typeof p.openings === 'object') {
        const hasOpenings = Object.values(p.openings as Record<string, unknown[]>).some(
          (arr) => Array.isArray(arr) && arr.length > 0,
        );
        if (hasOpenings) slots.add('glass');
      }
      if (p.doors && typeof p.doors === 'object') {
        for (const list of Object.values(p.doors as Record<string, Array<{ material?: string; frameMaterial?: string }>>)) {
          if (!Array.isArray(list)) continue;
          for (const d of list) {
            slots.add((d.material as MaterialSlotName) ?? 'wood');
            slots.add((d.frameMaterial as MaterialSlotName) ?? 'stone');
          }
        }
      }
      break;
    case 'pitched_roof':
      slots.add('roof');
      slots.add('trim');
      if (typeof p.gableMaterial === 'string' && VALID_SLOT_SET.has(p.gableMaterial)) {
        slots.add(p.gableMaterial as MaterialSlotName);
      } else {
        slots.add('wall');
      }
      if (p.endFinials) slots.add('gold');
      break;
    case 'hip_roof':
      slots.add('roof');
      slots.add('trim');
      if (p.endFinials) slots.add('gold');
      break;
    case 'dormer':
      slots.add('wall');
      slots.add('roof');
      slots.add('trim');
      slots.add('glass');
      if (p.finial) slots.add('gold');
      break;
    case 'round_tower':
      slots.add('wall');
      slots.add('stone');
      slots.add('trim');
      if (typeof p.spireHeight === 'number' ? p.spireHeight > 0 : true) slots.add('roof');
      if (Array.isArray(p.windowRows) && p.windowRows.length > 0) slots.add('glass');
      if (p.finial !== false) slots.add('gold');
      break;
    case 'bartizan':
      slots.add('wall');
      slots.add('trim');
      slots.add('roof');
      if (typeof p.windowCount === 'number' ? p.windowCount > 0 : true) slots.add('glass');
      if (p.finial !== false) slots.add('gold');
      break;
    case 'gatehouse':
      slots.add('wall');
      slots.add('stone');
      slots.add('trim');
      slots.add('roof');
      if (p.hasDoor !== false) slots.add('wood');
      if (p.upperWindow !== false) slots.add('glass');
      break;
    case 'oriel_bay':
      slots.add('wall');
      slots.add('trim');
      slots.add('roof');
      slots.add('glass');
      if (p.finial) slots.add('gold');
      break;
    case 'balcony':
      slots.add('stone');
      slots.add('trim');
      if (typeof p.canopyHeight === 'number' && p.canopyHeight > 0) slots.add('roof');
      break;
    case 'buttress':
      slots.add('stone');
      slots.add('trim');
      break;
    case 'glass_vault':
      slots.add('glass');
      slots.add(
        typeof p.ribMaterial === 'string' && VALID_SLOT_SET.has(p.ribMaterial)
          ? (p.ribMaterial as MaterialSlotName)
          : 'trim',
      );
      break;
    case 'dome':
      slots.add('roof');
      slots.add('trim');
      if (p.finial !== false) slots.add('gold');
      break;
    case 'floating_rock_island':
      slots.add('stone');
      if (p.grassCap !== false) slots.add('grass');
      break;
    case 'curved_arcade_ring':
      slots.add('wall');
      slots.add(
        typeof p.archTrimSlot === 'string' && VALID_SLOT_SET.has(p.archTrimSlot)
          ? (p.archTrimSlot as MaterialSlotName)
          : 'trim',
      );
      if (typeof p.backingSlot === 'string' && VALID_SLOT_SET.has(p.backingSlot)) {
        slots.add(p.backingSlot as MaterialSlotName);
      }
      break;
    case 'ornate_crown':
      slots.add(
        typeof p.trimSlot === 'string' && VALID_SLOT_SET.has(p.trimSlot)
          ? (p.trimSlot as MaterialSlotName)
          : 'gold',
      );
      slots.add(
        typeof p.accentSlot === 'string' && VALID_SLOT_SET.has(p.accentSlot)
          ? (p.accentSlot as MaterialSlotName)
          : 'crystal',
      );
      break;
    case 'stylized_tree':
      slots.add('wood');
      slots.add('foliage');
      break;
    case 'stylized_bush':
      slots.add('grass');
      if (p.flowers) slots.add('accent');
      break;
    case 'flower_bed':
      slots.add(
        typeof p.borderMaterial === 'string' && VALID_SLOT_SET.has(p.borderMaterial)
          ? (p.borderMaterial as MaterialSlotName)
          : 'stone',
      );
      slots.add('grass');
      slots.add('accent');
      break;
    case 'foliage_scatter':
      if ((p.grassDensity as number | undefined) !== 0 || (p.bushDensity as number | undefined) !== 0) {
        slots.add('grass');
      }
      if ((p.treeDensity as number | undefined) !== 0) {
        slots.add('wood');
        slots.add('foliage');
      }
      if ((p.flowerDensity as number | undefined) !== 0) {
        slots.add('accent');
      }
      break;
    case 'ivy_scatter':
      slots.add(el.materialSlot ?? 'foliage');
      slots.add('wood');
      if ((p.flowerDensity as number | undefined) !== 0) {
        slots.add('accent');
      }
      break;
    case 'organic_timber':
      if (!el.materialSlot) slots.add('wood');
      break;
    case 'layered_rock':
      if (!el.materialSlot) slots.add('stone');
      if (p.mossCap !== false) slots.add('grass');
      break;
    case 'tapered_curve':
    case 'profile_sweep':
      if (!el.materialSlot) slots.add('trim');
      break;
    case 'chamfer_block':
      if (!el.materialSlot) slots.add('stone');
      break;
    case 'arch_detail': {
      const variant = typeof p.variant === 'string' ? p.variant : 'corbel';
      if (variant === 'shutter') {
        if (!el.materialSlot) slots.add('wood');
        slots.add('stone');
      } else if (variant === 'awning') {
        if (!el.materialSlot) slots.add('accent');
        slots.add('wood');
      } else if (variant === 'wall_lantern') {
        if (!el.materialSlot) slots.add('stone');
        slots.add('glass');
      } else if (variant === 'roof_crest') {
        if (!el.materialSlot) slots.add('trim');
      } else if (variant === 'catenary_chain') {
        if (!el.materialSlot) slots.add('trim');
        slots.add('accent');
      } else if (variant === 'ivy_vine') {
        if (!el.materialSlot) slots.add('foliage');
        slots.add('wood');
      } else {
        if (!el.materialSlot) slots.add('stone');
      }
      break;
    }
    case 'polygon_mesh':
      if (!el.materialSlot) slots.add('wall');
      if (Array.isArray(p.faceSlots)) {
        for (const s of p.faceSlots) {
          if (typeof s === 'string' && VALID_SLOT_SET.has(s)) {
            slots.add(s as MaterialSlotName);
          }
        }
      }
      break;
    case 'loft_mesh':
      if (!el.materialSlot) slots.add('wall');
      break;
    case 'prop':
    case 'custom_extrude':
    case 'custom_lathe':
      if (!el.materialSlot) slots.add(el.type === 'prop' ? 'wood' : 'wall');
      break;
    case 'glb_mesh': {
      const slotMap = p.materialSlotMap;
      if (slotMap && typeof slotMap === 'object' && !Array.isArray(slotMap)) {
        for (const s of Object.values(slotMap as Record<string, unknown>)) {
          if (typeof s === 'string' && VALID_SLOT_SET.has(s)) {
            slots.add(s as MaterialSlotName);
          }
        }
      }
      if (slots.size === 0 && !el.materialSlot) {
        slots.add('wall');
      }
      break;
    }
    case 'energy_vfx':
    case 'water_surface':
    case 'light_glow':
    case 'particle_vfx':
      break;
  }
  return Array.from(slots);
}

/**
 * Returns the primary material slot currently assigned to an element (explicit override/base
 * `materialSlot` first, falling back to the generator's main inferred slot). Returns `null`
 * for pure procedural shader elements (`energy_vfx`, `water_surface`).
 */
export function getPrimaryMaterialSlot(
  el: Pick<BlueprintElement, 'type' | 'materialSlot' | 'params'>,
): MaterialSlotName | null {
  if (el.materialSlot && VALID_SLOT_SET.has(el.materialSlot)) {
    return el.materialSlot;
  }
  const slots = inferElementMaterialSlots(el as BlueprintElement);
  return slots[0] ?? null;
}

/**
 * Pure fallback derivation of active visible material slots & element counts from
 * `blueprint` + `studioState` (used before `SceneManager` mounts and in headless tests).
 */
export function deriveUsedMaterialSlotsFromData(
  blueprint: BuildingBlueprint | null,
  studioState: StudioState | null,
): { slots: MaterialSlotName[]; counts: Record<string, number> } {
  if (!blueprint || !studioState) {
    return { slots: [], counts: {} };
  }
  const merged = mergeBlueprintWithStudioState(blueprint, studioState);
  const clampedDetail = Math.max(0, Math.min(100, studioState.detailLevel));
  const countMap = new Map<MaterialSlotName, number>();

  for (const el of merged.elements) {
    if (el.isDeleted || el.isHidden || !isElementVisibleAtDetail(el, clampedDetail)) continue;
    const elSlots = inferElementMaterialSlots(el);
    for (const s of elSlots) {
      countMap.set(s, (countMap.get(s) ?? 0) + 1);
    }
  }

  const slots = Array.from(countMap.keys()).sort(
    (a, b) => (SLOT_ORDER_MAP.get(a) ?? 99) - (SLOT_ORDER_MAP.get(b) ?? 99),
  );
  const counts: Record<string, number> = {};
  for (const s of slots) {
    counts[s] = countMap.get(s) ?? 0;
  }
  return { slots, counts };
}

function cleanElementGroup(
  grp: ElementGroup,
  defaultCategoryName?: string,
): ElementGroup | null {
  const isCat = grp.source === 'category' || isCategoryGroupId(grp.id);
  const next: ElementGroup = {
    id: grp.id,
    name: grp.name,
    memberIds: [...grp.memberIds],
    pivot: [...grp.pivot] as Vec3,
  };
  if (grp.parentGroupId) {
    next.parentGroupId = grp.parentGroupId;
  }
  if (grp.source) {
    next.source = grp.source;
  }
  if (grp.categoryKey) {
    next.categoryKey = grp.categoryKey;
  }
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
  // Drop untouched sparse auto-category group entries so studio-state.json & manual edit count stay clean
  if (
    isCat &&
    !next.parentGroupId &&
    !next.positionDelta &&
    !next.rotationDelta &&
    !next.scaleMult &&
    !next.hidden &&
    !next.customMaterial &&
    defaultCategoryName !== undefined &&
    next.name === defaultCategoryName
  ) {
    return null;
  }
  return next;
}

function pruneIdsFromGroups(
  groups: Record<string, ElementGroup>,
  removedIds: Set<string>,
): Record<string, ElementGroup> {
  const candidates = new Map<string, ElementGroup>();
  for (const [gid, grp] of Object.entries(groups)) {
    if (grp.source === 'category' || isCategoryGroupId(gid)) {
      candidates.set(gid, grp);
      continue;
    }
    const kept = grp.memberIds.filter((id) => !removedIds.has(id));
    candidates.set(gid, kept.length === grp.memberIds.length ? grp : { ...grp, memberIds: kept });
  }

  // Keep every category group + every user group that still has direct members OR a surviving child subgroup
  const keptIds = new Set<string>();
  for (const [gid, grp] of candidates.entries()) {
    if (grp.source === 'category' || isCategoryGroupId(gid) || grp.memberIds.length > 0) {
      keptIds.add(gid);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const [gid, grp] of candidates.entries()) {
      if (keptIds.has(gid)) continue;
      for (const kid of keptIds) {
        if (candidates.get(kid)?.parentGroupId === gid) {
          keptIds.add(gid);
          changed = true;
          break;
        }
      }
    }
  }

  const nextGroups: Record<string, ElementGroup> = {};
  for (const gid of keptIds) {
    nextGroups[gid] = candidates.get(gid)!;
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
  let lastSaveErrorToastAt = 0;
  let beforeUnloadListener: (() => void) | null = null;
  let toastSeq = 0;

  // Per-store local registry for portable/offline mode and unit tests
  const localBlueprints = new Map<string, BuildingBlueprint>();
  const localStates = new Map<string, StudioState>();
  const localReferences = new Map<string, string>();
  let baseReferenceFallback: string | null = null;

  // Per-store in-memory LRU cache of server /api/buildings/:slug responses
  interface CachedBuildingResponse {
    blueprint: BuildingBlueprint;
    studioState: StudioState;
    textures: string[];
    assets: string[];
    referenceUrl: string | null;
  }
  const MAX_CLIENT_BUILDING_CACHE = 12;
  const buildingResponseCache = new Map<string, CachedBuildingResponse>();
  let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
  let loadBuildingSeq = 0;
  let activeLoadAbortController: AbortController | null = null;

  const abortInFlightLoad = () => {
    loadBuildingSeq++;
    if (activeLoadAbortController) {
      activeLoadAbortController.abort();
      activeLoadAbortController = null;
    }
  };

  const cacheBuildingResponse = (slug: string, entry: CachedBuildingResponse) => {
    if (buildingResponseCache.has(slug)) {
      buildingResponseCache.delete(slug);
    } else if (buildingResponseCache.size >= MAX_CLIENT_BUILDING_CACHE) {
      const oldest = buildingResponseCache.keys().next().value;
      if (oldest !== undefined) buildingResponseCache.delete(oldest);
    }
    buildingResponseCache.set(slug, entry);
  };

  const invalidateBuildingResponseCache = (slug?: string) => {
    if (slug) buildingResponseCache.delete(slug);
    else buildingResponseCache.clear();
  };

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

    const loadBundledAndStoredBuildings = async () => {
      localBlueprints.clear();
      localStates.clear();
      localReferences.clear();

      const bundledEntries = await loadBundledBuildingsData();
      for (const entry of bundledEntries) {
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

      const patch: Partial<StudioStoreState> = { studioState: nextState };
      if (nextRef !== prevRef) patch.referenceUrl = nextRef;

      // Refresh fallback usedMaterialSlots when elements/overrides/groups/detail changed
      if (
        nextState.userAddedElements !== current.userAddedElements ||
        nextState.elementOverrides !== current.elementOverrides ||
        nextState.groups !== current.groups ||
        nextState.detailLevel !== current.detailLevel
      ) {
        const derived = deriveUsedMaterialSlotsFromData(get().blueprint, nextState);
        patch.usedMaterialSlots = derived.slots;
        patch.materialSlotCounts = derived.counts;
      }

      set(patch);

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
              const parsedBp = BuildingBlueprintSchema.safeParse(data.blueprint);
              const parsedState = StudioStateSchema.safeParse(data.studioState);
              if (parsedBp.success && parsedState.success) {
                const derived = deriveUsedMaterialSlotsFromData(parsedBp.data, parsedState.data);
                set({
                  blueprint: parsedBp.data,
                  studioState: parsedState.data,
                  usedMaterialSlots: derived.slots,
                  materialSlotCounts: derived.counts,
                });
              } else if (parsedState.success) {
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
                const msgSlug = typeof msg.slug === 'string' ? msg.slug : null;
                if (msgSlug) {
                  invalidateBuildingResponseCache(msgSlug);
                }
                const parsedBp = BuildingBlueprintSchema.safeParse(msg.blueprint);
                const parsedStudio = StudioStateSchema.safeParse(msg.studioState);
                if (!parsedBp.success) break;
                const incomingBp = parsedBp.data;
                const incomingState = parsedStudio.success
                  ? parsedStudio.data
                  : createDefaultStudioState(incomingBp);
                if (incomingBp.slug !== msgSlug) {
                  invalidateBuildingResponseCache(incomingBp.slug);
                }

                const currentSlug = get().activeSlug;
                if (!currentSlug || currentSlug === msg.slug) {
                  const prevSel = get().selectedElementId;
                  const prevSelIds = get().selectedElementIds;
                  const prevGrpIds = get().selectedGroupIds.length > 0
                    ? get().selectedGroupIds
                    : (get().selectedGroupId ? [get().selectedGroupId!] : []);
                  const allIds = new Set([
                    ...incomingBp.elements.map((e) => e.id),
                    ...incomingState.userAddedElements.map((e) => e.id),
                  ]);
                  const nextRef = resolveEffectiveReferenceUrl(
                    incomingBp,
                    incomingState,
                    typeof msg.referenceUrl === 'string' ? msg.referenceUrl : baseReferenceFallback,
                  );
                  const effectiveIncoming = resolveEffectiveGroups(incomingBp, incomingState);
                  const validSelIds = prevSelIds.filter((id) => allIds.has(id));
                  const validGrpIds = prevGrpIds.filter((gid) => Boolean(effectiveIncoming.groups[gid]));
                  const validGrpId = validGrpIds.length === 1 ? validGrpIds[0] : null;
                  const groupUnionMembers =
                    validGrpIds.length > 0
                      ? Array.from(
                          new Set(
                            validGrpIds.flatMap((gid) =>
                              collectAllGroupMemberIds(gid, effectiveIncoming.groups),
                            ),
                          ),
                        )
                      : validSelIds;
                  const derived = deriveUsedMaterialSlotsFromData(incomingBp, incomingState);
                  set({
                    activeSlug: incomingBp.slug,
                    blueprint: incomingBp,
                    studioState: incomingState,
                    referenceUrl: nextRef,
                    usedMaterialSlots: derived.slots,
                    materialSlotCounts: derived.counts,
                    selectedGroupId: validGrpId,
                    selectedGroupIds: validGrpIds,
                    selectedElementIds: groupUnionMembers,
                    selectedElementId:
                      validGrpIds.length > 0
                        ? null
                        : prevSel && allIds.has(prevSel)
                          ? prevSel
                          : (validSelIds[validSelIds.length - 1] ?? null),
                    selectionAnchorId:
                      validGrpIds.length > 0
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
                const msgSlug = typeof msg.slug === 'string' ? msg.slug : null;
                if (msgSlug !== get().activeSlug) {
                  if (msgSlug) invalidateBuildingResponseCache(msgSlug);
                  break;
                }
                if (batchSnapshot !== null || inFlightSaves > 0) {
                  if (msgSlug) invalidateBuildingResponseCache(msgSlug);
                  break;
                }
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
                  if (msgSlug) {
                    const cached = buildingResponseCache.get(msgSlug);
                    if (cached) {
                      cacheBuildingResponse(msgSlug, {
                        ...cached,
                        studioState: parsed.data,
                      });
                    }
                  }
                  set({ studioState: parsed.data, referenceUrl: nextRef });
                }
                break;
              }
              case 'asset_updated': {
                const msgSlug = typeof msg.slug === 'string' ? msg.slug : null;
                const kind =
                  msg.kind === 'asset' || msg.kind === 'texture' ? msg.kind : undefined;
                const file = typeof msg.file === 'string' ? msg.file : undefined;
                if (!msgSlug) break;

                invalidateBuildingResponseCache(msgSlug);
                const subDir =
                  kind === 'asset' ? 'assets' : kind === 'texture' ? 'textures' : '';
                const urlPrefix = subDir
                  ? `/api/buildings/${msgSlug}/${subDir}${file ? `/${file}` : ''}`
                  : `/api/buildings/${msgSlug}/`;

                const ctrl = get().sceneController;
                if (ctrl?.invalidateAssetCaches) {
                  ctrl.invalidateAssetCaches(urlPrefix);
                } else {
                  if (kind !== 'texture') {
                    (clearParsedGltfCache as (prefix?: string) => void)(urlPrefix);
                  }
                  if (kind !== 'asset') {
                    (clearPBRImageCache as (prefix?: string) => void)(urlPrefix);
                  }
                }

                if (msgSlug === get().activeSlug) {
                  set({ pbrPreviews: {}, pbrPreviewTextureUrls: {} });
                  void get().loadBuilding(msgSlug);
                  get().pushToast(
                    'info',
                    kind === 'texture'
                      ? `Текстура ${file ?? ''} обновлена`
                      : `Ассет ${file ?? ''} обновлён`,
                  );
                }
                break;
              }
              case 'buildings_updated': {
                const deletedSlug =
                  typeof msg.deletedSlug === 'string' ? msg.deletedSlug : null;
                if (deletedSlug) {
                  invalidateBuildingResponseCache(deletedSlug);
                }
                const nextBuildings: BuildingSummary[] = Array.isArray(msg.buildings)
                  ? msg.buildings
                  : get().buildings.filter((b) => b.slug !== deletedSlug);
                set({ buildings: nextBuildings });
                if (deletedSlug && deletedSlug === get().activeSlug) {
                  const fallbackSlug =
                    (typeof msg.activeSlug === 'string' && msg.activeSlug) ||
                    nextBuildings[0]?.slug ||
                    null;
                  if (fallbackSlug) {
                    void get().loadBuilding(fallbackSlug);
                  }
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

    const enterPortableMode = async () => {
      bridgeEnabled = false;
      set((s) => ({
        portableMode: true,
        bridgeStatus: { ...s.bridgeStatus, connected: false, wsConnected: false },
        errorMessage: null,
      }));
      await loadBundledAndStoredBuildings();

      const storage = getSafeStorage();
      const lastSlug = storage?.getItem(STORAGE_ACTIVE_SLUG_KEY) ?? null;
      const targetSlug =
        (lastSlug && localBlueprints.has(lastSlug) ? lastSlug : null) ??
        (localBlueprints.has('goldshire-inn-poly') ? 'goldshire-inn-poly' : null) ??
        (localBlueprints.has('timber-belfry') ? 'timber-belfry' : null) ??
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
      selectionAnchorId: null,
      selectedGroupId: null,
      selectedGroupIds: [],
      clearSelectionSeq: 0,
      hoveredElementId: null,
      usedMaterialSlots: [],
      materialSlotCounts: {},
      hoveredMaterialSlot: null,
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
      polygonBuilderOpen: false,
      showViewfinder: false,
      exportOptions: loadInitialExportOptions(),
      pbrPreviews: {},
      pbrPreviewTextureUrls: {},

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
        abortInFlightLoad();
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

        const storage = getSafeStorage();
        if (storage && get().portableMode) {
          try {
            storage.setItem(STORAGE_ACTIVE_SLUG_KEY, validatedBp.slug);
          } catch {
            // ignore storage failure
          }
        }
        get().sceneController?.setAvailableTextures?.(null, []);

        const derived = deriveUsedMaterialSlotsFromData(validatedBp, validatedState);
        set({
          buildings: nextBuildings,
          activeSlug: validatedBp.slug,
          blueprint: validatedBp,
          studioState: validatedState,
          referenceUrl: effectiveRef,
          referencePreviewOpen: Boolean(effectiveRef),
          usedMaterialSlots: derived.slots,
          materialSlotCounts: derived.counts,
          hoveredMaterialSlot: null,
          pbrPreviews: {},
          pbrPreviewTextureUrls: {},
          selectedElementId: null,
          selectedElementIds: [],
          selectionAnchorId: null,
          selectedGroupId: null,
          selectedGroupIds: [],
          hoveredElementId: null,
          historyPast: [],
          historyFuture: [],
          canUndo: false,
          canRedo: false,
          isLoading: false,
          errorMessage: null,
        });
      },

      initBridge: async () => {
        disposed = false;
        set({ isLoading: true, errorMessage: null });

        if (
          !beforeUnloadListener &&
          typeof window !== 'undefined' &&
          typeof window.addEventListener === 'function'
        ) {
          beforeUnloadListener = () => {
            if (saveTimer === null) return;
            clearTimeout(saveTimer);
            saveTimer = null;
            const slug = get().activeSlug;
            const st = get().studioState;
            if (!slug || !st) return;
            if (get().portableMode) {
              persistPortableState(slug, st);
              return;
            }
            if (!bridgeEnabled || typeof fetch !== 'function') return;
            const payload: StudioState = {
              ...st,
              updatedAt: st.updatedAt ?? new Date().toISOString(),
            };
            void fetch(`/api/buildings/${encodeURIComponent(slug)}/studio-state`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
              keepalive: true,
            }).catch(() => {});
          };
          window.addEventListener('beforeunload', beforeUnloadListener);
        }

        const isFileProtocol =
          typeof window !== 'undefined' && window.location.protocol === 'file:';

        if (IS_PORTABLE_BUILD || isFileProtocol) {
          await enterPortableMode();
          set({ isLoading: false });
          return;
        }

        bridgeEnabled = true;

        try {
          const applyStatusPayload = (statusData: Record<string, unknown>) => {
            set((s) => ({
              bridgeStatus: {
                ...s.bridgeStatus,
                connected: true,
                connectedClients:
                  typeof statusData.connectedClients === 'number'
                    ? statusData.connectedClients
                    : 0,
                activeSlug:
                  typeof statusData.activeSlug === 'string' ? statusData.activeSlug : null,
                bridgeUrl:
                  typeof statusData.bridgeUrl === 'string'
                    ? statusData.bridgeUrl
                    : s.bridgeStatus.bridgeUrl,
                mcpCommand:
                  typeof statusData.mcpCommand === 'string'
                    ? statusData.mcpCommand
                    : s.bridgeStatus.mcpCommand,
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
          };

          const bootstrapRes = await fetch('/api/bootstrap').catch(() => null);
          if (bootstrapRes && bootstrapRes.ok) {
            const data = await bootstrapRes.json();
            set({ portableMode: false });
            if (data.status && typeof data.status === 'object') {
              applyStatusPayload(data.status as Record<string, unknown>);
            }
            const buildings: BuildingSummary[] = Array.isArray(data.buildings)
              ? data.buildings
              : [];
            set({ buildings });

            if (data.activeBuilding && data.activeBuilding.blueprint) {
              const ab = data.activeBuilding;
              const bp = parseTrustedServerBlueprint(ab.blueprint);
              const st = ab.studioState
                ? StudioStateSchema.parse(ab.studioState)
                : createDefaultStudioState(bp);
              const serverRef: string | null =
                typeof ab.referenceUrl === 'string' && ab.referenceUrl.length > 0
                  ? ab.referenceUrl
                  : null;
              const abTextures: string[] = Array.isArray(ab.textures) ? ab.textures : [];
              const abAssets: string[] = Array.isArray(ab.assets) ? ab.assets : [];
              cacheBuildingResponse(bp.slug, {
                blueprint: bp,
                studioState: st,
                textures: abTextures,
                assets: abAssets,
                referenceUrl: serverRef,
              });
              baseReferenceFallback = serverRef;
              const effectiveRef = resolveEffectiveReferenceUrl(bp, st, serverRef);
              batchSnapshot = null;
              batchDirty = false;
              const derived = deriveUsedMaterialSlotsFromData(bp, st);
              get().sceneController?.setAvailableTextures?.(bp.slug, abTextures);
              set({
                activeSlug: bp.slug,
                blueprint: bp,
                studioState: st,
                textures: abTextures,
                assets: abAssets,
                referenceUrl: effectiveRef,
                referencePreviewOpen: Boolean(effectiveRef),
                usedMaterialSlots: derived.slots,
                materialSlotCounts: derived.counts,
                hoveredMaterialSlot: null,
                pbrPreviews: {},
                pbrPreviewTextureUrls: {},
                selectedElementId: null,
                selectedElementIds: [],
                selectionAnchorId: null,
                selectedGroupId: null,
                selectedGroupIds: [],
                hoveredElementId: null,
                historyPast: [],
                historyFuture: [],
                canUndo: false,
                canRedo: false,
              });
              sendWs({ type: 'active_building', slug: bp.slug });
            } else {
              const targetSlug =
                get().bridgeStatus.activeSlug ??
                (buildings.find((b) => b.slug === 'goldshire-inn-poly')?.slug ??
                  buildings.find((b) => b.slug === 'timber-belfry')?.slug ??
                  buildings[0]?.slug ??
                  null);
              if (targetSlug) {
                await get().loadBuilding(targetSlug);
              } else if (!get().blueprint) {
                await enterPortableMode();
                return;
              }
            }

            connectWebSocket();
            if (!disposed && buildings.length > 1 && typeof window !== 'undefined') {
              if (prefetchTimer) clearTimeout(prefetchTimer);
              prefetchTimer = setTimeout(() => {
                prefetchTimer = null;
                if (disposed || get().portableMode || !bridgeEnabled) return;
                const current = get().activeSlug;
                const nextSummary = buildings.find((b) => b.slug !== current);
                if (!nextSummary || buildingResponseCache.has(nextSummary.slug)) return;
                fetch(`/api/buildings/${encodeURIComponent(nextSummary.slug)}`)
                  .then((r) => (r.ok ? r.json() : null))
                  .then((nextData) => {
                    if (disposed || !nextData?.blueprint) return;
                    if (buildingResponseCache.has(nextSummary.slug)) return;
                    const nBp = parseTrustedServerBlueprint(nextData.blueprint);
                    const nSt = nextData.studioState
                      ? StudioStateSchema.parse(nextData.studioState)
                      : createDefaultStudioState(nBp);
                    cacheBuildingResponse(nBp.slug, {
                      blueprint: nBp,
                      studioState: nSt,
                      textures: Array.isArray(nextData.textures) ? nextData.textures : [],
                      assets: Array.isArray(nextData.assets) ? nextData.assets : [],
                      referenceUrl:
                        typeof nextData.referenceUrl === 'string' &&
                        nextData.referenceUrl.length > 0
                          ? nextData.referenceUrl
                          : null,
                    });
                  })
                  .catch(() => {});
              }, 900);
            }
            return;
          }

          const [statusRes, listRes] = await Promise.all([
            fetch('/api/status'),
            fetch('/api/buildings'),
          ]);

          if (!listRes.ok && !statusRes.ok) {
            await enterPortableMode();
            return;
          }

          set({ portableMode: false });

          if (statusRes.ok) {
            const statusData = await statusRes.json();
            applyStatusPayload(statusData as Record<string, unknown>);
          }

          let buildings: BuildingSummary[] = [];
          if (listRes.ok) {
            const listData = await listRes.json();
            buildings = Array.isArray(listData.buildings) ? listData.buildings : [];
            set({ buildings });
          }

          const targetSlug =
            get().bridgeStatus.activeSlug ??
            (buildings.find((b) => b.slug === 'goldshire-inn-poly')?.slug ??
              buildings.find((b) => b.slug === 'timber-belfry')?.slug ??
              buildings[0]?.slug ??
              null);

          if (targetSlug) {
            await get().loadBuilding(targetSlug);
          } else if (!get().blueprint) {
            await enterPortableMode();
            return;
          }

          connectWebSocket();
        } catch {
          await enterPortableMode();
        } finally {
          set({ isLoading: false });
        }
      },

      disposeBridge: () => {
        disposed = true;
        abortInFlightLoad();
        if (
          beforeUnloadListener &&
          typeof window !== 'undefined' &&
          typeof window.removeEventListener === 'function'
        ) {
          window.removeEventListener('beforeunload', beforeUnloadListener);
          beforeUnloadListener = null;
        }
        if (prefetchTimer) {
          clearTimeout(prefetchTimer);
          prefetchTimer = null;
        }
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
        const requestId = ++loadBuildingSeq;
        if (activeLoadAbortController) {
          activeLoadAbortController.abort();
          activeLoadAbortController = null;
        }

        const prevSlug = get().activeSlug;
        if (get().portableMode || !bridgeEnabled) {
          if (saveTimer !== null) {
            clearTimeout(saveTimer);
            saveTimer = null;
            const prevSt = get().studioState;
            if (prevSlug && prevSlug !== slug && prevSt) {
              persistPortableState(prevSlug, prevSt);
            }
          }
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

        // Flush pending autosave for the outgoing building (or cancel stale timer on reload)
        if (saveTimer !== null) {
          clearTimeout(saveTimer);
          saveTimer = null;
          if (prevSlug && prevSlug !== slug) {
            const prevSt = get().studioState;
            if (prevSt) {
              const cachedPrev = buildingResponseCache.get(prevSlug);
              if (cachedPrev) {
                cacheBuildingResponse(prevSlug, { ...cachedPrev, studioState: prevSt });
              }
            }
            void get().saveStudioStateNow();
          }
        }

        const cached = buildingResponseCache.get(slug);
        if (cached) {
          cacheBuildingResponse(slug, cached);
          const effectiveRef = resolveEffectiveReferenceUrl(
            cached.blueprint,
            cached.studioState,
            cached.referenceUrl,
          );
          baseReferenceFallback = cached.referenceUrl;
          batchSnapshot = null;
          batchDirty = false;
          const derived = deriveUsedMaterialSlotsFromData(cached.blueprint, cached.studioState);
          get().sceneController?.setAvailableTextures?.(cached.blueprint.slug, cached.textures);
          set({
            activeSlug: cached.blueprint.slug,
            blueprint: cached.blueprint,
            studioState: cached.studioState,
            textures: cached.textures,
            assets: cached.assets,
            referenceUrl: effectiveRef,
            referencePreviewOpen: Boolean(effectiveRef),
            usedMaterialSlots: derived.slots,
            materialSlotCounts: derived.counts,
            hoveredMaterialSlot: null,
            pbrPreviews: {},
            pbrPreviewTextureUrls: {},
            selectedElementId: null,
            selectedElementIds: [],
            selectionAnchorId: null,
            selectedGroupId: null,
            selectedGroupIds: [],
            hoveredElementId: null,
            historyPast: [],
            historyFuture: [],
            canUndo: false,
            canRedo: false,
            isLoading: false,
            errorMessage: null,
          });
          sendWs({ type: 'active_building', slug: cached.blueprint.slug });
          return true;
        }

        const controller = new AbortController();
        activeLoadAbortController = controller;
        set({ isLoading: true, errorMessage: null });
        try {
          const res = await fetch(`/api/buildings/${encodeURIComponent(slug)}`, {
            signal: controller.signal,
          });
          if (requestId !== loadBuildingSeq) {
            if (activeLoadAbortController === controller) activeLoadAbortController = null;
            return false;
          }
          if (!res.ok) {
            throw new Error(`Не удалось загрузить здание «${slug}» (HTTP ${res.status})`);
          }
          const data = await res.json();
          if (requestId !== loadBuildingSeq) {
            if (activeLoadAbortController === controller) activeLoadAbortController = null;
            return false;
          }
          const bp = parseTrustedServerBlueprint(data.blueprint);
          const st = data.studioState
            ? StudioStateSchema.parse(data.studioState)
            : createDefaultStudioState(bp);
          const serverRef: string | null =
            typeof data.referenceUrl === 'string' && data.referenceUrl.length > 0
              ? data.referenceUrl
              : null;
          const texturesList: string[] = Array.isArray(data.textures) ? data.textures : [];
          const assetsList: string[] = Array.isArray(data.assets) ? data.assets : [];

          if (activeLoadAbortController === controller) {
            activeLoadAbortController = null;
          }

          cacheBuildingResponse(bp.slug, {
            blueprint: bp,
            studioState: st,
            textures: texturesList,
            assets: assetsList,
            referenceUrl: serverRef,
          });

          baseReferenceFallback = serverRef;
          const effectiveRef = resolveEffectiveReferenceUrl(bp, st, serverRef);

          batchSnapshot = null;
          batchDirty = false;
          const derived = deriveUsedMaterialSlotsFromData(bp, st);
          get().sceneController?.setAvailableTextures?.(bp.slug, texturesList);
          set({
            activeSlug: bp.slug,
            blueprint: bp,
            studioState: st,
            textures: texturesList,
            assets: assetsList,
            referenceUrl: effectiveRef,
            referencePreviewOpen: Boolean(effectiveRef),
            usedMaterialSlots: derived.slots,
            materialSlotCounts: derived.counts,
            hoveredMaterialSlot: null,
            pbrPreviews: {},
            pbrPreviewTextureUrls: {},
            selectedElementId: null,
            selectedElementIds: [],
            selectionAnchorId: null,
            selectedGroupId: null,
            selectedGroupIds: [],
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
          if (activeLoadAbortController === controller) {
            activeLoadAbortController = null;
          }
          if (requestId !== loadBuildingSeq || (err instanceof Error && err.name === 'AbortError')) {
            return false;
          }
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
            invalidateBuildingResponseCache(nextBp.slug);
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

      deleteBuilding: async (slug) => {
        const list = get().buildings;
        if (list.length <= 1) {
          const error = 'Нельзя удалить последнее здание';
          get().pushToast('warning', error);
          return { ok: false, error };
        }

        const targetSummary = list.find((b) => b.slug === slug);
        const targetLabel = targetSummary?.name ?? slug;

        if (saveTimer !== null && get().activeSlug === slug) {
          clearTimeout(saveTimer);
          saveTimer = null;
        }

        if (get().portableMode || !bridgeEnabled) {
          if (!localBlueprints.has(slug)) {
            const error = `Здание «${slug}» не найдено`;
            get().pushToast('error', error);
            return { ok: false, error };
          }
          localBlueprints.delete(slug);
          localStates.delete(slug);
          localReferences.delete(slug);

          if (get().portableMode) {
            const savedBps = readStorageJson<Record<string, BuildingBlueprint>>(
              STORAGE_BUILDINGS_KEY,
              {},
            );
            delete savedBps[slug];
            writeStorageJson(STORAGE_BUILDINGS_KEY, savedBps);

            const savedSts = readStorageJson<Record<string, StudioState>>(STORAGE_STATES_KEY, {});
            delete savedSts[slug];
            writeStorageJson(STORAGE_STATES_KEY, savedSts);
          }

          syncLocalBuildingsList();
          if (get().activeSlug === slug) {
            const nextSlug = localBlueprints.keys().next().value ?? null;
            if (nextSlug) {
              await get().loadBuilding(nextSlug);
            }
          }
          get().pushToast('success', `Здание «${targetLabel}» удалено`);
          return { ok: true };
        }

        try {
          const res = await fetch(`/api/buildings/${encodeURIComponent(slug)}`, {
            method: 'DELETE',
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(body.error || `HTTP ${res.status}`);
          }

          invalidateBuildingResponseCache(slug);
          const nextBuildings: BuildingSummary[] = Array.isArray(body.buildings)
            ? body.buildings
            : get().buildings.filter((b) => b.slug !== slug);
          set({ buildings: nextBuildings });

          if (get().activeSlug === slug) {
            const nextSlug = nextBuildings[0]?.slug ?? null;
            if (nextSlug) {
              await get().loadBuilding(nextSlug);
            }
          }

          get().pushToast('success', `Здание «${targetLabel}» удалено`);
          return { ok: true };
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          get().pushToast('error', `Не удалось удалить здание: ${error}`);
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

        invalidateBuildingResponseCache(slug);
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
            const curBp = get().blueprint;
            if (curBp && curBp.slug === slug) {
              const savedSt = body?.studioState
                ? (StudioStateSchema.safeParse(body.studioState).data ?? payload)
                : payload;
              cacheBuildingResponse(slug, {
                blueprint: curBp,
                studioState: savedSt,
                textures: get().textures,
                assets: get().assets,
                referenceUrl: baseReferenceFallback,
              });
            }
            set({ lastSavedAt: new Date().toISOString() });
          } else {
            const now = Date.now();
            if (now - lastSaveErrorToastAt > 5000) {
              lastSaveErrorToastAt = now;
              get().pushToast(
                'warning',
                `Не удалось сохранить правки (HTTP ${res.status})`,
              );
            }
          }
        } catch {
          const now = Date.now();
          if (now - lastSaveErrorToastAt > 5000) {
            lastSaveErrorToastAt = now;
            get().pushToast(
              'warning',
              'Нет связи с сервером: автосохранение не выполнено',
            );
          }
        } finally {
          inFlightSaves = Math.max(0, inFlightSaves - 1);
          if (inFlightSaves === 0) {
            set({ isSaving: false });
          }
        }
      },

      registerSceneController: (controller) => {
        set({ sceneController: controller });
        if (controller) {
          const { activeSlug, textures, portableMode } = get();
          controller.setAvailableTextures?.(portableMode ? null : activeSlug, textures);
        }
      },

      setSelectedElement: (id) =>
        set({
          selectedElementId: id,
          selectedElementIds: id ? [id] : [],
          selectionAnchorId: id,
          selectedGroupId: null,
          selectedGroupIds: [],
        }),
      toggleSelectElement: (id) => {
        const state = get();
        let baseIds = state.selectedElementIds;
        if (state.selectedGroupId || state.selectedGroupIds.length > 0) {
          const eff = resolveEffectiveGroups(state.blueprint, state.studioState);
          const gids =
            state.selectedGroupIds.length > 0
              ? state.selectedGroupIds
              : state.selectedGroupId
                ? [state.selectedGroupId]
                : [];
          baseIds = Array.from(
            new Set(
              gids.flatMap((gid) =>
                eff.groups[gid] ? collectAllGroupMemberIds(gid, eff.groups) : [],
              ),
            ),
          );
        }
        const exists = baseIds.includes(id);
        const nextIds = exists
          ? baseIds.filter((item) => item !== id)
          : [...baseIds, id];
        const nextActive = nextIds.length > 0 ? nextIds[nextIds.length - 1] : null;
        set({
          selectedGroupId: null,
          selectedGroupIds: [],
          selectedElementIds: nextIds,
          selectedElementId: nextActive,
          selectionAnchorId: exists ? nextActive : id,
        });
      },
      selectElementRange: (targetId, orderedVisibleIds, opts) => {
        const targetIdx = orderedVisibleIds.indexOf(targetId);
        if (targetIdx === -1) {
          get().setSelectedElement(targetId);
          return;
        }
        const state = get();
        let anchorId: string | null = null;
        if (state.selectionAnchorId && orderedVisibleIds.includes(state.selectionAnchorId)) {
          anchorId = state.selectionAnchorId;
        } else if (state.selectedElementId && orderedVisibleIds.includes(state.selectedElementId)) {
          anchorId = state.selectedElementId;
        } else {
          for (let i = state.selectedElementIds.length - 1; i >= 0; i--) {
            if (orderedVisibleIds.includes(state.selectedElementIds[i])) {
              anchorId = state.selectedElementIds[i];
              break;
            }
          }
        }

        if (!anchorId) {
          set({
            selectedGroupId: null,
            selectedGroupIds: [],
            selectedElementIds: [targetId],
            selectedElementId: targetId,
            selectionAnchorId: targetId,
          });
          return;
        }

        const anchorIdx = orderedVisibleIds.indexOf(anchorId);
        const lo = Math.min(anchorIdx, targetIdx);
        const hi = Math.max(anchorIdx, targetIdx);
        const rangeIds = orderedVisibleIds.slice(lo, hi + 1);

        let nextIds: string[];
        if (opts?.additive) {
          const baseSet = new Set(state.selectedElementIds);
          nextIds = [...state.selectedElementIds];
          for (const rid of rangeIds) {
            if (!baseSet.has(rid)) {
              baseSet.add(rid);
              nextIds.push(rid);
            }
          }
        } else {
          nextIds = rangeIds;
        }

        set({
          selectedGroupId: null,
          selectedGroupIds: [],
          selectedElementIds: nextIds,
          selectedElementId: targetId,
          selectionAnchorId: anchorId,
        });
      },
      setSelectedGroup: (groupId) => {
        if (!groupId) {
          set({
            selectedGroupId: null,
            selectedGroupIds: [],
            selectedElementIds: [],
            selectedElementId: null,
            selectionAnchorId: null,
          });
          return;
        }
        const eff = resolveEffectiveGroups(get().blueprint, get().studioState);
        if (!eff.groups[groupId]) return;
        set({
          selectedGroupId: groupId,
          selectedGroupIds: [groupId],
          selectedElementIds: collectAllGroupMemberIds(groupId, eff.groups),
          selectedElementId: null,
          selectionAnchorId: null,
        });
      },
      toggleSelectGroup: (groupId) => {
        const state = get();
        const eff = resolveEffectiveGroups(state.blueprint, state.studioState);
        if (!eff.groups[groupId]) return;
        const baseGroupIds =
          state.selectedGroupIds.length > 0
            ? state.selectedGroupIds
            : state.selectedGroupId
              ? [state.selectedGroupId]
              : [];
        const exists = baseGroupIds.includes(groupId);
        const nextGroupIds = exists
          ? baseGroupIds.filter((gid) => gid !== groupId)
          : [...baseGroupIds, groupId];
        if (nextGroupIds.length === 0) {
          set({
            selectedGroupId: null,
            selectedGroupIds: [],
            selectedElementIds: [],
            selectedElementId: null,
            selectionAnchorId: null,
          });
          return;
        }
        const memberUnion = Array.from(
          new Set(nextGroupIds.flatMap((gid) => collectAllGroupMemberIds(gid, eff.groups))),
        );
        set({
          selectedGroupIds: nextGroupIds,
          selectedGroupId: nextGroupIds.length === 1 ? nextGroupIds[0] : null,
          selectedElementIds: memberUnion,
          selectedElementId: null,
          selectionAnchorId: null,
        });
      },
      selectGroupRange: (targetGroupId, orderedGroupIds) => {
        const targetIdx = orderedGroupIds.indexOf(targetGroupId);
        if (targetIdx === -1) {
          get().setSelectedGroup(targetGroupId);
          return;
        }
        const state = get();
        const eff = resolveEffectiveGroups(state.blueprint, state.studioState);
        const baseGroupIds =
          state.selectedGroupIds.length > 0
            ? state.selectedGroupIds
            : state.selectedGroupId
              ? [state.selectedGroupId]
              : [];
        let anchorGid: string | null = null;
        for (let i = baseGroupIds.length - 1; i >= 0; i--) {
          if (orderedGroupIds.includes(baseGroupIds[i])) {
            anchorGid = baseGroupIds[i];
            break;
          }
        }
        if (!anchorGid) {
          get().setSelectedGroup(targetGroupId);
          return;
        }
        const anchorIdx = orderedGroupIds.indexOf(anchorGid);
        const lo = Math.min(anchorIdx, targetIdx);
        const hi = Math.max(anchorIdx, targetIdx);
        const nextGroupIds = orderedGroupIds
          .slice(lo, hi + 1)
          .filter((gid) => Boolean(eff.groups[gid]));
        if (nextGroupIds.length === 0) return;
        const memberUnion = Array.from(
          new Set(nextGroupIds.flatMap((gid) => collectAllGroupMemberIds(gid, eff.groups))),
        );
        set({
          selectedGroupIds: nextGroupIds,
          selectedGroupId: nextGroupIds.length === 1 ? nextGroupIds[0] : null,
          selectedElementIds: memberUnion,
          selectedElementId: null,
          selectionAnchorId: null,
        });
      },
      clearSelection: () =>
        set((state) => ({
          selectedElementId: null,
          selectedElementIds: [],
          selectionAnchorId: null,
          selectedGroupId: null,
          selectedGroupIds: [],
          clearSelectionSeq: state.clearSelectionSeq + 1,
        })),
      setHoveredElement: (id) => set({ hoveredElementId: id }),
      setUsedMaterials: (slots, counts) =>
        set({ usedMaterialSlots: slots, materialSlotCounts: counts }),
      setHoveredMaterialSlot: (slot) => {
        if (get().hoveredMaterialSlot === slot) return;
        set({ hoveredMaterialSlot: slot });
      },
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
      setPolygonBuilderOpen: (open) => set({ polygonBuilderOpen: open }),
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

      setPBRPreviews: (targetKey, previews, textureUrl) =>
        set((s) => ({
          pbrPreviews: { ...s.pbrPreviews, [targetKey]: previews },
          ...(textureUrl
            ? {
                pbrPreviewTextureUrls: {
                  ...s.pbrPreviewTextureUrls,
                  [targetKey]: textureUrl,
                },
              }
            : {}),
        })),

      requestPBRPreviews: (targetKey, textureUrl) => {
        const prevUrl = get().pbrPreviewTextureUrls[targetKey];
        if (prevUrl !== textureUrl) {
          set((s) => {
            const nextPreviews = { ...s.pbrPreviews };
            delete nextPreviews[targetKey];
            return {
              pbrPreviews: nextPreviews,
              pbrPreviewTextureUrls: {
                ...s.pbrPreviewTextureUrls,
                [targetKey]: textureUrl,
              },
            };
          });
        }
        const ctrl = get().sceneController;
        if (ctrl?.requestPBRPreviews) {
          void ctrl.requestPBRPreviews(targetKey, textureUrl);
        }
      },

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
              const cachedRef = buildingResponseCache.get(slug);
              if (cachedRef) {
                cacheBuildingResponse(slug, { ...cachedRef, referenceUrl: url });
              }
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
          const cachedRef = buildingResponseCache.get(slug);
          if (cachedRef) {
            cacheBuildingResponse(slug, { ...cachedRef, referenceUrl: null });
          }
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
        const effAfter = resolveEffectiveGroups(state.blueprint, state.studioState);
        const nextSelIds = state.selectedElementIds.filter((id) => id !== elementId);
        const nextGrpIds =
          state.selectedGroupIds.length > 0
            ? state.selectedGroupIds.filter((gid) => Boolean(effAfter.groups[gid]))
            : state.selectedGroupId && effAfter.groups[state.selectedGroupId]
              ? [state.selectedGroupId]
              : [];
        const nextGrpId = nextGrpIds.length === 1 ? nextGrpIds[0] : null;
        const nextPrimary =
          nextGrpIds.length > 0
            ? null
            : nextSelIds.length > 0
              ? nextSelIds[nextSelIds.length - 1]
              : null;
        set({
          selectedGroupId: nextGrpId,
          selectedGroupIds: nextGrpIds,
          selectedElementIds:
            nextGrpIds.length > 0
              ? Array.from(
                  new Set(
                    nextGrpIds.flatMap((gid) =>
                      collectAllGroupMemberIds(gid, effAfter.groups),
                    ),
                  ),
                )
              : nextSelIds,
          selectedElementId: nextPrimary,
          selectionAnchorId:
            state.selectionAnchorId === elementId ? nextPrimary : state.selectionAnchorId,
          ...(state.hoveredElementId === elementId ? { hoveredElementId: null } : {}),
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

        const ancestorChain = userGroupId
          ? getGroupAncestorChain(userGroupId, merged.groups)
          : [];
        const worldTRS =
          ancestorChain.length > 0
            ? composeGroupChainElementTransform(
                {
                  position: effectivePosition,
                  rotation: effectiveRotation,
                  scale: effectiveScale,
                },
                ancestorChain,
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

        set({
          selectedElementId: newId,
          selectedElementIds: [newId],
          selectionAnchorId: newId,
          selectedGroupId: null,
          selectedGroupIds: [],
        });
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
          selectionAnchorId: parsed.id,
          selectedGroupId: null,
          selectedGroupIds: [],
        });
        return parsed.id;
      },

      convertElementToPolygonMesh: (elementId) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return null;

        const merged = mergeBlueprintWithStudioState(bp, st);
        const source = merged.elements.find((e) => e.id === elementId && !e.isDeleted);
        if (!source) return null;

        if (
          source.type === 'polygon_mesh' ||
          source.type === 'water_surface' ||
          source.type === 'energy_vfx' ||
          source.type === 'light_glow' ||
          source.type === 'particle_vfx' ||
          source.type === 'glb_mesh' ||
          source.type === 'foliage_scatter'
        ) {
          get().pushToast(
            'warning',
            'Этот тип элемента нельзя конвертировать в полигоны',
          );
          return null;
        }

        // Build local-space geometry (zero TRS, keeping deform & detailLevel)
        const dummyMaterials = new Map<MaterialSlotName, THREE.MeshStandardMaterial>();
        const localObj = buildElementObject(
          {
            ...source,
            effectivePosition: [0, 0, 0],
            effectiveRotation: [0, 0, 0],
            effectiveScale: [1, 1, 1],
          },
          {
            detailLevel: merged.detailLevel,
            palette: merged.palette,
            materialOverrides: merged.materialOverrides,
            materials: {
              getMaterial: (slot) => {
                let mat = dummyMaterials.get(slot);
                if (!mat) {
                  mat = new THREE.MeshStandardMaterial();
                  mat.userData.slot = slot;
                  dummyMaterials.set(slot, mat);
                }
                return mat;
              },
            },
          },
        );

        const primarySlot = getPrimaryMaterialSlot(source) ?? 'wall';
        const polyParams = extractPolygonMeshDataFromObject(localObj, primarySlot, 5000);
        disposeObject3D(localObj);
        for (const m of dummyMaterials.values()) m.dispose();

        if (!polyParams) {
          get().pushToast(
            'warning',
            'Слишком сложная геометрия (> 5000 граней) или нет полигонов для конвертации',
          );
          return null;
        }

        const existingIds = new Set<string>([
          ...bp.elements.map((e) => e.id),
          ...st.userAddedElements.map((e) => e.id),
        ]);
        const newId = generateUniqueElementId(`${source.id}-poly`, existingIds);

        // Preserve element-local effective TRS and groupId directly so parent/category
        // group transforms are NEVER double-applied and group hierarchy stays intact!
        const rawEl =
          bp.elements.find((e) => e.id === elementId) ??
          st.userAddedElements.find((e) => e.id === elementId);

        const polyElement = BlueprintElementSchema.parse({
          id: newId,
          name: `${source.name} (полигоны)`,
          type: 'polygon_mesh',
          category: source.category,
          minDetail: source.minDetail,
          ...(source.maxDetail !== undefined ? { maxDetail: source.maxDetail } : {}),
          ...(source.groupId ? { groupId: source.groupId } : {}),
          position: [...source.effectivePosition],
          rotation: [...source.effectiveRotation],
          scale: [...source.effectiveScale],
          materialSlot: source.materialSlot ?? primarySlot,
          ...(source.colorOverride ? { colorOverride: source.colorOverride } : {}),
          ...(rawEl?.customMaterial
            ? { customMaterial: cloneState(rawEl.customMaterial) }
            : {}),
          params: polyParams,
        });

        commitStudioState((current) => {
          const nextOverrides: Record<string, ElementOverride> = {
            ...current.elementOverrides,
            [elementId]: {
              ...(current.elementOverrides[elementId] ?? {}),
              deleted: true,
            },
          };
          // Copy ONLY the element's own override customMaterial (never group-inherited material!)
          const ownOverrideMat = current.elementOverrides[elementId]?.customMaterial;
          if (ownOverrideMat && Object.keys(ownOverrideMat).length > 0) {
            nextOverrides[newId] = {
              customMaterial: cloneState(ownOverrideMat),
            };
          }

          // Preserve custom user group membership by replacing elementId -> newId in place
          let nextGroups = current.groups;
          if (
            source.userGroupId &&
            !isCategoryGroupId(source.userGroupId) &&
            current.groups[source.userGroupId]
          ) {
            const grp = current.groups[source.userGroupId];
            if (grp.memberIds.includes(elementId)) {
              nextGroups = {
                ...current.groups,
                [source.userGroupId]: {
                  ...grp,
                  memberIds: grp.memberIds.map((id) => (id === elementId ? newId : id)),
                },
              };
            }
          }

          return {
            ...current,
            userAddedElements: [...current.userAddedElements, polyElement],
            elementOverrides: nextOverrides,
            groups: nextGroups,
          };
        });

        set({
          selectedElementId: newId,
          selectedElementIds: [newId],
          selectionAnchorId: newId,
          selectedGroupId: null,
          selectedGroupIds: [],
        });
        return newId;
      },

      bakeFoliageScatterToElements: (elementId, opts) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return null;

        const merged = mergeBlueprintWithStudioState(bp, st);
        const source = merged.elements.find(
          (e) => e.id === elementId && !e.isDeleted && e.type === 'foliage_scatter',
        );
        if (!source) return null;

        const parsedParams: FoliageScatterParams = FoliageScatterParamsSchema.parse(
          source.params ?? {},
        );
        const liveBoxes = get().sceneController?.getGroundExclusionBoxes?.();
        const rootExclusionBoxes = resolveEffectiveExclusionBoxes(
          parsedParams,
          bp.footprint,
          liveBoxes && liveBoxes.length > 0
            ? liveBoxes
            : estimateGroundExclusionBoxes(merged.elements, bp.footprint),
        );

        // Compose full ancestor group chain + scatter element TRS (matches SceneManager 1-to-1)
        const scatterMatrix = composeElementBuildingMatrix(source, merged.groups);
        const localExclusionBoxes = transformExclusionBoxesToLocalSpace(
          rootExclusionBoxes,
          scatterMatrix,
          parsedParams.groundY,
        );

        const plan = computeFoliageScatterPlacements(
          parsedParams,
          bp.footprint,
          localExclusionBoxes,
          merged.detailLevel,
        );

        if (plan.trees.length === 0 && plan.bushes.length === 0) {
          get().pushToast(
            'warning',
            'Нет деревьев или кустов для запекания — увеличьте плотность',
          );
          return null;
        }

        const worldPos = new THREE.Vector3();
        const worldQuat = new THREE.Quaternion();
        const worldScale = new THREE.Vector3();
        scatterMatrix.decompose(worldPos, worldQuat, worldScale);
        const avgScale =
          (Math.abs(worldScale.x) + Math.abs(worldScale.y) + Math.abs(worldScale.z)) / 3;
        const safeAvgScale = avgScale > 1e-4 ? avgScale : 1;
        const yAxis = new THREE.Vector3(0, 1, 0);
        const localRotQ = new THREE.Quaternion();
        const combinedQ = new THREE.Quaternion();
        const combinedEuler = new THREE.Euler(0, 0, 0, 'XYZ');

        const existingIds = new Set<string>([
          ...bp.elements.map((e) => e.id),
          ...st.userAddedElements.map((e) => e.id),
        ]);
        const newElements: BlueprintElement[] = [];
        const newIds: string[] = [];
        const tmpPos = new THREE.Vector3();

        const round3 = (v: number) => Math.round(v * 1000) / 1000;

        for (let i = 0; i < plan.trees.length; i++) {
          const t = plan.trees[i];
          const id = generateUniqueElementId(`${source.id}-tree`, existingIds);
          existingIds.add(id);
          tmpPos.set(t.x, t.y, t.z).applyMatrix4(scatterMatrix);
          localRotQ.setFromAxisAngle(yAxis, t.rotationY);
          combinedQ.copy(worldQuat).multiply(localRotQ);
          combinedEuler.setFromQuaternion(combinedQ, 'XYZ');
          const height = Math.max(0.55, round3(1.5 * t.scale * safeAvgScale));
          const el = BlueprintElementSchema.parse({
            id,
            name: `Дерево ${i + 1}`,
            type: 'stylized_tree',
            category: 'foliage',
            minDetail: 25,
            position: [round3(tmpPos.x), round3(tmpPos.y), round3(tmpPos.z)],
            rotation: [
              round3(combinedEuler.x),
              round3(combinedEuler.y),
              round3(combinedEuler.z),
            ],
            scale: [1, 1, 1],
            params: {
              height,
              shape: t.shape,
              seed: t.seed,
              leafParticles: true,
              grassTufts: true,
            },
          });
          newElements.push(el);
          newIds.push(id);
        }

        for (let i = 0; i < plan.bushes.length; i++) {
          const b = plan.bushes[i];
          const id = generateUniqueElementId(`${source.id}-bush`, existingIds);
          existingIds.add(id);
          tmpPos.set(b.x, b.y, b.z).applyMatrix4(scatterMatrix);
          localRotQ.setFromAxisAngle(yAxis, b.rotationY);
          combinedQ.copy(worldQuat).multiply(localRotQ);
          combinedEuler.setFromQuaternion(combinedQ, 'XYZ');
          const radius = Math.max(0.14, round3(0.30 * b.scale * safeAvgScale));
          const el = BlueprintElementSchema.parse({
            id,
            name: `Куст ${i + 1}`,
            type: 'stylized_bush',
            category: 'foliage',
            minDetail: 35,
            position: [round3(tmpPos.x), round3(tmpPos.y), round3(tmpPos.z)],
            rotation: [
              round3(combinedEuler.x),
              round3(combinedEuler.y),
              round3(combinedEuler.z),
            ],
            scale: [1, 1, 1],
            params: {
              radius,
              heightScale: b.wallHugging ? 0.72 : 0.78,
              seed: b.seed,
              leafParticles: true,
              grassTufts: false,
            },
          });
          newElements.push(el);
          newIds.push(id);
        }

        let sumX = 0;
        let sumY = 0;
        let sumZ = 0;
        for (const el of newElements) {
          sumX += el.position[0];
          sumY += el.position[1];
          sumZ += el.position[2];
        }
        const pivot: Vec3 = [
          round3(sumX / newElements.length),
          round3(sumY / newElements.length),
          round3(sumZ / newElements.length),
        ];

        const existingGroupIds = new Set(Object.keys(st.groups));
        let groupIdx = 1;
        let groupId = `group-scatter-${groupIdx}`;
        while (existingGroupIds.has(groupId)) {
          groupIdx++;
          groupId = `group-scatter-${groupIdx}`;
        }

        const keepGroundCover =
          opts?.keepGroundCover !== false &&
          (parsedParams.grassDensity > 0 || parsedParams.flowerDensity > 0);

        const newGroup: ElementGroup = {
          id: groupId,
          name: `${source.name} (деревья и кусты)`,
          memberIds: newIds,
          source: 'user',
          pivot,
        };

        commitStudioState((current) => {
          const prevOv = current.elementOverrides[elementId] ?? {};
          const nextScatterOv: ElementOverride = keepGroundCover
            ? {
                ...prevOv,
                paramsPatch: {
                  ...(prevOv.paramsPatch ?? {}),
                  treeDensity: 0,
                  bushDensity: 0,
                },
              }
            : {
                ...prevOv,
                deleted: true,
              };

          return {
            ...current,
            userAddedElements: [...current.userAddedElements, ...newElements],
            elementOverrides: {
              ...current.elementOverrides,
              [elementId]: nextScatterOv,
            },
            groups: {
              ...current.groups,
              [groupId]: newGroup,
            },
          };
        });

        set({
          selectedElementId: null,
          selectedElementIds: [],
          selectionAnchorId: null,
          selectedGroupId: groupId,
          selectedGroupIds: [groupId],
        });
        get().pushToast(
          'success',
          `Запечено в группу: ${plan.trees.length} дер. и ${plan.bushes.length} куст.`,
        );
        return { groupId, elementIds: newIds };
      },

      createGroupFromSelection: (customName) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return null;

        const merged = mergeBlueprintWithStudioState(bp, st);
        const effective = resolveEffectiveGroups(bp, st);
        const liveById = new Map(
          merged.elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]),
        );

        const rawSelGroupIds =
          get().selectedGroupIds.length > 0
            ? get().selectedGroupIds
            : get().selectedGroupId
              ? [get().selectedGroupId!]
              : [];

        // Single active group selected: do not wrap/overwrite on accidental Ctrl+G
        if (rawSelGroupIds.length === 1) return null;

        // Branch A: Merge 2+ selected groups (custom groups, subgroups, and/or auto-categories)
        // into a higher-level super-group while keeping every child group intact with zero drift!
        if (rawSelGroupIds.length >= 2) {
          const validSelSet = new Set(
            rawSelGroupIds.filter((gid) => Boolean(effective.groups[gid])),
          );
          if (validSelSet.size < 2) return null;

          // Keep only top-most selected roots (ignore groups whose ancestor is also selected)
          const topRootGroupIds = Array.from(validSelSet).filter((gid) => {
            const chain = getGroupAncestorChainIds(gid, effective.groups);
            return !chain.slice(0, -1).some((ancId) => validSelSet.has(ancId));
          });
          if (topRootGroupIds.length < 2) {
            if (topRootGroupIds.length === 1) {
              get().setSelectedGroup(topRootGroupIds[0]);
            }
            return null;
          }

          const parentChains = topRootGroupIds.map((gid) =>
            getGroupAncestorChainIds(gid, effective.groups).slice(0, -1),
          );
          const lcaParentId = findLowestCommonAncestorGroup(parentChains);

          const existingGroups = st.groups ?? {};
          let idx = 1;
          while (existingGroups[`group-${idx}`] || effective.groups[`group-${idx}`]) idx++;
          const groupId = `group-${idx}`;

          const allUsedNames = new Set(Object.values(effective.groups).map((g) => g.name));
          const customGroupCount = Object.values(existingGroups).filter(
            (g) => g.source !== 'category' && !isCategoryGroupId(g.id),
          ).length;
          let nameIdx = customGroupCount + 1;
          let groupName = customName?.trim() || `Группа ${nameIdx}`;
          if (!customName?.trim()) {
            while (allUsedNames.has(groupName)) {
              nameIdx++;
              groupName = `Группа ${nameIdx}`;
            }
          }

          // Compute centroid of all member elements across selected roots in LCA parent space
          // and prepare compensated child group entries so world matrices stay identical!
          const allMemberIds: string[] = [];
          const memberSeen = new Set<string>();
          const positionsInLcaSpace: Vec3[] = [];
          const reparentedChildren = new Map<string, ElementGroup>();

          for (let i = 0; i < topRootGroupIds.length; i++) {
            const cgId = topRootGroupIds[i];
            const effChild = effective.groups[cgId]!;
            const parentIds = parentChains[i];
            const lcaIdx = lcaParentId ? parentIds.indexOf(lcaParentId) : -1;
            const intermediateIds = lcaIdx >= 0 ? parentIds.slice(lcaIdx + 1) : parentIds;
            const intermediateGroups = intermediateIds
              .map((aid) => effective.groups[aid])
              .filter((g): g is ElementGroup => Boolean(g));

            const cgMembers = collectAllGroupMemberIds(cgId, effective.groups);
            for (const mid of cgMembers) {
              const el = liveById.get(mid);
              if (!el) continue;
              if (!memberSeen.has(mid)) {
                memberSeen.add(mid);
                allMemberIds.push(mid);
              }
              const fullChainIds = getElementGroupChainIds(
                mid,
                effective.elementImmediateGroup,
                effective.groups,
              );
              const elLcaIdx = lcaParentId ? fullChainIds.indexOf(lcaParentId) : -1;
              const relIds = elLcaIdx >= 0 ? fullChainIds.slice(elLcaIdx + 1) : fullChainIds;
              const relGroups = relIds
                .map((id) => effective.groups[id])
                .filter((g): g is ElementGroup => Boolean(g));
              const posInLca =
                relGroups.length > 0
                  ? composeGroupChainElementTransform(
                      {
                        position: el.effectivePosition,
                        rotation: el.effectiveRotation,
                        scale: el.effectiveScale,
                      },
                      relGroups,
                    ).position
                  : el.effectivePosition;
              positionsInLcaSpace.push(posInLca);
            }

            const baseChild = st.groups?.[cgId] ?? effChild;
            const compensatedTRS =
              intermediateGroups.length > 0
                ? composeAncestorChainIntoGroupTransform(effChild, intermediateGroups)
                : {
                    ...(baseChild.positionDelta
                      ? { positionDelta: [...baseChild.positionDelta] as Vec3 }
                      : {}),
                    ...(baseChild.rotationDelta
                      ? { rotationDelta: [...baseChild.rotationDelta] as Vec3 }
                      : {}),
                    ...(baseChild.scaleMult
                      ? { scaleMult: [...baseChild.scaleMult] as Vec3 }
                      : {}),
                  };
            const mergedChildMat =
              intermediateGroups.length > 0
                ? mergeGroupChainMaterials(intermediateGroups, effChild.customMaterial)
                : effChild.customMaterial;
            const inheritedHidden =
              Boolean(effChild.hidden) || intermediateGroups.some((g) => Boolean(g.hidden));

            const isCat = effChild.source === 'category' || isCategoryGroupId(cgId);
            const updatedChild: ElementGroup = {
              id: cgId,
              name: baseChild.name,
              memberIds: isCat ? [] : [...baseChild.memberIds],
              parentGroupId: groupId,
              ...(isCat ? { source: 'category' as const } : { source: 'user' as const }),
              ...(effChild.categoryKey ? { categoryKey: effChild.categoryKey } : {}),
              pivot: [...effChild.pivot] as Vec3,
              ...compensatedTRS,
              ...(inheritedHidden ? { hidden: true } : {}),
              ...(mergedChildMat ? { customMaterial: cloneState(mergedChildMat) } : {}),
            };
            reparentedChildren.set(cgId, updatedChild);
          }

          const pivot = computeGroupCentroid(positionsInLcaSpace);
          const newSuperGroup: ElementGroup = {
            id: groupId,
            name: groupName,
            source: 'user',
            ...(lcaParentId ? { parentGroupId: lcaParentId } : {}),
            memberIds: [],
            pivot,
          };

          commitStudioState((current) => {
            const nextGroups: Record<string, ElementGroup> = { ...(current.groups ?? {}) };
            nextGroups[groupId] = newSuperGroup;
            for (const [cgId, updatedChild] of reparentedChildren.entries()) {
              nextGroups[cgId] = updatedChild;
            }
            // Prune any intermediate user groups that became completely empty (no direct members & no children)
            return {
              ...current,
              groups: pruneIdsFromGroups(nextGroups, new Set()),
            };
          });

          set({
            selectedGroupId: groupId,
            selectedGroupIds: [groupId],
            selectedElementIds: allMemberIds,
            selectedElementId: null,
            selectionAnchorId: null,
          });
          get().pushToast(
            'success',
            `Объединено групп: ${topRootGroupIds.length} → «${groupName}»`,
          );
          return groupId;
        }

        const memberIds = Array.from(new Set(get().selectedElementIds)).filter((id) =>
          liveById.has(id),
        );
        if (memberIds.length < 2) {
          get().pushToast(
            'info',
            'Выберите минимум 2 элемента или группы (Ctrl+Клик / Shift+Клик), чтобы создать группу',
          );
          return null;
        }

        // Determine Lowest Common Ancestor group so selecting elements within one category
        // or group creates a nested custom subgroup inside it, while cross-category selection
        // creates a top-level custom group.
        const memberChains = memberIds.map((id) =>
          getElementGroupChainIds(id, effective.elementImmediateGroup, effective.groups),
        );
        const lcaParentId = findLowestCommonAncestorGroup(memberChains);

        const existingGroups = st.groups ?? {};
        let idx = 1;
        while (existingGroups[`group-${idx}`] || effective.groups[`group-${idx}`]) idx++;
        const groupId = `group-${idx}`;

        const allUsedNames = new Set(Object.values(effective.groups).map((g) => g.name));
        const customGroupCount = Object.values(existingGroups).filter(
          (g) => g.source !== 'category' && !isCategoryGroupId(g.id),
        ).length;
        const namePrefix = lcaParentId ? 'Подгруппа' : 'Группа';
        let nameIdx = customGroupCount + 1;
        let groupName = customName?.trim() || `${namePrefix} ${nameIdx}`;
        if (!customName?.trim()) {
          while (allUsedNames.has(groupName)) {
            nameIdx++;
            groupName = `${namePrefix} ${nameIdx}`;
          }
        }

        // Compute relative ancestor chain strictly below lcaParentId for each member so local
        // coordinates stay exact inside lcaParentId with zero visual jump!
        const relChainsByMember = new Map<string, ElementGroup[]>();
        const positionsInParentSpace: Vec3[] = [];
        for (let i = 0; i < memberIds.length; i++) {
          const mid = memberIds[i];
          const el = liveById.get(mid)!;
          const fullChainIds = memberChains[i];
          const lcaIdx = lcaParentId ? fullChainIds.indexOf(lcaParentId) : -1;
          const relIds = lcaIdx >= 0 ? fullChainIds.slice(lcaIdx + 1) : fullChainIds;
          const relGroups = relIds
            .map((id) => effective.groups[id])
            .filter((g): g is ElementGroup => Boolean(g));
          relChainsByMember.set(mid, relGroups);

          const posInLca =
            relGroups.length > 0
              ? composeGroupChainElementTransform(
                  {
                    position: el.effectivePosition,
                    rotation: el.effectiveRotation,
                    scale: el.effectiveScale,
                  },
                  relGroups,
                ).position
              : el.effectivePosition;
          positionsInParentSpace.push(posInLca);
        }

        const pivot = computeGroupCentroid(positionsInParentSpace);

        const newGroup: ElementGroup = {
          id: groupId,
          name: groupName,
          source: 'user',
          ...(lcaParentId ? { parentGroupId: lcaParentId } : {}),
          memberIds,
          pivot,
        };

        commitStudioState((current) => {
          const memberSet = new Set(memberIds);
          const nextOverrides = { ...current.elementOverrides };

          for (const mid of memberIds) {
            const relGroups = relChainsByMember.get(mid) ?? [];
            if (relGroups.length === 0) continue;
            const el = liveById.get(mid)!;
            const base = findBaseElement(mid);
            if (!base) continue;

            const composed = composeGroupChainElementTransform(
              {
                position: el.effectivePosition,
                rotation: el.effectiveRotation,
                scale: el.effectiveScale,
              },
              relGroups,
            );
            const sx = Math.abs(base.scale[0]) > 1e-6 ? base.scale[0] : 1;
            const sy = Math.abs(base.scale[1]) > 1e-6 ? base.scale[1] : 1;
            const sz = Math.abs(base.scale[2]) > 1e-6 ? base.scale[2] : 1;
            const prevOv = nextOverrides[mid] ?? {};
            const inheritedMat = mergeGroupChainMaterials(relGroups, prevOv.customMaterial);
            const inheritedHidden = relGroups.some((g) => Boolean(g.hidden));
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
              customMaterial: inheritedMat,
              ...(inheritedHidden ? { hidden: true } : {}),
            });
            if (cleaned) nextOverrides[mid] = cleaned;
            else delete nextOverrides[mid];
          }

          // Add newGroup BEFORE pruning so a parent user group whose direct members all moved into
          // this new child subgroup stays alive as the parent!
          const withNew: Record<string, ElementGroup> = {
            ...(current.groups ?? {}),
            [groupId]: newGroup,
          };
          const prunedGroups: Record<string, ElementGroup> = {};
          const otherOnly: Record<string, ElementGroup> = {};
          for (const [gid, g] of Object.entries(withNew)) {
            if (gid === groupId) continue;
            otherOnly[gid] = g;
          }
          // Temporarily pass newGroup inside candidates via a single combined prune excluding newGroup's members
          const tempRemoved = pruneIdsFromGroups(otherOnly, memberSet);
          // Re-ensure lcaParentId user group survives if it held all members that moved into newGroup
          if (lcaParentId && otherOnly[lcaParentId] && !tempRemoved[lcaParentId]) {
            const origParent = otherOnly[lcaParentId];
            tempRemoved[lcaParentId] = {
              ...origParent,
              memberIds: origParent.memberIds.filter((id) => !memberSet.has(id)),
            };
          }
          for (const [gid, g] of Object.entries(tempRemoved)) {
            prunedGroups[gid] = g;
          }
          prunedGroups[groupId] = newGroup;

          return {
            ...current,
            elementOverrides: nextOverrides,
            groups: prunedGroups,
          };
        });

        set({
          selectedGroupId: groupId,
          selectedGroupIds: [groupId],
          selectedElementIds: [...memberIds],
          selectedElementId: null,
          selectionAnchorId: null,
        });
        get().pushToast(
          'success',
          lcaParentId
            ? `Создана подгруппа «${groupName}» (${memberIds.length} эл.)`
            : `Создана группа «${groupName}» (${memberIds.length} эл.)`,
        );
        return groupId;
      },

      renameGroup: (groupId, name) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return;
        const effective = resolveEffectiveGroups(bp, st);
        const effGrp = effective.groups[groupId];
        if (!effGrp || effGrp.name === trimmed) return;
        const defaultCatName = effective.defaultCategoryNames.get(groupId);

        commitStudioState((current) => {
          const baseTarget = current.groups[groupId] ?? effGrp;
          const cleaned = cleanElementGroup({ ...baseTarget, name: trimmed }, defaultCatName);
          const nextGroups = { ...current.groups };
          if (cleaned) nextGroups[groupId] = cleaned;
          else delete nextGroups[groupId];
          return {
            ...current,
            groups: nextGroups,
          };
        });
      },

      ungroup: (groupId) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return;
        const effective = resolveEffectiveGroups(bp, st);
        const grp = effective.groups[groupId];
        if (!grp) return;

        if (grp.source === 'category' || isCategoryGroupId(groupId)) {
          get().pushToast(
            'info',
            `«${grp.name}» — базовая категория чертежа (разгруппировать можно только кастомные группы и подгруппы)`,
          );
          return;
        }

        const merged = mergeBlueprintWithStudioState(bp, st);
        const byId = new Map(merged.elements.map((e) => [e.id, e]));
        const descendantGroupIds = collectDescendantGroupIds(groupId, effective.groups);
        const canReparentSubgroups =
          descendantGroupIds.length > 0 &&
          isGroupIdentityTransform(grp) &&
          !grp.customMaterial &&
          !grp.hidden;

        const directSurviving = grp.memberIds.filter((id) => {
          const el = byId.get(id);
          return el && !el.isDeleted;
        });
        const allSurviving = collectAllGroupMemberIds(groupId, effective.groups).filter((id) => {
          const el = byId.get(id);
          return el && !el.isDeleted;
        });

        commitStudioState((current) => {
          const target = current.groups[groupId];
          if (!target) return current;
          const nextOverrides = { ...current.elementOverrides };
          const nextGroups = { ...current.groups };

          const useBlueprintGroupIds = [...bp.elements, ...current.userAddedElements].some(
            (e) => !current.elementOverrides[e.id]?.deleted && Boolean(e.groupId),
          );
          const foldedChildGroups = new Map<string, ElementGroup>();

          const bakeElementChain = (mid: string, chain: ElementGroup[]) => {
            const el = byId.get(mid);
            const base = findBaseElement(mid);
            if (!el || !base) return;
            let composed = composeGroupChainElementTransform(
              {
                position: el.effectivePosition,
                rotation: el.effectiveRotation,
                scale: el.effectiveScale,
              },
              chain,
            );
            // If dissolving a top-level custom group, elements fall back under their blueprint
            // category group — read the POST-FOLD group first so transforms folded from target
            // onto a sibling category child are never double-applied (even if folded to identity)!
            if (!target.parentGroupId) {
              const effCat = current.elementOverrides[mid]?.category ?? base.category;
              const fallbackCat = getCategoryDescriptorForElement(
                base,
                effCat,
                useBlueprintGroupIds,
              );
              const fallbackGrp =
                foldedChildGroups.get(fallbackCat.id) ??
                nextGroups[fallbackCat.id] ??
                effective.groups[fallbackCat.id];
              if (fallbackGrp && !isGroupIdentityTransform(fallbackGrp)) {
                composed = decomposeWorldTransformIntoGroupChain(composed, [fallbackGrp]);
              }
            }
            const sx = Math.abs(base.scale[0]) > 1e-6 ? base.scale[0] : 1;
            const sy = Math.abs(base.scale[1]) > 1e-6 ? base.scale[1] : 1;
            const sz = Math.abs(base.scale[2]) > 1e-6 ? base.scale[2] : 1;
            const prevOv = nextOverrides[mid] ?? {};
            const mergedMat = mergeGroupChainMaterials(chain, prevOv.customMaterial);
            const inheritedHidden = chain.some((g) => Boolean(g.hidden));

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
              ...(inheritedHidden ? { hidden: true } : {}),
            });
            if (cleaned) nextOverrides[mid] = cleaned;
            else delete nextOverrides[mid];
          };

          if (canReparentSubgroups) {
            for (const kidId of descendantGroupIds) {
              const effKid = effective.groups[kidId];
              const storedKid = nextGroups[kidId];
              if (effKid && effKid.parentGroupId === groupId) {
                const isCatKid = effKid.source === 'category' || isCategoryGroupId(kidId);
                const baseKid = storedKid ?? { ...effKid, memberIds: isCatKid ? [] : effKid.memberIds };
                const updatedKid = target.parentGroupId
                  ? { ...baseKid, parentGroupId: target.parentGroupId }
                  : (() => {
                      const copy = { ...baseKid };
                      delete copy.parentGroupId;
                      return copy;
                    })();
                const cleanedKid = cleanElementGroup(
                  updatedKid,
                  effective.defaultCategoryNames.get(kidId),
                );
                if (cleanedKid) nextGroups[kidId] = cleanedKid;
                else delete nextGroups[kidId];
              }
            }
          } else {
            // Fold target's transform, customMaterial, and hidden symmetrically onto ALL direct
            // child groups (both category AND user subgroups!) before baking direct members so
            // nested hierarchies stay intact and fallback category transforms are never doubled.
            const directChildIds = descendantGroupIds.filter(
              (kidId) => effective.groups[kidId]?.parentGroupId === groupId,
            );
            for (const kidId of directChildIds) {
              const effKid = effective.groups[kidId]!;
              const isCatKid = effKid.source === 'category' || isCategoryGroupId(kidId);
              const foldedTRS = composeAncestorChainIntoGroupTransform(effKid, [target]);
              const foldedMat = mergeCustomMaterialOverrides(
                target.customMaterial,
                effKid.customMaterial,
              );
              const foldedHidden = Boolean(target.hidden || effKid.hidden);
              const nextKid: ElementGroup = {
                id: kidId,
                name: nextGroups[kidId]?.name ?? effKid.name,
                ...(isCatKid
                  ? {
                      source: 'category' as const,
                      ...(effKid.categoryKey ? { categoryKey: effKid.categoryKey } : {}),
                      memberIds: [],
                    }
                  : {
                      source: 'user' as const,
                      memberIds: [...(nextGroups[kidId]?.memberIds ?? effKid.memberIds)],
                    }),
                ...(target.parentGroupId ? { parentGroupId: target.parentGroupId } : {}),
                pivot: [...effKid.pivot] as Vec3,
                ...foldedTRS,
                ...(foldedHidden ? { hidden: true } : {}),
                ...(foldedMat ? { customMaterial: cloneState(foldedMat) } : {}),
              };
              foldedChildGroups.set(kidId, nextKid);
              const cleanedKid = cleanElementGroup(
                nextKid,
                effective.defaultCategoryNames.get(kidId),
              );
              if (cleanedKid) nextGroups[kidId] = cleanedKid;
              else delete nextGroups[kidId];
            }
          }

          for (const mid of directSurviving) {
            bakeElementChain(mid, [target]);
          }

          // If target sat inside a parent user group, return direct members to parent user group
          // (direct child groups were already reparented to target.parentGroupId above)
          if (target.parentGroupId && nextGroups[target.parentGroupId]) {
            const parent = nextGroups[target.parentGroupId];
            if (parent.source !== 'category' && !isCategoryGroupId(parent.id)) {
              const mergedMembers = Array.from(new Set([...parent.memberIds, ...directSurviving]));
              nextGroups[parent.id] = { ...parent, memberIds: mergedMembers };
            }
          }

          delete nextGroups[groupId];
          return {
            ...current,
            elementOverrides: nextOverrides,
            groups: nextGroups,
          };
        });

        const nextLast = allSurviving.length > 0 ? allSurviving[allSurviving.length - 1] : null;
        set({
          selectedGroupId: null,
          selectedGroupIds: [],
          selectedElementIds: allSurviving,
          selectedElementId: nextLast,
          selectionAnchorId: nextLast,
        });
        get().pushToast(
          'info',
          grp.parentGroupId
            ? `Подгруппа «${grp.name}» разгруппирована`
            : `Группа «${grp.name}» разгруппирована`,
        );
      },

      applyGroupOverride: (groupId, patch, opts) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return;
        const effective = resolveEffectiveGroups(bp, st);
        const effGrp = effective.groups[groupId];
        if (!effGrp) return;
        const defaultCatName = effective.defaultCategoryNames.get(groupId);

        commitStudioState(
          (current) => {
            const target = current.groups[groupId] ?? effGrp;
            const cleaned = cleanElementGroup({ ...target, ...patch }, defaultCatName);
            const nextGroups = { ...current.groups };
            if (cleaned) nextGroups[groupId] = cleaned;
            else delete nextGroups[groupId];
            return {
              ...current,
              groups: nextGroups,
            };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      setGroupEffectiveTransform: (groupId, transform, opts) => {
        const effective = resolveEffectiveGroups(get().blueprint, get().studioState);
        const grp = effective.groups[groupId];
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
        const effective = resolveEffectiveGroups(get().blueprint, get().studioState);
        const grp = effective.groups[groupId];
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
        const effective = resolveEffectiveGroups(get().blueprint, get().studioState);
        const currentHidden = Boolean(effective.groups[groupId]?.hidden);
        get().applyGroupOverride(groupId, { hidden: !currentHidden });
      },

      setGroupMaterialOverride: (groupId, override, opts) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return;
        const effective = resolveEffectiveGroups(bp, st);
        const effGrp = effective.groups[groupId];
        if (!effGrp) return;
        const defaultCatName = effective.defaultCategoryNames.get(groupId);

        commitStudioState(
          (current) => {
            const target = current.groups[groupId] ?? effGrp;
            const cleanedMat = cleanMaterialOverride(override);
            const updated = cleanElementGroup(
              {
                ...target,
                customMaterial: cleanedMat ?? undefined,
              },
              defaultCatName,
            );
            const nextGroups = { ...current.groups };
            if (updated) nextGroups[groupId] = updated;
            else delete nextGroups[groupId];
            return {
              ...current,
              groups: nextGroups,
            };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      resetGroupMaterialProperty: (groupId, prop) => {
        const effective = resolveEffectiveGroups(get().blueprint, get().studioState);
        const existing = effective.groups[groupId]?.customMaterial;
        if (!existing || existing[prop] === undefined) return;
        get().setGroupMaterialOverride(groupId, { ...existing, [prop]: undefined });
      },

      deleteGroup: (groupId) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return;
        const effective = resolveEffectiveGroups(bp, st);
        const grp = effective.groups[groupId];
        if (!grp) return;

        const bpIds = new Set(bp.elements.map((e) => e.id));
        const allMembers = collectAllGroupMemberIds(groupId, effective.groups);
        const memberSet = new Set(allMembers);
        const descGroups = collectDescendantGroupIds(groupId, effective.groups);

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
          for (const dgid of descGroups) {
            delete nextGroups[dgid];
          }
          return {
            ...current,
            elementOverrides: nextOverrides,
            groups: nextGroups,
            userAddedElements: current.userAddedElements.filter((e) => !memberSet.has(e.id)),
          };
        });

        const curHoveredAfterDel = get().hoveredElementId;
        set({
          selectedGroupId: null,
          selectedGroupIds: [],
          selectedElementIds: [],
          selectedElementId: null,
          selectionAnchorId: null,
          ...(curHoveredAfterDel && memberSet.has(curHoveredAfterDel)
            ? { hoveredElementId: null }
            : {}),
        });
      },

      duplicateGroup: (groupId) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return null;
        const effective = resolveEffectiveGroups(bp, st);
        if (!effective.groups[groupId]) return null;
        const prevIds = get().selectedGroupIds;
        const prevId = get().selectedGroupId;
        set({ selectedGroupIds: [groupId], selectedGroupId: groupId });
        const duplicated = (() => {
          const merged = mergeBlueprintWithStudioState(bp, st);
          const byId = new Map(merged.elements.map((e) => [e.id, e]));
          const childMap = collectChildGroupMap(effective.groups);
          const existingIds = new Set<string>([
            ...bp.elements.map((e) => e.id),
            ...st.userAddedElements.map((e) => e.id),
          ]);
          const takenGroupIds = new Set<string>([
            ...Object.keys(st.groups ?? {}),
            ...Object.keys(effective.groups),
          ]);

          const subtreeIds: string[] = [];
          const visited = new Set<string>();
          const queue: string[] = [groupId];
          while (queue.length > 0) {
            const cur = queue.shift()!;
            if (visited.has(cur) || !effective.groups[cur]) continue;
            visited.add(cur);
            subtreeIds.push(cur);
            const kids = childMap.get(cur);
            if (kids) queue.push(...kids);
          }

          const groupIdMap = new Map<string, string>();
          let gIdx = 1;
          for (const oldGid of subtreeIds) {
            while (takenGroupIds.has(`group-${gIdx}`)) gIdx++;
            const nextGid = `group-${gIdx}`;
            takenGroupIds.add(nextGid);
            groupIdMap.set(oldGid, nextGid);
            gIdx++;
          }

          const newElements: BlueprintElement[] = [];
          const newOverrides: Record<string, ElementOverride> = {};
          const newGroupsToAdd: Record<string, ElementGroup> = {};
          const allNewMemberIds: string[] = [];

          for (const oldGid of subtreeIds) {
            const oldGrp = effective.groups[oldGid]!;
            const newGid = groupIdMap.get(oldGid)!;
            const directNewMemberIds: string[] = [];

            for (const mid of oldGrp.memberIds) {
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
                materialOwnerKey: _mok,
                effectiveDeform,
                ...rawEl
              } = source;

              newElements.push(
                BlueprintElementSchema.parse({
                  ...cloneState(rawEl),
                  id: newId,
                  name: `${source.name} (копия)`,
                  position: [...effectivePosition],
                  rotation: [...effectiveRotation],
                  scale: [...effectiveScale],
                  ...(effectiveDeform ? { deform: { ...effectiveDeform } } : {}),
                }),
              );
              directNewMemberIds.push(newId);
              allNewMemberIds.push(newId);

              const ownMat = st.elementOverrides[mid]?.customMaterial;
              if (ownMat) {
                newOverrides[newId] = { customMaterial: cloneState(ownMat) };
              }
            }

            const isRoot = oldGid === groupId;
            const prevPosDelta = oldGrp.positionDelta ?? [0, 0, 0];
            const nextParentId = isRoot
              ? oldGrp.parentGroupId
              : oldGrp.parentGroupId
                ? groupIdMap.get(oldGrp.parentGroupId)
                : undefined;

            newGroupsToAdd[newGid] = cleanElementGroup({
              ...cloneState(oldGrp),
              id: newGid,
              source: 'user',
              categoryKey: undefined,
              parentGroupId: nextParentId,
              name: isRoot ? `${oldGrp.name} (копия)` : oldGrp.name,
              memberIds: directNewMemberIds,
              ...(isRoot
                ? {
                    positionDelta: [
                      round4(prevPosDelta[0] + 0.5),
                      round4(prevPosDelta[1]),
                      round4(prevPosDelta[2]),
                    ] as Vec3,
                  }
                : {}),
            })!;
          }

          if (allNewMemberIds.length === 0) return null;

          const newRootGroupId = groupIdMap.get(groupId)!;
          commitStudioState((current) => ({
            ...current,
            userAddedElements: [...current.userAddedElements, ...newElements],
            elementOverrides: { ...current.elementOverrides, ...newOverrides },
            groups: { ...current.groups, ...newGroupsToAdd },
          }));

          set({
            selectedGroupId: newRootGroupId,
            selectedGroupIds: [newRootGroupId],
            selectedElementIds: allNewMemberIds,
            selectedElementId: null,
            selectionAnchorId: null,
          });
          return newRootGroupId;
        })();
        if (!duplicated) {
          set({ selectedGroupIds: prevIds, selectedGroupId: prevId });
        }
        return duplicated;
      },

      deleteSelection: () => {
        const state = get();
        const selGids =
          state.selectedGroupIds.length > 0
            ? state.selectedGroupIds
            : state.selectedGroupId
              ? [state.selectedGroupId]
              : [];
        if (selGids.length === 1) {
          state.deleteGroup(selGids[0]);
          return;
        }
        if (selGids.length >= 2) {
          const bp = state.blueprint;
          const st = state.studioState;
          if (!bp || !st) return;
          const effective = resolveEffectiveGroups(bp, st);
          const bpIds = new Set(bp.elements.map((e) => e.id));
          const memberSet = new Set<string>();
          const removedGroups = new Set<string>();
          for (const gid of selGids) {
            if (!effective.groups[gid]) continue;
            removedGroups.add(gid);
            for (const dgid of collectDescendantGroupIds(gid, effective.groups)) {
              removedGroups.add(dgid);
            }
            for (const mid of collectAllGroupMemberIds(gid, effective.groups)) {
              memberSet.add(mid);
            }
          }
          if (memberSet.size === 0 && removedGroups.size === 0) return;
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
            for (const gid of removedGroups) {
              delete nextGroups[gid];
            }
            return {
              ...current,
              elementOverrides: nextOverrides,
              groups: nextGroups,
              userAddedElements: current.userAddedElements.filter((e) => !memberSet.has(e.id)),
            };
          });
          const curHovered = get().hoveredElementId;
          set({
            selectedGroupId: null,
            selectedGroupIds: [],
            selectedElementIds: [],
            selectedElementId: null,
            selectionAnchorId: null,
            ...(curHovered && memberSet.has(curHovered) ? { hoveredElementId: null } : {}),
          });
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
        set({
          selectedGroupId: null,
          selectedGroupIds: [],
          selectedElementIds: [],
          selectedElementId: null,
          selectionAnchorId: null,
          ...(state.hoveredElementId && idSet.has(state.hoveredElementId)
            ? { hoveredElementId: null }
            : {}),
        });
      },

      toggleSelectionVisibility: () => {
        const state = get();
        const selGids =
          state.selectedGroupIds.length > 0
            ? state.selectedGroupIds
            : state.selectedGroupId
              ? [state.selectedGroupId]
              : [];
        if (selGids.length === 1) {
          state.toggleGroupVisibility(selGids[0]);
          return;
        }
        if (selGids.length >= 2) {
          const bp = state.blueprint;
          const st = state.studioState;
          if (!bp || !st) return;
          const effective = resolveEffectiveGroups(bp, st);
          const validGids = selGids.filter((gid) => Boolean(effective.groups[gid]));
          if (validGids.length === 0) return;
          const allHidden = validGids.every((gid) => Boolean(effective.groups[gid]?.hidden));
          const nextHidden = !allHidden;
          commitStudioState((current) => {
            const nextGroups = { ...current.groups };
            for (const gid of validGids) {
              const target = nextGroups[gid] ?? effective.groups[gid]!;
              const cleaned = cleanElementGroup(
                { ...target, hidden: nextHidden },
                effective.defaultCategoryNames.get(gid),
              );
              if (cleaned) nextGroups[gid] = cleaned;
              else delete nextGroups[gid];
            }
            return { ...current, groups: nextGroups };
          });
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
        const selGids =
          state.selectedGroupIds.length > 0
            ? state.selectedGroupIds
            : state.selectedGroupId
              ? [state.selectedGroupId]
              : [];
        if (selGids.length === 1) {
          state.duplicateGroup(selGids[0]);
          return;
        }
        if (selGids.length >= 2) {
          const bp = state.blueprint;
          const st = state.studioState;
          if (!bp || !st) return;
          const effective = resolveEffectiveGroups(bp, st);
          const validSet = new Set(selGids.filter((gid) => Boolean(effective.groups[gid])));
          const topRootIds = Array.from(validSet).filter((gid) => {
            const chain = getGroupAncestorChainIds(gid, effective.groups);
            return !chain.slice(0, -1).some((ancId) => validSet.has(ancId));
          });
          if (topRootIds.length === 0) return;

          const merged = mergeBlueprintWithStudioState(bp, st);
          const byId = new Map(merged.elements.map((e) => [e.id, e]));
          const childMap = collectChildGroupMap(effective.groups);
          const existingIds = new Set<string>([
            ...bp.elements.map((e) => e.id),
            ...st.userAddedElements.map((e) => e.id),
          ]);
          const takenGroupIds = new Set<string>([
            ...Object.keys(st.groups ?? {}),
            ...Object.keys(effective.groups),
          ]);

          const newElements: BlueprintElement[] = [];
          const newOverrides: Record<string, ElementOverride> = {};
          const newGroupsToAdd: Record<string, ElementGroup> = {};
          const newRootGroupIds: string[] = [];
          const allNewMemberIds: string[] = [];
          let gIdx = 1;

          for (const rootGid of topRootIds) {
            const subtreeIds: string[] = [];
            const visited = new Set<string>();
            const queue: string[] = [rootGid];
            while (queue.length > 0) {
              const cur = queue.shift()!;
              if (visited.has(cur) || !effective.groups[cur]) continue;
              visited.add(cur);
              subtreeIds.push(cur);
              const kids = childMap.get(cur);
              if (kids) queue.push(...kids);
            }

            const groupIdMap = new Map<string, string>();
            for (const oldGid of subtreeIds) {
              while (takenGroupIds.has(`group-${gIdx}`)) gIdx++;
              const nextGid = `group-${gIdx}`;
              takenGroupIds.add(nextGid);
              groupIdMap.set(oldGid, nextGid);
              gIdx++;
            }

            for (const oldGid of subtreeIds) {
              const oldGrp = effective.groups[oldGid]!;
              const newGid = groupIdMap.get(oldGid)!;
              const directNewMemberIds: string[] = [];
              for (const mid of oldGrp.memberIds) {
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
                  materialOwnerKey: _mok,
                  effectiveDeform,
                  ...rawEl
                } = source;
                newElements.push(
                  BlueprintElementSchema.parse({
                    ...cloneState(rawEl),
                    id: newId,
                    name: `${source.name} (копия)`,
                    position: [...effectivePosition],
                    rotation: [...effectiveRotation],
                    scale: [...effectiveScale],
                    ...(effectiveDeform ? { deform: { ...effectiveDeform } } : {}),
                  }),
                );
                directNewMemberIds.push(newId);
                allNewMemberIds.push(newId);
                const ownMat = st.elementOverrides[mid]?.customMaterial;
                if (ownMat) {
                  newOverrides[newId] = { customMaterial: cloneState(ownMat) };
                }
              }

              const isRoot = oldGid === rootGid;
              const prevPosDelta = oldGrp.positionDelta ?? [0, 0, 0];
              const nextParentId = isRoot
                ? oldGrp.parentGroupId
                : oldGrp.parentGroupId
                  ? groupIdMap.get(oldGrp.parentGroupId)
                  : undefined;

              newGroupsToAdd[newGid] = cleanElementGroup({
                ...cloneState(oldGrp),
                id: newGid,
                source: 'user',
                categoryKey: undefined,
                parentGroupId: nextParentId,
                name: isRoot ? `${oldGrp.name} (копия)` : oldGrp.name,
                memberIds: directNewMemberIds,
                ...(isRoot
                  ? {
                      positionDelta: [
                        round4(prevPosDelta[0] + 0.5),
                        round4(prevPosDelta[1]),
                        round4(prevPosDelta[2]),
                      ] as Vec3,
                    }
                  : {}),
              })!;
            }
            newRootGroupIds.push(groupIdMap.get(rootGid)!);
          }

          if (allNewMemberIds.length === 0) return;

          commitStudioState((current) => ({
            ...current,
            userAddedElements: [...current.userAddedElements, ...newElements],
            elementOverrides: { ...current.elementOverrides, ...newOverrides },
            groups: { ...current.groups, ...newGroupsToAdd },
          }));

          set({
            selectedGroupIds: newRootGroupIds,
            selectedGroupId: newRootGroupIds.length === 1 ? newRootGroupIds[0] : null,
            selectedElementIds: allNewMemberIds,
            selectedElementId: null,
            selectionAnchorId: null,
          });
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
          const ancestorChain = userGroupId
            ? getGroupAncestorChain(userGroupId, merged.groups)
            : [];
          const worldTRS =
            ancestorChain.length > 0
              ? composeGroupChainElementTransform(
                  {
                    position: effectivePosition,
                    rotation: effectiveRotation,
                    scale: effectiveScale,
                  },
                  ancestorChain,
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
          selectedGroupIds: [],
          selectedElementIds: newIds,
          selectedElementId: newIds[newIds.length - 1],
          selectionAnchorId: newIds[newIds.length - 1],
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
        const bp = get().blueprint;
        commitStudioState(
          (current) => {
            const prevSlotOv = current.materialOverrides[slot];
            const cleaned = cleanMaterialOverride(override);
            const nextMaterials = { ...current.materialOverrides };
            if (cleaned) {
              nextMaterials[slot] = cleaned;
            } else {
              delete nextMaterials[slot];
            }

            // Compute which layer fields changed on this shared slot so stale group/element
            // overrides on members of this slot don't silently mask shared-slot edits!
            const prevNorm = prevSlotOv ? migrateLegacyMaterialOverride(prevSlotOv) : undefined;
            const nextNorm = cleaned ? migrateLegacyMaterialOverride(cleaned) : undefined;
            const changedByLayer: Record<
              'colorLayer' | 'pbrLayer' | 'stylizedLayer',
              Set<string>
            > = {
              colorLayer: new Set<string>(),
              pbrLayer: new Set<string>(),
              stylizedLayer: new Set<string>(),
            };
            const layerKeys = ['colorLayer', 'pbrLayer', 'stylizedLayer'] as const;
            for (const lk of layerKeys) {
              const pL = (prevNorm?.[lk] ?? {}) as Record<string, unknown>;
              const nL = (nextNorm?.[lk] ?? {}) as Record<string, unknown>;
              const allKeys = new Set([...Object.keys(pL), ...Object.keys(nL)]);
              for (const k of allKeys) {
                if (JSON.stringify(pL[k]) !== JSON.stringify(nL[k])) {
                  changedByLayer[lk].add(k);
                }
              }
            }
            const hasAnyLayerDiff =
              cleaned === null ||
              changedByLayer.colorLayer.size > 0 ||
              changedByLayer.pbrLayer.size > 0 ||
              changedByLayer.stylizedLayer.size > 0;

            if (!hasAnyLayerDiff || !bp) {
              return { ...current, materialOverrides: nextMaterials };
            }

            const stripConflictingFields = (
              rawMat: CustomMaterialOverride | undefined,
            ): CustomMaterialOverride | undefined => {
              if (!rawMat) return undefined;
              if (cleaned === null) return undefined;
              const mig = migrateLegacyMaterialOverride(rawMat);
              const out: CustomMaterialOverride = cloneState(mig);
              let touched = false;
              for (const lk of layerKeys) {
                const keys = changedByLayer[lk];
                if (keys.size === 0) continue;
                const layerObj = out[lk] as Record<string, unknown> | undefined;
                if (!layerObj) continue;
                const nextLayer = { ...layerObj };
                for (const k of keys) {
                  if (k in nextLayer) {
                    delete nextLayer[k];
                    touched = true;
                  }
                }
                if (Object.keys(nextLayer).length > 0) {
                  (out as Record<string, unknown>)[lk] = nextLayer;
                } else {
                  delete (out as Record<string, unknown>)[lk];
                }
              }
              if (!touched) return rawMat;
              return cleanMaterialOverride(out) ?? undefined;
            };

            const allBase = [...bp.elements, ...current.userAddedElements];
            const baseById = new Map(allBase.map((e) => [e.id, e]));
            const elementUsesSlot = (eid: string): boolean => {
              const base = baseById.get(eid);
              if (!base) return false;
              const effSlot = current.elementOverrides[eid]?.materialSlot;
              if (effSlot) return effSlot === slot;
              return inferElementMaterialSlots(base).includes(slot);
            };

            let nextElementOverrides = current.elementOverrides;
            let elOverridesChanged = false;
            for (const [eid, ov] of Object.entries(current.elementOverrides)) {
              if (!ov?.customMaterial || !elementUsesSlot(eid)) continue;
              const stripped = stripConflictingFields(ov.customMaterial);
              if (stripped === ov.customMaterial) continue;
              if (!elOverridesChanged) {
                nextElementOverrides = { ...current.elementOverrides };
                elOverridesChanged = true;
              }
              const nextOv = { ...ov };
              if (stripped) nextOv.customMaterial = stripped;
              else delete nextOv.customMaterial;
              if (Object.keys(nextOv).length > 0) nextElementOverrides[eid] = nextOv;
              else delete nextElementOverrides[eid];
            }

            let nextGroups = current.groups;
            let groupsChanged = false;
            const effGroups = resolveEffectiveGroups(bp, current).groups;
            for (const [gid, grp] of Object.entries(current.groups)) {
              if (!grp?.customMaterial) continue;
              const memberIds = effGroups[gid]
                ? collectAllGroupMemberIds(gid, effGroups)
                : grp.memberIds;
              if (!memberIds.some((mid) => elementUsesSlot(mid))) continue;
              const stripped = stripConflictingFields(grp.customMaterial);
              if (stripped === grp.customMaterial) continue;
              if (!groupsChanged) {
                nextGroups = { ...current.groups };
                groupsChanged = true;
              }
              const nextGrp = { ...grp };
              if (stripped) nextGrp.customMaterial = stripped;
              else delete nextGrp.customMaterial;
              nextGroups[gid] = nextGrp;
            }

            return {
              ...current,
              materialOverrides: nextMaterials,
              ...(elOverridesChanged ? { elementOverrides: nextElementOverrides } : {}),
              ...(groupsChanged ? { groups: nextGroups } : {}),
            };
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

      setElementMaterialSlot: (elementId, slot) => {
        const base = findBaseElement(elementId);
        if (!base) return;
        const nextSlot =
          slot === null || slot === base.materialSlot ? undefined : slot;
        get().applyElementOverride(elementId, { materialSlot: nextSlot });
      },

      setGroupMaterialSlot: (groupId, slot) => {
        const bp = get().blueprint;
        const st = get().studioState;
        if (!bp || !st) return;
        const effective = resolveEffectiveGroups(bp, st);
        if (!effective.groups[groupId]) return;
        const memberIds = collectAllGroupMemberIds(groupId, effective.groups);
        if (memberIds.length === 0) return;
        commitStudioState((current) => {
          const nextOverrides = { ...current.elementOverrides };
          for (const mid of memberIds) {
            const base = findBaseElement(mid);
            if (!base) continue;
            const nextSlot = slot === base.materialSlot ? undefined : slot;
            const cleaned = cleanOverrideObject({
              ...(nextOverrides[mid] ?? {}),
              materialSlot: nextSlot,
            });
            if (cleaned) nextOverrides[mid] = cleaned;
            else delete nextOverrides[mid];
          }
          return { ...current, elementOverrides: nextOverrides };
        });
      },

      setElementMaterialOverride: (elementId, override, opts) => {
        const cleaned = cleanMaterialOverride(override);
        get().applyElementOverride(
          elementId,
          { customMaterial: cleaned ?? undefined },
          opts,
        );
      },

      setElementsMaterialOverride: (elementIds, override, opts) => {
        const uniqueIds = Array.from(new Set(elementIds));
        if (uniqueIds.length === 0) return;
        if (uniqueIds.length === 1) {
          get().setElementMaterialOverride(uniqueIds[0], override, opts);
          return;
        }
        const cleaned = cleanMaterialOverride(override);
        commitStudioState(
          (current) => {
            const nextOverrides = { ...current.elementOverrides };
            for (const id of uniqueIds) {
              const cleanedOv = cleanOverrideObject({
                ...(nextOverrides[id] ?? {}),
                customMaterial: cleaned ? cloneState(cleaned) : undefined,
              });
              if (cleanedOv) nextOverrides[id] = cleanedOv;
              else delete nextOverrides[id];
            }
            return { ...current, elementOverrides: nextOverrides };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      patchElementsMaterialOverride: (elementIds, patch, opts) => {
        const uniqueIds = Array.from(new Set(elementIds));
        if (uniqueIds.length === 0) return;
        const cleanedPatch = cleanMaterialOverride(patch);
        if (!cleanedPatch) return;
        commitStudioState(
          (current) => {
            const nextOverrides = { ...current.elementOverrides };
            for (const id of uniqueIds) {
              const existing = nextOverrides[id]?.customMaterial;
              const merged = mergeCustomMaterialOverrides(existing, cleanedPatch);
              if (merged && cleanedPatch.pbrLayer?.texture !== undefined && 'texture' in merged) {
                delete merged.texture;
              }
              const cleanedMat = cleanMaterialOverride(merged ?? null);
              const cleanedOv = cleanOverrideObject({
                ...(nextOverrides[id] ?? {}),
                customMaterial: cleanedMat ? cloneState(cleanedMat) : undefined,
              });
              if (cleanedOv) nextOverrides[id] = cleanedOv;
              else delete nextOverrides[id];
            }
            return { ...current, elementOverrides: nextOverrides };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      patchElementsTextureParams: (elementIds, texPatch, opts) => {
        const uniqueIds = Array.from(new Set(elementIds));
        if (uniqueIds.length === 0) return;
        if (!texPatch || Object.keys(texPatch).length === 0) return;
        const bp = get().blueprint;

        commitStudioState(
          (current) => {
            const allElements = [
              ...(bp?.elements ?? []),
              ...current.userAddedElements,
            ];
            const elById = new Map(allElements.map((e) => [e.id, e]));
            const effectiveGroups = resolveEffectiveGroups(bp, current);
            const nextOverrides = { ...current.elementOverrides };
            let anyChanged = false;

            for (const id of uniqueIds) {
              const el = elById.get(id);
              const prevOv = current.elementOverrides[id];
              const slot = prevOv?.materialSlot ?? el?.materialSlot;

              // Resolve this element's OWN effective texture (slot -> group chain -> element)
              const normSlotDef =
                slot && bp?.defaultMaterialOverrides?.[slot]
                  ? migrateLegacyMaterialOverride(bp.defaultMaterialOverrides[slot])
                  : undefined;
              const normSlotUser =
                slot && current.materialOverrides[slot]
                  ? migrateLegacyMaterialOverride(current.materialOverrides[slot])
                  : undefined;
              const slotMat = mergeCustomMaterialOverrides(normSlotDef, normSlotUser);

              const immGrp = effectiveGroups.elementImmediateGroup.get(id);
              const chain = immGrp
                ? getGroupAncestorChain(immGrp, effectiveGroups.groups)
                : [];
              const localMat = mergeGroupChainMaterials(
                el?.customMaterial
                  ? [{ customMaterial: el.customMaterial }, ...chain]
                  : chain,
                prevOv?.customMaterial,
              );
              const effMat = mergeCustomMaterialOverrides(slotMat, localMat);
              const ownTex = effMat?.pbrLayer?.texture;
              if (!ownTex?.url) continue;

              const nextTex = applyCustomTextureParamPatch(ownTex, texPatch);
              const merged = mergeCustomMaterialOverrides(prevOv?.customMaterial, {
                pbrLayer: { texture: nextTex },
              });
              if (merged && 'texture' in merged) {
                delete merged.texture;
              }
              const cleanedMat = cleanMaterialOverride(merged ?? null);
              const cleanedOv = cleanOverrideObject({
                ...(prevOv ?? {}),
                customMaterial: cleanedMat ? cloneState(cleanedMat) : undefined,
              });
              if (cleanedOv) nextOverrides[id] = cleanedOv;
              else delete nextOverrides[id];
              anyChanged = true;
            }

            if (!anyChanged) return null;
            return { ...current, elementOverrides: nextOverrides };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      resetElementsMaterialLayerField: (elementIds, layerKey, field, opts) => {
        const uniqueIds = Array.from(new Set(elementIds));
        if (uniqueIds.length === 0) return;
        commitStudioState(
          (current) => {
            const nextOverrides = { ...current.elementOverrides };
            let changed = false;
            for (const id of uniqueIds) {
              const prevOv = nextOverrides[id];
              const existingMat = prevOv?.customMaterial;
              if (!existingMat) continue;
              const nextMat: CustomMaterialOverride = cloneState(existingMat);
              const existingLayer = nextMat[layerKey] as Record<string, unknown> | undefined;
              let itemChanged = false;
              if (existingLayer && field in existingLayer) {
                delete existingLayer[field];
                if (Object.keys(existingLayer).length === 0) {
                  delete nextMat[layerKey];
                }
                itemChanged = true;
              }
              if (
                layerKey === 'colorLayer' &&
                (field === 'color' || field === 'roughness' || field === 'metalness') &&
                field in nextMat
              ) {
                delete nextMat[field];
                itemChanged = true;
              } else if (layerKey === 'stylizedLayer') {
                if (field === 'handPaintStrength' && 'handPaintBlend' in nextMat) {
                  delete nextMat.handPaintBlend;
                  itemChanged = true;
                } else if (field in nextMat) {
                  delete nextMat[field as keyof CustomMaterialOverride];
                  itemChanged = true;
                }
              } else if (layerKey === 'pbrLayer' && field === 'texture' && 'texture' in nextMat) {
                delete nextMat.texture;
                itemChanged = true;
              }
              if (!itemChanged) continue;
              changed = true;
              const cleanedMat = cleanMaterialOverride(nextMat);
              const cleanedOv = cleanOverrideObject({
                ...prevOv,
                customMaterial: cleanedMat ?? undefined,
              });
              if (cleanedOv) nextOverrides[id] = cleanedOv;
              else delete nextOverrides[id];
            }
            if (!changed) return null;
            return { ...current, elementOverrides: nextOverrides };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      resetElementsMaterialProperty: (elementIds, prop, opts) => {
        const uniqueIds = Array.from(new Set(elementIds));
        if (uniqueIds.length === 0) return;
        commitStudioState(
          (current) => {
            const nextOverrides = { ...current.elementOverrides };
            let changed = false;
            for (const id of uniqueIds) {
              const prevOv = nextOverrides[id];
              if (!prevOv?.customMaterial || prevOv.customMaterial[prop] === undefined) continue;
              changed = true;
              const nextMat: CustomMaterialOverride = { ...prevOv.customMaterial, [prop]: undefined };
              const cleanedMat = cleanMaterialOverride(nextMat);
              const cleanedOv = cleanOverrideObject({
                ...prevOv,
                customMaterial: cleanedMat ?? undefined,
              });
              if (cleanedOv) nextOverrides[id] = cleanedOv;
              else delete nextOverrides[id];
            }
            if (!changed) return null;
            return { ...current, elementOverrides: nextOverrides };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      resetElementMaterialProperty: (elementId, prop) => {
        const st = get().studioState;
        if (!st) return;
        const existing = st.elementOverrides[elementId]?.customMaterial;
        if (!existing || existing[prop] === undefined) return;
        get().setElementMaterialOverride(elementId, { ...existing, [prop]: undefined });
      },

      patchAllMaterialsOverride: (patch, opts) => {
        const cleanedPatch = cleanMaterialOverride(patch);
        if (!cleanedPatch) return;
        const normPatch = migrateLegacyMaterialOverride(cleanedPatch);
        const patchedLayers: Array<'colorLayer' | 'pbrLayer' | 'stylizedLayer'> = [];
        if (normPatch.colorLayer && Object.keys(normPatch.colorLayer).length > 0) {
          patchedLayers.push('colorLayer');
        }
        if (normPatch.pbrLayer && Object.keys(normPatch.pbrLayer).length > 0) {
          patchedLayers.push('pbrLayer');
        }
        if (normPatch.stylizedLayer && Object.keys(normPatch.stylizedLayer).length > 0) {
          patchedLayers.push('stylizedLayer');
        }

        const usedSlots = get().usedMaterialSlots;
        const targetSlots: readonly MaterialSlotName[] =
          usedSlots.length > 0 ? usedSlots : MATERIAL_SLOT_NAMES;
        const bp = get().blueprint;

        commitStudioState(
          (current) => {
            const nextMaterials: Record<string, CustomMaterialOverride> = {
              ...current.materialOverrides,
            };
            for (const slot of targetSlots) {
              const existing = nextMaterials[slot];
              const merged = mergeCustomMaterialOverrides(existing, cleanedPatch);
              if (merged && cleanedPatch.pbrLayer?.texture !== undefined && 'texture' in merged) {
                delete merged.texture;
              }
              const cleanedMat = cleanMaterialOverride(merged ?? null);
              if (cleanedMat) nextMaterials[slot] = cloneState(cleanedMat);
              else delete nextMaterials[slot];
            }

            // Build per-entity filtered layer patch for existing element/group overrides that
            // already define the same layer(s), so local overrides don't mask whole-scene edits.
            const buildMatchingLayerPatch = (
              existingMat: CustomMaterialOverride,
            ): CustomMaterialOverride | null => {
              if (patchedLayers.length === 0) return null;
              const existingNorm = migrateLegacyMaterialOverride(existingMat);
              const subPatch: CustomMaterialOverride = {};
              let hasAny = false;
              for (const lk of patchedLayers) {
                const exLayer = existingNorm[lk];
                if (exLayer && Object.keys(exLayer).length > 0 && normPatch[lk]) {
                  (subPatch as Record<string, unknown>)[lk] = cloneState(normPatch[lk]);
                  hasAny = true;
                }
              }
              return hasAny ? subPatch : null;
            };

            let elementOverridesChanged = false;
            const nextElementOverrides = { ...current.elementOverrides };
            for (const [elId, prevOv] of Object.entries(current.elementOverrides)) {
              if (!prevOv?.customMaterial) continue;
              const subPatch = buildMatchingLayerPatch(prevOv.customMaterial);
              if (!subPatch) continue;
              const merged = mergeCustomMaterialOverrides(prevOv.customMaterial, subPatch);
              if (merged && subPatch.pbrLayer?.texture !== undefined && 'texture' in merged) {
                delete merged.texture;
              }
              const cleanedMat = cleanMaterialOverride(merged ?? null);
              const cleanedOv = cleanOverrideObject({
                ...prevOv,
                customMaterial: cleanedMat ? cloneState(cleanedMat) : undefined,
              });
              if (cleanedOv) nextElementOverrides[elId] = cleanedOv;
              else delete nextElementOverrides[elId];
              elementOverridesChanged = true;
            }

            let groupsChanged = false;
            const nextGroups = { ...current.groups };
            const effectiveGroups =
              Object.keys(current.groups).length > 0
                ? resolveEffectiveGroups(bp, current)
                : null;
            for (const [gid, prevGrp] of Object.entries(current.groups)) {
              if (!prevGrp?.customMaterial) continue;
              const subPatch = buildMatchingLayerPatch(prevGrp.customMaterial);
              if (!subPatch) continue;
              const merged = mergeCustomMaterialOverrides(prevGrp.customMaterial, subPatch);
              if (merged && subPatch.pbrLayer?.texture !== undefined && 'texture' in merged) {
                delete merged.texture;
              }
              const cleanedMat = cleanMaterialOverride(merged ?? null);
              const cleanedGrp = cleanElementGroup(
                {
                  ...prevGrp,
                  customMaterial: cleanedMat ? cloneState(cleanedMat) : undefined,
                },
                effectiveGroups?.defaultCategoryNames.get(gid),
              );
              if (cleanedGrp) nextGroups[gid] = cleanedGrp;
              else delete nextGroups[gid];
              groupsChanged = true;
            }

            return {
              ...current,
              materialOverrides: nextMaterials,
              ...(elementOverridesChanged ? { elementOverrides: nextElementOverrides } : {}),
              ...(groupsChanged ? { groups: nextGroups } : {}),
            };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      patchAllMaterialsTextureParams: (texPatch, opts) => {
        if (!texPatch || Object.keys(texPatch).length === 0) return;
        const usedSlots = get().usedMaterialSlots;
        const targetSlots: readonly MaterialSlotName[] =
          usedSlots.length > 0 ? usedSlots : MATERIAL_SLOT_NAMES;
        const bp = get().blueprint;

        commitStudioState(
          (current) => {
            let anyChanged = false;
            const nextMaterials: Record<string, CustomMaterialOverride> = {
              ...current.materialOverrides,
            };

            // 1. Patch every textured slot while strictly locking each slot's own texture URL
            for (const slot of targetSlots) {
              const normDef = bp?.defaultMaterialOverrides?.[slot]
                ? migrateLegacyMaterialOverride(bp.defaultMaterialOverrides[slot])
                : undefined;
              const existing = current.materialOverrides[slot];
              const normUser = existing ? migrateLegacyMaterialOverride(existing) : undefined;
              const effectiveSlot = mergeCustomMaterialOverrides(normDef, normUser);
              const ownTex = effectiveSlot?.pbrLayer?.texture;
              if (!ownTex?.url) continue;

              const nextTex = applyCustomTextureParamPatch(ownTex, texPatch);
              const merged = mergeCustomMaterialOverrides(existing, {
                pbrLayer: { texture: nextTex },
              });
              if (merged && 'texture' in merged) {
                delete merged.texture;
              }
              const cleanedMat = cleanMaterialOverride(merged ?? null);
              if (cleanedMat) nextMaterials[slot] = cloneState(cleanedMat);
              else delete nextMaterials[slot];
              anyChanged = true;
            }

            // 2. Patch any element override that defines its own custom texture URL
            let elementOverridesChanged = false;
            const nextElementOverrides = { ...current.elementOverrides };
            for (const [elId, prevOv] of Object.entries(current.elementOverrides)) {
              if (!prevOv?.customMaterial) continue;
              const normEl = migrateLegacyMaterialOverride(prevOv.customMaterial);
              const ownTex = normEl.pbrLayer?.texture;
              if (!ownTex?.url) continue;

              const nextTex = applyCustomTextureParamPatch(ownTex, texPatch);
              const merged = mergeCustomMaterialOverrides(prevOv.customMaterial, {
                pbrLayer: { texture: nextTex },
              });
              if (merged && 'texture' in merged) {
                delete merged.texture;
              }
              const cleanedMat = cleanMaterialOverride(merged ?? null);
              const cleanedOv = cleanOverrideObject({
                ...prevOv,
                customMaterial: cleanedMat ? cloneState(cleanedMat) : undefined,
              });
              if (cleanedOv) nextElementOverrides[elId] = cleanedOv;
              else delete nextElementOverrides[elId];
              elementOverridesChanged = true;
              anyChanged = true;
            }

            // 3. Patch any group override that defines its own custom texture URL
            let groupsChanged = false;
            const nextGroups = { ...current.groups };
            const effectiveGroups =
              Object.keys(current.groups).length > 0
                ? resolveEffectiveGroups(bp, current)
                : null;
            for (const [gid, prevGrp] of Object.entries(current.groups)) {
              if (!prevGrp?.customMaterial) continue;
              const normGrp = migrateLegacyMaterialOverride(prevGrp.customMaterial);
              const ownTex = normGrp.pbrLayer?.texture;
              if (!ownTex?.url) continue;

              const nextTex = applyCustomTextureParamPatch(ownTex, texPatch);
              const merged = mergeCustomMaterialOverrides(prevGrp.customMaterial, {
                pbrLayer: { texture: nextTex },
              });
              if (merged && 'texture' in merged) {
                delete merged.texture;
              }
              const cleanedMat = cleanMaterialOverride(merged ?? null);
              const cleanedGrp = cleanElementGroup(
                {
                  ...prevGrp,
                  customMaterial: cleanedMat ? cloneState(cleanedMat) : undefined,
                },
                effectiveGroups?.defaultCategoryNames.get(gid),
              );
              if (cleanedGrp) nextGroups[gid] = cleanedGrp;
              else delete nextGroups[gid];
              groupsChanged = true;
              anyChanged = true;
            }

            if (!anyChanged) return null;
            return {
              ...current,
              materialOverrides: nextMaterials,
              ...(elementOverridesChanged ? { elementOverrides: nextElementOverrides } : {}),
              ...(groupsChanged ? { groups: nextGroups } : {}),
            };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      resetAllMaterialsLayerField: (layerKey, field, opts) => {
        const bp = get().blueprint;
        const stripFieldFromMat = (
          existingMat: CustomMaterialOverride,
        ): { changed: boolean; nextMat: CustomMaterialOverride | null } => {
          const nextMat: CustomMaterialOverride = cloneState(existingMat);
          const existingLayer = nextMat[layerKey] as Record<string, unknown> | undefined;
          let itemChanged = false;
          if (existingLayer && field in existingLayer) {
            delete existingLayer[field];
            if (Object.keys(existingLayer).length === 0) {
              delete nextMat[layerKey];
            }
            itemChanged = true;
          }
          if (
            layerKey === 'colorLayer' &&
            (field === 'color' || field === 'roughness' || field === 'metalness') &&
            field in nextMat
          ) {
            delete nextMat[field];
            itemChanged = true;
          } else if (layerKey === 'stylizedLayer') {
            if (field === 'handPaintStrength' && 'handPaintBlend' in nextMat) {
              delete nextMat.handPaintBlend;
              itemChanged = true;
            } else if (field in nextMat) {
              delete nextMat[field as keyof CustomMaterialOverride];
              itemChanged = true;
            }
          } else if (layerKey === 'pbrLayer' && field === 'texture' && 'texture' in nextMat) {
            delete nextMat.texture;
            itemChanged = true;
          }
          return { changed: itemChanged, nextMat: itemChanged ? cleanMaterialOverride(nextMat) : existingMat };
        };

        commitStudioState(
          (current) => {
            let anyChanged = false;

            const nextMaterials = { ...current.materialOverrides };
            for (const [slot, existingMat] of Object.entries(current.materialOverrides)) {
              if (!existingMat) continue;
              const { changed, nextMat } = stripFieldFromMat(existingMat);
              if (!changed) continue;
              anyChanged = true;
              if (nextMat) nextMaterials[slot] = nextMat;
              else delete nextMaterials[slot];
            }

            const nextElementOverrides = { ...current.elementOverrides };
            for (const [elId, prevOv] of Object.entries(current.elementOverrides)) {
              if (!prevOv?.customMaterial) continue;
              const { changed, nextMat } = stripFieldFromMat(prevOv.customMaterial);
              if (!changed) continue;
              anyChanged = true;
              const cleanedOv = cleanOverrideObject({
                ...prevOv,
                customMaterial: nextMat ?? undefined,
              });
              if (cleanedOv) nextElementOverrides[elId] = cleanedOv;
              else delete nextElementOverrides[elId];
            }

            const nextGroups = { ...current.groups };
            const effectiveGroups =
              Object.keys(current.groups).length > 0
                ? resolveEffectiveGroups(bp, current)
                : null;
            for (const [gid, prevGrp] of Object.entries(current.groups)) {
              if (!prevGrp?.customMaterial) continue;
              const { changed, nextMat } = stripFieldFromMat(prevGrp.customMaterial);
              if (!changed) continue;
              anyChanged = true;
              const cleanedGrp = cleanElementGroup(
                {
                  ...prevGrp,
                  customMaterial: nextMat ?? undefined,
                },
                effectiveGroups?.defaultCategoryNames.get(gid),
              );
              if (cleanedGrp) nextGroups[gid] = cleanedGrp;
              else delete nextGroups[gid];
            }

            if (!anyChanged) return null;
            return {
              ...current,
              materialOverrides: nextMaterials,
              elementOverrides: nextElementOverrides,
              groups: nextGroups,
            };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
      },

      resetAllMaterialsOverride: (opts) => {
        const bp = get().blueprint;
        commitStudioState(
          (current) => {
            let anyChanged = Object.keys(current.materialOverrides).length > 0;

            const nextElementOverrides = { ...current.elementOverrides };
            for (const [elId, prevOv] of Object.entries(current.elementOverrides)) {
              if (!prevOv?.customMaterial) continue;
              anyChanged = true;
              const cleanedOv = cleanOverrideObject({
                ...prevOv,
                customMaterial: undefined,
              });
              if (cleanedOv) nextElementOverrides[elId] = cleanedOv;
              else delete nextElementOverrides[elId];
            }

            const nextGroups = { ...current.groups };
            const effectiveGroups =
              Object.keys(current.groups).length > 0
                ? resolveEffectiveGroups(bp, current)
                : null;
            for (const [gid, prevGrp] of Object.entries(current.groups)) {
              if (!prevGrp?.customMaterial) continue;
              anyChanged = true;
              const cleanedGrp = cleanElementGroup(
                {
                  ...prevGrp,
                  customMaterial: undefined,
                },
                effectiveGroups?.defaultCategoryNames.get(gid),
              );
              if (cleanedGrp) nextGroups[gid] = cleanedGrp;
              else delete nextGroups[gid];
            }

            if (!anyChanged) return null;
            return {
              ...current,
              materialOverrides: {},
              elementOverrides: nextElementOverrides,
              groups: nextGroups,
            };
          },
          { recordHistory: opts?.recordHistory ?? true },
        );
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
              const nextTextures = get().textures.includes(data.filename)
                ? get().textures
                : [...get().textures, data.filename];
              get().sceneController?.setAvailableTextures?.(slug, nextTextures);
              set({ textures: nextTextures });
              const cached = buildingResponseCache.get(slug);
              if (cached) {
                cacheBuildingResponse(slug, { ...cached, textures: nextTextures });
              }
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
              const nextAssets = get().assets.includes(data.filename)
                ? get().assets
                : [...get().assets, data.filename];
              set({ assets: nextAssets });
              const cached = buildingResponseCache.get(slug);
              if (cached) {
                cacheBuildingResponse(slug, { ...cached, assets: nextAssets });
              }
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

            const derived = deriveUsedMaterialSlotsFromData(bakedBp, freshState);
            abortInFlightLoad();
            invalidateBuildingResponseCache(bakedBp.slug);
            const copiedTextures = [...get().textures];
            get().sceneController?.setAvailableTextures?.(bakedBp.slug, copiedTextures);
            set({
              activeSlug: bakedBp.slug,
              blueprint: bakedBp,
              studioState: freshState,
              textures: copiedTextures,
              referenceUrl: resolveEffectiveReferenceUrl(bakedBp, freshState, inheritedRef),
              usedMaterialSlots: derived.slots,
              materialSlotCounts: derived.counts,
              hoveredMaterialSlot: null,
              pbrPreviews: {},
              pbrPreviewTextureUrls: {},
              selectedElementId: null,
              selectedElementIds: [],
              selectionAnchorId: null,
              selectedGroupId: null,
              selectedGroupIds: [],
              hoveredElementId: null,
              historyPast: [],
              historyFuture: [],
              canUndo: false,
              canRedo: false,
              isLoading: false,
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

          const derived = deriveUsedMaterialSlotsFromData(bakedBp, freshState);
          abortInFlightLoad();
          get().sceneController?.setAvailableTextures?.(null, []);
          set({
            activeSlug: bakedBp.slug,
            blueprint: bakedBp,
            studioState: freshState,
            referenceUrl: resolveEffectiveReferenceUrl(bakedBp, freshState, inheritedRef),
            usedMaterialSlots: derived.slots,
            materialSlotCounts: derived.counts,
            hoveredMaterialSlot: null,
            pbrPreviews: {},
            pbrPreviewTextureUrls: {},
            selectedElementId: null,
            selectedElementIds: [],
            selectionAnchorId: null,
            selectedGroupId: null,
            selectedGroupIds: [],
            hoveredElementId: null,
            historyPast: [],
            historyFuture: [],
            canUndo: false,
            canRedo: false,
            isLoading: false,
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

        invalidateBuildingResponseCache(bp.slug);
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
        set({
          selectedElementId: null,
          selectedElementIds: [],
          selectionAnchorId: null,
          selectedGroupId: null,
          selectedGroupIds: [],
        });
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
          const effJson = resolveEffectiveGroups(nextBp, nextSt);
          const prevGrps =
            get().selectedGroupIds.length > 0
              ? get().selectedGroupIds
              : get().selectedGroupId
                ? [get().selectedGroupId!]
                : [];
          const nextGrpIds = prevGrps.filter((gid) => Boolean(effJson.groups[gid]));
          const nextGrp = nextGrpIds.length === 1 ? nextGrpIds[0] : null;
          const nextIds =
            nextGrpIds.length > 0
              ? Array.from(
                  new Set(
                    nextGrpIds.flatMap((gid) =>
                      collectAllGroupMemberIds(gid, effJson.groups),
                    ),
                  ),
                )
              : get().selectedElementIds.filter(
                  (id) => liveJsonIds.has(id) && !nextSt.elementOverrides[id]?.deleted,
                );
          const nextPrimary = nextGrpIds.length > 0 ? null : (nextIds[nextIds.length - 1] ?? null);
          const derived = deriveUsedMaterialSlotsFromData(nextBp, nextSt);
          abortInFlightLoad();
          invalidateBuildingResponseCache(nextBp.slug);
          set({
            activeSlug: nextBp.slug,
            blueprint: nextBp,
            studioState: nextSt,
            usedMaterialSlots: derived.slots,
            materialSlotCounts: derived.counts,
            selectedGroupId: nextGrp,
            selectedGroupIds: nextGrpIds,
            selectedElementIds: nextIds,
            selectedElementId: nextPrimary,
            selectionAnchorId: nextPrimary,
            isLoading: false,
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
            invalidateBuildingResponseCache(nextBp.slug);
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

      saveExportToServer: async (filename, content) => {
        if (get().portableMode) {
          return { ok: false, error: 'Недоступно в портативном режиме' };
        }
        try {
          const isJson = filename.toLowerCase().endsWith('.json');
          let dataUrl = content;
          if (isJson && !content.startsWith('data:')) {
            const bytes = new TextEncoder().encode(content);
            let binary = '';
            const chunkSize = 0x8000;
            for (let i = 0; i < bytes.length; i += chunkSize) {
              binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
            }
            dataUrl = `data:application/json;base64,${btoa(binary)}`;
          }
          const payload: Record<string, string> = { filename, dataUrl };
          if (isJson && !content.startsWith('data:')) {
            payload.text = content;
          }
          const res = await fetch('/api/exports', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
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
        const effRestored = resolveEffectiveGroups(blueprint, restored);
        const prevGrps =
          get().selectedGroupIds.length > 0
            ? get().selectedGroupIds
            : get().selectedGroupId
              ? [get().selectedGroupId!]
              : [];
        const nextGrpIds = prevGrps.filter((gid) => Boolean(effRestored.groups[gid]));
        const nextGrpId = nextGrpIds.length === 1 ? nextGrpIds[0] : null;
        const nextSelIds =
          nextGrpIds.length > 0
            ? Array.from(
                new Set(
                  nextGrpIds.flatMap((gid) =>
                    collectAllGroupMemberIds(gid, effRestored.groups),
                  ),
                ),
              )
            : get().selectedElementIds.filter(
                (id) => liveIds.has(id) && !restored.elementOverrides[id]?.deleted,
              );
        const nextPrimary = nextGrpIds.length > 0 ? null : (nextSelIds[nextSelIds.length - 1] ?? null);
        const derivedUndo = deriveUsedMaterialSlotsFromData(blueprint, restored);
        set({
          studioState: restored,
          referenceUrl: nextRef,
          usedMaterialSlots: derivedUndo.slots,
          materialSlotCounts: derivedUndo.counts,
          selectedGroupId: nextGrpId,
          selectedGroupIds: nextGrpIds,
          selectedElementIds: nextSelIds,
          selectedElementId: nextPrimary,
          selectionAnchorId: nextPrimary,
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
        const effRestored = resolveEffectiveGroups(blueprint, restored);
        const prevGrps =
          get().selectedGroupIds.length > 0
            ? get().selectedGroupIds
            : get().selectedGroupId
              ? [get().selectedGroupId!]
              : [];
        const nextGrpIds = prevGrps.filter((gid) => Boolean(effRestored.groups[gid]));
        const nextGrpId = nextGrpIds.length === 1 ? nextGrpIds[0] : null;
        const nextSelIds =
          nextGrpIds.length > 0
            ? Array.from(
                new Set(
                  nextGrpIds.flatMap((gid) =>
                    collectAllGroupMemberIds(gid, effRestored.groups),
                  ),
                ),
              )
            : get().selectedElementIds.filter(
                (id) => liveIds.has(id) && !restored.elementOverrides[id]?.deleted,
              );
        const nextPrimary = nextGrpIds.length > 0 ? null : (nextSelIds[nextSelIds.length - 1] ?? null);
        const derivedRedo = deriveUsedMaterialSlotsFromData(blueprint, restored);
        set({
          studioState: restored,
          referenceUrl: nextRef,
          usedMaterialSlots: derivedRedo.slots,
          materialSlotCounts: derivedRedo.counts,
          selectedGroupId: nextGrpId,
          selectedGroupIds: nextGrpIds,
          selectedElementIds: nextSelIds,
          selectedElementId: nextPrimary,
          selectionAnchorId: nextPrimary,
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
