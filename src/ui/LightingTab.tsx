import React, { useMemo, useRef } from 'react';
import { RotateCcw } from 'lucide-react';
import { DEFAULT_LIGHTING, HAND_PAINT_STYLES, type HandPaintStyle, type LightingConfig } from '../types/blueprint';

const HAND_PAINT_STYLE_LABELS: Record<HandPaintStyle, string> = {
  combo: 'Комбо',
  brush: 'Мазки',
  hatch: 'Штрихи',
  halftone: 'Растр',
};
import { useStudioStore } from '../store/studioStore';
import { ParamResetButton, isParamModified } from './ParamResetButton';
import { EditableHexColor, EditableNumber } from './EditableNumber';

interface LightingPreset {
  id: string;
  label: string;
  patch: Partial<LightingConfig>;
}

const LIGHTING_PRESETS: LightingPreset[] = [
  {
    id: 'sunny',
    label: 'День',
    patch: { ...DEFAULT_LIGHTING },
  },
  {
    id: 'sunset',
    label: 'Закат',
    patch: {
      sunColor: '#ffd194',
      sunIntensity: 2.55,
      sunAzimuth: -68,
      sunElevation: 28,
      shadowSoftness: 3.5,
      shadowOpacity: 0.32,
      shadowTint: '#6c538c',
      hemiSkyColor: '#c7c8ff',
      hemiGroundColor: '#f5be95',
      hemiIntensity: 0.78,
      fillColor: '#a692d4',
      fillIntensity: 0.55,
      aoEnabled: true,
      aoIntensity: 2.4,
      aoTint: '#5c4678',
      exposure: 1.02,
      handPaintStrength: 0.72,
      handPaintStyle: 'combo',
      envIntensity: 0.58,
      painterlyLighting: 0,
      painterlyBands: 0,
      kuwaharaStrength: 0,
      foliageTranslucency: 0,
    },
  },
  {
    id: 'studio',
    label: 'Студия',
    patch: {
      sunColor: '#fffbf2',
      sunIntensity: 1.75,
      sunAzimuth: -28,
      sunElevation: 62,
      shadowSoftness: 5,
      shadowOpacity: 0.18,
      shadowTint: '#9488ad',
      hemiSkyColor: '#e3ecff',
      hemiGroundColor: '#f7ead8',
      hemiIntensity: 1.05,
      fillColor: '#d2c9ec',
      fillIntensity: 0.55,
      aoEnabled: true,
      aoIntensity: 1.8,
      aoTint: '#75688f',
      exposure: 1.08,
      handPaintStrength: 0.55,
      handPaintStyle: 'combo',
      envIntensity: 0.75,
      painterlyLighting: 0,
      painterlyBands: 0,
      kuwaharaStrength: 0,
      foliageTranslucency: 0,
    },
  },
  {
    id: 'gouache',
    label: 'Живопись',
    patch: {
      sunColor: '#ffe7b8',
      sunIntensity: 2.45,
      sunAzimuth: -38,
      sunElevation: 44,
      shadowSoftness: 4.0,
      shadowOpacity: 0.28,
      shadowTint: '#5573a6',
      hemiSkyColor: '#c9e0ff',
      hemiGroundColor: '#e5c199',
      hemiIntensity: 0.78,
      fillColor: '#8baee8',
      fillIntensity: 0.42,
      aoEnabled: true,
      aoIntensity: 2.2,
      aoTint: '#415580',
      exposure: 1.06,
      handPaintStrength: 0.62,
      handPaintStyle: 'brush',
      envIntensity: 0.32,
      painterlyLighting: 0.82,
      painterlyBands: 0.55,
      painterlyShadowColor: '#3d6fa8',
      kuwaharaStrength: 0.42,
      kuwaharaRadius: 3,
      foliageTranslucency: 0.68,
    },
  },
];

interface SliderFieldProps {
  label: string;
  value: number;
  defaultValue: number;
  paramId: string;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (value: number) => void;
  onReset: () => void;
  onBeginBatch: () => void;
  onEndBatch: () => void;
}

const SliderField: React.FC<SliderFieldProps> = React.memo(({
  label,
  value,
  defaultValue,
  paramId,
  min,
  max,
  step,
  suffix = '',
  onChange,
  onReset,
  onBeginBatch,
  onEndBatch,
}) => {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  const eps = step >= 1 ? 0.5 : Math.min(0.005, step / 2);
  const modified = isParamModified(value, defaultValue, eps);
  const formattedDefault = `${step >= 1 ? Math.round(defaultValue) : defaultValue.toFixed(2)}${suffix}`;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-1 text-[11px]">
        <span className="text-[#9ea2ad] truncate">{label}</span>
        <div className="flex items-center gap-0.5 shrink-0">
          <EditableNumber
            value={value}
            min={min}
            max={max}
            step={step}
            decimals={step >= 1 ? 0 : 2}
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

interface ColorFieldProps {
  label: string;
  value: string;
  defaultValue: string;
  paramId: string;
  compact?: boolean;
  onChange: (hex: string) => void;
  onReset: () => void;
}

const ColorField: React.FC<ColorFieldProps> = React.memo(
  ({ label, value, defaultValue, paramId, compact = false, onChange, onReset }) => {
    const modified = isParamModified(value, defaultValue);
    return (
      <div className="flex items-center justify-between gap-1.5">
        <span className="text-[11px] text-[#9ea2ad] truncate min-w-0">{label}</span>
        <div className="flex items-center gap-1 shrink-0">
          <ParamResetButton
            modified={modified}
            onReset={onReset}
            label={label}
            defaultLabel={defaultValue.toLowerCase()}
            paramId={paramId}
          />
          <EditableHexColor
            value={value}
            fallback="#ffffff"
            compact={compact}
            onChange={onChange}
            ariaLabel={label}
          />
        </div>
      </div>
    );
  },
);

export const LightingTab: React.FC = React.memo(() => {
  const padRef = useRef<HTMLDivElement>(null);
  const draggingPadRef = useRef(false);

  const lighting = useStudioStore((s) => s.studioState?.lighting);
  const defaultLightingPatch = useStudioStore((s) => s.blueprint?.defaultLighting);
  const sunGizmoVisible = useStudioStore((s) => s.sunGizmoVisible);
  const setSunGizmoVisible = useStudioStore((s) => s.setSunGizmoVisible);
  const aoDebugMode = useStudioStore((s) => s.aoDebugMode);
  const setAoDebugMode = useStudioStore((s) => s.setAoDebugMode);
  const updateLighting = useStudioStore((s) => s.updateLighting);
  const resetLightingParam = useStudioStore((s) => s.resetLightingParam);
  const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
  const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);

  const baseline = useMemo<LightingConfig>(
    () => ({ ...DEFAULT_LIGHTING, ...(defaultLightingPatch ?? {}) }),
    [defaultLightingPatch],
  );

  if (!lighting) {
    return <div className="p-4 text-[12px] text-[#686c77]">Загрузка освещения...</div>;
  }

  const anyLightingModified = (Object.keys(baseline) as Array<keyof LightingConfig>).some((k) =>
    isParamModified(lighting[k], baseline[k], 0.005),
  );

  const activePresetId = LIGHTING_PRESETS.find(
    (p) =>
      p.patch.sunAzimuth === lighting.sunAzimuth &&
      p.patch.sunElevation === lighting.sunElevation &&
      p.patch.sunColor === lighting.sunColor &&
      Math.abs((p.patch.painterlyLighting ?? 0) - (lighting.painterlyLighting ?? 0)) < 0.01,
  )?.id;

  const updateSunFromPointer = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width / 2 - 8;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.min(maxR, Math.hypot(dx, dy));
    const normR = maxR > 0 ? dist / maxR : 0;

    const elevation = Math.max(5, Math.min(89, Math.round(89 - normR * 84)));
    const azimuth = Math.round((Math.atan2(dx, dy) * 180) / Math.PI);

    updateLighting({ sunAzimuth: azimuth, sunElevation: elevation });
  };

  const padRadiusPct = ((89 - lighting.sunElevation) / 84) * 42;
  const azRad = (lighting.sunAzimuth * Math.PI) / 180;
  const sunX = 50 + Math.sin(azRad) * padRadiusPct;
  const sunY = 50 + Math.cos(azRad) * padRadiusPct;

  return (
    <div className="divide-y divide-white/[0.08]">
      {/* Quiet Segmented Presets */}
      <section className="p-3 space-y-2">
        <div className="text-[12px] font-medium text-[#f2f3f5]">Пресеты</div>
        <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-[#111215] border border-white/[0.08]">
          {LIGHTING_PRESETS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => updateLighting(preset.patch)}
                className={`h-7 px-1 rounded-md text-[11px] font-medium truncate transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#262932] text-[#f2f3f5]'
                    : 'text-[#9ea2ad] hover:text-[#f2f3f5]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Sun Direction: 2D Polar Pad + 3D Handle Toggle */}
      <section className="p-3 space-y-3">
        <label className="flex items-center justify-between gap-2 cursor-pointer">
          <span className="text-[12px] font-medium text-[#f2f3f5]">3D-маркер солнца</span>
          <input
            type="checkbox"
            checked={sunGizmoVisible}
            onChange={(e) => setSunGizmoVisible(e.target.checked)}
            className="studio-check"
          />
        </label>

        <div className="flex items-center gap-3">
          <div
            ref={padRef}
            onPointerDown={(e) => {
              draggingPadRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              beginHistoryBatch();
              updateSunFromPointer(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (!draggingPadRef.current) return;
              updateSunFromPointer(e.clientX, e.clientY);
            }}
            onPointerUp={(e) => {
              if (!draggingPadRef.current) return;
              draggingPadRef.current = false;
              e.currentTarget.releasePointerCapture(e.pointerId);
              endHistoryBatch();
            }}
            className="relative w-[104px] h-[104px] shrink-0 rounded-full bg-[#111215] border border-white/[0.10] cursor-crosshair select-none touch-none"
            title="Перетащите маркер для изменения азимута и высоты солнца"
          >
            <div className="absolute inset-3 rounded-full border border-white/[0.06] pointer-events-none" />
            <div className="absolute inset-7 rounded-full border border-white/[0.06] pointer-events-none" />
            <div className="absolute left-1/2 top-2 bottom-2 w-px bg-white/[0.06] pointer-events-none" />
            <div className="absolute top-1/2 left-2 right-2 h-px bg-white/[0.06] pointer-events-none" />
            <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 100">
              <line
                x1={sunX}
                y1={sunY}
                x2={50}
                y2={50}
                stroke="#5b8ef0"
                strokeOpacity={0.65}
                strokeWidth={1.5}
                strokeDasharray="2 2"
              />
              <circle cx={50} cy={50} r={2.4} fill="#686c77" />
            </svg>
            <div
              className="absolute w-3.5 h-3.5 -ml-[7px] -mt-[7px] rounded-full bg-[#f2f3f5] border-2 border-[#0f1012] pointer-events-none"
              style={{ left: `${sunX}%`, top: `${sunY}%` }}
            />
            <span className="absolute bottom-1 left-1/2 -translate-x-1/2 text-[9px] font-mono text-[#686c77] pointer-events-none">
              +Z
            </span>
          </div>

          <div className="flex-1 space-y-3 min-w-0">
            <SliderField
              label="Азимут"
              value={lighting.sunAzimuth}
              defaultValue={baseline.sunAzimuth}
              paramId="lighting.sunAzimuth"
              min={-180}
              max={180}
              step={1}
              suffix="°"
              onBeginBatch={beginHistoryBatch}
              onEndBatch={endHistoryBatch}
              onChange={(v) => updateLighting({ sunAzimuth: v })}
              onReset={() => resetLightingParam('sunAzimuth')}
            />
            <SliderField
              label="Высота"
              value={lighting.sunElevation}
              defaultValue={baseline.sunElevation}
              paramId="lighting.sunElevation"
              min={5}
              max={89}
              step={1}
              suffix="°"
              onBeginBatch={beginHistoryBatch}
              onEndBatch={endHistoryBatch}
              onChange={(v) => updateLighting({ sunElevation: v })}
              onReset={() => resetLightingParam('sunElevation')}
            />
          </div>
        </div>
      </section>

      {/* Key Light & Cast Shadows */}
      <section className="p-3 space-y-2.5">
        <div className="text-[12px] font-medium text-[#f2f3f5]">Ключевой свет и тени</div>
        <ColorField
          label="Цвет солнца"
          value={lighting.sunColor}
          defaultValue={baseline.sunColor}
          paramId="lighting.sunColor"
          onChange={(sunColor) => updateLighting({ sunColor })}
          onReset={() => resetLightingParam('sunColor')}
        />
        <SliderField
          label="Интенсивность"
          value={lighting.sunIntensity}
          defaultValue={baseline.sunIntensity}
          paramId="lighting.sunIntensity"
          min={0}
          max={5}
          step={0.05}
          onBeginBatch={beginHistoryBatch}
          onEndBatch={endHistoryBatch}
          onChange={(sunIntensity) => updateLighting({ sunIntensity })}
          onReset={() => resetLightingParam('sunIntensity')}
        />
        <div className="grid grid-cols-2 gap-3">
          <SliderField
            label="Мягкость тени"
            value={lighting.shadowSoftness}
            defaultValue={baseline.shadowSoftness}
            paramId="lighting.shadowSoftness"
            min={0}
            max={12}
            step={0.25}
            onBeginBatch={beginHistoryBatch}
            onEndBatch={endHistoryBatch}
            onChange={(shadowSoftness) => updateLighting({ shadowSoftness })}
            onReset={() => resetLightingParam('shadowSoftness')}
          />
          <SliderField
            label="Плотность тени"
            value={lighting.shadowOpacity}
            defaultValue={baseline.shadowOpacity}
            paramId="lighting.shadowOpacity"
            min={0}
            max={1}
            step={0.02}
            onBeginBatch={beginHistoryBatch}
            onEndBatch={endHistoryBatch}
            onChange={(shadowOpacity) => updateLighting({ shadowOpacity })}
            onReset={() => resetLightingParam('shadowOpacity')}
          />
        </div>
        <ColorField
          label="Оттенок тени"
          value={lighting.shadowTint}
          defaultValue={baseline.shadowTint}
          paramId="lighting.shadowTint"
          onChange={(shadowTint) => updateLighting({ shadowTint })}
          onReset={() => resetLightingParam('shadowTint')}
        />
      </section>

      {/* Hemisphere & Rim Fill */}
      <section className="p-3 space-y-2.5">
        <div className="text-[12px] font-medium text-[#f2f3f5]">Небо и заполнение</div>
        <div className="grid grid-cols-2 gap-2">
          <ColorField
            label="Небо"
            value={lighting.hemiSkyColor}
            defaultValue={baseline.hemiSkyColor}
            paramId="lighting.hemiSkyColor"
            compact
            onChange={(hemiSkyColor) => updateLighting({ hemiSkyColor })}
            onReset={() => resetLightingParam('hemiSkyColor')}
          />
          <ColorField
            label="Рефлекс"
            value={lighting.hemiGroundColor}
            defaultValue={baseline.hemiGroundColor}
            paramId="lighting.hemiGroundColor"
            compact
            onChange={(hemiGroundColor) => updateLighting({ hemiGroundColor })}
            onReset={() => resetLightingParam('hemiGroundColor')}
          />
        </div>
        <SliderField
          label="Сила полусферы"
          value={lighting.hemiIntensity}
          defaultValue={baseline.hemiIntensity}
          paramId="lighting.hemiIntensity"
          min={0}
          max={4}
          step={0.05}
          onBeginBatch={beginHistoryBatch}
          onEndBatch={endHistoryBatch}
          onChange={(hemiIntensity) => updateLighting({ hemiIntensity })}
          onReset={() => resetLightingParam('hemiIntensity')}
        />
        <ColorField
          label="Контровой свет"
          value={lighting.fillColor}
          defaultValue={baseline.fillColor}
          paramId="lighting.fillColor"
          onChange={(fillColor) => updateLighting({ fillColor })}
          onReset={() => resetLightingParam('fillColor')}
        />
        <SliderField
          label="Сила контрового"
          value={lighting.fillIntensity}
          defaultValue={baseline.fillIntensity}
          paramId="lighting.fillIntensity"
          min={0}
          max={4}
          step={0.05}
          onBeginBatch={beginHistoryBatch}
          onEndBatch={endHistoryBatch}
          onChange={(fillIntensity) => updateLighting({ fillIntensity })}
          onReset={() => resetLightingParam('fillIntensity')}
        />
      </section>

      {/* N8AO */}
      <section className="p-3 space-y-2.5">
        <label className="flex items-center justify-between gap-2 cursor-pointer">
          <span className="text-[12px] font-medium text-[#f2f3f5]">Контактное затенение (N8AO)</span>
          <div className="flex items-center gap-1.5 shrink-0">
            <ParamResetButton
              modified={isParamModified(lighting.aoEnabled, baseline.aoEnabled)}
              onReset={() => resetLightingParam('aoEnabled')}
              label="Контактное затенение (N8AO)"
              defaultLabel={baseline.aoEnabled ? 'Вкл' : 'Выкл'}
              paramId="lighting.aoEnabled"
            />
            <input
              type="checkbox"
              checked={lighting.aoEnabled}
              onChange={(e) => updateLighting({ aoEnabled: e.target.checked })}
              className="studio-check"
            />
          </div>
        </label>
        {lighting.aoEnabled && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <SliderField
                label="Интенсивность"
                value={lighting.aoIntensity}
                defaultValue={baseline.aoIntensity}
                paramId="lighting.aoIntensity"
                min={0}
                max={8}
                step={0.1}
                onBeginBatch={beginHistoryBatch}
                onEndBatch={endHistoryBatch}
                onChange={(aoIntensity) => updateLighting({ aoIntensity })}
                onReset={() => resetLightingParam('aoIntensity')}
              />
              <SliderField
                label="Радиус AO"
                value={lighting.aoRadius}
                defaultValue={baseline.aoRadius}
                paramId="lighting.aoRadius"
                min={0.05}
                max={5}
                step={0.05}
                onBeginBatch={beginHistoryBatch}
                onEndBatch={endHistoryBatch}
                onChange={(aoRadius) => updateLighting({ aoRadius })}
                onReset={() => resetLightingParam('aoRadius')}
              />
            </div>
            <SliderField
              label="Спад дистанции"
              value={lighting.aoDistanceFalloff}
              defaultValue={baseline.aoDistanceFalloff}
              paramId="lighting.aoDistanceFalloff"
              min={0.1}
              max={5}
              step={0.05}
              onBeginBatch={beginHistoryBatch}
              onEndBatch={endHistoryBatch}
              onChange={(aoDistanceFalloff) => updateLighting({ aoDistanceFalloff })}
              onReset={() => resetLightingParam('aoDistanceFalloff')}
            />
            <ColorField
              label="Оттенок AO"
              value={lighting.aoTint}
              defaultValue={baseline.aoTint}
              paramId="lighting.aoTint"
              onChange={(aoTint) => updateLighting({ aoTint })}
              onReset={() => resetLightingParam('aoTint')}
            />
            <label className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06] cursor-pointer">
              <span className="text-[11px] text-[#9ea2ad]">Режим отладки AO (Ч/Б карта)</span>
              <input
                type="checkbox"
                checked={aoDebugMode}
                onChange={(e) => setAoDebugMode(e.target.checked)}
                className="studio-check"
              />
            </label>
          </>
        )}
      </section>

      {/* Exposure, Hand-Paint & IBL */}
      <section className="p-3 space-y-2.5">
        <div className="text-[12px] font-medium text-[#f2f3f5]">Экспозиция и стилизация</div>
        <SliderField
          label="Экспозиция (AgX)"
          value={lighting.exposure}
          defaultValue={baseline.exposure}
          paramId="lighting.exposure"
          min={0.2}
          max={2.5}
          step={0.02}
          onBeginBatch={beginHistoryBatch}
          onEndBatch={endHistoryBatch}
          onChange={(exposure) => updateLighting({ exposure })}
          onReset={() => resetLightingParam('exposure')}
        />
        <SliderField
          label="Сила Hand-Paint"
          value={lighting.handPaintStrength}
          defaultValue={baseline.handPaintStrength}
          paramId="lighting.handPaintStrength"
          min={0}
          max={1}
          step={0.05}
          onBeginBatch={beginHistoryBatch}
          onEndBatch={endHistoryBatch}
          onChange={(handPaintStrength) => updateLighting({ handPaintStrength })}
          onReset={() => resetLightingParam('handPaintStrength')}
        />
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#9ea2ad]">Стиль Hand-Paint</span>
            <ParamResetButton
              modified={lighting.handPaintStyle !== baseline.handPaintStyle}
              onReset={() => resetLightingParam('handPaintStyle')}
              label="Стиль Hand-Paint"
              defaultLabel={HAND_PAINT_STYLE_LABELS[baseline.handPaintStyle]}
              paramId="lighting.handPaintStyle"
            />
          </div>
          <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-[#111215] border border-white/[0.08]">
            {HAND_PAINT_STYLES.map((style) => {
              const active = (lighting.handPaintStyle ?? 'combo') === style;
              return (
                <button
                  key={style}
                  type="button"
                  onClick={() => updateLighting({ handPaintStyle: style })}
                  className={`h-6 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#262932] text-[#f2f3f5]'
                      : 'text-[#9ea2ad] hover:text-[#f2f3f5]'
                  }`}
                >
                  {HAND_PAINT_STYLE_LABELS[style]}
                </button>
              );
            })}
          </div>
        </div>
        <SliderField
          label="Окружение (IBL)"
          value={lighting.envIntensity}
          defaultValue={baseline.envIntensity}
          paramId="lighting.envIntensity"
          min={0}
          max={3}
          step={0.05}
          onBeginBatch={beginHistoryBatch}
          onEndBatch={endHistoryBatch}
          onChange={(envIntensity) => updateLighting({ envIntensity })}
          onReset={() => resetLightingParam('envIntensity')}
        />
      </section>

      {/* Painterly Gouache Lighting, Kuwahara Brush Pass & Backlit Foliage SSS */}
      <section className="p-3 space-y-2.5">
        <div className="text-[12px] font-medium text-[#f2f3f5]">
          Живописный рендер (Гуашь)
        </div>
        <SliderField
          label="Живописный свет"
          value={lighting.painterlyLighting ?? 0}
          defaultValue={baseline.painterlyLighting ?? 0}
          paramId="lighting.painterlyLighting"
          min={0}
          max={1}
          step={0.05}
          onBeginBatch={beginHistoryBatch}
          onEndBatch={endHistoryBatch}
          onChange={(painterlyLighting) => updateLighting({ painterlyLighting })}
          onReset={() => resetLightingParam('painterlyLighting')}
        />
        <SliderField
          label="Ступеньки гуаши"
          value={lighting.painterlyBands ?? 0}
          defaultValue={baseline.painterlyBands ?? 0}
          paramId="lighting.painterlyBands"
          min={0}
          max={1}
          step={0.05}
          onBeginBatch={beginHistoryBatch}
          onEndBatch={endHistoryBatch}
          onChange={(painterlyBands) => updateLighting({ painterlyBands })}
          onReset={() => resetLightingParam('painterlyBands')}
        />
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[11px] text-[#9ea2ad] truncate">Оттенок теней</span>
              <button
                type="button"
                onClick={() => updateLighting({ painterlyShadowColor: '#3d6fa8' })}
                className="w-3.5 h-3.5 rounded-[4px] bg-[#3d6fa8] ring-1 ring-inset ring-white/25 hover:scale-110 transition-transform cursor-pointer shrink-0"
                title="Небесно-синий (#3d6fa8)"
                aria-label="Тень: небесно-синий"
              />
              <button
                type="button"
                onClick={() => updateLighting({ painterlyShadowColor: '#3f3a7a' })}
                className="w-3.5 h-3.5 rounded-[4px] bg-[#3f3a7a] ring-1 ring-inset ring-white/25 hover:scale-110 transition-transform cursor-pointer shrink-0"
                title="Глубокий индиго (#3f3a7a)"
                aria-label="Тень: индиго"
              />
              <button
                type="button"
                onClick={() => updateLighting({ painterlyShadowColor: '#7a334e' })}
                className="w-3.5 h-3.5 rounded-[4px] bg-[#7a334e] ring-1 ring-inset ring-white/25 hover:scale-110 transition-transform cursor-pointer shrink-0"
                title="Тёплый кармин (#7a334e)"
                aria-label="Тень: кармин"
              />
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <ParamResetButton
                modified={isParamModified(
                  lighting.painterlyShadowColor ?? '#3d6fa8',
                  baseline.painterlyShadowColor ?? '#3d6fa8',
                )}
                onReset={() => resetLightingParam('painterlyShadowColor')}
                label="Оттенок теней"
                defaultLabel={(baseline.painterlyShadowColor ?? '#3d6fa8').toLowerCase()}
                paramId="lighting.painterlyShadowColor"
              />
              <EditableHexColor
                value={lighting.painterlyShadowColor ?? '#3d6fa8'}
                fallback="#3d6fa8"
                compact
                onChange={(painterlyShadowColor) =>
                  updateLighting({ painterlyShadowColor })
                }
                ariaLabel="Оттенок теней"
              />
            </div>
          </div>
        </div>
        <SliderField
          label="Кистевой фильтр (Kuwahara)"
          value={lighting.kuwaharaStrength ?? 0}
          defaultValue={baseline.kuwaharaStrength ?? 0}
          paramId="lighting.kuwaharaStrength"
          min={0}
          max={1}
          step={0.05}
          onBeginBatch={beginHistoryBatch}
          onEndBatch={endHistoryBatch}
          onChange={(kuwaharaStrength) => updateLighting({ kuwaharaStrength })}
          onReset={() => resetLightingParam('kuwaharaStrength')}
        />
        {(lighting.kuwaharaStrength ?? 0) > 0.005 && (
          <SliderField
            label="Радиус кисти"
            value={lighting.kuwaharaRadius ?? 3}
            defaultValue={baseline.kuwaharaRadius ?? 3}
            paramId="lighting.kuwaharaRadius"
            min={2}
            max={6}
            step={1}
            suffix="px"
            onBeginBatch={beginHistoryBatch}
            onEndBatch={endHistoryBatch}
            onChange={(kuwaharaRadius) =>
              updateLighting({ kuwaharaRadius: Math.round(kuwaharaRadius) })
            }
            onReset={() => resetLightingParam('kuwaharaRadius')}
          />
        )}
        <SliderField
          label="Просвечивание листвы"
          value={lighting.foliageTranslucency ?? 0}
          defaultValue={baseline.foliageTranslucency ?? 0}
          paramId="lighting.foliageTranslucency"
          min={0}
          max={1}
          step={0.05}
          onBeginBatch={beginHistoryBatch}
          onEndBatch={endHistoryBatch}
          onChange={(foliageTranslucency) => updateLighting({ foliageTranslucency })}
          onReset={() => resetLightingParam('foliageTranslucency')}
        />
      </section>

      {/* Reset Action */}
      <section className="p-3">
        <button
          type="button"
          disabled={!anyLightingModified}
          onClick={() => updateLighting({ ...baseline })}
          className="w-full flex items-center justify-center gap-1.5 h-8 rounded-lg text-[12px] font-medium bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors disabled:opacity-35 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span>Сбросить освещение</span>
        </button>
      </section>
    </div>
  );
});
