import * as THREE from 'three';
import {
  migrateLegacyMaterialOverride,
  type BlueprintElement,
  type BuildingBlueprint,
  type CustomMaterialOverride,
  type ElementCategory,
  type ElementGroup,
  type StudioState,
  type Vec3,
} from '../types/blueprint';

function round6(n: number): number {
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

function addVec3(a: Vec3, b?: Vec3): Vec3 {
  if (!b) return [a[0], a[1], a[2]];
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export const CATEGORY_GROUP_LABELS: Record<ElementCategory, string> = {
  structure: 'Конструкция',
  opening: 'Проёмы',
  trim: 'Декор',
  support: 'Опоры',
  foliage: 'Растительность',
  prop: 'Пропсы',
};

export function computeGroupCentroid(positions: readonly Vec3[]): Vec3 {
  if (positions.length === 0) return [0, 0, 0];
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (let i = 0; i < positions.length; i++) {
    sx += positions[i][0];
    sy += positions[i][1];
    sz += positions[i][2];
  }
  const inv = 1 / positions.length;
  return [round6(sx * inv), round6(sy * inv), round6(sz * inv)];
}

export interface ElementTransformTRS {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}

export function isGroupIdentityTransform(
  group: Pick<ElementGroup, 'positionDelta' | 'rotationDelta' | 'scaleMult'>,
): boolean {
  const [dx, dy, dz] = group.positionDelta ?? [0, 0, 0];
  const [rx, ry, rz] = group.rotationDelta ?? [0, 0, 0];
  const [sx, sy, sz] = group.scaleMult ?? [1, 1, 1];
  return (
    Math.abs(dx) < 1e-9 &&
    Math.abs(dy) < 1e-9 &&
    Math.abs(dz) < 1e-9 &&
    Math.abs(rx) < 1e-9 &&
    Math.abs(ry) < 1e-9 &&
    Math.abs(rz) < 1e-9 &&
    Math.abs(sx - 1) < 1e-9 &&
    Math.abs(sy - 1) < 1e-9 &&
    Math.abs(sz - 1) < 1e-9
  );
}

/**
 * Composes a member element's local transform inside a single group's pivot transform:
 *   M_world = T(pivot + positionDelta) * R(rotationDelta) * S(scaleMult) * T(-pivot) * M_element
 * Matches Three.js parent-container hierarchy (`groupRoot` -> `pivotOffset` -> `memberGroup`)
 * identically so baking and ungrouping preserve exact 3D placement with zero visual drift.
 */
export function composeGroupElementTransform(
  elTransform: ElementTransformTRS,
  group: Pick<ElementGroup, 'pivot' | 'positionDelta' | 'rotationDelta' | 'scaleMult'>,
): ElementTransformTRS {
  if (isGroupIdentityTransform(group)) {
    return {
      position: [...elTransform.position] as Vec3,
      rotation: [...elTransform.rotation] as Vec3,
      scale: [...elTransform.scale] as Vec3,
    };
  }

  const [px, py, pz] = group.pivot ?? [0, 0, 0];
  const [dx, dy, dz] = group.positionDelta ?? [0, 0, 0];
  const [rx, ry, rz] = group.rotationDelta ?? [0, 0, 0];
  const [sx, sy, sz] = group.scaleMult ?? [1, 1, 1];

  const groupRootMatrix = new THREE.Matrix4().compose(
    new THREE.Vector3(px + dx, py + dy, pz + dz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ')),
    new THREE.Vector3(sx, sy, sz),
  );
  const offsetMatrix = new THREE.Matrix4().makeTranslation(-px, -py, -pz);
  const elMatrix = new THREE.Matrix4().compose(
    new THREE.Vector3(elTransform.position[0], elTransform.position[1], elTransform.position[2]),
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        elTransform.rotation[0],
        elTransform.rotation[1],
        elTransform.rotation[2],
        'XYZ',
      ),
    ),
    new THREE.Vector3(elTransform.scale[0], elTransform.scale[1], elTransform.scale[2]),
  );

  const combined = new THREE.Matrix4()
    .multiplyMatrices(groupRootMatrix, offsetMatrix)
    .multiply(elMatrix);

  const outPos = new THREE.Vector3();
  const outQuat = new THREE.Quaternion();
  const outScale = new THREE.Vector3();
  combined.decompose(outPos, outQuat, outScale);
  const outEuler = new THREE.Euler().setFromQuaternion(outQuat, 'XYZ');

  return {
    position: [round6(outPos.x), round6(outPos.y), round6(outPos.z)],
    rotation: [round6(outEuler.x), round6(outEuler.y), round6(outEuler.z)],
    scale: [round6(outScale.x), round6(outScale.y), round6(outScale.z)],
  };
}

/**
 * Composes an element's transform through a nested chain of ancestor groups
 * ordered outermost -> innermost (e.g. `[categoryGroup, customSubgroup]`).
 * Matches the nested Three.js scene graph identically:
 *   M_world = M(chain[0]) * M(chain[1]) * ... * M(chain[k]) * M_element
 */
export function composeGroupChainElementTransform(
  elTransform: ElementTransformTRS,
  chainOutermostToInnermost: readonly Pick<
    ElementGroup,
    'pivot' | 'positionDelta' | 'rotationDelta' | 'scaleMult'
  >[],
): ElementTransformTRS {
  let current: ElementTransformTRS = {
    position: [...elTransform.position] as Vec3,
    rotation: [...elTransform.rotation] as Vec3,
    scale: [...elTransform.scale] as Vec3,
  };
  for (let i = chainOutermostToInnermost.length - 1; i >= 0; i--) {
    current = composeGroupElementTransform(current, chainOutermostToInnermost[i]);
  }
  return current;
}

function buildGroupMatrix(
  group: Pick<ElementGroup, 'pivot' | 'positionDelta' | 'rotationDelta' | 'scaleMult'>,
): THREE.Matrix4 {
  const [px, py, pz] = group.pivot ?? [0, 0, 0];
  const [dx, dy, dz] = group.positionDelta ?? [0, 0, 0];
  const [rx, ry, rz] = group.rotationDelta ?? [0, 0, 0];
  const [sx, sy, sz] = group.scaleMult ?? [1, 1, 1];
  const root = new THREE.Matrix4().compose(
    new THREE.Vector3(px + dx, py + dy, pz + dz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ')),
    new THREE.Vector3(sx, sy, sz),
  );
  const offset = new THREE.Matrix4().makeTranslation(-px, -py, -pz);
  return new THREE.Matrix4().multiplyMatrices(root, offset);
}

/**
 * Folds a chain of ancestor group transforms (`outermost -> innermost`) directly into
 * `childGroup`'s transform delta while keeping `childGroup.pivot` intact so that:
 *   M(childGroup') === M(chain[0]) * ... * M(chain[k]) * M(childGroup)
 * Guarantees zero visual jump when reparenting nested groups or ungrouping a parent
 * over a child category group.
 */
export function composeAncestorChainIntoGroupTransform(
  childGroup: Pick<ElementGroup, 'pivot' | 'positionDelta' | 'rotationDelta' | 'scaleMult'>,
  chainOutermostToInnermost: readonly Pick<
    ElementGroup,
    'pivot' | 'positionDelta' | 'rotationDelta' | 'scaleMult'
  >[],
): Pick<ElementGroup, 'positionDelta' | 'rotationDelta' | 'scaleMult'> {
  if (
    chainOutermostToInnermost.length === 0 ||
    chainOutermostToInnermost.every((g) => isGroupIdentityTransform(g))
  ) {
    return {
      ...(childGroup.positionDelta ? { positionDelta: [...childGroup.positionDelta] as Vec3 } : {}),
      ...(childGroup.rotationDelta ? { rotationDelta: [...childGroup.rotationDelta] as Vec3 } : {}),
      ...(childGroup.scaleMult ? { scaleMult: [...childGroup.scaleMult] as Vec3 } : {}),
    };
  }

  const combined = new THREE.Matrix4();
  for (let i = 0; i < chainOutermostToInnermost.length; i++) {
    combined.multiply(buildGroupMatrix(chainOutermostToInnermost[i]));
  }
  combined.multiply(buildGroupMatrix(childGroup));

  const [px, py, pz] = childGroup.pivot ?? [0, 0, 0];
  const withPivot = new THREE.Matrix4().multiplyMatrices(
    combined,
    new THREE.Matrix4().makeTranslation(px, py, pz),
  );

  const outPos = new THREE.Vector3();
  const outQuat = new THREE.Quaternion();
  const outScale = new THREE.Vector3();
  withPivot.decompose(outPos, outQuat, outScale);
  const outEuler = new THREE.Euler().setFromQuaternion(outQuat, 'XYZ');

  return {
    positionDelta: [round6(outPos.x - px), round6(outPos.y - py), round6(outPos.z - pz)],
    rotationDelta: [round6(outEuler.x), round6(outEuler.y), round6(outEuler.z)],
    scaleMult: [
      round6(Math.max(0.05, outScale.x)),
      round6(Math.max(0.05, outScale.y)),
      round6(Math.max(0.05, outScale.z)),
    ],
  };
}

/**
 * Converts a desired world TRS into local TRS inside a target ancestor group chain so that
 * `composeGroupChainElementTransform(local, targetChain) === worldTRS` with zero visual drift.
 */
export function decomposeWorldTransformIntoGroupChain(
  worldTRS: ElementTransformTRS,
  targetChainOutermostToInnermost: readonly Pick<
    ElementGroup,
    'pivot' | 'positionDelta' | 'rotationDelta' | 'scaleMult'
  >[],
): ElementTransformTRS {
  if (
    targetChainOutermostToInnermost.length === 0 ||
    targetChainOutermostToInnermost.every((g) => isGroupIdentityTransform(g))
  ) {
    return {
      position: [...worldTRS.position] as Vec3,
      rotation: [...worldTRS.rotation] as Vec3,
      scale: [...worldTRS.scale] as Vec3,
    };
  }

  const parentMat = new THREE.Matrix4();
  for (let i = 0; i < targetChainOutermostToInnermost.length; i++) {
    parentMat.multiply(buildGroupMatrix(targetChainOutermostToInnermost[i]));
  }
  const det = parentMat.determinant();
  if (Math.abs(det) < 1e-10) {
    return {
      position: [...worldTRS.position] as Vec3,
      rotation: [...worldTRS.rotation] as Vec3,
      scale: [...worldTRS.scale] as Vec3,
    };
  }
  const invParent = parentMat.clone().invert();
  const worldMat = new THREE.Matrix4().compose(
    new THREE.Vector3(worldTRS.position[0], worldTRS.position[1], worldTRS.position[2]),
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(worldTRS.rotation[0], worldTRS.rotation[1], worldTRS.rotation[2], 'XYZ'),
    ),
    new THREE.Vector3(worldTRS.scale[0], worldTRS.scale[1], worldTRS.scale[2]),
  );
  const localMat = new THREE.Matrix4().multiplyMatrices(invParent, worldMat);

  const outPos = new THREE.Vector3();
  const outQuat = new THREE.Quaternion();
  const outScale = new THREE.Vector3();
  localMat.decompose(outPos, outQuat, outScale);
  const outEuler = new THREE.Euler().setFromQuaternion(outQuat, 'XYZ');

  return {
    position: [round6(outPos.x), round6(outPos.y), round6(outPos.z)],
    rotation: [round6(outEuler.x), round6(outEuler.y), round6(outEuler.z)],
    scale: [round6(outScale.x), round6(outScale.y), round6(outScale.z)],
  };
}

function mergeNestedLayerObject<T extends Record<string, unknown>>(
  base: T | undefined,
  top: T | undefined,
): T | undefined {
  if (!base && !top) return undefined;
  const out: Record<string, unknown> = {};
  if (base) {
    for (const [k, v] of Object.entries(base)) {
      if (v !== undefined) out[k] = v;
    }
  }
  if (top) {
    for (const [k, v] of Object.entries(top)) {
      if (v !== undefined) out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? (out as T) : undefined;
}

/**
 * Merges a group-level `CustomMaterialOverride` underneath an individual element's
 * `CustomMaterialOverride`. Defined keys on `top` always override `base`, and the
 * nested 3-layer configs (`colorLayer`, `pbrLayer`, `stylizedLayer`) deep-merge cleanly.
 */
export function mergeCustomMaterialOverrides(
  base?: CustomMaterialOverride,
  top?: CustomMaterialOverride,
): CustomMaterialOverride | undefined {
  if (!base && !top) return undefined;
  const baseHasLayered = Boolean(base && (base.colorLayer || base.pbrLayer || base.stylizedLayer));
  const topHasLayered = Boolean(top && (top.colorLayer || top.pbrLayer || top.stylizedLayer));
  const effectiveBase =
    base && !baseHasLayered && topHasLayered ? migrateLegacyMaterialOverride(base) : base;
  const effectiveTop =
    top && !topHasLayered && baseHasLayered ? migrateLegacyMaterialOverride(top) : top;

  const merged: Record<string, unknown> = {};
  if (effectiveBase) {
    for (const [k, v] of Object.entries(effectiveBase)) {
      if (v !== undefined && k !== 'colorLayer' && k !== 'pbrLayer' && k !== 'stylizedLayer') {
        merged[k] = v;
      }
    }
  }
  if (effectiveTop) {
    for (const [k, v] of Object.entries(effectiveTop)) {
      if (v !== undefined && k !== 'colorLayer' && k !== 'pbrLayer' && k !== 'stylizedLayer') {
        merged[k] = v;
      }
    }
  }

  const colorLayer = mergeNestedLayerObject(
    effectiveBase?.colorLayer as Record<string, unknown> | undefined,
    effectiveTop?.colorLayer as Record<string, unknown> | undefined,
  );
  if (colorLayer) merged.colorLayer = colorLayer;

  const pbrLayer = mergeNestedLayerObject(
    effectiveBase?.pbrLayer as Record<string, unknown> | undefined,
    effectiveTop?.pbrLayer as Record<string, unknown> | undefined,
  );
  if (pbrLayer) merged.pbrLayer = pbrLayer;

  const stylizedLayer = mergeNestedLayerObject(
    effectiveBase?.stylizedLayer as Record<string, unknown> | undefined,
    effectiveTop?.stylizedLayer as Record<string, unknown> | undefined,
  );
  if (stylizedLayer) merged.stylizedLayer = stylizedLayer;

  return Object.keys(merged).length > 0 ? (merged as CustomMaterialOverride) : undefined;
}

export function mergeGroupChainMaterials(
  chainOutermostToInnermost: readonly Pick<ElementGroup, 'customMaterial'>[],
  elementMaterial?: CustomMaterialOverride,
): CustomMaterialOverride | undefined {
  let acc: CustomMaterialOverride | undefined;
  for (let i = 0; i < chainOutermostToInnermost.length; i++) {
    acc = mergeCustomMaterialOverrides(acc, chainOutermostToInnermost[i].customMaterial);
  }
  return mergeCustomMaterialOverrides(acc, elementMaterial);
}

// ============================================================================
// Hierarchical Effective Groups (Auto-Categories + Custom Groups & Subgroups)
// ============================================================================

export function getCategoryDescriptorForElement(
  el: Pick<BlueprintElement, 'groupId' | 'category'>,
  effectiveCategory: ElementCategory,
  useBlueprintGroupIds: boolean,
): { id: string; defaultName: string; categoryKey: string } {
  if (useBlueprintGroupIds && el.groupId) {
    return {
      id: `cat:grp:${el.groupId}`,
      defaultName: el.groupId,
      categoryKey: `grp:${el.groupId}`,
    };
  }
  return {
    id: `cat:type:${effectiveCategory}`,
    defaultName: CATEGORY_GROUP_LABELS[effectiveCategory],
    categoryKey: `type:${effectiveCategory}`,
  };
}

export function parseDefaultCategoryDescriptor(
  groupId: string,
): { defaultName: string; categoryKey: string } | null {
  if (groupId.startsWith('cat:grp:')) {
    const raw = groupId.slice('cat:grp:'.length);
    if (!raw) return null;
    return { defaultName: raw, categoryKey: `grp:${raw}` };
  }
  if (groupId.startsWith('cat:type:')) {
    const raw = groupId.slice('cat:type:'.length) as ElementCategory;
    if (raw in CATEGORY_GROUP_LABELS) {
      return { defaultName: CATEGORY_GROUP_LABELS[raw], categoryKey: `type:${raw}` };
    }
  }
  return null;
}

export function isCategoryGroupId(groupId: string): boolean {
  return groupId.startsWith('cat:grp:') || groupId.startsWith('cat:type:');
}

export function getGroupAncestorChainIds(
  groupId: string,
  groups: Record<string, ElementGroup>,
): string[] {
  const chain: string[] = [];
  const visited = new Set<string>();
  let curr: string | undefined = groupId;
  while (curr && groups[curr] && !visited.has(curr)) {
    visited.add(curr);
    chain.push(curr);
    curr = groups[curr].parentGroupId;
  }
  chain.reverse();
  return chain;
}

export function getGroupAncestorChain(
  groupId: string,
  groups: Record<string, ElementGroup>,
): ElementGroup[] {
  return getGroupAncestorChainIds(groupId, groups)
    .map((id) => groups[id])
    .filter((g): g is ElementGroup => Boolean(g));
}

export function getElementGroupChainIds(
  elementId: string,
  elementImmediateGroup: ReadonlyMap<string, string>,
  groups: Record<string, ElementGroup>,
): string[] {
  const imm = elementImmediateGroup.get(elementId);
  if (!imm || !groups[imm]) return [];
  return getGroupAncestorChainIds(imm, groups);
}

export function collectChildGroupMap(
  groups: Record<string, ElementGroup>,
): Map<string, string[]> {
  const children = new Map<string, string[]>();
  for (const grp of Object.values(groups)) {
    if (grp.parentGroupId && groups[grp.parentGroupId]) {
      const list = children.get(grp.parentGroupId);
      if (list) list.push(grp.id);
      else children.set(grp.parentGroupId, [grp.id]);
    }
  }
  return children;
}

export function collectDescendantGroupIds(
  groupId: string,
  groups: Record<string, ElementGroup>,
): string[] {
  const childMap = collectChildGroupMap(groups);
  const out: string[] = [];
  const visited = new Set<string>([groupId]);
  const stack = [...(childMap.get(groupId) ?? [])];
  while (stack.length > 0) {
    const next = stack.shift()!;
    if (visited.has(next)) continue;
    visited.add(next);
    out.push(next);
    const grandChildren = childMap.get(next);
    if (grandChildren) stack.push(...grandChildren);
  }
  return out;
}

export function collectAllGroupMemberIds(
  groupId: string,
  groups: Record<string, ElementGroup>,
): string[] {
  const root = groups[groupId];
  if (!root) return [];
  const childMap = collectChildGroupMap(groups);
  const seen = new Set<string>();
  const out: string[] = [];
  const visitedGroups = new Set<string>();

  const visit = (gid: string) => {
    if (visitedGroups.has(gid)) return;
    visitedGroups.add(gid);
    const grp = groups[gid];
    if (!grp) return;
    const kids = childMap.get(gid);
    if (kids) {
      for (const kid of kids) visit(kid);
    }
    for (const mid of grp.memberIds) {
      if (!seen.has(mid)) {
        seen.add(mid);
        out.push(mid);
      }
    }
  };

  visit(groupId);
  return out;
}

export function findLowestCommonAncestorGroup(
  chains: readonly (readonly string[])[],
): string | undefined {
  if (chains.length === 0) return undefined;
  const first = chains[0];
  let common: string | undefined;
  for (let depth = 0; depth < first.length; depth++) {
    const candidate = first[depth];
    if (chains.every((c) => c.length > depth && c[depth] === candidate)) {
      common = candidate;
    } else {
      break;
    }
  }
  return common;
}

export interface ResolvedEffectiveGroups {
  groups: Record<string, ElementGroup>;
  elementImmediateGroup: Map<string, string>;
  defaultCategoryNames: Map<string, string>;
  rootGroupIds: string[];
  childGroupIds: Map<string, string[]>;
}

/**
 * Pure single-source-of-truth resolver combining:
 *  - Auto-created blueprint category groups (`source: 'category'`, derived from `el.groupId`
 *    or `el.category`, merged with any sparse user edits in `studioState.groups`), AND
 *  - User-created custom groups & nested custom subgroups (`source: 'user'`).
 *
 * Untouched categories never pollute `studioState.groups` or `countManualEdits`, yet
 * behave identically to first-class groups across Outliner, 3D gizmos, Materials, and Bake.
 */
export function resolveEffectiveGroups(
  blueprint: BuildingBlueprint | null,
  studioState: StudioState | null,
): ResolvedEffectiveGroups {
  const groups: Record<string, ElementGroup> = {};
  const elementImmediateGroup = new Map<string, string>();
  const defaultCategoryNames = new Map<string, string>();
  const childGroupIds = new Map<string, string[]>();
  const rootGroupIds: string[] = [];

  if (!blueprint || !studioState) {
    return { groups, elementImmediateGroup, defaultCategoryNames, rootGroupIds, childGroupIds };
  }

  const overrides = studioState.elementOverrides ?? {};
  const storedGroups = studioState.groups ?? {};

  // 1. Collect all live elements (blueprint + user-added, excluding deleted)
  const liveById = new Map<
    string,
    { el: BlueprintElement; effectiveCategory: ElementCategory; effectivePos: Vec3 }
  >();
  const liveOrder: string[] = [];

  const registerEl = (el: BlueprintElement) => {
    if (liveById.has(el.id)) return;
    const ov = overrides[el.id];
    if (ov?.deleted) return;
    liveById.set(el.id, {
      el,
      effectiveCategory: ov?.category ?? el.category,
      effectivePos: addVec3(el.position, ov?.positionDelta),
    });
    liveOrder.push(el.id);
  };

  for (const el of blueprint.elements) registerEl(el);
  for (const el of studioState.userAddedElements ?? []) registerEl(el);

  const useBlueprintGroupIds = liveOrder.some((id) => Boolean(liveById.get(id)!.el.groupId));

  // 2. Gather custom user groups (source !== 'category'), preserving live members
  const rawUserGroups = new Map<string, ElementGroup>();
  const claimedByUser = new Map<string, string>();

  for (const grp of Object.values(storedGroups)) {
    if (grp.source === 'category' || isCategoryGroupId(grp.id)) continue;
    const liveMembers: string[] = [];
    for (const mid of grp.memberIds) {
      if (liveById.has(mid) && !claimedByUser.has(mid)) {
        claimedByUser.set(mid, grp.id);
        liveMembers.push(mid);
      }
    }
    rawUserGroups.set(grp.id, {
      ...grp,
      source: 'user',
      memberIds: liveMembers,
    });
  }

  // Keep user groups that have direct live members, a surviving child user subgroup,
  // OR a live auto-category group whose stored parentGroupId points to them (super-groups!).
  const keptUserIds = new Set<string>();
  const activeCatIdsForParentCheck = new Set<string>();
  for (const id of liveOrder) {
    if (claimedByUser.has(id)) continue;
    const info = liveById.get(id)!;
    const desc = getCategoryDescriptorForElement(
      info.el,
      info.effectiveCategory,
      useBlueprintGroupIds,
    );
    activeCatIdsForParentCheck.add(desc.id);
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const [gid, grp] of rawUserGroups.entries()) {
      if (keptUserIds.has(gid)) continue;
      if (grp.memberIds.length > 0) {
        keptUserIds.add(gid);
        changed = true;
        continue;
      }
      // Check if any already-kept user group points to gid as parent
      let hasChild = false;
      for (const kidId of keptUserIds) {
        if (rawUserGroups.get(kidId)?.parentGroupId === gid) {
          hasChild = true;
          break;
        }
      }
      // Check if any live auto-category group points to gid as parent
      if (!hasChild) {
        for (const catId of activeCatIdsForParentCheck) {
          if (storedGroups[catId]?.parentGroupId === gid) {
            hasChild = true;
            break;
          }
        }
      }
      if (hasChild) {
        keptUserIds.add(gid);
        changed = true;
      }
    }
  }

  // 3. Derive auto-category groups from unclaimed live elements + referenced parent categories
  const catOrder: string[] = [];
  const catDirectMembers = new Map<string, string[]>();
  const catMeta = new Map<string, { defaultName: string; categoryKey: string }>();

  const ensureCategory = (id: string, defaultName: string, categoryKey: string) => {
    if (!catMeta.has(id)) {
      catOrder.push(id);
      catMeta.set(id, { defaultName, categoryKey });
      catDirectMembers.set(id, []);
      defaultCategoryNames.set(id, defaultName);
    }
  };

  for (const id of liveOrder) {
    if (claimedByUser.has(id)) continue;
    const info = liveById.get(id)!;
    const desc = getCategoryDescriptorForElement(
      info.el,
      info.effectiveCategory,
      useBlueprintGroupIds,
    );
    ensureCategory(desc.id, desc.defaultName, desc.categoryKey);
    catDirectMembers.get(desc.id)!.push(id);
  }

  // Also ensure any category group referenced as `parentGroupId` by a kept custom subgroup stays alive
  for (const uid of keptUserIds) {
    const ugrp = rawUserGroups.get(uid)!;
    if (ugrp.parentGroupId && isCategoryGroupId(ugrp.parentGroupId)) {
      const parsed = parseDefaultCategoryDescriptor(ugrp.parentGroupId);
      if (parsed) {
        ensureCategory(ugrp.parentGroupId, parsed.defaultName, parsed.categoryKey);
      }
    }
  }

  // 4. Assemble initial group map (categories + kept user groups)
  for (const catId of catOrder) {
    const meta = catMeta.get(catId)!;
    const stored = storedGroups[catId];
    const directMembers = catDirectMembers.get(catId) ?? [];
    groups[catId] = {
      id: catId,
      name: stored?.name ?? meta.defaultName,
      source: 'category',
      categoryKey: meta.categoryKey,
      ...(stored?.parentGroupId ? { parentGroupId: stored.parentGroupId } : {}),
      memberIds: directMembers,
      pivot: stored?.pivot ? ([...stored.pivot] as Vec3) : [0, 0, 0],
      ...(stored?.positionDelta ? { positionDelta: [...stored.positionDelta] as Vec3 } : {}),
      ...(stored?.rotationDelta ? { rotationDelta: [...stored.rotationDelta] as Vec3 } : {}),
      ...(stored?.scaleMult ? { scaleMult: [...stored.scaleMult] as Vec3 } : {}),
      ...(stored?.hidden ? { hidden: true } : {}),
      ...(stored?.customMaterial ? { customMaterial: stored.customMaterial } : {}),
    };
  }

  for (const uid of keptUserIds) {
    const ugrp = rawUserGroups.get(uid)!;
    groups[uid] = { ...ugrp };
  }

  // 5. Sanitize `parentGroupId` (drop missing or cyclic parent links)
  for (const grp of Object.values(groups)) {
    if (!grp.parentGroupId) continue;
    if (!groups[grp.parentGroupId] || grp.parentGroupId === grp.id) {
      delete grp.parentGroupId;
      continue;
    }
    // Cycle check walking up from parentGroupId
    const seen = new Set<string>([grp.id]);
    let cur: string | undefined = grp.parentGroupId;
    while (cur && groups[cur]) {
      if (seen.has(cur)) {
        delete grp.parentGroupId;
        break;
      }
      seen.add(cur);
      cur = groups[cur].parentGroupId;
    }
  }

  // 6. Compute dynamic centroid pivots for untransformed auto-category groups
  for (const catId of catOrder) {
    const grp = groups[catId];
    const stored = storedGroups[catId];
    const hasCustomTransform = stored ? !isGroupIdentityTransform(stored) : false;
    if (!hasCustomTransform) {
      const allIds = collectAllGroupMemberIds(catId, groups);
      const positions: Vec3[] = [];
      for (const mid of allIds) {
        const info = liveById.get(mid);
        if (info) positions.push(info.effectivePos);
      }
      grp.pivot = computeGroupCentroid(positions);
    }
  }

  // 7. Build immediate group map + root/child ordering (top-level user groups first, then categories)
  for (const [mid, uid] of claimedByUser.entries()) {
    if (groups[uid]) elementImmediateGroup.set(mid, uid);
  }
  for (const catId of catOrder) {
    for (const mid of catDirectMembers.get(catId) ?? []) {
      elementImmediateGroup.set(mid, catId);
    }
  }

  for (const uid of keptUserIds) {
    const grp = groups[uid];
    if (!grp.parentGroupId) {
      rootGroupIds.push(uid);
    } else {
      const list = childGroupIds.get(grp.parentGroupId);
      if (list) list.push(uid);
      else childGroupIds.set(grp.parentGroupId, [uid]);
    }
  }
  for (const catId of catOrder) {
    const grp = groups[catId];
    if (!grp.parentGroupId) {
      rootGroupIds.push(catId);
    } else {
      const list = childGroupIds.get(grp.parentGroupId);
      if (list) list.push(catId);
      else childGroupIds.set(grp.parentGroupId, [catId]);
    }
  }

  return {
    groups,
    elementImmediateGroup,
    defaultCategoryNames,
    rootGroupIds,
    childGroupIds,
  };
}
