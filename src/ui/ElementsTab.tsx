import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Eye,
  EyeOff,
  Copy,
  Trash2,
  RotateCcw,
  ChevronRight,
  ChevronDown,
  Palette,
  X,
  Box,
  Folder,
  FolderOpen,
  Layers,
  Ungroup,
  Pencil,
  Check,
  Pentagon,
  Plus,
  ArrowUpFromLine,
  Trees,
} from 'lucide-react';
import {
  ARCH_DETAIL_VARIANTS,
  DEFAULT_DEFORM,
  DEFAULT_PALETTE,
  ELEMENT_CATEGORIES,
  FOLIAGE_EXCLUSION_SHAPES,
  FOLIAGE_SCATTER_TREE_SHAPES,
  IVY_GROWTH_DIRECTIONS,
  IVY_TARGET_SIDES,
  IVY_TARGET_ZONES,
  MATERIAL_SLOT_LABELS,
  MATERIAL_SLOT_NAMES,
  PROFILE_SWEEP_PRESETS,
  type ArchDetailParams,
  type ArchDetailVariant,
  type BlueprintElement,
  type ChamferBlockParams,
  type DeformConfig,
  type ElementCategory,
  type ElementGroup,
  type ElementOverride,
  type FlowerBedParams,
  type FoliageExclusionShape,
  type FoliageScatterParams,
  type FoliageScatterTreeShape,
  type IvyGrowthDirection,
  type IvyScatterParams,
  type IvyTargetSide,
  type IvyTargetZone,
  type MaterialSlotName,
  type PolygonMeshParams,
  type ProfileSweepParams,
  type ProfileSweepPreset,
  type StylizedBushParams,
  type StylizedTreeParams,
  type Vec3,
} from '../types/blueprint';
import { isElementVisibleAtDetail } from '../engine/DetailResolver';
import { extrudePolygonTopFace } from '../engine/geometry/polygonMesh';
import {
  collectAllGroupMemberIds,
  findLowestCommonAncestorGroup,
  getElementGroupChainIds,
  isCategoryGroupId,
  resolveEffectiveGroups,
} from '../engine/groupTransform';
import { getPrimaryMaterialSlot, useStudioStore } from '../store/studioStore';
import { QuickAddMenu } from './QuickAddMenu';
import { PolygonEditorPanel } from './PolygonEditorPanel';
import { ParamResetButton, isParamModified } from './ParamResetButton';
import { EditableNumber } from './EditableNumber';

const CATEGORY_META: Record<ElementCategory, { full: string; dot: string }> = {
  structure: { full: 'Конструкция', dot: '#9aa3b2' },
  opening: { full: 'Проёмы', dot: '#c49a5c' },
  trim: { full: 'Декор', dot: '#7b8ea8' },
  support: { full: 'Опоры', dot: '#757985' },
  foliage: { full: 'Растительность', dot: '#5d9e77' },
  prop: { full: 'Пропсы', dot: '#b37d6b' },
};

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

function formatNum(n: number, digits = 2): string {
  const fixed = Number(n.toFixed(digits));
  return Object.is(fixed, -0) ? '0' : String(fixed);
}

function addVec3(a: Vec3, b?: Vec3): Vec3 {
  if (!b) return [a[0], a[1], a[2]];
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function mulVec3(a: Vec3, b?: Vec3): Vec3 {
  if (!b) return [a[0], a[1], a[2]];
  return [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
}

interface OutlinerElementItem {
  id: string;
  name: string;
  baseName: string;
  type: BlueprintElement['type'];
  category: ElementCategory;
  baseCategory: ElementCategory;
  materialSlot: MaterialSlotName | null;
  baseMaterialSlot: MaterialSlotName | null;
  hasMaterialSlotOverride: boolean;
  materialLabel: string;
  materialSwatch: string;
  groupId?: string;
  minDetail: number;
  baseMinDetail: number;
  maxDetail?: number;
  isHidden: boolean;
  basePosition: Vec3;
  baseRotation: Vec3;
  baseScale: Vec3;
  positionDelta?: Vec3;
  rotationDelta?: Vec3;
  scaleMult?: Vec3;
  effectivePosition: Vec3;
  effectiveRotation: Vec3;
  effectiveScale: Vec3;
  baseDeform?: Partial<DeformConfig>;
  deformOverride?: Partial<DeformConfig>;
  baseParams: Record<string, unknown>;
  effectiveParams: Record<string, unknown>;
  paramsPatch?: Record<string, unknown>;
}

const ARCH_DETAIL_VARIANT_LABELS: Record<ArchDetailVariant, string> = {
  corbel: 'Кронштейн',
  shutter: 'Ставни',
  awning: 'Навес',
  wall_lantern: 'Настенный фонарь',
  quoin_column: 'Угловая кладка',
  roof_crest: 'Коньковый гребень',
  catenary_chain: 'Цепь / гирлянда',
  ivy_vine: 'Вьющийся плющ',
};

const PROFILE_SWEEP_PRESET_LABELS: Record<ProfileSweepPreset, string> = {
  bevel_rect: 'Прямоугольник с фаской',
  cornice: 'Карниз',
  arch_rib: 'Ребро арки',
  molding: 'Молдинг',
  octagon: 'Восьмиугольник',
  custom: 'Свой контур',
};

const FOLIAGE_SCATTER_SHAPE_LABELS: Record<FoliageScatterTreeShape, string> = {
  round: 'Округлые',
  layered: 'Ярусные',
  cypress: 'Кипарис',
  branching: 'Ветвистые',
};

const FOLIAGE_EXCLUSION_SHAPE_LABELS: Record<FoliageExclusionShape, string> = {
  circle: 'Круг',
  ellipse: 'Овал',
  box: 'Контур',
};

const IVY_ZONE_LABELS: Record<IvyTargetZone, string> = {
  walls: 'Стены',
  roof: 'Крыша',
  stone: 'Камень',
  wood: 'Дерево',
  all: 'Всё здание',
};

const IVY_SIDE_LABELS: Record<IvyTargetSide, string> = {
  front: 'Фасад',
  rear: 'Тыл',
  left: 'Лево',
  right: 'Право',
  top: 'Верх',
};

const IVY_GROWTH_LABELS: Record<IvyGrowthDirection, string> = {
  up: 'Вверх',
  down: 'Вниз',
  spread: 'Очагами',
};

const STYLIZED_TREE_SHAPE_LABELS: Record<StylizedTreeParams['shape'], string> = {
  round: 'Круглая',
  layered: 'Ярусная',
  cypress: 'Кипарис',
  branching: 'Ветвистая',
};

const NON_CONVERTIBLE_TO_POLYGON = new Set<BlueprintElement['type']>([
  'polygon_mesh',
  'glb_mesh',
  'energy_vfx',
  'water_surface',
  'light_glow',
  'particle_vfx',
  'foliage_scatter',
  'ivy_scatter',
]);

const STYLIZED_SILHOUETTE_VALUES: Partial<DeformConfig> = {
  taper: 0.14,
  flare: 0.10,
  bulge: 0.08,
  bendX: 0.03,
  bendZ: 0,
  leanX: 0.02,
  leanZ: 0,
  sag: 0.06,
  twist: 0,
  jitter: 0.015,
};

const STRICT_SILHOUETTE_VALUES: Partial<DeformConfig> = {
  taper: 0,
  flare: 0,
  bulge: 0,
  bendX: 0,
  bendZ: 0,
  leanX: 0,
  leanZ: 0,
  sag: 0,
  twist: 0,
  jitter: 0,
};

interface DeformSliderSpec {
  key: keyof DeformConfig;
  label: string;
  min: number;
  max: number;
  step: number;
}

const BUILDING_DEFORM_SLIDERS: DeformSliderSpec[] = [
  { key: 'taper', label: 'Расширение верха', min: -0.4, max: 0.5, step: 0.02 },
  { key: 'flare', label: 'Расклешение скатов', min: -0.35, max: 0.45, step: 0.02 },
  { key: 'bulge', label: 'Выпуклость / талия', min: -0.35, max: 0.4, step: 0.02 },
  { key: 'sag', label: 'Прогиб коньков', min: -0.3, max: 0.4, step: 0.02 },
  { key: 'bendX', label: 'Изгиб X', min: -0.35, max: 0.35, step: 0.02 },
  { key: 'bendZ', label: 'Изгиб Z', min: -0.35, max: 0.35, step: 0.02 },
  { key: 'leanX', label: 'Наклон X', min: -0.25, max: 0.25, step: 0.01 },
  { key: 'leanZ', label: 'Наклон Z', min: -0.25, max: 0.25, step: 0.01 },
  { key: 'jitter', label: 'Ручная неровность', min: 0, max: 0.08, step: 0.005 },
];

const ELEMENT_DEFORM_SLIDERS: DeformSliderSpec[] = [
  { key: 'taper', label: 'Сужение / расширение', min: -0.5, max: 0.6, step: 0.02 },
  { key: 'flare', label: 'Расклешение', min: -0.4, max: 0.5, step: 0.02 },
  { key: 'bulge', label: 'Выпуклость', min: -0.4, max: 0.5, step: 0.02 },
  { key: 'sag', label: 'Прогиб середины', min: -0.4, max: 0.5, step: 0.02 },
  { key: 'bendX', label: 'Изгиб X', min: -0.45, max: 0.45, step: 0.02 },
  { key: 'bendZ', label: 'Изгиб Z', min: -0.45, max: 0.45, step: 0.02 },
  { key: 'leanX', label: 'Наклон X', min: -0.3, max: 0.3, step: 0.02 },
  { key: 'jitter', label: 'Живость', min: 0, max: 0.1, step: 0.005 },
];

const BuildingDeformPanel: React.FC = React.memo(() => {
  const [open, setOpen] = useState(false);
  const blueprintDeform = useStudioStore((s) => s.blueprint?.defaultDeform);
  const studioDeform = useStudioStore((s) => s.studioState?.buildingDeform);
  const updateBuildingDeform = useStudioStore((s) => s.updateBuildingDeform);
  const resetBuildingDeformParam = useStudioStore((s) => s.resetBuildingDeformParam);
  const resetBuildingDeform = useStudioStore((s) => s.resetBuildingDeform);
  const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
  const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);

  const baseline = useMemo<DeformConfig>(
    () => ({ ...DEFAULT_DEFORM, ...(blueprintDeform ?? {}) }),
    [blueprintDeform],
  );
  const current = useMemo<DeformConfig>(
    () => ({ ...baseline, ...(studioDeform ?? {}) }),
    [baseline, studioDeform],
  );

  const anyModified = BUILDING_DEFORM_SLIDERS.some((s) =>
    isParamModified(current[s.key] as number, baseline[s.key] as number, 0.002),
  );
  const isActive = BUILDING_DEFORM_SLIDERS.some((s) => Math.abs(current[s.key] as number) > 1e-4);

  return (
    <div className="border-b border-white/[0.08] shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-3 h-8 text-[13px] font-medium text-[#f3f5f8] hover:text-[#f3f5f8] hover:bg-white/[0.03] transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-1.5">
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.6} />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.6} />
          )}
          <span>Силуэт здания (изгибы)</span>
        </span>
        {isActive && (
          <span className="text-[13px] text-[#4d88ff]">вкл</span>
        )}
      </button>

      {open && (
        <div className="px-3 pb-3 pt-1 space-y-2.5">
          <button
            type="button"
            role="switch"
            aria-checked={isActive}
            onClick={() =>
              updateBuildingDeform(
                isActive ? STRICT_SILHOUETTE_VALUES : STYLIZED_SILHOUETTE_VALUES,
              )
            }
            className="w-full flex items-center justify-between gap-2 h-8 px-2.5 rounded-lg bg-[#111317] border border-white/[0.08] hover:border-white/[0.16] transition-colors cursor-pointer"
          >
            <span className="text-[13px] font-medium text-[#f3f5f8]">
              Стилизованный силуэт
            </span>
            <span
              className={`w-8 h-4.5 rounded-full p-0.5 transition-colors flex items-center ${
                isActive ? 'bg-[#4d88ff] justify-end' : 'bg-[#2a2d36] justify-start'
              }`}
            >
              <span className="w-3.5 h-3.5 rounded-full bg-white shadow-sm" />
            </span>
          </button>

          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            {BUILDING_DEFORM_SLIDERS.map((s) => {
              const val = current[s.key] as number;
              const def = baseline[s.key] as number;
              const mod = isParamModified(val, def, 0.002);
              const pct = ((val - s.min) / (s.max - s.min)) * 100;
              return (
                <div key={s.key} className="space-y-1">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-[#9aa3b2] truncate">{s.label}</span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <EditableNumber
                        value={val}
                        min={s.min}
                        max={s.max}
                        step={s.step}
                        decimals={s.step < 0.01 ? 3 : 2}
                        onChange={(nextVal) =>
                          updateBuildingDeform({ [s.key]: nextVal } as Partial<DeformConfig>)
                        }
                        ariaLabel={s.label}
                        widthClass="w-11"
                        textClassName="text-[13px] text-[#f3f5f8]"
                      />
                      <ParamResetButton
                        modified={mod}
                        onReset={() => resetBuildingDeformParam(s.key)}
                        label={s.label}
                        defaultLabel={def.toFixed(2)}
                        paramId={`buildingDeform.${s.key}`}
                      />
                    </div>
                  </div>
                  <input
                    type="range"
                    min={s.min}
                    max={s.max}
                    step={s.step}
                    value={val}
                    style={{ '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties}
                    onPointerDown={beginHistoryBatch}
                    onPointerUp={endHistoryBatch}
                    onBlur={endHistoryBatch}
                    onChange={(e) =>
                      updateBuildingDeform({ [s.key]: parseFloat(e.target.value) } as Partial<DeformConfig>)
                    }
                    className="studio-slider w-full"
                  />
                </div>
              );
            })}
          </div>

          {anyModified && (
            <button
              type="button"
              onClick={resetBuildingDeform}
              className="w-full flex items-center justify-center gap-1 h-7 rounded-md text-[13px] bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" strokeWidth={1.5} />
              <span>Сбросить силуэт</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
});

interface Vec3RowProps {
  label: string;
  values: Vec3;
  nudgeStep?: number;
  decimals?: number;
  unit?: string;
  axisModified?: [boolean, boolean, boolean];
  axisDefaultLabels?: [string, string, string];
  paramPrefix?: string;
  onChange: (next: Vec3) => void;
  onResetAxis?: (axis: 0 | 1 | 2) => void;
}

const AxisNumberInput: React.FC<{
  value: number;
  nudgeStep: number;
  decimals: number;
  ariaLabel: string;
  onChange: (next: number) => void;
}> = React.memo(({ value, nudgeStep, decimals, ariaLabel, onChange }) => {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => formatNum(value, decimals));
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (!focused) {
      setDraft(formatNum(value, decimals));
    }
  }, [value, decimals, focused]);

  const parseDraft = (raw: string): number | null => {
    const normalized = raw.trim().replace(',', '.');
    if (!normalized || normalized === '-' || normalized === '.' || normalized === '-.') {
      return null;
    }
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  };

  const commitDraft = () => {
    const parsed = parseDraft(draft);
    if (parsed !== null) {
      if (Math.abs(parsed - value) > 1e-6) {
        onChange(parsed);
      }
      setDraft(formatNum(parsed, decimals));
    } else {
      setDraft(formatNum(value, decimals));
    }
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      value={focused ? draft : formatNum(value, decimals)}
      onFocus={(e) => {
        cancelledRef.current = false;
        setFocused(true);
        setDraft(formatNum(value, decimals));
        e.currentTarget.select();
      }}
      onChange={(e) => {
        setDraft(e.target.value);
      }}
      onBlur={() => {
        setFocused(false);
        if (cancelledRef.current) {
          cancelledRef.current = false;
          setDraft(formatNum(value, decimals));
          return;
        }
        commitDraft();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitDraft();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancelledRef.current = true;
          setDraft(formatNum(value, decimals));
          e.currentTarget.blur();
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
          const dir = e.key === 'ArrowUp' ? 1 : -1;
          const base = parseDraft(draft) ?? value;
          const next = Number((base + dir * nudgeStep * mult).toFixed(4));
          setDraft(formatNum(next, decimals));
          onChange(next);
        }
      }}
      className="w-full min-w-0 bg-transparent text-[13px] tabular-nums text-[#f3f5f8] tabular-nums outline-none"
    />
  );
});

const Vec3Row: React.FC<Vec3RowProps> = React.memo(
  ({
    label,
    values,
    nudgeStep = 0.05,
    decimals = 3,
    unit,
    axisModified,
    axisDefaultLabels,
    paramPrefix,
    onChange,
    onResetAxis,
  }) => {
    const axes: Array<{ idx: 0 | 1 | 2; axis: string; accent: string }> = [
      { idx: 0, axis: 'X', accent: 'text-[#c97078]' },
      { idx: 1, axis: 'Y', accent: 'text-[#62a87c]' },
      { idx: 2, axis: 'Z', accent: 'text-[#6694d4]' },
    ];

    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[13px] text-[#9aa3b2]">{label}</span>
          {unit && <span className="text-[13px] tabular-nums text-[#9aa3b2]">{unit}</span>}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {axes.map(({ idx, axis, accent }) => {
            const mod = Boolean(axisModified?.[idx]);
            const defLbl = axisDefaultLabels?.[idx];
            return (
              <label
                key={axis}
                className="flex items-center gap-1 h-7 px-1.5 rounded-md bg-[#111317] border border-white/[0.08] focus-within:border-[#4d88ff] transition-colors"
              >
                <span
                  onDoubleClick={(e) => {
                    if (mod && onResetAxis) {
                      e.preventDefault();
                      onResetAxis(idx);
                    }
                  }}
                  title={
                    mod && defLbl
                      ? `Двойной клик: сбросить ${label} ${axis} к ${defLbl}`
                      : undefined
                  }
                  className={`text-[13px] tabular-nums font-medium select-none shrink-0 ${accent} ${
                    mod ? 'cursor-pointer' : ''
                  }`}
                >
                  {axis}
                </span>
                <AxisNumberInput
                  value={values[idx]}
                  nudgeStep={nudgeStep}
                  decimals={decimals}
                  ariaLabel={`${label} ${axis}`}
                  onChange={(parsed) => {
                    const next: Vec3 = [values[0], values[1], values[2]];
                    next[idx] = parsed;
                    onChange(next);
                  }}
                />
                {onResetAxis && (
                  <ParamResetButton
                    modified={mod}
                    onReset={() => onResetAxis(idx)}
                    label={`${label} ${axis}`}
                    defaultLabel={defLbl}
                    paramId={paramPrefix ? `${paramPrefix}.${axis.toLowerCase()}` : undefined}
                  />
                )}
              </label>
            );
          })}
        </div>
      </div>
    );
  },
);

interface OutlinerRowProps {
  id: string;
  name: string;
  category: ElementCategory;
  materialLabel: string;
  materialSwatch: string;
  minDetail: number;
  isSelected: boolean;
  isGroupHighlighted?: boolean;
  isHovered: boolean;
  isHidden: boolean;
  visibleByDetail: boolean;
  indented?: boolean;
  onSelect: (id: string, modifiers: { shiftKey: boolean; ctrlKey: boolean }) => void;
  onHover: (id: string | null) => void;
  onToggleVisibility: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
}

const OutlinerRow: React.FC<OutlinerRowProps> = React.memo(
  ({
    id,
    name,
    category,
    materialLabel,
    materialSwatch,
    minDetail,
    isSelected,
    isGroupHighlighted = false,
    isHovered,
    isHidden,
    visibleByDetail,
    indented = false,
    onSelect,
    onHover,
    onToggleVisibility,
    onDuplicate,
    onDelete,
  }) => {
    const catMeta = CATEGORY_META[category];
    const showActions = isSelected || isHovered || isHidden;

    return (
      <div
        onClick={(e) => {
          const ctrlKey = e.ctrlKey || e.metaKey;
          if (e.shiftKey || ctrlKey) e.preventDefault();
          onSelect(id, { shiftKey: e.shiftKey, ctrlKey });
        }}
        onMouseEnter={() => onHover(id)}
        onMouseLeave={() => onHover(null)}
        className={`flex items-center gap-2 h-8 ${indented ? 'pl-4 pr-2' : 'px-2'} rounded-lg text-[13px] cursor-pointer select-none transition-colors ${
          isSelected
            ? 'bg-[#272c36] text-[#f3f5f8] ring-1 ring-inset ring-[#4d88ff]/40'
            : isGroupHighlighted
              ? 'bg-[#4d88ff]/[0.09] text-[#dce4f5]'
              : isHovered
                ? 'bg-white/[0.04] text-[#f3f5f8]'
                : 'text-[#9aa3b2] hover:bg-white/[0.03] hover:text-[#f3f5f8]'
        } ${isHidden || !visibleByDetail ? 'opacity-50' : ''}`}
      >
        <span
          className="w-2.5 h-2.5 rounded-[3px] ring-1 ring-inset ring-white/20 shrink-0"
          style={{ backgroundColor: materialSwatch }}
          title={`Материал: ${materialLabel} · ${catMeta.full}`}
        />

        <span className="flex-1 truncate leading-none">{name}</span>

        {minDetail > 0 && (
          <span
            className="text-[13px] tabular-nums text-[#9aa3b2] shrink-0"
            title={`Появляется при детализации ≥ ${minDetail}%`}
          >
            ≥{minDetail}%
          </span>
        )}

        {/* Mount Lucide SVG icons only when active/hovered/hidden: 0 SVG overhead on idle rows */}
        {showActions && (
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleVisibility(id);
              }}
              className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-white/[0.06] cursor-pointer"
              title={isHidden ? 'Показать (H)' : 'Скрыть (H)'}
              aria-label={isHidden ? 'Показать элемент' : 'Скрыть элемент'}
            >
              {isHidden ? (
                <EyeOff className="w-3.5 h-3.5 text-[#e5a93c]" strokeWidth={1.5} />
              ) : (
                <Eye className="w-3.5 h-3.5" strokeWidth={1.5} />
              )}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDuplicate(id);
              }}
              className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-white/[0.06] cursor-pointer"
              title="Дублировать (Ctrl+J / Ctrl+D)"
              aria-label="Дублировать элемент"
            >
              <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(id);
              }}
              className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#e05d5d] hover:bg-white/[0.06] cursor-pointer"
              title="Удалить (Del)"
              aria-label="Удалить элемент"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </div>
        )}
      </div>
    );
  },
);

const SelectedGroupPanel: React.FC<{
  group: ElementGroup;
  totalMemberCount: number;
  parentGroup?: ElementGroup | null;
  primaryMaterial: { slot: MaterialSlotName | null; label: string; swatch: string; mixed: boolean };
  getSlotLabel: (slot: MaterialSlotName) => string;
}> = React.memo(({ group, totalMemberCount, parentGroup, primaryMaterial, getSlotLabel }) => {
  const renameGroup = useStudioStore((s) => s.renameGroup);
  const setGroupEffectiveTransform = useStudioStore((s) => s.setGroupEffectiveTransform);
  const resetGroupTransform = useStudioStore((s) => s.resetGroupTransform);
  const resetGroupTransformAxis = useStudioStore((s) => s.resetGroupTransformAxis);
  const setGroupMaterialSlot = useStudioStore((s) => s.setGroupMaterialSlot);
  const ungroup = useStudioStore((s) => s.ungroup);
  const setActiveTab = useStudioStore((s) => s.setActiveTab);
  const setSelectedGroup = useStudioStore((s) => s.setSelectedGroup);

  const isCategory = group.source === 'category' || isCategoryGroupId(group.id);
  const kindLabel = isCategory ? 'Категория' : group.parentGroupId ? 'Подгруппа' : 'Группа';

  const [nameDraft, setNameDraft] = useState(group.name);
  const nameCancelRef = useRef(false);
  useEffect(() => {
    setNameDraft(group.name);
  }, [group.id, group.name]);

  const posDelta = group.positionDelta ?? [0, 0, 0];
  const rotDelta = group.rotationDelta ?? [0, 0, 0];
  const sclMult = group.scaleMult ?? [1, 1, 1];
  const effPos: Vec3 = [
    group.pivot[0] + posDelta[0],
    group.pivot[1] + posDelta[1],
    group.pivot[2] + posDelta[2],
  ];

  const posModified: [boolean, boolean, boolean] = [
    isParamModified(posDelta[0], 0, 1e-3),
    isParamModified(posDelta[1], 0, 1e-3),
    isParamModified(posDelta[2], 0, 1e-3),
  ];
  const rotModified: [boolean, boolean, boolean] = [
    isParamModified(rotDelta[0], 0, 1e-3),
    isParamModified(rotDelta[1], 0, 1e-3),
    isParamModified(rotDelta[2], 0, 1e-3),
  ];
  const scaleModified: [boolean, boolean, boolean] = [
    isParamModified(sclMult[0], 1, 1e-3),
    isParamModified(sclMult[1], 1, 1e-3),
    isParamModified(sclMult[2], 1, 1e-3),
  ];
  const anyTransformModified =
    posModified.some(Boolean) || rotModified.some(Boolean) || scaleModified.some(Boolean);

  return (
    <div className="border-t border-white/[0.08] bg-[#181b21] p-3 space-y-3 shrink-0 max-h-[54%] overflow-y-auto">
      {parentGroup && (
        <button
          type="button"
          onClick={() => setSelectedGroup(parentGroup.id)}
          className="w-full flex items-center justify-between gap-2 h-6 px-2 rounded-md bg-[#4d88ff]/[0.10] hover:bg-[#4d88ff]/[0.16] border border-[#4d88ff]/25 text-[13px] text-[#a6c4fa] transition-colors cursor-pointer"
          title="Выбрать родительскую группу целиком"
        >
          <span className="flex items-center gap-1.5 truncate">
            <Folder className="w-3 h-3 shrink-0" strokeWidth={1.6} />
            <span className="truncate">Внутри «{parentGroup.name}»</span>
          </span>
          <span className="shrink-0 font-medium text-[#dce8ff]">Родитель</span>
        </button>
      )}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {isCategory ? (
              <Folder className="w-3.5 h-3.5 text-[#4d88ff] shrink-0" strokeWidth={1.6} />
            ) : (
              <Layers className="w-3.5 h-3.5 text-[#4d88ff] shrink-0" strokeWidth={1.6} />
            )}
            <input
              type="text"
              value={nameDraft}
              onFocus={() => {
                nameCancelRef.current = false;
              }}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={() => {
                if (nameCancelRef.current) {
                  nameCancelRef.current = false;
                  setNameDraft(group.name);
                  return;
                }
                if (nameDraft.trim()) renameGroup(group.id, nameDraft);
                else setNameDraft(group.name);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (nameDraft.trim()) renameGroup(group.id, nameDraft);
                  e.currentTarget.blur();
                } else if (e.key === 'Escape') {
                  nameCancelRef.current = true;
                  setNameDraft(group.name);
                  e.currentTarget.blur();
                }
              }}
              aria-label="Название группы"
              className="w-full min-w-0 bg-transparent text-[13px] font-medium text-[#f3f5f8] border-b border-transparent focus:border-[#4d88ff] outline-none pb-0.5"
            />
          </div>
          <div className="flex items-center gap-1.5 mt-0.5 text-[13px] tabular-nums text-[#9aa3b2]">
            <span className="text-[#9aa3b2]">{kindLabel}</span>
            <span>·</span>
            <span>{totalMemberCount} эл.</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1 text-[#f3f5f8] font-sans truncate">
              <span
                className="w-2 h-2 rounded-full ring-1 ring-inset ring-white/25 shrink-0"
                style={{ backgroundColor: primaryMaterial.swatch }}
              />
              <span className="truncate">{primaryMaterial.label}</span>
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('materials')}
            className="flex items-center gap-1.5 h-7 px-2 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] font-medium text-[#f3f5f8] transition-colors cursor-pointer"
            title="Общий материал для всей группы"
          >
            <Palette className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.5} />
            <span>Материал</span>
          </button>
          {!isCategory && (
            <button
              type="button"
              onClick={() => ungroup(group.id)}
              className="h-7 w-7 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors cursor-pointer"
              title="Разгруппировать (Ctrl+Shift+G)"
              aria-label="Разгруппировать"
            >
              <Ungroup className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          )}
        </div>
      </div>

      {/* Group material slot badge + reassignment */}
      <label className="flex items-center justify-between gap-2 text-[13px]">
        <span className="flex items-center gap-1.5 text-[#9aa3b2] shrink-0">
          <span
            className="w-2.5 h-2.5 rounded-[3px] ring-1 ring-inset ring-white/25 shrink-0"
            style={{ backgroundColor: primaryMaterial.swatch }}
          />
          <span>Материал группы</span>
        </span>
        <select
          value={primaryMaterial.mixed ? '' : (primaryMaterial.slot ?? '')}
          onChange={(e) => {
            const next = e.target.value as MaterialSlotName;
            if (next) setGroupMaterialSlot(group.id, next);
          }}
          className="h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff] max-w-[160px]"
          aria-label="Назначить материал группе"
        >
          {primaryMaterial.mixed && (
            <option value="" className="bg-[#181b21] text-[#9aa3b2]">
              Смешанные…
            </option>
          )}
          {MATERIAL_SLOT_NAMES.map((slot) => (
            <option key={slot} value={slot} className="bg-[#181b21] text-[#f3f5f8]">
              {getSlotLabel(slot)}
            </option>
          ))}
        </select>
      </label>

      <div className="space-y-2.5 pt-2.5 border-t border-white/[0.08]">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-medium text-[#f3f5f8]">Трансформация группы</span>
          <button
            type="button"
            disabled={!anyTransformModified}
            onClick={() => resetGroupTransform(group.id)}
            className="flex items-center gap-1 text-[13px] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer"
            title="Сбросить смещение, поворот и масштаб группы"
          >
            <RotateCcw className="w-3 h-3" strokeWidth={1.6} />
            <span>Сбросить</span>
          </button>
        </div>

        <Vec3Row
          label="Позиция"
          unit="кл."
          values={effPos}
          nudgeStep={0.05}
          decimals={3}
          axisModified={posModified}
          axisDefaultLabels={[
            formatNum(group.pivot[0], 2),
            formatNum(group.pivot[1], 2),
            formatNum(group.pivot[2], 2),
          ]}
          paramPrefix="group.position"
          onChange={(position) => setGroupEffectiveTransform(group.id, { position })}
          onResetAxis={(axis) => resetGroupTransformAxis(group.id, 'positionDelta', axis)}
        />

        <Vec3Row
          label="Поворот"
          unit="°"
          values={[
            rotDelta[0] * RAD_TO_DEG,
            rotDelta[1] * RAD_TO_DEG,
            rotDelta[2] * RAD_TO_DEG,
          ]}
          nudgeStep={1}
          decimals={2}
          axisModified={rotModified}
          axisDefaultLabels={['0°', '0°', '0°']}
          paramPrefix="group.rotation"
          onChange={(deg) =>
            setGroupEffectiveTransform(group.id, {
              rotation: [deg[0] * DEG_TO_RAD, deg[1] * DEG_TO_RAD, deg[2] * DEG_TO_RAD],
            })
          }
          onResetAxis={(axis) => resetGroupTransformAxis(group.id, 'rotationDelta', axis)}
        />

        <Vec3Row
          label="Масштаб"
          unit="×"
          values={sclMult}
          nudgeStep={0.05}
          decimals={3}
          axisModified={scaleModified}
          axisDefaultLabels={['1', '1', '1']}
          paramPrefix="group.scale"
          onChange={(scale) => setGroupEffectiveTransform(group.id, { scale })}
          onResetAxis={(axis) => resetGroupTransformAxis(group.id, 'scaleMult', axis)}
        />
      </div>
    </div>
  );
});

const SelectedElementPanel: React.FC<{
  selectedElement: OutlinerElementItem | null;
  parentGroup?: ElementGroup | null;
  getSlotLabel: (slot: MaterialSlotName) => string;
}> = React.memo(
  ({ selectedElement, parentGroup, getSlotLabel }) => {
    const applyElementOverride = useStudioStore((s) => s.applyElementOverride);
    const setElementEffectiveTransform = useStudioStore((s) => s.setElementEffectiveTransform);
    const resetElementTransform = useStudioStore((s) => s.resetElementTransform);
    const resetElementTransformAxis = useStudioStore((s) => s.resetElementTransformAxis);
    const resetElementOverrideField = useStudioStore((s) => s.resetElementOverrideField);
    const setElementMaterialSlot = useStudioStore((s) => s.setElementMaterialSlot);
    const updateElementDeform = useStudioStore((s) => s.updateElementDeform);
    const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
    const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);
    const setActiveTab = useStudioStore((s) => s.setActiveTab);
    const setSelectedGroup = useStudioStore((s) => s.setSelectedGroup);
    const convertElementToPolygonMesh = useStudioStore((s) => s.convertElementToPolygonMesh);
    const bakeFoliageScatterToElements = useStudioStore((s) => s.bakeFoliageScatterToElements);
    const [deformOpen, setDeformOpen] = useState(false);
    const [vertsExpanded, setVertsExpanded] = useState(false);

    const patchElementParams = useCallback(
      (patch: Record<string, unknown>, opts?: { recordHistory?: boolean }) => {
        if (!selectedElement) return;
        const nextPatch: Record<string, unknown> = {
          ...(selectedElement.paramsPatch ?? {}),
          ...patch,
        };
        applyElementOverride(selectedElement.id, { paramsPatch: nextPatch }, opts);
      },
      [selectedElement, applyElementOverride],
    );

    const resetElementParamKey = useCallback(
      (key: string) => {
        if (!selectedElement) return;
        const nextPatch: Record<string, unknown> = {
          ...(selectedElement.paramsPatch ?? {}),
        };
        delete nextPatch[key];
        applyElementOverride(selectedElement.id, {
          paramsPatch: Object.keys(nextPatch).length > 0 ? nextPatch : undefined,
        });
      },
      [selectedElement, applyElementOverride],
    );

    const nameModified = selectedElement
      ? selectedElement.name !== selectedElement.baseName
      : false;
    const categoryModified = selectedElement
      ? isParamModified(selectedElement.category, selectedElement.baseCategory)
      : false;
    const minDetailModified = selectedElement
      ? isParamModified(selectedElement.minDetail, selectedElement.baseMinDetail, 0.5)
      : false;

    const posDelta = selectedElement?.positionDelta ?? [0, 0, 0];
    const rotDelta = selectedElement?.rotationDelta ?? [0, 0, 0];
    const sclMult = selectedElement?.scaleMult ?? [1, 1, 1];

    const posModified: [boolean, boolean, boolean] = [
      isParamModified(posDelta[0], 0, 1e-3),
      isParamModified(posDelta[1], 0, 1e-3),
      isParamModified(posDelta[2], 0, 1e-3),
    ];
    const rotModified: [boolean, boolean, boolean] = [
      isParamModified(rotDelta[0], 0, 1e-3),
      isParamModified(rotDelta[1], 0, 1e-3),
      isParamModified(rotDelta[2], 0, 1e-3),
    ];
    const scaleModified: [boolean, boolean, boolean] = [
      isParamModified(sclMult[0], 1, 1e-3),
      isParamModified(sclMult[1], 1, 1e-3),
      isParamModified(sclMult[2], 1, 1e-3),
    ];
    const anyTransformModified =
      posModified.some(Boolean) || rotModified.some(Boolean) || scaleModified.some(Boolean);

    return (
      <div className="border-t border-white/[0.08] bg-[#181b21] p-3 space-y-3 shrink-0 max-h-[54%] overflow-y-auto">
        {!selectedElement ? (
          <div className="flex items-center gap-2 py-2 text-[13px] text-[#9aa3b2]">
            <Box className="w-4 h-4 shrink-0" strokeWidth={1.5} />
            <span>Клик: выбрать · Ctrl+Клик: мультивыбор · Shift+Клик: диапазон · Ctrl+G: группа</span>
          </div>
        ) : (
          <>
            {parentGroup && (
              <button
                type="button"
                onClick={() => setSelectedGroup(parentGroup.id)}
                className="w-full flex items-center justify-between gap-2 h-6 px-2 rounded-md bg-[#4d88ff]/[0.10] hover:bg-[#4d88ff]/[0.16] border border-[#4d88ff]/25 text-[13px] text-[#a6c4fa] transition-colors cursor-pointer"
                title="Выбрать всю группу целиком"
              >
                <span className="flex items-center gap-1.5 truncate">
                  {parentGroup.source === 'category' || isCategoryGroupId(parentGroup.id) ? (
                    <Folder className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                  ) : (
                    <Layers className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                  )}
                  <span className="truncate">
                    {parentGroup.source === 'category' || isCategoryGroupId(parentGroup.id)
                      ? `В категории «${parentGroup.name}»`
                      : parentGroup.parentGroupId
                        ? `В подгруппе «${parentGroup.name}»`
                        : `В группе «${parentGroup.name}»`}
                  </span>
                </span>
                <span className="shrink-0 font-medium text-[#dce8ff]">Выбрать группу</span>
              </button>
            )}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={selectedElement.name}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v.trim()) {
                        applyElementOverride(selectedElement.id, {
                          name: v === selectedElement.baseName ? undefined : v,
                        });
                      }
                    }}
                    className="w-full min-w-0 bg-transparent text-[13px] font-medium text-[#f3f5f8] border-b border-transparent focus:border-[#4d88ff] outline-none pb-0.5"
                  />
                  <ParamResetButton
                    modified={nameModified}
                    onReset={() => resetElementOverrideField(selectedElement.id, 'name')}
                    label="Название"
                    defaultLabel={selectedElement.baseName}
                    paramId="element.name"
                  />
                </div>
                <div className="flex items-center gap-1.5 mt-0.5 text-[13px] tabular-nums text-[#9aa3b2]">
                  <span className="text-[#9aa3b2]">{selectedElement.type}</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1 text-[#f3f5f8] font-sans shrink-0">
                    <span
                      className="w-2 h-2 rounded-full ring-1 ring-inset ring-white/25 shrink-0"
                      style={{ backgroundColor: selectedElement.materialSwatch }}
                    />
                    <span>{selectedElement.materialLabel}</span>
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('materials')}
                className="flex items-center gap-1.5 h-7 px-2 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] font-medium text-[#f3f5f8] shrink-0 transition-colors cursor-pointer"
                title="Перейти к материалу элемента"
              >
                <Palette className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.5} />
                <span>Материал</span>
              </button>
            </div>

            {/* Direct material slot badge + reassignment */}
            {selectedElement.type !== 'energy_vfx' &&
              selectedElement.type !== 'water_surface' &&
              selectedElement.type !== 'light_glow' &&
              selectedElement.type !== 'particle_vfx' &&
              selectedElement.materialSlot && (
                <label className="flex items-center justify-between gap-2 text-[13px]">
                  <span className="flex items-center gap-1.5 text-[#9aa3b2] shrink-0">
                    <span
                      className="w-2.5 h-2.5 rounded-[3px] ring-1 ring-inset ring-white/25 shrink-0"
                      style={{ backgroundColor: selectedElement.materialSwatch }}
                    />
                    <span>Материал</span>
                    <ParamResetButton
                      modified={selectedElement.hasMaterialSlotOverride}
                      onReset={() => setElementMaterialSlot(selectedElement.id, null)}
                      label="Слот материала"
                      defaultLabel={
                        selectedElement.baseMaterialSlot
                          ? getSlotLabel(selectedElement.baseMaterialSlot)
                          : undefined
                      }
                      paramId="element.materialSlot"
                    />
                  </span>
                  <select
                    value={selectedElement.materialSlot}
                    onChange={(e) =>
                      setElementMaterialSlot(
                        selectedElement.id,
                        e.target.value as MaterialSlotName,
                      )
                    }
                    className="h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff] max-w-[160px]"
                    aria-label="Слот материала элемента"
                  >
                    {MATERIAL_SLOT_NAMES.map((slot) => (
                      <option key={slot} value={slot} className="bg-[#181b21] text-[#f3f5f8]">
                        {getSlotLabel(slot)}
                      </option>
                    ))}
                  </select>
                </label>
              )}

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1.5">
                <span className="flex items-center justify-between text-[13px]">
                  <span className="text-[#9aa3b2]">Категория</span>
                  <ParamResetButton
                    modified={categoryModified}
                    onReset={() => resetElementOverrideField(selectedElement.id, 'category')}
                    label="Категория"
                    defaultLabel={CATEGORY_META[selectedElement.baseCategory].full}
                    paramId="element.category"
                  />
                </span>
                <select
                  value={selectedElement.category}
                  onChange={(e) => {
                    const nextCat = e.target.value as ElementCategory;
                    applyElementOverride(selectedElement.id, {
                      category: nextCat === selectedElement.baseCategory ? undefined : nextCat,
                    });
                  }}
                  className="w-full h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff]"
                >
                  {ELEMENT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat} className="bg-[#181b21] text-[#f3f5f8]">
                      {CATEGORY_META[cat].full}
                    </option>
                  ))}
                </select>
              </label>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#9aa3b2] truncate">Мин. детализация</span>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <EditableNumber
                      value={selectedElement.minDetail}
                      min={0}
                      max={100}
                      step={5}
                      decimals={0}
                      suffix="%"
                      onChange={(nextDetail) => {
                        const rounded = Math.round(nextDetail);
                        applyElementOverride(selectedElement.id, {
                          minDetail:
                            rounded === selectedElement.baseMinDetail ? undefined : rounded,
                        });
                      }}
                      ariaLabel="Мин. детализация"
                      widthClass="w-11"
                    />
                    <ParamResetButton
                      modified={minDetailModified}
                      onReset={() => resetElementOverrideField(selectedElement.id, 'minDetail')}
                      label="Мин. детализация"
                      defaultLabel={`${selectedElement.baseMinDetail}%`}
                      paramId="element.minDetail"
                    />
                  </div>
                </div>
                <div className="h-7 flex items-center">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={selectedElement.minDetail}
                    style={{ '--slider-pct': `${selectedElement.minDetail}%` } as React.CSSProperties}
                    onPointerDown={beginHistoryBatch}
                    onPointerUp={endHistoryBatch}
                    onBlur={endHistoryBatch}
                    onChange={(e) => {
                      const nextDetail = Number(e.target.value);
                      applyElementOverride(selectedElement.id, {
                        minDetail:
                          nextDetail === selectedElement.baseMinDetail ? undefined : nextDetail,
                      });
                    }}
                    className="studio-slider w-full"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2.5 pt-3 border-t border-white/[0.08]">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium text-[#f3f5f8]">Трансформация</span>
                <button
                  type="button"
                  disabled={!anyTransformModified}
                  onClick={() => resetElementTransform(selectedElement.id)}
                  className="flex items-center gap-1 text-[13px] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer"
                  title="Сбросить смещение, поворот и масштаб"
                >
                  <RotateCcw className="w-3 h-3" strokeWidth={1.6} />
                  <span>Сбросить</span>
                </button>
              </div>

              <Vec3Row
                label="Позиция"
                unit="кл."
                values={selectedElement.effectivePosition}
                nudgeStep={0.05}
                decimals={3}
                axisModified={posModified}
                axisDefaultLabels={[
                  formatNum(selectedElement.basePosition[0], 2),
                  formatNum(selectedElement.basePosition[1], 2),
                  formatNum(selectedElement.basePosition[2], 2),
                ]}
                paramPrefix="element.position"
                onChange={(position) =>
                  setElementEffectiveTransform(selectedElement.id, { position })
                }
                onResetAxis={(axis) =>
                  resetElementTransformAxis(selectedElement.id, 'positionDelta', axis)
                }
              />

              <Vec3Row
                label="Поворот"
                unit="°"
                values={[
                  selectedElement.effectiveRotation[0] * RAD_TO_DEG,
                  selectedElement.effectiveRotation[1] * RAD_TO_DEG,
                  selectedElement.effectiveRotation[2] * RAD_TO_DEG,
                ]}
                nudgeStep={1}
                decimals={2}
                axisModified={rotModified}
                axisDefaultLabels={[
                  `${formatNum(selectedElement.baseRotation[0] * RAD_TO_DEG, 1)}°`,
                  `${formatNum(selectedElement.baseRotation[1] * RAD_TO_DEG, 1)}°`,
                  `${formatNum(selectedElement.baseRotation[2] * RAD_TO_DEG, 1)}°`,
                ]}
                paramPrefix="element.rotation"
                onChange={(deg) =>
                  setElementEffectiveTransform(selectedElement.id, {
                    rotation: [deg[0] * DEG_TO_RAD, deg[1] * DEG_TO_RAD, deg[2] * DEG_TO_RAD],
                  })
                }
                onResetAxis={(axis) =>
                  resetElementTransformAxis(selectedElement.id, 'rotationDelta', axis)
                }
              />

              <Vec3Row
                label="Масштаб"
                unit="×"
                values={selectedElement.effectiveScale}
                nudgeStep={0.05}
                decimals={3}
                axisModified={scaleModified}
                axisDefaultLabels={[
                  formatNum(selectedElement.baseScale[0], 2),
                  formatNum(selectedElement.baseScale[1], 2),
                  formatNum(selectedElement.baseScale[2], 2),
                ]}
                paramPrefix="element.scale"
                onChange={(scale) => setElementEffectiveTransform(selectedElement.id, { scale })}
                onResetAxis={(axis) =>
                  resetElementTransformAxis(selectedElement.id, 'scaleMult', axis)
                }
              />
            </div>

            {selectedElement.type !== 'glb_mesh' &&
              selectedElement.type !== 'foliage_scatter' &&
              selectedElement.type !== 'ivy_scatter' &&
              selectedElement.type !== 'energy_vfx' &&
              selectedElement.type !== 'water_surface' &&
              selectedElement.type !== 'light_glow' &&
              selectedElement.type !== 'particle_vfx' && (
              <div className="pt-2.5 border-t border-white/[0.08] space-y-2">
                <button
                  type="button"
                  onClick={() => setDeformOpen((v) => !v)}
                  className="w-full flex items-center justify-between text-[13px] font-medium text-[#f3f5f8] hover:text-[#f3f5f8] cursor-pointer"
                >
                  <span className="flex items-center gap-1">
                    {deformOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.6} />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.6} />
                    )}
                    <span>Форма элемента (изгиб)</span>
                  </span>
                  {selectedElement.deformOverride && (
                    <span className="text-[13px] text-[#4d88ff]">изменено</span>
                  )}
                </button>

                {deformOpen && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                      {ELEMENT_DEFORM_SLIDERS.map((s) => {
                        const baseVal = (selectedElement.baseDeform?.[s.key] ?? DEFAULT_DEFORM[s.key]) as number;
                        const curVal = (selectedElement.deformOverride?.[s.key] ?? baseVal) as number;
                        const mod = isParamModified(curVal, baseVal, 0.002);
                        const pct = ((curVal - s.min) / (s.max - s.min)) * 100;
                        return (
                          <div key={s.key} className="space-y-1">
                            <div className="flex items-center justify-between text-[13px]">
                              <span className="text-[#9aa3b2] truncate">{s.label}</span>
                              <div className="flex items-center gap-0.5 shrink-0">
                                <EditableNumber
                                  value={curVal}
                                  min={s.min}
                                  max={s.max}
                                  step={s.step}
                                  decimals={s.step < 0.01 ? 3 : 2}
                                  onChange={(nextVal) =>
                                    updateElementDeform(selectedElement.id, {
                                      [s.key]: nextVal,
                                    } as Partial<DeformConfig>)
                                  }
                                  ariaLabel={s.label}
                                  widthClass="w-11"
                                  textClassName="text-[13px] text-[#f3f5f8]"
                                />
                                <ParamResetButton
                                  modified={mod}
                                  onReset={() =>
                                    updateElementDeform(selectedElement.id, {
                                      [s.key]: baseVal,
                                    } as Partial<DeformConfig>)
                                  }
                                  label={s.label}
                                  defaultLabel={baseVal.toFixed(2)}
                                  paramId={`elementDeform.${s.key}`}
                                />
                              </div>
                            </div>
                            <input
                              type="range"
                              min={s.min}
                              max={s.max}
                              step={s.step}
                              value={curVal}
                              style={{ '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties}
                              onPointerDown={beginHistoryBatch}
                              onPointerUp={endHistoryBatch}
                              onBlur={endHistoryBatch}
                              onChange={(e) =>
                                updateElementDeform(selectedElement.id, {
                                  [s.key]: parseFloat(e.target.value),
                                } as Partial<DeformConfig>)
                              }
                              className="studio-slider w-full"
                            />
                          </div>
                        );
                      })}
                    </div>
                    {selectedElement.deformOverride && (
                      <button
                        type="button"
                        onClick={() => updateElementDeform(selectedElement.id, null)}
                        className="w-full flex items-center justify-center gap-1 h-7 rounded-md text-[13px] bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" strokeWidth={1.5} />
                        <span>Сбросить форму</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Direct Sculpt Controls: chamfer_block */}
            {selectedElement.type === 'chamfer_block' && (() => {
              const ep = selectedElement.effectiveParams as unknown as ChamferBlockParams;
              const bp = selectedElement.baseParams as unknown as ChamferBlockParams;
              const sliders: Array<{
                key: keyof ChamferBlockParams;
                label: string;
                min: number;
                max: number;
                step: number;
                decimals: number;
                scale?: number;
                suffix?: string;
                defFallback: number;
              }> = [
                { key: 'width', label: 'Ширина', min: 0.1, max: 4.0, step: 0.05, decimals: 2, defFallback: 1.0 },
                { key: 'height', label: 'Высота', min: 0.1, max: 4.0, step: 0.05, decimals: 2, defFallback: 0.6 },
                { key: 'depth', label: 'Глубина', min: 0.1, max: 4.0, step: 0.05, decimals: 2, defFallback: 0.8 },
                { key: 'taperTopX', label: 'Сужение X', min: 0.1, max: 2.0, step: 0.05, decimals: 2, suffix: '×', defFallback: 1.0 },
                { key: 'taperTopZ', label: 'Сужение Z', min: 0.1, max: 2.0, step: 0.05, decimals: 2, suffix: '×', defFallback: 1.0 },
                { key: 'slopeTopX', label: 'Наклон X', min: -1, max: 1, step: 0.05, decimals: 2, defFallback: 0 },
                { key: 'slopeTopZ', label: 'Наклон Z', min: -1, max: 1, step: 0.05, decimals: 2, defFallback: 0 },
                { key: 'bevelSize', label: 'Фаска', min: 0, max: 0.35, step: 0.01, decimals: 2, defFallback: 0.06 },
                { key: 'bendAngle', label: 'Изгиб', min: -Math.PI, max: Math.PI, step: 0.05, decimals: 0, scale: RAD_TO_DEG, suffix: '°', defFallback: 0 },
              ];
              return (
                <div className="pt-2.5 border-t border-white/[0.08] space-y-2">
                  <div className="text-[13px] font-medium text-[#f3f5f8]">
                    Параметры блока со скосом
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1 text-[13px]">
                      <span className="text-[#9aa3b2]">Стиль фаски</span>
                      <select
                        value={ep.bevelStyle ?? 'chamfer'}
                        onChange={(e) =>
                          patchElementParams({ bevelStyle: e.target.value })
                        }
                        className="w-full h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff]"
                      >
                        <option value="chamfer" className="bg-[#181b21]">Гранёная (фаска)</option>
                        <option value="smooth" className="bg-[#181b21]">Плавная</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-[13px]">
                      <span className="text-[#9aa3b2]">Ось изгиба</span>
                      <select
                        value={ep.bendAxis ?? 'x'}
                        onChange={(e) =>
                          patchElementParams({ bendAxis: e.target.value })
                        }
                        className="w-full h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff]"
                      >
                        <option value="x" className="bg-[#181b21]">Ось X (арка)</option>
                        <option value="y" className="bg-[#181b21]">Ось Y (верт.)</option>
                        <option value="z" className="bg-[#181b21]">Ось Z (проф.)</option>
                      </select>
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                    {sliders.map((s) => {
                      const val = (ep[s.key] as number | undefined) ?? s.defFallback;
                      const def = (bp[s.key] as number | undefined) ?? s.defFallback;
                      const mod = isParamModified(val, def, 0.002);
                      const pct = ((val - s.min) / (s.max - s.min)) * 100;
                      return (
                        <div key={s.key} className="space-y-1">
                          <div className="flex items-center justify-between text-[13px]">
                            <span className="text-[#9aa3b2] truncate">{s.label}</span>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <EditableNumber
                                value={val}
                                min={s.min}
                                max={s.max}
                                step={s.step}
                                decimals={s.decimals}
                                displayScale={s.scale ?? 1}
                                suffix={s.suffix ?? ''}
                                onChange={(nv) => patchElementParams({ [s.key]: nv })}
                                ariaLabel={s.label}
                                widthClass="w-11"
                                textClassName="text-[13px] text-[#f3f5f8]"
                              />
                              <ParamResetButton
                                modified={mod}
                                onReset={() => patchElementParams({ [s.key]: def })}
                                label={s.label}
                                defaultLabel={formatNum(def * (s.scale ?? 1), s.decimals)}
                              />
                            </div>
                          </div>
                          <input
                            type="range"
                            min={s.min}
                            max={s.max}
                            step={s.step}
                            value={val}
                            style={{ '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties}
                            onPointerDown={beginHistoryBatch}
                            onPointerUp={endHistoryBatch}
                            onBlur={endHistoryBatch}
                            onChange={(e) =>
                              patchElementParams({ [s.key]: parseFloat(e.target.value) })
                            }
                            className="studio-slider w-full"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Direct Sculpt Controls: profile_sweep */}
            {selectedElement.type === 'profile_sweep' && (() => {
              const ep = selectedElement.effectiveParams as unknown as ProfileSweepParams;
              const bp = selectedElement.baseParams as unknown as ProfileSweepParams;
              const sliders: Array<{
                key: keyof ProfileSweepParams;
                label: string;
                min: number;
                max: number;
                step: number;
                decimals: number;
                scale?: number;
                suffix?: string;
                defFallback: number;
              }> = [
                { key: 'profileWidth', label: 'Ширина профиля', min: 0.03, max: 1.0, step: 0.01, decimals: 2, defFallback: 0.18 },
                { key: 'profileHeight', label: 'Высота профиля', min: 0.03, max: 1.0, step: 0.01, decimals: 2, defFallback: 0.22 },
                { key: 'scaleStart', label: 'Масштаб нач.', min: 0.1, max: 2.5, step: 0.05, decimals: 2, suffix: '×', defFallback: 1.0 },
                { key: 'scaleEnd', label: 'Масштаб кон.', min: 0.1, max: 2.5, step: 0.05, decimals: 2, suffix: '×', defFallback: 1.0 },
                { key: 'twist', label: 'Скручивание', min: -Math.PI * 2, max: Math.PI * 2, step: 0.1, decimals: 0, scale: RAD_TO_DEG, suffix: '°', defFallback: 0 },
                { key: 'tubularSegments', label: 'Сегменты', min: 4, max: 64, step: 2, decimals: 0, defFallback: 24 },
              ];
              return (
                <div className="pt-2.5 border-t border-white/[0.08] space-y-2">
                  <div className="text-[13px] font-medium text-[#f3f5f8]">
                    Профиль по кривой
                  </div>
                  <label className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="text-[#9aa3b2]">Сечение</span>
                    <select
                      value={ep.profilePreset ?? 'bevel_rect'}
                      onChange={(e) =>
                        patchElementParams({ profilePreset: e.target.value })
                      }
                      className="h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff] max-w-[165px]"
                    >
                      {PROFILE_SWEEP_PRESETS.map((pr) => (
                        <option key={pr} value={pr} className="bg-[#181b21]">
                          {PROFILE_SWEEP_PRESET_LABELS[pr]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                    {sliders.map((s) => {
                      const val = (ep[s.key] as number | undefined) ?? s.defFallback;
                      const def = (bp[s.key] as number | undefined) ?? s.defFallback;
                      const mod = isParamModified(val, def, 0.002);
                      const pct = ((val - s.min) / (s.max - s.min)) * 100;
                      return (
                        <div key={s.key} className="space-y-1">
                          <div className="flex items-center justify-between text-[13px]">
                            <span className="text-[#9aa3b2] truncate">{s.label}</span>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <EditableNumber
                                value={val}
                                min={s.min}
                                max={s.max}
                                step={s.step}
                                decimals={s.decimals}
                                displayScale={s.scale ?? 1}
                                suffix={s.suffix ?? ''}
                                onChange={(nv) =>
                                  patchElementParams({
                                    [s.key]: s.key === 'tubularSegments' ? Math.round(nv) : nv,
                                  })
                                }
                                ariaLabel={s.label}
                                widthClass="w-11"
                                textClassName="text-[13px] text-[#f3f5f8]"
                              />
                              <ParamResetButton
                                modified={mod}
                                onReset={() => patchElementParams({ [s.key]: def })}
                                label={s.label}
                                defaultLabel={formatNum(def * (s.scale ?? 1), s.decimals)}
                              />
                            </div>
                          </div>
                          <input
                            type="range"
                            min={s.min}
                            max={s.max}
                            step={s.step}
                            value={val}
                            style={{ '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties}
                            onPointerDown={beginHistoryBatch}
                            onPointerUp={endHistoryBatch}
                            onBlur={endHistoryBatch}
                            onChange={(e) =>
                              patchElementParams({
                                [s.key]:
                                  s.key === 'tubularSegments'
                                    ? Math.round(parseFloat(e.target.value))
                                    : parseFloat(e.target.value),
                              })
                            }
                            className="studio-slider w-full"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Direct Sculpt Controls: arch_detail */}
            {selectedElement.type === 'arch_detail' && (() => {
              const ep = selectedElement.effectiveParams as unknown as ArchDetailParams;
              const bp = selectedElement.baseParams as unknown as ArchDetailParams;
              const variant = (ep.variant ?? 'corbel') as ArchDetailVariant;
              const sliders: Array<{
                key: keyof ArchDetailParams;
                label: string;
                min: number;
                max: number;
                step: number;
                decimals: number;
                defFallback: number;
              }> = [
                { key: 'width', label: 'Ширина', min: 0.1, max: 3.5, step: 0.05, decimals: 2, defFallback: 0.5 },
                { key: 'height', label: 'Высота', min: 0.1, max: 3.5, step: 0.05, decimals: 2, defFallback: 0.6 },
                { key: 'depth', label: 'Глубина', min: 0.05, max: 2.0, step: 0.05, decimals: 2, defFallback: 0.35 },
                ...(variant !== 'corbel' && variant !== 'wall_lantern'
                  ? [{ key: 'count' as const, label: 'Количество', min: 1, max: 24, step: 1, decimals: 0, defFallback: 6 }]
                  : []),
                ...(variant === 'catenary_chain'
                  ? [{ key: 'sag' as const, label: 'Провисание', min: 0, max: 1.5, step: 0.05, decimals: 2, defFallback: 0.25 }]
                  : []),
                ...(variant === 'quoin_column' || variant === 'ivy_vine'
                  ? [{ key: 'seed' as const, label: 'Вариация', min: 1, max: 99, step: 1, decimals: 0, defFallback: 1 }]
                  : []),
              ];
              return (
                <div className="pt-2.5 border-t border-white/[0.08] space-y-2">
                  <div className="text-[13px] font-medium text-[#f3f5f8]">
                    Архитектурная деталь
                  </div>
                  <label className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="text-[#9aa3b2]">Вариант</span>
                    <select
                      value={variant}
                      onChange={(e) =>
                        patchElementParams({ variant: e.target.value })
                      }
                      className="h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff] max-w-[165px]"
                    >
                      {ARCH_DETAIL_VARIANTS.map((v) => (
                        <option key={v} value={v} className="bg-[#181b21]">
                          {ARCH_DETAIL_VARIANT_LABELS[v]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {variant === 'wall_lantern' && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={ep.glowing !== false}
                      onClick={() => patchElementParams({ glowing: !(ep.glowing !== false) })}
                      className="w-full flex items-center justify-between h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] cursor-pointer"
                    >
                      <span>Свечение фонаря (Bloom)</span>
                      <span
                        className={`w-7 h-4 rounded-full p-0.5 transition-colors flex items-center ${
                          ep.glowing !== false ? 'bg-[#4d88ff] justify-end' : 'bg-[#2a2d36] justify-start'
                        }`}
                      >
                        <span className="w-3 h-3 rounded-full bg-white" />
                      </span>
                    </button>
                  )}
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                    {sliders.map((s) => {
                      const val = (ep[s.key] as number | undefined) ?? s.defFallback;
                      const def = (bp[s.key] as number | undefined) ?? s.defFallback;
                      const mod = isParamModified(val, def, 0.002);
                      const pct = ((val - s.min) / (s.max - s.min)) * 100;
                      return (
                        <div key={s.key} className="space-y-1">
                          <div className="flex items-center justify-between text-[13px]">
                            <span className="text-[#9aa3b2] truncate">{s.label}</span>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <EditableNumber
                                value={val}
                                min={s.min}
                                max={s.max}
                                step={s.step}
                                decimals={s.decimals}
                                onChange={(nv) =>
                                  patchElementParams({
                                    [s.key]: s.key === 'count' || s.key === 'seed' ? Math.round(nv) : nv,
                                  })
                                }
                                ariaLabel={s.label}
                                widthClass="w-11"
                                textClassName="text-[13px] text-[#f3f5f8]"
                              />
                              <ParamResetButton
                                modified={mod}
                                onReset={() => patchElementParams({ [s.key]: def })}
                                label={s.label}
                                defaultLabel={formatNum(def, s.decimals)}
                              />
                            </div>
                          </div>
                          <input
                            type="range"
                            min={s.min}
                            max={s.max}
                            step={s.step}
                            value={val}
                            style={{ '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties}
                            onPointerDown={beginHistoryBatch}
                            onPointerUp={endHistoryBatch}
                            onBlur={endHistoryBatch}
                            onChange={(e) =>
                              patchElementParams({
                                [s.key]:
                                  s.key === 'count' || s.key === 'seed'
                                    ? Math.round(parseFloat(e.target.value))
                                    : parseFloat(e.target.value),
                              })
                            }
                            className="studio-slider w-full"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Direct Polygon & Vertex Editing: polygon_mesh */}
            {selectedElement.type === 'polygon_mesh' && (() => {
              const ep = selectedElement.effectiveParams as unknown as PolygonMeshParams;
              const bp = selectedElement.baseParams as unknown as PolygonMeshParams;
              const verts = Array.isArray(ep.vertices) ? ep.vertices : [];
              const faces = Array.isArray(ep.faces) ? ep.faces : [];
              const creaseVal = ep.creaseAngle ?? 35;
              const creaseDef = bp.creaseAngle ?? 35;
              const bevelVal = ep.edgeBevel ?? 0;
              const bevelDef = bp.edgeBevel ?? 0;

              const handleExtrudeTop = () => {
                const next = extrudePolygonTopFace(ep, 0.35, 0.92);
                patchElementParams({
                  vertices: next.vertices,
                  faces: next.faces,
                  ...(next.faceSlots ? { faceSlots: next.faceSlots } : {}),
                });
              };

              const handleAddApexVertexAndFaces = () => {
                if (verts.length < 3 || faces.length < 1) return;
                // Find highest face and cap it with a new peak vertex + triangular faces
                let topIdx = 0;
                let maxAvgY = -Infinity;
                for (let f = 0; f < faces.length; f++) {
                  const fl = faces[f];
                  if (fl.length < 3) continue;
                  const avgY = fl.reduce((s, vi) => s + (verts[vi]?.[1] ?? 0), 0) / fl.length;
                  if (avgY > maxAvgY) {
                    maxAvgY = avgY;
                    topIdx = f;
                  }
                }
                const topFace = faces[topIdx];
                const cx = topFace.reduce((s, vi) => s + (verts[vi]?.[0] ?? 0), 0) / topFace.length;
                const cz = topFace.reduce((s, vi) => s + (verts[vi]?.[2] ?? 0), 0) / topFace.length;
                const apexIdx = verts.length;
                const nextVerts: Vec3[] = [
                  ...verts.map((v) => [v[0], v[1], v[2]] as Vec3),
                  [Number(cx.toFixed(4)), Number((maxAvgY + 0.35).toFixed(4)), Number(cz.toFixed(4))],
                ];
                const nextFaces = faces.filter((_, idx) => idx !== topIdx).map((f) => [...f]);
                let nextFaceSlots: MaterialSlotName[] | undefined;
                if (Array.isArray(ep.faceSlots)) {
                  const apexSlot =
                    ep.faceSlots[topIdx] ?? selectedElement.materialSlot ?? 'wall';
                  nextFaceSlots = ep.faceSlots.filter((_, idx) => idx !== topIdx);
                  for (let i = 0; i < topFace.length; i++) {
                    nextFaceSlots.push(apexSlot);
                  }
                }
                for (let i = 0; i < topFace.length; i++) {
                  const j = (i + 1) % topFace.length;
                  nextFaces.push([topFace[i], topFace[j], apexIdx]);
                }
                patchElementParams({
                  vertices: nextVerts,
                  faces: nextFaces,
                  ...(nextFaceSlots ? { faceSlots: nextFaceSlots } : {}),
                });
              };

              const updateVertexCoord = (vIdx: number, axis: 0 | 1 | 2, val: number) => {
                const nextVerts = verts.map((v, idx) => {
                  if (idx !== vIdx) return [v[0], v[1], v[2]] as Vec3;
                  const copy: Vec3 = [v[0], v[1], v[2]];
                  copy[axis] = val;
                  return copy;
                });
                patchElementParams({ vertices: nextVerts });
              };

              return (
                <div className="pt-2.5 border-t border-white/[0.08] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium text-[#f3f5f8]">
                      Полигоны и вершины
                    </span>
                    <span className="text-[13px] tabular-nums text-[#9aa3b2]">
                      {verts.length} верш. · {faces.length} гран.
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Сглаживание</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={creaseVal}
                            min={0}
                            max={180}
                            step={5}
                            decimals={0}
                            suffix="°"
                            onChange={(nv) => patchElementParams({ creaseAngle: nv })}
                            ariaLabel="Угол сглаживания"
                            widthClass="w-11"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={isParamModified(creaseVal, creaseDef, 0.5)}
                            onReset={() => patchElementParams({ creaseAngle: creaseDef })}
                            label="Угол сглаживания"
                            defaultLabel={`${creaseDef}°`}
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={180}
                        step={5}
                        value={creaseVal}
                        style={{ '--slider-pct': `${(creaseVal / 180) * 100}%` } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) =>
                          patchElementParams({ creaseAngle: parseFloat(e.target.value) })
                        }
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Фаска рёбер</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={bevelVal}
                            min={0}
                            max={0.2}
                            step={0.01}
                            decimals={2}
                            onChange={(nv) => patchElementParams({ edgeBevel: nv })}
                            ariaLabel="Фаска рёбер"
                            widthClass="w-11"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={isParamModified(bevelVal, bevelDef, 0.002)}
                            onReset={() => patchElementParams({ edgeBevel: bevelDef })}
                            label="Фаска рёбер"
                            defaultLabel={bevelDef.toFixed(2)}
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={0.2}
                        step={0.01}
                        value={bevelVal}
                        style={{ '--slider-pct': `${(bevelVal / 0.2) * 100}%` } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) =>
                          patchElementParams({ edgeBevel: parseFloat(e.target.value) })
                        }
                        className="studio-slider w-full"
                      />
                    </div>
                  </div>

                  {/* Direct topology actions */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={handleExtrudeTop}
                      className="h-7 px-2 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] font-medium text-[#dce4f5] flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      title="Выдавить верхнюю грань вверх"
                    >
                      <ArrowUpFromLine className="w-3 h-3 text-[#4d88ff] shrink-0" strokeWidth={1.6} />
                      <span className="truncate">Экструд верха</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleAddApexVertexAndFaces}
                      className="h-7 px-2 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] font-medium text-[#dce4f5] flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      title="Добавить вершину-пик и грани над верхней гранью"
                    >
                      <Plus className="w-3 h-3 text-[#4d88ff] shrink-0" strokeWidth={1.8} />
                      <span className="truncate">Вершина / грань</span>
                    </button>
                  </div>

                  {/* Collapsible vertex coordinate table */}
                  <div className="space-y-1">
                    <button
                      type="button"
                      onClick={() => setVertsExpanded((v) => !v)}
                      className="w-full flex items-center justify-between text-[13px] text-[#9aa3b2] hover:text-[#f3f5f8] cursor-pointer"
                    >
                      <span className="flex items-center gap-1">
                        {vertsExpanded ? (
                          <ChevronDown className="w-3 h-3" strokeWidth={1.6} />
                        ) : (
                          <ChevronRight className="w-3 h-3" strokeWidth={1.6} />
                        )}
                        <span>Координаты вершин ({verts.length})</span>
                      </span>
                    </button>
                    {vertsExpanded && (
                      <div className="max-h-[150px] overflow-y-auto space-y-1 pr-0.5">
                        {verts.slice(0, 48).map((v, idx) => (
                          <div
                            key={idx}
                            className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#111317] border border-white/[0.06] text-[13px]"
                          >
                            <span className="w-6 tabular-nums text-[#9aa3b2] shrink-0">V{idx}</span>
                            <span className="text-[#c97078] tabular-nums">X</span>
                            <EditableNumber
                              value={v[0]}
                              min={-12}
                              max={12}
                              step={0.05}
                              decimals={2}
                              onChange={(nx) => updateVertexCoord(idx, 0, nx)}
                              ariaLabel={`Вершина ${idx} X`}
                              widthClass="w-11"
                              textClassName="text-[13px] text-[#f3f5f8]"
                            />
                            <span className="text-[#62a87c] tabular-nums">Y</span>
                            <EditableNumber
                              value={v[1]}
                              min={-12}
                              max={12}
                              step={0.05}
                              decimals={2}
                              onChange={(ny) => updateVertexCoord(idx, 1, ny)}
                              ariaLabel={`Вершина ${idx} Y`}
                              widthClass="w-11"
                              textClassName="text-[13px] text-[#f3f5f8]"
                            />
                            <span className="text-[#6694d4] tabular-nums">Z</span>
                            <EditableNumber
                              value={v[2]}
                              min={-12}
                              max={12}
                              step={0.05}
                              decimals={2}
                              onChange={(nz) => updateVertexCoord(idx, 2, nz)}
                              ariaLabel={`Вершина ${idx} Z`}
                              widthClass="w-11"
                              textClassName="text-[13px] text-[#f3f5f8]"
                            />
                          </div>
                        ))}
                        {verts.length > 48 && (
                          <div className="text-[13px] text-[#9aa3b2] text-center py-0.5">
                            Показаны первые 48 из {verts.length} вершин
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Procedural Foliage Scatter Around Building: foliage_scatter */}
            {selectedElement.type === 'foliage_scatter' && (() => {
              const ep = selectedElement.effectiveParams as unknown as FoliageScatterParams;
              const bp = selectedElement.baseParams as unknown as FoliageScatterParams;
              const seedVal = Math.round(ep.seed ?? 42);
              const seedDef = Math.round(bp.seed ?? 42);
              const densityVal = ep.density ?? 1.0;
              const densityDef = bp.density ?? 1.0;
              const exclusionShapeVal: FoliageExclusionShape = ep.exclusionShape ?? 'circle';
              const exclusionShapeDef: FoliageExclusionShape = bp.exclusionShape ?? 'circle';
              const bpFootprint = useStudioStore.getState().blueprint?.footprint;
              const autoCircleRadius = Math.max(
                0.5,
                Math.max(
                  ep.footprintWidth ?? bpFootprint?.width ?? 4,
                  ep.footprintDepth ?? bpFootprint?.depth ?? 4,
                ) * 0.5,
              );
              const hasCustomInnerRadius = ep.innerRadius !== undefined;
              const innerRadiusVal = ep.innerRadius ?? autoCircleRadius;
              const hugWallsVal = ep.hugWalls !== false;
              const activeShapes: FoliageScatterTreeShape[] =
                Array.isArray(ep.treeShapes) && ep.treeShapes.length > 0
                  ? ep.treeShapes
                  : ['round', 'layered', 'cypress'];

              const layerSliders: Array<{
                key: 'grassDensity' | 'bushDensity' | 'treeDensity' | 'flowerDensity';
                label: string;
                defFallback: number;
              }> = [
                { key: 'grassDensity', label: 'Трава', defFallback: 1.0 },
                { key: 'bushDensity', label: 'Кусты', defFallback: 0.8 },
                { key: 'treeDensity', label: 'Деревья', defFallback: 0.6 },
                { key: 'flowerDensity', label: 'Цветы', defFallback: 0.7 },
              ];

              const areaSliders: Array<{
                key: 'innerMargin' | 'outerRadius' | 'clustering' | 'groundY' | 'scaleMin' | 'scaleMax';
                label: string;
                min: number;
                max: number;
                step: number;
                decimals: number;
                displayScale?: number;
                suffix?: string;
                defFallback: number;
              }> = [
                { key: 'innerMargin', label: 'Отступ от края', min: -2.0, max: 3.0, step: 0.05, decimals: 2, defFallback: 0.12 },
                { key: 'outerRadius', label: 'Радиус поляны', min: 0.4, max: 12, step: 0.1, decimals: 1, defFallback: 2.6 },
                { key: 'clustering', label: 'Кучкование', min: 0, max: 1, step: 0.05, decimals: 0, displayScale: 100, suffix: '%', defFallback: 0.55 },
                { key: 'groundY', label: 'Уровень земли Y', min: -2, max: 4, step: 0.05, decimals: 2, defFallback: 0 },
                { key: 'scaleMin', label: 'Мин. масштаб', min: 0.25, max: 2.5, step: 0.05, decimals: 2, suffix: '×', defFallback: 0.7 },
                { key: 'scaleMax', label: 'Макс. масштаб', min: 0.25, max: 3.0, step: 0.05, decimals: 2, suffix: '×', defFallback: 1.35 },
              ];

              const toggleTreeShape = (shape: FoliageScatterTreeShape) => {
                const exists = activeShapes.includes(shape);
                if (exists && activeShapes.length <= 1) return;
                const next = exists
                  ? activeShapes.filter((s) => s !== shape)
                  : [...activeShapes, shape];
                patchElementParams({ treeShapes: next });
              };

              return (
                <div className="pt-2.5 border-t border-white/[0.08] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-[#f3f5f8] flex items-center gap-1.5">
                      <Trees className="w-3.5 h-3.5 text-[#74c69d]" strokeWidth={1.6} />
                      <span>Авто-озеленение</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        patchElementParams({
                          seed: Math.floor(Math.random() * 99999) + 1,
                        })
                      }
                      className="h-6 px-2 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] font-medium text-[#dce4f5] transition-colors cursor-pointer"
                      title="Сгенерировать новую случайную раскладку растений"
                    >
                      Новый сид
                    </button>
                  </div>

                  {/* Seed row */}
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="text-[#9aa3b2]">Сид раскладки</span>
                    <div className="flex items-center gap-1">
                      <EditableNumber
                        value={seedVal}
                        min={1}
                        max={999999}
                        step={1}
                        decimals={0}
                        onChange={(nv) => patchElementParams({ seed: Math.round(nv) })}
                        ariaLabel="Сид раскладки"
                        widthClass="w-16"
                        textClassName="text-[13px] text-[#f3f5f8]"
                      />
                      <ParamResetButton
                        modified={isParamModified(seedVal, seedDef, 0.5)}
                        onReset={() => patchElementParams({ seed: seedDef })}
                        label="Сид раскладки"
                        defaultLabel={String(seedDef)}
                      />
                    </div>
                  </div>

                  {/* Global density slider (0..200%) */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#f3f5f8] font-medium">Общая плотность</span>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <EditableNumber
                          value={densityVal}
                          min={0}
                          max={2}
                          step={0.05}
                          decimals={0}
                          displayScale={100}
                          suffix="%"
                          onChange={(nv) => patchElementParams({ density: nv })}
                          ariaLabel="Общая плотность"
                          widthClass="w-12"
                          textClassName="text-[13px] text-[#f3f5f8]"
                        />
                        <ParamResetButton
                          modified={isParamModified(densityVal, densityDef, 0.005)}
                          onReset={() => patchElementParams({ density: densityDef })}
                          label="Общая плотность"
                          defaultLabel={`${Math.round(densityDef * 100)}%`}
                        />
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={0.05}
                      value={densityVal}
                      style={{ '--slider-pct': `${Math.max(0, Math.min(100, (densityVal / 2) * 100))}%` } as React.CSSProperties}
                      onPointerDown={beginHistoryBatch}
                      onPointerUp={endHistoryBatch}
                      onBlur={endHistoryBatch}
                      onChange={(e) =>
                        patchElementParams({ density: parseFloat(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>

                  {/* 4 per-layer density sliders */}
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                    {layerSliders.map((s) => {
                      const val = (ep[s.key] as number | undefined) ?? s.defFallback;
                      const def = (bp[s.key] as number | undefined) ?? s.defFallback;
                      const mod = isParamModified(val, def, 0.005);
                      const pct = (val / 2) * 100;
                      return (
                        <div key={s.key} className="space-y-1">
                          <div className="flex items-center justify-between text-[13px]">
                            <span className="text-[#9aa3b2] truncate">{s.label}</span>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <EditableNumber
                                value={val}
                                min={0}
                                max={2}
                                step={0.05}
                                decimals={0}
                                displayScale={100}
                                suffix="%"
                                onChange={(nv) => patchElementParams({ [s.key]: nv })}
                                ariaLabel={s.label}
                                widthClass="w-11"
                                textClassName="text-[13px] text-[#f3f5f8]"
                              />
                              <ParamResetButton
                                modified={mod}
                                onReset={() => patchElementParams({ [s.key]: def })}
                                label={s.label}
                                defaultLabel={`${Math.round(def * 100)}%`}
                              />
                            </div>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={2}
                            step={0.05}
                            value={val}
                            style={{ '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties}
                            onPointerDown={beginHistoryBatch}
                            onPointerUp={endHistoryBatch}
                            onBlur={endHistoryBatch}
                            onChange={(e) =>
                              patchElementParams({ [s.key]: parseFloat(e.target.value) })
                            }
                            className="studio-slider w-full"
                          />
                        </div>
                      );
                    })}
                  </div>

                  {/* Exclusion shape selector + radial innerRadius slider */}
                  <div className="space-y-2 pt-1 border-t border-white/[0.06]">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2]">Форма выреза вокруг здания</span>
                        <ParamResetButton
                          modified={exclusionShapeVal !== exclusionShapeDef}
                          onReset={() => patchElementParams({ exclusionShape: exclusionShapeDef })}
                          label="Форма выреза"
                          defaultLabel={FOLIAGE_EXCLUSION_SHAPE_LABELS[exclusionShapeDef]}
                        />
                      </div>
                      <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                        {FOLIAGE_EXCLUSION_SHAPES.map((mode) => {
                          const active = exclusionShapeVal === mode;
                          return (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => patchElementParams({ exclusionShape: mode })}
                              className={`h-6 rounded-md text-[13px] font-medium transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[#5d9e77]/25 text-[#dceee3] border border-[#5d9e77]/40'
                                  : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                              }`}
                            >
                              {FOLIAGE_EXCLUSION_SHAPE_LABELS[mode]}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {exclusionShapeVal === 'circle' && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[13px]">
                          <span className="text-[#9aa3b2] truncate">
                            Радиус выреза{!hasCustomInnerRadius ? ' (авто)' : ''}
                          </span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <EditableNumber
                              value={innerRadiusVal}
                              min={0}
                              max={10}
                              step={0.1}
                              decimals={2}
                              onChange={(nv) => patchElementParams({ innerRadius: nv })}
                              ariaLabel="Радиус выреза"
                              widthClass="w-12"
                              textClassName="text-[13px] text-[#f3f5f8]"
                            />
                            <ParamResetButton
                              modified={hasCustomInnerRadius}
                              onReset={() => {
                                const nextPatch = { ...(selectedElement.paramsPatch ?? {}) };
                                delete nextPatch.innerRadius;
                                applyElementOverride(selectedElement.id, {
                                  paramsPatch:
                                    Object.keys(nextPatch).length > 0 ? nextPatch : undefined,
                                });
                              }}
                              label="Радиус выреза"
                              defaultLabel={`Авто (${autoCircleRadius.toFixed(1)})`}
                            />
                          </div>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={10}
                          step={0.1}
                          value={innerRadiusVal}
                          style={{ '--slider-pct': `${Math.max(0, Math.min(100, (innerRadiusVal / 10) * 100))}%` } as React.CSSProperties}
                          onPointerDown={beginHistoryBatch}
                          onPointerUp={endHistoryBatch}
                          onBlur={endHistoryBatch}
                          onChange={(e) =>
                            patchElementParams({ innerRadius: parseFloat(e.target.value) })
                          }
                          className="studio-slider w-full"
                        />
                      </div>
                    )}
                  </div>

                  {/* Meadow bounds, clustering & scale */}
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 pt-1">
                    {areaSliders.map((s) => {
                      const val = (ep[s.key] as number | undefined) ?? s.defFallback;
                      const def = (bp[s.key] as number | undefined) ?? s.defFallback;
                      const mod = isParamModified(val, def, 0.004);
                      const pct = ((val - s.min) / (s.max - s.min)) * 100;
                      return (
                        <div key={s.key} className="space-y-1">
                          <div className="flex items-center justify-between text-[13px]">
                            <span className="text-[#9aa3b2] truncate">{s.label}</span>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <EditableNumber
                                value={val}
                                min={s.min}
                                max={s.max}
                                step={s.step}
                                decimals={s.decimals}
                                displayScale={s.displayScale ?? 1}
                                suffix={s.suffix ?? ''}
                                onChange={(nv) => patchElementParams({ [s.key]: nv })}
                                ariaLabel={s.label}
                                widthClass="w-11"
                                textClassName="text-[13px] text-[#f3f5f8]"
                              />
                              <ParamResetButton
                                modified={mod}
                                onReset={() => patchElementParams({ [s.key]: def })}
                                label={s.label}
                                defaultLabel={`${formatNum(def * (s.displayScale ?? 1), s.decimals)}${s.suffix ?? ''}`}
                              />
                            </div>
                          </div>
                          <input
                            type="range"
                            min={s.min}
                            max={s.max}
                            step={s.step}
                            value={val}
                            style={{ '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties}
                            onPointerDown={beginHistoryBatch}
                            onPointerUp={endHistoryBatch}
                            onBlur={endHistoryBatch}
                            onChange={(e) =>
                              patchElementParams({ [s.key]: parseFloat(e.target.value) })
                            }
                            className="studio-slider w-full"
                          />
                        </div>
                      );
                    })}
                  </div>

                  {/* Tree shapes filter */}
                  <div className="space-y-1">
                    <span className="text-[13px] text-[#9aa3b2]">Формы деревьев</span>
                    <div className="grid grid-cols-2 gap-1">
                      {FOLIAGE_SCATTER_TREE_SHAPES.map((shape) => {
                        const on = activeShapes.includes(shape);
                        return (
                          <button
                            key={shape}
                            type="button"
                            onClick={() => toggleTreeShape(shape)}
                            className={`h-6 px-2 rounded-md text-[13px] font-medium border transition-colors cursor-pointer ${
                              on
                                ? 'bg-[#5d9e77]/18 border-[#5d9e77]/40 text-[#dceee3]'
                                : 'bg-[#111317] border-white/[0.06] text-[#9aa3b2] hover:text-[#9aa3b2]'
                            }`}
                          >
                            {FOLIAGE_SCATTER_SHAPE_LABELS[shape]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Hug walls switch */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={hugWallsVal}
                    onClick={() => patchElementParams({ hugWalls: !hugWallsVal })}
                    className="w-full flex items-center justify-between h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] cursor-pointer"
                  >
                    <span>Обнимать фундамент</span>
                    <span
                      className={`w-7 h-4 rounded-full p-0.5 transition-colors flex items-center ${
                        hugWallsVal ? 'bg-[#5d9e77] justify-end' : 'bg-[#2a2d36] justify-start'
                      }`}
                    >
                      <span className="w-3 h-3 rounded-full bg-white" />
                    </span>
                  </button>

                  {/* Bake trees & bushes into editable elements */}
                  <button
                    type="button"
                    onClick={() => bakeFoliageScatterToElements(selectedElement.id)}
                    className="w-full h-7.5 px-2.5 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-[#5d9e77]/35 text-[13px] font-medium text-[#dceee3] hover:text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    title="Преобразовать деревья и кусты в отдельные редактируемые элементы внутри группы (отменяется через Ctrl+Z)"
                  >
                    <Layers className="w-3.5 h-3.5 text-[#74c69d]" strokeWidth={1.6} />
                    <span>Запечь в отдельные элементы</span>
                  </button>
                </div>
              );
            })()}

            {/* Procedural Surface-Clinging Ivy Generator: ivy_scatter */}
            {selectedElement.type === 'ivy_scatter' && (() => {
              const ep = selectedElement.effectiveParams as unknown as IvyScatterParams;
              const bp = selectedElement.baseParams as unknown as IvyScatterParams;
              const seedVal = Math.round(ep.seed ?? 108);
              const seedDef = Math.round(bp.seed ?? 108);
              const growthDir: IvyGrowthDirection = ep.growthDirection ?? 'up';
              const avoidGlassVal = ep.avoidGlass !== false;
              const activeZones: IvyTargetZone[] =
                Array.isArray(ep.targetZones) && ep.targetZones.length > 0
                  ? ep.targetZones
                  : ['walls'];
              const activeSides: IvyTargetSide[] =
                Array.isArray(ep.targetSides) && ep.targetSides.length > 0
                  ? ep.targetSides
                  : ['front', 'rear', 'left', 'right', 'top'];

              const toggleZone = (z: IvyTargetZone) => {
                if (z === 'all') {
                  patchElementParams({ targetZones: ['all'] });
                  return;
                }
                const withoutAll = activeZones.filter((x) => x !== 'all');
                const exists = withoutAll.includes(z);
                if (exists && withoutAll.length <= 1) return;
                const next = exists ? withoutAll.filter((x) => x !== z) : [...withoutAll, z];
                patchElementParams({ targetZones: next });
              };

              const toggleSide = (s: IvyTargetSide) => {
                const exists = activeSides.includes(s);
                if (exists && activeSides.length <= 1) return;
                const next = exists ? activeSides.filter((x) => x !== s) : [...activeSides, s];
                patchElementParams({ targetSides: next });
              };

              const ivySliders: Array<{
                key:
                  | 'strandCount'
                  | 'climbLength'
                  | 'branchiness'
                  | 'droop'
                  | 'leafDensity'
                  | 'leafSize'
                  | 'stemThickness'
                  | 'surfaceOffset'
                  | 'minHeightFrac'
                  | 'maxHeightFrac'
                  | 'flowerDensity';
                label: string;
                min: number;
                max: number;
                step: number;
                decimals: number;
                displayScale?: number;
                suffix?: string;
                roundInt?: boolean;
                defFallback: number;
              }> = [
                { key: 'strandCount', label: 'Побеги', min: 2, max: 80, step: 1, decimals: 0, roundInt: true, defFallback: 24 },
                { key: 'climbLength', label: 'Длина роста', min: 0.3, max: 6.5, step: 0.1, decimals: 1, defFallback: 2.4 },
                { key: 'branchiness', label: 'Ветвистость', min: 0, max: 1, step: 0.05, decimals: 0, displayScale: 100, suffix: '%', defFallback: 0.48 },
                { key: 'droop', label: 'Свисание плетей', min: 0, max: 1.5, step: 0.05, decimals: 2, defFallback: 0.42 },
                { key: 'leafDensity', label: 'Густота листвы', min: 0.2, max: 2.5, step: 0.05, decimals: 0, displayScale: 100, suffix: '%', defFallback: 1.15 },
                { key: 'leafSize', label: 'Размер листьев', min: 0.05, max: 0.32, step: 0.01, decimals: 2, defFallback: 0.15 },
                { key: 'stemThickness', label: 'Толщина стебля', min: 0.005, max: 0.04, step: 0.002, decimals: 3, defFallback: 0.015 },
                { key: 'surfaceOffset', label: 'Отступ от стен', min: 0.005, max: 0.07, step: 0.003, decimals: 3, defFallback: 0.022 },
                { key: 'minHeightFrac', label: 'Мин. высота', min: 0, max: 1, step: 0.02, decimals: 0, displayScale: 100, suffix: '%', defFallback: 0.0 },
                { key: 'maxHeightFrac', label: 'Макс. высота', min: 0, max: 1, step: 0.02, decimals: 0, displayScale: 100, suffix: '%', defFallback: 0.92 },
                { key: 'flowerDensity', label: 'Цветки / почки', min: 0, max: 1, step: 0.05, decimals: 0, displayScale: 100, suffix: '%', defFallback: 0.14 },
              ];

              return (
                <div className="pt-2.5 border-t border-white/[0.08] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-[#f3f5f8] flex items-center gap-1.5">
                      <Trees className="w-3.5 h-3.5 text-[#74c69d]" strokeWidth={1.6} />
                      <span>Процедурный плющ (по геометрии)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        patchElementParams({
                          seed: Math.floor(1 + Math.random() * 99999),
                        })
                      }
                      className="h-6 px-2 rounded-md bg-[#5d9e77]/18 hover:bg-[#5d9e77]/28 border border-[#5d9e77]/40 text-[13px] font-medium text-[#dceee3] hover:text-white transition-colors cursor-pointer"
                    >
                      Новый сид
                    </button>
                  </div>

                  {/* Target zones (walls / roof / stone / wood / all) */}
                  <div className="space-y-1">
                    <span className="text-[13px] text-[#9aa3b2]">Участки здания</span>
                    <div className="flex flex-wrap gap-1">
                      {(['walls', 'roof', 'stone', 'wood', 'all'] as IvyTargetZone[]).map((z) => {
                        const on = activeZones.includes(z);
                        return (
                          <button
                            key={z}
                            type="button"
                            onClick={() => toggleZone(z)}
                            className={`h-6 px-2 rounded-md text-[13px] font-medium border transition-colors cursor-pointer ${
                              on
                                ? 'bg-[#5d9e77]/22 border-[#5d9e77]/45 text-[#dceee3]'
                                : 'bg-[#111317] border-white/[0.06] text-[#9aa3b2] hover:text-[#9aa3b2]'
                            }`}
                          >
                            {IVY_ZONE_LABELS[z]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Target building sides */}
                  <div className="space-y-1">
                    <span className="text-[13px] text-[#9aa3b2]">Стороны здания</span>
                    <div className="grid grid-cols-5 gap-1">
                      {IVY_TARGET_SIDES.map((s) => {
                        const on = activeSides.includes(s);
                        return (
                          <button
                            key={s}
                            type="button"
                            onClick={() => toggleSide(s)}
                            className={`h-6 px-1 rounded-md text-[13px] font-medium border transition-colors cursor-pointer ${
                              on
                                ? 'bg-[#5d9e77]/22 border-[#5d9e77]/45 text-[#dceee3]'
                                : 'bg-[#111317] border-white/[0.06] text-[#9aa3b2] hover:text-[#9aa3b2]'
                            }`}
                          >
                            {IVY_SIDE_LABELS[s]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Growth direction */}
                  <div className="space-y-1">
                    <span className="text-[13px] text-[#9aa3b2]">Направление роста</span>
                    <div className="grid grid-cols-3 gap-1">
                      {IVY_GROWTH_DIRECTIONS.map((dir) => {
                        const on = growthDir === dir;
                        return (
                          <button
                            key={dir}
                            type="button"
                            onClick={() => patchElementParams({ growthDirection: dir })}
                            className={`h-6 px-2 rounded-md text-[13px] font-medium border transition-colors cursor-pointer ${
                              on
                                ? 'bg-[#4d88ff]/20 border-[#4d88ff]/45 text-[#e6eeff]'
                                : 'bg-[#111317] border-white/[0.06] text-[#9aa3b2] hover:text-[#9aa3b2]'
                            }`}
                          >
                            {IVY_GROWTH_LABELS[dir]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Seed */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] text-[#9aa3b2]">Сид</span>
                    <div className="flex items-center gap-1">
                      <EditableNumber
                        value={seedVal}
                        decimals={0}
                        min={1}
                        max={999999}
                        step={1}
                        onChange={(v) => patchElementParams({ seed: Math.round(v) })}
                        ariaLabel="Сид плюща"
                      />
                      <ParamResetButton
                        modified={isParamModified(seedVal, seedDef, 0.5)}
                        onReset={() => resetElementParamKey('seed')}
                        label="Сид"
                        defaultLabel={String(seedDef)}
                      />
                    </div>
                  </div>

                  {/* Sliders */}
                  <div className="space-y-2">
                    {ivySliders.map((sl) => {
                      const val = Number(ep[sl.key] ?? sl.defFallback);
                      const def = Number(bp[sl.key] ?? sl.defFallback);
                      const modified = isParamModified(val, def, sl.roundInt ? 0.5 : 0.002);
                      return (
                        <div key={sl.key} className="space-y-1">
                          <div className="flex items-center justify-between text-[13px]">
                            <span className="text-[#9aa3b2]">{sl.label}</span>
                            <div className="flex items-center gap-1">
                              <EditableNumber
                                value={sl.displayScale ? val * sl.displayScale : val}
                                decimals={sl.decimals}
                                min={sl.displayScale ? sl.min * sl.displayScale : sl.min}
                                max={sl.displayScale ? sl.max * sl.displayScale : sl.max}
                                step={sl.displayScale ? sl.step * sl.displayScale : sl.step}
                                suffix={sl.suffix}
                                ariaLabel={sl.label}
                                onChange={(v) => {
                                  const raw = sl.displayScale ? v / sl.displayScale : v;
                                  patchElementParams({
                                    [sl.key]: sl.roundInt ? Math.round(raw) : raw,
                                  });
                                }}
                              />
                              <ParamResetButton
                                modified={modified}
                                onReset={() => resetElementParamKey(sl.key)}
                                label={sl.label}
                              />
                            </div>
                          </div>
                          <input
                            type="range"
                            min={sl.min}
                            max={sl.max}
                            step={sl.step}
                            value={val}
                            onChange={(e) => {
                              const raw = Number(e.target.value);
                              patchElementParams({
                                [sl.key]: sl.roundInt ? Math.round(raw) : raw,
                              });
                            }}
                            className="w-full accent-[#5d9e77] h-1 cursor-pointer"
                          />
                        </div>
                      );
                    })}
                  </div>

                  {/* Avoid glass switch */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={avoidGlassVal}
                    onClick={() => patchElementParams({ avoidGlass: !avoidGlassVal })}
                    className="w-full flex items-center justify-between h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] cursor-pointer"
                  >
                    <span>Огибать окна (стекло)</span>
                    <span
                      className={`w-7 h-4 rounded-full p-0.5 transition-colors flex items-center ${
                        avoidGlassVal ? 'bg-[#5d9e77] justify-end' : 'bg-[#2a2d36] justify-start'
                      }`}
                    >
                      <span className="w-3 h-3 rounded-full bg-white" />
                    </span>
                  </button>
                </div>
              );
            })()}

            {/* Procedural Stylized Tree Controls: stylized_tree */}
            {selectedElement.type === 'stylized_tree' && (() => {
              const ep = selectedElement.effectiveParams as unknown as StylizedTreeParams;
              const bp = selectedElement.baseParams as unknown as StylizedTreeParams;
              const shapeVal: StylizedTreeParams['shape'] = ep.shape ?? 'round';
              const shapeDef: StylizedTreeParams['shape'] = bp.shape ?? 'round';
              const heightVal = ep.height ?? 1.5;
              const heightDef = bp.height ?? 1.5;
              const autoCanopyR = (h: number, sh: StylizedTreeParams['shape']) =>
                Number(
                  (
                    sh === 'cypress'
                      ? h * 0.22
                      : sh === 'branching'
                        ? h * 0.42
                        : sh === 'layered'
                          ? h * 0.36
                          : h * 0.34
                  ).toFixed(2),
                );
              const canopyRVal = ep.canopyRadius ?? autoCanopyR(heightVal, shapeVal);
              const canopyRDef = bp.canopyRadius ?? autoCanopyR(heightDef, shapeDef);
              const lobesVal = Math.round(ep.lobes ?? 7);
              const lobesDef = Math.round(bp.lobes ?? 7);
              const leafParticlesVal = ep.leafParticles !== false;
              const leafParticlesDef = bp.leafParticles !== false;
              const leafDensityVal = ep.leafDensity ?? 1.0;
              const leafDensityDef = bp.leafDensity ?? 1.0;
              const grassTuftsVal = ep.grassTufts !== false;
              const grassTuftsDef = bp.grassTufts !== false;
              const seedVal = Math.round(ep.seed ?? 1);
              const seedDef = Math.round(bp.seed ?? 1);

              const branchCountVal = Math.round(ep.branchCount ?? 5);
              const branchCountDef = Math.round(bp.branchCount ?? 5);
              const branchSpreadVal = ep.branchSpread ?? 0.72;
              const branchSpreadDef = bp.branchSpread ?? 0.72;
              const rootCountVal = Math.round(ep.rootCount ?? 5);
              const rootCountDef = Math.round(bp.rootCount ?? 5);
              const hangingVinesVal = ep.hangingVines ?? (shapeVal === 'branching');
              const hangingVinesDef = bp.hangingVines ?? (shapeDef === 'branching');

              return (
                <div className="pt-2.5 border-t border-white/[0.08] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-[#f3f5f8] flex items-center gap-1.5">
                      <Trees className="w-3.5 h-3.5 text-[#74c69d]" strokeWidth={1.6} />
                      <span>Параметры дерева</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        patchElementParams({
                          seed: Math.floor(Math.random() * 99999) + 1,
                        })
                      }
                      className="h-6 px-2 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] font-medium text-[#dce4f5] transition-colors cursor-pointer"
                      title="Сгенерировать новую вариацию формы дерева"
                    >
                      Новый сид
                    </button>
                  </div>

                  {/* Crown shape pills */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#9aa3b2]">Форма кроны</span>
                      <ParamResetButton
                        modified={isParamModified(shapeVal, shapeDef)}
                        onReset={() => resetElementParamKey('shape')}
                        label="Форма кроны"
                        defaultLabel={STYLIZED_TREE_SHAPE_LABELS[shapeDef]}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {FOLIAGE_SCATTER_TREE_SHAPES.map((shape) => {
                        const active = shapeVal === shape;
                        return (
                          <button
                            key={shape}
                            type="button"
                            onClick={() => patchElementParams({ shape })}
                            className={`h-6 px-2 rounded-md text-[13px] font-medium border transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#5d9e77]/18 border-[#5d9e77]/40 text-[#dceee3]'
                                : 'bg-[#111317] border-white/[0.06] text-[#9aa3b2] hover:text-[#f3f5f8]'
                            }`}
                          >
                            {STYLIZED_TREE_SHAPE_LABELS[shape]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Height, Canopy Radius & Lobes */}
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Высота</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={heightVal}
                            min={0.5}
                            max={6}
                            step={0.05}
                            decimals={2}
                            onChange={(nv) => patchElementParams({ height: nv })}
                            ariaLabel="Высота дерева"
                            widthClass="w-11"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={isParamModified(heightVal, heightDef, 0.005)}
                            onReset={() => resetElementParamKey('height')}
                            label="Высота"
                            defaultLabel={formatNum(heightDef, 2)}
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={6}
                        step={0.05}
                        value={Math.max(0.5, Math.min(6, heightVal))}
                        style={{ '--slider-pct': `${Math.max(0, Math.min(100, ((heightVal - 0.5) / 5.5) * 100))}%` } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) => patchElementParams({ height: parseFloat(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Радиус кроны</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={canopyRVal}
                            min={0.15}
                            max={3}
                            step={0.02}
                            decimals={2}
                            onChange={(nv) => patchElementParams({ canopyRadius: nv })}
                            ariaLabel="Радиус кроны"
                            widthClass="w-11"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={
                              selectedElement.paramsPatch?.canopyRadius !== undefined &&
                              isParamModified(canopyRVal, canopyRDef, 0.005)
                            }
                            onReset={() => resetElementParamKey('canopyRadius')}
                            label="Радиус кроны"
                            defaultLabel={formatNum(canopyRDef, 2)}
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0.15}
                        max={3}
                        step={0.02}
                        value={Math.max(0.15, Math.min(3, canopyRVal))}
                        style={{ '--slider-pct': `${Math.max(0, Math.min(100, ((canopyRVal - 0.15) / 2.85) * 100))}%` } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) => patchElementParams({ canopyRadius: parseFloat(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Лопасти кроны</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={lobesVal}
                            min={3}
                            max={14}
                            step={1}
                            decimals={0}
                            onChange={(nv) => patchElementParams({ lobes: Math.round(nv) })}
                            ariaLabel="Лопасти кроны"
                            widthClass="w-10"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={isParamModified(lobesVal, lobesDef, 0.5)}
                            onReset={() => resetElementParamKey('lobes')}
                            label="Лопасти кроны"
                            defaultLabel={String(lobesDef)}
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={3}
                        max={14}
                        step={1}
                        value={Math.max(3, Math.min(14, lobesVal))}
                        style={{ '--slider-pct': `${Math.max(0, Math.min(100, ((lobesVal - 3) / 11) * 100))}%` } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) => patchElementParams({ lobes: parseInt(e.target.value, 10) })}
                        className="studio-slider w-full"
                      />
                    </div>

                    {leafParticlesVal && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[13px]">
                          <span className="text-[#9aa3b2] truncate">Плотность листвы</span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <EditableNumber
                              value={leafDensityVal}
                              min={0.2}
                              max={2.5}
                              step={0.05}
                              decimals={2}
                              onChange={(nv) => patchElementParams({ leafDensity: nv })}
                              ariaLabel="Плотность листвы"
                              widthClass="w-11"
                              textClassName="text-[13px] text-[#f3f5f8]"
                            />
                            <ParamResetButton
                              modified={isParamModified(leafDensityVal, leafDensityDef, 0.005)}
                              onReset={() => resetElementParamKey('leafDensity')}
                              label="Плотность листвы"
                              defaultLabel={formatNum(leafDensityDef, 2)}
                            />
                          </div>
                        </div>
                        <input
                          type="range"
                          min={0.2}
                          max={2.5}
                          step={0.05}
                          value={Math.max(0.2, Math.min(2.5, leafDensityVal))}
                          style={{ '--slider-pct': `${Math.max(0, Math.min(100, ((leafDensityVal - 0.2) / 2.3) * 100))}%` } as React.CSSProperties}
                          onPointerDown={beginHistoryBatch}
                          onPointerUp={endHistoryBatch}
                          onBlur={endHistoryBatch}
                          onChange={(e) => patchElementParams({ leafDensity: parseFloat(e.target.value) })}
                          className="studio-slider w-full"
                        />
                      </div>
                    )}
                  </div>

                  {/* Toggles: 3D Leaves & Base Grass Tufts */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={leafParticlesVal}
                      onClick={() => patchElementParams({ leafParticles: !leafParticlesVal })}
                      className="flex items-center justify-between h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] cursor-pointer"
                      title={
                        isParamModified(leafParticlesVal, leafParticlesDef)
                          ? `По умолчанию: ${leafParticlesDef ? 'Вкл' : 'Выкл'}`
                          : undefined
                      }
                    >
                      <span className="truncate">3D листья</span>
                      <span
                        className={`w-6.5 h-3.5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                          leafParticlesVal ? 'bg-[#5d9e77] justify-end' : 'bg-[#2a2d36] justify-start'
                        }`}
                      >
                        <span className="w-2.5 h-2.5 rounded-full bg-white" />
                      </span>
                    </button>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={grassTuftsVal}
                      onClick={() => patchElementParams({ grassTufts: !grassTuftsVal })}
                      className="flex items-center justify-between h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] cursor-pointer"
                      title={
                        isParamModified(grassTuftsVal, grassTuftsDef)
                          ? `По умолчанию: ${grassTuftsDef ? 'Вкл' : 'Выкл'}`
                          : undefined
                      }
                    >
                      <span className="truncate">Трава у корней</span>
                      <span
                        className={`w-6.5 h-3.5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                          grassTuftsVal ? 'bg-[#5d9e77] justify-end' : 'bg-[#2a2d36] justify-start'
                        }`}
                      >
                        <span className="w-2.5 h-2.5 rounded-full bg-white" />
                      </span>
                    </button>
                  </div>

                  {/* Branching-specific skeleton controls */}
                  {shapeVal === 'branching' && (
                    <div className="pt-1.5 border-t border-white/[0.06] space-y-2">
                      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[13px]">
                            <span className="text-[#9aa3b2] truncate">Ветви</span>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <EditableNumber
                                value={branchCountVal}
                                min={2}
                                max={8}
                                step={1}
                                decimals={0}
                                onChange={(nv) => patchElementParams({ branchCount: Math.round(nv) })}
                                ariaLabel="Количество ветвей"
                                widthClass="w-10"
                                textClassName="text-[13px] text-[#f3f5f8]"
                              />
                              <ParamResetButton
                                modified={isParamModified(branchCountVal, branchCountDef, 0.5)}
                                onReset={() => resetElementParamKey('branchCount')}
                                label="Ветви"
                                defaultLabel={String(branchCountDef)}
                              />
                            </div>
                          </div>
                          <input
                            type="range"
                            min={2}
                            max={8}
                            step={1}
                            value={Math.max(2, Math.min(8, branchCountVal))}
                            style={{ '--slider-pct': `${Math.max(0, Math.min(100, ((branchCountVal - 2) / 6) * 100))}%` } as React.CSSProperties}
                            onPointerDown={beginHistoryBatch}
                            onPointerUp={endHistoryBatch}
                            onBlur={endHistoryBatch}
                            onChange={(e) => patchElementParams({ branchCount: parseInt(e.target.value, 10) })}
                            className="studio-slider w-full"
                          />
                        </div>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[13px]">
                            <span className="text-[#9aa3b2] truncate">Разлёт</span>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <EditableNumber
                                value={branchSpreadVal}
                                min={0.25}
                                max={1.2}
                                step={0.02}
                                decimals={2}
                                onChange={(nv) => patchElementParams({ branchSpread: nv })}
                                ariaLabel="Разлёт ветвей"
                                widthClass="w-11"
                                textClassName="text-[13px] text-[#f3f5f8]"
                              />
                              <ParamResetButton
                                modified={isParamModified(branchSpreadVal, branchSpreadDef, 0.005)}
                                onReset={() => resetElementParamKey('branchSpread')}
                                label="Разлёт"
                                defaultLabel={formatNum(branchSpreadDef, 2)}
                              />
                            </div>
                          </div>
                          <input
                            type="range"
                            min={0.25}
                            max={1.2}
                            step={0.02}
                            value={Math.max(0.25, Math.min(1.2, branchSpreadVal))}
                            style={{ '--slider-pct': `${Math.max(0, Math.min(100, ((branchSpreadVal - 0.25) / 0.95) * 100))}%` } as React.CSSProperties}
                            onPointerDown={beginHistoryBatch}
                            onPointerUp={endHistoryBatch}
                            onBlur={endHistoryBatch}
                            onChange={(e) => patchElementParams({ branchSpread: parseFloat(e.target.value) })}
                            className="studio-slider w-full"
                          />
                        </div>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[13px]">
                            <span className="text-[#9aa3b2] truncate">Корни</span>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <EditableNumber
                                value={rootCountVal}
                                min={0}
                                max={8}
                                step={1}
                                decimals={0}
                                onChange={(nv) => patchElementParams({ rootCount: Math.round(nv) })}
                                ariaLabel="Количество корней"
                                widthClass="w-10"
                                textClassName="text-[13px] text-[#f3f5f8]"
                              />
                              <ParamResetButton
                                modified={isParamModified(rootCountVal, rootCountDef, 0.5)}
                                onReset={() => resetElementParamKey('rootCount')}
                                label="Корни"
                                defaultLabel={String(rootCountDef)}
                              />
                            </div>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={8}
                            step={1}
                            value={Math.max(0, Math.min(8, rootCountVal))}
                            style={{ '--slider-pct': `${Math.max(0, Math.min(100, (rootCountVal / 8) * 100))}%` } as React.CSSProperties}
                            onPointerDown={beginHistoryBatch}
                            onPointerUp={endHistoryBatch}
                            onBlur={endHistoryBatch}
                            onChange={(e) => patchElementParams({ rootCount: parseInt(e.target.value, 10) })}
                            className="studio-slider w-full"
                          />
                        </div>

                        <div className="flex items-end">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={hangingVinesVal}
                            onClick={() => patchElementParams({ hangingVines: !hangingVinesVal })}
                            className="w-full flex items-center justify-between h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] cursor-pointer"
                            title={
                              isParamModified(hangingVinesVal, hangingVinesDef)
                                ? `По умолчанию: ${hangingVinesDef ? 'Вкл' : 'Выкл'}`
                                : undefined
                            }
                          >
                            <span className="truncate">Лианы</span>
                            <span
                              className={`w-6.5 h-3.5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                                hangingVinesVal ? 'bg-[#5d9e77] justify-end' : 'bg-[#2a2d36] justify-start'
                              }`}
                            >
                              <span className="w-2.5 h-2.5 rounded-full bg-white" />
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Seed row */}
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="text-[#9aa3b2]">Сид</span>
                    <div className="flex items-center gap-1">
                      <EditableNumber
                        value={seedVal}
                        min={1}
                        max={999999}
                        step={1}
                        decimals={0}
                        onChange={(nv) => patchElementParams({ seed: Math.round(nv) })}
                        ariaLabel="Сид дерева"
                        widthClass="w-16"
                        textClassName="text-[13px] text-[#f3f5f8]"
                      />
                      <ParamResetButton
                        modified={isParamModified(seedVal, seedDef, 0.5)}
                        onReset={() => resetElementParamKey('seed')}
                        label="Сид"
                        defaultLabel={String(seedDef)}
                      />
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Procedural Stylized Bush Controls: stylized_bush */}
            {selectedElement.type === 'stylized_bush' && (() => {
              const ep = selectedElement.effectiveParams as unknown as StylizedBushParams;
              const bp = selectedElement.baseParams as unknown as StylizedBushParams;
              const radiusVal = ep.radius ?? 0.35;
              const radiusDef = bp.radius ?? 0.35;
              const heightScaleVal = ep.heightScale ?? 0.75;
              const heightScaleDef = bp.heightScale ?? 0.75;
              const lobesVal = Math.round(ep.lobes ?? 5);
              const lobesDef = Math.round(bp.lobes ?? 5);
              const leafParticlesVal = ep.leafParticles !== false;
              const leafDensityVal = ep.leafDensity ?? 1.0;
              const leafDensityDef = bp.leafDensity ?? 1.0;
              const grassTuftsVal = ep.grassTufts !== false;
              const flowersVal = Boolean(ep.flowers);
              const seedVal = Math.round(ep.seed ?? 1);
              const seedDef = Math.round(bp.seed ?? 1);

              return (
                <div className="pt-2.5 border-t border-white/[0.08] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-[#f3f5f8] flex items-center gap-1.5">
                      <Trees className="w-3.5 h-3.5 text-[#74c69d]" strokeWidth={1.6} />
                      <span>Параметры куста</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        patchElementParams({
                          seed: Math.floor(Math.random() * 99999) + 1,
                        })
                      }
                      className="h-6 px-2 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] font-medium text-[#dce4f5] transition-colors cursor-pointer"
                      title="Сгенерировать новую вариацию формы куста"
                    >
                      Новый сид
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Радиус</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={radiusVal}
                            min={0.12}
                            max={1.8}
                            step={0.02}
                            decimals={2}
                            onChange={(nv) => patchElementParams({ radius: nv })}
                            ariaLabel="Радиус куста"
                            widthClass="w-11"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={isParamModified(radiusVal, radiusDef, 0.005)}
                            onReset={() => resetElementParamKey('radius')}
                            label="Радиус"
                            defaultLabel={formatNum(radiusDef, 2)}
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0.12}
                        max={1.8}
                        step={0.02}
                        value={Math.max(0.12, Math.min(1.8, radiusVal))}
                        style={{ '--slider-pct': `${Math.max(0, Math.min(100, ((radiusVal - 0.12) / 1.68) * 100))}%` } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) => patchElementParams({ radius: parseFloat(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Высота</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={heightScaleVal}
                            min={0.3}
                            max={1.8}
                            step={0.05}
                            decimals={2}
                            onChange={(nv) => patchElementParams({ heightScale: nv })}
                            ariaLabel="Высота куста"
                            widthClass="w-11"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={isParamModified(heightScaleVal, heightScaleDef, 0.005)}
                            onReset={() => resetElementParamKey('heightScale')}
                            label="Высота"
                            defaultLabel={formatNum(heightScaleDef, 2)}
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0.3}
                        max={1.8}
                        step={0.05}
                        value={Math.max(0.3, Math.min(1.8, heightScaleVal))}
                        style={{ '--slider-pct': `${Math.max(0, Math.min(100, ((heightScaleVal - 0.3) / 1.5) * 100))}%` } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) => patchElementParams({ heightScale: parseFloat(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Лопасти</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={lobesVal}
                            min={2}
                            max={10}
                            step={1}
                            decimals={0}
                            onChange={(nv) => patchElementParams({ lobes: Math.round(nv) })}
                            ariaLabel="Лопасти куста"
                            widthClass="w-10"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={isParamModified(lobesVal, lobesDef, 0.5)}
                            onReset={() => resetElementParamKey('lobes')}
                            label="Лопасти"
                            defaultLabel={String(lobesDef)}
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={2}
                        max={10}
                        step={1}
                        value={Math.max(2, Math.min(10, lobesVal))}
                        style={{ '--slider-pct': `${Math.max(0, Math.min(100, ((lobesVal - 2) / 8) * 100))}%` } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) => patchElementParams({ lobes: parseInt(e.target.value, 10) })}
                        className="studio-slider w-full"
                      />
                    </div>

                    {leafParticlesVal && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[13px]">
                          <span className="text-[#9aa3b2] truncate">Плотность листвы</span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <EditableNumber
                              value={leafDensityVal}
                              min={0.2}
                              max={2.5}
                              step={0.05}
                              decimals={2}
                              onChange={(nv) => patchElementParams({ leafDensity: nv })}
                              ariaLabel="Плотность листвы куста"
                              widthClass="w-11"
                              textClassName="text-[13px] text-[#f3f5f8]"
                            />
                            <ParamResetButton
                              modified={isParamModified(leafDensityVal, leafDensityDef, 0.005)}
                              onReset={() => resetElementParamKey('leafDensity')}
                              label="Плотность листвы"
                              defaultLabel={formatNum(leafDensityDef, 2)}
                            />
                          </div>
                        </div>
                        <input
                          type="range"
                          min={0.2}
                          max={2.5}
                          step={0.05}
                          value={Math.max(0.2, Math.min(2.5, leafDensityVal))}
                          style={{ '--slider-pct': `${Math.max(0, Math.min(100, ((leafDensityVal - 0.2) / 2.3) * 100))}%` } as React.CSSProperties}
                          onPointerDown={beginHistoryBatch}
                          onPointerUp={endHistoryBatch}
                          onBlur={endHistoryBatch}
                          onChange={(e) => patchElementParams({ leafDensity: parseFloat(e.target.value) })}
                          className="studio-slider w-full"
                        />
                      </div>
                    )}
                  </div>

                  {/* Toggles: 3D Leaves, Base Grass Tufts, Flowers */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={leafParticlesVal}
                      onClick={() => patchElementParams({ leafParticles: !leafParticlesVal })}
                      className="flex items-center justify-between h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] cursor-pointer"
                    >
                      <span className="truncate">3D листья</span>
                      <span
                        className={`w-6.5 h-3.5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                          leafParticlesVal ? 'bg-[#5d9e77] justify-end' : 'bg-[#2a2d36] justify-start'
                        }`}
                      >
                        <span className="w-2.5 h-2.5 rounded-full bg-white" />
                      </span>
                    </button>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={flowersVal}
                      onClick={() => patchElementParams({ flowers: !flowersVal })}
                      className="flex items-center justify-between h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] cursor-pointer"
                    >
                      <span className="truncate">Цветы</span>
                      <span
                        className={`w-6.5 h-3.5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                          flowersVal ? 'bg-[#5d9e77] justify-end' : 'bg-[#2a2d36] justify-start'
                        }`}
                      >
                        <span className="w-2.5 h-2.5 rounded-full bg-white" />
                      </span>
                    </button>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={grassTuftsVal}
                    onClick={() => patchElementParams({ grassTufts: !grassTuftsVal })}
                    className="w-full flex items-center justify-between h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] cursor-pointer"
                  >
                    <span>Трава у основания</span>
                    <span
                      className={`w-6.5 h-3.5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                        grassTuftsVal ? 'bg-[#5d9e77] justify-end' : 'bg-[#2a2d36] justify-start'
                      }`}
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-white" />
                    </span>
                  </button>

                  {/* Seed row */}
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="text-[#9aa3b2]">Сид</span>
                    <div className="flex items-center gap-1">
                      <EditableNumber
                        value={seedVal}
                        min={1}
                        max={999999}
                        step={1}
                        decimals={0}
                        onChange={(nv) => patchElementParams({ seed: Math.round(nv) })}
                        ariaLabel="Сид куста"
                        widthClass="w-16"
                        textClassName="text-[13px] text-[#f3f5f8]"
                      />
                      <ParamResetButton
                        modified={isParamModified(seedVal, seedDef, 0.5)}
                        onReset={() => resetElementParamKey('seed')}
                        label="Сид"
                        defaultLabel={String(seedDef)}
                      />
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Procedural Flower Bed Controls: flower_bed */}
            {selectedElement.type === 'flower_bed' && (() => {
              const ep = selectedElement.effectiveParams as unknown as FlowerBedParams;
              const bp = selectedElement.baseParams as unknown as FlowerBedParams;
              const widthVal = ep.width ?? 0.9;
              const widthDef = bp.width ?? 0.9;
              const depthVal = ep.depth ?? 0.45;
              const depthDef = bp.depth ?? 0.45;
              const heightVal = ep.height ?? 0.22;
              const heightDef = bp.height ?? 0.22;
              const densityVal = Math.round(ep.density ?? 10);
              const densityDef = Math.round(bp.density ?? 10);
              const grassTuftsVal = ep.grassTufts !== false;
              const seedVal = Math.round(ep.seed ?? 1);
              const seedDef = Math.round(bp.seed ?? 1);

              return (
                <div className="pt-2.5 border-t border-white/[0.08] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-[#f3f5f8] flex items-center gap-1.5">
                      <Trees className="w-3.5 h-3.5 text-[#74c69d]" strokeWidth={1.6} />
                      <span>Параметры клумбы</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        patchElementParams({
                          seed: Math.floor(Math.random() * 99999) + 1,
                        })
                      }
                      className="h-6 px-2 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] font-medium text-[#dce4f5] transition-colors cursor-pointer"
                      title="Сгенерировать новую раскладку цветов"
                    >
                      Новый сид
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Ширина</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={widthVal}
                            min={0.35}
                            max={4}
                            step={0.05}
                            decimals={2}
                            onChange={(nv) => patchElementParams({ width: nv })}
                            ariaLabel="Ширина клумбы"
                            widthClass="w-11"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={isParamModified(widthVal, widthDef, 0.005)}
                            onReset={() => resetElementParamKey('width')}
                            label="Ширина"
                            defaultLabel={formatNum(widthDef, 2)}
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0.35}
                        max={4}
                        step={0.05}
                        value={Math.max(0.35, Math.min(4, widthVal))}
                        style={{ '--slider-pct': `${Math.max(0, Math.min(100, ((widthVal - 0.35) / 3.65) * 100))}%` } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) => patchElementParams({ width: parseFloat(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Глубина</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={depthVal}
                            min={0.24}
                            max={3}
                            step={0.05}
                            decimals={2}
                            onChange={(nv) => patchElementParams({ depth: nv })}
                            ariaLabel="Глубина клумбы"
                            widthClass="w-11"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={isParamModified(depthVal, depthDef, 0.005)}
                            onReset={() => resetElementParamKey('depth')}
                            label="Глубина"
                            defaultLabel={formatNum(depthDef, 2)}
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0.24}
                        max={3}
                        step={0.05}
                        value={Math.max(0.24, Math.min(3, depthVal))}
                        style={{ '--slider-pct': `${Math.max(0, Math.min(100, ((depthVal - 0.24) / 2.76) * 100))}%` } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) => patchElementParams({ depth: parseFloat(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Высота</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={heightVal}
                            min={0.1}
                            max={1.2}
                            step={0.02}
                            decimals={2}
                            onChange={(nv) => patchElementParams({ height: nv })}
                            ariaLabel="Высота клумбы"
                            widthClass="w-11"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={isParamModified(heightVal, heightDef, 0.005)}
                            onReset={() => resetElementParamKey('height')}
                            label="Высота"
                            defaultLabel={formatNum(heightDef, 2)}
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0.1}
                        max={1.2}
                        step={0.02}
                        value={Math.max(0.1, Math.min(1.2, heightVal))}
                        style={{ '--slider-pct': `${Math.max(0, Math.min(100, ((heightVal - 0.1) / 1.1) * 100))}%` } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) => patchElementParams({ height: parseFloat(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">Плотность цветов</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={densityVal}
                            min={3}
                            max={30}
                            step={1}
                            decimals={0}
                            onChange={(nv) => patchElementParams({ density: Math.round(nv) })}
                            ariaLabel="Плотность цветов"
                            widthClass="w-10"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={isParamModified(densityVal, densityDef, 0.5)}
                            onReset={() => resetElementParamKey('density')}
                            label="Плотность цветов"
                            defaultLabel={String(densityDef)}
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={3}
                        max={30}
                        step={1}
                        value={Math.max(3, Math.min(30, densityVal))}
                        style={{ '--slider-pct': `${Math.max(0, Math.min(100, ((densityVal - 3) / 27) * 100))}%` } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) => patchElementParams({ density: parseInt(e.target.value, 10) })}
                        className="studio-slider w-full"
                      />
                    </div>
                  </div>

                  {/* Grass tufts toggle */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={grassTuftsVal}
                    onClick={() => patchElementParams({ grassTufts: !grassTuftsVal })}
                    className="w-full flex items-center justify-between h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] cursor-pointer"
                  >
                    <span>Трава</span>
                    <span
                      className={`w-6.5 h-3.5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                        grassTuftsVal ? 'bg-[#5d9e77] justify-end' : 'bg-[#2a2d36] justify-start'
                      }`}
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-white" />
                    </span>
                  </button>

                  {/* Seed row */}
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="text-[#9aa3b2]">Сид</span>
                    <div className="flex items-center gap-1">
                      <EditableNumber
                        value={seedVal}
                        min={1}
                        max={999999}
                        step={1}
                        decimals={0}
                        onChange={(nv) => patchElementParams({ seed: Math.round(nv) })}
                        ariaLabel="Сид клумбы"
                        widthClass="w-16"
                        textClassName="text-[13px] text-[#f3f5f8]"
                      />
                      <ParamResetButton
                        modified={isParamModified(seedVal, seedDef, 0.5)}
                        onReset={() => resetElementParamKey('seed')}
                        label="Сид"
                        defaultLabel={String(seedDef)}
                      />
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Convert any mesh generator into editable polygon_mesh */}
            {!NON_CONVERTIBLE_TO_POLYGON.has(selectedElement.type) && (
              <div className="pt-2.5 border-t border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => convertElementToPolygonMesh(selectedElement.id)}
                  className="w-full h-7 px-2.5 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] font-medium text-[#f3f5f8] hover:text-[#f3f5f8] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  title="Извлечь текущую 3D-геометрию элемента в редактируемый polygon_mesh"
                >
                  <Pentagon className="w-3.5 h-3.5 text-[#4d88ff]" strokeWidth={1.5} />
                  <span>Конвертировать в полигоны</span>
                </button>
              </div>
            )}
          </>
        )}
      </div>
    );
  },
);

interface GroupTreeNode {
  group: ElementGroup;
  isCategory: boolean;
  children: GroupTreeNode[];
  directItems: OutlinerElementItem[];
  totalMatchingElements: number;
  effectivelyHidden: boolean;
}

export const ElementsTab: React.FC = React.memo(() => {
  const [query, setQuery] = useState('');
  const [showHiddenOnly, setShowHiddenOnly] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [renameGroupDraft, setRenameGroupDraft] = useState('');
  const visibleOrderedIdsRef = useRef<string[]>([]);
  const orderedGroupIdsRef = useRef<string[]>([]);

  // Granular selectors: zero re-renders on buildingRotationY or lighting ticks!
  const blueprint = useStudioStore((s) => s.blueprint);
  const blueprintElements = blueprint?.elements;
  const blueprintPalette = blueprint?.palette;
  const blueprintDefaultLabels = blueprint?.defaultMaterialLabels;
  const materialOverrides = useStudioStore((s) => s.studioState?.materialOverrides);
  const studioMaterialLabels = useStudioStore((s) => s.studioState?.materialLabels);
  const elementOverrides = useStudioStore((s) => s.studioState?.elementOverrides);
  const userGroups = useStudioStore((s) => s.studioState?.groups);
  const userAddedElements = useStudioStore((s) => s.studioState?.userAddedElements);
  const detailLevel = useStudioStore((s) => s.studioState?.detailLevel ?? 100);
  const selectedElementId = useStudioStore((s) => s.selectedElementId);
  const selectedElementIds = useStudioStore((s) => s.selectedElementIds);
  const selectedGroupId = useStudioStore((s) => s.selectedGroupId);
  const selectedGroupIds = useStudioStore((s) => s.selectedGroupIds);
  const hoveredElementId = useStudioStore((s) => s.hoveredElementId);

  const setSelectedElement = useStudioStore((s) => s.setSelectedElement);
  const toggleSelectElement = useStudioStore((s) => s.toggleSelectElement);
  const selectElementRange = useStudioStore((s) => s.selectElementRange);
  const setSelectedGroup = useStudioStore((s) => s.setSelectedGroup);
  const toggleSelectGroup = useStudioStore((s) => s.toggleSelectGroup);
  const selectGroupRange = useStudioStore((s) => s.selectGroupRange);
  const setHoveredElement = useStudioStore((s) => s.setHoveredElement);
  const toggleElementVisibility = useStudioStore((s) => s.toggleElementVisibility);
  const duplicateElement = useStudioStore((s) => s.duplicateElement);
  const deleteElement = useStudioStore((s) => s.deleteElement);
  const createGroupFromSelection = useStudioStore((s) => s.createGroupFromSelection);
  const renameGroup = useStudioStore((s) => s.renameGroup);
  const ungroup = useStudioStore((s) => s.ungroup);
  const toggleGroupVisibility = useStudioStore((s) => s.toggleGroupVisibility);
  const duplicateGroup = useStudioStore((s) => s.duplicateGroup);
  const deleteGroup = useStudioStore((s) => s.deleteGroup);
  const toggleSelectionVisibility = useStudioStore((s) => s.toggleSelectionVisibility);
  const duplicateSelection = useStudioStore((s) => s.duplicateSelection);
  const deleteSelection = useStudioStore((s) => s.deleteSelection);
  const setPolygonBuilderOpen = useStudioStore((s) => s.setPolygonBuilderOpen);
  const addUserElement = useStudioStore((s) => s.addUserElement);
  const setTransformMode = useStudioStore((s) => s.setTransformMode);

  const getSlotLabel = useCallback(
    (slot: MaterialSlotName) =>
      studioMaterialLabels?.[slot] ??
      blueprintDefaultLabels?.[slot] ??
      MATERIAL_SLOT_LABELS[slot],
    [studioMaterialLabels, blueprintDefaultLabels],
  );

  // List semantics: Ctrl+Click toggles individual element, Shift+Click selects contiguous visible range
  const handleSelectRow = useCallback(
    (id: string, modifiers: { shiftKey: boolean; ctrlKey: boolean }) => {
      if (modifiers.shiftKey) {
        selectElementRange(id, visibleOrderedIdsRef.current, { additive: modifiers.ctrlKey });
      } else if (modifiers.ctrlKey) {
        toggleSelectElement(id);
      } else {
        setSelectedElement(id);
      }
    },
    [setSelectedElement, toggleSelectElement, selectElementRange],
  );

  const handleHover = useCallback(
    (id: string | null) => {
      if (id === null) {
        if (useStudioStore.getState().hoveredElementId !== null) {
          setHoveredElement(null);
        }
      } else {
        setHoveredElement(id);
      }
    },
    [setHoveredElement],
  );

  const effectiveGroupsInfo = useMemo(() => {
    if (!blueprint || !elementOverrides || !userAddedElements) {
      return resolveEffectiveGroups(null, null);
    }
    return resolveEffectiveGroups(blueprint, {
      elementOverrides,
      groups: userGroups ?? {},
      userAddedElements,
    } as Parameters<typeof resolveEffectiveGroups>[1]);
  }, [blueprint, elementOverrides, userGroups, userAddedElements]);

  // Computed ONLY when element list or overrides change (NEVER re-runs on detailLevel ticks!)
  const allLiveElements = useMemo<OutlinerElementItem[]>(() => {
    if (!blueprintElements || !elementOverrides || !userAddedElements) return [];
    const seen = new Set<string>();
    const list: OutlinerElementItem[] = [];

    const isHiddenViaGroupChain = (elId: string): boolean => {
      const chain = getElementGroupChainIds(
        elId,
        effectiveGroupsInfo.elementImmediateGroup,
        effectiveGroupsInfo.groups,
      );
      return chain.some((gid) => Boolean(effectiveGroupsInfo.groups[gid]?.hidden));
    };

    const pushEl = (el: BlueprintElement) => {
      if (seen.has(el.id)) return;
      seen.add(el.id);
      const ov: ElementOverride | undefined = elementOverrides[el.id];
      if (ov?.deleted) return;
      const maxDetail =
        ov?.maxDetail === null ? undefined : (ov?.maxDetail ?? el.maxDetail);
      const baseMaterialSlot = getPrimaryMaterialSlot(el);
      const effectiveMaterialSlot = ov?.materialSlot ?? baseMaterialSlot;

      let materialLabel: string;
      let materialSwatch: string;
      if (el.type === 'energy_vfx') {
        const p = { ...(el.params as Record<string, unknown>), ...(ov?.paramsPatch ?? {}) };
        materialLabel = 'VFX';
        materialSwatch = typeof p.color === 'string' ? p.color : '#3dbbff';
      } else if (el.type === 'water_surface') {
        const p = { ...(el.params as Record<string, unknown>), ...(ov?.paramsPatch ?? {}) };
        materialLabel = 'Вода';
        materialSwatch = typeof p.shallowColor === 'string' ? p.shallowColor : '#72f2ff';
      } else if (el.type === 'light_glow') {
        const p = { ...(el.params as Record<string, unknown>), ...(ov?.paramsPatch ?? {}) };
        materialLabel = 'Свет';
        materialSwatch = typeof p.color === 'string' ? p.color : '#ffbe55';
      } else if (el.type === 'particle_vfx') {
        const p = { ...(el.params as Record<string, unknown>), ...(ov?.paramsPatch ?? {}) };
        materialLabel = 'Частицы';
        materialSwatch = typeof p.color === 'string' ? p.color : '#ffd966';
      } else if (effectiveMaterialSlot) {
        const chain = getElementGroupChainIds(
          el.id,
          effectiveGroupsInfo.elementImmediateGroup,
          effectiveGroupsInfo.groups,
        );
        let groupMatColor: string | undefined;
        for (let i = chain.length - 1; i >= 0; i--) {
          const gm = effectiveGroupsInfo.groups[chain[i]]?.customMaterial;
          const gc = gm?.colorLayer?.color ?? gm?.color;
          if (gc) {
            groupMatColor = gc;
            break;
          }
        }
        const slotOv = materialOverrides?.[effectiveMaterialSlot];
        const ownOv = ov?.customMaterial;
        materialLabel = getSlotLabel(effectiveMaterialSlot);
        materialSwatch =
          ownOv?.colorLayer?.color ??
          ownOv?.color ??
          groupMatColor ??
          slotOv?.colorLayer?.color ??
          slotOv?.color ??
          blueprintPalette?.[effectiveMaterialSlot] ??
          DEFAULT_PALETTE[effectiveMaterialSlot];
      } else {
        materialLabel = el.type;
        materialSwatch = CATEGORY_META[ov?.category ?? el.category].dot;
      }

      list.push({
        id: el.id,
        name: ov?.name ?? el.name,
        baseName: el.name,
        type: el.type,
        category: ov?.category ?? el.category,
        baseCategory: el.category,
        materialSlot: effectiveMaterialSlot,
        baseMaterialSlot,
        hasMaterialSlotOverride: Boolean(ov?.materialSlot),
        materialLabel,
        materialSwatch,
        groupId: el.groupId,
        minDetail: ov?.minDetail ?? el.minDetail,
        baseMinDetail: el.minDetail,
        maxDetail,
        isHidden: Boolean(ov?.hidden || isHiddenViaGroupChain(el.id)),
        basePosition: el.position,
        baseRotation: el.rotation,
        baseScale: el.scale,
        positionDelta: ov?.positionDelta,
        rotationDelta: ov?.rotationDelta,
        scaleMult: ov?.scaleMult,
        effectivePosition: addVec3(el.position, ov?.positionDelta),
        effectiveRotation: addVec3(el.rotation, ov?.rotationDelta),
        effectiveScale: mulVec3(el.scale, ov?.scaleMult),
        baseDeform: el.deform,
        deformOverride: ov?.deform,
        baseParams: (el.params ?? {}) as Record<string, unknown>,
        effectiveParams: {
          ...((el.params ?? {}) as Record<string, unknown>),
          ...(ov?.paramsPatch ?? {}),
        },
        paramsPatch: ov?.paramsPatch as Record<string, unknown> | undefined,
      });
    };

    for (const el of blueprintElements) pushEl(el);
    for (const el of userAddedElements) pushEl(el);
    return list;
  }, [
    blueprintElements,
    blueprintPalette,
    materialOverrides,
    elementOverrides,
    userAddedElements,
    effectiveGroupsInfo,
    getSlotLabel,
  ]);

  const hiddenCount = useMemo(
    () => allLiveElements.reduce((acc, el) => acc + (el.isHidden ? 1 : 0), 0),
    [allLiveElements],
  );

  const liveById = useMemo(
    () => new Map(allLiveElements.map((e) => [e.id, e])),
    [allLiveElements],
  );

  const { rootGroupNodes, orphanElements } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const elementMatches = (el: OutlinerElementItem, bypassQuery: boolean): boolean => {
      if (showHiddenOnly && !el.isHidden) return false;
      if (bypassQuery || !q) return true;
      return (
        el.name.toLowerCase().includes(q) ||
        el.id.toLowerCase().includes(q) ||
        el.type.toLowerCase().includes(q) ||
        (el.groupId?.toLowerCase().includes(q) ?? false)
      );
    };

    const claimedIds = new Set<string>();
    const buildNode = (
      gid: string,
      ancestorHidden: boolean,
      ancestorMatchedQuery: boolean,
    ): GroupTreeNode | null => {
      const grp = effectiveGroupsInfo.groups[gid];
      if (!grp) return null;
      const isCategory = grp.source === 'category' || isCategoryGroupId(grp.id);
      const effectivelyHidden = ancestorHidden || Boolean(grp.hidden);
      const groupNameMatches = q.length > 0 && grp.name.toLowerCase().includes(q);
      const bypassQuery = ancestorMatchedQuery || groupNameMatches;

      const childIds = effectiveGroupsInfo.childGroupIds.get(gid) ?? [];
      const children: GroupTreeNode[] = [];
      let totalMatching = 0;
      for (const cid of childIds) {
        const childNode = buildNode(cid, effectivelyHidden, bypassQuery);
        if (childNode) {
          children.push(childNode);
          totalMatching += childNode.totalMatchingElements;
        }
      }

      const directItems: OutlinerElementItem[] = [];
      for (const mid of grp.memberIds) {
        claimedIds.add(mid);
        const item = liveById.get(mid);
        if (item && elementMatches(item, bypassQuery)) {
          directItems.push(item);
        }
      }
      totalMatching += directItems.length;

      if (totalMatching === 0 && !groupNameMatches) {
        if (!showHiddenOnly || !effectivelyHidden || q.length > 0) {
          return null;
        }
      }

      return {
        group: grp,
        isCategory,
        children,
        directItems,
        totalMatchingElements: totalMatching,
        effectivelyHidden,
      };
    };

    const roots: GroupTreeNode[] = [];
    for (const rid of effectiveGroupsInfo.rootGroupIds) {
      const node = buildNode(rid, false, false);
      if (node) roots.push(node);
    }

    const orphans = allLiveElements.filter(
      (el) => !claimedIds.has(el.id) && elementMatches(el, false),
    );

    return { rootGroupNodes: roots, orphanElements: orphans };
  }, [effectiveGroupsInfo, liveById, allLiveElements, query, showHiddenOnly]);

  // Exact rendered top-to-bottom visible element & group IDs for WYSIWYG Shift+Click range selection
  const { visibleOrderedIds, orderedGroupIds } = useMemo(() => {
    const outEls: string[] = [];
    const outGroups: string[] = [];
    const walk = (node: GroupTreeNode) => {
      outGroups.push(node.group.id);
      if (collapsedGroups[node.group.id]) return;
      for (const child of node.children) walk(child);
      for (const item of node.directItems) outEls.push(item.id);
    };
    for (const root of rootGroupNodes) walk(root);
    for (const item of orphanElements) outEls.push(item.id);
    return { visibleOrderedIds: outEls, orderedGroupIds: outGroups };
  }, [rootGroupNodes, orphanElements, collapsedGroups]);
  visibleOrderedIdsRef.current = visibleOrderedIds;
  orderedGroupIdsRef.current = orderedGroupIds;

  const selectedElement = useMemo(() => {
    if (selectedGroupId || selectedGroupIds.length > 0 || !selectedElementId) return null;
    return liveById.get(selectedElementId) ?? null;
  }, [liveById, selectedElementId, selectedGroupId, selectedGroupIds.length]);

  const selectedGroup = useMemo(() => {
    if (!selectedGroupId) return null;
    return effectiveGroupsInfo.groups[selectedGroupId] ?? null;
  }, [selectedGroupId, effectiveGroupsInfo]);

  const selectedGroupMemberCount = useMemo(() => {
    if (!selectedGroup) return 0;
    return collectAllGroupMemberIds(selectedGroup.id, effectiveGroupsInfo.groups).length;
  }, [selectedGroup, effectiveGroupsInfo]);

  const selectedGroupPrimaryMaterial = useMemo(() => {
    if (!selectedGroup) {
      return { slot: null as MaterialSlotName | null, label: '-', swatch: '#9aa3b2', mixed: false };
    }
    const memberIds = collectAllGroupMemberIds(selectedGroup.id, effectiveGroupsInfo.groups);
    const items = memberIds
      .map((mid) => liveById.get(mid))
      .filter((it): it is OutlinerElementItem => Boolean(it));
    if (items.length === 0) {
      return { slot: null, label: '-', swatch: '#9aa3b2', mixed: false };
    }
    const first = items[0];
    const distinctSlots = new Set(items.map((it) => it.materialSlot).filter(Boolean));
    const mixed = distinctSlots.size > 1;
    return {
      slot: first.materialSlot,
      label: mixed ? `Смешанные (${first.materialLabel}…)` : first.materialLabel,
      swatch: first.materialSwatch,
      mixed,
    };
  }, [selectedGroup, effectiveGroupsInfo, liveById]);

  const selectedGroupIdSet = useMemo(
    () => new Set(selectedGroupIds.length > 0 ? selectedGroupIds : selectedGroupId ? [selectedGroupId] : []),
    [selectedGroupIds, selectedGroupId],
  );

  const parentGroupOfSelectedGroup = useMemo(() => {
    if (!selectedGroup?.parentGroupId) return null;
    return effectiveGroupsInfo.groups[selectedGroup.parentGroupId] ?? null;
  }, [selectedGroup, effectiveGroupsInfo]);

  const parentGroupOfSelectedElement = useMemo(() => {
    if (!selectedElement) return null;
    const immId = effectiveGroupsInfo.elementImmediateGroup.get(selectedElement.id);
    return immId ? (effectiveGroupsInfo.groups[immId] ?? null) : null;
  }, [selectedElement, effectiveGroupsInfo]);

  // Predict whether Ctrl+G on current multi-selection will create a nested subgroup vs top-level group
  const multiSelectLcaGroup = useMemo(() => {
    if (selectedGroupId || selectedElementIds.length < 2) return null;
    const chains = selectedElementIds
      .filter((id) => liveById.has(id))
      .map((id) =>
        getElementGroupChainIds(
          id,
          effectiveGroupsInfo.elementImmediateGroup,
          effectiveGroupsInfo.groups,
        ),
      );
    const lcaId = findLowestCommonAncestorGroup(chains);
    return lcaId ? (effectiveGroupsInfo.groups[lcaId] ?? null) : null;
  }, [selectedGroupId, selectedElementIds, liveById, effectiveGroupsInfo]);

  const selectedIdSet = useMemo(() => new Set(selectedElementIds), [selectedElementIds]);

  if (!blueprintElements || !elementOverrides) {
    return <div className="p-4 text-[13px] text-[#9aa3b2]">Загрузка элементов...</div>;
  }

  const totalCount = allLiveElements.length;

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const commitInlineGroupRename = () => {
    if (renamingGroupId && renameGroupDraft.trim()) {
      renameGroup(renamingGroupId, renameGroupDraft.trim());
    }
    setRenamingGroupId(null);
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Whole-building silhouette deformation: placed directly below inspector tab bar */}
      <BuildingDeformPanel />

      {/* Search + Quick Add Header */}
      <div className="px-3 py-2.5 border-b border-white/[0.08] flex items-center gap-2 shrink-0">
        <div className="flex-1 flex items-center gap-2 h-8 px-2.5 rounded-lg bg-[#111317] border border-white/[0.08] focus-within:border-[#4d88ff] transition-colors">
          <Search className="w-3.5 h-3.5 text-[#9aa3b2] shrink-0" strokeWidth={1.6} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Поиск (${totalCount})`}
            className="w-full min-w-0 bg-transparent text-[13px] text-[#f3f5f8] placeholder:text-[#9aa3b2] outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-[#9aa3b2] hover:text-[#f3f5f8] cursor-pointer"
              aria-label="Очистить поиск"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.6} />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            const existing = allLiveElements.find((e) => e.type === 'foliage_scatter');
            if (existing) {
              setSelectedElement(existing.id);
              setTransformMode('select');
              return;
            }
            addUserElement({
              id: 'foliage-scatter',
              name: 'Авто-озеленение вокруг здания',
              type: 'foliage_scatter',
              category: 'foliage',
              minDetail: 20,
              position: [0, 0, 0],
              params: {
                seed: Math.floor(Math.random() * 9999) + 1,
                density: 1.0,
                grassDensity: 1.0,
                bushDensity: 0.8,
                treeDensity: 0.6,
                flowerDensity: 0.7,
                exclusionShape: 'circle',
                innerMargin: 0.12,
                outerRadius: 2.6,
                scaleMin: 0.7,
                scaleMax: 1.35,
                clustering: 0.55,
                treeShapes: ['round', 'layered', 'cypress'],
                hugWalls: true,
                groundY: 0,
              },
            });
            setTransformMode('select');
          }}
          disabled={!blueprint}
          className="flex items-center justify-center h-8 w-8 rounded-lg border bg-[#1f232b] hover:bg-[#272c36] border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer shrink-0"
          title="Авто-озеленение вокруг здания (трава, цветы, кусты и деревья)"
          aria-label="Авто-озеленение вокруг здания"
        >
          <Trees className="w-4 h-4 text-[#74c69d]" strokeWidth={1.6} />
        </button>
        <button
          type="button"
          onClick={() => setPolygonBuilderOpen(true)}
          disabled={!blueprint}
          className="flex items-center justify-center h-8 w-8 rounded-lg border bg-[#1f232b] hover:bg-[#272c36] border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer shrink-0"
          title="Сборка полигона (2D-контур → 3D меш)"
          aria-label="Сборка полигона"
        >
          <Pentagon className="w-4 h-4 text-[#4d88ff]" strokeWidth={1.6} />
        </button>
        <QuickAddMenu />
      </div>
      <PolygonEditorPanel />

      {/* Filter toggle: show ONLY hidden elements */}
      <div className="px-3 py-1.5 border-b border-white/[0.08] shrink-0">
        <button
          type="button"
          role="switch"
          aria-checked={showHiddenOnly}
          onClick={() => setShowHiddenOnly((v) => !v)}
          className={`w-full flex items-center justify-between gap-2 h-7 px-2 rounded-lg border text-[13px] transition-colors cursor-pointer ${
            showHiddenOnly
              ? 'bg-[#272c36] border-[#e5a93c]/45 text-[#f3f5f8]'
              : 'bg-[#111317] border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] hover:border-white/[0.14]'
          }`}
          title="Показать в списке только скрытые элементы"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <EyeOff
              className={`w-3.5 h-3.5 shrink-0 ${
                showHiddenOnly || hiddenCount > 0 ? 'text-[#e5a93c]' : 'text-[#9aa3b2]'
              }`}
              strokeWidth={1.6}
            />
            <span className="truncate font-medium">Показать скрытые элементы</span>
          </span>
          <span className="flex items-center gap-2 shrink-0">
            <span
              className={`text-[13px] tabular-nums ${
                hiddenCount > 0 ? 'text-[#e5a93c]' : 'text-[#9aa3b2]'
              }`}
            >
              {hiddenCount}
            </span>
            <span
              className={`w-7 h-4 rounded-full p-0.5 transition-colors duration-150 flex items-center ${
                showHiddenOnly ? 'bg-[#e5a93c] justify-end' : 'bg-[#2a2d36] justify-start'
              }`}
            >
              <span className="w-3 h-3 rounded-full bg-white shadow-sm" />
            </span>
          </span>
        </button>
      </div>

      {/* Outliner List */}
      <div className="flex-1 min-h-[160px] overflow-y-auto px-2 py-2 space-y-2">
        {rootGroupNodes.length === 0 && orphanElements.length === 0 ? (
          <div className="py-10 px-3 text-center text-[13px] text-[#9aa3b2]">
            {showHiddenOnly
              ? query
                ? 'Скрытых элементов по запросу не найдено'
                : 'Скрытых элементов нет'
              : query
                ? 'Ничего не найдено'
                : 'В чертеже нет элементов'}
          </div>
        ) : (
          <>
            {(() => {
              const renderGroupNode = (
                node: GroupTreeNode,
                depth: number,
                ancestorSelected: boolean,
              ): React.ReactNode => {
                const { group, isCategory, children, directItems, totalMatchingElements, effectivelyHidden } = node;
                const isCollapsed = Boolean(collapsedGroups[group.id]);
                const isGroupSelected = selectedGroupIdSet.has(group.id);
                const highlightChildren = ancestorSelected || isGroupSelected;
                const isRenaming = renamingGroupId === group.id;
                const isNested = depth > 0;

                return (
                  <div
                    key={group.id}
                    className={`rounded-lg border transition-colors ${
                      isGroupSelected
                        ? 'border-[#4d88ff]/45 bg-[#4d88ff]/[0.06]'
                        : isNested
                          ? 'border-[#4d88ff]/15 bg-[#151822]/70'
                          : isCategory
                            ? 'border-white/[0.05] bg-white/[0.01]'
                            : 'border-[#4d88ff]/20 bg-[#4d88ff]/[0.025]'
                    }`}
                  >
                    <div
                      onClick={(e) => {
                        const ctrlKey = e.ctrlKey || e.metaKey;
                        if (e.shiftKey || ctrlKey) e.preventDefault();
                        if (e.shiftKey) {
                          selectGroupRange(group.id, orderedGroupIdsRef.current);
                        } else if (ctrlKey) {
                          toggleSelectGroup(group.id);
                        } else {
                          setSelectedGroup(group.id);
                        }
                      }}
                      className={`group/hdr flex items-center gap-1.5 h-8 px-1.5 rounded-lg text-[13px] cursor-pointer select-none transition-colors ${
                        isGroupSelected
                          ? 'bg-[#272c36] text-[#f3f5f8]'
                          : ancestorSelected
                            ? 'bg-[#4d88ff]/[0.09] text-[#dce4f5]'
                            : 'text-[#f3f5f8] hover:bg-white/[0.04]'
                      } ${effectivelyHidden ? 'opacity-55' : ''}`}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleGroup(group.id);
                        }}
                        className="h-5 w-5 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] shrink-0 cursor-pointer"
                        aria-label={isCollapsed ? 'Развернуть группу' : 'Свернуть группу'}
                      >
                        {isCollapsed ? (
                          <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.6} />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.6} />
                        )}
                      </button>

                      {!isCategory ? (
                        <Layers
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isGroupSelected ? 'text-[#4d88ff]' : 'text-[#7ba4ee]'
                          }`}
                          strokeWidth={1.6}
                        />
                      ) : isCollapsed ? (
                        <Folder
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isGroupSelected ? 'text-[#4d88ff]' : 'text-[#8997b3]'
                          }`}
                          strokeWidth={1.6}
                        />
                      ) : (
                        <FolderOpen
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isGroupSelected ? 'text-[#4d88ff]' : 'text-[#8997b3]'
                          }`}
                          strokeWidth={1.6}
                        />
                      )}

                      {isRenaming ? (
                        <div
                          className="flex-1 flex items-center gap-1 min-w-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            autoFocus
                            value={renameGroupDraft}
                            onChange={(e) => setRenameGroupDraft(e.target.value)}
                            onBlur={commitInlineGroupRename}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitInlineGroupRename();
                              else if (e.key === 'Escape') setRenamingGroupId(null);
                            }}
                            className="w-full min-w-0 h-6 px-1.5 rounded bg-[#111317] border border-[#4d88ff] text-[13px] text-[#f3f5f8] outline-none"
                          />
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              commitInlineGroupRename();
                            }}
                            className="h-5 w-5 rounded flex items-center justify-center text-[#4d88ff] hover:bg-white/[0.06] cursor-pointer"
                            aria-label="Сохранить название группы"
                          >
                            <Check className="w-3 h-3" strokeWidth={1.8} />
                          </button>
                        </div>
                      ) : (
                        <span
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setRenamingGroupId(group.id);
                            setRenameGroupDraft(group.name);
                          }}
                          className="flex-1 truncate font-medium leading-none"
                          title={
                            isCategory
                              ? 'Клик: выбрать категорию как группу · двойной клик: переименовать'
                              : 'Клик: выбрать группу · двойной клик: переименовать'
                          }
                        >
                          {group.name}
                        </span>
                      )}

                      <span className="text-[13px] tabular-nums text-[#9aa3b2] shrink-0">
                        {totalMatchingElements}
                      </span>

                      <div
                        className={`flex items-center gap-0.5 shrink-0 transition-opacity ${
                          isGroupSelected || group.hidden || !isCategory
                            ? 'opacity-100'
                            : 'opacity-0 group-hover/hdr:opacity-100'
                        }`}
                      >
                        {!isRenaming && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRenamingGroupId(group.id);
                              setRenameGroupDraft(group.name);
                            }}
                            className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-white/[0.06] cursor-pointer"
                            title="Переименовать"
                            aria-label="Переименовать группу"
                          >
                            <Pencil className="w-3 h-3" strokeWidth={1.5} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleGroupVisibility(group.id);
                          }}
                          className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-white/[0.06] cursor-pointer"
                          title={group.hidden ? 'Показать группу (H)' : 'Скрыть группу (H)'}
                          aria-label={group.hidden ? 'Показать группу' : 'Скрыть группу'}
                        >
                          {group.hidden ? (
                            <EyeOff className="w-3.5 h-3.5 text-[#e5a93c]" strokeWidth={1.5} />
                          ) : (
                            <Eye className="w-3.5 h-3.5" strokeWidth={1.5} />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            duplicateGroup(group.id);
                          }}
                          className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-white/[0.06] cursor-pointer"
                          title="Дублировать группу (Ctrl+J / Ctrl+D)"
                          aria-label="Дублировать группу"
                        >
                          <Copy className="w-3 h-3" strokeWidth={1.5} />
                        </button>
                        {!isCategory && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              ungroup(group.id);
                            }}
                            className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-white/[0.06] cursor-pointer"
                            title="Разгруппировать (Ctrl+Shift+G)"
                            aria-label="Разгруппировать"
                          >
                            <Ungroup className="w-3.5 h-3.5" strokeWidth={1.5} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteGroup(group.id);
                          }}
                          className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#e05d5d] hover:bg-white/[0.06] cursor-pointer"
                          title="Удалить группу и её элементы (Del)"
                          aria-label="Удалить группу"
                        >
                          <Trash2 className="w-3 h-3" strokeWidth={1.5} />
                        </button>
                      </div>
                    </div>

                    {!isCollapsed && (children.length > 0 || directItems.length > 0) && (
                      <div className="px-1.5 pb-1.5 pt-1 space-y-1">
                        {children.map((child) =>
                          renderGroupNode(child, depth + 1, highlightChildren),
                        )}
                        {directItems.length > 0 && (
                          <div className="space-y-0.5">
                            {directItems.map((el) => (
                              <OutlinerRow
                                key={el.id}
                                id={el.id}
                                name={el.name}
                                category={el.category}
                                materialLabel={el.materialLabel}
                                materialSwatch={el.materialSwatch}
                                minDetail={el.minDetail}
                                isSelected={selectedGroupIdSet.size === 0 && selectedIdSet.has(el.id)}
                                isGroupHighlighted={highlightChildren}
                                isHovered={el.id === hoveredElementId}
                                isHidden={el.isHidden}
                                visibleByDetail={isElementVisibleAtDetail(el, detailLevel)}
                                indented
                                onSelect={handleSelectRow}
                                onHover={handleHover}
                                onToggleVisibility={toggleElementVisibility}
                                onDuplicate={duplicateElement}
                                onDelete={deleteElement}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              };

              return rootGroupNodes.map((node) => renderGroupNode(node, 0, false));
            })()}

            {orphanElements.length > 0 && (
              <div className="space-y-0.5">
                {orphanElements.map((el) => (
                  <OutlinerRow
                    key={el.id}
                    id={el.id}
                    name={el.name}
                    category={el.category}
                    materialLabel={el.materialLabel}
                    materialSwatch={el.materialSwatch}
                    minDetail={el.minDetail}
                    isSelected={selectedGroupIdSet.size === 0 && selectedIdSet.has(el.id)}
                    isHovered={el.id === hoveredElementId}
                    isHidden={el.isHidden}
                    visibleByDetail={isElementVisibleAtDetail(el, detailLevel)}
                    onSelect={handleSelectRow}
                    onHover={handleHover}
                    onToggleVisibility={toggleElementVisibility}
                    onDuplicate={duplicateElement}
                    onDelete={deleteElement}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* Multi-Group Batch Action Bar */}
      {selectedGroupIds.length >= 2 && (
        <div className="px-3 py-2 border-t border-white/[0.08] bg-[#181b21] flex items-center justify-between gap-2 shrink-0">
          <span className="text-[13px] font-medium text-[#dce4f5] shrink-0">
            Выбрано групп:{' '}
            <span className="tabular-nums">{selectedGroupIds.length}</span>
          </span>
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              onClick={() => createGroupFromSelection()}
              className="h-7 px-2.5 rounded-md bg-[#4d88ff] hover:bg-[#3c78f2] text-white text-[13px] font-medium flex items-center gap-1.5 transition-colors duration-150 cursor-pointer truncate"
              title="Объединить выбранные группы в супер-группу (Ctrl+G)"
            >
              <Layers className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
              <span className="truncate">Объединить в группу</span>
            </button>
            <button
              type="button"
              onClick={() => toggleSelectionVisibility()}
              className="h-7 w-7 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] cursor-pointer shrink-0"
              title="Скрыть / показать выбранные группы (H)"
            >
              <EyeOff className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={() => duplicateSelection()}
              className="h-7 w-7 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] cursor-pointer shrink-0"
              title="Дублировать выбранные группы (Ctrl+J / Ctrl+D)"
            >
              <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={() => deleteSelection()}
              className="h-7 w-7 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] flex items-center justify-center text-[#9aa3b2] hover:text-[#e05d5d] cursor-pointer shrink-0"
              title="Удалить выбранные группы (Del)"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      )}

      {/* Multi-Select Element Batch Action Bar */}
      {selectedGroupIds.length === 0 && !selectedGroup && selectedElementIds.length >= 2 && (
        <div className="px-3 py-2 border-t border-white/[0.08] bg-[#181b21] flex items-center justify-between gap-2 shrink-0">
          <span className="text-[13px] font-medium text-[#dce4f5]">
            Выбрано: <span className="tabular-nums">{selectedElementIds.length}</span>
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => createGroupFromSelection()}
              className="h-7 px-2.5 rounded-md bg-[#4d88ff] hover:bg-[#3c78f2] text-white text-[13px] font-medium flex items-center gap-1.5 transition-colors duration-150 cursor-pointer"
              title={
                multiSelectLcaGroup
                  ? `Создать кастомную подгруппу внутри «${multiSelectLcaGroup.name}» (Ctrl+G)`
                  : 'Объединить выбранные элементы в группу (Ctrl+G)'
              }
            >
              <Layers className="w-3.5 h-3.5" strokeWidth={2} />
              <span>{multiSelectLcaGroup ? 'Подгруппа' : 'Группа'}</span>
            </button>
            <button
              type="button"
              onClick={() => toggleSelectionVisibility()}
              className="h-7 w-7 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] cursor-pointer"
              title="Скрыть / показать выбранные (H)"
            >
              <EyeOff className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={() => duplicateSelection()}
              className="h-7 w-7 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] cursor-pointer"
              title="Дублировать выбранные (Ctrl+J / Ctrl+D)"
            >
              <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={() => deleteSelection()}
              className="h-7 w-7 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] flex items-center justify-center text-[#9aa3b2] hover:text-[#e05d5d] cursor-pointer"
              title="Удалить выбранные (Del)"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      )}

      {/* Selected Group OR Selected Element Properties */}
      {selectedGroup ? (
        <SelectedGroupPanel
          group={selectedGroup}
          totalMemberCount={selectedGroupMemberCount}
          parentGroup={parentGroupOfSelectedGroup}
          primaryMaterial={selectedGroupPrimaryMaterial}
          getSlotLabel={getSlotLabel}
        />
      ) : (
        <SelectedElementPanel
          selectedElement={selectedElement}
          parentGroup={parentGroupOfSelectedElement}
          getSlotLabel={getSlotLabel}
        />
      )}
    </div>
  );
});
