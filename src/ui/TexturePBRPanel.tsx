import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  Trash2,
  RefreshCw,
  Lock,
  Sparkles,
  Dices,
  Loader2,
  ChevronDown,
  ChevronRight,
  Check,
} from 'lucide-react';
import {
  DEFAULT_CUSTOM_TEXTURE_CONFIG,
  applyCustomTextureParamPatch,
  type CustomTextureConfig,
  type CustomTextureParamPatch,
  type MaterialPbrBlendMode,
} from '../types/blueprint';
import { useStudioStore, type PBRPreviewMaps } from '../store/studioStore';
import { generatePBRBuffersFromRGBA } from '../engine/TexturePBRGenerator';
import { ParamResetButton, isParamModified } from './ParamResetButton';
import { EditableNumber } from './EditableNumber';

interface TexturePBRPanelProps {
  targetKey: string;
  altKeys?: string[];
  texture?: CustomTextureConfig;
  blendMode?: MaterialPbrBlendMode;
  tintStrength?: number;
  defaultBlendMode?: MaterialPbrBlendMode;
  defaultTintStrength?: number;
  colorLayerEnabled?: boolean;
  embedded?: boolean;
  /** Locks texture file upload/replace/delete (e.g. whole-scene mode) while keeping UV & Auto-PBR sliders active. */
  lockTextureFile?: boolean;
  texturedTargetCount?: number;
  onChangeTexture: (next: CustomTextureConfig | undefined) => void;
  onPatchTextureParams?: (patch: CustomTextureParamPatch) => void;
  onChangeBlendMode?: (mode: MaterialPbrBlendMode) => void;
  onResetBlendMode?: () => void;
  onChangeTintStrength?: (strength: number) => void;
  onResetTintStrength?: () => void;
  onUploadFile: (file: File) => Promise<{ filename: string; url: string }>;
  onBeginBatch?: () => void;
  onEndBatch?: () => void;
}

type TextureGeneratorPreset = 'medieval' | 'cliffside' | 'medieval_tavern' | 'all';

const TEXTURE_PRESET_OPTIONS: ReadonlyArray<{ id: TextureGeneratorPreset; label: string }> = [
  { id: 'medieval', label: 'Средневековый набор' },
  { id: 'cliffside', label: 'Скалы и утёсы' },
  { id: 'medieval_tavern', label: 'Деревянная таверна' },
  { id: 'all', label: 'Все наборы' },
];

interface GenerateTexturesResponse {
  ok: boolean;
  textures?: string[];
  error?: string;
}

interface AlbedoTextureChip {
  filename: string;
  stem: string;
  url: string;
  hasSiblingMaps: boolean;
}

function extractTextureBasename(entry: string): string {
  const withoutQuery = entry.split('?')[0] ?? entry;
  const cleaned = withoutQuery.trim().replace(/\\/g, '/');
  const slashIdx = cleaned.lastIndexOf('/');
  const rawName = slashIdx >= 0 ? cleaned.slice(slashIdx + 1) : cleaned;
  try {
    return decodeURIComponent(rawName);
  } catch {
    return rawName;
  }
}

function isImageTextureFile(filename: string): boolean {
  return /\.(?:png|jpe?g|webp)$/i.test(filename);
}

function isSiblingPbrMap(filename: string): boolean {
  return /(?:_normal|_orm|_roughness|_ao|_height)\.(?:png|jpe?g|webp)$/i.test(filename);
}

function buildBuildingTextureUrl(slug: string, filename: string): string {
  return `/api/buildings/${encodeURIComponent(slug)}/textures/${encodeURIComponent(filename)}`;
}

function normalizeUrlWithoutQuery(url: string | undefined): string {
  if (!url) return '';
  const qIdx = url.indexOf('?');
  return (qIdx >= 0 ? url.slice(0, qIdx) : url).trim();
}

function synthesizeThumbnailPreviews(
  img: HTMLImageElement,
  cfg: CustomTextureConfig,
): PBRPreviewMaps | null {
  if (typeof document === 'undefined') return null;
  const size = 96;
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = size;
  srcCanvas.height = size;
  const sctx = srcCanvas.getContext('2d');
  if (!sctx) return null;

  try {
    sctx.drawImage(img, 0, 0, size, size);
    const { data } = sctx.getImageData(0, 0, size, size);
    const buffers = generatePBRBuffersFromRGBA(
      { width: size, height: size, data },
      {
        normalStrength: cfg.normalStrength,
        normalInvertY: cfg.normalInvertY,
        roughnessLevel: cfg.roughnessLevel,
        roughnessContrast: cfg.roughnessContrast,
        aoStrength: cfg.aoStrength,
        maxResolution: size,
      },
    );

    const outCanvas = document.createElement('canvas');
    outCanvas.width = buffers.width;
    outCanvas.height = buffers.height;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) return null;

    const toDataUrl = (buf: Uint8ClampedArray): string => {
      const imgData = outCtx.createImageData(buffers.width, buffers.height);
      imgData.data.set(buf);
      outCtx.putImageData(imgData, 0, 0);
      return outCanvas.toDataURL('image/png');
    };

    return {
      normal: toDataUrl(buffers.normal),
      roughness: toDataUrl(buffers.roughness),
      ao: toDataUrl(buffers.ao),
      height: toDataUrl(buffers.heightMap),
    };
  } catch {
    return null;
  }
}

interface CompactSliderProps {
  label: string;
  value: number;
  defaultValue: number;
  defaultLabel?: string;
  paramId?: string;
  eps?: number;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  displayScale?: number;
  suffix?: string;
  onChange: (v: number) => void;
  onReset: () => void;
  onBeginBatch?: () => void;
  onEndBatch?: () => void;
}

const CompactSlider: React.FC<CompactSliderProps> = React.memo(({
  label,
  value,
  defaultValue,
  defaultLabel,
  paramId,
  eps = 1e-3,
  min,
  max,
  step,
  decimals,
  displayScale = 1,
  suffix = '',
  onChange,
  onReset,
  onBeginBatch,
  onEndBatch,
}) => {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  const modified = isParamModified(value, defaultValue, eps);
  const resolvedDecimals = decimals ?? (step < 0.05 ? 3 : step < 1 ? 2 : 0);
  const formattedDefault =
    defaultLabel ?? `${(defaultValue * displayScale).toFixed(resolvedDecimals)}${suffix}`;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-1 text-[13px]">
        <span className="text-[#9aa3b2] truncate">{label}</span>
        <div className="flex items-center gap-0.5 shrink-0">
          <EditableNumber
            value={value}
            min={min}
            max={max}
            step={step}
            decimals={resolvedDecimals}
            displayScale={displayScale}
            suffix={suffix}
            onChange={onChange}
            ariaLabel={label}
          />
          <ParamResetButton
            modified={modified}
            onReset={onReset}
            label={label}
            defaultLabel={formattedDefault}
            paramId={paramId}
          />
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties}
        onPointerDown={onBeginBatch}
        onPointerUp={onEndBatch}
        onBlur={onEndBatch}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="studio-slider w-full"
      />
    </div>
  );
});

export const TexturePBRPanel: React.FC<TexturePBRPanelProps> = React.memo(({
  targetKey,
  altKeys = [],
  texture,
  blendMode = 'multiply',
  tintStrength = 0.35,
  defaultBlendMode = 'multiply',
  defaultTintStrength = 0.35,
  colorLayerEnabled = true,
  embedded = false,
  lockTextureFile = false,
  texturedTargetCount,
  onChangeTexture,
  onPatchTextureParams,
  onChangeBlendMode,
  onResetBlendMode,
  onChangeTintStrength,
  onResetTintStrength,
  onUploadFile,
  onBeginBatch,
  onEndBatch,
}) => {
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [localPreviews, setLocalPreviews] = useState<PBRPreviewMaps | null>(null);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [genPreset, setGenPreset] = useState<TextureGeneratorPreset>('medieval');
  const [genSeed, setGenSeed] = useState<number>(42);
  const [paletteFromAnalysis, setPaletteFromAnalysis] = useState<boolean>(true);
  const [generating, setGenerating] = useState<boolean>(false);
  const [generatedFiles, setGeneratedFiles] = useState<string[]>([]);
  const [thumbRevision, setThumbRevision] = useState<number>(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadedImageRef = useRef<{ url: string; img: HTMLImageElement } | null>(null);

  const activeSlug = useStudioStore((s) => s.activeSlug);
  const bridgeConnected = useStudioStore((s) => s.bridgeStatus.connected);
  const portableMode = useStudioStore((s) => s.portableMode);
  const buildingTextures = useStudioStore((s) => s.textures);
  const sceneController = useStudioStore((s) => s.sceneController);
  const pushToast = useStudioStore((s) => s.pushToast);

  const storePreviews = useStudioStore((s) => s.pbrPreviews);
  const storePreviewUrls = useStudioStore(
    (s) => (s as { pbrPreviewTextureUrls?: Record<string, string> }).pbrPreviewTextureUrls,
  );

  const canGenerateTextures = bridgeConnected && !portableMode && Boolean(activeSlug);

  useEffect(() => {
    setGeneratedFiles([]);
    setThumbRevision(0);
  }, [activeSlug]);

  const albedoChips = useMemo<AlbedoTextureChip[]>(() => {
    if (!activeSlug) return [];
    const seen = new Set<string>();
    const combined: string[] = [];
    for (const raw of [...generatedFiles, ...buildingTextures]) {
      const base = extractTextureBasename(raw);
      if (!base) continue;
      const lower = base.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      combined.push(base);
    }

    const chips: AlbedoTextureChip[] = [];
    for (const filename of combined) {
      if (!isImageTextureFile(filename) || isSiblingPbrMap(filename)) continue;
      const stem = filename.replace(/\.(?:png|jpe?g|webp)$/i, '');
      const hasNormal = seen.has(`${stem}_normal.png`.toLowerCase());
      const hasOrm = seen.has(`${stem}_orm.png`.toLowerCase());
      chips.push({
        filename,
        stem,
        url: buildBuildingTextureUrl(activeSlug, filename),
        hasSiblingMaps: hasNormal && hasOrm,
      });
    }
    return chips;
  }, [activeSlug, generatedFiles, buildingTextures]);

  const matchedStorePreviews: PBRPreviewMaps | undefined = (() => {
    if (!texture?.url) return undefined;
    const keys = [targetKey, ...altKeys, texture.url].filter(Boolean) as string[];
    for (const k of keys) {
      const entry = storePreviews[k];
      if (!entry) continue;
      if (k !== texture.url && storePreviewUrls && storePreviewUrls[k] !== texture.url) {
        continue;
      }
      return entry;
    }
    return undefined;
  })();

  const hasStorePreviews = Boolean(
    matchedStorePreviews &&
      (matchedStorePreviews.normal ||
        matchedStorePreviews.roughness ||
        matchedStorePreviews.ao ||
        matchedStorePreviews.height),
  );

  // R4 Lazy Preview Hook: request engine-side thumbnails only when TexturePBRPanel is displaying an active texture
  useEffect(() => {
    if (!texture?.url || lockTextureFile || hasStorePreviews) return;
    (
      useStudioStore.getState() as {
        requestPBRPreviews?: (k: string, u: string) => void;
      }
    ).requestPBRPreviews?.(targetKey, texture.url);
  }, [targetKey, texture?.url, lockTextureFile, hasStorePreviews]);

  useEffect(() => {
    // Skip CPU fallback thumbnail synthesis whenever SceneManager has already pushed engine previews
    if (hasStorePreviews) return;

    if (!texture?.url) {
      setLocalPreviews(null);
      loadedImageRef.current = null;
      return;
    }

    let cancelled = false;
    const runGen = (img: HTMLImageElement) => {
      if (cancelled) return;
      const maps = synthesizeThumbnailPreviews(img, texture);
      if (maps && !cancelled) setLocalPreviews(maps);
    };

    if (loadedImageRef.current && loadedImageRef.current.url === texture.url) {
      const timer = window.setTimeout(() => runGen(loadedImageRef.current!.img), 120);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      loadedImageRef.current = { url: texture.url, img };
      runGen(img);
    };
    img.src = texture.url;

    return () => {
      cancelled = true;
    };
  }, [
    hasStorePreviews,
    texture?.url,
    texture?.normalStrength,
    texture?.normalInvertY,
    texture?.roughnessLevel,
    texture?.roughnessContrast,
    texture?.aoStrength,
  ]);

  const activePreviews = matchedStorePreviews ?? localPreviews;

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.(png|jpe?g|webp)$/i.test(file.name) && !file.type.startsWith('image/')) {
      useStudioStore.getState().pushToast('warning', 'Поддерживаются изображения PNG, JPEG и WEBP');
      return;
    }
    setUploading(true);
    try {
      const { url } = await onUploadFile(file);
      onChangeTexture({
        ...DEFAULT_CUSTOM_TEXTURE_CONFIG,
        ...(texture ?? {}),
        url,
      });
    } finally {
      setUploading(false);
    }
  };

  const handleGenerateTextures = async () => {
    if (!activeSlug || !canGenerateTextures || generating) return;
    setGenerating(true);
    try {
      const normalizedSeed = Number.isFinite(genSeed) ? Math.max(0, Math.round(genSeed)) : 42;
      const res = await fetch(
        `/api/buildings/${encodeURIComponent(activeSlug)}/generate-textures`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            preset: genPreset,
            size: 512,
            seed: normalizedSeed,
            paletteFromAnalysis,
          }),
        },
      );

      let data: GenerateTexturesResponse | null = null;
      try {
        data = (await res.json()) as GenerateTexturesResponse;
      } catch {
        data = null;
      }

      if (!res.ok || !data?.ok) {
        pushToast(
          'error',
          data?.error || `Ошибка генерации PBR-текстур (HTTP ${res.status})`,
        );
        return;
      }

      const rawList = Array.isArray(data.textures) ? data.textures : [];
      const basenames = rawList
        .map((entry) => extractTextureBasename(String(entry)))
        .filter((name) => Boolean(name));

      const mergedSet = new Set<string>(useStudioStore.getState().textures);
      for (const name of basenames) mergedSet.add(name);
      const mergedTextures = Array.from(mergedSet);

      sceneController?.setAvailableTextures?.(activeSlug, mergedTextures);
      sceneController?.invalidateAssetCaches?.(
        `/api/buildings/${encodeURIComponent(activeSlug)}/textures/`,
      );
      useStudioStore.setState({ textures: mergedTextures });

      setGeneratedFiles(basenames);
      setThumbRevision(Date.now());

      const albedoCount = basenames.filter(
        (name) => isImageTextureFile(name) && !isSiblingPbrMap(name),
      ).length;
      pushToast(
        'success',
        albedoCount > 0
          ? `Сгенерировано PBR-наборов: ${albedoCount} (512px)`
          : 'PBR-текстуры успешно сгенерированы (512px)',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Сетевая ошибка';
      pushToast('error', `Не удалось сгенерировать текстуры: ${msg}`);
    } finally {
      setGenerating(false);
    }
  };

  const handleApplyAlbedoChip = (chip: AlbedoTextureChip) => {
    onChangeTexture({
      ...DEFAULT_CUSTOM_TEXTURE_CONFIG,
      ...(texture ?? {}),
      url: chip.url,
    });
    pushToast(
      'success',
      chip.hasSiblingMaps
        ? `Назначена PBR-текстура «${chip.stem}» (Albedo + Normal + ORM)`
        : `Назначена текстура «${chip.stem}»`,
    );
  };

  const activeTexturePath = normalizeUrlWithoutQuery(texture?.url);

  const patchTextureParam = (patch: CustomTextureParamPatch) => {
    if (!texture) return;
    if (onPatchTextureParams) {
      onPatchTextureParams(patch);
      return;
    }
    onChangeTexture(applyCustomTextureParamPatch(texture, patch));
  };

  const inner = (
    <div className={embedded ? 'space-y-3' : 'p-4 space-y-3'}>
      {lockTextureFile ? (
        <div className="py-2 flex items-start gap-2 border-b border-white/[0.08]">
          <Lock className="w-4 h-4 text-[#9aa3b2] shrink-0 mt-0.5" strokeWidth={1.5} />
          <div className="text-[13px] leading-relaxed text-[#9aa3b2]">
            {texture ? (
              <>
                <span className="text-[#f3f5f8] font-medium">
                  Текстуры закреплены за своими материалами
                  {texturedTargetCount !== undefined && texturedTargetCount > 0
                    ? ` (${texturedTargetCount})`
                    : ''}
                  .
                </span>{' '}
                Ползунки ниже меняют развёртку и рельеф для всех материалов с текстурой без замены файлов.
              </>
            ) : (
              <span>
                В сцене нет назначенных текстур. Выберите конкретный материал в палитре или элемент во вьюпорте, чтобы загрузить файл.
              </span>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between">
            <span className={embedded ? 'text-[13px] font-medium text-[#9aa3b2]' : 'text-[14px] font-medium text-[#f3f5f8]'}>
              {embedded ? 'Файл текстуры' : 'Текстура и рельеф'}
            </span>
            {texture && (
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-7 w-7 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 cursor-pointer"
                  title="Заменить текстуру"
                  aria-label="Заменить текстуру"
                >
                  <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.6} />
                </button>
                <button
                  type="button"
                  onClick={() => onChangeTexture(undefined)}
                  className="h-7 w-7 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#e05d5d] hover:bg-[#1f232b] transition-colors duration-150 cursor-pointer"
                  title="Удалить текстуру"
                  aria-label="Удалить текстуру"
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                </button>
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              void handleFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          {/* Drag & Drop Upload Zone */}
          <div
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void handleFile(e.dataTransfer.files?.[0]);
            }}
            className={`rounded-lg border border-dashed px-3 py-3 text-center cursor-pointer transition-colors duration-150 ${
              dragging
                ? 'bg-[#272c36] border-[#4d88ff] text-[#f3f5f8]'
                : 'bg-[#111317] border-white/[0.12] hover:border-white/[0.24] text-[#9aa3b2]'
            }`}
          >
            <div className="flex flex-col items-center gap-1">
              <Upload className="w-4 h-4 text-[#9aa3b2]" strokeWidth={1.6} />
              <div className="text-[13px] font-medium text-[#f3f5f8]">
                {uploading
                  ? 'Генерация карт рельефа...'
                  : texture
                    ? 'Заменить текстуру'
                    : 'Загрузить PNG / JPEG'}
              </div>
              <div className="text-[13px] text-[#9aa3b2]">
                Автоматические карты нормалей, шероховатости и теней
              </div>
            </div>
          </div>

          {/* Built-in Height-First PBR Texture Generator */}
          {canGenerateTextures && (
            <div className="rounded-lg bg-[#111317] border border-white/[0.08] overflow-hidden">
              <button
                type="button"
                onClick={() => setGeneratorOpen((v) => !v)}
                aria-expanded={generatorOpen}
                className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-[#181b21] transition-colors duration-150 cursor-pointer"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <Sparkles className="w-3.5 h-3.5 text-[#4d88ff] shrink-0" strokeWidth={1.7} />
                  <span className="text-[13px] font-medium text-[#f3f5f8] truncate">
                    Генератор PBR-текстур (Height-First)
                  </span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  {albedoChips.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-[#1f232b] text-[13px] text-[#9aa3b2] leading-none">
                      {albedoChips.length}
                    </span>
                  )}
                  {generatorOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.6} />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.6} />
                  )}
                </span>
              </button>

              {generatorOpen && (
                <div className="px-3 pb-3 pt-2 border-t border-white/[0.08] space-y-2.5 bg-[#181b21]/50">
                  <div className="space-y-1">
                    <label
                      htmlFor={`pbr-preset-${targetKey}`}
                      className="block text-[13px] text-[#9aa3b2]"
                    >
                      Набор материалов
                    </label>
                    <select
                      id={`pbr-preset-${targetKey}`}
                      value={genPreset}
                      onChange={(e) => setGenPreset(e.target.value as TextureGeneratorPreset)}
                      disabled={generating}
                      className="w-full h-8 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] focus:outline-none focus:border-[#4d88ff] disabled:opacity-50"
                    >
                      {TEXTURE_PRESET_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id} className="bg-[#181b21] text-[#f3f5f8]">
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <label
                      htmlFor={`pbr-seed-${targetKey}`}
                      className="text-[13px] text-[#9aa3b2] shrink-0"
                    >
                      Сид
                    </label>
                    <input
                      id={`pbr-seed-${targetKey}`}
                      type="number"
                      min={0}
                      max={999999}
                      step={1}
                      value={genSeed}
                      disabled={generating}
                      onChange={(e) => {
                        const parsed = parseInt(e.target.value, 10);
                        setGenSeed(Number.isFinite(parsed) ? Math.max(0, parsed) : 0);
                      }}
                      className="flex-1 min-w-0 h-8 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] focus:outline-none focus:border-[#4d88ff] disabled:opacity-50"
                    />
                    <button
                      type="button"
                      disabled={generating}
                      onClick={() => setGenSeed(Math.floor(Math.random() * 9999) + 1)}
                      title="Случайный сид"
                      aria-label="Случайный сид"
                      className="h-8 w-8 rounded-md flex items-center justify-center bg-[#111317] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      <Dices className="w-3.5 h-3.5" strokeWidth={1.6} />
                    </button>
                  </div>

                  <label className="flex items-center gap-2 text-[13px] text-[#9aa3b2] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={paletteFromAnalysis}
                      disabled={generating}
                      onChange={(e) => setPaletteFromAnalysis(e.target.checked)}
                      className="studio-check"
                    />
                    <span className="leading-snug">Из палитры референса (analysis.json)</span>
                  </label>

                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => void handleGenerateTextures()}
                    className="w-full h-8 px-3 rounded-md bg-[#272c36] hover:bg-[#323846] border border-white/[0.10] text-[13px] font-medium text-[#f3f5f8] flex items-center justify-center gap-1.5 transition-colors duration-150 disabled:opacity-50 cursor-pointer"
                  >
                    {generating ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#4d88ff]" strokeWidth={1.8} />
                        <span>Генерация 512px PBR...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5 text-[#4d88ff]" strokeWidth={1.7} />
                        <span>Сгенерировать 512px PBR</span>
                      </>
                    )}
                  </button>

                  {albedoChips.length > 0 && (
                    <div className="pt-2 border-t border-white/[0.08] space-y-1.5">
                      <div className="text-[13px] text-[#9aa3b2]">
                        Доступные текстуры (клик для назначения):
                      </div>
                      <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pr-0.5">
                        {albedoChips.map((chip) => {
                          const isSelected = activeTexturePath === chip.url;
                          const previewSrc = thumbRevision
                            ? `${chip.url}?v=${thumbRevision}`
                            : chip.url;
                          return (
                            <button
                              key={chip.filename}
                              type="button"
                              onClick={() => handleApplyAlbedoChip(chip)}
                              title={
                                chip.hasSiblingMaps
                                  ? `${chip.filename} (Albedo + Normal + ORM)`
                                  : chip.filename
                              }
                              className={`inline-flex items-center gap-1.5 pl-1 pr-2 py-1 rounded-md border text-[13px] transition-colors duration-150 cursor-pointer max-w-full ${
                                isSelected
                                  ? 'bg-[#272c36] border-[#4d88ff] text-[#f3f5f8]'
                                  : 'bg-[#111317] border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] hover:border-white/[0.20]'
                              }`}
                            >
                              <img
                                src={previewSrc}
                                alt={chip.stem}
                                loading="lazy"
                                className="w-5 h-5 rounded-sm object-cover shrink-0 bg-[#1f232b]"
                              />
                              <span className="truncate max-w-[130px]">{chip.stem}</span>
                              {isSelected && (
                                <Check className="w-3.5 h-3.5 text-[#4d88ff] shrink-0" strokeWidth={2} />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {texture && (
        <div className="space-y-4 pt-1">
          {/* 5-Tile PBR Map Strip (hidden when texture files are locked across multiple materials) */}
          {!lockTextureFile && (
            <div className="grid grid-cols-5 gap-1.5">
              {[
                { label: 'Цвет', src: texture.url },
                { label: 'Нормали', src: activePreviews?.normal },
                { label: 'Шерох.', src: activePreviews?.roughness },
                { label: 'Тени', src: activePreviews?.ao },
                { label: 'Высота', src: activePreviews?.height },
              ].map((item) => (
                <div key={item.label} className="space-y-1 text-center">
                  <div className="aspect-square rounded-md overflow-hidden bg-[#111317] border border-white/[0.08]">
                    {item.src ? (
                      <img
                        src={item.src}
                        alt={item.label}
                        className="w-full h-full object-cover block"
                      />
                    ) : (
                      <div className="w-full h-full bg-[#1f232b]" />
                    )}
                  </div>
                  <div className="text-[13px] text-[#9aa3b2] truncate">{item.label}</div>
                </div>
              ))}
            </div>
          )}

          {/* UV Mapping */}
          <div className={`space-y-2.5 ${lockTextureFile ? '' : 'pt-3 border-t border-white/[0.08]'}`}>
            <div className="text-[13px] font-medium text-[#f3f5f8]">Развёртка текстуры (UV)</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
              <CompactSlider
                label="Повтор X"
                value={texture.repeat[0]}
                defaultValue={DEFAULT_CUSTOM_TEXTURE_CONFIG.repeat[0]}
                defaultLabel={DEFAULT_CUSTOM_TEXTURE_CONFIG.repeat[0].toFixed(1)}
                paramId="texture.repeatX"
                min={0.1}
                max={8}
                step={0.1}
                decimals={1}
                onBeginBatch={onBeginBatch}
                onEndBatch={onEndBatch}
                onChange={(v) => patchTextureParam({ repeatX: v })}
                onReset={() =>
                  patchTextureParam({ repeatX: DEFAULT_CUSTOM_TEXTURE_CONFIG.repeat[0] })
                }
              />
              <CompactSlider
                label="Повтор Y"
                value={texture.repeat[1]}
                defaultValue={DEFAULT_CUSTOM_TEXTURE_CONFIG.repeat[1]}
                defaultLabel={DEFAULT_CUSTOM_TEXTURE_CONFIG.repeat[1].toFixed(1)}
                paramId="texture.repeatY"
                min={0.1}
                max={8}
                step={0.1}
                decimals={1}
                onBeginBatch={onBeginBatch}
                onEndBatch={onEndBatch}
                onChange={(v) => patchTextureParam({ repeatY: v })}
                onReset={() =>
                  patchTextureParam({ repeatY: DEFAULT_CUSTOM_TEXTURE_CONFIG.repeat[1] })
                }
              />
              <CompactSlider
                label="Смещение X"
                value={texture.offset[0]}
                defaultValue={DEFAULT_CUSTOM_TEXTURE_CONFIG.offset[0]}
                paramId="texture.offsetX"
                min={-1}
                max={1}
                step={0.02}
                onBeginBatch={onBeginBatch}
                onEndBatch={onEndBatch}
                onChange={(v) => patchTextureParam({ offsetX: v })}
                onReset={() =>
                  patchTextureParam({ offsetX: DEFAULT_CUSTOM_TEXTURE_CONFIG.offset[0] })
                }
              />
              <CompactSlider
                label="Смещение Y"
                value={texture.offset[1]}
                defaultValue={DEFAULT_CUSTOM_TEXTURE_CONFIG.offset[1]}
                paramId="texture.offsetY"
                min={-1}
                max={1}
                step={0.02}
                onBeginBatch={onBeginBatch}
                onEndBatch={onEndBatch}
                onChange={(v) => patchTextureParam({ offsetY: v })}
                onReset={() =>
                  patchTextureParam({ offsetY: DEFAULT_CUSTOM_TEXTURE_CONFIG.offset[1] })
                }
              />
            </div>
            <CompactSlider
              label="Поворот UV"
              value={Math.round((texture.rotation * 180) / Math.PI)}
              defaultValue={0}
              defaultLabel="0°"
              paramId="texture.rotation"
              eps={0.5}
              min={0}
              max={360}
              step={5}
              decimals={0}
              suffix="°"
              onBeginBatch={onBeginBatch}
              onEndBatch={onEndBatch}
              onChange={(deg) => patchTextureParam({ rotation: (deg * Math.PI) / 180 })}
              onReset={() => patchTextureParam({ rotation: DEFAULT_CUSTOM_TEXTURE_CONFIG.rotation })}
            />
          </div>

          {/* Texture Surface Controls (bumpScale removed per R2) */}
          <div className="space-y-2.5 pt-3 border-t border-white/[0.08]">
            <div className="text-[13px] font-medium text-[#f3f5f8]">Рельеф и шероховатость</div>

            <div className="flex items-end gap-2">
              <div className="flex-1 min-w-0">
                <CompactSlider
                  label="Глубина рельефа"
                  value={texture.normalStrength}
                  defaultValue={DEFAULT_CUSTOM_TEXTURE_CONFIG.normalStrength}
                  defaultLabel={DEFAULT_CUSTOM_TEXTURE_CONFIG.normalStrength.toFixed(1)}
                  paramId="texture.normalStrength"
                  min={0}
                  max={6}
                  step={0.1}
                  decimals={1}
                  onBeginBatch={onBeginBatch}
                  onEndBatch={onEndBatch}
                  onChange={(v) => patchTextureParam({ normalStrength: v })}
                  onReset={() =>
                    patchTextureParam({
                      normalStrength: DEFAULT_CUSTOM_TEXTURE_CONFIG.normalStrength,
                    })
                  }
                />
              </div>
              <label className="flex items-center gap-1.5 h-7 text-[13px] text-[#9aa3b2] cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={texture.normalInvertY}
                  onChange={(e) => patchTextureParam({ normalInvertY: e.target.checked })}
                  className="studio-check"
                />
                <span>Инв. Y</span>
                <ParamResetButton
                  modified={isParamModified(
                    texture.normalInvertY,
                    DEFAULT_CUSTOM_TEXTURE_CONFIG.normalInvertY,
                  )}
                  onReset={() =>
                    patchTextureParam({
                      normalInvertY: DEFAULT_CUSTOM_TEXTURE_CONFIG.normalInvertY,
                    })
                  }
                  label="Инверсия Y"
                  defaultLabel="Выкл"
                  paramId="texture.normalInvertY"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
              <CompactSlider
                label="Шероховатость"
                value={texture.roughnessLevel}
                defaultValue={DEFAULT_CUSTOM_TEXTURE_CONFIG.roughnessLevel}
                paramId="texture.roughnessLevel"
                min={0}
                max={1}
                step={0.02}
                onBeginBatch={onBeginBatch}
                onEndBatch={onEndBatch}
                onChange={(v) => patchTextureParam({ roughnessLevel: v })}
                onReset={() =>
                  patchTextureParam({
                    roughnessLevel: DEFAULT_CUSTOM_TEXTURE_CONFIG.roughnessLevel,
                  })
                }
              />
              <CompactSlider
                label="Контраст шерох."
                value={texture.roughnessContrast}
                defaultValue={DEFAULT_CUSTOM_TEXTURE_CONFIG.roughnessContrast}
                paramId="texture.roughnessContrast"
                min={0}
                max={3}
                step={0.05}
                onBeginBatch={onBeginBatch}
                onEndBatch={onEndBatch}
                onChange={(v) => patchTextureParam({ roughnessContrast: v })}
                onReset={() =>
                  patchTextureParam({
                    roughnessContrast: DEFAULT_CUSTOM_TEXTURE_CONFIG.roughnessContrast,
                  })
                }
              />
            </div>

            <CompactSlider
              label="Тени в трещинах (AO)"
              value={texture.aoStrength}
              defaultValue={DEFAULT_CUSTOM_TEXTURE_CONFIG.aoStrength}
              paramId="texture.aoStrength"
              min={0}
              max={3}
              step={0.05}
              onBeginBatch={onBeginBatch}
              onEndBatch={onEndBatch}
              onChange={(v) => patchTextureParam({ aoStrength: v })}
              onReset={() =>
                patchTextureParam({ aoStrength: DEFAULT_CUSTOM_TEXTURE_CONFIG.aoStrength })
              }
            />

            {onChangeBlendMode && (
              <div className="pt-2 border-t border-white/[0.08] space-y-2.5">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-[#9aa3b2]">Режим наложения</span>
                    <ParamResetButton
                      modified={blendMode !== defaultBlendMode}
                      onReset={() =>
                        onResetBlendMode ? onResetBlendMode() : onChangeBlendMode(defaultBlendMode)
                      }
                      label="Режим наложения"
                      defaultLabel={defaultBlendMode === 'replace' ? 'Замена' : 'Умножение'}
                      paramId="pbrLayer.blendMode"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                    {([
                      { id: 'replace' as const, label: 'Замена' },
                      { id: 'multiply' as const, label: 'Умножение' },
                    ]).map((opt) => {
                      const active = blendMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onChangeBlendMode(opt.id)}
                          className={`h-7 rounded-md text-[13px] font-medium transition-colors duration-150 cursor-pointer ${
                            active
                              ? 'bg-[#272c36] text-[#f3f5f8]'
                              : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {blendMode === 'multiply' && onChangeTintStrength && (
                  <div className="space-y-1">
                    <CompactSlider
                      label="Сила тонировки"
                      value={tintStrength}
                      defaultValue={defaultTintStrength}
                      defaultLabel={`${Math.round(defaultTintStrength * 100)}%`}
                      paramId="pbrLayer.tintStrength"
                      min={0}
                      max={1}
                      step={0.05}
                      decimals={0}
                      displayScale={100}
                      suffix="%"
                      onBeginBatch={onBeginBatch}
                      onEndBatch={onEndBatch}
                      onChange={onChangeTintStrength}
                      onReset={() =>
                        onResetTintStrength
                          ? onResetTintStrength()
                          : onChangeTintStrength(defaultTintStrength)
                      }
                    />
                    {!colorLayerEnabled && (
                      <div className="text-[13px] text-[#9aa3b2]">
                        Раздел «Цвет и тон» выключен, текстура показана без тонировки.
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );

  return embedded ? inner : <section>{inner}</section>;
});
