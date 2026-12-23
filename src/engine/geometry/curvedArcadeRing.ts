import * as THREE from 'three';
import type { CurvedArcadeRingParams } from '../../types/blueprint';
import {
  applyUniformVertexColor,
  applyWorldBoxUVs,
  createBeveledBox,
  createBeveledExtrudedWallPanel,
  createOpeningFrameGeometry,
  createStyledMesh,
  mergeGeometriesSafe,
  sanitizeGeometry,
} from './bevelUtils';
import {
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

/**
 * Helper: builds a curved arc ring band (full 360° or partial open arc) centered on Y in [y0, y1]
 * spanning radial interval [rIn, rOut], clean outward normals & world UVs.
 */
function createArcRingBandGeometry(
  rIn: number,
  rOut: number,
  y0: number,
  y1: number,
  arcStart: number,
  arcAngle: number,
  segments: number,
): THREE.BufferGeometry {
  const safeRin = Math.max(0.02, Math.min(rIn, rOut - 0.01));
  const safeRout = Math.max(safeRin + 0.01, rOut);
  const segs = Math.max(6, segments);
  const fullCircle = arcAngle >= Math.PI * 2 - 1e-3;

  if (fullCircle) {
    const pts = [
      new THREE.Vector2(safeRin, y0),
      new THREE.Vector2(safeRout, y0),
      new THREE.Vector2(safeRout, y1),
      new THREE.Vector2(safeRin, y1),
      new THREE.Vector2(safeRin, y0),
    ];
    const geo = new THREE.LatheGeometry(pts, segs);
    geo.computeVertexNormals();
    applyWorldBoxUVs(geo, 1.0);
    return sanitizeGeometry(geo);
  }

  // Partial C-arc band using ExtrudeGeometry rotated into XZ plane
  const shape = new THREE.Shape();
  for (let i = 0; i <= segs; i++) {
    const a = arcStart + (i / segs) * arcAngle;
    const x = Math.sin(a) * safeRout;
    const y = Math.cos(a) * safeRout;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  for (let i = segs; i >= 0; i--) {
    const a = arcStart + (i / segs) * arcAngle;
    shape.lineTo(Math.sin(a) * safeRin, Math.cos(a) * safeRin);
  }
  shape.closePath();

  const h = Math.max(0.01, y1 - y0);
  const b = Math.min(0.012, h * 0.25, (safeRout - safeRin) * 0.25);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.005, h - 2 * b),
    bevelEnabled: b >= 0.003,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
    curveSegments: 8,
  });
  // Extrude is in XY -> +Z; rotate so X->X, Y->Z, +Z->+Y
  geo.rotateX(-Math.PI / 2);
  // Note: rotateX(-PI/2) maps (x, y, z) -> (x, z, -y), so invert Z or mirror:
  // Better: map shape (cos(a), sin(a)) carefully so sin(a)->X and cos(a)->Z!
  // Let's rebuild shape cleanly using (x = sin(a), y = -cos(a)) so rotateX(-PI/2) maps y -> -z -> +cos(a)!
  geo.dispose();

  const aligned = new THREE.Shape();
  for (let i = 0; i <= segs; i++) {
    const a = arcStart + (i / segs) * arcAngle;
    const x = Math.sin(a) * safeRout;
    const y = -Math.cos(a) * safeRout;
    if (i === 0) aligned.moveTo(x, y);
    else aligned.lineTo(x, y);
  }
  for (let i = segs; i >= 0; i--) {
    const a = arcStart + (i / segs) * arcAngle;
    aligned.lineTo(Math.sin(a) * safeRin, -Math.cos(a) * safeRin);
  }
  aligned.closePath();

  const out = new THREE.ExtrudeGeometry(aligned, {
    depth: Math.max(0.005, h - 2 * b),
    bevelEnabled: b >= 0.003,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
    curveSegments: 8,
  });
  out.rotateX(-Math.PI / 2);
  out.translate(0, y0 + b, 0);
  out.computeVertexNormals();
  applyWorldBoxUVs(out, 1.0);
  return sanitizeGeometry(out);
}

/**
 * Generates a TRUE 3D curved circular or open-arc arcade / parapet / gallery wall (`curved_arcade_ring`):
 * - Real recessed 3D arched/pointed/rect openings carved into beveled outer wall bays (NEVER flat pasted cards!)
 * - Deep recessed inner backing wall (shadowed dark stone alcove OR glowing crystal/glass gallery!)
 * - Optional open through-colonnade (`openThrough: true`)
 * - Beveled projecting piers/pilasters, continuous molded base plinth, overhanging coping cornice
 * - Optional molded arch trim surrounds (e.g. gold bezels on a crystal crown gallery!)
 * - Optional curved square battlements (`crenellations: true`) with O(1) detail toggling
 */
export function buildCurvedArcadeRing(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as CurvedArcadeRingParams;
  const group = new THREE.Group();
  group.name = element.name || 'curved_arcade_ring';

  const outerR = Math.max(0.22, p.radius ?? 2.0);
  const totalH = Math.max(0.18, p.height ?? 0.48);
  const thickness = Math.max(0.06, Math.min(outerR * 0.72, p.thickness ?? 0.2));
  const innerR = Math.max(0.05, outerR - thickness);
  const arcStart = p.arcStart ?? 0;
  const arcAngle = Math.min(Math.PI * 2, Math.max(0.25, p.arcAngle ?? Math.PI * 2));
  const fullCircle = arcAngle >= Math.PI * 2 - 1e-3;
  const archCount = Math.max(3, Math.min(40, Math.round(p.archCount ?? 18)));

  const plinthH = Math.min(totalH * 0.3, Math.max(0, p.plinthHeight ?? 0.065));
  const corniceH = Math.min(totalH * 0.28, Math.max(0, p.corniceHeight ?? 0.06));
  const bodyY0 = plinthH;
  const bodyH = Math.max(0.1, totalH - plinthH - corniceH);

  const recessD = p.openThrough
    ? thickness
    : Math.max(0.035, Math.min(thickness * 0.72, p.recessDepth ?? 0.11));
  const frontShellMidR = outerR - recessD * 0.5;
  const backOuterR = outerR - recessD;

  const wallMat = resolveElementMaterial(element, ctx, 'wall', {
    isPrimary: true,
    vertexColors: true,
  });

  const trimSlot = p.archTrimSlot ?? 'trim';
  const trimMat = ctx.materials.getMaterial(trimSlot, {
    colorOverride: p.archTrimColor,
    customMaterial: ctx.materialOverrides?.[trimSlot],
  });

  const backingSlot = p.backingSlot ?? (p.glowingBacking ? 'crystal' : 'stone');
  const backingMat = ctx.materials.getMaterial(backingSlot, {
    colorOverride: p.backingColor ?? (p.glowingBacking ? '#f668ec' : '#31273d'),
    customMaterial: p.glowingBacking ? ctx.materialOverrides?.[backingSlot] : undefined,
  });

  const wallGeos: THREE.BufferGeometry[] = [];
  const trimGeos: THREE.BufferGeometry[] = [];

  const ringSegs = Math.max(archCount * 2, 24);

  // 1. Continuous Molded Base Plinth & Overhanging Beveled Coping Cornice
  if (plinthH > 0.008) {
    const plinthGeo = createArcRingBandGeometry(
      Math.max(0.02, innerR - 0.015),
      outerR + 0.022,
      0,
      plinthH + 0.008,
      arcStart,
      arcAngle,
      ringSegs,
    );
    applyUniformVertexColor(plinthGeo, 0.91, 0.9, 0.93);
    wallGeos.push(plinthGeo);
  }
  if (corniceH > 0.008) {
    // Sub-molding + top overhanging beveled coping rim
    const subH = corniceH * 0.38;
    const subGeo = createArcRingBandGeometry(
      Math.max(0.02, innerR - 0.01),
      outerR + 0.018,
      totalH - corniceH - 0.005,
      totalH - corniceH + subH,
      arcStart,
      arcAngle,
      ringSegs,
    );
    applyUniformVertexColor(subGeo, 0.95, 0.94, 0.96);
    wallGeos.push(subGeo);

    const copingGeo = createArcRingBandGeometry(
      Math.max(0.02, innerR - 0.025),
      outerR + 0.036,
      totalH - corniceH + subH * 0.85,
      totalH,
      arcStart,
      arcAngle,
      ringSegs,
    );
    applyUniformVertexColor(copingGeo, 0.99, 0.985, 0.995);
    wallGeos.push(copingGeo);
  }

  // 2. Real Recessed 3D Arched Outer Bays (true carved arch cutouts!)
  const dTheta = arcAngle / archCount;
  // Slightly wider than exact chord so mitered bay edges overlap solidly with zero hairline cracks
  const exactChord = 2 * outerR * Math.sin(dTheta / 2);
  const bayW = exactChord + recessD * Math.tan(dTheta / 2) * 1.15;
  const openW = Math.max(0.06, Math.min(exactChord * 0.82, exactChord * (p.archWidthRatio ?? 0.56)));
  const openH = Math.max(0.07, Math.min(bodyH - 0.04, bodyH * (p.archHeightRatio ?? 0.66)));
  const openBottomY = Math.max(0.02, (bodyH - openH) * 0.22);

  // Build one canonical perforated bay panel using floor-seated arch cutout (`doorCutouts`)
  // so arches ALWAYS carve cleanly all the way down to the plinth regardless of bay height!
  const archTopH = Math.max(0.08, Math.min(bodyH - 0.045, openH + 0.02));
  const templateBay = createBeveledExtrudedWallPanel(
    bayW,
    bodyH + 0.012,
    recessD,
    [],
    Math.min(0.014, recessD * 0.2, (exactChord - openW) * 0.2),
    [
      {
        cx: 0,
        width: openW,
        height: archTopH,
        style: p.archStyle ?? 'arched',
      },
    ],
  );
  applyUniformVertexColor(templateBay, 0.96, 0.955, 0.97);

  // Optional molded arch surround frame (projected cleanly onto front face of each bay)
  const useArchTrim = Boolean(p.archTrimSlot || p.archTrimColor) || p.glowingBacking;
  const frameWidth = Math.max(0.016, Math.min(0.036, (exactChord - openW) * 0.28));
  const templateFrame = useArchTrim
    ? createOpeningFrameGeometry(
        openW,
        archTopH,
        p.archStyle ?? 'arched',
        frameWidth,
        Math.min(0.055, recessD * 0.55),
        true,
      )
    : null;

  for (let i = 0; i < archCount; i++) {
    const midAng = arcStart + (i + 0.5) * dTheta;
    const panel = templateBay.clone();
    panel.rotateY(midAng);
    panel.translate(
      Math.sin(midAng) * frontShellMidR,
      bodyY0 - 0.005,
      Math.cos(midAng) * frontShellMidR,
    );
    wallGeos.push(panel);

    if (templateFrame) {
      const frame = templateFrame.clone();
      const frameR = outerR + 0.006;
      frame.rotateY(midAng);
      frame.translate(
        Math.sin(midAng) * frameR,
        bodyY0 - 0.002,
        Math.cos(midAng) * frameR,
      );
      trimGeos.push(frame);
    }
  }
  templateBay.dispose();
  templateFrame?.dispose();

  // 3. Beveled Projecting Piers / Pilasters between Arched Bays
  if (p.pilasters !== false) {
    const pilW = Math.max(0.032, Math.min(0.11, (exactChord - openW) * 0.52));
    const pilD = Math.max(0.032, Math.min(0.085, recessD * 0.62));
    const pilCount = fullCircle ? archCount : archCount + 1;
    const pilTemplate = createBeveledBox(pilW, bodyH + 0.02, pilD, Math.min(0.014, pilW * 0.28), 2);
    applyUniformVertexColor(pilTemplate, 0.99, 0.985, 1.0);

    for (let i = 0; i < pilCount; i++) {
      const ang = arcStart + i * dTheta;
      const pil = pilTemplate.clone();
      pil.rotateY(ang);
      pil.translate(
        Math.sin(ang) * (outerR - pilD * 0.22),
        bodyY0 + bodyH * 0.5,
        Math.cos(ang) * (outerR - pilD * 0.22),
      );
      wallGeos.push(pil);
    }
    pilTemplate.dispose();
  }

  group.add(createStyledMesh(mergeGeometriesSafe(wallGeos), wallMat, 'arcade_wall'));

  if (trimGeos.length > 0) {
    const trimMesh = createStyledMesh(mergeGeometriesSafe(trimGeos), trimMat, 'arcade_trim');
    trimMesh.userData.subMinDetail = 30;
    trimMesh.visible = ctx.detailLevel >= 30;
    group.add(trimMesh);
  }

  // 4. Deep Recessed Inner Backing Wall (creates genuine vaulted dark alcoves OR glowing crystal windows!)
  if (!p.openThrough) {
    const backRIn = Math.max(0.02, innerR);
    const backROut = Math.max(backRIn + 0.02, backOuterR + 0.012);
    const backingGeo = createArcRingBandGeometry(
      backRIn,
      backROut,
      bodyY0 * 0.85,
      totalH - corniceH * 0.6,
      arcStart,
      arcAngle,
      ringSegs,
    );
    group.add(createStyledMesh(backingGeo, backingMat, 'arcade_backing'));
  }

  // 5. Optional Curved Square Battlements / Crenellations along Top Coping Rim
  const includeCren =
    Boolean(p.crenellations) && (ctx.includeSubDetailNodes || ctx.detailLevel >= 35);
  if (includeCren) {
    const merlonCount = Math.max(4, Math.min(40, p.merlonCount ?? archCount));
    const mTheta = arcAngle / merlonCount;
    const merlonW = Math.max(0.06, 2 * outerR * Math.sin(mTheta / 2) * 0.56);
    const merlonH = Math.max(0.06, p.merlonHeight ?? 0.14);
    const merlonD = Math.max(0.05, Math.min(thickness * 0.85, 0.14));
    const merlonR = outerR - merlonD * 0.45;
    const merlonTemplate = createBeveledBox(
      merlonW,
      merlonH,
      merlonD,
      Math.min(0.018, merlonW * 0.22),
      2,
    );
    applyUniformVertexColor(merlonTemplate, 0.98, 0.975, 0.99);

    const merlonGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < merlonCount; i++) {
      const ang = arcStart + (i + 0.5) * mTheta;
      const m = merlonTemplate.clone();
      m.rotateY(ang);
      m.translate(
        Math.sin(ang) * merlonR,
        totalH + merlonH * 0.46,
        Math.cos(ang) * merlonR,
      );
      merlonGeos.push(m);
    }
    merlonTemplate.dispose();

    const crenMesh = createStyledMesh(
      mergeGeometriesSafe(merlonGeos),
      wallMat,
      'arcade_crenellations',
    );
    crenMesh.userData.subMinDetail = 35;
    crenMesh.visible = ctx.detailLevel >= 35;
    group.add(crenMesh);
  }

  return group;
}
