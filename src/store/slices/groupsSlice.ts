import {
  BlueprintElementSchema,
  type BlueprintElement,
  type ElementGroup,
  type ElementOverride,
  type Vec3,
} from '../../types/blueprint';
import {
  collectAllGroupMemberIds,
  collectChildGroupMap,
  collectDescendantGroupIds,
  composeAncestorChainIntoGroupTransform,
  composeGroupChainElementTransform,
  computeGroupCentroid,
  decomposeWorldTransformIntoGroupChain,
  findLowestCommonAncestorGroup,
  getCategoryDescriptorForElement,
  getElementGroupChainIds,
  getGroupAncestorChain,
  getGroupAncestorChainIds,
  isCategoryGroupId,
  isGroupIdentityTransform,
  mergeCustomMaterialOverrides,
  mergeGroupChainMaterials,
  resolveEffectiveGroups,
} from '../../engine/groupTransform';
import { mergeBlueprintWithStudioState } from '../../engine/stateMerge';
import type { StoreSliceContext, StudioStoreState } from '../types';
import {
  cleanElementGroup,
  cleanMaterialOverride,
  cleanOverrideObject,
  cloneState,
  generateUniqueElementId,
  pruneIdsFromGroups,
  round4,
} from '../storeHelpers';

export type GroupsSliceActions = Pick<
  StudioStoreState,
  | 'createGroupFromSelection'
  | 'renameGroup'
  | 'ungroup'
  | 'applyGroupOverride'
  | 'setGroupEffectiveTransform'
  | 'resetGroupTransform'
  | 'resetGroupTransformAxis'
  | 'toggleGroupVisibility'
  | 'setGroupMaterialOverride'
  | 'resetGroupMaterialProperty'
  | 'deleteGroup'
  | 'duplicateGroup'
  | 'deleteSelection'
  | 'toggleSelectionVisibility'
  | 'duplicateSelection'
>;

export function createGroupsSlice(ctx: StoreSliceContext): GroupsSliceActions {
  const { set, get, commitStudioState, findBaseElement } = ctx;

  return {
    createGroupFromSelection: (customName) => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return null;

      const merged = mergeBlueprintWithStudioState(bp, st);
      const effective = resolveEffectiveGroups(bp, st);
      const liveById = new Map(
        merged.elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]),
      );

      const rawSelGroupIds =
        get().selectedGroupIds.length > 0
          ? get().selectedGroupIds
          : get().selectedGroupId
            ? [get().selectedGroupId!]
            : [];

      // Single active group selected: do not wrap/overwrite on accidental Ctrl+G
      if (rawSelGroupIds.length === 1) return null;

      // Branch A: Merge 2+ selected groups (custom groups, subgroups, and/or auto-categories)
      // into a higher-level super-group while keeping every child group intact with zero drift!
      if (rawSelGroupIds.length >= 2) {
        const validSelSet = new Set(
          rawSelGroupIds.filter((gid) => Boolean(effective.groups[gid])),
        );
        if (validSelSet.size < 2) return null;

        // Keep only top-most selected roots (ignore groups whose ancestor is also selected)
        const topRootGroupIds = Array.from(validSelSet).filter((gid) => {
          const chain = getGroupAncestorChainIds(gid, effective.groups);
          return !chain.slice(0, -1).some((ancId) => validSelSet.has(ancId));
        });
        if (topRootGroupIds.length < 2) {
          if (topRootGroupIds.length === 1) {
            get().setSelectedGroup(topRootGroupIds[0]);
          }
          return null;
        }

        const parentChains = topRootGroupIds.map((gid) =>
          getGroupAncestorChainIds(gid, effective.groups).slice(0, -1),
        );
        const lcaParentId = findLowestCommonAncestorGroup(parentChains);

        const existingGroups = st.groups ?? {};
        let idx = 1;
        while (existingGroups[`group-${idx}`] || effective.groups[`group-${idx}`]) idx++;
        const groupId = `group-${idx}`;

        const allUsedNames = new Set(Object.values(effective.groups).map((g) => g.name));
        const customGroupCount = Object.values(existingGroups).filter(
          (g) => g.source !== 'category' && !isCategoryGroupId(g.id),
        ).length;
        let nameIdx = customGroupCount + 1;
        let groupName = customName?.trim() || `Группа ${nameIdx}`;
        if (!customName?.trim()) {
          while (allUsedNames.has(groupName)) {
            nameIdx++;
            groupName = `Группа ${nameIdx}`;
          }
        }

        // Compute centroid of all member elements across selected roots in LCA parent space
        // and prepare compensated child group entries so world matrices stay identical!
        const allMemberIds: string[] = [];
        const memberSeen = new Set<string>();
        const positionsInLcaSpace: Vec3[] = [];
        const reparentedChildren = new Map<string, ElementGroup>();

        for (let i = 0; i < topRootGroupIds.length; i++) {
          const cgId = topRootGroupIds[i];
          const effChild = effective.groups[cgId]!;
          const parentIds = parentChains[i];
          const lcaIdx = lcaParentId ? parentIds.indexOf(lcaParentId) : -1;
          const intermediateIds = lcaIdx >= 0 ? parentIds.slice(lcaIdx + 1) : parentIds;
          const intermediateGroups = intermediateIds
            .map((aid) => effective.groups[aid])
            .filter((g): g is ElementGroup => Boolean(g));

          const cgMembers = collectAllGroupMemberIds(cgId, effective.groups);
          for (const mid of cgMembers) {
            const el = liveById.get(mid);
            if (!el) continue;
            if (!memberSeen.has(mid)) {
              memberSeen.add(mid);
              allMemberIds.push(mid);
            }
            const fullChainIds = getElementGroupChainIds(
              mid,
              effective.elementImmediateGroup,
              effective.groups,
            );
            const elLcaIdx = lcaParentId ? fullChainIds.indexOf(lcaParentId) : -1;
            const relIds = elLcaIdx >= 0 ? fullChainIds.slice(elLcaIdx + 1) : fullChainIds;
            const relGroups = relIds
              .map((id) => effective.groups[id])
              .filter((g): g is ElementGroup => Boolean(g));
            const posInLca =
              relGroups.length > 0
                ? composeGroupChainElementTransform(
                    {
                      position: el.effectivePosition,
                      rotation: el.effectiveRotation,
                      scale: el.effectiveScale,
                    },
                    relGroups,
                  ).position
                : el.effectivePosition;
            positionsInLcaSpace.push(posInLca);
          }

          const baseChild = st.groups?.[cgId] ?? effChild;
          const compensatedTRS =
            intermediateGroups.length > 0
              ? composeAncestorChainIntoGroupTransform(effChild, intermediateGroups)
              : {
                  ...(baseChild.positionDelta
                    ? { positionDelta: [...baseChild.positionDelta] as Vec3 }
                    : {}),
                  ...(baseChild.rotationDelta
                    ? { rotationDelta: [...baseChild.rotationDelta] as Vec3 }
                    : {}),
                  ...(baseChild.scaleMult
                    ? { scaleMult: [...baseChild.scaleMult] as Vec3 }
                    : {}),
                };
          const mergedChildMat =
            intermediateGroups.length > 0
              ? mergeGroupChainMaterials(intermediateGroups, effChild.customMaterial)
              : effChild.customMaterial;
          const inheritedHidden =
            Boolean(effChild.hidden) || intermediateGroups.some((g) => Boolean(g.hidden));

          const isCat = effChild.source === 'category' || isCategoryGroupId(cgId);
          const updatedChild: ElementGroup = {
            id: cgId,
            name: baseChild.name,
            memberIds: isCat ? [] : [...baseChild.memberIds],
            parentGroupId: groupId,
            ...(isCat ? { source: 'category' as const } : { source: 'user' as const }),
            ...(effChild.categoryKey ? { categoryKey: effChild.categoryKey } : {}),
            pivot: [...effChild.pivot] as Vec3,
            ...compensatedTRS,
            ...(inheritedHidden ? { hidden: true } : {}),
            ...(mergedChildMat ? { customMaterial: cloneState(mergedChildMat) } : {}),
          };
          reparentedChildren.set(cgId, updatedChild);
        }

        const pivot = computeGroupCentroid(positionsInLcaSpace);
        const newSuperGroup: ElementGroup = {
          id: groupId,
          name: groupName,
          source: 'user',
          ...(lcaParentId ? { parentGroupId: lcaParentId } : {}),
          memberIds: [],
          pivot,
        };

        commitStudioState((current) => {
          const nextGroups: Record<string, ElementGroup> = { ...(current.groups ?? {}) };
          nextGroups[groupId] = newSuperGroup;
          for (const [cgId, updatedChild] of reparentedChildren.entries()) {
            nextGroups[cgId] = updatedChild;
          }
          // Prune any intermediate user groups that became completely empty (no direct members & no children)
          return {
            ...current,
            groups: pruneIdsFromGroups(nextGroups, new Set()),
          };
        });

        set({
          selectedGroupId: groupId,
          selectedGroupIds: [groupId],
          selectedElementIds: allMemberIds,
          selectedElementId: null,
          selectionAnchorId: null,
        });
        get().pushToast(
          'success',
          `Объединено групп: ${topRootGroupIds.length} → «${groupName}»`,
        );
        return groupId;
      }

      const memberIds = Array.from(new Set(get().selectedElementIds)).filter((id) =>
        liveById.has(id),
      );
      if (memberIds.length < 2) {
        get().pushToast(
          'info',
          'Выберите минимум 2 элемента или группы (Ctrl+Клик / Shift+Клик), чтобы создать группу',
        );
        return null;
      }

      // Determine Lowest Common Ancestor group so selecting elements within one category
      // or group creates a nested custom subgroup inside it, while cross-category selection
      // creates a top-level custom group.
      const memberChains = memberIds.map((id) =>
        getElementGroupChainIds(id, effective.elementImmediateGroup, effective.groups),
      );
      const lcaParentId = findLowestCommonAncestorGroup(memberChains);

      const existingGroups = st.groups ?? {};
      let idx = 1;
      while (existingGroups[`group-${idx}`] || effective.groups[`group-${idx}`]) idx++;
      const groupId = `group-${idx}`;

      const allUsedNames = new Set(Object.values(effective.groups).map((g) => g.name));
      const customGroupCount = Object.values(existingGroups).filter(
        (g) => g.source !== 'category' && !isCategoryGroupId(g.id),
      ).length;
      const namePrefix = lcaParentId ? 'Подгруппа' : 'Группа';
      let nameIdx = customGroupCount + 1;
      let groupName = customName?.trim() || `${namePrefix} ${nameIdx}`;
      if (!customName?.trim()) {
        while (allUsedNames.has(groupName)) {
          nameIdx++;
          groupName = `${namePrefix} ${nameIdx}`;
        }
      }

      // Compute relative ancestor chain strictly below lcaParentId for each member so local
      // coordinates stay exact inside lcaParentId with zero visual jump!
      const relChainsByMember = new Map<string, ElementGroup[]>();
      const positionsInParentSpace: Vec3[] = [];
      for (let i = 0; i < memberIds.length; i++) {
        const mid = memberIds[i];
        const el = liveById.get(mid)!;
        const fullChainIds = memberChains[i];
        const lcaIdx = lcaParentId ? fullChainIds.indexOf(lcaParentId) : -1;
        const relIds = lcaIdx >= 0 ? fullChainIds.slice(lcaIdx + 1) : fullChainIds;
        const relGroups = relIds
          .map((id) => effective.groups[id])
          .filter((g): g is ElementGroup => Boolean(g));
        relChainsByMember.set(mid, relGroups);

        const posInLca =
          relGroups.length > 0
            ? composeGroupChainElementTransform(
                {
                  position: el.effectivePosition,
                  rotation: el.effectiveRotation,
                  scale: el.effectiveScale,
                },
                relGroups,
              ).position
            : el.effectivePosition;
        positionsInParentSpace.push(posInLca);
      }

      const pivot = computeGroupCentroid(positionsInParentSpace);

      const newGroup: ElementGroup = {
        id: groupId,
        name: groupName,
        source: 'user',
        ...(lcaParentId ? { parentGroupId: lcaParentId } : {}),
        memberIds,
        pivot,
      };

      commitStudioState((current) => {
        const memberSet = new Set(memberIds);
        const nextOverrides = { ...current.elementOverrides };

        for (const mid of memberIds) {
          const relGroups = relChainsByMember.get(mid) ?? [];
          if (relGroups.length === 0) continue;
          const el = liveById.get(mid)!;
          const base = findBaseElement(mid);
          if (!base) continue;

          const composed = composeGroupChainElementTransform(
            {
              position: el.effectivePosition,
              rotation: el.effectiveRotation,
              scale: el.effectiveScale,
            },
            relGroups,
          );
          const sx = Math.abs(base.scale[0]) > 1e-6 ? base.scale[0] : 1;
          const sy = Math.abs(base.scale[1]) > 1e-6 ? base.scale[1] : 1;
          const sz = Math.abs(base.scale[2]) > 1e-6 ? base.scale[2] : 1;
          const prevOv = nextOverrides[mid] ?? {};
          const inheritedMat = mergeGroupChainMaterials(relGroups, prevOv.customMaterial);
          const inheritedHidden = relGroups.some((g) => Boolean(g.hidden));
          const cleaned = cleanOverrideObject({
            ...prevOv,
            positionDelta: [
              round4(composed.position[0] - base.position[0]),
              round4(composed.position[1] - base.position[1]),
              round4(composed.position[2] - base.position[2]),
            ],
            rotationDelta: [
              round4(composed.rotation[0] - base.rotation[0]),
              round4(composed.rotation[1] - base.rotation[1]),
              round4(composed.rotation[2] - base.rotation[2]),
            ],
            scaleMult: [
              round4(Math.max(0.05, composed.scale[0] / sx)),
              round4(Math.max(0.05, composed.scale[1] / sy)),
              round4(Math.max(0.05, composed.scale[2] / sz)),
            ],
            customMaterial: inheritedMat,
            ...(inheritedHidden ? { hidden: true } : {}),
          });
          if (cleaned) nextOverrides[mid] = cleaned;
          else delete nextOverrides[mid];
        }

        // Add newGroup BEFORE pruning so a parent user group whose direct members all moved into
        // this new child subgroup stays alive as the parent!
        const withNew: Record<string, ElementGroup> = {
          ...(current.groups ?? {}),
          [groupId]: newGroup,
        };
        const prunedGroups: Record<string, ElementGroup> = {};
        const otherOnly: Record<string, ElementGroup> = {};
        for (const [gid, g] of Object.entries(withNew)) {
          if (gid === groupId) continue;
          otherOnly[gid] = g;
        }
        // Temporarily pass newGroup inside candidates via a single combined prune excluding newGroup's members
        const tempRemoved = pruneIdsFromGroups(otherOnly, memberSet);
        // Re-ensure lcaParentId user group survives if it held all members that moved into newGroup
        if (lcaParentId && otherOnly[lcaParentId] && !tempRemoved[lcaParentId]) {
          const origParent = otherOnly[lcaParentId];
          tempRemoved[lcaParentId] = {
            ...origParent,
            memberIds: origParent.memberIds.filter((id) => !memberSet.has(id)),
          };
        }
        for (const [gid, g] of Object.entries(tempRemoved)) {
          prunedGroups[gid] = g;
        }
        prunedGroups[groupId] = newGroup;

        return {
          ...current,
          elementOverrides: nextOverrides,
          groups: prunedGroups,
        };
      });

      set({
        selectedGroupId: groupId,
        selectedGroupIds: [groupId],
        selectedElementIds: [...memberIds],
        selectedElementId: null,
        selectionAnchorId: null,
      });
      get().pushToast(
        'success',
        lcaParentId
          ? `Создана подгруппа «${groupName}» (${memberIds.length} эл.)`
          : `Создана группа «${groupName}» (${memberIds.length} эл.)`,
      );
      return groupId;
    },

    renameGroup: (groupId, name) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return;
      const effective = resolveEffectiveGroups(bp, st);
      const effGrp = effective.groups[groupId];
      if (!effGrp || effGrp.name === trimmed) return;
      const defaultCatName = effective.defaultCategoryNames.get(groupId);

      commitStudioState((current) => {
        const baseTarget = current.groups[groupId] ?? effGrp;
        const cleaned = cleanElementGroup({ ...baseTarget, name: trimmed }, defaultCatName);
        const nextGroups = { ...current.groups };
        if (cleaned) nextGroups[groupId] = cleaned;
        else delete nextGroups[groupId];
        return {
          ...current,
          groups: nextGroups,
        };
      });
    },

    ungroup: (groupId) => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return;
      const effective = resolveEffectiveGroups(bp, st);
      const grp = effective.groups[groupId];
      if (!grp) return;

      if (grp.source === 'category' || isCategoryGroupId(groupId)) {
        get().pushToast(
          'info',
          `«${grp.name}» — базовая категория чертежа (разгруппировать можно только кастомные группы и подгруппы)`,
        );
        return;
      }

      const merged = mergeBlueprintWithStudioState(bp, st);
      const byId = new Map(merged.elements.map((e) => [e.id, e]));
      const descendantGroupIds = collectDescendantGroupIds(groupId, effective.groups);
      const canReparentSubgroups =
        descendantGroupIds.length > 0 &&
        isGroupIdentityTransform(grp) &&
        !grp.customMaterial &&
        !grp.hidden;

      const directSurviving = grp.memberIds.filter((id) => {
        const el = byId.get(id);
        return el && !el.isDeleted;
      });
      const allSurviving = collectAllGroupMemberIds(groupId, effective.groups).filter((id) => {
        const el = byId.get(id);
        return el && !el.isDeleted;
      });

      commitStudioState((current) => {
        const target = current.groups[groupId];
        if (!target) return current;
        const nextOverrides = { ...current.elementOverrides };
        const nextGroups = { ...current.groups };

        const useBlueprintGroupIds = [...bp.elements, ...current.userAddedElements].some(
          (e) => !current.elementOverrides[e.id]?.deleted && Boolean(e.groupId),
        );
        const foldedChildGroups = new Map<string, ElementGroup>();

        const bakeElementChain = (mid: string, chain: ElementGroup[]) => {
          const el = byId.get(mid);
          const base = findBaseElement(mid);
          if (!el || !base) return;
          let composed = composeGroupChainElementTransform(
            {
              position: el.effectivePosition,
              rotation: el.effectiveRotation,
              scale: el.effectiveScale,
            },
            chain,
          );
          // If dissolving a top-level custom group, elements fall back under their blueprint
          // category group — read the POST-FOLD group first so transforms folded from target
          // onto a sibling category child are never double-applied (even if folded to identity)!
          if (!target.parentGroupId) {
            const effCat = current.elementOverrides[mid]?.category ?? base.category;
            const fallbackCat = getCategoryDescriptorForElement(
              base,
              effCat,
              useBlueprintGroupIds,
            );
            const fallbackGrp =
              foldedChildGroups.get(fallbackCat.id) ??
              nextGroups[fallbackCat.id] ??
              effective.groups[fallbackCat.id];
            if (fallbackGrp && !isGroupIdentityTransform(fallbackGrp)) {
              composed = decomposeWorldTransformIntoGroupChain(composed, [fallbackGrp]);
            }
          }
          const sx = Math.abs(base.scale[0]) > 1e-6 ? base.scale[0] : 1;
          const sy = Math.abs(base.scale[1]) > 1e-6 ? base.scale[1] : 1;
          const sz = Math.abs(base.scale[2]) > 1e-6 ? base.scale[2] : 1;
          const prevOv = nextOverrides[mid] ?? {};
          const mergedMat = mergeGroupChainMaterials(chain, prevOv.customMaterial);
          const inheritedHidden = chain.some((g) => Boolean(g.hidden));

          const cleaned = cleanOverrideObject({
            ...prevOv,
            positionDelta: [
              round4(composed.position[0] - base.position[0]),
              round4(composed.position[1] - base.position[1]),
              round4(composed.position[2] - base.position[2]),
            ],
            rotationDelta: [
              round4(composed.rotation[0] - base.rotation[0]),
              round4(composed.rotation[1] - base.rotation[1]),
              round4(composed.rotation[2] - base.rotation[2]),
            ],
            scaleMult: [
              round4(Math.max(0.05, composed.scale[0] / sx)),
              round4(Math.max(0.05, composed.scale[1] / sy)),
              round4(Math.max(0.05, composed.scale[2] / sz)),
            ],
            customMaterial: mergedMat,
            ...(inheritedHidden ? { hidden: true } : {}),
          });
          if (cleaned) nextOverrides[mid] = cleaned;
          else delete nextOverrides[mid];
        };

        if (canReparentSubgroups) {
          for (const kidId of descendantGroupIds) {
            const effKid = effective.groups[kidId];
            const storedKid = nextGroups[kidId];
            if (effKid && effKid.parentGroupId === groupId) {
              const isCatKid = effKid.source === 'category' || isCategoryGroupId(kidId);
              const baseKid = storedKid ?? { ...effKid, memberIds: isCatKid ? [] : effKid.memberIds };
              const updatedKid = target.parentGroupId
                ? { ...baseKid, parentGroupId: target.parentGroupId }
                : (() => {
                    const copy = { ...baseKid };
                    delete copy.parentGroupId;
                    return copy;
                  })();
              const cleanedKid = cleanElementGroup(
                updatedKid,
                effective.defaultCategoryNames.get(kidId),
              );
              if (cleanedKid) nextGroups[kidId] = cleanedKid;
              else delete nextGroups[kidId];
            }
          }
        } else {
          // Fold target's transform, customMaterial, and hidden symmetrically onto ALL direct
          // child groups (both category AND user subgroups!) before baking direct members so
          // nested hierarchies stay intact and fallback category transforms are never doubled.
          const directChildIds = descendantGroupIds.filter(
            (kidId) => effective.groups[kidId]?.parentGroupId === groupId,
          );
          for (const kidId of directChildIds) {
            const effKid = effective.groups[kidId]!;
            const isCatKid = effKid.source === 'category' || isCategoryGroupId(kidId);
            const foldedTRS = composeAncestorChainIntoGroupTransform(effKid, [target]);
            const foldedMat = mergeCustomMaterialOverrides(
              target.customMaterial,
              effKid.customMaterial,
            );
            const foldedHidden = Boolean(target.hidden || effKid.hidden);
            const nextKid: ElementGroup = {
              id: kidId,
              name: nextGroups[kidId]?.name ?? effKid.name,
              ...(isCatKid
                ? {
                    source: 'category' as const,
                    ...(effKid.categoryKey ? { categoryKey: effKid.categoryKey } : {}),
                    memberIds: [],
                  }
                : {
                    source: 'user' as const,
                    memberIds: [...(nextGroups[kidId]?.memberIds ?? effKid.memberIds)],
                  }),
              ...(target.parentGroupId ? { parentGroupId: target.parentGroupId } : {}),
              pivot: [...effKid.pivot] as Vec3,
              ...foldedTRS,
              ...(foldedHidden ? { hidden: true } : {}),
              ...(foldedMat ? { customMaterial: cloneState(foldedMat) } : {}),
            };
            foldedChildGroups.set(kidId, nextKid);
            const cleanedKid = cleanElementGroup(
              nextKid,
              effective.defaultCategoryNames.get(kidId),
            );
            if (cleanedKid) nextGroups[kidId] = cleanedKid;
            else delete nextGroups[kidId];
          }
        }

        for (const mid of directSurviving) {
          bakeElementChain(mid, [target]);
        }

        // If target sat inside a parent user group, return direct members to parent user group
        // (direct child groups were already reparented to target.parentGroupId above)
        if (target.parentGroupId && nextGroups[target.parentGroupId]) {
          const parent = nextGroups[target.parentGroupId];
          if (parent.source !== 'category' && !isCategoryGroupId(parent.id)) {
            const mergedMembers = Array.from(new Set([...parent.memberIds, ...directSurviving]));
            nextGroups[parent.id] = { ...parent, memberIds: mergedMembers };
          }
        }

        delete nextGroups[groupId];
        return {
          ...current,
          elementOverrides: nextOverrides,
          groups: nextGroups,
        };
      });

      const nextLast = allSurviving.length > 0 ? allSurviving[allSurviving.length - 1] : null;
      set({
        selectedGroupId: null,
        selectedGroupIds: [],
        selectedElementIds: allSurviving,
        selectedElementId: nextLast,
        selectionAnchorId: nextLast,
      });
      get().pushToast(
        'info',
        grp.parentGroupId
          ? `Подгруппа «${grp.name}» разгруппирована`
          : `Группа «${grp.name}» разгруппирована`,
      );
    },

    applyGroupOverride: (groupId, patch, opts) => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return;
      const effective = resolveEffectiveGroups(bp, st);
      const effGrp = effective.groups[groupId];
      if (!effGrp) return;
      const defaultCatName = effective.defaultCategoryNames.get(groupId);

      commitStudioState(
        (current) => {
          const target = current.groups[groupId] ?? effGrp;
          const cleaned = cleanElementGroup({ ...target, ...patch }, defaultCatName);
          const nextGroups = { ...current.groups };
          if (cleaned) nextGroups[groupId] = cleaned;
          else delete nextGroups[groupId];
          return {
            ...current,
            groups: nextGroups,
          };
        },
        { recordHistory: opts?.recordHistory ?? true },
      );
    },

    setGroupEffectiveTransform: (groupId, transform, opts) => {
      const effective = resolveEffectiveGroups(get().blueprint, get().studioState);
      const grp = effective.groups[groupId];
      if (!grp) return;
      const patch: Partial<ElementGroup> = {};
      if (transform.position) {
        patch.positionDelta = [
          round4(transform.position[0] - grp.pivot[0]),
          round4(transform.position[1] - grp.pivot[1]),
          round4(transform.position[2] - grp.pivot[2]),
        ];
      }
      if (transform.rotation) {
        patch.rotationDelta = [
          round4(transform.rotation[0]),
          round4(transform.rotation[1]),
          round4(transform.rotation[2]),
        ];
      }
      if (transform.scale) {
        patch.scaleMult = [
          round4(Math.max(0.05, transform.scale[0])),
          round4(Math.max(0.05, transform.scale[1])),
          round4(Math.max(0.05, transform.scale[2])),
        ];
      }
      get().applyGroupOverride(groupId, patch, opts);
    },

    resetGroupTransform: (groupId) => {
      get().applyGroupOverride(groupId, {
        positionDelta: undefined,
        rotationDelta: undefined,
        scaleMult: undefined,
      });
    },

    resetGroupTransformAxis: (groupId, field, axis) => {
      const effective = resolveEffectiveGroups(get().blueprint, get().studioState);
      const grp = effective.groups[groupId];
      if (!grp) return;
      const defaultAxisVal = field === 'scaleMult' ? 1 : 0;
      const currentVec: Vec3 = grp[field]
        ? [grp[field]![0], grp[field]![1], grp[field]![2]]
        : field === 'scaleMult'
          ? [1, 1, 1]
          : [0, 0, 0];
      if (Math.abs(currentVec[axis] - defaultAxisVal) < 1e-4) return;
      currentVec[axis] = defaultAxisVal;
      get().applyGroupOverride(groupId, { [field]: currentVec });
    },

    toggleGroupVisibility: (groupId) => {
      const effective = resolveEffectiveGroups(get().blueprint, get().studioState);
      const currentHidden = Boolean(effective.groups[groupId]?.hidden);
      get().applyGroupOverride(groupId, { hidden: !currentHidden });
    },

    setGroupMaterialOverride: (groupId, override, opts) => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return;
      const effective = resolveEffectiveGroups(bp, st);
      const effGrp = effective.groups[groupId];
      if (!effGrp) return;
      const defaultCatName = effective.defaultCategoryNames.get(groupId);

      commitStudioState(
        (current) => {
          const target = current.groups[groupId] ?? effGrp;
          const cleanedMat = cleanMaterialOverride(override);
          const updated = cleanElementGroup(
            {
              ...target,
              customMaterial: cleanedMat ?? undefined,
            },
            defaultCatName,
          );
          const nextGroups = { ...current.groups };
          if (updated) nextGroups[groupId] = updated;
          else delete nextGroups[groupId];
          return {
            ...current,
            groups: nextGroups,
          };
        },
        { recordHistory: opts?.recordHistory ?? true },
      );
    },

    resetGroupMaterialProperty: (groupId, prop) => {
      const effective = resolveEffectiveGroups(get().blueprint, get().studioState);
      const existing = effective.groups[groupId]?.customMaterial;
      if (!existing || existing[prop] === undefined) return;
      get().setGroupMaterialOverride(groupId, { ...existing, [prop]: undefined });
    },

    deleteGroup: (groupId) => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return;
      const effective = resolveEffectiveGroups(bp, st);
      const grp = effective.groups[groupId];
      if (!grp) return;

      const bpIds = new Set(bp.elements.map((e) => e.id));
      const allMembers = collectAllGroupMemberIds(groupId, effective.groups);
      const memberSet = new Set(allMembers);
      const descGroups = collectDescendantGroupIds(groupId, effective.groups);

      commitStudioState((current) => {
        const nextOverrides = { ...current.elementOverrides };
        for (const mid of memberSet) {
          if (bpIds.has(mid)) {
            nextOverrides[mid] = { ...(nextOverrides[mid] ?? {}), deleted: true };
          } else {
            delete nextOverrides[mid];
          }
        }
        const nextGroups = pruneIdsFromGroups(current.groups ?? {}, memberSet);
        delete nextGroups[groupId];
        for (const dgid of descGroups) {
          delete nextGroups[dgid];
        }
        return {
          ...current,
          elementOverrides: nextOverrides,
          groups: nextGroups,
          userAddedElements: current.userAddedElements.filter((e) => !memberSet.has(e.id)),
        };
      });

      const curHoveredAfterDel = get().hoveredElementId;
      set({
        selectedGroupId: null,
        selectedGroupIds: [],
        selectedElementIds: [],
        selectedElementId: null,
        selectionAnchorId: null,
        ...(curHoveredAfterDel && memberSet.has(curHoveredAfterDel)
          ? { hoveredElementId: null }
          : {}),
      });
    },

    duplicateGroup: (groupId) => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return null;
      const effective = resolveEffectiveGroups(bp, st);
      if (!effective.groups[groupId]) return null;
      const prevIds = get().selectedGroupIds;
      const prevId = get().selectedGroupId;
      set({ selectedGroupIds: [groupId], selectedGroupId: groupId });
      const duplicated = (() => {
        const merged = mergeBlueprintWithStudioState(bp, st);
        const byId = new Map(merged.elements.map((e) => [e.id, e]));
        const childMap = collectChildGroupMap(effective.groups);
        const existingIds = new Set<string>([
          ...bp.elements.map((e) => e.id),
          ...st.userAddedElements.map((e) => e.id),
        ]);
        const takenGroupIds = new Set<string>([
          ...Object.keys(st.groups ?? {}),
          ...Object.keys(effective.groups),
        ]);

        const subtreeIds: string[] = [];
        const visited = new Set<string>();
        const queue: string[] = [groupId];
        while (queue.length > 0) {
          const cur = queue.shift()!;
          if (visited.has(cur) || !effective.groups[cur]) continue;
          visited.add(cur);
          subtreeIds.push(cur);
          const kids = childMap.get(cur);
          if (kids) queue.push(...kids);
        }

        const groupIdMap = new Map<string, string>();
        let gIdx = 1;
        for (const oldGid of subtreeIds) {
          while (takenGroupIds.has(`group-${gIdx}`)) gIdx++;
          const nextGid = `group-${gIdx}`;
          takenGroupIds.add(nextGid);
          groupIdMap.set(oldGid, nextGid);
          gIdx++;
        }

        const newElements: BlueprintElement[] = [];
        const newOverrides: Record<string, ElementOverride> = {};
        const newGroupsToAdd: Record<string, ElementGroup> = {};
        const allNewMemberIds: string[] = [];

        for (const oldGid of subtreeIds) {
          const oldGrp = effective.groups[oldGid]!;
          const newGid = groupIdMap.get(oldGid)!;
          const directNewMemberIds: string[] = [];

          for (const mid of oldGrp.memberIds) {
            const source = byId.get(mid);
            if (!source || source.isDeleted) continue;
            const newId = generateUniqueElementId(`${source.id}-copy`, existingIds);
            existingIds.add(newId);
            const {
              effectivePosition,
              effectiveRotation,
              effectiveScale,
              isDeleted: _d,
              isHidden: _h,
              isUserAdded: _u,
              userGroupId: _ug,
              customMaterial: _cm,
              materialOwnerKey: _mok,
              effectiveDeform,
              ...rawEl
            } = source;

            newElements.push(
              BlueprintElementSchema.parse({
                ...cloneState(rawEl),
                id: newId,
                name: `${source.name} (копия)`,
                position: [...effectivePosition],
                rotation: [...effectiveRotation],
                scale: [...effectiveScale],
                ...(effectiveDeform ? { deform: { ...effectiveDeform } } : {}),
              }),
            );
            directNewMemberIds.push(newId);
            allNewMemberIds.push(newId);

            const ownMat = st.elementOverrides[mid]?.customMaterial;
            if (ownMat) {
              newOverrides[newId] = { customMaterial: cloneState(ownMat) };
            }
          }

          const isRoot = oldGid === groupId;
          const prevPosDelta = oldGrp.positionDelta ?? [0, 0, 0];
          const nextParentId = isRoot
            ? oldGrp.parentGroupId
            : oldGrp.parentGroupId
              ? groupIdMap.get(oldGrp.parentGroupId)
              : undefined;

          newGroupsToAdd[newGid] = cleanElementGroup({
            ...cloneState(oldGrp),
            id: newGid,
            source: 'user',
            categoryKey: undefined,
            parentGroupId: nextParentId,
            name: isRoot ? `${oldGrp.name} (копия)` : oldGrp.name,
            memberIds: directNewMemberIds,
            ...(isRoot
              ? {
                  positionDelta: [
                    round4(prevPosDelta[0] + 0.5),
                    round4(prevPosDelta[1]),
                    round4(prevPosDelta[2]),
                  ] as Vec3,
                }
              : {}),
          })!;
        }

        if (allNewMemberIds.length === 0) return null;

        const newRootGroupId = groupIdMap.get(groupId)!;
        commitStudioState((current) => ({
          ...current,
          userAddedElements: [...current.userAddedElements, ...newElements],
          elementOverrides: { ...current.elementOverrides, ...newOverrides },
          groups: { ...current.groups, ...newGroupsToAdd },
        }));

        set({
          selectedGroupId: newRootGroupId,
          selectedGroupIds: [newRootGroupId],
          selectedElementIds: allNewMemberIds,
          selectedElementId: null,
          selectionAnchorId: null,
        });
        return newRootGroupId;
      })();
      if (!duplicated) {
        set({ selectedGroupIds: prevIds, selectedGroupId: prevId });
      }
      return duplicated;
    },

    deleteSelection: () => {
      const state = get();
      const selGids =
        state.selectedGroupIds.length > 0
          ? state.selectedGroupIds
          : state.selectedGroupId
            ? [state.selectedGroupId]
            : [];
      if (selGids.length === 1) {
        state.deleteGroup(selGids[0]);
        return;
      }
      if (selGids.length >= 2) {
        const bp = state.blueprint;
        const st = state.studioState;
        if (!bp || !st) return;
        const effective = resolveEffectiveGroups(bp, st);
        const bpIds = new Set(bp.elements.map((e) => e.id));
        const memberSet = new Set<string>();
        const removedGroups = new Set<string>();
        for (const gid of selGids) {
          if (!effective.groups[gid]) continue;
          removedGroups.add(gid);
          for (const dgid of collectDescendantGroupIds(gid, effective.groups)) {
            removedGroups.add(dgid);
          }
          for (const mid of collectAllGroupMemberIds(gid, effective.groups)) {
            memberSet.add(mid);
          }
        }
        if (memberSet.size === 0 && removedGroups.size === 0) return;
        commitStudioState((current) => {
          const nextOverrides = { ...current.elementOverrides };
          for (const mid of memberSet) {
            if (bpIds.has(mid)) {
              nextOverrides[mid] = { ...(nextOverrides[mid] ?? {}), deleted: true };
            } else {
              delete nextOverrides[mid];
            }
          }
          const nextGroups = pruneIdsFromGroups(current.groups ?? {}, memberSet);
          for (const gid of removedGroups) {
            delete nextGroups[gid];
          }
          return {
            ...current,
            elementOverrides: nextOverrides,
            groups: nextGroups,
            userAddedElements: current.userAddedElements.filter((e) => !memberSet.has(e.id)),
          };
        });
        const curHovered = get().hoveredElementId;
        set({
          selectedGroupId: null,
          selectedGroupIds: [],
          selectedElementIds: [],
          selectedElementId: null,
          selectionAnchorId: null,
          ...(curHovered && memberSet.has(curHovered) ? { hoveredElementId: null } : {}),
        });
        return;
      }
      const ids = state.selectedElementIds;
      if (ids.length === 0) return;
      if (ids.length === 1) {
        state.deleteElement(ids[0]);
        return;
      }
      const bp = state.blueprint;
      const st = state.studioState;
      if (!bp || !st) return;
      const bpIds = new Set(bp.elements.map((e) => e.id));
      const idSet = new Set(ids);
      commitStudioState((current) => {
        const nextOverrides = { ...current.elementOverrides };
        for (const id of idSet) {
          if (bpIds.has(id)) {
            nextOverrides[id] = { ...(nextOverrides[id] ?? {}), deleted: true };
          } else {
            delete nextOverrides[id];
          }
        }
        return {
          ...current,
          elementOverrides: nextOverrides,
          groups: pruneIdsFromGroups(current.groups ?? {}, idSet),
          userAddedElements: current.userAddedElements.filter((e) => !idSet.has(e.id)),
        };
      });
      set({
        selectedGroupId: null,
        selectedGroupIds: [],
        selectedElementIds: [],
        selectedElementId: null,
        selectionAnchorId: null,
        ...(state.hoveredElementId && idSet.has(state.hoveredElementId)
          ? { hoveredElementId: null }
          : {}),
      });
    },

    toggleSelectionVisibility: () => {
      const state = get();
      const selGids =
        state.selectedGroupIds.length > 0
          ? state.selectedGroupIds
          : state.selectedGroupId
            ? [state.selectedGroupId]
            : [];
      if (selGids.length === 1) {
        state.toggleGroupVisibility(selGids[0]);
        return;
      }
      if (selGids.length >= 2) {
        const bp = state.blueprint;
        const st = state.studioState;
        if (!bp || !st) return;
        const effective = resolveEffectiveGroups(bp, st);
        const validGids = selGids.filter((gid) => Boolean(effective.groups[gid]));
        if (validGids.length === 0) return;
        const allHidden = validGids.every((gid) => Boolean(effective.groups[gid]?.hidden));
        const nextHidden = !allHidden;
        commitStudioState((current) => {
          const nextGroups = { ...current.groups };
          for (const gid of validGids) {
            const target = nextGroups[gid] ?? effective.groups[gid]!;
            const cleaned = cleanElementGroup(
              { ...target, hidden: nextHidden },
              effective.defaultCategoryNames.get(gid),
            );
            if (cleaned) nextGroups[gid] = cleaned;
            else delete nextGroups[gid];
          }
          return { ...current, groups: nextGroups };
        });
        return;
      }
      const ids = state.selectedElementIds;
      if (ids.length === 0) return;
      if (ids.length === 1) {
        state.toggleElementVisibility(ids[0]);
        return;
      }
      const st = state.studioState;
      if (!st) return;
      const allHidden = ids.every((id) => Boolean(st.elementOverrides[id]?.hidden));
      const nextHidden = !allHidden;
      commitStudioState((current) => {
        const nextOverrides = { ...current.elementOverrides };
        for (const id of ids) {
          const cleaned = cleanOverrideObject({
            ...(nextOverrides[id] ?? {}),
            hidden: nextHidden,
          });
          if (cleaned) nextOverrides[id] = cleaned;
          else delete nextOverrides[id];
        }
        return { ...current, elementOverrides: nextOverrides };
      });
    },

    duplicateSelection: () => {
      const state = get();
      const selGids =
        state.selectedGroupIds.length > 0
          ? state.selectedGroupIds
          : state.selectedGroupId
            ? [state.selectedGroupId]
            : [];
      if (selGids.length === 1) {
        state.duplicateGroup(selGids[0]);
        return;
      }
      if (selGids.length >= 2) {
        const bp = state.blueprint;
        const st = state.studioState;
        if (!bp || !st) return;
        const effective = resolveEffectiveGroups(bp, st);
        const validSet = new Set(selGids.filter((gid) => Boolean(effective.groups[gid])));
        const topRootIds = Array.from(validSet).filter((gid) => {
          const chain = getGroupAncestorChainIds(gid, effective.groups);
          return !chain.slice(0, -1).some((ancId) => validSet.has(ancId));
        });
        if (topRootIds.length === 0) return;

        const merged = mergeBlueprintWithStudioState(bp, st);
        const byId = new Map(merged.elements.map((e) => [e.id, e]));
        const childMap = collectChildGroupMap(effective.groups);
        const existingIds = new Set<string>([
          ...bp.elements.map((e) => e.id),
          ...st.userAddedElements.map((e) => e.id),
        ]);
        const takenGroupIds = new Set<string>([
          ...Object.keys(st.groups ?? {}),
          ...Object.keys(effective.groups),
        ]);

        const newElements: BlueprintElement[] = [];
        const newOverrides: Record<string, ElementOverride> = {};
        const newGroupsToAdd: Record<string, ElementGroup> = {};
        const newRootGroupIds: string[] = [];
        const allNewMemberIds: string[] = [];
        let gIdx = 1;

        for (const rootGid of topRootIds) {
          const subtreeIds: string[] = [];
          const visited = new Set<string>();
          const queue: string[] = [rootGid];
          while (queue.length > 0) {
            const cur = queue.shift()!;
            if (visited.has(cur) || !effective.groups[cur]) continue;
            visited.add(cur);
            subtreeIds.push(cur);
            const kids = childMap.get(cur);
            if (kids) queue.push(...kids);
          }

          const groupIdMap = new Map<string, string>();
          for (const oldGid of subtreeIds) {
            while (takenGroupIds.has(`group-${gIdx}`)) gIdx++;
            const nextGid = `group-${gIdx}`;
            takenGroupIds.add(nextGid);
            groupIdMap.set(oldGid, nextGid);
            gIdx++;
          }

          for (const oldGid of subtreeIds) {
            const oldGrp = effective.groups[oldGid]!;
            const newGid = groupIdMap.get(oldGid)!;
            const directNewMemberIds: string[] = [];
            for (const mid of oldGrp.memberIds) {
              const source = byId.get(mid);
              if (!source || source.isDeleted) continue;
              const newId = generateUniqueElementId(`${source.id}-copy`, existingIds);
              existingIds.add(newId);
              const {
                effectivePosition,
                effectiveRotation,
                effectiveScale,
                isDeleted: _d,
                isHidden: _h,
                isUserAdded: _u,
                userGroupId: _ug,
                customMaterial: _cm,
                materialOwnerKey: _mok,
                effectiveDeform,
                ...rawEl
              } = source;
              newElements.push(
                BlueprintElementSchema.parse({
                  ...cloneState(rawEl),
                  id: newId,
                  name: `${source.name} (копия)`,
                  position: [...effectivePosition],
                  rotation: [...effectiveRotation],
                  scale: [...effectiveScale],
                  ...(effectiveDeform ? { deform: { ...effectiveDeform } } : {}),
                }),
              );
              directNewMemberIds.push(newId);
              allNewMemberIds.push(newId);
              const ownMat = st.elementOverrides[mid]?.customMaterial;
              if (ownMat) {
                newOverrides[newId] = { customMaterial: cloneState(ownMat) };
              }
            }

            const isRoot = oldGid === rootGid;
            const prevPosDelta = oldGrp.positionDelta ?? [0, 0, 0];
            const nextParentId = isRoot
              ? oldGrp.parentGroupId
              : oldGrp.parentGroupId
                ? groupIdMap.get(oldGrp.parentGroupId)
                : undefined;

            newGroupsToAdd[newGid] = cleanElementGroup({
              ...cloneState(oldGrp),
              id: newGid,
              source: 'user',
              categoryKey: undefined,
              parentGroupId: nextParentId,
              name: isRoot ? `${oldGrp.name} (копия)` : oldGrp.name,
              memberIds: directNewMemberIds,
              ...(isRoot
                ? {
                    positionDelta: [
                      round4(prevPosDelta[0] + 0.5),
                      round4(prevPosDelta[1]),
                      round4(prevPosDelta[2]),
                    ] as Vec3,
                  }
                : {}),
            })!;
          }
          newRootGroupIds.push(groupIdMap.get(rootGid)!);
        }

        if (allNewMemberIds.length === 0) return;

        commitStudioState((current) => ({
          ...current,
          userAddedElements: [...current.userAddedElements, ...newElements],
          elementOverrides: { ...current.elementOverrides, ...newOverrides },
          groups: { ...current.groups, ...newGroupsToAdd },
        }));

        set({
          selectedGroupIds: newRootGroupIds,
          selectedGroupId: newRootGroupIds.length === 1 ? newRootGroupIds[0] : null,
          selectedElementIds: allNewMemberIds,
          selectedElementId: null,
          selectionAnchorId: null,
        });
        return;
      }
      const ids = state.selectedElementIds;
      if (ids.length === 0) return;
      if (ids.length === 1) {
        state.duplicateElement(ids[0]);
        return;
      }
      const bp = state.blueprint;
      const st = state.studioState;
      if (!bp || !st) return;
      const merged = mergeBlueprintWithStudioState(bp, st);
      const byId = new Map(merged.elements.map((e) => [e.id, e]));
      const existingIds = new Set<string>([
        ...bp.elements.map((e) => e.id),
        ...st.userAddedElements.map((e) => e.id),
      ]);
      const newEls: BlueprintElement[] = [];
      const newOvs: Record<string, ElementOverride> = {};
      const newIds: string[] = [];
      for (const id of ids) {
        const source = byId.get(id);
        if (!source || source.isDeleted) continue;
        const newId = generateUniqueElementId(`${source.id}-copy`, existingIds);
        existingIds.add(newId);
        const {
          effectivePosition,
          effectiveRotation,
          effectiveScale,
          isDeleted: _d,
          isHidden: _h,
          isUserAdded: _u,
          userGroupId,
          customMaterial,
          effectiveDeform,
          ...rawEl
        } = source;
        const ancestorChain = userGroupId
          ? getGroupAncestorChain(userGroupId, merged.groups)
          : [];
        const worldTRS =
          ancestorChain.length > 0
            ? composeGroupChainElementTransform(
                {
                  position: effectivePosition,
                  rotation: effectiveRotation,
                  scale: effectiveScale,
                },
                ancestorChain,
              )
            : {
                position: effectivePosition,
                rotation: effectiveRotation,
                scale: effectiveScale,
              };
        const cloned = BlueprintElementSchema.parse({
          ...cloneState(rawEl),
          id: newId,
          name: `${source.name} (копия)`,
          position: [
            round4(worldTRS.position[0] + 0.5),
            round4(worldTRS.position[1]),
            round4(worldTRS.position[2]),
          ],
          rotation: [...worldTRS.rotation],
          scale: [...worldTRS.scale],
          ...(effectiveDeform ? { deform: { ...effectiveDeform } } : {}),
        });
        newEls.push(cloned);
        newIds.push(newId);
        if (customMaterial) {
          newOvs[newId] = { customMaterial: cloneState(customMaterial) };
        }
      }
      if (newIds.length === 0) return;
      commitStudioState((current) => ({
        ...current,
        userAddedElements: [...current.userAddedElements, ...newEls],
        elementOverrides: { ...current.elementOverrides, ...newOvs },
      }));
      set({
        selectedGroupId: null,
        selectedGroupIds: [],
        selectedElementIds: newIds,
        selectedElementId: newIds[newIds.length - 1],
        selectionAnchorId: newIds[newIds.length - 1],
      });
    },
  };
}
