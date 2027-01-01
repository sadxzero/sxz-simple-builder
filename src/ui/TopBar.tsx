import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Lock,
  Unlock,
  RotateCcw,
  Maximize2,
  Grid3x3,
  Frame,
  Download,
  CopyPlus,
  Image as ImageIcon,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Check,
  Building2,
  Upload,
  FileDown,
  Pause,
  Play,
  SlidersHorizontal,
  Search,
} from 'lucide-react';
import type { CameraPreset } from '../types/blueprint';
import { countManualEdits, useStudioStore } from '../store/studioStore';
import { ExportPopover } from './ExportPopover';
import { ParamResetButton, isParamModified } from './ParamResetButton';
import { EditableNumber } from './EditableNumber';

const DETAIL_TICKS = [25, 60, 100] as const;

const CAMERA_PRESETS: Array<{ id: CameraPreset; label: string; title: string }> = [
  {
    id: 'trimetric_25_50',
    label: '25°/50°',
    title: 'Триметрическая орто-проекция 25°/50°',
  },
  {
    id: 'isometric',
    label: '30°/30°',
    title: 'Классическая изометрическая орто-проекция 30°/30°',
  },
];

const TopBarBuildingSwitcher: React.FC = React.memo(() => {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [creatingNew, setCreatingNew] = useState(false);
  const [bakingCopy, setBakingCopy] = useState(false);
  const [buildingQuery, setBuildingQuery] = useState('');
  const [newName, setNewName] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [newWidth, setNewWidth] = useState(4);
  const [newDepth, setNewDepth] = useState(4);
  const [cloneCurrent, setCloneCurrent] = useState(false);

  const switcherRef = useRef<HTMLDivElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);

  const buildings = useStudioStore((s) => s.buildings);
  const activeSlug = useStudioStore((s) => s.activeSlug);
  const blueprintName = useStudioStore((s) => s.blueprint?.name ?? null);
  const footprintW = useStudioStore((s) => s.blueprint?.footprint.width ?? null);
  const footprintD = useStudioStore((s) => s.blueprint?.footprint.depth ?? null);
  const portableMode = useStudioStore((s) => s.portableMode);
  const hasManualEdits = useStudioStore((s) => countManualEdits(s.blueprint, s.studioState) > 0);

  const loadBuilding = useStudioStore((s) => s.loadBuilding);
  const createNewBuilding = useStudioStore((s) => s.createNewBuilding);
  const bakeCopyToNewBuilding = useStudioStore((s) => s.bakeCopyToNewBuilding);
  const importBlueprintFile = useStudioStore((s) => s.importBlueprintFile);
  const exportBlueprintJson = useStudioStore((s) => s.exportBlueprintJson);

  useEffect(() => {
    if (!switcherOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
        setCreatingNew(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSwitcherOpen(false);
        setCreatingNew(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [switcherOpen]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const safeSlug =
      newSlug
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '') || `building-${Date.now().toString(36)}`;
    const safeName = newName.trim() || safeSlug;

    const res = await createNewBuilding({
      slug: safeSlug,
      name: safeName,
      width: Math.max(1, Math.min(32, Math.round(newWidth))),
      depth: Math.max(1, Math.min(32, Math.round(newDepth))),
      cloneFromCurrent: cloneCurrent,
    });
    if (res.ok) {
      setCreatingNew(false);
      setSwitcherOpen(false);
      setNewName('');
      setNewSlug('');
    }
  };

  const handleBakeCopy = async () => {
    if (!blueprintName || bakingCopy) return;
    setBakingCopy(true);
    try {
      await bakeCopyToNewBuilding();
      setSwitcherOpen(false);
    } finally {
      setBakingCopy(false);
    }
  };

  const handleJsonImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const res = await importBlueprintFile(file);
    if (res.ok) {
      setSwitcherOpen(false);
    }
  };

  const filteredBuildings =
    buildings.length > 5 && buildingQuery.trim()
      ? buildings.filter((b) =>
          b.name.toLowerCase().includes(buildingQuery.trim().toLowerCase()),
        )
      : buildings;

  return (
    <div ref={switcherRef} className="relative min-w-0 flex-1 sm:flex-initial">
      <button
        type="button"
        onClick={() => setSwitcherOpen((v) => !v)}
        className="relative flex items-center gap-1.5 sm:gap-2 h-8 px-2 sm:px-2.5 rounded-lg bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] sm:text-[14px] font-medium text-[#f3f5f8] transition-colors duration-150 cursor-pointer w-full sm:w-auto max-w-[260px] min-w-0"
        title="Выбрать, создать или импортировать здание"
      >
        <Building2 className="hidden sm:block w-4 h-4 text-[#9aa3b2] shrink-0" strokeWidth={1.6} />
        <span className="truncate">{blueprintName ?? 'Нет здания'}</span>
        {footprintW !== null && footprintD !== null && (
          <span className="hidden sm:inline text-[13px] tabular-nums text-[#9aa3b2] shrink-0">
            {footprintW}×{footprintD}
          </span>
        )}
        <ChevronDown className="w-3.5 h-3.5 text-[#9aa3b2] shrink-0 ml-auto sm:ml-0" strokeWidth={1.6} />
      </button>

      <input
        ref={jsonInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleJsonImport}
      />

      {switcherOpen && (
        <div className="studio-popover absolute top-full left-0 mt-1.5 z-50 w-[320px] rounded-xl bg-[#181b21] border border-white/[0.10] shadow-xl shadow-black/60 overflow-hidden">
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/[0.08]">
            <span className="text-[13px] font-medium text-[#9aa3b2]">
              Здания · <span className="tabular-nums text-[#f3f5f8]">{buildings.length}</span>
            </span>
            {portableMode && <span className="text-[13px] text-[#9aa3b2]">Офлайн</span>}
          </div>

          {!creatingNew ? (
            <>
              {buildings.length > 5 && (
                <div className="px-2.5 pt-2">
                  <div className="relative flex items-center">
                    <Search
                      className="w-3.5 h-3.5 text-[#9aa3b2] absolute left-2.5 pointer-events-none"
                      strokeWidth={1.6}
                    />
                    <input
                      type="text"
                      value={buildingQuery}
                      onChange={(e) => setBuildingQuery(e.target.value)}
                      placeholder="Найти здание..."
                      className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-[#111317] border border-white/[0.08] focus:border-[#4d88ff] text-[13px] text-[#f3f5f8] placeholder:text-[#9aa3b2]/70 outline-none"
                    />
                  </div>
                </div>
              )}

              <div className="max-h-[260px] overflow-y-auto p-1.5 space-y-0.5">
                {filteredBuildings.length === 0 ? (
                  <div className="px-2 py-5 text-center text-[13px] text-[#9aa3b2]">
                    Ничего не найдено
                  </div>
                ) : (
                  filteredBuildings.map((b) => {
                    const active = b.slug === activeSlug;
                    return (
                      <button
                        key={b.slug}
                        type="button"
                        onClick={() => {
                          void loadBuilding(b.slug);
                          setSwitcherOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left transition-colors duration-150 cursor-pointer ${
                          active
                            ? 'bg-[#272c36] text-[#f3f5f8]'
                            : 'text-[#9aa3b2] hover:bg-[#1f232b] hover:text-[#f3f5f8]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[14px] font-medium truncate leading-tight">
                            {b.name}
                          </div>
                          <div className="text-[13px] tabular-nums text-[#9aa3b2] mt-0.5">
                            {b.footprint.width}×{b.footprint.depth} · {b.elementCount} эл.
                          </div>
                        </div>
                        {active && (
                          <Check className="w-4 h-4 text-[#4d88ff] shrink-0" strokeWidth={1.8} />
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              <div className="p-2 border-t border-white/[0.08] space-y-1">
                <button
                  type="button"
                  onClick={() => setCreatingNew(true)}
                  className="w-full flex items-center gap-2 h-8 px-2.5 rounded-lg text-[13px] font-medium text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 cursor-pointer"
                >
                  <Plus className="w-4 h-4 text-[#4d88ff]" strokeWidth={1.7} />
                  <span>Новое здание</span>
                </button>
                <button
                  type="button"
                  disabled={!blueprintName || bakingCopy}
                  onClick={handleBakeCopy}
                  className="w-full flex items-center justify-between gap-2 h-8 px-2.5 rounded-lg text-[13px] font-medium text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 disabled:opacity-35 cursor-pointer"
                  title="Создать новую копию сцены. Исходное здание останется без изменений"
                >
                  <span className="flex items-center gap-2">
                    <CopyPlus className="w-4 h-4 text-[#9aa3b2]" strokeWidth={1.6} />
                    <span>{bakingCopy ? 'Копирование...' : 'Копировать сцену'}</span>
                  </span>
                  {hasManualEdits && (
                    <span className="text-[13px] text-[#4d88ff]">есть правки</span>
                  )}
                </button>
                <div className="grid grid-cols-2 gap-1 pt-0.5">
                  <button
                    type="button"
                    onClick={() => jsonInputRef.current?.click()}
                    className="flex items-center justify-center gap-1.5 h-8 px-2 rounded-lg text-[13px] text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" strokeWidth={1.6} />
                    <span>Импорт</span>
                  </button>
                  <button
                    type="button"
                    disabled={!blueprintName}
                    onClick={() => {
                      exportBlueprintJson();
                      setSwitcherOpen(false);
                    }}
                    className="flex items-center justify-center gap-1.5 h-8 px-2 rounded-lg text-[13px] text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 disabled:opacity-35 cursor-pointer"
                  >
                    <FileDown className="w-3.5 h-3.5" strokeWidth={1.6} />
                    <span>Экспорт</span>
                  </button>
                </div>
              </div>
            </>
          ) : (
            <form onSubmit={handleCreateSubmit} className="p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[14px] font-medium text-[#f3f5f8]">Новое здание</span>
                <button
                  type="button"
                  onClick={() => setCreatingNew(false)}
                  className="text-[13px] text-[#9aa3b2] hover:text-[#f3f5f8] cursor-pointer"
                >
                  Назад
                </button>
              </div>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => {
                  setNewName(e.target.value);
                  if (!newSlug) {
                    const auto = e.target.value
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, '-')
                      .replace(/^-|-$/g, '');
                    if (auto) setNewSlug(auto);
                  }
                }}
                placeholder="Название, например Ратуша"
                className="w-full h-8 px-2.5 rounded-lg bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] placeholder:text-[#9aa3b2]/60 outline-none focus:border-[#4d88ff]"
              />
              <input
                type="text"
                value={newSlug}
                onChange={(e) => setNewSlug(e.target.value)}
                placeholder="slug-latinitsei"
                className="w-full h-8 px-2.5 rounded-lg bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] placeholder:text-[#9aa3b2]/60 outline-none focus:border-[#4d88ff]"
              />
              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center justify-between px-2.5 h-8 rounded-lg bg-[#111317] border border-white/[0.08] text-[13px] focus-within:border-[#4d88ff]">
                  <span className="text-[#9aa3b2]">Ширина</span>
                  <input
                    type="number"
                    min={1}
                    max={32}
                    value={newWidth}
                    onChange={(e) => setNewWidth(Number(e.target.value))}
                    className="w-10 bg-transparent text-right text-[13px] text-[#f3f5f8] tabular-nums outline-none"
                  />
                </label>
                <label className="flex items-center justify-between px-2.5 h-8 rounded-lg bg-[#111317] border border-white/[0.08] text-[13px] focus-within:border-[#4d88ff]">
                  <span className="text-[#9aa3b2]">Глубина</span>
                  <input
                    type="number"
                    min={1}
                    max={32}
                    value={newDepth}
                    onChange={(e) => setNewDepth(Number(e.target.value))}
                    className="w-10 bg-transparent text-right text-[13px] text-[#f3f5f8] tabular-nums outline-none"
                  />
                </label>
              </div>
              <label className="flex items-center gap-2 text-[13px] text-[#9aa3b2] cursor-pointer">
                <input
                  type="checkbox"
                  checked={cloneCurrent}
                  onChange={(e) => setCloneCurrent(e.target.checked)}
                  className="studio-check"
                />
                <span>Скопировать текущее здание</span>
              </label>
              <button
                type="submit"
                className="w-full h-8 rounded-lg bg-[#4d88ff] hover:bg-[#3c78f2] text-[14px] font-medium text-white transition-colors duration-150 cursor-pointer"
              >
                Создать
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
});

const TopBarDetailPopover: React.FC = React.memo(() => {
  const [open, setOpen] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);

  const detailLevel = useStudioStore((s) => s.studioState?.detailLevel ?? 100);
  const defaultDetailLevel = useStudioStore((s) => s.blueprint?.defaultDetailLevel ?? 100);
  const setDetailLevel = useStudioStore((s) => s.setDetailLevel);
  const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
  const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const detailModified = isParamModified(detailLevel, defaultDetailLevel, 0.5);
  const resetDetail = () => setDetailLevel(defaultDetailLevel);

  return (
    <div ref={popRef} className="relative shrink-0 hidden md:block">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`h-8 px-2.5 rounded-lg border flex items-center gap-1.5 text-[13px] font-medium tabular-nums transition-colors duration-150 cursor-pointer whitespace-nowrap ${
          open || detailModified
            ? 'bg-[#1f232b] border-[#4d88ff]/45 text-[#f3f5f8]'
            : 'bg-[#1f232b] border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#272c36]'
        }`}
        title="Детализация геометрии здания"
      >
        <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.6} />
        <span className="hidden xl:inline">Детализация</span>
        <span className="text-[#f3f5f8]">{detailLevel}%</span>
      </button>

      {open && (
        <div className="studio-popover absolute top-full right-0 mt-1.5 z-50 w-[264px] p-3.5 rounded-xl bg-[#181b21] border border-white/[0.10] shadow-xl shadow-black/60 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[14px] font-medium text-[#f3f5f8]">Детализация</span>
            <div className="flex items-center gap-1">
              <EditableNumber
                value={detailLevel}
                min={0}
                max={100}
                step={1}
                decimals={0}
                suffix="%"
                onChange={(v) => setDetailLevel(Math.round(v))}
                ariaLabel="Уровень детализации здания"
                widthClass="w-12"
              />
              <ParamResetButton
                modified={detailModified}
                onReset={resetDetail}
                label="Детализация"
                defaultLabel={`${defaultDetailLevel}%`}
                paramId="detailLevel"
                reserveSpace
              />
            </div>
          </div>

          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={detailLevel}
            style={{ '--slider-pct': `${detailLevel}%` } as React.CSSProperties}
            onPointerDown={beginHistoryBatch}
            onPointerUp={endHistoryBatch}
            onBlur={endHistoryBatch}
            onChange={(e) => setDetailLevel(Number(e.target.value))}
            className="studio-slider w-full"
            aria-label="Уровень детализации здания"
          />

          <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
            {DETAIL_TICKS.map((tick) => {
              const active = detailLevel === tick;
              return (
                <button
                  key={tick}
                  type="button"
                  onClick={() => setDetailLevel(tick)}
                  className={`h-7 rounded-md text-[13px] tabular-nums font-medium transition-colors duration-150 cursor-pointer ${
                    active ? 'bg-[#272c36] text-[#f3f5f8]' : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                  }`}
                >
                  {tick}%
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});

const TopBarVfxToggle: React.FC = React.memo(() => {
  const hasVfx = useStudioStore((s) => {
    const isAnimatedVfx = (type: string) =>
      type === 'energy_vfx' ||
      type === 'water_surface' ||
      type === 'light_glow' ||
      type === 'particle_vfx';
    const overrides = s.studioState?.elementOverrides;
    const isActiveVfx = (e: { id: string; type: string }) =>
      isAnimatedVfx(e.type) && !overrides?.[e.id]?.deleted;
    return (
      Boolean(s.blueprint?.elements.some(isActiveVfx)) ||
      Boolean(s.studioState?.userAddedElements.some(isActiveVfx))
    );
  });
  const vfxPaused = useStudioStore((s) => s.studioState?.vfxPaused ?? false);
  const vfxFrame = useStudioStore((s) => s.studioState?.vfxFrame ?? 0);
  const setVfxPaused = useStudioStore((s) => s.setVfxPaused);

  if (!hasVfx) return null;
  return (
    <button
      type="button"
      onClick={() => setVfxPaused(!vfxPaused)}
      className={`h-8 px-2.5 rounded-lg border flex items-center gap-1.5 text-[13px] font-medium tabular-nums transition-colors duration-150 cursor-pointer whitespace-nowrap ${
        vfxPaused
          ? 'bg-[#272c36] border-[#4d88ff]/45 text-[#f3f5f8]'
          : 'bg-[#1f232b] border-white/[0.08] text-[#9aa3b2] hover:bg-[#272c36] hover:text-[#f3f5f8]'
      }`}
      title={
        vfxPaused
          ? `Анимация на паузе, кадр #${vfxFrame}. Запуск (Space)`
          : 'Пауза анимации (Space)'
      }
    >
      {vfxPaused ? (
        <Play className="w-3.5 h-3.5 text-[#4d88ff]" strokeWidth={1.7} />
      ) : (
        <Pause className="w-3.5 h-3.5" strokeWidth={1.7} />
      )}
      <span className="hidden lg:inline">{vfxPaused ? `Кадр ${vfxFrame}` : 'Анимация'}</span>
    </button>
  );
});

const TopBarCameraAndViewControls: React.FC = React.memo(() => {
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const viewMenuRef = useRef<HTMLDivElement>(null);

  const cameraPreset: CameraPreset = useStudioStore(
    (s) => s.studioState?.camera.preset ?? 'trimetric_25_50',
  );
  const cameraLocked = useStudioStore((s) => s.studioState?.camera.locked ?? true);
  const showGrid = useStudioStore((s) => s.studioState?.showGrid ?? true);
  const showViewfinder = useStudioStore((s) => s.showViewfinder);
  const referencePreviewOpen = useStudioStore((s) => s.referencePreviewOpen);
  const detailLevel = useStudioStore((s) => s.studioState?.detailLevel ?? 100);

  const setCameraPreset = useStudioStore((s) => s.setCameraPreset);
  const setCameraLocked = useStudioStore((s) => s.setCameraLocked);
  const setGridVisible = useStudioStore((s) => s.setGridVisible);
  const toggleViewfinder = useStudioStore((s) => s.toggleViewfinder);
  const setReferencePreviewOpen = useStudioStore((s) => s.setReferencePreviewOpen);
  const setDetailLevel = useStudioStore((s) => s.setDetailLevel);

  useEffect(() => {
    if (!viewMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (viewMenuRef.current && !viewMenuRef.current.contains(e.target as Node)) {
        setViewMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [viewMenuOpen]);

  const handleCameraReset = () => {
    setCameraLocked(true);
    useStudioStore.getState().sceneController?.resetCameraToLocked(true);
  };

  const handleToggleLock = () => {
    const nextLocked = !cameraLocked;
    setCameraLocked(nextLocked);
    if (nextLocked) {
      useStudioStore.getState().sceneController?.resetCameraToLocked(false);
    }
  };

  return (
    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
      {/* Connected Camera Angle Segmented Toggle */}
      <div
        className="hidden md:flex items-center h-8 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]"
        role="group"
        aria-label="Проекция камеры"
      >
        {CAMERA_PRESETS.map((preset) => {
          const active = cameraPreset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => setCameraPreset(preset.id, { fit: false })}
              className={`h-7 px-2.5 rounded-md text-[13px] tabular-nums font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-[#272c36] text-[#f3f5f8]'
                  : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
              }`}
              title={preset.title}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      {/* Primary Viewport Toggles */}
      <button
        type="button"
        onClick={() => setGridVisible(!showGrid)}
        className={`hidden md:flex h-8 px-2.5 rounded-lg border items-center gap-1.5 text-[13px] font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap ${
          showGrid
            ? 'bg-[#272c36] border-[#4d88ff]/45 text-[#f3f5f8]'
            : 'bg-[#1f232b] border-white/[0.08] text-[#9aa3b2] hover:bg-[#272c36] hover:text-[#f3f5f8]'
        }`}
        title="Показать или скрыть сетку (M)"
      >
        <Grid3x3
          className={`w-3.5 h-3.5 ${showGrid ? 'text-[#4d88ff]' : ''}`}
          strokeWidth={1.6}
        />
        <span className="hidden 2xl:inline">Сетка</span>
      </button>

      <button
        type="button"
        data-viewfinder-toggle="true"
        aria-pressed={showViewfinder}
        onClick={toggleViewfinder}
        className={`h-8 px-2 sm:px-2.5 rounded-lg border flex items-center gap-1.5 text-[13px] font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap ${
          showViewfinder
            ? 'bg-[#272c36] border-[#4d88ff]/45 text-[#f3f5f8]'
            : 'bg-[#1f232b] border-white/[0.08] text-[#9aa3b2] hover:bg-[#272c36] hover:text-[#f3f5f8]'
        }`}
        title="Рамка кадра 1:1 для экспорта (Tab)"
      >
        <Frame
          className={`w-3.5 h-3.5 ${showViewfinder ? 'text-[#4d88ff]' : ''}`}
          strokeWidth={1.6}
        />
        <span className="hidden lg:inline">Кадр 1:1</span>
      </button>

      <button
        type="button"
        onClick={() => setReferencePreviewOpen(!referencePreviewOpen)}
        className={`hidden md:flex h-8 px-2.5 rounded-lg border items-center gap-1.5 text-[13px] font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap ${
          referencePreviewOpen
            ? 'bg-[#272c36] border-[#4d88ff]/45 text-[#f3f5f8]'
            : 'bg-[#1f232b] border-white/[0.08] text-[#9aa3b2] hover:bg-[#272c36] hover:text-[#f3f5f8]'
        }`}
        title="Показать или скрыть референс-изображение"
      >
        <ImageIcon
          className={`w-3.5 h-3.5 ${referencePreviewOpen ? 'text-[#4d88ff]' : ''}`}
          strokeWidth={1.6}
        />
        <span className="hidden xl:inline">Референс</span>
      </button>

      {/* Camera Utility Actions: inline on wide desktop, compact "Вид" popover on narrower viewports */}
      <div className="hidden xl:flex items-center gap-1">
        <button
          type="button"
          onClick={handleToggleLock}
          className={`h-8 w-8 rounded-lg border flex items-center justify-center transition-colors duration-150 cursor-pointer ${
            cameraLocked
              ? 'bg-[#1f232b] border-white/[0.08] text-[#9aa3b2] hover:bg-[#272c36] hover:text-[#f3f5f8]'
              : 'bg-[#272c36] border-[#e5a93c]/45 text-[#e5a93c]'
          }`}
          title={
            cameraLocked
              ? 'Ракурс зафиксирован. Нажмите для свободного облёта'
              : 'Свободный облёт. Нажмите, чтобы зафиксировать ракурс'
          }
          aria-label={cameraLocked ? 'Разблокировать камеру' : 'Зафиксировать камеру'}
        >
          {cameraLocked ? (
            <Lock className="w-3.5 h-3.5" strokeWidth={1.6} />
          ) : (
            <Unlock className="w-3.5 h-3.5" strokeWidth={1.6} />
          )}
        </button>

        <button
          type="button"
          onClick={handleCameraReset}
          className="h-8 w-8 rounded-lg bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] flex items-center justify-center transition-colors duration-150 cursor-pointer"
          title="Сбросить ракурс и вписать здание"
          aria-label="Сбросить ракурс"
        >
          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.6} />
        </button>

        <button
          type="button"
          onClick={() => useStudioStore.getState().sceneController?.fitCameraToBuilding()}
          className="h-8 w-8 rounded-lg bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] flex items-center justify-center transition-colors duration-150 cursor-pointer"
          title="Вписать здание в кадр"
          aria-label="Вписать здание в кадр"
        >
          <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.6} />
        </button>
      </div>

      <div ref={viewMenuRef} className="relative xl:hidden">
        <button
          type="button"
          onClick={() => setViewMenuOpen((v) => !v)}
          className="h-8 px-2 sm:px-2.5 rounded-lg bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] font-medium text-[#9aa3b2] hover:text-[#f3f5f8] flex items-center gap-1 transition-colors duration-150 cursor-pointer"
        >
          <span>Вид</span>
          <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.6} />
        </button>
        {viewMenuOpen && (
          <div className="studio-popover absolute top-full right-0 mt-1.5 z-50 w-60 p-2 rounded-xl bg-[#181b21] border border-white/[0.10] shadow-xl shadow-black/60 space-y-1.5">
            <div className="md:hidden space-y-1.5 pb-1.5 border-b border-white/[0.08]">
              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                {CAMERA_PRESETS.map((preset) => {
                  const active = cameraPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setCameraPreset(preset.id, { fit: false });
                        setViewMenuOpen(false);
                      }}
                      className={`h-7 rounded-md text-[13px] tabular-nums font-medium transition-colors duration-150 cursor-pointer ${
                        active ? 'bg-[#272c36] text-[#f3f5f8]' : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => {
                  setGridVisible(!showGrid);
                  setViewMenuOpen(false);
                }}
                className="w-full flex items-center justify-between gap-2 h-8 px-2.5 rounded-lg text-[13px] text-[#f3f5f8] hover:bg-[#1f232b] cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Grid3x3 className={`w-3.5 h-3.5 ${showGrid ? 'text-[#4d88ff]' : 'text-[#9aa3b2]'}`} strokeWidth={1.6} />
                  <span>Сетка</span>
                </span>
                <span className="text-[13px] text-[#9aa3b2]">{showGrid ? 'Вкл' : 'Выкл'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setReferencePreviewOpen(!referencePreviewOpen);
                  setViewMenuOpen(false);
                }}
                className="w-full flex items-center justify-between gap-2 h-8 px-2.5 rounded-lg text-[13px] text-[#f3f5f8] hover:bg-[#1f232b] cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <ImageIcon className={`w-3.5 h-3.5 ${referencePreviewOpen ? 'text-[#4d88ff]' : 'text-[#9aa3b2]'}`} strokeWidth={1.6} />
                  <span>Референс</span>
                </span>
                <span className="text-[13px] text-[#9aa3b2]">{referencePreviewOpen ? 'Вкл' : 'Выкл'}</span>
              </button>
              <div className="px-2.5 py-1 space-y-1">
                <div className="flex items-center justify-between text-[13px] text-[#9aa3b2]">
                  <span>Детализация</span>
                  <span className="tabular-nums text-[#f3f5f8]">{detailLevel}%</span>
                </div>
                <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                  {DETAIL_TICKS.map((tick) => (
                    <button
                      key={tick}
                      type="button"
                      onClick={() => setDetailLevel(tick)}
                      className={`h-7 rounded-md text-[13px] tabular-nums font-medium cursor-pointer ${
                        detailLevel === tick ? 'bg-[#272c36] text-[#f3f5f8]' : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                      }`}
                    >
                      {tick}%
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                handleToggleLock();
                setViewMenuOpen(false);
              }}
              className="w-full flex items-center gap-2 h-8 px-2.5 rounded-lg text-[13px] text-[#f3f5f8] hover:bg-[#1f232b] cursor-pointer"
            >
              {cameraLocked ? (
                <Lock className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.6} />
              ) : (
                <Unlock className="w-3.5 h-3.5 text-[#e5a93c]" strokeWidth={1.6} />
              )}
              <span>{cameraLocked ? 'Свободный облёт' : 'Зафиксировать ракурс'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                handleCameraReset();
                setViewMenuOpen(false);
              }}
              className="w-full flex items-center gap-2 h-8 px-2.5 rounded-lg text-[13px] text-[#f3f5f8] hover:bg-[#1f232b] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.6} />
              <span>Сбросить ракурс</span>
            </button>
            <button
              type="button"
              onClick={() => {
                useStudioStore.getState().sceneController?.fitCameraToBuilding();
                setViewMenuOpen(false);
              }}
              className="w-full flex items-center gap-2 h-8 px-2.5 rounded-lg text-[13px] text-[#f3f5f8] hover:bg-[#1f232b] cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.6} />
              <span>Вписать в кадр</span>
            </button>
          </div>
        )}
      </div>

      <div className="hidden md:flex">
        <TopBarVfxToggle />
      </div>
    </div>
  );
});

const TopBarRightActions: React.FC = React.memo(() => {
  const inspectorOpen = useStudioStore((s) => s.inspectorOpen);
  const exportPopoverOpen = useStudioStore((s) => s.exportPopoverOpen);
  const setExportPopoverOpen = useStudioStore((s) => s.setExportPopoverOpen);
  const setInspectorOpen = useStudioStore((s) => s.setInspectorOpen);

  return (
    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
      <TopBarDetailPopover />

      <div className="relative shrink-0">
        <button
          type="button"
          data-export-trigger="true"
          onClick={() => setExportPopoverOpen(!exportPopoverOpen)}
          className="h-8 px-2.5 sm:px-3.5 rounded-lg bg-[#4d88ff] hover:bg-[#3c78f2] text-white text-[13px] sm:text-[14px] font-medium flex items-center gap-1.5 transition-colors duration-150 cursor-pointer whitespace-nowrap"
        >
          <Download className="w-4 h-4 shrink-0" strokeWidth={1.8} />
          <span>Экспорт PNG</span>
        </button>
        <ExportPopover />
      </div>

      <button
        type="button"
        onClick={() => setInspectorOpen(!inspectorOpen)}
        className="h-8 w-8 rounded-lg bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors duration-150 cursor-pointer shrink-0"
        title={inspectorOpen ? 'Скрыть панель параметров' : 'Показать панель параметров'}
        aria-label={inspectorOpen ? 'Скрыть панель параметров' : 'Показать панель параметров'}
      >
        {inspectorOpen ? (
          <PanelRightClose className="w-4 h-4" strokeWidth={1.6} />
        ) : (
          <PanelRightOpen className="w-4 h-4" strokeWidth={1.6} />
        )}
      </button>
    </div>
  );
});

export const TopBar: React.FC = React.memo(() => (
  <header className="h-[52px] bg-[#181b21] border-b border-white/[0.08] px-2 sm:px-3 flex items-center justify-between gap-1.5 sm:gap-3 select-none z-30 shrink-0">
    <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 md:flex-initial">
      <span className="hidden sm:inline text-[15px] font-semibold tracking-tight text-[#f3f5f8] shrink-0 whitespace-nowrap">
        sxz studio
      </span>
      <TopBarBuildingSwitcher />
    </div>

    <TopBarCameraAndViewControls />

    <TopBarRightActions />
  </header>
));
