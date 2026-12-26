import * as THREE from 'three';
import type { ArchDetailParams } from '../../types/blueprint';
import {
  applyUniformVertexColor,
  applyWorldBoxUVs,
  assignVertexColorVariation,
  createBeveledBox,
  createStyledMesh,
  mergeGeometriesSafe,
  mulberry32,
  sanitizeGeometry,
} from './bevelUtils';
import { getSharedLeafDabAlphaMap } from './foliage';
import {
  getPaletteHex,
  hasMaterialColorOverrideOrDisabled,
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

function sweepRoundCurve(
  points: THREE.Vector3[],
  rStart: number,
  rEnd: number,
  tubularSegs: number,
  radialSegs: number,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.45);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const centers: THREE.Vector3[] = [];
  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    centers.push(curve.getPointAt(t));
    const tan = curve.getTangentAt(t);
    if (tan.lengthSq() > 1e-10) tan.normalize();
    else tan.set(0, 1, 0);
    tangents.push(tan);
  }

  const worldUp =
    Math.abs(tangents[0].y) < 0.92
      ? new THREE.Vector3(0, 1, 0)
      : new THREE.Vector3(0, 0, 1);
  const r0 = new THREE.Vector3().crossVectors(worldUp, tangents[0]).normalize();
  const u0 = new THREE.Vector3().crossVectors(tangents[0], r0).normalize();
  const rights: THREE.Vector3[] = [r0];
  const ups: THREE.Vector3[] = [u0];
  const q = new THREE.Quaternion();

  for (let i = 1; i <= tubularSegs; i++) {
    q.setFromUnitVectors(tangents[i - 1], tangents[i]);
    const nr = rights[i - 1].clone().applyQuaternion(q);
    nr.addScaledVector(tangents[i], -nr.dot(tangents[i]));
    if (nr.lengthSq() > 1e-10) nr.normalize();
    else nr.copy(rights[i - 1]);
    const nu = new THREE.Vector3().crossVectors(tangents[i], nr).normalize();
    rights.push(nr);
    ups.push(nu);
  }

  const stride = radialSegs + 1;
  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    const rad = Math.max(0.002, rStart + (rEnd - rStart) * t);
    const c = centers[i];
    const rx = rights[i];
    const ux = ups[i];
    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const ca = Math.cos(a) * rad;
      const sa = Math.sin(a) * rad;
      positions.push(
        c.x + rx.x * ca + ux.x * sa,
        c.y + rx.y * ca + ux.y * sa,
        c.z + rx.z * ca + ux.z * sa,
      );
      uvs.push(j / radialSegs, t);
    }
  }

  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return sanitizeGeometry(geo);
}

function buildCorbel(
  element: BuildableElement,
  ctx: GeometryBuildContext,
  p: ArchDetailParams,
): THREE.Group {
  const group = new THREE.Group();
  const w = p.width ?? 0.35;
  const h = p.height ?? 0.5;
  const d = p.depth ?? 0.35;
  const parts: THREE.BufferGeometry[] = [];

  // Top abacus cap slab
  const capH = h * 0.22;
  const cap = createBeveledBox(w * 1.08, capH, d * 1.06, Math.min(w, capH) * 0.18, 2);
  cap.translate(0, h - capH * 0.5, d * 0.5);
  parts.push(cap);

  // Curved stepped corbel scroll profile extruded along X
  const scrollH = h - capH;
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(d * 0.28, 0);
  shape.bezierCurveTo(d * 0.42, scrollH * 0.26, d * 0.85, scrollH * 0.45, d * 0.96, scrollH * 0.84);
  shape.lineTo(d, scrollH);
  shape.lineTo(0, scrollH);
  shape.closePath();

  const bodyW = w * 0.84;
  const scroll = new THREE.ExtrudeGeometry(shape, {
    depth: bodyW,
    bevelEnabled: true,
    bevelSize: Math.min(w, d) * 0.055,
    bevelThickness: Math.min(w, d) * 0.055,
    bevelSegments: 2,
    curveSegments: ctx.detailLevel < 35 ? 6 : 10,
  });
  // Extrude is in XY with depth along Z; rotate +90deg around Y so shape X -> +Z, extrude Z -> X
  scroll.translate(0, 0, -bodyW * 0.5);
  scroll.rotateY(-Math.PI * 0.5);
  applyWorldBoxUVs(scroll, 1.5);
  parts.push(scroll);

  if (ctx.detailLevel >= 40) {
    const bead = createBeveledBox(w * 0.62, h * 0.14, d * 0.36, Math.min(w, d) * 0.06, 2);
    bead.translate(0, h * 0.08, d * 0.2);
    parts.push(bead);
  }

  const merged = mergeGeometriesSafe(parts);
  const mat = resolveElementMaterial(element, ctx, 'stone', { isPrimary: true });
  group.add(createStyledMesh(merged, mat, 'arch_corbel'));
  return group;
}

function buildShutter(
  element: BuildableElement,
  ctx: GeometryBuildContext,
  p: ArchDetailParams,
): THREE.Group {
  const group = new THREE.Group();
  const w = p.width ?? 0.42;
  const h = p.height ?? 0.85;
  const d = Math.max(0.03, Math.min(0.14, (p.depth ?? 0.12) * 0.45));
  const frameT = Math.min(w * 0.16, 0.065);
  const woodParts: THREE.BufferGeometry[] = [];

  // Left & right vertical stiles
  const leftStile = createBeveledBox(frameT, h, d, d * 0.18, 2);
  leftStile.translate(-w * 0.5 + frameT * 0.5, h * 0.5, 0);
  const rightStile = createBeveledBox(frameT, h, d, d * 0.18, 2);
  rightStile.translate(w * 0.5 - frameT * 0.5, h * 0.5, 0);
  woodParts.push(leftStile, rightStile);

  // Top, mid, bottom rails
  const innerW = Math.max(0.05, w - frameT * 2);
  const topRail = createBeveledBox(innerW + 0.004, frameT, d, d * 0.16, 2);
  topRail.translate(0, h - frameT * 0.5, 0);
  const botRail = createBeveledBox(innerW + 0.004, frameT, d, d * 0.16, 2);
  botRail.translate(0, frameT * 0.5, 0);
  const midRail = createBeveledBox(innerW + 0.004, frameT * 0.78, d * 0.94, d * 0.14, 2);
  midRail.translate(0, h * 0.48, 0);
  woodParts.push(topRail, botRail, midRail);

  // Louver slats
  const slatCount = Math.max(3, Math.min(14, p.count ?? 7));
  const usableH = Math.max(0.1, h - frameT * 2.2);
  const stepY = usableH / slatCount;
  for (let i = 0; i < slatCount; i++) {
    const sy = frameT * 1.1 + (i + 0.5) * stepY;
    if (Math.abs(sy - h * 0.48) < frameT * 0.55) continue;
    const slat = createBeveledBox(innerW, Math.max(0.015, stepY * 0.46), d * 0.48, 0.004, 1);
    slat.rotateX(0.38);
    slat.translate(0, sy, 0);
    woodParts.push(slat);
  }

  const woodMat = resolveElementMaterial(element, ctx, 'wood', { isPrimary: true });
  group.add(createStyledMesh(mergeGeometriesSafe(woodParts), woodMat, 'arch_shutter_wood'));

  // Iron strap hinges on left edge
  if (ctx.detailLevel >= 30) {
    const hingeParts: THREE.BufferGeometry[] = [];
    const hingeW = Math.min(w * 0.52, 0.24);
    for (const fy of [0.22, 0.78]) {
      const strap = createBeveledBox(hingeW, frameT * 0.45, d * 0.32, 0.004, 1);
      strap.translate(-w * 0.5 + hingeW * 0.5, h * fy, d * 0.56);
      hingeParts.push(strap);
    }
    const ironMat = resolveElementMaterial(element, ctx, 'stone');
    group.add(createStyledMesh(mergeGeometriesSafe(hingeParts), ironMat, 'arch_shutter_hinges'));
  }

  return group;
}

function buildAwning(
  element: BuildableElement,
  ctx: GeometryBuildContext,
  p: ArchDetailParams,
): THREE.Group {
  const group = new THREE.Group();
  const w = p.width ?? 1.2;
  const h = p.height ?? 0.65;
  const d = p.depth ?? 0.65;
  const scallops = Math.max(2, Math.min(16, p.count ?? 6));
  const stripeW = w / scallops;

  const clothParts: THREE.BufferGeometry[] = [];
  const frontY = h * 0.35;
  const slopeLen = Math.hypot(h - frontY, d);
  const slopeAngle = Math.atan2(h - frontY, d);

  for (let i = 0; i < scallops; i++) {
    const cx = -w * 0.5 + (i + 0.5) * stripeW;
    const isLight = i % 2 === 0;
    const tint = isLight ? 1.0 : 0.76;

    const strip = createBeveledBox(stripeW * 0.99, 0.045, slopeLen, 0.014, 2);
    strip.rotateX(slopeAngle);
    strip.translate(cx, (h + frontY) * 0.5, d * 0.5);
    applyUniformVertexColor(strip, tint, tint, tint);
    clothParts.push(strip);

    // Front scalloped valance tab
    const valanceH = h * 0.22;
    const val = new THREE.CylinderGeometry(stripeW * 0.46, stripeW * 0.46, 0.04, 10, 1, false, 0, Math.PI * 2);
    val.rotateX(Math.PI * 0.5);
    val.scale(1, valanceH / Math.max(0.02, stripeW * 0.92), 1);
    val.translate(cx, frontY - valanceH * 0.35, d);
    applyWorldBoxUVs(val, 1.5);
    applyUniformVertexColor(val, tint, tint, tint);
    clothParts.push(val);
  }

  const clothMat = resolveElementMaterial(element, ctx, 'accent', {
    isPrimary: true,
    vertexColors: true,
  });
  group.add(createStyledMesh(mergeGeometriesSafe(clothParts), clothMat, 'arch_awning_cloth'));

  // Side support brackets
  const bracketParts: THREE.BufferGeometry[] = [];
  const strutLen = Math.hypot(frontY * 0.85, d * 0.92);
  const strutAng = Math.atan2(frontY * 0.85, d * 0.92);
  for (const side of [-1, 1]) {
    const bx = side * (w * 0.46);
    const strut = createBeveledBox(0.045, 0.045, strutLen, 0.008, 1);
    strut.rotateX(-strutAng);
    strut.translate(bx, frontY * 0.52, d * 0.46);
    bracketParts.push(strut);

    const wallBar = createBeveledBox(0.055, h * 0.92, 0.055, 0.008, 1);
    wallBar.translate(bx, h * 0.5, 0.025);
    bracketParts.push(wallBar);
  }
  const woodMat = resolveElementMaterial(element, ctx, 'wood');
  group.add(createStyledMesh(mergeGeometriesSafe(bracketParts), woodMat, 'arch_awning_brackets'));

  return group;
}

function buildWallLantern(
  element: BuildableElement,
  ctx: GeometryBuildContext,
  p: ArchDetailParams,
): THREE.Group {
  const group = new THREE.Group();
  const w = p.width ?? 0.28;
  const h = p.height ?? 0.58;
  const d = p.depth ?? 0.4;
  const frameParts: THREE.BufferGeometry[] = [];

  // Wall mounting backplate
  const plate = createBeveledBox(w * 0.52, h * 0.65, 0.045, 0.01, 2);
  plate.translate(0, h * 0.55, 0.022);
  frameParts.push(plate);

  // Curved wrought-iron bracket arm
  const armPts = [
    new THREE.Vector3(0, h * 0.72, 0.03),
    new THREE.Vector3(0, h * 0.88, d * 0.45),
    new THREE.Vector3(0, h * 0.84, d * 0.88),
    new THREE.Vector3(0, h * 0.74, d * 0.88),
  ];
  frameParts.push(sweepRoundCurve(armPts, 0.018, 0.015, 14, 8));

  // Decorative lower scroll brace
  if (ctx.detailLevel >= 35) {
    const bracePts = [
      new THREE.Vector3(0, h * 0.36, 0.03),
      new THREE.Vector3(0, h * 0.58, d * 0.36),
      new THREE.Vector3(0, h * 0.82, d * 0.62),
    ];
    frameParts.push(sweepRoundCurve(bracePts, 0.014, 0.012, 10, 6));
  }

  // Lantern housing centered at (0, lanternY, d * 0.88)
  const lz = d * 0.88;
  const bodyH = h * 0.42;
  const bodyW = w * 0.76;
  const lanternBottomY = Math.max(0.04, h * 0.2);

  // Tapered pagoda roof cap + finial
  const roofCap = new THREE.ConeGeometry(bodyW * 0.78, h * 0.16, 4);
  roofCap.rotateY(Math.PI * 0.25);
  roofCap.translate(0, lanternBottomY + bodyH + h * 0.08, lz);
  applyWorldBoxUVs(roofCap, 2.0);
  frameParts.push(roofCap);

  // Bottom lantern cup
  const baseCup = new THREE.CylinderGeometry(bodyW * 0.54, bodyW * 0.34, h * 0.09, 4);
  baseCup.rotateY(Math.PI * 0.25);
  baseCup.translate(0, lanternBottomY - h * 0.045, lz);
  applyWorldBoxUVs(baseCup, 2.0);
  frameParts.push(baseCup);

  // 4 corner muntin bars
  const barOffset = bodyW * 0.38;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const bar = createBeveledBox(0.02, bodyH, 0.02, 0.003, 1);
      bar.translate(sx * barOffset, lanternBottomY + bodyH * 0.5, lz + sz * barOffset);
      frameParts.push(bar);
    }
  }

  const ironMat = resolveElementMaterial(element, ctx, 'stone', { isPrimary: true });
  group.add(createStyledMesh(mergeGeometriesSafe(frameParts), ironMat, 'arch_lantern_frame'));

  // Glowing glass core using 'glass' slot so Phase 4 SelectiveBloomPass picks it up!
  const coreGeo = new THREE.CylinderGeometry(bodyW * 0.42, bodyW * 0.32, bodyH * 0.86, 4);
  coreGeo.rotateY(Math.PI * 0.25);
  coreGeo.translate(0, lanternBottomY + bodyH * 0.5, lz);
  applyWorldBoxUVs(coreGeo, 2.0);

  const glowing = p.glowing !== false;
  const glassHex = getPaletteHex(ctx, 'glass', '#f6b84c');
  const glassMat = ctx.materials.getMaterial('glass', {
    customMaterial: ctx.materialOverrides?.glass,
    emissive: glowing ? glassHex : '#000000',
    emissiveIntensity: glowing ? 2.4 : 0,
  });
  group.add(createStyledMesh(coreGeo, glassMat, 'arch_lantern_glass'));

  return group;
}

function buildQuoinColumn(
  element: BuildableElement,
  ctx: GeometryBuildContext,
  p: ArchDetailParams,
): THREE.Group {
  const group = new THREE.Group();
  const w = p.width ?? 0.42;
  const h = p.height ?? 1.8;
  const d = p.depth ?? 0.38;
  const count = Math.max(2, Math.min(24, p.count ?? 7));
  const rng = mulberry32(p.seed ?? 1);
  const stepH = h / count;

  const effectiveSlot = element.materialSlot ?? 'stone';
  const hasUserOverride =
    hasMaterialColorOverrideOrDisabled(element.customMaterial) ||
    hasMaterialColorOverrideOrDisabled(ctx.materialOverrides?.[effectiveSlot]) ||
    Boolean(element.colorOverride);
  const baseHex = hasUserOverride ? '#ffffff' : getPaletteHex(ctx, effectiveSlot, '#cfc0aa');

  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    const isLong = i % 2 === 0;
    const bw = (isLong ? w : w * 0.68) * (0.94 + rng() * 0.12);
    const bd = (isLong ? d * 0.68 : d) * (0.94 + rng() * 0.12);
    const bh = stepH * 0.92;
    const block = createBeveledBox(bw, bh, bd, Math.min(bw, bh, bd) * 0.14, 2);
    const jitterX = (rng() - 0.5) * w * 0.08;
    const jitterZ = (rng() - 0.5) * d * 0.08;
    block.translate(jitterX, (i + 0.5) * stepH, jitterZ);
    assignVertexColorVariation(block, baseHex, hasUserOverride ? 0.06 : 0.08, (p.seed ?? 1) * 31 + i * 17);
    parts.push(block);
  }

  const mat = resolveElementMaterial(element, ctx, 'stone', {
    isPrimary: true,
    vertexColors: true,
    ...(!hasUserOverride ? { colorOverride: '#ffffff' } : {}),
  });
  group.add(createStyledMesh(mergeGeometriesSafe(parts), mat, 'arch_quoin_column'));
  return group;
}

function buildRoofCrest(
  element: BuildableElement,
  ctx: GeometryBuildContext,
  p: ArchDetailParams,
): THREE.Group {
  const group = new THREE.Group();
  const w = p.width ?? 1.8;
  const h = p.height ?? 0.36;
  const d = p.depth ?? 0.16;
  const count = Math.max(2, Math.min(24, p.count ?? 7));
  const parts: THREE.BufferGeometry[] = [];

  // Base ridge molding rail
  const railH = h * 0.24;
  const rail = createBeveledBox(w, railH, d * 0.72, Math.min(railH, d) * 0.2, 2);
  rail.translate(0, railH * 0.5, 0);
  parts.push(rail);

  const span = Math.max(0.1, w - d * 0.6);
  const spireH = h - railH;
  const spireW = Math.min(span / (count * 1.4), d * 0.85);

  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const x = -span * 0.5 + t * span;

    // Pointed diamond crest spike
    const cone = new THREE.ConeGeometry(spireW * 0.55, spireH, 4);
    cone.rotateY(Math.PI * 0.25);
    cone.translate(x, railH + spireH * 0.5, 0);
    applyWorldBoxUVs(cone, 2.0);
    parts.push(cone);

    if (ctx.detailLevel >= 45) {
      const collar = createBeveledBox(spireW * 0.95, spireH * 0.22, d * 0.52, 0.008, 1);
      collar.translate(x, railH + spireH * 0.24, 0);
      parts.push(collar);
    }
  }

  const mat = resolveElementMaterial(element, ctx, 'trim', { isPrimary: true });
  group.add(createStyledMesh(mergeGeometriesSafe(parts), mat, 'arch_roof_crest'));
  return group;
}

function buildCatenaryChain(
  element: BuildableElement,
  ctx: GeometryBuildContext,
  p: ArchDetailParams,
): THREE.Group {
  const group = new THREE.Group();
  const w = p.width ?? 1.6;
  const h = p.height ?? 1.2;
  const sag = Math.max(0, Math.min(1.5, p.sag ?? 0.28));
  const count = Math.max(2, Math.min(24, p.count ?? 8));

  // Sample exact catenary / parabolic swag curve between (-w/2, h, 0) and (+w/2, h, 0)
  const curvePts: THREE.Vector3[] = [];
  const sampleCount = 12;
  for (let i = 0; i <= sampleCount; i++) {
    const u = i / sampleCount;
    const x = -w * 0.5 + u * w;
    const y = Math.max(0.02, h - sag * 4 * u * (1 - u));
    curvePts.push(new THREE.Vector3(x, y, 0));
  }

  const ropeParts: THREE.BufferGeometry[] = [];
  const ropeRadius = Math.max(0.012, Math.min(0.032, (p.depth ?? 0.2) * 0.07));
  ropeParts.push(sweepRoundCurve(curvePts, ropeRadius, ropeRadius, 22, 8));

  // Wall anchor rings at both ends
  for (const sx of [-1, 1]) {
    const ring = new THREE.TorusGeometry(ropeRadius * 2.1, ropeRadius * 0.75, 6, 12);
    ring.translate(sx * w * 0.5, h, 0);
    applyWorldBoxUVs(ring, 2.0);
    ropeParts.push(ring);
  }

  const trimMat = resolveElementMaterial(element, ctx, 'trim', { isPrimary: true });
  group.add(createStyledMesh(mergeGeometriesSafe(ropeParts), trimMat, 'arch_catenary_rope'));

  // Alternating chain links / hanging pennants along the curve
  if (ctx.detailLevel >= 30 && count > 0) {
    const pennantParts: THREE.BufferGeometry[] = [];
    const penW = Math.min((w / (count + 1)) * 0.75, 0.22);
    const penH = Math.max(0.08, penW * 1.25);

    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) / count;
      const x = -w * 0.5 + u * w;
      const y = Math.max(0.05, h - sag * 4 * u * (1 - u));
      const slope = (4 * sag * (2 * u - 1)) / Math.max(0.1, w);
      const tiltZ = Math.atan(slope);

      // Stylized triangular pennant flag / drop ornament
      const penShape = new THREE.Shape();
      penShape.moveTo(-penW * 0.5, 0);
      penShape.lineTo(penW * 0.5, 0);
      penShape.lineTo(0, -penH);
      penShape.closePath();

      const penGeo = new THREE.ExtrudeGeometry(penShape, {
        depth: 0.016,
        bevelEnabled: true,
        bevelSize: 0.004,
        bevelThickness: 0.004,
        bevelSegments: 1,
      });
      penGeo.translate(0, 0, -0.008);
      penGeo.rotateZ(tiltZ);
      penGeo.translate(x, y - ropeRadius * 0.6, 0);
      applyWorldBoxUVs(penGeo, 2.0);
      pennantParts.push(penGeo);
    }

    const accentMat = resolveElementMaterial(element, ctx, 'accent');
    group.add(createStyledMesh(mergeGeometriesSafe(pennantParts), accentMat, 'arch_catenary_pennants'));
  }

  return group;
}

function buildIvyVine(
  element: BuildableElement,
  ctx: GeometryBuildContext,
  p: ArchDetailParams,
): THREE.Group {
  const group = new THREE.Group();
  const w = p.width ?? 0.9;
  const h = p.height ?? 1.4;
  const d = Math.max(0.06, p.depth ?? 0.18);
  const clusterCount = Math.max(3, Math.min(24, p.count ?? 8));
  const rng = mulberry32(p.seed ?? 1);

  const effectiveSlot = element.materialSlot ?? 'foliage';
  const hasUserColor =
    hasMaterialColorOverrideOrDisabled(element.customMaterial) ||
    hasMaterialColorOverrideOrDisabled(ctx.materialOverrides?.[effectiveSlot]) ||
    Boolean(element.colorOverride);

  // 1. Sinuous climbing woody vine stems
  const stemCount = Math.max(2, Math.min(4, Math.round(w * 2.4)));
  const stemParts: THREE.BufferGeometry[] = [];
  const anchorPts: Array<{ pos: THREE.Vector3; hFrac: number }> = [];

  for (let s = 0; s < stemCount; s++) {
    const baseX = stemCount === 1 ? 0 : (-0.36 + (s / (stemCount - 1)) * 0.72) * w;
    const pts: THREE.Vector3[] = [];
    const steps = 6;
    const stemTop = h * (0.72 + rng() * 0.28);
    for (let k = 0; k <= steps; k++) {
      const f = k / steps;
      const px = baseX + Math.sin(f * Math.PI * (1.8 + rng() * 0.8) + s * 1.7) * (w * 0.16);
      const py = f * stemTop;
      const pz = 0.015 + Math.sin(f * Math.PI) * d * 0.22 + (rng() - 0.5) * 0.015;
      const v = new THREE.Vector3(px, py, Math.max(0.01, pz));
      pts.push(v);
      if (k > 0) anchorPts.push({ pos: v, hFrac: Math.min(1, py / Math.max(0.05, h)) });
    }
    stemParts.push(sweepRoundCurve(pts, 0.016, 0.005, 14, 6));
  }

  const woodMat = resolveElementMaterial(element, ctx, 'wood');
  group.add(createStyledMesh(mergeGeometriesSafe(stemParts), woodMat, 'arch_ivy_stems'));

  // 2. Painterly climbing ivy leaf-dab cards with `aLeafSeed` (itemSize: 3) + `getSharedLeafDabAlphaMap()`
  //    so Phase 4's foliage tone variation, crown gradient, and backlit SSS work automatically!
  const leafGeos: THREE.BufferGeometry[] = [];
  const cardsPerCluster = ctx.detailLevel < 40 ? 4 : 6;
  const baseCardSize = Math.max(0.12, Math.min(0.32, (w + h) * 0.095));

  const botCol = hasUserColor ? new THREE.Color(0.76, 0.76, 0.76) : new THREE.Color('#2f6e33');
  const topCol = hasUserColor ? new THREE.Color(1.0, 1.0, 1.0) : new THREE.Color('#86c440');
  const tmpCol = new THREE.Color();

  const zAxis = new THREE.Vector3(0, 0, 1);
  const quat = new THREE.Quaternion();
  const rollQ = new THREE.Quaternion();

  for (let c = 0; c < clusterCount; c++) {
    const anchor = anchorPts[c % anchorPts.length];
    const clusterSeedY = rng();

    for (let k = 0; k < cardsPerCluster; k++) {
      const ox = anchor.pos.x + (rng() - 0.5) * w * 0.28;
      const oy = Math.max(0.04, anchor.pos.y + (rng() - 0.5) * h * 0.16);
      const oz = anchor.pos.z + 0.02 + rng() * d * 0.45;
      const hFrac = Math.max(0, Math.min(1, oy / Math.max(0.05, h)));
      const leafSeedX = rng();

      const cw = baseCardSize * (0.75 + rng() * 0.5);
      const ch = cw * (0.85 + rng() * 0.3);
      const hw = cw * 0.5;
      const hh = ch * 0.5;
      const cup = Math.min(hw, hh) * 0.15;

      // Orient cards primarily outward from wall (+Z) with organic painterly tilt
      const dir = new THREE.Vector3(
        (rng() - 0.5) * 0.7,
        0.18 + (rng() - 0.5) * 0.55,
        0.85 + rng() * 0.35,
      ).normalize();
      quat.setFromUnitVectors(zAxis, dir);
      rollQ.setFromAxisAngle(zAxis, rng() * Math.PI * 2);
      quat.multiply(rollQ);

      const localCorners: Array<[number, number, number, number, number]> = [
        [-hw, -hh, -cup, 0, 0],
        [hw, -hh, -cup, 1, 0],
        [hw, hh, cup, 1, 1],
        [-hw, hh, cup, 0, 1],
      ];

      const cardPos = new Float32Array(4 * 3);
      const cardNorm = new Float32Array(4 * 3);
      const cardUv = new Float32Array(4 * 2);
      const cardCol = new Float32Array(4 * 3);
      const cardSeed = new Float32Array(4 * 3);

      tmpCol.copy(botCol).lerp(topCol, hFrac);
      const toneJit = (rng() - 0.5) * 0.12;
      const cr = Math.max(0.15, Math.min(1, tmpCol.r + toneJit));
      const cg = Math.max(0.15, Math.min(1, tmpCol.g + toneJit));
      const cb = Math.max(0.15, Math.min(1, tmpCol.b + toneJit * (hasUserColor ? 1.0 : 0.7)));

      const worldV = new THREE.Vector3();
      for (let i = 0; i < 4; i++) {
        const [lx, ly, lz, u, v] = localCorners[i];
        worldV.set(lx, ly, lz).applyQuaternion(quat);
        cardPos[i * 3] = ox + worldV.x;
        cardPos[i * 3 + 1] = Math.max(0.01, oy + worldV.y);
        cardPos[i * 3 + 2] = oz + worldV.z;

        // Smooth outward-upward wall normal so ivy shades lushly together
        cardNorm[i * 3] = dir.x * 0.4;
        cardNorm[i * 3 + 1] = 0.32 + dir.y * 0.35;
        cardNorm[i * 3 + 2] = 0.85;
        const nLen = Math.hypot(cardNorm[i * 3], cardNorm[i * 3 + 1], cardNorm[i * 3 + 2]);
        cardNorm[i * 3] /= nLen;
        cardNorm[i * 3 + 1] /= nLen;
        cardNorm[i * 3 + 2] /= nLen;

        cardUv[i * 2] = u;
        cardUv[i * 2 + 1] = v;
        cardCol[i * 3] = cr;
        cardCol[i * 3 + 1] = cg;
        cardCol[i * 3 + 2] = cb;
        cardSeed[i * 3] = leafSeedX;
        cardSeed[i * 3 + 1] = clusterSeedY;
        cardSeed[i * 3 + 2] = hFrac;
      }

      const cardGeo = new THREE.BufferGeometry();
      cardGeo.setAttribute('position', new THREE.BufferAttribute(cardPos, 3));
      cardGeo.setAttribute('normal', new THREE.BufferAttribute(cardNorm, 3));
      cardGeo.setAttribute('uv', new THREE.BufferAttribute(cardUv, 2));
      cardGeo.setAttribute('color', new THREE.BufferAttribute(cardCol, 3));
      cardGeo.setAttribute('aLeafSeed', new THREE.BufferAttribute(cardSeed, 3));
      cardGeo.setIndex([0, 1, 2, 0, 2, 3]);
      leafGeos.push(cardGeo);
    }
  }

  const mergedLeaves = mergeGeometriesSafe(leafGeos);
  const foliageMat = resolveElementMaterial(element, ctx, 'foliage', {
    isPrimary: true,
    vertexColors: true,
    alphaMap: getSharedLeafDabAlphaMap(),
    alphaTest: 0.42,
    doubleSided: true,
    ...(!hasUserColor ? { colorOverride: '#ffffff' } : {}),
  });
  group.add(createStyledMesh(mergedLeaves, foliageMat, 'arch_ivy_leaves'));

  return group;
}

/**
 * Generates small stylized architectural details (`arch_detail`) inspired by Kernelbay & Tiny Glade:
 * `corbel`, `shutter`, `awning`, `wall_lantern`, `quoin_column`, `roof_crest`, `catenary_chain`, `ivy_vine`.
 */
export function buildArchDetail(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as ArchDetailParams;
  const variant = p.variant ?? 'corbel';
  let group: THREE.Group;

  switch (variant) {
    case 'shutter':
      group = buildShutter(element, ctx, p);
      break;
    case 'awning':
      group = buildAwning(element, ctx, p);
      break;
    case 'wall_lantern':
      group = buildWallLantern(element, ctx, p);
      break;
    case 'quoin_column':
      group = buildQuoinColumn(element, ctx, p);
      break;
    case 'roof_crest':
      group = buildRoofCrest(element, ctx, p);
      break;
    case 'catenary_chain':
      group = buildCatenaryChain(element, ctx, p);
      break;
    case 'ivy_vine':
      group = buildIvyVine(element, ctx, p);
      break;
    case 'corbel':
    default:
      group = buildCorbel(element, ctx, p);
      break;
  }

  group.name = element.name || `arch_detail_${variant}`;
  return group;
}
