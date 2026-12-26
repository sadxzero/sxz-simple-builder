import * as THREE from 'three';

export const HAND_PAINT_AO_ATTRIBUTE = 'aHandPaintAO';
export const HAND_PAINT_JOINT_RADIUS = 0.34;

export interface CreviceAOBox {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface VertexCreviceAOParams {
  /** Vertex position in building-root local space */
  vx: number;
  vy: number;
  vz: number;
  /** Unit vertex normal in building-root local space */
  nx: number;
  ny: number;
  nz: number;
  /** Element's minimum Y in building-root local space */
  elementMinY: number;
  /** Element's maximum Y in building-root local space */
  elementMaxY: number;
  /** Pre-filtered nearby boxes belonging to DIFFERENT elements */
  neighborBoxes: readonly CreviceAOBox[];
  /** Proximity distance threshold for inter-object joint darkening (default 0.34) */
  jointRadius?: number;
}

export interface VertexCreviceAOResult {
  /** Channel x: crevice/joint occlusion in [0.18, 1.0] (lower = deeper joint/crevice, 1.0 = open exposed face) */
  ao: number;
  /** Channel y: exposed upper-edge / ridge highlight in [0.0, 1.0] */
  highlight: number;
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const denom = edge1 - edge0;
  if (Math.abs(denom) < 1e-8) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / denom, 0, 1);
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function boxDistanceSq(
  vx: number,
  vy: number,
  vz: number,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): number {
  const dx = vx < minX ? minX - vx : vx > maxX ? vx - maxX : 0;
  const dy = vy < minY ? minY - vy : vy > maxY ? vy - maxY : 0;
  const dz = vz < minZ ? minZ - vz : vz > maxZ ? vz - maxZ : 0;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Pure per-vertex geometry-driven hand-paint AO & ridge highlight calculation.
 * Operates strictly in building-root local space so whole-building Y-rotation
 * never alters or invalidates computed AO values.
 */
export function computeVertexCreviceAO(
  params: VertexCreviceAOParams,
): VertexCreviceAOResult {
  const {
    vx,
    vy,
    vz,
    ny: rawNy,
    elementMinY,
    elementMaxY,
    neighborBoxes,
  } = params;

  const jointRadius =
    params.jointRadius !== undefined && params.jointRadius > 1e-4
      ? params.jointRadius
      : HAND_PAINT_JOINT_RADIUS;
  const radiusSq = jointRadius * jointRadius;

  // 1. Inter-object joint/seam proximity AO ("мазки чуть темнее на стыках объектов")
  let minDistSq = radiusSq;
  for (let i = 0; i < neighborBoxes.length; i++) {
    const b = neighborBoxes[i];
    const dSq = boxDistanceSq(
      vx,
      vy,
      vz,
      b.minX,
      b.minY,
      b.minZ,
      b.maxX,
      b.maxY,
      b.maxZ,
    );
    if (dSq < minDistSq) {
      minDistSq = dSq;
      if (minDistSq <= 1e-10) break;
    }
  }
  const dist = minDistSq < radiusSq ? Math.sqrt(minDistSq) : jointRadius;
  const jointAO = mix(0.28, 1.0, smoothstep(0.0, jointRadius, dist));

  // 2. Self-geometry overhang & base/ground contact darkening
  const ny = Number.isFinite(rawNy) ? clamp(rawNy, -1, 1) : 0;
  const overhangAO = mix(0.45, 1.0, smoothstep(-0.8, 0.15, ny));

  const safeVy = Number.isFinite(vy) ? vy : elementMinY;
  const safeMinY = Number.isFinite(elementMinY) ? elementMinY : 0;
  const safeMaxY = Number.isFinite(elementMaxY) ? elementMaxY : safeMinY + 1;

  const localBaseDist = Math.max(0, safeVy - safeMinY);
  const groundDist = safeVy >= -0.05 ? Math.max(0, safeVy) : localBaseDist;
  const contactDist = Math.min(localBaseDist, groundDist);
  const bottomAO = mix(0.58, 1.0, smoothstep(0.0, 0.28, contactDist));

  const ao = clamp(
    Math.min(jointAO, overhangAO) * (0.65 + 0.35 * bottomAO),
    0.18,
    1.0,
  );

  // 3. Exposed upper-edge / ridge highlight (y channel)
  const spanY = Math.max(1e-4, safeMaxY - safeMinY);
  const relH = clamp((safeVy - safeMinY) / spanY, 0, 1);
  const highlight = clamp(
    smoothstep(0.25, 0.9, ny) *
      smoothstep(0.65, 1.0, jointAO) *
      (0.45 + 0.55 * relH),
    0,
    1,
  );

  return { ao, highlight };
}

interface CollectedMeshEntry {
  mesh: THREE.Mesh;
  elementId: string;
  elementIdx: number;
  matElements: Float64Array;
  box: CreviceAOBox;
  volume: number;
}

interface NearestTwoGrid {
  originX: number;
  originY: number;
  originZ: number;
  invCellSize: number;
  nx: number;
  ny: number;
  nz: number;
  /** Closest element index to each voxel cell center (-1 if none within reach) */
  cellE1: Int16Array;
  /** Second-closest element index to each voxel cell center (-1 if none within reach) */
  cellE2: Int16Array;
  /** Flat [minX, maxX, minY, maxY, minZ, maxZ] per element index */
  elBoxesFlat: Float32Array;
}

const buildingSignatureCache = new WeakMap<THREE.Group, string>();
const buildingElementBoxesCache = new WeakMap<THREE.Group, Map<string, CreviceAOBox>>();
const IDENTITY_MAT4 = new THREE.Matrix4();
const MAT_STACK: THREE.Matrix4[] = Array.from({ length: 16 }, () => new THREE.Matrix4());
const SCRATCH_MAT4 = new THREE.Matrix4();
const SCRATCH_NORMAL_MAT = new THREE.Matrix3();

const INV_JOINT_RADIUS = 1 / HAND_PAINT_JOINT_RADIUS;
const JOINT_RADIUS_SQ = HAND_PAINT_JOINT_RADIUS * HAND_PAINT_JOINT_RADIUS;
const INV_OVERHANG_SPAN = 1 / 0.95;
const INV_BOTTOM_SPAN = 1 / 0.28;
const INV_UP_SPAN = 1 / 0.65;
const INV_CLEAR_SPAN = 1 / 0.35;

function round3(n: number): number {
  return Math.round(n * 1000);
}

function getStackMatrix(depth: number): THREE.Matrix4 {
  while (MAT_STACK.length <= depth) {
    MAT_STACK.push(new THREE.Matrix4());
  }
  return MAT_STACK[depth];
}

function ensureFastBoundingBox(geometry: THREE.BufferGeometry): THREE.Box3 | null {
  if (geometry.boundingBox) {
    return geometry.boundingBox.isEmpty() ? null : geometry.boundingBox;
  }
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count === 0) return null;

  if (
    !(pos as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute &&
    pos.itemSize === 3 &&
    pos.array instanceof Float32Array
  ) {
    const arr = pos.array as Float32Array;
    const len = pos.count * 3;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < len; i += 3) {
      const x = arr[i];
      const y = arr[i + 1];
      const z = arr[i + 2];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    if (!Number.isFinite(minX)) return null;
    geometry.boundingBox = new THREE.Box3(
      new THREE.Vector3(minX, minY, minZ),
      new THREE.Vector3(maxX, maxY, maxZ),
    );
    return geometry.boundingBox;
  }

  geometry.computeBoundingBox();
  const computed = geometry.boundingBox as THREE.Box3 | null;
  return computed && !computed.isEmpty() ? computed : null;
}

function computeRootSpaceBox(
  geometry: THREE.BufferGeometry,
  m: Float32Array | number[],
): CreviceAOBox | null {
  const lb = ensureFastBoundingBox(geometry);
  if (!lb) return null;

  const lx0 = lb.min.x, ly0 = lb.min.y, lz0 = lb.min.z;
  const lx1 = lb.max.x, ly1 = lb.max.y, lz1 = lb.max.z;

  const m00 = m[0], m01 = m[4], m02 = m[8], m03 = m[12];
  const m10 = m[1], m11 = m[5], m12 = m[9], m13 = m[13];
  const m20 = m[2], m21 = m[6], m22 = m[10], m23 = m[14];

  const xa0 = m00 * lx0, xb0 = m00 * lx1;
  const ya0 = m01 * ly0, yb0 = m01 * ly1;
  const za0 = m02 * lz0, zb0 = m02 * lz1;
  const minX = m03 + (xa0 < xb0 ? xa0 : xb0) + (ya0 < yb0 ? ya0 : yb0) + (za0 < zb0 ? za0 : zb0);
  const maxX = m03 + (xa0 > xb0 ? xa0 : xb0) + (ya0 > yb0 ? ya0 : yb0) + (za0 > zb0 ? za0 : zb0);

  const xa1 = m10 * lx0, xb1 = m10 * lx1;
  const ya1 = m11 * ly0, yb1 = m11 * ly1;
  const za1 = m12 * lz0, zb1 = m12 * lz1;
  const minY = m13 + (xa1 < xb1 ? xa1 : xb1) + (ya1 < yb1 ? ya1 : yb1) + (za1 < zb1 ? za1 : zb1);
  const maxY = m13 + (xa1 > xb1 ? xa1 : xb1) + (ya1 > yb1 ? ya1 : yb1) + (za1 > zb1 ? za1 : zb1);

  const xa2 = m20 * lx0, xb2 = m20 * lx1;
  const ya2 = m21 * ly0, yb2 = m21 * ly1;
  const za2 = m22 * lz0, zb2 = m22 * lz1;
  const minZ = m23 + (xa2 < xb2 ? xa2 : xb2) + (ya2 < yb2 ? ya2 : yb2) + (za2 < zb2 ? za2 : zb2);
  const maxZ = m23 + (xa2 > xb2 ? xa2 : xb2) + (ya2 > yb2 ? ya2 : yb2) + (za2 > zb2 ? za2 : zb2);

  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null;
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

function boxVolume(b: CreviceAOBox): number {
  return (
    Math.max(0.001, b.maxX - b.minX) *
    Math.max(0.001, b.maxY - b.minY) *
    Math.max(0.001, b.maxZ - b.minZ)
  );
}

function strictlyContainsBox(outer: CreviceAOBox, inner: CreviceAOBox): boolean {
  const eps = 0.01;
  return (
    outer.minX <= inner.minX + eps &&
    outer.minY <= inner.minY + eps &&
    outer.minZ <= inner.minZ + eps &&
    outer.maxX >= inner.maxX - eps &&
    outer.maxY >= inner.maxY - eps &&
    outer.maxZ >= inner.maxZ - eps
  );
}

/**
 * Builds a compact 3D nearest-2-element index grid so every vertex resolves its
 * nearest neighboring element box in O(1) with ZERO inner loops, while computing
 * exact continuous analytical distance to that box (zero voxel stepping!).
 */
function buildNearestTwoGrid(
  elementBoxes: readonly CreviceAOBox[],
  radius: number,
): NearestTwoGrid {
  const numEl = elementBoxes.length;
  const elBoxesFlat = new Float32Array(numEl * 6);

  let gMinX = Infinity, gMinY = Infinity, gMinZ = Infinity;
  let gMaxX = -Infinity, gMaxY = -Infinity, gMaxZ = -Infinity;

  for (let i = 0; i < numEl; i++) {
    const b = elementBoxes[i];
    const off = i * 6;
    elBoxesFlat[off] = b.minX;
    elBoxesFlat[off + 1] = b.maxX;
    elBoxesFlat[off + 2] = b.minY;
    elBoxesFlat[off + 3] = b.maxY;
    elBoxesFlat[off + 4] = b.minZ;
    elBoxesFlat[off + 5] = b.maxZ;

    if (b.minX < gMinX) gMinX = b.minX;
    if (b.maxX > gMaxX) gMaxX = b.maxX;
    if (b.minY < gMinY) gMinY = b.minY;
    if (b.maxY > gMaxY) gMaxY = b.maxY;
    if (b.minZ < gMinZ) gMinZ = b.minZ;
    if (b.maxZ > gMaxZ) gMaxZ = b.maxZ;
  }

  const pad = radius + 0.04;
  const originX = gMinX - pad;
  const originY = gMinY - pad;
  const originZ = gMinZ - pad;
  const spanX = Math.max(0.1, gMaxX - gMinX + pad * 2);
  const spanY = Math.max(0.1, gMaxY - gMinY + pad * 2);
  const spanZ = Math.max(0.1, gMaxZ - gMinZ + pad * 2);

  const maxSpan = Math.max(spanX, spanY, spanZ);
  const cellSize = Math.max(0.08, maxSpan / 28);
  const invCellSize = 1 / cellSize;

  const nx = Math.max(1, Math.min(30, Math.ceil(spanX * invCellSize)));
  const ny = Math.max(1, Math.min(30, Math.ceil(spanY * invCellSize)));
  const nz = Math.max(1, Math.min(30, Math.ceil(spanZ * invCellSize)));
  const numCells = nx * ny * nz;

  const cellE1 = new Int16Array(numCells);
  const cellE2 = new Int16Array(numCells);
  const cellD1Sq = new Float32Array(numCells);
  const cellD2Sq = new Float32Array(numCells);
  cellE1.fill(-1);
  cellE2.fill(-1);
  const reach = radius + cellSize * 0.87; // radius + half voxel diagonal
  const reachSq = reach * reach;
  cellD1Sq.fill(reachSq);
  cellD2Sq.fill(reachSq);

  const maxIx = nx - 1;
  const maxIy = ny - 1;
  const maxIz = nz - 1;
  const strideZ = nx * ny;
  const halfCell = cellSize * 0.5;

  for (let el = 0; el < numEl; el++) {
    const b = elementBoxes[el];
    let x0 = Math.floor((b.minX - reach - originX) * invCellSize);
    let x1 = Math.floor((b.maxX + reach - originX) * invCellSize);
    let y0 = Math.floor((b.minY - reach - originY) * invCellSize);
    let y1 = Math.floor((b.maxY + reach - originY) * invCellSize);
    let z0 = Math.floor((b.minZ - reach - originZ) * invCellSize);
    let z1 = Math.floor((b.maxZ + reach - originZ) * invCellSize);

    if (x0 < 0) x0 = 0;
    if (x1 > maxIx) x1 = maxIx;
    if (y0 < 0) y0 = 0;
    if (y1 > maxIy) y1 = maxIy;
    if (z0 < 0) z0 = 0;
    if (z1 > maxIz) z1 = maxIz;

    for (let iz = z0; iz <= z1; iz++) {
      const cz = originZ + iz * cellSize + halfCell;
      const dz = cz < b.minZ ? b.minZ - cz : cz > b.maxZ ? cz - b.maxZ : 0;
      const dzSq = dz * dz;
      if (dzSq >= reachSq) continue;
      const zOff = iz * strideZ;

      for (let iy = y0; iy <= y1; iy++) {
        const cy = originY + iy * cellSize + halfCell;
        const dy = cy < b.minY ? b.minY - cy : cy > b.maxY ? cy - b.maxY : 0;
        const dyzSq = dzSq + dy * dy;
        if (dyzSq >= reachSq) continue;
        const yzOff = zOff + iy * nx;

        for (let ix = x0; ix <= x1; ix++) {
          const cx = originX + ix * cellSize + halfCell;
          const dx = cx < b.minX ? b.minX - cx : cx > b.maxX ? cx - b.maxX : 0;
          const dSq = dyzSq + dx * dx;
          if (dSq >= reachSq) continue;

          const c = yzOff + ix;
          const d1 = cellD1Sq[c];
          if (dSq < d1) {
            cellD2Sq[c] = d1;
            cellE2[c] = cellE1[c];
            cellD1Sq[c] = dSq;
            cellE1[c] = el;
          } else if (dSq < cellD2Sq[c]) {
            cellD2Sq[c] = dSq;
            cellE2[c] = el;
          }
        }
      }
    }
  }

  return {
    originX,
    originY,
    originZ,
    invCellSize,
    nx,
    ny,
    nz,
    cellE1,
    cellE2,
    elBoxesFlat,
  };
}

/**
 * Monomorphic tight inner loop for pure-translation meshes (0 inner loops, 1 exact box test per seam vertex!).
 */
function fillAOTranslated(
  posArr: Float32Array,
  normArr: Float32Array,
  outArr: Float32Array,
  count: number,
  tx: number,
  ty: number,
  tz: number,
  elMinY: number,
  invSpanY: number,
  bottomAlwaysOne: boolean,
  myElIdx: number,
  hasSkip: boolean,
  skipFlags: Uint8Array,
  grid: NearestTwoGrid,
): void {
  const {
    originX,
    originY,
    originZ,
    invCellSize,
    nx,
    ny,
    nz,
    cellE1,
    cellE2,
    elBoxesFlat,
  } = grid;

  const strideZ = nx * ny;
  const maxIx = nx - 1;
  const maxIy = ny - 1;
  const maxIz = nz - 1;
  const shiftX = tx - originX;
  const shiftY = ty - originY;
  const shiftZ = tz - originZ;

  for (let v = 0, pIdx = 0, o = 0; v < count; v++, pIdx += 3, o += 2) {
    const lx = posArr[pIdx];
    const ly = posArr[pIdx + 1];
    const lz = posArr[pIdx + 2];
    const rawNy = normArr[pIdx + 1];
    const nY = rawNy < -1 ? -1 : rawNy > 1 ? 1 : rawNy === rawNy ? rawNy : 0;

    const ix = ((lx + shiftX) * invCellSize) | 0;
    const iy = ((ly + shiftY) * invCellSize) | 0;
    const iz = ((lz + shiftZ) * invCellSize) | 0;

    let jointAO = 1.0;
    if (
      ix >= 0 && ix <= maxIx &&
      iy >= 0 && iy <= maxIy &&
      iz >= 0 && iz <= maxIz
    ) {
      const c = iz * strideZ + iy * nx + ix;
      const e1 = cellE1[c];
      let targetEl = e1 === myElIdx ? cellE2[c] : e1;
      if (hasSkip && targetEl >= 0 && skipFlags[targetEl] !== 0) {
        const alt = targetEl === e1 ? cellE2[c] : e1;
        targetEl = alt !== myElIdx && (alt < 0 || skipFlags[alt] === 0) ? alt : -1;
      }

      if (targetEl >= 0) {
        const vx = lx + tx;
        const vz = lz + tz;
        const vyTmp = ly + ty;
        const off = targetEl * 6;
        const b0 = elBoxesFlat[off];
        const b1 = elBoxesFlat[off + 1];
        const dx = vx < b0 ? b0 - vx : vx > b1 ? vx - b1 : 0;
        const dSqX = dx * dx;
        if (dSqX < JOINT_RADIUS_SQ) {
          const b2 = elBoxesFlat[off + 2];
          const b3 = elBoxesFlat[off + 3];
          const dy = vyTmp < b2 ? b2 - vyTmp : vyTmp > b3 ? vyTmp - b3 : 0;
          const dSqXY = dSqX + dy * dy;
          if (dSqXY < JOINT_RADIUS_SQ) {
            const b4 = elBoxesFlat[off + 4];
            const b5 = elBoxesFlat[off + 5];
            const dz = vz < b4 ? b4 - vz : vz > b5 ? vz - b5 : 0;
            const dSq = dSqXY + dz * dz;
            if (dSq <= 1e-10) {
              jointAO = 0.28;
            } else if (dSq < JOINT_RADIUS_SQ) {
              const tJ = Math.sqrt(dSq) * INV_JOINT_RADIUS;
              jointAO = 0.28 + 0.72 * (tJ * tJ * (3 - 2 * tJ));
            }
          }
        }
      }
    }

    const vy = ly + ty;

    let overhangAO: number;
    if (nY >= 0.15) {
      overhangAO = 1.0;
    } else if (nY <= -0.8) {
      overhangAO = 0.45;
    } else {
      const tO = (nY + 0.8) * INV_OVERHANG_SPAN;
      overhangAO = 0.45 + 0.55 * (tO * tO * (3 - 2 * tO));
    }

    const safeVy = vy === vy ? vy : elMinY;
    let rawAO = jointAO < overhangAO ? jointAO : overhangAO;
    if (!bottomAlwaysOne) {
      const localBaseDist = safeVy > elMinY ? safeVy - elMinY : 0;
      const groundDist = safeVy >= -0.05 ? (safeVy > 0 ? safeVy : 0) : localBaseDist;
      const contactDist = localBaseDist < groundDist ? localBaseDist : groundDist;
      if (contactDist < 0.28) {
        let bottomAO: number;
        if (contactDist <= 0) {
          bottomAO = 0.58;
        } else {
          const tB = contactDist * INV_BOTTOM_SPAN;
          bottomAO = 0.58 + 0.42 * (tB * tB * (3 - 2 * tB));
        }
        rawAO *= 0.65 + 0.35 * bottomAO;
      }
    }
    outArr[o] = rawAO < 0.18 ? 0.18 : rawAO > 1.0 ? 1.0 : rawAO;

    if (nY <= 0.25 || jointAO <= 0.65) {
      outArr[o + 1] = 0.0;
    } else {
      const tU = nY >= 0.9 ? 1.0 : (nY - 0.25) * INV_UP_SPAN;
      const sU = tU * tU * (3 - 2 * tU);
      const tC = jointAO >= 1.0 ? 1.0 : (jointAO - 0.65) * INV_CLEAR_SPAN;
      const sC = tC * tC * (3 - 2 * tC);
      const rawRelH = (safeVy - elMinY) * invSpanY;
      const relH = rawRelH < 0 ? 0 : rawRelH > 1 ? 1 : rawRelH;
      const hi = sU * sC * (0.45 + 0.55 * relH);
      outArr[o + 1] = hi < 0 ? 0 : hi > 1 ? 1 : hi;
    }
  }
}

/**
 * Monomorphic tight inner loop for rotated/scaled meshes (0 inner loops, 1 exact box test per seam vertex!).
 */
function fillAOTransformed(
  posArr: Float32Array,
  normArr: Float32Array,
  outArr: Float32Array,
  count: number,
  me: Float64Array,
  n00: number, n01: number, n02: number,
  n10: number, n11: number, n12: number,
  n20: number, n21: number, n22: number,
  preserveUnitNy: boolean,
  elMinY: number,
  invSpanY: number,
  bottomAlwaysOne: boolean,
  myElIdx: number,
  hasSkip: boolean,
  skipFlags: Uint8Array,
  grid: NearestTwoGrid,
): void {
  const m00 = me[0], m01 = me[4], m02 = me[8], m03 = me[12];
  const m10 = me[1], m11 = me[5], m12 = me[9], m13 = me[13];
  const m20 = me[2], m21 = me[6], m22 = me[10], m23 = me[14];

  const {
    originX,
    originY,
    originZ,
    invCellSize,
    nx,
    ny,
    nz,
    cellE1,
    cellE2,
    elBoxesFlat,
  } = grid;

  const strideZ = nx * ny;
  const maxIx = nx - 1;
  const maxIy = ny - 1;
  const maxIz = nz - 1;

  for (let v = 0, pIdx = 0, o = 0; v < count; v++, pIdx += 3, o += 2) {
    const lx = posArr[pIdx];
    const ly = posArr[pIdx + 1];
    const lz = posArr[pIdx + 2];

    const vx = m00 * lx + m01 * ly + m02 * lz + m03;
    const vy = m10 * lx + m11 * ly + m12 * lz + m13;
    const vz = m20 * lx + m21 * ly + m22 * lz + m23;

    let nY = 0;
    if (preserveUnitNy) {
      const rawNy = normArr[pIdx + 1];
      nY = rawNy < -1 ? -1 : rawNy > 1 ? 1 : rawNy === rawNy ? rawNy : 0;
    } else {
      const lnx = normArr[pIdx];
      const lny = normArr[pIdx + 1];
      const lnz = normArr[pIdx + 2];
      const wnx = n00 * lnx + n01 * lny + n02 * lnz;
      const wny = n10 * lnx + n11 * lny + n12 * lnz;
      const wnz = n20 * lnx + n21 * lny + n22 * lnz;
      const nLenSq = wnx * wnx + wny * wny + wnz * wnz;
      if (nLenSq > 1e-12) {
        const rawNy = wny / Math.sqrt(nLenSq);
        nY = rawNy < -1 ? -1 : rawNy > 1 ? 1 : rawNy;
      }
    }

    const ix = ((vx - originX) * invCellSize) | 0;
    const iy = ((vy - originY) * invCellSize) | 0;
    const iz = ((vz - originZ) * invCellSize) | 0;

    let jointAO = 1.0;
    if (
      ix >= 0 && ix <= maxIx &&
      iy >= 0 && iy <= maxIy &&
      iz >= 0 && iz <= maxIz
    ) {
      const c = iz * strideZ + iy * nx + ix;
      const e1 = cellE1[c];
      let targetEl = e1 === myElIdx ? cellE2[c] : e1;
      if (hasSkip && targetEl >= 0 && skipFlags[targetEl] !== 0) {
        const alt = targetEl === e1 ? cellE2[c] : e1;
        targetEl = alt !== myElIdx && (alt < 0 || skipFlags[alt] === 0) ? alt : -1;
      }

      if (targetEl >= 0) {
        const off = targetEl * 6;
        const b0 = elBoxesFlat[off];
        const b1 = elBoxesFlat[off + 1];
        const dx = vx < b0 ? b0 - vx : vx > b1 ? vx - b1 : 0;
        const dSqX = dx * dx;
        if (dSqX < JOINT_RADIUS_SQ) {
          const b2 = elBoxesFlat[off + 2];
          const b3 = elBoxesFlat[off + 3];
          const dy = vy < b2 ? b2 - vy : vy > b3 ? vy - b3 : 0;
          const dSqXY = dSqX + dy * dy;
          if (dSqXY < JOINT_RADIUS_SQ) {
            const b4 = elBoxesFlat[off + 4];
            const b5 = elBoxesFlat[off + 5];
            const dz = vz < b4 ? b4 - vz : vz > b5 ? vz - b5 : 0;
            const dSq = dSqXY + dz * dz;
            if (dSq <= 1e-10) {
              jointAO = 0.28;
            } else if (dSq < JOINT_RADIUS_SQ) {
              const tJ = Math.sqrt(dSq) * INV_JOINT_RADIUS;
              jointAO = 0.28 + 0.72 * (tJ * tJ * (3 - 2 * tJ));
            }
          }
        }
      }
    }

    let overhangAO: number;
    if (nY >= 0.15) {
      overhangAO = 1.0;
    } else if (nY <= -0.8) {
      overhangAO = 0.45;
    } else {
      const tO = (nY + 0.8) * INV_OVERHANG_SPAN;
      overhangAO = 0.45 + 0.55 * (tO * tO * (3 - 2 * tO));
    }

    const safeVy = vy === vy ? vy : elMinY;
    let rawAO = jointAO < overhangAO ? jointAO : overhangAO;
    if (!bottomAlwaysOne) {
      const localBaseDist = safeVy > elMinY ? safeVy - elMinY : 0;
      const groundDist = safeVy >= -0.05 ? (safeVy > 0 ? safeVy : 0) : localBaseDist;
      const contactDist = localBaseDist < groundDist ? localBaseDist : groundDist;
      if (contactDist < 0.28) {
        let bottomAO: number;
        if (contactDist <= 0) {
          bottomAO = 0.58;
        } else {
          const tB = contactDist * INV_BOTTOM_SPAN;
          bottomAO = 0.58 + 0.42 * (tB * tB * (3 - 2 * tB));
        }
        rawAO *= 0.65 + 0.35 * bottomAO;
      }
    }
    outArr[o] = rawAO < 0.18 ? 0.18 : rawAO > 1.0 ? 1.0 : rawAO;

    if (nY <= 0.25 || jointAO <= 0.65) {
      outArr[o + 1] = 0.0;
    } else {
      const tU = nY >= 0.9 ? 1.0 : (nY - 0.25) * INV_UP_SPAN;
      const sU = tU * tU * (3 - 2 * tU);
      const tC = jointAO >= 1.0 ? 1.0 : (jointAO - 0.65) * INV_CLEAR_SPAN;
      const sC = tC * tC * (3 - 2 * tC);
      const rawRelH = (safeVy - elMinY) * invSpanY;
      const relH = rawRelH < 0 ? 0 : rawRelH > 1 ? 1 : rawRelH;
      const hi = sU * sC * (0.45 + 0.55 * relH);
      outArr[o + 1] = hi < 0 ? 0 : hi > 1 ? 1 : hi;
    }
  }
}

/**
 * Exact fallback for rare meshes enclosed in a phantom-air AABB (e.g. dormers on a pitched roof)
 * or geometries with interleaved/missing attributes.
 */
function fillAOExactFiltered(
  pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  norm: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined,
  outArr: Float32Array,
  me: Float64Array,
  n00: number, n01: number, n02: number,
  n10: number, n11: number, n12: number,
  n20: number, n21: number, n22: number,
  elMinY: number,
  elMaxY: number,
  myElIdx: number,
  myBox: CreviceAOBox,
  skipFlags: Uint8Array,
  elementBoxes: readonly CreviceAOBox[],
): void {
  const m00 = me[0], m01 = me[4], m02 = me[8], m03 = me[12];
  const m10 = me[1], m11 = me[5], m12 = me[9], m13 = me[13];
  const m20 = me[2], m21 = me[6], m22 = me[10], m23 = me[14];

  const r = HAND_PAINT_JOINT_RADIUS;
  const neighborBoxes: CreviceAOBox[] = [];
  for (let i = 0; i < elementBoxes.length; i++) {
    if (i === myElIdx || skipFlags[i] !== 0) continue;
    const ob = elementBoxes[i];
    if (
      ob.maxX < myBox.minX - r ||
      ob.minX > myBox.maxX + r ||
      ob.maxY < myBox.minY - r ||
      ob.minY > myBox.maxY + r ||
      ob.maxZ < myBox.minZ - r ||
      ob.minZ > myBox.maxZ + r
    ) {
      continue;
    }
    neighborBoxes.push(ob);
  }

  for (let v = 0, o = 0; v < pos.count; v++, o += 2) {
    const lx = pos.getX(v);
    const ly = pos.getY(v);
    const lz = pos.getZ(v);
    const vx = m00 * lx + m01 * ly + m02 * lz + m03;
    const vy = m10 * lx + m11 * ly + m12 * lz + m13;
    const vz = m20 * lx + m21 * ly + m22 * lz + m23;

    let nx = 0, ny = 0, nz = 0;
    if (norm) {
      const lnx = norm.getX(v);
      const lny = norm.getY(v);
      const lnz = norm.getZ(v);
      const wnx = n00 * lnx + n01 * lny + n02 * lnz;
      const wny = n10 * lnx + n11 * lny + n12 * lnz;
      const wnz = n20 * lnx + n21 * lny + n22 * lnz;
      const nLenSq = wnx * wnx + wny * wny + wnz * wnz;
      if (nLenSq > 1e-12) {
        const inv = 1 / Math.sqrt(nLenSq);
        nx = wnx * inv;
        ny = wny * inv;
        nz = wnz * inv;
      }
    }

    const res = computeVertexCreviceAO({
      vx,
      vy,
      vz,
      nx,
      ny,
      nz,
      elementMinY: elMinY,
      elementMaxY: elMaxY,
      neighborBoxes,
    });
    outArr[o] = res.ao;
    outArr[o + 1] = res.highlight;
  }
}

function collectVisibleMeshesInRootSpace(
  node: THREE.Object3D,
  parentMatrix: THREE.Matrix4,
  depth: number,
  inheritedElementId: string | null,
  entries: CollectedMeshEntry[],
  sigParts: string[],
): boolean {
  let allHaveValidAttr = true;
  const localMat = getStackMatrix(depth);

  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i];
    if (!child.visible || child.userData?.isVfx) continue;

    child.updateMatrix();
    localMat.multiplyMatrices(parentMatrix, child.matrix);

    const ownElId =
      typeof child.userData?.elementId === 'string' &&
      child.userData.elementId.length > 0
        ? (child.userData.elementId as string)
        : inheritedElementId;

    if (child instanceof THREE.InstancedMesh && child.geometry) {
      const pos = child.geometry.getAttribute('position');
      if (pos && pos.count > 0) {
        const existingAttr = child.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE);
        if (!existingAttr || existingAttr.count !== pos.count) {
          const lb = ensureFastBoundingBox(child.geometry);
          const minY = lb ? lb.min.y : 0;
          const maxY = lb ? lb.max.y : 1;
          const invSpan = 1 / Math.max(1e-4, maxY - minY);
          const norm = child.geometry.getAttribute('normal');
          const out = new Float32Array(pos.count * 2);
          for (let k = 0; k < pos.count; k++) {
            const hFrac = clamp((pos.getY(k) - minY) * invSpan, 0, 1);
            const ny = norm ? clamp(norm.getY(k), -1, 1) : 0.5;
            const baseShade = 0.72 + 0.28 * Math.min(1, hFrac * 2.2);
            const overShade = 0.8 + 0.2 * clamp((ny + 0.5) / 1.2, 0, 1);
            out[k * 2] = clamp(baseShade * overShade, 0.58, 1.0);
            out[k * 2 + 1] = clamp(Math.max(0, ny - 0.2) * (0.4 + 0.6 * hFrac), 0, 1);
          }
          child.geometry.setAttribute(
            HAND_PAINT_AO_ATTRIBUTE,
            new THREE.Float32BufferAttribute(out, 2),
          );
        }
      }
    } else if (child instanceof THREE.Mesh && child.geometry) {
      const pos = child.geometry.getAttribute('position');
      if (pos && pos.count > 0) {
        const e = localMat.elements;
        const box = computeRootSpaceBox(child.geometry, e);
        if (box) {
          const elementId = ownElId ?? `mesh:${child.uuid}`;
          sigParts.push(
            `${child.uuid}:${child.geometry.uuid}:${pos.count}:${elementId}:` +
              `${round3(e[0])},${round3(e[5])},${round3(e[10])},` +
              `${round3(e[12])},${round3(e[13])},${round3(e[14])},` +
              `${round3(e[2])},${round3(e[8])}`,
          );

          const existingAttr = child.geometry.getAttribute(HAND_PAINT_AO_ATTRIBUTE);
          if (!existingAttr || existingAttr.count !== pos.count) {
            allHaveValidAttr = false;
          }

          const matCopy = new Float64Array(16);
          for (let k = 0; k < 16; k++) matCopy[k] = e[k];

          entries.push({
            mesh: child,
            elementId,
            elementIdx: -1,
            matElements: matCopy,
            box,
            volume: boxVolume(box),
          });
        }
      }
    }

    if (child.children.length > 0) {
      const subOk = collectVisibleMeshesInRootSpace(
        child,
        localMat,
        depth + 1,
        ownElId,
        entries,
        sigParts,
      );
      if (!subOk) allHaveValidAttr = false;
    }
  }

  return allHaveValidAttr;
}

function boxesWithinDistance(
  a: CreviceAOBox,
  b: CreviceAOBox,
  radius: number,
): boolean {
  return (
    a.maxX >= b.minX - radius &&
    a.minX <= b.maxX + radius &&
    a.maxY >= b.minY - radius &&
    a.minY <= b.maxY + radius &&
    a.maxZ >= b.minZ - radius &&
    a.minZ <= b.maxZ + radius
  );
}

/**
 * Ensures every visible mesh geometry inside `buildingRoot` carries an independent
 * geometry-driven `Float32BufferAttribute('aHandPaintAO', 2)` (x = crevice/joint AO,
 * y = exposed upper-edge ridge highlight) in building-root local space.
 *
 * - Memoized by visible-element/transform signature (independent of `buildingRoot.rotation.y`,
 *   materials, and lighting) so slider drags skip recomputation completely.
 * - Supports incremental updates via `dirtyElementIds`: recomputes ONLY dirty elements
 *   plus neighbors within `HAND_PAINT_JOINT_RADIUS` of a dirty element's current/previous box.
 * - Uses an O(1) nearest-2-element 3D index grid + analytical per-vertex box distance
 *   (zero inner loops, zero voxel stepping) for blazing speed even on ~1M-vertex castles.
 * - Only clones a BufferGeometry when referenced by multiple distinct meshes.
 */
export function applyBuildingHandPaintAO(
  buildingRoot: THREE.Group,
  force: boolean = false,
  dirtyElementIds?: ReadonlySet<string>,
): void {
  const entries: CollectedMeshEntry[] = [];
  const sigParts: string[] = [];

  const allHaveValidAttr = collectVisibleMeshesInRootSpace(
    buildingRoot,
    IDENTITY_MAT4,
    0,
    null,
    entries,
    sigParts,
  );

  if (entries.length === 0) {
    buildingSignatureCache.set(buildingRoot, '');
    buildingElementBoxesCache.delete(buildingRoot);
    return;
  }

  const signature = sigParts.join('|');
  if (
    !force &&
    allHaveValidAttr &&
    buildingSignatureCache.get(buildingRoot) === signature
  ) {
    return;
  }

  // 1. Aggregate ONE tight building-root-space Box3 per elementId
  const elementIdToIdx = new Map<string, number>();
  const elementIds: string[] = [];
  const elementBoxes: CreviceAOBox[] = [];
  const elementVolumes: number[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const b = entry.box;
    let idx = elementIdToIdx.get(entry.elementId);
    if (idx === undefined) {
      idx = elementBoxes.length;
      elementIdToIdx.set(entry.elementId, idx);
      elementIds.push(entry.elementId);
      elementBoxes.push({
        minX: b.minX,
        minY: b.minY,
        minZ: b.minZ,
        maxX: b.maxX,
        maxY: b.maxY,
        maxZ: b.maxZ,
      });
    } else {
      const eb = elementBoxes[idx];
      if (b.minX < eb.minX) eb.minX = b.minX;
      if (b.minY < eb.minY) eb.minY = b.minY;
      if (b.minZ < eb.minZ) eb.minZ = b.minZ;
      if (b.maxX > eb.maxX) eb.maxX = b.maxX;
      if (b.maxY > eb.maxY) eb.maxY = b.maxY;
      if (b.maxZ > eb.maxZ) eb.maxZ = b.maxZ;
    }
    entry.elementIdx = idx;
  }

  for (let i = 0; i < elementBoxes.length; i++) {
    elementVolumes.push(boxVolume(elementBoxes[i]));
  }

  // Determine incremental dirty element set (dirty elements + neighbors within HAND_PAINT_JOINT_RADIUS)
  const prevBoxesById = buildingElementBoxesCache.get(buildingRoot);
  let recomputeElementMask: Uint8Array | null = null;
  if (!force && dirtyElementIds && dirtyElementIds.size > 0 && prevBoxesById) {
    const dirtyBoxes: CreviceAOBox[] = [];
    for (const id of dirtyElementIds) {
      const curIdx = elementIdToIdx.get(id);
      if (curIdx !== undefined) dirtyBoxes.push(elementBoxes[curIdx]);
      const prevBox = prevBoxesById.get(id);
      if (prevBox) dirtyBoxes.push(prevBox);
    }
    if (dirtyBoxes.length > 0) {
      recomputeElementMask = new Uint8Array(elementBoxes.length);
      for (let i = 0; i < elementBoxes.length; i++) {
        if (dirtyElementIds.has(elementIds[i])) {
          recomputeElementMask[i] = 1;
          continue;
        }
        const eb = elementBoxes[i];
        for (let d = 0; d < dirtyBoxes.length; d++) {
          if (boxesWithinDistance(eb, dirtyBoxes[d], HAND_PAINT_JOINT_RADIUS)) {
            recomputeElementMask[i] = 1;
            break;
          }
        }
      }
    }
  }

  // 2. Build O(1) nearest-2-element 3D lookup grid
  const grid = buildNearestTwoGrid(elementBoxes, HAND_PAINT_JOINT_RADIUS);
  const skipFlags = new Uint8Array(elementBoxes.length);

  // Pre-sort element indices by minX so containment check avoids full O(M * E) scan
  const sortedByMinX = elementBoxes.map((_, idx) => idx);
  sortedByMinX.sort((a, b) => elementBoxes[a].minX - elementBoxes[b].minX);
  const containerSkipCache = new Map<number, number[]>();
  const getContainersForElement = (elIdx: number): number[] => {
    const cached = containerSkipCache.get(elIdx);
    if (cached) return cached;
    const ownElBox = elementBoxes[elIdx];
    const ownElVol4 = elementVolumes[elIdx] * 4;
    const list: number[] = [];
    const maxMinX = ownElBox.minX + 0.01;
    for (let s = 0; s < sortedByMinX.length; s++) {
      const j = sortedByMinX[s];
      const ob = elementBoxes[j];
      if (ob.minX > maxMinX) break;
      if (j === elIdx || ob.maxX < ownElBox.maxX - 0.01) continue;
      if (elementVolumes[j] > ownElVol4 && strictlyContainsBox(ob, ownElBox)) {
        list.push(j);
      }
    }
    containerSkipCache.set(elIdx, list);
    return list;
  };

  // Count geometry references so single-owner geometries are never cloned unnecessarily
  const geoRefCount = new Map<THREE.BufferGeometry, number>();
  for (let i = 0; i < entries.length; i++) {
    const g = entries[i].mesh.geometry;
    geoRefCount.set(g, (geoRefCount.get(g) ?? 0) + 1);
  }

  // 3. Compute AO (skipping unaffected elements during incremental dirty updates)
  const claimedGeometries = new Set<THREE.BufferGeometry>();
  if (recomputeElementMask) {
    // Pre-seed geometries owned by clean entries so a dirty mesh ordered BEFORE
    // a clean mesh sharing the same BufferGeometry clones instead of clobbering it.
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (recomputeElementMask[entry.elementIdx] !== 0) continue;
      const g = entry.mesh.geometry;
      const pos = g.getAttribute('position');
      const existingAttr = g.getAttribute(HAND_PAINT_AO_ATTRIBUTE);
      if (pos && pos.count > 0 && existingAttr && existingAttr.count === pos.count) {
        claimedGeometries.add(g);
      }
    }
  }
  let anyCloned = false;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const myElIdx = entry.elementIdx;
    let geo = entry.mesh.geometry;
    const pos = geo.getAttribute('position');
    if (!pos || pos.count === 0) continue;

    if (recomputeElementMask && recomputeElementMask[myElIdx] === 0) {
      const existingAttr = geo.getAttribute(HAND_PAINT_AO_ATTRIBUTE);
      if (existingAttr && existingAttr.count === pos.count) {
        claimedGeometries.add(geo);
        continue;
      }
    }

    if ((geoRefCount.get(geo) ?? 0) > 1 && claimedGeometries.has(geo)) {
      geo = geo.clone();
      entry.mesh.geometry = geo;
      anyCloned = true;
    }
    claimedGeometries.add(geo);

    let norm = geo.getAttribute('normal');
    if (!norm) {
      geo.computeVertexNormals();
      norm = geo.getAttribute('normal');
    }

    const myBox = entry.box;
    const ownElBox = elementBoxes[myElIdx];
    const containers = getContainersForElement(myElIdx);
    const hasSkip = containers.length > 0;
    if (hasSkip) {
      skipFlags.fill(0);
      for (let c = 0; c < containers.length; c++) {
        skipFlags[containers[c]] = 1;
      }
    }

    const elMinY = ownElBox.minY;
    const elMaxY = ownElBox.maxY;
    const invSpanY = 1 / Math.max(1e-4, elMaxY - elMinY);
    const bottomAlwaysOne = myBox.minY >= elMinY + 0.28 && myBox.minY >= 0.28;

    const count = pos.count;
    const existingAttr = geo.getAttribute(HAND_PAINT_AO_ATTRIBUTE);
    let outArray: Float32Array;
    let reuseAttr = false;

    if (
      existingAttr instanceof THREE.BufferAttribute &&
      existingAttr.itemSize === 2 &&
      existingAttr.count === count &&
      existingAttr.array instanceof Float32Array
    ) {
      outArray = existingAttr.array;
      reuseAttr = true;
    } else {
      outArray = new Float32Array(count * 2);
    }

    const me = entry.matElements;
    const posDirect =
      !(pos as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute &&
      pos.itemSize === 3 &&
      pos.array instanceof Float32Array
        ? (pos.array as Float32Array)
        : null;
    const normDirect =
      norm &&
      !(norm as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute &&
      norm.itemSize === 3 &&
      norm.array instanceof Float32Array
        ? (norm.array as Float32Array)
        : null;

    const isPureTranslation =
      Math.abs(me[0] - 1) < 1e-6 &&
      Math.abs(me[5] - 1) < 1e-6 &&
      Math.abs(me[10] - 1) < 1e-6 &&
      Math.abs(me[4]) < 1e-6 &&
      Math.abs(me[8]) < 1e-6 &&
      Math.abs(me[1]) < 1e-6 &&
      Math.abs(me[9]) < 1e-6 &&
      Math.abs(me[2]) < 1e-6 &&
      Math.abs(me[6]) < 1e-6;

    if (isPureTranslation && posDirect && normDirect) {
      fillAOTranslated(
        posDirect,
        normDirect,
        outArray,
        count,
        me[12],
        me[13],
        me[14],
        elMinY,
        invSpanY,
        bottomAlwaysOne,
        myElIdx,
        hasSkip,
        skipFlags,
        grid,
      );
    } else {
      for (let k = 0; k < 16; k++) SCRATCH_MAT4.elements[k] = me[k];
      if (Math.abs(SCRATCH_MAT4.determinant()) > 1e-10) {
        SCRATCH_NORMAL_MAT.getNormalMatrix(SCRATCH_MAT4);
      } else {
        SCRATCH_NORMAL_MAT.identity();
      }
      const ne = SCRATCH_NORMAL_MAT.elements;
      const n00 = ne[0], n01 = ne[3], n02 = ne[6];
      const n10 = ne[1], n11 = ne[4], n12 = ne[7];
      const n20 = ne[2], n21 = ne[5], n22 = ne[8];

      if (posDirect && normDirect) {
        const preserveUnitNy =
          Math.abs(n10) < 1e-5 &&
          Math.abs(n12) < 1e-5 &&
          Math.abs(n01) < 1e-5 &&
          Math.abs(n21) < 1e-5 &&
          n11 > 0 &&
          Math.abs(n00 * n00 + n20 * n20 - n11 * n11) < 1e-4;

        fillAOTransformed(
          posDirect,
          normDirect,
          outArray,
          count,
          me,
          n00, n01, n02,
          n10, n11, n12,
          n20, n21, n22,
          preserveUnitNy,
          elMinY,
          invSpanY,
          bottomAlwaysOne,
          myElIdx,
          hasSkip,
          skipFlags,
          grid,
        );
      } else {
        fillAOExactFiltered(
          pos,
          norm,
          outArray,
          me,
          n00, n01, n02,
          n10, n11, n12,
          n20, n21, n22,
          elMinY,
          elMaxY,
          myElIdx,
          myBox,
          skipFlags,
          elementBoxes,
        );
      }
    }

    if (reuseAttr && existingAttr) {
      existingAttr.needsUpdate = true;
    } else {
      geo.setAttribute(
        HAND_PAINT_AO_ATTRIBUTE,
        new THREE.Float32BufferAttribute(outArray, 2),
      );
    }
  }

  const nextBoxesById = new Map<string, CreviceAOBox>();
  for (let i = 0; i < elementIds.length; i++) {
    nextBoxesById.set(elementIds[i], elementBoxes[i]);
  }
  buildingElementBoxesCache.set(buildingRoot, nextBoxesById);

  if (anyCloned) {
    const finalSigParts: string[] = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const pos = entry.mesh.geometry.getAttribute('position');
      const e = entry.matElements;
      finalSigParts.push(
        `${entry.mesh.uuid}:${entry.mesh.geometry.uuid}:${pos ? pos.count : 0}:${entry.elementId}:` +
          `${round3(e[0])},${round3(e[5])},${round3(e[10])},` +
          `${round3(e[12])},${round3(e[13])},${round3(e[14])},` +
          `${round3(e[2])},${round3(e[8])}`,
      );
    }
    buildingSignatureCache.set(buildingRoot, finalSigParts.join('|'));
  } else {
    buildingSignatureCache.set(buildingRoot, signature);
  }
}
