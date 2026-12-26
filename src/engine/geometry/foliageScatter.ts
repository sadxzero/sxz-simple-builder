import * as THREE from 'three';
import {
  FoliageScatterParamsSchema,
  type ElementGroup,
  type FoliageExclusionShape,
  type FoliageScatterParams,
  type FoliageScatterTreeShape,
  type Vec3,
} from '../../types/blueprint';
import { getGroupAncestorChain } from '../groupTransform';
import {
  applyRadialOutwardNormals,
  applyVerticalVertexGradient,
  applyWorldBoxUVs,
  mergeGeometriesSafe,
  mulberry32,
} from './bevelUtils';
import {
  createGrassTuftsGeometry,
  createLeafClusterParticlesGeometry,
  getSharedLeafDabAlphaMap,
  type CanopyLobeSpec,
} from './foliage';
import {
  hasMaterialColorOverrideOrDisabled,
  resolveElementMaterial,
  type BuildableElement,
  type ExclusionBox2D,
  type GeometryBuildContext,
  type MaterialOptions,
} from './types';

export interface ScatterTreePlacement {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotationY: number;
  shape: FoliageScatterTreeShape;
  radius: number;
  seed: number;
  tintIndex: number;
}

export interface ScatterBushPlacement {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotationY: number;
  radius: number;
  seed: number;
  wallHugging: boolean;
  tintIndex: number;
}

export interface ScatterGrassPlacement {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotationY: number;
  tiltX: number;
  tiltZ: number;
  radius: number;
  wallHugging: boolean;
  tintIndex: number;
}

export interface ScatterFlowerPlacement {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotationY: number;
  radius: number;
  colorIndex: number;
}

export interface FoliageScatterPlan {
  trees: ScatterTreePlacement[];
  bushes: ScatterBushPlacement[];
  grassTufts: ScatterGrassPlacement[];
  flowers: ScatterFlowerPlacement[];
  exclusionBoxes: ExclusionBox2D[];
  outerBounds: ExclusionBox2D;
}

interface SpatialPoint {
  x: number;
  z: number;
  r: number;
}

class SpatialHash2D {
  private readonly invCell: number;
  private readonly cells = new Map<string, SpatialPoint[]>();

  constructor(cellSize: number) {
    this.invCell = 1 / Math.max(0.05, cellSize);
  }

  private key(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  public insert(x: number, z: number, r: number): void {
    const cx = Math.floor(x * this.invCell);
    const cz = Math.floor(z * this.invCell);
    const k = this.key(cx, cz);
    let bucket = this.cells.get(k);
    if (!bucket) {
      bucket = [];
      this.cells.set(k, bucket);
    }
    bucket.push({ x, z, r });
  }

  public hasNeighborWithin(
    x: number,
    z: number,
    minDist: number,
    radiusFactor: number = 0,
  ): boolean {
    const searchR = minDist + radiusFactor;
    const span = Math.max(1, Math.ceil(searchR * this.invCell));
    const cx0 = Math.floor(x * this.invCell);
    const cz0 = Math.floor(z * this.invCell);

    for (let dz = -span; dz <= span; dz++) {
      for (let dx = -span; dx <= span; dx++) {
        const bucket = this.cells.get(this.key(cx0 + dx, cz0 + dz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const p = bucket[i];
          const ddx = x - p.x;
          const ddz = z - p.z;
          const req = radiusFactor > 0 ? minDist + p.r * radiusFactor : minDist;
          if (ddx * ddx + ddz * ddz < req * req) {
            return true;
          }
        }
      }
    }
    return false;
  }
}

/**
 * Signed Euclidean distance from point `(x, z)` to an axis-aligned 2D box:
 * - Positive outside the box (exact distance to nearest edge or corner)
 * - Zero on the boundary
 * - Negative inside the box
 */
export function signedDistToBox2D(x: number, z: number, box: ExclusionBox2D): number {
  const dx = x < box.minX ? box.minX - x : x > box.maxX ? x - box.maxX : 0;
  const dz = z < box.minZ ? box.minZ - z : z > box.maxZ ? z - box.maxZ : 0;
  if (dx > 0 || dz > 0) {
    return Math.hypot(dx, dz);
  }
  const insideX = Math.min(x - box.minX, box.maxX - x);
  const insideZ = Math.min(z - box.minZ, box.maxZ - z);
  return -Math.min(insideX, insideZ);
}

/**
 * Minimum signed distance from `(x, z)` to the union of all exclusion boxes.
 */
export function minDistToExclusionBoxes(
  x: number,
  z: number,
  boxes: readonly ExclusionBox2D[],
): number {
  let best = Infinity;
  for (let i = 0; i < boxes.length; i++) {
    const d = signedDistToBox2D(x, z, boxes[i]);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Resolves effective 2D XZ exclusion boxes from explicit ground-level boxes or
 * falls back cleanly to the building footprint rectangle centered at origin.
 */
export function resolveEffectiveExclusionBoxes(
  params: Partial<FoliageScatterParams>,
  footprint?: { width: number; depth: number },
  exclusionBoxes?: readonly ExclusionBox2D[],
): ExclusionBox2D[] {
  if (exclusionBoxes && exclusionBoxes.length > 0) {
    return exclusionBoxes.map((b) => ({
      minX: Math.min(b.minX, b.maxX),
      maxX: Math.max(b.minX, b.maxX),
      minZ: Math.min(b.minZ, b.maxZ),
      maxZ: Math.max(b.minZ, b.maxZ),
    }));
  }
  const fw = Math.max(0.4, params.footprintWidth ?? footprint?.width ?? 4);
  const fd = Math.max(0.4, params.footprintDepth ?? footprint?.depth ?? 4);
  return [
    {
      minX: -fw * 0.5,
      maxX: fw * 0.5,
      minZ: -fd * 0.5,
      maxZ: fd * 0.5,
    },
  ];
}

function buildGroupLocalMatrix(
  group: Pick<ElementGroup, 'pivot' | 'positionDelta' | 'rotationDelta' | 'scaleMult'>,
): THREE.Matrix4 {
  const [px, py, pz] = group.pivot;
  const [dx, dy, dz] = group.positionDelta ?? [0, 0, 0];
  const [rx, ry, rz] = group.rotationDelta ?? [0, 0, 0];
  const [sx, sy, sz] = group.scaleMult ?? [1, 1, 1];
  const mRoot = new THREE.Matrix4().compose(
    new THREE.Vector3(px + dx, py + dy, pz + dz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ')),
    new THREE.Vector3(sx, sy, sz),
  );
  const mOff = new THREE.Matrix4().makeTranslation(-px, -py, -pz);
  return mRoot.multiply(mOff);
}

/**
 * Composes an element's full building-root-relative matrix matching SceneManager's
 * ancestor group container hierarchy (`outermost group -> ... -> innermost group -> element`).
 */
export function composeElementBuildingMatrix(
  element: {
    userGroupId?: string;
    effectivePosition: Vec3;
    effectiveRotation: Vec3;
    effectiveScale: Vec3;
  },
  groups: Record<string, ElementGroup>,
): THREE.Matrix4 {
  const mat = new THREE.Matrix4();
  if (element.userGroupId) {
    const chain = getGroupAncestorChain(element.userGroupId, groups);
    for (let i = 0; i < chain.length; i++) {
      mat.multiply(buildGroupLocalMatrix(chain[i]));
    }
  }
  const elMat = new THREE.Matrix4().compose(
    new THREE.Vector3(
      element.effectivePosition[0],
      element.effectivePosition[1],
      element.effectivePosition[2],
    ),
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        element.effectiveRotation[0],
        element.effectiveRotation[1],
        element.effectiveRotation[2],
        'XYZ',
      ),
    ),
    new THREE.Vector3(
      element.effectiveScale[0],
      element.effectiveScale[1],
      element.effectiveScale[2],
    ),
  );
  return mat.multiply(elMat);
}

/**
 * Transforms 2D XZ exclusion boxes from building-root local space into a scatter
 * element's local coordinate space by inverting `elementBuildingMatrix` and projecting
 * each box's 4 ground-plane corners into a conservative local XZ AABB.
 * Safely guards singular matrices (e.g. zero scale).
 */
export function transformExclusionBoxesToLocalSpace(
  boxes: readonly ExclusionBox2D[],
  elementBuildingMatrix: THREE.Matrix4,
  groundY: number = 0,
): ExclusionBox2D[] {
  if (boxes.length === 0) return [];
  const det = elementBuildingMatrix.determinant();
  if (!Number.isFinite(det) || Math.abs(det) < 1e-10) {
    return boxes.map((b) => ({ ...b }));
  }

  // Fast path: identity matrix -> zero corner projection needed
  const e = elementBuildingMatrix.elements;
  const isIdentity =
    Math.abs(e[0] - 1) < 1e-6 &&
    Math.abs(e[5] - 1) < 1e-6 &&
    Math.abs(e[10] - 1) < 1e-6 &&
    Math.abs(e[15] - 1) < 1e-6 &&
    Math.abs(e[1]) < 1e-6 &&
    Math.abs(e[2]) < 1e-6 &&
    Math.abs(e[3]) < 1e-6 &&
    Math.abs(e[4]) < 1e-6 &&
    Math.abs(e[6]) < 1e-6 &&
    Math.abs(e[7]) < 1e-6 &&
    Math.abs(e[8]) < 1e-6 &&
    Math.abs(e[9]) < 1e-6 &&
    Math.abs(e[11]) < 1e-6 &&
    Math.abs(e[12]) < 1e-6 &&
    Math.abs(e[13]) < 1e-6 &&
    Math.abs(e[14]) < 1e-6;
  if (isIdentity) {
    return boxes.map((b) => ({ ...b }));
  }

  const invMat = elementBuildingMatrix.clone().invert();
  const corner = new THREE.Vector3();
  const out: ExclusionBox2D[] = [];

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    const xs = [b.minX, b.maxX];
    const zs = [b.minZ, b.maxZ];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let xi = 0; xi < 2; xi++) {
      for (let zi = 0; zi < 2; zi++) {
        corner.set(xs[xi], groundY, zs[zi]).applyMatrix4(invMat);
        if (corner.x < minX) minX = corner.x;
        if (corner.x > maxX) maxX = corner.x;
        if (corner.z < minZ) minZ = corner.z;
        if (corner.z > maxZ) maxZ = corner.z;
      }
    }

    if (
      Number.isFinite(minX) &&
      Number.isFinite(maxX) &&
      Number.isFinite(minZ) &&
      Number.isFinite(maxZ)
    ) {
      out.push({ minX, maxX, minZ, maxZ });
    }
  }

  return out;
}

const SKIP_EXCLUSION_TYPES = new Set<string>([
  'foliage_scatter',
  'particle_vfx',
  'light_glow',
  'energy_vfx',
]);

/**
 * Analytical fallback for estimating ground-level (`minY < 0.85`) 2D XZ exclusion
 * boxes directly from merged blueprint elements (used when SceneManager is not mounted,
 * e.g. headless baking or unit tests).
 */
export function estimateGroundExclusionBoxes(
  elements: ReadonlyArray<{
    type: string;
    isDeleted?: boolean;
    isHidden?: boolean;
    effectivePosition?: [number, number, number];
    position?: [number, number, number];
    effectiveScale?: [number, number, number];
    scale?: [number, number, number];
    params?: Record<string, unknown>;
  }>,
  footprint?: { width: number; depth: number },
): ExclusionBox2D[] {
  const boxes: ExclusionBox2D[] = [];
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (el.isDeleted || el.isHidden || SKIP_EXCLUSION_TYPES.has(el.type)) continue;
    const pos = el.effectivePosition ?? el.position ?? [0, 0, 0];
    const scl = el.effectiveScale ?? el.scale ?? [1, 1, 1];
    if (pos[1] >= 0.85) continue;

    const p = (el.params ?? {}) as Record<string, unknown>;
    let halfW = 0.5;
    let halfD = 0.5;
    if (typeof p.width === 'number' && typeof p.depth === 'number') {
      halfW = Math.abs(p.width * scl[0]) * 0.5;
      halfD = Math.abs(p.depth * scl[2]) * 0.5;
    } else if (typeof p.radius === 'number') {
      halfW = Math.abs(p.radius * scl[0]);
      halfD = Math.abs(p.radius * scl[2]);
    } else if (typeof p.width === 'number') {
      halfW = Math.abs(p.width * scl[0]) * 0.5;
      halfD = halfW;
    } else if (el.type === 'stylized_tree') {
      const h = typeof p.height === 'number' ? p.height : 1.5;
      halfW = Math.max(0.25, h * 0.25 * Math.abs(scl[0]));
      halfD = Math.max(0.25, h * 0.25 * Math.abs(scl[2]));
    } else {
      continue;
    }

    if (halfW > 0.02 && halfD > 0.02) {
      boxes.push({
        minX: pos[0] - halfW,
        maxX: pos[0] + halfW,
        minZ: pos[2] - halfD,
        maxZ: pos[2] + halfD,
      });
    }
  }

  if (boxes.length > 0) return boxes;
  if (footprint) {
    return [
      {
        minX: -footprint.width * 0.5,
        maxX: footprint.width * 0.5,
        minZ: -footprint.depth * 0.5,
        maxZ: footprint.depth * 0.5,
      },
    ];
  }
  return [];
}

function samplePerimeterPoint(
  rng: () => number,
  boxes: readonly ExclusionBox2D[],
  minDist: number,
  maxDist: number,
): [number, number] {
  const b = boxes[Math.floor(rng() * boxes.length)];
  const w = Math.max(0.1, b.maxX - b.minX);
  const d = Math.max(0.1, b.maxZ - b.minZ);
  const perim = 2 * (w + d);
  const t = rng() * perim;
  const offset = minDist + rng() * Math.max(0.01, maxDist - minDist);

  if (t < w) {
    // Front (+Z) edge
    return [b.minX + t + (rng() - 0.5) * offset * 0.6, b.maxZ + offset];
  }
  if (t < w + d) {
    // Right (+X) edge
    return [b.maxX + offset, b.minZ + (t - w) + (rng() - 0.5) * offset * 0.6];
  }
  if (t < 2 * w + d) {
    // Back (-Z) edge
    return [b.minX + (t - w - d) + (rng() - 0.5) * offset * 0.6, b.minZ - offset];
  }
  // Left (-X) edge
  return [b.minX - offset, b.minZ + (t - 2 * w - d) + (rng() - 0.5) * offset * 0.6];
}

function sampleRadialPerimeterPoint(
  rng: () => number,
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  minOffset: number,
  maxOffset: number,
): [number, number] {
  const ang = rng() * Math.PI * 2;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const baseR =
    rx <= 0.01 && rz <= 0.01
      ? 0
      : 1 / Math.max(1e-5, Math.hypot(ca / Math.max(0.05, rx), sa / Math.max(0.05, rz)));
  const offset = minOffset + rng() * Math.max(0.01, maxOffset - minOffset);
  const r = Math.max(0, baseR + offset);
  return [cx + ca * r, cz + sa * r];
}

function signedDistToRadialShape(
  x: number,
  z: number,
  cx: number,
  cz: number,
  rx: number,
  rz: number,
): number {
  const dx = x - cx;
  const dz = z - cz;
  const dist = Math.hypot(dx, dz);
  if (rx <= 0.005 && rz <= 0.005) return dist;
  if (Math.abs(rx - rz) < 1e-4) {
    return dist - rx;
  }
  if (dist < 1e-6) return -Math.min(rx, rz);
  const ca = dx / dist;
  const sa = dz / dist;
  const rBoundary = 1 / Math.max(1e-5, Math.hypot(ca / Math.max(0.05, rx), sa / Math.max(0.05, rz)));
  return dist - rBoundary;
}

function sampleClusteredOffset(rng: () => number, spread: number): [number, number] {
  // Fast bell-shaped 2D offset without Math.log(0) risk
  const ang = rng() * Math.PI * 2;
  const r = (rng() + rng()) * 0.5 * spread;
  return [Math.cos(ang) * r, Math.sin(ang) * r];
}

/**
 * Pure deterministic procedural scatter placement engine (0 Three.js rendering required).
 * Uses `mulberry32(seed)`, Poisson-disc rejection sampling, grove/flower clustering,
 * and smooth circular / elliptical / box exclusion zones with optional wall-hugging bands.
 */
export function computeFoliageScatterPlacements(
  rawParams: Partial<FoliageScatterParams> = {},
  footprint?: { width: number; depth: number },
  exclusionBoxes?: readonly ExclusionBox2D[],
  detailLevel: number = 100,
): FoliageScatterPlan {
  const p = FoliageScatterParamsSchema.parse(rawParams);
  const effectiveBoxes = resolveEffectiveExclusionBoxes(p, footprint, exclusionBoxes);

  let hullMinX = Infinity;
  let hullMaxX = -Infinity;
  let hullMinZ = Infinity;
  let hullMaxZ = -Infinity;
  for (let i = 0; i < effectiveBoxes.length; i++) {
    const b = effectiveBoxes[i];
    if (b.minX < hullMinX) hullMinX = b.minX;
    if (b.maxX > hullMaxX) hullMaxX = b.maxX;
    if (b.minZ < hullMinZ) hullMinZ = b.minZ;
    if (b.maxZ > hullMaxZ) hullMaxZ = b.maxZ;
  }

  const hullCenterX = (hullMinX + hullMaxX) * 0.5;
  const hullCenterZ = (hullMinZ + hullMaxZ) * 0.5;
  const hullHalfW = Math.max(0.25, (hullMaxX - hullMinX) * 0.5);
  const hullHalfD = Math.max(0.25, (hullMaxZ - hullMinZ) * 0.5);

  const shape: FoliageExclusionShape = p.exclusionShape ?? 'circle';
  const outerR = Math.max(0.4, p.outerRadius);
  const innerMargin = p.innerMargin;

  // For circle/ellipse modes, fold innerMargin into the radial semi-axes (clamped >= 0)
  // so the inner cutout is a smooth circle/ellipse and negative innerMargin tucks foliage
  // smoothly toward the building center without hard square corners.
  const autoCircleR = Math.max(hullHalfW, hullHalfD);
  const baseCircleR = p.innerRadius !== undefined ? Math.max(0, p.innerRadius) : autoCircleR;
  const effCircleR = Math.max(0, baseCircleR + innerMargin);
  const effEllipseRx = Math.max(0, hullHalfW + innerMargin);
  const effEllipseRz = Math.max(0, hullHalfD + innerMargin);

  const radialRx = shape === 'circle' ? effCircleR : effEllipseRx;
  const radialRz = shape === 'circle' ? effCircleR : effEllipseRz;
  const isRadial = shape === 'circle' || shape === 'ellipse';
  const effectiveMinDist = isRadial ? 0 : innerMargin;

  const evalDist = (x: number, z: number): number =>
    isRadial
      ? signedDistToRadialShape(x, z, hullCenterX, hullCenterZ, radialRx, radialRz)
      : minDistToExclusionBoxes(x, z, effectiveBoxes);

  const sampleEdgePoint = (
    rng: () => number,
    minDist: number,
    maxDist: number,
  ): [number, number] =>
    isRadial
      ? sampleRadialPerimeterPoint(
          rng,
          hullCenterX,
          hullCenterZ,
          radialRx,
          radialRz,
          minDist,
          maxDist,
        )
      : samplePerimeterPoint(rng, effectiveBoxes, minDist, maxDist);

  const outerBounds: ExclusionBox2D = isRadial
    ? {
        minX: hullCenterX - (radialRx + outerR),
        maxX: hullCenterX + (radialRx + outerR),
        minZ: hullCenterZ - (radialRz + outerR),
        maxZ: hullCenterZ + (radialRz + outerR),
      }
    : {
        minX: hullMinX - outerR,
        maxX: hullMaxX + outerR,
        minZ: hullMinZ - outerR,
        maxZ: hullMaxZ + outerR,
      };

  const trees: ScatterTreePlacement[] = [];
  const bushes: ScatterBushPlacement[] = [];
  const grassTufts: ScatterGrassPlacement[] = [];
  const flowers: ScatterFlowerPlacement[] = [];

  if (p.density <= 0) {
    return { trees, bushes, grassTufts, flowers, exclusionBoxes: effectiveBoxes, outerBounds };
  }

  const dClamped = Number.isFinite(detailLevel)
    ? Math.max(0, Math.min(100, detailLevel))
    : 100;
  const detailMult = dClamped >= 70 ? 1.0 : dClamped >= 35 ? 0.58 : 0.28;
  const grassDetailMult = dClamped >= 70 ? 1.0 : dClamped >= 35 ? 0.52 : 0.22;

  const sMin = Math.min(p.scaleMin, p.scaleMax);
  const sMax = Math.max(p.scaleMin, p.scaleMax);
  const clustering = Math.max(0, Math.min(1, p.clustering));
  const groundY = p.groundY;
  const shapes: FoliageScatterTreeShape[] =
    p.treeShapes && p.treeShapes.length > 0
      ? p.treeShapes
      : ['round', 'layered', 'cypress'];

  const hullW = Math.max(0.5, hullMaxX - hullMinX);
  const hullD = Math.max(0.5, hullMaxZ - hullMinZ);
  const ringArea = isRadial
    ? Math.PI * ((radialRx + outerR) * (radialRz + outerR) - radialRx * radialRz)
    : 2 * (hullW + hullD) * outerR + Math.PI * outerR * outerR;
  const areaFactor = Math.max(0.45, Math.min(4.0, Math.max(4, ringArea) / 38));

  const baseSeed = ((p.seed | 0) * 2654435761) >>> 0;
  const clusterRng = mulberry32(baseSeed ^ 0x13579bdf);
  const treeRng = mulberry32(baseSeed ^ 0x2468ace1);
  const bushRng = mulberry32(baseSeed ^ 0x369cf123);
  const flowerRng = mulberry32(baseSeed ^ 0x48be2467);
  const grassRng = mulberry32(baseSeed ^ 0x5ad13579);

  // Build deterministic grove / meadow cluster centers strictly inside the valid ring
  const clusterCenters: Array<{ x: number; z: number; spread: number }> = [];
  const desiredClusters = Math.max(4, Math.min(9, Math.round(4 + areaFactor * 1.4)));
  for (let i = 0; i < desiredClusters * 6 && clusterCenters.length < desiredClusters; i++) {
    const cx = outerBounds.minX + clusterRng() * (outerBounds.maxX - outerBounds.minX);
    const cz = outerBounds.minZ + clusterRng() * (outerBounds.maxZ - outerBounds.minZ);
    const dist = evalDist(cx, cz);
    if (dist >= effectiveMinDist + 0.3 && dist <= outerR * 0.92) {
      clusterCenters.push({
        x: cx,
        z: cz,
        spread: Math.max(0.55, Math.min(1.65, outerR * 0.44)),
      });
    }
  }
  if (clusterCenters.length === 0) {
    // Fallback cluster centers on the four cardinal sides
    const midOff = Math.min(outerR * 0.65, Math.max(0, effectiveMinDist) + 0.55);
    const edgeX = isRadial ? radialRx : hullHalfW;
    const edgeZ = isRadial ? radialRz : hullHalfD;
    clusterCenters.push(
      { x: hullCenterX + edgeX + midOff, z: hullCenterZ, spread: Math.max(0.45, outerR * 0.4) },
      { x: hullCenterX - edgeX - midOff, z: hullCenterZ, spread: Math.max(0.45, outerR * 0.4) },
      { x: hullCenterX, z: hullCenterZ + edgeZ + midOff, spread: Math.max(0.45, outerR * 0.4) },
      { x: hullCenterX, z: hullCenterZ - edgeZ - midOff, spread: Math.max(0.45, outerR * 0.4) },
    );
  }

  const sampleUniformInBounds = (rng: () => number): [number, number] => [
    outerBounds.minX + rng() * (outerBounds.maxX - outerBounds.minX),
    outerBounds.minZ + rng() * (outerBounds.maxZ - outerBounds.minZ),
  ];

  // -------------------------------------------------------------------------
  // 1. Trees (large landmarks, Poisson-disc spaced, kept clear of eaves)
  // -------------------------------------------------------------------------
  const treeGrid = new SpatialHash2D(1.0);
  const effTreeDensity = p.density * p.treeDensity;
  if (effTreeDensity > 0) {
    const targetTrees = Math.min(
      28,
      Math.max(
        effTreeDensity >= 0.2 && outerR >= 0.75 ? 1 : 0,
        Math.round(5.5 * areaFactor * effTreeDensity * detailMult),
      ),
    );
    const extraTreeStandOff = outerR >= effectiveMinDist + 1.0 ? 0.18 : 0;
    const maxAttempts = targetTrees * 32 + 24;

    for (let attempt = 0; attempt < maxAttempts && trees.length < targetTrees; attempt++) {
      const scale = sMin + treeRng() * (sMax - sMin);
      const radius = 0.34 * scale;
      let x: number;
      let z: number;

      if (clustering > 0.05 && treeRng() < clustering * 0.85) {
        const c = clusterCenters[Math.floor(treeRng() * clusterCenters.length)];
        const [ox, oz] = sampleClusteredOffset(treeRng, c.spread * 1.15);
        x = c.x + ox;
        z = c.z + oz;
      } else {
        [x, z] = sampleUniformInBounds(treeRng);
      }

      const dist = evalDist(x, z);
      const minTreeDist = isRadial && radialRx <= 0.005 && radialRz <= 0.005
        ? -1e-4
        : effectiveMinDist + radius + extraTreeStandOff;
      if (dist < minTreeDist || dist > outerR) continue;

      const spacing = Math.max(0.75, radius * 2.35 * (1.15 - clustering * 0.25));
      if (treeGrid.hasNeighborWithin(x, z, spacing, 0.95)) continue;

      treeGrid.insert(x, z, radius);
      const shapeKind = shapes[Math.floor(treeRng() * shapes.length)];
      trees.push({
        x,
        y: groundY,
        z,
        scale,
        rotationY: treeRng() * Math.PI * 2,
        shape: shapeKind,
        radius,
        seed: Math.floor(treeRng() * 9999) + 1,
        tintIndex: Math.floor(treeRng() * 8),
      });
    }
  }

  // -------------------------------------------------------------------------
  // 2. Bushes (perimeter-hugging Tiny Glade shrubs + tree-base/grove clusters)
  // -------------------------------------------------------------------------
  const bushGrid = new SpatialHash2D(0.55);
  const effBushDensity = p.density * p.bushDensity;
  if (effBushDensity > 0) {
    const targetBushes = Math.min(
      64,
      Math.round(13.5 * areaFactor * effBushDensity * detailMult),
    );
    const maxAttempts = targetBushes * 24 + 32;
    const hugBandMax = Math.min(outerR, effectiveMinDist + 0.72);

    for (let attempt = 0; attempt < maxAttempts && bushes.length < targetBushes; attempt++) {
      const wantHug = p.hugWalls && bushRng() < 0.45 && hugBandMax > effectiveMinDist + 0.14;
      const rawScale = sMin + bushRng() * (sMax - sMin);
      const scale = wantHug ? rawScale * (0.72 + bushRng() * 0.28) : rawScale;
      const radius = 0.22 * scale;
      let x: number;
      let z: number;

      if (wantHug) {
        [x, z] = sampleEdgePoint(
          bushRng,
          effectiveMinDist + radius + 0.02,
          Math.max(effectiveMinDist + radius + 0.06, hugBandMax),
        );
      } else if (trees.length > 0 && bushRng() < 0.35 + clustering * 0.35) {
        const host = trees[Math.floor(bushRng() * trees.length)];
        const ang = bushRng() * Math.PI * 2;
        const rOff = host.radius + radius + 0.15 + bushRng() * 0.75;
        x = host.x + Math.cos(ang) * rOff;
        z = host.z + Math.sin(ang) * rOff;
      } else if (clustering > 0.05 && bushRng() < clustering * 0.75) {
        const c = clusterCenters[Math.floor(bushRng() * clusterCenters.length)];
        const [ox, oz] = sampleClusteredOffset(bushRng, c.spread);
        x = c.x + ox;
        z = c.z + oz;
      } else {
        [x, z] = sampleUniformInBounds(bushRng);
      }

      const dist = evalDist(x, z);
      const minBushDist = isRadial && radialRx <= 0.005 && radialRz <= 0.005
        ? -1e-4
        : effectiveMinDist + radius;
      if (dist < minBushDist || dist > outerR) continue;
      if (treeGrid.hasNeighborWithin(x, z, radius * 0.85, 0.85)) continue;

      const minBushSpacing = Math.max(0.28, radius * (wantHug ? 1.55 : 1.75));
      if (bushGrid.hasNeighborWithin(x, z, minBushSpacing, 0.6)) continue;

      bushGrid.insert(x, z, radius);
      bushes.push({
        x,
        y: groundY,
        z,
        scale,
        rotationY: bushRng() * Math.PI * 2,
        radius,
        seed: Math.floor(bushRng() * 9999) + 1,
        wallHugging: dist <= effectiveMinDist + radius + 0.55,
        tintIndex: Math.floor(bushRng() * 8),
      });
    }
  }

  // -------------------------------------------------------------------------
  // 3. Wildflowers (clustered bright meadow patches & bush-edge accents)
  // -------------------------------------------------------------------------
  const flowerGrid = new SpatialHash2D(0.22);
  const effFlowerDensity = p.density * p.flowerDensity;
  if (effFlowerDensity > 0) {
    const targetFlowers = Math.min(
      260,
      Math.round(52 * areaFactor * effFlowerDensity * grassDetailMult),
    );

    // Flower patch anchors (prefer sunny open patches & near bushes)
    const flowerPatches: Array<{ x: number; z: number; colorIndex: number }> = [];
    const patchCount = Math.max(5, Math.min(12, Math.round(5 + areaFactor * 2)));
    for (let i = 0; i < patchCount * 6 && flowerPatches.length < patchCount; i++) {
      let px: number;
      let pz: number;
      if (bushes.length > 0 && flowerRng() < 0.45) {
        const b = bushes[Math.floor(flowerRng() * bushes.length)];
        const ang = flowerRng() * Math.PI * 2;
        const d = b.radius + 0.16 + flowerRng() * 0.35;
        px = b.x + Math.cos(ang) * d;
        pz = b.z + Math.sin(ang) * d;
      } else {
        [px, pz] = sampleUniformInBounds(flowerRng);
      }
      const dist = evalDist(px, pz);
      if (dist >= effectiveMinDist + 0.1 && dist <= outerR * 0.95) {
        flowerPatches.push({
          x: px,
          z: pz,
          colorIndex: flowerPatches.length % WILDFLOWER_PALETTE_HEX.length,
        });
      }
    }

    const maxAttempts = targetFlowers * 12 + 30;
    for (let attempt = 0; attempt < maxAttempts && flowers.length < targetFlowers; attempt++) {
      const scale = (0.75 + flowerRng() * 0.55) * (0.5 + (sMin + sMax) * 0.25);
      const radius = 0.055 * scale;
      let x: number;
      let z: number;
      let colorIndex = Math.floor(flowerRng() * WILDFLOWER_PALETTE_HEX.length);

      if (flowerPatches.length > 0 && flowerRng() < 0.35 + clustering * 0.6) {
        const patch = flowerPatches[Math.floor(flowerRng() * flowerPatches.length)];
        const [ox, oz] = sampleClusteredOffset(flowerRng, 0.35 + (1 - clustering) * 0.55);
        x = patch.x + ox;
        z = patch.z + oz;
        // Keep patch colors cohesive with occasional accent contrast
        if (flowerRng() < 0.78) colorIndex = patch.colorIndex;
      } else if (p.hugWalls && flowerRng() < 0.3) {
        [x, z] = sampleEdgePoint(
          flowerRng,
          effectiveMinDist + radius + 0.02,
          Math.min(outerR, effectiveMinDist + 0.58),
        );
      } else {
        [x, z] = sampleUniformInBounds(flowerRng);
      }

      const dist = evalDist(x, z);
      const minFlowerDist = isRadial && radialRx <= 0.005 && radialRz <= 0.005
        ? -1e-4
        : effectiveMinDist + radius;
      if (dist < minFlowerDist || dist > outerR) continue;
      if (treeGrid.hasNeighborWithin(x, z, 0.22, 0.4)) continue;

      const minFSpacing = Math.max(0.11, 0.16 * (1 - clustering * 0.32));
      if (flowerGrid.hasNeighborWithin(x, z, minFSpacing)) continue;

      flowerGrid.insert(x, z, radius);
      flowers.push({
        x,
        y: groundY,
        z,
        scale,
        rotationY: flowerRng() * Math.PI * 2,
        radius,
        colorIndex,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 4. Grass Tufts (high-density lush ground skirt + organic meadow clusters)
  // -------------------------------------------------------------------------
  const grassGrid = new SpatialHash2D(0.18);
  const effGrassDensity = p.density * p.grassDensity;
  if (effGrassDensity > 0) {
    const targetGrass = Math.min(
      1400,
      Math.round(380 * areaFactor * effGrassDensity * grassDetailMult),
    );
    const maxAttempts = targetGrass * 6 + 60;
    const hugMaxDist = Math.min(outerR, effectiveMinDist + 0.55);

    for (let attempt = 0; attempt < maxAttempts && grassTufts.length < targetGrass; attempt++) {
      const wantHug = p.hugWalls && grassRng() < 0.38 && hugMaxDist > effectiveMinDist + 0.06;
      const baseScale = sMin + grassRng() * (sMax - sMin);
      const scale = wantHug ? baseScale * (0.85 + grassRng() * 0.35) : baseScale;
      const radius = 0.035 * scale;
      let x: number;
      let z: number;

      if (wantHug) {
        [x, z] = sampleEdgePoint(
          grassRng,
          effectiveMinDist + radius + 0.01,
          Math.max(effectiveMinDist + radius + 0.04, hugMaxDist),
        );
      } else if (clustering > 0.05 && grassRng() < clustering * 0.62) {
        const c = clusterCenters[Math.floor(grassRng() * clusterCenters.length)];
        const [ox, oz] = sampleClusteredOffset(grassRng, c.spread * 1.15);
        x = c.x + ox;
        z = c.z + oz;
      } else {
        [x, z] = sampleUniformInBounds(grassRng);
      }

      const dist = evalDist(x, z);
      // Soft organic inner feather (±0.12m) on radial grass so meadow blends softly around buildings
      let innerFeather = 0;
      if (isRadial && (radialRx > 0.15 || radialRz > 0.15)) {
        const ang = Math.atan2(z - hullCenterZ, x - hullCenterX);
        innerFeather =
          Math.sin(ang * 5.0 + (baseSeed & 1023) * 0.01) * 0.075 +
          Math.cos(ang * 9.0 - (baseSeed & 511) * 0.015) * 0.045;
      }
      const minGrassDist =
        isRadial && radialRx <= 0.005 && radialRz <= 0.005
          ? -1e-4
          : effectiveMinDist + radius + innerFeather;
      if (dist < minGrassDist || dist > outerR) continue;

      // Natural feathered meadow edge fade near outerRadius
      const edgeFrac = (dist - effectiveMinDist) / Math.max(0.25, outerR - effectiveMinDist);
      if (edgeFrac > 0.72 && grassRng() < (edgeFrac - 0.72) * 2.4) continue;

      const minGSpacing = wantHug
        ? Math.max(0.085, 0.13 / Math.max(0.65, Math.sqrt(effGrassDensity)))
        : Math.max(0.11, 0.18 / Math.max(0.65, Math.sqrt(effGrassDensity)));
      if (grassGrid.hasNeighborWithin(x, z, minGSpacing)) continue;

      grassGrid.insert(x, z, radius);
      grassTufts.push({
        x,
        y: groundY,
        z,
        scale,
        rotationY: grassRng() * Math.PI * 2,
        tiltX: (grassRng() - 0.5) * 0.24,
        tiltZ: (grassRng() - 0.5) * 0.24,
        radius,
        wallHugging: dist <= effectiveMinDist + 0.55,
        tintIndex: Math.floor(grassRng() * 8),
      });
    }
  }

  return {
    trees,
    bushes,
    grassTufts,
    flowers,
    exclusionBoxes: effectiveBoxes,
    outerBounds,
  };
}

// ============================================================================
// Canonical Unit Geometries for GPU Instancing (max 7 draw calls total!)
// ============================================================================

const WILDFLOWER_PALETTE_HEX = [
  '#b89ef0', // lupine lavender
  '#ffe066', // buttercup yellow
  '#fff7e6', // meadow cream white
  '#ff8fa3', // coral wild rose
  '#8ecae6', // forget-me-not sky blue
  '#f4a261', // warm marigold
] as const;

const NEUTRAL_WARM_TINTS = [
  '#ffffff',
  '#f6fae8',
  '#eef5e2',
  '#faf6e4',
  '#e8f2dc',
  '#f2f7ec',
  '#fdf8ea',
  '#e6eed8',
] as const;

const PURE_NEUTRAL_TINTS = [
  '#ffffff',
  '#f5f5f5',
  '#ededed',
  '#fafafa',
  '#e6e6e6',
  '#f0f0f0',
  '#fcfcfc',
  '#ebebeb',
] as const;

/**
 * Stamps self-only local-height `aHandPaintAO` onto a canonical instanced geometry
 * so instanced flora gets gentle ground-contact shading + sunlit top highlights
 * without ever picking up origin-space building-interior crevice darkness.
 */
function applyLocalSelfHandPaintAO(geo: THREE.BufferGeometry): void {
  const pos = geo.getAttribute('position');
  if (!pos || pos.count === 0) return;
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const minY = bb ? bb.min.y : 0;
  const maxY = bb ? bb.max.y : 1;
  const invSpan = 1 / Math.max(1e-4, maxY - minY);
  const norm = geo.getAttribute('normal');
  const ao = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const hFrac = Math.max(0, Math.min(1, (y - minY) * invSpan));
    const ny = norm ? Math.max(-1, Math.min(1, norm.getY(i))) : 0.5;
    const baseShade = 0.72 + 0.28 * Math.min(1, hFrac * 2.2);
    const overShade = 0.80 + 0.20 * Math.max(0, Math.min(1, (ny + 0.5) / 1.2));
    ao[i * 2] = Math.max(0.58, Math.min(1.0, baseShade * overShade));
    ao[i * 2 + 1] = Math.max(0, Math.min(1, Math.max(0, ny - 0.2) * (0.4 + 0.6 * hFrac)));
  }

  geo.setAttribute('aHandPaintAO', new THREE.Float32BufferAttribute(ao, 2));
}

function createUnitWildflowerGeometry(rng: () => number): THREE.BufferGeometry {
  const geos: THREE.BufferGeometry[] = [];
  const blossomCount = 3;

  for (let i = 0; i < blossomCount; i++) {
    const ang = (i / blossomCount) * Math.PI * 2 + rng() * 0.6;
    const rOff = i === 0 ? 0.012 : 0.036 + rng() * 0.022;
    const cx = Math.cos(ang) * rOff;
    const cz = Math.sin(ang) * rOff;
    const h = 0.095 + rng() * 0.065;
    const br = 0.032 + rng() * 0.014;

    // Tiny slender stem tinted slightly darker at base
    const stem = new THREE.CylinderGeometry(0.0055, 0.008, h, 5);
    stem.translate(cx, h * 0.5, cz);
    applyWorldBoxUVs(stem, 2.0);
    applyVerticalVertexGradient(
      stem,
      new THREE.Color(0.45, 0.52, 0.42),
      new THREE.Color(0.68, 0.76, 0.62),
      new THREE.Color(0.85, 0.88, 0.78),
      0,
      h,
    );
    const sCount = stem.getAttribute('position').count;
    const sSeeds = new Float32Array(sCount * 3);
    for (let k = 0; k < sCount; k++) {
      sSeeds[k * 3] = 0.25 + i * 0.2;
      sSeeds[k * 3 + 1] = 0.4;
      sSeeds[k * 3 + 2] = 0.3;
    }
    stem.setAttribute('aLeafSeed', new THREE.Float32BufferAttribute(sSeeds, 3));
    geos.push(stem);

    // Plump sunlit blossom head
    const head = new THREE.SphereGeometry(br, 7, 5);
    head.scale(1.18, 0.68, 1.18);
    head.translate(cx, h + br * 0.32, cz);
    applyWorldBoxUVs(head, 2.0);
    applyVerticalVertexGradient(
      head,
      new THREE.Color(0.84, 0.82, 0.86),
      new THREE.Color(0.96, 0.96, 0.96),
      new THREE.Color(1.0, 1.0, 1.0),
      h - br,
      h + br * 1.1,
    );
    const hCount = head.getAttribute('position').count;
    const hSeeds = new Float32Array(hCount * 3);
    for (let k = 0; k < hCount; k++) {
      hSeeds[k * 3] = (i + 0.5) / blossomCount;
      hSeeds[k * 3 + 1] = 0.75;
      hSeeds[k * 3 + 2] = 0.92;
    }
    head.setAttribute('aLeafSeed', new THREE.Float32BufferAttribute(hSeeds, 3));
    geos.push(head);
  }

  const merged = mergeGeometriesSafe(geos);
  applyLocalSelfHandPaintAO(merged);
  return merged;
}

function createUnitBushGeometries(
  rng: () => number,
  neutralOnly: boolean,
  detailLevel: number,
): { coreGeo: THREE.BufferGeometry; leavesGeo: THREE.BufferGeometry | null } {
  const r = 0.30;
  const hScale = 0.78;
  const wSegs = detailLevel >= 50 ? 11 : 8;
  const hSegs = detailLevel >= 50 ? 8 : 6;

  const lobes: CanopyLobeSpec[] = [
    { cx: 0, cy: r * hScale * 0.72, cz: 0, rx: r * 0.72, ry: r * hScale * 0.88, rz: r * 0.72 },
  ];
  const ringCount = 4;
  for (let i = 0; i < ringCount; i++) {
    const ang = (i / ringCount) * Math.PI * 2 + 0.35;
    const dist = r * 0.44;
    const lr = r * (0.46 + (i % 2) * 0.08);
    const lry = lr * hScale * 0.92;
    lobes.push({
      cx: Math.cos(ang) * dist,
      cy: lry * 0.72,
      cz: Math.sin(ang) * dist,
      rx: lr,
      ry: lry,
      rz: lr,
    });
  }

  const coreShrink = 0.74;
  const lobeGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < lobes.length; i++) {
    const l = lobes[i];
    const g = new THREE.SphereGeometry(1, wSegs, hSegs);
    g.scale(l.rx * coreShrink, l.ry * coreShrink, l.rz * coreShrink);
    g.translate(l.cx, l.cy, l.cz);
    applyWorldBoxUVs(g, 1.8);
    const vc = g.getAttribute('position').count;
    const seeds = new Float32Array(vc * 3);
    const sx = ((i + 0.3) / lobes.length) % 1;
    const sy = ((i * 0.618 + 0.2) % 1);
    for (let v = 0; v < vc; v++) {
      seeds[v * 3] = sx;
      seeds[v * 3 + 1] = sy;
      seeds[v * 3 + 2] = 0.5;
    }
    g.setAttribute('aLeafSeed', new THREE.Float32BufferAttribute(seeds, 3));
    lobeGeos.push(g);
  }

  const coreGeo = mergeGeometriesSafe(lobeGeos);
  coreGeo.computeBoundingBox();
  const bb0 = coreGeo.boundingBox!;
  if (bb0.min.y < 0) {
    const lift = -bb0.min.y;
    coreGeo.translate(0, lift, 0);
    for (const l of lobes) l.cy += lift;
    coreGeo.computeBoundingBox();
  }
  const bb = coreGeo.boundingBox!;
  const spanY = Math.max(1e-4, bb.max.y - bb.min.y);
  const seedAttr = coreGeo.getAttribute('aLeafSeed') as THREE.BufferAttribute;
  const posAttr = coreGeo.getAttribute('position');
  for (let v = 0; v < posAttr.count; v++) {
    seedAttr.setZ(v, Math.max(0, Math.min(1, (posAttr.getY(v) - bb.min.y) / spanY)));
  }
  seedAttr.needsUpdate = true;

  const centroid = new THREE.Vector3();
  bb.getCenter(centroid);
  centroid.y = THREE.MathUtils.lerp(bb.min.y, bb.max.y, 0.34);

  const botCol = neutralOnly
    ? new THREE.Color(0.54, 0.54, 0.54)
    : new THREE.Color(0.48, 0.46, 0.58);
  const midCol = neutralOnly
    ? new THREE.Color(0.88, 0.88, 0.88)
    : new THREE.Color(0.88, 0.92, 0.86);
  const topCol = neutralOnly
    ? new THREE.Color(1.0, 1.0, 1.0)
    : new THREE.Color(1.0, 1.0, 0.88);

  applyRadialOutwardNormals(coreGeo, centroid, 0.68, 0.16);
  applyVerticalVertexGradient(coreGeo, botCol, midCol, topCol, bb.min.y, bb.max.y);
  applyLocalSelfHandPaintAO(coreGeo);

  const leafDensity = detailLevel >= 70 ? 0.68 : 0.45;
  const leavesGeo = createLeafClusterParticlesGeometry(
    lobes,
    centroid,
    bb.min.y,
    bb.max.y,
    'bush',
    rng,
    {
      density: leafDensity,
      bottomColor: botCol,
      midColor: midCol,
      topColor: topCol,
      baseScale: 0.14,
      neutralOnly,
    },
  );
  applyLocalSelfHandPaintAO(leavesGeo);

  return {
    coreGeo,
    leavesGeo: leavesGeo.getAttribute('position').count > 0 ? leavesGeo : null,
  };
}

function createUnitTreeGeometries(
  rng: () => number,
  neutralOnly: boolean,
  detailLevel: number,
): {
  trunkGeo: THREE.BufferGeometry;
  canopyGeo: THREE.BufferGeometry;
  leavesGeo: THREE.BufferGeometry | null;
} {
  // 1. Canonical graceful flared stylized trunk (height ~0.72, sits cleanly on Y=0)
  const trunkH = 0.72;
  const baseR = 0.088;
  const trunkParts: THREE.BufferGeometry[] = [];

  const mainTrunk = new THREE.CylinderGeometry(baseR * 0.48, baseR * 1.15, trunkH, 9, 4);
  mainTrunk.translate(0, trunkH * 0.5, 0);
  // Subtle organic S-bend + root flare
  const tPos = mainTrunk.getAttribute('position');
  for (let i = 0; i < tPos.count; i++) {
    const y = tPos.getY(i);
    const frac = Math.max(0, Math.min(1, y / trunkH));
    const flare = frac < 0.25 ? 1 + Math.pow(1 - frac / 0.25, 2) * 0.45 : 1;
    const leanX = Math.sin(frac * Math.PI * 0.9) * 0.032;
    const leanZ = Math.cos(frac * Math.PI * 0.7) * 0.018 - 0.018;
    tPos.setXYZ(i, tPos.getX(i) * flare + leanX, y, tPos.getZ(i) * flare + leanZ);
  }
  mainTrunk.computeVertexNormals();
  applyWorldBoxUVs(mainTrunk, 2.0);
  applyVerticalVertexGradient(
    mainTrunk,
    new THREE.Color(0.74, 0.70, 0.72),
    new THREE.Color(0.92, 0.90, 0.88),
    new THREE.Color(0.98, 0.96, 0.93),
    0,
    trunkH,
  );
  trunkParts.push(mainTrunk);

  const up = new THREE.Vector3(0, 1, 0);
  for (let b = 0; b < 2; b++) {
    const ang = b * Math.PI * 1.05 + 0.4;
    const bLen = 0.24;
    const branch = new THREE.CylinderGeometry(baseR * 0.22, baseR * 0.40, bLen, 6);
    branch.translate(0, bLen * 0.5, 0);
    const dir = new THREE.Vector3(Math.cos(ang) * 0.5, 0.86, Math.sin(ang) * 0.5).normalize();
    branch.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir));
    branch.translate(0, trunkH * 0.76, 0);
    applyWorldBoxUVs(branch, 2.0);
    applyVerticalVertexGradient(
      branch,
      new THREE.Color(0.84, 0.82, 0.81),
      new THREE.Color(0.90, 0.88, 0.87),
      new THREE.Color(0.95, 0.93, 0.91),
      trunkH * 0.7,
      trunkH + 0.22,
    );
    trunkParts.push(branch);
  }

  const trunkGeo = mergeGeometriesSafe(trunkParts);
  applyLocalSelfHandPaintAO(trunkGeo);

  // 2. Canonical lush multi-lobed canopy cloud starting near top of trunk
  const wSegs = detailLevel >= 50 ? 12 : 9;
  const hSegs = detailLevel >= 50 ? 9 : 7;
  const canopyBaseY = trunkH * 0.84;
  const lobes: CanopyLobeSpec[] = [
    { cx: 0, cy: canopyBaseY + 0.44, cz: 0, rx: 0.46, ry: 0.40, rz: 0.46 },
    { cx: 0, cy: canopyBaseY + 0.70, cz: 0, rx: 0.34, ry: 0.29, rz: 0.34 },
  ];
  const ringLobes = 5;
  for (let i = 0; i < ringLobes; i++) {
    const ang = (i / ringLobes) * Math.PI * 2 + 0.25;
    const dist = 0.27;
    const lr = 0.28 + (i % 2) * 0.04;
    lobes.push({
      cx: Math.cos(ang) * dist,
      cy: canopyBaseY + 0.34 + (i % 2) * 0.08,
      cz: Math.sin(ang) * dist,
      rx: lr,
      ry: lr * 0.86,
      rz: lr,
    });
  }

  const coreShrink = 0.74;
  const lobeGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < lobes.length; i++) {
    const l = lobes[i];
    const g = new THREE.SphereGeometry(1, wSegs, hSegs);
    g.scale(l.rx * coreShrink, l.ry * coreShrink, l.rz * coreShrink);
    g.translate(l.cx, l.cy, l.cz);
    applyWorldBoxUVs(g, 1.6);
    const vc = g.getAttribute('position').count;
    const seeds = new Float32Array(vc * 3);
    const sx = ((i + 0.25) / lobes.length) % 1;
    const sy = ((i * 0.618 + 0.13) % 1);
    for (let v = 0; v < vc; v++) {
      seeds[v * 3] = sx;
      seeds[v * 3 + 1] = sy;
      seeds[v * 3 + 2] = 0.5;
    }
    g.setAttribute('aLeafSeed', new THREE.Float32BufferAttribute(seeds, 3));
    lobeGeos.push(g);
  }

  const canopyGeo = mergeGeometriesSafe(lobeGeos);
  canopyGeo.computeBoundingBox();
  const bb = canopyGeo.boundingBox!;
  const spanY = Math.max(1e-4, bb.max.y - bb.min.y);
  const seedAttr = canopyGeo.getAttribute('aLeafSeed') as THREE.BufferAttribute;
  const posAttr = canopyGeo.getAttribute('position');
  for (let v = 0; v < posAttr.count; v++) {
    seedAttr.setZ(v, Math.max(0, Math.min(1, (posAttr.getY(v) - bb.min.y) / spanY)));
  }
  seedAttr.needsUpdate = true;

  const centroid = new THREE.Vector3();
  bb.getCenter(centroid);
  centroid.y = THREE.MathUtils.lerp(bb.min.y, bb.max.y, 0.36);

  const botCol = neutralOnly
    ? new THREE.Color(0.52, 0.52, 0.52)
    : new THREE.Color(0.48, 0.44, 0.58);
  const midCol = neutralOnly
    ? new THREE.Color(0.86, 0.86, 0.86)
    : new THREE.Color(0.88, 0.90, 0.86);
  const topCol = neutralOnly
    ? new THREE.Color(1.0, 1.0, 1.0)
    : new THREE.Color(1.0, 0.99, 0.88);

  applyRadialOutwardNormals(canopyGeo, centroid, 0.70, 0.16);
  applyVerticalVertexGradient(canopyGeo, botCol, midCol, topCol, bb.min.y, bb.max.y);
  applyLocalSelfHandPaintAO(canopyGeo);

  const leafDensity = detailLevel >= 70 ? 0.62 : 0.42;
  const leavesGeo = createLeafClusterParticlesGeometry(
    lobes,
    centroid,
    bb.min.y,
    bb.max.y,
    'round',
    rng,
    {
      density: leafDensity,
      bottomColor: botCol,
      midColor: midCol,
      topColor: topCol,
      baseScale: 0.22,
      neutralOnly,
    },
  );
  applyLocalSelfHandPaintAO(leavesGeo);

  return {
    trunkGeo,
    canopyGeo,
    leavesGeo: leavesGeo.getAttribute('position').count > 0 ? leavesGeo : null,
  };
}

function getTreeShapeScale(shape: FoliageScatterTreeShape): [number, number, number] {
  switch (shape) {
    case 'cypress':
      return [0.62, 1.42, 0.62];
    case 'layered':
      return [1.22, 0.90, 1.22];
    case 'branching':
      return [1.16, 1.08, 1.16];
    case 'round':
    default:
      return [1.0, 1.0, 1.0];
  }
}

function finalizeInstancedMesh(mesh: THREE.InstancedMesh, name: string): THREE.InstancedMesh {
  mesh.name = name;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) {
    mesh.instanceColor.needsUpdate = true;
  }
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * High-performance GPU-instanced procedural foliage scatter around a building (`foliage_scatter`).
 * Renders 1,000+ grass tufts, wildflowers, bushes, and trees in at most 7 `THREE.InstancedMesh`
 * draw calls with full `aLeafSeed` HSV foliage tone variation, SSS, HandPaintAO, and AlphaExporter support.
 */
export function buildFoliageScatter(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = FoliageScatterParamsSchema.parse(element.params ?? {});
  const group = new THREE.Group();
  group.name = element.name || 'foliage_scatter';

  const plan = computeFoliageScatterPlacements(
    p,
    ctx.footprint,
    ctx.exclusionBoxes,
    ctx.detailLevel,
  );

  group.userData.scatterCounts = {
    trees: plan.trees.length,
    bushes: plan.bushes.length,
    grassTufts: plan.grassTufts.length,
    flowers: plan.flowers.length,
  };

  if (
    plan.trees.length === 0 &&
    plan.bushes.length === 0 &&
    plan.grassTufts.length === 0 &&
    plan.flowers.length === 0
  ) {
    return group;
  }

  const geoRng = mulberry32(((p.seed | 0) * 1664525 + 1013904223) >>> 0);
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();

  const hasGrassOverride =
    hasMaterialColorOverrideOrDisabled(element.customMaterial) ||
    hasMaterialColorOverrideOrDisabled(ctx.materialOverrides?.grass);
  const hasFoliageOverride =
    hasMaterialColorOverrideOrDisabled(element.customMaterial) ||
    hasMaterialColorOverrideOrDisabled(ctx.materialOverrides?.foliage);
  const hasAccentOverride = hasMaterialColorOverrideOrDisabled(ctx.materialOverrides?.accent);

  const grassTints = hasGrassOverride ? PURE_NEUTRAL_TINTS : NEUTRAL_WARM_TINTS;
  const foliageTints = hasFoliageOverride ? PURE_NEUTRAL_TINTS : NEUTRAL_WARM_TINTS;

  // -------------------------------------------------------------------------
  // 1. Scattered Grass Tufts (`scatter_grass_tufts`, slot 'grass')
  // -------------------------------------------------------------------------
  if (plan.grassTufts.length > 0) {
    const grassGeo = createGrassTuftsGeometry(
      [{ x: 0, y: 0, z: 0, scale: 1.0 }],
      geoRng,
      {
        bladeHeight: 0.16,
        bladeWidth: 0.042,
        bladesPerTuft: ctx.detailLevel >= 50 ? 4 : 3,
        ...(hasGrassOverride
          ? {
              rootColor: new THREE.Color(0.56, 0.56, 0.56),
              midColor: new THREE.Color(0.88, 0.88, 0.88),
              tipColor: new THREE.Color(1.0, 1.0, 1.0),
            }
          : {}),
      },
    );
    applyLocalSelfHandPaintAO(grassGeo);

    const grassMat = resolveElementMaterial(element, ctx, 'grass', {
      isPrimary: true,
      vertexColors: true,
    });
    const instGrass = new THREE.InstancedMesh(grassGeo, grassMat, plan.grassTufts.length);

    for (let i = 0; i < plan.grassTufts.length; i++) {
      const g = plan.grassTufts[i];
      dummy.position.set(g.x, g.y, g.z);
      dummy.rotation.set(g.tiltX, g.rotationY, g.tiltZ);
      const hBoost = g.wallHugging ? 1.15 : 1.0;
      dummy.scale.set(g.scale, g.scale * hBoost, g.scale);
      dummy.updateMatrix();
      instGrass.setMatrixAt(i, dummy.matrix);

      tmpColor.set(grassTints[g.tintIndex % grassTints.length]);
      instGrass.setColorAt(i, tmpColor);
    }

    group.add(finalizeInstancedMesh(instGrass, 'scatter_grass_tufts'));
  }

  // -------------------------------------------------------------------------
  // 2. Scattered Wildflowers (`scatter_flowers`, slot 'accent')
  // -------------------------------------------------------------------------
  if (plan.flowers.length > 0) {
    const flowerGeo = createUnitWildflowerGeometry(geoRng);
    const flowerMat = ctx.materials.getMaterial('accent', {
      colorOverride: hasAccentOverride ? undefined : '#ffffff',
      customMaterial: ctx.materialOverrides?.accent,
      vertexColors: true,
    });
    const instFlowers = new THREE.InstancedMesh(flowerGeo, flowerMat, plan.flowers.length);

    for (let i = 0; i < plan.flowers.length; i++) {
      const f = plan.flowers[i];
      dummy.position.set(f.x, f.y, f.z);
      dummy.rotation.set(0, f.rotationY, 0);
      dummy.scale.set(f.scale, f.scale, f.scale);
      dummy.updateMatrix();
      instFlowers.setMatrixAt(i, dummy.matrix);

      if (hasAccentOverride) {
        tmpColor.set(PURE_NEUTRAL_TINTS[f.colorIndex % PURE_NEUTRAL_TINTS.length]);
      } else {
        tmpColor.set(WILDFLOWER_PALETTE_HEX[f.colorIndex % WILDFLOWER_PALETTE_HEX.length]);
      }
      instFlowers.setColorAt(i, tmpColor);
    }

    group.add(finalizeInstancedMesh(instFlowers, 'scatter_flowers'));
  }

  // -------------------------------------------------------------------------
  // 3. Scattered Bushes (`scatter_bushes_core` + `scatter_bushes_leaves`, slot 'grass')
  // -------------------------------------------------------------------------
  if (plan.bushes.length > 0) {
    const { coreGeo, leavesGeo } = createUnitBushGeometries(
      geoRng,
      hasGrassOverride,
      ctx.detailLevel,
    );
    const bushCoreMat = resolveElementMaterial(element, ctx, 'grass', {
      isPrimary: true,
      vertexColors: true,
    });
    const instBushCore = new THREE.InstancedMesh(coreGeo, bushCoreMat, plan.bushes.length);

    const includeBushLeaves =
      leavesGeo !== null && (ctx.includeSubDetailNodes || ctx.detailLevel >= 30);
    let instBushLeaves: THREE.InstancedMesh | null = null;
    if (includeBushLeaves && leavesGeo) {
      const bushLeafMat = resolveElementMaterial(element, ctx, 'grass', {
        isPrimary: true,
        vertexColors: true,
        alphaMap: getSharedLeafDabAlphaMap(),
        alphaTest: 0.42,
        doubleSided: true,
      });
      instBushLeaves = new THREE.InstancedMesh(leavesGeo, bushLeafMat, plan.bushes.length);
    } else if (leavesGeo) {
      leavesGeo.dispose();
    }

    for (let i = 0; i < plan.bushes.length; i++) {
      const b = plan.bushes[i];
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(0, b.rotationY, 0);
      const sx = b.scale * (0.94 + (b.tintIndex % 3) * 0.08);
      const sy = b.scale * (b.wallHugging ? 0.88 : 1.0);
      const sz = b.scale * (1.06 - (b.tintIndex % 3) * 0.06);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      instBushCore.setMatrixAt(i, dummy.matrix);

      tmpColor.set(grassTints[b.tintIndex % grassTints.length]);
      instBushCore.setColorAt(i, tmpColor);

      if (instBushLeaves) {
        instBushLeaves.setMatrixAt(i, dummy.matrix);
        instBushLeaves.setColorAt(i, tmpColor);
      }
    }

    group.add(finalizeInstancedMesh(instBushCore, 'scatter_bushes_core'));
    if (instBushLeaves) {
      finalizeInstancedMesh(instBushLeaves, 'scatter_bushes_leaves');
      instBushLeaves.userData.subMinDetail = 30;
      instBushLeaves.visible = ctx.detailLevel >= 30;
      group.add(instBushLeaves);
    }
  }

  // -------------------------------------------------------------------------
  // 4. Scattered Trees (`scatter_trees_trunks` + `scatter_trees_canopy` + `scatter_trees_leaves`)
  // -------------------------------------------------------------------------
  if (plan.trees.length > 0) {
    const { trunkGeo, canopyGeo, leavesGeo } = createUnitTreeGeometries(
      geoRng,
      hasFoliageOverride,
      ctx.detailLevel,
    );

    const trunkMat = ctx.materials.getMaterial('wood', {
      customMaterial: ctx.materialOverrides?.wood,
      vertexColors: true,
    });
    const canopyMatOptions: MaterialOptions = {
      customMaterial: element.customMaterial ?? ctx.materialOverrides?.foliage,
      elementKey: element.customMaterial
        ? (element.materialOwnerKey ?? element.id)
        : undefined,
      vertexColors: true,
    };
    const canopyMat = ctx.materials.getMaterial('foliage', canopyMatOptions);
    ctx.onPrimaryMaterial?.(canopyMat, 'foliage', canopyMatOptions);

    const instTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, plan.trees.length);
    const instCanopy = new THREE.InstancedMesh(canopyGeo, canopyMat, plan.trees.length);

    const includeTreeLeaves =
      leavesGeo !== null && (ctx.includeSubDetailNodes || ctx.detailLevel >= 30);
    let instTreeLeaves: THREE.InstancedMesh | null = null;
    if (includeTreeLeaves && leavesGeo) {
      const treeLeafMatOptions: MaterialOptions = {
        customMaterial: element.customMaterial ?? ctx.materialOverrides?.foliage,
        elementKey: element.customMaterial
          ? (element.materialOwnerKey ?? element.id)
          : undefined,
        vertexColors: true,
        alphaMap: getSharedLeafDabAlphaMap(),
        alphaTest: 0.42,
        doubleSided: true,
      };
      const treeLeafMat = ctx.materials.getMaterial('foliage', treeLeafMatOptions);
      ctx.onPrimaryMaterial?.(treeLeafMat, 'foliage', treeLeafMatOptions);
      instTreeLeaves = new THREE.InstancedMesh(leavesGeo, treeLeafMat, plan.trees.length);
    } else if (leavesGeo) {
      leavesGeo.dispose();
    }

    for (let i = 0; i < plan.trees.length; i++) {
      const t = plan.trees[i];
      const [shX, shY, shZ] = getTreeShapeScale(t.shape);

      // Trunk scales slightly gentler horizontally than canopy so cypresses stay sturdy
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(0, t.rotationY, 0);
      dummy.scale.set(
        t.scale * (0.82 + shX * 0.18),
        t.scale * shY,
        t.scale * (0.82 + shZ * 0.18),
      );
      dummy.updateMatrix();
      instTrunks.setMatrixAt(i, dummy.matrix);

      // Canopy & leaf cards take full shape silhouette scaling
      dummy.scale.set(t.scale * shX, t.scale * shY, t.scale * shZ);
      dummy.updateMatrix();
      instCanopy.setMatrixAt(i, dummy.matrix);

      tmpColor.set(foliageTints[t.tintIndex % foliageTints.length]);
      instCanopy.setColorAt(i, tmpColor);

      if (instTreeLeaves) {
        instTreeLeaves.setMatrixAt(i, dummy.matrix);
        instTreeLeaves.setColorAt(i, tmpColor);
      }
    }

    group.add(finalizeInstancedMesh(instTrunks, 'scatter_trees_trunks'));
    group.add(finalizeInstancedMesh(instCanopy, 'scatter_trees_canopy'));
    if (instTreeLeaves) {
      finalizeInstancedMesh(instTreeLeaves, 'scatter_trees_leaves');
      instTreeLeaves.userData.subMinDetail = 30;
      instTreeLeaves.visible = ctx.detailLevel >= 30;
      group.add(instTreeLeaves);
    }
  }

  return group;
}
