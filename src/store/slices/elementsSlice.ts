import * as THREE from 'three';
import {
  BlueprintElementSchema,
  FoliageScatterParamsSchema,
  type BlueprintElement,
  type ElementGroup,
  type ElementOverride,
  type FoliageScatterParams,
  type MaterialSlotName,
  type Vec3,
} from '../../types/blueprint';
import {
  buildElementObject,
  composeElementBuildingMatrix,
  computeFoliageScatterPlacements,
  disposeObject3D,
  estimateGroundExclusionBoxes,
  extractPolygonMeshDataFromObject,
  resolveEffectiveExclusionBoxes,
  transformExclusionBoxesToLocalSpace,
} from '../../engine/geometry';
import {
  collectAllGroupMemberIds,
  composeGroupChainElementTransform,
  getGroupAncestorChain,
  isCategoryGroupId,
  resolveEffectiveGroups,
} from '../../engine/groupTransform';
import { mergeBlueprintWithStudioState } from '../../engine/stateMerge';
import type { StoreSliceContext, StudioStoreState } from '../types';
import {
  cleanOverrideObject,
  cloneState,
  generateUniqueElementId,
  getPrimaryMaterialSlot,
  pruneIdsFromGroups,
  round4,
} from '../storeHelpers';

export type ElementsSliceActions = Pick<
  StudioStoreState,
  | 'setSelectedElement'
  | 'toggleSelectElement'
  | 'selectElementRange'
  | 'setSelectedGroup'
  | 'toggleSelectGroup'
  | 'selectGroupRange'
  | 'clearSelection'
  | 'setHoveredElement'
  | 'applyElementOverride'
  | 'patchElementsParams'
  | 'setElementEffectiveTransform'
  | 'resetElementTransform'
  | 'resetElementTransformAxis'
  | 'resetElementOverrideField'
  | 'toggleElementVisibility'
  | 'deleteElement'
  | 'duplicateElement'
  | 'addUserElement'
  | 'convertElementToPolygonMesh'
  | 'bakeFoliageScatterToElements'
>;

export function createElementsSlice(ctx: StoreSliceContext): ElementsSliceActions {
  const { set, get, commitStudioState, findBaseElement } = ctx;

  return {
    setSelectedElement: (id) =>
      set({
        selectedElementId: id,
        selectedElementIds: id ? [id] : [],
        selectionAnchorId: id,
        selectedGroupId: null,
        selectedGroupIds: [],
      }),

    toggleSelectElement: (id) => {
      const state = get();
      let baseIds = state.selectedElementIds;
      if (state.selectedGroupId || state.selectedGroupIds.length > 0) {
        const eff = resolveEffectiveGroups(state.blueprint, state.studioState);
        const gids =
          state.selectedGroupIds.length > 0
            ? state.selectedGroupIds
            : state.selectedGroupId
              ? [state.selectedGroupId]
              : [];
        baseIds = Array.from(
          new Set(
            gids.flatMap((gid) =>
              eff.groups[gid] ? collectAllGroupMemberIds(gid, eff.groups) : [],
            ),
          ),
        );
      }
      const exists = baseIds.includes(id);
      const nextIds = exists
        ? baseIds.filter((item) => item !== id)
        : [...baseIds, id];
      const nextActive = nextIds.length > 0 ? nextIds[nextIds.length - 1] : null;
      set({
        selectedGroupId: null,
        selectedGroupIds: [],
        selectedElementIds: nextIds,
        selectedElementId: nextActive,
        selectionAnchorId: exists ? nextActive : id,
      });
    },

    selectElementRange: (targetId, orderedVisibleIds, opts) => {
      const targetIdx = orderedVisibleIds.indexOf(targetId);
      if (targetIdx === -1) {
        get().setSelectedElement(targetId);
        return;
      }
      const state = get();
      let anchorId: string | null = null;
      if (state.selectionAnchorId && orderedVisibleIds.includes(state.selectionAnchorId)) {
        anchorId = state.selectionAnchorId;
      } else if (state.selectedElementId && orderedVisibleIds.includes(state.selectedElementId)) {
        anchorId = state.selectedElementId;
      } else {
        for (let i = state.selectedElementIds.length - 1; i >= 0; i--) {
          if (orderedVisibleIds.includes(state.selectedElementIds[i])) {
            anchorId = state.selectedElementIds[i];
            break;
          }
        }
      }

      if (!anchorId) {
        set({
          selectedGroupId: null,
          selectedGroupIds: [],
          selectedElementIds: [targetId],
          selectedElementId: targetId,
          selectionAnchorId: targetId,
        });
        return;
      }

      const anchorIdx = orderedVisibleIds.indexOf(anchorId);
      const lo = Math.min(anchorIdx, targetIdx);
      const hi = Math.max(anchorIdx, targetIdx);
      const rangeIds = orderedVisibleIds.slice(lo, hi + 1);

      let nextIds: string[];
      if (opts?.additive) {
        const baseSet = new Set(state.selectedElementIds);
        nextIds = [...state.selectedElementIds];
        for (const rid of rangeIds) {
          if (!baseSet.has(rid)) {
            baseSet.add(rid);
            nextIds.push(rid);
          }
        }
      } else {
        nextIds = rangeIds;
      }

      set({
        selectedGroupId: null,
        selectedGroupIds: [],
        selectedElementIds: nextIds,
        selectedElementId: targetId,
        selectionAnchorId: anchorId,
      });
    },

    setSelectedGroup: (groupId) => {
      if (!groupId) {
        set({
          selectedGroupId: null,
          selectedGroupIds: [],
          selectedElementIds: [],
          selectedElementId: null,
          selectionAnchorId: null,
        });
        return;
      }
      const eff = resolveEffectiveGroups(get().blueprint, get().studioState);
      if (!eff.groups[groupId]) return;
      set({
        selectedGroupId: groupId,
        selectedGroupIds: [groupId],
        selectedElementIds: collectAllGroupMemberIds(groupId, eff.groups),
        selectedElementId: null,
        selectionAnchorId: null,
      });
    },

    toggleSelectGroup: (groupId) => {
      const state = get();
      const eff = resolveEffectiveGroups(state.blueprint, state.studioState);
      if (!eff.groups[groupId]) return;
      const baseGroupIds =
        state.selectedGroupIds.length > 0
          ? state.selectedGroupIds
          : state.selectedGroupId
            ? [state.selectedGroupId]
            : [];
      const exists = baseGroupIds.includes(groupId);
      const nextGroupIds = exists
        ? baseGroupIds.filter((gid) => gid !== groupId)
        : [...baseGroupIds, groupId];
      if (nextGroupIds.length === 0) {
        set({
          selectedGroupId: null,
          selectedGroupIds: [],
          selectedElementIds: [],
          selectedElementId: null,
          selectionAnchorId: null,
        });
        return;
      }
      const memberUnion = Array.from(
        new Set(nextGroupIds.flatMap((gid) => collectAllGroupMemberIds(gid, eff.groups))),
      );
      set({
        selectedGroupIds: nextGroupIds,
        selectedGroupId: nextGroupIds.length === 1 ? nextGroupIds[0] : null,
        selectedElementIds: memberUnion,
        selectedElementId: null,
        selectionAnchorId: null,
      });
    },

    selectGroupRange: (targetGroupId, orderedGroupIds) => {
      const targetIdx = orderedGroupIds.indexOf(targetGroupId);
      if (targetIdx === -1) {
        get().setSelectedGroup(targetGroupId);
        return;
      }
      const state = get();
      const eff = resolveEffectiveGroups(state.blueprint, state.studioState);
      const baseGroupIds =
        state.selectedGroupIds.length > 0
          ? state.selectedGroupIds
          : state.selectedGroupId
            ? [state.selectedGroupId]
            : [];
      let anchorGid: string | null = null;
      for (let i = baseGroupIds.length - 1; i >= 0; i--) {
        if (orderedGroupIds.includes(baseGroupIds[i])) {
          anchorGid = baseGroupIds[i];
          break;
        }
      }
      if (!anchorGid) {
        get().setSelectedGroup(targetGroupId);
        return;
      }
      const anchorIdx = orderedGroupIds.indexOf(anchorGid);
      const lo = Math.min(anchorIdx, targetIdx);
      const hi = Math.max(anchorIdx, targetIdx);
      const nextGroupIds = orderedGroupIds
        .slice(lo, hi + 1)
        .filter((gid) => Boolean(eff.groups[gid]));
      if (nextGroupIds.length === 0) return;
      const memberUnion = Array.from(
        new Set(nextGroupIds.flatMap((gid) => collectAllGroupMemberIds(gid, eff.groups))),
      );
      set({
        selectedGroupIds: nextGroupIds,
        selectedGroupId: nextGroupIds.length === 1 ? nextGroupIds[0] : null,
        selectedElementIds: memberUnion,
        selectedElementId: null,
        selectionAnchorId: null,
      });
    },

    clearSelection: () =>
      set((state) => ({
        selectedElementId: null,
        selectedElementIds: [],
        selectionAnchorId: null,
        selectedGroupId: null,
        selectedGroupIds: [],
        clearSelectionSeq: state.clearSelectionSeq + 1,
      })),

    setHoveredElement: (id) => set({ hoveredElementId: id }),

    applyElementOverride: (elementId, patch, opts) => {
      commitStudioState(
        (current) => {
          const existing = current.elementOverrides[elementId] ?? {};
          const merged: ElementOverride = { ...existing, ...patch };
          const cleaned = cleanOverrideObject(merged);
          const nextOverrides = { ...current.elementOverrides };
          if (cleaned) {
            nextOverrides[elementId] = cleaned;
          } else {
            delete nextOverrides[elementId];
          }
          return { ...current, elementOverrides: nextOverrides };
        },
        { recordHistory: opts?.recordHistory ?? true },
      );
    },

    patchElementsParams: (elementIds, patch, opts) => {
      const uniqueIds = Array.from(new Set(elementIds.filter(Boolean)));
      if (uniqueIds.length === 0) return;
      commitStudioState(
        (current) => {
          const nextOverrides = { ...current.elementOverrides };
          for (const elementId of uniqueIds) {
            const existing = nextOverrides[elementId] ?? {};
            if (existing.deleted) continue;

            let nextParamsPatch: Record<string, unknown> | undefined;
            if (patch === null) {
              nextParamsPatch = undefined;
            } else {
              const mergedParams: Record<string, unknown> = {
                ...(existing.paramsPatch ?? {}),
                ...patch,
              };
              if (opts?.resetKeys) {
                for (const key of opts.resetKeys) {
                  delete mergedParams[key];
                }
              }
              nextParamsPatch = Object.keys(mergedParams).length > 0 ? mergedParams : undefined;
            }

            const merged: ElementOverride = {
              ...existing,
              paramsPatch: nextParamsPatch,
              ...(opts?.clearCustomMaterial ? { customMaterial: undefined } : {}),
            };
            const cleaned = cleanOverrideObject(merged);
            if (cleaned) {
              nextOverrides[elementId] = cleaned;
            } else {
              delete nextOverrides[elementId];
            }
          }
          return { ...current, elementOverrides: nextOverrides };
        },
        { recordHistory: opts?.recordHistory ?? true },
      );
    },

    setElementEffectiveTransform: (elementId, transform, opts) => {
      const base = findBaseElement(elementId);
      if (!base) return;
      const patch: Partial<ElementOverride> = {};

      if (transform.position) {
        patch.positionDelta = [
          round4(transform.position[0] - base.position[0]),
          round4(transform.position[1] - base.position[1]),
          round4(transform.position[2] - base.position[2]),
        ];
      }
      if (transform.rotation) {
        patch.rotationDelta = [
          round4(transform.rotation[0] - base.rotation[0]),
          round4(transform.rotation[1] - base.rotation[1]),
          round4(transform.rotation[2] - base.rotation[2]),
        ];
      }
      if (transform.scale) {
        const sx = Math.abs(base.scale[0]) > 1e-6 ? base.scale[0] : 1;
        const sy = Math.abs(base.scale[1]) > 1e-6 ? base.scale[1] : 1;
        const sz = Math.abs(base.scale[2]) > 1e-6 ? base.scale[2] : 1;
        patch.scaleMult = [
          round4(Math.max(0.05, transform.scale[0] / sx)),
          round4(Math.max(0.05, transform.scale[1] / sy)),
          round4(Math.max(0.05, transform.scale[2] / sz)),
        ];
      }

      get().applyElementOverride(elementId, patch, opts);
    },

    resetElementTransform: (elementId) => {
      get().applyElementOverride(elementId, {
        positionDelta: undefined,
        rotationDelta: undefined,
        scaleMult: undefined,
      });
    },

    resetElementTransformAxis: (elementId, field, axis) => {
      const st = get().studioState;
      if (!st) return;
      const existing = st.elementOverrides[elementId];
      const defaultAxisVal = field === 'scaleMult' ? 1 : 0;
      const currentVec: Vec3 = existing?.[field]
        ? [existing[field]![0], existing[field]![1], existing[field]![2]]
        : field === 'scaleMult'
          ? [1, 1, 1]
          : [0, 0, 0];
      if (Math.abs(currentVec[axis] - defaultAxisVal) < 1e-4) return;
      currentVec[axis] = defaultAxisVal;
      get().applyElementOverride(elementId, { [field]: currentVec });
    },

    resetElementOverrideField: (elementId, field) => {
      const st = get().studioState;
      if (!st) return;
      const existing = st.elementOverrides[elementId];
      if (!existing || existing[field] === undefined) return;
      get().applyElementOverride(elementId, { [field]: undefined });
    },

    toggleElementVisibility: (elementId) => {
      const currentHidden = Boolean(get().studioState?.elementOverrides[elementId]?.hidden);
      get().applyElementOverride(elementId, { hidden: !currentHidden });
    },

    deleteElement: (elementId) => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return;

      const isBlueprintElement = bp.elements.some((e) => e.id === elementId);
      commitStudioState((current) => {
        const nextOverrides = { ...current.elementOverrides };
        const nextGroups = pruneIdsFromGroups(current.groups ?? {}, new Set([elementId]));
        if (isBlueprintElement) {
          nextOverrides[elementId] = { ...(nextOverrides[elementId] ?? {}), deleted: true };
          return { ...current, elementOverrides: nextOverrides, groups: nextGroups };
        }
        delete nextOverrides[elementId];
        return {
          ...current,
          elementOverrides: nextOverrides,
          groups: nextGroups,
          userAddedElements: current.userAddedElements.filter((e) => e.id !== elementId),
        };
      });

      const state = get();
      const effAfter = resolveEffectiveGroups(state.blueprint, state.studioState);
      const nextSelIds = state.selectedElementIds.filter((id) => id !== elementId);
      const nextGrpIds =
        state.selectedGroupIds.length > 0
          ? state.selectedGroupIds.filter((gid) => Boolean(effAfter.groups[gid]))
          : state.selectedGroupId && effAfter.groups[state.selectedGroupId]
            ? [state.selectedGroupId]
            : [];
      const nextGrpId = nextGrpIds.length === 1 ? nextGrpIds[0] : null;
      const nextPrimary =
        nextGrpIds.length > 0
          ? null
          : nextSelIds.length > 0
            ? nextSelIds[nextSelIds.length - 1]
            : null;
      set({
        selectedGroupId: nextGrpId,
        selectedGroupIds: nextGrpIds,
        selectedElementIds:
          nextGrpIds.length > 0
            ? Array.from(
                new Set(
                  nextGrpIds.flatMap((gid) =>
                    collectAllGroupMemberIds(gid, effAfter.groups),
                  ),
                ),
              )
            : nextSelIds,
        selectedElementId: nextPrimary,
        selectionAnchorId:
          state.selectionAnchorId === elementId ? nextPrimary : state.selectionAnchorId,
        ...(state.hoveredElementId === elementId ? { hoveredElementId: null } : {}),
      });
    },

    duplicateElement: (elementId) => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return null;

      const merged = mergeBlueprintWithStudioState(bp, st);
      const source = merged.elements.find((e) => e.id === elementId && !e.isDeleted);
      if (!source) return null;

      const existingIds = new Set<string>([
        ...bp.elements.map((e) => e.id),
        ...st.userAddedElements.map((e) => e.id),
      ]);
      const newId = generateUniqueElementId(`${source.id}-copy`, existingIds);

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

      commitStudioState((current) => {
        const nextOverrides = customMaterial
          ? {
              ...current.elementOverrides,
              [newId]: { customMaterial: cloneState(customMaterial) },
            }
          : current.elementOverrides;
        return {
          ...current,
          userAddedElements: [...current.userAddedElements, cloned],
          elementOverrides: nextOverrides,
        };
      });

      set({
        selectedElementId: newId,
        selectedElementIds: [newId],
        selectionAnchorId: newId,
        selectedGroupId: null,
        selectedGroupIds: [],
      });
      return newId;
    },

    addUserElement: (input) => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return null;

      const existingIds = new Set<string>([
        ...bp.elements.map((e) => e.id),
        ...st.userAddedElements.map((e) => e.id),
      ]);
      const uniqueId = generateUniqueElementId(input.id || input.type, existingIds);
      const parsed = BlueprintElementSchema.parse({
        ...input,
        id: uniqueId,
      });

      commitStudioState((current) => ({
        ...current,
        userAddedElements: [...current.userAddedElements, parsed],
      }));

      set({
        selectedElementId: parsed.id,
        selectedElementIds: [parsed.id],
        selectionAnchorId: parsed.id,
        selectedGroupId: null,
        selectedGroupIds: [],
      });
      return parsed.id;
    },

    convertElementToPolygonMesh: (elementId) => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return null;

      const merged = mergeBlueprintWithStudioState(bp, st);
      const source = merged.elements.find((e) => e.id === elementId && !e.isDeleted);
      if (!source) return null;

      if (
        source.type === 'polygon_mesh' ||
        source.type === 'water_surface' ||
        source.type === 'energy_vfx' ||
        source.type === 'light_glow' ||
        source.type === 'particle_vfx' ||
        source.type === 'glb_mesh' ||
        source.type === 'foliage_scatter'
      ) {
        get().pushToast(
          'warning',
          'Этот тип элемента нельзя конвертировать в полигоны',
        );
        return null;
      }

      // Build local-space geometry (zero TRS, keeping deform & detailLevel)
      const dummyMaterials = new Map<MaterialSlotName, THREE.MeshStandardMaterial>();
      const localObj = buildElementObject(
        {
          ...source,
          effectivePosition: [0, 0, 0],
          effectiveRotation: [0, 0, 0],
          effectiveScale: [1, 1, 1],
        },
        {
          detailLevel: merged.detailLevel,
          palette: merged.palette,
          materialOverrides: merged.materialOverrides,
          materials: {
            getMaterial: (slot) => {
              let mat = dummyMaterials.get(slot);
              if (!mat) {
                mat = new THREE.MeshStandardMaterial();
                mat.userData.slot = slot;
                dummyMaterials.set(slot, mat);
              }
              return mat;
            },
          },
        },
      );

      const primarySlot = getPrimaryMaterialSlot(source) ?? 'wall';
      const polyParams = extractPolygonMeshDataFromObject(localObj, primarySlot, 5000);
      disposeObject3D(localObj);
      for (const m of dummyMaterials.values()) m.dispose();

      if (!polyParams) {
        get().pushToast(
          'warning',
          'Слишком сложная геометрия (> 5000 граней) или нет полигонов для конвертации',
        );
        return null;
      }

      const existingIds = new Set<string>([
        ...bp.elements.map((e) => e.id),
        ...st.userAddedElements.map((e) => e.id),
      ]);
      const newId = generateUniqueElementId(`${source.id}-poly`, existingIds);

      // Preserve element-local effective TRS and groupId directly so parent/category
      // group transforms are NEVER double-applied and group hierarchy stays intact!
      const rawEl =
        bp.elements.find((e) => e.id === elementId) ??
        st.userAddedElements.find((e) => e.id === elementId);

      const polyElement = BlueprintElementSchema.parse({
        id: newId,
        name: `${source.name} (полигоны)`,
        type: 'polygon_mesh',
        category: source.category,
        minDetail: source.minDetail,
        ...(source.maxDetail !== undefined ? { maxDetail: source.maxDetail } : {}),
        ...(source.groupId ? { groupId: source.groupId } : {}),
        position: [...source.effectivePosition],
        rotation: [...source.effectiveRotation],
        scale: [...source.effectiveScale],
        materialSlot: source.materialSlot ?? primarySlot,
        ...(source.colorOverride ? { colorOverride: source.colorOverride } : {}),
        ...(rawEl?.customMaterial
          ? { customMaterial: cloneState(rawEl.customMaterial) }
          : {}),
        params: polyParams,
      });

      commitStudioState((current) => {
        const nextOverrides: Record<string, ElementOverride> = {
          ...current.elementOverrides,
          [elementId]: {
            ...(current.elementOverrides[elementId] ?? {}),
            deleted: true,
          },
        };
        // Copy ONLY the element's own override customMaterial (never group-inherited material!)
        const ownOverrideMat = current.elementOverrides[elementId]?.customMaterial;
        if (ownOverrideMat && Object.keys(ownOverrideMat).length > 0) {
          nextOverrides[newId] = {
            customMaterial: cloneState(ownOverrideMat),
          };
        }

        // Preserve custom user group membership by replacing elementId -> newId in place
        let nextGroups = current.groups;
        if (
          source.userGroupId &&
          !isCategoryGroupId(source.userGroupId) &&
          current.groups[source.userGroupId]
        ) {
          const grp = current.groups[source.userGroupId];
          if (grp.memberIds.includes(elementId)) {
            nextGroups = {
              ...current.groups,
              [source.userGroupId]: {
                ...grp,
                memberIds: grp.memberIds.map((id) => (id === elementId ? newId : id)),
              },
            };
          }
        }

        return {
          ...current,
          userAddedElements: [...current.userAddedElements, polyElement],
          elementOverrides: nextOverrides,
          groups: nextGroups,
        };
      });

      set({
        selectedElementId: newId,
        selectedElementIds: [newId],
        selectionAnchorId: newId,
        selectedGroupId: null,
        selectedGroupIds: [],
      });
      return newId;
    },

    bakeFoliageScatterToElements: (elementId, opts) => {
      const bp = get().blueprint;
      const st = get().studioState;
      if (!bp || !st) return null;

      const merged = mergeBlueprintWithStudioState(bp, st);
      const source = merged.elements.find(
        (e) => e.id === elementId && !e.isDeleted && e.type === 'foliage_scatter',
      );
      if (!source) return null;

      const parsedParams: FoliageScatterParams = FoliageScatterParamsSchema.parse(
        source.params ?? {},
      );
      const liveBoxes = get().sceneController?.getGroundExclusionBoxes?.();
      const rootExclusionBoxes = resolveEffectiveExclusionBoxes(
        parsedParams,
        bp.footprint,
        liveBoxes && liveBoxes.length > 0
          ? liveBoxes
          : estimateGroundExclusionBoxes(merged.elements, bp.footprint),
      );

      // Compose full ancestor group chain + scatter element TRS (matches SceneManager 1-to-1)
      const scatterMatrix = composeElementBuildingMatrix(source, merged.groups);
      const localExclusionBoxes = transformExclusionBoxesToLocalSpace(
        rootExclusionBoxes,
        scatterMatrix,
        parsedParams.groundY,
      );

      const plan = computeFoliageScatterPlacements(
        parsedParams,
        bp.footprint,
        localExclusionBoxes,
        merged.detailLevel,
      );

      if (plan.trees.length === 0 && plan.bushes.length === 0) {
        get().pushToast(
          'warning',
          'Нет деревьев или кустов для запекания — увеличьте плотность',
        );
        return null;
      }

      const worldPos = new THREE.Vector3();
      const worldQuat = new THREE.Quaternion();
      const worldScale = new THREE.Vector3();
      scatterMatrix.decompose(worldPos, worldQuat, worldScale);
      const avgScale =
        (Math.abs(worldScale.x) + Math.abs(worldScale.y) + Math.abs(worldScale.z)) / 3;
      const safeAvgScale = avgScale > 1e-4 ? avgScale : 1;
      const yAxis = new THREE.Vector3(0, 1, 0);
      const localRotQ = new THREE.Quaternion();
      const combinedQ = new THREE.Quaternion();
      const combinedEuler = new THREE.Euler(0, 0, 0, 'XYZ');

      const existingIds = new Set<string>([
        ...bp.elements.map((e) => e.id),
        ...st.userAddedElements.map((e) => e.id),
      ]);
      const newElements: BlueprintElement[] = [];
      const newIds: string[] = [];
      const tmpPos = new THREE.Vector3();

      const round3 = (v: number) => Math.round(v * 1000) / 1000;

      for (let i = 0; i < plan.trees.length; i++) {
        const t = plan.trees[i];
        const id = generateUniqueElementId(`${source.id}-tree`, existingIds);
        existingIds.add(id);
        tmpPos.set(t.x, t.y, t.z).applyMatrix4(scatterMatrix);
        localRotQ.setFromAxisAngle(yAxis, t.rotationY);
        combinedQ.copy(worldQuat).multiply(localRotQ);
        combinedEuler.setFromQuaternion(combinedQ, 'XYZ');
        const height = Math.max(0.55, round3(1.5 * t.scale * safeAvgScale));
        const el = BlueprintElementSchema.parse({
          id,
          name: `Дерево ${i + 1}`,
          type: 'stylized_tree',
          category: 'foliage',
          minDetail: 25,
          position: [round3(tmpPos.x), round3(tmpPos.y), round3(tmpPos.z)],
          rotation: [
            round3(combinedEuler.x),
            round3(combinedEuler.y),
            round3(combinedEuler.z),
          ],
          scale: [1, 1, 1],
          params: {
            height,
            shape: t.shape,
            seed: t.seed,
            leafParticles: true,
            grassTufts: true,
          },
        });
        newElements.push(el);
        newIds.push(id);
      }

      for (let i = 0; i < plan.bushes.length; i++) {
        const b = plan.bushes[i];
        const id = generateUniqueElementId(`${source.id}-bush`, existingIds);
        existingIds.add(id);
        tmpPos.set(b.x, b.y, b.z).applyMatrix4(scatterMatrix);
        localRotQ.setFromAxisAngle(yAxis, b.rotationY);
        combinedQ.copy(worldQuat).multiply(localRotQ);
        combinedEuler.setFromQuaternion(combinedQ, 'XYZ');
        const radius = Math.max(0.14, round3(0.30 * b.scale * safeAvgScale));
        const el = BlueprintElementSchema.parse({
          id,
          name: `Куст ${i + 1}`,
          type: 'stylized_bush',
          category: 'foliage',
          minDetail: 35,
          position: [round3(tmpPos.x), round3(tmpPos.y), round3(tmpPos.z)],
          rotation: [
            round3(combinedEuler.x),
            round3(combinedEuler.y),
            round3(combinedEuler.z),
          ],
          scale: [1, 1, 1],
          params: {
            radius,
            heightScale: b.wallHugging ? 0.72 : 0.78,
            seed: b.seed,
            leafParticles: true,
            grassTufts: false,
          },
        });
        newElements.push(el);
        newIds.push(id);
      }

      let sumX = 0;
      let sumY = 0;
      let sumZ = 0;
      for (const el of newElements) {
        sumX += el.position[0];
        sumY += el.position[1];
        sumZ += el.position[2];
      }
      const pivot: Vec3 = [
        round3(sumX / newElements.length),
        round3(sumY / newElements.length),
        round3(sumZ / newElements.length),
      ];

      const existingGroupIds = new Set(Object.keys(st.groups));
      let groupIdx = 1;
      let groupId = `group-scatter-${groupIdx}`;
      while (existingGroupIds.has(groupId)) {
        groupIdx++;
        groupId = `group-scatter-${groupIdx}`;
      }

      const keepGroundCover =
        opts?.keepGroundCover !== false &&
        (parsedParams.grassDensity > 0 || parsedParams.flowerDensity > 0);

      const newGroup: ElementGroup = {
        id: groupId,
        name: `${source.name} (деревья и кусты)`,
        memberIds: newIds,
        source: 'user',
        pivot,
      };

      commitStudioState((current) => {
        const prevOv = current.elementOverrides[elementId] ?? {};
        const nextScatterOv: ElementOverride = keepGroundCover
          ? {
              ...prevOv,
              paramsPatch: {
                ...(prevOv.paramsPatch ?? {}),
                treeDensity: 0,
                bushDensity: 0,
              },
            }
          : {
              ...prevOv,
              deleted: true,
            };

        return {
          ...current,
          userAddedElements: [...current.userAddedElements, ...newElements],
          elementOverrides: {
            ...current.elementOverrides,
            [elementId]: nextScatterOv,
          },
          groups: {
            ...current.groups,
            [groupId]: newGroup,
          },
        };
      });

      set({
        selectedElementId: null,
        selectedElementIds: [],
        selectionAnchorId: null,
        selectedGroupId: groupId,
        selectedGroupIds: [groupId],
      });
      get().pushToast(
        'success',
        `Запечено в группу: ${plan.trees.length} дер. и ${plan.bushes.length} куст.`,
      );
      return { groupId, elementIds: newIds };
    },
  };
}
