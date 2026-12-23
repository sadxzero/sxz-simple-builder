import * as THREE from 'three';
import type { MasonryBaseParams, StoneStairsParams } from '../../types/blueprint';
import {
  applyUniformVertexColor,
  applyVerticalVertexGradient,
  applyWorldBoxUVs,
  createBeveledBox,
  createStyledMesh,
  mergeGeometriesSafe,
  mulberry32,
} from './bevelUtils';
import { createGrassTuftsGeometry, type GrassTuftPlacement } from './foliage';
import {
  getPaletteHex,
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

function darkenHex(hex: string, factor: number): string {
  const c = new THREE.Color(hex);
  c.multiplyScalar(factor);
  return '#' + c.getHexString();
}

/**
 * Generates a stylized masonry stone foundation plinth with:
 * - Dark recessed mortar core
 * - Staggered individually beveled rounded ashlar stone blocks along all 4 faces
 *   with seeded subtle depth/height/tonal variation
 * - Overhanging beveled top coping stones
 * - Optional lush beveled green grass terrace inset & custom grassPads
 */
export function buildMasonryBase(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as MasonryBaseParams;
  const group = new THREE.Group();
  group.name = element.name || 'masonry_base';

  const w = Math.max(0.4, p.width);
  const d = Math.max(0.4, p.depth);
  const h = Math.max(0.12, p.height);
  const rng = mulberry32(p.seed ?? 1);

  const stoneHex = element.colorOverride ?? getPaletteHex(ctx, 'stone', '#cfc0aa');
  const mortarHex = p.mortarColor ?? darkenHex(stoneHex, 0.56);

  const mortarMat = ctx.materials.getMaterial('stone', {
    colorOverride: mortarHex,
  });
  const stoneMat = resolveElementMaterial(element, ctx, 'stone', {
    isPrimary: true,
    vertexColors: true,
  });

  const copingH = p.coping ? Math.min(0.085, h * 0.24) : 0;
  const bodyH = Math.max(0.08, h - copingH);
  const blockDepth = Math.min(0.11, Math.min(w, d) * 0.14);

  // 1. Dark recessed mortar core
  const coreW = Math.max(0.15, w - blockDepth * 0.9);
  const coreD = Math.max(0.15, d - blockDepth * 0.9);
  const coreGeo = createBeveledBox(coreW, h - 0.015, coreD, 0.025, 2);
  coreGeo.translate(0, (h - 0.015) / 2, 0);
  group.add(createStyledMesh(coreGeo, mortarMat, 'mortar_core'));

  // 2. Staggered individually beveled ashlar stone blocks on all 4 perimeter faces
  const detailScale = ctx.detailLevel >= 70 ? 1.0 : ctx.detailLevel >= 35 ? 0.75 : 0.55;
  const rawCourses = p.courses ?? Math.max(2, Math.round(bodyH / Math.min(p.blockSize * 0.58, 0.21)));
  const numCourses = Math.max(1, Math.round(rawCourses * detailScale));
  const courseH = bodyH / numCourses;
  const gap = 0.018;
  const targetBlockW = Math.max(0.16, p.blockSize / detailScale);

  const blockGeos: THREE.BufferGeometry[] = [];
  const colorVar = p.colorVariation ?? 0.08;

  const addStoneBlock = (
    bw: number,
    bh: number,
    bd: number,
    tx: number,
    ty: number,
    tz: number,
    rotY = 0,
  ) => {
    const bevel = Math.min(0.028, Math.min(bw, bh, bd) * 0.3);
    const geo = createBeveledBox(bw, bh, bd, bevel, 1);
    if (rotY !== 0) geo.rotateY(rotY);
    geo.translate(tx, ty, tz);

    // Crisp multiplicative warm/cool stone block tonal variation
    const v = (rng() * 2 - 1) * colorVar * 1.45;
    const warm = (rng() * 2 - 1) * colorVar * 0.45;
    const baseShade = 0.93 + v;
    applyUniformVertexColor(
      geo,
      Math.max(0.68, Math.min(1.0, baseShade + warm)),
      Math.max(0.68, Math.min(1.0, baseShade + warm * 0.3)),
      Math.max(0.68, Math.min(1.0, baseShade - warm * 0.55)),
    );
    blockGeos.push(geo);
  };

  // Helper to lay one horizontal run of slightly varied staggered blocks along a face
  const buildFaceCourse = (
    faceLen: number,
    courseIdx: number,
    cy: number,
    bh: number,
    placeBlock: (localX: number, bw: number, protrude: number, dy: number) => void,
  ) => {
    const stagger = courseIdx % 2 === 1;
    const approxCount = Math.max(2, Math.round(faceLen / targetBlockW));
    const weights: number[] = [];
    let totalWeight = 0;

    if (stagger) {
      // Half-size starter block on left and right for authentic running bond
      weights.push(0.55 + rng() * 0.12);
      for (let i = 0; i < approxCount - 1; i++) {
        weights.push(0.86 + rng() * 0.28);
      }
      weights.push(0.55 + rng() * 0.12);
    } else {
      for (let i = 0; i < approxCount; i++) {
        weights.push(0.86 + rng() * 0.28);
      }
    }
    for (const wt of weights) totalWeight += wt;

    let cursor = -faceLen / 2;
    for (let i = 0; i < weights.length; i++) {
      const segW = (weights[i] / totalWeight) * faceLen;
      const bw = Math.max(0.06, segW - gap);
      const localX = cursor + segW / 2;
      const protrude = (rng() * 2 - 1) * 0.016;
      const dy = (rng() * 2 - 1) * 0.004;
      placeBlock(localX, bw, protrude, dy);
      cursor += segW;
    }
  };

  for (let c = 0; c < numCourses; c++) {
    const cy = (c + 0.5) * courseH;
    const bh = Math.max(0.04, courseH - gap * 0.85);
    const frontBackFull = c % 2 === 0;
    const xLen = frontBackFull ? w : Math.max(0.2, w - blockDepth * 1.45);
    const zLen = frontBackFull ? Math.max(0.2, d - blockDepth * 1.45) : d;

    // Front (+Z) and Back (-Z)
    buildFaceCourse(xLen, c, cy, bh, (lx, bw, prot, dy) => {
      addStoneBlock(bw, bh, blockDepth, lx, cy + dy, d / 2 - blockDepth / 2 + prot);
    });
    buildFaceCourse(xLen, c + 1, cy, bh, (lx, bw, prot, dy) => {
      addStoneBlock(bw, bh, blockDepth, lx, cy + dy, -d / 2 + blockDepth / 2 - prot);
    });

    // Right (+X) and Left (-X)
    buildFaceCourse(zLen, c + 1, cy, bh, (lz, bw, prot, dy) => {
      addStoneBlock(bw, bh, blockDepth, w / 2 - blockDepth / 2 + prot, cy + dy, lz, Math.PI / 2);
    });
    buildFaceCourse(zLen, c, cy, bh, (lz, bw, prot, dy) => {
      addStoneBlock(bw, bh, blockDepth, -w / 2 + blockDepth / 2 - prot, cy + dy, lz, Math.PI / 2);
    });
  }

  if (blockGeos.length > 0) {
    const mergedBlocks = mergeGeometriesSafe(blockGeos);
    applyWorldBoxUVs(mergedBlocks, 1.0);
    group.add(createStyledMesh(mergedBlocks, stoneMat, 'ashlar_blocks'));
  }

  // 3. Top Coping Stones & Terrace Cap
  if (p.coping && copingH > 0.01) {
    const copingGeos: THREE.BufferGeometry[] = [];
    const overhang = 0.028;
    const rimW = w + overhang * 2;
    const rimD = d + overhang * 2;
    const rimStrip = Math.min(0.22, Math.min(w, d) * 0.22);
    const copingY = h - copingH / 2;

    // Center stone deck flush with coping
    const deckW = Math.max(0.1, rimW - rimStrip * 1.4);
    const deckD = Math.max(0.1, rimD - rimStrip * 1.4);
    const deckGeo = createBeveledBox(deckW, copingH * 0.92, deckD, 0.02, 2);
    deckGeo.translate(0, copingY - copingH * 0.02, 0);
    applyUniformVertexColor(deckGeo, 0.94, 0.93, 0.92);
    copingGeos.push(deckGeo);

    // Individual perimeter coping slabs along all 4 edges
    const copingStep = Math.max(0.32, p.blockSize * 1.25);
    const addCopingRun = (
      runLen: number,
      place: (pos: number, segW: number) => void,
    ) => {
      const count = Math.max(2, Math.round(runLen / copingStep));
      const stepW = runLen / count;
      for (let i = 0; i < count; i++) {
        place(-runLen / 2 + (i + 0.5) * stepW, stepW - 0.012);
      }
    };

    const pushCoping = (bw: number, bd: number, tx: number, tz: number) => {
      const geo = createBeveledBox(bw, copingH, bd, Math.min(0.026, copingH * 0.36), 3);
      geo.translate(tx, copingY, tz);
      const shade = 0.97 + (rng() * 2 - 1) * colorVar * 0.8;
      applyUniformVertexColor(geo, shade, shade * 0.995, shade * 0.985);
      copingGeos.push(geo);
    };

    addCopingRun(rimW, (lx, segW) => {
      pushCoping(segW, rimStrip, lx, rimD / 2 - rimStrip / 2);
      pushCoping(segW, rimStrip, lx, -rimD / 2 + rimStrip / 2);
    });
    const innerZRun = Math.max(0.1, rimD - rimStrip * 2);
    addCopingRun(innerZRun, (lz, segW) => {
      pushCoping(rimStrip, segW, rimW / 2 - rimStrip / 2, lz);
      pushCoping(rimStrip, segW, -rimW / 2 + rimStrip / 2, lz);
    });

    const mergedCoping = mergeGeometriesSafe(copingGeos);
    applyWorldBoxUVs(mergedCoping, 1.0);
    group.add(createStyledMesh(mergedCoping, stoneMat, 'coping_stones'));
  }

  // 4. Optional Lush Beveled Grass Inset & Grass Terrace Pads
  const hasGrass = p.grassInset || (p.grassPads && p.grassPads.length > 0);
  if (hasGrass) {
    const grassMat = ctx.materials.getMaterial('grass', {
      customMaterial: ctx.materialOverrides?.grass,
      vertexColors: true,
    });
    const grassGeos: THREE.BufferGeometry[] = [];
    const bottomTint = new THREE.Color(0.76, 0.84, 0.72);
    const midTint = new THREE.Color(0.95, 0.98, 0.93);
    const topTint = new THREE.Color(1.0, 1.0, 0.94);

    if (p.grassInset) {
      const margin = Math.min(p.grassMargin ?? 0.18, Math.min(w, d) * 0.35);
      const gw = Math.max(0.15, w - margin * 2);
      const gd = Math.max(0.15, d - margin * 2);
      const gh = Math.max(0.03, p.grassHeight ?? 0.06);
      const grassGeo = createBeveledBox(gw, gh, gd, Math.min(0.036, gh * 0.48), 3);
      grassGeo.translate(0, h + gh * 0.38, 0);
      applyVerticalVertexGradient(grassGeo, bottomTint, midTint, topTint, h - 0.01, h + gh);
      grassGeos.push(grassGeo);
    }

    if (p.grassPads) {
      for (const pad of p.grassPads) {
        const gh = Math.max(0.03, pad.height ?? 0.07);
        const padGeo = createBeveledBox(
          pad.width,
          gh,
          pad.depth,
          Math.min(0.038, gh * 0.48, Math.min(pad.width, pad.depth) * 0.28),
          3,
        );
        padGeo.translate(pad.x, h + gh * 0.42, pad.z);
        applyVerticalVertexGradient(padGeo, bottomTint, midTint, topTint, h - 0.01, h + gh);
        grassGeos.push(padGeo);
      }
    }

    if (grassGeos.length > 0) {
      const mergedGrass = mergeGeometriesSafe(grassGeos);
      applyWorldBoxUVs(mergedGrass, 1.2);
      group.add(createStyledMesh(mergedGrass, grassMat, 'grass_terrace'));
    }

    // Scatter 3D stylized grass-blade tufts around lawn perimeters & open turf edges!
    const includeTufts =
      p.grassTufts !== false && (ctx.includeSubDetailNodes || ctx.detailLevel >= 25);
    if (includeTufts) {
      const tuftDensity = Math.max(0.2, Math.min(2.5, p.grassTuftDensity ?? 1.0));
      const placements: GrassTuftPlacement[] = [];
      const addRectGrassTufts = (cx: number, cz: number, rw: number, rd: number, topY: number) => {
        const perim = 2 * (rw + rd);
        const edgeCount = Math.max(6, Math.round(perim * 2.4 * tuftDensity));
        for (let i = 0; i < edgeCount; i++) {
          const dist = (i / edgeCount) * perim + rng() * 0.14;
          let tx = cx;
          let tz = cz;
          let lx = 0;
          let lz = 0;
          const hw = Math.max(0.06, rw / 2 - 0.08);
          const hd = Math.max(0.06, rd / 2 - 0.08);
          if (dist < rw) {
            tx = cx - hw + (dist / rw) * (hw * 2);
            tz = cz + hd;
            lz = 0.5;
          } else if (dist < rw + rd) {
            tx = cx + hw;
            tz = cz + hd - ((dist - rw) / rd) * (hd * 2);
            lx = 0.5;
          } else if (dist < 2 * rw + rd) {
            tx = cx + hw - ((dist - rw - rd) / rw) * (hw * 2);
            tz = cz - hd;
            lz = -0.5;
          } else {
            tx = cx - hw;
            tz = cz - hd + ((dist - 2 * rw - rd) / rd) * (hd * 2);
            lx = -0.5;
          }
          placements.push({
            x: tx + (rng() - 0.5) * 0.08,
            y: topY,
            z: tz + (rng() - 0.5) * 0.08,
            scale: 0.78 + rng() * 0.42,
            leanOutX: lx,
            leanOutZ: lz,
          });
        }
        // Subtle interior scattered tufts
        const innerCount = Math.max(2, Math.min(14, Math.round(rw * rd * 1.4 * tuftDensity)));
        for (let i = 0; i < innerCount; i++) {
          placements.push({
            x: cx + (rng() - 0.5) * Math.max(0.08, rw - 0.24),
            y: topY,
            z: cz + (rng() - 0.5) * Math.max(0.08, rd - 0.24),
            scale: 0.65 + rng() * 0.38,
          });
        }
      };

      if (p.grassInset) {
        const margin = Math.min(p.grassMargin ?? 0.18, Math.min(w, d) * 0.35);
        const gw = Math.max(0.15, w - margin * 2);
        const gd = Math.max(0.15, d - margin * 2);
        const gh = Math.max(0.03, p.grassHeight ?? 0.06);
        addRectGrassTufts(0, 0, gw, gd, h + gh * 0.85);
      }
      if (p.grassPads) {
        for (const pad of p.grassPads) {
          const gh = Math.max(0.03, pad.height ?? 0.07);
          addRectGrassTufts(pad.x, pad.z, pad.width, pad.depth, h + gh * 0.88);
        }
      }

      if (placements.length > 0) {
        const tuftsGeo = createGrassTuftsGeometry(placements, rng, {
          bladeHeight: 0.11,
          bladeWidth: 0.028,
          bladesPerTuft: 4,
        });
        const tuftsMesh = createStyledMesh(tuftsGeo, grassMat, 'grass_blades');
        tuftsMesh.userData.subMinDetail = 25;
        tuftsMesh.visible = ctx.detailLevel >= 25;
        group.add(tuftsMesh);
      }
    }
  }

  return group;
}

/**
 * Generates a stylized carved stone staircase with beveled treads, subtle nosing overhangs,
 * top landing, and flanking stepped/sloped stone cheek walls with coping caps.
 * Bottom rests at Y=0, climbs from front (+Z) up to back (-Z) at Y=height.
 */
export function buildStoneStairs(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as StoneStairsParams;
  const group = new THREE.Group();
  group.name = element.name || 'stone_stairs';

  const w = Math.max(0.3, p.width);
  const h = Math.max(0.1, p.height);
  const d = Math.max(0.25, p.depth);
  const steps = Math.max(2, Math.round(p.steps ?? 4));
  const cheekW = p.cheekWalls ? Math.min(p.cheekWidth ?? 0.12, w * 0.22) : 0;
  const treadW = Math.max(0.18, w - cheekW * 2);
  const landingD = Math.min(p.topLandingDepth ?? 0.18, d * 0.45);
  const flightD = Math.max(0.12, d - landingD);

  const stoneMat = resolveElementMaterial(element, ctx, 'stone', {
    isPrimary: true,
    vertexColors: true,
  });

  const rng = mulberry32(42);
  const geos: THREE.BufferGeometry[] = [];
  const stepH = h / steps;
  const stepD = flightD / steps;

  // Steps climbing from front (+Z) to back (-Z)
  for (let i = 0; i < steps; i++) {
    const riserTopY = (i + 1) * stepH;
    const stepFrontZ = d / 2 - i * stepD;
    const blockDepth = Math.max(0.06, stepD + 0.03);
    const centerZ = stepFrontZ - blockDepth / 2;

    // Solid riser base
    const riserGeo = createBeveledBox(
      treadW,
      riserTopY - Math.min(0.02, stepH * 0.2),
      blockDepth,
      Math.min(0.02, stepH * 0.25),
      2,
    );
    riserGeo.translate(0, (riserTopY - Math.min(0.02, stepH * 0.2)) / 2, centerZ);
    const s1 = 0.92 + (rng() * 2 - 1) * 0.05;
    applyUniformVertexColor(riserGeo, s1, s1 * 0.99, s1 * 0.98);
    geos.push(riserGeo);

    // Beveled overhanging stone tread nosing
    const nosingH = Math.min(0.042, stepH * 0.36);
    const treadGeo = createBeveledBox(
      treadW + 0.015,
      nosingH,
      stepD + 0.028,
      Math.min(0.018, nosingH * 0.42),
      3,
    );
    treadGeo.translate(0, riserTopY - nosingH / 2, stepFrontZ - stepD / 2 + 0.006);
    const s2 = 0.97 + (rng() * 2 - 1) * 0.04;
    applyUniformVertexColor(treadGeo, s2, s2 * 0.995, s2 * 0.985);
    geos.push(treadGeo);
  }

  // Top landing slab
  if (landingD > 0.02) {
    const landGeo = createBeveledBox(treadW + 0.015, h, landingD + 0.02, 0.026, 3);
    landGeo.translate(0, h / 2, -d / 2 + landingD / 2);
    applyUniformVertexColor(landGeo, 0.96, 0.955, 0.945);
    geos.push(landGeo);
  }

  // Flanking beveled stone cheek walls with stepped coping caps & front newel blocks
  if (p.cheekWalls && cheekW > 0.02) {
    const sideOffset = treadW / 2 + cheekW / 2;
    const cheekSegs = Math.min(steps, 4);
    const segD = d / cheekSegs;

    for (const side of [-1, 1]) {
      const cx = side * sideOffset;
      for (let i = 0; i < cheekSegs; i++) {
        const t = (i + 1) / cheekSegs;
        const ch = Math.max(0.14, h * (0.28 + 0.72 * t) + 0.09);
        const cz = d / 2 - (i + 0.5) * segD;

        const wallGeo = createBeveledBox(cheekW, ch, segD + 0.02, 0.024, 3);
        wallGeo.translate(cx, ch / 2, cz);
        const sc = 0.91 + (rng() * 2 - 1) * 0.05;
        applyUniformVertexColor(wallGeo, sc, sc * 0.99, sc * 0.985);
        geos.push(wallGeo);

        // Overhanging beveled coping cap on each cheek step
        const capH = 0.042;
        const capGeo = createBeveledBox(cheekW + 0.03, capH, segD + 0.026, 0.018, 3);
        capGeo.translate(cx, ch + capH * 0.35, cz);
        applyUniformVertexColor(capGeo, 0.98, 0.975, 0.965);
        geos.push(capGeo);
      }

      // Cozy front newel post finial cap at foot of stairs
      const postH = Math.max(0.18, h * 0.38 + 0.1);
      const postGeo = createBeveledBox(cheekW + 0.04, postH, cheekW + 0.04, 0.024, 3);
      postGeo.translate(cx, postH / 2, d / 2 - cheekW / 2 + 0.02);
      applyUniformVertexColor(postGeo, 0.97, 0.96, 0.95);
      geos.push(postGeo);
    }
  }

  const merged = mergeGeometriesSafe(geos);
  applyWorldBoxUVs(merged, 1.0);
  group.add(createStyledMesh(merged, stoneMat, 'stone_stairs_mesh'));

  return group;
}
