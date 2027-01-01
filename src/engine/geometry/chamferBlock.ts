import * as THREE from 'three';
import type { ChamferBlockParams } from '../../types/blueprint';
import {
  applyWorldBoxUVs,
  createStyledMesh,
  sanitizeGeometry,
} from './bevelUtils';
import { splitNormalsByCreaseAngle } from './polygonMesh';
import {
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

const MAX_CHAMFER_TEMPLATE_CACHE = 256;
const chamferTemplateCache = new Map<string, THREE.BufferGeometry>();

function buildAxisKnots(
  halfSpan: number,
  bevel: number,
  bevelSegs: number,
  interiorSubs: number,
): number[] {
  const knots: number[] = [];
  const inner = Math.max(0, halfSpan - bevel);
  if (bevel > 1e-5) {
    for (let i = 0; i < bevelSegs; i++) {
      knots.push(-halfSpan + (bevel * i) / bevelSegs);
    }
  }
  for (let i = 0; i <= interiorSubs; i++) {
    knots.push(-inner + (2 * inner * i) / interiorSubs);
  }
  if (bevel > 1e-5) {
    for (let i = 1; i <= bevelSegs; i++) {
      knots.push(inner + (bevel * i) / bevelSegs);
    }
  }
  // Guard against near-duplicate knots when inner == 0
  const clean: number[] = [];
  for (let i = 0; i < knots.length; i++) {
    if (clean.length === 0 || Math.abs(knots[i] - clean[clean.length - 1]) > 1e-6) {
      clean.push(knots[i]);
    }
  }
  return clean;
}

/**
 * Generates a stylized faceted/beveled architectural block (`chamfer_block`)
 * with top taper, X/Z top slopes (wedges, sills, ramps, buttress caps), crisp 45° chamfer vs smooth
 * rounded bevels, and smooth arc bending along X, Y, or Z — cleanly grounded at y = 0.
 */
export function buildChamferBlock(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as ChamferBlockParams;
  const group = new THREE.Group();
  group.name = element.name || 'chamfer_block';

  const w = Math.max(0.02, p.width ?? 1.0);
  const h = Math.max(0.02, p.height ?? 0.6);
  const d = Math.max(0.02, p.depth ?? 0.8);
  const taperTopX = Math.max(0.05, Math.min(2.5, p.taperTopX ?? 1.0));
  const taperTopZ = Math.max(0.05, Math.min(2.5, p.taperTopZ ?? 1.0));
  const slopeTopX = Math.max(-1, Math.min(1, p.slopeTopX ?? 0));
  const slopeTopZ = Math.max(-1, Math.min(1, p.slopeTopZ ?? 0));
  const bevelStyle = p.bevelStyle ?? 'chamfer';
  const bevelSegs = Math.max(
    1,
    Math.min(5, Math.round(p.bevelSegments ?? (bevelStyle === 'smooth' ? 3 : 1))),
  );
  const rawBevel = Math.max(0, Math.min(0.35, p.bevelSize ?? 0.06));
  const bevel = Math.min(rawBevel, w * 0.42, h * 0.42, d * 0.42);
  const bendAngle = Math.max(-Math.PI, Math.min(Math.PI, p.bendAngle ?? 0));
  const bendAxis = p.bendAxis ?? 'x';

  const detailScale = ctx.detailLevel < 35 ? 0.5 : 1.0;
  const subs = Math.max(
    2,
    Math.min(16, Math.round((p.subdivisions ?? 6) * detailScale)),
  );

  const cacheKey = `${w.toFixed(4)}|${h.toFixed(4)}|${d.toFixed(4)}|${taperTopX.toFixed(4)}|${taperTopZ.toFixed(4)}|${slopeTopX.toFixed(4)}|${slopeTopZ.toFixed(4)}|${bevelStyle}|${bevelSegs}|${bevel.toFixed(4)}|${bendAngle.toFixed(4)}|${bendAxis}|${subs}`;
  const cachedTemplate = chamferTemplateCache.get(cacheKey);
  if (cachedTemplate) {
    chamferTemplateCache.delete(cacheKey);
    chamferTemplateCache.set(cacheKey, cachedTemplate);
    const mat = resolveElementMaterial(element, ctx, 'stone', {
      isPrimary: true,
    });
    group.add(createStyledMesh(cachedTemplate.clone(), mat, 'chamfer_block_mesh'));
    return group;
  }

  const hx = w * 0.5;
  const hy = h * 0.5;
  const hz = d * 0.5;
  const innerX = Math.max(0, hx - bevel);
  const innerY = Math.max(0, hy - bevel);
  const innerZ = Math.max(0, hz - bevel);

  const xKnots = buildAxisKnots(hx, bevel, bevelSegs, subs);
  const yKnots = buildAxisKnots(hy, bevel, bevelSegs, subs);
  const zKnots = buildAxisKnots(hz, bevel, bevelSegs, subs);

  const positions: number[] = [];
  const indices: number[] = [];

  // Project outer box point onto chamfered (L1) or smoothly rounded (L2) bevel surface,
  // then ground to y in [0, h] and apply top taper, top slope, and arc bend.
  const pushVertex = (rawX: number, rawY: number, rawZ: number): number => {
    let bx = rawX;
    let by = rawY;
    let bz = rawZ;

    if (bevel > 1e-5) {
      const cx = Math.max(-innerX, Math.min(innerX, rawX));
      const cy = Math.max(-innerY, Math.min(innerY, rawY));
      const cz = Math.max(-innerZ, Math.min(innerZ, rawZ));
      const dx = rawX - cx;
      const dy = rawY - cy;
      const dz = rawZ - cz;

      if (bevelStyle === 'chamfer') {
        const l1 = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
        if (l1 > 1e-8) {
          const s = bevel / l1;
          bx = cx + dx * s;
          by = cy + dy * s;
          bz = cz + dz * s;
        }
      } else {
        const l2 = Math.hypot(dx, dy, dz);
        if (l2 > 1e-8) {
          const s = bevel / l2;
          bx = cx + dx * s;
          by = cy + dy * s;
          bz = cz + dz * s;
        }
      }
    }

    // Shift to y in [0, h]
    const y01 = Math.max(0, Math.min(1, (by + hy) / h));
    const u = Math.max(-1, Math.min(1, bx / hx));
    const v = Math.max(-1, Math.min(1, bz / hz));

    // Top taper
    let x = bx * (1 + (taperTopX - 1) * y01);
    let z = bz * (1 + (taperTopZ - 1) * y01);

    // Top slope (max height stays at h, bottom remains flat at 0)
    const topFactor = Math.max(
      0.03,
      1 - 0.5 * (Math.abs(slopeTopX) - slopeTopX * u + Math.abs(slopeTopZ) - slopeTopZ * v),
    );
    let y = y01 * h * topFactor;

    // Optional arc bend (clamp |R| strictly above concave-side thickness to prevent folding/inversion)
    if (Math.abs(bendAngle) > 1e-4) {
      if (bendAxis === 'x') {
        const theta = (x / w) * bendAngle;
        const minR = bendAngle > 0 ? h + 0.05 : 0.05;
        const R = Math.sign(bendAngle) * Math.max(w / Math.abs(bendAngle), minR);
        const r = R - y;
        x = Math.sin(theta) * r;
        y = R - Math.cos(theta) * r;
      } else if (bendAxis === 'y') {
        const theta = (y / h) * bendAngle;
        const maxHalfX = hx * Math.max(1, taperTopX);
        const R = Math.sign(bendAngle) * Math.max(h / Math.abs(bendAngle), maxHalfX + 0.05);
        const r = R - x;
        x = R - Math.cos(theta) * r;
        y = Math.sin(theta) * r;
      } else {
        const theta = (z / d) * bendAngle;
        const minR = bendAngle > 0 ? h + 0.05 : 0.05;
        const R = Math.sign(bendAngle) * Math.max(d / Math.abs(bendAngle), minR);
        const r = R - y;
        z = Math.sin(theta) * r;
        y = R - Math.cos(theta) * r;
      }
    }

    const idx = positions.length / 3;
    positions.push(x, y, z);
    return idx;
  };

  const addFaceGrid = (
    uKnots: readonly number[],
    vKnots: readonly number[],
    mapPoint: (u: number, v: number) => [number, number, number],
    flipWinding: boolean,
  ) => {
    const cols = uKnots.length;
    const rows = vKnots.length;
    const base = positions.length / 3;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const [x, y, z] = mapPoint(uKnots[c], vKnots[r]);
        pushVertex(x, y, z);
      }
    }

    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = base + r * cols + c;
        const b = a + 1;
        const dIdx = base + (r + 1) * cols + c;
        const eIdx = dIdx + 1;
        if (flipWinding) {
          indices.push(a, dIdx, b, b, dIdx, eIdx);
        } else {
          indices.push(a, b, dIdx, b, eIdx, dIdx);
        }
      }
    }
  };

  // 6 box faces with strictly outward CCW winding
  // +Z front (u=x, v=y): (x+1,y)-(x,y) x (x,y+1)-(x,y) = +X x +Y = +Z (flip=false)
  addFaceGrid(xKnots, yKnots, (u, v) => [u, v, hz], false);
  // -Z back (u=x, v=y): outward is -Z (flip=true)
  addFaceGrid(xKnots, yKnots, (u, v) => [u, v, -hz], true);
  // +X right (u=z, v=y): +Z x +Y = -X -> need +X so flip=true
  addFaceGrid(zKnots, yKnots, (u, v) => [hx, v, u], true);
  // -X left (u=z, v=y): +Z x +Y = -X -> outward is -X (flip=false)
  addFaceGrid(zKnots, yKnots, (u, v) => [-hx, v, u], false);
  // +Y top (u=x, v=z): +X x +Z = -Y -> need +Y so flip=true
  addFaceGrid(xKnots, zKnots, (u, v) => [u, hy, v], true);
  // -Y bottom (u=x, v=z): +X x +Z = -Y -> outward is -Y (flip=false)
  addFaceGrid(xKnots, zKnots, (u, v) => [u, -hy, v], false);

  // Ground cleanly at y = 0 (especially after arc bends)
  let minY = Infinity;
  for (let i = 1; i < positions.length; i += 3) {
    if (positions[i] < minY) minY = positions[i];
  }
  if (Number.isFinite(minY) && Math.abs(minY) > 1e-6) {
    for (let i = 1; i < positions.length; i += 3) {
      positions[i] -= minY;
    }
  }

  const rawGeo = new THREE.BufferGeometry();
  rawGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  rawGeo.setIndex(indices);

  // Crisp 35° crease angle for faceted chamfer edges; smooth normals for rounded bevels
  const finalGeo =
    bevelStyle === 'chamfer'
      ? splitNormalsByCreaseAngle(rawGeo, 35)
      : splitNormalsByCreaseAngle(rawGeo, 65);
  rawGeo.dispose();

  applyWorldBoxUVs(finalGeo, 1.0);
  sanitizeGeometry(finalGeo);

  if (chamferTemplateCache.size >= MAX_CHAMFER_TEMPLATE_CACHE) {
    const oldestKey = chamferTemplateCache.keys().next().value;
    if (oldestKey !== undefined) {
      const evicted = chamferTemplateCache.get(oldestKey);
      chamferTemplateCache.delete(oldestKey);
      evicted?.dispose();
    }
  }
  chamferTemplateCache.set(cacheKey, finalGeo);

  const mat = resolveElementMaterial(element, ctx, 'stone', {
    isPrimary: true,
  });
  group.add(createStyledMesh(finalGeo.clone(), mat, 'chamfer_block_mesh'));
  return group;
}
