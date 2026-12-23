import * as THREE from 'three';
import type {
  DormerParams,
  HipRoofParams,
  PitchedRoofParams,
} from '../../types/blueprint';
import { resolveRoofDetail } from '../DetailResolver';
import {
  applyUniformVertexColor,
  applyWorldBoxUVs,
  createArchedOpeningShape,
  createBeveledBox,
  createOpeningFrameGeometry,
  createStyledMesh,
  mergeGeometriesSafe,
  mulberry32,
  sanitizeGeometry,
} from './bevelUtils';
import {
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

/**
 * Helper: builds a turned satin-gold roof finial geometry (base collar + orb + tapered needle).
 */
export function createTurnedGoldFinialGeometry(scale = 1.0): THREE.BufferGeometry {
  const s = Math.max(0.3, scale);
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, 0),
    new THREE.Vector2(0.055 * s, 0),
    new THREE.Vector2(0.062 * s, 0.025 * s),
    new THREE.Vector2(0.036 * s, 0.055 * s),
    new THREE.Vector2(0.022 * s, 0.09 * s),
    new THREE.Vector2(0.048 * s, 0.13 * s),
    new THREE.Vector2(0.052 * s, 0.165 * s),
    new THREE.Vector2(0.035 * s, 0.2 * s),
    new THREE.Vector2(0.014 * s, 0.23 * s),
    new THREE.Vector2(0.024 * s, 0.28 * s),
    new THREE.Vector2(0.009 * s, 0.36 * s),
    new THREE.Vector2(0.001, 0.44 * s),
  ];
  const geo = new THREE.LatheGeometry(pts, 16);
  geo.computeVertexNormals();
  applyWorldBoxUVs(geo, 2.0);
  return sanitizeGeometry(geo);
}

/**
 * Generates a stylized pitched gable roof with:
 * - Thick beveled roof deck slabs & crisp overhanging eaves with rolled cream trim
 * - Overlapping 3D layered beveled shingle courses (adapts to detailLevel via resolveRoofDetail)
 * - Raised rounded ridge beam with segmented cap tiles
 * - Smooth beveled gable walls OR authentic crow-stepped gables with stone coping caps
 * - Optional turned satin-gold end finials
 */
export function buildPitchedRoof(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as PitchedRoofParams;
  const group = new THREE.Group();
  group.name = element.name || 'pitched_roof';

  const roofDetail = resolveRoofDetail(ctx.detailLevel);
  const isZAxis = p.ridgeAxis === 'z';
  const length = Math.max(0.3, isZAxis ? p.depth : p.width);
  const span = Math.max(0.3, isZAxis ? p.width : p.depth);
  const height = Math.max(0.2, p.height);
  const overhang = Math.max(0, p.overhang ?? 0.16);

  const inner = new THREE.Group();
  if (isZAxis) inner.rotation.y = Math.PI / 2;
  group.add(inner);

  const roofMat = resolveElementMaterial(element, ctx, 'roof', {
    isPrimary: true,
    vertexColors: true,
  });
  const trimMat = ctx.materials.getMaterial('trim', {
    customMaterial: ctx.materialOverrides?.trim,
  });
  const gableMat = ctx.materials.getMaterial(p.gableMaterial ?? 'wall', {
    customMaterial: ctx.materialOverrides?.[p.gableMaterial ?? 'wall'],
  });
  const goldMat = ctx.materials.getMaterial('gold', {
    customMaterial: ctx.materialOverrides?.gold,
  });

  const halfSpan = span / 2;
  const slopeAngle = Math.atan2(height, halfSpan);
  const eaveRun = halfSpan + overhang;
  const eaveDrop = overhang * (height / halfSpan);
  const slopeLen = Math.hypot(eaveRun, height + eaveDrop);
  const slabThick = Math.min(0.11, Math.max(0.065, span * 0.045));
  const totalLen = length + overhang * 2;
  const rng = mulberry32(137);

  const roofGeos: THREE.BufferGeometry[] = [];
  const shingleGeos: THREE.BufferGeometry[] = [];
  const trimGeos: THREE.BufferGeometry[] = [];
  const ridgeRoofGeos: THREE.BufferGeometry[] = [];
  const ridgeTrimGeos: THREE.BufferGeometry[] = [];

  // 1. Two thick beveled roof slopes (front +Z and back -Z) + rolled eave trim + overlapping 3D shingle courses
  for (const side of [1, -1]) {
    // Slope center along the roof surface
    const midZ = side * (eaveRun * 0.5);
    const midY = (height - eaveDrop) * 0.5;
    const rotX = side * slopeAngle;

    const deckGeo = createBeveledBox(totalLen, slabThick, slopeLen + 0.04, 0.032, 3);
    // Offset slightly perpendicular down so top surface meets apex cleanly
    deckGeo.translate(0, -slabThick * 0.32, 0);
    deckGeo.rotateX(rotX);
    deckGeo.translate(0, midY, midZ);
    applyUniformVertexColor(deckGeo, 0.92, 0.93, 0.95);
    roofGeos.push(deckGeo);

    // Rolled cream eave trim molding along bottom eave edge (stylized casual accent!)
    const eaveBar = createBeveledBox(totalLen + 0.03, 0.055, 0.065, 0.022, 3);
    eaveBar.rotateX(rotX);
    eaveBar.translate(0, -eaveDrop - 0.015, side * (eaveRun + 0.01));
    trimGeos.push(eaveBar);

    // Bargeboard cream trim along left and right gable rake edges
    for (const endSide of [-1, 1]) {
      const barge = createBeveledBox(0.058, slabThick * 1.08, slopeLen + 0.05, 0.022, 2);
      barge.translate(0, -slabThick * 0.28, 0);
      barge.rotateX(rotX);
      barge.translate(endSide * (totalLen / 2 - 0.01), midY, midZ);
      trimGeos.push(barge);
    }

    // Overlapping 3D layered beveled shingle courses (template-cloned + subMinDetail=30 visibility toggle!)
    if (p.shingles && (ctx.includeSubDetailNodes || roofDetail.showShingles)) {
      const courses = Math.max(
        2,
        Math.round((p.shingleRows ?? 6) * (ctx.detailLevel >= 70 ? 1.0 : 0.65)),
      );
      const courseSpacing = (slopeLen - 0.08) / courses;
      const shingleLen = courseSpacing * 1.24;
      const shingleThick = Math.min(0.038, Math.max(0.022, slabThick * 0.34));
      const approxTileW = ctx.detailLevel >= 70 ? 0.24 : 0.36;
      const cols = Math.max(3, Math.round((totalLen - 0.06) / approxTileW));
      const tilePitchX = (totalLen - 0.08) / cols;
      const tileGap = 0.012;
      const tw = Math.max(0.06, tilePitchX - tileGap);

      // Build ONE canonical beveled shingle tile geometry per slope and clone-transform it
      const baseTileGeo = createBeveledBox(
        tw,
        shingleThick,
        shingleLen,
        Math.min(0.014, shingleThick * 0.4),
        1,
      );
      baseTileGeo.rotateX(side * -0.065);

      for (let r = 0; r < courses; r++) {
        // r = 0 at eave (bottom of slope), r = courses-1 near ridge (top)
        const frac = (r + 0.5) / courses;
        const distFromMid = (0.5 - frac) * (slopeLen - 0.08);
        const courseCount = r % 2 === 1 ? cols - 1 : cols;
        const startX = -((courseCount - 1) * tilePitchX) / 2;

        // Crisp vertical shingle gradient (0.78 -> 1.0) so shingle courses read clearly at 1024px!
        const courseTint = 0.78 + frac * 0.22;

        for (let c = 0; c < courseCount; c++) {
          const tx = startX + c * tilePitchX;
          const tileGeo = baseTileGeo.clone();
          tileGeo.translate(
            tx,
            slabThick * 0.25 + r * 0.0025,
            side * distFromMid,
          );
          tileGeo.rotateX(rotX);
          tileGeo.translate(0, midY, midZ);

          const jitter = (rng() * 2 - 1) * 0.055;
          const v = Math.max(0.7, Math.min(1.0, courseTint + jitter));
          applyUniformVertexColor(tileGeo, v * 0.96, v * 0.98, Math.min(1.0, v * 1.03));
          shingleGeos.push(tileGeo);
        }
      }

      baseTileGeo.dispose();
    }
  }

  // 2. Raised Rounded Ridge Cap (subMinDetail=20 visibility toggle!)
  if (p.ridgeCap && (ctx.includeSubDetailNodes || roofDetail.showRidgeCap)) {
    const ridgeR = Math.min(0.085, Math.max(0.052, span * 0.036));
    const ridgeGeo = createBeveledBox(totalLen + 0.06, ridgeR * 1.45, ridgeR * 1.65, ridgeR * 0.55, 3);
    ridgeGeo.translate(0, height + ridgeR * 0.35, 0);
    applyUniformVertexColor(ridgeGeo, 0.98, 0.99, 1.0);
    ridgeRoofGeos.push(ridgeGeo);

    // Subtle cream accent ridge roll cap right along crest
    const ridgeTrim = createBeveledBox(totalLen + 0.08, ridgeR * 0.65, ridgeR * 0.95, ridgeR * 0.3, 2);
    ridgeTrim.translate(0, height + ridgeR * 0.95, 0);
    ridgeTrimGeos.push(ridgeTrim);
  }

  inner.add(createStyledMesh(mergeGeometriesSafe(roofGeos), roofMat, 'roof_slopes'));
  if (shingleGeos.length > 0) {
    const shingleMesh = createStyledMesh(mergeGeometriesSafe(shingleGeos), roofMat, 'roof_shingles');
    shingleMesh.userData.subMinDetail = 30;
    shingleMesh.visible = roofDetail.showShingles;
    inner.add(shingleMesh);
  }
  if (ridgeRoofGeos.length > 0) {
    const ridgeMesh = createStyledMesh(mergeGeometriesSafe(ridgeRoofGeos), roofMat, 'roof_ridge_cap');
    ridgeMesh.userData.subMinDetail = 20;
    ridgeMesh.visible = roofDetail.showRidgeCap;
    inner.add(ridgeMesh);
  }
  if (ridgeTrimGeos.length > 0) {
    const ridgeTrimMesh = createStyledMesh(mergeGeometriesSafe(ridgeTrimGeos), trimMat, 'roof_ridge_trim');
    ridgeTrimMesh.userData.subMinDetail = 20;
    ridgeTrimMesh.visible = roofDetail.showRidgeCap;
    inner.add(ridgeTrimMesh);
  }
  if (trimGeos.length > 0) {
    inner.add(createStyledMesh(mergeGeometriesSafe(trimGeos), trimMat, 'roof_trim'));
  }

  // 3. Gable End Walls (Standard Beveled Triangular OR Crow-Stepped Gable with Coping Caps!)
  if (p.steppedGable) {
    const steps = Math.max(3, Math.round(p.gableSteps ?? 5));
    const gableThick = Math.min(0.18, Math.max(0.11, length * 0.08));
    const gableGeos: THREE.BufferGeometry[] = [];
    const copingGeos: THREE.BufferGeometry[] = [];
    const halfSteps = Math.ceil(steps / 2);
    const stepW = span / steps;

    for (const endSide of [-1, 1]) {
      const gx = endSide * (length / 2 + overhang * 0.25);

      for (let i = 0; i < steps; i++) {
        // Symmetric pyramid index: 0 at outer eaves, rising to apex in center
        const distFromEdge = Math.min(i, steps - 1 - i);
        const frac = (distFromEdge + 1) / halfSteps;
        const stepH = Math.max(0.24, height * frac + 0.16);
        const cz = -span / 2 + (i + 0.5) * stepW;

        const blockGeo = createBeveledBox(
          gableThick,
          stepH,
          stepW + 0.02,
          Math.min(0.024, gableThick * 0.2),
          3,
        );
        blockGeo.translate(gx, stepH / 2, cz);
        gableGeos.push(blockGeo);

        // Overhanging beveled stone/trim coping cap atop every crow step
        const capH = 0.055;
        const capGeo = createBeveledBox(
          gableThick + 0.065,
          capH,
          stepW + 0.055,
          0.02,
          3,
        );
        capGeo.translate(gx, stepH + capH * 0.35, cz);
        copingGeos.push(capGeo);
      }
    }

    inner.add(createStyledMesh(mergeGeometriesSafe(gableGeos), gableMat, 'stepped_gables'));
    inner.add(createStyledMesh(mergeGeometriesSafe(copingGeos), trimMat, 'stepped_gable_copings'));
  } else {
    // Clean beveled triangular gable end walls recessed slightly beneath overhangs
    const triShape = new THREE.Shape();
    triShape.moveTo(-halfSpan + 0.02, 0);
    triShape.lineTo(halfSpan - 0.02, 0);
    triShape.lineTo(0, height - 0.02);
    triShape.closePath();

    const gableDepth = Math.min(0.14, length * 0.12);
    const gableGeos: THREE.BufferGeometry[] = [];

    for (const endSide of [-1, 1]) {
      const triGeo = new THREE.ExtrudeGeometry(triShape, {
        depth: gableDepth,
        bevelEnabled: true,
        bevelThickness: 0.02,
        bevelSize: 0.018,
        bevelSegments: 2,
      });
      triGeo.translate(0, 0, -gableDepth / 2);
      triGeo.rotateY(Math.PI / 2);
      triGeo.translate(endSide * (length / 2 - gableDepth * 0.45), 0, 0);
      triGeo.computeVertexNormals();
      applyWorldBoxUVs(triGeo);
      gableGeos.push(triGeo);
    }

    inner.add(createStyledMesh(mergeGeometriesSafe(gableGeos), gableMat, 'gable_walls'));
  }

  // 4. Optional Turned Satin-Gold End Finials (subMinDetail=35 visibility toggle!)
  if (p.endFinials && (ctx.includeSubDetailNodes || ctx.detailLevel >= 35)) {
    const finialGeos: THREE.BufferGeometry[] = [];
    const fx = length / 2 + overhang * 0.55;
    for (const endSide of [-1, 1]) {
      const fGeo = createTurnedGoldFinialGeometry(0.85);
      fGeo.translate(endSide * fx, height + 0.07, 0);
      finialGeos.push(fGeo);
    }
    const finialMesh = createStyledMesh(mergeGeometriesSafe(finialGeos), goldMat, 'roof_end_finials');
    finialMesh.userData.subMinDetail = 35;
    finialMesh.visible = ctx.detailLevel >= 35;
    inner.add(finialMesh);
  }

  return group;
}

/**
 * Helper: builds a beveled frustum / hip-prism mesh spanning bottom (bw × bd) at y0
 * to top (tw × td) at y1 with clean outward normals and world box UVs.
 */
function createHipTierGeometry(
  bw: number,
  bd: number,
  tw: number,
  td: number,
  y0: number,
  y1: number,
): THREE.BufferGeometry {
  const bhw = Math.max(0.01, bw / 2);
  const bhd = Math.max(0.01, bd / 2);
  const thw = Math.max(0.004, tw / 2);
  const thd = Math.max(0.004, td / 2);

  // 8 vertices of frustum
  const v = [
    [-bhw, y0, bhd],  // 0 front-left bottom
    [bhw, y0, bhd],   // 1 front-right bottom
    [bhw, y0, -bhd],  // 2 back-right bottom
    [-bhw, y0, -bhd], // 3 back-left bottom
    [-thw, y1, thd],  // 4 front-left top
    [thw, y1, thd],   // 5 front-right top
    [thw, y1, -thd],  // 6 back-right top
    [-thw, y1, -thd], // 7 back-left top
  ];

  const quads: Array<[number, number, number, number]> = [
    [0, 1, 5, 4], // front (+Z)
    [1, 2, 6, 5], // right (+X)
    [2, 3, 7, 6], // back (-Z)
    [3, 0, 4, 7], // left (-X)
    [4, 5, 6, 7], // top (+Y)
    [3, 2, 1, 0], // bottom (-Y)
  ];

  const positions: number[] = [];
  for (const [a, b, c, d] of quads) {
    positions.push(...v[a], ...v[b], ...v[c], ...v[a], ...v[c], ...v[d]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  applyWorldBoxUVs(geo);
  return sanitizeGeometry(geo);
}

/**
 * Generates a stylized hipped / pyramid roof with crisp overhanging eave trim,
 * overlapping 3D layered beveled shingle courses around all 4 slopes, rounded hip ridge rolls,
 * raised ridge cap, and optional gold end finials.
 */
export function buildHipRoof(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as HipRoofParams;
  const group = new THREE.Group();
  group.name = element.name || 'hip_roof';

  const roofDetail = resolveRoofDetail(ctx.detailLevel);
  const w = Math.max(0.35, p.width);
  const d = Math.max(0.35, p.depth);
  const h = Math.max(0.2, p.height);
  const overhang = Math.max(0, p.overhang ?? 0.16);
  const fullW = w + overhang * 2;
  const fullD = d + overhang * 2;
  const defaultRidge = Math.max(0, fullW - fullD);
  const ridgeLen = Math.min(fullW * 0.85, Math.max(0, p.ridgeLength ?? defaultRidge));

  const roofMat = resolveElementMaterial(element, ctx, 'roof', {
    isPrimary: true,
    vertexColors: true,
  });
  const trimMat = ctx.materials.getMaterial('trim', {
    customMaterial: ctx.materialOverrides?.trim,
  });
  const goldMat = ctx.materials.getMaterial('gold', {
    customMaterial: ctx.materialOverrides?.gold,
  });

  const roofGeos: THREE.BufferGeometry[] = [];
  const shingleGeos: THREE.BufferGeometry[] = [];
  const trimGeos: THREE.BufferGeometry[] = [];
  const ridgeRoofGeos: THREE.BufferGeometry[] = [];
  const ridgeTrimGeos: THREE.BufferGeometry[] = [];

  // 1. Overhanging rolled cream eave fascia frame
  const eaveH = Math.min(0.085, Math.max(0.055, h * 0.08));
  const eaveGeo = createBeveledBox(fullW + 0.03, eaveH, fullD + 0.03, 0.028, 3);
  eaveGeo.translate(0, eaveH * 0.35, 0);
  trimGeos.push(eaveGeo);

  // 2. Core hipped roof volume + overlapping layered 3D shingle tiers (subMinDetail=30)
  const buildShingles = p.shingles && (ctx.includeSubDetailNodes || roofDetail.showShingles);
  const tiers = buildShingles
    ? Math.max(2, Math.round((p.shingleRows ?? 5) * (ctx.detailLevel >= 70 ? 1.0 : 0.65)))
    : 1;

  const coreGeo = createHipTierGeometry(
    fullW - 0.04,
    fullD - 0.04,
    Math.max(0.05, ridgeLen),
    0.05,
    eaveH * 0.4,
    h,
  );
  applyUniformVertexColor(coreGeo, 0.9, 0.91, 0.94);
  roofGeos.push(coreGeo);

  const hipShingleGeos: THREE.BufferGeometry[] = [];
  if (buildShingles) {
    const startY = eaveH * 0.55;
    const tierH = (h - startY) / tiers;
    for (let i = 0; i < tiers; i++) {
      const t0 = i / tiers;
      const t1 = (i + 1) / tiers;
      const y0 = startY + i * tierH;
      const y1 = startY + (i + 1) * tierH;
      // Slight bottom flare per tier creates crisp overlapping 3D shingle shadow bands!
      const flare = 0.048 * (1 - t0 * 0.35);
      const bw = THREE.MathUtils.lerp(fullW, Math.max(0.06, ridgeLen), t0) + flare;
      const bd = THREE.MathUtils.lerp(fullD, 0.06, t0) + flare;
      const tw = THREE.MathUtils.lerp(fullW, Math.max(0.05, ridgeLen), t1);
      const td = THREE.MathUtils.lerp(fullD, 0.05, t1);

      const tierGeo = createHipTierGeometry(bw, bd, tw, td, y0, y1);
      const shade = 0.78 + t0 * 0.22;
      applyUniformVertexColor(tierGeo, shade * 0.96, shade * 0.98, Math.min(1.0, shade * 1.03));
      hipShingleGeos.push(tierGeo);
    }
  }

  // 3. Four Beveled Hip Corner Ridge Rolls running from eaves up to ridge ends
  const hipR = Math.min(0.05, Math.max(0.032, Math.min(w, d) * 0.025));
  const corners: Array<[number, number, number]> = [
    [-fullW / 2, fullD / 2, -ridgeLen / 2],
    [fullW / 2, fullD / 2, ridgeLen / 2],
    [fullW / 2, -fullD / 2, ridgeLen / 2],
    [-fullW / 2, -fullD / 2, -ridgeLen / 2],
  ];

  for (const [cx, cz, rx] of corners) {
    const start = new THREE.Vector3(cx, eaveH * 0.65, cz);
    const end = new THREE.Vector3(rx, h + 0.015, 0);
    const dir = new THREE.Vector3().subVectors(end, start);
    const len = dir.length();
    if (len > 0.05) {
      const hipGeo = createBeveledBox(hipR * 1.5, len, hipR * 1.5, hipR * 0.45, 2);
      const q = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        dir.clone().normalize(),
      );
      hipGeo.applyQuaternion(q);
      const mid = start.clone().add(end).multiplyScalar(0.5);
      hipGeo.translate(mid.x, mid.y, mid.z);
      applyUniformVertexColor(hipGeo, 0.97, 0.98, 1.0);
      roofGeos.push(hipGeo);
    }
  }

  group.add(createStyledMesh(mergeGeometriesSafe(roofGeos), roofMat, 'hip_roof_mesh'));
  if (hipShingleGeos.length > 0) {
    const sMesh = createStyledMesh(mergeGeometriesSafe(hipShingleGeos), roofMat, 'hip_roof_shingles');
    sMesh.userData.subMinDetail = 30;
    sMesh.visible = roofDetail.showShingles;
    group.add(sMesh);
  }

  // 4. Raised Rounded Ridge Cap (subMinDetail=20)
  if (p.ridgeCap && (ctx.includeSubDetailNodes || roofDetail.showRidgeCap)) {
    const capW = Math.max(0.14, ridgeLen + 0.1);
    const capGeo = createBeveledBox(capW, 0.085, 0.11, 0.035, 3);
    capGeo.translate(0, h + 0.03, 0);
    applyUniformVertexColor(capGeo, 0.98, 0.99, 1.0);
    const capMesh = createStyledMesh(capGeo, roofMat, 'hip_roof_ridge_cap');
    capMesh.userData.subMinDetail = 20;
    capMesh.visible = roofDetail.showRidgeCap;
    group.add(capMesh);
  }

  group.add(createStyledMesh(mergeGeometriesSafe(trimGeos), trimMat, 'hip_roof_trim'));

  // 5. Optional Gold End Finials (subMinDetail=35)
  if (p.endFinials && (ctx.includeSubDetailNodes || ctx.detailLevel >= 35)) {
    const finialGeos: THREE.BufferGeometry[] = [];
    if (ridgeLen > 0.18) {
      for (const sx of [-1, 1]) {
        const fg = createTurnedGoldFinialGeometry(0.8);
        fg.translate(sx * (ridgeLen / 2), h + 0.06, 0);
        finialGeos.push(fg);
      }
    } else {
      const fg = createTurnedGoldFinialGeometry(0.95);
      fg.translate(0, h + 0.06, 0);
      finialGeos.push(fg);
    }
    const finMesh = createStyledMesh(mergeGeometriesSafe(finialGeos), goldMat, 'hip_roof_finials');
    finMesh.userData.subMinDetail = 35;
    finMesh.visible = ctx.detailLevel >= 35;
    group.add(finMesh);
  }

  return group;
}

/**
 * Generates a standalone selectable stylized roof dormer with:
 * - Beveled plaster dormer cheek body extending cleanly back into the host roof slope
 * - Deeply recessed warm glowing arched/pointed/rect window with molded trim frame & sill
 * - Chunky overhanging mini-gable beveled roof with rolled cream bargeboard trim & mini finial
 */
export function buildDormer(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as DormerParams;
  const group = new THREE.Group();
  group.name = element.name || 'dormer';

  const w = Math.max(0.28, p.width);
  const h = Math.max(0.3, p.height);
  const d = Math.max(0.28, p.depth);
  const pitch = Math.max(0.16, p.roofPitch ?? 0.35);

  const wallMat = ctx.materials.getMaterial('wall', {
    customMaterial: ctx.materialOverrides?.wall,
  });
  const roofMat = resolveElementMaterial(element, ctx, 'roof', {
    isPrimary: true,
    vertexColors: true,
  });
  const trimMat = ctx.materials.getMaterial('trim', {
    customMaterial: ctx.materialOverrides?.trim,
  });
  const glassMat = ctx.materials.getMaterial('glass', {
    customMaterial: ctx.materialOverrides?.glass,
    emissive: p.glowing ? undefined : '#000000',
    emissiveIntensity: p.glowing ? undefined : 0,
  });
  const goldMat = ctx.materials.getMaterial('gold', {
    customMaterial: ctx.materialOverrides?.gold,
  });

  // 1. Beveled dormer cheek body + triangular gable front
  const bodyGeo = createBeveledBox(w, h, d, 0.026, 3);
  bodyGeo.translate(0, h / 2, 0);

  const gableShape = new THREE.Shape();
  gableShape.moveTo(-w / 2 + 0.015, h - 0.01);
  gableShape.lineTo(w / 2 - 0.015, h - 0.01);
  gableShape.lineTo(0, h + pitch - 0.02);
  gableShape.closePath();

  const gableGeo = new THREE.ExtrudeGeometry(gableShape, {
    depth: d - 0.04,
    bevelEnabled: true,
    bevelThickness: 0.016,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  gableGeo.translate(0, 0, -(d - 0.04) / 2);
  gableGeo.computeVertexNormals();
  applyWorldBoxUVs(gableGeo);

  group.add(createStyledMesh(mergeGeometriesSafe([bodyGeo, gableGeo]), wallMat, 'dormer_body'));

  // 2. Recessed Glowing Window on Front (+Z) with 3D Molded Surround & Sill
  const winW = Math.min(w * 0.56, w - 0.14);
  const winH = Math.min(h * 0.64, h - 0.12);
  const winY = Math.max(0.08, (h - winH) * 0.45);
  const frontZ = d / 2;

  const frameW = Math.max(0.026, winW * 0.14);
  const frameDepth = 0.068;
  const frameGeo = createOpeningFrameGeometry(winW, winH, p.windowStyle, frameW, frameDepth, false);
  frameGeo.translate(0, winY, frontZ + frameDepth * 0.18);

  const sillGeo = createBeveledBox(winW + frameW * 2.6, 0.042, frameDepth + 0.055, 0.014, 2);
  sillGeo.translate(0, winY - 0.02, frontZ + frameDepth * 0.28);

  const trimGeos: THREE.BufferGeometry[] = [frameGeo, sillGeo];

  // Recessed glowing glass pane
  const glassShape = createArchedOpeningShape(0, 0, winW + 0.008, winH + 0.008, p.windowStyle, 10);
  const glassGeo = new THREE.ExtrudeGeometry(glassShape, {
    depth: 0.024,
    bevelEnabled: false,
    curveSegments: 10,
  });
  glassGeo.translate(0, winY - 0.002, frontZ - 0.006);
  applyWorldBoxUVs(glassGeo, 2.0);
  group.add(createStyledMesh(glassGeo, glassMat, 'dormer_glass'));

  // Tiny cross mullion at medium/high detail
  if (ctx.detailLevel >= 45 && winW >= 0.18) {
    const vBar = createBeveledBox(0.018, winH - 0.01, 0.022, 0.005, 2);
    vBar.translate(0, winY + winH / 2, frontZ + 0.022);
    const hBar = createBeveledBox(winW - 0.01, 0.018, 0.022, 0.005, 2);
    hBar.translate(0, winY + winH * 0.48, frontZ + 0.022);
    trimGeos.push(vBar, hBar);
  }

  // 3. Delicate Overhanging Mini-Gable Beveled Roof + Slim Rolled Cream Bargeboard Trim
  const ovh = 0.055;
  const halfSpan = w / 2 + ovh;
  const slopeAngle = Math.atan2(pitch, w / 2);
  const eaveDrop = ovh * (pitch / (w / 2));
  const slopeLen = Math.hypot(halfSpan, pitch + eaveDrop);
  const roofDepth = d + ovh * 1.8;
  const slabT = 0.052;

  const roofGeos: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const midX = side * (halfSpan * 0.5);
    const midY = h + (pitch - eaveDrop) * 0.5;
    const rotZ = -side * slopeAngle;

    const slopeGeo = createBeveledBox(slopeLen + 0.024, slabT, roofDepth, 0.02, 3);
    slopeGeo.translate(0, slabT * 0.2, -ovh * 0.15);
    slopeGeo.rotateZ(rotZ);
    slopeGeo.translate(midX, midY, 0);
    applyUniformVertexColor(slopeGeo, 0.9, 0.93, 0.98);
    roofGeos.push(slopeGeo);

    // Front rolled cream bargeboard trim
    const barge = createBeveledBox(slopeLen + 0.03, slabT * 1.06, 0.034, 0.013, 2);
    barge.translate(0, slabT * 0.22, roofDepth / 2 - ovh * 0.15 + 0.004);
    barge.rotateZ(rotZ);
    barge.translate(midX, midY, 0);
    trimGeos.push(barge);
  }

  // Mini rounded ridge cap
  const ridgeCap = createBeveledBox(0.064, 0.058, roofDepth + 0.03, 0.022, 3);
  ridgeCap.translate(0, h + pitch + 0.03, -ovh * 0.15);
  applyUniformVertexColor(ridgeCap, 0.98, 0.99, 1.0);
  roofGeos.push(ridgeCap);

  group.add(createStyledMesh(mergeGeometriesSafe(roofGeos), roofMat, 'dormer_roof'));
  group.add(createStyledMesh(mergeGeometriesSafe(trimGeos), trimMat, 'dormer_trim'));

  // 4. Optional Mini Gold Finial at Dormer Gable Peak
  if (p.finial && ctx.detailLevel >= 40) {
    const finGeo = createTurnedGoldFinialGeometry(0.55);
    finGeo.translate(0, h + pitch + 0.065, d / 2 + ovh * 0.45);
    group.add(createStyledMesh(finGeo, goldMat, 'dormer_finial'));
  }

  return group;
}
