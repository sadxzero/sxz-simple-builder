import * as THREE from 'three';
import type {
  BalconyParams,
  ButtressParams,
  DomeParams,
  GlassVaultParams,
  OrielBayParams,
} from '../../types/blueprint';
import {
  applyUniformVertexColor,
  applyVerticalVertexGradient,
  applyWorldBoxUVs,
  createArchedOpeningShape,
  createBeveledBox,
  createOpeningFrameGeometry,
  createStyledMesh,
  mergeGeometriesSafe,
  sanitizeGeometry,
} from './bevelUtils';
import { createTurnedGoldFinialGeometry } from './pitchedRoof';
import {
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

/**
 * Helper: builds a graceful curved S-scroll corbel bracket geometry extruded with rounded bevels.
 */
function createCorbelBracketGeometry(
  width: number,
  height: number,
  depth: number,
): THREE.BufferGeometry {
  const safeW = Math.max(0.04, width);
  const safeH = Math.max(0.08, height);
  const safeD = Math.max(0.08, depth);
  const b = Math.min(0.016, safeW * 0.25, safeH * 0.12);

  // Side profile in XY (X = projection toward +Z after rotateY, Y = height 0..safeH)
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(safeD * 0.24, 0);
  shape.bezierCurveTo(
    safeD * 0.35,
    safeH * 0.32,
    safeD * 0.92,
    safeH * 0.48,
    safeD,
    safeH * 0.86,
  );
  shape.lineTo(safeD, safeH);
  shape.lineTo(0, safeH);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, safeW - 2 * b),
    bevelEnabled: b >= 0.004,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.translate(0, 0, -Math.max(0.02, safeW - 2 * b) / 2);
  // Rotate so X projection maps to +Z outward!
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  applyWorldBoxUVs(geo);
  return sanitizeGeometry(geo);
}

/**
 * Generates a cantilevered stylized bay window (`oriel_bay`) projecting toward +Z with:
 * - Curved beveled stone corbel brackets supporting a thick molded floor sill
 * - Cantilevered plastered/trimmed bay housing with glowing front & side arched/rect windows
 * - Overhanging beveled shingled hip/pitched mini roof + optional satin-gold finial
 */
export function buildOrielBay(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as OrielBayParams;
  const group = new THREE.Group();
  group.name = element.name || 'oriel_bay';

  const w = Math.max(0.38, p.width);
  const h = Math.max(0.35, p.height);
  const d = Math.max(0.24, p.depth);
  const roofH = Math.max(0, p.roofHeight ?? 0.36);
  const corbelH = p.corbels ? Math.min(0.28, Math.max(0.16, h * 0.32)) : 0;

  const wallMat = resolveElementMaterial(element, ctx, 'wall', { isPrimary: true });
  const trimMat = ctx.materials.getMaterial('trim', {
    customMaterial: ctx.materialOverrides?.trim,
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

  const trimGeos: THREE.BufferGeometry[] = [];

  // 1. Curved Stone Corbel Brackets (Y = 0 .. corbelH)
  if (p.corbels && corbelH > 0.02) {
    const corbelCount = w >= 0.8 ? 3 : 2;
    for (let i = 0; i < corbelCount; i++) {
      const frac = i / (corbelCount - 1);
      const cx = (frac - 0.5) * (w - 0.16);
      const bracket = createCorbelBracketGeometry(0.08, corbelH, d * 0.9);
      bracket.translate(cx, 0, -d / 2);
      trimGeos.push(bracket);
    }
  }

  // Base floor slab & upper cornice trim
  const floorY = corbelH;
  const baseSlab = createBeveledBox(w + 0.07, 0.07, d + 0.06, 0.022, 3);
  baseSlab.translate(0, floorY + 0.025, 0);
  trimGeos.push(baseSlab);

  const topSlab = createBeveledBox(w + 0.09, 0.065, d + 0.07, 0.022, 3);
  topSlab.translate(0, floorY + h - 0.02, 0);
  trimGeos.push(topSlab);

  // 2. Cantilevered Bay Housing
  const bodyGeo = createBeveledBox(w, h, d, 0.028, 3);
  bodyGeo.translate(0, floorY + h / 2, 0);
  group.add(createStyledMesh(bodyGeo, wallMat, 'oriel_body'));

  // 3. Recessed Glowing Front & Side Bay Windows
  const rawCount = Math.max(1, p.windowCount ?? 3);
  const frontCount =
    ctx.detailLevel >= 65 ? rawCount : ctx.detailLevel >= 35 ? Math.max(1, Math.min(2, rawCount)) : 1;
  const gap = 0.055;
  const usableW = Math.max(0.18, w - 0.16);
  const winW = Math.max(0.1, (usableW - (frontCount - 1) * gap) / frontCount);
  const winH = Math.max(0.16, h * 0.62);
  const winY = floorY + (h - winH) * 0.48;

  const glassGeos: THREE.BufferGeometry[] = [];

  for (let i = 0; i < frontCount; i++) {
    const cx = -usableW / 2 + winW / 2 + i * (winW + gap);
    const frame = createOpeningFrameGeometry(winW, winH, p.windowStyle, 0.026, 0.06, false);
    frame.translate(cx, winY, d / 2 + 0.015);
    trimGeos.push(frame);

    const gShape = createArchedOpeningShape(0, 0, winW + 0.008, winH + 0.008, p.windowStyle, 10);
    const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: 0.02, bevelEnabled: false, curveSegments: 10 });
    gGeo.translate(cx, winY - 0.002, d / 2 - 0.004);
    applyWorldBoxUVs(gGeo, 2.0);
    glassGeos.push(gGeo);
  }

  // Side windows on ±X faces
  const sideW = Math.max(0.1, d - 0.16);
  if (sideW >= 0.12 && ctx.detailLevel >= 40) {
    for (const sx of [-1, 1]) {
      const frame = createOpeningFrameGeometry(sideW, winH, p.windowStyle, 0.024, 0.055, false);
      frame.rotateY(sx * (Math.PI / 2));
      frame.translate(sx * (w / 2 + 0.012), winY, 0);
      trimGeos.push(frame);

      const gShape = createArchedOpeningShape(0, 0, sideW + 0.008, winH + 0.008, p.windowStyle, 10);
      const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: 0.02, bevelEnabled: false, curveSegments: 10 });
      gGeo.rotateY(sx * (Math.PI / 2));
      gGeo.translate(sx * (w / 2 - 0.002), winY - 0.002, 0);
      applyWorldBoxUVs(gGeo, 2.0);
      glassGeos.push(gGeo);
    }
  }

  group.add(createStyledMesh(mergeGeometriesSafe(trimGeos), trimMat, 'oriel_trim'));
  if (glassGeos.length > 0) {
    group.add(createStyledMesh(mergeGeometriesSafe(glassGeos), glassMat, 'oriel_glass'));
  }

  // 4. Mini Overhanging Beveled Roof Cap
  if (roofH > 0.04) {
    const rw = w + 0.16;
    const rd = d + 0.14;
    const roofY = floorY + h;
    const tiers = ctx.detailLevel >= 55 ? 3 : 2;
    const roofGeos: THREE.BufferGeometry[] = [];
    const tierH = roofH / tiers;

    for (let i = 0; i < tiers; i++) {
      const t0 = i / tiers;
      const t1 = (i + 1) / tiers;
      const bw = THREE.MathUtils.lerp(rw, Math.max(0.12, rw - rd * 0.8), t0) + 0.024;
      const bd = THREE.MathUtils.lerp(rd, 0.06, t0) + 0.024;
      const geo = createBeveledBox(bw, tierH + 0.025, bd, Math.min(0.024, tierH * 0.42), 3);
      geo.translate(0, roofY + (i + 0.5) * tierH, -t1 * 0.03);
      const shade = 0.88 + t0 * 0.11;
      applyUniformVertexColor(geo, shade * 0.98, shade * 0.99, Math.min(1.0, shade * 1.02));
      roofGeos.push(geo);
    }

    group.add(createStyledMesh(mergeGeometriesSafe(roofGeos), roofMat, 'oriel_roof'));

    if (p.finial && ctx.detailLevel >= 40) {
      const finGeo = createTurnedGoldFinialGeometry(0.55);
      finGeo.translate(0, roofY + roofH, -0.02);
      group.add(createStyledMesh(finGeo, goldMat, 'oriel_finial'));
    }
  }

  return group;
}

/**
 * Generates a stylized cantilevered pillared balcony (`balcony`) facing +Z with:
 * - Sculpted curved corbel brackets & thick beveled floor deck
 * - Chunky corner & intermediate pillars with rounded handrail cap
 * - Delicate colonnade arches (arched: true) OR stylized X-lattice railing
 * - Optional mini overhanging canopy roof
 */
export function buildBalcony(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as BalconyParams;
  const group = new THREE.Group();
  group.name = element.name || 'balcony';

  const w = Math.max(0.45, p.width);
  const d = Math.max(0.24, p.depth);
  const railH = Math.max(0.16, p.railingHeight ?? 0.32);
  const corbelH = p.corbels ? 0.18 : 0;
  const deckH = 0.085;

  const trimMat = resolveElementMaterial(element, ctx, 'trim', { isPrimary: true });
  const stoneMat = ctx.materials.getMaterial('stone', {
    customMaterial: ctx.materialOverrides?.stone,
  });
  const roofMat = ctx.materials.getMaterial('roof', {
    customMaterial: ctx.materialOverrides?.roof,
    vertexColors: true,
  });

  const stoneGeos: THREE.BufferGeometry[] = [];
  const trimGeos: THREE.BufferGeometry[] = [];

  // 1. Corbel Brackets
  if (p.corbels) {
    const count = Math.max(2, Math.min(5, Math.round(w / 0.42) + 1));
    for (let i = 0; i < count; i++) {
      const cx = (i / (count - 1) - 0.5) * (w - 0.14);
      const cGeo = createCorbelBracketGeometry(0.075, corbelH, d * 0.88);
      cGeo.translate(cx, 0, -d / 2);
      stoneGeos.push(cGeo);
    }
  }

  // 2. Beveled Floor Deck Slab
  const deckGeo = createBeveledBox(w + 0.05, deckH, d + 0.05, 0.025, 3);
  deckGeo.translate(0, corbelH + deckH / 2, 0);
  stoneGeos.push(deckGeo);
  group.add(createStyledMesh(mergeGeometriesSafe(stoneGeos), stoneMat, 'balcony_deck'));

  // 3. Parapet Pillars, Handrails & Arches / Cross-Lattice
  const floorTopY = corbelH + deckH;
  const postSize = 0.062;
  const frontZ = d / 2 - postSize / 2;
  const pillarCount = Math.max(2, Math.round(p.pillars ?? 4));
  const baySpan = (w - postSize) / (pillarCount - 1);

  for (let i = 0; i < pillarCount; i++) {
    const px = -w / 2 + postSize / 2 + i * baySpan;
    const post = createBeveledBox(postSize, railH, postSize, 0.016, 2);
    post.translate(px, floorTopY + railH / 2, frontZ);
    trimGeos.push(post);

    // Mini cap finial bead on posts
    const cap = createBeveledBox(postSize + 0.024, 0.032, postSize + 0.024, 0.012, 2);
    cap.translate(px, floorTopY + railH + 0.02, frontZ);
    trimGeos.push(cap);
  }

  // Back-side end posts at ±X, -Z
  for (const sx of [-1, 1]) {
    const sidePost = createBeveledBox(postSize, railH, postSize, 0.016, 2);
    sidePost.translate(sx * (w / 2 - postSize / 2), floorTopY + railH / 2, -d / 2 + postSize / 2);
    trimGeos.push(sidePost);
  }

  // Rounded front & side handrails + bottom plinth rail
  const frontRail = createBeveledBox(w + 0.03, 0.048, postSize + 0.025, 0.018, 3);
  frontRail.translate(0, floorTopY + railH, frontZ);
  trimGeos.push(frontRail);

  const botRail = createBeveledBox(w, 0.04, postSize, 0.012, 2);
  botRail.translate(0, floorTopY + 0.02, frontZ);
  trimGeos.push(botRail);

  for (const sx of [-1, 1]) {
    const sideRail = createBeveledBox(postSize + 0.02, 0.046, d, 0.016, 3);
    sideRail.translate(sx * (w / 2 - postSize / 2), floorTopY + railH, 0);
    trimGeos.push(sideRail);

    const sideInfill = createBeveledBox(0.036, railH * 0.72, Math.max(0.08, d - postSize * 2), 0.012, 2);
    sideInfill.translate(sx * (w / 2 - postSize / 2), floorTopY + railH * 0.48, 0);
    trimGeos.push(sideInfill);
  }

  // Front bay infill: delicate arched spandrels OR stylized X-lattice
  for (let i = 0; i < pillarCount - 1; i++) {
    const bayCx = -w / 2 + postSize / 2 + (i + 0.5) * baySpan;
    const clearW = Math.max(0.06, baySpan - postSize);
    if (p.arched) {
      const archFrame = createOpeningFrameGeometry(
        clearW * 0.82,
        railH * 0.76,
        'arched',
        Math.max(0.024, clearW * 0.14),
        0.044,
        true,
      );
      archFrame.translate(bayCx, floorTopY + 0.025, frontZ);
      trimGeos.push(archFrame);
    } else {
      const diagLen = Math.hypot(clearW, railH * 0.78);
      const diagAng = Math.atan2(railH * 0.78, clearW);
      for (const s of [-1, 1]) {
        const strut = createBeveledBox(diagLen, 0.028, 0.03, 0.008, 2);
        strut.rotateZ(s * diagAng);
        strut.translate(bayCx, floorTopY + railH * 0.5, frontZ);
        trimGeos.push(strut);
      }
    }
  }

  // 4. Optional Mini Overhanging Canopy Roof
  const canopyH = p.canopyHeight ?? 0;
  if (canopyH > 0.08) {
    const colH = Math.max(0.5, canopyH * 2.2);
    for (const sx of [-1, 1]) {
      const col = createBeveledBox(0.06, colH, 0.06, 0.018, 2);
      col.translate(sx * (w / 2 - 0.05), floorTopY + colH / 2, frontZ);
      trimGeos.push(col);
    }
    const slopeAng = Math.atan2(canopyH, d + 0.12);
    const slopeLen = Math.hypot(d + 0.14, canopyH);
    const canopyGeo = createBeveledBox(w + 0.14, 0.07, slopeLen, 0.024, 3);
    canopyGeo.rotateX(slopeAng);
    canopyGeo.translate(0, floorTopY + colH + canopyH * 0.45, 0.04);
    applyUniformVertexColor(canopyGeo, 0.94, 0.96, 0.99);
    group.add(createStyledMesh(canopyGeo, roofMat, 'balcony_canopy'));
  }

  group.add(createStyledMesh(mergeGeometriesSafe(trimGeos), trimMat, 'balcony_railing'));
  return group;
}

/**
 * Generates a stylized architectural buttress (`buttress`) backing against -Z and projecting toward +Z.
 * Supports 'sloped', 'stepped', and 'corbel' styles with beveled weathered coping caps.
 */
export function buildButtress(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as ButtressParams;
  const group = new THREE.Group();
  group.name = element.name || 'buttress';

  const w = Math.max(0.12, p.width);
  const h = Math.max(0.3, p.height);
  const d = Math.max(0.14, p.depth);
  const tiers = Math.max(1, Math.min(4, Math.round(p.tiers ?? 2)));

  const stoneMat = resolveElementMaterial(element, ctx, 'stone', {
    isPrimary: true,
    vertexColors: true,
  });

  const geos: THREE.BufferGeometry[] = [];

  if (p.style === 'corbel') {
    const bracket = createCorbelBracketGeometry(w, h * 0.85, d);
    bracket.translate(0, 0, -d / 2);
    applyUniformVertexColor(bracket, 0.94, 0.93, 0.92);
    geos.push(bracket);

    const abacus = createBeveledBox(w + 0.06, h * 0.16, d + 0.06, 0.022, 3);
    abacus.translate(0, h - (h * 0.16) / 2, 0);
    applyUniformVertexColor(abacus, 0.98, 0.975, 0.965);
    geos.push(abacus);
  } else {
    // 'sloped' or 'stepped' tiered stone buttress backed against z = -d/2
    const tierH = h / tiers;
    for (let i = 0; i < tiers; i++) {
      const frac = i / tiers;
      const td = d * (1 - frac * 0.42);
      const tw = w * (1 - frac * 0.14);
      const y0 = i * tierH;
      const cz = -d / 2 + td / 2;

      const blk = createBeveledBox(tw, tierH + 0.02, td, Math.min(0.026, tw * 0.2), 3);
      blk.translate(0, y0 + tierH / 2, cz);
      const shade = 0.91 + frac * 0.06;
      applyUniformVertexColor(blk, shade, shade * 0.995, shade * 0.985);
      geos.push(blk);

      // Overhanging beveled stone water-table / coping cap at each tier setback
      const capD = td + 0.045;
      const capGeo = createBeveledBox(tw + 0.042, 0.055, capD, 0.018, 3);
      if (p.style === 'sloped') {
        capGeo.rotateX(0.28);
      }
      capGeo.translate(0, y0 + tierH + 0.01, -d / 2 + capD / 2);
      applyUniformVertexColor(capGeo, 0.98, 0.975, 0.965);
      geos.push(capGeo);
    }

    // Sturdy ground plinth base
    const baseGeo = createBeveledBox(w + 0.055, Math.min(0.16, h * 0.18), d + 0.055, 0.022, 2);
    baseGeo.translate(0, Math.min(0.16, h * 0.18) / 2, 0);
    applyUniformVertexColor(baseGeo, 0.89, 0.88, 0.87);
    geos.push(baseGeo);
  }

  group.add(createStyledMesh(mergeGeometriesSafe(geos), stoneMat, 'buttress_mesh'));
  return group;
}

/**
 * Generates a stylized arched conservatory ribbed glass vault (`glass_vault`)
 * matching the stylized casual greenhouse aesthetic:
 * - Beveled perimeter masonry base wall with sill molding
 * - Smooth translucent curved glass barrel vault + glazed arched end walls
 * - Chunky beveled structural arched ribs evenly distributed along width + longitudinal purlins + ridge crest
 */
export function buildGlassVault(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as GlassVaultParams;
  const group = new THREE.Group();
  group.name = element.name || 'glass_vault';

  const w = Math.max(0.6, p.width);
  const h = Math.max(0.5, p.height);
  const d = Math.max(0.6, p.depth);
  const baseH = Math.min(p.baseWallHeight ?? 0.35, h * 0.45);
  const vaultH = Math.max(0.25, h - baseH);
  const ribs = Math.max(2, Math.round(p.ribs ?? 5));

  const ribSlot = p.ribMaterial ?? 'trim';
  const ribMat = resolveElementMaterial(element, ctx, ribSlot, { isPrimary: true });
  const stoneMat = ctx.materials.getMaterial('stone', {
    customMaterial: ctx.materialOverrides?.stone,
  });
  const glassMat = ctx.materials.getMaterial('glass', {
    customMaterial: ctx.materialOverrides?.glass,
    transparent: true,
    opacity: 0.58,
  });

  // 1. Beveled Base Perimeter Masonry Wall + Top Sill Molding
  if (baseH > 0.02) {
    const baseWall = createBeveledBox(w, baseH, d, 0.028, 3);
    baseWall.translate(0, baseH / 2, 0);
    const sill = createBeveledBox(w + 0.08, 0.06, d + 0.08, 0.02, 3);
    sill.translate(0, baseH, 0);
    group.add(createStyledMesh(mergeGeometriesSafe([baseWall, sill]), stoneMat, 'vault_base_wall'));
  }

  // 2. Translucent Curved Glass Barrel Vault Shell (extruded arch along X)
  const archHalfZ = Math.max(0.15, d / 2 - 0.03);
  const archSegs = 20;
  const glassShape = new THREE.Shape();
  glassShape.moveTo(-archHalfZ, 0);
  for (let i = 0; i <= archSegs; i++) {
    const ang = Math.PI - (i / archSegs) * Math.PI;
    glassShape.lineTo(Math.cos(ang) * archHalfZ, Math.sin(ang) * vaultH);
  }
  glassShape.closePath();

  const glassGeo = new THREE.ExtrudeGeometry(glassShape, {
    depth: Math.max(0.1, w - 0.06),
    bevelEnabled: false,
    curveSegments: 16,
  });
  glassGeo.translate(0, 0, -(w - 0.06) / 2);
  glassGeo.rotateY(Math.PI / 2);
  glassGeo.translate(0, baseH, 0);
  glassGeo.computeVertexNormals();
  applyWorldBoxUVs(glassGeo, 1.0);
  group.add(createStyledMesh(glassGeo, glassMat, 'vault_glass_shell'));

  // 3. Chunky Beveled Arched Structural Ribs + Longitudinal Purlins + Ridge Spine
  const ribGeos: THREE.BufferGeometry[] = [];
  const ribThick = 0.058;
  const ribRadial = 0.072;

  const ribOuter = new THREE.Shape();
  const outerRZ = d / 2 + 0.02;
  const outerRY = vaultH + ribRadial * 0.7;
  const innerRZ = Math.max(0.08, outerRZ - ribRadial);
  const innerRY = Math.max(0.08, outerRY - ribRadial);

  ribOuter.moveTo(-outerRZ, 0);
  for (let i = 0; i <= archSegs; i++) {
    const ang = Math.PI - (i / archSegs) * Math.PI;
    ribOuter.lineTo(Math.cos(ang) * outerRZ, Math.sin(ang) * outerRY);
  }
  ribOuter.lineTo(innerRZ, 0);
  for (let i = 0; i <= archSegs; i++) {
    const ang = (i / archSegs) * Math.PI;
    ribOuter.lineTo(Math.cos(ang) * innerRZ, Math.sin(ang) * innerRY);
  }
  ribOuter.closePath();

  for (let r = 0; r < ribs; r++) {
    const rx = ribs === 1 ? 0 : -w / 2 + (r / (ribs - 1)) * w;
    const ribGeo = new THREE.ExtrudeGeometry(ribOuter, {
      depth: ribThick,
      bevelEnabled: true,
      bevelThickness: 0.014,
      bevelSize: 0.012,
      bevelSegments: 2,
      curveSegments: 12,
    });
    ribGeo.translate(0, 0, -ribThick / 2);
    ribGeo.rotateY(Math.PI / 2);
    ribGeo.translate(rx, baseH, 0);
    ribGeo.computeVertexNormals();
    applyWorldBoxUVs(ribGeo);
    ribGeos.push(ribGeo);
  }

  // Longitudinal purlins running along the curved vault surface
  const purlinAngles = [Math.PI * 0.22, Math.PI * 0.5, Math.PI * 0.78];
  for (const ang of purlinAngles) {
    const pz = Math.cos(ang) * (outerRZ - ribRadial * 0.35);
    const py = baseH + Math.sin(ang) * (outerRY - ribRadial * 0.35);
    const isRidge = Math.abs(ang - Math.PI * 0.5) < 0.1;
    const bar = createBeveledBox(
      w + 0.08,
      isRidge ? 0.085 : 0.044,
      isRidge ? 0.075 : 0.044,
      0.016,
      2,
    );
    bar.translate(0, py + (isRidge ? 0.02 : 0), pz);
    ribGeos.push(bar);
  }

  // Vertical mullions on both glazed arched ends (±W/2)
  for (const sx of [-1, 1]) {
    const ex = sx * (w / 2 - 0.01);
    for (const frac of [-0.36, 0, 0.36]) {
      const mz = frac * archHalfZ;
      const topH = Math.sqrt(Math.max(0.01, 1 - frac * frac)) * vaultH;
      const mullion = createBeveledBox(0.036, topH, 0.036, 0.01, 2);
      mullion.translate(ex, baseH + topH / 2, mz);
      ribGeos.push(mullion);
    }
  }

  group.add(createStyledMesh(mergeGeometriesSafe(ribGeos), ribMat, 'vault_ribs'));
  return group;
}

/**
 * Generates a stylized segmented architectural dome (`dome`) with:
 * - Chamfered cylindrical drum with molded cornice & optional arched drum windows
 * - Smooth sculpted LatheGeometry dome shell with rich vertical gradient
 * - Projecting curved meridian ribs hugging the dome surface
 * - Optional pillared glowing cupola lantern + turned satin-gold finial
 */
export function buildDome(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as DomeParams;
  const group = new THREE.Group();
  group.name = element.name || 'dome';

  const r = Math.max(0.25, p.radius);
  const h = Math.max(0.25, p.height);
  const drumH = Math.max(0, p.drumHeight ?? 0.3);
  const segs = Math.max(16, Math.min(48, p.segments ?? 24));

  const roofMat = resolveElementMaterial(element, ctx, 'roof', {
    isPrimary: true,
    vertexColors: true,
  });
  const wallMat = ctx.materials.getMaterial('wall', {
    customMaterial: ctx.materialOverrides?.wall,
  });
  const trimMat = ctx.materials.getMaterial('trim', {
    customMaterial: ctx.materialOverrides?.trim,
  });
  const glassMat = ctx.materials.getMaterial('glass', {
    customMaterial: ctx.materialOverrides?.glass,
  });
  const goldMat = ctx.materials.getMaterial('gold', {
    customMaterial: ctx.materialOverrides?.gold,
  });

  // 1. Cylindrical Chamfered Drum (Y = 0 .. drumH)
  if (drumH > 0.02) {
    const drumPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, 0),
      new THREE.Vector2(r * 1.05, 0),
      new THREE.Vector2(r * 1.05, drumH * 0.14),
      new THREE.Vector2(r * 0.99, drumH * 0.22),
      new THREE.Vector2(r * 0.99, drumH * 0.84),
      new THREE.Vector2(r * 1.07, drumH * 0.92),
      new THREE.Vector2(r * 1.05, drumH),
      new THREE.Vector2(0.001, drumH),
    ];
    const drumGeo = new THREE.LatheGeometry(drumPts, segs);
    drumGeo.computeVertexNormals();
    applyWorldBoxUVs(drumGeo, 1.0);
    group.add(createStyledMesh(drumGeo, wallMat, 'dome_drum'));
  }

  // 2. Smooth Sculpted Dome Shell (LatheGeometry, Y = drumH .. drumH + h)
  const profileSteps = 16;
  const domePts: THREE.Vector2[] = [];
  for (let i = 0; i <= profileSteps; i++) {
    const t = i / profileSteps;
    const ang = t * (Math.PI / 2);
    // Slightly fuller classical dome silhouette
    const pr = Math.max(0.001, Math.cos(ang) * r);
    const py = drumH + Math.sin(ang) * h;
    domePts.push(new THREE.Vector2(pr, py));
  }
  const domeGeo = new THREE.LatheGeometry(domePts, segs);
  domeGeo.computeVertexNormals();
  applyWorldBoxUVs(domeGeo, 1.0);
  applyVerticalVertexGradient(
    domeGeo,
    new THREE.Color(0.84, 0.86, 0.91),
    new THREE.Color(0.95, 0.96, 0.98),
    new THREE.Color(1.0, 1.0, 0.98),
    drumH,
    drumH + h,
  );
  group.add(createStyledMesh(domeGeo, roofMat, 'dome_shell'));

  // 3. Curved Meridian Ribs + Base Collar
  const trimGeos: THREE.BufferGeometry[] = [];
  const baseCollar = new THREE.TorusGeometry(r * 1.02, 0.032, 10, segs);
  baseCollar.rotateX(Math.PI / 2);
  baseCollar.translate(0, drumH + 0.01, 0);
  applyWorldBoxUVs(baseCollar);
  trimGeos.push(baseCollar);

  const ribCount = ctx.detailLevel >= 35 ? Math.max(0, Math.round(p.ribs ?? 8)) : 0;
  if (ribCount > 0) {
    const ribSegs = 8;
    for (let i = 0; i < ribCount; i++) {
      const phi = (i / ribCount) * Math.PI * 2;
      for (let s = 0; s < ribSegs; s++) {
        const a0 = (s / ribSegs) * (Math.PI * 0.46);
        const a1 = ((s + 1) / ribSegs) * (Math.PI * 0.46);
        const p0 = new THREE.Vector3(
          Math.cos(a0) * (r + 0.015) * Math.sin(phi),
          drumH + Math.sin(a0) * (h + 0.015),
          Math.cos(a0) * (r + 0.015) * Math.cos(phi),
        );
        const p1 = new THREE.Vector3(
          Math.cos(a1) * (r + 0.015) * Math.sin(phi),
          drumH + Math.sin(a1) * (h + 0.015),
          Math.cos(a1) * (r + 0.015) * Math.cos(phi),
        );
        const dir = new THREE.Vector3().subVectors(p1, p0);
        const len = dir.length();
        if (len > 0.01) {
          const seg = createBeveledBox(0.036, len + 0.015, 0.036, 0.012, 2);
          const q = new THREE.Quaternion().setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            dir.clone().normalize(),
          );
          seg.applyQuaternion(q);
          const mid = p0.clone().add(p1).multiplyScalar(0.5);
          seg.translate(mid.x, mid.y, mid.z);
          trimGeos.push(seg);
        }
      }
    }
  }

  // 4. Optional Pillared Cupola Lantern + Mini Cap
  let apexY = drumH + h;
  if (p.lantern && ctx.detailLevel >= 40) {
    const lanR = Math.max(0.12, r * 0.25);
    const lanH = Math.max(0.18, h * 0.28);
    const lanY = drumH + h - 0.04;

    // Lantern base & cornice rings
    const lanBase = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.001, lanY),
        new THREE.Vector2(lanR * 1.15, lanY),
        new THREE.Vector2(lanR * 1.15, lanY + 0.045),
        new THREE.Vector2(0.001, lanY + 0.045),
      ],
      16,
    );
    applyWorldBoxUVs(lanBase);
    trimGeos.push(lanBase);

    // Glowing lantern glass core
    const glassCore = new THREE.CylinderGeometry(lanR * 0.78, lanR * 0.78, lanH, 14);
    glassCore.translate(0, lanY + 0.04 + lanH / 2, 0);
    applyWorldBoxUVs(glassCore);
    group.add(createStyledMesh(glassCore, glassMat, 'dome_lantern_glass'));

    // 6 mini lantern pillars
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const pil = createBeveledBox(0.032, lanH + 0.02, 0.032, 0.01, 2);
      pil.translate(Math.sin(ang) * lanR * 0.92, lanY + 0.04 + lanH / 2, Math.cos(ang) * lanR * 0.92);
      trimGeos.push(pil);
    }

    // Mini cupola cap
    const capH = lanH * 0.65;
    const capPts: THREE.Vector2[] = [];
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * (Math.PI / 2);
      capPts.push(new THREE.Vector2(Math.max(0.001, Math.cos(a) * lanR * 1.16), lanY + 0.04 + lanH + Math.sin(a) * capH));
    }
    const capGeo = new THREE.LatheGeometry(capPts, 16);
    capGeo.computeVertexNormals();
    applyWorldBoxUVs(capGeo);
    applyUniformVertexColor(capGeo, 0.97, 0.98, 1.0);
    group.add(createStyledMesh(capGeo, roofMat, 'dome_lantern_cap'));

    apexY = lanY + 0.04 + lanH + capH;
  }

  group.add(createStyledMesh(mergeGeometriesSafe(trimGeos), trimMat, 'dome_trim'));

  // 5. Turned Satin-Gold Finial
  if (p.finial && ctx.detailLevel >= 30) {
    const finGeo = createTurnedGoldFinialGeometry(Math.max(0.6, r * 0.9));
    finGeo.translate(0, apexY - 0.015, 0);
    group.add(createStyledMesh(finGeo, goldMat, 'dome_finial'));
  }

  return group;
}
