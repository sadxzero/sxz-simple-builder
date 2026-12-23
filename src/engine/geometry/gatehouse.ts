import * as THREE from 'three';
import type { GatehouseParams } from '../../types/blueprint';
import { resolveRoofDetail } from '../DetailResolver';
import {
  applyUniformVertexColor,
  applyWorldBoxUVs,
  createArchedOpeningShape,
  createBeveledBox,
  createBeveledExtrudedWallPanel,
  createOpeningFrameGeometry,
  createStyledMesh,
  mergeGeometriesSafe,
  mulberry32,
} from './bevelUtils';
import {
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

/**
 * Generates a stylized castle/civic gatehouse (`gatehouse`) facing +Z with:
 * - Deeply carved beveled stone archway tunnel (`ExtrudeGeometry` open-bottom arch)
 * - Chunky molded stone arch surround + projecting sculpted keystone + corner quoins
 * - Deeply recessed planked double timber gate with iron crossbars & brass ring handles
 * - Optional recessed glowing upper arched window
 * - Three top styles: crow-stepped gable with nestled blue shingled roof, crenellated parapet, or pitched roof
 */
export function buildGatehouse(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as GatehouseParams;
  const group = new THREE.Group();
  group.name = element.name || 'gatehouse';

  const w = Math.max(0.7, p.width);
  const h = Math.max(0.9, p.height);
  const d = Math.max(0.45, p.depth);
  const archW = Math.min(w * 0.62, Math.max(0.32, p.archWidth ?? w * 0.48));
  const archH = Math.min(h * 0.66, Math.max(0.45, p.archHeight ?? h * 0.54));
  const recess = Math.min(d * 0.65, Math.max(0.12, p.doorRecess ?? 0.22));

  const wallMat = resolveElementMaterial(element, ctx, 'wall', { isPrimary: true });
  const stoneMat = ctx.materials.getMaterial('stone', {
    customMaterial: ctx.materialOverrides?.stone,
    vertexColors: true,
  });
  const trimMat = ctx.materials.getMaterial('trim', {
    customMaterial: ctx.materialOverrides?.trim,
  });
  const woodMat = ctx.materials.getMaterial('wood', {
    customMaterial: ctx.materialOverrides?.wood,
    vertexColors: true,
  });
  const roofMat = ctx.materials.getMaterial('roof', {
    customMaterial: ctx.materialOverrides?.roof,
    vertexColors: true,
  });
  const glassMat = ctx.materials.getMaterial('glass', {
    customMaterial: ctx.materialOverrides?.glass,
  });
  const goldMat = ctx.materials.getMaterial('gold', {
    customMaterial: ctx.materialOverrides?.gold,
  });

  // Check if there is enough room above the archway for an upper window
  const hasUpperWindow =
    p.upperWindow && h - archH >= 0.48 && ctx.detailLevel >= 35;
  const upperWinW = Math.min(w * 0.28, 0.34);
  const upperWinH = Math.min((h - archH) * 0.48, 0.36);
  const upperWinY = archH + (h - archH - upperWinH) * 0.46;

  // 1. Front Wall with Deeply Carved Arched Portal (+ Optional Upper Window)
  const frontThick = Math.max(0.18, Math.min(recess + 0.04, d * 0.55));
  const frontWindowHoles = hasUpperWindow
    ? [{ cx: 0, bottomY: upperWinY, width: upperWinW, height: upperWinH, style: 'arched' as const }]
    : [];
  const frontPanel = createBeveledExtrudedWallPanel(
    w,
    h,
    frontThick,
    frontWindowHoles,
    0.032,
    [{ cx: 0, width: archW, height: archH, style: 'arched' }],
  );
  frontPanel.translate(0, 0, d / 2 - frontThick / 2);

  // Rear solid mass behind the recessed archway tunnel
  const rearDepth = Math.max(0.16, d - frontThick + 0.04);
  const rearBody = createBeveledBox(w - 0.01, h, rearDepth, 0.032, 3);
  rearBody.translate(0, h / 2, -d / 2 + rearDepth / 2);

  group.add(createStyledMesh(mergeGeometriesSafe([frontPanel, rearBody]), wallMat, 'gatehouse_body'));

  // 2. Molded Beveled Stone Arch Surround + Sculpted Keystone + Flanking Stone Plinth & Quoins
  const stoneGeos: THREE.BufferGeometry[] = [];
  const frameW = Math.max(0.065, Math.min(0.12, archW * 0.16));
  const frameDepth = Math.min(recess + 0.08, frontThick + 0.06);

  const archFrame = createOpeningFrameGeometry(archW, archH, 'arched', frameW, frameDepth, true);
  archFrame.translate(0, 0, d / 2 + 0.025 - frameDepth * 0.25);
  applyUniformVertexColor(archFrame, 0.96, 0.95, 0.93);
  stoneGeos.push(archFrame);

  if (p.hasKeystone) {
    const ks = createBeveledBox(frameW * 1.45, frameW * 1.85, frameDepth * 0.72 + 0.04, 0.018, 3);
    ks.translate(0, archH + frameW * 0.48, d / 2 + 0.04);
    applyUniformVertexColor(ks, 0.99, 0.98, 0.96);
    stoneGeos.push(ks);
  }

  // Stone threshold sill under portal
  const thresh = createBeveledBox(archW + frameW * 2.2, 0.05, recess + 0.14, 0.016, 2);
  thresh.translate(0, 0.025, d / 2 - recess * 0.3);
  applyUniformVertexColor(thresh, 0.92, 0.91, 0.9);
  stoneGeos.push(thresh);

  // Base stone plinth piers flanking the archway
  const pierW = Math.max(0.08, (w - archW) / 2 - frameW * 0.4);
  for (const sx of [-1, 1]) {
    const pier = createBeveledBox(pierW + 0.05, 0.16, d + 0.06, 0.022, 2);
    pier.translate(sx * (w / 2 - pierW / 2 + 0.01), 0.08, 0);
    applyUniformVertexColor(pier, 0.91, 0.9, 0.89);
    stoneGeos.push(pier);
  }

  // Corner quoins at medium/high detail (aligned with getElementDetailBucket >= 35)
  if (ctx.detailLevel >= 35) {
    const rng = mulberry32(317);
    const qCount = Math.max(3, Math.round((h - 0.25) / 0.22));
    const qh = (h - 0.24) / qCount;
    const baseLong = createBeveledBox(0.14, qh - 0.016, 0.095, 0.018, 2);
    const baseShort = createBeveledBox(0.095, qh - 0.016, 0.14, 0.018, 2);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        for (let i = 0; i < qCount; i++) {
          const isLong = i % 2 === 0;
          const qw = isLong ? 0.14 : 0.095;
          const qd = isLong ? 0.095 : 0.14;
          const qGeo = (isLong ? baseLong : baseShort).clone();
          qGeo.translate(
            sx * (w / 2 + 0.02 - qw / 2),
            0.18 + (i + 0.5) * qh,
            sz * (d / 2 + 0.02 - qd / 2),
          );
          const s = 0.94 + (rng() * 2 - 1) * 0.05;
          applyUniformVertexColor(qGeo, s, s * 0.99, s * 0.98);
          stoneGeos.push(qGeo);
        }
      }
    }
    baseLong.dispose();
    baseShort.dispose();
  }

  group.add(createStyledMesh(mergeGeometriesSafe(stoneGeos), stoneMat, 'gatehouse_arch_stone'));

  // 3. Recessed Planked Wooden Double Door
  if (p.hasDoor) {
    const doorZ = d / 2 - recess;
    const doorShape = createArchedOpeningShape(0, 0, archW + 0.03, archH + 0.02, 'arched', 14);
    const doorSlab = new THREE.ExtrudeGeometry(doorShape, {
      depth: 0.055,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.01,
      bevelSegments: 2,
      curveSegments: 12,
    });
    doorSlab.translate(0, 0, doorZ - 0.035);
    applyWorldBoxUVs(doorSlab, 1.5);
    applyUniformVertexColor(doorSlab, 0.93, 0.91, 0.89);

    const woodGeos: THREE.BufferGeometry[] = [doorSlab];
    const plankCount = 6;
    const plankW = (archW - 0.04) / plankCount;
    const plankH = Math.max(0.2, archH - archW * 0.42);
    for (let i = 0; i < plankCount; i++) {
      const px = -archW / 2 + 0.02 + (i + 0.5) * plankW;
      const plank = createBeveledBox(plankW - 0.012, plankH, 0.028, 0.008, 2);
      plank.translate(px, plankH / 2 + 0.04, doorZ + 0.02);
      const s = 0.88 + (i % 2) * 0.09;
      applyUniformVertexColor(plank, s, s * 0.98, s * 0.95);
      woodGeos.push(plank);
    }

    // Center meeting stile & two horizontal brace straps
    const centerBar = createBeveledBox(0.032, archH * 0.88, 0.03, 0.008, 2);
    centerBar.translate(0, archH * 0.44 + 0.03, doorZ + 0.026);
    applyUniformVertexColor(centerBar, 0.8, 0.77, 0.74);
    woodGeos.push(centerBar);

    for (const ry of [plankH * 0.25 + 0.04, plankH * 0.76 + 0.04]) {
      const strap = createBeveledBox(archW - 0.04, 0.052, 0.032, 0.01, 2);
      strap.translate(0, ry, doorZ + 0.03);
      applyUniformVertexColor(strap, 0.78, 0.75, 0.72);
      woodGeos.push(strap);
    }

    group.add(createStyledMesh(mergeGeometriesSafe(woodGeos), woodMat, 'gatehouse_double_door'));

    // Brass ring pull handles
    const ringGeos: THREE.BufferGeometry[] = [];
    for (const sx of [-1, 1]) {
      const ring = new THREE.TorusGeometry(0.028, 0.008, 8, 14);
      ring.translate(sx * 0.062, Math.min(archH * 0.44, 0.46), doorZ + 0.05);
      applyWorldBoxUVs(ring);
      ringGeos.push(ring);
    }
    group.add(createStyledMesh(mergeGeometriesSafe(ringGeos), goldMat, 'gatehouse_handles'));
  }

  // 4. Optional Recessed Upper Arched Glowing Window
  if (hasUpperWindow) {
    const winGroup = new THREE.Group();
    winGroup.name = 'opening_gatehouse_upper_0';
    winGroup.position.set(0, upperWinY, d / 2);

    const wfGeo = createOpeningFrameGeometry(upperWinW, upperWinH, 'arched', 0.034, 0.07, false);
    wfGeo.translate(0, 0, 0.018);
    const sillGeo = createBeveledBox(upperWinW + 0.1, 0.04, 0.1, 0.014, 2);
    sillGeo.translate(0, -0.02, 0.028);
    winGroup.add(createStyledMesh(mergeGeometriesSafe([wfGeo, sillGeo]), trimMat, 'upper_win_frame'));

    const gShape = createArchedOpeningShape(0, 0, upperWinW + 0.01, upperWinH + 0.01, 'arched', 10);
    const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: 0.02, bevelEnabled: false, curveSegments: 10 });
    gGeo.translate(0, -0.003, -0.08);
    applyWorldBoxUVs(gGeo, 2.0);
    winGroup.add(createStyledMesh(gGeo, glassMat, 'upper_win_glass'));

    group.add(winGroup);
  }

  // 5. Top Style: Crow-Stepped Gable, Crenellated Parapet, or Pitched Roof
  const roofDetail = resolveRoofDetail(ctx.detailLevel);
  if (p.topStyle === 'stepped_gable') {
    const gableH = Math.min(0.75, Math.max(0.42, w * 0.46));
    const steps = 5;
    const halfSteps = Math.ceil(steps / 2);
    const stepW = w / steps;
    const wallT = Math.min(0.16, d * 0.24);
    const gableGeos: THREE.BufferGeometry[] = [];
    const capGeos: THREE.BufferGeometry[] = [];

    for (const sz of [-1, 1]) {
      const gz = sz * (d / 2 - wallT / 2 + 0.01);
      for (let i = 0; i < steps; i++) {
        const distFromEdge = Math.min(i, steps - 1 - i);
        const frac = (distFromEdge + 1) / halfSteps;
        const sh = gableH * frac + 0.06;
        const cx = -w / 2 + (i + 0.5) * stepW;

        const blk = createBeveledBox(stepW + 0.015, sh, wallT, 0.022, 2);
        blk.translate(cx, h + sh / 2 - 0.02, gz);
        gableGeos.push(blk);

        const cap = createBeveledBox(stepW + 0.05, 0.05, wallT + 0.055, 0.018, 3);
        cap.translate(cx, h + sh, gz);
        capGeos.push(cap);
      }
    }

    group.add(createStyledMesh(mergeGeometriesSafe(gableGeos), wallMat, 'gatehouse_stepped_gables'));
    group.add(createStyledMesh(mergeGeometriesSafe(capGeos), trimMat, 'gatehouse_step_copings'));

    // Nestled blue pitched shingled roof between front and back stepped gables
    const roofInnerD = Math.max(0.18, d - wallT * 1.6);
    const slopeAngle = Math.atan2(gableH * 0.85, w / 2);
    const slopeLen = Math.hypot(w / 2 + 0.04, gableH * 0.85);
    const roofGeos: THREE.BufferGeometry[] = [];

    for (const sx of [-1, 1]) {
      const slab = createBeveledBox(slopeLen, 0.08, roofInnerD, 0.024, 3);
      slab.rotateZ(-sx * slopeAngle);
      slab.translate(sx * (w * 0.25), h + gableH * 0.42, 0);
      applyUniformVertexColor(slab, 0.93, 0.95, 0.98);
      roofGeos.push(slab);
    }

    if (roofDetail.showRidgeCap) {
      const ridge = createBeveledBox(0.09, 0.08, roofInnerD + 0.04, 0.03, 3);
      ridge.translate(0, h + gableH * 0.86, 0);
      applyUniformVertexColor(ridge, 0.98, 0.99, 1.0);
      roofGeos.push(ridge);
    }
    group.add(createStyledMesh(mergeGeometriesSafe(roofGeos), roofMat, 'gatehouse_roof'));
  } else if (p.topStyle === 'crenellated') {
    // Projecting cornice + ring of beveled merlons around perimeter
    const cornice = createBeveledBox(w + 0.14, 0.09, d + 0.14, 0.026, 3);
    cornice.translate(0, h + 0.03, 0);
    const trimGeos: THREE.BufferGeometry[] = [cornice];
    const merlonGeos: THREE.BufferGeometry[] = [];

    if (ctx.detailLevel >= 35) {
      const mH = 0.2;
      const mD = 0.11;
      const countX = Math.max(3, Math.round(w / 0.28));
      const stepX = (w + 0.06) / countX;
      for (const sz of [-1, 1]) {
        for (let i = 0; i < countX; i++) {
          const mx = -(w + 0.06) / 2 + (i + 0.5) * stepX;
          const m = createBeveledBox(stepX * 0.58, mH, mD, 0.02, 2);
          m.translate(mx, h + 0.07 + mH / 2, sz * (d / 2 + 0.03 - mD / 2));
          merlonGeos.push(m);

          const cap = createBeveledBox(stepX * 0.66, 0.038, mD + 0.03, 0.015, 2);
          cap.translate(mx, h + 0.07 + mH + 0.015, sz * (d / 2 + 0.03 - mD / 2));
          trimGeos.push(cap);
        }
      }
      const countZ = Math.max(2, Math.round(d / 0.3));
      const stepZ = Math.max(0.15, d - 0.16) / countZ;
      for (const sx of [-1, 1]) {
        for (let i = 0; i < countZ; i++) {
          const mz = -(d - 0.16) / 2 + (i + 0.5) * stepZ;
          const m = createBeveledBox(mD, mH, stepZ * 0.55, 0.02, 2);
          m.translate(sx * (w / 2 + 0.03 - mD / 2), h + 0.07 + mH / 2, mz);
          merlonGeos.push(m);
        }
      }
    }

    group.add(createStyledMesh(mergeGeometriesSafe(trimGeos), trimMat, 'gatehouse_cornice'));
    if (merlonGeos.length > 0) {
      group.add(createStyledMesh(mergeGeometriesSafe(merlonGeos), wallMat, 'gatehouse_merlons'));
    }
  } else {
    // 'pitched' roof style
    const roofH = Math.max(0.38, d * 0.55);
    const ovh = 0.12;
    const halfSpan = d / 2 + ovh;
    const slopeAngle = Math.atan2(roofH, d / 2);
    const eaveDrop = ovh * (roofH / (d / 2));
    const slopeLen = Math.hypot(halfSpan, roofH + eaveDrop);
    const roofGeos: THREE.BufferGeometry[] = [];

    for (const sz of [-1, 1]) {
      const slab = createBeveledBox(w + ovh * 2, 0.085, slopeLen + 0.04, 0.026, 3);
      slab.rotateX(sz * slopeAngle);
      slab.translate(0, h + (roofH - eaveDrop) * 0.5, sz * (halfSpan * 0.5));
      applyUniformVertexColor(slab, 0.93, 0.95, 0.98);
      roofGeos.push(slab);
    }
    const ridge = createBeveledBox(w + ovh * 2.2, 0.085, 0.1, 0.03, 3);
    ridge.translate(0, h + roofH + 0.03, 0);
    applyUniformVertexColor(ridge, 0.98, 0.99, 1.0);
    roofGeos.push(ridge);

    group.add(createStyledMesh(mergeGeometriesSafe(roofGeos), roofMat, 'gatehouse_pitched_roof'));
  }

  return group;
}
