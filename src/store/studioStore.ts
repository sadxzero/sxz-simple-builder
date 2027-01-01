import { create } from 'zustand';
import type {
  BlueprintElement,
  BuildingBlueprint,
  StudioState,
} from '../types/blueprint';
import {
  AUTOSAVE_DEBOUNCE_MS,
  IS_PORTABLE_BUILD,
  MAX_HISTORY,
  STORAGE_BUILDINGS_KEY,
  STORAGE_STATES_KEY,
  type BuildingSummary,
  type StoreSliceContext,
  type StudioStore,
  type StudioStoreState,
} from './types';
import {
  createStoreRuntimeContext,
  deriveUsedMaterialSlotsFromData,
  loadInitialExportOptions,
  loadInitialInspectorWidth,
  readStorageJson,
  resolveEffectiveReferenceUrl,
  summaryFromBlueprint,
  writeStorageJson,
} from './storeHelpers';
import { createBridgeSlice } from './slices/bridgeSlice';
import { createElementsSlice } from './slices/elementsSlice';
import { createGroupsSlice } from './slices/groupsSlice';
import { createMaterialsSlice } from './slices/materialsSlice';
import { createLightingUiSlice } from './slices/lightingUiSlice';

export {
  DEFAULT_EXPORT_OPTIONS,
  DEFAULT_INSPECTOR_WIDTH,
  MAX_INSPECTOR_WIDTH,
  MIN_INSPECTOR_WIDTH,
  type BridgeStatus,
  type BuildingSummary,
  type CameraUpdateInput,
  type FourAnglesExportOptions,
  type FourAnglesExportResult,
  type HistoryOptions,
  type InspectorTab,
  type OrthoViewsExportOptions,
  type OrthoViewsExportResult,
  type PBRPreviewMaps,
  type SceneController,
  type SnapStep,
  type StudioStore,
  type StudioStoreState,
  type ToastNotification,
  type TransformMode,
  type VfxSpritesheetExportOptions,
  type VfxSpritesheetExportResult,
} from './types';

export {
  countManualEdits,
  deriveUsedMaterialSlotsFromData,
  getPrimaryMaterialSlot,
  normalizeAngleDeg,
} from './storeHelpers';

export function createStudioStore(): StudioStore {
  // Per-store runtime internals (never shared across isolated test stores)
  const runtime = createStoreRuntimeContext();

  const store = create<StudioStoreState>()((set, get) => {
    const syncLocalBuildingsList = () => {
      const summaries: BuildingSummary[] = [];
      for (const [slug, bp] of runtime.localBlueprints.entries()) {
        summaries.push(summaryFromBlueprint(bp, runtime.localStates.get(slug)?.updatedAt));
      }
      set({ buildings: summaries });
    };

    const persistPortableBuilding = (bp: BuildingBlueprint) => {
      runtime.localBlueprints.set(bp.slug, bp);
      if (!get().portableMode) return;
      const saved = readStorageJson<Record<string, BuildingBlueprint>>(STORAGE_BUILDINGS_KEY, {});
      saved[bp.slug] = bp;
      writeStorageJson(STORAGE_BUILDINGS_KEY, saved);
    };

    const persistPortableState = (slug: string, st: StudioState) => {
      runtime.localStates.set(slug, st);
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
        if (runtime.saveTimer) clearTimeout(runtime.saveTimer);
        runtime.saveTimer = setTimeout(() => {
          runtime.saveTimer = null;
          const activeSlug = get().activeSlug;
          const activeState = get().studioState;
          if (activeSlug && activeState) {
            persistPortableState(activeSlug, activeState);
          }
        }, 250);
        return;
      }

      if (!runtime.bridgeEnabled) return;
      if (runtime.saveTimer) clearTimeout(runtime.saveTimer);
      runtime.saveTimer = setTimeout(() => {
        runtime.saveTimer = null;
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
        if (runtime.batchSnapshot !== null) {
          runtime.batchDirty = true;
        } else {
          pushHistorySnapshot(current);
        }
      }

      const prevRef = get().referenceUrl;
      const nextRef =
        nextState.referenceImage !== current.referenceImage
          ? resolveEffectiveReferenceUrl(get().blueprint, nextState, runtime.baseReferenceFallback)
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
        runtime.localStates.set(get().activeSlug!, nextState);
      }

      // Defer save until endHistoryBatch when dragging sliders at 60fps
      if (triggerSave && runtime.batchSnapshot === null) {
        scheduleAutoSave();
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

    const ctx: StoreSliceContext = {
      set,
      get,
      runtime,
      syncLocalBuildingsList,
      persistPortableBuilding,
      persistPortableState,
      pushHistorySnapshot,
      scheduleAutoSave,
      commitStudioState,
      findBaseElement,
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

      ...createBridgeSlice(ctx),
      ...createElementsSlice(ctx),
      ...createGroupsSlice(ctx),
      ...createMaterialsSlice(ctx),
      ...createLightingUiSlice(ctx),
    };
  });

  return store;
}

export const useStudioStore = createStudioStore();
