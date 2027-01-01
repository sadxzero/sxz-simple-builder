import React, { useEffect, useRef, useState } from 'react';
import {
  MousePointer2,
  Move,
  RotateCw,
  Scaling,
  Magnet,
  Undo2,
  Redo2,
} from 'lucide-react';
import {
  normalizeAngleDeg,
  useStudioStore,
  type SnapStep,
  type TransformMode,
} from '../store/studioStore';
import { ParamResetButton, isParamModified } from './ParamResetButton';
import { EditableNumber } from './EditableNumber';

const TRANSFORM_TOOLS: Array<{
  mode: TransformMode;
  label: string;
  hotkey: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { mode: 'select', label: 'Выбор', hotkey: 'Q', icon: MousePointer2 },
  { mode: 'translate', label: 'Двигать', hotkey: 'G', icon: Move },
  { mode: 'rotate', label: 'Вращать', hotkey: 'R', icon: RotateCw },
  { mode: 'scale', label: 'Масштаб', hotkey: 'S', icon: Scaling },
];

const SNAP_STEPS: SnapStep[] = [0.1, 0.25, 0.5, 1];
const ROTATE_SNAP_STEPS = [1, 5, 15, 45] as const;
const QUICK_ANGLES = [0, 90, 180, 270] as const;

const TransformToolsCluster: React.FC = React.memo(() => {
  const transformMode = useStudioStore((s) => s.transformMode);
  const setTransformMode = useStudioStore((s) => s.setTransformMode);

  return (
    <div
      className="flex items-center p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]"
      role="group"
      aria-label="Режим трансформации"
    >
      {TRANSFORM_TOOLS.map(({ mode, label, hotkey, icon: Icon }) => {
        const active = transformMode === mode;
        return (
          <button
            key={mode}
            type="button"
            onClick={() => setTransformMode(mode)}
            className={`h-7 px-2 rounded-md flex items-center gap-1.5 text-[13px] font-medium transition-colors duration-150 cursor-pointer ${
              active
                ? 'bg-[#272c36] text-[#f3f5f8]'
                : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
            }`}
            title={`${label} (${hotkey})`}
            aria-pressed={active}
          >
            <Icon
              className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#4d88ff]' : ''}`}
              strokeWidth={1.6}
            />
            <span className="tabular-nums">{hotkey}</span>
          </button>
        );
      })}
    </div>
  );
});

const SnapControlsCluster: React.FC = React.memo(() => {
  const [snapMenuOpen, setSnapMenuOpen] = useState(false);
  const snapRef = useRef<HTMLDivElement>(null);

  const snapEnabled = useStudioStore((s) => s.snapEnabled);
  const snapStep = useStudioStore((s) => s.snapStep);
  const rotateSnapDeg = useStudioStore((s) => s.rotateSnapDeg);
  const setSnapEnabled = useStudioStore((s) => s.setSnapEnabled);
  const setSnapStep = useStudioStore((s) => s.setSnapStep);
  const setRotateSnapDeg = useStudioStore((s) => s.setRotateSnapDeg);

  useEffect(() => {
    if (!snapMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (snapRef.current && !snapRef.current.contains(e.target as Node)) {
        setSnapMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSnapMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [snapMenuOpen]);

  return (
    <div ref={snapRef} className="relative flex items-center gap-0.5">
      <button
        type="button"
        onClick={() => setSnapEnabled(!snapEnabled)}
        className={`h-8 w-8 rounded-lg border flex items-center justify-center transition-colors duration-150 cursor-pointer ${
          snapEnabled
            ? 'bg-[#272c36] border-[#4d88ff]/45 text-[#4d88ff]'
            : 'border-transparent text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b]'
        }`}
        title={
          snapEnabled
            ? `Привязка к шагу включена (${snapStep} кл., ${rotateSnapDeg}°). Нажмите для свободной трансформации`
            : 'Свободная трансформация. Нажмите, чтобы включить привязку'
        }
        aria-pressed={snapEnabled}
        aria-label="Привязка к сетке"
      >
        <Magnet className="w-4 h-4" strokeWidth={1.6} />
      </button>

      <button
        type="button"
        disabled={!snapEnabled}
        onClick={() => setSnapMenuOpen((v) => !v)}
        className="h-8 px-2 rounded-lg text-[13px] tabular-nums text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 disabled:opacity-35 cursor-pointer"
        title="Настройки шага привязки"
      >
        {snapEnabled ? `${snapStep} · ${rotateSnapDeg}°` : 'Своб.'}
      </button>

      {snapMenuOpen && snapEnabled && (
        <div className="studio-popover absolute bottom-full left-0 mb-2 p-2.5 rounded-lg bg-[#181b21] border border-white/[0.10] shadow-xl shadow-black/60 space-y-2.5 min-w-[196px]">
          <div className="space-y-1">
            <div className="text-[13px] text-[#9aa3b2] px-0.5">Шаг перемещения (кл.)</div>
            <div className="grid grid-cols-4 gap-0.5 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
              {SNAP_STEPS.map((st) => {
                const active = snapStep === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setSnapStep(st)}
                    className={`h-7 rounded-md text-[13px] tabular-nums transition-colors duration-150 cursor-pointer ${
                      active
                        ? 'bg-[#272c36] text-[#f3f5f8]'
                        : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                    }`}
                  >
                    {st}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-[13px] text-[#9aa3b2] px-0.5">Шаг поворота</div>
            <div className="grid grid-cols-4 gap-0.5 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
              {ROTATE_SNAP_STEPS.map((deg) => {
                const active = rotateSnapDeg === deg;
                return (
                  <button
                    key={deg}
                    type="button"
                    onClick={() => setRotateSnapDeg(deg)}
                    className={`h-7 rounded-md text-[13px] tabular-nums transition-colors duration-150 cursor-pointer ${
                      active
                        ? 'bg-[#272c36] text-[#f3f5f8]'
                        : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                    }`}
                  >
                    {deg}°
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

const BuildingRotationControl: React.FC = React.memo(() => {
  const [rotPopoverOpen, setRotPopoverOpen] = useState(false);
  const rotRef = useRef<HTMLDivElement>(null);
  const scrubRef = useRef<{
    pointerId: number;
    startX: number;
    startAngle: number;
    didScrub: boolean;
  } | null>(null);

  const buildingRotationY = useStudioStore((s) => s.studioState?.buildingRotationY ?? 0);
  const setBuildingRotationY = useStudioStore((s) => s.setBuildingRotationY);
  const rotateBuildingBy = useStudioStore((s) => s.rotateBuildingBy);
  const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
  const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);

  useEffect(() => {
    if (!rotPopoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rotRef.current && !rotRef.current.contains(e.target as Node)) {
        setRotPopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setRotPopoverOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [rotPopoverOpen]);

  const displayAngle = Math.round(normalizeAngleDeg(buildingRotationY));
  const rotationModified = isParamModified(displayAngle, 0, 0.5);
  const resetRotation = () => setBuildingRotationY(0);
  const dialRad = ((displayAngle - 90) * Math.PI) / 180;
  const dialX = 50 + Math.cos(dialRad) * 34;
  const dialY = 50 + Math.sin(dialRad) * 34;

  const handleScrubPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startAngle: buildingRotationY,
      didScrub: false,
    };
  };

  const handleScrubPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const state = scrubRef.current;
    if (!state) return;
    const dx = e.clientX - state.startX;
    if (!state.didScrub && Math.abs(dx) >= 4) {
      state.didScrub = true;
      beginHistoryBatch();
    }
    if (state.didScrub) {
      setBuildingRotationY(Math.round(state.startAngle + dx * 0.75));
    }
  };

  const handleScrubPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const state = scrubRef.current;
    if (!state) return;
    scrubRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (state.didScrub) {
      endHistoryBatch();
    } else {
      setRotPopoverOpen((v) => !v);
    }
  };

  return (
    <div ref={rotRef} className="relative flex items-center gap-0.5">
      <button
        type="button"
        onClick={() => rotateBuildingBy(-90)}
        className="h-8 px-2 rounded-lg text-[13px] tabular-nums text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 cursor-pointer"
        title="Повернуть здание на -90° по оси Y"
      >
        -90°
      </button>

      <button
        type="button"
        onPointerDown={handleScrubPointerDown}
        onPointerMove={handleScrubPointerMove}
        onPointerUp={handleScrubPointerUp}
        onDoubleClick={() => setBuildingRotationY(0)}
        className={`h-8 min-w-[66px] px-2 rounded-lg border flex items-center justify-center gap-1 text-[13px] tabular-nums transition-colors duration-150 cursor-ew-resize ${
          displayAngle !== 0 || rotPopoverOpen
            ? 'bg-[#272c36] border-[#4d88ff]/45 text-[#f3f5f8]'
            : 'bg-[#111317] border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8]'
        }`}
        title="Поворот здания по Y: нажмите для шкалы, тяните влево или вправо, двойной клик для сброса"
      >
        <span className="text-[#9aa3b2]">Y</span>
        <span>{displayAngle}°</span>
      </button>

      <button
        type="button"
        onClick={() => rotateBuildingBy(90)}
        className="h-8 px-2 rounded-lg text-[13px] tabular-nums text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 cursor-pointer"
        title="Повернуть здание на +90° по оси Y"
      >
        +90°
      </button>

      <ParamResetButton
        modified={rotationModified}
        onReset={resetRotation}
        label="Поворот (Y)"
        defaultLabel="0°"
        paramId="buildingRotationY"
        className="ml-0.5"
      />

      {rotPopoverOpen && (
        <div className="studio-popover absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-[248px] p-3.5 rounded-xl bg-[#181b21] border border-white/[0.10] shadow-xl shadow-black/60 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[#9aa3b2]">Поворот здания (Y)</span>
            <div className="flex items-center gap-0.5">
              <EditableNumber
                value={displayAngle}
                min={0}
                max={360}
                step={1}
                decimals={0}
                suffix="°"
                onChange={(v) => setBuildingRotationY(v)}
                ariaLabel="Угол поворота здания (Y)"
                widthClass="w-12"
              />
              <ParamResetButton
                modified={rotationModified}
                onReset={resetRotation}
                label="Поворот (Y)"
                defaultLabel="0°"
                paramId="buildingRotationY.popover"
              />
            </div>
          </div>

          <div className="flex items-center gap-3">
            <svg className="w-11 h-11 shrink-0" viewBox="0 0 100 100" aria-hidden="true">
              <circle
                cx="50"
                cy="50"
                r="42"
                fill="#111317"
                stroke="rgba(255,255,255,0.10)"
                strokeWidth="3"
              />
              <line
                x1="50"
                y1="50"
                x2={dialX}
                y2={dialY}
                stroke="#4d88ff"
                strokeWidth="4"
                strokeLinecap="round"
              />
              <circle cx="50" cy="50" r="4.5" fill="#9aa3b2" />
              <circle cx={dialX} cy={dialY} r="5.5" fill="#f3f5f8" />
            </svg>

            <div className="flex-1 space-y-2">
              <input
                type="range"
                min={0}
                max={360}
                step={1}
                value={displayAngle}
                style={{ '--slider-pct': `${(displayAngle / 360) * 100}%` } as React.CSSProperties}
                onPointerDown={beginHistoryBatch}
                onPointerUp={endHistoryBatch}
                onBlur={endHistoryBatch}
                onChange={(e) => setBuildingRotationY(Number(e.target.value))}
                className="studio-slider w-full"
                aria-label="Угол поворота здания вокруг оси Y"
              />
              <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                {QUICK_ANGLES.map((deg) => (
                  <button
                    key={deg}
                    type="button"
                    onClick={() => setBuildingRotationY(deg)}
                    className={`h-6 rounded text-[13px] tabular-nums transition-colors duration-150 cursor-pointer ${
                      displayAngle === deg
                        ? 'bg-[#272c36] text-[#f3f5f8]'
                        : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                    }`}
                  >
                    {deg}°
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

const UndoRedoCluster: React.FC = React.memo(() => {
  const canUndo = useStudioStore((s) => s.canUndo);
  const canRedo = useStudioStore((s) => s.canRedo);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);

  return (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        disabled={!canUndo}
        onClick={undo}
        className="h-8 w-8 rounded-lg flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 disabled:opacity-30 cursor-pointer"
        title="Отменить (Ctrl+Z)"
        aria-label="Отменить"
      >
        <Undo2 className="w-4 h-4" strokeWidth={1.6} />
      </button>
      <button
        type="button"
        disabled={!canRedo}
        onClick={redo}
        className="h-8 w-8 rounded-lg flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 disabled:opacity-30 cursor-pointer"
        title="Повторить (Ctrl+Shift+Z)"
        aria-label="Повторить"
      >
        <Redo2 className="w-4 h-4" strokeWidth={1.6} />
      </button>
    </div>
  );
});

export const ToolDock: React.FC = React.memo(() => (
  <div
    className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 px-2 py-1 rounded-xl bg-[#181b21]/[0.96] border border-white/[0.10] shadow-xl shadow-black/45 select-none"
    role="toolbar"
    aria-label="Инструменты сцены"
  >
    <TransformToolsCluster />
    <div className="h-5 w-px bg-white/[0.08]" />
    <SnapControlsCluster />
    <div className="h-5 w-px bg-white/[0.08]" />
    <BuildingRotationControl />
    <div className="h-5 w-px bg-white/[0.08]" />
    <UndoRedoCluster />
  </div>
));
