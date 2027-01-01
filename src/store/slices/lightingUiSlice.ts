import {
  DEFAULT_DEFORM,
  DEFAULT_LIGHTING,
  ExportOptionsSchema,
  type CameraPreset,
  type DeformConfig,
  type LightingConfig,
  type StudioState,
  type Vec3,
} from '../../types/blueprint';
import {
  collectAllGroupMemberIds,
  resolveEffectiveGroups,
} from '../../engine/groupTransform';
import {
  DEFAULT_EXPORT_OPTIONS,
  MAX_HISTORY,
  MAX_INSPECTOR_WIDTH,
  MIN_INSPECTOR_WIDTH,
  STORAGE_EXPORT_OPTIONS_KEY,
  STORAGE_INSPECTOR_WIDTH_KEY,
  type StoreSliceContext,
  type StudioStoreState,
} from '../types';
import {
  deriveUsedMaterialSlotsFromData,
  isVecEqual,
  normalizeAngleDeg,
  resolveEffectiveReferenceUrl,
  round4,
  writeStorageJson,
} from '../storeHelpers';

export type LightingUiSliceActions = Pick<
  StudioStoreState,
  | 'setTransformMode'
  | 'setSnapEnabled'
  | 'setSnapStep'
  | 'setRotateSnapDeg'
  | 'setSunGizmoVisible'
  | 'setAoDebugMode'
  | 'setInspectorOpen'
  | 'setInspectorWidth'
  | 'setActiveTab'
  | 'setExportPopoverOpen'
  | 'setReferencePreviewOpen'
  | 'setPolygonBuilderOpen'
  | 'toggleViewfinder'
  | 'setShowViewfinder'
  | 'updateExportOptions'
  | 'resetExportOption'
  | 'beginHistoryBatch'
  | 'endHistoryBatch'
  | 'setDetailLevel'
  | 'setBuildingRotationY'
  | 'rotateBuildingBy'
  | 'updateBuildingDeform'
  | 'resetBuildingDeformParam'
  | 'resetBuildingDeform'
  | 'updateElementDeform'
  | 'setVfxPaused'
  | 'setVfxFrame'
  | 'updateLighting'
  | 'resetLightingParam'
  | 'setGridVisible'
  | 'setBackdrop'
  | 'setCameraLocked'
  | 'setCameraPreset'
  | 'updateCameraState'
  | 'setReferenceImage'
  | 'undo'
  | 'redo'
  | 'pushToast'
  | 'dismissToast'
>;

export function createLightingUiSlice(ctx: StoreSliceContext): LightingUiSliceActions {
  const { set, get, runtime, commitStudioState, pushHistorySnapshot, scheduleAutoSave } = ctx;

  return {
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

    beginHistoryBatch: () => {
      const current = get().studioState;
      if (!current || runtime.batchSnapshot !== null) return;
      runtime.batchSnapshot = current;
      runtime.batchDirty = false;
    },

    endHistoryBatch: () => {
      const hadDirty = runtime.batchDirty;
      if (runtime.batchSnapshot !== null && runtime.batchDirty) {
        pushHistorySnapshot(runtime.batchSnapshot);
      }
      runtime.batchSnapshot = null;
      runtime.batchDirty = false;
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
        runtime.baseReferenceFallback,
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
        runtime.baseReferenceFallback,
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
      const id = `toast-${++runtime.toastSeq}`;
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
}
