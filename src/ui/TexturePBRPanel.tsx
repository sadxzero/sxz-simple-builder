import React, { useEffect, useRef, useState } from 'react';
import { Upload, Trash2, RefreshCw, Lock } from 'lucide-react';
import {
  DEFAULT_CUSTOM_TEXTURE_CONFIG,
  applyCustomTextureParamPatch,
  type CustomTextureConfig,
  type CustomTextureParamPatch,
  type MaterialPbrBlendMode,
} from '../types/blueprint';
import { useStudioStore, type PBRPreviewMaps } from '../store/studioStore';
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
    const count = size * size;
    const lum = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const o = i * 4;
      lum[i] = (0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2]) / 255;
    }

    const tmp = new Float32Array(count);
    const blurred = new Float32Array(count);
    const rad = 3;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let sum = 0;
        for (let dx = -rad; dx <= rad; dx++) {
          const sx = (x + dx + size) % size;
          sum += lum[y * size + sx];
        }
        tmp[y * size + x] = sum / (rad * 2 + 1);
      }
    }
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let sum = 0;
        for (let dy = -rad; dy <= rad; dy++) {
          const sy = (y + dy + size) % size;
          sum += tmp[sy * size + x];
        }
        blurred[y * size + x] = sum / (rad * 2 + 1);
      }
    }

    const normalBuf = new Uint8ClampedArray(count * 4);
    const roughBuf = new Uint8ClampedArray(count * 4);
    const aoBuf = new Uint8ClampedArray(count * 4);
    const heightBuf = new Uint8ClampedArray(count * 4);

    const ySign = cfg.normalInvertY ? -1 : 1;

    for (let y = 0; y < size; y++) {
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;
        const idx = y * size + x;
        const o = idx * 4;

        const tl = lum[ym * size + xm];
        const tc = lum[ym * size + x];
        const tr = lum[ym * size + xp];
        const ml = lum[y * size + xm];
        const mr = lum[y * size + xp];
        const bl = lum[yp * size + xm];
        const bc = lum[yp * size + x];
        const br = lum[yp * size + xp];

        const gx = (3 * tr + 10 * mr + 3 * br - (3 * tl + 10 * ml + 3 * bl)) / 16;
        const gy = (3 * bl + 10 * bc + 3 * br - (3 * tl + 10 * tc + 3 * tr)) / 16;

        let nx = -gx * cfg.normalStrength;
        let ny = -gy * cfg.normalStrength * ySign;
        let nz = 1;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len;
        ny /= len;
        nz /= len;

        normalBuf[o] = Math.round((nx * 0.5 + 0.5) * 255);
        normalBuf[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        normalBuf[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        normalBuf[o + 3] = 255;

        const l = lum[idx];
        const rough = Math.max(
          0.12,
          Math.min(1, cfg.roughnessLevel + (0.5 - l) * 0.35 * cfg.roughnessContrast),
        );
        const rByte = Math.round(rough * 255);
        roughBuf[o] = rByte;
        roughBuf[o + 1] = rByte;
        roughBuf[o + 2] = rByte;
        roughBuf[o + 3] = 255;

        const cavity = Math.max(0, blurred[idx] - l);
        const ao = Math.max(0.2, Math.min(1, 1 - cavity * 2.2 * cfg.aoStrength));
        const aByte = Math.round(ao * 255);
        aoBuf[o] = aByte;
        aoBuf[o + 1] = aByte;
        aoBuf[o + 2] = aByte;
        aoBuf[o + 3] = 255;

        const hByte = Math.round(l * 255);
        heightBuf[o] = hByte;
        heightBuf[o + 1] = hByte;
        heightBuf[o + 2] = hByte;
        heightBuf[o + 3] = 255;
      }
    }

    const toDataUrl = (buf: Uint8ClampedArray): string => {
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const ctx = c.getContext('2d')!;
      const imgData = ctx.createImageData(size, size);
      imgData.data.set(buf);
      ctx.putImageData(imgData, 0, 0);
      return c.toDataURL('image/png');
    };

    return {
      normal: toDataUrl(normalBuf),
      roughness: toDataUrl(roughBuf),
      ao: toDataUrl(aoBuf),
      height: toDataUrl(heightBuf),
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
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadedImageRef = useRef<{ url: string; img: HTMLImageElement } | null>(null);

  const storePreviews = useStudioStore((s) => s.pbrPreviews);
  const storePreviewUrls = useStudioStore(
    (s) => (s as { pbrPreviewTextureUrls?: Record<string, string> }).pbrPreviewTextureUrls,
  );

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
