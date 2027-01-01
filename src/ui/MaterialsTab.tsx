import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Layers, RotateCcw, Sparkles, Sun, Waves } from 'lucide-react';
import {
  DEFAULT_PALETTE,
  MATERIAL_SLOT_LABELS,
  MATERIAL_SLOT_NAMES,
  migrateLegacyMaterialOverride,
  type CustomMaterialOverride,
  type MaterialColorLayer,
  type MaterialPbrBlendMode,
  type MaterialPbrLayer,
  type MaterialSlotName,
  type MaterialStylizedLayer,
} from '../types/blueprint';
import {
  collectAllGroupMemberIds,
  getElementGroupChainIds,
  getGroupAncestorChain,
  resolveEffectiveGroups,
} from '../engine/groupTransform';
import { getPrimaryMaterialSlot, useStudioStore } from '../store/studioStore';
import {
  collectProjectShaderItems,
  computeProceduralOverrideAction,
  groupSelectionProceduralShaders,
  isProceduralShaderElementType,
  resolveMaterialSelectionTarget,
  type MaterialEditScope,
  type MaterialSelectionTargetInput,
  type MaterialSelectionTargetResult,
  type ProceduralShaderElementType,
  type ProjectShaderPaletteItem,
  type SelectedMaterialElement,
  type SelectionProceduralGroup,
  type SelectionShaderBreakdown,
} from './materials/materialHelpers';
import { resolveActiveMaterialContext } from './materials/materialLayerResolution';
import { ProjectPaletteSection } from './materials/ProjectPaletteSection';
import { SelectionContextBanner } from './materials/SelectionContextBanner';
import {
  EnergyVfxEditor,
  LightGlowEditor,
  ParticleVfxEditor,
  WaterSurfaceEditor,
} from './materials/ProceduralShaderEditors';
import { ColorLayerCard } from './materials/ColorLayerCard';
import { PbrLayerCard } from './materials/PbrLayerCard';
import { StylizedLayerCard } from './materials/StylizedLayerCard';

export {
  computeProceduralOverrideAction,
  groupSelectionProceduralShaders,
  isProceduralShaderElementType,
  collectProjectShaderItems,
  resolveMaterialSelectionTarget,
};
export type {
  MaterialEditScope,
  ProceduralShaderElementType,
  ProjectShaderPaletteItem,
  MaterialSelectionTargetInput,
  MaterialSelectionTargetResult,
  SelectionProceduralGroup,
  SelectionShaderBreakdown,
};

export const MaterialsTab: React.FC = React.memo(() => {
  // Initialize both scope and activeSlot directly from the current selection so opening MaterialsTab
  // while a roof/stone/VFX/water element is selected immediately targets the right slot or inspector!
  const [initialTarget] = useState<MaterialSelectionTargetResult>(() => {
    const st = useStudioStore.getState();
    return resolveMaterialSelectionTarget(
      {
        blueprint: st.blueprint,
        studioState: st.studioState,
        usedMaterialSlots: st.usedMaterialSlots,
        selectedElementId: st.selectedElementId,
        selectedElementIds: st.selectedElementIds,
        selectedGroupId: st.selectedGroupId,
        selectedGroupIds: st.selectedGroupIds,
      },
      st.usedMaterialSlots[0] ?? 'wall',
    );
  });
  const [scope, setScope] = useState<MaterialEditScope>(initialTarget.scope);
  const [activeSlot, setActiveSlot] = useState<MaterialSlotName>(initialTarget.activeSlot);
  const [activeShaderSubTab, setActiveShaderSubTab] = useState<
    ProceduralShaderElementType | 'materials' | null
  >(null);
  const [editingSlotLabel, setEditingSlotLabel] = useState(false);
  const [slotLabelDraft, setSlotLabelDraft] = useState('');

  // Granular selectors: NEVER subscribe to full studioState or call mergeBlueprintWithStudioState!
  const blueprint = useStudioStore((s) => s.blueprint);
  const blueprintPalette = blueprint?.palette;
  const blueprintDefaultMaterials = blueprint?.defaultMaterialOverrides;
  const blueprintDefaultLabels = blueprint?.defaultMaterialLabels;
  const blueprintElements = blueprint?.elements;
  const usedMaterialSlots = useStudioStore((s) => s.usedMaterialSlots);
  const materialSlotCounts = useStudioStore((s) => s.materialSlotCounts);
  const selectedElementId = useStudioStore((s) => s.selectedElementId);
  const selectedElementIds = useStudioStore((s) => s.selectedElementIds);
  const selectedGroupId = useStudioStore((s) => s.selectedGroupId);
  const selectedGroupIds = useStudioStore((s) => s.selectedGroupIds);
  const clearSelectionSeq = useStudioStore((s) => s.clearSelectionSeq);
  const materialOverrides = useStudioStore((s) => s.studioState?.materialOverrides);
  const studioMaterialLabels = useStudioStore((s) => s.studioState?.materialLabels);
  const elementOverrides = useStudioStore((s) => s.studioState?.elementOverrides);
  const userGroups = useStudioStore((s) => s.studioState?.groups);
  const selectedElementOverride = selectedElementId ? elementOverrides?.[selectedElementId] : undefined;
  const hasAnySelection =
    selectedGroupIds.length > 0 || Boolean(selectedGroupId) || selectedElementIds.length > 0;
  const userAddedElements = useStudioStore((s) => s.studioState?.userAddedElements);

  const setSelectedElement = useStudioStore((s) => s.setSelectedElement);
  const setHoveredMaterialSlot = useStudioStore((s) => s.setHoveredMaterialSlot);
  const setMaterialLabel = useStudioStore((s) => s.setMaterialLabel);
  const setMaterialOverride = useStudioStore((s) => s.setMaterialOverride);
  const patchAllMaterialsOverride = useStudioStore((s) => s.patchAllMaterialsOverride);
  const patchAllMaterialsTextureParams = useStudioStore((s) => s.patchAllMaterialsTextureParams);
  const resetAllMaterialsLayerField = useStudioStore((s) => s.resetAllMaterialsLayerField);
  const resetAllMaterialsOverride = useStudioStore((s) => s.resetAllMaterialsOverride);
  const setElementMaterialOverride = useStudioStore((s) => s.setElementMaterialOverride);
  const setElementsMaterialOverride = useStudioStore((s) => s.setElementsMaterialOverride);
  const patchElementsMaterialOverride = useStudioStore((s) => s.patchElementsMaterialOverride);
  const patchElementsTextureParams = useStudioStore((s) => s.patchElementsTextureParams);
  const resetElementsMaterialLayerField = useStudioStore((s) => s.resetElementsMaterialLayerField);
  const setGroupMaterialOverride = useStudioStore((s) => s.setGroupMaterialOverride);
  const setElementMaterialSlot = useStudioStore((s) => s.setElementMaterialSlot);
  const setGroupMaterialSlot = useStudioStore((s) => s.setGroupMaterialSlot);
  const applyElementOverride = useStudioStore((s) => s.applyElementOverride);
  const patchElementsParams = useStudioStore((s) => s.patchElementsParams);
  const uploadTexture = useStudioStore((s) => s.uploadTexture);
  const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
  const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);

  // Clear 3D hover Fresnel highlight on unmount (e.g. tab switch)
  useEffect(() => {
    return () => {
      useStudioStore.getState().setHoveredMaterialSlot(null);
    };
  }, []);

  // Keep activeSlot and hoveredMaterialSlot inside reactive usedMaterialSlots when elements are added/deleted
  useEffect(() => {
    if (usedMaterialSlots.length > 0 && !usedMaterialSlots.includes(activeSlot)) {
      setActiveSlot(usedMaterialSlots[0]);
    }
    const hovered = useStudioStore.getState().hoveredMaterialSlot;
    if (hovered !== null && !usedMaterialSlots.includes(hovered)) {
      setHoveredMaterialSlot(null);
    }
  }, [usedMaterialSlots, activeSlot, setHoveredMaterialSlot]);

  const getSlotLabel = useCallback(
    (slot: MaterialSlotName) =>
      studioMaterialLabels?.[slot] ??
      blueprintDefaultLabels?.[slot] ??
      MATERIAL_SLOT_LABELS[slot],
    [studioMaterialLabels, blueprintDefaultLabels],
  );

  const getDefaultSlotLabel = useCallback(
    (slot: MaterialSlotName) =>
      blueprintDefaultLabels?.[slot] ?? MATERIAL_SLOT_LABELS[slot],
    [blueprintDefaultLabels],
  );

  const effectiveGroupsInfo = useMemo(() => {
    if (!blueprint || !elementOverrides || !hasAnySelection) {
      return resolveEffectiveGroups(null, null);
    }
    return resolveEffectiveGroups(blueprint, {
      elementOverrides,
      groups: userGroups ?? {},
      userAddedElements: userAddedElements ?? [],
    } as Parameters<typeof resolveEffectiveGroups>[1]);
  }, [blueprint, elementOverrides, userGroups, userAddedElements, hasAnySelection]);

  const selectedGroup = useMemo(() => {
    if (!selectedGroupId) return null;
    return effectiveGroupsInfo.groups[selectedGroupId] ?? null;
  }, [selectedGroupId, effectiveGroupsInfo]);

  const selectedGroupMemberIds = useMemo(() => {
    if (!selectedGroup) return [];
    return collectAllGroupMemberIds(selectedGroup.id, effectiveGroupsInfo.groups);
  }, [selectedGroup, effectiveGroupsInfo]);

  const isMultiGroup = selectedGroupIds.length > 1;
  const isMultiElement = !selectedGroupId && !isMultiGroup && selectedElementIds.length > 1;

  const batchElementIds = useMemo(() => {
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
      return selectedElementIds.filter((id) => !elementOverrides?.[id]?.deleted);
    }
    return [];
  }, [isMultiGroup, isMultiElement, selectedGroupIds, selectedElementIds, effectiveGroupsInfo, elementOverrides]);

  const selectedElement = useMemo<SelectedMaterialElement | null>(() => {
    if (selectedGroupId || isMultiGroup || isMultiElement || !selectedElementId || selectedElementOverride?.deleted) {
      return null;
    }
    const base =
      blueprintElements?.find((e) => e.id === selectedElementId) ??
      userAddedElements?.find((e) => e.id === selectedElementId);
    if (!base) return null;
    const baseSlot = getPrimaryMaterialSlot(base);
    const effectiveSlot = selectedElementOverride?.materialSlot ?? baseSlot;
    return {
      id: base.id,
      name: selectedElementOverride?.name ?? base.name,
      type: base.type,
      materialSlot: effectiveSlot ?? undefined,
      baseMaterialSlot: baseSlot ?? undefined,
      colorOverride: base.colorOverride,
      baseParams: base.params as Record<string, unknown>,
      baseCustomMaterial: base.customMaterial,
      paramsPatch: selectedElementOverride?.paramsPatch,
      customMaterial: selectedElementOverride?.customMaterial,
    };
  }, [
    selectedGroupId,
    isMultiGroup,
    isMultiElement,
    selectedElementId,
    selectedElementOverride,
    blueprintElements,
    userAddedElements,
  ]);

  const ancestorGroupsForElement = useMemo(() => {
    if (!selectedElement) return [];
    const chainIds = getElementGroupChainIds(
      selectedElement.id,
      effectiveGroupsInfo.elementImmediateGroup,
      effectiveGroupsInfo.groups,
    );
    return chainIds
      .map((gid) => effectiveGroupsInfo.groups[gid])
      .filter((g): g is NonNullable<typeof g> => Boolean(g));
  }, [selectedElement, effectiveGroupsInfo]);

  const ancestorGroupsAboveSelectedGroup = useMemo(() => {
    if (!selectedGroup) return [];
    const chain = getGroupAncestorChain(selectedGroup.id, effectiveGroupsInfo.groups);
    return chain.slice(0, -1);
  }, [selectedGroup, effectiveGroupsInfo]);

  const findBaseById = useCallback(
    (id: string) =>
      blueprintElements?.find((e) => e.id === id) ??
      userAddedElements?.find((e) => e.id === id),
    [blueprintElements, userAddedElements],
  );

  const selectionSlotInfo = useMemo<{
    slot: MaterialSlotName | null;
    mixed: boolean;
  }>(() => {
    const memberIds = selectedGroup
      ? selectedGroupMemberIds
      : isMultiGroup || isMultiElement
        ? batchElementIds
        : null;
    if (memberIds) {
      const slots = new Set<MaterialSlotName>();
      for (const mid of memberIds) {
        const el = findBaseById(mid);
        if (!el) continue;
        const s = elementOverrides?.[mid]?.materialSlot ?? getPrimaryMaterialSlot(el);
        if (s) slots.add(s);
      }
      const first = slots.values().next().value ?? null;
      return { slot: first, mixed: slots.size > 1 };
    }
    if (selectedElement) {
      return { slot: selectedElement.materialSlot ?? null, mixed: false };
    }
    return { slot: null, mixed: false };
  }, [
    selectedGroup,
    selectedGroupMemberIds,
    isMultiGroup,
    isMultiElement,
    batchElementIds,
    selectedElement,
    findBaseById,
    elementOverrides,
  ]);

  const groupBaseSlot: MaterialSlotName = selectionSlotInfo.slot ?? activeSlot;

  // On selection change (or empty-space click): sync activeSlot & scope via the same pure resolver used on mount.
  const selectionKey = selectedGroupId
    ? `g:${selectedGroupId}`
    : isMultiGroup
      ? `gs:${selectedGroupIds.join(',')}`
      : isMultiElement
        ? `es:${selectedElementIds.join(',')}`
        : selectedElementId
          ? `e:${selectedElementId}`
          : `scene:${clearSelectionSeq}`;
  const prevTargetKeyRef = useRef<string>(selectionKey);
  useEffect(() => {
    if (selectionKey === prevTargetKeyRef.current) return;
    prevTargetKeyRef.current = selectionKey;

    const st = useStudioStore.getState();
    const resolved = resolveMaterialSelectionTarget(
      {
        blueprint: st.blueprint,
        studioState: st.studioState,
        usedMaterialSlots: st.usedMaterialSlots,
        selectedElementId: st.selectedElementId,
        selectedElementIds: st.selectedElementIds,
        selectedGroupId: st.selectedGroupId,
        selectedGroupIds: st.selectedGroupIds,
      },
      activeSlot,
    );
    setScope(resolved.scope);
    setActiveShaderSubTab(null);
    if (resolved.activeSlot !== activeSlot) {
      setActiveSlot(resolved.activeSlot);
    }
  }, [selectionKey, activeSlot]);

  useEffect(() => {
    setEditingSlotLabel(false);
  }, [activeSlot]);

  const handleChangeTexture = useCallback(
    (nextTex: CustomMaterialOverride['texture']) => {
      const st = useStudioStore.getState();
      const sState = st.studioState;
      if (!sState) return;
      const write = (
        rawCur: CustomMaterialOverride | undefined,
        setter: (next: CustomMaterialOverride) => void,
      ) => {
        const migrated = migrateLegacyMaterialOverride(rawCur);
        const prevPbr = migrated.pbrLayer ?? {};
        const nextPbr: Partial<MaterialPbrLayer> = { ...prevPbr };
        if (nextTex) {
          nextPbr.enabled = true;
          nextPbr.texture = nextTex;
        } else {
          nextPbr.enabled = false;
          delete nextPbr.texture;
        }
        const next: CustomMaterialOverride = { ...(rawCur ?? {}), pbrLayer: nextPbr };
        delete next.texture;
        setter(next);
      };

      if (scope === 'scene') {
        return;
      } else if (scope === 'group' && selectedGroupId) {
        const eff = resolveEffectiveGroups(st.blueprint, sState);
        write(eff.groups[selectedGroupId]?.customMaterial, (next) =>
          st.setGroupMaterialOverride(selectedGroupId, next),
        );
      } else if (scope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds.length > 0) {
        if (nextTex) {
          st.patchElementsMaterialOverride(batchElementIds, {
            pbrLayer: { enabled: true, texture: nextTex },
          });
        } else {
          st.beginHistoryBatch();
          st.resetElementsMaterialLayerField(batchElementIds, 'pbrLayer', 'texture');
          st.patchElementsMaterialOverride(batchElementIds, {
            pbrLayer: { enabled: false },
          });
          st.endHistoryBatch();
        }
      } else if (scope === 'element' && selectedElementId) {
        write(sState.elementOverrides[selectedElementId]?.customMaterial, (next) =>
          st.setElementMaterialOverride(selectedElementId, next),
        );
      } else {
        write(sState.materialOverrides[activeSlot], (next) =>
          st.setMaterialOverride(activeSlot, next),
        );
      }
    },
    [scope, selectedGroupId, isMultiElement, isMultiGroup, batchElementIds, selectedElementId, activeSlot],
  );

  const projectShaderItems = useMemo(
    () => collectProjectShaderItems(blueprintElements, userAddedElements, elementOverrides),
    [blueprintElements, userAddedElements, elementOverrides],
  );

  const handleSelectShaderItem = useCallback(
    (elementId: string) => {
      setHoveredMaterialSlot(null);
      setSelectedElement(elementId);
      setScope('element');
    },
    [setHoveredMaterialSlot, setSelectedElement],
  );
  const handleClearHoverSlot = useCallback(() => setHoveredMaterialSlot(null), [setHoveredMaterialSlot]);
  const handleSelectSceneScope = useCallback(() => setScope('scene'), []);
  const handleSelectPaletteSlot = useCallback((nextSlot: MaterialSlotName) => {
    setActiveSlot(nextSlot);
    setScope('slot');
  }, []);
  const startRenameSlot = useCallback(
    (slot: MaterialSlotName) => {
      setActiveSlot(slot);
      setSlotLabelDraft(getSlotLabel(slot));
      setEditingSlotLabel(true);
    },
    [getSlotLabel],
  );
  const commitSlotRename = useCallback(() => {
    const trimmed = slotLabelDraft.trim();
    const defLabel = getDefaultSlotLabel(activeSlot);
    setMaterialLabel(activeSlot, !trimmed || trimmed === defLabel ? null : trimmed);
    setEditingSlotLabel(false);
  }, [slotLabelDraft, getDefaultSlotLabel, activeSlot, setMaterialLabel]);
  const cancelSlotRename = useCallback(() => setEditingSlotLabel(false), []);
  const resetSlotLabel = useCallback((slot: MaterialSlotName) => setMaterialLabel(slot, null), [setMaterialLabel]);

  if (!blueprintPalette || !materialOverrides) {
    return <div className="p-4 text-[13px] text-[#9aa3b2]">Загрузка материалов...</div>;
  }

  const effectiveScope: MaterialEditScope =
    scope === 'scene'
      ? 'scene'
      : scope === 'group' && selectedGroup
        ? 'group'
        : scope === 'element' && (selectedElement || ((isMultiElement || isMultiGroup) && batchElementIds.length > 0))
          ? 'element'
          : 'slot';

  const effectiveSlot: MaterialSlotName =
    effectiveScope === 'scene'
      ? (usedMaterialSlots[0] ?? activeSlot)
      : effectiveScope === 'group'
        ? groupBaseSlot
        : effectiveScope === 'element' && (isMultiElement || isMultiGroup)
          ? (selectionSlotInfo.slot ?? activeSlot)
          : effectiveScope === 'element' && selectedElement
            ? (selectedElement.materialSlot ?? activeSlot)
            : activeSlot;

  const selectionMemberIds = useMemo(() => {
    if (selectedGroup) return selectedGroupMemberIds;
    if (isMultiGroup || isMultiElement) return batchElementIds;
    return [];
  }, [selectedGroup, selectedGroupMemberIds, isMultiGroup, isMultiElement, batchElementIds]);

  const selectionShaderBreakdown = useMemo(
    () =>
      groupSelectionProceduralShaders(
        selectionMemberIds,
        blueprintElements,
        userAddedElements,
        elementOverrides,
      ),
    [selectionMemberIds, blueprintElements, userAddedElements, elementOverrides],
  );

  const isMultiOrGroupSelection = Boolean(selectedGroup || isMultiGroup || isMultiElement);
  const isPureProceduralBatch =
    isMultiOrGroupSelection &&
    selectionShaderBreakdown.proceduralGroups.length > 0 &&
    selectionShaderBreakdown.nonProceduralCount === 0;
  const isMixedProceduralBatch =
    isMultiOrGroupSelection &&
    selectionShaderBreakdown.proceduralGroups.length > 0 &&
    selectionShaderBreakdown.nonProceduralCount > 0;

  // Determine active sub-tab for multi/group selection containing procedural shaders:
  // - Pure procedural group/selection defaults to its first shader type (e.g. Water)
  // - Mixed group/selection (regular meshes + shaders) defaults to 'materials'
  const resolvedBatchSubTab: ProceduralShaderElementType | 'materials' | null = useMemo(() => {
    if (!isMultiOrGroupSelection || selectionShaderBreakdown.proceduralGroups.length === 0) {
      return null;
    }
    const availableTypes = selectionShaderBreakdown.proceduralGroups.map((g) => g.type);
    if (
      activeShaderSubTab &&
      activeShaderSubTab !== 'materials' &&
      availableTypes.includes(activeShaderSubTab)
    ) {
      return activeShaderSubTab;
    }
    if (activeShaderSubTab === 'materials' && selectionShaderBreakdown.nonProceduralCount > 0) {
      return 'materials';
    }
    if (selectionShaderBreakdown.nonProceduralCount === 0) {
      return availableTypes[0] ?? null;
    }
    return 'materials';
  }, [isMultiOrGroupSelection, selectionShaderBreakdown, activeShaderSubTab]);

  const activeProceduralBatchGroup = useMemo(() => {
    if (!resolvedBatchSubTab || resolvedBatchSubTab === 'materials') return null;
    return (
      selectionShaderBreakdown.proceduralGroups.find((g) => g.type === resolvedBatchSubTab) ?? null
    );
  }, [resolvedBatchSubTab, selectionShaderBreakdown]);

  const isGroupShaderScopeActive =
    Boolean(activeProceduralBatchGroup) &&
    (effectiveScope === 'group' || effectiveScope === 'element');

  const isSingleElementMode = !isMultiElement && !isMultiGroup && effectiveScope === 'element' && Boolean(selectedElement);
  const activeShaderElementId =
    isSingleElementMode && selectedElement && isProceduralShaderElementType(selectedElement.type)
      ? selectedElement.id
      : null;

  const sceneSlotCount =
    usedMaterialSlots.length > 0 ? usedMaterialSlots.length : MATERIAL_SLOT_NAMES.length;
  const activeSlotLabel = getSlotLabel(activeSlot);
  const activeSlotDefaultLabel = getDefaultSlotLabel(activeSlot);
  const activeSlotRenamed = Boolean(
    studioMaterialLabels?.[activeSlot] &&
      studioMaterialLabels[activeSlot] !== activeSlotDefaultLabel,
  );

  const projectPaletteSection = (
    <ProjectPaletteSection
      effectiveScope={effectiveScope}
      sceneSlotCount={sceneSlotCount}
      usedMaterialSlots={usedMaterialSlots}
      materialSlotCounts={materialSlotCounts}
      materialOverrides={materialOverrides}
      blueprintPalette={blueprintPalette}
      studioMaterialLabels={studioMaterialLabels}
      activeSlot={activeSlot}
      activeSlotLabel={activeSlotLabel}
      activeSlotDefaultLabel={activeSlotDefaultLabel}
      activeSlotRenamed={activeSlotRenamed}
      editingSlotLabel={editingSlotLabel}
      slotLabelDraft={slotLabelDraft}
      projectShaderItems={projectShaderItems}
      activeShaderElementId={activeShaderElementId}
      getSlotLabel={getSlotLabel}
      onSelectSceneScope={handleSelectSceneScope}
      onSelectSlot={handleSelectPaletteSlot}
      onHoverSlot={setHoveredMaterialSlot}
      onStartRenameSlot={startRenameSlot}
      onChangeSlotLabelDraft={setSlotLabelDraft}
      onCommitSlotRename={commitSlotRename}
      onCancelSlotRename={cancelSlotRename}
      onResetSlotLabel={resetSlotLabel}
      onSelectShaderItem={handleSelectShaderItem}
      onClearHoverSlot={handleClearHoverSlot}
    />
  );

  const renderShaderTypeIcon = (type: ProceduralShaderElementType) => {
    if (type === 'water_surface') {
      return <Waves className="w-3.5 h-3.5 text-[#52e1ff] shrink-0" strokeWidth={1.6} />;
    }
    if (type === 'light_glow') {
      return <Sun className="w-3.5 h-3.5 text-[#ffbe55] shrink-0" strokeWidth={1.6} />;
    }
    if (type === 'particle_vfx') {
      return <Sparkles className="w-3.5 h-3.5 text-[#ffd966] shrink-0" strokeWidth={1.6} />;
    }
    return <Sparkles className="w-3.5 h-3.5 text-[#58c4ff] shrink-0" strokeWidth={1.6} />;
  };

  const batchSelectionTitle = selectedGroup
    ? selectedGroup.name
    : isMultiGroup
      ? `${selectedGroupIds.length} групп`
      : `${selectionShaderBreakdown.totalCount} объектов`;

  // Sub-tabs bar shown when a group/multi-selection has multiple shader types OR mixes shaders with regular meshes
  const showShaderSubTabs =
    isMultiOrGroupSelection &&
    selectionShaderBreakdown.proceduralGroups.length > 0 &&
    (selectionShaderBreakdown.proceduralGroups.length > 1 || isMixedProceduralBatch);

  const shaderSubTabsBar = showShaderSubTabs ? (
    <section className="px-3 py-2.5 bg-[#181b21]/80 space-y-2">
      <div className="flex items-center justify-between gap-2 text-[13px]">
        <span className="text-[#9aa3b2] truncate">
          В выборе: <span className="text-[#f3f5f8] font-medium">{batchSelectionTitle}</span>
        </span>
        <span className="text-[13px] tabular-nums text-[#9aa3b2] shrink-0">
          {selectionShaderBreakdown.proceduralGroups.length}{' '}
          {selectionShaderBreakdown.proceduralGroups.length === 1 ? 'тип VFX' : 'типа VFX'}
        </span>
      </div>
      <div className="flex flex-wrap gap-1">
        {isMixedProceduralBatch && (
          <button
            type="button"
            onClick={() => {
              setActiveShaderSubTab('materials');
              if (selectionSlotInfo.slot) setActiveSlot(selectionSlotInfo.slot);
              setScope(selectedGroup ? 'group' : 'slot');
            }}
            className={`h-7 px-2 rounded-md flex items-center gap-1.5 text-[13px] font-medium transition-colors cursor-pointer ${
              resolvedBatchSubTab === 'materials' && !isGroupShaderScopeActive
                ? 'bg-[#272c36] text-[#f3f5f8] ring-1 ring-inset ring-[#4d88ff]/45'
                : 'bg-[#111317] text-[#9aa3b2] hover:text-[#f3f5f8] border border-white/[0.08]'
            }`}
          >
            <Layers className="w-3.5 h-3.5 text-[#4d88ff] shrink-0" strokeWidth={1.6} />
            <span>Материалы ({selectionShaderBreakdown.nonProceduralCount})</span>
          </button>
        )}
        {selectionShaderBreakdown.proceduralGroups.map((grp) => {
          const active = isGroupShaderScopeActive && resolvedBatchSubTab === grp.type;
          return (
            <button
              key={grp.type}
              type="button"
              onClick={() => {
                setActiveShaderSubTab(grp.type);
                setScope(selectedGroup ? 'group' : 'element');
              }}
              className={`h-7 px-2 rounded-md flex items-center gap-1.5 text-[13px] font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-[#272c36] text-[#f3f5f8] ring-1 ring-inset ring-[#4d88ff]/45'
                  : 'bg-[#111317] text-[#9aa3b2] hover:text-[#f3f5f8] border border-white/[0.08]'
              }`}
              title={`Редактировать общие настройки всех «${grp.label}» в выбранной группе (${grp.elements.length} шт.)`}
            >
              {renderShaderTypeIcon(grp.type)}
              <span>
                {grp.label} ({grp.elements.length})
              </span>
            </button>
          );
        })}
      </div>
    </section>
  ) : null;

  // Dedicated procedural shader inspectors (single element OR grouped/multi-selected shaders of the same type)
  if (isSingleElementMode && selectedElement && isProceduralShaderElementType(selectedElement.type)) {
    const editorProps = {
      selectedElement,
      applyElementOverride,
      patchElementsParams,
      beginHistoryBatch,
      endHistoryBatch,
      headerSlot: projectPaletteSection,
    };
    if (selectedElement.type === 'energy_vfx') return <EnergyVfxEditor {...editorProps} />;
    if (selectedElement.type === 'water_surface') return <WaterSurfaceEditor {...editorProps} />;
    if (selectedElement.type === 'light_glow') return <LightGlowEditor {...editorProps} />;
    if (selectedElement.type === 'particle_vfx') return <ParticleVfxEditor {...editorProps} />;
  }

  if (isGroupShaderScopeActive && activeProceduralBatchGroup) {
    const representative = activeProceduralBatchGroup.elements[0];
    const editorProps = {
      selectedElement: representative,
      targetElements: activeProceduralBatchGroup.elements,
      groupTitle:
        activeProceduralBatchGroup.elements.length > 1
          ? `${batchSelectionTitle}: ${activeProceduralBatchGroup.label}`
          : representative.name,
      applyElementOverride,
      patchElementsParams,
      beginHistoryBatch,
      endHistoryBatch,
      headerSlot: projectPaletteSection,
      shaderTabsSlot: shaderSubTabsBar,
    };
    if (activeProceduralBatchGroup.type === 'energy_vfx') return <EnergyVfxEditor {...editorProps} />;
    if (activeProceduralBatchGroup.type === 'water_surface') return <WaterSurfaceEditor {...editorProps} />;
    if (activeProceduralBatchGroup.type === 'light_glow') return <LightGlowEditor {...editorProps} />;
    if (activeProceduralBatchGroup.type === 'particle_vfx') return <ParticleVfxEditor {...editorProps} />;
  }

  const resolvedCtx = resolveActiveMaterialContext({
    effectiveScope,
    effectiveSlot,
    activeSlot,
    usedMaterialSlots,
    blueprintPalette,
    blueprintDefaultMaterials,
    materialOverrides,
    elementOverrides,
    selectedGroup,
    selectedElement,
    ancestorGroupsForElement,
    ancestorGroupsAboveSelectedGroup,
    isMultiElement,
    isMultiGroup,
    batchElementIds,
  });

  const {
    userSlotOverride,
    rawCurrentOverride,
    normCurrent,
    slotSpec,
    inheritedColorFallback,
    colorLayer,
    stylizedLayer,
    baseColorLayer,
    baseStylizedLayer,
    displayPbrLayer,
    displayBasePbrLayer,
    sceneTexturedCount,
    currentOverrideColorLayer,
    currentOverridePbrLayer,
    currentOverrideStylizedLayer,
    isTextureInherited,
  } = resolvedCtx;

  const writeTargetOverride = (next: CustomMaterialOverride | null) => {
    if (effectiveScope === 'scene') {
      if (next === null) resetAllMaterialsOverride();
      else patchAllMaterialsOverride(next);
    } else if (effectiveScope === 'group' && selectedGroup) {
      setGroupMaterialOverride(selectedGroup.id, next);
    } else if (effectiveScope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds.length > 0) {
      setElementsMaterialOverride(batchElementIds, next);
    } else if (effectiveScope === 'element' && selectedElement) {
      setElementMaterialOverride(selectedElement.id, next);
    } else {
      setMaterialOverride(activeSlot, next);
    }
  };

  const commitLayerPatch = <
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
    if (effectiveScope === 'scene') {
      const cleanPatch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) cleanPatch[k] = v;
      }
      if (Object.keys(cleanPatch).length > 0) {
        patchAllMaterialsOverride({ [layerKey]: cleanPatch } as CustomMaterialOverride);
      }
      return;
    }
    if (effectiveScope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds.length > 0) {
      const cleanPatch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) cleanPatch[k] = v;
      }
      if (Object.keys(cleanPatch).length > 0) {
        patchElementsMaterialOverride(batchElementIds, {
          [layerKey]: cleanPatch,
        } as CustomMaterialOverride);
      }
      return;
    }
    const existingLayer = (normCurrent[layerKey] ?? {}) as Record<string, unknown>;
    const nextLayer: Record<string, unknown> = { ...existingLayer, ...patch };
    for (const [k, v] of Object.entries(nextLayer)) {
      if (v === undefined) delete nextLayer[k];
    }
    writeTargetOverride({
      ...rawCurrentOverride,
      [layerKey]: Object.keys(nextLayer).length > 0 ? nextLayer : undefined,
    });
  };

  const resetLayerField = <L extends 'colorLayer' | 'pbrLayer' | 'stylizedLayer'>(
    layerKey: L,
    field: string,
  ) => {
    if (effectiveScope === 'scene') {
      resetAllMaterialsLayerField(layerKey, field);
      return;
    }
    if (effectiveScope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds.length > 0) {
      resetElementsMaterialLayerField(batchElementIds, layerKey, field);
      return;
    }
    const existingLayer = (normCurrent[layerKey] ?? {}) as Record<string, unknown>;
    if (!(field in existingLayer)) return;
    const nextLayer = { ...existingLayer };
    delete nextLayer[field];
    const next: CustomMaterialOverride = {
      ...rawCurrentOverride,
      [layerKey]: Object.keys(nextLayer).length > 0 ? nextLayer : undefined,
    };
    if (layerKey === 'colorLayer' && (field === 'color' || field === 'roughness' || field === 'metalness')) {
      delete next[field];
    } else if (layerKey === 'stylizedLayer') {
      if (field === 'handPaintStrength') delete next.handPaintBlend;
      else if (field in next) delete next[field as keyof CustomMaterialOverride];
    } else if (layerKey === 'pbrLayer' && field === 'texture') {
      delete next.texture;
    }
    writeTargetOverride(next);
  };

  const setStylizedField = <K extends keyof MaterialStylizedLayer>(
    key: K,
    nextVal: MaterialStylizedLayer[K],
    defaultVal: MaterialStylizedLayer[K],
    epsilon: number = 0.005,
  ) => {
    if (
      (typeof nextVal === 'string' || typeof nextVal === 'number') &&
      (typeof defaultVal === 'string' || typeof defaultVal === 'number') &&
      computeProceduralOverrideAction(nextVal, defaultVal, epsilon) === 'reset'
    ) {
      resetLayerField('stylizedLayer', key);
    } else {
      commitLayerPatch('stylizedLayer', { [key]: nextVal } as Partial<MaterialStylizedLayer>);
    }
  };

  const toggleLayerEnabled = (
    layerKey: 'colorLayer' | 'pbrLayer' | 'stylizedLayer',
    enabled: boolean,
  ) => {
    if (layerKey === 'colorLayer') {
      commitLayerPatch('colorLayer', { enabled });
    } else if (layerKey === 'pbrLayer') {
      const isMultiBatch =
        effectiveScope === 'scene' ||
        (effectiveScope === 'element' && (isMultiElement || isMultiGroup) && batchElementIds.length > 0);
      commitLayerPatch('pbrLayer', {
        enabled,
        ...(!isMultiBatch && currentOverridePbrLayer.texture
          ? { texture: currentOverridePbrLayer.texture }
          : {}),
      });
    } else {
      commitLayerPatch('stylizedLayer', { enabled });
    }
  };

  const hasCustomOverride =
    effectiveScope === 'scene'
      ? Object.values(materialOverrides).some((ov) => Boolean(ov && Object.keys(ov).length > 0)) ||
        Object.values(elementOverrides ?? {}).some((ov) =>
          Boolean(ov?.customMaterial && Object.keys(ov.customMaterial).length > 0),
        ) ||
        Object.values(userGroups ?? {}).some((g) =>
          Boolean(g?.customMaterial && Object.keys(g.customMaterial).length > 0),
        )
      : effectiveScope === 'slot'
        ? Boolean(userSlotOverride && Object.keys(userSlotOverride).length > 0)
        : effectiveScope === 'element' && (isMultiElement || isMultiGroup)
          ? batchElementIds.some((id) =>
              Boolean(
                elementOverrides?.[id]?.customMaterial &&
                  Object.keys(elementOverrides[id]!.customMaterial!).length > 0,
              ),
            )
          : Object.keys(rawCurrentOverride).length > 0;

  const ctxSlot: MaterialSlotName = selectionSlotInfo.slot ?? activeSlot;
  const ctxSlotLabel = getSlotLabel(ctxSlot);
  const ctxSlotCount = materialSlotCounts[ctxSlot] ?? 0;
  const ctxSlotSwatch =
    materialOverrides[ctxSlot]?.colorLayer?.color ??
    materialOverrides[ctxSlot]?.color ??
    blueprintPalette[ctxSlot] ??
    DEFAULT_PALETTE[ctxSlot];
  const ctxTargetTitle = selectedGroup
    ? selectedGroup.name
    : isMultiGroup
      ? `${selectedGroupIds.length} групп (${batchElementIds.length} эл.)`
      : isMultiElement
        ? `${batchElementIds.length} элементов`
        : selectedElement
          ? selectedElement.name
          : '';
  const isProceduralSingleElement = Boolean(
    !selectedGroup &&
      !isMultiGroup &&
      !isMultiElement &&
      selectedElement &&
      isProceduralShaderElementType(selectedElement.type),
  );
  const showSelectionBanner = Boolean(
    !isPureProceduralBatch &&
      (selectedGroup ||
        selectedElement ||
        ((isMultiElement || isMultiGroup) && batchElementIds.length > 0)),
  );
  const handleReassignSelectionSlot = (nextSlot: MaterialSlotName) => {
    if (selectedGroup) {
      setGroupMaterialSlot(selectedGroup.id, nextSlot);
    } else if (isMultiGroup) {
      const st = useStudioStore.getState();
      st.beginHistoryBatch();
      for (const gid of selectedGroupIds) st.setGroupMaterialSlot(gid, nextSlot);
      st.endHistoryBatch();
    } else if (isMultiElement) {
      const st = useStudioStore.getState();
      st.beginHistoryBatch();
      for (const id of batchElementIds) st.setElementMaterialSlot(id, nextSlot);
      st.endHistoryBatch();
    } else if (selectedElement) {
      setElementMaterialSlot(selectedElement.id, nextSlot);
    }
    setActiveSlot(nextSlot);
  };

  const isSharedSlotScopeActive = effectiveScope === 'slot' && activeSlot === ctxSlot;
  const allowSurfaceDetail = effectiveScope === 'scene' || effectiveSlot !== 'crystal';
  const showFoliageToneRange =
    effectiveScope === 'scene' ||
    effectiveSlot === 'foliage' ||
    effectiveSlot === 'grass' ||
    selectedElement?.type === 'stylized_tree' ||
    selectedElement?.type === 'stylized_bush' ||
    selectedElement?.type === 'flower_bed' ||
    selectedElement?.type === 'foliage_scatter' ||
    selectedElement?.type === 'ivy_scatter';

  return (
    <div className="divide-y divide-white/[0.08]">
      {projectPaletteSection}
      {shaderSubTabsBar}

      {isPureProceduralBatch && !showShaderSubTabs && (
        <section className="p-3 space-y-2 bg-[#181b21]/80">
          <div className="text-[13px] text-[#9aa3b2] truncate">
            Выбрано: <span className="text-[#f3f5f8] font-medium">{batchSelectionTitle}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              const first = selectionShaderBreakdown.proceduralGroups[0];
              if (first) setActiveShaderSubTab(first.type);
              setScope(selectedGroup ? 'group' : 'element');
            }}
            className="w-full h-7 px-2.5 rounded-md text-[13px] font-medium bg-[#272c36] hover:bg-[#2f3340] text-[#f3f5f8] ring-1 ring-inset ring-[#4d88ff]/35 transition-colors cursor-pointer"
          >
            Открыть общие настройки ({selectionShaderBreakdown.proceduralGroups[0]?.label}:{' '}
            {selectionShaderBreakdown.proceduralGroups[0]?.elements.length} шт.)
          </button>
        </section>
      )}

      {effectiveScope === 'scene' && (
        <section className="px-4 py-3 space-y-1 bg-[#1f232b]/60">
          <div className="flex items-center gap-2 text-[14px] font-medium text-[#f3f5f8]">
            <Layers className="w-4 h-4 text-[#4d88ff] shrink-0" strokeWidth={1.7} />
            <span>Вся сцена ({sceneSlotCount} материалов)</span>
          </div>
          <p className="text-[13px] text-[#9aa3b2] leading-snug">
            Изменения ниже применяются сразу ко всем элементам здания
          </p>
        </section>
      )}

      {showSelectionBanner && (
        <SelectionContextBanner
          effectiveScope={effectiveScope}
          isSharedSlotScopeActive={isSharedSlotScopeActive}
          isProceduralSingleElement={isProceduralSingleElement}
          selectedGroup={selectedGroup}
          selectedElement={selectedElement}
          isMultiGroup={isMultiGroup}
          ctxTargetTitle={ctxTargetTitle}
          selectionSlot={selectionSlotInfo.slot}
          selectionSlotMixed={selectionSlotInfo.mixed}
          ctxSlotLabel={ctxSlotLabel}
          ctxSlotCount={ctxSlotCount}
          ctxSlotSwatch={ctxSlotSwatch}
          getSlotLabel={getSlotLabel}
          onOpenProceduralElement={() => setScope('element')}
          onReassignSelectionSlot={handleReassignSelectionSlot}
          onSelectSharedSlotScope={() => {
            if (selectionSlotInfo.slot) setActiveSlot(selectionSlotInfo.slot);
            setScope('slot');
          }}
          onSelectUniqueScope={() => setScope(selectedGroup ? 'group' : 'element')}
        />
      )}

      {/* 3-Step Flat Material Editor: Цвет и тон -> Текстура поверхности -> Художественные эффекты */}
      <ColorLayerCard
        title="Цвет и тон"
        texturedRoughnessNotice="Шероховатость настраивается в разделе «Текстура поверхности»."
        colorLayer={colorLayer}
        baseColorLayer={baseColorLayer}
        currentOverrideColorLayer={currentOverrideColorLayer}
        inheritedColorFallback={inheritedColorFallback}
        slotDefaultRoughness={slotSpec.roughness}
        slotDefaultMetalness={slotSpec.metalness}
        hasActivePbrTexture={displayPbrLayer.enabled && Boolean(displayPbrLayer.texture?.url)}
        onToggleEnabled={(enabled) => toggleLayerEnabled('colorLayer', enabled)}
        onPatchColorLayer={(patch) => commitLayerPatch('colorLayer', patch)}
        onResetColorField={(field) => resetLayerField('colorLayer', field)}
        onBeginHistoryBatch={beginHistoryBatch}
        onEndHistoryBatch={endHistoryBatch}
      />

      <PbrLayerCard
        title="Текстура поверхности"
        effectiveScope={effectiveScope}
        effectiveSlot={effectiveSlot}
        effectiveSlotLabel={getSlotLabel(effectiveSlot)}
        activeSlot={activeSlot}
        displayPbrLayer={displayPbrLayer}
        displayBasePbrLayer={displayBasePbrLayer}
        colorLayerEnabled={colorLayer.enabled}
        isTextureInherited={isTextureInherited}
        sceneTexturedCount={sceneTexturedCount}
        selectedGroupId={selectedGroup?.id ?? null}
        selectedGroupMemberIds={selectedGroupMemberIds}
        selectedElementId={selectedElement?.id ?? null}
        isMultiElement={isMultiElement}
        isMultiGroup={isMultiGroup}
        batchElementIds={batchElementIds}
        onToggleEnabled={(enabled) => toggleLayerEnabled('pbrLayer', enabled)}
        onChangeTexture={handleChangeTexture}
        onPatchTextureParams={
          effectiveScope === 'scene'
            ? patchAllMaterialsTextureParams
            : effectiveScope === 'element' &&
                (isMultiElement || isMultiGroup) &&
                batchElementIds.length > 0
              ? (texPatch) => patchElementsTextureParams(batchElementIds, texPatch)
              : undefined
        }
        onChangeBlendMode={(blendMode: MaterialPbrBlendMode) =>
          commitLayerPatch('pbrLayer', { blendMode })
        }
        onResetBlendMode={() => resetLayerField('pbrLayer', 'blendMode')}
        onChangeTintStrength={(tintStrength: number) =>
          commitLayerPatch('pbrLayer', { tintStrength })
        }
        onResetTintStrength={() => resetLayerField('pbrLayer', 'tintStrength')}
        onUploadFile={uploadTexture}
        onBeginBatch={beginHistoryBatch}
        onEndBatch={endHistoryBatch}
      />

      <StylizedLayerCard
        title="Художественные эффекты"
        handPaintLabel="Ручная роспись"
        stylizedLayer={stylizedLayer}
        baseStylizedLayer={baseStylizedLayer}
        currentOverrideStylizedLayer={currentOverrideStylizedLayer}
        colorLayer={colorLayer}
        baseColorLayer={baseColorLayer}
        inheritedColorFallback={inheritedColorFallback}
        allowSurfaceDetail={allowSurfaceDetail}
        showFoliageToneRange={showFoliageToneRange}
        onToggleEnabled={(enabled) => toggleLayerEnabled('stylizedLayer', enabled)}
        onSetStylizedField={setStylizedField}
        onPatchStylizedLayer={(patch) => commitLayerPatch('stylizedLayer', patch)}
        onResetStylizedField={(field) => resetLayerField('stylizedLayer', field)}
        onBeginHistoryBatch={beginHistoryBatch}
        onEndHistoryBatch={endHistoryBatch}
      />

      <section className="p-4">
        <button
          type="button"
          disabled={!hasCustomOverride}
          onClick={() => writeTargetOverride(null)}
          className="w-full flex items-center justify-center gap-1.5 h-9 rounded-lg text-[14px] font-medium bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#f3f5f8] transition-colors duration-150 disabled:opacity-35 cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" strokeWidth={1.6} />
          <span>{effectiveScope === 'scene' ? 'Сбросить все материалы' : 'Сбросить материал'}</span>
        </button>
      </section>
    </div>
  );
});
