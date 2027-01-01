import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Search, X, Layers, SlidersHorizontal } from 'lucide-react';
import {
  DEFAULT_DEFORM,
  DEFAULT_LIGHTING,
  DEFAULT_PALETTE,
  FoliageScatterParamsSchema,
  HAND_PAINT_STYLES,
  IvyScatterParamsSchema,
  LightGlowParamsSchema,
  MATERIAL_SLOT_LABELS,
  MATERIAL_SLOT_NAMES,
  ParticleVfxParamsSchema,
  PROCEDURAL_SURFACE_TYPES,
  StylizedBushParamsSchema,
  StylizedTreeParamsSchema,
  migrateLegacyMaterialOverride,
  resolveEffectiveMaterialLayers,
  type ChamferBlockParams,
  type CustomMaterialOverride,
  type DeformConfig,
  type HandPaintStyle,
  type LightingConfig,
  type MaterialColorFillMode,
  type MaterialColorLayer,
  type MaterialPbrBlendMode,
  type MaterialPbrLayer,
  type MaterialSlotName,
  type MaterialStylizedLayer,
  type ProceduralSurfaceType,
} from '../types/blueprint';
import {
  collectAllGroupMemberIds,
  getElementGroupChainIds,
  getGroupAncestorChain,
  mergeCustomMaterialOverrides,
  mergeGroupChainMaterials,
  resolveEffectiveGroups,
} from '../engine/groupTransform';
import { createStylizedMaterialConfig } from '../engine/StylizedMaterials';
import { getPrimaryMaterialSlot, normalizeAngleDeg, useStudioStore } from '../store/studioStore';
import { resolveMaterialSelectionTarget } from './MaterialsTab';
import { EditableHexColor, EditableNumber } from './EditableNumber';
import { ParamResetButton, isParamModified } from './ParamResetButton';
import {
  searchParameters,
  type ParameterGateContext,
  type SearchableParameter,
} from './paramSearch';

const RAD_TO_DEG = 180 / Math.PI;

const FILL_MODE_OPTIONS: Array<{ value: MaterialColorFillMode; label: string }> = [
  { value: 'solid', label: 'Сплошной' },
  { value: 'vertical_gradient', label: 'Вертикаль' },
  { value: 'radial_gradient', label: 'Радиальный' },
];

const PBR_BLEND_OPTIONS: Array<{ value: MaterialPbrBlendMode; label: string }> = [
  { value: 'multiply', label: 'Умножение' },
  { value: 'replace', label: 'Замена' },
];

const HAND_PAINT_STYLE_LABELS: Record<HandPaintStyle, string> = {
  combo: 'Комбо',
  brush: 'Мазки',
  hatch: 'Штрихи',
  halftone: 'Растр',
};

const PROCEDURAL_SURFACE_LABELS: Record<ProceduralSurfaceType, string> = {
  none: 'Выкл',
  wood_grain: 'Дерево',
  stone_moss: 'Камень',
  plaster_stucco: 'Штукатурка',
  bark: 'Кора',
  shingle_grain: 'Черепица',
};

type ParamGroupTag =
  | 'Сцена'
  | 'Цвет'
  | 'Текстура'
  | 'Эффекты'
  | 'Свет'
  | 'Силуэт'
  | 'Элемент';

interface SliderParamControl {
  kind: 'slider';
  value: number;
  defaultValue: number;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  displayScale?: number;
  suffix?: string;
  roundInt?: boolean;
  epsilon?: number;
  onChange: (val: number) => void;
  onReset: () => void;
}

interface ToggleParamControl {
  kind: 'toggle';
  value: boolean;
  defaultValue: boolean;
  onChange: (val: boolean) => void;
  onReset: () => void;
}

interface ColorParamControl {
  kind: 'color';
  value: string;
  defaultValue: string;
  fallback: string;
  onChange: (hex: string) => void;
  onReset: () => void;
}

interface SelectParamControl {
  kind: 'select';
  value: string;
  defaultValue: string;
  options: Array<{ value: string; label: string }>;
  onChange: (val: string) => void;
  onReset: () => void;
}

type ParamControl =
  | SliderParamControl
  | ToggleParamControl
  | ColorParamControl
  | SelectParamControl;

interface LiveParamEntry extends SearchableParameter {
  id: string;
  group: ParamGroupTag;
  control: ParamControl;
}

const HighlightedLabel: React.FC<{ text: string; indices: readonly number[] }> = React.memo(
  ({ text, indices }) => {
    if (indices.length === 0) return <>{text}</>;
    const hitSet = new Set(indices);
    const parts: React.ReactNode[] = [];
    let runStart = 0;
    let runHighlighted = hitSet.has(0);

    for (let i = 1; i <= text.length; i++) {
      const isHit = i < text.length ? hitSet.has(i) : !runHighlighted;
      if (isHit !== runHighlighted || i === text.length) {
        const chunk = text.slice(runStart, i);
        parts.push(
          runHighlighted ? (
            <span key={runStart} className="text-[#4d88ff] font-semibold">
              {chunk}
            </span>
          ) : (
            <React.Fragment key={runStart}>{chunk}</React.Fragment>
          ),
        );
        runStart = i;
        runHighlighted = isHit;
      }
    }

    return <>{parts}</>;
  },
);

export interface ParamSearchBarProps {
  query: string;
  onQueryChange: (next: string) => void;
}

export const ParamSearchBar: React.FC<ParamSearchBarProps> = React.memo(
  ({ query, onQueryChange }) => {
    const inputRef = useRef<HTMLInputElement>(null);

    // Global Ctrl+K shortcut to focus parameter search from anywhere in the studio
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.code === 'KeyK' || e.key.toLowerCase() === 'k')) {
          e.preventDefault();
          const st = useStudioStore.getState();
          if (!st.inspectorOpen) {
            st.setInspectorOpen(true);
          }
          requestAnimationFrame(() => {
            inputRef.current?.focus();
            inputRef.current?.select();
          });
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    return (
      <div className="px-3 py-2.5 border-b border-white/[0.08] bg-[#181b21] shrink-0">
        <div className="relative flex items-center">
          <Search
            className="w-4 h-4 text-[#9aa3b2] absolute left-2.5 pointer-events-none"
            strokeWidth={1.7}
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onQueryChange('');
                e.currentTarget.blur();
              }
            }}
            placeholder="Поиск параметра (Ctrl+K)"
            aria-label="Поиск параметра по названию"
            className="w-full h-9 pl-8.5 pr-8 rounded-lg bg-[#111317] border border-white/[0.08] focus:border-[#4d88ff] text-[13px] text-[#f3f5f8] placeholder:text-[#9aa3b2]/70 outline-none transition-colors duration-150"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                onQueryChange('');
                inputRef.current?.focus();
              }}
              aria-label="Очистить поиск параметра"
              className="absolute right-1.5 w-6 h-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.8} />
            </button>
          )}
        </div>
      </div>
    );
  },
);

export interface ParamSearchResultsProps {
  query: string;
  onClear: () => void;
}

export const ParamSearchResults: React.FC<ParamSearchResultsProps> = React.memo(
  ({ query, onClear }) => {
    const blueprint = useStudioStore((s) => s.blueprint);
    const studioState = useStudioStore((s) => s.studioState);
    const usedMaterialSlots = useStudioStore((s) => s.usedMaterialSlots);
    const selectedElementId = useStudioStore((s) => s.selectedElementId);
    const selectedElementIds = useStudioStore((s) => s.selectedElementIds);
    const selectedGroupId = useStudioStore((s) => s.selectedGroupId);
    const selectedGroupIds = useStudioStore((s) => s.selectedGroupIds);

    const setDetailLevel = useStudioStore((s) => s.setDetailLevel);
    const setBuildingRotationY = useStudioStore((s) => s.setBuildingRotationY);
    const updateLighting = useStudioStore((s) => s.updateLighting);
    const resetLightingParam = useStudioStore((s) => s.resetLightingParam);
    const updateBuildingDeform = useStudioStore((s) => s.updateBuildingDeform);
    const resetBuildingDeformParam = useStudioStore((s) => s.resetBuildingDeformParam);
    const applyElementOverride = useStudioStore((s) => s.applyElementOverride);
    const setMaterialOverride = useStudioStore((s) => s.setMaterialOverride);
    const setElementMaterialOverride = useStudioStore((s) => s.setElementMaterialOverride);
    const setGroupMaterialOverride = useStudioStore((s) => s.setGroupMaterialOverride);
    const patchElementsMaterialOverride = useStudioStore((s) => s.patchElementsMaterialOverride);
    const resetElementsMaterialLayerField = useStudioStore(
      (s) => s.resetElementsMaterialLayerField,
    );
    const patchAllMaterialsOverride = useStudioStore((s) => s.patchAllMaterialsOverride);
    const resetAllMaterialsLayerField = useStudioStore((s) => s.resetAllMaterialsLayerField);
    const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
    const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);

    const getSlotLabel = useCallback(
      (slot: MaterialSlotName) =>
        studioState?.materialLabels?.[slot] ??
        blueprint?.defaultMaterialLabels?.[slot] ??
        MATERIAL_SLOT_LABELS[slot],
      [studioState?.materialLabels, blueprint?.defaultMaterialLabels],
    );

    // Resolve active material target identically to MaterialsTab
    const materialTarget = useMemo(() => {
      return resolveMaterialSelectionTarget(
        {
          blueprint,
          studioState,
          usedMaterialSlots,
          selectedElementId,
          selectedElementIds,
          selectedGroupId,
          selectedGroupIds,
        },
        usedMaterialSlots[0] ?? 'wall',
      );
    }, [
      blueprint,
      studioState,
      usedMaterialSlots,
      selectedElementId,
      selectedElementIds,
      selectedGroupId,
      selectedGroupIds,
    ]);

    const effectiveGroupsInfo = useMemo(
      () => resolveEffectiveGroups(blueprint, studioState),
      [blueprint, studioState],
    );

    const isMultiGroup = selectedGroupIds.length > 1;
    const isMultiElement = !selectedGroupId && !isMultiGroup && selectedElementIds.length > 1;

    const batchElementIds = useMemo(() => {
      if (!studioState) return [];
      if (isMultiGroup) {
        return Array.from(
          new Set(
            selectedGroupIds.flatMap((gid) =>
              effectiveGroupsInfo.groups[gid]
                ? collectAllGroupMemberIds(gid, effectiveGroupsInfo.groups)
                : [],
            ),
          ),
        );
      }
      if (isMultiElement) {
        return selectedElementIds.filter((id) => !studioState.elementOverrides[id]?.deleted);
      }
      return [];
    }, [isMultiGroup, isMultiElement, selectedGroupIds, selectedElementIds, effectiveGroupsInfo, studioState]);

    const selectedGroup = selectedGroupId
      ? (effectiveGroupsInfo.groups[selectedGroupId] ?? null)
      : null;

    const selectedElement = useMemo(() => {
      if (
        !blueprint ||
        !studioState ||
        selectedGroupId ||
        isMultiGroup ||
        isMultiElement ||
        !selectedElementId ||
        studioState.elementOverrides[selectedElementId]?.deleted
      ) {
        return null;
      }
      const base =
        blueprint.elements.find((e) => e.id === selectedElementId) ??
        studioState.userAddedElements.find((e) => e.id === selectedElementId);
      if (!base) return null;
      const ov = studioState.elementOverrides[selectedElementId];
      const baseSlot = getPrimaryMaterialSlot(base);
      return {
        id: base.id,
        name: ov?.name ?? base.name,
        type: base.type,
        materialSlot: ov?.materialSlot ?? baseSlot ?? undefined,
        colorOverride: base.colorOverride,
        baseParams: base.params as Record<string, unknown>,
        paramsPatch: ov?.paramsPatch,
        baseCustomMaterial: base.customMaterial,
        customMaterial: ov?.customMaterial,
      };
    }, [
      blueprint,
      studioState,
      selectedGroupId,
      isMultiGroup,
      isMultiElement,
      selectedElementId,
    ]);

    // Build effective material layers + live material writers for the resolved target
    const matContext = useMemo(() => {
      if (!blueprint || !studioState) return null;
      const scope = materialTarget.scope;
      const effectiveSlot: MaterialSlotName =
        scope === 'scene' ? (usedMaterialSlots[0] ?? materialTarget.activeSlot) : materialTarget.activeSlot;

      const blueprintSlotDefault = blueprint.defaultMaterialOverrides?.[effectiveSlot];
      const normSlotDefault = blueprintSlotDefault
        ? migrateLegacyMaterialOverride(blueprintSlotDefault)
        : undefined;
      const normSlotUser = studioState.materialOverrides[effectiveSlot]
        ? migrateLegacyMaterialOverride(studioState.materialOverrides[effectiveSlot])
        : undefined;
      const inheritedSlotOverride =
        mergeCustomMaterialOverrides(normSlotDefault, normSlotUser) ?? {};

      const ancestorGroupsForElement = selectedElement
        ? getElementGroupChainIds(
            selectedElement.id,
            effectiveGroupsInfo.elementImmediateGroup,
            effectiveGroupsInfo.groups,
          )
            .map((gid) => effectiveGroupsInfo.groups[gid])
            .filter((g): g is NonNullable<typeof g> => Boolean(g))
        : [];
      const ancestorGroupsAboveGroup = selectedGroup
        ? getGroupAncestorChain(selectedGroup.id, effectiveGroupsInfo.groups).slice(0, -1)
        : [];

      const ancestorChainMatForElement = mergeGroupChainMaterials(
        selectedElement?.baseCustomMaterial
          ? [
              { customMaterial: migrateLegacyMaterialOverride(selectedElement.baseCustomMaterial) },
              ...ancestorGroupsForElement.map((g) => ({
                customMaterial: g.customMaterial
                  ? migrateLegacyMaterialOverride(g.customMaterial)
                  : undefined,
              })),
            ]
          : ancestorGroupsForElement.map((g) => ({
              customMaterial: g.customMaterial
                ? migrateLegacyMaterialOverride(g.customMaterial)
                : undefined,
            })),
      );
      const ancestorChainMatForGroup = mergeGroupChainMaterials(
        ancestorGroupsAboveGroup.map((g) => ({
          customMaterial: g.customMaterial
            ? migrateLegacyMaterialOverride(g.customMaterial)
            : undefined,
        })),
      );

      const inheritedGroupOverride =
        scope === 'element' && ancestorChainMatForElement
          ? (mergeCustomMaterialOverrides(inheritedSlotOverride, ancestorChainMatForElement) ??
            inheritedSlotOverride)
          : scope === 'group' && ancestorChainMatForGroup
            ? (mergeCustomMaterialOverrides(inheritedSlotOverride, ancestorChainMatForGroup) ??
              inheritedSlotOverride)
            : inheritedSlotOverride;

      const rawCurrentOverride: CustomMaterialOverride =
        scope === 'group' && selectedGroup
          ? (selectedGroup.customMaterial ?? {})
          : scope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds.length > 0
            ? (studioState.elementOverrides[batchElementIds[0]]?.customMaterial ?? {})
            : scope === 'element' && selectedElement
              ? (selectedElement.customMaterial ?? {})
              : (studioState.materialOverrides[effectiveSlot] ?? {});
      const normCurrent = migrateLegacyMaterialOverride(rawCurrentOverride);

      const slotBaseColor =
        normSlotDefault?.colorLayer?.color ??
        blueprint.palette[effectiveSlot] ??
        DEFAULT_PALETTE[effectiveSlot];
      const slotSpec = createStylizedMaterialConfig(effectiveSlot, slotBaseColor);

      const inheritedColorFallback =
        scope === 'group'
          ? (inheritedGroupOverride.colorLayer?.color ?? slotBaseColor)
          : scope === 'element' && selectedElement
            ? (inheritedGroupOverride.colorLayer?.color ??
              selectedElement.colorOverride ??
              slotBaseColor)
            : (normSlotDefault?.colorLayer?.color ?? slotBaseColor);

      const inheritedBaselineOverride =
        scope === 'slot' || scope === 'scene' ? normSlotDefault : inheritedGroupOverride;
      let baselineLayers = resolveEffectiveMaterialLayers(
        inheritedBaselineOverride,
        inheritedColorFallback,
        slotSpec,
      );
      const mergedForDisplay =
        mergeCustomMaterialOverrides(inheritedBaselineOverride, normCurrent) ??
        inheritedBaselineOverride;
      let activeLayers = resolveEffectiveMaterialLayers(
        mergedForDisplay,
        inheritedColorFallback,
        slotSpec,
      );

      // In whole-scene mode, pick the first textured slot for PBR layer display so
      // PBR controls in search match MaterialsTab even when usedMaterialSlots[0] has no texture.
      if (scope === 'scene' && !activeLayers.pbrLayer.texture?.url) {
        const scanSlots = usedMaterialSlots.length > 0 ? usedMaterialSlots : MATERIAL_SLOT_NAMES;
        for (const s of scanSlots) {
          const sDef = blueprint.defaultMaterialOverrides?.[s]
            ? migrateLegacyMaterialOverride(blueprint.defaultMaterialOverrides[s])
            : undefined;
          const sUser = studioState.materialOverrides[s]
            ? migrateLegacyMaterialOverride(studioState.materialOverrides[s])
            : undefined;
          const sMerged = mergeCustomMaterialOverrides(sDef, sUser);
          const sFallback = sDef?.colorLayer?.color ?? blueprint.palette[s] ?? DEFAULT_PALETTE[s];
          const sSpec = createStylizedMaterialConfig(s, sFallback);
          const sActive = resolveEffectiveMaterialLayers(sMerged, sFallback, sSpec).pbrLayer;
          if (sActive.texture?.url) {
            const sBase = resolveEffectiveMaterialLayers(sDef, sFallback, sSpec).pbrLayer;
            activeLayers = { ...activeLayers, pbrLayer: sActive };
            baselineLayers = { ...baselineLayers, pbrLayer: sBase };
            break;
          }
        }
      }

      const sceneCount =
        usedMaterialSlots.length > 0 ? usedMaterialSlots.length : MATERIAL_SLOT_NAMES.length;
      const badgeText =
        scope === 'scene'
          ? `Материалы → Вся сцена (${sceneCount} мат.)`
          : scope === 'group' && selectedGroup
            ? `Материалы → Группа «${selectedGroup.name}»`
            : scope === 'element' && (isMultiElement || isMultiGroup)
              ? `Материалы → ${batchElementIds.length} эл.`
              : scope === 'element' && selectedElement
                ? `Материалы → ${selectedElement.name}`
                : `Материалы → Слот «${getSlotLabel(effectiveSlot)}»`;

      return {
        scope,
        effectiveSlot,
        rawCurrentOverride,
        normCurrent,
        slotSpec,
        inheritedColorFallback,
        baselineLayers,
        activeLayers,
        badgeText,
      };
    }, [
      blueprint,
      studioState,
      materialTarget,
      usedMaterialSlots,
      selectedElement,
      selectedGroup,
      effectiveGroupsInfo,
      isMultiElement,
      isMultiGroup,
      batchElementIds,
      getSlotLabel,
    ]);

    const commitMatLayerPatch = useCallback(
      <
        L extends 'colorLayer' | 'pbrLayer' | 'stylizedLayer',
        P extends L extends 'colorLayer'
          ? Partial<MaterialColorLayer>
          : L extends 'pbrLayer'
            ? Partial<MaterialPbrLayer>
            : Partial<MaterialStylizedLayer>,
      >(
        layerKey: L,
        patch: P,
      ) => {
        if (!matContext) return;
        const cleanPatch: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(patch)) {
          if (v !== undefined) cleanPatch[k] = v;
        }
        if (Object.keys(cleanPatch).length === 0) return;

        if (matContext.scope === 'scene') {
          patchAllMaterialsOverride({ [layerKey]: cleanPatch } as CustomMaterialOverride);
          return;
        }
        if (
          matContext.scope === 'element' &&
          (isMultiElement || isMultiGroup) &&
          batchElementIds.length > 0
        ) {
          patchElementsMaterialOverride(batchElementIds, {
            [layerKey]: cleanPatch,
          } as CustomMaterialOverride);
          return;
        }

        const existingLayer = (matContext.normCurrent[layerKey] ?? {}) as Record<string, unknown>;
        const nextLayer = { ...existingLayer, ...cleanPatch };
        const next: CustomMaterialOverride = {
          ...matContext.rawCurrentOverride,
          [layerKey]: nextLayer,
        };

        if (matContext.scope === 'group' && selectedGroup) {
          setGroupMaterialOverride(selectedGroup.id, next);
        } else if (matContext.scope === 'element' && selectedElement) {
          setElementMaterialOverride(selectedElement.id, next);
        } else {
          setMaterialOverride(matContext.effectiveSlot, next);
        }
      },
      [
        matContext,
        patchAllMaterialsOverride,
        isMultiElement,
        isMultiGroup,
        batchElementIds,
        patchElementsMaterialOverride,
        selectedGroup,
        setGroupMaterialOverride,
        selectedElement,
        setElementMaterialOverride,
        setMaterialOverride,
      ],
    );

    const resetMatLayerField = useCallback(
      (layerKey: 'colorLayer' | 'pbrLayer' | 'stylizedLayer', field: string) => {
        if (!matContext) return;
        if (matContext.scope === 'scene') {
          resetAllMaterialsLayerField(layerKey, field);
          return;
        }
        if (
          matContext.scope === 'element' &&
          (isMultiElement || isMultiGroup) &&
          batchElementIds.length > 0
        ) {
          resetElementsMaterialLayerField(batchElementIds, layerKey, field);
          return;
        }

        const existingLayer = (matContext.normCurrent[layerKey] ?? {}) as Record<string, unknown>;
        if (!(field in existingLayer)) return;
        const nextLayer = { ...existingLayer };
        delete nextLayer[field];
        const next: CustomMaterialOverride = {
          ...matContext.rawCurrentOverride,
          [layerKey]: Object.keys(nextLayer).length > 0 ? nextLayer : undefined,
        };
        if (
          layerKey === 'colorLayer' &&
          (field === 'color' || field === 'roughness' || field === 'metalness')
        ) {
          delete next[field];
        } else if (layerKey === 'stylizedLayer') {
          if (field === 'handPaintStrength') delete next.handPaintBlend;
          else if (field in next) delete next[field as keyof CustomMaterialOverride];
        } else if (layerKey === 'pbrLayer' && field === 'texture') {
          delete next.texture;
        }

        if (matContext.scope === 'group' && selectedGroup) {
          setGroupMaterialOverride(selectedGroup.id, next);
        } else if (matContext.scope === 'element' && selectedElement) {
          setElementMaterialOverride(selectedElement.id, next);
        } else {
          setMaterialOverride(matContext.effectiveSlot, next);
        }
      },
      [
        matContext,
        resetAllMaterialsLayerField,
        isMultiElement,
        isMultiGroup,
        batchElementIds,
        resetElementsMaterialLayerField,
        selectedGroup,
        setGroupMaterialOverride,
        selectedElement,
        setElementMaterialOverride,
        setMaterialOverride,
      ],
    );

    const allParams = useMemo<LiveParamEntry[]>(() => {
      if (!blueprint || !studioState || !matContext) return [];

      const { colorLayer, pbrLayer, stylizedLayer } = matContext.activeLayers;
      const {
        colorLayer: baseColor,
        pbrLayer: basePbr,
        stylizedLayer: baseStylized,
      } = matContext.baselineLayers;
      const lighting = studioState.lighting;
      const baseLighting: LightingConfig = {
        ...DEFAULT_LIGHTING,
        ...(blueprint.defaultLighting ?? {}),
      };
      const baseDeform: DeformConfig = {
        ...DEFAULT_DEFORM,
        ...(blueprint.defaultDeform ?? {}),
      };
      const curDeform: DeformConfig = {
        ...baseDeform,
        ...(studioState.buildingDeform ?? {}),
      };

      const curRoughness = colorLayer.roughness ?? matContext.slotSpec.roughness;
      const defRoughness = baseColor.roughness ?? matContext.slotSpec.roughness;
      const curMetalness = colorLayer.metalness ?? matContext.slotSpec.metalness;
      const defMetalness = baseColor.metalness ?? matContext.slotSpec.metalness;

      const patchColor = (p: Partial<MaterialColorLayer>) =>
        commitMatLayerPatch('colorLayer', {
          ...(!colorLayer.enabled ? { enabled: true } : {}),
          ...p,
        });
      const patchPbr = (p: Partial<MaterialPbrLayer>) =>
        commitMatLayerPatch('pbrLayer', p);
      const patchStylized = (p: Partial<MaterialStylizedLayer>) =>
        commitMatLayerPatch('stylizedLayer', {
          ...(!stylizedLayer.enabled ? { enabled: true } : {}),
          ...p,
        });

      const entries: LiveParamEntry[] = [
        // ── Сцена ─────────────────────────────────────────────────────────────
        {
          id: 'scene.detailLevel',
          label: 'Детализация',
          aliases: ['detail', 'детали', 'лод', 'lod'],
          group: 'Сцена',
          control: {
            kind: 'slider',
            value: studioState.detailLevel,
            defaultValue: blueprint.defaultDetailLevel,
            min: 0,
            max: 100,
            step: 5,
            decimals: 0,
            suffix: '%',
            roundInt: true,
            epsilon: 0.5,
            onChange: (v) => setDetailLevel(Math.round(v)),
            onReset: () => setDetailLevel(blueprint.defaultDetailLevel),
          },
        },
        {
          id: 'scene.buildingRotationY',
          label: 'Поворот здания',
          aliases: ['rotation', 'угол', 'вращение'],
          group: 'Сцена',
          control: {
            kind: 'slider',
            value: normalizeAngleDeg(studioState.buildingRotationY ?? 0),
            defaultValue: 0,
            min: 0,
            max: 359,
            step: 1,
            decimals: 0,
            suffix: '°',
            roundInt: true,
            epsilon: 0.5,
            onChange: (v) => setBuildingRotationY(Math.round(v)),
            onReset: () => setBuildingRotationY(0),
          },
        },

        // ── Слой 1 (Цвет и градиент) ─────────────────────────────────────────
        {
          id: 'colorLayer.enabled',
          label: 'Вкл цвет и градиент',
          aliases: ['слой 1', 'включить цвет', 'color layer'],
          group: 'Цвет',
          control: {
            kind: 'toggle',
            value: colorLayer.enabled,
            defaultValue: baseColor.enabled,
            onChange: (enabled) => commitMatLayerPatch('colorLayer', { enabled }),
            onReset: () => resetMatLayerField('colorLayer', 'enabled'),
          },
        },
        {
          id: 'colorLayer.color',
          label: 'Базовый цвет',
          aliases: ['цвет материала', 'color', 'albedo', 'основной цвет'],
          group: 'Цвет',
          control: {
            kind: 'color',
            value: colorLayer.color ?? matContext.inheritedColorFallback,
            defaultValue: baseColor.color ?? matContext.inheritedColorFallback,
            fallback: '#f3e6cf',
            onChange: (color) => patchColor({ color }),
            onReset: () => resetMatLayerField('colorLayer', 'color'),
          },
        },
        {
          id: 'colorLayer.fillMode',
          label: 'Режим заливки',
          aliases: ['градиент заливка', 'fill mode'],
          group: 'Цвет',
          control: {
            kind: 'select',
            value: colorLayer.fillMode,
            defaultValue: baseColor.fillMode,
            options: FILL_MODE_OPTIONS,
            onChange: (v) => patchColor({ fillMode: v as MaterialColorFillMode }),
            onReset: () => resetMatLayerField('colorLayer', 'fillMode'),
          },
        },
        {
          id: 'colorLayer.roughness',
          label: 'Шероховатость',
          aliases: ['roughness', 'матовость', 'глянец'],
          group: 'Цвет',
          control: {
            kind: 'slider',
            value: curRoughness,
            defaultValue: defRoughness,
            min: 0,
            max: 1,
            step: 0.02,
            decimals: 2,
            epsilon: 0.005,
            onChange: (roughness) => patchColor({ roughness }),
            onReset: () => resetMatLayerField('colorLayer', 'roughness'),
          },
        },
        {
          id: 'colorLayer.metalness',
          label: 'Металличность',
          aliases: ['metalness', 'металл'],
          group: 'Цвет',
          control: {
            kind: 'slider',
            value: curMetalness,
            defaultValue: defMetalness,
            min: 0,
            max: 1,
            step: 0.02,
            decimals: 2,
            epsilon: 0.005,
            onChange: (metalness) => patchColor({ metalness }),
            onReset: () => resetMatLayerField('colorLayer', 'metalness'),
          },
        },
        {
          id: 'colorLayer.gradientBias',
          label: 'Смещение градиента',
          aliases: ['gradient bias', 'сдвиг градиента'],
          group: 'Цвет',
          control: {
            kind: 'slider',
            value: colorLayer.gradientBias,
            defaultValue: baseColor.gradientBias,
            min: -1,
            max: 1,
            step: 0.05,
            decimals: 2,
            epsilon: 0.005,
            onChange: (gradientBias) => patchColor({ gradientBias }),
            onReset: () => resetMatLayerField('colorLayer', 'gradientBias'),
          },
        },
        {
          id: 'colorLayer.gradientContrast',
          label: 'Контраст градиента',
          aliases: ['gradient contrast'],
          group: 'Цвет',
          control: {
            kind: 'slider',
            value: colorLayer.gradientContrast,
            defaultValue: baseColor.gradientContrast,
            min: 0.2,
            max: 3,
            step: 0.05,
            decimals: 2,
            epsilon: 0.005,
            onChange: (gradientContrast) => patchColor({ gradientContrast }),
            onReset: () => resetMatLayerField('colorLayer', 'gradientContrast'),
          },
        },

        // ── Слой 2 (Авто-PBR) ────────────────────────────────────────────────
        {
          id: 'pbrLayer.enabled',
          label: 'Текстура поверхности',
          aliases: ['пбр', 'текстура', 'pbr layer', 'слой 2'],
          group: 'Текстура',
          control: {
            kind: 'toggle',
            value: pbrLayer.enabled,
            defaultValue: basePbr.enabled,
            onChange: (enabled) => patchPbr({ enabled }),
            onReset: () => resetMatLayerField('pbrLayer', 'enabled'),
          },
        },
        {
          id: 'pbrLayer.blendMode',
          label: 'Режим смешивания',
          aliases: ['пбр смешивание', 'blend mode', 'pbr'],
          group: 'Текстура',
          control: {
            kind: 'select',
            value: pbrLayer.blendMode,
            defaultValue: basePbr.blendMode,
            options: PBR_BLEND_OPTIONS,
            onChange: (v) => patchPbr({ blendMode: v as MaterialPbrBlendMode }),
            onReset: () => resetMatLayerField('pbrLayer', 'blendMode'),
          },
        },
        {
          id: 'pbrLayer.tintStrength',
          label: 'Сила тонирования',
          aliases: ['тонировка пбр', 'tint strength', 'pbr'],
          group: 'Текстура',
          control: {
            kind: 'slider',
            value: pbrLayer.tintStrength,
            defaultValue: basePbr.tintStrength,
            min: 0,
            max: 1,
            step: 0.05,
            decimals: 0,
            displayScale: 100,
            suffix: '%',
            epsilon: 0.005,
            onChange: (tintStrength) => patchPbr({ tintStrength }),
            onReset: () => resetMatLayerField('pbrLayer', 'tintStrength'),
          },
        },

        // ── Слой 3 (Стилизованный шейдер) ────────────────────────────────────
        {
          id: 'stylizedLayer.enabled',
          label: 'Вкл стилизацию',
          aliases: ['шейдер', 'слой 3', 'stylized'],
          group: 'Эффекты',
          control: {
            kind: 'toggle',
            value: stylizedLayer.enabled,
            defaultValue: baseStylized.enabled,
            onChange: (enabled) => commitMatLayerPatch('stylizedLayer', { enabled }),
            onReset: () => resetMatLayerField('stylizedLayer', 'enabled'),
          },
        },
        {
          id: 'stylizedLayer.handPaintStrength',
          label: 'Ручная роспись',
          aliases: ['хендпеинт', 'ручная роспись', 'живопись мазки', 'handpaint'],
          group: 'Эффекты',
          control: {
            kind: 'slider',
            value: stylizedLayer.handPaintStrength,
            defaultValue: baseStylized.handPaintStrength,
            min: 0,
            max: 1,
            step: 0.05,
            decimals: 0,
            displayScale: 100,
            suffix: '%',
            epsilon: 0.005,
            onChange: (handPaintStrength) => patchStylized({ handPaintStrength }),
            onReset: () => resetMatLayerField('stylizedLayer', 'handPaintStrength'),
          },
        },
        {
          id: 'stylizedLayer.handPaintStyle',
          label: 'Стиль мазков',
          aliases: ['характер мазков', 'хендпеинт стиль', 'handpaint style'],
          group: 'Эффекты',
          control: {
            kind: 'select',
            value: stylizedLayer.handPaintStyle,
            defaultValue: baseStylized.handPaintStyle,
            options: HAND_PAINT_STYLES.map((st) => ({
              value: st,
              label: HAND_PAINT_STYLE_LABELS[st],
            })),
            onChange: (v) => patchStylized({ handPaintStyle: v as HandPaintStyle }),
            onReset: () => resetMatLayerField('stylizedLayer', 'handPaintStyle'),
          },
        },
        {
          id: 'stylizedLayer.proceduralSurface',
          label: '3D фактура',
          aliases: ['паттерн 3d', 'процедурная фактура', 'дерево камень штукатурка'],
          group: 'Эффекты',
          control: {
            kind: 'select',
            value: stylizedLayer.proceduralSurface,
            defaultValue: baseStylized.proceduralSurface,
            options: PROCEDURAL_SURFACE_TYPES.map((st) => ({
              value: st,
              label: PROCEDURAL_SURFACE_LABELS[st],
            })),
            onChange: (v) => patchStylized({ proceduralSurface: v as ProceduralSurfaceType }),
            onReset: () => resetMatLayerField('stylizedLayer', 'proceduralSurface'),
          },
        },
        {
          id: 'stylizedLayer.surfaceScale',
          label: 'Масштаб фактуры',
          aliases: ['масштаб паттерна', 'surface scale'],
          group: 'Эффекты',
          control: {
            kind: 'slider',
            value: stylizedLayer.surfaceScale,
            defaultValue: baseStylized.surfaceScale,
            min: 0.25,
            max: 6,
            step: 0.05,
            decimals: 2,
            epsilon: 0.01,
            onChange: (surfaceScale) => patchStylized({ surfaceScale }),
            onReset: () => resetMatLayerField('stylizedLayer', 'surfaceScale'),
          },
        },
        {
          id: 'stylizedLayer.surfaceStrength',
          label: 'Сила фактуры',
          aliases: ['сила паттерна', 'surface strength'],
          group: 'Эффекты',
          control: {
            kind: 'slider',
            value: stylizedLayer.surfaceStrength,
            defaultValue: baseStylized.surfaceStrength,
            min: 0,
            max: 1,
            step: 0.05,
            decimals: 0,
            displayScale: 100,
            suffix: '%',
            epsilon: 0.005,
            onChange: (surfaceStrength) => patchStylized({ surfaceStrength }),
            onReset: () => resetMatLayerField('stylizedLayer', 'surfaceStrength'),
          },
        },
        {
          id: 'stylizedLayer.edgeWear',
          label: 'Износ кромок',
          aliases: ['подсветка граней', 'потертость', 'edge wear'],
          group: 'Эффекты',
          control: {
            kind: 'slider',
            value: stylizedLayer.edgeWear,
            defaultValue: baseStylized.edgeWear,
            min: 0,
            max: 1,
            step: 0.05,
            decimals: 0,
            displayScale: 100,
            suffix: '%',
            epsilon: 0.005,
            onChange: (edgeWear) => patchStylized({ edgeWear }),
            onReset: () => resetMatLayerField('stylizedLayer', 'edgeWear'),
          },
        },
        {
          id: 'stylizedLayer.topCover',
          label: 'Покрытие сверху (мох/снег)',
          aliases: ['покрытие верха', 'мох', 'снег', 'top cover'],
          group: 'Эффекты',
          control: {
            kind: 'slider',
            value: stylizedLayer.topCover,
            defaultValue: baseStylized.topCover,
            min: 0,
            max: 1,
            step: 0.05,
            decimals: 0,
            displayScale: 100,
            suffix: '%',
            epsilon: 0.005,
            onChange: (topCover) => patchStylized({ topCover }),
            onReset: () => resetMatLayerField('stylizedLayer', 'topCover'),
          },
        },
        {
          id: 'stylizedLayer.topCoverColor',
          label: 'Цвет покрытия',
          aliases: ['цвет мха', 'цвет снега', 'top cover color'],
          group: 'Эффекты',
          control: {
            kind: 'color',
            value: stylizedLayer.topCoverColor,
            defaultValue: baseStylized.topCoverColor,
            fallback: '#5e9c38',
            onChange: (topCoverColor) => patchStylized({ topCoverColor }),
            onReset: () => resetMatLayerField('stylizedLayer', 'topCoverColor'),
          },
        },
        {
          id: 'stylizedLayer.heightGradient',
          label: 'Градиент высоты',
          aliases: ['height gradient', 'затемнение низа'],
          group: 'Эффекты',
          control: {
            kind: 'slider',
            value: stylizedLayer.heightGradient,
            defaultValue: baseStylized.heightGradient,
            min: 0,
            max: 1,
            step: 0.05,
            decimals: 0,
            displayScale: 100,
            suffix: '%',
            epsilon: 0.005,
            onChange: (heightGradient) => patchStylized({ heightGradient }),
            onReset: () => resetMatLayerField('stylizedLayer', 'heightGradient'),
          },
        },
        {
          id: 'stylizedLayer.brushNormalStrength',
          label: 'Рельеф мазков',
          aliases: ['рельеф кисти', 'импасто', 'brush normal'],
          group: 'Эффекты',
          control: {
            kind: 'slider',
            value: stylizedLayer.brushNormalStrength,
            defaultValue: baseStylized.brushNormalStrength,
            min: 0,
            max: 1,
            step: 0.05,
            decimals: 0,
            displayScale: 100,
            suffix: '%',
            epsilon: 0.005,
            onChange: (brushNormalStrength) => patchStylized({ brushNormalStrength }),
            onReset: () => resetMatLayerField('stylizedLayer', 'brushNormalStrength'),
          },
        },
        {
          id: 'stylizedLayer.brushFacets',
          label: 'Грани мазков',
          aliases: ['плоскости мазков', 'импасто грани', 'brush facets'],
          group: 'Эффекты',
          control: {
            kind: 'slider',
            value: stylizedLayer.brushFacets,
            defaultValue: baseStylized.brushFacets,
            min: 0,
            max: 1,
            step: 0.05,
            decimals: 0,
            displayScale: 100,
            suffix: '%',
            epsilon: 0.005,
            onChange: (brushFacets) => patchStylized({ brushFacets }),
            onReset: () => resetMatLayerField('stylizedLayer', 'brushFacets'),
          },
        },
        {
          id: 'stylizedLayer.brushNormalScale',
          label: 'Масштаб мазков',
          aliases: ['размер мазка', 'импасто размер', 'brush scale'],
          group: 'Эффекты',
          control: {
            kind: 'slider',
            value: stylizedLayer.brushNormalScale,
            defaultValue: baseStylized.brushNormalScale,
            min: 0.25,
            max: 8,
            step: 0.05,
            decimals: 2,
            epsilon: 0.01,
            onChange: (brushNormalScale) => patchStylized({ brushNormalScale }),
            onReset: () => resetMatLayerField('stylizedLayer', 'brushNormalScale'),
          },
        },
        {
          id: 'stylizedLayer.translucency',
          label: 'Просвечивание листвы',
          aliases: ['ссс', 'просвечивание', 'подповерхностное', 'translucency'],
          group: 'Эффекты',
          control: {
            kind: 'slider',
            value: stylizedLayer.translucency,
            defaultValue: baseStylized.translucency,
            min: 0,
            max: 1,
            step: 0.05,
            decimals: 0,
            displayScale: 100,
            suffix: '%',
            epsilon: 0.005,
            onChange: (translucency) => patchStylized({ translucency }),
            onReset: () => resetMatLayerField('stylizedLayer', 'translucency'),
          },
        },
        {
          id: 'stylizedLayer.foliageHueRange',
          label: 'Диапазон оттенка листвы',
          aliases: ['разброс оттенка листвы', 'тон листвы', 'foliage hue'],
          group: 'Эффекты',
          control: {
            kind: 'slider',
            value: stylizedLayer.foliageHueRange,
            defaultValue: baseStylized.foliageHueRange,
            min: 0,
            max: 0.25,
            step: 0.005,
            decimals: 0,
            displayScale: 360,
            suffix: '°',
            epsilon: 0.002,
            onChange: (foliageHueRange) => patchStylized({ foliageHueRange }),
            onReset: () => resetMatLayerField('stylizedLayer', 'foliageHueRange'),
          },
        },
        {
          id: 'stylizedLayer.foliageSatRange',
          label: 'Разброс насыщенности листвы',
          aliases: ['насыщенность листвы', 'foliage saturation'],
          group: 'Эффекты',
          control: {
            kind: 'slider',
            value: stylizedLayer.foliageSatRange,
            defaultValue: baseStylized.foliageSatRange,
            min: 0,
            max: 0.5,
            step: 0.02,
            decimals: 0,
            displayScale: 100,
            suffix: '%',
            epsilon: 0.005,
            onChange: (foliageSatRange) => patchStylized({ foliageSatRange }),
            onReset: () => resetMatLayerField('stylizedLayer', 'foliageSatRange'),
          },
        },
        {
          id: 'stylizedLayer.foliageValRange',
          label: 'Разброс яркости листвы',
          aliases: ['яркость листвы', 'foliage value'],
          group: 'Эффекты',
          control: {
            kind: 'slider',
            value: stylizedLayer.foliageValRange,
            defaultValue: baseStylized.foliageValRange,
            min: 0,
            max: 0.5,
            step: 0.02,
            decimals: 0,
            displayScale: 100,
            suffix: '%',
            epsilon: 0.005,
            onChange: (foliageValRange) => patchStylized({ foliageValRange }),
            onReset: () => resetMatLayerField('stylizedLayer', 'foliageValRange'),
          },
        },
        {
          id: 'stylizedLayer.foliageCrownGradient',
          label: 'Градиент кроны',
          aliases: ['крона листвы', 'crown gradient'],
          group: 'Эффекты',
          control: {
            kind: 'slider',
            value: stylizedLayer.foliageCrownGradient,
            defaultValue: baseStylized.foliageCrownGradient,
            min: 0,
            max: 1,
            step: 0.05,
            decimals: 0,
            displayScale: 100,
            suffix: '%',
            epsilon: 0.005,
            onChange: (foliageCrownGradient) => patchStylized({ foliageCrownGradient }),
            onReset: () => resetMatLayerField('stylizedLayer', 'foliageCrownGradient'),
          },
        },
        {
          id: 'stylizedLayer.emissiveGlowIntensity',
          label: 'Сила свечения (HDR)',
          aliases: ['свечение материала', 'хдр', 'эмиссия', 'emissive', 'блум материала'],
          group: 'Эффекты',
          control: {
            kind: 'slider',
            value: stylizedLayer.emissiveGlowIntensity ?? 0,
            defaultValue: baseStylized.emissiveGlowIntensity ?? 0,
            min: 0,
            max: 4,
            step: 0.1,
            decimals: 1,
            epsilon: 0.02,
            onChange: (emissiveGlowIntensity) => patchStylized({ emissiveGlowIntensity }),
            onReset: () => resetMatLayerField('stylizedLayer', 'emissiveGlowIntensity'),
          },
        },
        {
          id: 'stylizedLayer.emissiveGlowColor',
          label: 'Цвет свечения',
          aliases: ['цвет эмиссии', 'emissive color'],
          group: 'Эффекты',
          control: {
            kind: 'color',
            value:
              stylizedLayer.emissiveGlowColor ??
              colorLayer.color ??
              matContext.inheritedColorFallback,
            defaultValue:
              baseStylized.emissiveGlowColor ??
              baseColor.color ??
              matContext.inheritedColorFallback,
            fallback: '#ffbe55',
            onChange: (emissiveGlowColor) => patchStylized({ emissiveGlowColor }),
            onReset: () => resetMatLayerField('stylizedLayer', 'emissiveGlowColor'),
          },
        },

        // ── Освещение и рендер ───────────────────────────────────────────────
        {
          id: 'lighting.sunColor',
          label: 'Цвет солнца',
          aliases: ['sun color'],
          group: 'Свет',
          control: {
            kind: 'color',
            value: lighting.sunColor,
            defaultValue: baseLighting.sunColor,
            fallback: '#fff2d8',
            onChange: (sunColor) => updateLighting({ sunColor }),
            onReset: () => resetLightingParam('sunColor'),
          },
        },
        {
          id: 'lighting.sunIntensity',
          label: 'Интенсивность солнца',
          aliases: ['сила солнца', 'sun intensity'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.sunIntensity,
            defaultValue: baseLighting.sunIntensity,
            min: 0,
            max: 5,
            step: 0.05,
            decimals: 2,
            onChange: (sunIntensity) => updateLighting({ sunIntensity }),
            onReset: () => resetLightingParam('sunIntensity'),
          },
        },
        {
          id: 'lighting.sunAzimuth',
          label: 'Азимут солнца',
          aliases: ['угол солнца', 'sun azimuth'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.sunAzimuth,
            defaultValue: baseLighting.sunAzimuth,
            min: -180,
            max: 180,
            step: 1,
            decimals: 0,
            suffix: '°',
            roundInt: true,
            epsilon: 0.5,
            onChange: (sunAzimuth) => updateLighting({ sunAzimuth: Math.round(sunAzimuth) }),
            onReset: () => resetLightingParam('sunAzimuth'),
          },
        },
        {
          id: 'lighting.sunElevation',
          label: 'Высота солнца',
          aliases: ['sun elevation'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.sunElevation,
            defaultValue: baseLighting.sunElevation,
            min: 5,
            max: 89,
            step: 1,
            decimals: 0,
            suffix: '°',
            roundInt: true,
            epsilon: 0.5,
            onChange: (sunElevation) => updateLighting({ sunElevation: Math.round(sunElevation) }),
            onReset: () => resetLightingParam('sunElevation'),
          },
        },
        {
          id: 'lighting.shadowSoftness',
          label: 'Мягкость теней',
          aliases: ['размытие теней', 'shadow softness'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.shadowSoftness,
            defaultValue: baseLighting.shadowSoftness,
            min: 0,
            max: 12,
            step: 0.25,
            decimals: 2,
            onChange: (shadowSoftness) => updateLighting({ shadowSoftness }),
            onReset: () => resetLightingParam('shadowSoftness'),
          },
        },
        {
          id: 'lighting.shadowOpacity',
          label: 'Плотность теней',
          aliases: ['прозрачность теней', 'shadow opacity'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.shadowOpacity,
            defaultValue: baseLighting.shadowOpacity,
            min: 0,
            max: 1,
            step: 0.02,
            decimals: 2,
            onChange: (shadowOpacity) => updateLighting({ shadowOpacity }),
            onReset: () => resetLightingParam('shadowOpacity'),
          },
        },
        {
          id: 'lighting.shadowTint',
          label: 'Оттенок тени',
          aliases: ['цвет тени', 'shadow tint'],
          group: 'Свет',
          control: {
            kind: 'color',
            value: lighting.shadowTint,
            defaultValue: baseLighting.shadowTint,
            fallback: '#7f8ab5',
            onChange: (shadowTint) => updateLighting({ shadowTint }),
            onReset: () => resetLightingParam('shadowTint'),
          },
        },
        {
          id: 'lighting.hemiIntensity',
          label: 'Сила полусферы',
          aliases: ['сила неба', 'hemi intensity'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.hemiIntensity,
            defaultValue: baseLighting.hemiIntensity,
            min: 0,
            max: 4,
            step: 0.05,
            decimals: 2,
            onChange: (hemiIntensity) => updateLighting({ hemiIntensity }),
            onReset: () => resetLightingParam('hemiIntensity'),
          },
        },
        {
          id: 'lighting.hemiSkyColor',
          label: 'Цвет неба',
          aliases: ['небо полусфера', 'sky color'],
          group: 'Свет',
          control: {
            kind: 'color',
            value: lighting.hemiSkyColor,
            defaultValue: baseLighting.hemiSkyColor,
            fallback: '#d0e4ff',
            onChange: (hemiSkyColor) => updateLighting({ hemiSkyColor }),
            onReset: () => resetLightingParam('hemiSkyColor'),
          },
        },
        {
          id: 'lighting.hemiGroundColor',
          label: 'Цвет земли',
          aliases: ['рефлекс земли', 'ground color'],
          group: 'Свет',
          control: {
            kind: 'color',
            value: lighting.hemiGroundColor,
            defaultValue: baseLighting.hemiGroundColor,
            fallback: '#dec3a2',
            onChange: (hemiGroundColor) => updateLighting({ hemiGroundColor }),
            onReset: () => resetLightingParam('hemiGroundColor'),
          },
        },
        {
          id: 'lighting.fillIntensity',
          label: 'Сила заполнения',
          aliases: ['сила контрового', 'заполняющий свет', 'fill intensity'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.fillIntensity,
            defaultValue: baseLighting.fillIntensity,
            min: 0,
            max: 4,
            step: 0.05,
            decimals: 2,
            onChange: (fillIntensity) => updateLighting({ fillIntensity }),
            onReset: () => resetLightingParam('fillIntensity'),
          },
        },
        {
          id: 'lighting.aoEnabled',
          label: 'Сглаживание теней',
          aliases: ['ао', 'ambient occlusion', 'n8ao'],
          group: 'Свет',
          control: {
            kind: 'toggle',
            value: lighting.aoEnabled,
            defaultValue: baseLighting.aoEnabled,
            onChange: (aoEnabled) => updateLighting({ aoEnabled }),
            onReset: () => resetLightingParam('aoEnabled'),
          },
        },
        {
          id: 'lighting.aoIntensity',
          label: 'Интенсивность AO',
          aliases: ['сила ао', 'ao intensity'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.aoIntensity,
            defaultValue: baseLighting.aoIntensity,
            min: 0,
            max: 8,
            step: 0.1,
            decimals: 2,
            onChange: (aoIntensity) => updateLighting({ aoIntensity }),
            onReset: () => resetLightingParam('aoIntensity'),
          },
        },
        {
          id: 'lighting.aoRadius',
          label: 'Радиус AO',
          aliases: ['радиус ао', 'ao radius'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.aoRadius,
            defaultValue: baseLighting.aoRadius,
            min: 0.05,
            max: 5,
            step: 0.05,
            decimals: 2,
            onChange: (aoRadius) => updateLighting({ aoRadius }),
            onReset: () => resetLightingParam('aoRadius'),
          },
        },
        {
          id: 'lighting.envIntensity',
          label: 'Окружение (Env)',
          aliases: ['ibl', 'ибл', 'энв', 'отражение среды', 'environment'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.envIntensity,
            defaultValue: baseLighting.envIntensity,
            min: 0,
            max: 3,
            step: 0.05,
            decimals: 2,
            onChange: (envIntensity) => updateLighting({ envIntensity }),
            onReset: () => resetLightingParam('envIntensity'),
          },
        },
        {
          id: 'lighting.exposure',
          label: 'Экспозиция',
          aliases: ['agx', 'яркость рендера', 'exposure'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.exposure,
            defaultValue: baseLighting.exposure,
            min: 0.2,
            max: 2.5,
            step: 0.02,
            decimals: 2,
            onChange: (exposure) => updateLighting({ exposure }),
            onReset: () => resetLightingParam('exposure'),
          },
        },
        {
          id: 'lighting.terminatorSharpness',
          label: 'Резкость терминатора',
          aliases: ['четкость терминатора', 'terminator sharpness'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.terminatorSharpness ?? DEFAULT_LIGHTING.terminatorSharpness,
            defaultValue: baseLighting.terminatorSharpness ?? DEFAULT_LIGHTING.terminatorSharpness,
            min: 0,
            max: 1,
            step: 0.02,
            decimals: 2,
            onChange: (terminatorSharpness) => updateLighting({ terminatorSharpness }),
            onReset: () => resetLightingParam('terminatorSharpness'),
          },
        },
        {
          id: 'lighting.terminatorShift',
          label: 'Сдвиг терминатора',
          aliases: ['terminator shift'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.terminatorShift ?? DEFAULT_LIGHTING.terminatorShift,
            defaultValue: baseLighting.terminatorShift ?? DEFAULT_LIGHTING.terminatorShift,
            min: -0.5,
            max: 0.5,
            step: 0.02,
            decimals: 2,
            onChange: (terminatorShift) => updateLighting({ terminatorShift }),
            onReset: () => resetLightingParam('terminatorShift'),
          },
        },
        {
          id: 'lighting.terminatorWarmth',
          label: 'Теплота терминатора',
          aliases: ['теплота границы', 'terminator warmth'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.terminatorWarmth ?? DEFAULT_LIGHTING.terminatorWarmth,
            defaultValue: baseLighting.terminatorWarmth ?? DEFAULT_LIGHTING.terminatorWarmth,
            min: 0,
            max: 1,
            step: 0.02,
            decimals: 2,
            onChange: (terminatorWarmth) => updateLighting({ terminatorWarmth }),
            onReset: () => resetLightingParam('terminatorWarmth'),
          },
        },
        {
          id: 'lighting.terminatorColor',
          label: 'Цвет терминатора',
          aliases: ['цвет границы', 'terminator color'],
          group: 'Свет',
          control: {
            kind: 'color',
            value: lighting.terminatorColor ?? DEFAULT_LIGHTING.terminatorColor,
            defaultValue: baseLighting.terminatorColor ?? DEFAULT_LIGHTING.terminatorColor,
            fallback: '#e8783a',
            onChange: (terminatorColor) => updateLighting({ terminatorColor }),
            onReset: () => resetLightingParam('terminatorColor'),
          },
        },
        {
          id: 'lighting.rimIntensity',
          label: 'Контровой свет (Rim)',
          aliases: ['контурный свет', 'рим', 'rim light'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.rimIntensity ?? DEFAULT_LIGHTING.rimIntensity,
            defaultValue: baseLighting.rimIntensity ?? DEFAULT_LIGHTING.rimIntensity,
            min: 0,
            max: 1.5,
            step: 0.02,
            decimals: 2,
            onChange: (rimIntensity) => updateLighting({ rimIntensity }),
            onReset: () => resetLightingParam('rimIntensity'),
          },
        },
        {
          id: 'lighting.bloomEnabled',
          label: 'Свечение (Bloom)',
          aliases: ['блум', 'блюм', 'ореол', 'bloom'],
          group: 'Свет',
          control: {
            kind: 'toggle',
            value: lighting.bloomEnabled ?? DEFAULT_LIGHTING.bloomEnabled,
            defaultValue: baseLighting.bloomEnabled ?? DEFAULT_LIGHTING.bloomEnabled,
            onChange: (bloomEnabled) => updateLighting({ bloomEnabled }),
            onReset: () => resetLightingParam('bloomEnabled'),
          },
        },
        {
          id: 'lighting.bloomThreshold',
          label: 'Порог свечения',
          aliases: ['порог яркости', 'порог блум', 'bloom threshold'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.bloomThreshold ?? DEFAULT_LIGHTING.bloomThreshold,
            defaultValue: baseLighting.bloomThreshold ?? DEFAULT_LIGHTING.bloomThreshold,
            min: 0.3,
            max: 2.5,
            step: 0.02,
            decimals: 2,
            onChange: (bloomThreshold) => updateLighting({ bloomThreshold }),
            onReset: () => resetLightingParam('bloomThreshold'),
          },
        },
        {
          id: 'lighting.bloomStrength',
          label: 'Сила свечения (Bloom)',
          aliases: ['блум сила', 'блюм', 'bloom strength'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.bloomStrength ?? DEFAULT_LIGHTING.bloomStrength,
            defaultValue: baseLighting.bloomStrength ?? DEFAULT_LIGHTING.bloomStrength,
            min: 0,
            max: 2,
            step: 0.05,
            decimals: 2,
            onChange: (bloomStrength) => updateLighting({ bloomStrength }),
            onReset: () => resetLightingParam('bloomStrength'),
          },
        },
        {
          id: 'lighting.bloomRadius',
          label: 'Радиус свечения',
          aliases: ['радиус ореола', 'радиус блум', 'bloom radius'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.bloomRadius ?? DEFAULT_LIGHTING.bloomRadius,
            defaultValue: baseLighting.bloomRadius ?? DEFAULT_LIGHTING.bloomRadius,
            min: 0.2,
            max: 2.5,
            step: 0.05,
            decimals: 2,
            onChange: (bloomRadius) => updateLighting({ bloomRadius }),
            onReset: () => resetLightingParam('bloomRadius'),
          },
        },
        {
          id: 'lighting.painterlyLighting',
          label: 'Живописный свет',
          aliases: ['гуашь', 'painterly lighting'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.painterlyLighting ?? 0,
            defaultValue: baseLighting.painterlyLighting ?? 0,
            min: 0,
            max: 1,
            step: 0.05,
            decimals: 2,
            onChange: (painterlyLighting) => updateLighting({ painterlyLighting }),
            onReset: () => resetLightingParam('painterlyLighting'),
          },
        },
        {
          id: 'lighting.painterlyBands',
          label: 'Ступени тона',
          aliases: ['ступеньки гуаши', 'квантование', 'painterly bands'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.painterlyBands ?? 0,
            defaultValue: baseLighting.painterlyBands ?? 0,
            min: 0,
            max: 1,
            step: 0.05,
            decimals: 2,
            onChange: (painterlyBands) => updateLighting({ painterlyBands }),
            onReset: () => resetLightingParam('painterlyBands'),
          },
        },
        {
          id: 'lighting.kuwaharaStrength',
          label: 'Эффект мазков кисти',
          aliases: ['кистевой фильтр', 'кувахара', 'kuwahara'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.kuwaharaStrength ?? 0,
            defaultValue: baseLighting.kuwaharaStrength ?? 0,
            min: 0,
            max: 1,
            step: 0.05,
            decimals: 2,
            onChange: (kuwaharaStrength) => updateLighting({ kuwaharaStrength }),
            onReset: () => resetLightingParam('kuwaharaStrength'),
          },
        },
        {
          id: 'lighting.kuwaharaRadius',
          label: 'Радиус мазков',
          aliases: ['радиус кисти', 'кувахара радиус', 'kuwahara radius'],
          group: 'Свет',
          control: {
            kind: 'slider',
            value: lighting.kuwaharaRadius ?? 3,
            defaultValue: baseLighting.kuwaharaRadius ?? 3,
            min: 2,
            max: 6,
            step: 1,
            decimals: 0,
            suffix: 'px',
            roundInt: true,
            epsilon: 0.5,
            onChange: (kuwaharaRadius) =>
              updateLighting({ kuwaharaRadius: Math.round(kuwaharaRadius) }),
            onReset: () => resetLightingParam('kuwaharaRadius'),
          },
        },

        // ── Силуэт здания (buildingDeform) ───────────────────────────────────
        {
          id: 'buildingDeform.taper',
          label: 'Сужение',
          aliases: ['расширение верха', 'силуэт', 'taper'],
          group: 'Силуэт',
          control: {
            kind: 'slider',
            value: curDeform.taper,
            defaultValue: baseDeform.taper,
            min: -0.4,
            max: 0.5,
            step: 0.02,
            decimals: 2,
            epsilon: 0.002,
            onChange: (taper) => updateBuildingDeform({ taper }),
            onReset: () => resetBuildingDeformParam('taper'),
          },
        },
        {
          id: 'buildingDeform.flare',
          label: 'Расширение',
          aliases: ['расклешение скатов', 'силуэт', 'flare'],
          group: 'Силуэт',
          control: {
            kind: 'slider',
            value: curDeform.flare,
            defaultValue: baseDeform.flare,
            min: -0.35,
            max: 0.45,
            step: 0.02,
            decimals: 2,
            epsilon: 0.002,
            onChange: (flare) => updateBuildingDeform({ flare }),
            onReset: () => resetBuildingDeformParam('flare'),
          },
        },
        {
          id: 'buildingDeform.bulge',
          label: 'Вздутие',
          aliases: ['выпуклость талия', 'силуэт', 'bulge'],
          group: 'Силуэт',
          control: {
            kind: 'slider',
            value: curDeform.bulge,
            defaultValue: baseDeform.bulge,
            min: -0.35,
            max: 0.4,
            step: 0.02,
            decimals: 2,
            epsilon: 0.002,
            onChange: (bulge) => updateBuildingDeform({ bulge }),
            onReset: () => resetBuildingDeformParam('bulge'),
          },
        },
        {
          id: 'buildingDeform.sag',
          label: 'Прогиб',
          aliases: ['прогиб коньков', 'силуэт', 'sag'],
          group: 'Силуэт',
          control: {
            kind: 'slider',
            value: curDeform.sag,
            defaultValue: baseDeform.sag,
            min: -0.3,
            max: 0.4,
            step: 0.02,
            decimals: 2,
            epsilon: 0.002,
            onChange: (sag) => updateBuildingDeform({ sag }),
            onReset: () => resetBuildingDeformParam('sag'),
          },
        },
        {
          id: 'buildingDeform.bendX',
          label: 'Изгиб X',
          aliases: ['силуэт изгиб', 'bend x'],
          group: 'Силуэт',
          control: {
            kind: 'slider',
            value: curDeform.bendX,
            defaultValue: baseDeform.bendX,
            min: -0.35,
            max: 0.35,
            step: 0.02,
            decimals: 2,
            epsilon: 0.002,
            onChange: (bendX) => updateBuildingDeform({ bendX }),
            onReset: () => resetBuildingDeformParam('bendX'),
          },
        },
        {
          id: 'buildingDeform.bendZ',
          label: 'Изгиб Z',
          aliases: ['силуэт изгиб', 'bend z'],
          group: 'Силуэт',
          control: {
            kind: 'slider',
            value: curDeform.bendZ,
            defaultValue: baseDeform.bendZ,
            min: -0.35,
            max: 0.35,
            step: 0.02,
            decimals: 2,
            epsilon: 0.002,
            onChange: (bendZ) => updateBuildingDeform({ bendZ }),
            onReset: () => resetBuildingDeformParam('bendZ'),
          },
        },
        {
          id: 'buildingDeform.leanX',
          label: 'Наклон X',
          aliases: ['силуэт наклон', 'lean x'],
          group: 'Силуэт',
          control: {
            kind: 'slider',
            value: curDeform.leanX,
            defaultValue: baseDeform.leanX,
            min: -0.25,
            max: 0.25,
            step: 0.01,
            decimals: 2,
            epsilon: 0.002,
            onChange: (leanX) => updateBuildingDeform({ leanX }),
            onReset: () => resetBuildingDeformParam('leanX'),
          },
        },
        {
          id: 'buildingDeform.leanZ',
          label: 'Наклон Z',
          aliases: ['силуэт наклон', 'lean z'],
          group: 'Силуэт',
          control: {
            kind: 'slider',
            value: curDeform.leanZ,
            defaultValue: baseDeform.leanZ,
            min: -0.25,
            max: 0.25,
            step: 0.01,
            decimals: 2,
            epsilon: 0.002,
            onChange: (leanZ) => updateBuildingDeform({ leanZ }),
            onReset: () => resetBuildingDeformParam('leanZ'),
          },
        },
        {
          id: 'buildingDeform.twist',
          label: 'Скручивание',
          aliases: ['силуэт твист', 'twist'],
          group: 'Силуэт',
          control: {
            kind: 'slider',
            value: curDeform.twist,
            defaultValue: baseDeform.twist,
            min: -1.5,
            max: 1.5,
            step: 0.05,
            decimals: 2,
            epsilon: 0.002,
            onChange: (twist) => updateBuildingDeform({ twist }),
            onReset: () => resetBuildingDeformParam('twist'),
          },
        },
        {
          id: 'buildingDeform.jitter',
          label: 'Дрожание',
          aliases: ['ручная неровность', 'живость', 'jitter'],
          group: 'Силуэт',
          control: {
            kind: 'slider',
            value: curDeform.jitter,
            defaultValue: baseDeform.jitter,
            min: 0,
            max: 0.08,
            step: 0.005,
            decimals: 3,
            epsilon: 0.001,
            onChange: (jitter) => updateBuildingDeform({ jitter }),
            onReset: () => resetBuildingDeformParam('jitter'),
          },
        },
      ];

      // ── Контекстные параметры выбранного элемента ─────────────────────────
      if (selectedElement) {
        const patchEl = (patch: Record<string, unknown>) =>
          applyElementOverride(selectedElement.id, {
            paramsPatch: { ...(selectedElement.paramsPatch ?? {}), ...patch },
          });
        const resetElKey = (key: string) => {
          const next = { ...(selectedElement.paramsPatch ?? {}) };
          delete next[key];
          applyElementOverride(selectedElement.id, {
            paramsPatch: Object.keys(next).length > 0 ? next : undefined,
          });
        };

        if (selectedElement.type === 'foliage_scatter') {
          const baseF = FoliageScatterParamsSchema.parse(selectedElement.baseParams ?? {});
          const ep = { ...baseF, ...(selectedElement.paramsPatch ?? {}) };
          const foliageEntries: Array<{
            key: keyof typeof baseF;
            label: string;
            aliases?: string[];
            min: number;
            max: number;
            step: number;
            decimals: number;
            displayScale?: number;
            suffix?: string;
            roundInt?: boolean;
          }> = [
            { key: 'density', label: 'Общая плотность', aliases: ['озеленение', 'растения'], min: 0, max: 2, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
            { key: 'grassDensity', label: 'Трава (плотность)', aliases: ['плотность травы'], min: 0, max: 2, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
            { key: 'bushDensity', label: 'Кусты (плотность)', aliases: ['плотность кустов'], min: 0, max: 2, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
            { key: 'treeDensity', label: 'Деревья (плотность)', aliases: ['плотность деревьев'], min: 0, max: 2, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
            { key: 'flowerDensity', label: 'Цветы (плотность)', aliases: ['плотность цветов'], min: 0, max: 2, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
            { key: 'innerRadius', label: 'Радиус выреза (растительность)', aliases: ['радиус отступа', 'круг', 'вырез'], min: 0, max: 10, step: 0.1, decimals: 2 },
            { key: 'innerMargin', label: 'Отступ от края (растительность)', aliases: ['отступ от стен', 'margin'], min: -2.0, max: 3.0, step: 0.05, decimals: 2 },
            { key: 'outerRadius', label: 'Радиус поляны', min: 0.4, max: 12, step: 0.1, decimals: 1 },
            { key: 'clustering', label: 'Кучкование', min: 0, max: 1, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
            { key: 'seed', label: 'Сид раскладки', aliases: ['seed', 'сид'], min: 1, max: 999999, step: 1, decimals: 0, roundInt: true },
          ];
          for (const f of foliageEntries) {
            const autoFallback =
              f.key === 'innerRadius'
                ? Math.max(
                    0.5,
                    Math.max(
                      ep.footprintWidth ?? blueprint?.footprint.width ?? 4,
                      ep.footprintDepth ?? blueprint?.footprint.depth ?? 4,
                    ) * 0.5,
                  )
                : Number(baseF[f.key]);
            const curVal = Number(ep[f.key] ?? autoFallback);
            const defVal = Number(baseF[f.key] ?? autoFallback);
            entries.push({
              id: `element.foliage_scatter.${String(f.key)}`,
              label: f.label,
              aliases: f.aliases,
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: curVal,
                defaultValue: defVal,
                min: f.min,
                max: f.max,
                step: f.step,
                decimals: f.decimals,
                displayScale: f.displayScale,
                suffix: f.suffix,
                roundInt: f.roundInt,
                epsilon: f.roundInt ? 0.5 : 0.005,
                onChange: (v) => patchEl({ [f.key]: f.roundInt ? Math.round(v) : v }),
                onReset: () => resetElKey(String(f.key)),
              },
            });
          }
        } else if (selectedElement.type === 'ivy_scatter') {
          const baseI = IvyScatterParamsSchema.parse(selectedElement.baseParams ?? {});
          const ep = { ...baseI, ...(selectedElement.paramsPatch ?? {}) };
          const ivyEntries: Array<{
            key: keyof typeof baseI;
            label: string;
            aliases?: string[];
            min: number;
            max: number;
            step: number;
            decimals: number;
            displayScale?: number;
            suffix?: string;
            roundInt?: boolean;
          }> = [
            { key: 'strandCount', label: 'Плющ: побеги', aliases: ['плющ', 'ivy', 'strands'], min: 2, max: 80, step: 1, decimals: 0, roundInt: true },
            { key: 'climbLength', label: 'Плющ: длина роста', aliases: ['длина плюща', 'climb'], min: 0.3, max: 6.5, step: 0.1, decimals: 1 },
            { key: 'branchiness', label: 'Плющ: ветвистость', aliases: ['ветки плюща'], min: 0, max: 1, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
            { key: 'droop', label: 'Плющ: свисание плетей', aliases: ['свисание', 'droop'], min: 0, max: 1.5, step: 0.05, decimals: 2 },
            { key: 'leafDensity', label: 'Плющ: густота листвы', aliases: ['листья плюща'], min: 0.2, max: 2.5, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
            { key: 'leafSize', label: 'Плющ: размер листьев', aliases: ['leaf size'], min: 0.05, max: 0.32, step: 0.01, decimals: 2 },
            { key: 'flowerDensity', label: 'Плющ: цветки', aliases: ['цветы плюща'], min: 0, max: 1, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
            { key: 'seed', label: 'Плющ: сид', aliases: ['ivy seed'], min: 1, max: 999999, step: 1, decimals: 0, roundInt: true },
          ];
          for (const f of ivyEntries) {
            const curVal = Number(ep[f.key] ?? baseI[f.key]);
            const defVal = Number(baseI[f.key]);
            entries.push({
              id: `element.ivy_scatter.${String(f.key)}`,
              label: f.label,
              aliases: f.aliases,
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: curVal,
                defaultValue: defVal,
                min: f.min,
                max: f.max,
                step: f.step,
                decimals: f.decimals,
                displayScale: f.displayScale,
                suffix: f.suffix,
                roundInt: f.roundInt,
                epsilon: f.roundInt ? 0.5 : 0.005,
                onChange: (v) => patchEl({ [f.key]: f.roundInt ? Math.round(v) : v }),
                onReset: () => resetElKey(String(f.key)),
              },
            });
          }
        } else if (selectedElement.type === 'light_glow') {
          const baseG = LightGlowParamsSchema.parse(selectedElement.baseParams ?? {});
          const ep = { ...baseG, ...(selectedElement.paramsPatch ?? {}) };
          entries.push(
            {
              id: 'element.light_glow.radius',
              label: 'Радиус свечения (элемент)',
              aliases: ['радиус ореола', 'light glow'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: Number(ep.radius),
                defaultValue: baseG.radius,
                min: 0.1,
                max: 3,
                step: 0.05,
                decimals: 2,
                onChange: (radius) => patchEl({ radius }),
                onReset: () => resetElKey('radius'),
              },
            },
            {
              id: 'element.light_glow.intensity',
              label: 'Яркость свечения (HDR)',
              aliases: ['яркость ореола', 'light glow'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: Number(ep.intensity),
                defaultValue: baseG.intensity,
                min: 0.1,
                max: 5,
                step: 0.1,
                decimals: 1,
                onChange: (intensity) => patchEl({ intensity }),
                onReset: () => resetElKey('intensity'),
              },
            },
            {
              id: 'element.light_glow.haloOpacity',
              label: 'Ореол (плотность)',
              aliases: ['плотность ореола', 'halo'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: Number(ep.haloOpacity),
                defaultValue: baseG.haloOpacity,
                min: 0.05,
                max: 1,
                step: 0.05,
                decimals: 0,
                displayScale: 100,
                suffix: '%',
                onChange: (haloOpacity) => patchEl({ haloOpacity }),
                onReset: () => resetElKey('haloOpacity'),
              },
            },
          );
        } else if (selectedElement.type === 'particle_vfx') {
          const baseP = ParticleVfxParamsSchema.parse(selectedElement.baseParams ?? {});
          const ep = { ...baseP, ...(selectedElement.paramsPatch ?? {}) };
          entries.push(
            {
              id: 'element.particle_vfx.count',
              label: 'Количество частиц',
              aliases: ['частицы', 'count'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: Number(ep.count),
                defaultValue: baseP.count,
                min: 4,
                max: 200,
                step: 2,
                decimals: 0,
                roundInt: true,
                epsilon: 0.5,
                onChange: (v) => patchEl({ count: Math.round(v) }),
                onReset: () => resetElKey('count'),
              },
            },
            {
              id: 'element.particle_vfx.size',
              label: 'Размер частиц',
              aliases: ['частицы', 'size'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: Number(ep.size),
                defaultValue: baseP.size,
                min: 0.04,
                max: 0.8,
                step: 0.02,
                decimals: 2,
                onChange: (size) => patchEl({ size }),
                onReset: () => resetElKey('size'),
              },
            },
            {
              id: 'element.particle_vfx.speed',
              label: 'Скорость частиц',
              aliases: ['частицы', 'speed'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: Number(ep.speed),
                defaultValue: baseP.speed,
                min: 0.1,
                max: 4,
                step: 0.1,
                decimals: 1,
                onChange: (speed) => patchEl({ speed }),
                onReset: () => resetElKey('speed'),
              },
            },
            {
              id: 'element.particle_vfx.windX',
              label: 'Ветер X',
              aliases: ['частицы ветер', 'wind x'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: Number(ep.windX),
                defaultValue: baseP.windX,
                min: -2,
                max: 2,
                step: 0.05,
                decimals: 2,
                onChange: (windX) => patchEl({ windX }),
                onReset: () => resetElKey('windX'),
              },
            },
            {
              id: 'element.particle_vfx.windZ',
              label: 'Ветер Z',
              aliases: ['частицы ветер', 'wind z'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: Number(ep.windZ),
                defaultValue: baseP.windZ,
                min: -2,
                max: 2,
                step: 0.05,
                decimals: 2,
                onChange: (windZ) => patchEl({ windZ }),
                onReset: () => resetElKey('windZ'),
              },
            },
          );
        } else if (selectedElement.type === 'chamfer_block') {
          const bp = selectedElement.baseParams as Partial<ChamferBlockParams>;
          const ep = {
            ...bp,
            ...(selectedElement.paramsPatch ?? {}),
          } as Partial<ChamferBlockParams>;
          const chamferSpecs: Array<{
            key: keyof ChamferBlockParams;
            label: string;
            min: number;
            max: number;
            step: number;
            decimals: number;
            displayScale?: number;
            suffix?: string;
            defFallback: number;
          }> = [
            { key: 'width', label: 'Ширина блока', min: 0.1, max: 4.0, step: 0.05, decimals: 2, defFallback: 1.0 },
            { key: 'height', label: 'Высота блока', min: 0.1, max: 4.0, step: 0.05, decimals: 2, defFallback: 0.6 },
            { key: 'depth', label: 'Глубина блока', min: 0.1, max: 4.0, step: 0.05, decimals: 2, defFallback: 0.8 },
            { key: 'bevelSize', label: 'Фаска блока', min: 0, max: 0.35, step: 0.01, decimals: 2, defFallback: 0.06 },
            { key: 'taperTopX', label: 'Сужение блока X', min: 0.1, max: 2.0, step: 0.05, decimals: 2, suffix: '×', defFallback: 1.0 },
            { key: 'taperTopZ', label: 'Сужение блока Z', min: 0.1, max: 2.0, step: 0.05, decimals: 2, suffix: '×', defFallback: 1.0 },
            { key: 'slopeTopX', label: 'Наклон блока X', min: -1, max: 1, step: 0.05, decimals: 2, defFallback: 0 },
            { key: 'slopeTopZ', label: 'Наклон блока Z', min: -1, max: 1, step: 0.05, decimals: 2, defFallback: 0 },
            { key: 'bendAngle', label: 'Угол изгиба блока', min: -Math.PI, max: Math.PI, step: 0.05, decimals: 0, displayScale: RAD_TO_DEG, suffix: '°', defFallback: 0 },
          ];
          for (const cs of chamferSpecs) {
            const curVal = Number(ep[cs.key] ?? cs.defFallback);
            const defVal = Number(bp[cs.key] ?? cs.defFallback);
            entries.push({
              id: `element.chamfer_block.${String(cs.key)}`,
              label: cs.label,
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: curVal,
                defaultValue: defVal,
                min: cs.min,
                max: cs.max,
                step: cs.step,
                decimals: cs.decimals,
                displayScale: cs.displayScale,
                suffix: cs.suffix,
                epsilon: 0.002,
                onChange: (v) => patchEl({ [cs.key]: v }),
                onReset: () => resetElKey(String(cs.key)),
              },
            });
          }
        } else if (selectedElement.type === 'stylized_tree') {
          const baseT = StylizedTreeParamsSchema.parse(selectedElement.baseParams ?? {});
          const ep = { ...baseT, ...(selectedElement.paramsPatch ?? {}) };
          const autoCanopyR = (h: number, sh: typeof baseT.shape) =>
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
          const curCanopyR = Number(ep.canopyRadius ?? autoCanopyR(Number(ep.height), ep.shape));
          const defCanopyR = Number(baseT.canopyRadius ?? autoCanopyR(baseT.height, baseT.shape));
          entries.push(
            {
              id: 'element.stylized_tree.height',
              label: 'Высота дерева',
              aliases: ['дерево', 'height'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: Number(ep.height),
                defaultValue: baseT.height,
                min: 0.5,
                max: 6,
                step: 0.05,
                decimals: 2,
                onChange: (height) => patchEl({ height }),
                onReset: () => resetElKey('height'),
              },
            },
            {
              id: 'element.stylized_tree.canopyRadius',
              label: 'Радиус кроны',
              aliases: ['крона', 'дерево', 'canopy radius'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: curCanopyR,
                defaultValue: defCanopyR,
                min: 0.15,
                max: 3,
                step: 0.02,
                decimals: 2,
                onChange: (canopyRadius) => patchEl({ canopyRadius }),
                onReset: () => resetElKey('canopyRadius'),
              },
            },
            {
              id: 'element.stylized_tree.lobes',
              label: 'Лопасти кроны',
              aliases: ['лопасти', 'дерево', 'lobes'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: Number(ep.lobes),
                defaultValue: baseT.lobes,
                min: 3,
                max: 14,
                step: 1,
                decimals: 0,
                roundInt: true,
                epsilon: 0.5,
                onChange: (v) => patchEl({ lobes: Math.round(v) }),
                onReset: () => resetElKey('lobes'),
              },
            },
            {
              id: 'element.stylized_tree.leafDensity',
              label: 'Плотность листвы',
              aliases: ['листья', 'листва', 'дерево', 'leaf density'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: Number(ep.leafDensity ?? 1.0),
                defaultValue: baseT.leafDensity ?? 1.0,
                min: 0.2,
                max: 2.5,
                step: 0.05,
                decimals: 2,
                onChange: (leafDensity) => patchEl({ leafDensity }),
                onReset: () => resetElKey('leafDensity'),
              },
            },
            {
              id: 'element.stylized_tree.seed',
              label: 'Сид дерева',
              aliases: ['seed', 'сид', 'дерево'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: Number(ep.seed),
                defaultValue: baseT.seed,
                min: 1,
                max: 999999,
                step: 1,
                decimals: 0,
                roundInt: true,
                epsilon: 0.5,
                onChange: (v) => patchEl({ seed: Math.round(v) }),
                onReset: () => resetElKey('seed'),
              },
            },
          );
        } else if (selectedElement.type === 'stylized_bush') {
          const baseB = StylizedBushParamsSchema.parse(selectedElement.baseParams ?? {});
          const ep = { ...baseB, ...(selectedElement.paramsPatch ?? {}) };
          entries.push(
            {
              id: 'element.stylized_bush.radius',
              label: 'Радиус куста',
              aliases: ['куст', 'radius'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: Number(ep.radius),
                defaultValue: baseB.radius,
                min: 0.12,
                max: 1.8,
                step: 0.02,
                decimals: 2,
                onChange: (radius) => patchEl({ radius }),
                onReset: () => resetElKey('radius'),
              },
            },
            {
              id: 'element.stylized_bush.leafDensity',
              label: 'Плотность листвы куста',
              aliases: ['листья куста', 'листва', 'куст', 'leaf density'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: Number(ep.leafDensity ?? 1.0),
                defaultValue: baseB.leafDensity ?? 1.0,
                min: 0.2,
                max: 2.5,
                step: 0.05,
                decimals: 2,
                onChange: (leafDensity) => patchEl({ leafDensity }),
                onReset: () => resetElKey('leafDensity'),
              },
            },
            {
              id: 'element.stylized_bush.seed',
              label: 'Сид куста',
              aliases: ['seed', 'сид', 'куст'],
              group: 'Элемент',
              control: {
                kind: 'slider',
                value: Number(ep.seed),
                defaultValue: baseB.seed,
                min: 1,
                max: 999999,
                step: 1,
                decimals: 0,
                roundInt: true,
                epsilon: 0.5,
                onChange: (v) => patchEl({ seed: Math.round(v) }),
                onReset: () => resetElKey('seed'),
              },
            },
          );
        }
      }

      return entries;
    }, [
      blueprint,
      studioState,
      matContext,
      selectedElement,
      setDetailLevel,
      setBuildingRotationY,
      commitMatLayerPatch,
      resetMatLayerField,
      updateLighting,
      resetLightingParam,
      updateBuildingDeform,
      resetBuildingDeformParam,
      applyElementOverride,
    ]);

    const gateCtx = useMemo<ParameterGateContext>(() => {
      const hasPbr = Boolean(
        matContext?.activeLayers.pbrLayer.enabled &&
          matContext?.activeLayers.pbrLayer.texture?.url,
      );
      return {
        hasPbrTexture: hasPbr,
        painterlyLighting: studioState?.lighting.painterlyLighting ?? 0,
        elementType: selectedElement?.type,
      };
    }, [matContext, studioState?.lighting.painterlyLighting, selectedElement?.type]);

    const results = useMemo(
      () => searchParameters(query, allParams, gateCtx),
      [query, allParams, gateCtx],
    );

    if (!matContext) {
      return <div className="p-4 text-[13px] text-[#9aa3b2]">Загрузка параметров...</div>;
    }

    return (
      <div className="flex flex-col min-h-full">
        {/* Active Material Target Context Row */}
        <div className="px-4 py-2.5 border-b border-white/[0.08] bg-[#181b21] flex items-center justify-between gap-2 sticky top-0 z-10">
          <div className="flex items-center gap-2 min-w-0">
            <Layers
              className="w-4 h-4 shrink-0 text-[#4d88ff]"
              strokeWidth={1.7}
            />
            <span className="text-[13px] font-medium truncate text-[#f3f5f8]">
              {matContext.badgeText}
            </span>
          </div>
          <span className="text-[13px] tabular-nums text-[#9aa3b2] shrink-0">
            {results.length}
          </span>
        </div>

        {results.length === 0 ? (
          <div className="p-6 text-center space-y-2.5">
            <SlidersHorizontal className="w-6 h-6 mx-auto text-[#9aa3b2]" strokeWidth={1.4} />
            <div className="text-[13px] text-[#9aa3b2]">
              Параметры по запросу «{query.trim()}» не найдены
            </div>
            <button
              type="button"
              onClick={onClear}
              className="inline-flex items-center gap-1 h-8 px-3 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] text-[#f3f5f8] cursor-pointer"
            >
              Вернуться к вкладке
            </button>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.08]">
            {results.map(({ item, indices }) => {
              const ctrl = item.control;
              return (
                <div key={item.id} className="px-4 py-3 space-y-2 hover:bg-[#1f232b]/35 transition-colors duration-150">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[13px] text-[#9aa3b2] shrink-0">
                        {item.group} ·
                      </span>
                      <span className="text-[13px] font-medium text-[#f3f5f8] truncate">
                        <HighlightedLabel text={item.label} indices={indices} />
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {ctrl.kind === 'slider' && (() => {
                        const eps = ctrl.epsilon ?? (ctrl.step >= 1 ? 0.5 : Math.min(0.005, ctrl.step / 2));
                        const modified = isParamModified(ctrl.value, ctrl.defaultValue, eps);
                        const dec = ctrl.decimals ?? (ctrl.step >= 1 ? 0 : 2);
                        const scale = ctrl.displayScale ?? 1;
                        const defLbl = `${(ctrl.defaultValue * scale).toFixed(dec)}${ctrl.suffix ?? ''}`;
                        return (
                          <>
                            <EditableNumber
                              value={ctrl.value}
                              min={ctrl.min}
                              max={ctrl.max}
                              step={ctrl.step}
                              decimals={dec}
                              displayScale={scale}
                              suffix={ctrl.suffix}
                              onChange={(v) => ctrl.onChange(ctrl.roundInt ? Math.round(v) : v)}
                              ariaLabel={item.label}
                            />
                            <ParamResetButton
                              modified={modified}
                              onReset={ctrl.onReset}
                              label={item.label}
                              defaultLabel={defLbl}
                              paramId={`search.${item.id}`}
                            />
                          </>
                        );
                      })()}

                      {ctrl.kind === 'toggle' && (
                        <>
                          <ParamResetButton
                            modified={isParamModified(ctrl.value, ctrl.defaultValue)}
                            onReset={ctrl.onReset}
                            label={item.label}
                            defaultLabel={ctrl.defaultValue ? 'Вкл' : 'Выкл'}
                            paramId={`search.${item.id}`}
                          />
                          <input
                            type="checkbox"
                            checked={ctrl.value}
                            onChange={(e) => ctrl.onChange(e.target.checked)}
                            aria-label={item.label}
                            className="studio-check"
                          />
                        </>
                      )}

                      {ctrl.kind === 'color' && (
                        <>
                          <ParamResetButton
                            modified={isParamModified(ctrl.value, ctrl.defaultValue)}
                            onReset={ctrl.onReset}
                            label={item.label}
                            defaultLabel={ctrl.defaultValue.toLowerCase()}
                            paramId={`search.${item.id}`}
                          />
                          <EditableHexColor
                            value={ctrl.value}
                            fallback={ctrl.fallback}
                            compact
                            onChange={ctrl.onChange}
                            ariaLabel={item.label}
                          />
                        </>
                      )}

                      {ctrl.kind === 'select' && (
                        <ParamResetButton
                          modified={isParamModified(ctrl.value, ctrl.defaultValue)}
                          onReset={ctrl.onReset}
                          label={item.label}
                          defaultLabel={
                            ctrl.options.find((o) => o.value === ctrl.defaultValue)?.label ??
                            ctrl.defaultValue
                          }
                          paramId={`search.${item.id}`}
                        />
                      )}
                    </div>
                  </div>

                  {ctrl.kind === 'slider' && (() => {
                    const pct =
                      ctrl.max > ctrl.min
                        ? ((ctrl.value - ctrl.min) / (ctrl.max - ctrl.min)) * 100
                        : 0;
                    return (
                      <input
                        type="range"
                        min={ctrl.min}
                        max={ctrl.max}
                        step={ctrl.step}
                        value={ctrl.value}
                        style={{
                          '--slider-pct': `${Math.max(0, Math.min(100, pct))}%`,
                        } as React.CSSProperties}
                        onPointerDown={beginHistoryBatch}
                        onPointerUp={endHistoryBatch}
                        onBlur={endHistoryBatch}
                        onChange={(e) => {
                          const parsed = parseFloat(e.target.value);
                          ctrl.onChange(ctrl.roundInt ? Math.round(parsed) : parsed);
                        }}
                        aria-label={item.label}
                        className="studio-slider w-full"
                      />
                    );
                  })()}

                  {ctrl.kind === 'select' && (
                    ctrl.options.length <= 4 ? (
                      <div
                        className="grid gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]"
                        style={{ gridTemplateColumns: `repeat(${ctrl.options.length}, minmax(0, 1fr))` }}
                      >
                        {ctrl.options.map((opt) => {
                          const active = ctrl.value === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => ctrl.onChange(opt.value)}
                              className={`h-6 px-1 rounded-md text-[13px] font-medium truncate transition-colors cursor-pointer ${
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
                    ) : (
                      <select
                        value={ctrl.value}
                        onChange={(e) => ctrl.onChange(e.target.value)}
                        aria-label={item.label}
                        className="w-full h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff]"
                      >
                        {ctrl.options.map((opt) => (
                          <option key={opt.value} value={opt.value} className="bg-[#181b21]">
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    )
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  },
);
