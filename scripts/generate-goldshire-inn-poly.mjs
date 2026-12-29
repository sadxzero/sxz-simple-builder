#!/usr/bin/env node
/**
 * Deterministic v0.69 Polygon-First Compiler for "Goldshire Inn (Polygon Silhouette v2)"
 * Slug: `goldshire-inn-poly`
 *
 * Showcases the upgraded Polygon-First Silhouette pipeline:
 *  - Curved WoW swaybacked + convex-arched + flared-ear roof shells built with
 *    watertight `polygon_mesh` + explicit seamless shingle `uvs` (`uvMode: 'explicit'`)
 *  - Curved gable infill walls computed from the EXACT same roof surface functions
 *  - Curved oak gable bargeboards (`profile_sweep`) hugging the roof underside cleanly
 *  - 100% mathematically terminated half-timbering studs & braces — ZERO floating/short beams!
 *  - All v0.69 features: Kernelbay chamfer_block/profile_sweep/arch_detail, organic_timber,
 *    3-layer independent materials + Auto-PBR textures, Terminator lighting + Selective Bloom,
 *    light_glow, GPU particle_vfx (chimney_smoke + fireflies), elliptical foliage_scatter + hero oaks.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import * as THREE from 'three';

const SLUG = 'goldshire-inn-poly';
const TEX_BASE = `/api/buildings/${SLUG}/textures`;

const UP = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function beamRotationFromEndpoints(a, b) {
  const va = new THREE.Vector3(a[0], a[1], a[2]);
  const vb = new THREE.Vector3(b[0], b[1], b[2]);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  const mid = va.clone().add(vb).multiplyScalar(0.5);
  // organic_timber (variant: 'beam') is authored along +X
  const q = new THREE.Quaternion().setFromUnitVectors(X_AXIS, dir.normalize());
  const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  return {
    position: [round4(mid.x), round4(mid.y), round4(mid.z)],
    rotation: [round4(e.x), round4(e.y), round4(e.z)],
    length: round4(len),
  };
}

/**
 * Ensures a quad [a, b, c, d] winds CCW relative to expectedNormal.
 */
function makeOutwardQuad(verts, a, b, c, d, expectedNormal) {
  const pa = new THREE.Vector3(...verts[a]);
  const pb = new THREE.Vector3(...verts[b]);
  const pc = new THREE.Vector3(...verts[c]);
  const n = pb.clone().sub(pa).cross(pc.clone().sub(pa));
  return n.dot(expectedNormal) >= 0 ? [a, b, c, d] : [a, d, c, b];
}

// ============================================================================
// SHARED ROOF SURFACE EQUATIONS — Single Source of Truth for:
//   1. Curved polygon roof shells (top + underside + fascia)
//   2. Curved gable infill polygon walls
//   3. Curved oak gable bargeboards (profile_sweep)
//   4. Every vertical stud, collar beam, brace & ridge beam end!
// ============================================================================

const WALL_Z_MID = -0.15;
const WALL_Z_FRONT = 1.43; // WALL_Z_MID + 1.58
const WALL_Z_REAR = -1.73; // WALL_Z_MID - 1.58
const WALL_X_HALF = 2.48;
const CROSS_X_CENTER = 1.15;

/**
 * Bowed WoW convex-arch gable height profile for normalized transverse coord s in [-1, 1]:
 *  - s = 0 -> 1.0 (ridge peak)
 *  - |s| = 1 -> 0.0 (eave tip)
 *  - Convex bell arch (|s|^1.46) bows smoothly outward above upper arched windows,
 *    with a subtle upturned eave curl near |s| -> 1.
 */
function wowArchProfile(s) {
  const a = Math.min(1, Math.abs(s));
  // Smooth convex bow + tiny concave eave kick at the very tip
  const convex = 1 - Math.pow(a, 1.46);
  const eaveCurl = 0.045 * Math.pow(a, 4) * (1 - a) * 4.0;
  return Math.max(0, convex + eaveCurl);
}

/**
 * Main E-W roof surface in WORLD coordinates:
 *  u in [-1, 1] along X (west -> east)
 *  s in [-1, 1] across Z (-1 = rear eave, 0 = ridge, +1 = front eave)
 */
const MAIN_ROOF_CFG = {
  eaveY: 2.26,
  ridgeBaseH: 1.24,      // center ridge Y = 2.26 + 1.24 = 3.50
  ridgeEndKick: 0.28,    // ends sweep up to Y = 3.78!
  eaveEndKick: 0.06,     // subtle eave lift toward gable ends
  halfLenAtEave: 2.74,   // X span at eave = ±2.74
  halfLenAtRidge: 3.00,  // Flared trapezoid "ears" at ridge = ±3.00!
  halfSpanZ: 1.92,       // Z eave overhang past walls (±1.58 -> ±1.92)
  thickness: 0.16,
};

function evalMainRoofPoint(u, s, isBottom = false) {
  const arch = wowArchProfile(s);
  // Trapezoid outward ear flare grows smoothly with arch height
  const halfLenX =
    MAIN_ROOF_CFG.halfLenAtEave +
    (MAIN_ROOF_CFG.halfLenAtRidge - MAIN_ROOF_CFG.halfLenAtEave) * Math.pow(arch, 0.85);
  const x = u * halfLenX;
  const z = WALL_Z_MID + s * MAIN_ROOF_CFG.halfSpanZ;

  // Swayback sag in middle + dramatic upward kick at West & East ends
  const endFactor = Math.pow(Math.abs(u), 1.85);
  const sagDip = -0.10 * (1 - u * u);
  const ridgeY = MAIN_ROOF_CFG.eaveY + MAIN_ROOF_CFG.ridgeBaseH + MAIN_ROOF_CFG.ridgeEndKick * endFactor + sagDip;
  const eaveY = MAIN_ROOF_CFG.eaveY + MAIN_ROOF_CFG.eaveEndKick * endFactor;

  let y = eaveY + (ridgeY - eaveY) * arch;
  if (isBottom) y -= MAIN_ROOF_CFG.thickness;
  return [round4(x), round4(y), round4(z)];
}

/** Exact main-roof underside Y at the Left/Right gable wall planes (x = ±WALL_X_HALF) for any world Z! */
function mainRoofWallUndersideY(worldZ, sideSign = 1) {
  const s = (worldZ - WALL_Z_MID) / MAIN_ROOF_CFG.halfSpanZ;
  if (Math.abs(s) >= 1) return MAIN_ROOF_CFG.eaveY - MAIN_ROOF_CFG.thickness;
  const arch = wowArchProfile(s);
  const halfLenX =
    MAIN_ROOF_CFG.halfLenAtEave +
    (MAIN_ROOF_CFG.halfLenAtRidge - MAIN_ROOF_CFG.halfLenAtEave) * Math.pow(arch, 0.85);
  const u = Math.max(-1, Math.min(1, (sideSign * WALL_X_HALF) / halfLenX));
  return evalMainRoofPoint(u, s, true)[1];
}

/**
 * Intersecting N-S Cross-Gable roof surface in WORLD coordinates:
 *  u in [-1, 1] along Z (rear -> front)
 *  s in [-1, 1] across X (-1 = left eave, 0 = ridge at CROSS_X_CENTER, +1 = right eave)
 */
const CROSS_ROOF_CFG = {
  eaveY: 2.26,
  ridgeBaseH: 1.42,      // center ridge Y = 3.68
  ridgeEndKick: 0.26,    // front/rear peaks sweep UP to Y = 3.94!
  eaveEndKick: 0.05,
  halfLenAtEave: 1.84,   // Z span at eave (±1.84 around WALL_Z_MID -> Z in [-1.99, +1.69])
  halfLenAtRidge: 2.16,  // Wide WoW flared trapezoid "ears" on Left/Right views!
  halfSpanX: 1.56,       // X eave span around CROSS_X_CENTER (1.15 ± 1.56 -> [-0.41, +2.71])
  thickness: 0.16,
};

function evalCrossRoofPoint(u, s, isBottom = false) {
  const arch = wowArchProfile(s);
  const halfLenZ =
    CROSS_ROOF_CFG.halfLenAtEave +
    (CROSS_ROOF_CFG.halfLenAtRidge - CROSS_ROOF_CFG.halfLenAtEave) * Math.pow(arch, 0.85);
  const z = WALL_Z_MID + u * halfLenZ;
  const x = CROSS_X_CENTER + s * CROSS_ROOF_CFG.halfSpanX;

  const endFactor = Math.pow(Math.abs(u), 1.85);
  const sagDip = -0.07 * (1 - u * u);
  const ridgeY = CROSS_ROOF_CFG.eaveY + CROSS_ROOF_CFG.ridgeBaseH + CROSS_ROOF_CFG.ridgeEndKick * endFactor + sagDip;
  const eaveY = CROSS_ROOF_CFG.eaveY + CROSS_ROOF_CFG.eaveEndKick * endFactor;

  let y = eaveY + (ridgeY - eaveY) * arch;
  if (isBottom) y -= CROSS_ROOF_CFG.thickness;
  return [round4(x), round4(y), round4(z)];
}

/** Exact cross-gable roof underside Y at Front (sideSign=+1) or Rear (sideSign=-1) wall plane for any world X! */
function crossRoofWallUndersideY(worldX, sideSign = 1) {
  const s = (worldX - CROSS_X_CENTER) / CROSS_ROOF_CFG.halfSpanX;
  if (Math.abs(s) >= 1) return CROSS_ROOF_CFG.eaveY - CROSS_ROOF_CFG.thickness;
  const arch = wowArchProfile(s);
  const halfLenZ =
    CROSS_ROOF_CFG.halfLenAtEave +
    (CROSS_ROOF_CFG.halfLenAtRidge - CROSS_ROOF_CFG.halfLenAtEave) * Math.pow(arch, 0.85);
  const wallDz = sideSign > 0 ? WALL_Z_FRONT - WALL_Z_MID : WALL_Z_REAR - WALL_Z_MID;
  const u = Math.max(-1, Math.min(1, wallDz / halfLenZ));
  return evalCrossRoofPoint(u, s, true)[1];
}

/**
 * Porch curved bowed roof surface in WORLD coordinates (centered at x=-1.05, z=1.88, ridge along Z).
 */
const PORCH_ROOF_CFG = {
  cx: -1.05,
  cz: 1.88,
  eaveY: 1.24,
  ridgeBaseH: 0.62,
  ridgeEndKick: 0.08,
  halfLenAtEave: 0.60,
  halfLenAtRidge: 0.72,
  halfSpanX: 0.90,
  thickness: 0.11,
};

function evalPorchRoofPoint(u, s, isBottom = false) {
  const arch = wowArchProfile(s);
  const halfLenZ =
    PORCH_ROOF_CFG.halfLenAtEave +
    (PORCH_ROOF_CFG.halfLenAtRidge - PORCH_ROOF_CFG.halfLenAtEave) * Math.pow(arch, 0.85);
  const z = PORCH_ROOF_CFG.cz + u * halfLenZ;
  const x = PORCH_ROOF_CFG.cx + s * PORCH_ROOF_CFG.halfSpanX;
  const endFactor = Math.pow(Math.abs(u), 1.8);
  const ridgeY = PORCH_ROOF_CFG.eaveY + PORCH_ROOF_CFG.ridgeBaseH + PORCH_ROOF_CFG.ridgeEndKick * endFactor;
  let y = PORCH_ROOF_CFG.eaveY + (ridgeY - PORCH_ROOF_CFG.eaveY) * arch;
  if (isBottom) y -= PORCH_ROOF_CFG.thickness;
  return [round4(x), round4(y), round4(z)];
}

function evalCrossRoofTopYAtWorldXZ(x, z) {
  const s = (x - CROSS_X_CENTER) / CROSS_ROOF_CFG.halfSpanX;
  if (Math.abs(s) >= 0.995) return -Infinity;
  const arch = wowArchProfile(s);
  const halfLenZ =
    CROSS_ROOF_CFG.halfLenAtEave +
    (CROSS_ROOF_CFG.halfLenAtRidge - CROSS_ROOF_CFG.halfLenAtEave) * Math.pow(arch, 0.85);
  const u = (z - WALL_Z_MID) / halfLenZ;
  if (Math.abs(u) >= 1.0) return -Infinity;
  return evalCrossRoofPoint(u, s, false)[1];
}

/**
 * Builds a watertight closed curved roof shell (`polygon_mesh` with explicit seamless UVs!)
 * from a parametric evaluator `evalFn(u, s, isBottom) -> [x, y, z]`.
 * Optional `skipCell(i, j, p00, p10, p11, p01)` trims intersecting roof valleys cleanly so
 * the main roof eave never cuts across an intersecting cross-gable facade!
 */
function buildCurvedRoofShellParams(evalFn, opts) {
  const Nu = opts.Nu ?? 14;
  const Ns = opts.Ns ?? 14; // even so j = Ns/2 is exact ridge!
  const uvScaleU = opts.uvScaleU ?? 0.55; // world units -> U repeats along ridge
  const uvScaleV = opts.uvScaleV ?? 0.65; // world units -> V repeats eave -> ridge
  const skipCell = opts.skipCell ?? null;

  const verts = [];
  const uvs = [];
  const faces = [];

  const gridTop = [];
  const gridBot = [];

  // Precompute sample points & arc-length UVs along ridge and slope
  const rawTop = [];
  for (let i = 0; i <= Nu; i++) {
    const u = (i / Nu) * 2 - 1;
    const row = [];
    for (let j = 0; j <= Ns; j++) {
      const s = (j / Ns) * 2 - 1;
      row.push(evalFn(u, s, false));
    }
    rawTop.push(row);
  }

  // Arc-length V from each eave toward the ridge so shingles run parallel to eaves on both slopes!
  const midI = Math.floor(Nu / 2);
  const arcV = new Array(Ns + 1).fill(0);
  const halfJ = Ns / 2;
  for (let j = 1; j <= halfJ; j++) {
    const p0 = new THREE.Vector3(...rawTop[midI][j - 1]);
    const p1 = new THREE.Vector3(...rawTop[midI][j]);
    arcV[j] = arcV[j - 1] + p1.distanceTo(p0);
  }
  arcV[Ns] = 0;
  for (let j = Ns - 1; j > halfJ; j--) {
    const p0 = new THREE.Vector3(...rawTop[midI][j + 1]);
    const p1 = new THREE.Vector3(...rawTop[midI][j]);
    arcV[j] = arcV[j + 1] + p1.distanceTo(p0);
  }

  // Arc-length U along ridge
  const arcU = new Array(Nu + 1).fill(0);
  for (let i = 1; i <= Nu; i++) {
    const p0 = new THREE.Vector3(...rawTop[i - 1][halfJ]);
    const p1 = new THREE.Vector3(...rawTop[i][halfJ]);
    arcU[i] = arcU[i - 1] + p1.distanceTo(p0);
  }

  // Emit top surface grid vertices
  for (let i = 0; i <= Nu; i++) {
    const rowTop = [];
    for (let j = 0; j <= Ns; j++) {
      rowTop.push(verts.length);
      verts.push(rawTop[i][j]);
      uvs.push([round4(arcU[i] * uvScaleU), round4(arcV[j] * uvScaleV)]);
    }
    gridTop.push(rowTop);
  }

  // Emit bottom soffit grid vertices
  for (let i = 0; i <= Nu; i++) {
    const u = (i / Nu) * 2 - 1;
    const rowBot = [];
    for (let j = 0; j <= Ns; j++) {
      const s = (j / Ns) * 2 - 1;
      rowBot.push(verts.length);
      verts.push(evalFn(u, s, true));
      uvs.push([round4(arcU[i] * uvScaleU), round4(arcV[j] * uvScaleV)]);
    }
    gridBot.push(rowBot);
  }

  const upVec = new THREE.Vector3(0, 1, 0);
  const downVec = new THREE.Vector3(0, -1, 0);

  // Track which cells are kept so fascia strips only emit along active boundary cells
  const cellKept = Array.from({ length: Nu }, () => new Array(Ns).fill(true));
  if (skipCell) {
    for (let i = 0; i < Nu; i++) {
      for (let j = 0; j < Ns; j++) {
        if (
          skipCell(
            i,
            j,
            rawTop[i][j],
            rawTop[i + 1][j],
            rawTop[i + 1][j + 1],
            rawTop[i][j + 1],
          )
        ) {
          cellKept[i][j] = false;
        }
      }
    }
  }

  // Top & bottom quads (guaranteed outward winding!)
  for (let i = 0; i < Nu; i++) {
    for (let j = 0; j < Ns; j++) {
      if (!cellKept[i][j]) continue;
      faces.push(
        makeOutwardQuad(
          verts,
          gridTop[i][j],
          gridTop[i + 1][j],
          gridTop[i + 1][j + 1],
          gridTop[i][j + 1],
          upVec,
        ),
      );
      faces.push(
        makeOutwardQuad(
          verts,
          gridBot[i][j],
          gridBot[i][j + 1],
          gridBot[i + 1][j + 1],
          gridBot[i + 1][j],
          downVec,
        ),
      );
    }
  }

  // Side eave fascia strips (j = 0 and j = Ns)
  const center = new THREE.Vector3(...rawTop[midI][halfJ]);
  for (const jEdge of [0, Ns]) {
    const jCell = jEdge === 0 ? 0 : Ns - 1;
    for (let i = 0; i < Nu; i++) {
      if (!cellKept[i][jCell]) continue;
      const pMid = new THREE.Vector3(...rawTop[i][jEdge]);
      const outDir = pMid.clone().sub(center);
      outDir.y = 0;
      if (outDir.lengthSq() < 1e-6) outDir.set(0, 0, 1);
      faces.push(
        makeOutwardQuad(
          verts,
          gridTop[i][jEdge],
          gridTop[i + 1][jEdge],
          gridBot[i + 1][jEdge],
          gridBot[i][jEdge],
          outDir,
        ),
      );
    }
  }

  // Gable rake fascia strips (i = 0 and i = Nu)
  for (const iEdge of [0, Nu]) {
    const iCell = iEdge === 0 ? 0 : Nu - 1;
    for (let j = 0; j < Ns; j++) {
      if (!cellKept[iCell][j]) continue;
      const pMid = new THREE.Vector3(...rawTop[iEdge][j]);
      const outDir = pMid.clone().sub(center);
      outDir.y = 0;
      if (outDir.lengthSq() < 1e-6) outDir.set(1, 0, 0);
      faces.push(
        makeOutwardQuad(
          verts,
          gridTop[iEdge][j],
          gridTop[iEdge][j + 1],
          gridBot[iEdge][j + 1],
          gridBot[iEdge][j],
          outDir,
        ),
      );
    }
  }

  return {
    vertices: verts,
    faces,
    uvs,
    uvMode: 'explicit',
    creaseAngle: opts.creaseAngle ?? 52,
    edgeBevel: 0,
  };
}

/**
 * Builds a watertight curved gable infill wall (`polygon_mesh`, materialSlot: 'wall')
 * whose upper contour follows the EXACT curved roof underside!
 */
function buildCurvedGableWallParams(profilePts2D, thickness, axis = 'z') {
  // profilePts2D: ordered from left eave -> arch peak -> right eave as [coordAlongWall, y]
  // Closed bottom edge connects last -> first at baseY = min(y0, yLast)
  const n = profilePts2D.length;
  const t = thickness * 0.5;
  const verts = [];

  if (axis === 'z') {
    // Front face (+t) and Back face (-t), coordAlongWall = local X, y = local Y
    for (let i = 0; i < n; i++) verts.push([round4(profilePts2D[i][0]), round4(profilePts2D[i][1]), t]);
    for (let i = 0; i < n; i++) verts.push([round4(profilePts2D[i][0]), round4(profilePts2D[i][1]), -t]);
  } else {
    // +X face (+t) and -X face (-t), coordAlongWall = local Z, y = local Y
    for (let i = 0; i < n; i++) verts.push([t, round4(profilePts2D[i][1]), round4(profilePts2D[i][0])]);
    for (let i = 0; i < n; i++) verts.push([-t, round4(profilePts2D[i][1]), round4(profilePts2D[i][0])]);
  }

  const frontLoop = Array.from({ length: n }, (_, i) => i);
  const backLoop = Array.from({ length: n }, (_, i) => n + (n - 1 - i));
  // Ensure front face normal points +Z (for axis='z') or +X (for axis='x')
  const expFront = axis === 'z' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
  const p0 = new THREE.Vector3(...verts[frontLoop[0]]);
  const p1 = new THREE.Vector3(...verts[frontLoop[1]]);
  const pMid = new THREE.Vector3(...verts[frontLoop[Math.floor(n / 2)]]);
  const triN = p1.clone().sub(p0).cross(pMid.clone().sub(p0));
  if (triN.dot(expFront) < 0) {
    frontLoop.reverse();
    backLoop.reverse();
  }

  const faces = [frontLoop, backLoop];
  // Perimeter quads connecting frontLoop to matching back vertices
  for (let i = 0; i < n; i++) {
    const a = frontLoop[i];
    const b = frontLoop[(i + 1) % n];
    const aBack = a + n;
    const bBack = b + n;
    faces.push([a, bBack, aBack]);
    faces.push([a, b, bBack]);
  }

  return {
    vertices: verts,
    faces,
    creaseAngle: 40,
    edgeBevel: 0,
    uvMode: 'box',
  };
}

/** Builds a curved oak gable bargeboard arch (`profile_sweep`) hugging the EXACT roof underside curve! */
function buildMatchedBargeboard(id, label, worldPoints, width = 0.16, height = 0.18) {
  return {
    id,
    name: label,
    type: 'profile_sweep',
    category: 'trim',
    groupId: 'roof',
    materialSlot: 'wood',
    minDetail: 15,
    position: [0, 0, 0],
    params: {
      points: worldPoints,
      profilePreset: 'arch_rib',
      profileWidth: width,
      profileHeight: height,
      scaleStart: 1.04,
      scaleMid: 1.12,
      scaleEnd: 1.04,
      tubularSegments: 28,
    },
  };
}

/** Builds an arched window assembly (glowing glass + curved oak arch rib + timber mullions + sill). */
function buildArchedWindowElements(prefix, cx, cy, cz, yawRad, opts = {}) {
  const w = opts.width ?? 0.88;
  const h = opts.height ?? 0.82;
  const groupId = opts.groupId ?? 'windows';
  const els = [];

  const qYaw = new THREE.Quaternion().setFromAxisAngle(UP, yawRad);
  const toWorld = (lx, ly, lz) => {
    const v = new THREE.Vector3(lx, ly, lz).applyQuaternion(qYaw);
    return [round4(cx + v.x), round4(cy + v.y), round4(cz + v.z)];
  };

  els.push({
    id: `${prefix}_glass_rect`,
    name: `${opts.label ?? 'Арочное окно'} (стекло)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'glass',
    minDetail: 10,
    position: toWorld(0, 0.06, 0.01),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(w * 0.78),
      height: round4(h * 0.56),
      depth: 0.07,
      bevelSize: 0.01,
    },
  });
  els.push({
    id: `${prefix}_glass_arch`,
    name: `${opts.label ?? 'Арочное окно'} (верх стекла)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'glass',
    minDetail: 10,
    position: toWorld(0, h * 0.56, 0.01),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(w * 0.72),
      height: round4(h * 0.28),
      depth: 0.07,
      taperTopX: 0.56,
      bevelSize: 0.015,
      bevelStyle: 'smooth',
    },
  });

  const archPts = [];
  const segs = 9;
  const halfW = w * 0.48;
  const springY = h * 0.48;
  const archR = w * 0.46;
  archPts.push([-halfW, 0.02, 0.06]);
  for (let i = 0; i <= segs; i++) {
    const a = Math.PI - (i / segs) * Math.PI;
    archPts.push([
      round4(Math.cos(a) * halfW),
      round4(springY + Math.sin(a) * archR * 0.88),
      0.06,
    ]);
  }
  archPts.push([halfW, 0.02, 0.06]);

  els.push({
    id: `${prefix}_arch_frame`,
    name: `${opts.label ?? 'Арочное окно'} (резная арка)`,
    type: 'profile_sweep',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 15,
    position: [round4(cx), round4(cy), round4(cz)],
    rotation: [0, round4(yawRad), 0],
    params: {
      points: archPts,
      profilePreset: 'arch_rib',
      profileWidth: 0.13,
      profileHeight: 0.16,
      scaleStart: 1.05,
      scaleMid: 1.12,
      scaleEnd: 1.05,
      tubularSegments: 22,
    },
  });

  els.push({
    id: `${prefix}_sill`,
    name: `${opts.label ?? 'Арочное окно'} (подоконник)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 15,
    position: toWorld(0, -0.02, 0.08),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(w * 1.14),
      height: 0.11,
      depth: 0.22,
      bevelSize: 0.025,
    },
  });
  els.push({
    id: `${prefix}_mullion_v`,
    name: `${opts.label ?? 'Арочное окно'} (переплёт V)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 30,
    position: toWorld(0, 0.08, 0.055),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: 0.06,
      height: round4(h * 0.72),
      depth: 0.06,
      bevelSize: 0.012,
    },
  });
  els.push({
    id: `${prefix}_mullion_h`,
    name: `${opts.label ?? 'Арочное окно'} (переплёт H)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 30,
    position: toWorld(0, h * 0.42, 0.055),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(w * 0.80),
      height: 0.06,
      depth: 0.06,
      bevelSize: 0.012,
    },
  });

  return els;
}

/** Builds a wide ground-floor Lattice Window with chunky lintel/sill, side shutters & diamond mullions. */
function buildLatticeWindowElements(prefix, cx, cy, cz, yawRad, opts = {}) {
  const w = opts.width ?? 1.24;
  const h = opts.height ?? 0.62;
  const withShutters = opts.shutters !== false;
  const groupId = opts.groupId ?? 'windows';
  const els = [];

  const qYaw = new THREE.Quaternion().setFromAxisAngle(UP, yawRad);
  const toWorld = (lx, ly, lz) => {
    const v = new THREE.Vector3(lx, ly, lz).applyQuaternion(qYaw);
    return [round4(cx + v.x), round4(cy + v.y), round4(cz + v.z)];
  };

  const glassW = withShutters ? w * 0.58 : w * 0.82;
  els.push({
    id: `${prefix}_glass`,
    name: `${opts.label ?? 'Решётчатое окно'} (стекло)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'glass',
    minDetail: 10,
    position: toWorld(0, 0.08, 0.02),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(glassW),
      height: round4(h * 0.74),
      depth: 0.06,
      bevelSize: 0.008,
    },
  });

  els.push({
    id: `${prefix}_lintel`,
    name: `${opts.label ?? 'Решётчатое окно'} (перемычка)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 15,
    position: toWorld(0, h * 0.84, 0.07),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(w * 1.12),
      height: 0.13,
      depth: 0.22,
      bevelSize: 0.025,
    },
  });
  els.push({
    id: `${prefix}_sill`,
    name: `${opts.label ?? 'Решётчатое окно'} (подоконник)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 15,
    position: toWorld(0, -0.02, 0.07),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(w * 1.08),
      height: 0.11,
      depth: 0.20,
      bevelSize: 0.025,
    },
  });
  for (const side of [-1, 1]) {
    els.push({
      id: `${prefix}_jamb_${side > 0 ? 'r' : 'l'}`,
      name: `${opts.label ?? 'Решётчатое окно'} (стойка)`,
      type: 'chamfer_block',
      category: 'opening',
      groupId,
      materialSlot: 'wood',
      minDetail: 20,
      position: toWorld(side * (w * 0.48), 0.08, 0.055),
      rotation: [0, round4(yawRad), 0],
      params: {
        width: 0.11,
        height: round4(h * 0.78),
        depth: 0.16,
        bevelSize: 0.02,
      },
    });
    if (withShutters) {
      els.push({
        id: `${prefix}_shutter_${side > 0 ? 'r' : 'l'}`,
        name: `${opts.label ?? 'Решётчатое окно'} (ставня)`,
        type: 'chamfer_block',
        category: 'opening',
        groupId,
        materialSlot: 'trim',
        minDetail: 25,
        position: toWorld(side * (w * 0.34), 0.10, 0.055),
        rotation: [0, round4(yawRad), 0],
        params: {
          width: round4(w * 0.18),
          height: round4(h * 0.72),
          depth: 0.08,
          bevelSize: 0.016,
        },
      });
    }
  }

  els.push({
    id: `${prefix}_mullion_v`,
    name: `${opts.label ?? 'Решётчатое окно'} (решётка V)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 35,
    position: toWorld(0, 0.10, 0.055),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: 0.05,
      height: round4(h * 0.72),
      depth: 0.05,
      bevelSize: 0.01,
    },
  });
  els.push({
    id: `${prefix}_mullion_h`,
    name: `${opts.label ?? 'Решётчатое окно'} (решётка H)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 35,
    position: toWorld(0, h * 0.44, 0.055),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(glassW * 1.02),
      height: 0.045,
      depth: 0.05,
      bevelSize: 0.01,
    },
  });
  for (const [di, roll] of [
    ['d1', Math.PI / 4],
    ['d2', -Math.PI / 4],
  ]) {
    const qRoll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll);
    const e = new THREE.Euler().setFromQuaternion(qYaw.clone().multiply(qRoll), 'XYZ');
    els.push({
      id: `${prefix}_mullion_${di}`,
      name: `${opts.label ?? 'Решётчатое окно'} (переплёт X)`,
      type: 'chamfer_block',
      category: 'opening',
      groupId,
      materialSlot: 'wood',
      minDetail: 45,
      position: toWorld(0, h * 0.24, 0.052),
      rotation: [round4(e.x), round4(e.y), round4(e.z)],
      params: {
        width: 0.032,
        height: round4(Math.min(glassW, h * 0.72) * 0.92),
        depth: 0.035,
        bevelSize: 0.006,
      },
    });
  }

  return els;
}

/** Builds an iconic WoW tapered carved corner buttress pillar with vertical recessed diamond inlays. */
function buildCarvedButtressPillar(id, label, x, z, height = 2.38, faceYaw = 0, addSideDiamonds = false) {
  const els = [];
  els.push({
    id,
    name: label,
    type: 'chamfer_block',
    category: 'support',
    groupId: 'pillars',
    materialSlot: 'trim',
    minDetail: 0,
    position: [round4(x), 0, round4(z)],
    rotation: [0, round4(faceYaw), 0],
    params: {
      width: 0.46,
      height: round4(height),
      depth: 0.46,
      taperTopX: 0.56,
      taperTopZ: 0.56,
      bevelSize: 0.055,
      bevelStyle: 'chamfer',
      subdivisions: 6,
    },
  });

  const diamondYs = [0.42, 0.92, 1.42, 1.90];
  const faces = addSideDiamonds ? [faceYaw, faceYaw + Math.PI / 2] : [faceYaw];
  for (let fi = 0; fi < faces.length; fi++) {
    const yaw = faces[fi];
    const q = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
    for (let di = 0; di < diamondYs.length; di++) {
      const y = diamondYs[di];
      const frac = y / height;
      const halfDepthAtY = 0.46 * (1 - frac + 0.56 * frac) * 0.5;
      const off = new THREE.Vector3(0, 0, halfDepthAtY + 0.005).applyQuaternion(q);
      const qRoll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 4);
      const e = new THREE.Euler().setFromQuaternion(q.clone().multiply(qRoll), 'XYZ');
      els.push({
        id: `${id}_dia_${fi}_${di}`,
        name: `${label} (ромб ${di + 1})`,
        type: 'chamfer_block',
        category: 'trim',
        groupId: 'pillars',
        materialSlot: 'wood',
        minDetail: 40,
        position: [round4(x + off.x), round4(y - 0.075), round4(z + off.z)],
        rotation: [round4(e.x), round4(e.y), round4(e.z)],
        params: {
          width: 0.11,
          height: 0.11,
          depth: 0.04,
          bevelSize: 0.015,
        },
      });
    }
  }
  return els;
}

function buildGoldshireInnPolyBlueprint() {
  const elements = [];

  // =========================================================================
  // 1. FOUNDATION (Cobblestone plinth + Porch step + Chimney base stones)
  // =========================================================================
  elements.push(
    {
      id: 'plinth_main',
      name: 'Булыжный фундамент',
      type: 'masonry_base',
      category: 'structure',
      groupId: 'foundation',
      materialSlot: 'stone',
      minDetail: 0,
      position: [0, 0, WALL_Z_MID],
      params: {
        width: 5.14,
        depth: 3.34,
        height: 0.30,
        grassInset: false,
        bevelSize: 0.055,
      },
    },
    {
      id: 'plinth_porch',
      name: 'Фундамент крыльца',
      type: 'masonry_base',
      category: 'structure',
      groupId: 'foundation',
      materialSlot: 'stone',
      minDetail: 0,
      position: [-1.05, 0, 1.88],
      params: {
        width: 1.56,
        depth: 0.96,
        height: 0.24,
        grassInset: false,
        bevelSize: 0.045,
      },
    },
    {
      id: 'porch_step',
      name: 'Каменная ступень крыльца',
      type: 'chamfer_block',
      category: 'structure',
      groupId: 'foundation',
      materialSlot: 'stone',
      minDetail: 10,
      position: [-1.05, 0, 2.38],
      params: {
        width: 1.24,
        height: 0.14,
        depth: 0.30,
        bevelSize: 0.03,
      },
    },
    {
      id: 'chimney_plinth',
      name: 'Каменная основа трубы',
      type: 'chamfer_block',
      category: 'structure',
      groupId: 'foundation',
      materialSlot: 'stone',
      minDetail: 0,
      position: [-2.62, 0, -0.52],
      params: {
        width: 0.92,
        height: 0.34,
        depth: 1.06,
        taperTopX: 0.92,
        taperTopZ: 0.92,
        bevelSize: 0.05,
      },
    },
  );

  // =========================================================================
  // 2. POLYGON-FIRST CURVED ROOF SHELLS + MATCHING CURVED GABLE WALLS
  // =========================================================================
  elements.push(
    {
      id: 'roof_main_poly',
      name: 'Основная изогнутая крыша (полигоны)',
      type: 'polygon_mesh',
      category: 'structure',
      groupId: 'roof',
      materialSlot: 'roof',
      minDetail: 0,
      position: [0, 0, 0],
      params: buildCurvedRoofShellParams(evalMainRoofPoint, {
        Nu: 24,
        Ns: 16,
        uvScaleU: 0.56,
        uvScaleV: 0.68,
        creaseAngle: 52,
        // Cleanly clip main-roof cells tucked INSIDE the intersecting cross-gable so the
        // front & rear arched gable windows sit 100% open beneath the curved cross arch!
        skipCell: (_i, _j, p00, p10, p11, p01) => {
          const cx = (p00[0] + p10[0] + p11[0] + p01[0]) * 0.25;
          const cy = (p00[1] + p10[1] + p11[1] + p01[1]) * 0.25;
          const cz = (p00[2] + p10[2] + p11[2] + p01[2]) * 0.25;
          const crossY = evalCrossRoofTopYAtWorldXZ(cx, cz);
          return Number.isFinite(crossY) && cy < crossY - 0.08;
        },
      }),
    },
    {
      id: 'roof_cross_poly',
      name: 'Поперечный изогнутый фронтон (полигоны)',
      type: 'polygon_mesh',
      category: 'structure',
      groupId: 'roof',
      materialSlot: 'roof',
      minDetail: 0,
      position: [0, 0, 0],
      params: buildCurvedRoofShellParams(evalCrossRoofPoint, {
        Nu: 12,
        Ns: 14,
        uvScaleU: 0.56,
        uvScaleV: 0.68,
        creaseAngle: 52,
      }),
    },
  );

  // Curved plaster gable infill walls matching the EXACT curved underside of both roofs!
  const GABLE_BASE_Y = 2.20;
  // Front & Rear cross-gable plaster infills (X in [-0.13, 2.43] around CROSS_X_CENTER = 1.15)
  for (const [id, label, zPos, sideSign] of [
    ['gable_wall_front', 'Фронтон штукатурка (фасад)', WALL_Z_FRONT - 0.06, 1],
    ['gable_wall_rear', 'Фронтон штукатурка (зад)', WALL_Z_REAR + 0.06, -1],
  ]) {
    const pts = [];
    const segs = 14;
    const xMin = -0.14;
    const xMax = 2.44;
    pts.push([xMin - CROSS_X_CENTER, GABLE_BASE_Y]);
    for (let i = 0; i <= segs; i++) {
      const wx = xMin + (i / segs) * (xMax - xMin);
      const wy = Math.max(GABLE_BASE_Y + 0.04, crossRoofWallUndersideY(wx, sideSign) + 0.05);
      pts.push([round4(wx - CROSS_X_CENTER), round4(wy)]);
    }
    pts.push([xMax - CROSS_X_CENTER, GABLE_BASE_Y]);
    elements.push({
      id,
      name: label,
      type: 'polygon_mesh',
      category: 'structure',
      groupId: 'main_hall',
      materialSlot: 'wall',
      minDetail: 0,
      position: [CROSS_X_CENTER, 0, round4(zPos)],
      params: buildCurvedGableWallParams(pts, 0.16, 'z'),
    });
  }

  // Left & Right main-gable plaster infills (Z in [-1.72, 1.42] around WALL_Z_MID = -0.15)
  for (const [id, label, xPos, sideSign] of [
    ['gable_wall_right', 'Фронтон штукатурка (правый)', WALL_X_HALF - 0.06, 1],
    ['gable_wall_left', 'Фронтон штукатурка (левый)', -WALL_X_HALF + 0.06, -1],
  ]) {
    const pts = [];
    const segs = 14;
    const zMin = WALL_Z_REAR + 0.02;
    const zMax = WALL_Z_FRONT - 0.02;
    pts.push([zMin - WALL_Z_MID, GABLE_BASE_Y]);
    for (let i = 0; i <= segs; i++) {
      const wz = zMin + (i / segs) * (zMax - zMin);
      const wy = Math.max(GABLE_BASE_Y + 0.04, mainRoofWallUndersideY(wz, sideSign) + 0.05);
      pts.push([round4(wz - WALL_Z_MID), round4(wy)]);
    }
    pts.push([zMax - WALL_Z_MID, GABLE_BASE_Y]);
    elements.push({
      id,
      name: label,
      type: 'polygon_mesh',
      category: 'structure',
      groupId: 'main_hall',
      materialSlot: 'wall',
      minDetail: 0,
      position: [round4(xPos), 0, WALL_Z_MID],
      params: buildCurvedGableWallParams(pts, 0.16, 'x'),
    });
  }

  // Curved oak gable bargeboard arches hugging the EXACT roof underside on all 4 gables!
  {
    const segs = 14;
    // Front & Rear bargeboards (placed cleanly just proud of wall plane under the flared eave!)
    for (const [id, label, zBarge, sideSign] of [
      ['barge_front', 'Изогнутый лобовой брус (фасад)', WALL_Z_FRONT + 0.10, 1],
      ['barge_rear', 'Изогнутый лобовой брус (зад)', WALL_Z_REAR - 0.10, -1],
    ]) {
      const pts = [];
      for (let i = 0; i <= segs; i++) {
        const s = -0.94 + (i / segs) * 1.88;
        const wx = CROSS_X_CENTER + s * CROSS_ROOF_CFG.halfSpanX;
        const wy = crossRoofWallUndersideY(wx, sideSign) - 0.03;
        pts.push([round4(wx), round4(wy), round4(zBarge)]);
      }
      elements.push(buildMatchedBargeboard(id, label, pts, 0.16, 0.18));
    }

    // Left & Right bargeboards
    for (const [id, label, xBarge, sideSign] of [
      ['barge_right', 'Изогнутый лобовой брус (правый)', WALL_X_HALF + 0.10, 1],
      ['barge_left', 'Изогнутый лобовой брус (левый)', -WALL_X_HALF - 0.10, -1],
    ]) {
      const pts = [];
      for (let i = 0; i <= segs; i++) {
        const s = -0.94 + (i / segs) * 1.88;
        const wz = WALL_Z_MID + s * MAIN_ROOF_CFG.halfSpanZ;
        const wy = mainRoofWallUndersideY(wz, sideSign) - 0.03;
        pts.push([round4(xBarge), round4(wy), round4(wz)]);
      }
      elements.push(buildMatchedBargeboard(id, label, pts, 0.16, 0.18));
    }
  }

  // Sculpted curved ridge cap sweeps along both roof spines!
  const mainRidgePts = [];
  for (let i = 0; i <= 14; i++) {
    const p = evalMainRoofPoint((i / 14) * 2 - 1, 0, false);
    mainRidgePts.push([p[0], round4(p[1] + 0.03), p[2]]);
  }
  const crossRidgePts = [];
  for (let i = 0; i <= 12; i++) {
    const p = evalCrossRoofPoint((i / 12) * 2 - 1, 0, false);
    crossRidgePts.push([p[0], round4(p[1] + 0.03), p[2]]);
  }
  elements.push(
    {
      id: 'ridge_cap_main',
      name: 'Конёк основной крыши',
      type: 'profile_sweep',
      category: 'trim',
      groupId: 'roof',
      materialSlot: 'roof',
      minDetail: 15,
      position: [0, 0, 0],
      params: {
        points: mainRidgePts,
        profilePreset: 'octagon',
        profileWidth: 0.16,
        profileHeight: 0.14,
        tubularSegments: 22,
      },
    },
    {
      id: 'ridge_cap_cross',
      name: 'Конёк поперечного фронтона',
      type: 'profile_sweep',
      category: 'trim',
      groupId: 'roof',
      materialSlot: 'roof',
      minDetail: 15,
      position: [0, 0, 0],
      params: {
        points: crossRidgePts,
        profilePreset: 'octagon',
        profileWidth: 0.16,
        profileHeight: 0.14,
        tubularSegments: 20,
      },
    },
  );

  // Chunky protruding ridge beam ends (medallions) tucked cleanly UNDER the curved roof peaks!
  const frontPeak = evalCrossRoofPoint(1, 0, true);
  const rearPeak = evalCrossRoofPoint(-1, 0, true);
  const rightPeak = evalMainRoofPoint(1, 0, true);
  const leftPeak = evalMainRoofPoint(-1, 0, true);
  elements.push(
    {
      id: 'ridge_end_front',
      name: 'Коньковый брус (фасад)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'roof',
      materialSlot: 'trim',
      minDetail: 15,
      position: [CROSS_X_CENTER, round4(frontPeak[1] - 0.36), round4(frontPeak[2] - 0.22)],
      params: { width: 0.26, height: 0.24, depth: 0.36, bevelSize: 0.04 },
    },
    {
      id: 'ridge_end_rear',
      name: 'Коньковый брус (зад)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'roof',
      materialSlot: 'trim',
      minDetail: 15,
      position: [CROSS_X_CENTER, round4(rearPeak[1] - 0.36), round4(rearPeak[2] + 0.22)],
      params: { width: 0.26, height: 0.24, depth: 0.36, bevelSize: 0.04 },
    },
    {
      id: 'ridge_end_right',
      name: 'Коньковый брус (правый)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'roof',
      materialSlot: 'trim',
      minDetail: 15,
      position: [round4(rightPeak[0] - 0.22), round4(rightPeak[1] - 0.36), WALL_Z_MID],
      params: { width: 0.36, height: 0.24, depth: 0.24, bevelSize: 0.04 },
    },
    {
      id: 'ridge_end_left',
      name: 'Коньковый брус (левый)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'roof',
      materialSlot: 'trim',
      minDetail: 15,
      position: [round4(leftPeak[0] + 0.22), round4(leftPeak[1] - 0.36), WALL_Z_MID],
      params: { width: 0.36, height: 0.24, depth: 0.24, bevelSize: 0.04 },
    },
  );

  // Heavy WoW wooden eave corbel brackets tucked cleanly under the front-left & rear-left eaves!
  const corbelSpecs = [
    { id: 'corbel_f1', x: -1.84, y: 1.84, z: 1.50, yaw: 0 },
    { id: 'corbel_f2', x: -0.44, y: 1.84, z: 1.50, yaw: 0 },
    { id: 'corbel_r1', x: -1.84, y: 1.84, z: -1.80, yaw: Math.PI },
    { id: 'corbel_r2', x: -0.44, y: 1.84, z: -1.80, yaw: Math.PI },
  ];
  for (const c of corbelSpecs) {
    elements.push({
      id: c.id,
      name: 'Кронштейн свеса крыши',
      type: 'arch_detail',
      category: 'trim',
      groupId: 'roof',
      materialSlot: 'trim',
      minDetail: 25,
      position: [c.x, c.y, c.z],
      rotation: [0, c.yaw, 0],
      params: { variant: 'corbel', width: 0.22, height: 0.34, depth: 0.26 },
    });
  }

  // =========================================================================
  // 3. MAIN HALL WALLS + EXACT MATHEMATICALLY TERMINATED HALF-TIMBERING!
  //    Every single vertical stud, collar beam & diagonal brace reaches
  //    EXACTLY to the curved roof underside — ZERO floating/short beams!
  // =========================================================================
  elements.push(
    {
      id: 'hall_walls',
      name: 'Стены таверны',
      type: 'facade_wall',
      category: 'structure',
      groupId: 'main_hall',
      materialSlot: 'wall',
      minDetail: 0,
      position: [0, 0.30, WALL_Z_MID],
      params: {
        width: 4.96,
        depth: 3.16,
        height: 1.98, // top Y = 2.28, seamlessly meets curved gable walls (base Y = 2.20)
        quoins: false,
        plinthHeight: 0,
        cornice: false,
        bevelSize: 0.03,
      },
    },
    // Mid-story horizontal timber wrap beams (organic_timber runs along +X)
    {
      id: 'belt_front',
      name: 'Поясная балка (фасад)',
      type: 'organic_timber',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 0,
      position: [0, 1.38, WALL_Z_FRONT + 0.03],
      rotation: [0, 0, 0],
      params: { variant: 'beam', length: 5.06, thickness: 0.22, archHeight: 0.02, warp: 0.03, seed: 11 },
    },
    {
      id: 'belt_rear',
      name: 'Поясная балка (зад)',
      type: 'organic_timber',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 0,
      position: [0, 1.38, WALL_Z_REAR - 0.03],
      rotation: [0, 0, 0],
      params: { variant: 'beam', length: 5.06, thickness: 0.22, archHeight: 0.02, warp: 0.03, seed: 12 },
    },
    {
      id: 'belt_left',
      name: 'Поясная балка (левая)',
      type: 'organic_timber',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 0,
      position: [-WALL_X_HALF - 0.02, 1.38, WALL_Z_MID],
      rotation: [0, Math.PI / 2, 0],
      params: { variant: 'beam', length: 3.24, thickness: 0.22, archHeight: 0.02, warp: 0.03, seed: 13 },
    },
    {
      id: 'belt_right',
      name: 'Поясная балка (правая)',
      type: 'organic_timber',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 0,
      position: [WALL_X_HALF + 0.02, 1.38, WALL_Z_MID],
      rotation: [0, Math.PI / 2, 0],
      params: { variant: 'beam', length: 3.24, thickness: 0.22, archHeight: 0.02, warp: 0.03, seed: 14 },
    },
    // Upper plate beams right under the straight left-half eaves
    {
      id: 'plate_front_l',
      name: 'Карнизная балка (фасад лев.)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 15,
      position: [-1.28, 2.16, WALL_Z_FRONT + 0.01],
      params: { width: 2.52, height: 0.16, depth: 0.16, bevelSize: 0.025 },
    },
    {
      id: 'plate_rear_r',
      name: 'Карнизная балка (зад прав.)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 15,
      position: [-1.28, 2.16, WALL_Z_REAR - 0.01],
      params: { width: 2.52, height: 0.16, depth: 0.16, bevelSize: 0.025 },
    },
  );

  // EXACT vertical half-timbering studs: top Y is computed straight from the curved roof underside!
  const EAVE_TOP = 2.22;
  const studSpecs = [
    // Front wall — left wing terminates into eave plate; cross-gable studs terminate EXACTLY into front arch!
    { id: 'stud_f1', x: -1.96, z: WALL_Z_FRONT, y0: 0.30, y1: EAVE_TOP },
    { id: 'stud_f2', x: -0.72, z: WALL_Z_FRONT, y0: 1.44, y1: EAVE_TOP },
    { id: 'stud_f3', x: 0.44, z: WALL_Z_FRONT, y0: 0.30, y1: crossRoofWallUndersideY(0.44, 1) - 0.02 },
    { id: 'stud_f4', x: 1.86, z: WALL_Z_FRONT, y0: 0.30, y1: crossRoofWallUndersideY(1.86, 1) - 0.02 },

    // Rear wall — left wing terminates into eave plate; cross-gable studs terminate EXACTLY into rear arch!
    { id: 'stud_r1', x: -1.86, z: WALL_Z_REAR, y0: 0.30, y1: EAVE_TOP },
    { id: 'stud_r2', x: -0.82, z: WALL_Z_REAR, y0: 0.30, y1: EAVE_TOP },
    { id: 'stud_r3', x: 0.56, z: WALL_Z_REAR, y0: 0.30, y1: crossRoofWallUndersideY(0.56, -1) - 0.02 },
    { id: 'stud_r4', x: 1.74, z: WALL_Z_REAR, y0: 0.30, y1: crossRoofWallUndersideY(1.74, -1) - 0.02 },

    // Right wall — ALL 3 studs terminate EXACTLY into the right curved roof arch!
    { id: 'stud_rt1', x: WALL_X_HALF, z: WALL_Z_MID, y0: 0.30, y1: mainRoofWallUndersideY(WALL_Z_MID, 1) - 0.02 },
    { id: 'stud_rt2', x: WALL_X_HALF, z: -1.32, y0: 0.30, y1: mainRoofWallUndersideY(-1.32, 1) - 0.02 },
    { id: 'stud_rt3', x: WALL_X_HALF, z: 1.02, y0: 0.30, y1: mainRoofWallUndersideY(1.02, 1) - 0.02 },

    // Left wall — ALL studs flanking the chimney terminate EXACTLY into the left curved roof arch!
    { id: 'stud_lt1', x: -WALL_X_HALF, z: 0.08, y0: 0.30, y1: mainRoofWallUndersideY(0.08, -1) - 0.02 },
    { id: 'stud_lt2', x: -WALL_X_HALF, z: 1.06, y0: 0.30, y1: mainRoofWallUndersideY(1.06, -1) - 0.02 },
    { id: 'stud_lt3', x: -WALL_X_HALF, z: -1.32, y0: 0.30, y1: mainRoofWallUndersideY(-1.32, -1) - 0.02 },
  ];
  for (const s of studSpecs) {
    const h = Math.max(0.2, s.y1 - s.y0);
    elements.push({
      id: s.id,
      name: 'Фахверковая стойка',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 15,
      position: [round4(s.x), round4(s.y0), round4(s.z)],
      params: { width: 0.14, height: round4(h), depth: 0.14, bevelSize: 0.022 },
    });
  }

  // Horizontal gable collar beams spanning cleanly from arch-edge to arch-edge!
  function solveCrossHalfSpanAtY(targetY, sideSign) {
    // Binary search s in [0, 1] where crossRoofWallUndersideY(CROSS_X_CENTER + s*halfSpanX) == targetY
    let lo = 0;
    let hi = 0.96;
    for (let k = 0; k < 16; k++) {
      const mid = (lo + hi) * 0.5;
      const y = crossRoofWallUndersideY(CROSS_X_CENTER + mid * CROSS_ROOF_CFG.halfSpanX, sideSign);
      if (y > targetY) lo = mid;
      else hi = mid;
    }
    return lo * CROSS_ROOF_CFG.halfSpanX;
  }
  function solveMainHalfSpanAtY(targetY, sideSign) {
    let lo = 0;
    let hi = 0.96;
    for (let k = 0; k < 16; k++) {
      const mid = (lo + hi) * 0.5;
      const y = mainRoofWallUndersideY(WALL_Z_MID + mid * MAIN_ROOF_CFG.halfSpanZ, sideSign);
      if (y > targetY) lo = mid;
      else hi = mid;
    }
    return lo * MAIN_ROOF_CFG.halfSpanZ;
  }

  const fCollarY = 2.54;
  const rCollarY = 2.48;
  const lrCollarY = 2.42;
  const fCollarW = solveCrossHalfSpanAtY(fCollarY + 0.06, 1) * 2;
  const rCollarW = solveCrossHalfSpanAtY(rCollarY + 0.06, -1) * 2;
  const rtCollarD = solveMainHalfSpanAtY(lrCollarY + 0.06, 1) * 2;
  const ltCollarD = solveMainHalfSpanAtY(lrCollarY + 0.06, -1) * 2;

  elements.push(
    {
      id: 'gable_collar_front',
      name: 'Ригель фронтона (фасад)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 20,
      position: [CROSS_X_CENTER, fCollarY, WALL_Z_FRONT + 0.02],
      params: { width: round4(fCollarW), height: 0.13, depth: 0.14, bevelSize: 0.02 },
    },
    {
      id: 'gable_collar_rear',
      name: 'Ригель фронтона (зад)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 20,
      position: [CROSS_X_CENTER, rCollarY, WALL_Z_REAR - 0.02],
      params: { width: round4(rCollarW), height: 0.13, depth: 0.14, bevelSize: 0.02 },
    },
    {
      id: 'gable_collar_right',
      name: 'Ригель фронтона (правый)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 20,
      position: [WALL_X_HALF + 0.02, lrCollarY, WALL_Z_MID],
      params: { width: 0.14, height: 0.13, depth: round4(rtCollarD), bevelSize: 0.02 },
    },
    {
      id: 'gable_collar_left',
      name: 'Ригель фронтона (левый)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 20,
      position: [-WALL_X_HALF - 0.02, lrCollarY, WALL_Z_MID],
      params: { width: 0.14, height: 0.13, depth: round4(ltCollarD), bevelSize: 0.02 },
    },
  );

  // Diagonal half-timbering braces — endpoints computed cleanly from collar/stud/arch junctions!
  const diagBraces = [
    // Ground-story wall braces
    { id: 'brace_f_mid', a: [-0.36, 0.36, WALL_Z_FRONT + 0.01], b: [0.22, 1.34, WALL_Z_FRONT + 0.01] },
    { id: 'brace_r_mid', a: [0.36, 0.36, WALL_Z_REAR - 0.01], b: [-0.08, 1.34, WALL_Z_REAR - 0.01] },
    { id: 'brace_r_l', a: [2.36, 0.36, WALL_Z_REAR - 0.01], b: [1.86, 1.34, WALL_Z_REAR - 0.01] },
    // Front gable upper V-braces joining collar beam -> front arch underside cleanly!
    {
      id: 'brace_gable_f_l',
      a: [0.46, fCollarY + 0.04, WALL_Z_FRONT + 0.01],
      b: [0.84, crossRoofWallUndersideY(0.84, 1) - 0.04, WALL_Z_FRONT + 0.01],
    },
    {
      id: 'brace_gable_f_r',
      a: [1.84, fCollarY + 0.04, WALL_Z_FRONT + 0.01],
      b: [1.46, crossRoofWallUndersideY(1.46, 1) - 0.04, WALL_Z_FRONT + 0.01],
    },
    // Rear gable V-braces matching reference BACK VIEW!
    {
      id: 'brace_gable_r_l',
      a: [CROSS_X_CENTER, rCollarY + 0.04, WALL_Z_REAR - 0.01],
      b: [0.68, crossRoofWallUndersideY(0.68, -1) - 0.04, WALL_Z_REAR - 0.01],
    },
    {
      id: 'brace_gable_r_r',
      a: [CROSS_X_CENTER, rCollarY + 0.04, WALL_Z_REAR - 0.01],
      b: [1.62, crossRoofWallUndersideY(1.62, -1) - 0.04, WALL_Z_REAR - 0.01],
    },
    // Right gable V-braces joining collar beam -> center ridge peak cleanly!
    {
      id: 'brace_gable_rt_l',
      a: [WALL_X_HALF + 0.01, lrCollarY + 0.04, -0.82],
      b: [WALL_X_HALF + 0.01, mainRoofWallUndersideY(-0.32, 1) - 0.05, -0.32],
    },
    {
      id: 'brace_gable_rt_r',
      a: [WALL_X_HALF + 0.01, lrCollarY + 0.04, 0.52],
      b: [WALL_X_HALF + 0.01, mainRoofWallUndersideY(0.02, 1) - 0.05, 0.02],
    },
  ];
  for (const br of diagBraces) {
    const tr = beamRotationFromEndpoints(br.a, br.b);
    elements.push({
      id: br.id,
      name: 'Укосина фахверка',
      type: 'organic_timber',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 25,
      position: tr.position,
      rotation: tr.rotation,
      params: { variant: 'beam', length: tr.length, thickness: 0.11, archHeight: 0.02, warp: 0.02, seed: 23 },
    });
  }

  // =========================================================================
  // 4. ICONIC WOW CARVED TAPERED CORNER BUTTRESS PILLARS (6 pillars!)
  // =========================================================================
  elements.push(
    ...buildCarvedButtressPillar('pillar_fl', 'Резной угловой столб (перед-лев)', -2.46, 1.40, 2.34, 0, true),
    ...buildCarvedButtressPillar('pillar_fr', 'Резной угловой столб (перед-прав)', 2.46, 1.40, 2.34, 0, true),
    ...buildCarvedButtressPillar('pillar_bl', 'Резной угловой столб (зад-лев)', -2.46, -1.70, 2.34, Math.PI, true),
    ...buildCarvedButtressPillar('pillar_br', 'Резной угловой столб (зад-прав)', 2.46, -1.70, 2.34, Math.PI, true),
    ...buildCarvedButtressPillar('pillar_f_mid', 'Промежуточный столб (фасад)', -0.14, 1.40, 2.26, 0, false),
    ...buildCarvedButtressPillar('pillar_b_mid', 'Промежуточный столб (зад)', -0.14, -1.70, 2.26, Math.PI, false),
  );

  // =========================================================================
  // 5. WINDOWS ON ALL 4 FACADES (Sitting cleanly below curved arches!)
  // =========================================================================
  elements.push(
    // FRONT: Ground wide lattice window + Upper arched window + Small attic window
    ...buildLatticeWindowElements('win_front_g', CROSS_X_CENTER, 0.46, WALL_Z_FRONT + 0.01, 0, {
      label: 'Решётчатое окно (фасад)',
      width: 1.38,
      height: 0.64,
      shutters: true,
    }),
    ...buildArchedWindowElements('win_front_u', CROSS_X_CENTER, 1.48, WALL_Z_FRONT + 0.01, 0, {
      label: 'Арочное окно (фасад)',
      width: 0.96,
      height: 0.88,
    }),
    {
      id: 'win_front_attic_glass',
      name: 'Чердачное окно (стекло)',
      type: 'chamfer_block',
      category: 'opening',
      groupId: 'windows',
      materialSlot: 'glass',
      minDetail: 20,
      position: [CROSS_X_CENTER, 2.74, WALL_Z_FRONT + 0.01],
      params: { width: 0.34, height: 0.30, depth: 0.06, bevelSize: 0.008 },
    },
    {
      id: 'win_front_attic_frame',
      name: 'Чердачное окно (рама)',
      type: 'chamfer_block',
      category: 'opening',
      groupId: 'windows',
      materialSlot: 'wood',
      minDetail: 20,
      position: [CROSS_X_CENTER, 2.70, WALL_Z_FRONT + 0.03],
      params: { width: 0.44, height: 0.07, depth: 0.12, bevelSize: 0.015 },
    },
    {
      id: 'win_front_attic_top',
      name: 'Чердачное окно (верх рамы)',
      type: 'chamfer_block',
      category: 'opening',
      groupId: 'windows',
      materialSlot: 'wood',
      minDetail: 20,
      position: [CROSS_X_CENTER, 3.02, WALL_Z_FRONT + 0.03],
      params: { width: 0.46, height: 0.07, depth: 0.12, bevelSize: 0.015 },
    },

    // REAR: Ground-floor wide lattice window + Upper cross-gable lattice window
    ...buildLatticeWindowElements('win_rear_g', -0.96, 0.46, WALL_Z_REAR - 0.01, Math.PI, {
      label: 'Решётчатое окно (зад)',
      width: 1.34,
      height: 0.62,
      shutters: true,
    }),
    ...buildLatticeWindowElements('win_rear_u', CROSS_X_CENTER, 1.66, WALL_Z_REAR - 0.01, Math.PI, {
      label: 'Верхнее окно (зад)',
      width: 0.90,
      height: 0.58,
      shutters: false,
    }),

    // LEFT (-X): Two upper arched windows flanking chimney + ground lattice window
    ...buildArchedWindowElements('win_left_u1', -WALL_X_HALF - 0.01, 1.48, -1.14, -Math.PI / 2, {
      label: 'Арочное окно (лев-зад)',
      width: 0.72,
      height: 0.76,
    }),
    ...buildArchedWindowElements('win_left_u2', -WALL_X_HALF - 0.01, 1.48, 0.58, -Math.PI / 2, {
      label: 'Арочное окно (лев-перед)',
      width: 0.76,
      height: 0.78,
    }),
    ...buildLatticeWindowElements('win_left_g', -WALL_X_HALF - 0.01, 0.46, 0.58, -Math.PI / 2, {
      label: 'Окно 1-го этажа (лев.)',
      width: 0.82,
      height: 0.58,
      shutters: false,
    }),

    // RIGHT (+X): Two upper arched windows + Two ground lattice windows
    ...buildArchedWindowElements('win_right_u1', WALL_X_HALF + 0.01, 1.48, -0.82, Math.PI / 2, {
      label: 'Арочное окно (прав-зад)',
      width: 0.78,
      height: 0.78,
    }),
    ...buildArchedWindowElements('win_right_u2', WALL_X_HALF + 0.01, 1.48, 0.54, Math.PI / 2, {
      label: 'Арочное окно (прав-перед)',
      width: 0.78,
      height: 0.78,
    }),
    ...buildLatticeWindowElements('win_right_g1', WALL_X_HALF + 0.01, 0.46, -0.82, Math.PI / 2, {
      label: 'Окно 1-го этажа (прав-зад)',
      width: 0.82,
      height: 0.58,
      shutters: false,
    }),
    ...buildLatticeWindowElements('win_right_g2', WALL_X_HALF + 0.01, 0.46, 0.54, Math.PI / 2, {
      label: 'Окно 1-го этажа (прав-перед)',
      width: 0.82,
      height: 0.58,
      shutters: false,
    }),
  );

  // =========================================================================
  // 6. PROJECTING ENTRY PORCH (CURVED POLYGON ROOF!) + INN DOOR + MAILBOX
  // =========================================================================
  const porchGablePts = [];
  for (let i = 0; i <= 10; i++) {
    const s = -0.86 + (i / 10) * 1.72;
    const p = evalPorchRoofPoint(0.76, s, true);
    porchGablePts.push([round4(p[0] - PORCH_ROOF_CFG.cx), round4(Math.max(1.24, p[1] + 0.03))]);
  }
  const porchBargePts = [];
  for (let i = 0; i <= 10; i++) {
    const s = -0.92 + (i / 10) * 1.84;
    const p = evalPorchRoofPoint(0.84, s, true);
    porchBargePts.push([p[0], round4(p[1] - 0.02), round4(p[2])]);
  }

  elements.push(
    {
      id: 'porch_wall_l',
      name: 'Боковая стена крыльца (лев.)',
      type: 'chamfer_block',
      category: 'structure',
      groupId: 'porch',
      materialSlot: 'wall',
      minDetail: 0,
      position: [-1.72, 0.24, 1.88],
      params: { width: 0.14, height: 1.04, depth: 0.88, bevelSize: 0.02 },
    },
    {
      id: 'porch_wall_r',
      name: 'Боковая стена крыльца (прав.)',
      type: 'chamfer_block',
      category: 'structure',
      groupId: 'porch',
      materialSlot: 'wall',
      minDetail: 0,
      position: [-0.38, 0.24, 1.88],
      params: { width: 0.14, height: 1.04, depth: 0.88, bevelSize: 0.02 },
    },
    {
      id: 'porch_post_fl',
      name: 'Стойка крыльца (лев.)',
      type: 'chamfer_block',
      category: 'support',
      groupId: 'porch',
      materialSlot: 'wood',
      minDetail: 0,
      position: [-1.68, 0.22, 2.26],
      params: { width: 0.18, height: 1.08, depth: 0.18, taperTopX: 0.86, taperTopZ: 0.86, bevelSize: 0.028 },
    },
    {
      id: 'porch_post_fr',
      name: 'Стойка крыльца (прав.)',
      type: 'chamfer_block',
      category: 'support',
      groupId: 'porch',
      materialSlot: 'wood',
      minDetail: 0,
      position: [-0.42, 0.22, 2.26],
      params: { width: 0.18, height: 1.08, depth: 0.18, taperTopX: 0.86, taperTopZ: 0.86, bevelSize: 0.028 },
    },
    {
      id: 'porch_header',
      name: 'Перемычка крыльца',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'porch',
      materialSlot: 'wood',
      minDetail: 10,
      position: [-1.05, 1.20, 2.26],
      params: { width: 1.48, height: 0.15, depth: 0.18, bevelSize: 0.025 },
    },
    {
      id: 'porch_gable',
      name: 'Изогнутый фронтон крыльца',
      type: 'polygon_mesh',
      category: 'structure',
      groupId: 'porch',
      materialSlot: 'wood',
      minDetail: 10,
      position: [PORCH_ROOF_CFG.cx, 0, 2.24],
      params: buildCurvedGableWallParams(
        [[porchGablePts[0][0], 1.24], ...porchGablePts, [porchGablePts[porchGablePts.length - 1][0], 1.24]],
        0.14,
        'z',
      ),
    },
    buildMatchedBargeboard('porch_barge', 'Обрамление крыльца', porchBargePts, 0.12, 0.14),
    {
      id: 'porch_roof_poly',
      name: 'Изогнутая крыша крыльца (полигоны)',
      type: 'polygon_mesh',
      category: 'structure',
      groupId: 'porch',
      materialSlot: 'roof',
      minDetail: 0,
      position: [0, 0, 0],
      params: buildCurvedRoofShellParams(evalPorchRoofPoint, {
        Nu: 8,
        Ns: 10,
        uvScaleU: 0.65,
        uvScaleV: 0.72,
        creaseAngle: 52,
      }),
    },
    {
      id: 'inn_door_frame',
      name: 'Косяк двери таверны',
      type: 'chamfer_block',
      category: 'opening',
      groupId: 'porch',
      materialSlot: 'wood',
      minDetail: 10,
      position: [-1.05, 0.24, 1.52],
      params: { width: 0.96, height: 1.04, depth: 0.16, bevelSize: 0.025 },
    },
    {
      id: 'inn_door_leaf',
      name: 'Дверь таверны',
      type: 'chamfer_block',
      category: 'opening',
      groupId: 'porch',
      materialSlot: 'trim',
      minDetail: 10,
      position: [-1.05, 0.26, 1.56],
      params: { width: 0.78, height: 0.94, depth: 0.12, bevelSize: 0.02 },
    },
    {
      id: 'inn_door_handle',
      name: 'Кольцо-ручка двери',
      type: 'chamfer_block',
      category: 'prop',
      groupId: 'porch',
      materialSlot: 'gold',
      minDetail: 35,
      position: [-0.82, 0.68, 1.64],
      params: { width: 0.09, height: 0.11, depth: 0.05, bevelSize: 0.02, bevelStyle: 'smooth' },
    },
    {
      id: 'mailbox_pedestal',
      name: 'Почтовый ящик (постамент)',
      type: 'chamfer_block',
      category: 'prop',
      groupId: 'porch',
      materialSlot: 'stone',
      minDetail: 25,
      position: [-1.84, 0, 2.26],
      params: { width: 0.24, height: 0.42, depth: 0.24, taperTopX: 0.85, taperTopZ: 0.85, bevelSize: 0.03 },
    },
    {
      id: 'mailbox_body',
      name: 'Почтовый ящик (короб)',
      type: 'chamfer_block',
      category: 'prop',
      groupId: 'porch',
      materialSlot: 'gold',
      minDetail: 25,
      position: [-1.84, 0.42, 2.26],
      params: { width: 0.28, height: 0.26, depth: 0.28, bevelSize: 0.04, bevelStyle: 'smooth' },
    },
    {
      id: 'mailbox_flag',
      name: 'Флажок почтового ящика',
      type: 'chamfer_block',
      category: 'prop',
      groupId: 'porch',
      materialSlot: 'roof',
      minDetail: 40,
      position: [-1.72, 0.56, 2.26],
      params: { width: 0.05, height: 0.14, depth: 0.10, bevelSize: 0.01 },
    },
  );

  // =========================================================================
  // 7. STEPPED RED TERRACOTTA BRICK CHIMNEY (LEFT-REAR WALL, Y = 0.34..4.48)
  // =========================================================================
  elements.push(
    {
      id: 'chimney_lower',
      name: 'Кирпичная труба (низ)',
      type: 'chamfer_block',
      category: 'structure',
      groupId: 'chimney',
      materialSlot: 'accent',
      minDetail: 0,
      position: [-2.58, 0.32, -0.52],
      params: {
        width: 0.82,
        height: 1.24,
        depth: 0.94,
        taperTopX: 0.88,
        taperTopZ: 0.86,
        bevelSize: 0.045,
      },
    },
    {
      id: 'chimney_mid_collar',
      name: 'Кирпичная труба (карниз)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'chimney',
      materialSlot: 'stone',
      minDetail: 15,
      position: [-2.56, 1.54, -0.52],
      params: { width: 0.78, height: 0.12, depth: 0.88, bevelSize: 0.03 },
    },
    {
      id: 'chimney_shaft',
      name: 'Кирпичная труба (ствол)',
      type: 'chamfer_block',
      category: 'structure',
      groupId: 'chimney',
      materialSlot: 'accent',
      minDetail: 0,
      position: [-2.54, 1.64, -0.52],
      params: {
        width: 0.68,
        height: 2.60,
        depth: 0.76,
        taperTopX: 0.92,
        taperTopZ: 0.92,
        bevelSize: 0.04,
      },
    },
    {
      id: 'chimney_cap',
      name: 'Оголовок трубы',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'chimney',
      materialSlot: 'stone',
      minDetail: 10,
      position: [-2.54, 4.22, -0.52],
      params: {
        width: 0.74,
        height: 0.24,
        depth: 0.80,
        taperTopX: 0.84,
        taperTopZ: 0.84,
        bevelSize: 0.04,
      },
    },
    {
      id: 'chimney_flue',
      name: 'Дымоход трубы',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'chimney',
      materialSlot: 'wood',
      minDetail: 20,
      position: [-2.54, 4.40, -0.52],
      params: { width: 0.42, height: 0.09, depth: 0.46, bevelSize: 0.015 },
    },
  );

  // =========================================================================
  // 8. PROPS & COZY WARM LANTERN LIGHTING
  // =========================================================================
  elements.push(
    {
      id: 'lantern_post_pole',
      name: 'Фонарный столб Элвинна',
      type: 'chamfer_block',
      category: 'prop',
      groupId: 'props_and_lighting',
      materialSlot: 'trim',
      minDetail: 15,
      position: [3.02, 0, 1.56],
      params: { width: 0.16, height: 2.08, depth: 0.16, taperTopX: 0.82, taperTopZ: 0.82, bevelSize: 0.025 },
    },
    {
      id: 'lantern_post_arm',
      name: 'Кронштейн фонаря',
      type: 'chamfer_block',
      category: 'prop',
      groupId: 'props_and_lighting',
      materialSlot: 'wood',
      minDetail: 20,
      position: [2.84, 1.88, 1.56],
      params: { width: 0.46, height: 0.10, depth: 0.10, bevelSize: 0.02 },
    },
    {
      id: 'lantern_post_lamp',
      name: 'Уличный фонарь',
      type: 'arch_detail',
      category: 'prop',
      groupId: 'props_and_lighting',
      materialSlot: 'gold',
      minDetail: 20,
      position: [2.66, 1.54, 1.56],
      params: { variant: 'wall_lantern', width: 0.24, height: 0.34, depth: 0.24, glowing: true },
    },
    {
      id: 'lantern_post_glow',
      name: 'Свечение уличного фонаря',
      type: 'light_glow',
      category: 'prop',
      groupId: 'props_and_lighting',
      minDetail: 20,
      position: [2.66, 1.66, 1.56],
      params: {
        style: 'lantern_halo',
        color: '#ffbe55',
        coreColor: '#fff5d1',
        radius: 0.28,
        intensity: 1.32,
        haloOpacity: 0.68,
        pulseSpeed: 1.4,
        pulseAmount: 0.12,
        castPointLight: true,
        lightIntensity: 1.55,
        lightDistance: 4.0,
      },
    },
    {
      id: 'porch_lantern_glow',
      name: 'Свечение фонаря крыльца',
      type: 'light_glow',
      category: 'prop',
      groupId: 'props_and_lighting',
      minDetail: 25,
      position: [-1.05, 1.44, 2.38],
      params: {
        style: 'lantern_halo',
        color: '#ffb44a',
        coreColor: '#fff3cc',
        radius: 0.24,
        intensity: 1.25,
        haloOpacity: 0.64,
        pulseSpeed: 1.1,
        pulseAmount: 0.10,
        castPointLight: true,
        lightIntensity: 1.35,
        lightDistance: 3.4,
      },
    },
    {
      id: 'tavern_barrel_1',
      name: 'Бочка у таверны (1)',
      type: 'prop',
      category: 'prop',
      groupId: 'props_and_lighting',
      materialSlot: 'wood',
      minDetail: 30,
      position: [0.16, 0, 1.72],
      params: { variant: 'barrel', scale: 0.92 },
    },
    {
      id: 'tavern_barrel_2',
      name: 'Бочка у таверны (2)',
      type: 'prop',
      category: 'prop',
      groupId: 'props_and_lighting',
      materialSlot: 'wood',
      minDetail: 35,
      position: [0.56, 0, 1.76],
      params: { variant: 'barrel', scale: 0.78 },
    },
    {
      id: 'yard_fence_front',
      name: 'Деревянная изгородь',
      type: 'prop',
      category: 'prop',
      groupId: 'props_and_lighting',
      materialSlot: 'trim',
      minDetail: 30,
      position: [-2.18, 0, 2.52],
      rotation: [0, 0.12, 0],
      params: { variant: 'fence', width: 1.42, height: 0.56 },
    },
  );

  // =========================================================================
  // 9. GPU PARTICLES (Chimney smoke + Warm Elwynn forest fireflies)
  // =========================================================================
  elements.push(
    {
      id: 'vfx_chimney_smoke',
      name: 'Дым из трубы',
      type: 'particle_vfx',
      category: 'prop',
      groupId: 'vfx',
      minDetail: 20,
      position: [-2.54, 4.48, -0.52],
      params: {
        style: 'chimney_smoke',
        count: 22,
        areaRadius: 0.42,
        areaHeight: 1.95,
        size: 0.34,
        speed: 0.72,
        color: '#e5e8f0',
        secondaryColor: '#aeb6c8',
        opacity: 0.52,
        windX: 0.28,
        windZ: 0.10,
        seed: 77,
      },
    },
    {
      id: 'vfx_elwynn_fireflies',
      name: 'Светлячки Элвинна',
      type: 'particle_vfx',
      category: 'prop',
      groupId: 'vfx',
      minDetail: 35,
      position: [0.3, 0.45, 0.8],
      params: {
        style: 'fireflies',
        count: 26,
        areaRadius: 3.6,
        areaHeight: 2.0,
        size: 0.12,
        speed: 0.65,
        color: '#ffe57f',
        secondaryColor: '#ffaa44',
        opacity: 0.82,
        windX: 0.08,
        windZ: 0.05,
        seed: 109,
      },
    },
  );

  // =========================================================================
  // 10. PROCEDURAL ELLIPTICAL LANDSCAPING + HERO ELWYNN OAKS
  // =========================================================================
  elements.push(
    {
      id: 'elwynn_foliage_scatter',
      name: 'Авто-озеленение (Элвиннский лес)',
      type: 'foliage_scatter',
      category: 'foliage',
      groupId: 'foliage',
      minDetail: 20,
      position: [0, 0, WALL_Z_MID],
      params: {
        seed: 2026,
        density: 1.0,
        grassDensity: 1.35,
        bushDensity: 0.82,
        treeDensity: 0.72,
        flowerDensity: 0.85,
        exclusionShape: 'ellipse',
        innerMargin: -0.06,
        outerRadius: 2.45,
        footprintWidth: 5.4,
        footprintDepth: 3.8,
        scaleMin: 0.72,
        scaleMax: 1.28,
        clustering: 0.62,
        treeShapes: ['round', 'layered'],
        hugWalls: true,
        groundY: 0,
      },
    },
    {
      id: 'elwynn_oak_rear_left',
      name: 'Дуб Элвиннского леса (лев-зад)',
      type: 'stylized_tree',
      category: 'foliage',
      groupId: 'foliage',
      materialSlot: 'foliage',
      minDetail: 25,
      position: [-3.65, 0, -2.25],
      params: {
        trunkHeight: 1.75,
        trunkRadius: 0.24,
        canopyRadius: 1.38,
        canopyShape: 'round',
        canopyClusterCount: 6,
        leafParticles: true,
        grassTufts: true,
        trunkMaterial: 'wood',
        seed: 41,
      },
    },
    {
      id: 'elwynn_oak_rear_right',
      name: 'Дуб Элвиннского леса (прав-зад)',
      type: 'stylized_tree',
      category: 'foliage',
      groupId: 'foliage',
      materialSlot: 'foliage',
      minDetail: 25,
      position: [3.75, 0, -2.35],
      params: {
        trunkHeight: 1.55,
        trunkRadius: 0.21,
        canopyRadius: 1.24,
        canopyShape: 'layered',
        canopyClusterCount: 5,
        leafParticles: true,
        grassTufts: true,
        trunkMaterial: 'wood',
        seed: 73,
      },
    },
  );

  return {
    schemaVersion: 1,
    slug: SLUG,
    name: 'Таверна Златоземья — Полигоны (v2)',
    description:
      'Экспериментальная версия таверны Златоземья по пайплайну «Polygon-First Silhouette»: криволинейная синяя крыша с выпуклыми дугами скатов, трапециевидными вылетами-«ушами» и бесшовной UV-развёрткой черепицы (polygon_mesh + explicit UVs), изогнутые фронтоны и точная математическая стыковка всех балок фахверка до ската крыши.',
    footprint: { width: 6, depth: 5 },
    defaultDetailLevel: 100,
    palette: {
      wall: '#ecdec4',
      roof: '#4f88d6',
      trim: '#c49a68',
      stone: '#9c968e',
      wood: '#7d5434',
      glass: '#ffea8a',
      crystal: '#7be0ff',
      gold: '#667080',
      foliage: '#5d983c',
      grass: '#689e3c',
      accent: '#c95c3e',
    },
    defaultMaterialLabels: {
      wall: 'Тёплая штукатурка',
      roof: 'Синяя черепица',
      trim: 'Резные столбы',
      stone: 'Булыжный фундамент',
      wood: 'Тёмный дуб',
      glass: 'Тёплый свет окон',
      gold: 'Кованое железо',
      foliage: 'Листва Элвинна',
      grass: 'Трава Элвинна',
      accent: 'Кирпич трубы',
    },
    defaultMaterialOverrides: {
      roof: {
        colorLayer: {
          enabled: true,
          color: '#4f88d6',
          fillMode: 'vertical_gradient',
          gradientTopColor: '#6ca8f2',
          gradientBottomColor: '#3160a6',
          gradientBias: 0.08,
          gradientContrast: 1.15,
          roughness: 0.72,
        },
        pbrLayer: {
          enabled: true,
          blendMode: 'multiply',
          tintStrength: 0.78,
          texture: {
            url: `${TEX_BASE}/roof_shingles_blue.png`,
            repeat: [1.5, 1.5],
            offset: [0, 0],
            rotation: 0,
            normalStrength: 1.9,
            normalInvertY: false,
            roughnessLevel: 0.72,
            roughnessContrast: 1.15,
            aoStrength: 1.25,
            bumpScale: 0.036,
          },
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.56,
          handPaintStyle: 'combo',
          edgeWear: 0.36,
          topCover: 0.0,
          topCoverColor: '#5c8f3d',
          heightGradient: 0.14,
        },
      },
      wall: {
        colorLayer: {
          enabled: true,
          color: '#ecdec4',
          roughness: 0.88,
        },
        pbrLayer: {
          enabled: true,
          blendMode: 'multiply',
          tintStrength: 0.68,
          texture: {
            url: `${TEX_BASE}/warm_plaster.png`,
            repeat: [1.8, 1.8],
            offset: [0, 0],
            rotation: 0,
            normalStrength: 1.0,
            normalInvertY: false,
            roughnessLevel: 0.88,
            roughnessContrast: 0.9,
            aoStrength: 0.8,
            bumpScale: 0.014,
          },
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.52,
          handPaintStyle: 'brush',
          proceduralSurface: 'plaster_stucco',
          surfaceScale: 1.25,
          surfaceStrength: 0.34,
          heightGradient: 0.22,
        },
      },
      wood: {
        colorLayer: {
          enabled: true,
          color: '#7d5434',
          roughness: 0.80,
        },
        pbrLayer: {
          enabled: true,
          blendMode: 'multiply',
          tintStrength: 0.68,
          texture: {
            url: `${TEX_BASE}/oak_timber.png`,
            repeat: [1.6, 1.6],
            offset: [0, 0],
            rotation: 0,
            normalStrength: 1.65,
            normalInvertY: false,
            roughnessLevel: 0.80,
            roughnessContrast: 1.1,
            aoStrength: 1.1,
            bumpScale: 0.025,
          },
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.58,
          handPaintStyle: 'combo',
          edgeWear: 0.36,
          heightGradient: 0.16,
        },
      },
      trim: {
        colorLayer: {
          enabled: true,
          color: '#c49a68',
          roughness: 0.78,
        },
        pbrLayer: {
          enabled: true,
          blendMode: 'multiply',
          tintStrength: 0.68,
          texture: {
            url: `${TEX_BASE}/oak_timber.png`,
            repeat: [1.4, 2.0],
            offset: [0, 0],
            rotation: 0,
            normalStrength: 1.45,
            normalInvertY: false,
            roughnessLevel: 0.78,
            roughnessContrast: 1.05,
            aoStrength: 1.05,
            bumpScale: 0.022,
          },
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.56,
          handPaintStyle: 'combo',
          edgeWear: 0.40,
          heightGradient: 0.20,
        },
      },
      stone: {
        colorLayer: {
          enabled: true,
          color: '#9c968e',
          roughness: 0.86,
        },
        pbrLayer: {
          enabled: true,
          blendMode: 'multiply',
          tintStrength: 0.66,
          texture: {
            url: `${TEX_BASE}/cobble_stone.png`,
            repeat: [2.4, 1.2],
            offset: [0, 0],
            rotation: 0,
            normalStrength: 1.9,
            normalInvertY: false,
            roughnessLevel: 0.86,
            roughnessContrast: 1.1,
            aoStrength: 1.25,
            bumpScale: 0.030,
          },
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.54,
          handPaintStyle: 'combo',
          edgeWear: 0.32,
          topCover: 0.03,
          topCoverColor: '#5e8c3a',
        },
      },
      accent: {
        colorLayer: {
          enabled: true,
          color: '#c95c3e',
          roughness: 0.84,
        },
        pbrLayer: {
          enabled: true,
          blendMode: 'multiply',
          tintStrength: 0.68,
          texture: {
            url: `${TEX_BASE}/chimney_brick.png`,
            repeat: [1.4, 2.2],
            offset: [0, 0],
            rotation: 0,
            normalStrength: 1.9,
            normalInvertY: false,
            roughnessLevel: 0.84,
            roughnessContrast: 1.1,
            aoStrength: 1.25,
            bumpScale: 0.030,
          },
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.56,
          handPaintStyle: 'combo',
          edgeWear: 0.30,
          heightGradient: 0.18,
        },
      },
      glass: {
        colorLayer: {
          enabled: true,
          color: '#ffea8a',
          roughness: 0.22,
          metalness: 0.05,
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.20,
          emissiveGlowIntensity: 2.35,
          emissiveGlowColor: '#ffd257',
        },
      },
      gold: {
        colorLayer: {
          enabled: true,
          color: '#667080',
          roughness: 0.48,
          metalness: 0.42,
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.45,
          edgeWear: 0.42,
        },
      },
      foliage: {
        colorLayer: {
          enabled: true,
          color: '#5d983c',
          roughness: 0.86,
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.52,
          handPaintStyle: 'brush',
          translucency: 0.65,
          foliageHueRange: 0.11,
          foliageSatRange: 0.22,
          foliageValRange: 0.28,
          foliageCrownGradient: 0.56,
        },
      },
      grass: {
        colorLayer: {
          enabled: true,
          color: '#689e3c',
          roughness: 0.88,
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.45,
          handPaintStyle: 'brush',
          translucency: 0.55,
          foliageHueRange: 0.10,
          foliageSatRange: 0.20,
          foliageValRange: 0.26,
          foliageCrownGradient: 0.42,
        },
      },
    },
    defaultLighting: {
      sunAzimuth: 38,
      sunElevation: 44,
      sunIntensity: 2.35,
      sunColor: '#fff1d6',
      hemiIntensity: 0.82,
      hemiSkyColor: '#c4dcff',
      hemiGroundColor: '#6d5e4c',
      fillIntensity: 0.48,
      fillColor: '#9ebce8',
      rimIntensity: 0.44,
      rimColor: '#ffe0a8',
      exposure: 1.06,
      aoEnabled: true,
      aoRadius: 0.72,
      aoIntensity: 1.45,
      aoTint: '#363b54',
      groundShadowOpacity: 0.24,
      painterlyLighting: 0.35,
      painterlyBands: 0.15,
      painterlyShadowColor: '#3c4870',
      foliageTranslucency: 0.55,
      terminatorSharpness: 0.62,
      terminatorShift: 0.04,
      terminatorWarmth: 0.46,
      terminatorColor: '#3f4d7a',
      bloomEnabled: true,
      bloomStrength: 0.54,
      bloomThreshold: 0.86,
      bloomRadius: 0.64,
    },
    defaultDeform: {
      taper: 0.03,
      bulge: 0.03,
      sag: 0.02,
      jitter: 0.01,
      yStart: 0.28,
      seed: 17,
    },
    referenceImage: `/api/buildings/${SLUG}/reference`,
    elements,
  };
}

async function main() {
  const targetRoot = process.argv[2] || process.cwd();
  const outDir = path.join(targetRoot, 'buildings', SLUG);
  const texDir = path.join(outDir, 'textures');
  await fs.mkdir(texDir, { recursive: true });

  // Copy bespoke hand-painted textures & reference.jpg from goldshire-inn so goldshire-inn-poly is 100% self-contained
  const srcBuildingDir = path.join(targetRoot, 'buildings', 'goldshire-inn');
  const srcTexDir = path.join(srcBuildingDir, 'textures');
  try {
    const texFiles = await fs.readdir(srcTexDir);
    for (const f of texFiles) {
      if (f.endsWith('.png')) {
        await fs.copyFile(path.join(srcTexDir, f), path.join(texDir, f));
      }
    }
    await fs.copyFile(path.join(srcBuildingDir, 'reference.jpg'), path.join(outDir, 'reference.jpg'));
  } catch (err) {
    console.warn('Warning copying textures/reference:', err.message);
  }

  const bp = buildGoldshireInnPolyBlueprint();
  const bpPath = path.join(outDir, 'blueprint.json');
  await fs.writeFile(bpPath, JSON.stringify(bp, null, 2), 'utf8');
  console.log(`Compiled ${SLUG}: ${bp.elements.length} elements -> ${bpPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
