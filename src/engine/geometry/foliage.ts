import * as THREE from 'three';
import type {
  FlowerBedParams,
  StylizedBushParams,
  StylizedTreeParams,
} from '../../types/blueprint';
import {
  applyRadialOutwardNormals,
  applyUniformVertexColor,
  applyVerticalVertexGradient,
  applyWorldBoxUVs,
  createBeveledBox,
  createStyledMesh,
  mergeGeometriesSafe,
  mulberry32,
  sanitizeGeometry,
} from './bevelUtils';
import {
  getPaletteHex,
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

export interface GrassTuftPlacement {
  x: number;
  y: number;
  z: number;
  scale?: number;
  leanOutX?: number;
  leanOutZ?: number;
}

export interface CanopyLobeSpec {
  cx: number;
  cy: number;
  cz: number;
  rx: number;
  ry: number;
  rz: number;
}

/**
 * Builds a single solid watertight 3D stylized leaf diamond/teardrop sprig (8 triangles, 0 backface holes!)
 * oriented along +Y (length) with width along ±X and thickness/cup along ±Z.
 * Pushes non-indexed positions, normals, uvs, and vertex colors directly into flat arrays
 * for ultra-fast single-draw-call merging.
 */
function appendLeafSprig(
  posOut: number[],
  normOut: number[],
  uvOut: number[],
  colOut: number[],
  origin: THREE.Vector3,
  quat: THREE.Quaternion,
  length: number,
  width: number,
  thickness: number,
  centroid: THREE.Vector3,
  radialBlend: number,
  baseColor: THREE.Color,
  tipColor: THREE.Color,
): void {
  const hw = width * 0.5;
  const ht = thickness * 0.5;
  const midY = length * 0.44;
  // 6 vertices of a gently cupped 3D stylized diamond leaf
  const localVerts = [
    new THREE.Vector3(0, 0, 0), // 0: stem base
    new THREE.Vector3(-hw, midY, ht * 0.35), // 1: left wing
    new THREE.Vector3(hw, midY, ht * 0.35), // 2: right wing
    new THREE.Vector3(0, midY * 0.96, ht * 1.15), // 3: upper midrib ridge
    new THREE.Vector3(0, midY * 0.96, -ht * 0.9), // 4: lower keel ridge
    new THREE.Vector3(0, length, -ht * 0.25), // 5: tapered leaf tip (gently arched)
  ];
  const vFrac = [0.0, 0.52, 0.52, 0.58, 0.35, 1.0];

  const worldVerts = localVerts.map((lv) => lv.applyQuaternion(quat).add(origin));

  // 8 CCW outward-facing triangles forming a solid plump stylized leaf diamond
  const tris: [number, number, number][] = [
    [0, 2, 3],
    [0, 3, 1],
    [3, 2, 5],
    [3, 5, 1],
    [0, 4, 2],
    [0, 1, 4],
    [4, 5, 2],
    [4, 1, 5],
  ];

  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const faceN = new THREE.Vector3();
  const radN = new THREE.Vector3();
  const finN = new THREE.Vector3();
  const tmpCol = new THREE.Color();

  for (let t = 0; t < tris.length; t++) {
    const [ia, ib, ic] = tris[t];
    const va = worldVerts[ia];
    const vb = worldVerts[ib];
    const vc = worldVerts[ic];

    ab.subVectors(vb, va);
    ac.subVectors(vc, va);
    faceN.crossVectors(ab, ac);
    if (faceN.lengthSq() > 1e-10) {
      faceN.normalize();
    } else {
      faceN.set(0, 1, 0);
    }

    const idxs = [ia, ib, ic];
    for (let k = 0; k < 3; k++) {
      const idx = idxs[k];
      const v = worldVerts[idx];
      posOut.push(v.x, v.y, v.z);

      radN.set(v.x - centroid.x, v.y - centroid.y + 0.16, v.z - centroid.z);
      if (radN.lengthSq() > 1e-8) {
        radN.normalize();
      } else {
        radN.set(0, 1, 0);
      }
      finN.copy(faceN).lerp(radN, radialBlend);
      if (finN.lengthSq() > 1e-8) finN.normalize();
      else finN.set(0, 1, 0);
      normOut.push(finN.x, finN.y, finN.z);

      uvOut.push(v.x * 1.6, v.y * 1.6);

      const f = vFrac[idx];
      tmpCol.copy(baseColor).lerp(tipColor, f);
      colOut.push(
        Math.max(0, Math.min(1, tmpCol.r)),
        Math.max(0, Math.min(1, tmpCol.g)),
        Math.max(0, Math.min(1, tmpCol.b)),
      );
    }
  }
}

/**
 * Generates a single merged 3D stylized leaf-cluster "particle" BufferGeometry scattered
 * cleanly across a canopy's lobes. Gives trees and bushes lush hand-painted leaf silhouettes
 * with crisp individual leaf facets and zero alpha-cutout artifacts!
 */
export function createLeafClusterParticlesGeometry(
  lobes: readonly CanopyLobeSpec[],
  centroid: THREE.Vector3,
  minY: number,
  maxY: number,
  shape: 'round' | 'layered' | 'cypress' | 'branching' | 'bush',
  rng: () => number,
  options: {
    density?: number;
    bottomColor: THREE.Color;
    midColor: THREE.Color;
    topColor: THREE.Color;
    baseScale: number;
  },
): THREE.BufferGeometry {
  const density = Math.max(0.2, Math.min(2.5, options.density ?? 1.0));
  const spanY = Math.max(0.05, maxY - minY);
  const posOut: number[] = [];
  const normOut: number[] = [];
  const uvOut: number[] = [];
  const colOut: number[] = [];

  const targetTotal = Math.round(
    (shape === 'cypress'
      ? 92
      : shape === 'bush'
        ? 64
        : shape === 'branching'
          ? 210
          : shape === 'layered'
            ? 126
            : 118) * density,
  );
  const perLobe = Math.max(10, Math.ceil(targetTotal / Math.max(1, lobes.length)));

  const upAxis = new THREE.Vector3(0, 1, 0);
  const outDir = new THREE.Vector3();
  const leafDir = new THREE.Vector3();
  const origin = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const spinQuat = new THREE.Quaternion();
  const leafBase = new THREE.Color();
  const leafTip = new THREE.Color();

  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  for (let lIdx = 0; lIdx < lobes.length; lIdx++) {
    const lobe = lobes[lIdx];
    const count = perLobe;
    const phase = rng() * Math.PI * 2;

    for (let i = 0; i < count; i++) {
      // Fibonacci sphere distribution on lobe surface with organic jitter
      const u = (i + 0.5) / count;
      const yUnit = shape === 'bush' ? 1 - u * 1.45 : 1 - u * 1.88;
      if (yUnit < -0.78) continue;
      const rRing = Math.sqrt(Math.max(0, 1 - yUnit * yUnit));
      const theta = phase + i * goldenAngle + (rng() - 0.5) * 0.45;

      const nx = Math.cos(theta) * rRing;
      const ny = yUnit;
      const nz = Math.sin(theta) * rRing;

      // Seat leaf base slightly inside lobe surface so zero floating gaps appear
      const seat = 0.87 + rng() * 0.1;
      origin.set(
        lobe.cx + nx * lobe.rx * seat,
        lobe.cy + ny * lobe.ry * seat,
        lobe.cz + nz * lobe.rz * seat,
      );
      if (origin.y < minY + 0.015) continue;

      // Skip deeply buried interior leaves (only keep outer canopy shell!)
      let buried = false;
      for (let oIdx = 0; oIdx < lobes.length; oIdx++) {
        if (oIdx === lIdx) continue;
        const ob = lobes[oIdx];
        const dx = (origin.x - ob.cx) / (ob.rx * 0.84);
        const dy = (origin.y - ob.cy) / (ob.ry * 0.84);
        const dz = (origin.z - ob.cz) / (ob.rz * 0.84);
        if (dx * dx + dy * dy + dz * dz < 0.88) {
          buried = true;
          break;
        }
      }
      if (buried) continue;

      const hFrac = Math.max(0, Math.min(1, (origin.y - minY) / spanY));

      outDir.set(
        origin.x - centroid.x,
        origin.y - centroid.y,
        origin.z - centroid.z,
      );
      if (outDir.lengthSq() > 1e-6) outDir.normalize();
      else outDir.set(0, 1, 0);

      let leafLen: number;
      let leafW: number;
      let leafT: number;

      if (shape === 'cypress') {
        // Tall upright painterly cypress frond tufts sweeping upward along the flame silhouette!
        const taper = 1.0 - hFrac * 0.42;
        leafLen = options.baseScale * (0.64 + rng() * 0.34) * taper;
        leafW = leafLen * (0.44 + rng() * 0.14);
        leafT = leafW * 0.48;
        leafDir
          .set(outDir.x * 0.42, 0.92 + hFrac * 0.38, outDir.z * 0.42)
          .normalize();
      } else if (shape === 'bush') {
        // Broad, plush cupped leaf clusters hugging the bush dome (organic painterly tufts, never spiky!)
        leafLen = options.baseScale * (0.34 + rng() * 0.18);
        leafW = leafLen * (0.94 + rng() * 0.24);
        leafT = leafW * 0.5;
        // Blend tangentially upward so leaves shingle smoothly over the bush surface
        leafDir
          .set(
            outDir.x * 0.45 + (rng() - 0.5) * 0.4,
            Math.max(0.32, outDir.y * 0.55 + 0.65),
            outDir.z * 0.45 + (rng() - 0.5) * 0.4,
          )
          .normalize();
      } else {
        // Round / Layered / Branching trees: plush shingled stylized diamond-petal leaf clusters hugging the crown!
        const scaleMult = shape === 'branching' ? 0.78 : 1.0;
        leafLen = options.baseScale * scaleMult * (0.28 + rng() * 0.16) * (0.88 + hFrac * 0.22);
        leafW = leafLen * (1.02 + rng() * 0.24);
        leafT = leafW * 0.48;
        leafDir
          .set(
            outDir.x * 0.48 + (rng() - 0.5) * 0.42,
            outDir.y * 0.52 + 0.68 + (rng() - 0.5) * 0.22,
            outDir.z * 0.48 + (rng() - 0.5) * 0.42,
          )
          .normalize();
      }

      quat.setFromUnitVectors(upAxis, leafDir);
      // Roll leaf naturally around its outward stem axis so facets face camera nicely
      spinQuat.setFromAxisAngle(upAxis, rng() * Math.PI * 2);
      quat.multiply(spinQuat);

      // Vertical ramp + per-leaf painterly warm/cool gouache jitter
      const jitter = (rng() * 2 - 1) * 0.085;
      const warmShift = (rng() * 2 - 1) * 0.045;
      if (hFrac < 0.5) {
        leafBase.copy(options.bottomColor).lerp(options.midColor, hFrac * 2);
      } else {
        leafBase.copy(options.midColor).lerp(options.topColor, (hFrac - 0.5) * 2);
      }
      leafBase.r = Math.max(0.1, Math.min(1, leafBase.r + jitter + warmShift));
      leafBase.g = Math.max(0.1, Math.min(1, leafBase.g + jitter + warmShift * 0.4));
      leafBase.b = Math.max(0.1, Math.min(1, leafBase.b + jitter - warmShift * 0.7));

      // Leaf tip catches warmer sunlight than leaf root!
      leafTip
        .copy(leafBase)
        .lerp(options.topColor, 0.36 + hFrac * 0.24);
      leafTip.r = Math.min(1, leafTip.r * 1.07);
      leafTip.g = Math.min(1, leafTip.g * 1.05);

      appendLeafSprig(
        posOut,
        normOut,
        uvOut,
        colOut,
        origin,
        quat,
        leafLen,
        leafW,
        leafT,
        centroid,
        shape === 'cypress' ? 0.56 : 0.62,
        leafBase,
        leafTip,
      );
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(posOut, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normOut, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvOut, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colOut, 3));
  return sanitizeGeometry(geo);
}

/**
 * Reusable 3D stylized grass-blade tuft generator!
 * Scatters clustered 3-5 curved tapered 3D solid grass blades per tuft point into ONE
 * single draw-call BufferGeometry (`vertexColors: true`), giving floating islands,
 * castle lawns, garden terraces, tree bases, and flower beds crisp tactile grass particles!
 */
export function createGrassTuftsGeometry(
  placements: readonly GrassTuftPlacement[],
  rng: () => number,
  options: {
    bladeHeight?: number;
    bladeWidth?: number;
    bladesPerTuft?: number;
    rootColor?: THREE.Color;
    midColor?: THREE.Color;
    tipColor?: THREE.Color;
  } = {},
): THREE.BufferGeometry {
  const baseH = options.bladeHeight ?? 0.13;
  const baseW = options.bladeWidth ?? 0.036;
  const minBlades = Math.max(2, (options.bladesPerTuft ?? 4) - 1);
  const maxBlades = Math.max(minBlades, (options.bladesPerTuft ?? 4) + 1);

  const rootCol = options.rootColor ?? new THREE.Color(0.56, 0.68, 0.48);
  const midCol = options.midColor ?? new THREE.Color(0.88, 0.96, 0.78);
  const tipCol = options.tipColor ?? new THREE.Color(1.0, 1.0, 0.74);

  const posOut: number[] = [];
  const normOut: number[] = [];
  const uvOut: number[] = [];
  const colOut: number[] = [];

  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const faceN = new THREE.Vector3();
  const softUp = new THREE.Vector3(0, 1, 0);
  const finN = new THREE.Vector3();

  for (let pIdx = 0; pIdx < placements.length; pIdx++) {
    const p = placements[pIdx];
    const scale = p.scale ?? 1.0;
    const nBlades = minBlades + Math.floor(rng() * (maxBlades - minBlades + 1));
    const startAng = rng() * Math.PI * 2;
    const tuftShade = 0.92 + rng() * 0.16;

    for (let b = 0; b < nBlades; b++) {
      const ang = startAng + (b / nBlades) * Math.PI * 2 + (rng() - 0.5) * 0.55;
      const h = baseH * scale * (0.72 + rng() * 0.58);
      const w = baseW * scale * (0.8 + rng() * 0.35);
      const thick = w * 0.42;

      // Slight radial spread at root + graceful outward tip arc
      const spreadR = w * (0.45 + rng() * 0.75);
      const dirX = Math.cos(ang);
      const dirZ = Math.sin(ang);
      const perpX = -dirZ;
      const perpZ = dirX;

      const leanAmt = h * (0.28 + rng() * 0.34);
      const outBiasX = (p.leanOutX ?? 0) * h * 0.45;
      const outBiasZ = (p.leanOutZ ?? 0) * h * 0.45;

      const rx = p.x + dirX * spreadR;
      const ry = p.y - 0.015; // Seat cleanly into turf
      const rz = p.z + dirZ * spreadR;

      const mx = rx + dirX * (leanAmt * 0.42) + outBiasX * 0.42;
      const my = ry + h * 0.55;
      const mz = rz + dirZ * (leanAmt * 0.42) + outBiasZ * 0.42;

      const tx = rx + dirX * leanAmt + outBiasX;
      const ty = ry + h;
      const tz = rz + dirZ * leanAmt + outBiasZ;

      const hw0 = w * 0.5;
      const hw1 = w * 0.3;
      const ht0 = thick * 0.5;
      const ht1 = thick * 0.32;

      // 7-vertex solid curved triangular-prism grass blade tapering to a crisp tip (0 backface holes!)
      const verts: [number, number, number][] = [
        [rx - perpX * hw0, ry, rz - perpZ * hw0], // 0: base left
        [rx + perpX * hw0, ry, rz + perpZ * hw0], // 1: base right
        [rx - dirX * ht0, ry, rz - dirZ * ht0], // 2: base spine back
        [mx - perpX * hw1, my, mz - perpZ * hw1], // 3: mid left
        [mx + perpX * hw1, my, mz + perpZ * hw1], // 4: mid right
        [mx - dirX * ht1, my, mz - dirZ * ht1], // 5: mid spine back
        [tx, ty, tz], // 6: sharp sunlit blade tip
      ];
      const vCols = [rootCol, rootCol, rootCol, midCol, midCol, midCol, tipCol];

      // 9 outward triangles covering lower prism + upper pointed tip pyramid
      const tris: [number, number, number][] = [
        [0, 1, 4],
        [0, 4, 3],
        [1, 2, 5],
        [1, 5, 4],
        [2, 0, 3],
        [2, 3, 5],
        [3, 4, 6],
        [4, 5, 6],
        [5, 3, 6],
      ];

      for (let t = 0; t < tris.length; t++) {
        const [ia, ib, ic] = tris[t];
        const va = verts[ia];
        const vb = verts[ib];
        const vc = verts[ic];

        ab.set(vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]);
        ac.set(vc[0] - va[0], vc[1] - va[1], vc[2] - va[2]);
        faceN.crossVectors(ab, ac);
        if (faceN.lengthSq() > 1e-10) faceN.normalize();
        else faceN.set(0, 1, 0);

        // Blend blade normal strongly upward so grass blades catch bright meadow sunlight without dark shadows
        finN.copy(faceN).lerp(softUp, 0.58);
        if (finN.lengthSq() > 1e-8) finN.normalize();
        else finN.set(0, 1, 0);

        const idxs = [ia, ib, ic];
        for (let k = 0; k < 3; k++) {
          const idx = idxs[k];
          const v = verts[idx];
          const c = vCols[idx];
          posOut.push(v[0], v[1], v[2]);
          normOut.push(finN.x, finN.y, finN.z);
          uvOut.push(v[0] * 2.0, v[1] * 2.0);
          colOut.push(
            Math.max(0, Math.min(1, c.r * tuftShade)),
            Math.max(0, Math.min(1, c.g * tuftShade)),
            Math.max(0, Math.min(1, c.b * tuftShade)),
          );
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(posOut, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normOut, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvOut, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colOut, 3));
  return sanitizeGeometry(geo);
}

/**
 * Helper: builds a smooth curved tapered organic tree trunk with gentle flared root buttresses
 * and optional angled upper branch forks tucking seamlessly into the canopy.
 */
function createCurvedTrunkGeometry(
  trunkHeight: number,
  baseRadius: number,
  rng: () => number,
): THREE.BufferGeometry {
  const h = Math.max(0.18, trunkHeight);
  const r0 = Math.max(0.03, baseRadius);
  const leanX = (rng() * 2 - 1) * r0 * 1.1;
  const leanZ = (rng() * 2 - 1) * r0 * 1.1;

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(leanX * 0.4, h * 0.34, leanZ * 0.4),
    new THREE.Vector3(leanX * 0.95, h * 0.7, leanZ * 0.85),
    new THREE.Vector3(leanX * 0.55, h, leanZ * 0.55),
  ]);

  const rings = 12;
  const radialSegs = 12;
  const positions: number[] = [];
  const indices: number[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const frameX = new THREE.Vector3();
  const frameZ = new THREE.Vector3();

  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const center = curve.getPoint(t);
    const tangent = curve.getTangent(t).normalize();

    frameX.set(1, 0, 0);
    if (Math.abs(tangent.dot(frameX)) > 0.9) frameX.set(0, 0, 1);
    frameZ.crossVectors(tangent, frameX).normalize();
    frameX.crossVectors(frameZ, tangent).normalize();
    if (i === 0) {
      frameX.set(1, 0, 0);
      frameZ.set(0, 0, 1);
      center.y = 0;
    }

    const rootFlare = t < 0.25 ? Math.pow(1 - t / 0.25, 2) * 0.65 : 0;
    const taper = THREE.MathUtils.lerp(1.0, 0.42, t);
    const ringR = r0 * (taper + rootFlare);

    for (let j = 0; j <= radialSegs; j++) {
      const ang = (j / radialSegs) * Math.PI * 2;
      const rootFlute = t < 0.3 ? 1 + 0.14 * (1 - t / 0.3) * Math.cos(ang * 4) : 1;
      const rad = ringR * rootFlute;
      const vx = center.x + (Math.cos(ang) * frameX.x + Math.sin(ang) * frameZ.x) * rad;
      const vy = Math.max(0, center.y + (Math.cos(ang) * frameX.y + Math.sin(ang) * frameZ.y) * rad);
      const vz = center.z + (Math.cos(ang) * frameX.z + Math.sin(ang) * frameZ.z) * rad;
      positions.push(vx, vy, vz);
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const trunkGeo = new THREE.BufferGeometry();
  trunkGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  trunkGeo.setIndex(indices);
  trunkGeo.computeVertexNormals();
  applyWorldBoxUVs(trunkGeo, 2.0);
  applyVerticalVertexGradient(
    trunkGeo,
    new THREE.Color(0.76, 0.72, 0.74),
    new THREE.Color(0.92, 0.9, 0.88),
    new THREE.Color(0.98, 0.96, 0.93),
    0,
    h,
  );

  const geos: THREE.BufferGeometry[] = [trunkGeo];
  const branchOrigin = curve.getPoint(0.76);
  const startAng = rng() * Math.PI * 2;
  for (let b = 0; b < 2; b++) {
    const ang = startAng + b * Math.PI * 0.95 + (rng() - 0.5) * 0.4;
    const bLen = h * (0.28 + rng() * 0.12);
    const bGeo = new THREE.CylinderGeometry(r0 * 0.24, r0 * 0.42, bLen, 8);
    bGeo.translate(0, bLen / 2, 0);
    const dir = new THREE.Vector3(
      Math.cos(ang) * 0.52,
      0.85,
      Math.sin(ang) * 0.52,
    ).normalize();
    bGeo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir));
    bGeo.translate(branchOrigin.x, branchOrigin.y, branchOrigin.z);
    applyWorldBoxUVs(bGeo, 2.0);
    applyUniformVertexColor(bGeo, 0.88, 0.86, 0.85);
    geos.push(bGeo);
  }

  return mergeGeometriesSafe(geos);
}

/**
 * Sweeps a watertight tapered tube along a 3D CatmullRomCurve3 using parallel transport
 * frames so curving branches and flared roots never twist or pinch.
 */
function sweepTaperedSplineTube(
  curve: THREE.CatmullRomCurve3,
  rStart: number,
  rEnd: number,
  rings: number,
  radialSegs: number,
  options: {
    rootFlare?: number;
    fluteCount?: number;
    clampMinY?: number;
    capStart?: boolean;
    capEnd?: boolean;
  } = {},
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];

  const tangents: THREE.Vector3[] = [];
  const centers: THREE.Vector3[] = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    centers.push(curve.getPoint(t));
    const tan = curve.getTangent(t);
    if (tan.lengthSq() > 1e-10) tan.normalize();
    else tan.set(0, 1, 0);
    tangents.push(tan);
  }

  // Parallel transport frames along the curve
  const normalVec = new THREE.Vector3(1, 0, 0);
  if (Math.abs(tangents[0].dot(normalVec)) > 0.9) normalVec.set(0, 0, 1);
  const binormalVec = new THREE.Vector3().crossVectors(tangents[0], normalVec).normalize();
  normalVec.crossVectors(binormalVec, tangents[0]).normalize();

  const frameNormals: THREE.Vector3[] = [normalVec.clone()];
  const frameBinormals: THREE.Vector3[] = [binormalVec.clone()];
  const rotQ = new THREE.Quaternion();

  for (let i = 1; i <= rings; i++) {
    rotQ.setFromUnitVectors(tangents[i - 1], tangents[i]);
    const nextN = frameNormals[i - 1].clone().applyQuaternion(rotQ);
    // Re-orthogonalize against tangent
    nextN.addScaledVector(tangents[i], -nextN.dot(tangents[i]));
    if (nextN.lengthSq() > 1e-10) nextN.normalize();
    else nextN.copy(frameNormals[i - 1]);
    const nextB = new THREE.Vector3().crossVectors(tangents[i], nextN).normalize();
    frameNormals.push(nextN);
    frameBinormals.push(nextB);
  }

  const rootFlare = options.rootFlare ?? 0;
  const fluteCount = options.fluteCount ?? 4;
  const minY = options.clampMinY;

  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const c = centers[i];
    const fn = frameNormals[i];
    const fb = frameBinormals[i];
    const flare = rootFlare > 0 && t < 0.28 ? Math.pow(1 - t / 0.28, 2) * rootFlare : 0;
    const baseR = THREE.MathUtils.lerp(rStart, rEnd, Math.pow(t, 0.85)) * (1 + flare);

    for (let j = 0; j <= radialSegs; j++) {
      const ang = (j / radialSegs) * Math.PI * 2;
      const flute =
        rootFlare > 0 && t < 0.32
          ? 1 + 0.16 * (1 - t / 0.32) * Math.cos(ang * fluteCount)
          : 1;
      const rad = Math.max(0.004, baseR * flute);
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const vx = c.x + (ca * fn.x + sa * fb.x) * rad;
      let vy = c.y + (ca * fn.y + sa * fb.y) * rad;
      const vz = c.z + (ca * fn.z + sa * fb.z) * rad;
      if (minY !== undefined && vy < minY) vy = minY;
      positions.push(vx, vy, vz);
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  if (options.capStart) {
    const c0 = centers[0];
    const centerIdx = positions.length / 3;
    positions.push(c0.x, minY !== undefined ? Math.max(minY, c0.y) : c0.y, c0.z);
    for (let j = 0; j < radialSegs; j++) {
      indices.push(centerIdx, j + 1, j);
    }
  }

  if (options.capEnd) {
    const c1 = centers[rings];
    const centerIdx = positions.length / 3;
    positions.push(c1.x, minY !== undefined ? Math.max(minY, c1.y) : c1.y, c1.z);
    const ringBase = rings * stride;
    for (let j = 0; j < radialSegs; j++) {
      indices.push(centerIdx, ringBase + j, ringBase + j + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  applyWorldBoxUVs(geo, 2.0);
  return geo;
}

interface BranchCrownAnchor {
  tip: THREE.Vector3;
  radiusScale: number;
  isSecondary: boolean;
}

/**
 * Builds a multi-branch curved wooden skeleton for `stylized_tree` (`shape: 'branching'`):
 * - Gnarled curved main trunk with fluted collar
 * - Flared surface buttress roots sweeping cleanly to y = 0
 * - Golden-angle arching primary boughs visible beneath the foliage pads
 * - Detail-gated secondary branch forks (`detailLevel >= 45`)
 */
function createBranchingSkeletonGeometry(
  totalH: number,
  trunkH: number,
  baseRadius: number,
  canopyR: number,
  branchCount: number,
  branchSpread: number,
  rootCount: number,
  detailLevel: number,
  rng: () => number,
): { geometry: THREE.BufferGeometry; anchors: BranchCrownAnchor[] } {
  const h = Math.max(0.35, trunkH);
  const r0 = Math.max(0.04, baseRadius);
  const leanX = (rng() * 2 - 1) * r0 * 1.35;
  const leanZ = (rng() * 2 - 1) * r0 * 1.35;

  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(leanX * 0.45, h * 0.34, leanZ * 0.45),
    new THREE.Vector3(leanX * 0.95, h * 0.68, leanZ * 0.9),
    new THREE.Vector3(leanX * 0.72, h, leanZ * 0.72),
  ]);

  const geos: THREE.BufferGeometry[] = [];
  const anchors: BranchCrownAnchor[] = [];

  const mainTrunk = sweepTaperedSplineTube(
    trunkCurve,
    r0 * 1.18,
    r0 * 0.48,
    detailLevel >= 50 ? 14 : 10,
    detailLevel >= 50 ? 12 : 9,
    { rootFlare: 0.65, fluteCount: Math.max(4, rootCount || 4), clampMinY: 0, capStart: true, capEnd: true },
  );
  geos.push(mainTrunk);

  // 1. Flared surface buttress roots sweeping cleanly onto y = 0
  const effectiveRoots = detailLevel >= 35 ? rootCount : Math.min(rootCount, 3);
  const rootStartAng = rng() * Math.PI * 2;
  for (let i = 0; i < effectiveRoots; i++) {
    const ang = rootStartAng + (i / Math.max(1, effectiveRoots)) * Math.PI * 2 + (rng() - 0.5) * 0.42;
    const reach = r0 * (2.5 + rng() * 1.35);
    const rootH = h * (0.20 + rng() * 0.12);
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const sideBend = (rng() - 0.5) * 0.35;
    const rootCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(c * r0 * 0.35, rootH, s * r0 * 0.35),
      new THREE.Vector3(c * reach * 0.48 - s * reach * sideBend * 0.3, rootH * 0.42, s * reach * 0.48 + c * reach * sideBend * 0.3),
      new THREE.Vector3(c * reach * 0.85, r0 * 0.20, s * reach * 0.85),
      new THREE.Vector3(c * reach, r0 * 0.04, s * reach),
    ]);
    geos.push(
      sweepTaperedSplineTube(rootCurve, r0 * 0.50, r0 * 0.14, 7, 7, {
        clampMinY: 0,
        capStart: false,
        capEnd: true,
      }),
    );
  }

  // 2. Central crown leader bough
  const topOrigin = trunkCurve.getPoint(0.92);
  const leaderTip = new THREE.Vector3(
    topOrigin.x + (rng() - 0.5) * canopyR * 0.25,
    Math.min(totalH * 0.84, h + canopyR * 0.62),
    topOrigin.z + (rng() - 0.5) * canopyR * 0.25,
  );
  const leaderCurve = new THREE.CatmullRomCurve3([
    topOrigin.clone(),
    topOrigin.clone().lerp(leaderTip, 0.52).add(new THREE.Vector3((rng() - 0.5) * r0, 0.05 * totalH, (rng() - 0.5) * r0)),
    leaderTip,
  ]);
  geos.push(
    sweepTaperedSplineTube(leaderCurve, r0 * 0.44, r0 * 0.14, 7, 8, {
      clampMinY: 0,
      capEnd: true,
    }),
  );
  anchors.push({ tip: leaderTip, radiusScale: 0.92, isSecondary: false });

  // 3. Golden-angle arching primary boughs + detail-gated secondary forks
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const boughPhase = rng() * Math.PI * 2;
  const includeSubForks = detailLevel >= 45;

  for (let b = 0; b < branchCount; b++) {
    const frac = branchCount > 1 ? b / (branchCount - 1) : 0.5;
    const attachT = THREE.MathUtils.lerp(0.62, 0.96, frac);
    const origin = trunkCurve.getPoint(attachT);
    const ang = boughPhase + b * goldenAngle + (rng() - 0.5) * 0.25;
    const reach = canopyR * (0.68 + branchSpread * 0.68) * (0.86 + rng() * 0.26);
    const rise = totalH * (0.20 + (1 - frac * 0.35) * 0.16) * (0.88 + rng() * 0.24);
    const dirX = Math.cos(ang);
    const dirZ = Math.sin(ang);

    const midPt = new THREE.Vector3(
      origin.x + dirX * reach * 0.52,
      origin.y + rise * 0.62,
      origin.z + dirZ * reach * 0.52,
    );
    const tipPt = new THREE.Vector3(
      origin.x + dirX * reach,
      Math.min(totalH * 0.86, origin.y + rise),
      origin.z + dirZ * reach,
    );

    const boughCurve = new THREE.CatmullRomCurve3([origin.clone(), midPt, tipPt]);
    const bStartR = r0 * THREE.MathUtils.lerp(0.50, 0.34, frac);
    const bEndR = Math.max(0.016, bStartR * 0.30);

    geos.push(
      sweepTaperedSplineTube(
        boughCurve,
        bStartR,
        bEndR,
        detailLevel >= 50 ? 9 : 6,
        detailLevel >= 50 ? 8 : 6,
        { clampMinY: 0, capEnd: true },
      ),
    );
    anchors.push({ tip: tipPt, radiusScale: 0.78 + rng() * 0.22, isSecondary: false });

    if (includeSubForks) {
      for (const side of [-1, 1] as const) {
        const forkOrigin = boughCurve.getPoint(0.48 + (side > 0 ? 0.14 : 0));
        const forkAng = ang + side * (0.58 + rng() * 0.28);
        const forkReach = reach * (0.42 + rng() * 0.14);
        const forkRise = rise * (0.46 + rng() * 0.18);
        const fMid = new THREE.Vector3(
          forkOrigin.x + Math.cos(forkAng) * forkReach * 0.52,
          forkOrigin.y + forkRise * 0.58,
          forkOrigin.z + Math.sin(forkAng) * forkReach * 0.52,
        );
        const fTip = new THREE.Vector3(
          forkOrigin.x + Math.cos(forkAng) * forkReach,
          Math.min(totalH * 0.88, forkOrigin.y + forkRise),
          forkOrigin.z + Math.sin(forkAng) * forkReach,
        );
        const forkCurve = new THREE.CatmullRomCurve3([forkOrigin, fMid, fTip]);
        geos.push(
          sweepTaperedSplineTube(forkCurve, bStartR * 0.48, Math.max(0.012, bEndR * 0.65), 5, 6, {
            clampMinY: 0,
            capEnd: true,
          }),
        );
        anchors.push({ tip: fTip, radiusScale: 0.56 + rng() * 0.16, isSecondary: true });
      }
    }
  }

  const merged = mergeGeometriesSafe(geos);
  merged.computeBoundingBox();
  const bb = merged.boundingBox!;
  // Neutral luminance vertical gradient so both default wood palette AND user wood color overrides look clean
  applyVerticalVertexGradient(
    merged,
    new THREE.Color(0.72, 0.72, 0.72),
    new THREE.Color(0.90, 0.90, 0.90),
    new THREE.Color(0.99, 0.99, 0.99),
    bb.min.y,
    Math.max(bb.min.y + 0.1, bb.max.y),
  );
  return { geometry: merged, anchors };
}

/**
 * Generates a stylized casual game tree (`stylized_tree`) with:
 * - Curved tapered organic trunk with flared root buttresses & branches (or full branching skeleton in `shape: 'branching'`)
 * - Smooth multi-lobed inner canopy core (`name = 'canopy'`) with radial outward normals
 * - Lush scattered 3D stylized leaf-cluster particle cards (`name = 'canopy_leaves'`, O(1) subMinDetail toggle!)
 * - Optional root-collar stylized grass tufts (`name = 'base_grass_tufts'`)
 */
export function buildStylizedTree(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as StylizedTreeParams;
  const group = new THREE.Group();
  group.name = element.name || 'stylized_tree';

  const rng = mulberry32(p.seed ?? 1);
  const totalH = Math.max(0.45, p.height ?? 1.5);
  const shape = p.shape ?? 'round';
  const defaultCanopyR =
    shape === 'cypress'
      ? totalH * 0.22
      : shape === 'branching'
        ? totalH * 0.42
        : shape === 'layered'
          ? totalH * 0.36
          : totalH * 0.34;
  const canopyR = Math.max(0.14, p.canopyRadius ?? defaultCanopyR);
  const trunkR = Math.max(
    0.035,
    p.trunkRadius ?? (shape === 'branching' ? canopyR * 0.22 : canopyR * 0.24),
  );
  const trunkH =
    shape === 'cypress'
      ? totalH * 0.24
      : shape === 'branching'
        ? totalH * 0.56
        : shape === 'layered'
          ? totalH * 0.44
          : totalH * 0.48;

  // 1. Curved Tapered Trunk with Flared Roots (or full branching bough skeleton)
  const woodMat = ctx.materials.getMaterial('wood', {
    colorOverride: p.trunkColor,
    customMaterial: ctx.materialOverrides?.wood,
    vertexColors: true,
  });

  let branchAnchors: BranchCrownAnchor[] = [];
  if (shape === 'branching') {
    const branchCount = Math.max(2, Math.min(8, p.branchCount ?? 5));
    const branchSpread = Math.max(0.25, Math.min(1.2, p.branchSpread ?? 0.72));
    const rootCount = Math.max(0, Math.min(8, p.rootCount ?? 5));
    const built = createBranchingSkeletonGeometry(
      totalH,
      trunkH,
      trunkR,
      canopyR,
      branchCount,
      branchSpread,
      rootCount,
      ctx.detailLevel,
      rng,
    );
    branchAnchors = built.anchors;
    group.add(createStyledMesh(built.geometry, woodMat, 'trunk'));
  } else {
    const trunkGeo = createCurvedTrunkGeometry(trunkH, trunkR, rng);
    group.add(createStyledMesh(trunkGeo, woodMat, 'trunk'));
  }

  // 2. Multi-Lobed Inner Cloud Canopy Core (slightly tucked when leafParticles enabled so leaves pop!)
  const useLeafParticles = p.leafParticles !== false;
  const coreShrink = useLeafParticles ? (shape === 'cypress' ? 0.84 : 0.9) : 1.0;

  const baseLobes = Math.max(3, Math.min(14, p.lobes ?? 7));
  const lobeCount =
    ctx.detailLevel >= 65
      ? baseLobes
      : ctx.detailLevel >= 35
        ? Math.max(3, Math.round(baseLobes * 0.72))
        : Math.max(3, Math.round(baseLobes * 0.5));

  const lobeSpecs: CanopyLobeSpec[] = [];
  const lobeGeos: THREE.BufferGeometry[] = [];
  const wSegs = ctx.detailLevel >= 50 ? 16 : 12;
  const hSegs = ctx.detailLevel >= 50 ? 12 : 9;

  const pushLobe = (
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number,
  ) => {
    lobeSpecs.push({ cx, cy, cz, rx, ry, rz });
    const geo = new THREE.SphereGeometry(1, wSegs, hSegs);
    geo.scale(rx * coreShrink, ry * coreShrink, rz * coreShrink);
    geo.translate(cx, cy, cz);
    applyWorldBoxUVs(geo, 1.5);
    lobeGeos.push(geo);
  };

  let canopyCenterY = trunkH + canopyR * 0.75;

  if (shape === 'branching' && branchAnchors.length > 0) {
    let sumY = 0;
    for (let i = 0; i < branchAnchors.length; i++) {
      const anchor = branchAnchors[i];
      const padR = canopyR * (anchor.isSecondary ? 0.40 : 0.56) * anchor.radiusScale;
      const padH = padR * 0.64;
      const liftY = padH * 0.46; // Keep woody boughs cleanly visible underneath the crown pads!
      const cy = anchor.tip.y + liftY;
      sumY += cy;

      pushLobe(
        anchor.tip.x,
        cy,
        anchor.tip.z,
        padR * 1.18,
        padH,
        padR * 1.14,
      );

      // Add 2 overlapping offset cloudlets on primary boughs so pads read as lush sculpted foliage clouds
      if (!anchor.isSecondary) {
        const baseAng = rng() * Math.PI * 2;
        for (let s = 0; s < 2; s++) {
          const subAng = baseAng + s * Math.PI * 0.92 + (rng() - 0.5) * 0.45;
          const subDist = padR * (0.46 + rng() * 0.16);
          const subR = padR * (0.64 + rng() * 0.14);
          pushLobe(
            anchor.tip.x + Math.cos(subAng) * subDist,
            cy + padH * (s === 0 ? 0.24 : -0.06) + (rng() - 0.5) * padH * 0.12,
            anchor.tip.z + Math.sin(subAng) * subDist,
            subR * 1.12,
            subR * 0.68,
            subR * 1.08,
          );
        }
      }
    }
    canopyCenterY = sumY / branchAnchors.length;
  } else if (shape === 'cypress') {
    const foliageBot = trunkH * 0.65;
    const foliageSpan = Math.max(0.35, totalH - foliageBot);
    const stacks = Math.max(4, lobeCount);
    canopyCenterY = foliageBot + foliageSpan * 0.45;
    for (let i = 0; i < stacks; i++) {
      const t = i / (stacks - 1);
      const env = Math.sin(Math.pow(t, 0.78) * Math.PI * 0.92 + 0.16);
      const r = Math.max(canopyR * 0.24, canopyR * (0.36 + 0.72 * env));
      const ry = r * (1.28 + (1 - t) * 0.25);
      const ox = (rng() * 2 - 1) * r * 0.14;
      const oz = (rng() * 2 - 1) * r * 0.14;
      const cy = foliageBot + t * (foliageSpan - ry * 0.5) + ry * 0.45;
      pushLobe(ox, cy, oz, r, ry, r * (0.92 + rng() * 0.16));
    }
  } else if (shape === 'layered') {
    const botY = trunkH * 0.85;
    const topY = totalH - canopyR * 0.35;
    canopyCenterY = (botY + topY) * 0.5;
    const tiers = [
      { yFrac: 0.12, rScale: 1.05, count: Math.max(3, Math.ceil(lobeCount * 0.5)) },
      { yFrac: 0.52, rScale: 0.82, count: Math.max(2, Math.ceil(lobeCount * 0.35)) },
      { yFrac: 0.88, rScale: 0.58, count: 1 },
    ];
    for (const tier of tiers) {
      const ty = THREE.MathUtils.lerp(botY, topY, tier.yFrac);
      const ringR = tier.count > 1 ? canopyR * tier.rScale * 0.46 : 0;
      const baseAng = rng() * Math.PI * 2;
      for (let i = 0; i < tier.count; i++) {
        const ang = baseAng + (i / tier.count) * Math.PI * 2 + (rng() - 0.5) * 0.35;
        const lr = canopyR * tier.rScale * (0.58 + rng() * 0.16);
        pushLobe(
          Math.cos(ang) * ringR,
          ty + (rng() - 0.5) * lr * 0.16,
          Math.sin(ang) * ringR,
          lr * 1.12,
          lr * 0.78,
          lr * 1.08,
        );
      }
    }
  } else {
    const crownCenterY = Math.max(trunkH + canopyR * 0.36, totalH - canopyR * 0.92);
    canopyCenterY = crownCenterY;

    pushLobe(0, crownCenterY + canopyR * 0.04, 0, canopyR * 0.66, canopyR * 0.62, canopyR * 0.66);

    const ringCount = Math.max(4, lobeCount - 2);
    const startAng = rng() * Math.PI * 2;
    for (let i = 0; i < ringCount; i++) {
      const ang = startAng + (i / ringCount) * Math.PI * 2 + (rng() - 0.5) * 0.28;
      const dist = canopyR * (0.48 + rng() * 0.18);
      const lr = canopyR * (0.44 + rng() * 0.14);
      const dy = (i % 2 === 0 ? -0.14 : 0.08) * canopyR + (rng() - 0.5) * canopyR * 0.12;
      pushLobe(
        Math.cos(ang) * dist,
        crownCenterY + dy,
        Math.sin(ang) * dist,
        lr * (0.96 + rng() * 0.14),
        lr * (0.82 + rng() * 0.16),
        lr * (0.96 + rng() * 0.14),
      );
    }

    const topLobes = Math.max(2, lobeCount - ringCount);
    for (let i = 0; i < topLobes; i++) {
      const ang = startAng + 0.65 + (i / topLobes) * Math.PI * 2;
      const dist = canopyR * (0.16 + rng() * 0.14);
      const lr = canopyR * (0.45 + rng() * 0.12);
      pushLobe(
        Math.cos(ang) * dist,
        crownCenterY + canopyR * (0.36 + rng() * 0.14),
        Math.sin(ang) * dist,
        lr * 1.02,
        lr * 0.86,
        lr * 1.02,
      );
    }
  }

  const canopyGeo = mergeGeometriesSafe(lobeGeos);
  canopyGeo.computeBoundingBox();
  const bbox = canopyGeo.boundingBox!;
  const centroid = new THREE.Vector3();
  bbox.getCenter(centroid);
  centroid.y = THREE.MathUtils.lerp(bbox.min.y, canopyCenterY, 0.78);

  applyRadialOutwardNormals(canopyGeo, centroid, 0.68, 0.14);

  const effectiveFoliageSlot = element.materialSlot ?? 'foliage';
  const hasUserFoliageColor = Boolean(
    element.customMaterial?.color || ctx.materialOverrides?.[effectiveFoliageSlot]?.color,
  );
  const hasExplicitRamp =
    Boolean(p.canopyTipColor || p.canopyShadowColor) && !hasUserFoliageColor;

  let canopyMat: THREE.MeshStandardMaterial;
  let botCol: THREE.Color;
  let midCol: THREE.Color;
  let topCol: THREE.Color;

  if (hasExplicitRamp) {
    const baseHex = p.canopyColor ?? element.colorOverride ?? getPaletteHex(ctx, 'foliage', '#e64539');
    midCol = new THREE.Color(baseHex);
    topCol = p.canopyTipColor
      ? new THREE.Color(p.canopyTipColor)
      : midCol.clone().lerp(new THREE.Color('#ffe89e'), 0.3);
    botCol = p.canopyShadowColor
      ? new THREE.Color(p.canopyShadowColor)
      : midCol.clone().multiply(new THREE.Color(0.46, 0.38, 0.58));

    applyVerticalVertexGradient(canopyGeo, botCol, midCol, topCol, bbox.min.y, bbox.max.y);
    canopyMat = resolveElementMaterial(element, ctx, 'foliage', {
      isPrimary: true,
      colorOverride: '#ffffff',
      vertexColors: true,
    });
  } else if (hasUserFoliageColor) {
    // Pure neutral luminance gradient when user overrides foliage color so custom hues tint faithfully
    botCol = new THREE.Color(0.52, 0.52, 0.52);
    midCol = new THREE.Color(0.86, 0.86, 0.86);
    topCol = new THREE.Color(1.0, 1.0, 1.0);
    applyVerticalVertexGradient(canopyGeo, botCol, midCol, topCol, bbox.min.y, bbox.max.y);
    canopyMat = resolveElementMaterial(element, ctx, 'foliage', {
      isPrimary: true,
      colorOverride: p.canopyColor ?? element.colorOverride,
      vertexColors: true,
    });
  } else {
    botCol = new THREE.Color(0.44, 0.36, 0.56);
    midCol = new THREE.Color(0.86, 0.84, 0.88);
    topCol = new THREE.Color(1.0, 0.99, 0.88);
    applyVerticalVertexGradient(canopyGeo, botCol, midCol, topCol, bbox.min.y, bbox.max.y);
    canopyMat = resolveElementMaterial(element, ctx, 'foliage', {
      isPrimary: true,
      colorOverride: p.canopyColor ?? element.colorOverride,
      vertexColors: true,
    });
  }

  applyWorldBoxUVs(canopyGeo, 1.2);
  group.add(createStyledMesh(canopyGeo, canopyMat, 'canopy'));

  // 3. Tactile 3D Stylized Leaf-Cluster Particles across Canopy Shell
  const includeLeaves = useLeafParticles && (ctx.includeSubDetailNodes || ctx.detailLevel >= 30);
  if (includeLeaves && lobeSpecs.length > 0) {
    const leafGeo = createLeafClusterParticlesGeometry(
      lobeSpecs,
      centroid,
      bbox.min.y,
      bbox.max.y,
      shape,
      rng,
      {
        density: p.leafDensity ?? 1.0,
        bottomColor: botCol,
        midColor: midCol,
        topColor: topCol,
        baseScale: shape === 'cypress' ? Math.max(0.16, canopyR * 1.15) : Math.max(0.18, canopyR * 0.62),
      },
    );
    if (leafGeo.getAttribute('position').count > 0) {
      const leafMesh = createStyledMesh(leafGeo, canopyMat, 'canopy_leaves');
      leafMesh.userData.subMinDetail = 30;
      leafMesh.visible = ctx.detailLevel >= 30;
      group.add(leafMesh);
    }
  }

  // 4. Optional Stylized Grass-Blade Collar at Tree Base
  const includeBaseGrass =
    p.grassTufts !== false && (ctx.includeSubDetailNodes || ctx.detailLevel >= 35);
  if (includeBaseGrass) {
    const grassMat = ctx.materials.getMaterial('grass', {
      customMaterial: ctx.materialOverrides?.grass,
      vertexColors: true,
    });
    const tuftCount = 6;
    const placements: GrassTuftPlacement[] = [];
    for (let i = 0; i < tuftCount; i++) {
      const ang = (i / tuftCount) * Math.PI * 2 + rng() * 0.5;
      const r = trunkR * (1.25 + rng() * 0.9);
      placements.push({
        x: Math.cos(ang) * r,
        y: 0,
        z: Math.sin(ang) * r,
        scale: 0.68 + rng() * 0.35,
        leanOutX: Math.cos(ang) * 0.6,
        leanOutZ: Math.sin(ang) * 0.6,
      });
    }
    const grassGeo = createGrassTuftsGeometry(placements, rng, {
      bladeHeight: Math.min(0.13, totalH * 0.11),
      bladeWidth: 0.028,
      bladesPerTuft: 4,
    });
    const grassMesh = createStyledMesh(grassGeo, grassMat, 'base_grass_tufts');
    grassMesh.userData.subMinDetail = 35;
    grassMesh.visible = ctx.detailLevel >= 35;
    group.add(grassMesh);
  }

  return group;
}

/**
 * Generates a plush multi-lobed stylized shrub (`stylized_bush`) resting on Y=0 with:
 * - Overlapping smooth inner cushion with radially transferred outward normals
 * - Lush scattered 3D leaf-cluster sprigs (`name = 'canopy_leaves'`)
 * - Optional root grass tufts & vibrant rounded stylized blossom clusters
 */
export function buildStylizedBush(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as StylizedBushParams;
  const group = new THREE.Group();
  group.name = element.name || 'stylized_bush';

  const rng = mulberry32(p.seed ?? 1);
  const r = Math.max(0.1, p.radius ?? 0.35);
  const hScale = Math.max(0.35, p.heightScale ?? 0.75);
  const baseLobes = Math.max(2, Math.min(10, p.lobes ?? 5));
  const lobeCount = ctx.detailLevel >= 45 ? baseLobes : Math.max(2, Math.ceil(baseLobes * 0.65));

  const useLeafParticles = p.leafParticles !== false;
  const coreShrink = useLeafParticles ? 0.9 : 1.0;

  const wSegs = ctx.detailLevel >= 50 ? 14 : 11;
  const hSegs = ctx.detailLevel >= 50 ? 11 : 8;
  const lobeSpecs: CanopyLobeSpec[] = [];
  const lobeGeos: THREE.BufferGeometry[] = [];

  const pushLobe = (
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number,
  ) => {
    lobeSpecs.push({ cx, cy, cz, rx, ry, rz });
    const geo = new THREE.SphereGeometry(1, wSegs, hSegs);
    geo.scale(rx * coreShrink, ry * coreShrink, rz * coreShrink);
    geo.translate(cx, cy, cz);
    applyWorldBoxUVs(geo, 1.8);
    lobeGeos.push(geo);
  };

  const mainRy = r * hScale * 0.84;
  pushLobe(0, mainRy * 0.78, 0, r * 0.68, mainRy, r * 0.68);

  const ringCount = Math.max(3, lobeCount - 1);
  const startAng = rng() * Math.PI * 2;
  for (let i = 0; i < ringCount; i++) {
    const ang = startAng + (i / ringCount) * Math.PI * 2 + (rng() - 0.5) * 0.35;
    const dist = r * (0.46 + rng() * 0.16);
    const lr = r * (0.46 + rng() * 0.14);
    const lry = lr * hScale * (0.86 + rng() * 0.18);
    pushLobe(
      Math.cos(ang) * dist,
      lry * 0.72,
      Math.sin(ang) * dist,
      lr,
      lry,
      lr * (0.94 + rng() * 0.12),
    );
  }

  const canopyGeo = mergeGeometriesSafe(lobeGeos);
  canopyGeo.computeBoundingBox();
  const bbox = canopyGeo.boundingBox!;
  let liftY = 0;
  if (bbox.min.y < 0) {
    liftY = -bbox.min.y;
    canopyGeo.translate(0, liftY, 0);
    for (const ls of lobeSpecs) ls.cy += liftY;
    canopyGeo.computeBoundingBox();
  }
  const finalBox = canopyGeo.boundingBox!;
  const centroid = new THREE.Vector3();
  finalBox.getCenter(centroid);
  centroid.y = THREE.MathUtils.lerp(finalBox.min.y, finalBox.max.y, 0.32);

  const botCol = new THREE.Color(0.48, 0.44, 0.58);
  const midCol = new THREE.Color(0.88, 0.91, 0.86);
  const topCol = new THREE.Color(1.0, 1.0, 0.88);

  applyRadialOutwardNormals(canopyGeo, centroid, 0.68, 0.16);
  applyVerticalVertexGradient(canopyGeo, botCol, midCol, topCol, finalBox.min.y, finalBox.max.y);

  const bushMat = resolveElementMaterial(element, ctx, 'grass', {
    isPrimary: true,
    colorOverride: p.color ?? element.colorOverride,
    vertexColors: true,
  });
  group.add(createStyledMesh(canopyGeo, bushMat, 'canopy'));

  // 3D Leaf-Cluster Sprigs bristling over the bush crown
  const includeLeaves = useLeafParticles && (ctx.includeSubDetailNodes || ctx.detailLevel >= 30);
  if (includeLeaves && lobeSpecs.length > 0) {
    const leafGeo = createLeafClusterParticlesGeometry(
      lobeSpecs,
      centroid,
      finalBox.min.y,
      finalBox.max.y,
      'bush',
      rng,
      {
        density: p.leafDensity ?? 1.0,
        bottomColor: botCol,
        midColor: midCol,
        topColor: topCol,
        baseScale: Math.max(0.11, r * 0.54),
      },
    );
    if (leafGeo.getAttribute('position').count > 0) {
      const leafMesh = createStyledMesh(leafGeo, bushMat, 'canopy_leaves');
      leafMesh.userData.subMinDetail = 30;
      leafMesh.visible = ctx.detailLevel >= 30;
      group.add(leafMesh);
    }
  }

  // Optional cute rounded stylized flowers resting on upper sunlit canopy
  if (p.flowers && ctx.detailLevel >= 40) {
    const flowerMat = ctx.materials.getMaterial('accent', {
      colorOverride: p.flowerColor ?? '#ff6b81',
      customMaterial: ctx.materialOverrides?.accent,
    });
    const fCount = Math.max(4, Math.min(9, Math.round(r * 18)));
    const flowerGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < fCount; i++) {
      const ang = rng() * Math.PI * 2;
      const rad = r * (0.28 + rng() * 0.56);
      const fy = THREE.MathUtils.lerp(
        finalBox.max.y * 0.55,
        finalBox.max.y * 0.98,
        1 - (rad / (r * 1.1)) * 0.65,
      );
      const blossom = new THREE.SphereGeometry(Math.max(0.025, r * 0.13), 10, 8);
      blossom.scale(1, 0.72, 1);
      blossom.translate(Math.cos(ang) * rad, fy, Math.sin(ang) * rad);
      applyWorldBoxUVs(blossom);
      flowerGeos.push(blossom);
    }
    group.add(createStyledMesh(mergeGeometriesSafe(flowerGeos), flowerMat, 'bush_flowers'));
  }

  // Optional subtle grass tufts tucking bush base into turf
  const includeBaseGrass =
    p.grassTufts !== false && (ctx.includeSubDetailNodes || ctx.detailLevel >= 40);
  if (includeBaseGrass) {
    const grassMat = ctx.materials.getMaterial('grass', {
      customMaterial: ctx.materialOverrides?.grass,
      vertexColors: true,
    });
    const placements: GrassTuftPlacement[] = [];
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2 + rng() * 0.5;
      const dist = r * (0.82 + rng() * 0.25);
      placements.push({
        x: Math.cos(ang) * dist,
        y: 0,
        z: Math.sin(ang) * dist,
        scale: 0.65 + rng() * 0.3,
        leanOutX: Math.cos(ang) * 0.7,
        leanOutZ: Math.sin(ang) * 0.7,
      });
    }
    const grassGeo = createGrassTuftsGeometry(placements, rng, {
      bladeHeight: Math.min(0.11, r * 0.35),
      bladeWidth: 0.026,
      bladesPerTuft: 3,
    });
    const grassMesh = createStyledMesh(grassGeo, grassMat, 'base_grass_tufts');
    grassMesh.userData.subMinDetail = 40;
    grassMesh.visible = ctx.detailLevel >= 40;
    group.add(grassMesh);
  }

  return group;
}

/**
 * Generates a stylized decorative flower bed (`flower_bed`) with:
 * - Beveled stone/wood planter curb & recessed soil bed
 * - Plush low leafy green cushion + stylized grass blade tufts
 * - Cheerful colorful rounded flower blossoms with golden center buds
 */
export function buildFlowerBed(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as FlowerBedParams;
  const group = new THREE.Group();
  group.name = element.name || 'flower_bed';

  const rng = mulberry32(p.seed ?? 1);
  const w = Math.max(0.35, p.width ?? 0.9);
  const d = Math.max(0.24, p.depth ?? 0.45);
  const h = Math.max(0.1, p.height ?? 0.22);

  const borderSlot = p.borderMaterial ?? 'stone';
  const borderMat = resolveElementMaterial(element, ctx, borderSlot, { isPrimary: true });
  const soilMat = ctx.materials.getMaterial('wood', { colorOverride: '#5a3d2b' });
  const grassMat = ctx.materials.getMaterial('grass', {
    customMaterial: ctx.materialOverrides?.grass,
    vertexColors: true,
  });
  const goldMat = ctx.materials.getMaterial('gold', {
    customMaterial: ctx.materialOverrides?.gold,
  });

  // 1. Beveled Planter Border Curb
  const curbT = Math.min(0.08, Math.min(w, d) * 0.22);
  const curbGeos: THREE.BufferGeometry[] = [];
  for (const sz of [-1, 1]) {
    const rail = createBeveledBox(w, h, curbT, Math.min(0.024, curbT * 0.35), 3);
    rail.translate(0, h / 2, sz * (d / 2 - curbT / 2));
    curbGeos.push(rail);
  }
  const innerD = Math.max(0.08, d - curbT * 1.8);
  for (const sx of [-1, 1]) {
    const rail = createBeveledBox(curbT, h, innerD, Math.min(0.024, curbT * 0.35), 3);
    rail.translate(sx * (w / 2 - curbT / 2), h / 2, 0);
    curbGeos.push(rail);
  }
  group.add(createStyledMesh(mergeGeometriesSafe(curbGeos), borderMat, 'flowerbed_border'));

  const innerW = Math.max(0.12, w - curbT * 1.8);
  const soilGeo = createBeveledBox(innerW, h * 0.78, innerD, 0.018, 2);
  soilGeo.translate(0, (h * 0.78) / 2, 0);
  group.add(createStyledMesh(soilGeo, soilMat, 'flowerbed_soil'));

  // 2. Plush Leafy Cushion inside Planter
  const cushionGeos: THREE.BufferGeometry[] = [];
  const leafCount = Math.max(3, Math.round((innerW * innerD) / 0.045));
  const clampedLeaves = Math.min(10, leafCount);
  for (let i = 0; i < clampedLeaves; i++) {
    const frac = clampedLeaves === 1 ? 0.5 : i / (clampedLeaves - 1);
    const lx = (frac - 0.5) * Math.max(0.05, innerW - 0.12) + (rng() - 0.5) * 0.05;
    const lz = (rng() - 0.5) * Math.max(0.04, innerD - 0.12);
    const lr = Math.min(innerD * 0.48, 0.14) * (0.82 + rng() * 0.28);
    const tuft = new THREE.SphereGeometry(lr, 12, 9);
    tuft.scale(1.15, 0.65, 1.05);
    tuft.translate(lx, h * 0.85, lz);
    applyWorldBoxUVs(tuft);
    cushionGeos.push(tuft);
  }
  const cushionGeo = mergeGeometriesSafe(cushionGeos);
  applyRadialOutwardNormals(cushionGeo, new THREE.Vector3(0, h * 0.6, 0), 0.82, 0.25);
  applyVerticalVertexGradient(
    cushionGeo,
    new THREE.Color(0.65, 0.65, 0.68),
    new THREE.Color(0.92, 0.96, 0.9),
    new THREE.Color(1.0, 1.0, 0.92),
    h * 0.55,
    h + 0.14,
  );
  group.add(createStyledMesh(cushionGeo, grassMat, 'canopy'));

  // Stylized grass/leaf blades poking up through the planter cushion
  const includeTufts = p.grassTufts !== false && (ctx.includeSubDetailNodes || ctx.detailLevel >= 30);
  if (includeTufts) {
    const placements: GrassTuftPlacement[] = [];
    const nTufts = Math.max(6, Math.min(16, Math.round((innerW * innerD) / 0.025)));
    for (let i = 0; i < nTufts; i++) {
      placements.push({
        x: (rng() - 0.5) * Math.max(0.06, innerW - 0.08),
        y: h * 0.86,
        z: (rng() - 0.5) * Math.max(0.04, innerD - 0.08),
        scale: 0.72 + rng() * 0.35,
      });
    }
    const tuftGeo = createGrassTuftsGeometry(placements, rng, {
      bladeHeight: 0.11,
      bladeWidth: 0.024,
      bladesPerTuft: 3,
    });
    const tuftMesh = createStyledMesh(tuftGeo, grassMat, 'grass_blades');
    tuftMesh.userData.subMinDetail = 30;
    tuftMesh.visible = ctx.detailLevel >= 30;
    group.add(tuftMesh);
  }

  // 3. Cheerful Stylized Flower Blossoms with Golden Center Buds
  const colors = p.flowerColors && p.flowerColors.length > 0 ? p.flowerColors : ['#ff6b81', '#ffd166', '#ffffff'];
  const count = Math.max(
    3,
    Math.round((p.density ?? 10) * (ctx.detailLevel >= 60 ? 1 : 0.6)),
  );
  const petalsByColor = new Map<string, THREE.BufferGeometry[]>();
  const centerGeos: THREE.BufferGeometry[] = [];

  for (let i = 0; i < count; i++) {
    const fx = (rng() - 0.5) * Math.max(0.06, innerW - 0.1);
    const fz = (rng() - 0.5) * Math.max(0.04, innerD - 0.1);
    const fy = h + 0.07 + rng() * 0.055;
    const fr = 0.036 + rng() * 0.014;
    const hex = colors[i % colors.length];

    const blossom = new THREE.SphereGeometry(fr, 10, 8);
    blossom.scale(1.15, 0.65, 1.15);
    blossom.translate(fx, fy, fz);
    applyWorldBoxUVs(blossom);

    let bucket = petalsByColor.get(hex);
    if (!bucket) {
      bucket = [];
      petalsByColor.set(hex, bucket);
    }
    bucket.push(blossom);

    const bud = new THREE.SphereGeometry(fr * 0.42, 8, 6);
    bud.translate(fx, fy + fr * 0.45, fz);
    applyWorldBoxUVs(bud);
    centerGeos.push(bud);
  }

  let colorIdx = 0;
  for (const [hex, geos] of petalsByColor.entries()) {
    const fMat = ctx.materials.getMaterial('accent', { colorOverride: hex });
    group.add(createStyledMesh(mergeGeometriesSafe(geos), fMat, `flowers_${colorIdx++}`));
  }
  if (centerGeos.length > 0) {
    group.add(createStyledMesh(mergeGeometriesSafe(centerGeos), goldMat, 'flower_centers'));
  }

  return group;
}
