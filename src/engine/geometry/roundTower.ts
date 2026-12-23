import * as THREE from 'three';
import type { BartizanParams, RoundTowerParams } from '../../types/blueprint';
import { resolveTowerDetail } from '../DetailResolver';
import {
  applyUniformVertexColor,
  applyVerticalVertexGradient,
  applyWorldBoxUVs,
  createArchedOpeningShape,
  createBeveledBox,
  createOpeningFrameGeometry,
  createStyledMesh,
  mergeGeometriesSafe,
  mulberry32,
  sanitizeGeometry,
} from './bevelUtils';
import { createTurnedGoldFinialGeometry } from './pitchedRoof';
import {
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

/**
 * Helper: builds a layered scalloped overlapping shingle conical spire (plus crisp rolled cream eave rim).
 */
function buildScallopedSpire(
  baseRadius: number,
  spireHeight: number,
  baseY: number,
  shingleTiers: number,
  radialSegments: number,
  roofMat: THREE.MeshStandardMaterial,
  trimMat: THREE.MeshStandardMaterial,
): { spireMesh: THREE.Mesh; collarMesh: THREE.Mesh } {
  const safeR = Math.max(0.08, baseRadius);
  const safeH = Math.max(0.18, spireHeight);
  const tiers = Math.max(2, Math.round(shingleTiers));
  const segs = Math.max(16, radialSegments);

  // Rolled cream eave rim torus/collar right under the spire skirt (sleek, tight Screen-2 profile)
  const rimPts: THREE.Vector2[] = [
    new THREE.Vector2(safeR * 0.88, baseY - 0.026),
    new THREE.Vector2(safeR * 0.99, baseY - 0.022),
    new THREE.Vector2(safeR * 1.02, baseY - 0.002),
    new THREE.Vector2(safeR * 1.01, baseY + 0.022),
    new THREE.Vector2(safeR * 0.94, baseY + 0.032),
    new THREE.Vector2(safeR * 0.86, baseY + 0.024),
  ];
  const collarGeo = new THREE.LatheGeometry(rimPts, segs);
  collarGeo.computeVertexNormals();
  applyWorldBoxUVs(collarGeo, 1.4);

  const tierGeos: THREE.BufferGeometry[] = [];
  const tierH = safeH / tiers;

  // Inner seamless spire core so overlapping tiers never reveal a tiny sliver from below
  const corePts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, baseY),
    new THREE.Vector2(safeR * 0.93, baseY),
    new THREE.Vector2(safeR * 0.53, baseY + safeH * 0.45),
    new THREE.Vector2(safeR * 0.21, baseY + safeH * 0.78),
    new THREE.Vector2(0.001, baseY + safeH),
  ];
  const coreGeo = new THREE.LatheGeometry(corePts, segs);
  coreGeo.computeVertexNormals();
  applyWorldBoxUVs(coreGeo, 1.4);
  applyVerticalVertexGradient(
    coreGeo,
    new THREE.Color(0.74, 0.78, 0.86),
    new THREE.Color(0.88, 0.91, 0.96),
    new THREE.Color(0.98, 0.99, 1.0),
    baseY,
    baseY + safeH,
  );
  tierGeos.push(coreGeo);

  // Overlapping scalloped conical shingle skirts (crisp slender fairytale cone, never bulbous!)
  const curveR = (t: number) => {
    const linear = Math.max(0, 1 - t);
    return safeR * Math.pow(linear, 1.06);
  };

  for (let i = 0; i < tiers; i++) {
    const t0 = i / tiers;
    const t1 = Math.min(1, (i + 1) / tiers + 0.035);
    const y0 = baseY + i * tierH - (i > 0 ? 0.014 : 0);
    const y1 = baseY + Math.min(safeH, (i + 1) * tierH + (i < tiers - 1 ? 0.016 : 0));

    const rBot = Math.max(0.024, curveR(t0) + 0.016 * (1 - t0 * 0.55));
    const rMid = Math.max(0.012, curveR((t0 + t1) * 0.5) + 0.006 * (1 - t0 * 0.5));
    const rTop = i === tiers - 1 ? 0.002 : Math.max(0.008, curveR(t1));

    const pts: THREE.Vector2[] = [
      new THREE.Vector2(Math.max(0.004, rBot * 0.89), y0 + 0.01),
      new THREE.Vector2(rBot, y0 + 0.003),
      new THREE.Vector2(rBot * 1.008, y0 + 0.016),
      new THREE.Vector2(rMid, (y0 + y1) * 0.5),
      new THREE.Vector2(rTop, y1),
    ];

    const tierGeo = new THREE.LatheGeometry(pts, segs);

    // Subtle scalloped shingle ripple along bottom hem of each tier
    const pos = tierGeo.getAttribute('position');
    const scallopWaves = Math.max(8, Math.round(segs * 0.5));
    for (let v = 0; v < pos.count; v++) {
      const vx = pos.getX(v);
      const vy = pos.getY(v);
      const vz = pos.getZ(v);
      const localT = Math.max(0, Math.min(1, (vy - y0) / Math.max(1e-4, y1 - y0)));
      if (localT < 0.35) {
        const ang = Math.atan2(vz, vx);
        const phase = ang * scallopWaves + (i % 2) * Math.PI;
        const ripple = 1 + 0.012 * (1 - localT / 0.35) * Math.cos(phase);
        pos.setXYZ(v, vx * ripple, vy - 0.008 * (1 - localT / 0.35) * Math.abs(Math.sin(phase * 0.5)), vz * ripple);
      }
    }
    pos.needsUpdate = true;
    tierGeo.computeVertexNormals();
    applyWorldBoxUVs(tierGeo, 1.5);

    // Crisp darker shadow lip under each shingle overlap + sunlit upper course progression
    const baseCourse = 0.78 + t0 * 0.16;
    applyVerticalVertexGradient(
      tierGeo,
      new THREE.Color(baseCourse * 0.8, baseCourse * 0.83, Math.min(1.0, baseCourse * 0.92)),
      new THREE.Color(baseCourse * 0.96, baseCourse * 0.98, Math.min(1.0, baseCourse * 1.02)),
      new THREE.Color(Math.min(1.0, baseCourse * 1.04), Math.min(1.0, baseCourse * 1.05), 1.0),
      y0,
      y1,
    );
    tierGeos.push(tierGeo);
  }

  const spireMesh = createStyledMesh(mergeGeometriesSafe(tierGeos), roofMat, 'tower_spire');
  const collarMesh = createStyledMesh(collarGeo, trimMat, 'tower_spire_collar');
  return { spireMesh, collarMesh };
}

/**
 * Helper: builds a curved projecting arched/pointed/rect window niche attached tangent to a cylinder.
 */
function buildCurvedWindowNiche(
  radiusAtY: number,
  angle: number,
  rowY: number,
  winW: number,
  winH: number,
  style: 'arched' | 'pointed' | 'rect',
  glowing: boolean,
  trimMat: THREE.MeshStandardMaterial,
  glassMat: THREE.MeshStandardMaterial,
): THREE.Group {
  const niche = new THREE.Group();
  const safeW = Math.max(0.08, Math.min(winW, radiusAtY * 0.85));
  const safeH = Math.max(0.12, winH);
  const frameW = Math.max(0.024, Math.min(0.044, safeW * 0.18));

  // Account for cylinder curvature sagitta across frame width so edges embed cleanly into shaft
  // while the window aperture and glass sit strictly proud of the cylinder apex!
  const outerHalfW = Math.min(radiusAtY * 0.92, safeW / 2 + frameW);
  const sagitta =
    radiusAtY - Math.sqrt(Math.max(0, radiusAtY * radiusAtY - outerHalfW * outerHalfW));
  const backEmbed = Math.max(0.065, sagitta + 0.04);
  const frontProud = 0.036;
  const frameD = backEmbed + frontProud;

  // Frame extends from z = -backEmbed (deep inside shaft) to z = +frontProud (proud of shaft)
  const frameGeo = createOpeningFrameGeometry(safeW, safeH, style, frameW, frameD, false);
  frameGeo.translate(0, 0, (frontProud - backEmbed) * 0.5);

  // Projecting sill also embeds cleanly back into shaft and projects past frame front
  const sillD = backEmbed + frontProud + 0.024;
  const sillGeo = createBeveledBox(safeW + frameW * 2.4, 0.036, sillD, 0.012, 2);
  sillGeo.translate(0, -0.018, (frontProud + 0.024 - backEmbed) * 0.5);

  niche.add(createStyledMesh(mergeGeometriesSafe([frameGeo, sillGeo]), trimMat, 'tower_win_frame'));

  // Recessed glowing/umber glass pane strictly proud of the cylinder apex (z = +0.006 .. +0.018)
  const glassShape = createArchedOpeningShape(0, 0, safeW + 0.01, safeH + 0.01, style, 10);
  const glassGeo = new THREE.ExtrudeGeometry(glassShape, {
    depth: 0.012,
    bevelEnabled: false,
    curveSegments: 10,
  });
  glassGeo.translate(0, -0.003, 0.006);
  applyWorldBoxUVs(glassGeo, 2.0);
  niche.add(createStyledMesh(glassGeo, glassMat, glowing ? 'tower_win_glass' : 'tower_win_dark'));

  // Mount proud of cylinder apex so white tower wall NEVER slices through the window center!
  const mountR = radiusAtY + 0.004;
  niche.position.set(Math.sin(angle) * mountR, rowY, Math.cos(angle) * mountR);
  niche.rotation.y = angle;
  return niche;
}

/**
 * Generates a stylized medieval cylindrical tower (`round_tower`) with:
 * - Flared chamfered stone base plinth (+ subtle beveled ashlar band at high detail)
 * - Smooth organic LatheGeometry tower shaft with subtle entasis
 * - Upper projecting corbelled collar + ring of beveled stone corbel brackets + optional wide gallery drum
 * - Ring of individually beveled crenellation merlons (respecting resolveTowerDetail)
 * - Projecting arched glowing window niches around cylinder
 * - Layered scalloped overlapping shingle conical spire + rolled cream eave rim
 * - Turned satin-gold needle finial
 */
export function buildRoundTower(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as RoundTowerParams;
  const group = new THREE.Group();
  group.name = element.name || 'round_tower';

  const td = resolveTowerDetail(ctx.detailLevel);
  const r = Math.max(0.18, p.radius);
  const h = Math.max(0.45, p.height);
  const topR = Math.max(0.14, p.topRadius ?? r * 0.95);
  const plinthH = Math.min(p.basePlinthHeight ?? 0.22, h * 0.35);
  const segs = Math.max(16, Math.min(48, p.radialSegments ?? 28));

  const wallMat = resolveElementMaterial(element, ctx, 'wall', { isPrimary: true });
  const stoneMat = ctx.materials.getMaterial('stone', {
    customMaterial: ctx.materialOverrides?.stone,
    vertexColors: true,
  });
  const trimMat = ctx.materials.getMaterial('trim', {
    customMaterial: ctx.materialOverrides?.trim,
  });
  const roofMat = ctx.materials.getMaterial('roof', {
    customMaterial: ctx.materialOverrides?.roof,
    vertexColors: true,
  });
  const goldMat = ctx.materials.getMaterial('gold', {
    customMaterial: ctx.materialOverrides?.gold,
  });

  // 1. Flared Chamfered Stone Base Plinth
  if (plinthH > 0.02) {
    const baseR = r * 1.16;
    const plinthPts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, 0),
      new THREE.Vector2(baseR, 0),
      new THREE.Vector2(baseR * 1.01, plinthH * 0.16),
      new THREE.Vector2(r * 1.1, plinthH * 0.78),
      new THREE.Vector2(r * 1.04, plinthH * 0.96),
      new THREE.Vector2(r * 0.99, plinthH + 0.02),
    ];
    const plinthGeo = new THREE.LatheGeometry(plinthPts, segs);
    plinthGeo.computeVertexNormals();
    applyWorldBoxUVs(plinthGeo, 1.2);
    applyUniformVertexColor(plinthGeo, 0.93, 0.92, 0.91);

    group.add(createStyledMesh(plinthGeo, stoneMat, 'tower_base_plinth'));

    // Staggered curved stone blocks wrapping the base plinth (subMinDetail=50 toggle!)
    if (ctx.includeSubDetailNodes || ctx.detailLevel >= 50) {
      const blockGeos: THREE.BufferGeometry[] = [];
      const rng = mulberry32(211);
      const bandBlocks = Math.max(6, Math.round((2 * Math.PI * r) / 0.28));
      const blockW = ((2 * Math.PI * (r * 1.11)) / bandBlocks) * 0.9;
      const bandH = Math.max(0.06, plinthH * 0.44);
      const baseBlk = createBeveledBox(blockW, bandH * 0.88, 0.065, 0.018, 2);
      for (let row = 0; row < 2; row++) {
        const by = plinthH * (0.24 + row * 0.44);
        const br = THREE.MathUtils.lerp(baseR, r * 1.05, 0.24 + row * 0.44) - 0.02;
        for (let i = 0; i < bandBlocks; i++) {
          const ang = ((i + (row % 2) * 0.5) / bandBlocks) * Math.PI * 2;
          const blk = baseBlk.clone();
          blk.rotateY(ang);
          blk.translate(Math.sin(ang) * br, by, Math.cos(ang) * br);
          const s = 0.9 + (rng() * 2 - 1) * 0.06;
          applyUniformVertexColor(blk, s, s * 0.99, s * 0.98);
          blockGeos.push(blk);
        }
      }
      baseBlk.dispose();
      const blocksMesh = createStyledMesh(
        mergeGeometriesSafe(blockGeos),
        stoneMat,
        'tower_plinth_blocks',
      );
      blocksMesh.userData.subMinDetail = 50;
      blocksMesh.visible = ctx.detailLevel >= 50;
      group.add(blocksMesh);
    }
  }

  // 2. Smooth Organic LatheGeometry Tower Shaft
  // When galleryRing is true, place the iconic projecting corbelled observation collar
  // at mid-upper shaft (~0.62..0.77 * h) below a slightly narrower upper drum + crenellated parapet!
  const collarH = p.corbelRing ? Math.min(0.24, h * 0.11) : 0;
  const trimGeos: THREE.BufferGeometry[] = [];
  const corbelTrimGeos: THREE.BufferGeometry[] = [];

  let parapetR: number;
  let galleryCollarStartY = 0;
  let galleryDrumBotY = 0;
  let galleryDrumTopY = 0;
  let galleryR = topR;
  let upperDrumR = topR;
  let upperCollarStartY = 0;
  let shaftTopY = h;

  const shaftPts: THREE.Vector2[] = [];

  if (p.galleryRing) {
    galleryCollarStartY = Math.max(plinthH + 0.2, h * 0.58);
    galleryDrumBotY = galleryCollarStartY + Math.max(0.14, collarH * 0.9);
    galleryDrumTopY = Math.min(h - 0.35, Math.max(galleryDrumBotY + 0.18, h * 0.77));
    galleryR = topR * (p.galleryRadiusMult ?? 1.16);
    upperDrumR = topR * 0.95;
    parapetR = topR * (p.corbelRing ? 1.07 : 1.0);
    upperCollarStartY = Math.max(galleryDrumTopY + 0.08, h - Math.min(0.2, h * 0.08));

    shaftPts.push(
      new THREE.Vector2(r * 0.98, Math.max(0, plinthH - 0.01)),
      new THREE.Vector2(r * 1.005, plinthH + (galleryCollarStartY - plinthH) * 0.35),
      new THREE.Vector2(THREE.MathUtils.lerp(r, topR, 0.7), plinthH + (galleryCollarStartY - plinthH) * 0.75),
      new THREE.Vector2(topR, galleryCollarStartY),
      // Projecting mid-upper corbelled observation gallery ring
      new THREE.Vector2(topR * 1.04, galleryCollarStartY + (galleryDrumBotY - galleryCollarStartY) * 0.4),
      new THREE.Vector2(galleryR, galleryDrumBotY),
      new THREE.Vector2(galleryR, galleryDrumTopY),
      new THREE.Vector2(galleryR * 0.96, galleryDrumTopY + 0.025),
      // Slightly narrower upper watchtower drum rising to top crenellated parapet
      new THREE.Vector2(upperDrumR, galleryDrumTopY + 0.04),
      new THREE.Vector2(upperDrumR, upperCollarStartY),
      new THREE.Vector2(parapetR, h - 0.03),
      new THREE.Vector2(parapetR * 0.97, h),
      new THREE.Vector2(0.001, h),
    );
  } else {
    galleryR = topR * (p.corbelRing ? 1.08 : 1.0);
    parapetR = galleryR;
    shaftTopY = Math.max(plinthH + 0.15, h - collarH);

    shaftPts.push(
      new THREE.Vector2(r * 0.98, Math.max(0, plinthH - 0.01)),
      new THREE.Vector2(r * 1.008, plinthH + (shaftTopY - plinthH) * 0.25),
      new THREE.Vector2(THREE.MathUtils.lerp(r, topR, 0.55) * 1.004, plinthH + (shaftTopY - plinthH) * 0.6),
      new THREE.Vector2(topR, shaftTopY),
    );

    if (p.corbelRing) {
      shaftPts.push(
        new THREE.Vector2(topR * 1.03, shaftTopY + collarH * 0.35),
        new THREE.Vector2(galleryR * 0.98, shaftTopY + collarH * 0.85),
        new THREE.Vector2(galleryR, h - 0.025),
      );
    } else {
      shaftPts.push(new THREE.Vector2(galleryR, h - 0.025));
    }
    shaftPts.push(
      new THREE.Vector2(galleryR * 0.96, h),
      new THREE.Vector2(0.001, h),
    );
  }

  const shaftGeo = new THREE.LatheGeometry(shaftPts, segs);
  shaftGeo.computeVertexNormals();
  applyWorldBoxUVs(shaftGeo, 1.0);
  group.add(createStyledMesh(shaftGeo, wallMat, 'tower_shaft'));

  // Helper to place a ring of individual beveled stone corbel brackets under a collar flare
  const addCorbelRing = (baseR: number, flareR: number, y0: number, y1: number) => {
    const cH = Math.max(0.08, y1 - y0);
    const corbelCount = Math.max(8, Math.round((2 * Math.PI * baseR) / 0.23));
    const corbW = Math.min(0.072, ((2 * Math.PI * baseR) / corbelCount) * 0.42);
    const corbD = Math.max(0.055, flareR - baseR + 0.048);
    const baseCorb = createBeveledBox(corbW, cH * 0.88, corbD, 0.014, 2);
    baseCorb.rotateX(-0.22);
    const cr = (baseR + flareR) * 0.5;
    for (let i = 0; i < corbelCount; i++) {
      const ang = (i / corbelCount) * Math.PI * 2;
      const corb = baseCorb.clone();
      corb.rotateY(ang);
      corb.translate(Math.sin(ang) * cr, y0 + cH * 0.48, Math.cos(ang) * cr);
      corbelTrimGeos.push(corb);
    }
    baseCorb.dispose();
  };

  // Trim moldings & individual stone corbel brackets (subMinDetail=50 visibility toggle!)
  if (p.galleryRing) {
    // Prominent rolled cream trim rings framing the mid-upper observation gallery
    const galTop = new THREE.TorusGeometry(galleryR + 0.018, 0.032, 10, segs);
    galTop.rotateX(Math.PI / 2);
    galTop.translate(0, galleryDrumTopY, 0);
    applyWorldBoxUVs(galTop);
    trimGeos.push(galTop);

    const galBot = new THREE.TorusGeometry(galleryR + 0.014, 0.026, 8, segs);
    galBot.rotateX(Math.PI / 2);
    galBot.translate(0, galleryDrumBotY, 0);
    applyWorldBoxUVs(galBot);
    trimGeos.push(galBot);

    if (p.corbelRing && (ctx.includeSubDetailNodes || td.showCorbels)) {
      addCorbelRing(topR, galleryR, galleryCollarStartY, galleryDrumBotY);
      addCorbelRing(upperDrumR, parapetR, upperCollarStartY, h - 0.02);
    }

    const crownTrim = new THREE.TorusGeometry(parapetR + 0.014, 0.028, 10, segs);
    crownTrim.rotateX(Math.PI / 2);
    crownTrim.translate(0, h - 0.022, 0);
    applyWorldBoxUVs(crownTrim);
    trimGeos.push(crownTrim);
  } else if (p.corbelRing && (ctx.includeSubDetailNodes || td.showCorbels)) {
    const ringGeo = new THREE.TorusGeometry(parapetR + 0.014, 0.028, 10, segs);
    ringGeo.rotateX(Math.PI / 2);
    ringGeo.translate(0, h - 0.028, 0);
    applyWorldBoxUVs(ringGeo);
    corbelTrimGeos.push(ringGeo);

    const lowerRing = new THREE.TorusGeometry(topR + 0.016, 0.022, 8, segs);
    lowerRing.rotateX(Math.PI / 2);
    lowerRing.translate(0, shaftTopY + 0.02, 0);
    applyWorldBoxUVs(lowerRing);
    corbelTrimGeos.push(lowerRing);

    addCorbelRing(topR, parapetR, shaftTopY, h - 0.02);
  }

  // Exact shaft radius lookup at arbitrary height Y so window niches seat seamlessly
  const getRadiusAtY = (y: number): number => {
    if (p.galleryRing) {
      if (y >= galleryDrumBotY - 0.04 && y <= galleryDrumTopY + 0.02) {
        return galleryR;
      }
      if (y > galleryDrumTopY + 0.02) {
        if (y >= upperCollarStartY) {
          const t = Math.max(0, Math.min(1, (y - upperCollarStartY) / Math.max(0.05, h - upperCollarStartY)));
          return THREE.MathUtils.lerp(upperDrumR, parapetR, t);
        }
        return upperDrumR;
      }
      const tLow = Math.max(
        0,
        Math.min(1, (y - plinthH) / Math.max(0.1, galleryCollarStartY - plinthH)),
      );
      return THREE.MathUtils.lerp(r, topR, tLow);
    }
    const tH = Math.max(0, Math.min(1, (y - plinthH) / Math.max(0.1, shaftTopY - plinthH)));
    return THREE.MathUtils.lerp(r, topR, tH);
  };

  // 3. Ring of Individually Beveled Crenellation Merlons
  const merlonH = p.crenellations && td.showCrenellations ? Math.min(0.24, Math.max(0.15, r * 0.34)) : 0;
  if (p.crenellations && td.showCrenellations) {
    const merlonCount = Math.max(4, Math.round(p.merlonCount ?? 10));
    const merlonArc = (2 * Math.PI * parapetR) / merlonCount;
    const merlonW = Math.max(0.065, merlonArc * 0.54);
    const merlonD = Math.min(0.11, Math.max(0.072, parapetR * 0.18));
    const merlonGeos: THREE.BufferGeometry[] = [];
    const capGeos: THREE.BufferGeometry[] = [];
    const baseMerlon = createBeveledBox(merlonW, merlonH, merlonD, 0.018, 2);
    const baseCap = createBeveledBox(merlonW + 0.028, 0.036, merlonD + 0.028, 0.014, 2);
    const mr = parapetR - merlonD * 0.34;

    for (let i = 0; i < merlonCount; i++) {
      const ang = (i / merlonCount) * Math.PI * 2;

      const mGeo = baseMerlon.clone();
      mGeo.rotateY(ang);
      mGeo.translate(Math.sin(ang) * mr, h + merlonH * 0.48, Math.cos(ang) * mr);
      merlonGeos.push(mGeo);

      // Overhanging beveled stone coping cap on each merlon
      const capGeo = baseCap.clone();
      capGeo.rotateY(ang);
      capGeo.translate(Math.sin(ang) * mr, h + merlonH + 0.01, Math.cos(ang) * mr);
      capGeos.push(capGeo);
    }
    baseMerlon.dispose();
    baseCap.dispose();

    group.add(createStyledMesh(mergeGeometriesSafe(merlonGeos), wallMat, 'tower_crenellations'));
    trimGeos.push(...capGeos);
  }

  if (trimGeos.length > 0) {
    group.add(createStyledMesh(mergeGeometriesSafe(trimGeos), trimMat, 'tower_trim'));
  }
  if (corbelTrimGeos.length > 0) {
    const corbelMesh = createStyledMesh(
      mergeGeometriesSafe(corbelTrimGeos),
      trimMat,
      'tower_corbels',
    );
    corbelMesh.userData.subMinDetail = 50;
    corbelMesh.visible = td.showCorbels;
    group.add(corbelMesh);
  }

  // 4. Projecting Curved Arched Window Niches around the Cylinder
  if (p.windowRows && p.windowRows.length > 0) {
    const glowMat = ctx.materials.getMaterial('glass', {
      customMaterial: ctx.materialOverrides?.glass,
    });
    const darkMat = ctx.materials.getMaterial('glass', {
      colorOverride: '#4c3d38',
      lockStaticColor: true,
      emissive: '#000000',
      emissiveIntensity: 0,
    });

    p.windowRows.forEach((row, rIdx) => {
      if (row.secondary && ctx.detailLevel < 45) return;
      const count = Math.max(1, Math.round(row.count * td.windowCountFactor));
      const winW = row.width * td.windowScale;
      const winH = row.height * td.windowScale;

      const radiusAtY = getRadiusAtY(row.rowY + winH * 0.5);

      // Bias first window toward trimetric front-right (+Z / +X, ~0.55 rad) so always prominent
      const startAngle = count === 1 ? 0.55 : 0.45 + (rIdx % 2) * (Math.PI / count);
      for (let i = 0; i < count; i++) {
        const ang = startAngle + (i / count) * Math.PI * 2;
        const niche = buildCurvedWindowNiche(
          radiusAtY,
          ang,
          row.rowY,
          winW,
          winH,
          row.style,
          row.glowing,
          trimMat,
          row.glowing ? glowMat : darkMat,
        );
        niche.name = `opening_tower_${rIdx}_${i}`;
        group.add(niche);
      }
    });
  }

  // 5. Layered Scalloped Overlapping Shingle Conical Spire
  const spireH = Math.max(0, p.spireHeight ?? 1.2);
  let apexY = h + merlonH;

  if (spireH > 0.05) {
    // When crenellations are active, seat spire cleanly atop/within the parapet so every merlon reads clearly!
    const hasCren = merlonH > 0;
    const spireBaseY = hasCren ? h + merlonH * 0.88 : h - 0.015;
    const clampedOverhang = hasCren
      ? Math.min(p.spireOverhang ?? 0.04, 0.04)
      : Math.min(p.spireOverhang ?? 0.08, 0.07);
    const spireR = parapetR + clampedOverhang;
    const tiers = Math.max(2, Math.round((p.shingleTiers ?? 5) * td.shingleRowsScale));

    const { spireMesh, collarMesh } = buildScallopedSpire(
      spireR,
      spireH,
      spireBaseY,
      tiers,
      segs,
      roofMat,
      trimMat,
    );
    group.add(collarMesh);
    group.add(spireMesh);
    apexY = spireBaseY + spireH;
  }

  // 6. Turned Satin-Gold Needle Finial (subMinDetail=30 visibility toggle!)
  if (p.finial && (ctx.includeSubDetailNodes || td.showFinial)) {
    const finialScale = Math.max(0.7, Math.min(1.5, r * 1.9));
    const finGeo = createTurnedGoldFinialGeometry(finialScale);
    finGeo.translate(0, apexY - 0.02, 0);
    const finMesh = createStyledMesh(finGeo, goldMat, 'tower_finial');
    finMesh.userData.subMinDetail = 30;
    finMesh.visible = td.showFinial;
    group.add(finMesh);
  }

  return group;
}

/**
 * Generates a cantilevered corner/wall bartizan mini-turret (`bartizan`) with:
 * - Tapered stepped stone corbel base (bottom tip at Y = 0)
 * - Smooth cylindrical turret drum with rolled top & bottom trim moldings
 * - Recessed glowing arched slit windows
 * - Layered scalloped conical shingled spire + rolled cream eave rim + satin-gold finial
 */
export function buildBartizan(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as BartizanParams;
  const group = new THREE.Group();
  group.name = element.name || 'bartizan';

  const td = resolveTowerDetail(ctx.detailLevel);
  const r = Math.max(0.12, p.radius);
  const corbelH = Math.max(0.14, p.corbelHeight ?? 0.32);
  const h = Math.max(0.28, p.height);
  const spireH = Math.max(0, p.spireHeight ?? 0.65);
  const segs = 22;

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

  // 1. Stepped Tapered Stone Corbel Base (Y = 0 .. corbelH)
  const corbelPts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, 0),
    new THREE.Vector2(r * 0.24, corbelH * 0.14),
    new THREE.Vector2(r * 0.34, corbelH * 0.26),
    new THREE.Vector2(r * 0.58, corbelH * 0.5),
    new THREE.Vector2(r * 0.68, corbelH * 0.62),
    new THREE.Vector2(r * 0.94, corbelH * 0.84),
    new THREE.Vector2(r * 1.1, corbelH * 0.94),
    new THREE.Vector2(r * 1.06, corbelH),
  ];
  const corbelGeo = new THREE.LatheGeometry(corbelPts, segs);
  corbelGeo.computeVertexNormals();
  applyWorldBoxUVs(corbelGeo, 1.6);
  group.add(createStyledMesh(corbelGeo, trimMat, 'bartizan_corbel'));

  // 2. Smooth Cylindrical Turret Body (Y = corbelH .. corbelH + h)
  const bodyPts: THREE.Vector2[] = [
    new THREE.Vector2(r * 0.98, corbelH),
    new THREE.Vector2(r, corbelH + h * 0.15),
    new THREE.Vector2(r * 0.99, corbelH + h * 0.85),
    new THREE.Vector2(r * 1.05, corbelH + h - 0.02),
    new THREE.Vector2(r * 1.02, corbelH + h),
    new THREE.Vector2(0.001, corbelH + h),
  ];
  const bodyGeo = new THREE.LatheGeometry(bodyPts, segs);
  bodyGeo.computeVertexNormals();
  applyWorldBoxUVs(bodyGeo, 1.4);
  group.add(createStyledMesh(bodyGeo, wallMat, 'bartizan_body'));

  // 3. Cute Glowing Arched Windows around the Turret
  const winCount = Math.max(0, Math.round((p.windowCount ?? 3) * td.windowCountFactor));
  if (winCount > 0) {
    const winW = Math.min(r * 0.56, 0.16);
    const winH = Math.min(h * 0.42, 0.26);
    const winY = corbelH + h * 0.42;
    for (let i = 0; i < winCount; i++) {
      const ang = 0.5 + (i / winCount) * Math.PI * 2;
      const niche = buildCurvedWindowNiche(
        r,
        ang,
        winY,
        winW,
        winH,
        'arched',
        true,
        trimMat,
        glassMat,
      );
      niche.name = `opening_bartizan_${i}`;
      group.add(niche);
    }
  }

  // 4. Layered Shingled Conical Cap + Satin-Gold Finial
  let topY = corbelH + h;
  if (spireH > 0.05) {
    const tiers = Math.max(2, Math.round(4 * td.shingleRowsScale));
    const { spireMesh, collarMesh } = buildScallopedSpire(
      r * 1.12,
      spireH,
      topY - 0.012,
      tiers,
      segs,
      roofMat,
      trimMat,
    );
    group.add(collarMesh);
    group.add(spireMesh);
    topY = topY - 0.015 + spireH;
  }

  if (p.finial && td.showFinial) {
    const finGeo = createTurnedGoldFinialGeometry(Math.max(0.55, r * 2.2));
    finGeo.translate(0, topY - 0.015, 0);
    group.add(createStyledMesh(finGeo, goldMat, 'bartizan_finial'));
  }

  return group;
}
