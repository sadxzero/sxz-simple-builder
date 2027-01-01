import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { WindowStyle } from '../../types/blueprint';

/**
 * Deterministic 32-bit seeded PRNG (Mulberry32).
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Applies clean world-scale box / triplanar-style UV coordinates to any BufferGeometry
 * so custom PNG/JPEG textures wrap evenly on walls, roofs, towers, and props without distortion.
 */
export function applyWorldBoxUVs(
  geometry: THREE.BufferGeometry,
  tileScale = 1.0,
): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count === 0) return geometry;

  if (!geometry.getAttribute('normal')) {
    geometry.computeVertexNormals();
  }
  const norm = geometry.getAttribute('normal');
  const uvs = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    const nx = norm ? Math.abs(norm.getX(i)) : 0;
    const ny = norm ? Math.abs(norm.getY(i)) : 1;
    const nz = norm ? Math.abs(norm.getZ(i)) : 0;

    let u: number;
    let v: number;
    if (ny >= nx && ny >= nz) {
      u = x * tileScale;
      v = z * tileScale;
    } else if (nx >= ny && nx >= nz) {
      u = z * tileScale;
      v = y * tileScale;
    } else {
      u = x * tileScale;
      v = y * tileScale;
    }

    uvs[i * 2] = Number.isFinite(u) ? u : 0;
    uvs[i * 2 + 1] = Number.isFinite(v) ? v : 0;
  }

  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geometry;
}

/**
 * Generates continuous ridge-to-eave UV coordinates for curved or pitched roof meshes
 * (e.g. Sculta/CAD GLB roof shells without authored `TEXCOORD_0`) so shingle textures
 * flow smoothly down curved slopes from 0° to 90° without a 45° box-projection seam.
 */
export function applyRoofContinuousUVs(
  geometry: THREE.BufferGeometry,
  tileScale = 1.0,
): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count === 0) return geometry;

  if (!geometry.getAttribute('normal')) {
    geometry.computeVertexNormals();
  }
  const norm = geometry.getAttribute('normal');

  geometry.computeBoundingBox();
  const bb = geometry.boundingBox;
  const midX = bb ? (bb.min.x + bb.max.x) * 0.5 : 0;
  const midZ = bb ? (bb.min.z + bb.max.z) * 0.5 : 0;

  // Detect whether this roof shell has a dominant single ridge axis (e.g. main gable,
  // cross-gable, or porch roof) so every vertex on that shell shares one seam-free axis.
  let sumAbsNx = 0;
  let sumAbsNz = 0;
  if (norm) {
    for (let i = 0; i < pos.count; i++) {
      sumAbsNx += Math.abs(norm.getX(i));
      sumAbsNz += Math.abs(norm.getZ(i));
    }
  }
  const maxAxis = Math.max(sumAbsNx, sumAbsNz, 1e-6);
  const minAxis = Math.min(sumAbsNx, sumAbsNz);
  const singleAxisDominant = minAxis / maxAxis < 0.42;
  const dominantSlopeIsZ = sumAbsNz >= sumAbsNx;

  const uScale = 0.58 * tileScale;
  const vScale = 0.54 * tileScale;
  const uvs = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = norm ? Math.abs(norm.getX(i)) : 0;
    const nz = norm ? Math.abs(norm.getZ(i)) : 1;

    const useZSlope = singleAxisDominant ? dominantSlopeIsZ : nz >= nx;
    let u: number;
    let v: number;
    if (useZSlope) {
      // Ridge runs along X; slopes descend along ±Z -> (y - |z - midZ|) is strictly monotonic 0°..90°
      u = x * uScale;
      v = (y - Math.abs(z - midZ)) * vScale;
    } else {
      // Ridge runs along Z; slopes descend along ±X
      u = z * uScale;
      v = (y - Math.abs(x - midX)) * vScale;
    }

    uvs[i * 2] = Number.isFinite(u) ? u : 0;
    uvs[i * 2 + 1] = Number.isFinite(v) ? v : 0;
  }

  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geometry;
}

/**
 * Ensures every position/normal/uv entry is finite (guards against degenerate triangulations).
 */
export function sanitizeGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  if (pos) {
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        pos.setXYZ(i, Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0, Number.isFinite(z) ? z : 0);
      }
    }
    pos.needsUpdate = true;
  }

  const norm = geometry.getAttribute('normal');
  if (norm) {
    for (let i = 0; i < norm.count; i++) {
      const nx = norm.getX(i);
      const ny = norm.getY(i);
      const nz = norm.getZ(i);
      if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) {
        norm.setXYZ(i, 0, 1, 0);
      }
    }
    norm.needsUpdate = true;
  }

  return geometry;
}

/**
 * Creates a rounded beveled box using RoundedBoxGeometry with safe radius clamping and world-scale UVs.
 */
export function createBeveledBox(
  w: number,
  h: number,
  d: number,
  radius = 0.032,
  segments = 3,
  uvScale = 1.0,
): THREE.BufferGeometry {
  const safeW = Math.max(0.01, w);
  const safeH = Math.max(0.01, h);
  const safeD = Math.max(0.01, d);
  const maxRadius = Math.min(safeW, safeH, safeD) * 0.42;
  const safeRadius = Math.max(0.002, Math.min(radius, maxRadius));
  const safeSegs = Math.max(1, Math.min(6, Math.round(segments)));

  const geo = new RoundedBoxGeometry(safeW, safeH, safeD, safeSegs, safeRadius);
  applyWorldBoxUVs(geo, uvScale);
  return sanitizeGeometry(geo);
}

/**
 * Creates a styled mesh with castShadow & receiveShadow enabled and clean UVs.
 */
export function createStyledMesh(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  name?: string,
): THREE.Mesh {
  if (!geometry.getAttribute('uv')) {
    applyWorldBoxUVs(geometry);
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (name) mesh.name = name;
  return mesh;
}

/**
 * Applies a uniform multiplicative vertex color tint (centered around white 1,1,1)
 * so vertexColors: true multiplies cleanly with any base palette or uploaded texture.
 */
export function applyUniformVertexColor(
  geometry: THREE.BufferGeometry,
  r: number,
  g: number,
  b: number,
): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  if (!pos) return geometry;
  const colors = new Float32Array(pos.count * 3);
  const cr = Math.max(0, Math.min(1, r));
  const cg = Math.max(0, Math.min(1, g));
  const cb = Math.max(0, Math.min(1, b));
  for (let i = 0; i < pos.count; i++) {
    colors[i * 3] = cr;
    colors[i * 3 + 1] = cg;
    colors[i * 3 + 2] = cb;
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

/**
 * Assigns subtle seeded tonal variation as vertex colors around a base color (or multiplicative white).
 */
export function assignVertexColorVariation(
  geometry: THREE.BufferGeometry,
  baseHex: string,
  variance = 0.08,
  seed = 1,
): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  if (!pos) return geometry;
  const rng = mulberry32(seed);
  const base = new THREE.Color(baseHex);
  const shift = (rng() * 2 - 1) * variance;
  const warmth = (rng() * 2 - 1) * variance * 0.45;
  const colors = new Float32Array(pos.count * 3);

  const r = Math.max(0, Math.min(1, base.r + shift + warmth));
  const g = Math.max(0, Math.min(1, base.g + shift + warmth * 0.35));
  const b = Math.max(0, Math.min(1, base.b + shift - warmth * 0.6));

  for (let i = 0; i < pos.count; i++) {
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

/**
 * Applies a smooth vertical 3-stop vertex color gradient (shadow bottom -> mid -> warm sunlit top).
 */
export function applyVerticalVertexGradient(
  geometry: THREE.BufferGeometry,
  bottomColor: THREE.Color,
  midColor: THREE.Color,
  topColor: THREE.Color,
  minY?: number,
  maxY?: number,
): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count === 0) return geometry;

  let lo = minY ?? Infinity;
  let hi = maxY ?? -Infinity;
  if (minY === undefined || maxY === undefined) {
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (minY === undefined && y < lo) lo = y;
      if (maxY === undefined && y > hi) hi = y;
    }
  }
  const span = Math.max(1e-5, hi - lo);
  const colors = new Float32Array(pos.count * 3);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, (pos.getY(i) - lo) / span));
    if (t < 0.5) {
      tmp.copy(bottomColor).lerp(midColor, t * 2);
    } else {
      tmp.copy(midColor).lerp(topColor, (t - 0.5) * 2);
    }
    colors[i * 3] = Math.max(0, Math.min(1, tmp.r));
    colors[i * 3 + 1] = Math.max(0, Math.min(1, tmp.g));
    colors[i * 3 + 2] = Math.max(0, Math.min(1, tmp.b));
  }

  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

/**
 * Radially transfers normals outward from a centroid (blended with local smooth sphere normals)
 * so overlapping stylized foliage lobes shade as one velvety hand-painted cloud!
 */
export function applyRadialOutwardNormals(
  geometry: THREE.BufferGeometry,
  centroid: THREE.Vector3,
  blend = 0.85,
  upwardBias = 0.16,
): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count === 0) return geometry;
  if (!geometry.getAttribute('normal')) {
    geometry.computeVertexNormals();
  }
  const norm = geometry.getAttribute('normal');
  const out = new Float32Array(pos.count * 3);

  const radial = new THREE.Vector3();
  const local = new THREE.Vector3();
  const blended = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    radial.set(
      pos.getX(i) - centroid.x,
      pos.getY(i) - centroid.y + upwardBias,
      pos.getZ(i) - centroid.z,
    );
    if (radial.lengthSq() < 1e-8) {
      radial.set(0, 1, 0);
    } else {
      radial.normalize();
    }

    local.set(norm.getX(i), norm.getY(i), norm.getZ(i));
    if (local.lengthSq() < 1e-8) {
      local.copy(radial);
    } else {
      local.normalize();
    }

    blended.copy(local).lerp(radial, blend);
    if (blended.lengthSq() < 1e-8) {
      blended.set(0, 1, 0);
    } else {
      blended.normalize();
    }

    out[i * 3] = blended.x;
    out[i * 3 + 1] = blended.y;
    out[i * 3 + 2] = blended.z;
  }

  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(out, 3));
  return geometry;
}

/**
 * Safely merges multiple BufferGeometries into a single draw-call geometry,
 * preserving indexed geometry (never calling `toNonIndexed()`), normalizing
 * normals, UVs, and optional vertex colors, and handling mixed indexed/non-indexed inputs.
 */
export function mergeGeometriesSafe(
  geometries: THREE.BufferGeometry[],
): THREE.BufferGeometry {
  if (geometries.length === 0) {
    return new THREE.BufferGeometry();
  }
  if (geometries.length === 1) {
    return sanitizeGeometry(geometries[0]);
  }

  const normalized: THREE.BufferGeometry[] = [];
  let anyColor = false;
  let anyLeafSeed = false;
  let anyIndexed = false;

  for (const src of geometries) {
    const pos = src.getAttribute('position');
    if (!pos || pos.count === 0) {
      src.dispose();
      continue;
    }
    if (src.getAttribute('color') !== undefined) anyColor = true;
    if (src.getAttribute('aLeafSeed') !== undefined) anyLeafSeed = true;
    if (src.index !== null) anyIndexed = true;
    normalized.push(src);
  }

  if (normalized.length === 0) {
    return new THREE.BufferGeometry();
  }
  if (normalized.length === 1) {
    return sanitizeGeometry(normalized[0]);
  }

  let totalVertices = 0;
  let totalIndices = 0;

  for (const g of normalized) {
    const pos = g.getAttribute('position');
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) applyWorldBoxUVs(g);
    if (anyColor && !g.getAttribute('color')) {
      applyUniformVertexColor(g, 1, 1, 1);
    }

    totalVertices += pos.count;
    if (anyIndexed) {
      totalIndices += g.index ? g.index.count : pos.count;
    }
  }

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  const uvs = new Float32Array(totalVertices * 2);
  const colors = anyColor ? new Float32Array(totalVertices * 3) : null;
  const leafSeeds = anyLeafSeed ? new Float32Array(totalVertices * 3) : null;
  const indices = anyIndexed
    ? totalVertices > 65535
      ? new Uint32Array(totalIndices)
      : new Uint16Array(totalIndices)
    : null;

  const copyVecAttr = (
    dst: Float32Array,
    dstVertOffset: number,
    attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
    components: 2 | 3,
  ) => {
    const count = attr.count;
    const base = dstVertOffset * components;
    if (
      !(attr as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute &&
      attr.itemSize === components &&
      attr.array instanceof Float32Array &&
      attr.array.length >= count * components
    ) {
      dst.set(attr.array.subarray(0, count * components), base);
      return;
    }
    if (components === 2) {
      for (let i = 0; i < count; i++) {
        dst[base + i * 2] = attr.getX(i);
        dst[base + i * 2 + 1] = attr.getY(i);
      }
    } else {
      for (let i = 0; i < count; i++) {
        dst[base + i * 3] = attr.getX(i);
        dst[base + i * 3 + 1] = attr.getY(i);
        dst[base + i * 3 + 2] = attr.getZ(i);
      }
    }
  };

  let vertexOffset = 0;
  let indexOffset = 0;

  for (const g of normalized) {
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const count = pos.count;

    copyVecAttr(positions, vertexOffset, pos, 3);
    copyVecAttr(normals, vertexOffset, norm, 3);
    copyVecAttr(uvs, vertexOffset, uv, 2);
    if (colors) {
      const col = g.getAttribute('color');
      copyVecAttr(colors, vertexOffset, col, 3);
    }
    if (leafSeeds) {
      const seedAttr = g.getAttribute('aLeafSeed');
      if (seedAttr && seedAttr.itemSize === 3) {
        copyVecAttr(leafSeeds, vertexOffset, seedAttr, 3);
      } else {
        const base = vertexOffset * 3;
        leafSeeds.fill(0.5, base, base + count * 3);
      }
    }

    if (indices) {
      const srcIdx = g.index;
      if (srcIdx) {
        const idxCount = srcIdx.count;
        const srcArr = srcIdx.array;
        for (let k = 0; k < idxCount; k++) {
          indices[indexOffset + k] = (srcArr[k] ?? 0) + vertexOffset;
        }
        indexOffset += idxCount;
      } else {
        for (let k = 0; k < count; k++) {
          indices[indexOffset + k] = vertexOffset + k;
        }
        indexOffset += count;
      }
    }

    vertexOffset += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) {
    merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  if (leafSeeds) {
    merged.setAttribute('aLeafSeed', new THREE.BufferAttribute(leafSeeds, 3));
  }
  if (indices) {
    merged.setIndex(new THREE.BufferAttribute(indices, 1));
  }
  return sanitizeGeometry(merged);
}

/**
 * Generates clean 2D contour points (CCW, no duplicate consecutive vertices) for arched, pointed, or rect openings.
 */
export function getOpeningContourPoints(
  cx: number,
  bottomY: number,
  w: number,
  h: number,
  style: WindowStyle,
  curveSegments = 12,
): THREE.Vector2[] {
  const halfW = Math.max(0.02, w / 2);
  const safeH = Math.max(0.04, h);
  const x0 = cx - halfW;
  const x1 = cx + halfW;
  const y0 = bottomY;
  const y1 = bottomY + safeH;

  const pts: THREE.Vector2[] = [];
  const pushPt = (x: number, y: number) => {
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(prev.x - x, prev.y - y) > 1e-4) {
      pts.push(new THREE.Vector2(x, y));
    }
  };

  if (style === 'rect') {
    const cr = Math.min(halfW * 0.16, safeH * 0.08, 0.022);
    pushPt(x0, y0);
    pushPt(x1, y0);
    pushPt(x1, y1 - cr);
    pushPt(x1 - cr, y1);
    pushPt(x0 + cr, y1);
    pushPt(x0, y1 - cr);
    return pts;
  }

  if (style === 'pointed') {
    const archH = Math.min(halfW * 1.15, safeH * 0.52);
    const springY = y1 - archH;
    const segs = Math.max(5, Math.round(curveSegments / 2));

    pushPt(x0, y0);
    pushPt(x1, y0);
    if (springY > y0 + 1e-3) {
      pushPt(x1, springY);
    }

    // Right lancet curve: (x1, springY) -> apex (cx, y1)
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      const omt = 1 - t;
      const ctrlX = x1;
      const ctrlY = springY + archH * 0.65;
      const px = omt * omt * x1 + 2 * omt * t * ctrlX + t * t * cx;
      const py = omt * omt * springY + 2 * omt * t * ctrlY + t * t * y1;
      pushPt(px, py);
    }

    // Left lancet curve: apex (cx, y1) -> (x0, springY)
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      const omt = 1 - t;
      const ctrlX = x0;
      const ctrlY = springY + archH * 0.65;
      const px = omt * omt * cx + 2 * omt * t * ctrlX + t * t * x0;
      const py = omt * omt * y1 + 2 * omt * t * ctrlY + t * t * springY;
      pushPt(px, py);
    }

    return pts;
  }

  // 'arched': semicircular / graceful elliptical arch
  const archH = Math.min(halfW, safeH * 0.48);
  const springY = y1 - archH;
  const segs = Math.max(8, curveSegments);

  pushPt(x0, y0);
  pushPt(x1, y0);
  if (springY > y0 + 1e-3) {
    pushPt(x1, springY);
  }
  for (let i = 1; i <= segs; i++) {
    const angle = (i / segs) * Math.PI;
    pushPt(cx + Math.cos(angle) * halfW, springY + Math.sin(angle) * archH);
  }
  return pts;
}

/**
 * Creates a closed THREE.Shape for an arched, pointed, or rectangular opening (used for glass panes & doors).
 */
export function createArchedOpeningShape(
  cx: number,
  bottomY: number,
  w: number,
  h: number,
  style: WindowStyle,
  curveSegments = 12,
): THREE.Shape {
  const pts = getOpeningContourPoints(cx, bottomY, w, h, style, curveSegments);
  const shape = new THREE.Shape();
  if (pts.length === 0) return shape;
  shape.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i].x, pts[i].y);
  }
  shape.closePath();
  return shape;
}

/**
 * Creates a THREE.Path hole for carving an opening out of a 2D wall THREE.Shape.
 */
export function createArchedOpeningPath(
  cx: number,
  bottomY: number,
  w: number,
  h: number,
  style: WindowStyle,
  curveSegments = 12,
): THREE.Path {
  const pts = getOpeningContourPoints(cx, bottomY, w, h, style, curveSegments);
  const path = new THREE.Path();
  if (pts.length === 0) return path;
  // Wind hole CW (reverse of CCW outer wall)
  const last = pts.length - 1;
  path.moveTo(pts[last].x, pts[last].y);
  for (let i = last - 1; i >= 0; i--) {
    path.lineTo(pts[i].x, pts[i].y);
  }
  path.closePath();
  return path;
}

export interface WallCutoutSpec {
  cx: number;
  bottomY: number;
  width: number;
  height: number;
  style: WindowStyle;
}

export interface WallDoorCutoutSpec {
  cx: number;
  width: number;
  height: number;
  style: WindowStyle;
}

/**
 * Creates a thick beveled wall panel centered on X=0, Y in [0, height], Z in [-thickness/2, +thickness/2],
 * with true 3D recessed window holes and open-bottom doorway arch cutouts carved into the 2D shape.
 */
export function createBeveledExtrudedWallPanel(
  width: number,
  height: number,
  thickness: number,
  windowHoles: WallCutoutSpec[],
  bevelSize = 0.028,
  doorCutouts: WallDoorCutoutSpec[] = [],
): THREE.BufferGeometry {
  const safeW = Math.max(0.1, width);
  const safeH = Math.max(0.1, height);
  const safeT = Math.max(0.04, thickness);

  // Sort doors left-to-right and ensure they do not overlap each other or wall margins
  const validDoors: WallDoorCutoutSpec[] = [];
  const sortedDoors = [...doorCutouts].sort((a, b) => a.cx - b.cx);
  for (const d of sortedDoors) {
    const dw = Math.min(d.width, safeW - 0.14);
    const dh = Math.min(d.height, safeH - 0.12);
    if (dw < 0.08 || dh < 0.1) continue;
    const minCx = -safeW / 2 + 0.07 + dw / 2;
    const maxCx = safeW / 2 - 0.07 - dw / 2;
    if (minCx > maxCx) continue;
    const cx = Math.max(minCx, Math.min(maxCx, d.cx));
    const prev = validDoors[validDoors.length - 1];
    if (prev && cx - dw / 2 < prev.cx + prev.width / 2 + 0.05) continue;
    validDoors.push({ cx, width: dw, height: dh, style: d.style });
  }

  // Validate window holes so none touch outer wall edges, doors, or each other
  const validHoles: WallCutoutSpec[] = [];
  const edgePad = 0.045;
  for (const hole of windowHoles) {
    const hw = hole.width;
    const hh = hole.height;
    if (hw < 0.06 || hh < 0.06) continue;
    const x0 = hole.cx - hw / 2;
    const x1 = hole.cx + hw / 2;
    const y0 = hole.bottomY;
    const y1 = hole.bottomY + hh;

    if (
      x0 < -safeW / 2 + edgePad ||
      x1 > safeW / 2 - edgePad ||
      y0 < edgePad ||
      y1 > safeH - edgePad
    ) {
      continue;
    }

    // Check against doors
    let collides = false;
    for (const d of validDoors) {
      if (
        x1 + 0.035 > d.cx - d.width / 2 &&
        x0 - 0.035 < d.cx + d.width / 2 &&
        y0 < d.height + 0.045
      ) {
        collides = true;
        break;
      }
    }
    if (collides) continue;

    // Check against previously accepted window holes
    for (const other of validHoles) {
      const ox0 = other.cx - other.width / 2;
      const ox1 = other.cx + other.width / 2;
      const oy0 = other.bottomY;
      const oy1 = other.bottomY + other.height;
      if (x1 + 0.03 > ox0 && x0 - 0.03 < ox1 && y1 + 0.03 > oy0 && y0 - 0.03 < oy1) {
        collides = true;
        break;
      }
    }
    if (collides) continue;

    validHoles.push(hole);
  }

  // Compute safe bevel size that never causes hole/edge self-intersection
  let minClearance = Math.min(safeW, safeH) * 0.25;
  for (const h of validHoles) {
    minClearance = Math.min(
      minClearance,
      h.cx - h.width / 2 - -safeW / 2,
      safeW / 2 - (h.cx + h.width / 2),
      h.bottomY,
      safeH - (h.bottomY + h.height),
      h.width * 0.4,
      h.height * 0.4,
    );
  }
  for (let i = 0; i < validHoles.length; i++) {
    for (let j = i + 1; j < validHoles.length; j++) {
      const a = validHoles[i];
      const b = validHoles[j];
      const gapX = Math.max(
        a.cx - a.width / 2 - (b.cx + b.width / 2),
        b.cx - b.width / 2 - (a.cx + a.width / 2),
      );
      const gapY = Math.max(
        a.bottomY - (b.bottomY + b.height),
        b.bottomY - (a.bottomY + a.height),
      );
      const gap = Math.max(gapX, gapY);
      if (gap > 0) minClearance = Math.min(minClearance, gap * 0.42);
    }
  }
  for (const d of validDoors) {
    minClearance = Math.min(
      minClearance,
      d.cx - d.width / 2 - -safeW / 2,
      safeW / 2 - (d.cx + d.width / 2),
      safeH - d.height,
    );
  }

  const b = Math.max(
    0,
    Math.min(bevelSize, safeT * 0.28, minClearance * 0.42),
  );
  const useBevel = b >= 0.005;
  const inset = useBevel ? b : 0;

  // Outer CCW wall shape (inset by bevel so final outer bounds match exact width × height)
  const outer = new THREE.Shape();
  const left = -safeW / 2 + inset;
  const right = safeW / 2 - inset;
  const bottom = inset;
  const top = safeH - inset;

  outer.moveTo(left, bottom);

  // Carve any floor-level doors directly into the bottom outer contour
  for (const d of validDoors) {
    const pts = getOpeningContourPoints(d.cx, bottom, d.width, Math.max(0.08, d.height - bottom), d.style, 14);
    // pts goes: (x0, bottom) -> (x1, bottom) -> up right jamb -> over arch -> down left jamb
    // Walking left-to-right along bottom, we want to enter at (x0, bottom), go UP left jamb -> over arch -> DOWN right jamb -> (x1, bottom)!
    const x0 = d.cx - d.width / 2;
    const x1 = d.cx + d.width / 2;
    outer.lineTo(x0, bottom);
    // Reverse order of pts starting from index pts.length - 1 down to index 1
    for (let i = pts.length - 1; i >= 1; i--) {
      outer.lineTo(pts[i].x, pts[i].y);
    }
    outer.lineTo(x1, bottom);
  }

  outer.lineTo(right, bottom);
  outer.lineTo(right, top);
  outer.lineTo(left, top);
  outer.closePath();

  // Add window holes
  for (const h of validHoles) {
    outer.holes.push(createArchedOpeningPath(h.cx, h.bottomY, h.width, h.height, h.style, 12));
  }

  const extrudeDepth = Math.max(0.02, safeT - 2 * inset);
  const geo = new THREE.ExtrudeGeometry(outer, {
    depth: extrudeDepth,
    bevelEnabled: useBevel,
    bevelThickness: inset,
    bevelSize: inset,
    bevelOffset: 0,
    bevelSegments: 3,
    curveSegments: 12,
  });

  geo.translate(0, 0, -extrudeDepth / 2);
  geo.computeVertexNormals();
  applyWorldBoxUVs(geo);
  return sanitizeGeometry(geo);
}

/**
 * Creates a sculpted 3D molded beveled surround frame around an arched, pointed, or rectangular opening.
 * For doors (`openBottom = true`), produces a U-shaped arch surround with no bottom bar.
 */
export function createOpeningFrameGeometry(
  w: number,
  h: number,
  style: WindowStyle,
  frameWidth = 0.048,
  frameDepth = 0.08,
  openBottom = false,
): THREE.BufferGeometry {
  const safeW = Math.max(0.05, w);
  const safeH = Math.max(0.05, h);
  const fw = Math.max(0.015, Math.min(frameWidth, safeW * 0.35));
  const fd = Math.max(0.02, frameDepth);
  const b = Math.min(0.014, fw * 0.32, fd * 0.28);

  let shape: THREE.Shape;

  if (openBottom) {
    // Trace outer jambs + arch (CCW), then return along inner arch + jambs (CW)
    const outerPts = getOpeningContourPoints(0, 0, safeW + 2 * fw, safeH + fw, style, 14);
    const innerPts = getOpeningContourPoints(0, 0, safeW, safeH, style, 14);

    shape = new THREE.Shape();
    // outerPts[0] = (-outerW/2, 0), outerPts[1] = (+outerW/2, 0), outerPts[2..end] = right jamb -> arch -> left jamb
    shape.moveTo(outerPts[1].x, outerPts[1].y);
    for (let i = 2; i < outerPts.length; i++) {
      shape.lineTo(outerPts[i].x, outerPts[i].y);
    }
    shape.lineTo(outerPts[0].x, outerPts[0].y);
    // Cross bottom left jamb to inner left jamb
    shape.lineTo(innerPts[0].x, innerPts[0].y);
    // Go up inner left jamb -> over inner arch -> down inner right jamb
    for (let i = innerPts.length - 1; i >= 1; i--) {
      shape.lineTo(innerPts[i].x, innerPts[i].y);
    }
    shape.closePath();
  } else {
    shape = createArchedOpeningShape(0, -fw * 0.65, safeW + 2 * fw, safeH + fw * 1.65, style, 14);
    shape.holes.push(createArchedOpeningPath(0, 0, safeW, safeH, style, 14));
  }

  const extrudeDepth = Math.max(0.01, fd - 2 * b);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeDepth,
    bevelEnabled: b >= 0.004,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
    curveSegments: 12,
  });
  geo.translate(0, 0, -extrudeDepth / 2);
  geo.computeVertexNormals();
  applyWorldBoxUVs(geo);
  return sanitizeGeometry(geo);
}
