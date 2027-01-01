import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Search, X, Layers, SlidersHorizontal } from 'lucide-react';
import {
  MATERIAL_SLOT_LABELS,
  type CustomMaterialOverride,
  type MaterialColorLayer,
  type MaterialPbrLayer,
  type MaterialSlotName,
  type MaterialStylizedLayer,
} from '../types/blueprint';
import {
  collectAllGroupMemberIds,
  resolveEffectiveGroups,
} from '../engine/groupTransform';
import { getPrimaryMaterialSlot, useStudioStore } from '../store/studioStore';
import { resolveMaterialSelectionTarget } from './MaterialsTab';
import {
  searchParameters,
  type ParameterGateContext,
} from './paramSearch';
import type {
  LiveParamEntry,
  MaterialLayerKey,
  SelectedElementSearchInfo,
} from './search/searchTypes';
import { resolveMaterialSearchContext } from './search/materialSearchContext';
import { buildMaterialSearchEntries } from './search/materialSearchEntries';
import { buildLightingSearchEntries } from './search/lightingSearchEntries';
import {
  buildBuildingDeformSearchEntries,
  buildSceneSearchEntries,
  buildSelectedElementSearchEntries,
} from './search/sceneElementSearchEntries';
import { ParamSearchResultRow } from './search/ParamSearchResultRow';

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
    }, [
      isMultiGroup,
      isMultiElement,
      selectedGroupIds,
      selectedElementIds,
      effectiveGroupsInfo,
      studioState,
    ]);

    const selectedGroup = selectedGroupId
      ? (effectiveGroupsInfo.groups[selectedGroupId] ?? null)
      : null;

    const selectedElement = useMemo<SelectedElementSearchInfo | null>(() => {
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

    const matContext = useMemo(
      () =>
        resolveMaterialSearchContext({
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
        }),
      [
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
      ],
    );

    const commitMatLayerPatch = useCallback(
      <
        L extends MaterialLayerKey,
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
      (layerKey: MaterialLayerKey, field: string) => {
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
      return [
        ...buildSceneSearchEntries({
          blueprint,
          studioState,
          setDetailLevel,
          setBuildingRotationY,
        }),
        ...buildMaterialSearchEntries({
          matContext,
          commitMatLayerPatch,
          resetMatLayerField,
        }),
        ...buildLightingSearchEntries({
          lighting: studioState.lighting,
          defaultLighting: blueprint.defaultLighting,
          updateLighting,
          resetLightingParam,
        }),
        ...buildBuildingDeformSearchEntries({
          defaultDeform: blueprint.defaultDeform,
          buildingDeform: studioState.buildingDeform,
          updateBuildingDeform,
          resetBuildingDeformParam,
        }),
        ...buildSelectedElementSearchEntries({
          blueprint,
          selectedElement,
          applyElementOverride,
        }),
      ];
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
            {results.map(({ item, indices }) => (
              <ParamSearchResultRow
                key={item.id}
                item={item}
                indices={indices}
                beginHistoryBatch={beginHistoryBatch}
                endHistoryBatch={endHistoryBatch}
              />
            ))}
          </div>
        )}
      </div>
    );
  },
);
