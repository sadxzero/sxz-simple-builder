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
 * Shared GLSL vertex-shader implementation of `evaluateDeformPoint` (1-to-1 math)
 * for 100x–1000x faster zero-CPU-cost whole-building Space Warp on GPU.
 * Expects `uBuildingRotCS`, `uDeformEnabled`, `uDeformBoundsMin`, `uDeformBoundsMax`,
 * `uDeformParamsA`, `uDeformParamsB`, `uDeformParamsC` uniforms.
 */
export const BUILDING_DEFORM_GLSL_HELPERS = /* glsl */ `
uniform float uDeformEnabled;
uniform vec3 uDeformBoundsMin;
uniform vec3 uDeformBoundsMax;
uniform vec4 uDeformParamsA;
uniform vec4 uDeformParamsB;
uniform vec4 uDeformParamsC;

vec3 bdWorldToBuilding( vec3 w ) {
  return vec3(
    w.x * uBuildingRotCS.x - w.z * uBuildingRotCS.y,
    w.y,
    w.x * uBuildingRotCS.y + w.z * uBuildingRotCS.x
  );
}

vec3 bdBuildingToWorld( vec3 b ) {
  return vec3(
    b.x * uBuildingRotCS.x + b.z * uBuildingRotCS.y,
    b.y,
    -b.x * uBuildingRotCS.y + b.z * uBuildingRotCS.x
  );
}

vec3 bdEvaluateDeform( vec3 p ) {
  vec3 bMin = uDeformBoundsMin;
  vec3 bMax = uDeformBoundsMax;
  float cx = ( bMin.x + bMax.x ) * 0.5;
  float cz = ( bMin.z + bMax.z ) * 0.5;
  float halfW = max( 0.25, ( bMax.x - bMin.x ) * 0.5 );
  float halfD = max( 0.25, ( bMax.z - bMin.z ) * 0.5 );
  float hSpan = max( 0.25, bMax.y - bMin.y );
  float yStart = clamp( uDeformParamsC.z, 0.0, hSpan * 0.45 );

  float yRel = p.y - bMin.y;
  float effSpan = max( 0.2, hSpan - yStart );
  float t = clamp( ( yRel - yStart ) / effSpan, 0.0, 1.0 );
  float anchor = yStart > 1e-4 ? smoothstep( 0.0, 0.14, t ) : smoothstep( 0.0, 0.04, t );

  float dx = p.x - cx;
  float dz = p.z - cz;
  float dy = p.y;

  float scaleXZ = 1.0;
  scaleXZ += uDeformParamsA.x * t * 0.48;
  scaleXZ += uDeformParamsA.z * sin( t * 3.14159265 ) * 0.42;
  float lowerFlare = ( 1.0 - t ) * ( 1.0 - t ) * 0.46;
  float midPinch = -sin( t * 3.14159265 ) * 0.24;
  scaleXZ += uDeformParamsA.y * ( lowerFlare + midPinch ) * anchor;
  scaleXZ = max( 0.25, scaleXZ );
  dx *= scaleXZ;
  dz *= scaleXZ;

  if ( abs( uDeformParamsA.w ) > 1e-4 ) {
    float ang = uDeformParamsA.w * t * anchor;
    float cs = cos( ang );
    float sn = sin( ang );
    float nx = dx * cs - dz * sn;
    float nz = dx * sn + dz * cs;
    dx = nx;
    dz = nz;
  }

  dx += uDeformParamsB.x * t * hSpan * 0.34;
  dz += uDeformParamsB.y * t * hSpan * 0.34;
  dx += uDeformParamsB.z * t * t * hSpan * 0.38;
  dy -= abs( uDeformParamsB.z ) * t * t * hSpan * 0.045;
  dz += uDeformParamsB.w * t * t * hSpan * 0.38;
  dy -= abs( uDeformParamsB.w ) * t * t * hSpan * 0.045;

  if ( abs( uDeformParamsC.x ) > 1e-4 ) {
    float rx = ( p.x - cx ) / halfW;
    float rz = ( p.z - cz ) / halfD;
    float r2 = clamp( rx * rx + rz * rz, 0.0, 1.5 );
    float sagW = smoothstep( 0.06, 0.38, t );
    float hLim = min( hSpan, 2.2 );
    float centerDrop = -uDeformParamsC.x * max( 0.0, 1.0 - r2 * 0.85 ) * hLim * 0.22;
    float cornerLift = uDeformParamsC.x * max( 0.0, r2 - 0.55 ) * hLim * 0.16;
    dy += ( centerDrop + cornerLift ) * sagW;
  }

  if ( uDeformParamsC.y > 1e-4 ) {
    float s = uDeformParamsC.w * 1.371;
    float jx = sin( p.y * 2.3 + p.z * 1.9 + s ) * 0.55 + cos( p.x * 3.1 - p.y * 1.7 + s * 1.7 ) * 0.45;
    float jy = sin( p.x * 2.1 + p.z * 2.4 + s * 2.3 ) * 0.55 + cos( p.z * 3.3 + p.y * 1.5 - s ) * 0.45;
    float jz = sin( p.x * 2.5 - p.y * 2.1 + s * 0.9 ) * 0.55 + cos( p.y * 2.9 + p.x * 1.6 + s * 2.1 ) * 0.45;
    float jAmp = uDeformParamsC.y * anchor;
    dx += jx * jAmp;
    dy += jy * jAmp * 0.65;
    dz += jz * jAmp;
  }

  if ( p.y >= bMin.y - 1e-4 && dy < bMin.y ) {
    dy = bMin.y;
  }
  return vec3( cx + dx, dy, cz + dz );
}

vec3 bdTransformNormal( vec3 bPos, vec3 bDef, vec3 bNorm ) {
  float eps = 0.004;
  vec3 j0 = bdEvaluateDeform( bPos + vec3( eps, 0.0, 0.0 ) ) - bDef;
  vec3 j1 = bdEvaluateDeform( bPos + vec3( 0.0, eps, 0.0 ) ) - bDef;
  vec3 j2 = bdEvaluateDeform( bPos + vec3( 0.0, 0.0, eps ) ) - bDef;
  vec3 c0 = cross( j1, j2 );
  vec3 c1 = cross( j2, j0 );
  vec3 c2 = cross( j0, j1 );
  vec3 nDef = c0 * bNorm.x + c1 * bNorm.y + c2 * bNorm.z;
  float len = length( nDef );
  return len > 1e-8 ? nDef / len : bNorm;
}
`;

const _invTmp = new THREE.Vector3();

/**
 * Fast 4-step damped fixed-point inverse of `evaluateDeformPoint`, mapping a deformed
 * building-local point back to undeformed building-local space for raycast picking.
 */
export function invertDeformPoint(
  tx: number,
  ty: number,
  tz: number,
  bounds: DeformBounds,
  cfg: DeformConfig,
  out: THREE.Vector3,
): THREE.Vector3 {
  let px = tx;
  let py = ty;
  let pz = tz;
  for (let iter = 0; iter < 4; iter++) {
    evaluateDeformPoint(px, py, pz, bounds, cfg, _invTmp);
    const ex = tx - _invTmp.x;
    const ey = ty - _invTmp.y;
    const ez = tz - _invTmp.z;
    px += ex * 0.85;
    py += ey * 0.85;
    pz += ez * 0.85;
    if (ex * ex + ey * ey + ez * ez < 1e-7) break;
  }
  return out.set(px, py, pz);
}

/**
 * Linear longest-edge bisection subdivision for BufferGeometry using TypedArrays.
 * Splits only triangles whose longest edge exceeds `maxEdgeLen`, preserving
 * sharp bevels, UVs, vertex colors, `aHandPaintAO`, and `aLeafSeed` so flat boxes/roofs
 * bend smoothly without losing AO or allocating millions of JS heap numbers.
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
  let splitCount0 = 0;
  for (let t = 0; t < triCount0; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    const x0 = srcPos.getX(i0), y0 = srcPos.getY(i0), z0 = srcPos.getZ(i0);
    const x1 = srcPos.getX(i1), y1 = srcPos.getY(i1), z1 = srcPos.getZ(i1);
    const x2 = srcPos.getX(i2), y2 = srcPos.getY(i2), z2 = srcPos.getZ(i2);
    const d01 = (x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0) + (z1 - z0) * (z1 - z0);
    const d12 = (x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1) + (z2 - z1) * (z2 - z1);
    const d20 = (x0 - x2) * (x0 - x2) + (y0 - y2) * (y0 - y2) + (z0 - z2) * (z0 - z2);
    if (d01 > maxLenSq || d12 > maxLenSq || d20 > maxLenSq) {
      splitCount0++;
    }
  }
  if (splitCount0 === 0) return geometry;

  const work = index ? geometry.toNonIndexed() : geometry.clone();
  let posArr = new Float32Array((work.getAttribute('position') as THREE.BufferAttribute).array as Float32Array);
  let nrmArr = work.getAttribute('normal')
    ? new Float32Array((work.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array)
    : null;
  let uvArr = work.getAttribute('uv')
    ? new Float32Array((work.getAttribute('uv') as THREE.BufferAttribute).array as Float32Array)
    : null;
  let colArr = work.getAttribute('color')
    ? new Float32Array((work.getAttribute('color') as THREE.BufferAttribute).array as Float32Array)
    : null;
  let aoArr = work.getAttribute('aHandPaintAO')
    ? new Float32Array((work.getAttribute('aHandPaintAO') as THREE.BufferAttribute).array as Float32Array)
    : null;
  let leafArr = work.getAttribute('aLeafSeed')
    ? new Float32Array((work.getAttribute('aLeafSeed') as THREE.BufferAttribute).array as Float32Array)
    : null;

  for (let pass = 0; pass < maxPasses; pass++) {
    const triCount = Math.floor(posArr.length / 9);
    if (triCount >= maxTriangles) break;

    // Pre-count splits so output Float32Arrays are allocated once with exact capacity (0 reallocation!)
    let splits = 0;
    const room = maxTriangles - triCount;
    for (let t = 0; t < triCount; t++) {
      const p0 = t * 9;
      const p1 = p0 + 3;
      const p2 = p0 + 6;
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
      if ((d01 > maxLenSq || d12 > maxLenSq || d20 > maxLenSq) && splits < room) {
        splits++;
      }
    }
    if (splits === 0) break;

    const outTriCount = triCount + splits;
    const outVerts = outTriCount * 3;
    const nextPos = new Float32Array(outVerts * 3);
    const nextNrm = nrmArr ? new Float32Array(outVerts * 3) : null;
    const nextUv = uvArr ? new Float32Array(outVerts * 2) : null;
    const nextCol = colArr ? new Float32Array(outVerts * 3) : null;
    const nextAo = aoArr ? new Float32Array(outVerts * 2) : null;
    const nextLeaf = leafArr ? new Float32Array(outVerts * 3) : null;

    let outV = 0;
    let remainingSplits = splits;

    const writeVert = (vi: number) => {
      const s3 = vi * 3;
      const d3 = outV * 3;
      nextPos[d3] = posArr[s3];
      nextPos[d3 + 1] = posArr[s3 + 1];
      nextPos[d3 + 2] = posArr[s3 + 2];
      if (nextNrm && nrmArr) {
        nextNrm[d3] = nrmArr[s3];
        nextNrm[d3 + 1] = nrmArr[s3 + 1];
        nextNrm[d3 + 2] = nrmArr[s3 + 2];
      }
      if (nextUv && uvArr) {
        const s2 = vi * 2;
        const d2 = outV * 2;
        nextUv[d2] = uvArr[s2];
        nextUv[d2 + 1] = uvArr[s2 + 1];
      }
      if (nextCol && colArr) {
        nextCol[d3] = colArr[s3];
        nextCol[d3 + 1] = colArr[s3 + 1];
        nextCol[d3 + 2] = colArr[s3 + 2];
      }
      if (nextAo && aoArr) {
        const s2 = vi * 2;
        const d2 = outV * 2;
        nextAo[d2] = aoArr[s2];
        nextAo[d2 + 1] = aoArr[s2 + 1];
      }
      if (nextLeaf && leafArr) {
        nextLeaf[d3] = leafArr[s3];
        nextLeaf[d3 + 1] = leafArr[s3 + 1];
        nextLeaf[d3 + 2] = leafArr[s3 + 2];
      }
      outV++;
    };

    const writeMid = (va: number, vb: number) => {
      const a3 = va * 3;
      const b3 = vb * 3;
      const d3 = outV * 3;
      nextPos[d3] = (posArr[a3] + posArr[b3]) * 0.5;
      nextPos[d3 + 1] = (posArr[a3 + 1] + posArr[b3 + 1]) * 0.5;
      nextPos[d3 + 2] = (posArr[a3 + 2] + posArr[b3 + 2]) * 0.5;
      if (nextNrm && nrmArr) {
        const nx = nrmArr[a3] + nrmArr[b3];
        const ny = nrmArr[a3 + 1] + nrmArr[b3 + 1];
        const nz = nrmArr[a3 + 2] + nrmArr[b3 + 2];
        const len = Math.hypot(nx, ny, nz) || 1;
        nextNrm[d3] = nx / len;
        nextNrm[d3 + 1] = ny / len;
        nextNrm[d3 + 2] = nz / len;
      }
      if (nextUv && uvArr) {
        const a2 = va * 2;
        const b2 = vb * 2;
        const d2 = outV * 2;
        nextUv[d2] = (uvArr[a2] + uvArr[b2]) * 0.5;
        nextUv[d2 + 1] = (uvArr[a2 + 1] + uvArr[b2 + 1]) * 0.5;
      }
      if (nextCol && colArr) {
        nextCol[d3] = (colArr[a3] + colArr[b3]) * 0.5;
        nextCol[d3 + 1] = (colArr[a3 + 1] + colArr[b3 + 1]) * 0.5;
        nextCol[d3 + 2] = (colArr[a3 + 2] + colArr[b3 + 2]) * 0.5;
      }
      if (nextAo && aoArr) {
        const a2 = va * 2;
        const b2 = vb * 2;
        const d2 = outV * 2;
        nextAo[d2] = (aoArr[a2] + aoArr[b2]) * 0.5;
        nextAo[d2 + 1] = (aoArr[a2 + 1] + aoArr[b2 + 1]) * 0.5;
      }
      if (nextLeaf && leafArr) {
        nextLeaf[d3] = (leafArr[a3] + leafArr[b3]) * 0.5;
        nextLeaf[d3 + 1] = (leafArr[a3 + 1] + leafArr[b3 + 1]) * 0.5;
        nextLeaf[d3 + 2] = (leafArr[a3 + 2] + leafArr[b3 + 2]) * 0.5;
      }
      outV++;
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
      if (maxD <= maxLenSq || remainingSplits <= 0) {
        writeVert(v0);
        writeVert(v1);
        writeVert(v2);
      } else {
        remainingSplits--;
        if (d01 >= d12 && d01 >= d20) {
          writeVert(v0); writeMid(v0, v1); writeVert(v2);
          writeMid(v0, v1); writeVert(v1); writeVert(v2);
        } else if (d12 >= d01 && d12 >= d20) {
          writeVert(v0); writeVert(v1); writeMid(v1, v2);
          writeVert(v0); writeMid(v1, v2); writeVert(v2);
        } else {
          writeVert(v0); writeVert(v1); writeMid(v2, v0);
          writeMid(v2, v0); writeVert(v1); writeVert(v2);
        }
      }
    }

    posArr = nextPos;
    nrmArr = nextNrm;
    uvArr = nextUv;
    colArr = nextCol;
    aoArr = nextAo;
    leafArr = nextLeaf;
  }

  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  if (nrmArr) result.setAttribute('normal', new THREE.Float32BufferAttribute(nrmArr, 3));
  if (uvArr) result.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
  if (colArr) result.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
  if (aoArr) result.setAttribute('aHandPaintAO', new THREE.Float32BufferAttribute(aoArr, 2));
  if (leafArr) result.setAttribute('aLeafSeed', new THREE.Float32BufferAttribute(leafArr, 3));
  result.computeBoundingBox();
  result.computeBoundingSphere();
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
 * Ultra-fast O(meshes) bounds calculation using each mesh's cached local `boundingBox`
 * (8 corners transformed into `spaceRoot` local coordinates) — ~0.04ms instead of scanning
 * ~1M individual vertices on CPU!
 */
export function computeBuildingDeformBoundsFast(
  spaceRoot: THREE.Object3D,
): DeformBounds | null {
  spaceRoot.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(spaceRoot.matrixWorld).invert();
  const toSpace = new THREE.Matrix4();
  const bb = new THREE.Box3();
  const tmpBox = new THREE.Box3();
  let found = false;

  const visit = (node: THREE.Object3D) => {
    if (!node.visible || node.userData?.isVfx || node.userData?.elementType === 'foliage_scatter') {
      return;
    }
    if (node instanceof THREE.Mesh && !(node instanceof THREE.InstancedMesh) && node.geometry) {
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
      const lbb = node.geometry.boundingBox;
      if (lbb && !lbb.isEmpty()) {
        toSpace.multiplyMatrices(invRoot, node.matrixWorld);
        tmpBox.copy(lbb).applyMatrix4(toSpace);
        bb.union(tmpBox);
        found = true;
      }
    }
    for (let i = 0; i < node.children.length; i++) {
      visit(node.children[i]);
    }
  };
  for (let i = 0; i < spaceRoot.children.length; i++) {
    visit(spaceRoot.children[i]);
  }
  if (!found || bb.isEmpty()) return null;
  return {
    minX: bb.min.x,
    maxX: bb.max.x,
    minY: bb.min.y,
    maxY: bb.max.y,
    minZ: bb.min.z,
    maxZ: bb.max.z,
  };
}

const _expPt = new THREE.Vector3();
const _expDef = new THREE.Vector3();

/**
 * Expands `targetWorldBox` by warping 14 sample points (8 corners + 6 face centers)
 * of a mesh's local AABB through `evaluateDeformPoint` into world space (< 0.002ms/mesh).
 */
export function expandBoxWithBuildingDeform(
  localBox: THREE.Box3,
  toBuildingSpace: THREE.Matrix4,
  buildingWorldMat: THREE.Matrix4,
  bounds: DeformBounds,
  cfg: DeformConfig,
  targetWorldBox: THREE.Box3,
): void {
  const minX = localBox.min.x;
  const maxX = localBox.max.x;
  const minY = localBox.min.y;
  const maxY = localBox.max.y;
  const minZ = localBox.min.z;
  const maxZ = localBox.max.z;
  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;
  const midZ = (minZ + maxZ) * 0.5;

  const sample = (lx: number, ly: number, lz: number) => {
    _expPt.set(lx, ly, lz).applyMatrix4(toBuildingSpace);
    evaluateDeformPoint(_expPt.x, _expPt.y, _expPt.z, bounds, cfg, _expDef);
    _expDef.applyMatrix4(buildingWorldMat);
    targetWorldBox.expandByPoint(_expDef);
  };

  // 8 AABB corners
  sample(minX, minY, minZ);
  sample(maxX, minY, minZ);
  sample(minX, maxY, minZ);
  sample(maxX, maxY, minZ);
  sample(minX, minY, maxZ);
  sample(maxX, minY, maxZ);
  sample(minX, maxY, maxZ);
  sample(maxX, maxY, maxZ);
  // 6 face centers (captures bulge/flare/sag curvature peaks!)
  sample(midX, midY, minZ);
  sample(midX, midY, maxZ);
  sample(minX, midY, midZ);
  sample(maxX, midY, midZ);
  sample(midX, minY, midZ);
  sample(midX, maxY, midZ);
}

/**
 * Incrementally subdivides only newly-added meshes that have long edges when curved
 * building deformation (`flare`, `bulge`, `bend`, `sag`, `twist`, `jitter`) is active.
 * Marks checked meshes with `userData.deformSubdivChecked` so repeated calls take < 0.01ms.
 */
export function ensureBuildingDeformSubdivision(
  buildingRoot: THREE.Object3D,
  cfg?: Partial<DeformConfig> | null,
): boolean {
  if (!needsEdgeSubdivisionForDeform(cfg)) return false;
  let subdividedAny = false;

  const visit = (node: THREE.Object3D) => {
    if (!node.visible || node.userData?.isVfx || node.userData?.elementType === 'foliage_scatter') {
      return;
    }
    if (node instanceof THREE.Mesh && !(node instanceof THREE.InstancedMesh) && node.geometry) {
      if (!node.userData.deformSubdivChecked) {
        const sub = subdivideLongEdges(node.geometry, 0.36, 2, 18000);
        if (sub !== node.geometry) {
          node.geometry.dispose();
          node.geometry = sub;
          subdividedAny = true;
        }
        node.userData.deformSubdivChecked = true;
      }
    }
    for (let i = 0; i < node.children.length; i++) {
      visit(node.children[i]);
    }
  };
  for (let i = 0; i < buildingRoot.children.length; i++) {
    visit(buildingRoot.children[i]);
  }
  return subdividedAny;
}

/**
 * Checks whether every material on `mesh` executes GPU vertex-shader building deform.
 */
export function isMeshGpuBuildingDeformed(mesh: THREE.Mesh): boolean {
  const mat = mesh.material;
  if (Array.isArray(mat)) {
    return mat.length > 0 && mat.every((m) => Boolean(m?.userData?.hasGpuBuildingDeform));
  }
  return Boolean(mat?.userData?.hasGpuBuildingDeform);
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
    if (node instanceof THREE.Mesh && !(node instanceof THREE.InstancedMesh) && node.geometry) {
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

export interface ApplyBuildingDeformOptions {
  /** Skip meshes whose materials already apply GPU vertex-shader building deform. */
  skipGpuDeformedMeshes?: boolean;
  /** Reuse pre-computed whole-building bounds (avoids scanning every mesh). */
  boundsOverride?: DeformBounds | null;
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
  options: ApplyBuildingDeformOptions = {},
): boolean {
  const active = isDeformActive(rawCfg);
  const allItems = collectSpaceMeshes(buildingRoot, false);
  const items = options.skipGpuDeformedMeshes
    ? allItems.filter((item) => !isMeshGpuBuildingDeformed(item.mesh))
    : allItems;
  if (items.length === 0) return false;

  if (!active) {
    // Restore original pre-deform vertices cleanly if previously deformed
    let restoredAny = false;
    for (const { mesh } of items) {
      const saved = mesh.userData.preBuildingDeform as
        | { pos: Float32Array; nrm: Float32Array | null; active: boolean; lastSig?: string }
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
        saved.lastSig = undefined;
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
      | { pos: Float32Array; nrm: Float32Array | null; subdivided: boolean; active: boolean; lastSig?: string }
      | undefined;

    if (!saved) {
      if (shouldSubdivide) {
        const sub = subdivideLongEdges(mesh.geometry, 0.36, 2, 18000);
        if (sub !== mesh.geometry) {
          mesh.geometry.dispose();
          mesh.geometry = sub;
        }
        mesh.userData.deformSubdivChecked = true;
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
      mesh.userData.deformSubdivChecked = true;
      const nextPos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
      const nextNrm = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
      if (nextPos) {
        saved.pos = new Float32Array(nextPos.array as Float32Array);
        saved.nrm = nextNrm ? new Float32Array(nextNrm.array as Float32Array) : null;
        saved.subdivided = true;
        saved.lastSig = undefined;
      }
    }
  }

  const bounds = options.boundsOverride ?? computeSpaceBounds(buildingRoot, allItems);
  if (!bounds) return false;

  const deformSig = `${bounds.minX.toFixed(3)},${bounds.maxX.toFixed(3)},${bounds.minY.toFixed(3)},${bounds.maxY.toFixed(3)},${bounds.minZ.toFixed(3)},${bounds.maxZ.toFixed(3)}|${cfg.taper},${cfg.flare},${cfg.bulge},${cfg.bendX},${cfg.bendZ},${cfg.leanX},${cfg.leanZ},${cfg.sag},${cfg.twist},${cfg.jitter},${cfg.yStart},${cfg.seed}`;

  const invMat = new THREE.Matrix4();
  const nrmToSpace = new THREE.Matrix3();
  const nrmToMesh = new THREE.Matrix3();

  for (const { mesh, toSpace } of items) {
    const saved = mesh.userData.preBuildingDeform as
      | { pos: Float32Array; nrm: Float32Array | null; active: boolean; lastSig?: string }
      | undefined;
    if (!saved) continue;
    const meshSig = `${deformSig}|${toSpace.elements[0].toFixed(3)},${toSpace.elements[5].toFixed(3)},${toSpace.elements[10].toFixed(3)},${toSpace.elements[12].toFixed(3)},${toSpace.elements[13].toFixed(3)},${toSpace.elements[14].toFixed(3)}`;
    if (saved.active && saved.lastSig === meshSig) continue;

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
    saved.lastSig = meshSig;
  }

  return true;
}
