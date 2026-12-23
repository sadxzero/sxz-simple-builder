import * as THREE from 'three';
import { DEFAULT_DEFORM, type DeformConfig } from '../../types/blueprint';

export interface DeformBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export function normalizeDeformConfig(
  cfg?: Partial<DeformConfig> | null,
  defaultYStart: number = 0,
): DeformConfig {
  return {
    ...DEFAULT_DEFORM,
    yStart: defaultYStart,
    ...(cfg ?? {}),
  };
}

export function isDeformActive(cfg?: Partial<DeformConfig> | null): boolean {
  if (!cfg) return false;
  return (
    Math.abs(cfg.taper ?? 0) > 1e-4 ||
    Math.abs(cfg.flare ?? 0) > 1e-4 ||
    Math.abs(cfg.bulge ?? 0) > 1e-4 ||
    Math.abs(cfg.bendX ?? 0) > 1e-4 ||
    Math.abs(cfg.bendZ ?? 0) > 1e-4 ||
    Math.abs(cfg.leanX ?? 0) > 1e-4 ||
    Math.abs(cfg.leanZ ?? 0) > 1e-4 ||
    Math.abs(cfg.sag ?? 0) > 1e-4 ||
    Math.abs(cfg.twist ?? 0) > 1e-4 ||
    Math.abs(cfg.jitter ?? 0) > 1e-4
  );
}

export function needsEdgeSubdivisionForDeform(cfg?: Partial<DeformConfig> | null): boolean {
  if (!cfg) return false;
  return (
    Math.abs(cfg.flare ?? 0) > 1e-4 ||
    Math.abs(cfg.bulge ?? 0) > 1e-4 ||
    Math.abs(cfg.bendX ?? 0) > 1e-4 ||
    Math.abs(cfg.bendZ ?? 0) > 1e-4 ||
    Math.abs(cfg.sag ?? 0) > 1e-4 ||
    Math.abs(cfg.twist ?? 0) > 1e-4 ||
    Math.abs(cfg.jitter ?? 0) > 1e-4
  );
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Deterministic smooth 3D spatial wave field for continuous handcrafted jitter.
 * Because it depends ONLY on world/space coordinates (x, y, z), touching vertices
 * from adjacent elements move identically and joints NEVER crack!
 */
function smoothSpatialNoise(x: number, y: number, z: number, seed: number): [number, number, number] {
  const s = seed * 1.371;
  const nx =
    Math.sin(y * 2.3 + z * 1.9 + s) * 0.55 +
    Math.cos(x * 3.1 - y * 1.7 + s * 1.7) * 0.45;
  const ny =
    Math.sin(x * 2.1 + z * 2.4 + s * 2.3) * 0.55 +
    Math.cos(z * 3.3 + y * 1.5 - s) * 0.45;
  const nz =
    Math.sin(x * 2.5 - y * 2.1 + s * 0.9) * 0.55 +
    Math.cos(y * 2.9 + x * 1.6 + s * 2.1) * 0.45;
  return [nx, ny, nz];
}

/**
 * Evaluates a continuous, seam-preserving stylized architectural deformation field
 * at point (x, y, z) within `bounds`. Keeps points at `y <= minY + yStart` strictly
 * anchored to the grid plane so footprints & ground contacts never drift.
 */
export function evaluateDeformPoint(
  x: number,
  y: number,
  z: number,
  bounds: DeformBounds,
  cfg: DeformConfig,
  out: THREE.Vector3,
): THREE.Vector3 {
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cz = (bounds.minZ + bounds.maxZ) * 0.5;
  const halfW = Math.max(0.25, (bounds.maxX - bounds.minX) * 0.5);
  const halfD = Math.max(0.25, (bounds.maxZ - bounds.minZ) * 0.5);
  const hSpan = Math.max(0.25, bounds.maxY - bounds.minY);
  const yStart = Math.max(0, Math.min(cfg.yStart ?? 0, hSpan * 0.45));

  const yRel = y - bounds.minY;
  const effSpan = Math.max(0.2, hSpan - yStart);
  const t = clamp((yRel - yStart) / effSpan, 0, 1);
  // Smooth ground anchor ramp so base stays locked to Y = 0 and footprint grid
  const anchor = yStart > 1e-4 ? smoothstep(0, 0.14, t) : smoothstep(0, 0.04, t);

  let dx = x - cx;
  let dz = z - cz;
  let dy = y;

  // 1. Horizontal silhouette scaling: taper (top wider/narrower), bulge (belly/waist), flare (pagoda swoop)
  let scaleXZ = 1.0;
  if (Math.abs(cfg.taper) > 1e-4) {
    scaleXZ += cfg.taper * t * 0.48;
  }
  if (Math.abs(cfg.bulge) > 1e-4) {
    scaleXZ += cfg.bulge * Math.sin(t * Math.PI) * 0.42;
  }
  if (Math.abs(cfg.flare) > 1e-4) {
    // Concave pagoda/skirt swoop: flares near lower eaves while pinching mid-slope gently
    const lowerFlare = (1 - t) * (1 - t) * 0.46;
    const midPinch = -Math.sin(t * Math.PI) * 0.24;
    scaleXZ += cfg.flare * (lowerFlare + midPinch) * anchor;
  }
  scaleXZ = Math.max(0.25, scaleXZ);
  dx *= scaleXZ;
  dz *= scaleXZ;

  // 2. Smooth axial twist around Y
  if (Math.abs(cfg.twist) > 1e-4) {
    const ang = cfg.twist * t * anchor;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const nx = dx * c - dz * s;
    const nz = dx * s + dz * c;
    dx = nx;
    dz = nz;
  }

  // 3. Linear artistic lean (skew) & quadratic graceful arc bend
  if (Math.abs(cfg.leanX) > 1e-4) {
    dx += cfg.leanX * t * hSpan * 0.34;
  }
  if (Math.abs(cfg.leanZ) > 1e-4) {
    dz += cfg.leanZ * t * hSpan * 0.34;
  }
  if (Math.abs(cfg.bendX) > 1e-4) {
    const b = cfg.bendX * t * t * hSpan * 0.38;
    dx += b;
    dy -= Math.abs(cfg.bendX) * t * t * hSpan * 0.045;
  }
  if (Math.abs(cfg.bendZ) > 1e-4) {
    const b = cfg.bendZ * t * t * hSpan * 0.38;
    dz += b;
    dy -= Math.abs(cfg.bendZ) * t * t * hSpan * 0.045;
  }

  // 4. Roof/ridge sag + upturned stylized corner lift
  if (Math.abs(cfg.sag) > 1e-4) {
    const rx = (x - cx) / halfW;
    const rz = (z - cz) / halfD;
    const r2 = clamp(rx * rx + rz * rz, 0, 1.5);
    const sagWeight = smoothstep(0.06, 0.38, t);
    const centerDrop = -cfg.sag * Math.max(0, 1.0 - r2 * 0.85) * Math.min(hSpan, 2.2) * 0.22;
    const cornerLift = cfg.sag * Math.max(0, r2 - 0.55) * Math.min(hSpan, 2.2) * 0.16;
    dy += (centerDrop + cornerLift) * sagWeight;
  }

  // 5. Subtle continuous organic handcrafted imperfection (never breaks joints!)
  if (cfg.jitter > 1e-4) {
    const [jx, jy, jz] = smoothSpatialNoise(x, y, z, cfg.seed ?? 1);
    const jAmp = cfg.jitter * anchor;
    dx += jx * jAmp;
    dy += jy * jAmp * 0.65;
    dz += jz * jAmp;
  }

  // Never push vertices below the ground anchor plane when originally >= minY
  if (y >= bounds.minY - 1e-4 && dy < bounds.minY) {
    dy = bounds.minY;
  }

  return out.set(cx + dx, dy, cz + dz);
}

/**
 * Linear longest-edge bisection subdivision for BufferGeometry.
 * Splits only triangles whose longest edge exceeds `maxEdgeLen`, preserving
 * sharp bevels, UVs, and vertex colors so flat boxes/roofs bend smoothly instead
 * of skewing like rigid cardboard.
 */
export function subdivideLongEdges(
  geometry: THREE.BufferGeometry,
  maxEdgeLen: number = 0.34,
  maxPasses: number = 3,
  maxTriangles: number = 24000,
): THREE.BufferGeometry {
  const srcPos = geometry.getAttribute('position');
  if (!srcPos || srcPos.count < 3) return geometry;

  // Quick check: if every edge is already short enough, return geometry untouched (0 allocations!)
  const index = geometry.getIndex();
  const triCount0 = index ? Math.floor(index.count / 3) : Math.floor(srcPos.count / 3);
  if (triCount0 <= 0 || triCount0 >= maxTriangles) return geometry;

  const maxLenSq = maxEdgeLen * maxEdgeLen;
  let needsSplit = false;
  for (let t = 0; t < triCount0; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    const x0 = srcPos.getX(i0), y0 = srcPos.getY(i0), z0 = srcPos.getZ(i0);
    const x1 = srcPos.getX(i1), y1 = srcPos.getY(i1), z1 = srcPos.getZ(i1);
    const x2 = srcPos.getX(i2), y2 = srcPos.getY(i2), z2 = srcPos.getZ(i2);
    const d01 = (x1 - x0) ** 2 + (y1 - y0) ** 2 + (z1 - z0) ** 2;
    const d12 = (x2 - x1) ** 2 + (y2 - y1) ** 2 + (z2 - z1) ** 2;
    const d20 = (x0 - x2) ** 2 + (y0 - y2) ** 2 + (z0 - z2) ** 2;
    if (d01 > maxLenSq || d12 > maxLenSq || d20 > maxLenSq) {
      needsSplit = true;
      break;
    }
  }
  if (!needsSplit) return geometry;

  const work = index ? geometry.toNonIndexed() : geometry.clone();
  let posArr = Array.from((work.getAttribute('position') as THREE.BufferAttribute).array as Float32Array);
  const hasNrm = Boolean(work.getAttribute('normal'));
  let nrmArr = hasNrm
    ? Array.from((work.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array)
    : null;
  const hasUv = Boolean(work.getAttribute('uv'));
  let uvArr = hasUv
    ? Array.from((work.getAttribute('uv') as THREE.BufferAttribute).array as Float32Array)
    : null;
  const hasCol = Boolean(work.getAttribute('color'));
  let colArr = hasCol
    ? Array.from((work.getAttribute('color') as THREE.BufferAttribute).array as Float32Array)
    : null;

  for (let pass = 0; pass < maxPasses; pass++) {
    const triCount = Math.floor(posArr.length / 9);
    if (triCount >= maxTriangles) break;

    const nextPos: number[] = [];
    const nextNrm: number[] | null = nrmArr ? [] : null;
    const nextUv: number[] | null = uvArr ? [] : null;
    const nextCol: number[] | null = colArr ? [] : null;
    let didSplit = false;

    const pushVert = (vi: number) => {
      const p3 = vi * 3;
      nextPos.push(posArr[p3], posArr[p3 + 1], posArr[p3 + 2]);
      if (nextNrm && nrmArr) nextNrm.push(nrmArr[p3], nrmArr[p3 + 1], nrmArr[p3 + 2]);
      if (nextUv && uvArr) {
        const p2 = vi * 2;
        nextUv.push(uvArr[p2], uvArr[p2 + 1]);
      }
      if (nextCol && colArr) nextCol.push(colArr[p3], colArr[p3 + 1], colArr[p3 + 2]);
    };

    const pushMid = (va: number, vb: number) => {
      const a3 = va * 3;
      const b3 = vb * 3;
      nextPos.push(
        (posArr[a3] + posArr[b3]) * 0.5,
        (posArr[a3 + 1] + posArr[b3 + 1]) * 0.5,
        (posArr[a3 + 2] + posArr[b3 + 2]) * 0.5,
      );
      if (nextNrm && nrmArr) {
        const nx = nrmArr[a3] + nrmArr[b3];
        const ny = nrmArr[a3 + 1] + nrmArr[b3 + 1];
        const nz = nrmArr[a3 + 2] + nrmArr[b3 + 2];
        const len = Math.hypot(nx, ny, nz) || 1;
        nextNrm.push(nx / len, ny / len, nz / len);
      }
      if (nextUv && uvArr) {
        const a2 = va * 2;
        const b2 = vb * 2;
        nextUv.push((uvArr[a2] + uvArr[b2]) * 0.5, (uvArr[a2 + 1] + uvArr[b2 + 1]) * 0.5);
      }
      if (nextCol && colArr) {
        nextCol.push(
          (colArr[a3] + colArr[b3]) * 0.5,
          (colArr[a3 + 1] + colArr[b3 + 1]) * 0.5,
          (colArr[a3 + 2] + colArr[b3 + 2]) * 0.5,
        );
      }
    };

    for (let t = 0; t < triCount; t++) {
      const v0 = t * 3;
      const v1 = v0 + 1;
      const v2 = v0 + 2;
      const p0 = v0 * 3;
      const p1 = v1 * 3;
      const p2 = v2 * 3;

      const d01 =
        (posArr[p1] - posArr[p0]) ** 2 +
        (posArr[p1 + 1] - posArr[p0 + 1]) ** 2 +
        (posArr[p1 + 2] - posArr[p0 + 2]) ** 2;
      const d12 =
        (posArr[p2] - posArr[p1]) ** 2 +
        (posArr[p2 + 1] - posArr[p1 + 1]) ** 2 +
        (posArr[p2 + 2] - posArr[p1 + 2]) ** 2;
      const d20 =
        (posArr[p0] - posArr[p2]) ** 2 +
        (posArr[p0 + 1] - posArr[p2 + 1]) ** 2 +
        (posArr[p0 + 2] - posArr[p2 + 2]) ** 2;

      const maxD = Math.max(d01, d12, d20);
      if (maxD <= maxLenSq || nextPos.length / 9 >= maxTriangles) {
        pushVert(v0);
        pushVert(v1);
        pushVert(v2);
      } else {
        didSplit = true;
        if (d01 >= d12 && d01 >= d20) {
          // Split edge v0-v1
          pushVert(v0); pushMid(v0, v1); pushVert(v2);
          pushMid(v0, v1); pushVert(v1); pushVert(v2);
        } else if (d12 >= d01 && d12 >= d20) {
          // Split edge v1-v2
          pushVert(v0); pushVert(v1); pushMid(v1, v2);
          pushVert(v0); pushMid(v1, v2); pushVert(v2);
        } else {
          // Split edge v2-v0
          pushVert(v0); pushVert(v1); pushMid(v2, v0);
          pushMid(v2, v0); pushVert(v1); pushVert(v2);
        }
      }
    }

    posArr = nextPos;
    nrmArr = nextNrm;
    uvArr = nextUv;
    colArr = nextCol;
    if (!didSplit) break;
  }

  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  if (nrmArr) result.setAttribute('normal', new THREE.Float32BufferAttribute(nrmArr, 3));
  if (uvArr) result.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
  if (colArr) result.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
  work.dispose();
  return result;
}

const _vLocal = new THREE.Vector3();
const _vSpace = new THREE.Vector3();
const _vDef = new THREE.Vector3();
const _vDx = new THREE.Vector3();
const _vDy = new THREE.Vector3();
const _vDz = new THREE.Vector3();
const _j0 = new THREE.Vector3();
const _j1 = new THREE.Vector3();
const _j2 = new THREE.Vector3();
const _c0 = new THREE.Vector3();
const _c1 = new THREE.Vector3();
const _c2 = new THREE.Vector3();
const _nSpace = new THREE.Vector3();
const _nDef = new THREE.Vector3();

/**
 * Applies a continuous deformation field to a single mesh's position & normal
 * buffers using Jacobian cofactor normal transformation (preserves BOTH smooth
 * curves AND crisp beveled/flat-shaded edges!).
 */
function deformMeshBuffersInSpace(
  mesh: THREE.Mesh,
  basePositions: Float32Array,
  baseNormals: Float32Array | null,
  meshToSpace: THREE.Matrix4,
  spaceToMesh: THREE.Matrix4,
  normalToSpace: THREE.Matrix3,
  normalToMesh: THREE.Matrix3,
  bounds: DeformBounds,
  cfg: DeformConfig,
): void {
  const geo = mesh.geometry;
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!posAttr) return;
  const nrmAttr = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const count = posAttr.count;
  const eps = 0.0025;

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    _vLocal.set(basePositions[i3], basePositions[i3 + 1], basePositions[i3 + 2]);
    _vSpace.copy(_vLocal).applyMatrix4(meshToSpace);

    evaluateDeformPoint(_vSpace.x, _vSpace.y, _vSpace.z, bounds, cfg, _vDef);
    _vLocal.copy(_vDef).applyMatrix4(spaceToMesh);
    posAttr.setXYZ(i, _vLocal.x, _vLocal.y, _vLocal.z);

    if (nrmAttr && baseNormals) {
      _nSpace.set(baseNormals[i3], baseNormals[i3 + 1], baseNormals[i3 + 2]).applyMatrix3(normalToSpace).normalize();

      // Analytical finite-difference Jacobian cofactor matrix: (J^-1)^T * N
      evaluateDeformPoint(_vSpace.x + eps, _vSpace.y, _vSpace.z, bounds, cfg, _vDx);
      evaluateDeformPoint(_vSpace.x, _vSpace.y + eps, _vSpace.z, bounds, cfg, _vDy);
      evaluateDeformPoint(_vSpace.x, _vSpace.y, _vSpace.z + eps, bounds, cfg, _vDz);

      _j0.subVectors(_vDx, _vDef);
      _j1.subVectors(_vDy, _vDef);
      _j2.subVectors(_vDz, _vDef);

      _c0.crossVectors(_j1, _j2);
      _c1.crossVectors(_j2, _j0);
      _c2.crossVectors(_j0, _j1);

      _nDef
        .set(
          _c0.x * _nSpace.x + _c1.x * _nSpace.y + _c2.x * _nSpace.z,
          _c0.y * _nSpace.x + _c1.y * _nSpace.y + _c2.y * _nSpace.z,
          _c0.z * _nSpace.x + _c1.z * _nSpace.y + _c2.z * _nSpace.z,
        )
        .applyMatrix3(normalToMesh);

      const len = _nDef.length();
      if (len > 1e-8 && Number.isFinite(len)) {
        nrmAttr.setXYZ(i, _nDef.x / len, _nDef.y / len, _nDef.z / len);
      }
    }
  }

  posAttr.needsUpdate = true;
  if (nrmAttr) nrmAttr.needsUpdate = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
}

/**
 * Computes exact bounds of non-VFX meshes in `spaceRoot` local coordinates.
 */
function computeSpaceBounds(
  spaceRoot: THREE.Object3D,
  meshes: Array<{ mesh: THREE.Mesh; toSpace: THREE.Matrix4 }>,
): DeformBounds | null {
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  const v = new THREE.Vector3();

  for (const { mesh, toSpace } of meshes) {
    const base = mesh.userData.preBuildingDeform as { pos: Float32Array } | undefined;
    const posAttr = mesh.geometry.getAttribute('position');
    if (!posAttr) continue;
    const arr = base ? base.pos : (posAttr.array as Float32Array);
    for (let i = 0; i < arr.length; i += 3) {
      v.set(arr[i], arr[i + 1], arr[i + 2]).applyMatrix4(toSpace);
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
      if (v.z < minZ) minZ = v.z;
      if (v.z > maxZ) maxZ = v.z;
    }
  }

  if (!Number.isFinite(minX)) {
    void spaceRoot;
    return null;
  }
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

function collectSpaceMeshes(
  spaceRoot: THREE.Object3D,
  includeHidden: boolean = false,
): Array<{ mesh: THREE.Mesh; toSpace: THREE.Matrix4 }> {
  spaceRoot.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(spaceRoot.matrixWorld).invert();
  const out: Array<{ mesh: THREE.Mesh; toSpace: THREE.Matrix4 }> = [];

  const visit = (node: THREE.Object3D) => {
    if ((!includeHidden && !node.visible) || node.userData?.isVfx) return;
    if (node instanceof THREE.Mesh && node.geometry) {
      const toSpace = new THREE.Matrix4().multiplyMatrices(invRoot, node.matrixWorld);
      out.push({ mesh: node, toSpace });
    }
    for (let i = 0; i < node.children.length; i++) {
      visit(node.children[i]);
    }
  };
  for (let i = 0; i < spaceRoot.children.length; i++) {
    visit(spaceRoot.children[i]);
  }
  return out;
}

/**
 * Applies a one-shot element-level `deform` seamlessly across ALL child meshes
 * of a built element group in the element's shared local coordinate space
 * (so windows stay glued to bowed walls, shingles stay glued to sagged roofs!).
 */
export function applyElementDeform(
  elementGroup: THREE.Group,
  rawCfg?: Partial<DeformConfig> | null,
): void {
  if (!isDeformActive(rawCfg) || elementGroup.userData?.isVfx) return;
  const cfg = normalizeDeformConfig(rawCfg, 0);
  const shouldSubdivide = needsEdgeSubdivisionForDeform(cfg);

  const items = collectSpaceMeshes(elementGroup, true);
  if (items.length === 0) return;

  if (shouldSubdivide) {
    for (const item of items) {
      const nextGeo = subdivideLongEdges(item.mesh.geometry, 0.34, 3, 20000);
      if (nextGeo !== item.mesh.geometry) {
        item.mesh.geometry.dispose();
        item.mesh.geometry = nextGeo;
      }
    }
  }

  const bounds = computeSpaceBounds(elementGroup, items);
  if (!bounds) return;

  const invMat = new THREE.Matrix4();
  const nrmToSpace = new THREE.Matrix3();
  const nrmToMesh = new THREE.Matrix3();

  for (const { mesh, toSpace } of items) {
    const posAttr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!posAttr) continue;
    const basePos = new Float32Array(posAttr.array as Float32Array);
    const nrmAttr = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const baseNrm = nrmAttr ? new Float32Array(nrmAttr.array as Float32Array) : null;

    invMat.copy(toSpace).invert();
    nrmToSpace.getNormalMatrix(toSpace);
    nrmToMesh.getNormalMatrix(invMat);

    deformMeshBuffersInSpace(
      mesh,
      basePos,
      baseNrm,
      toSpace,
      invMat,
      nrmToSpace,
      nrmToMesh,
      bounds,
      cfg,
    );
  }
}

/**
 * Applies (or cleanly restores!) a continuous whole-building Space Warp across
 * `buildingRoot` in building-local space so ALL touching elements (walls, windows,
 * roofs, rafters, shields, chains) deform together with ZERO cracked seams.
 * Caches pre-deformation buffers in `mesh.userData.preBuildingDeform` so live
 * slider drags run in-place without rebuilding element geometries.
 */
export function applyBuildingDeform(
  buildingRoot: THREE.Group,
  rawCfg?: Partial<DeformConfig> | null,
): boolean {
  const active = isDeformActive(rawCfg);
  const items = collectSpaceMeshes(buildingRoot, false);
  if (items.length === 0) return false;

  if (!active) {
    // Restore original pre-deform vertices cleanly if previously deformed
    let restoredAny = false;
    for (const { mesh } of items) {
      const saved = mesh.userData.preBuildingDeform as
        | { pos: Float32Array; nrm: Float32Array | null; active: boolean }
        | undefined;
      if (saved && saved.active) {
        const posAttr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
        const nrmAttr = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
        if (posAttr && posAttr.array.length === saved.pos.length) {
          (posAttr.array as Float32Array).set(saved.pos);
          posAttr.needsUpdate = true;
        }
        if (nrmAttr && saved.nrm && nrmAttr.array.length === saved.nrm.length) {
          (nrmAttr.array as Float32Array).set(saved.nrm);
          nrmAttr.needsUpdate = true;
        }
        mesh.geometry.computeBoundingBox();
        mesh.geometry.computeBoundingSphere();
        saved.active = false;
        restoredAny = true;
      }
    }
    return restoredAny;
  }

  const cfg = normalizeDeformConfig(rawCfg, DEFAULT_DEFORM.yStart);
  const shouldSubdivide = needsEdgeSubdivisionForDeform(cfg);

  // Snapshot original pre-deform buffers once per mesh (subdividing long edges once if needed)
  for (const { mesh } of items) {
    let saved = mesh.userData.preBuildingDeform as
      | { pos: Float32Array; nrm: Float32Array | null; subdivided: boolean; active: boolean }
      | undefined;

    if (!saved) {
      if (shouldSubdivide) {
        const sub = subdivideLongEdges(mesh.geometry, 0.36, 2, 18000);
        if (sub !== mesh.geometry) {
          mesh.geometry.dispose();
          mesh.geometry = sub;
        }
      }
      const posAttr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (!posAttr) continue;
      const nrmAttr = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
      saved = {
        pos: new Float32Array(posAttr.array as Float32Array),
        nrm: nrmAttr ? new Float32Array(nrmAttr.array as Float32Array) : null,
        subdivided: shouldSubdivide,
        active: false,
      };
      mesh.userData.preBuildingDeform = saved;
    } else if (shouldSubdivide && !saved.subdivided) {
      // Restore base positions before subdividing so we don't subdivide already-warped geometry
      const posAttr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
      const nrmAttr = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
      if (posAttr && posAttr.array.length === saved.pos.length) {
        (posAttr.array as Float32Array).set(saved.pos);
      }
      if (nrmAttr && saved.nrm && nrmAttr.array.length === saved.nrm.length) {
        (nrmAttr.array as Float32Array).set(saved.nrm);
      }
      const sub = subdivideLongEdges(mesh.geometry, 0.36, 2, 18000);
      if (sub !== mesh.geometry) {
        mesh.geometry.dispose();
        mesh.geometry = sub;
      }
      const nextPos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
      const nextNrm = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
      if (nextPos) {
        saved.pos = new Float32Array(nextPos.array as Float32Array);
        saved.nrm = nextNrm ? new Float32Array(nextNrm.array as Float32Array) : null;
        saved.subdivided = true;
      }
    }
  }

  const bounds = computeSpaceBounds(buildingRoot, items);
  if (!bounds) return false;

  const invMat = new THREE.Matrix4();
  const nrmToSpace = new THREE.Matrix3();
  const nrmToMesh = new THREE.Matrix3();

  for (const { mesh, toSpace } of items) {
    const saved = mesh.userData.preBuildingDeform as
      | { pos: Float32Array; nrm: Float32Array | null; active: boolean }
      | undefined;
    if (!saved) continue;

    invMat.copy(toSpace).invert();
    nrmToSpace.getNormalMatrix(toSpace);
    nrmToMesh.getNormalMatrix(invMat);

    deformMeshBuffersInSpace(
      mesh,
      saved.pos,
      saved.nrm,
      toSpace,
      invMat,
      nrmToSpace,
      nrmToMesh,
      bounds,
      cfg,
    );
    saved.active = true;
  }

  return true;
}
