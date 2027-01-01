import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Unlock, AlertTriangle, Crosshair } from 'lucide-react';
import {
  DEFAULT_PALETTE,
  MATERIAL_SLOT_LABELS,
  type BackdropMode,
  type CameraPreset,
  type ExportOptions,
} from '../types/blueprint';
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
import {
  getPrimaryMaterialSlot,
  normalizeAngleDeg,
  useStudioStore,
  type PBRPreviewMaps,
} from '../store/studioStore';
import { ToolDock } from './ToolDock';
import { ReferencePreview } from './ReferencePreview';
import { ViewfinderOverlay } from './ViewfinderOverlay';

const BACKDROPS: Array<{ id: BackdropMode; label: string; swatchClass: string }> = [
  { id: 'white', label: 'Белый фон', swatchClass: 'bg-white border-black/20' },
  { id: 'cream', label: 'Кремовый фон', swatchClass: 'bg-[#f6efe2] border-black/20' },
  { id: 'checkerboard', label: 'Прозрачность', swatchClass: 'backdrop-checkerboard border-black/25' },
  { id: 'dark', label: 'Тёмный фон', swatchClass: 'bg-[#181b21] border-white/25' },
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
      return 'bg-[#181b21]';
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

  const presetLabel = cameraPreset === 'isometric' ? '30°/30°' : '25°/50°';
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
      className={`pointer-events-auto flex items-center gap-2 h-8 px-3 rounded-lg border text-[13px] tabular-nums shadow-lg shadow-black/30 transition-colors duration-150 ${
        cameraLocked
          ? 'bg-[#181b21]/[0.92] border-white/[0.10] text-[#9aa3b2] cursor-default'
          : 'bg-[#181b21]/[0.95] border-[#e5a93c]/45 text-[#e5a93c] hover:border-[#e5a93c]/70 cursor-pointer'
      }`}
      title={
        cameraLocked
          ? `Зафиксированный ракурс ${presetLabel}`
          : `Нажмите, чтобы вернуть ракурс ${presetLabel}`
      }
    >
      {cameraLocked ? (
        <Lock className="w-3.5 h-3.5 text-[#4d88ff]" strokeWidth={1.7} />
      ) : (
        <Unlock className="w-3.5 h-3.5 text-[#e5a93c]" strokeWidth={1.7} />
      )}
      <span className={cameraLocked ? 'text-[#f3f5f8]' : 'text-[#e5a93c]'}>
        {cameraLocked ? presetLabel : 'Свободно'}
      </span>
      <span className="text-white/[0.18]">·</span>
      <span>Y {displayAngle}°</span>
      {footprintW !== null && footprintD !== null && (
        <>
          <span className="text-white/[0.18]">·</span>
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
  const selectedGroupIds = useStudioStore((s) => s.selectedGroupIds);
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
  const targetId =
    selectedGroupIds.length > 0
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
    if (selectedGroupIds.length > 1) {
      return {
        name: `Выбрано групп: ${selectedGroupIds.length}`,
        badge: 'Ctrl+G',
        active: true,
      };
    }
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
    selectedGroupIds.length,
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
    <div className="flex items-center gap-2 h-8 px-3 rounded-lg bg-[#181b21]/[0.92] border border-white/[0.10] text-[13px] text-[#f3f5f8] shadow-lg shadow-black/25 max-w-[300px]">
      <Crosshair
        className={`w-3.5 h-3.5 shrink-0 ${
          activeHint.active ? 'text-[#4d88ff]' : 'text-[#9aa3b2]'
        }`}
        strokeWidth={1.6}
      />
      <span className="font-medium truncate">{activeHint.name}</span>
      <span className="text-[13px] tabular-nums text-[#9aa3b2] shrink-0">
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
      className="absolute bottom-4 left-3 z-20 flex items-center gap-1 p-1 rounded-lg bg-[#181b21]/[0.92] border border-white/[0.10] shadow-lg shadow-black/30 select-none"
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
            className={`h-7 w-7 rounded-md flex items-center justify-center transition-colors duration-150 cursor-pointer ${
              active ? 'bg-[#272c36] ring-1 ring-[#4d88ff]/75' : 'hover:bg-[#1f232b]'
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

interface HoverCursorTooltipProps {
  viewportRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * Floating cursor tooltip updated directly via DOM transform ref on `pointermove`
 * (zero React re-renders per pixel!). Shows hovered element name, optional parent
 * group, material swatch + label, and `+ мультивыбор` hint badge when Ctrl is held.
 */
const HoverCursorTooltip: React.FC<HoverCursorTooltipProps> = React.memo(({ viewportRef }) => {
  const hoveredElementId = useStudioStore((s) => s.hoveredElementId);
  const polygonBuilderOpen = useStudioStore((s) => s.polygonBuilderOpen);
  const blueprint = useStudioStore((s) => (hoveredElementId && !polygonBuilderOpen ? s.blueprint : null));
  const studioState = useStudioStore((s) => (hoveredElementId && !polygonBuilderOpen ? s.studioState : null));

  const tooltipRef = useRef<HTMLDivElement>(null);
  const ctrlBadgeRef = useRef<HTMLSpanElement>(null);
  const pointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const insideRef = useRef(false);
  const draggingRef = useRef(false);
  const ctrlHeldRef = useRef(false);

  const info = useMemo(() => {
    if (!hoveredElementId || !blueprint || !studioState) return null;
    const ov = studioState.elementOverrides[hoveredElementId];
    if (ov?.deleted) return null;
    const base =
      blueprint.elements.find((e) => e.id === hoveredElementId) ??
      studioState.userAddedElements.find((e) => e.id === hoveredElementId);
    if (!base) return null;

    const eff = resolveEffectiveGroups(blueprint, studioState);
    const immGid = eff.elementImmediateGroup.get(hoveredElementId);
    const parentGroupName = immGid ? eff.groups[immGid]?.name ?? null : null;

    const effectiveSlot =
      ov?.materialSlot ??
      base.materialSlot ??
      getPrimaryMaterialSlot({
        type: base.type,
        materialSlot: base.materialSlot,
        params: base.params,
      });

    let materialLabel: string;
    let swatch: string;
    if (base.type === 'energy_vfx') {
      const p = { ...(base.params as Record<string, unknown>), ...(ov?.paramsPatch ?? {}) };
      materialLabel = 'VFX';
      swatch = typeof p.color === 'string' ? p.color : '#3dbbff';
    } else if (base.type === 'water_surface') {
      const p = { ...(base.params as Record<string, unknown>), ...(ov?.paramsPatch ?? {}) };
      materialLabel = 'Вода';
      swatch = typeof p.shallowColor === 'string' ? p.shallowColor : '#72f2ff';
    } else if (base.type === 'light_glow') {
      const p = { ...(base.params as Record<string, unknown>), ...(ov?.paramsPatch ?? {}) };
      materialLabel = 'Свет';
      swatch = typeof p.color === 'string' ? p.color : '#ffbe55';
    } else if (base.type === 'particle_vfx') {
      const p = { ...(base.params as Record<string, unknown>), ...(ov?.paramsPatch ?? {}) };
      materialLabel = 'Частицы';
      swatch = typeof p.color === 'string' ? p.color : '#ffd966';
    } else if (effectiveSlot) {
      const slotOv = studioState.materialOverrides[effectiveSlot];
      const ownOv = ov?.customMaterial;
      materialLabel =
        studioState.materialLabels?.[effectiveSlot] ??
        blueprint.defaultMaterialLabels?.[effectiveSlot] ??
        MATERIAL_SLOT_LABELS[effectiveSlot];
      swatch =
        ownOv?.colorLayer?.color ??
        ownOv?.color ??
        slotOv?.colorLayer?.color ??
        slotOv?.color ??
        blueprint.palette[effectiveSlot] ??
        DEFAULT_PALETTE[effectiveSlot];
    } else {
      materialLabel = base.type;
      swatch = '#9ea2ad';
    }

    return {
      name: ov?.name ?? base.name,
      parentGroupName,
      materialLabel,
      swatch,
    };
  }, [hoveredElementId, blueprint, studioState]);

  const applyDomPosition = useCallback(() => {
    const el = tooltipRef.current;
    const container = viewportRef.current;
    if (!el || !container) return;

    const shouldShow = Boolean(
      info &&
        !polygonBuilderOpen &&
        insideRef.current &&
        !draggingRef.current &&
        pointerPosRef.current,
    );
    if (!shouldShow || !pointerPosRef.current) {
      el.style.opacity = '0';
      return;
    }

    const rect = container.getBoundingClientRect();
    const tipW = el.offsetWidth || 160;
    const tipH = el.offsetHeight || 40;
    let tx = pointerPosRef.current.x + 14;
    let ty = pointerPosRef.current.y + 18;
    if (tx + tipW + 8 > rect.width) {
      tx = Math.max(8, pointerPosRef.current.x - tipW - 12);
    }
    if (ty + tipH + 8 > rect.height) {
      ty = Math.max(8, pointerPosRef.current.y - tipH - 12);
    }
    el.style.transform = `translate3d(${Math.round(tx)}px, ${Math.round(ty)}px, 0)`;
    el.style.opacity = '1';

    if (ctrlBadgeRef.current) {
      ctrlBadgeRef.current.style.display = ctrlHeldRef.current ? 'inline-flex' : 'none';
    }
  }, [info, polygonBuilderOpen, viewportRef]);

  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    const onPointerEnter = (e: PointerEvent) => {
      insideRef.current = true;
      const rect = container.getBoundingClientRect();
      pointerPosRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      ctrlHeldRef.current = e.ctrlKey || e.metaKey;
      applyDomPosition();
    };
    const onPointerMove = (e: PointerEvent) => {
      insideRef.current = true;
      const rect = container.getBoundingClientRect();
      pointerPosRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      ctrlHeldRef.current = e.ctrlKey || e.metaKey;
      applyDomPosition();
    };
    const onPointerLeave = () => {
      insideRef.current = false;
      applyDomPosition();
    };
    const onPointerDown = () => {
      draggingRef.current = true;
      applyDomPosition();
    };
    const onPointerUp = () => {
      draggingRef.current = false;
      applyDomPosition();
    };
    const onKeyChange = (e: KeyboardEvent) => {
      ctrlHeldRef.current = e.ctrlKey || e.metaKey;
      if (ctrlBadgeRef.current) {
        ctrlBadgeRef.current.style.display = ctrlHeldRef.current ? 'inline-flex' : 'none';
      }
    };
    const onWindowBlur = () => {
      ctrlHeldRef.current = false;
      draggingRef.current = false;
      applyDomPosition();
    };

    container.addEventListener('pointerenter', onPointerEnter);
    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('pointerleave', onPointerLeave);
    container.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('keydown', onKeyChange);
    window.addEventListener('keyup', onKeyChange);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      container.removeEventListener('pointerenter', onPointerEnter);
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerleave', onPointerLeave);
      container.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('keydown', onKeyChange);
      window.removeEventListener('keyup', onKeyChange);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [viewportRef, applyDomPosition]);

  useEffect(() => {
    applyDomPosition();
  }, [info, applyDomPosition]);

  return (
    <div
      ref={tooltipRef}
      aria-hidden="true"
      style={{ opacity: 0, transform: 'translate3d(-9999px, -9999px, 0)' }}
      className="pointer-events-none absolute top-0 left-0 z-30 flex flex-col gap-0.5 px-3 py-2 rounded-lg bg-[#181b21]/[0.95] border border-white/[0.12] shadow-xl shadow-black/50 backdrop-blur-xs text-[13px] max-w-[260px] transition-opacity duration-150 will-change-transform"
    >
      {info && (
        <>
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-medium text-[#f3f5f8] truncate">{info.name}</span>
            {info.parentGroupName && (
              <span className="text-[13px] text-[#9aa3b2] truncate shrink-0">
                · {info.parentGroupName}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-[13px]">
            <span className="flex items-center gap-1.5 text-[#9aa3b2] truncate">
              <span
                className="w-2.5 h-2.5 rounded-[3px] ring-1 ring-inset ring-white/25 shrink-0"
                style={{ backgroundColor: info.swatch }}
              />
              <span className="truncate">{info.materialLabel}</span>
            </span>
            <span
              ref={ctrlBadgeRef}
              style={{ display: 'none' }}
              className="text-[#4d88ff] text-[13px] font-medium shrink-0"
            >
              + мультивыбор
            </span>
          </div>
        </>
      )}
    </div>
  );
});

type M4SceneManagerExt = SceneManager & {
  setAvailableTextures?: (slug: string | null, textures: readonly string[]) => void;
  requestPBRPreviews?: (targetKey: string, textureUrl: string) => Promise<PBRPreviewMaps | null>;
  invalidateAssetCaches?: (urlPrefix?: string) => void;
};

export const ViewportCanvas: React.FC = React.memo(() => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const managerRef = useRef<SceneManager | null>(null);
  const viewfinderSyncRef = useRef<(() => void) | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  // Only subscribe to coarse visual shell states: never full `studioState`!
  const backdrop: BackdropMode = useStudioStore((s) => s.studioState?.backdrop ?? 'white');
  const isLoading = useStudioStore((s) => s.isLoading);
  const polygonBuilderOpen = useStudioStore((s) => s.polygonBuilderOpen);
  const registerSceneController = useStudioStore((s) => s.registerSceneController);

  useEffect(() => {
    if (polygonBuilderOpen) {
      managerRef.current?.setHoveredElement(null);
      useStudioStore.getState().setHoveredElement(null);
    }
  }, [polygonBuilderOpen]);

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
            ctrlKey: Boolean(modifiers?.ctrlKey),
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
        onUsedMaterialsChange: (slots, counts) => {
          useStudioStore.getState().setUsedMaterials(slots, counts);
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
      exportGlb: () => manager.exportGlb(),
      exportFourAngles: (options) => manager.exportFourAngles(options),
      exportOrthoViews: (options) => manager.exportOrthoViews(options),
      exportVfxSpritesheet: (options) => manager.exportVfxSpritesheet(options),
      capturePreview: (resolution, view, transparent) =>
        manager.capturePreview(resolution, view, transparent),
      getExportFrameRect: (options) => manager.getExportFrameRect(options),
      getGroundExclusionBoxes: () => manager.getGroundExclusionBoxes(),
      waitUntilReady: (timeoutMs) => manager.waitUntilReady(timeoutMs),
      setAvailableTextures: (slug, textures) => {
        (manager as M4SceneManagerExt).setAvailableTextures?.(slug, textures);
      },
      requestPBRPreviews: (targetKey, textureUrl) =>
        (manager as M4SceneManagerExt).requestPBRPreviews?.(targetKey, textureUrl) ??
        Promise.resolve(null),
      invalidateAssetCaches: (urlPrefix) => {
        (manager as M4SceneManagerExt).invalidateAssetCaches?.(urlPrefix);
      },
    } as Parameters<typeof registerSceneController>[0]);

    // Apply current store snapshot immediately after mounting
    const snap = useStudioStore.getState();
    if (!snap.portableMode && snap.activeSlug) {
      (manager as M4SceneManagerExt).setAvailableTextures?.(snap.activeSlug, snap.textures);
    }
    let prevBlueprint = snap.blueprint;
    let prevStudioState = snap.studioState;
    let prevSelectedIds = snap.selectedElementIds;
    let prevSelectedGroup = snap.selectedGroupId;
    let prevSelectedGroupIds = snap.selectedGroupIds;
    let prevHoveredElementId = snap.hoveredElementId;
    let prevTransformMode = snap.transformMode;
    let prevSnapEnabled = snap.snapEnabled;
    let prevSnapStep = snap.snapStep;
    let prevRotateSnapDeg = snap.rotateSnapDeg;
    let prevSunGizmo = snap.sunGizmoVisible;
    let prevAoDebug = snap.aoDebugMode;
    let prevHoveredMaterialSlot = snap.hoveredMaterialSlot;

    if (prevBlueprint && prevStudioState) {
      manager.setSceneData(prevBlueprint, prevStudioState);
    }
    manager.setSelection(prevSelectedIds, prevSelectedGroup, prevSelectedGroupIds);
    manager.setHoveredElement(prevHoveredElementId);
    manager.setTransformMode(prevTransformMode);
    manager.setSnapSettings(prevSnapEnabled, prevSnapStep, prevRotateSnapDeg);
    manager.setSunGizmoVisible(prevSunGizmo);
    manager.setAoDebugMode(prevAoDebug);
    manager.setHoveredMaterialSlot(prevHoveredMaterialSlot);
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
        state.selectedGroupId !== prevSelectedGroup ||
        state.selectedGroupIds !== prevSelectedGroupIds
      ) {
        prevSelectedIds = state.selectedElementIds;
        prevSelectedGroup = state.selectedGroupId;
        prevSelectedGroupIds = state.selectedGroupIds;
        manager.setSelection(
          state.selectedElementIds,
          state.selectedGroupId,
          state.selectedGroupIds,
        );
      }
      if (state.hoveredElementId !== prevHoveredElementId) {
        prevHoveredElementId = state.hoveredElementId;
        manager.setHoveredElement(state.hoveredElementId);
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
      if (state.hoveredMaterialSlot !== prevHoveredMaterialSlot) {
        prevHoveredMaterialSlot = state.hoveredMaterialSlot;
        manager.setHoveredMaterialSlot(state.hoveredMaterialSlot);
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
      ref={viewportRef}
      onPointerLeave={() => {
        managerRef.current?.setHoveredElement(null);
        useStudioStore.getState().setHoveredElement(null);
      }}
      className={`relative flex-1 min-w-0 h-full overflow-hidden transition-colors duration-200 ${getBackdropBgClass(backdrop)}`}
    >
      {/* Three.js WebGL2 Canvas Mount */}
      <div ref={hostRef} className="w-full h-full" />

      {/* Floating DOM-ref cursor tooltip (0 React re-renders per pixel) */}
      <HoverCursorTooltip viewportRef={viewportRef} />

      {/* Toggleable 1:1 Export Viewfinder Overlay (Tab): imperative 60fps SVG/DOM sync */}
      <ViewfinderOverlay
        getFrameRect={getFrameRect}
        registerSync={registerViewfinderSync}
      />

      {/* Top-Left Floating Reference Photo Card */}
      <ReferencePreview />

      {/* Loading Indicator */}
      {isLoading && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3.5 py-2 rounded-lg bg-[#181b21]/95 border border-white/[0.10] text-[13px] text-[#f3f5f8] shadow-lg shadow-black/40">
          Загрузка сцены...
        </div>
      )}

      {/* WebGL Error Fallback */}
      {webglError && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#111317]/95 p-6">
          <div className="max-w-md rounded-xl bg-[#181b21] border border-white/[0.10] p-4 space-y-2 text-[13px] text-[#f3f5f8]">
            <div className="flex items-center gap-2 font-medium text-[#e05d5d]">
              <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.6} />
              <span>Ошибка инициализации 3D-вьюпорта</span>
            </div>
            <p className="text-[#9aa3b2] leading-relaxed">{webglError}</p>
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
