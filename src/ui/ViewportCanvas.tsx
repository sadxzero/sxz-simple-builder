import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Unlock, AlertTriangle, Crosshair } from 'lucide-react';
import type { BackdropMode, CameraPreset, ExportOptions } from '../types/blueprint';
import {
  SceneManager,
  resolveViewportClickAction,
  type ViewfinderFrameRect,
} from '../engine/SceneManager';
import {
  collectAllGroupMemberIds,
  getElementGroupChainIds,
  isCategoryGroupId,
  resolveEffectiveGroups,
} from '../engine/groupTransform';
import { normalizeAngleDeg, useStudioStore } from '../store/studioStore';
import { ToolDock } from './ToolDock';
import { ReferencePreview } from './ReferencePreview';
import { ViewfinderOverlay } from './ViewfinderOverlay';

const BACKDROPS: Array<{ id: BackdropMode; label: string; swatchClass: string }> = [
  { id: 'white', label: 'Белый фон', swatchClass: 'bg-white border-black/20' },
  { id: 'cream', label: 'Кремовый фон', swatchClass: 'bg-[#f6efe2] border-black/20' },
  { id: 'checkerboard', label: 'Прозрачность', swatchClass: 'backdrop-checkerboard border-black/25' },
  { id: 'dark', label: 'Тёмный фон', swatchClass: 'bg-[#16171b] border-white/25' },
];

function getBackdropBgClass(mode: BackdropMode): string {
  switch (mode) {
    case 'white':
      return 'bg-white';
    case 'cream':
      return 'bg-[#f6efe2]';
    case 'checkerboard':
      return 'backdrop-checkerboard';
    case 'dark':
      return 'bg-[#16171b]';
  }
}

const ViewportTelemetryChip: React.FC = React.memo(() => {
  const cameraPreset: CameraPreset = useStudioStore(
    (s) => s.studioState?.camera.preset ?? 'trimetric_25_50',
  );
  const cameraLocked = useStudioStore((s) => s.studioState?.camera.locked ?? true);
  const buildingRotationY = useStudioStore((s) => s.studioState?.buildingRotationY ?? 0);
  const footprintW = useStudioStore((s) => s.blueprint?.footprint.width ?? null);
  const footprintD = useStudioStore((s) => s.blueprint?.footprint.depth ?? null);

  const presetLabel = cameraPreset === 'isometric' ? 'Изо 30°' : '25°/50°';
  const displayAngle = Math.round(normalizeAngleDeg(buildingRotationY));

  return (
    <button
      type="button"
      onClick={() => {
        const st = useStudioStore.getState();
        if (!cameraLocked) {
          st.setCameraLocked(true);
          st.sceneController?.resetCameraToLocked(false);
        }
      }}
      className={`pointer-events-auto flex items-center gap-2 h-7 px-2.5 rounded-lg border text-[11px] font-mono tabular-nums shadow-lg shadow-black/30 transition-colors ${
        cameraLocked
          ? 'bg-[#16171b]/[0.92] border-white/[0.10] text-[#9ea2ad] cursor-default'
          : 'bg-[#16171b]/[0.95] border-[#d89b44]/45 text-[#d89b44] hover:border-[#d89b44]/70 cursor-pointer'
      }`}
      title={
        cameraLocked
          ? `Зафиксированный ракурс ${presetLabel}`
          : `Нажмите, чтобы вернуть ракурс ${presetLabel}`
      }
    >
      {cameraLocked ? (
        <Lock className="w-3 h-3 text-[#5b8ef0]" strokeWidth={1.7} />
      ) : (
        <Unlock className="w-3 h-3 text-[#d89b44]" strokeWidth={1.7} />
      )}
      <span className={cameraLocked ? 'text-[#f2f3f5]' : 'text-[#d89b44]'}>
        {cameraLocked ? presetLabel : 'Свободно'}
      </span>
      <span className="text-white/[0.16]">·</span>
      <span>Y {displayAngle}°</span>
      {footprintW !== null && footprintD !== null && (
        <>
          <span className="text-white/[0.16]">·</span>
          <span>
            {footprintW}×{footprintD}
          </span>
        </>
      )}
    </button>
  );
});

const ViewportElementHint: React.FC = React.memo(() => {
  const selectedElementId = useStudioStore((s) => s.selectedElementId);
  const selectedElementIds = useStudioStore((s) => s.selectedElementIds);
  const selectedGroupId = useStudioStore((s) => s.selectedGroupId);
  const hoveredElementId = useStudioStore((s) => s.hoveredElementId);
  const blueprint = useStudioStore((s) => (selectedGroupId ? s.blueprint : null));
  const studioState = useStudioStore((s) => (selectedGroupId ? s.studioState : null));
  const selectedGroupInfo = useMemo(() => {
    if (!selectedGroupId || !blueprint || !studioState) return null;
    const eff = resolveEffectiveGroups(blueprint, studioState);
    const grp = eff.groups[selectedGroupId];
    if (!grp) return null;
    const isCat = grp.source === 'category' || isCategoryGroupId(grp.id);
    const kindLabel = isCat ? 'категория' : grp.parentGroupId ? 'подгруппа' : 'группа';
    return {
      name: grp.name,
      kindLabel,
      count: collectAllGroupMemberIds(grp.id, eff.groups).length,
    };
  }, [selectedGroupId, blueprint, studioState]);
  const targetId = selectedGroupId
    ? null
    : selectedElementIds.length > 1
      ? null
      : (selectedElementId ?? hoveredElementId);

  const blueprintElements = useStudioStore((s) => (targetId ? s.blueprint?.elements : undefined));
  const userAddedElements = useStudioStore((s) =>
    targetId ? s.studioState?.userAddedElements : undefined,
  );
  const targetOverride = useStudioStore((s) =>
    targetId ? s.studioState?.elementOverrides[targetId] : undefined,
  );

  const activeHint = useMemo(() => {
    if (selectedGroupInfo) {
      return {
        name: selectedGroupInfo.name,
        badge: `${selectedGroupInfo.kindLabel} · ${selectedGroupInfo.count}`,
        active: true,
      };
    }
    if (selectedElementIds.length > 1) {
      return {
        name: `Выбрано элементов: ${selectedElementIds.length}`,
        badge: 'Ctrl+G',
        active: true,
      };
    }
    if (!targetId || targetOverride?.deleted) return null;
    const base =
      blueprintElements?.find((e) => e.id === targetId) ??
      userAddedElements?.find((e) => e.id === targetId);
    if (!base) return null;
    return {
      name: targetOverride?.name ?? base.name,
      badge: base.type,
      active: Boolean(selectedElementId),
    };
  }, [
    selectedGroupInfo,
    selectedElementIds.length,
    targetId,
    targetOverride,
    blueprintElements,
    userAddedElements,
    selectedElementId,
  ]);

  if (!activeHint) return null;

  return (
    <div className="flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-[#16171b]/[0.92] border border-white/[0.10] text-[11px] text-[#f2f3f5] shadow-lg shadow-black/25 max-w-[280px]">
      <Crosshair
        className={`w-3 h-3 shrink-0 ${
          activeHint.active ? 'text-[#5b8ef0]' : 'text-[#686c77]'
        }`}
        strokeWidth={1.6}
      />
      <span className="font-medium truncate">{activeHint.name}</span>
      <span className="text-[10px] font-mono text-[#686c77] shrink-0">
        {activeHint.badge}
      </span>
    </div>
  );
});

const BackdropSwitcher: React.FC = React.memo(() => {
  const backdrop: BackdropMode = useStudioStore((s) => s.studioState?.backdrop ?? 'white');
  const setBackdrop = useStudioStore((s) => s.setBackdrop);

  return (
    <div
      className="absolute bottom-4 left-3 z-20 flex items-center gap-1 p-1 rounded-lg bg-[#16171b]/[0.92] border border-white/[0.10] shadow-lg shadow-black/30 select-none"
      role="group"
      aria-label="Фон вьюпорта"
    >
      {BACKDROPS.map((item) => {
        const active = backdrop === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => setBackdrop(item.id)}
            className={`h-6 w-6 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
              active ? 'bg-[#262932] ring-1 ring-[#5b8ef0]/70' : 'hover:bg-white/[0.06]'
            }`}
            title={item.label}
            aria-label={item.label}
            aria-pressed={active}
          >
            <span className={`w-3.5 h-3.5 rounded-full border ${item.swatchClass}`} />
          </button>
        );
      })}
    </div>
  );
});

export const ViewportCanvas: React.FC = React.memo(() => {
  const hostRef = useRef<HTMLDivElement>(null);
  const managerRef = useRef<SceneManager | null>(null);
  const viewfinderSyncRef = useRef<(() => void) | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  // Only subscribe to coarse visual shell states — never full `studioState`!
  const backdrop: BackdropMode = useStudioStore((s) => s.studioState?.backdrop ?? 'white');
  const isLoading = useStudioStore((s) => s.isLoading);
  const registerSceneController = useStudioStore((s) => s.registerSceneController);

  const getFrameRect = useCallback((options: ExportOptions): ViewfinderFrameRect | null => {
    const mgr = managerRef.current;
    if (!mgr || typeof mgr.getExportFrameRect !== 'function') return null;
    return mgr.getExportFrameRect(options);
  }, []);

  const registerViewfinderSync = useCallback((syncFn: (() => void) | null) => {
    viewfinderSyncRef.current = syncFn;
  }, []);

  // Initialize SceneManager once on mount and forward store updates imperatively (zero React re-renders!)
  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let manager: SceneManager;
    try {
      manager = new SceneManager(container, {
        onSelectElement: (id, modifiers) => {
          const st = useStudioStore.getState();
          const eff = resolveEffectiveGroups(st.blueprint, st.studioState);
          const hitGroupChain = id
            ? getElementGroupChainIds(id, eff.elementImmediateGroup, eff.groups)
            : [];
          const currentMemberGroupId =
            !st.selectedGroupId && st.selectedElementId
              ? (eff.elementImmediateGroup.get(st.selectedElementId) ?? null)
              : null;
          const action = resolveViewportClickAction({
            hitId: id,
            hitGroupChain,
            currentGroupId: st.selectedGroupId,
            currentSelectedIds: st.selectedElementIds,
            currentMemberGroupId,
            shiftKey: Boolean(modifiers?.shiftKey),
            altKey: Boolean(modifiers?.altKey),
          });
          switch (action.kind) {
            case 'clear':
              st.clearSelection();
              break;
            case 'toggle_element':
              st.toggleSelectElement(action.elementId);
              break;
            case 'select_group':
              st.setSelectedGroup(action.groupId);
              break;
            case 'select_element':
              st.setSelectedElement(action.elementId);
              break;
            case 'noop':
              break;
          }
        },
        onHoverElement: (id) => {
          useStudioStore.getState().setHoveredElement(id);
        },
        onTransformCommit: (elementId, delta) => {
          useStudioStore.getState().applyElementOverride(elementId, delta);
        },
        onGroupTransformCommit: (groupId, delta) => {
          useStudioStore.getState().applyGroupOverride(groupId, delta);
        },
        onSunDrag: (azimuthDeg, elevationDeg) => {
          useStudioStore.getState().updateLighting(
            {
              sunAzimuth: Math.round(azimuthDeg),
              sunElevation: Math.round(elevationDeg),
            },
            { recordHistory: false },
          );
        },
        onCameraChange: (cam) => {
          useStudioStore.getState().updateCameraState(cam);
        },
        onViewportFrameChange: () => {
          viewfinderSyncRef.current?.();
        },
        onPBRPreviewsGenerated: (targetKey, previews) => {
          useStudioStore.getState().setPBRPreviews(targetKey, previews);
        },
      });
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'Не удалось инициализировать WebGL2');
      return;
    }

    managerRef.current = manager;
    setWebglError(null);

    registerSceneController({
      resetCameraToLocked: (fit = true) => {
        manager.resetCameraToLocked(fit);
        viewfinderSyncRef.current?.();
      },
      fitCameraToBuilding: () => {
        manager.fitCameraToBuilding();
        viewfinderSyncRef.current?.();
      },
      setCameraPreset: (preset, fit = false) => {
        manager.setCameraPreset(preset, fit);
        viewfinderSyncRef.current?.();
      },
      setBuildingRotationY: (degrees) => {
        manager.setBuildingRotationY(degrees);
        viewfinderSyncRef.current?.();
      },
      exportPng: (options) => manager.exportPng(options),
      capturePreview: (resolution, view, transparent) =>
        manager.capturePreview(resolution, view, transparent),
      getExportFrameRect: (options) => manager.getExportFrameRect(options),
      waitUntilReady: (timeoutMs) => manager.waitUntilReady(timeoutMs),
    });

    // Apply current store snapshot immediately after mounting
    const snap = useStudioStore.getState();
    let prevBlueprint = snap.blueprint;
    let prevStudioState = snap.studioState;
    let prevSelectedIds = snap.selectedElementIds;
    let prevSelectedGroup = snap.selectedGroupId;
    let prevTransformMode = snap.transformMode;
    let prevSnapEnabled = snap.snapEnabled;
    let prevSnapStep = snap.snapStep;
    let prevRotateSnapDeg = snap.rotateSnapDeg;
    let prevSunGizmo = snap.sunGizmoVisible;
    let prevAoDebug = snap.aoDebugMode;

    if (prevBlueprint && prevStudioState) {
      manager.setSceneData(prevBlueprint, prevStudioState);
    }
    manager.setSelection(prevSelectedIds, prevSelectedGroup);
    manager.setTransformMode(prevTransformMode);
    manager.setSnapSettings(prevSnapEnabled, prevSnapStep, prevRotateSnapDeg);
    manager.setSunGizmoVisible(prevSunGizmo);
    manager.setAoDebugMode(prevAoDebug);
    viewfinderSyncRef.current?.();

    // Direct imperative Zustand subscription bypasses React reconciliation for 3D scene ticks
    const unsubscribe = useStudioStore.subscribe((state) => {
      if (state.blueprint !== prevBlueprint || state.studioState !== prevStudioState) {
        prevBlueprint = state.blueprint;
        prevStudioState = state.studioState;
        if (state.blueprint && state.studioState) {
          manager.setSceneData(state.blueprint, state.studioState);
          viewfinderSyncRef.current?.();
        }
      }
      if (
        state.selectedElementIds !== prevSelectedIds ||
        state.selectedGroupId !== prevSelectedGroup
      ) {
        prevSelectedIds = state.selectedElementIds;
        prevSelectedGroup = state.selectedGroupId;
        manager.setSelection(state.selectedElementIds, state.selectedGroupId);
      }
      if (state.transformMode !== prevTransformMode) {
        prevTransformMode = state.transformMode;
        manager.setTransformMode(state.transformMode);
      }
      if (
        state.snapEnabled !== prevSnapEnabled ||
        state.snapStep !== prevSnapStep ||
        state.rotateSnapDeg !== prevRotateSnapDeg
      ) {
        prevSnapEnabled = state.snapEnabled;
        prevSnapStep = state.snapStep;
        prevRotateSnapDeg = state.rotateSnapDeg;
        manager.setSnapSettings(state.snapEnabled, state.snapStep, state.rotateSnapDeg);
      }
      if (state.sunGizmoVisible !== prevSunGizmo) {
        prevSunGizmo = state.sunGizmoVisible;
        manager.setSunGizmoVisible(state.sunGizmoVisible);
      }
      if (state.aoDebugMode !== prevAoDebug) {
        prevAoDebug = state.aoDebugMode;
        manager.setAoDebugMode(state.aoDebugMode);
      }
    });

    return () => {
      unsubscribe();
      managerRef.current = null;
      registerSceneController(null);
      manager.dispose();
    };
  }, [registerSceneController]);

  return (
    <div
      className={`relative flex-1 min-w-0 h-full overflow-hidden transition-colors duration-200 ${getBackdropBgClass(backdrop)}`}
    >
      {/* Three.js WebGL2 Canvas Mount */}
      <div ref={hostRef} className="w-full h-full" />

      {/* Toggleable 1:1 Export Viewfinder Overlay (Tab) — imperative 60fps SVG/DOM sync */}
      <ViewfinderOverlay
        getFrameRect={getFrameRect}
        registerSync={registerViewfinderSync}
      />

      {/* Top-Left Floating Reference Photo Card */}
      <ReferencePreview />

      {/* Loading Indicator */}
      {isLoading && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-lg bg-[#16171b]/95 border border-white/[0.10] text-[12px] text-[#f2f3f5] shadow-lg shadow-black/40">
          Загрузка сцены...
        </div>
      )}

      {/* WebGL Error Fallback */}
      {webglError && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#0f1012]/95 p-6">
          <div className="max-w-md rounded-xl bg-[#16171b] border border-white/[0.10] p-4 space-y-2 text-[12px] text-[#f2f3f5]">
            <div className="flex items-center gap-2 font-medium text-[#e06c75]">
              <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.6} />
              <span>Ошибка инициализации 3D-вьюпорта</span>
            </div>
            <p className="text-[#9ea2ad] leading-relaxed">{webglError}</p>
          </div>
        </div>
      )}

      {/* Top-Right Signature Architectural Telemetry Chip & Active Element Hint */}
      <div className="absolute top-3 right-3 z-20 flex flex-col items-end gap-1.5 pointer-events-none select-none">
        <ViewportTelemetryChip />
        <ViewportElementHint />
      </div>

      {/* Bottom-Left Minimal Backdrop Swatch Pill */}
      <BackdropSwitcher />

      {/* Bottom-Center Calm Floating Tool Dock */}
      <ToolDock />
    </div>
  );
});
