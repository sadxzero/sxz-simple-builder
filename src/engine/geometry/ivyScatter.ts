import * as THREE from 'three';
import {
  IvyScatterParamsSchema,
  type IvyScatterParams,
  type IvyTargetSide,
  type IvyTargetZone,
  type MaterialSlotName,
} from '../../types/blueprint';
import { mulberry32 } from './bevelUtils';
import { getSharedLeafDabAlphaMap } from './foliage';
import {
  hasMaterialColorOverrideOrDisabled,
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
  type IvySurfaceTriangleSoup,
  type MaterialOptions,
} from './types';

// ============================================================================
// Constants & Types
// ============================================================================

const SKIP_ELEMENT_TYPES = new Set<string>([
  'foliage_scatter',
  'ivy_scatter',
  'stylized_tree',
  'stylized_bush',
  'flower_bed',
  'water_surface',
  'particle_vfx',
  'light_glow',
  'energy_vfx',
]);

const MAX_EXTRACTED_TRIANGLES = 80_000;
const MAX_TOTAL_LEAVES = 4_200;
const MAX_TOTAL_FLOWERS = 420;

export interface IvyNode {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  radius: number;
  progress: number;
  hanging: boolean;
}

export interface IvyStrand {
  nodes: IvyNode[];
  isBranch: boolean;
  seed: number;
}

export interface IvyLeafInstance {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  scale: number;
  roll: number;
  pitchTilt: number;
  yawTilt: number;
  seedX: number;
  seedY: number;
  heightFrac: number;
  tint: number;
}

export interface IvyFlowerInstance {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  scale: number;
  colorIndex: number;
}

export interface IvyGrowthPlan {
  strands: IvyStrand[];
  leaves: IvyLeafInstance[];
  flowers: IvyFlowerInstance[];
  candidateTriangleCount: number;
  seedTriangleCount: number;
}

// ============================================================================
// 1. Fast Building Triangle Soup Extraction (Building-Root Space)
// ============================================================================

function findAncestorGroupId(obj: THREE.Object3D, stopAt: THREE.Object3D): string {
  let cur: THREE.Object3D | null = obj;
  while (cur && cur !== stopAt) {
    const gid = cur.userData?.userGroupId;
    if (typeof gid === 'string' && gid.length > 0) return gid;
    cur = cur.parent;
  }
  return '';
}

function findElementType(obj: THREE.Object3D, stopAt: THREE.Object3D): string {
  let cur: THREE.Object3D | null = obj;
  while (cur && cur !== stopAt) {
    const et = cur.userData?.elementType;
    if (typeof et === 'string' && et.length > 0) return et;
    cur = cur.parent;
  }
  return '';
}

function resolveMeshSlot(mesh: THREE.Mesh): MaterialSlotName | null {
  const direct = mesh.userData?.materialSlot;
  if (typeof direct === 'string' && direct.length > 0) {
    return direct as MaterialSlotName;
  }
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (let i = 0; i < mats.length; i++) {
    const s = mats[i]?.userData?.materialSlot;
    if (typeof s === 'string' && s.length > 0) {
      return s as MaterialSlotName;
    }
  }
  return null;
}

/**
 * Extracts a packed, zero-GC world-space triangle soup of all visible solid building
 * geometry (native `sxz` procedural generators AND imported Sculta/CAD `glb_mesh` scenes)
 * relative to `buildingRoot`. Runs in ~1–4 ms on typical architectural meshes.
 */
export function extractIvySurfaceSoup(buildingRoot: THREE.Object3D): IvySurfaceTriangleSoup {
  buildingRoot.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(buildingRoot.matrixWorld).invert();
  const meshToRoot = new THREE.Matrix4();

  // Pass 1: collect eligible meshes & count triangles
  interface EligibleMesh {
    mesh: THREE.Mesh;
    triCount: number;
    slot: MaterialSlotName | null;
    elementId: string;
    groupId: string;
  }
  const meshes: EligibleMesh[] = [];
  let totalRawTris = 0;

  buildingRoot.traverseVisible((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj instanceof THREE.InstancedMesh) return;
    if (obj.userData?.isVfx || obj.name === 'glb_placeholder') return;
    const elType = findElementType(obj, buildingRoot);
    if (elType && SKIP_ELEMENT_TYPES.has(elType)) return;

    const geo = obj.geometry;
    if (!geo) return;
    const posAttr = geo.getAttribute('position');
    if (!posAttr || posAttr.count < 3) return;
    const idx = geo.getIndex();
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(posAttr.count / 3);
    if (triCount <= 0) return;

    const slot = resolveMeshSlot(obj);
    // Skip foliage/grass meshes even if nested inside a building group
    if (slot === 'foliage' || slot === 'grass') return;

    meshes.push({
      mesh: obj,
      triCount,
      slot,
      elementId: typeof obj.userData?.elementId === 'string' ? obj.userData.elementId : '',
      groupId: findAncestorGroupId(obj, buildingRoot),
    });
    totalRawTris += triCount;
  });

  if (totalRawTris === 0) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      centroids: new Float32Array(0),
      areas: new Float32Array(0),
      slots: [],
      elementIds: [],
      groupIds: [],
      triangleCount: 0,
      bounds: { minX: -2, maxX: 2, minY: 0, maxY: 3, minZ: -2, maxZ: 2 },
    };
  }

  const stride = totalRawTris > MAX_EXTRACTED_TRIANGLES
    ? Math.ceil(totalRawTris / MAX_EXTRACTED_TRIANGLES)
    : 1;
  const estCap = Math.ceil(totalRawTris / stride) + 16;

  const positions = new Float32Array(estCap * 9);
  const normals = new Float32Array(estCap * 3);
  const centroids = new Float32Array(estCap * 3);
  const areas = new Float32Array(estCap);
  const slots: Array<MaterialSlotName | null> = [];
  const elementIds: string[] = [];
  const groupIds: string[] = [];

  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const fn = new THREE.Vector3();

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  let outCount = 0;

  for (let m = 0; m < meshes.length; m++) {
    const entry = meshes[m];
    const geo = entry.mesh.geometry;
    const pos = geo.getAttribute('position');
    const idx = geo.getIndex();
    meshToRoot.multiplyMatrices(invRoot, entry.mesh.matrixWorld);

    for (let t = 0; t < entry.triCount; t += stride) {
      if (outCount >= estCap) break;
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

      va.fromBufferAttribute(pos, i0).applyMatrix4(meshToRoot);
      vb.fromBufferAttribute(pos, i1).applyMatrix4(meshToRoot);
      vc.fromBufferAttribute(pos, i2).applyMatrix4(meshToRoot);

      ab.subVectors(vb, va);
      ac.subVectors(vc, va);
      fn.crossVectors(ab, ac);
      const twiceArea = fn.length();
      if (!Number.isFinite(twiceArea) || twiceArea < 1e-6) continue;

      const invLen = 1 / twiceArea;
      const nx = fn.x * invLen;
      const ny = fn.y * invLen;
      const nz = fn.z * invLen;

      // Skip steep downward-facing soffits/undersides (ivy rarely grows upside-down under foundations)
      if (ny < -0.62) continue;

      const pOff = outCount * 9;
      positions[pOff] = va.x;
      positions[pOff + 1] = va.y;
      positions[pOff + 2] = va.z;
      positions[pOff + 3] = vb.x;
      positions[pOff + 4] = vb.y;
      positions[pOff + 5] = vb.z;
      positions[pOff + 6] = vc.x;
      positions[pOff + 7] = vc.y;
      positions[pOff + 8] = vc.z;

      const nOff = outCount * 3;
      normals[nOff] = nx;
      normals[nOff + 1] = ny;
      normals[nOff + 2] = nz;

      const cx = (va.x + vb.x + vc.x) / 3;
      const cy = (va.y + vb.y + vc.y) / 3;
      const cz = (va.z + vb.z + vc.z) / 3;
      centroids[nOff] = cx;
      centroids[nOff + 1] = cy;
      centroids[nOff + 2] = cz;

      areas[outCount] = twiceArea * 0.5;
      slots.push(entry.slot);
      elementIds.push(entry.elementId);
      groupIds.push(entry.groupId);

      if (va.x < minX) minX = va.x;
      if (va.x > maxX) maxX = va.x;
      if (vb.x < minX) minX = vb.x;
      if (vb.x > maxX) maxX = vb.x;
      if (vc.x < minX) minX = vc.x;
      if (vc.x > maxX) maxX = vc.x;

      if (va.y < minY) minY = va.y;
      if (va.y > maxY) maxY = va.y;
      if (vb.y < minY) minY = vb.y;
      if (vb.y > maxY) maxY = vb.y;
      if (vc.y < minY) minY = vc.y;
      if (vc.y > maxY) maxY = vc.y;

      if (va.z < minZ) minZ = va.z;
      if (va.z > maxZ) maxZ = va.z;
      if (vb.z < minZ) minZ = vb.z;
      if (vb.z > maxZ) maxZ = vb.z;
      if (vc.z < minZ) minZ = vc.z;
      if (vc.z > maxZ) maxZ = vc.z;

      outCount++;
    }
  }

  if (outCount === 0) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      centroids: new Float32Array(0),
      areas: new Float32Array(0),
      slots: [],
      elementIds: [],
      groupIds: [],
      triangleCount: 0,
      bounds: { minX: -2, maxX: 2, minY: 0, maxY: 3, minZ: -2, maxZ: 2 },
    };
  }

  return {
    positions: positions.subarray(0, outCount * 9),
    normals: normals.subarray(0, outCount * 3),
    centroids: centroids.subarray(0, outCount * 3),
    areas: areas.subarray(0, outCount),
    slots,
    elementIds,
    groupIds,
    triangleCount: outCount,
    bounds: { minX, maxX, minY, maxY, minZ, maxZ },
  };
}

// ============================================================================
// 2. Zero-Allocation 3D Uniform Spatial Grid & Exact Point-to-Triangle Query
// ============================================================================

interface ProjectionResult {
  found: boolean;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  distSq: number;
  triIndex: number;
}

const _cpOut = { x: 0, y: 0, z: 0 };

/**
 * Christer Ericson's exact branch-minimal closest point on triangle ABC to point P.
 * Writes into module-level `_cpOut` to avoid per-call allocations in hot loops.
 */
function closestPointOnTriangle(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): void {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const apx = px - ax;
  const apy = py - ay;
  const apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    _cpOut.x = ax;
    _cpOut.y = ay;
    _cpOut.z = az;
    return;
  }

  const bpx = px - bx;
  const bpy = py - by;
  const bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    _cpOut.x = bx;
    _cpOut.y = by;
    _cpOut.z = bz;
    return;
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    _cpOut.x = ax + v * abx;
    _cpOut.y = ay + v * aby;
    _cpOut.z = az + v * abz;
    return;
  }

  const cpx = px - cx;
  const cpy = py - cy;
  const cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    _cpOut.x = cx;
    _cpOut.y = cy;
    _cpOut.z = cz;
    return;
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    _cpOut.x = ax + w * acx;
    _cpOut.y = ay + w * acy;
    _cpOut.z = az + w * acz;
    return;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    _cpOut.x = bx + w * (cx - bx);
    _cpOut.y = by + w * (cy - by);
    _cpOut.z = bz + w * (cz - bz);
    return;
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  _cpOut.x = ax + abx * v + acx * w;
  _cpOut.y = ay + aby * v + acy * w;
  _cpOut.z = az + abz * v + acz * w;
}

class SpatialSurfaceGrid3D {
  private readonly invCell: number;
  private readonly cells = new Map<number, number[]>();
  private readonly soup: IvySurfaceTriangleSoup;
  private readonly visitStamp: Uint32Array;
  private stamp = 0;

  constructor(soup: IvySurfaceTriangleSoup, triIndices: readonly number[], cellSize = 0.36) {
    this.soup = soup;
    this.invCell = 1 / Math.max(0.08, cellSize);
    this.visitStamp = new Uint32Array(soup.triangleCount);

    const pos = soup.positions;
    for (let k = 0; k < triIndices.length; k++) {
      const ti = triIndices[k];
      const o = ti * 9;
      const minX = Math.min(pos[o], pos[o + 3], pos[o + 6]);
      const maxX = Math.max(pos[o], pos[o + 3], pos[o + 6]);
      const minY = Math.min(pos[o + 1], pos[o + 4], pos[o + 7]);
      const maxY = Math.max(pos[o + 1], pos[o + 4], pos[o + 7]);
      const minZ = Math.min(pos[o + 2], pos[o + 5], pos[o + 8]);
      const maxZ = Math.max(pos[o + 2], pos[o + 5], pos[o + 8]);

      const cx0 = Math.floor(minX * this.invCell);
      const cx1 = Math.floor(maxX * this.invCell);
      const cy0 = Math.floor(minY * this.invCell);
      const cy1 = Math.floor(maxY * this.invCell);
      const cz0 = Math.floor(minZ * this.invCell);
      const cz1 = Math.floor(maxZ * this.invCell);

      // Guard against huge single triangles flooding the grid
      const spanX = Math.min(cx1 - cx0, 14);
      const spanY = Math.min(cy1 - cy0, 14);
      const spanZ = Math.min(cz1 - cz0, 14);

      for (let ix = cx0; ix <= cx0 + spanX; ix++) {
        for (let iy = cy0; iy <= cy0 + spanY; iy++) {
          for (let iz = cz0; iz <= cz0 + spanZ; iz++) {
            const key = this.cellKey(ix, iy, iz);
            let bucket = this.cells.get(key);
            if (!bucket) {
              bucket = [];
              this.cells.set(key, bucket);
            }
            bucket.push(ti);
          }
        }
      }
    }
  }

  private cellKey(cx: number, cy: number, cz: number): number {
    // 10 bits per signed axis -> supports [-512..511] cells (~±180 world units) with zero GC strings
    return (((cx + 512) & 0x3ff) << 20) | (((cy + 512) & 0x3ff) << 10) | ((cz + 512) & 0x3ff);
  }

  public project(
    px: number,
    py: number,
    pz: number,
    maxDist: number,
    prevNx: number,
    prevNy: number,
    prevNz: number,
    out: ProjectionResult,
  ): boolean {
    const span = Math.max(1, Math.ceil(maxDist * this.invCell));
    const cx0 = Math.floor(px * this.invCell);
    const cy0 = Math.floor(py * this.invCell);
    const cz0 = Math.floor(pz * this.invCell);

    this.stamp++;
    if (this.stamp >= 0xfffffff0) {
      this.visitStamp.fill(0);
      this.stamp = 1;
    }
    const curStamp = this.stamp;

    const pos = this.soup.positions;
    const nrm = this.soup.normals;
    const hasPrevN = prevNx * prevNx + prevNy * prevNy + prevNz * prevNz > 0.25;
    let bestDistSq = maxDist * maxDist;
    let bestScore = Infinity;
    let found = false;

    for (let dx = -span; dx <= span; dx++) {
      for (let dy = -span; dy <= span; dy++) {
        for (let dz = -span; dz <= span; dz++) {
          const bucket = this.cells.get(this.cellKey(cx0 + dx, cy0 + dy, cz0 + dz));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const ti = bucket[i];
            if (this.visitStamp[ti] === curStamp) continue;
            this.visitStamp[ti] = curStamp;

            const no = ti * 3;
            const nx = nrm[no];
            const ny = nrm[no + 1];
            const nz = nrm[no + 2];

            // Avoid flipping to opposite back-side of thin walls/eaves
            if (hasPrevN && nx * prevNx + ny * prevNy + nz * prevNz < -0.35) {
              continue;
            }

            const po = ti * 9;
            closestPointOnTriangle(
              px,
              py,
              pz,
              pos[po],
              pos[po + 1],
              pos[po + 2],
              pos[po + 3],
              pos[po + 4],
              pos[po + 5],
              pos[po + 6],
              pos[po + 7],
              pos[po + 8],
            );

            const ex = px - _cpOut.x;
            const ey = py - _cpOut.y;
            const ez = pz - _cpOut.z;
            const dSq = ex * ex + ey * ey + ez * ez;
            if (dSq > bestDistSq) continue;

            // Slight preference for exterior side & normal continuity
            const signedDot = ex * nx + ey * ny + ez * nz;
            if (signedDot < -0.14) continue;
            const score = dSq + (signedDot < 0 ? 0.002 : 0);

            if (score < bestScore) {
              bestScore = score;
              bestDistSq = dSq;
              out.found = true;
              out.x = _cpOut.x;
              out.y = _cpOut.y;
              out.z = _cpOut.z;
              out.nx = nx;
              out.ny = ny;
              out.nz = nz;
              out.distSq = dSq;
              out.triIndex = ti;
              found = true;
            }
          }
        }
      }
    }

    if (!found) {
      out.found = false;
    }
    return found;
  }
}

// ============================================================================
// 3. Zone / Side / Slot Filtering & Organic Surface-Crawling Planner
// ============================================================================

function triangleMatchesZone(
  zones: readonly IvyTargetZone[],
  slot: MaterialSlotName | null,
  ny: number,
  heightFrac: number,
  allowWallTrimBridge: boolean,
): boolean {
  if (zones.length === 0 || zones.includes('all')) return true;

  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (z === 'roof') {
      if (slot === 'roof') return true;
      if (slot !== 'wall' && slot !== 'stone' && slot !== 'glass' && ny >= 0.32 && heightFrac >= 0.35) {
        return true;
      }
    } else if (z === 'walls') {
      if (slot === 'wall') return true;
      if (allowWallTrimBridge && (slot === 'wood' || slot === 'trim' || slot === 'stone') && Math.abs(ny) < 0.52) {
        return true;
      }
      if (slot === null && Math.abs(ny) < 0.52) return true;
    } else if (z === 'stone') {
      if (slot === 'stone' || slot === 'accent') return true;
      if (slot === null && heightFrac < 0.25) return true;
    } else if (z === 'wood') {
      if (slot === 'wood' || slot === 'trim') return true;
    }
  }
  return false;
}

function triangleMatchesSide(
  sides: readonly IvyTargetSide[],
  nx: number,
  ny: number,
  nz: number,
): boolean {
  if (sides.length === 0 || sides.length >= 5) return true;
  for (let i = 0; i < sides.length; i++) {
    const s = sides[i];
    if (s === 'front' && nz > 0.22) return true;
    if (s === 'rear' && nz < -0.22) return true;
    if (s === 'left' && nx < -0.22) return true;
    if (s === 'right' && nx > 0.22) return true;
    if (s === 'top' && ny > 0.34) return true;
  }
  return false;
}

/**
 * Deterministic 3D smooth curl offset for organic creeping vine paths.
 */
function vineCurl(x: number, y: number, z: number, seedPhase: number): number {
  return (
    Math.sin(x * 3.1 + y * 2.4 + seedPhase) * 0.55 +
    Math.cos(z * 2.9 - y * 3.5 + seedPhase * 1.7) * 0.45
  );
}

/**
 * Plans organic, geometry-clinging ivy strands, hanging eave tendrils, leaf clusters,
 * and optional tiny blossoms on top of `soup` according to `IvyScatterParams`.
 * Pure & deterministic — runs in ~2–12 ms with zero GPU/DOM dependencies.
 */
export function planIvyGrowth(
  soup: IvySurfaceTriangleSoup,
  rawParams: Partial<IvyScatterParams> = {},
  detailLevel = 100,
): IvyGrowthPlan {
  const p = IvyScatterParamsSchema.parse(rawParams);
  if (soup.triangleCount === 0) {
    return {
      strands: [],
      leaves: [],
      flowers: [],
      candidateTriangleCount: 0,
      seedTriangleCount: 0,
    };
  }

  const rng = mulberry32((p.seed * 7919 + 131) >>> 0);
  const { minY, maxY } = soup.bounds;
  const spanY = Math.max(0.05, maxY - minY);
  const minH = Math.min(p.minHeightFrac, p.maxHeightFrac);
  const maxH = Math.max(p.minHeightFrac, p.maxHeightFrac);

  const explicitSlotSet =
    p.targetSlots && p.targetSlots.length > 0 ? new Set<MaterialSlotName>(p.targetSlots) : null;
  const explicitElSet =
    p.targetElementIds && p.targetElementIds.length > 0 ? new Set<string>(p.targetElementIds) : null;
  const explicitGrpSet =
    p.targetGroupIds && p.targetGroupIds.length > 0 ? new Set<string>(p.targetGroupIds) : null;

  const crawlIndices: number[] = [];
  const seedIndices: number[] = [];
  const seedWeights: number[] = [];
  const glassIndices: number[] = [];

  for (let i = 0; i < soup.triangleCount; i++) {
    const slot = soup.slots[i];
    if (p.avoidGlass && (slot === 'glass' || slot === 'crystal')) {
      glassIndices.push(i);
      continue;
    }

    if (explicitElSet && !explicitElSet.has(soup.elementIds[i])) continue;
    if (explicitGrpSet && !explicitGrpSet.has(soup.groupIds[i])) continue;

    const no = i * 3;
    const nx = soup.normals[no];
    const ny = soup.normals[no + 1];
    const nz = soup.normals[no + 2];
    const cy = soup.centroids[no + 1];
    const hFrac = Math.max(0, Math.min(1, (cy - minY) / spanY));

    const slotMatch = explicitSlotSet ? (slot !== null && explicitSlotSet.has(slot)) : true;
    const zoneCrawlMatch = explicitSlotSet
      ? slotMatch
      : triangleMatchesZone(p.targetZones, slot, ny, hFrac, true);
    if (!zoneCrawlMatch) continue;

    const sideMatch = triangleMatchesSide(p.targetSides, nx, ny, nz);
    // Allow crawling across matching zone triangles; keep strict side filter when < 5 sides selected
    if (p.targetSides.length > 0 && p.targetSides.length < 5 && !sideMatch) {
      continue;
    }

    crawlIndices.push(i);

    const zoneSeedMatch = explicitSlotSet
      ? slotMatch
      : triangleMatchesZone(p.targetZones, slot, ny, hFrac, false);

    if (!zoneSeedMatch || !sideMatch) continue;
    if (hFrac < minH - 0.02 || hFrac > maxH + 0.02) continue;

    // Height-biased seeding weight based on growthDirection
    let dirWeight = 1.0;
    const bandPos = (hFrac - minH) / Math.max(0.05, maxH - minH);
    if (p.growthDirection === 'up') {
      // Strongly prefer rooting near the bottom of the allowed band so vines climb up
      dirWeight = Math.pow(Math.max(0.08, 1.0 - bandPos), 2.1);
    } else if (p.growthDirection === 'down') {
      // Strongly prefer anchoring near upper eaves/ridges so vines cascade down & droop
      dirWeight = Math.pow(Math.max(0.08, bandPos), 1.8);
    }

    const w = Math.max(1e-5, soup.areas[i]) * dirWeight;
    seedIndices.push(i);
    seedWeights.push(w);
  }

  // Fallback: if strict seed zone was empty (e.g. narrow height band), seed on any crawl triangle
  if (seedIndices.length === 0 && crawlIndices.length > 0) {
    for (let k = 0; k < crawlIndices.length; k++) {
      const ti = crawlIndices[k];
      seedIndices.push(ti);
      seedWeights.push(Math.max(1e-5, soup.areas[ti]));
    }
  }

  if (crawlIndices.length === 0 || seedIndices.length === 0) {
    return {
      strands: [],
      leaves: [],
      flowers: [],
      candidateTriangleCount: crawlIndices.length,
      seedTriangleCount: seedIndices.length,
    };
  }

  // Prefix-sum CDF for O(log N) area-weighted anchor sampling
  const cdf = new Float64Array(seedWeights.length);
  let totalW = 0;
  for (let i = 0; i < seedWeights.length; i++) {
    totalW += seedWeights[i];
    cdf[i] = totalW;
  }

  const sampleSeedTriangle = (): number => {
    const r = rng() * totalW;
    let lo = 0;
    let hi = cdf.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cdf[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    return seedIndices[lo];
  };

  const surfaceGrid = new SpatialSurfaceGrid3D(soup, crawlIndices, 0.36);
  const glassGrid =
    p.avoidGlass && glassIndices.length > 0
      ? new SpatialSurfaceGrid3D(soup, glassIndices, 0.32)
      : null;

  const detailScale = detailLevel >= 70 ? 1.0 : detailLevel >= 35 ? 0.68 : 0.38;
  const effectiveStrands = Math.max(2, Math.round(p.strandCount * detailScale));
  const stepLen = 0.11;
  const projHit: ProjectionResult = {
    found: false,
    x: 0,
    y: 0,
    z: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    distSq: 0,
    triIndex: -1,
  };
  const glassHit: ProjectionResult = {
    found: false,
    x: 0,
    y: 0,
    z: 0,
    nx: 0,
    ny: 0,
    nz: 1,
    distSq: 0,
    triIndex: -1,
  };

  const strands: IvyStrand[] = [];
  const tmpDir = new THREE.Vector3();
  const tmpGoal = new THREE.Vector3();
  const tmpN = new THREE.Vector3();
  const tmpTan = new THREE.Vector3();
  const tmpBit = new THREE.Vector3();

  const crawlVine = (
    startX: number,
    startY: number,
    startZ: number,
    startNx: number,
    startNy: number,
    startNz: number,
    initDirX: number,
    initDirY: number,
    initDirZ: number,
    maxLen: number,
    baseRadius: number,
    isBranch: boolean,
    depth: number,
  ): void => {
    const maxSteps = Math.max(4, Math.min(72, Math.round(maxLen / stepLen)));
    const nodes: IvyNode[] = [];
    const phase = rng() * Math.PI * 2;
    const strandSeed = rng();

    let cx = startX;
    let cy = startY;
    let cz = startZ;
    let nx = startNx;
    let ny = startNy;
    let nz = startNz;

    tmpDir.set(initDirX, initDirY, initDirZ);
    if (tmpDir.lengthSq() < 1e-4) tmpDir.set(0, 1, 0);
    tmpDir.normalize();

    nodes.push({
      x: cx + nx * p.surfaceOffset,
      y: cy + ny * p.surfaceOffset,
      z: cz + nz * p.surfaceOffset,
      nx,
      ny,
      nz,
      radius: baseRadius,
      progress: 0,
      hanging: false,
    });

    let hangingSteps = 0;
    const maxHangSteps = p.droop > 0.04 ? Math.max(2, Math.round((p.droop * (0.55 + rng() * 0.5)) / stepLen)) : 0;

    for (let s = 1; s <= maxSteps; s++) {
      const tFrac = s / maxSteps;
      const rNow = baseRadius * (1.0 - tFrac * 0.72);

      // Desired growth direction projected onto local tangent plane
      tmpN.set(nx, ny, nz);
      if (p.growthDirection === 'up') {
        tmpGoal.set((rng() - 0.5) * 0.55, 1.0, (rng() - 0.5) * 0.55);
      } else if (p.growthDirection === 'down') {
        tmpGoal.set((rng() - 0.5) * 0.65, -0.95, (rng() - 0.5) * 0.65);
      } else {
        tmpGoal.copy(tmpDir);
      }

      // Project goal onto surface tangent plane
      const gDotN = tmpGoal.dot(tmpN);
      tmpGoal.addScaledVector(tmpN, -gDotN);
      if (tmpGoal.lengthSq() > 1e-4) {
        tmpGoal.normalize();
        tmpDir.lerp(tmpGoal, p.growthDirection === 'spread' ? 0.12 : 0.28);
      }

      // Add organic lateral curl along tangent bitangent
      tmpTan.copy(tmpDir).addScaledVector(tmpN, -tmpDir.dot(tmpN));
      if (tmpTan.lengthSq() < 1e-4) {
        // Pick arbitrary tangent orthogonal to normal
        if (Math.abs(ny) < 0.9) tmpTan.set(0, 1, 0);
        else tmpTan.set(1, 0, 0);
        tmpTan.addScaledVector(tmpN, -tmpTan.dot(tmpN));
      }
      tmpTan.normalize();
      tmpBit.crossVectors(tmpN, tmpTan).normalize();

      const curlAmt = vineCurl(cx, cy, cz, phase) * 0.42 + (rng() - 0.5) * 0.28;
      tmpDir.copy(tmpTan).addScaledVector(tmpBit, curlAmt).normalize();

      const candX = cx + tmpDir.x * stepLen;
      const candY = cy + tmpDir.y * stepLen;
      const candZ = cz + tmpDir.z * stepLen;

      // Avoid glowing windows cleanly by steering tangentially around glass panes
      if (glassGrid && glassGrid.project(candX, candY, candZ, 0.12, 0, 0, 0, glassHit)) {
        const awayX = candX - glassHit.x;
        const awayY = candY - glassHit.y;
        const awayZ = candZ - glassHit.z;
        const awayLen = Math.hypot(awayX, awayY, awayZ) || 1;
        tmpDir.x = tmpDir.x * 0.35 + (awayX / awayLen) * 0.85;
        tmpDir.y = tmpDir.y * 0.35 + (awayY / awayLen) * 0.85;
        tmpDir.z = tmpDir.z * 0.35 + (awayZ / awayLen) * 0.85;
        tmpDir.addScaledVector(tmpN, -tmpDir.dot(tmpN));
        if (tmpDir.lengthSq() > 1e-4) tmpDir.normalize();
      }

      const nextX = cx + tmpDir.x * stepLen;
      const nextY = cy + tmpDir.y * stepLen;
      const nextZ = cz + tmpDir.z * stepLen;

      const hit = surfaceGrid.project(nextX, nextY, nextZ, 0.24, nx, ny, nz, projHit);

      if (hit && hangingSteps === 0) {
        const hFrac = (projHit.y - minY) / spanY;
        if (hFrac < minH - 0.08 || hFrac > maxH + 0.08) {
          break;
        }
        // Check we didn't get stuck in a tiny crease
        const movedSq =
          (projHit.x - cx) * (projHit.x - cx) +
          (projHit.y - cy) * (projHit.y - cy) +
          (projHit.z - cz) * (projHit.z - cz);
        if (movedSq < 1e-4) break;

        // Smooth normal blend for fluid corner wrapping
        nx = nx * 0.35 + projHit.nx * 0.65;
        ny = ny * 0.35 + projHit.ny * 0.65;
        nz = nz * 0.35 + projHit.nz * 0.65;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;

        tmpDir.set(projHit.x - cx, projHit.y - cy, projHit.z - cz).normalize();
        cx = projHit.x;
        cy = projHit.y;
        cz = projHit.z;

        nodes.push({
          x: cx + nx * p.surfaceOffset,
          y: cy + ny * p.surfaceOffset,
          z: cz + nz * p.surfaceOffset,
          nx,
          ny,
          nz,
          radius: rNow,
          progress: tFrac,
          hanging: false,
        });

        // Spawn lateral offshoot branches along surface
        if (
          depth === 0 &&
          p.branchiness > 0.02 &&
          s >= 3 &&
          s <= maxSteps - 3 &&
          rng() < p.branchiness * 0.22
        ) {
          const sideSign = rng() < 0.5 ? -1 : 1;
          const bAngle = sideSign * (0.55 + rng() * 0.52);
          const cosA = Math.cos(bAngle);
          const sinA = Math.sin(bAngle);
          const bDirX = tmpTan.x * cosA + tmpBit.x * sinA;
          const bDirY = tmpTan.y * cosA + tmpBit.y * sinA;
          const bDirZ = tmpTan.z * cosA + tmpBit.z * sinA;
          const remainLen = (maxSteps - s) * stepLen * (0.42 + rng() * 0.35);
          if (remainLen >= stepLen * 3) {
            crawlVine(
              cx,
              cy,
              cz,
              nx,
              ny,
              nz,
              bDirX,
              bDirY,
              bDirZ,
              remainLen,
              rNow * 0.78,
              true,
              1,
            );
          }
        }
      } else if (maxHangSteps > 0 && hangingSteps < maxHangSteps && cy > minY + 0.18) {
        // Surface ended (roof eave / overhang / ledge!) -> drape a graceful gravity tendril!
        hangingSteps++;
        const swayX = Math.sin(hangingSteps * 0.9 + phase) * 0.025;
        const swayZ = Math.cos(hangingSteps * 0.8 + phase) * 0.025;
        cx = cx + tmpDir.x * stepLen * (hangingSteps === 1 ? 0.55 : 0.12) + swayX;
        cy = Math.max(minY + 0.05, cy - stepLen * 0.92);
        cz = cz + tmpDir.z * stepLen * (hangingSteps === 1 ? 0.55 : 0.12) + swayZ;
        tmpDir.set(swayX, -1, swayZ).normalize();

        nodes.push({
          x: cx + nx * p.surfaceOffset * 0.65,
          y: cy,
          z: cz + nz * p.surfaceOffset * 0.65,
          nx,
          ny: Math.max(-0.2, ny * 0.4),
          nz,
          radius: rNow * (1.0 - (hangingSteps / (maxHangSteps + 1)) * 0.55),
          progress: Math.min(1, tFrac + hangingSteps * 0.05),
          hanging: true,
        });
      } else {
        break;
      }
    }

    if (nodes.length >= 2) {
      strands.push({ nodes, isBranch, seed: strandSeed });
    }
  };

  // Seed & crawl primary strands
  const pos = soup.positions;
  const nrm = soup.normals;
  const seedsPerCluster = p.growthDirection === 'spread' ? 2 : 1;

  for (let i = 0; i < effectiveStrands; i++) {
    const ti = sampleSeedTriangle();
    const po = ti * 9;
    const no = ti * 3;
    // Uniform barycentric sample on triangle
    let u = rng();
    let v = rng();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    const w = 1 - u - v;
    const sx = pos[po] * w + pos[po + 3] * u + pos[po + 6] * v;
    const sy = pos[po + 1] * w + pos[po + 4] * u + pos[po + 7] * v;
    const sz = pos[po + 2] * w + pos[po + 5] * u + pos[po + 8] * v;
    const snx = nrm[no];
    const sny = nrm[no + 1];
    const snz = nrm[no + 2];

    for (let k = 0; k < seedsPerCluster; k++) {
      let dx = (rng() - 0.5) * 0.9;
      let dy = p.growthDirection === 'up' ? 0.9 : p.growthDirection === 'down' ? -0.9 : (rng() - 0.5) * 0.9;
      let dz = (rng() - 0.5) * 0.9;
      const dLen = Math.hypot(dx, dy, dz) || 1;
      dx /= dLen;
      dy /= dLen;
      dz /= dLen;

      const lenMul = 0.65 + rng() * 0.6;
      crawlVine(
        sx,
        sy,
        sz,
        snx,
        sny,
        snz,
        dx,
        dy,
        dz,
        p.climbLength * lenMul / seedsPerCluster,
        p.stemThickness * (0.85 + rng() * 0.35),
        false,
        0,
      );
    }
  }

  // Populate lush painterly leaf cluster cards & optional tiny flowers along every strand
  const leaves: IvyLeafInstance[] = [];
  const flowers: IvyFlowerInstance[] = [];
  const leavesPerNodeBase = Math.max(1, Math.round(2.4 * p.leafDensity * detailScale));

  for (let si = 0; si < strands.length; si++) {
    const strand = strands[si];
    const nodes = strand.nodes;
    const strandSeedY = strand.seed;

    for (let ni = 0; ni < nodes.length; ni++) {
      const nd = nodes[ni];
      // Taper foliage density gently near vine tips & hanging tendrils
      const tipTaper = 1.0 - nd.progress * 0.48;
      const countHere = Math.max(1, Math.round(leavesPerNodeBase * (0.7 + rng() * 0.65) * (nd.hanging ? 0.8 : 1.0)));
      const hFrac = Math.max(0, Math.min(1, (nd.y - minY) / spanY));

      for (let c = 0; c < countHere; c++) {
        if (leaves.length >= MAX_TOTAL_LEAVES) break;
        const spread = p.leafSize * (0.45 + (1 - nd.progress) * 0.42);
        // Offset tangentially around stem so clusters read thick & organic without sinking inside wall
        const jx = (rng() - 0.5) * spread * 1.4;
        const jy = (rng() - 0.5) * spread * 1.4;
        const jz = (rng() - 0.5) * spread * 1.4;
        const jDotN = jx * nd.nx + jy * nd.ny + jz * nd.nz;
        const outPush = 0.008 + rng() * p.leafSize * 0.28;

        const lx = nd.x + (jx - nd.nx * jDotN) + nd.nx * outPush;
        const ly = nd.y + (jy - nd.ny * jDotN) + nd.ny * outPush;
        const lz = nd.z + (jz - nd.nz * jDotN) + nd.nz * outPush;

        const scale = p.leafSize * (0.62 + rng() * 0.62) * (0.55 + tipTaper * 0.55);

        leaves.push({
          x: lx,
          y: ly,
          z: lz,
          nx: nd.nx,
          ny: nd.ny,
          nz: nd.nz,
          scale,
          roll: rng() * Math.PI * 2,
          pitchTilt: (rng() - 0.5) * 0.72,
          yawTilt: (rng() - 0.5) * 0.72,
          seedX: rng(),
          seedY: strandSeedY,
          heightFrac: hFrac,
          tint: rng(),
        });
      }

      // Optional tiny blossoms nestled on mid-vine nodes
      if (
        p.flowerDensity > 0.01 &&
        flowers.length < MAX_TOTAL_FLOWERS &&
        ni > 1 &&
        ni < nodes.length - 1 &&
        rng() < p.flowerDensity * 0.24 * detailScale
      ) {
        const fPush = 0.02 + p.leafSize * 0.22;
        flowers.push({
          x: nd.x + nd.nx * fPush + (rng() - 0.5) * p.leafSize * 0.5,
          y: nd.y + nd.ny * fPush + (rng() - 0.5) * p.leafSize * 0.5,
          z: nd.z + nd.nz * fPush + (rng() - 0.5) * p.leafSize * 0.5,
          nx: nd.nx,
          ny: nd.ny,
          nz: nd.nz,
          scale: p.leafSize * (0.20 + rng() * 0.14),
          colorIndex: Math.floor(rng() * 4),
        });
      }
    }
  }

  return {
    strands,
    leaves,
    flowers,
    candidateTriangleCount: crawlIndices.length,
    seedTriangleCount: seedIndices.length,
  };
}

// ============================================================================
// 4. Fast Direct-Buffer Geometry Builders (<= 3 Draw Calls Total!)
// ============================================================================

/**
 * Builds a single merged flat-typed-array 4-sided tapered vine stem BufferGeometry
 * across all strands (0 Three.js TubeGeometry allocations, < 0.8 ms).
 */
function buildIvyStemsGeometry(
  strands: readonly IvyStrand[],
  toLocal?: THREE.Matrix4,
): THREE.BufferGeometry | null {
  let totalSegs = 0;
  for (let i = 0; i < strands.length; i++) {
    const n = strands[i].nodes.length;
    if (n >= 2) totalSegs += n - 1;
  }
  if (totalSegs === 0) return null;

  const SIDES = 4;
  const totalVerts = totalSegs * SIDES * 2;
  const totalTris = totalSegs * SIDES * 2;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(totalTris * 3);

  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const refN = new THREE.Vector3();
  const uAxis = new THREE.Vector3();
  const vAxis = new THREE.Vector3();
  const normalMat = toLocal ? new THREE.Matrix3().getNormalMatrix(toLocal) : null;

  let vCursor = 0;
  let iCursor = 0;

  for (let si = 0; si < strands.length; si++) {
    const nodes = strands[si].nodes;
    for (let ni = 0; ni < nodes.length - 1; ni++) {
      const a = nodes[ni];
      const b = nodes[ni + 1];
      p0.set(a.x, a.y, a.z);
      p1.set(b.x, b.y, b.z);
      if (toLocal) {
        p0.applyMatrix4(toLocal);
        p1.applyMatrix4(toLocal);
      }
      dir.subVectors(p1, p0);
      if (dir.lengthSq() < 1e-8) continue;
      dir.normalize();

      refN.set(a.nx, a.ny, a.nz);
      if (normalMat) refN.applyMatrix3(normalMat).normalize();
      uAxis.crossVectors(dir, refN);
      if (uAxis.lengthSq() < 1e-4) {
        uAxis.set(1, 0, 0).cross(dir);
        if (uAxis.lengthSq() < 1e-4) uAxis.set(0, 0, 1).cross(dir);
      }
      uAxis.normalize();
      vAxis.crossVectors(uAxis, dir).normalize();

      const baseV = vCursor;
      for (let k = 0; k < SIDES; k++) {
        const ang = (k / SIDES) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const rnx = uAxis.x * ca + vAxis.x * sa;
        const rny = uAxis.y * ca + vAxis.y * sa;
        const rnz = uAxis.z * ca + vAxis.z * sa;

        const iA = baseV + k;
        const iB = baseV + SIDES + k;

        positions[iA * 3] = p0.x + rnx * a.radius;
        positions[iA * 3 + 1] = p0.y + rny * a.radius;
        positions[iA * 3 + 2] = p0.z + rnz * a.radius;
        normals[iA * 3] = rnx;
        normals[iA * 3 + 1] = rny;
        normals[iA * 3 + 2] = rnz;
        uvs[iA * 2] = k / SIDES;
        uvs[iA * 2 + 1] = a.progress * 4;

        positions[iB * 3] = p1.x + rnx * b.radius;
        positions[iB * 3 + 1] = p1.y + rny * b.radius;
        positions[iB * 3 + 2] = p1.z + rnz * b.radius;
        normals[iB * 3] = rnx;
        normals[iB * 3 + 1] = rny;
        normals[iB * 3 + 2] = rnz;
        uvs[iB * 2] = k / SIDES;
        uvs[iB * 2 + 1] = b.progress * 4;
      }

      for (let k = 0; k < SIDES; k++) {
        const next = (k + 1) % SIDES;
        const a0 = baseV + k;
        const a1 = baseV + next;
        const b0 = baseV + SIDES + k;
        const b1 = baseV + SIDES + next;
        indices[iCursor++] = a0;
        indices[iCursor++] = b0;
        indices[iCursor++] = b1;
        indices[iCursor++] = a0;
        indices[iCursor++] = b1;
        indices[iCursor++] = a1;
      }

      vCursor += SIDES * 2;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions.subarray(0, vCursor * 3), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals.subarray(0, vCursor * 3), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs.subarray(0, vCursor * 2), 2));
  geo.setIndex(new THREE.BufferAttribute(indices.subarray(0, iCursor), 1));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Shared single-quad softly cupped leaf cluster prototype (2 triangles, 4 verts)
 * for GPU-instanced ivy leaves (`alphaMap = getSharedLeafDabAlphaMap()`).
 */
function createIvyLeafQuadGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const cup = 0.08;
  const pos = new Float32Array([
    -0.5, -0.5, -cup,
     0.5, -0.5, -cup,
     0.5,  0.5,  cup,
    -0.5,  0.5,  cup,
  ]);
  const nrm = new Float32Array([
    -0.18, 0.22, 0.96,
     0.18, 0.22, 0.96,
     0.18, 0.35, 0.92,
    -0.18, 0.35, 0.92,
  ]);
  const uv = new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 1,
  ]);
  const seed = new Float32Array([
    0.5, 0.5, 0.5,
    0.5, 0.5, 0.5,
    0.5, 0.5, 0.5,
    0.5, 0.5, 0.5,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('aLeafSeed', new THREE.BufferAttribute(seed, 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Generates a complete geometry-clinging procedural ivy assembly (`ivy_scatter`)
 * in <= 3 draw calls (woody stems + GPU-instanced painterly leaves + optional flowers).
 */
export function buildIvyScatter(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = IvyScatterParamsSchema.parse(element.params ?? {});
  const group = new THREE.Group();
  group.name = element.name || 'ivy_scatter';

  // Fallback synthetic proxy box when invoked standalone without a scene soup (e.g. isolated preview)
  let soup = ctx.ivySurfaceSoup;
  if (!soup || soup.triangleCount === 0) {
    const fw = ctx.footprint?.width ?? 4;
    const fd = ctx.footprint?.depth ?? 4;
    const proxyRoot = new THREE.Group();
    const wallBox = new THREE.Mesh(
      new THREE.BoxGeometry(fw * 0.72, 2.2, fd * 0.72),
      new THREE.MeshStandardMaterial(),
    );
    wallBox.position.set(0, 1.1, 0);
    wallBox.userData.materialSlot = 'wall';
    proxyRoot.add(wallBox);
    soup = extractIvySurfaceSoup(proxyRoot);
    wallBox.geometry.dispose();
    (wallBox.material as THREE.Material).dispose();
  }

  const plan = planIvyGrowth(soup, p, ctx.detailLevel);
  group.userData.ivyStats = {
    strands: plan.strands.length,
    leaves: plan.leaves.length,
    flowers: plan.flowers.length,
    candidateTriangles: plan.candidateTriangleCount,
    seedTriangles: plan.seedTriangleCount,
  };

  if (plan.strands.length === 0 || plan.leaves.length === 0) {
    return group;
  }

  const toLocal = ctx.ivyTargetToLocal;
  const normalMat = toLocal ? new THREE.Matrix3().getNormalMatrix(toLocal) : null;

  // -------------------------------------------------------------------------
  // 1. Woody Vine Stems (1 merged draw call)
  // -------------------------------------------------------------------------
  const stemGeo = buildIvyStemsGeometry(plan.strands, toLocal);
  if (stemGeo) {
    const stemMat = resolveElementMaterial(element, ctx, 'wood', {
      isPrimary: false,
      colorOverride: '#4d3e2b',
    });
    const stemMesh = new THREE.Mesh(stemGeo, stemMat);
    stemMesh.name = 'ivy_stems';
    stemMesh.castShadow = true;
    stemMesh.receiveShadow = true;
    group.add(stemMesh);
  }

  // -------------------------------------------------------------------------
  // 2. Lush Painterly Ivy Leaves (1 GPU InstancedMesh draw call!)
  // -------------------------------------------------------------------------
  const leafGeo = createIvyLeafQuadGeometry();
  const hasUserColor =
    Boolean(element.colorOverride) ||
    hasMaterialColorOverrideOrDisabled(element.customMaterial) ||
    hasMaterialColorOverrideOrDisabled(ctx.materialOverrides?.foliage);

  const leafMatOptions: MaterialOptions = {
    colorOverride: element.colorOverride,
    customMaterial: element.customMaterial ?? ctx.materialOverrides?.foliage,
    elementKey: element.customMaterial ? (element.materialOwnerKey ?? element.id) : undefined,
    alphaMap: getSharedLeafDabAlphaMap(),
    alphaTest: 0.42,
    doubleSided: true,
  };
  const leafSlot: MaterialSlotName = element.materialSlot ?? 'foliage';
  const leafMat = ctx.materials.getMaterial(leafSlot, leafMatOptions);
  ctx.onPrimaryMaterial?.(leafMat, leafSlot, leafMatOptions);

  const instLeaves = new THREE.InstancedMesh(leafGeo, leafMat, plan.leaves.length);
  instLeaves.name = 'ivy_leaves';
  instLeaves.castShadow = true;
  instLeaves.receiveShadow = true;
  instLeaves.frustumCulled = false;

  const zAxis = new THREE.Vector3(0, 0, 1);
  const posV = new THREE.Vector3();
  const nrmV = new THREE.Vector3();
  const qAlign = new THREE.Quaternion();
  const qRoll = new THREE.Quaternion();
  const qTilt = new THREE.Quaternion();
  const eulTilt = new THREE.Euler();
  const sclV = new THREE.Vector3();
  const mat4 = new THREE.Matrix4();

  // Subtle lush botanical greens (or pure neutral luminance if user overrides foliage colorLayer!)
  const leafPalette = hasUserColor
    ? [
        new THREE.Color('#ececec'),
        new THREE.Color('#f7f7f7'),
        new THREE.Color('#ffffff'),
        new THREE.Color('#dfdfdf'),
      ]
    : [
        new THREE.Color('#4a7c3a'),
        new THREE.Color('#5a8f42'),
        new THREE.Color('#6ca14c'),
        new THREE.Color('#3b6731'),
      ];
  const tmpCol = new THREE.Color();

  for (let i = 0; i < plan.leaves.length; i++) {
    const lf = plan.leaves[i];
    posV.set(lf.x, lf.y, lf.z);
    nrmV.set(lf.nx, lf.ny, lf.nz);
    if (toLocal) {
      posV.applyMatrix4(toLocal);
      if (normalMat) nrmV.applyMatrix3(normalMat);
    }
    if (nrmV.lengthSq() < 1e-4) nrmV.set(0, 0, 1);
    else nrmV.normalize();

    qAlign.setFromUnitVectors(zAxis, nrmV);
    eulTilt.set(lf.pitchTilt, lf.yawTilt, 0, 'XYZ');
    qTilt.setFromEuler(eulTilt);
    qRoll.setFromAxisAngle(zAxis, lf.roll);
    qAlign.multiply(qTilt).multiply(qRoll);

    sclV.set(lf.scale, lf.scale * (0.88 + lf.seedX * 0.24), lf.scale);
    mat4.compose(posV, qAlign, sclV);
    instLeaves.setMatrixAt(i, mat4);

    const pIdx = Math.min(leafPalette.length - 1, Math.floor(lf.tint * leafPalette.length));
    tmpCol.copy(leafPalette[pIdx]);
    // Slight sunlit lift toward upper vines
    const lift = 0.90 + lf.heightFrac * 0.18;
    tmpCol.multiplyScalar(lift);
    instLeaves.setColorAt(i, tmpCol);
  }
  instLeaves.instanceMatrix.needsUpdate = true;
  if (instLeaves.instanceColor) instLeaves.instanceColor.needsUpdate = true;
  instLeaves.computeBoundingBox();
  instLeaves.computeBoundingSphere();
  group.add(instLeaves);

  // -------------------------------------------------------------------------
  // 3. Optional Tiny Ivy Blossoms / Berries (1 GPU InstancedMesh draw call!)
  // -------------------------------------------------------------------------
  if (plan.flowers.length > 0) {
    const flowerGeo = new THREE.DodecahedronGeometry(0.5, 0);
    const flowerMat = resolveElementMaterial(element, ctx, 'accent', {
      isPrimary: false,
      colorOverride: '#ffffff',
    });
    const instFlowers = new THREE.InstancedMesh(flowerGeo, flowerMat, plan.flowers.length);
    instFlowers.name = 'ivy_flowers';
    instFlowers.castShadow = false;
    instFlowers.receiveShadow = true;
    instFlowers.frustumCulled = false;

    const flowerColors = [
      new THREE.Color('#fff5d6'),
      new THREE.Color('#f7d2e4'),
      new THREE.Color('#d9d4ff'),
      new THREE.Color('#ffe08a'),
    ];

    for (let i = 0; i < plan.flowers.length; i++) {
      const fl = plan.flowers[i];
      posV.set(fl.x, fl.y, fl.z);
      if (toLocal) posV.applyMatrix4(toLocal);
      qAlign.identity();
      sclV.set(fl.scale, fl.scale * 0.78, fl.scale);
      mat4.compose(posV, qAlign, sclV);
      instFlowers.setMatrixAt(i, mat4);
      instFlowers.setColorAt(i, flowerColors[fl.colorIndex % flowerColors.length]);
    }
    instFlowers.instanceMatrix.needsUpdate = true;
    if (instFlowers.instanceColor) instFlowers.instanceColor.needsUpdate = true;
    instFlowers.computeBoundingBox();
    instFlowers.computeBoundingSphere();
    group.add(instFlowers);
  }

  return group;
}
