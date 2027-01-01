import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  X,
  AlertTriangle,
  HardDriveDownload,
} from 'lucide-react';
import type { CameraPreset, ExportOptions, ExportResolution } from '../types/blueprint';
import { DEFAULT_EXPORT_OPTIONS, useStudioStore } from '../store/studioStore';
import { ParamResetButton, isParamModified } from './ParamResetButton';
import { VfxPlaybackControls } from './VfxPlaybackControls';
import { EditableNumber } from './EditableNumber';

const RESOLUTIONS: ExportResolution[] = [512, 1024, 2048];

const ExportPopoverContent: React.FC = () => {
  const setOpen = useStudioStore((s) => s.setExportPopoverOpen);
  const slug = useStudioStore((s) => s.blueprint?.slug ?? 'building');
  const hasBlueprint = useStudioStore((s) => Boolean(s.blueprint));
  const cameraLocked = useStudioStore((s) => s.studioState?.camera.locked ?? true);
  const cameraPreset: CameraPreset = useStudioStore(
    (s) => s.studioState?.camera.preset ?? 'trimetric_25_50',
  );
  const detailLevel = useStudioStore((s) => s.studioState?.detailLevel ?? 100);
  const hasVfxElements = useStudioStore((s) => {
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
  const sceneController = useStudioStore((s) => s.sceneController);
  const portableMode = useStudioStore((s) => s.portableMode);
  const bridgeConnected = useStudioStore((s) => s.bridgeStatus.connected);
  const saveExportToServer = useStudioStore((s) => s.saveExportToServer);
  const pushToast = useStudioStore((s) => s.pushToast);

  const resolution = useStudioStore((s) => s.exportOptions.resolution);
  const includeGroundShadow = useStudioStore((s) => s.exportOptions.includeGroundShadow);
  const framing = useStudioStore((s) => s.exportOptions.framing);
  const marginRatio = useStudioStore((s) => s.exportOptions.marginRatio);
  const enforceLockedAngle = useStudioStore((s) => s.exportOptions.enforceLockedAngle);
  const updateExportOptions = useStudioStore((s) => s.updateExportOptions);
  const resetExportOption = useStudioStore((s) => s.resetExportOption);

  const [alsoSaveToDisk, setAlsoSaveToDisk] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [lastPreviewUrl, setLastPreviewUrl] = useState<string | null>(null);

  const marginPct = Math.round(marginRatio * 100);
  const defaultMarginPct = Math.round(DEFAULT_EXPORT_OPTIONS.marginRatio * 100);

  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-export-trigger="true"]')) return;
      if (panelRef.current && !panelRef.current.contains(target)) {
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
  }, [setOpen]);

  const isCameraUnlocked = !cameraLocked;
  const presetLabel = cameraPreset === 'isometric' ? '30°/30°' : '25°/50°';
  const filename = `${slug}_${resolution}_d${detailLevel}.png`;

  const handleExport = async () => {
    if (!sceneController) {
      pushToast('error', '3D-вьюпорт ещё не готов к экспорту');
      return;
    }

    setExporting(true);
    try {
      const options: ExportOptions = {
        resolution,
        includeGroundShadow,
        framing,
        marginRatio,
        enforceLockedAngle,
        cameraPreset,
      };
      const dataUrl = await sceneController.exportPng(options);
      setLastPreviewUrl(dataUrl);

      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();

      if (alsoSaveToDisk && bridgeConnected && !portableMode) {
        const res = await saveExportToServer(filename, dataUrl);
        if (res.ok) {
          pushToast('success', `Сохранено в exports/${filename}`);
        } else {
          pushToast('warning', `PNG скачан, но сохранение на сервер не удалось: ${res.error}`);
        }
      } else {
        pushToast('success', `Экспортирован ${filename} (${resolution}×${resolution})`);
      }
    } catch (err) {
      pushToast(
        'error',
        `Ошибка экспорта PNG: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      ref={panelRef}
      className="studio-popover absolute top-full right-0 mt-1.5 z-50 w-[336px] rounded-xl bg-[#181b21] border border-white/[0.10] shadow-xl shadow-black/60 divide-y divide-white/[0.08] text-[#f3f5f8] select-none overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 py-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold text-[#f3f5f8]">Экспорт 1:1 PNG</h3>
          <p className="text-[13px] tabular-nums text-[#9aa3b2] truncate mt-0.5">{filename}</p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="h-7 w-7 rounded-md flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 cursor-pointer"
          aria-label="Закрыть окно экспорта"
        >
          <X className="w-4 h-4" strokeWidth={1.6} />
        </button>
      </div>

      {/* Resolution & Framing */}
      <div className="p-4 space-y-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[13px]">
            <span className="text-[#9aa3b2]">Разрешение</span>
            <ParamResetButton
              modified={isParamModified(resolution, DEFAULT_EXPORT_OPTIONS.resolution, 0.5)}
              onReset={() => resetExportOption('resolution')}
              label="Разрешение"
              defaultLabel={`${DEFAULT_EXPORT_OPTIONS.resolution}×${DEFAULT_EXPORT_OPTIONS.resolution}`}
              paramId="export.resolution"
            />
          </div>
          <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
            {RESOLUTIONS.map((res) => {
              const active = resolution === res;
              return (
                <button
                  key={res}
                  type="button"
                  onClick={() => updateExportOptions({ resolution: res })}
                  className={`h-7 rounded-md text-[13px] tabular-nums font-medium transition-colors duration-150 cursor-pointer ${
                    active
                      ? 'bg-[#272c36] text-[#f3f5f8]'
                      : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                  }`}
                >
                  {res}×{res}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-[13px]">
            <span className="text-[#9aa3b2]">Кадрирование</span>
            <ParamResetButton
              modified={isParamModified(framing, DEFAULT_EXPORT_OPTIONS.framing)}
              onReset={() => resetExportOption('framing')}
              label="Кадрирование"
              defaultLabel="Авто-вписать 1:1"
              paramId="export.framing"
            />
          </div>
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => updateExportOptions({ framing: 'autofit' })}
              className={`h-7 rounded-md text-[13px] font-medium transition-colors duration-150 cursor-pointer ${
                framing === 'autofit'
                  ? 'bg-[#272c36] text-[#f3f5f8]'
                  : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
              }`}
            >
              Авто-вписать 1:1
            </button>
            <button
              type="button"
              onClick={() => updateExportOptions({ framing: 'viewport' })}
              className={`h-7 rounded-md text-[13px] font-medium transition-colors duration-150 cursor-pointer ${
                framing === 'viewport'
                  ? 'bg-[#272c36] text-[#f3f5f8]'
                  : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
              }`}
            >
              Текущий кадр
            </button>
          </div>

          {framing === 'autofit' && (
            <div className="space-y-1.5 pt-0.5">
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-[#9aa3b2]">Поля вокруг здания</span>
                <div className="flex items-center gap-0.5">
                  <EditableNumber
                    value={marginPct}
                    min={0}
                    max={25}
                    step={1}
                    decimals={0}
                    suffix="%"
                    onChange={(v) => updateExportOptions({ marginRatio: v / 100 })}
                    ariaLabel="Поля вокруг здания"
                    widthClass="w-12"
                  />
                  <ParamResetButton
                    modified={isParamModified(marginRatio, DEFAULT_EXPORT_OPTIONS.marginRatio, 0.004)}
                    onReset={() => resetExportOption('marginRatio')}
                    label="Отступ"
                    defaultLabel={`${defaultMarginPct}%`}
                    paramId="export.marginRatio"
                  />
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={25}
                step={1}
                value={marginPct}
                style={{ '--slider-pct': `${(marginPct / 25) * 100}%` } as React.CSSProperties}
                onChange={(e) =>
                  updateExportOptions({ marginRatio: Number(e.target.value) / 100 })
                }
                className="studio-slider w-full"
              />
            </div>
          )}
        </div>
      </div>

      {/* Options */}
      <div className="p-4 space-y-3">
        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-[14px] text-[#f3f5f8]">Тень на прозрачном фоне</div>
            <div className="text-[13px] text-[#9aa3b2]">Мягкая падающая тень в альфа-канале</div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <ParamResetButton
              modified={isParamModified(
                includeGroundShadow,
                DEFAULT_EXPORT_OPTIONS.includeGroundShadow,
              )}
              onReset={() => resetExportOption('includeGroundShadow')}
              label="Тень на прозрачном фоне"
              defaultLabel="Вкл"
              paramId="export.includeGroundShadow"
            />
            <input
              type="checkbox"
              checked={includeGroundShadow}
              onChange={(e) => updateExportOptions({ includeGroundShadow: e.target.checked })}
              className="studio-check"
            />
          </div>
        </label>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-[14px] text-[#f3f5f8]">
              Фиксированный ракурс <span className="tabular-nums">{presetLabel}</span>
            </div>
            <div className="text-[13px] text-[#9aa3b2]">Точный угол камеры при рендере</div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <ParamResetButton
              modified={isParamModified(
                enforceLockedAngle,
                DEFAULT_EXPORT_OPTIONS.enforceLockedAngle,
              )}
              onReset={() => resetExportOption('enforceLockedAngle')}
              label="Фиксированный ракурс"
              defaultLabel="Вкл"
              paramId="export.enforceLockedAngle"
            />
            <input
              type="checkbox"
              checked={enforceLockedAngle}
              onChange={(e) => updateExportOptions({ enforceLockedAngle: e.target.checked })}
              className="studio-check"
            />
          </div>
        </label>

        {isCameraUnlocked && !enforceLockedAngle && (
          <div className="flex items-start gap-2 pt-1 text-[13px] text-[#e5a93c]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.6} />
            <span>Камера разблокирована. PNG сохранится под текущим углом</span>
          </div>
        )}

        {!portableMode && bridgeConnected && (
          <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
            <span className="flex items-center gap-1.5 text-[13px] text-[#9aa3b2]">
              <HardDriveDownload className="w-4 h-4 text-[#9aa3b2]" strokeWidth={1.5} />
              <span>Дублировать в папку exports/</span>
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <ParamResetButton
                modified={isParamModified(alsoSaveToDisk, false)}
                onReset={() => setAlsoSaveToDisk(false)}
                label="Дублировать в папку exports/"
                defaultLabel="Выкл"
                paramId="export.alsoSaveToDisk"
              />
              <input
                type="checkbox"
                checked={alsoSaveToDisk}
                onChange={(e) => setAlsoSaveToDisk(e.target.checked)}
                className="studio-check"
              />
            </div>
          </label>
        )}
      </div>

      {/* VFX Animation Frame Selector (shown when scene has animated VFX) */}
      {hasVfxElements && (
        <div className="p-4">
          <VfxPlaybackControls compact />
        </div>
      )}

      {/* Primary Action & Last Preview */}
      <div className="p-4 space-y-2.5">
        <button
          type="button"
          disabled={exporting || !hasBlueprint}
          onClick={handleExport}
          className="w-full h-9 rounded-lg flex items-center justify-center gap-2 text-[14px] font-medium bg-[#4d88ff] hover:bg-[#3c78f2] text-white transition-colors duration-150 disabled:opacity-40 cursor-pointer"
        >
          <Download className="w-4 h-4" strokeWidth={1.8} />
          <span>
            {exporting ? 'Рендеринг...' : `Скачать PNG (${resolution}×${resolution})`}
          </span>
        </button>

        {lastPreviewUrl && (
          <div className="flex items-center gap-2.5 pt-1">
            <div className="w-11 h-11 rounded-md border border-white/[0.10] overflow-hidden backdrop-checkerboard shrink-0">
              <img
                src={lastPreviewUrl}
                alt="Превью экспорта"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[#f3f5f8]">Последний экспорт готов</div>
              <div className="text-[13px] text-[#9aa3b2]">Прозрачный альфа-канал</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const ExportPopover: React.FC = React.memo(() => {
  const open = useStudioStore((s) => s.exportPopoverOpen);
  if (!open) return null;
  return <ExportPopoverContent />;
});
