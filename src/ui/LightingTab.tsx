import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import { DEFAULT_LIGHTING, type LightingConfig } from '../types/blueprint';
import { useStudioStore } from '../store/studioStore';
import { ParamResetButton, isParamModified } from './ParamResetButton';
import { EditableHexColor, EditableNumber } from './EditableNumber';

const {
  handPaintStrength: _hpStr,
  handPaintStyle: _hpStyle,
  foliageTranslucency: _fSSS,
  ...DAY_LIGHTING_PRESET
} = DEFAULT_LIGHTING;

const LEGACY_EXCLUDED_LIGHTING_KEYS = new Set<keyof LightingConfig>([
  'handPaintStrength',
  'handPaintStyle',
  'foliageTranslucency',
]);

interface LightingPreset {
  id: string;
  label: string;
  patch: Partial<LightingConfig>;
}

const LIGHTING_PRESETS: LightingPreset[] = [
  {
    id: 'golden_hour',
    label: 'Золотой час',
    patch: {
      sunColor: '#ffcf87',
      sunIntensity: 2.5,
      sunAzimuth: -64,
      sunElevation: 26,
      shadowSoftness: 4.5,
      shadowOpacity: 0.30,
      shadowTint: '#5d4982',
      hemiSkyColor: '#b9c6f8',
      hemiGroundColor: '#f2b885',
      hemiIntensity: 0.64,
      fillColor: '#8d7ec9',
      fillIntensity: 0.44,
      aoEnabled: true,
      aoIntensity: 3.6,
      aoRadius: 0.58,
      aoDistanceFalloff: 0.72,
      aoTint: '#4d396e',
      exposure: 1.04,
      envIntensity: 0.34,
      terminatorSharpness: 0.52,
      terminatorShift: 0.04,
      terminatorWarmth: 0.74,
      terminatorColor: '#e86f30',
      rimIntensity: 0.46,
      bloomEnabled: true,
      bloomStrength: 0.56,
      bloomThreshold: 0.88,
      bloomRadius: 1.15,
      painterlyLighting: 0,
      painterlyBands: 0,
      kuwaharaStrength: 0,
      oilRampStrength: 0,
      backlightHalo: 0,
      brushEdgeBreakup: 0,
      inkOutlineStrength: 0,
      localLightIntensity: 0,
      atmosphereStrength: 0,
      ssgiBounceStrength: 0,
    },
  },
  {
    id: 'clear_day',
    label: 'Ясный день',
    patch: {
      ...DAY_LIGHTING_PRESET,
      sunColor: '#fff2d8',
      sunIntensity: 2.15,
      sunAzimuth: -48,
      sunElevation: 48,
      shadowSoftness: 5.5,
      shadowOpacity: 0.22,
      shadowTint: '#7f8ab5',
      hemiSkyColor: '#d0e4ff',
      hemiGroundColor: '#dec3a2',
      hemiIntensity: 0.62,
      fillColor: '#9fb4e3',
      fillIntensity: 0.28,
      aoEnabled: true,
      aoIntensity: 3.2,
      aoTint: '#5e557d',
      exposure: 1.04,
      envIntensity: 0.30,
      terminatorSharpness: 0.35,
      terminatorShift: 0.0,
      terminatorWarmth: 0.42,
      terminatorColor: '#e8783a',
      rimIntensity: 0.28,
      bloomEnabled: true,
      bloomStrength: 0.40,
      bloomThreshold: 0.94,
      bloomRadius: 0.95,
      painterlyLighting: 0,
      painterlyBands: 0,
      kuwaharaStrength: 0,
      oilRampStrength: 0,
      backlightHalo: 0,
      brushEdgeBreakup: 0,
      inkOutlineStrength: 0,
      localLightIntensity: 0,
      atmosphereStrength: 0,
      ssgiBounceStrength: 0,
    },
  },
  {
    id: 'twilight',
    label: 'Сумерки',
    patch: {
      sunColor: '#b8ccff',
      sunIntensity: 1.35,
      sunAzimuth: 52,
      sunElevation: 24,
      shadowSoftness: 5.0,
      shadowOpacity: 0.36,
      shadowTint: '#363366',
      hemiSkyColor: '#7692d6',
      hemiGroundColor: '#5c537a',
      hemiIntensity: 0.52,
      fillColor: '#6b7fc9',
      fillIntensity: 0.36,
      aoEnabled: true,
      aoIntensity: 3.8,
      aoTint: '#2b2754',
      exposure: 0.96,
      envIntensity: 0.24,
      terminatorSharpness: 0.46,
      terminatorShift: -0.05,
      terminatorWarmth: 0.28,
      terminatorColor: '#9e62d4',
      rimIntensity: 0.58,
      bloomEnabled: true,
      bloomStrength: 0.85,
      bloomThreshold: 0.78,
      bloomRadius: 1.35,
      painterlyLighting: 0,
      painterlyBands: 0,
      kuwaharaStrength: 0,
      oilRampStrength: 0,
      backlightHalo: 0,
      brushEdgeBreakup: 0,
      inkOutlineStrength: 0,
      localLightIntensity: 0,
      atmosphereStrength: 0,
      ssgiBounceStrength: 0,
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
      shadowTint: '#4c6ea6',
      hemiSkyColor: '#c9e0ff',
      hemiGroundColor: '#e5c199',
      hemiIntensity: 0.74,
      fillColor: '#8baee8',
      fillIntensity: 0.42,
      aoEnabled: true,
      aoIntensity: 2.4,
      aoTint: '#415580',
      exposure: 1.06,
      envIntensity: 0.32,
      terminatorSharpness: 0.62,
      terminatorShift: 0.02,
      terminatorWarmth: 0.68,
      terminatorColor: '#e0642c',
      rimIntensity: 0.38,
      bloomEnabled: true,
      bloomStrength: 0.42,
      bloomThreshold: 0.92,
      bloomRadius: 1.0,
      painterlyLighting: 0.82,
      painterlyBands: 0.55,
      painterlyShadowColor: '#3d6fa8',
      kuwaharaStrength: 0.42,
      kuwaharaRadius: 3,
    },
  },
  {
    id: 'graphic_contrast',
    label: 'Графичный контраст',
    patch: {
      sunColor: '#ffd796',
      sunIntensity: 2.75,
      sunAzimuth: -58,
      sunElevation: 32,
      shadowSoftness: 4.2,
      shadowOpacity: 0.22,
      shadowTint: '#5e548a',
      hemiSkyColor: '#9eb8f0',
      hemiGroundColor: '#d99a64',
      hemiIntensity: 0.62,
      fillColor: '#7664bd',
      fillIntensity: 0.38,
      aoEnabled: true,
      aoIntensity: 2.6,
      aoRadius: 0.62,
      aoDistanceFalloff: 0.72,
      aoTint: '#36295e',
      exposure: 1.08,
      envIntensity: 0.28,
      terminatorSharpness: 0.68,
      terminatorShift: 0.04,
      terminatorWarmth: 0.78,
      terminatorColor: '#ef6c35',
      rimIntensity: 0.64,
      bloomEnabled: true,
      bloomStrength: 0.52,
      bloomThreshold: 0.88,
      bloomRadius: 1.05,
      painterlyLighting: 0.58,
      painterlyBands: 0.36,
      painterlyShadowColor: '#3b3f7d',
      kuwaharaStrength: 0.26,
      kuwaharaRadius: 3,
      oilRampStrength: 0.42,
      oilRampBounceColor: '#5c4b9e',
      backlightHalo: 0.28,
      brushEdgeBreakup: 0.16,
      inkOutlineStrength: 0.56,
      inkOutlineColor: '#221738',
      localLightIntensity: 1.05,
      atmosphereStrength: 0.24,
      atmosphereColor: '#6b6ca8',
      ssgiBounceStrength: 0.58,
    },
  },
  {
    id: 'classic_oil',
    label: 'Тёплое фэнтези',
    patch: {
      sunColor: '#ffe4a3',
      sunIntensity: 2.65,
      sunAzimuth: -44,
      sunElevation: 42,
      shadowSoftness: 4.5,
      shadowOpacity: 0.22,
      shadowTint: '#585b86',
      hemiSkyColor: '#b4d4ff',
      hemiGroundColor: '#d49d64',
      hemiIntensity: 0.68,
      fillColor: '#7c92d6',
      fillIntensity: 0.34,
      aoEnabled: true,
      aoIntensity: 2.4,
      aoRadius: 0.64,
      aoDistanceFalloff: 0.72,
      aoTint: '#2f3566',
      exposure: 1.08,
      envIntensity: 0.30,
      terminatorSharpness: 0.58,
      terminatorShift: 0.03,
      terminatorWarmth: 0.62,
      terminatorColor: '#e88230',
      rimIntensity: 0.52,
      bloomEnabled: true,
      bloomStrength: 0.48,
      bloomThreshold: 0.90,
      bloomRadius: 0.90,
      painterlyLighting: 0.48,
      painterlyBands: 0.24,
      painterlyShadowColor: '#374c8c',
      kuwaharaStrength: 0.18,
      kuwaharaRadius: 3,
      oilRampStrength: 0.52,
      oilRampBounceColor: '#4e5ca8',
      backlightHalo: 0.22,
      brushEdgeBreakup: 0.10,
      inkOutlineStrength: 0.42,
      inkOutlineColor: '#251e34',
      localLightIntensity: 1.15,
      atmosphereStrength: 0.18,
      atmosphereColor: '#6f8ec2',
      ssgiBounceStrength: 0.52,
    },
  },
  {
    id: 'dramatic_dusk',
    label: 'Драматический свет',
    patch: {
      sunColor: '#ffc078',
      sunIntensity: 3.15,
      sunAzimuth: -66,
      sunElevation: 24,
      shadowSoftness: 4.5,
      shadowOpacity: 0.24,
      shadowTint: '#4a5a78',
      hemiSkyColor: '#7fa4c8',
      hemiGroundColor: '#8c6544',
      hemiIntensity: 0.56,
      fillColor: '#4f7099',
      fillIntensity: 0.34,
      aoEnabled: true,
      aoIntensity: 2.8,
      aoRadius: 0.68,
      aoDistanceFalloff: 0.76,
      aoTint: '#1b2840',
      exposure: 1.06,
      envIntensity: 0.24,
      terminatorSharpness: 0.72,
      terminatorShift: 0.05,
      terminatorWarmth: 0.74,
      terminatorColor: '#e36a2b',
      rimIntensity: 0.88,
      bloomEnabled: true,
      bloomStrength: 0.68,
      bloomThreshold: 0.84,
      bloomRadius: 1.15,
      painterlyLighting: 0.54,
      painterlyBands: 0.24,
      painterlyShadowColor: '#253c5e',
      kuwaharaStrength: 0.24,
      kuwaharaRadius: 3,
      oilRampStrength: 0.62,
      oilRampBounceColor: '#3b4a7d',
      backlightHalo: 0.58,
      brushEdgeBreakup: 0.22,
      inkOutlineStrength: 0.52,
      inkOutlineColor: '#1b1d2e',
      localLightIntensity: 1.25,
      atmosphereStrength: 0.34,
      atmosphereColor: '#597499',
      ssgiBounceStrength: 0.64,
    },
  },
  {
    id: 'soft_pastel',
    label: 'Мягкий пастель',
    patch: {
      sunColor: '#ffe7b0',
      sunIntensity: 2.6,
      sunAzimuth: -48,
      sunElevation: 36,
      shadowSoftness: 4.0,
      shadowOpacity: 0.24,
      shadowTint: '#4e678c',
      hemiSkyColor: '#b0d4f8',
      hemiGroundColor: '#d9a876',
      hemiIntensity: 0.66,
      fillColor: '#6d94cc',
      fillIntensity: 0.40,
      aoEnabled: true,
      aoIntensity: 2.2,
      aoRadius: 0.60,
      aoDistanceFalloff: 0.70,
      aoTint: '#2b4770',
      exposure: 1.08,
      envIntensity: 0.26,
      terminatorSharpness: 0.64,
      terminatorShift: 0.02,
      terminatorWarmth: 0.72,
      terminatorColor: '#f07c3c',
      rimIntensity: 0.74,
      bloomEnabled: true,
      bloomStrength: 0.50,
      bloomThreshold: 0.88,
      bloomRadius: 1.05,
      painterlyLighting: 0.84,
      painterlyBands: 0.62,
      painterlyShadowColor: '#2f6294',
      kuwaharaStrength: 0.48,
      kuwaharaRadius: 3,
      oilRampStrength: 0.34,
      oilRampBounceColor: '#3c689c',
      backlightHalo: 0.68,
      brushEdgeBreakup: 0.42,
      inkOutlineStrength: 0.62,
      inkOutlineColor: '#242742',
      localLightIntensity: 0.95,
      atmosphereStrength: 0.28,
      atmosphereColor: '#7b9fd1',
      ssgiBounceStrength: 0.62,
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
      <div className="flex items-center justify-between gap-1 text-[13px]">
        <span className="text-[#9aa3b2] truncate">{label}</span>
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
        <span className="text-[13px] text-[#9aa3b2] truncate min-w-0">{label}</span>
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

const CollapsibleLightingGroup: React.FC<{
  title: string;
  summary?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({ title, summary, defaultOpen = false, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`w-full flex items-center justify-between gap-2 px-4 py-3 text-left transition-colors duration-150 cursor-pointer ${
          open ? 'bg-[#1f232b]/70 text-[#f3f5f8]' : 'hover:bg-[#1f232b]/45 text-[#f3f5f8]'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          {open ? (
            <ChevronDown className="w-4 h-4 text-[#9aa3b2] shrink-0" strokeWidth={1.6} />
          ) : (
            <ChevronRight className="w-4 h-4 text-[#9aa3b2] shrink-0" strokeWidth={1.6} />
          )}
          <span className="text-[14px] font-medium truncate">{title}</span>
        </span>
        {summary && (
          <span className="text-[13px] tabular-nums text-[#9aa3b2] shrink-0">{summary}</span>
        )}
      </button>
      {open && <div className="px-4 pb-4 pt-2 space-y-3">{children}</div>}
    </section>
  );
};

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
    return <div className="p-4 text-[13px] text-[#9aa3b2]">Загрузка освещения...</div>;
  }

  const anyLightingModified = (Object.keys(baseline) as Array<keyof LightingConfig>)
    .filter((k) => !LEGACY_EXCLUDED_LIGHTING_KEYS.has(k))
    .some((k) => isParamModified(lighting[k], baseline[k], 0.005));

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
  const painterlyActive = (lighting.painterlyLighting ?? 0) > 0.005;

  return (
    <div className="divide-y divide-white/[0.08]">
      {/* 4+4 Neutral Mood Presets */}
      <section className="p-4 space-y-2.5">
        <h2 className="text-[15px] font-semibold text-[#f3f5f8]">Настроение света</h2>
        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
          {LIGHTING_PRESETS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => updateLighting(preset.patch)}
                className={`min-h-[34px] px-2 py-1.5 rounded-md text-[13px] font-medium leading-tight text-center transition-colors duration-150 cursor-pointer ${
                  active
                    ? 'bg-[#272c36] text-[#f3f5f8]'
                    : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Sun Direction Pad + 3D Handle Toggle */}
      <section className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[14px] font-medium text-[#f3f5f8]">Направление солнца</h3>
          <label className="flex items-center gap-2 cursor-pointer text-[13px] text-[#9aa3b2]">
            <span>3D-маркер</span>
            <input
              type="checkbox"
              checked={sunGizmoVisible}
              onChange={(e) => setSunGizmoVisible(e.target.checked)}
              className="studio-check"
            />
          </label>
        </div>

        <div className="flex items-center gap-3.5">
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
            className="relative w-[104px] h-[104px] shrink-0 rounded-full bg-[#111317] border border-white/[0.10] cursor-crosshair select-none touch-none"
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
                stroke="#4d88ff"
                strokeOpacity={0.7}
                strokeWidth={1.5}
                strokeDasharray="2 2"
              />
              <circle cx={50} cy={50} r={2.4} fill="#9aa3b2" />
            </svg>
            <div
              className="absolute w-3.5 h-3.5 -ml-[7px] -mt-[7px] rounded-full bg-[#f3f5f8] border-2 border-[#111317] pointer-events-none"
              style={{ left: `${sunX}%`, top: `${sunY}%` }}
            />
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

      {/* Group 1: Солнце и тени */}
      <CollapsibleLightingGroup
        title="Солнце и тени"
        summary={`${lighting.sunIntensity.toFixed(1)}`}
      >
        <ColorField
          label="Цвет солнца"
          value={lighting.sunColor}
          defaultValue={baseline.sunColor}
          paramId="lighting.sunColor"
          onChange={(sunColor) => updateLighting({ sunColor })}
          onReset={() => resetLightingParam('sunColor')}
        />
        <SliderField
          label="Яркость солнца"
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
      </CollapsibleLightingGroup>

      {/* Group 2: Среда и глубина */}
      <CollapsibleLightingGroup
        title="Среда и глубина"
        summary={lighting.aoEnabled ? `AO ${lighting.aoIntensity.toFixed(1)}` : 'AO выкл'}
      >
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
          label="Сила небесного света"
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

        <div className="pt-2 border-t border-white/[0.08] space-y-2.5">
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-[13px] font-medium text-[#f3f5f8]">Сглаживание теней</span>
            <div className="flex items-center gap-1.5 shrink-0">
              <ParamResetButton
                modified={isParamModified(lighting.aoEnabled, baseline.aoEnabled)}
                onReset={() => resetLightingParam('aoEnabled')}
                label="Сглаживание теней"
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
                  label="Глубина"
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
                  label="Радиус"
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
                label="Дальность спада"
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
                label="Оттенок затенения"
                value={lighting.aoTint}
                defaultValue={baseline.aoTint}
                paramId="lighting.aoTint"
                onChange={(aoTint) => updateLighting({ aoTint })}
                onReset={() => resetLightingParam('aoTint')}
              />
              <label className="flex items-center justify-between gap-2 pt-1 cursor-pointer">
                <span className="text-[13px] text-[#9aa3b2]">Показать карту глубины теней</span>
                <input
                  type="checkbox"
                  checked={aoDebugMode}
                  onChange={(e) => setAoDebugMode(e.target.checked)}
                  className="studio-check"
                />
              </label>
            </>
          )}
        </div>
      </CollapsibleLightingGroup>

      {/* Group 3: Свечение и контраст */}
      <CollapsibleLightingGroup
        title="Свечение и контраст"
        summary={`${lighting.exposure.toFixed(2)}`}
      >
        <div className="space-y-2.5">
          <div className="text-[13px] font-medium text-[#f3f5f8]">Переход света и тени</div>
          <div className="grid grid-cols-2 gap-3">
            <SliderField
              label="Чёткость границы"
              value={lighting.terminatorSharpness ?? DEFAULT_LIGHTING.terminatorSharpness}
              defaultValue={baseline.terminatorSharpness ?? DEFAULT_LIGHTING.terminatorSharpness}
              paramId="lighting.terminatorSharpness"
              min={0}
              max={1}
              step={0.02}
              onBeginBatch={beginHistoryBatch}
              onEndBatch={endHistoryBatch}
              onChange={(terminatorSharpness) => updateLighting({ terminatorSharpness })}
              onReset={() => resetLightingParam('terminatorSharpness')}
            />
            <SliderField
              label="Сдвиг"
              value={lighting.terminatorShift ?? DEFAULT_LIGHTING.terminatorShift}
              defaultValue={baseline.terminatorShift ?? DEFAULT_LIGHTING.terminatorShift}
              paramId="lighting.terminatorShift"
              min={-0.5}
              max={0.5}
              step={0.02}
              onBeginBatch={beginHistoryBatch}
              onEndBatch={endHistoryBatch}
              onChange={(terminatorShift) => updateLighting({ terminatorShift })}
              onReset={() => resetLightingParam('terminatorShift')}
            />
          </div>
          <SliderField
            label="Теплота перехода"
            value={lighting.terminatorWarmth ?? DEFAULT_LIGHTING.terminatorWarmth}
            defaultValue={baseline.terminatorWarmth ?? DEFAULT_LIGHTING.terminatorWarmth}
            paramId="lighting.terminatorWarmth"
            min={0}
            max={1}
            step={0.02}
            onBeginBatch={beginHistoryBatch}
            onEndBatch={endHistoryBatch}
            onChange={(terminatorWarmth) => updateLighting({ terminatorWarmth })}
            onReset={() => resetLightingParam('terminatorWarmth')}
          />
          <ColorField
            label="Цвет перехода"
            value={lighting.terminatorColor ?? DEFAULT_LIGHTING.terminatorColor}
            defaultValue={baseline.terminatorColor ?? DEFAULT_LIGHTING.terminatorColor}
            paramId="lighting.terminatorColor"
            onChange={(terminatorColor) => updateLighting({ terminatorColor })}
            onReset={() => resetLightingParam('terminatorColor')}
          />
          <SliderField
            label="Контурный свет"
            value={lighting.rimIntensity ?? DEFAULT_LIGHTING.rimIntensity}
            defaultValue={baseline.rimIntensity ?? DEFAULT_LIGHTING.rimIntensity}
            paramId="lighting.rimIntensity"
            min={0}
            max={1.5}
            step={0.02}
            onBeginBatch={beginHistoryBatch}
            onEndBatch={endHistoryBatch}
            onChange={(rimIntensity) => updateLighting({ rimIntensity })}
            onReset={() => resetLightingParam('rimIntensity')}
          />
        </div>

        <div className="pt-2 border-t border-white/[0.08] space-y-2.5">
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-[13px] font-medium text-[#f3f5f8]">Свечение ярких деталей</span>
            <div className="flex items-center gap-1.5 shrink-0">
              <ParamResetButton
                modified={isParamModified(
                  lighting.bloomEnabled ?? DEFAULT_LIGHTING.bloomEnabled,
                  baseline.bloomEnabled ?? DEFAULT_LIGHTING.bloomEnabled,
                )}
                onReset={() => resetLightingParam('bloomEnabled')}
                label="Свечение"
                defaultLabel={(baseline.bloomEnabled ?? DEFAULT_LIGHTING.bloomEnabled) ? 'Вкл' : 'Выкл'}
                paramId="lighting.bloomEnabled"
              />
              <input
                type="checkbox"
                checked={lighting.bloomEnabled ?? DEFAULT_LIGHTING.bloomEnabled}
                onChange={(e) => updateLighting({ bloomEnabled: e.target.checked })}
                className="studio-check"
              />
            </div>
          </label>
          {(lighting.bloomEnabled ?? DEFAULT_LIGHTING.bloomEnabled) && (
            <>
              <SliderField
                label="Сила свечения"
                value={lighting.bloomStrength ?? DEFAULT_LIGHTING.bloomStrength}
                defaultValue={baseline.bloomStrength ?? DEFAULT_LIGHTING.bloomStrength}
                paramId="lighting.bloomStrength"
                min={0}
                max={2}
                step={0.05}
                onBeginBatch={beginHistoryBatch}
                onEndBatch={endHistoryBatch}
                onChange={(bloomStrength) => updateLighting({ bloomStrength })}
                onReset={() => resetLightingParam('bloomStrength')}
              />
              <div className="grid grid-cols-2 gap-3">
                <SliderField
                  label="Порог яркости"
                  value={lighting.bloomThreshold ?? DEFAULT_LIGHTING.bloomThreshold}
                  defaultValue={baseline.bloomThreshold ?? DEFAULT_LIGHTING.bloomThreshold}
                  paramId="lighting.bloomThreshold"
                  min={0.3}
                  max={2.5}
                  step={0.02}
                  onBeginBatch={beginHistoryBatch}
                  onEndBatch={endHistoryBatch}
                  onChange={(bloomThreshold) => updateLighting({ bloomThreshold })}
                  onReset={() => resetLightingParam('bloomThreshold')}
                />
                <SliderField
                  label="Радиус ореола"
                  value={lighting.bloomRadius ?? DEFAULT_LIGHTING.bloomRadius}
                  defaultValue={baseline.bloomRadius ?? DEFAULT_LIGHTING.bloomRadius}
                  paramId="lighting.bloomRadius"
                  min={0.2}
                  max={2.5}
                  step={0.05}
                  onBeginBatch={beginHistoryBatch}
                  onEndBatch={endHistoryBatch}
                  onChange={(bloomRadius) => updateLighting({ bloomRadius })}
                  onReset={() => resetLightingParam('bloomRadius')}
                />
              </div>
            </>
          )}
        </div>

        <div className="pt-2 border-t border-white/[0.08] space-y-2.5">
          <div className="text-[13px] font-medium text-[#f3f5f8]">Тональная коррекция</div>
          <SliderField
            label="Яркость сцены"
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
            label="Освещение окружения"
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
        </div>
      </CollapsibleLightingGroup>

      {/* Group 4: Стилизация контура и красок */}
      <CollapsibleLightingGroup
        title="Стилизация контура и красок"
        summary={painterlyActive ? `${Math.round((lighting.painterlyLighting ?? 0) * 100)}%` : undefined}
      >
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
        {painterlyActive && (
          <>
            <SliderField
              label="Ступени тона"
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
                  <span className="text-[13px] text-[#9aa3b2] truncate">Оттенок теней</span>
                  <button
                    type="button"
                    onClick={() => updateLighting({ painterlyShadowColor: '#3d6fa8' })}
                    className="w-4 h-4 rounded bg-[#3d6fa8] ring-1 ring-inset ring-white/25 cursor-pointer shrink-0"
                    title="Небесно-синий (#3d6fa8)"
                    aria-label="Тень: небесно-синий"
                  />
                  <button
                    type="button"
                    onClick={() => updateLighting({ painterlyShadowColor: '#3f3a7a' })}
                    className="w-4 h-4 rounded bg-[#3f3a7a] ring-1 ring-inset ring-white/25 cursor-pointer shrink-0"
                    title="Глубокий индиго (#3f3a7a)"
                    aria-label="Тень: индиго"
                  />
                  <button
                    type="button"
                    onClick={() => updateLighting({ painterlyShadowColor: '#7a334e' })}
                    className="w-4 h-4 rounded bg-[#7a334e] ring-1 ring-inset ring-white/25 cursor-pointer shrink-0"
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
          </>
        )}

        <SliderField
          label="Эффект мазков кисти"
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
            label="Радиус мазка"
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

        <div className="pt-2 border-t border-white/[0.08] space-y-2.5">
          <div className="text-[13px] font-medium text-[#f3f5f8]">
            Масляная рампа и контровой ореол
          </div>
          <SliderField
            label="Масляный градиент света"
            value={lighting.oilRampStrength ?? 0}
            defaultValue={baseline.oilRampStrength ?? 0}
            paramId="lighting.oilRampStrength"
            min={0}
            max={1}
            step={0.05}
            onBeginBatch={beginHistoryBatch}
            onEndBatch={endHistoryBatch}
            onChange={(oilRampStrength) => updateLighting({ oilRampStrength })}
            onReset={() => resetLightingParam('oilRampStrength')}
          />
          {(lighting.oilRampStrength ?? 0) > 0.005 && (
            <ColorField
              label="Рефлекс тени"
              value={lighting.oilRampBounceColor ?? '#5b4d96'}
              defaultValue={baseline.oilRampBounceColor ?? '#5b4d96'}
              paramId="lighting.oilRampBounceColor"
              onChange={(oilRampBounceColor) => updateLighting({ oilRampBounceColor })}
              onReset={() => resetLightingParam('oilRampBounceColor')}
            />
          )}
          <SliderField
            label="Контровой ореол"
            value={lighting.backlightHalo ?? 0}
            defaultValue={baseline.backlightHalo ?? 0}
            paramId="lighting.backlightHalo"
            min={0}
            max={1}
            step={0.05}
            onBeginBatch={beginHistoryBatch}
            onEndBatch={endHistoryBatch}
            onChange={(backlightHalo) => updateLighting({ backlightHalo })}
            onReset={() => resetLightingParam('backlightHalo')}
          />
          <SliderField
            label="Живой край мазка"
            value={lighting.brushEdgeBreakup ?? 0}
            defaultValue={baseline.brushEdgeBreakup ?? 0}
            paramId="lighting.brushEdgeBreakup"
            min={0}
            max={1}
            step={0.05}
            onBeginBatch={beginHistoryBatch}
            onEndBatch={endHistoryBatch}
            onChange={(brushEdgeBreakup) => updateLighting({ brushEdgeBreakup })}
            onReset={() => resetLightingParam('brushEdgeBreakup')}
          />
        </div>

        <div className="pt-2 border-t border-white/[0.08] space-y-2.5">
          <div className="text-[13px] font-medium text-[#f3f5f8]">
            Контур, свет окон и атмосфера
          </div>
          <SliderField
            label="Тушевой контур"
            value={lighting.inkOutlineStrength ?? 0}
            defaultValue={baseline.inkOutlineStrength ?? 0}
            paramId="lighting.inkOutlineStrength"
            min={0}
            max={1}
            step={0.05}
            onBeginBatch={beginHistoryBatch}
            onEndBatch={endHistoryBatch}
            onChange={(inkOutlineStrength) => updateLighting({ inkOutlineStrength })}
            onReset={() => resetLightingParam('inkOutlineStrength')}
          />
          {(lighting.inkOutlineStrength ?? 0) > 0.005 && (
            <ColorField
              label="Цвет контура"
              value={lighting.inkOutlineColor ?? '#241c38'}
              defaultValue={baseline.inkOutlineColor ?? '#241c38'}
              paramId="lighting.inkOutlineColor"
              onChange={(inkOutlineColor) => updateLighting({ inkOutlineColor })}
              onReset={() => resetLightingParam('inkOutlineColor')}
            />
          )}
          <SliderField
            label="Свет окон и фонарей"
            value={lighting.localLightIntensity ?? 0}
            defaultValue={baseline.localLightIntensity ?? 0}
            paramId="lighting.localLightIntensity"
            min={0}
            max={2}
            step={0.05}
            onBeginBatch={beginHistoryBatch}
            onEndBatch={endHistoryBatch}
            onChange={(localLightIntensity) => updateLighting({ localLightIntensity })}
            onReset={() => resetLightingParam('localLightIntensity')}
          />
          <SliderField
            label="Отражённый свет"
            value={lighting.ssgiBounceStrength ?? 0}
            defaultValue={baseline.ssgiBounceStrength ?? 0}
            paramId="lighting.ssgiBounceStrength"
            min={0}
            max={1}
            step={0.05}
            onBeginBatch={beginHistoryBatch}
            onEndBatch={endHistoryBatch}
            onChange={(ssgiBounceStrength) => updateLighting({ ssgiBounceStrength })}
            onReset={() => resetLightingParam('ssgiBounceStrength')}
          />
          <SliderField
            label="Воздушная дымка"
            value={lighting.atmosphereStrength ?? 0}
            defaultValue={baseline.atmosphereStrength ?? 0}
            paramId="lighting.atmosphereStrength"
            min={0}
            max={1}
            step={0.05}
            onBeginBatch={beginHistoryBatch}
            onEndBatch={endHistoryBatch}
            onChange={(atmosphereStrength) => updateLighting({ atmosphereStrength })}
            onReset={() => resetLightingParam('atmosphereStrength')}
          />
          {(lighting.atmosphereStrength ?? 0) > 0.005 && (
            <ColorField
              label="Цвет воздушной дымки"
              value={lighting.atmosphereColor ?? '#6d84b8'}
              defaultValue={baseline.atmosphereColor ?? '#6d84b8'}
              paramId="lighting.atmosphereColor"
              onChange={(atmosphereColor) => updateLighting({ atmosphereColor })}
              onReset={() => resetLightingParam('atmosphereColor')}
            />
          )}
        </div>
      </CollapsibleLightingGroup>

      {/* Reset Action */}
      <section className="p-4">
        <button
          type="button"
          disabled={!anyLightingModified}
          onClick={() => {
            const {
              handPaintStrength: _hp,
              handPaintStyle: _hps,
              foliageTranslucency: _ft,
              ...restBaseline
            } = baseline;
            updateLighting(restBaseline);
          }}
          className="w-full flex items-center justify-center gap-1.5 h-9 rounded-lg text-[14px] font-medium bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#f3f5f8] transition-colors duration-150 disabled:opacity-35 cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" strokeWidth={1.6} />
          <span>Сбросить освещение</span>
        </button>
      </section>
    </div>
  );
});
