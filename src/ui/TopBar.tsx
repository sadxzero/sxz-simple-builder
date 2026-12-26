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
    label: 'Изо 30°',
    title: 'Классическая изометрическая орто-проекция 30°',
  },
];

const TopBarBuildingSwitcher: React.FC = React.memo(() => {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [creatingNew, setCreatingNew] = useState(false);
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

  const loadBuilding = useStudioStore((s) => s.loadBuilding);
  const createNewBuilding = useStudioStore((s) => s.createNewBuilding);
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

  const handleJsonImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const res = await importBlueprintFile(file);
    if (res.ok) {
      setSwitcherOpen(false);
    }
  };

  return (
    <div ref={switcherRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setSwitcherOpen((v) => !v)}
        className="flex items-center gap-2 h-8 px-2.5 rounded-lg bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[13px] font-medium text-[#f2f3f5] transition-colors cursor-pointer max-w-[236px]"
        title="Переключить, создать или импортировать здание"
      >
        <Building2 className="w-4 h-4 text-[#9ea2ad] shrink-0" strokeWidth={1.5} />
        <span className="truncate">{blueprintName ?? 'Нет здания'}</span>
        {footprintW !== null && footprintD !== null && (
          <span className="text-[11px] font-mono tabular-nums text-[#686c77] shrink-0">
            {footprintW}×{footprintD}
          </span>
        )}
        <ChevronDown className="w-3.5 h-3.5 text-[#686c77] shrink-0" strokeWidth={1.5} />
      </button>

      <input
        ref={jsonInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleJsonImport}
      />

      {switcherOpen && (
        <div className="studio-popover absolute top-full left-0 mt-1.5 z-50 w-[304px] rounded-xl bg-[#16171b] border border-white/[0.10] shadow-xl shadow-black/60 overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 border-b border-white/[0.08]">
            <span className="text-[12px] font-medium text-[#9ea2ad]">
              Здания{' '}
              <span className="font-mono tabular-nums text-[#686c77]">{buildings.length}</span>
            </span>
            {portableMode && <span className="text-[11px] text-[#686c77]">Офлайн</span>}
          </div>

          {!creatingNew ? (
            <>
              <div className="max-h-[248px] overflow-y-auto p-1.5 space-y-0.5">
                {buildings.length === 0 ? (
                  <div className="px-2 py-5 text-center text-[12px] text-[#686c77]">
                    Список зданий пуст
                  </div>
                ) : (
                  buildings.map((b) => {
                    const active = b.slug === activeSlug;
                    return (
                      <button
                        key={b.slug}
                        type="button"
                        onClick={() => {
                          void loadBuilding(b.slug);
                          setSwitcherOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 h-9 rounded-lg text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#262932] text-[#f2f3f5]'
                            : 'text-[#9ea2ad] hover:bg-white/[0.04] hover:text-[#f2f3f5]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium truncate leading-tight">
                            {b.name}
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-[#686c77] mt-0.5">
                            {b.footprint.width}×{b.footprint.depth} · {b.elementCount} эл.
                          </div>
                        </div>
                        {active && (
                          <Check className="w-3.5 h-3.5 text-[#5b8ef0] shrink-0" strokeWidth={1.8} />
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              <div className="p-1.5 border-t border-white/[0.08] space-y-0.5">
                <button
                  type="button"
                  onClick={() => setCreatingNew(true)}
                  className="w-full flex items-center gap-2 h-8 px-2.5 rounded-lg text-[12px] font-medium text-[#f2f3f5] hover:bg-[#262932] transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4 text-[#5b8ef0]" strokeWidth={1.6} />
                  <span>Новое здание</span>
                </button>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => jsonInputRef.current?.click()}
                    className="flex items-center justify-center gap-1.5 h-8 px-2 rounded-lg text-[12px] text-[#9ea2ad] hover:text-[#f2f3f5] hover:bg-[#262932] transition-colors cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>Импорт JSON</span>
                  </button>
                  <button
                    type="button"
                    disabled={!blueprintName}
                    onClick={() => {
                      exportBlueprintJson();
                      setSwitcherOpen(false);
                    }}
                    className="flex items-center justify-center gap-1.5 h-8 px-2 rounded-lg text-[12px] text-[#9ea2ad] hover:text-[#f2f3f5] hover:bg-[#262932] transition-colors disabled:opacity-35 cursor-pointer"
                  >
                    <FileDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>Экспорт JSON</span>
                  </button>
                </div>
              </div>
            </>
          ) : (
            <form onSubmit={handleCreateSubmit} className="p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-[#f2f3f5]">Новое здание</span>
                <button
                  type="button"
                  onClick={() => setCreatingNew(false)}
                  className="text-[11px] text-[#9ea2ad] hover:text-[#f2f3f5] cursor-pointer"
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
                className="w-full h-8 px-2.5 rounded-lg bg-[#111215] border border-white/[0.08] text-[12px] text-[#f2f3f5] placeholder:text-[#686c77] outline-none focus:border-[#5b8ef0]"
              />
              <input
                type="text"
                value={newSlug}
                onChange={(e) => setNewSlug(e.target.value)}
                placeholder="slug-latinitsei"
                className="w-full h-8 px-2.5 rounded-lg bg-[#111215] border border-white/[0.08] text-[12px] font-mono text-[#f2f3f5] placeholder:text-[#686c77] outline-none focus:border-[#5b8ef0]"
              />
              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center justify-between px-2.5 h-8 rounded-lg bg-[#111215] border border-white/[0.08] text-[11px] focus-within:border-[#5b8ef0]">
                  <span className="text-[#686c77]">Ширина</span>
                  <input
                    type="number"
                    min={1}
                    max={32}
                    value={newWidth}
                    onChange={(e) => setNewWidth(Number(e.target.value))}
                    className="w-10 bg-transparent text-right text-[12px] font-mono text-[#f2f3f5] tabular-nums outline-none"
                  />
                </label>
                <label className="flex items-center justify-between px-2.5 h-8 rounded-lg bg-[#111215] border border-white/[0.08] text-[11px] focus-within:border-[#5b8ef0]">
                  <span className="text-[#686c77]">Глубина</span>
                  <input
                    type="number"
                    min={1}
                    max={32}
                    value={newDepth}
                    onChange={(e) => setNewDepth(Number(e.target.value))}
                    className="w-10 bg-transparent text-right text-[12px] font-mono text-[#f2f3f5] tabular-nums outline-none"
                  />
                </label>
              </div>
              <label className="flex items-center gap-2 text-[12px] text-[#9ea2ad] cursor-pointer">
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
                className="w-full h-8 rounded-lg bg-[#f2f3f5] hover:bg-white text-[12px] font-medium text-[#111214] transition-colors cursor-pointer"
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

const TopBarBakeCopyButton: React.FC = React.memo(() => {
  const [bakingCopy, setBakingCopy] = useState(false);
  const hasBlueprint = useStudioStore((s) => Boolean(s.blueprint));
  // Primitive boolean selector: flips at most once during continuous slider drags!
  const hasManualEdits = useStudioStore((s) => countManualEdits(s.blueprint, s.studioState) > 0);
  const bakeCopyToNewBuilding = useStudioStore((s) => s.bakeCopyToNewBuilding);

  const handleBakeCopy = async () => {
    if (!hasBlueprint || bakingCopy) return;
    setBakingCopy(true);
    try {
      await bakeCopyToNewBuilding();
    } finally {
      setBakingCopy(false);
    }
  };

  return (
    <button
      type="button"
      disabled={!hasBlueprint || bakingCopy}
      onClick={handleBakeCopy}
      className="relative flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[12px] font-medium text-[#f2f3f5] transition-colors disabled:opacity-35 cursor-pointer shrink-0 whitespace-nowrap"
      title="Создать новую запечённую копию чертежа — исходное здание останется без изменений"
    >
      <CopyPlus className="w-3.5 h-3.5 text-[#9ea2ad]" strokeWidth={1.5} />
      <span className="hidden sm:inline">
        {bakingCopy ? 'Копирование...' : 'Запечь копию'}
      </span>
      {hasManualEdits && (
        <span
          className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[#5b8ef0] pointer-events-none"
          title="Есть несохранённые в чертёж правки"
        />
      )}
    </button>
  );
});

const TopBarCameraAndViewControls: React.FC = React.memo(() => {
  const cameraPreset: CameraPreset = useStudioStore(
    (s) => s.studioState?.camera.preset ?? 'trimetric_25_50',
  );
  const cameraLocked = useStudioStore((s) => s.studioState?.camera.locked ?? true);
  const showGrid = useStudioStore((s) => s.studioState?.showGrid ?? true);
  const showViewfinder = useStudioStore((s) => s.showViewfinder);
  const hasReferenceUrl = useStudioStore((s) => Boolean(s.referenceUrl));
  const referencePreviewOpen = useStudioStore((s) => s.referencePreviewOpen);

  const setCameraPreset = useStudioStore((s) => s.setCameraPreset);
  const setCameraLocked = useStudioStore((s) => s.setCameraLocked);
  const setGridVisible = useStudioStore((s) => s.setGridVisible);
  const toggleViewfinder = useStudioStore((s) => s.toggleViewfinder);
  const setReferencePreviewOpen = useStudioStore((s) => s.setReferencePreviewOpen);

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
    <div className="flex items-center gap-2 shrink-0">
      <div
        className="flex items-center h-8 p-0.5 rounded-lg bg-[#111215] border border-white/[0.08]"
        role="group"
        aria-label="Пресет проекции камеры"
      >
        {CAMERA_PRESETS.map((preset) => {
          const active = cameraPreset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => setCameraPreset(preset.id, { fit: false })}
              className={`h-7 px-2.5 rounded-md text-[11px] font-mono tabular-nums font-medium transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-[#262932] text-[#f2f3f5] border border-white/[0.10]'
                  : 'text-[#9ea2ad] hover:text-[#f2f3f5] border border-transparent'
              }`}
              title={preset.title}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={handleToggleLock}
          className={`h-8 w-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
            cameraLocked
              ? 'bg-[#1d1f25] border-white/[0.08] text-[#9ea2ad] hover:bg-[#262932] hover:text-[#f2f3f5]'
              : 'bg-[#262932] border-[#d89b44]/40 text-[#d89b44] hover:text-[#e8b464]'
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
          className="h-8 w-8 rounded-lg bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[#9ea2ad] hover:text-[#f2f3f5] flex items-center justify-center transition-colors cursor-pointer"
          title="Сбросить ракурс и вписать здание"
          aria-label="Сбросить ракурс"
        >
          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.6} />
        </button>

        <button
          type="button"
          onClick={() => useStudioStore.getState().sceneController?.fitCameraToBuilding()}
          className="h-8 w-8 rounded-lg bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[#9ea2ad] hover:text-[#f2f3f5] flex items-center justify-center transition-colors cursor-pointer"
          title="Вписать здание в кадр"
          aria-label="Вписать здание в кадр"
        >
          <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.6} />
        </button>
      </div>

      <div className="h-4 w-px bg-white/[0.08]" />

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => setGridVisible(!showGrid)}
          className={`h-8 px-2 rounded-lg border flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
            showGrid
              ? 'bg-[#262932] border-[#5b8ef0]/40 text-[#f2f3f5]'
              : 'bg-[#1d1f25] border-white/[0.08] text-[#9ea2ad] hover:bg-[#262932] hover:text-[#f2f3f5]'
          }`}
          title="Показать или скрыть сетку (M)"
        >
          <Grid3x3
            className={`w-3.5 h-3.5 ${showGrid ? 'text-[#5b8ef0]' : ''}`}
            strokeWidth={1.6}
          />
          <span className={`studio-kbd ${showGrid ? 'studio-kbd-active' : ''}`}>M</span>
        </button>

        <button
          type="button"
          data-viewfinder-toggle="true"
          aria-pressed={showViewfinder}
          onClick={toggleViewfinder}
          className={`h-8 px-2 rounded-lg border flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
            showViewfinder
              ? 'bg-[#262932] border-[#5b8ef0]/40 text-[#f2f3f5]'
              : 'bg-[#1d1f25] border-white/[0.08] text-[#9ea2ad] hover:bg-[#262932] hover:text-[#f2f3f5]'
          }`}
          title="Показать или скрыть рамку кадра 1:1 для экспорта (Tab)"
        >
          <Frame
            className={`w-3.5 h-3.5 ${showViewfinder ? 'text-[#5b8ef0]' : ''}`}
            strokeWidth={1.6}
          />
          <span className="hidden lg:inline">Кадр</span>
          <kbd className={`studio-kbd ${showViewfinder ? 'studio-kbd-active' : ''}`}>Tab</kbd>
        </button>

        <button
          type="button"
          onClick={() => setReferencePreviewOpen(!referencePreviewOpen)}
          className={`h-8 px-2.5 rounded-lg border flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
            referencePreviewOpen
              ? 'bg-[#262932] border-[#5b8ef0]/40 text-[#f2f3f5]'
              : 'bg-[#1d1f25] border-white/[0.08] text-[#9ea2ad] hover:bg-[#262932] hover:text-[#f2f3f5]'
          }`}
          title="Показать или скрыть референс-изображение"
        >
          <ImageIcon
            className={`w-3.5 h-3.5 ${referencePreviewOpen ? 'text-[#5b8ef0]' : ''}`}
            strokeWidth={1.6}
          />
          <span className="hidden xl:inline">Референс</span>
          {hasReferenceUrl && !referencePreviewOpen && (
            <span className="w-1.5 h-1.5 rounded-full bg-[#686c77]" />
          )}
        </button>
      </div>
    </div>
  );
});

const TopBarDetailControl: React.FC = React.memo(() => {
  const detailLevel = useStudioStore((s) => s.studioState?.detailLevel ?? 100);
  const defaultDetailLevel = useStudioStore((s) => s.blueprint?.defaultDetailLevel ?? 100);
  const setDetailLevel = useStudioStore((s) => s.setDetailLevel);
  const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
  const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);

  const detailModified = isParamModified(detailLevel, defaultDetailLevel, 0.5);
  const resetDetail = () => setDetailLevel(defaultDetailLevel);

  return (
    <div className="flex items-center gap-2 h-8 px-2.5 rounded-lg bg-[#1d1f25] border border-white/[0.08] shrink-0">
      <span className="text-[12px] text-[#9ea2ad] hidden md:inline shrink-0 whitespace-nowrap">
        Детализация
      </span>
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
        className="studio-slider w-20 xl:w-24 shrink-0"
        aria-label="Уровень детализации здания"
      />
      <div className="flex items-center gap-0.5 shrink-0">
        <EditableNumber
          value={detailLevel}
          min={0}
          max={100}
          step={1}
          decimals={0}
          suffix="%"
          onChange={(v) => setDetailLevel(Math.round(v))}
          ariaLabel="Уровень детализации здания"
          widthClass="w-11"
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
      <div className="hidden 2xl:flex items-center gap-0.5 pl-2 border-l border-white/[0.08] shrink-0">
        {DETAIL_TICKS.map((tick) => {
          const active = detailLevel === tick;
          return (
            <button
              key={tick}
              type="button"
              onClick={() => setDetailLevel(tick)}
              className={`h-5 px-1.5 rounded text-[10px] font-mono tabular-nums transition-colors cursor-pointer ${
                active ? 'bg-[#262932] text-[#f2f3f5]' : 'text-[#686c77] hover:text-[#f2f3f5]'
              }`}
            >
              {tick}
            </button>
          );
        })}
      </div>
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
    return (
      Boolean(s.blueprint?.elements.some((e) => isAnimatedVfx(e.type))) ||
      Boolean(s.studioState?.userAddedElements.some((e) => isAnimatedVfx(e.type)))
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
      className={`h-8 px-2 rounded-lg border flex items-center gap-1.5 text-[11.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
        vfxPaused
          ? 'bg-[#262932] border-[#5b8ef0]/40 text-[#f2f3f5]'
          : 'bg-[#1d1f25] border-white/[0.08] text-[#9ea2ad] hover:bg-[#262932] hover:text-[#f2f3f5]'
      }`}
      title={
        vfxPaused
          ? `Анимация на паузе (кадр #${vfxFrame}, 24 FPS) — запуск (Space)`
          : 'Анимация 24 FPS — пауза (Space)'
      }
    >
      {vfxPaused ? (
        <Play className="w-3.5 h-3.5 text-[#5b8ef0]" strokeWidth={1.7} />
      ) : (
        <Pause className="w-3.5 h-3.5" strokeWidth={1.7} />
      )}
      <span className="font-mono text-[10.5px] tabular-nums">
        {vfxPaused ? `#${vfxFrame}` : '24fps'}
      </span>
    </button>
  );
});

const TopBarRightActions: React.FC = React.memo(() => {
  const inspectorOpen = useStudioStore((s) => s.inspectorOpen);
  const exportPopoverOpen = useStudioStore((s) => s.exportPopoverOpen);
  const setExportPopoverOpen = useStudioStore((s) => s.setExportPopoverOpen);
  const setInspectorOpen = useStudioStore((s) => s.setInspectorOpen);

  return (
    <>
      <div className="relative">
        <button
          type="button"
          data-export-trigger="true"
          onClick={() => setExportPopoverOpen(!exportPopoverOpen)}
          className="h-8 px-3 rounded-lg bg-[#f2f3f5] hover:bg-white text-[#111214] text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" strokeWidth={1.8} />
          <span>Экспорт PNG</span>
        </button>
        <ExportPopover />
      </div>

      <button
        type="button"
        onClick={() => setInspectorOpen(!inspectorOpen)}
        className="h-8 w-8 rounded-lg bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] flex items-center justify-center text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors cursor-pointer shrink-0"
        title={inspectorOpen ? 'Скрыть инспектор' : 'Показать инспектор'}
        aria-label={inspectorOpen ? 'Скрыть инспектор' : 'Показать инспектор'}
      >
        {inspectorOpen ? (
          <PanelRightClose className="w-4 h-4" strokeWidth={1.5} />
        ) : (
          <PanelRightOpen className="w-4 h-4" strokeWidth={1.5} />
        )}
      </button>
    </>
  );
});

export const TopBar: React.FC = React.memo(() => (
  <header className="h-12 bg-[#16171b] border-b border-white/[0.08] px-3 flex items-center justify-between gap-2 select-none z-30 shrink-0">
    <div className="flex items-center gap-2 min-w-0">
      <span
        className="hidden sm:inline-flex items-center px-2 h-7 rounded-md bg-[#111215] border border-white/[0.08] text-[11px] font-semibold tracking-tight text-[#d8dce6] shrink-0"
        title="sxz simple builder"
      >
        sxz simple builder
      </span>
      <TopBarBuildingSwitcher />
      <TopBarBakeCopyButton />
    </div>

    <TopBarCameraAndViewControls />

    <div className="flex items-center gap-2 shrink-0">
      <TopBarVfxToggle />
      <TopBarDetailControl />
      <TopBarRightActions />
    </div>
  </header>
));
