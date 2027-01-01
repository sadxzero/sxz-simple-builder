import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_PALETTE,
  MATERIAL_SLOT_LABELS,
  type ArchDetailVariant,
  type BlueprintElement,
  type ElementOverride,
  type MaterialSlotName,
} from '../types/blueprint';
import {
  collectAllGroupMemberIds,
  findLowestCommonAncestorGroup,
  getElementGroupChainIds,
  isCategoryGroupId,
  resolveEffectiveGroups,
} from '../engine/groupTransform';
import { getPrimaryMaterialSlot, useStudioStore } from '../store/studioStore';
import {
  CATEGORY_META,
  addVec3,
  createDefaultFoliageScatterElement,
  mulVec3,
  type ArchDetailSliderSpec,
  type GroupTreeNode,
  type OutlinerElementItem,
} from './elements/elementSpecs';
import { BuildingDeformPanel } from './elements/BuildingDeformPanel';
import { OutlinerTree } from './elements/OutlinerTree';
import { GroupInspector } from './elements/GroupInspector';
import { ElementDeformSection } from './elements/ElementTransformPanel';
import { SelectedElementPanel } from './elements/SelectedElementPanel';

function getArchDetailSliders(variant: ArchDetailVariant): ArchDetailSliderSpec[] {
  return [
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

  const handleSelectGroup = useCallback(
    (groupId: string, modifiers: { shiftKey: boolean; ctrlKey: boolean }) => {
      if (modifiers.shiftKey) {
        selectGroupRange(groupId, orderedGroupIdsRef.current);
      } else if (modifiers.ctrlKey) {
        toggleSelectGroup(groupId);
      } else {
        setSelectedGroup(groupId);
      }
    },
    [selectGroupRange, toggleSelectGroup, setSelectedGroup],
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
      const maxDetail = ov?.maxDetail === null ? undefined : (ov?.maxDetail ?? el.maxDetail);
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
    () =>
      new Set(
        selectedGroupIds.length > 0 ? selectedGroupIds : selectedGroupId ? [selectedGroupId] : [],
      ),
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

  const handleToggleGroupCollapse = useCallback((key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleStartRenameGroup = useCallback((groupId: string, currentName: string) => {
    setRenamingGroupId(groupId);
    setRenameGroupDraft(currentName);
  }, []);

  const handleCommitInlineGroupRename = useCallback(() => {
    if (renamingGroupId && renameGroupDraft.trim()) {
      renameGroup(renamingGroupId, renameGroupDraft.trim());
    }
    setRenamingGroupId(null);
  }, [renamingGroupId, renameGroupDraft, renameGroup]);

  const handleCancelInlineGroupRename = useCallback(() => {
    setRenamingGroupId(null);
  }, []);

  const handleToggleShowHiddenOnly = useCallback(() => {
    setShowHiddenOnly((v) => !v);
  }, []);

  const handleQuickAddFoliageScatter = useCallback(() => {
    const existing = allLiveElements.find((e) => e.type === 'foliage_scatter');
    if (existing) {
      setSelectedElement(existing.id);
      setTransformMode('select');
      return;
    }
    addUserElement(createDefaultFoliageScatterElement());
    setTransformMode('select');
  }, [allLiveElements, setSelectedElement, setTransformMode, addUserElement]);

  const handleOpenPolygonBuilder = useCallback(() => {
    setPolygonBuilderOpen(true);
  }, [setPolygonBuilderOpen]);

  if (!blueprintElements || !elementOverrides) {
    return <div className="p-4 text-[13px] text-[#9aa3b2]">Загрузка элементов...</div>;
  }

  const elementDeformNode =
    selectedElement &&
    selectedElement.type !== 'glb_mesh' &&
    selectedElement.type !== 'foliage_scatter' &&
    selectedElement.type !== 'ivy_scatter' &&
    selectedElement.type !== 'energy_vfx' &&
    selectedElement.type !== 'water_surface' &&
    selectedElement.type !== 'light_glow' &&
    selectedElement.type !== 'particle_vfx' ? (
      <ElementDeformSection
        selectedElement={selectedElement}
        title="Форма элемента (изгиб)"
      />
    ) : null;

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Whole-building silhouette deformation: placed directly below inspector tab bar */}
      <BuildingDeformPanel />

      <OutlinerTree
        hasBlueprint={Boolean(blueprint)}
        totalCount={allLiveElements.length}
        hiddenCount={hiddenCount}
        query={query}
        onQueryChange={setQuery}
        showHiddenOnly={showHiddenOnly}
        onToggleShowHiddenOnly={handleToggleShowHiddenOnly}
        onQuickAddFoliageScatter={handleQuickAddFoliageScatter}
        onOpenPolygonBuilder={handleOpenPolygonBuilder}
        rootGroupNodes={rootGroupNodes}
        orphanElements={orphanElements}
        collapsedGroups={collapsedGroups}
        onToggleGroupCollapse={handleToggleGroupCollapse}
        renamingGroupId={renamingGroupId}
        renameGroupDraft={renameGroupDraft}
        onStartRenameGroup={handleStartRenameGroup}
        onRenameGroupDraftChange={setRenameGroupDraft}
        onCommitInlineGroupRename={handleCommitInlineGroupRename}
        onCancelInlineGroupRename={handleCancelInlineGroupRename}
        selectedGroupIdSet={selectedGroupIdSet}
        selectedGroupIds={selectedGroupIds}
        selectedGroup={selectedGroup}
        selectedElementIds={selectedElementIds}
        selectedIdSet={selectedIdSet}
        hoveredElementId={hoveredElementId}
        detailLevel={detailLevel}
        multiSelectLcaGroup={multiSelectLcaGroup}
        onSelectGroup={handleSelectGroup}
        onToggleGroupVisibility={toggleGroupVisibility}
        onDuplicateGroup={duplicateGroup}
        onUngroup={ungroup}
        onDeleteGroup={deleteGroup}
        onSelectRow={handleSelectRow}
        onHover={handleHover}
        onToggleElementVisibility={toggleElementVisibility}
        onDuplicateElement={duplicateElement}
        onDeleteElement={deleteElement}
        onCreateGroupFromSelection={createGroupFromSelection}
        onToggleSelectionVisibility={toggleSelectionVisibility}
        onDuplicateSelection={duplicateSelection}
        onDeleteSelection={deleteSelection}
      />

      {/* Selected Group OR Selected Element Properties */}
      {selectedGroup ? (
        <GroupInspector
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
          deformSection={elementDeformNode}
          getArchDetailSliders={getArchDetailSliders}
        />
      )}
    </div>
  );
});
