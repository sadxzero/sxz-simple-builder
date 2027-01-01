import React from 'react';
import { Trees } from 'lucide-react';
import {
  FOLIAGE_SCATTER_TREE_SHAPES,
  type FlowerBedParams,
  type StylizedBushParams,
  type StylizedTreeParams,
} from '../../types/blueprint';
import { useStudioStore } from '../../store/studioStore';
import { EditableNumber } from '../EditableNumber';
import { ParamResetButton, isParamModified } from '../ParamResetButton';
import {
  STYLIZED_TREE_SHAPE_LABELS,
  formatNum,
  type OutlinerElementItem,
} from './elementSpecs';

interface PlantSliderFieldProps {
  label: string;
  ariaLabel: string;
  value: number;
  defaultLabel: string;
  modified: boolean;
  min: number;
  max: number;
  step: number;
  decimals: number;
  widthClass?: string;
  integer?: boolean;
  onChange: (nextVal: number) => void;
  onReset: () => void;
  onBeginBatch: () => void;
  onEndBatch: () => void;
}

const PlantSliderField: React.FC<PlantSliderFieldProps> = ({
  label,
  ariaLabel,
  value,
  defaultLabel,
  modified,
  min,
  max,
  step,
  decimals,
  widthClass = 'w-11',
  integer = false,
  onChange,
  onReset,
  onBeginBatch,
  onEndBatch,
}) => {
  const clamped = Math.max(min, Math.min(max, value));
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[13px]">
        <span className="text-[#9aa3b2] truncate">{label}</span>
        <div className="flex items-center gap-0.5 shrink-0">
          <EditableNumber
            value={value}
            min={min}
            max={max}
            step={step}
            decimals={decimals}
            onChange={(nv) => onChange(integer ? Math.round(nv) : nv)}
            ariaLabel={ariaLabel}
            widthClass={widthClass}
            textClassName="text-[13px] text-[#f3f5f8]"
          />
          <ParamResetButton
            modified={modified}
            onReset={onReset}
            label={label}
            defaultLabel={defaultLabel}
          />
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={clamped}
        style={{ '--slider-pct': `${pct}%` } as React.CSSProperties}
        onPointerDown={onBeginBatch}
        onPointerUp={onEndBatch}
        onBlur={onEndBatch}
        onChange={(e) =>
          onChange(integer ? parseInt(e.target.value, 10) : parseFloat(e.target.value))
        }
        className="studio-slider w-full"
      />
    </div>
  );
};

interface PlantSeedRowProps {
  seedVal: number;
  seedDef: number;
  ariaLabel: string;
  onChange: (seed: number) => void;
  onReset: () => void;
}

const PlantSeedRow: React.FC<PlantSeedRowProps> = ({
  seedVal,
  seedDef,
  ariaLabel,
  onChange,
  onReset,
}) => (
  <div className="flex items-center justify-between gap-2 text-[13px]">
    <span className="text-[#9aa3b2]">Сид</span>
    <div className="flex items-center gap-1">
      <EditableNumber
        value={seedVal}
        min={1}
        max={999999}
        step={1}
        decimals={0}
        onChange={(nv) => onChange(Math.round(nv))}
        ariaLabel={ariaLabel}
        widthClass="w-16"
        textClassName="text-[13px] text-[#f3f5f8]"
      />
      <ParamResetButton
        modified={isParamModified(seedVal, seedDef, 0.5)}
        onReset={onReset}
        label="Сид"
        defaultLabel={String(seedDef)}
      />
    </div>
  </div>
);

export interface PlantParamsEditorProps {
  selectedElement: OutlinerElementItem;
  patchElementParams: (patch: Record<string, unknown>, opts?: { recordHistory?: boolean }) => void;
  resetElementParamKey: (key: string) => void;
}

export const PlantParamsEditor: React.FC<PlantParamsEditorProps> = React.memo(
  ({ selectedElement, patchElementParams, resetElementParamKey }) => {
    const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
    const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);

    if (selectedElement.type === 'stylized_tree') {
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
      const hangingVinesVal = ep.hangingVines ?? shapeVal === 'branching';
      const hangingVinesDef = bp.hangingVines ?? shapeDef === 'branching';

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

          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            <PlantSliderField
              label="Высота"
              ariaLabel="Высота дерева"
              value={heightVal}
              defaultLabel={formatNum(heightDef, 2)}
              modified={isParamModified(heightVal, heightDef, 0.005)}
              min={0.5}
              max={6}
              step={0.05}
              decimals={2}
              onChange={(height) => patchElementParams({ height })}
              onReset={() => resetElementParamKey('height')}
              onBeginBatch={beginHistoryBatch}
              onEndBatch={endHistoryBatch}
            />
            <PlantSliderField
              label="Радиус кроны"
              ariaLabel="Радиус кроны"
              value={canopyRVal}
              defaultLabel={formatNum(canopyRDef, 2)}
              modified={
                selectedElement.paramsPatch?.canopyRadius !== undefined &&
                isParamModified(canopyRVal, canopyRDef, 0.005)
              }
              min={0.15}
              max={3}
              step={0.02}
              decimals={2}
              onChange={(canopyRadius) => patchElementParams({ canopyRadius })}
              onReset={() => resetElementParamKey('canopyRadius')}
              onBeginBatch={beginHistoryBatch}
              onEndBatch={endHistoryBatch}
            />
            <PlantSliderField
              label="Лопасти кроны"
              ariaLabel="Лопасти кроны"
              value={lobesVal}
              defaultLabel={String(lobesDef)}
              modified={isParamModified(lobesVal, lobesDef, 0.5)}
              min={3}
              max={14}
              step={1}
              decimals={0}
              widthClass="w-10"
              integer
              onChange={(lobes) => patchElementParams({ lobes })}
              onReset={() => resetElementParamKey('lobes')}
              onBeginBatch={beginHistoryBatch}
              onEndBatch={endHistoryBatch}
            />
            {leafParticlesVal && (
              <PlantSliderField
                label="Плотность листвы"
                ariaLabel="Плотность листвы"
                value={leafDensityVal}
                defaultLabel={formatNum(leafDensityDef, 2)}
                modified={isParamModified(leafDensityVal, leafDensityDef, 0.005)}
                min={0.2}
                max={2.5}
                step={0.05}
                decimals={2}
                onChange={(leafDensity) => patchElementParams({ leafDensity })}
                onReset={() => resetElementParamKey('leafDensity')}
                onBeginBatch={beginHistoryBatch}
                onEndBatch={endHistoryBatch}
              />
            )}
          </div>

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

          {shapeVal === 'branching' && (
            <div className="pt-1.5 border-t border-white/[0.06] space-y-2">
              <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                <PlantSliderField
                  label="Ветви"
                  ariaLabel="Количество ветвей"
                  value={branchCountVal}
                  defaultLabel={String(branchCountDef)}
                  modified={isParamModified(branchCountVal, branchCountDef, 0.5)}
                  min={2}
                  max={8}
                  step={1}
                  decimals={0}
                  widthClass="w-10"
                  integer
                  onChange={(branchCount) => patchElementParams({ branchCount })}
                  onReset={() => resetElementParamKey('branchCount')}
                  onBeginBatch={beginHistoryBatch}
                  onEndBatch={endHistoryBatch}
                />
                <PlantSliderField
                  label="Разлёт"
                  ariaLabel="Разлёт ветвей"
                  value={branchSpreadVal}
                  defaultLabel={formatNum(branchSpreadDef, 2)}
                  modified={isParamModified(branchSpreadVal, branchSpreadDef, 0.005)}
                  min={0.25}
                  max={1.2}
                  step={0.02}
                  decimals={2}
                  onChange={(branchSpread) => patchElementParams({ branchSpread })}
                  onReset={() => resetElementParamKey('branchSpread')}
                  onBeginBatch={beginHistoryBatch}
                  onEndBatch={endHistoryBatch}
                />
                <PlantSliderField
                  label="Корни"
                  ariaLabel="Количество корней"
                  value={rootCountVal}
                  defaultLabel={String(rootCountDef)}
                  modified={isParamModified(rootCountVal, rootCountDef, 0.5)}
                  min={0}
                  max={8}
                  step={1}
                  decimals={0}
                  widthClass="w-10"
                  integer
                  onChange={(rootCount) => patchElementParams({ rootCount })}
                  onReset={() => resetElementParamKey('rootCount')}
                  onBeginBatch={beginHistoryBatch}
                  onEndBatch={endHistoryBatch}
                />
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

          <PlantSeedRow
            seedVal={seedVal}
            seedDef={seedDef}
            ariaLabel="Сид дерева"
            onChange={(seed) => patchElementParams({ seed })}
            onReset={() => resetElementParamKey('seed')}
          />
        </div>
      );
    }

    if (selectedElement.type === 'stylized_bush') {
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
            <PlantSliderField
              label="Радиус"
              ariaLabel="Радиус куста"
              value={radiusVal}
              defaultLabel={formatNum(radiusDef, 2)}
              modified={isParamModified(radiusVal, radiusDef, 0.005)}
              min={0.12}
              max={1.8}
              step={0.02}
              decimals={2}
              onChange={(radius) => patchElementParams({ radius })}
              onReset={() => resetElementParamKey('radius')}
              onBeginBatch={beginHistoryBatch}
              onEndBatch={endHistoryBatch}
            />
            <PlantSliderField
              label="Высота"
              ariaLabel="Высота куста"
              value={heightScaleVal}
              defaultLabel={formatNum(heightScaleDef, 2)}
              modified={isParamModified(heightScaleVal, heightScaleDef, 0.005)}
              min={0.3}
              max={1.8}
              step={0.05}
              decimals={2}
              onChange={(heightScale) => patchElementParams({ heightScale })}
              onReset={() => resetElementParamKey('heightScale')}
              onBeginBatch={beginHistoryBatch}
              onEndBatch={endHistoryBatch}
            />
            <PlantSliderField
              label="Лопасти"
              ariaLabel="Лопасти куста"
              value={lobesVal}
              defaultLabel={String(lobesDef)}
              modified={isParamModified(lobesVal, lobesDef, 0.5)}
              min={2}
              max={10}
              step={1}
              decimals={0}
              widthClass="w-10"
              integer
              onChange={(lobes) => patchElementParams({ lobes })}
              onReset={() => resetElementParamKey('lobes')}
              onBeginBatch={beginHistoryBatch}
              onEndBatch={endHistoryBatch}
            />
            {leafParticlesVal && (
              <PlantSliderField
                label="Плотность листвы"
                ariaLabel="Плотность листвы куста"
                value={leafDensityVal}
                defaultLabel={formatNum(leafDensityDef, 2)}
                modified={isParamModified(leafDensityVal, leafDensityDef, 0.005)}
                min={0.2}
                max={2.5}
                step={0.05}
                decimals={2}
                onChange={(leafDensity) => patchElementParams({ leafDensity })}
                onReset={() => resetElementParamKey('leafDensity')}
                onBeginBatch={beginHistoryBatch}
                onEndBatch={endHistoryBatch}
              />
            )}
          </div>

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

          <PlantSeedRow
            seedVal={seedVal}
            seedDef={seedDef}
            ariaLabel="Сид куста"
            onChange={(seed) => patchElementParams({ seed })}
            onReset={() => resetElementParamKey('seed')}
          />
        </div>
      );
    }

    if (selectedElement.type === 'flower_bed') {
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
            <PlantSliderField
              label="Ширина"
              ariaLabel="Ширина клумбы"
              value={widthVal}
              defaultLabel={formatNum(widthDef, 2)}
              modified={isParamModified(widthVal, widthDef, 0.005)}
              min={0.35}
              max={4}
              step={0.05}
              decimals={2}
              onChange={(width) => patchElementParams({ width })}
              onReset={() => resetElementParamKey('width')}
              onBeginBatch={beginHistoryBatch}
              onEndBatch={endHistoryBatch}
            />
            <PlantSliderField
              label="Глубина"
              ariaLabel="Глубина клумбы"
              value={depthVal}
              defaultLabel={formatNum(depthDef, 2)}
              modified={isParamModified(depthVal, depthDef, 0.005)}
              min={0.24}
              max={3}
              step={0.05}
              decimals={2}
              onChange={(depth) => patchElementParams({ depth })}
              onReset={() => resetElementParamKey('depth')}
              onBeginBatch={beginHistoryBatch}
              onEndBatch={endHistoryBatch}
            />
            <PlantSliderField
              label="Высота"
              ariaLabel="Высота клумбы"
              value={heightVal}
              defaultLabel={formatNum(heightDef, 2)}
              modified={isParamModified(heightVal, heightDef, 0.005)}
              min={0.1}
              max={1.2}
              step={0.02}
              decimals={2}
              onChange={(height) => patchElementParams({ height })}
              onReset={() => resetElementParamKey('height')}
              onBeginBatch={beginHistoryBatch}
              onEndBatch={endHistoryBatch}
            />
            <PlantSliderField
              label="Плотность цветов"
              ariaLabel="Плотность цветов"
              value={densityVal}
              defaultLabel={String(densityDef)}
              modified={isParamModified(densityVal, densityDef, 0.5)}
              min={3}
              max={30}
              step={1}
              decimals={0}
              widthClass="w-10"
              integer
              onChange={(density) => patchElementParams({ density })}
              onReset={() => resetElementParamKey('density')}
              onBeginBatch={beginHistoryBatch}
              onEndBatch={endHistoryBatch}
            />
          </div>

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

          <PlantSeedRow
            seedVal={seedVal}
            seedDef={seedDef}
            ariaLabel="Сид клумбы"
            onChange={(seed) => patchElementParams({ seed })}
            onReset={() => resetElementParamKey('seed')}
          />
        </div>
      );
    }

    return null;
  },
);
