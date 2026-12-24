import * as THREE from 'three';
import type {
  CustomMaterialOverride,
  ElementGroup,
  Vec3,
} from '../types/blueprint';

function round6(n: number): number {
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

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

/**
 * Composes a member element's local transform inside a user group's pivot transform:
 *   M_world = T(pivot + positionDelta) * R(rotationDelta) * S(scaleMult) * T(-pivot) * M_element
 * Matches Three.js parent-container hierarchy (`groupRoot` -> `pivotOffset` -> `memberGroup`)
 * identically so baking and ungrouping preserve exact 3D placement with zero visual drift.
 */
export function composeGroupElementTransform(
  elTransform: ElementTransformTRS,
  group: Pick<ElementGroup, 'pivot' | 'positionDelta' | 'rotationDelta' | 'scaleMult'>,
): ElementTransformTRS {
  const [px, py, pz] = group.pivot ?? [0, 0, 0];
  const [dx, dy, dz] = group.positionDelta ?? [0, 0, 0];
  const [rx, ry, rz] = group.rotationDelta ?? [0, 0, 0];
  const [sx, sy, sz] = group.scaleMult ?? [1, 1, 1];

  const isIdentityGroup =
    Math.abs(dx) < 1e-9 &&
    Math.abs(dy) < 1e-9 &&
    Math.abs(dz) < 1e-9 &&
    Math.abs(rx) < 1e-9 &&
    Math.abs(ry) < 1e-9 &&
    Math.abs(rz) < 1e-9 &&
    Math.abs(sx - 1) < 1e-9 &&
    Math.abs(sy - 1) < 1e-9 &&
    Math.abs(sz - 1) < 1e-9;

  if (isIdentityGroup) {
    return {
      position: [...elTransform.position] as Vec3,
      rotation: [...elTransform.rotation] as Vec3,
      scale: [...elTransform.scale] as Vec3,
    };
  }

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
 * Merges a group-level `CustomMaterialOverride` underneath an individual element's
 * `CustomMaterialOverride`. Defined keys on `top` always override `base`.
 */
export function mergeCustomMaterialOverrides(
  base?: CustomMaterialOverride,
  top?: CustomMaterialOverride,
): CustomMaterialOverride | undefined {
  if (!base && !top) return undefined;
  const merged: Record<string, unknown> = {};
  if (base) {
    for (const [k, v] of Object.entries(base)) {
      if (v !== undefined) merged[k] = v;
    }
  }
  if (top) {
    for (const [k, v] of Object.entries(top)) {
      if (v !== undefined) merged[k] = v;
    }
  }
  return Object.keys(merged).length > 0 ? (merged as CustomMaterialOverride) : undefined;
}
