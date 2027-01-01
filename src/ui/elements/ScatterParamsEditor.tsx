import React from 'react';
import { Layers, Trees } from 'lucide-react';
import {
  FOLIAGE_EXCLUSION_SHAPES,
  FOLIAGE_SCATTER_TREE_SHAPES,
  IVY_GROWTH_DIRECTIONS,
  IVY_TARGET_SIDES,
  type FoliageExclusionShape,
  type FoliageScatterParams,
  type FoliageScatterTreeShape,
  type IvyGrowthDirection,
  type IvyScatterParams,
  type IvyTargetSide,
  type IvyTargetZone,
} from '../../types/blueprint';
import { useStudioStore } from '../../store/studioStore';
import { EditableNumber } from '../EditableNumber';
import { ParamResetButton, isParamModified } from '../ParamResetButton';
import {
  FOLIAGE_AREA_SLIDERS,
  FOLIAGE_EXCLUSION_SHAPE_LABELS,
  FOLIAGE_LAYER_SLIDERS,
  FOLIAGE_SCATTER_SHAPE_LABELS,
  IVY_GROWTH_LABELS,
  IVY_SIDE_LABELS,
  IVY_SLIDERS,
  IVY_ZONE_LABELS,
  formatNum,
  type OutlinerElementItem,
} from './elementSpecs';

export interface ScatterParamsEditorProps {
  selectedElement: OutlinerElementItem;
  patchElementParams: (patch: Record<string, unknown>, opts?: { recordHistory?: boolean }) => void;
  resetElementParamKey: (key: string) => void;
}

export const ScatterParamsEditor: React.FC<ScatterParamsEditorProps> = React.memo(
  ({ selectedElement, patchElementParams, resetElementParamKey }) => {
    const applyElementOverride = useStudioStore((s) => s.applyElementOverride);
    const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
    const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);
    const bakeFoliageScatterToElements = useStudioStore((s) => s.bakeFoliageScatterToElements);

    if (selectedElement.type === 'foliage_scatter') {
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
              style={
                { '--slider-pct': `${Math.max(0, Math.min(100, (densityVal / 2) * 100))}%` } as React.CSSProperties
              }
              onPointerDown={beginHistoryBatch}
              onPointerUp={endHistoryBatch}
              onBlur={endHistoryBatch}
              onChange={(e) => patchElementParams({ density: parseFloat(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            {FOLIAGE_LAYER_SLIDERS.map((s) => {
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
                    style={
                      { '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties
                    }
                    onPointerDown={beginHistoryBatch}
                    onPointerUp={endHistoryBatch}
                    onBlur={endHistoryBatch}
                    onChange={(e) => patchElementParams({ [s.key]: parseFloat(e.target.value) })}
                    className="studio-slider w-full"
                  />
                </div>
              );
            })}
          </div>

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
                  style={
                    { '--slider-pct': `${Math.max(0, Math.min(100, (innerRadiusVal / 10) * 100))}%` } as React.CSSProperties
                  }
                  onPointerDown={beginHistoryBatch}
                  onPointerUp={endHistoryBatch}
                  onBlur={endHistoryBatch}
                  onChange={(e) => patchElementParams({ innerRadius: parseFloat(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-2 pt-1">
            {FOLIAGE_AREA_SLIDERS.map((s) => {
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
                    style={
                      { '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties
                    }
                    onPointerDown={beginHistoryBatch}
                    onPointerUp={endHistoryBatch}
                    onBlur={endHistoryBatch}
                    onChange={(e) => patchElementParams({ [s.key]: parseFloat(e.target.value) })}
                    className="studio-slider w-full"
                  />
                </div>
              );
            })}
          </div>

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
    }

    if (selectedElement.type === 'ivy_scatter') {
      const ep = selectedElement.effectiveParams as unknown as IvyScatterParams;
      const bp = selectedElement.baseParams as unknown as IvyScatterParams;
      const seedVal = Math.round(ep.seed ?? 108);
      const seedDef = Math.round(bp.seed ?? 108);
      const growthDir: IvyGrowthDirection = ep.growthDirection ?? 'up';
      const avoidGlassVal = ep.avoidGlass !== false;
      const activeZones: IvyTargetZone[] =
        Array.isArray(ep.targetZones) && ep.targetZones.length > 0 ? ep.targetZones : ['walls'];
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

          <div className="space-y-2">
            {IVY_SLIDERS.map((sl) => {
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
    }

    return null;
  },
);
