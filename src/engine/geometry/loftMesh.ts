import * as THREE from 'three';
import type { LoftMeshParams, LoftSection, Vec2 } from '../../types/blueprint';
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

function transformSectionLoop(section: LoftSection): Vec2[] {
  const scale = section.scale ?? 1;
  const rot = section.rotationY ?? 0;
  const ox = section.offsetX ?? 0;
  const oz = section.offsetZ ?? 0;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);

  const pts: Vec2[] = section.points.map(([px, pz]) => {
    const sx = px * scale;
    const sz = pz * scale;
    // Matches Three.js +Y rotation: x' = x*cos + z*sin, z' = -x*sin + z*cos
    return [sx * cos + sz * sin + ox, -sx * sin + sz * cos + oz];
  });

  // Ensure negative signed area in (x, z) so loops wind CCW when viewed from +Y
  let area2 = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    area2 += x0 * z1 - x1 * z0;
  }
  if (area2 > 0) {
    pts.reverse();
  }
  return pts;
}

function resampleClosedLoop(pts: readonly Vec2[], targetCount: number): Vec2[] {
  if (pts.length === targetCount) {
    return pts.map(([x, z]) => [x, z]);
  }
  const n = pts.length;
  const cumLen: number[] = [0];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % n];
    total += Math.hypot(x1 - x0, z1 - z0);
    cumLen.push(total);
  }
  if (total < 1e-8) {
    return Array.from({ length: targetCount }, () => [pts[0][0], pts[0][1]] as Vec2);
  }

  const out: Vec2[] = [];
  let seg = 0;
  for (let i = 0; i < targetCount; i++) {
    const dist = (i / targetCount) * total;
    while (seg < n - 1 && cumLen[seg + 1] < dist) {
      seg++;
    }
    const segStart = cumLen[seg];
    const segLen = Math.max(1e-8, cumLen[seg + 1] - segStart);
    const f = Math.max(0, Math.min(1, (dist - segStart) / segLen));
    const [x0, z0] = pts[seg];
    const [x1, z1] = pts[(seg + 1) % n];
    out.push([x0 + (x1 - x0) * f, z0 + (z1 - z0) * f]);
  }
  return out;
}

/**
 * Cyclically rotates `curr` to minimize squared point-to-point distance against `prev`
 * so multi-section lofts never suffer unintended twist when point counts differ.
 */
function alignLoopToPrevious(prev: readonly Vec2[], curr: readonly Vec2[]): Vec2[] {
  const n = curr.length;
  let bestShift = 0;
  let bestCost = Infinity;
  for (let shift = 0; shift < n; shift++) {
    let cost = 0;
    for (let i = 0; i < n; i++) {
      const [px, pz] = prev[i];
      const [cx, cz] = curr[(i + shift) % n];
      const dx = px - cx;
      const dz = pz - cz;
      cost += dx * dx + dz * dz;
    }
    if (cost < bestCost) {
      bestCost = cost;
      bestShift = shift;
    }
  }
  if (bestShift === 0) return curr.map(([x, z]) => [x, z]);
  const aligned: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const pt = curr[(i + bestShift) % n];
    aligned.push([pt[0], pt[1]]);
  }
  return aligned;
}

/**
 * Builds a multi-section lofted 3D polygon mesh (`loft_mesh`) by resampling closed 2D
 * cross-section loops to uniform point counts, aligning consecutive loops to avoid twist,
 * bridging smoothly between arbitrary polygon profiles, and capping bottom/top cleanly.
 */
export function buildLoftMesh(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as LoftMeshParams;
  const group = new THREE.Group();
  group.name = element.name || 'loft_mesh';

  if (!p.sections || p.sections.length < 2) {
    return group;
  }

  const transformedLoops = p.sections.map((s) => transformSectionLoop(s));
  const counts = transformedLoops.map((l) => l.length);
  const allEqual = counts.every((c) => c === counts[0]);
  const maxPts = Math.max(...counts);
  const targetCount = allEqual ? counts[0] : Math.max(12, maxPts);

  const rings: Vec2[][] = [];
  for (let r = 0; r < transformedLoops.length; r++) {
    const resampled = resampleClosedLoop(transformedLoops[r], targetCount);
    if (r === 0) {
      rings.push(resampled);
    } else {
      rings.push(alignLoopToPrevious(rings[r - 1], resampled));
    }
  }

  const numRings = rings.length;
  const ascending = p.sections[numRings - 1].y >= p.sections[0].y;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < numRings; r++) {
    const y = p.sections[r].y;
    const ring = rings[r];
    for (let j = 0; j < targetCount; j++) {
      positions.push(ring[j][0], y, ring[j][1]);
    }
  }

  // Bridge consecutive section rings
  for (let r = 0; r < numRings - 1; r++) {
    const base0 = r * targetCount;
    const base1 = (r + 1) * targetCount;
    for (let j = 0; j < targetCount; j++) {
      const jNext = (j + 1) % targetCount;
      const a = base0 + j;
      const b = base0 + jNext;
      const c = base1 + jNext;
      const d = base1 + j;
      if (ascending) {
        indices.push(a, b, c, a, c, d);
      } else {
        indices.push(a, c, b, a, d, c);
      }
    }
  }

  // Optional bottom cap (section 0) & top cap (last section)
  const addCap = (ringIdx: number, faceUp: boolean) => {
    const y = p.sections[ringIdx].y;
    const ring = rings[ringIdx];
    const contour2D = ring.map(([x, z]) => new THREE.Vector2(x, -z));
    // Note: in (x, -z), CCW matches negative XZ signed area, so triangulateShape returns +Y CCW tris!
    const tris = THREE.ShapeUtils.triangulateShape(contour2D, []);
    if (tris.length === 0) return;

    const capBase = positions.length / 3;
    for (let j = 0; j < ring.length; j++) {
      positions.push(ring[j][0], y, ring[j][1]);
    }
    for (let t = 0; t < tris.length; t++) {
      const [a, b, c] = tris[t];
      if (faceUp) {
        indices.push(capBase + a, capBase + b, capBase + c);
      } else {
        indices.push(capBase + a, capBase + c, capBase + b);
      }
    }
  };

  if (p.capBottom !== false) {
    addCap(0, !ascending);
  }
  if (p.capTop !== false) {
    addCap(numRings - 1, ascending);
  }

  const rawGeo = new THREE.BufferGeometry();
  rawGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  rawGeo.setIndex(indices);

  const finalGeo = p.flatShaded
    ? splitNormalsByCreaseAngle(rawGeo, 0)
    : splitNormalsByCreaseAngle(rawGeo, 42);
  rawGeo.dispose();

  applyWorldBoxUVs(finalGeo, 1.0);
  sanitizeGeometry(finalGeo);

  const mat = resolveElementMaterial(element, ctx, 'wall', {
    isPrimary: true,
  });
  group.add(createStyledMesh(finalGeo, mat, 'loft_mesh'));
  return group;
}
