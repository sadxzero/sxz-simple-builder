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
} from 'lucide-react';
import {
  DEFAULT_DEFORM,
  ELEMENT_CATEGORIES,
  type BlueprintElement,
  type DeformConfig,
  type ElementCategory,
  type ElementGroup,
  type ElementOverride,
  type Vec3,
} from '../types/blueprint';
import { isElementVisibleAtDetail } from '../engine/DetailResolver';
import {
  collectAllGroupMemberIds,
  findLowestCommonAncestorGroup,
  getElementGroupChainIds,
  isCategoryGroupId,
  resolveEffectiveGroups,
} from '../engine/groupTransform';
import { useStudioStore } from '../store/studioStore';
import { QuickAddMenu } from './QuickAddMenu';
import { ParamResetButton, isParamModified } from './ParamResetButton';
import { EditableNumber } from './EditableNumber';

const CATEGORY_META: Record<ElementCategory, { full: string; dot: string }> = {
  structure: { full: 'Конструкция', dot: '#9ea2ad' },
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
}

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
        className="w-full flex items-center justify-between px-3 h-8 text-[11.5px] font-medium text-[#c5c9d4] hover:text-[#f2f3f5] hover:bg-white/[0.03] transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-1.5">
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#686c77]" strokeWidth={1.6} />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#686c77]" strokeWidth={1.6} />
          )}
          <span>Силуэт здания (изгибы)</span>
        </span>
        {isActive && (
          <span className="w-1.5 h-1.5 rounded-full bg-[#5b8ef0]" title="Деформация активна" />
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
            className="w-full flex items-center justify-between gap-2 h-8 px-2.5 rounded-lg bg-[#111215] border border-white/[0.08] hover:border-white/[0.16] transition-colors cursor-pointer"
          >
            <span className="text-[11.5px] font-medium text-[#f2f3f5]">
              Стилизованный силуэт
            </span>
            <span
              className={`w-8 h-4.5 rounded-full p-0.5 transition-colors flex items-center ${
                isActive ? 'bg-[#5b8ef0] justify-end' : 'bg-[#2a2d36] justify-start'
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
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="text-[#9ea2ad] truncate">{s.label}</span>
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
                        textClassName="text-[10.5px] text-[#f2f3f5]"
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
              className="w-full flex items-center justify-center gap-1 h-7 rounded-md text-[11px] bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors cursor-pointer"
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
      className="w-full min-w-0 bg-transparent text-[11px] font-mono text-[#f2f3f5] tabular-nums outline-none"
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
          <span className="text-[11px] text-[#9ea2ad]">{label}</span>
          {unit && <span className="text-[10px] font-mono text-[#686c77]">{unit}</span>}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {axes.map(({ idx, axis, accent }) => {
            const mod = Boolean(axisModified?.[idx]);
            const defLbl = axisDefaultLabels?.[idx];
            return (
              <label
                key={axis}
                className="flex items-center gap-1 h-7 px-1.5 rounded-md bg-[#111215] border border-white/[0.08] focus-within:border-[#5b8ef0] transition-colors"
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
                      ? `Двойной клик — сбросить ${label} ${axis} к ${defLbl}`
                      : undefined
                  }
                  className={`text-[10px] font-mono font-medium select-none shrink-0 ${accent} ${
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
        className={`flex items-center gap-2 h-8 ${indented ? 'pl-4 pr-2' : 'px-2'} rounded-lg text-[12px] cursor-pointer select-none transition-colors ${
          isSelected
            ? 'bg-[#262932] text-[#f2f3f5] ring-1 ring-inset ring-[#5b8ef0]/40'
            : isGroupHighlighted
              ? 'bg-[#5b8ef0]/[0.09] text-[#dce4f5]'
              : isHovered
                ? 'bg-white/[0.04] text-[#f2f3f5]'
                : 'text-[#9ea2ad] hover:bg-white/[0.03] hover:text-[#f2f3f5]'
        } ${isHidden || !visibleByDetail ? 'opacity-50' : ''}`}
      >
        <span
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{ backgroundColor: isSelected ? '#5b8ef0' : catMeta.dot }}
          title={catMeta.full}
        />

        <span className="flex-1 truncate leading-none">{name}</span>

        {minDetail > 0 && (
          <span
            className="text-[10px] font-mono tabular-nums text-[#686c77] shrink-0"
            title={`Появляется при детализации ≥ ${minDetail}%`}
          >
            ≥{minDetail}%
          </span>
        )}

        {/* Mount Lucide SVG icons only when active/hovered/hidden — 0 SVG overhead on idle rows */}
        {showActions && (
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleVisibility(id);
              }}
              className="h-6 w-6 rounded flex items-center justify-center text-[#9ea2ad] hover:text-[#f2f3f5] hover:bg-white/[0.06] cursor-pointer"
              title={isHidden ? 'Показать (H)' : 'Скрыть (H)'}
              aria-label={isHidden ? 'Показать элемент' : 'Скрыть элемент'}
            >
              {isHidden ? (
                <EyeOff className="w-3.5 h-3.5 text-[#d89b44]" strokeWidth={1.5} />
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
              className="h-6 w-6 rounded flex items-center justify-center text-[#9ea2ad] hover:text-[#f2f3f5] hover:bg-white/[0.06] cursor-pointer"
              title="Дублировать (Ctrl+D)"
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
              className="h-6 w-6 rounded flex items-center justify-center text-[#9ea2ad] hover:text-[#e06c75] hover:bg-white/[0.06] cursor-pointer"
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
}> = React.memo(({ group, totalMemberCount, parentGroup }) => {
  const renameGroup = useStudioStore((s) => s.renameGroup);
  const setGroupEffectiveTransform = useStudioStore((s) => s.setGroupEffectiveTransform);
  const resetGroupTransform = useStudioStore((s) => s.resetGroupTransform);
  const resetGroupTransformAxis = useStudioStore((s) => s.resetGroupTransformAxis);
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
    <div className="border-t border-white/[0.08] bg-[#131418] p-3 space-y-3 shrink-0 max-h-[54%] overflow-y-auto">
      {parentGroup && (
        <button
          type="button"
          onClick={() => setSelectedGroup(parentGroup.id)}
          className="w-full flex items-center justify-between gap-2 h-6 px-2 rounded-md bg-[#5b8ef0]/[0.10] hover:bg-[#5b8ef0]/[0.16] border border-[#5b8ef0]/25 text-[10.5px] text-[#a6c4fa] transition-colors cursor-pointer"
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
              <Folder className="w-3.5 h-3.5 text-[#5b8ef0] shrink-0" strokeWidth={1.6} />
            ) : (
              <Layers className="w-3.5 h-3.5 text-[#5b8ef0] shrink-0" strokeWidth={1.6} />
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
              className="w-full min-w-0 bg-transparent text-[13px] font-medium text-[#f2f3f5] border-b border-transparent focus:border-[#5b8ef0] outline-none pb-0.5"
            />
          </div>
          <div className="flex items-center gap-1.5 mt-0.5 text-[10px] font-mono text-[#686c77]">
            <span className="text-[#9ea2ad]">{kindLabel}</span>
            <span>·</span>
            <span>{totalMemberCount} эл.</span>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('materials')}
            className="flex items-center gap-1.5 h-7 px-2 rounded-md bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[11px] font-medium text-[#f2f3f5] transition-colors cursor-pointer"
            title="Общий материал для всей группы"
          >
            <Palette className="w-3.5 h-3.5 text-[#9ea2ad]" strokeWidth={1.5} />
            <span>Материал</span>
          </button>
          {!isCategory && (
            <button
              type="button"
              onClick={() => ungroup(group.id)}
              className="h-7 w-7 rounded-md bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] flex items-center justify-center text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors cursor-pointer"
              title="Разгруппировать (Ctrl+Shift+G)"
              aria-label="Разгруппировать"
            >
              <Ungroup className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          )}
        </div>
      </div>

      <div className="space-y-2.5 pt-2.5 border-t border-white/[0.08]">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-medium text-[#f2f3f5]">Трансформация группы</span>
          <button
            type="button"
            disabled={!anyTransformModified}
            onClick={() => resetGroupTransform(group.id)}
            className="flex items-center gap-1 text-[11px] text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors disabled:opacity-35 cursor-pointer"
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
}> = React.memo(
  ({ selectedElement, parentGroup }) => {
    const applyElementOverride = useStudioStore((s) => s.applyElementOverride);
    const setElementEffectiveTransform = useStudioStore((s) => s.setElementEffectiveTransform);
    const resetElementTransform = useStudioStore((s) => s.resetElementTransform);
    const resetElementTransformAxis = useStudioStore((s) => s.resetElementTransformAxis);
    const resetElementOverrideField = useStudioStore((s) => s.resetElementOverrideField);
    const updateElementDeform = useStudioStore((s) => s.updateElementDeform);
    const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
    const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);
    const setActiveTab = useStudioStore((s) => s.setActiveTab);
    const setSelectedGroup = useStudioStore((s) => s.setSelectedGroup);
    const [deformOpen, setDeformOpen] = useState(false);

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
      <div className="border-t border-white/[0.08] bg-[#131418] p-3 space-y-3 shrink-0 max-h-[54%] overflow-y-auto">
        {!selectedElement ? (
          <div className="flex items-center gap-2 py-2 text-[11.5px] text-[#686c77]">
            <Box className="w-4 h-4 shrink-0" strokeWidth={1.5} />
            <span>Клик — выбрать · Ctrl+Клик — точечно · Shift+Клик — диапазон · Ctrl+G — группа</span>
          </div>
        ) : (
          <>
            {parentGroup && (
              <button
                type="button"
                onClick={() => setSelectedGroup(parentGroup.id)}
                className="w-full flex items-center justify-between gap-2 h-6 px-2 rounded-md bg-[#5b8ef0]/[0.10] hover:bg-[#5b8ef0]/[0.16] border border-[#5b8ef0]/25 text-[10.5px] text-[#a6c4fa] transition-colors cursor-pointer"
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
                    className="w-full min-w-0 bg-transparent text-[13px] font-medium text-[#f2f3f5] border-b border-transparent focus:border-[#5b8ef0] outline-none pb-0.5"
                  />
                  <ParamResetButton
                    modified={nameModified}
                    onReset={() => resetElementOverrideField(selectedElement.id, 'name')}
                    label="Название"
                    defaultLabel={selectedElement.baseName}
                    paramId="element.name"
                  />
                </div>
                <div className="flex items-center gap-1.5 mt-0.5 text-[10px] font-mono text-[#686c77]">
                  <span className="text-[#9ea2ad]">{selectedElement.type}</span>
                  <span>·</span>
                  <span className="truncate">{selectedElement.id}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('materials')}
                className="flex items-center gap-1.5 h-7 px-2 rounded-md bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[11px] font-medium text-[#f2f3f5] shrink-0 transition-colors cursor-pointer"
                title="Перейти к материалу элемента"
              >
                <Palette className="w-3.5 h-3.5 text-[#9ea2ad]" strokeWidth={1.5} />
                <span>Материал</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1.5">
                <span className="flex items-center justify-between text-[11px]">
                  <span className="text-[#9ea2ad]">Категория</span>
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
                  className="w-full h-7 px-2 rounded-md bg-[#111215] border border-white/[0.08] text-[12px] text-[#f2f3f5] outline-none focus:border-[#5b8ef0]"
                >
                  {ELEMENT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat} className="bg-[#16171b] text-[#f2f3f5]">
                      {CATEGORY_META[cat].full}
                    </option>
                  ))}
                </select>
              </label>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#9ea2ad] truncate">Мин. детализация</span>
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
                <span className="text-[12px] font-medium text-[#f2f3f5]">Трансформация</span>
                <button
                  type="button"
                  disabled={!anyTransformModified}
                  onClick={() => resetElementTransform(selectedElement.id)}
                  className="flex items-center gap-1 text-[11px] text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors disabled:opacity-35 cursor-pointer"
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

            {selectedElement.type !== 'energy_vfx' && selectedElement.type !== 'water_surface' && (
              <div className="pt-2.5 border-t border-white/[0.08] space-y-2">
                <button
                  type="button"
                  onClick={() => setDeformOpen((v) => !v)}
                  className="w-full flex items-center justify-between text-[11.5px] font-medium text-[#c5c9d4] hover:text-[#f2f3f5] cursor-pointer"
                >
                  <span className="flex items-center gap-1">
                    {deformOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 text-[#686c77]" strokeWidth={1.6} />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-[#686c77]" strokeWidth={1.6} />
                    )}
                    <span>Форма элемента (изгиб)</span>
                  </span>
                  {selectedElement.deformOverride && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#5b8ef0]" />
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
                            <div className="flex items-center justify-between text-[10.5px]">
                              <span className="text-[#9ea2ad] truncate">{s.label}</span>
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
                                  textClassName="text-[10.5px] text-[#f2f3f5]"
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
                        className="w-full flex items-center justify-center gap-1 h-7 rounded-md text-[11px] bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" strokeWidth={1.5} />
                        <span>Сбросить форму</span>
                      </button>
                    )}
                  </div>
                )}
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

  // Granular selectors: zero re-renders on buildingRotationY, materialOverrides, or lighting ticks!
  const blueprint = useStudioStore((s) => s.blueprint);
  const blueprintElements = blueprint?.elements;
  const elementOverrides = useStudioStore((s) => s.studioState?.elementOverrides);
  const userGroups = useStudioStore((s) => s.studioState?.groups);
  const userAddedElements = useStudioStore((s) => s.studioState?.userAddedElements);
  const detailLevel = useStudioStore((s) => s.studioState?.detailLevel ?? 100);
  const selectedElementId = useStudioStore((s) => s.selectedElementId);
  const selectedElementIds = useStudioStore((s) => s.selectedElementIds);
  const selectedGroupId = useStudioStore((s) => s.selectedGroupId);
  const hoveredElementId = useStudioStore((s) => s.hoveredElementId);

  const setSelectedElement = useStudioStore((s) => s.setSelectedElement);
  const toggleSelectElement = useStudioStore((s) => s.toggleSelectElement);
  const selectElementRange = useStudioStore((s) => s.selectElementRange);
  const setSelectedGroup = useStudioStore((s) => s.setSelectedGroup);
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
  const deleteSelection = useStudioStore((s) => s.deleteSelection);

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
      list.push({
        id: el.id,
        name: ov?.name ?? el.name,
        baseName: el.name,
        type: el.type,
        category: ov?.category ?? el.category,
        baseCategory: el.category,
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
      });
    };

    for (const el of blueprintElements) pushEl(el);
    for (const el of userAddedElements) pushEl(el);
    return list;
  }, [blueprintElements, elementOverrides, userAddedElements, effectiveGroupsInfo]);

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

  // Exact rendered top-to-bottom visible element IDs for WYSIWYG Shift+Click range selection
  const visibleOrderedIds = useMemo(() => {
    const out: string[] = [];
    const walk = (node: GroupTreeNode) => {
      if (collapsedGroups[node.group.id]) return;
      for (const child of node.children) walk(child);
      for (const item of node.directItems) out.push(item.id);
    };
    for (const root of rootGroupNodes) walk(root);
    for (const item of orphanElements) out.push(item.id);
    return out;
  }, [rootGroupNodes, orphanElements, collapsedGroups]);
  visibleOrderedIdsRef.current = visibleOrderedIds;

  const selectedElement = useMemo(() => {
    if (selectedGroupId || !selectedElementId) return null;
    return liveById.get(selectedElementId) ?? null;
  }, [liveById, selectedElementId, selectedGroupId]);

  const selectedGroup = useMemo(() => {
    if (!selectedGroupId) return null;
    return effectiveGroupsInfo.groups[selectedGroupId] ?? null;
  }, [selectedGroupId, effectiveGroupsInfo]);

  const selectedGroupMemberCount = useMemo(() => {
    if (!selectedGroup) return 0;
    return collectAllGroupMemberIds(selectedGroup.id, effectiveGroupsInfo.groups).length;
  }, [selectedGroup, effectiveGroupsInfo]);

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
    return <div className="p-4 text-[12px] text-[#686c77]">Загрузка элементов...</div>;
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
      {/* Whole-building silhouette deformation — placed directly below inspector tab bar */}
      <BuildingDeformPanel />

      {/* Search + Quick Add Header */}
      <div className="px-3 py-2.5 border-b border-white/[0.08] flex items-center gap-2 shrink-0">
        <div className="flex-1 flex items-center gap-2 h-8 px-2.5 rounded-lg bg-[#111215] border border-white/[0.08] focus-within:border-[#5b8ef0] transition-colors">
          <Search className="w-3.5 h-3.5 text-[#686c77] shrink-0" strokeWidth={1.6} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Поиск (${totalCount})`}
            className="w-full min-w-0 bg-transparent text-[12px] text-[#f2f3f5] placeholder:text-[#686c77] outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-[#686c77] hover:text-[#f2f3f5] cursor-pointer"
              aria-label="Очистить поиск"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.6} />
            </button>
          )}
        </div>
        <QuickAddMenu />
      </div>

      {/* Filter toggle: show ONLY hidden elements */}
      <div className="px-3 py-1.5 border-b border-white/[0.08] shrink-0">
        <button
          type="button"
          role="switch"
          aria-checked={showHiddenOnly}
          onClick={() => setShowHiddenOnly((v) => !v)}
          className={`w-full flex items-center justify-between gap-2 h-7 px-2 rounded-lg border text-[11px] transition-colors cursor-pointer ${
            showHiddenOnly
              ? 'bg-[#262932] border-[#d89b44]/45 text-[#f2f3f5]'
              : 'bg-[#111215] border-white/[0.08] text-[#9ea2ad] hover:text-[#f2f3f5] hover:border-white/[0.14]'
          }`}
          title="Показать в списке только скрытые элементы"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <EyeOff
              className={`w-3.5 h-3.5 shrink-0 ${
                showHiddenOnly || hiddenCount > 0 ? 'text-[#d89b44]' : 'text-[#686c77]'
              }`}
              strokeWidth={1.6}
            />
            <span className="truncate font-medium">Показать скрытые элементы</span>
          </span>
          <span className="flex items-center gap-1.5 shrink-0">
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums leading-none ${
                hiddenCount > 0
                  ? 'bg-[#d89b44]/15 text-[#e6b365]'
                  : 'bg-white/[0.05] text-[#686c77]'
              }`}
            >
              {hiddenCount}
            </span>
            <span
              className={`w-7 h-4 rounded-full p-0.5 transition-colors flex items-center ${
                showHiddenOnly ? 'bg-[#d89b44] justify-end' : 'bg-[#2a2d36] justify-start'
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
          <div className="py-10 px-3 text-center text-[12px] text-[#686c77]">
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
                const isGroupSelected = selectedGroupId === group.id;
                const highlightChildren = ancestorSelected || isGroupSelected;
                const isRenaming = renamingGroupId === group.id;
                const isNested = depth > 0;

                return (
                  <div
                    key={group.id}
                    className={`rounded-lg border transition-colors ${
                      isGroupSelected
                        ? 'border-[#5b8ef0]/45 bg-[#5b8ef0]/[0.06]'
                        : isNested
                          ? 'border-[#5b8ef0]/15 bg-[#151822]/70'
                          : isCategory
                            ? 'border-white/[0.05] bg-white/[0.01]'
                            : 'border-[#5b8ef0]/20 bg-[#5b8ef0]/[0.025]'
                    }`}
                  >
                    <div
                      onClick={() => setSelectedGroup(group.id)}
                      className={`group/hdr flex items-center gap-1.5 h-8 px-1.5 rounded-lg text-[12px] cursor-pointer select-none transition-colors ${
                        isGroupSelected
                          ? 'bg-[#262932] text-[#f2f3f5]'
                          : ancestorSelected
                            ? 'bg-[#5b8ef0]/[0.09] text-[#dce4f5]'
                            : 'text-[#c5c9d4] hover:bg-white/[0.04]'
                      } ${effectivelyHidden ? 'opacity-55' : ''}`}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleGroup(group.id);
                        }}
                        className="h-5 w-5 rounded flex items-center justify-center text-[#686c77] hover:text-[#f2f3f5] shrink-0 cursor-pointer"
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
                            isGroupSelected ? 'text-[#5b8ef0]' : 'text-[#7ba4ee]'
                          }`}
                          strokeWidth={1.6}
                        />
                      ) : isCollapsed ? (
                        <Folder
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isGroupSelected ? 'text-[#5b8ef0]' : 'text-[#8997b3]'
                          }`}
                          strokeWidth={1.6}
                        />
                      ) : (
                        <FolderOpen
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isGroupSelected ? 'text-[#5b8ef0]' : 'text-[#8997b3]'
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
                            className="w-full min-w-0 h-6 px-1.5 rounded bg-[#111215] border border-[#5b8ef0] text-[11.5px] text-[#f2f3f5] outline-none"
                          />
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              commitInlineGroupRename();
                            }}
                            className="h-5 w-5 rounded flex items-center justify-center text-[#5b8ef0] hover:bg-white/[0.06] cursor-pointer"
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
                              ? 'Клик — выбрать категорию как группу · двойной клик — переименовать'
                              : 'Клик — выбрать группу · двойной клик — переименовать'
                          }
                        >
                          {group.name}
                        </span>
                      )}

                      <span className="text-[10px] font-mono tabular-nums text-[#686c77] shrink-0">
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
                            className="h-6 w-6 rounded flex items-center justify-center text-[#9ea2ad] hover:text-[#f2f3f5] hover:bg-white/[0.06] cursor-pointer"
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
                          className="h-6 w-6 rounded flex items-center justify-center text-[#9ea2ad] hover:text-[#f2f3f5] hover:bg-white/[0.06] cursor-pointer"
                          title={group.hidden ? 'Показать группу (H)' : 'Скрыть группу (H)'}
                          aria-label={group.hidden ? 'Показать группу' : 'Скрыть группу'}
                        >
                          {group.hidden ? (
                            <EyeOff className="w-3.5 h-3.5 text-[#d89b44]" strokeWidth={1.5} />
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
                          className="h-6 w-6 rounded flex items-center justify-center text-[#9ea2ad] hover:text-[#f2f3f5] hover:bg-white/[0.06] cursor-pointer"
                          title="Дублировать группу (Ctrl+D)"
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
                            className="h-6 w-6 rounded flex items-center justify-center text-[#9ea2ad] hover:text-[#f2f3f5] hover:bg-white/[0.06] cursor-pointer"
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
                          className="h-6 w-6 rounded flex items-center justify-center text-[#9ea2ad] hover:text-[#e06c75] hover:bg-white/[0.06] cursor-pointer"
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
                                minDetail={el.minDetail}
                                isSelected={!selectedGroupId && selectedIdSet.has(el.id)}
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
                    minDetail={el.minDetail}
                    isSelected={!selectedGroupId && selectedIdSet.has(el.id)}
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

      {/* Multi-Select Batch Action Bar */}
      {!selectedGroup && selectedElementIds.length >= 2 && (
        <div className="px-3 py-2 border-t border-white/[0.08] bg-[#161922] flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11.5px] font-medium text-[#dce4f5]">
            Выбрано: <span className="font-mono tabular-nums">{selectedElementIds.length}</span>
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => createGroupFromSelection()}
              className="h-7 px-2 rounded-md bg-[#5b8ef0] hover:bg-[#6d9bf3] text-[#0f1012] text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer"
              title={
                multiSelectLcaGroup
                  ? `Создать кастомную подгруппу внутри «${multiSelectLcaGroup.name}» (Ctrl+G)`
                  : 'Объединить выбранные элементы в группу (Ctrl+G)'
              }
            >
              <Layers className="w-3 h-3" strokeWidth={2} />
              <span>{multiSelectLcaGroup ? 'Подгруппа' : 'Группа'}</span>
              <span className="text-[9.5px] opacity-75 font-mono">Ctrl+G</span>
            </button>
            <button
              type="button"
              onClick={() => toggleSelectionVisibility()}
              className="h-7 w-7 rounded-md bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] flex items-center justify-center text-[#9ea2ad] hover:text-[#f2f3f5] cursor-pointer"
              title="Скрыть / показать выбранные (H)"
            >
              <EyeOff className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={() => deleteSelection()}
              className="h-7 w-7 rounded-md bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] flex items-center justify-center text-[#9ea2ad] hover:text-[#e06c75] cursor-pointer"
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
        />
      ) : (
        <SelectedElementPanel
          selectedElement={selectedElement}
          parentGroup={parentGroupOfSelectedElement}
        />
      )}
    </div>
  );
});
