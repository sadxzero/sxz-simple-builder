import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  X,
  AlertTriangle,
  HardDriveDownload,
  Info,
  Box,
} from 'lucide-react';
import type { CameraPreset, ExportOptions, ExportResolution } from '../types/blueprint';
import { DEFAULT_EXPORT_OPTIONS, useStudioStore } from '../store/studioStore';
import { arrayBufferToBase64, computeAtlasLayout } from '../engine/SceneExporter';
import { ParamResetButton, isParamModified } from './ParamResetButton';
import { VfxPlaybackControls } from './VfxPlaybackControls';
import { EditableNumber } from './EditableNumber';

type ExportMode = 'png' | 'four_angles' | 'spritesheet' | 'glb';
type AngleVariant = 'iso4' | 'ortho5';
type OrthoOutputFormat = 'atlas' | 'separate';
type SpriteFrameCount = 8 | 12 | 16 | 24;
type SpriteTileSize = 256 | 512;

const RESOLUTIONS: ExportResolution[] = [512, 1024, 2048];
const SPRITE_FRAME_COUNTS: SpriteFrameCount[] = [8, 12, 16, 24];
const SPRITE_TILE_SIZES: SpriteTileSize[] = [256, 512];

const EXPORT_MODES: ReadonlyArray<{ id: ExportMode; label: string }> = [
  { id: 'png', label: 'PNG 1:1' },
  { id: 'four_angles', label: 'Ракурсы' },
  { id: 'spritesheet', label: 'Спрайтшит' },
  { id: 'glb', label: '3D .GLB' },
];

function triggerDataUrlDownload(dataUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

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
    const overrides = s.studioState?.elementOverrides;
    const isActiveVfx = (e: { id: string; type: string }) =>
      isAnimatedVfx(e.type) && !overrides?.[e.id]?.deleted;
    return (
      Boolean(s.blueprint?.elements.some(isActiveVfx)) ||
      Boolean(s.studioState?.userAddedElements.some(isActiveVfx))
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

  const [mode, setMode] = useState<ExportMode>('png');
  const [angleVariant, setAngleVariant] = useState<AngleVariant>('iso4');
  const [orthoOutput, setOrthoOutput] = useState<OrthoOutputFormat>('atlas');
  const [spriteFrameCount, setSpriteFrameCount] = useState<SpriteFrameCount>(12);
  const [spriteTileSize, setSpriteTileSize] = useState<SpriteTileSize>(256);
  const [alsoSaveToDisk, setAlsoSaveToDisk] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [lastPreviewUrl, setLastPreviewUrl] = useState<string | null>(null);
  const [lastPreviewSubtitle, setLastPreviewSubtitle] = useState<string>('Прозрачный альфа-канал');

  const marginPct = Math.round(marginRatio * 100);
  const defaultMarginPct = Math.round(DEFAULT_EXPORT_OPTIONS.marginRatio * 100);

  const spriteLayout = useMemo(
    () => computeAtlasLayout(spriteFrameCount, spriteTileSize),
    [spriteFrameCount, spriteTileSize],
  );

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
  const isOrtho5 = mode === 'four_angles' && angleVariant === 'ortho5';
  const presetLabel = cameraPreset === 'isometric' ? '30°/30°' : '25°/50°';

  const pngFilename = `${slug}_${resolution}_d${detailLevel}.png`;
  const fourAnglesPngFilename = `${slug}_4views_${resolution}.png`;
  const fourAnglesJsonFilename = `${slug}_4views_${resolution}.json`;
  const orthoAtlasTile = Math.min(resolution, 1024);
  const orthoAtlasPngFilename = `${slug}_ortho_5views_${orthoAtlasTile}.png`;
  const orthoAtlasJsonFilename = `${slug}_ortho_5views_${orthoAtlasTile}.json`;
  const spritePngFilename = `${slug}_vfx_${spriteFrameCount}f.png`;
  const spriteJsonFilename = `${slug}_vfx_${spriteFrameCount}f.json`;
  const glbFilename = `${slug}_d${detailLevel}.glb`;

  const headerTitle =
    mode === 'png'
      ? 'Экспорт 1:1 PNG'
      : mode === 'four_angles'
        ? isOrtho5
          ? 'Экспорт прямых видов'
          : 'Экспорт 4 ракурсов'
        : mode === 'spritesheet'
          ? 'Экспорт спрайтшита'
          : 'Экспорт 3D .GLB';

  const headerFilename =
    mode === 'png'
      ? pngFilename
      : mode === 'four_angles'
        ? isOrtho5
          ? orthoOutput === 'atlas'
            ? `${orthoAtlasPngFilename} + .json`
            : `${slug}_{front,rear,left,right,top}.png`
          : `${fourAnglesPngFilename} + .json`
        : mode === 'spritesheet'
          ? `${spritePngFilename} + .json`
          : glbFilename;

  const baseExportOptions: ExportOptions = {
    resolution,
    includeGroundShadow,
    framing,
    marginRatio,
    enforceLockedAngle,
    cameraPreset,
  };

  const handleExportPng = async () => {
    if (!sceneController) {
      pushToast('error', '3D-вьюпорт ещё не готов к экспорту');
      return;
    }

    setExporting(true);
    setProgressText('Рендеринг...');
    try {
      const dataUrl = await sceneController.exportPng(baseExportOptions);
      setLastPreviewUrl(dataUrl);
      setLastPreviewSubtitle('Прозрачный альфа-канал');

      triggerDataUrlDownload(dataUrl, pngFilename);

      if (alsoSaveToDisk && bridgeConnected && !portableMode) {
        const res = await saveExportToServer(pngFilename, dataUrl);
        if (res.ok) {
          pushToast('success', `Сохранено в exports/${pngFilename}`);
        } else {
          pushToast('warning', `PNG скачан, но сохранение на сервер не удалось: ${res.error}`);
        }
      } else {
        pushToast('success', `Экспортирован ${pngFilename} (${resolution}×${resolution})`);
      }
    } catch (err) {
      pushToast(
        'error',
        `Ошибка экспорта PNG: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setExporting(false);
      setProgressText(null);
    }
  };

  const handleExportFourAngles = async () => {
    if (!sceneController?.exportFourAngles) {
      pushToast('error', '3D-вьюпорт ещё не готов к экспорту 4 ракурсов');
      return;
    }

    setExporting(true);
    setProgressText('Захват 1/4 (N)...');
    try {
      const result = await sceneController.exportFourAngles({
        ...baseExportOptions,
        imageName: fourAnglesPngFilename,
        onProgress: (step, total, label) => {
          setProgressText(`Захват ${step}/${total} (${label})...`);
        },
      });
      setLastPreviewUrl(result.atlasDataUrl);
      setLastPreviewSubtitle(`Атлас 2×2 (${resolution * 2}×${resolution * 2})`);

      triggerDataUrlDownload(result.atlasDataUrl, fourAnglesPngFilename);
      window.setTimeout(() => {
        const jsonBlob = new Blob([result.metadataJson], { type: 'application/json' });
        triggerBlobDownload(jsonBlob, fourAnglesJsonFilename);
      }, 120);

      if (alsoSaveToDisk && bridgeConnected && !portableMode) {
        const [pngRes, jsonRes] = await Promise.all([
          saveExportToServer(fourAnglesPngFilename, result.atlasDataUrl),
          saveExportToServer(fourAnglesJsonFilename, result.metadataJson),
        ]);
        if (pngRes.ok && jsonRes.ok) {
          pushToast(
            'success',
            `Сохранено в exports/: ${fourAnglesPngFilename} и ${fourAnglesJsonFilename}`,
          );
        } else {
          const errMsg = pngRes.error ?? jsonRes.error ?? 'неизвестная ошибка';
          pushToast('warning', `Атлас скачан, но запись на сервер не удалась: ${errMsg}`);
        }
      } else {
        pushToast(
          'success',
          `Экспортирован атлас ${fourAnglesPngFilename} (${resolution * 2}×${resolution * 2}) + JSON`,
        );
      }
    } catch (err) {
      pushToast(
        'error',
        `Ошибка экспорта 4 ракурсов: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setExporting(false);
      setProgressText(null);
    }
  };

  const handleExportOrthoViews = async () => {
    if (!sceneController?.exportOrthoViews) {
      pushToast('error', '3D-вьюпорт ещё не готов к экспорту прямых видов');
      return;
    }

    setExporting(true);
    setProgressText('Захват 1/5 (Спереди)...');
    try {
      const result = await sceneController.exportOrthoViews({
        resolution,
        imageName: orthoAtlasPngFilename,
        onProgress: (step, total, label) => {
          setProgressText(`Захват ${step}/${total} (${label})...`);
        },
      });
      setLastPreviewUrl(result.atlasDataUrl);
      setLastPreviewSubtitle(
        orthoOutput === 'atlas'
          ? `Орто-атлас 3×2 (${result.width}×${result.height})`
          : `5 прямых орто-видов (${resolution}×${resolution})`,
      );

      if (orthoOutput === 'atlas') {
        triggerDataUrlDownload(result.atlasDataUrl, orthoAtlasPngFilename);
        window.setTimeout(() => {
          const jsonBlob = new Blob([result.metadataJson], { type: 'application/json' });
          triggerBlobDownload(jsonBlob, orthoAtlasJsonFilename);
        }, 120);

        if (alsoSaveToDisk && bridgeConnected && !portableMode) {
          const [pngRes, jsonRes] = await Promise.all([
            saveExportToServer(orthoAtlasPngFilename, result.atlasDataUrl),
            saveExportToServer(orthoAtlasJsonFilename, result.metadataJson),
          ]);
          if (pngRes.ok && jsonRes.ok) {
            pushToast(
              'success',
              `Сохранено в exports/: ${orthoAtlasPngFilename} и ${orthoAtlasJsonFilename}`,
            );
          } else {
            const errMsg = pngRes.error ?? jsonRes.error ?? 'неизвестная ошибка';
            pushToast('warning', `Орто-атлас скачан, но запись на сервер не удалась: ${errMsg}`);
          }
        } else {
          pushToast(
            'success',
            `Экспортирован орто-атлас ${orthoAtlasPngFilename} (5 прямых видов) + JSON`,
          );
        }
      } else {
        result.views.forEach((item, idx) => {
          const fname = `${slug}_${item.view}_${resolution}.png`;
          window.setTimeout(() => {
            triggerDataUrlDownload(item.dataUrl, fname);
          }, idx * 140);
        });

        if (alsoSaveToDisk && bridgeConnected && !portableMode) {
          const results = await Promise.all(
            result.views.map((item) =>
              saveExportToServer(`${slug}_${item.view}_${resolution}.png`, item.dataUrl),
            ),
          );
          const failed = results.find((r) => !r.ok);
          if (!failed) {
            pushToast('success', `Сохранено 5 прямых видов в exports/${slug}_*_${resolution}.png`);
          } else {
            pushToast(
              'warning',
              `5 PNG скачаны, но часть не сохранилась на сервер: ${failed.error ?? 'ошибка'}`,
            );
          }
        } else {
          pushToast(
            'success',
            `Экспортировано 5 прямых орто-видов (${resolution}×${resolution})`,
          );
        }
      }
    } catch (err) {
      pushToast(
        'error',
        `Ошибка экспорта прямых видов: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setExporting(false);
      setProgressText(null);
    }
  };

  const handleExportSpritesheet = async () => {
    if (!sceneController?.exportVfxSpritesheet) {
      pushToast('error', '3D-вьюпорт ещё не готов к экспорту спрайтшита');
      return;
    }

    setExporting(true);
    setProgressText(`Кадр 1/${spriteFrameCount}...`);
    try {
      const result = await sceneController.exportVfxSpritesheet({
        ...baseExportOptions,
        frameCount: spriteFrameCount,
        tileSize: spriteTileSize,
        fps: 24,
        imageName: spritePngFilename,
        onProgress: (step, total) => {
          setProgressText(`Кадр ${step}/${total}...`);
        },
      });
      setLastPreviewUrl(result.atlasDataUrl);
      setLastPreviewSubtitle(
        `Сетка ${result.cols}×${result.rows} (${result.cols * spriteTileSize}×${result.rows * spriteTileSize})`,
      );

      triggerDataUrlDownload(result.atlasDataUrl, spritePngFilename);
      window.setTimeout(() => {
        const jsonBlob = new Blob([result.metadataJson], { type: 'application/json' });
        triggerBlobDownload(jsonBlob, spriteJsonFilename);
      }, 120);

      if (alsoSaveToDisk && bridgeConnected && !portableMode) {
        const [pngRes, jsonRes] = await Promise.all([
          saveExportToServer(spritePngFilename, result.atlasDataUrl),
          saveExportToServer(spriteJsonFilename, result.metadataJson),
        ]);
        if (pngRes.ok && jsonRes.ok) {
          pushToast(
            'success',
            `Сохранено в exports/: ${spritePngFilename} и ${spriteJsonFilename}`,
          );
        } else {
          const errMsg = pngRes.error ?? jsonRes.error ?? 'неизвестная ошибка';
          pushToast('warning', `Спрайтшит скачан, но запись на сервер не удалась: ${errMsg}`);
        }
      } else {
        pushToast(
          'success',
          `Экспортирован спрайтшит ${spritePngFilename} (${result.frameCount} кадров) + JSON`,
        );
      }
    } catch (err) {
      pushToast(
        'error',
        `Ошибка экспорта спрайтшита: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setExporting(false);
      setProgressText(null);
    }
  };

  const handleExportGlb = async () => {
    if (!sceneController?.exportGlb) {
      pushToast('error', '3D-вьюпорт ещё не готов к экспорту .GLB');
      return;
    }

    setExporting(true);
    setProgressText('Сборка .GLB...');
    try {
      const buffer = await sceneController.exportGlb();
      const blob = new Blob([buffer], { type: 'model/gltf-binary' });
      triggerBlobDownload(blob, glbFilename);

      if (alsoSaveToDisk && bridgeConnected && !portableMode) {
        const dataUrl = `data:model/gltf-binary;base64,${arrayBufferToBase64(buffer)}`;
        const res = await saveExportToServer(glbFilename, dataUrl);
        if (res.ok) {
          pushToast(
            'success',
            `Сохранено в exports/${glbFilename} (${formatByteSize(buffer.byteLength)})`,
          );
        } else {
          pushToast('warning', `.GLB скачан, но сохранение на сервер не удалось: ${res.error}`);
        }
      } else {
        pushToast(
          'success',
          `Экспортирован ${glbFilename} (${formatByteSize(buffer.byteLength)})`,
        );
      }
    } catch (err) {
      pushToast(
        'error',
        `Ошибка экспорта .GLB: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setExporting(false);
      setProgressText(null);
    }
  };

  const handlePrimaryAction = () => {
    if (mode === 'png') return handleExportPng();
    if (mode === 'four_angles') {
      return angleVariant === 'ortho5' ? handleExportOrthoViews() : handleExportFourAngles();
    }
    if (mode === 'spritesheet') return handleExportSpritesheet();
    return handleExportGlb();
  };

  const primaryButtonLabel = exporting
    ? (progressText ?? 'Рендеринг...')
    : mode === 'png'
      ? `Скачать PNG (${resolution}×${resolution})`
      : mode === 'four_angles'
        ? isOrtho5
          ? orthoOutput === 'atlas'
            ? `Скачать 5 орто-видов (${orthoAtlasTile * 3}×${orthoAtlasTile * 2})`
            : `Скачать 5 PNG (${resolution}×${resolution})`
          : `Скачать 4 ракурса (${resolution * 2}×${resolution * 2})`
        : mode === 'spritesheet'
          ? `Скачать спрайтшит (${spriteFrameCount} кадр.)`
          : `Скачать 3D .GLB`;

  return (
    <div
      ref={panelRef}
      className="studio-popover absolute top-full right-0 mt-1.5 z-50 w-[372px] rounded-xl bg-[#181b21] border border-white/[0.10] shadow-xl shadow-black/60 divide-y divide-white/[0.08] text-[#f3f5f8] select-none overflow-hidden"
    >
      {/* Header + 4-mode segmented selector */}
      <div className="px-4 py-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-[#f3f5f8]">{headerTitle}</h3>
            <p className="text-[13px] tabular-nums text-[#9aa3b2] truncate mt-0.5">
              {headerFilename}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="h-7 w-7 rounded-md flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 cursor-pointer shrink-0"
            aria-label="Закрыть окно экспорта"
          >
            <X className="w-4 h-4" strokeWidth={1.6} />
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Режим экспорта"
          className="grid grid-cols-4 gap-0.5 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]"
        >
          {EXPORT_MODES.map((item) => {
            const active = mode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={exporting}
                onClick={() => setMode(item.id)}
                className={`h-7 px-1 rounded-md text-[13px] font-medium whitespace-nowrap transition-colors duration-150 cursor-pointer disabled:opacity-50 ${
                  active
                    ? 'bg-[#272c36] text-[#f3f5f8]'
                    : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Mode-specific controls */}
      {mode === 'glb' ? (
        <div className="p-4 space-y-3">
          <div className="rounded-lg bg-[#111317] border border-white/[0.08] p-3 space-y-2">
            <div className="flex items-center gap-2 text-[14px] font-medium text-[#f3f5f8]">
              <Box className="w-4 h-4 text-[#4d88ff] shrink-0" strokeWidth={1.7} />
              <span>Бинарный 3D-файл glTF 2.0 (.glb)</span>
            </div>
            <ul className="space-y-1 text-[13px] text-[#9aa3b2] leading-snug list-disc pl-4">
              <li>Видимые меши здания с применёнными трансформациями групп и вращением</li>
              <li>Вершинные цвета (затенение и листва) и базовые PBR-свойства материалов</li>
              <li>Скрытые элементы, сетка, гизмо и плоскость тени исключаются</li>
            </ul>
            <div className="pt-1 flex items-center justify-between text-[13px] text-[#9aa3b2] border-t border-white/[0.06]">
              <span>Уровень детализации</span>
              <span className="tabular-nums font-medium text-[#f3f5f8]">{detailLevel}%</span>
            </div>
          </div>

          {!portableMode && bridgeConnected && (
            <label className="flex items-center justify-between gap-3 pt-0.5 cursor-pointer">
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
      ) : (
        <>
          {/* Resolution / Spritesheet Grid & Framing */}
          <div className="p-4 space-y-3">
            {mode === 'spritesheet' ? (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-[#9aa3b2]">Количество кадров (24 FPS)</span>
                    <span className="tabular-nums text-[#9aa3b2]">цикл 48 кадр.</span>
                  </div>
                  <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                    {SPRITE_FRAME_COUNTS.map((cnt) => {
                      const active = spriteFrameCount === cnt;
                      return (
                        <button
                          key={cnt}
                          type="button"
                          onClick={() => setSpriteFrameCount(cnt)}
                          className={`h-7 rounded-md text-[13px] tabular-nums font-medium transition-colors duration-150 cursor-pointer ${
                            active
                              ? 'bg-[#272c36] text-[#f3f5f8]'
                              : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                          }`}
                        >
                          {cnt}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-[#9aa3b2]">Размер кадра</span>
                    <span className="tabular-nums text-[#9aa3b2]">
                      Сетка {spriteLayout.cols}×{spriteLayout.rows} · {spriteLayout.width}×
                      {spriteLayout.height}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                    {SPRITE_TILE_SIZES.map((sz) => {
                      const active = spriteTileSize === sz;
                      return (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => setSpriteTileSize(sz)}
                          className={`h-7 rounded-md text-[13px] tabular-nums font-medium transition-colors duration-150 cursor-pointer ${
                            active
                              ? 'bg-[#272c36] text-[#f3f5f8]'
                              : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                          }`}
                        >
                          {sz}×{sz}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {!hasVfxElements && (
                  <div className="flex items-start gap-2 rounded-lg bg-[#111317] border border-white/[0.08] px-3 py-2 text-[13px] text-[#9aa3b2]">
                    <Info className="w-4 h-4 text-[#4d88ff] shrink-0 mt-0.5" strokeWidth={1.6} />
                    <span>
                      В сцене нет анимированных VFX. Все кадры будут статичными; добавьте воду,
                      свечение или частицы для цикла анимации.
                    </span>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-3">
                {mode === 'four_angles' && (
                  <div className="space-y-1.5">
                    <div className="text-[13px] text-[#9aa3b2]">Тип проекции</div>
                    <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                      <button
                        type="button"
                        onClick={() => setAngleVariant('iso4')}
                        className={`h-7 rounded-md text-[13px] font-medium transition-colors duration-150 cursor-pointer ${
                          angleVariant === 'iso4'
                            ? 'bg-[#272c36] text-[#f3f5f8]'
                            : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                        }`}
                      >
                        Изометрия (4)
                      </button>
                      <button
                        type="button"
                        onClick={() => setAngleVariant('ortho5')}
                        className={`h-7 rounded-md text-[13px] font-medium transition-colors duration-150 cursor-pointer ${
                          angleVariant === 'ortho5'
                            ? 'bg-[#272c36] text-[#f3f5f8]'
                            : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                        }`}
                      >
                        Прямые орто (5)
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-[#9aa3b2]">
                      {mode === 'four_angles' ? 'Размер одного ракурса' : 'Разрешение'}
                    </span>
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
                  {mode === 'four_angles' && !isOrtho5 && (
                    <div className="text-[13px] tabular-nums text-[#9aa3b2]">
                      Атлас 2×2 (N, E, S, W): {resolution * 2}×{resolution * 2} px + JSON-метаданные
                    </div>
                  )}
                </div>

                {isOrtho5 && (
                  <div className="space-y-1.5">
                    <div className="text-[13px] text-[#9aa3b2]">Формат вывода</div>
                    <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                      <button
                        type="button"
                        onClick={() => setOrthoOutput('atlas')}
                        className={`h-7 rounded-md text-[13px] font-medium transition-colors duration-150 cursor-pointer ${
                          orthoOutput === 'atlas'
                            ? 'bg-[#272c36] text-[#f3f5f8]'
                            : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                        }`}
                      >
                        Атлас 3×2 + JSON
                      </button>
                      <button
                        type="button"
                        onClick={() => setOrthoOutput('separate')}
                        className={`h-7 rounded-md text-[13px] font-medium transition-colors duration-150 cursor-pointer ${
                          orthoOutput === 'separate'
                            ? 'bg-[#272c36] text-[#f3f5f8]'
                            : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                        }`}
                      >
                        5 отдельных PNG
                      </button>
                    </div>
                    <div className="text-[13px] text-[#9aa3b2]">
                      Спереди, сзади, слева, справа и строго сверху · без наклона камеры
                    </div>
                  </div>
                )}
              </div>
            )}

            {!isOrtho5 && (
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
                          modified={isParamModified(
                            marginRatio,
                            DEFAULT_EXPORT_OPTIONS.marginRatio,
                            0.004,
                          )}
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
            )}
          </div>

          {/* Options */}
          {(!isOrtho5 || (!portableMode && bridgeConnected)) && (
            <div className="p-4 space-y-3">
              {!isOrtho5 && (
                <>
                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <div>
                      <div className="text-[14px] text-[#f3f5f8]">Тень на прозрачном фоне</div>
                      <div className="text-[13px] text-[#9aa3b2]">
                        Мягкая падающая тень в альфа-канале
                      </div>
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
                        onChange={(e) =>
                          updateExportOptions({ includeGroundShadow: e.target.checked })
                        }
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
                        onChange={(e) =>
                          updateExportOptions({ enforceLockedAngle: e.target.checked })
                        }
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
                </>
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
          )}

          {/* VFX Animation Frame Selector (shown in PNG 1:1 mode when scene has animated VFX) */}
          {mode === 'png' && hasVfxElements && (
            <div className="p-4">
              <VfxPlaybackControls compact />
            </div>
          )}
        </>
      )}

      {/* Primary Action & Last Preview */}
      <div className="p-4 space-y-2.5">
        <button
          type="button"
          disabled={exporting || !hasBlueprint}
          onClick={handlePrimaryAction}
          className="w-full h-9 rounded-lg flex items-center justify-center gap-2 text-[14px] font-medium bg-[#4d88ff] hover:bg-[#3c78f2] text-white transition-colors duration-150 disabled:opacity-40 cursor-pointer"
        >
          <Download className="w-4 h-4" strokeWidth={1.8} />
          <span>{primaryButtonLabel}</span>
        </button>

        {mode !== 'glb' && lastPreviewUrl && (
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
              <div className="text-[13px] text-[#9aa3b2]">{lastPreviewSubtitle}</div>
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
