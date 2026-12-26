import * as THREE from 'three';
import type { OrganicTimberParams } from '../../types/blueprint';
import {
  applyUniformVertexColor,
  applyWorldBoxUVs,
  createStyledMesh,
  mergeGeometriesSafe,
  mulberry32,
  sanitizeGeometry,
} from './bevelUtils';
import {
  hasMaterialColorOverrideOrDisabled,
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

/**
 * Sweeps a watertight chamfered 8-edge hand-hewn timber section along a 3D CatmullRomCurve3
 * with organic wobble, subtle knot swells, flat/beveled caps, and uniform vertex tone.
 */
function createHewnTimberSegment(
  points: THREE.Vector3[],
  secWidth: number,
  secHeight: number,
  options: {
    rings?: number;
    warp?: number;
    rng: () => number;
    toneR: number;
    toneG: number;
    toneB: number;
    clampMinY?: number;
    upHint?: THREE.Vector3;
  },
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const rings = Math.max(4, options.rings ?? 10);
  const warp = Math.max(0, options.warp ?? 0.08);
  const rng = options.rng;
  const hw = Math.max(0.012, secWidth * 0.5);
  const hh = Math.max(0.012, secHeight * 0.5);
  const ch = 0.22; // 22% chamfered edge for chunky stylized hand-hewn beams

  // 8-point chamfered octagon cross-section (CCW)
  const profile: Array<[number, number]> = [
    [-hw * (1 - ch), -hh],
    [hw * (1 - ch), -hh],
    [hw, -hh * (1 - ch)],
    [hw, hh * (1 - ch)],
    [hw * (1 - ch), hh],
    [-hw * (1 - ch), hh],
    [-hw, hh * (1 - ch)],
    [-hw, -hh * (1 - ch)],
  ];
  const profCount = profile.length;

  const phaseA = rng() * Math.PI * 2;
  const phaseB = rng() * Math.PI * 2;
  const knotT = 0.25 + rng() * 0.5;
  const knotAmp = warp * (0.35 + rng() * 0.35);

  const centers: THREE.Vector3[] = [];
  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    centers.push(curve.getPoint(t));
    const tan = curve.getTangent(t);
    if (tan.lengthSq() > 1e-10) tan.normalize();
    else tan.set(1, 0, 0);
    tangents.push(tan);
  }

  // Parallel transport frames initialized with stable world-up hint
  const upHint = options.upHint?.clone() ?? new THREE.Vector3(0, 1, 0);
  if (Math.abs(tangents[0].dot(upHint)) > 0.92) {
    upHint.set(0, 0, 1);
  }
  const side0 = new THREE.Vector3().crossVectors(tangents[0], upHint).normalize();
  const up0 = new THREE.Vector3().crossVectors(side0, tangents[0]).normalize();

  const frameSides: THREE.Vector3[] = [side0];
  const frameUps: THREE.Vector3[] = [up0];
  const rotQ = new THREE.Quaternion();

  for (let i = 1; i <= rings; i++) {
    rotQ.setFromUnitVectors(tangents[i - 1], tangents[i]);
    const nextSide = frameSides[i - 1].clone().applyQuaternion(rotQ);
    nextSide.addScaledVector(tangents[i], -nextSide.dot(tangents[i]));
    if (nextSide.lengthSq() > 1e-10) nextSide.normalize();
    else nextSide.copy(frameSides[i - 1]);
    const nextUp = new THREE.Vector3().crossVectors(nextSide, tangents[i]).normalize();
    frameSides.push(nextSide);
    frameUps.push(nextUp);
  }

  const ringVerts: THREE.Vector3[][] = [];
  const minY = options.clampMinY;

  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const c = centers[i];
    const side = frameSides[i];
    const up = frameUps[i];
    // Gentle organic hand-hewn profile ripple + localized knot swell (zero pinches at ends)
    const midEnv = Math.sin(t * Math.PI);
    const knotDist = (t - knotT) / 0.14;
    const knotSwell = Math.exp(-knotDist * knotDist) * knotAmp;
    const wMod = 1 + midEnv * warp * 0.45 * Math.sin(t * Math.PI * 3 + phaseA) + knotSwell;
    const hMod = 1 + midEnv * warp * 0.42 * Math.cos(t * Math.PI * 2.5 + phaseB) + knotSwell * 0.85;
    const swayS = midEnv * warp * secWidth * 0.35 * Math.sin(t * Math.PI * 2 + phaseA);
    const swayU = midEnv * warp * secHeight * 0.28 * Math.cos(t * Math.PI * 2 + phaseB);

    const row: THREE.Vector3[] = [];
    for (let j = 0; j < profCount; j++) {
      const [px, py] = profile[j];
      const sx = px * wMod + swayS;
      const sy = py * hMod + swayU;
      const vx = c.x + side.x * sx + up.x * sy;
      let vy = c.y + side.y * sx + up.y * sy;
      const vz = c.z + side.z * sx + up.z * sy;
      if (minY !== undefined && vy < minY) vy = minY;
      row.push(new THREE.Vector3(vx, vy, vz));
    }
    ringVerts.push(row);
  }

  const positions: number[] = [];
  const indices: number[] = [];
  const stride = profCount + 1;

  for (let i = 0; i <= rings; i++) {
    for (let j = 0; j <= profCount; j++) {
      const v = ringVerts[i][j % profCount];
      positions.push(v.x, v.y, v.z);
    }
  }

  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < profCount; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, d, b, a, c, d);
    }
  }

  // Watertight end caps
  const startCenterIdx = positions.length / 3;
  const c0 = centers[0];
  positions.push(c0.x, minY !== undefined ? Math.max(minY, c0.y) : c0.y, c0.z);
  for (let j = 0; j < profCount; j++) {
    indices.push(startCenterIdx, j, j + 1);
  }

  const endCenterIdx = positions.length / 3;
  const c1 = centers[rings];
  positions.push(c1.x, minY !== undefined ? Math.max(minY, c1.y) : c1.y, c1.z);
  const lastRingBase = rings * stride;
  for (let j = 0; j < profCount; j++) {
    indices.push(endCenterIdx, lastRingBase + j + 1, lastRingBase + j);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  applyWorldBoxUVs(geo, 1.5);
  applyUniformVertexColor(geo, options.toneR, options.toneG, options.toneB);
  return sanitizeGeometry(geo);
}

function sampleTimberTone(
  rng: () => number,
  neutralOnly: boolean,
): [number, number, number] {
  const lum = 0.84 + rng() * 0.18;
  if (neutralOnly) {
    return [lum, lum, lum];
  }
  const warmth = (rng() - 0.5) * 0.08;
  return [
    Math.max(0.55, Math.min(1.0, lum + warmth * 0.8)),
    Math.max(0.55, Math.min(1.0, lum + warmth * 0.15)),
    Math.max(0.55, Math.min(1.0, lum - warmth * 0.7)),
  ];
}

/**
 * Generates procedural hand-hewn organic woodwork (`organic_timber`) with 4 variants:
 * - `beam`: bowed & chamfered timber beam grounded cleanly on y = 0
 * - `truss`: complete A-frame / conservatory roof truss (tie-beam, arched rafters, king-post, knee braces)
 * - `plank_deck`: staggered rustic chamfered timber deck with sleeper joists & per-plank tone variation
 * - `bridge_stairs`: gnarled stilt-supported wooden walkway stairs with treads, stringers & detail-gated handrails
 */
export function buildOrganicTimber(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as OrganicTimberParams;
  const group = new THREE.Group();
  group.name = element.name || 'organic_timber';

  const rng = mulberry32(p.seed ?? 1);
  const variant = p.variant ?? 'beam';
  const thickness = Math.max(0.03, p.thickness ?? 0.14);
  const warp = Math.max(0, Math.min(0.5, p.warp ?? 0.08));
  const archHeight = Math.max(-0.8, Math.min(1.2, p.archHeight ?? 0.08));

  const effectiveWoodSlot = element.materialSlot ?? 'wood';
  const hasUserColor =
    hasMaterialColorOverrideOrDisabled(element.customMaterial) ||
    hasMaterialColorOverrideOrDisabled(ctx.materialOverrides?.[effectiveWoodSlot]);

  const woodMat = resolveElementMaterial(element, ctx, 'wood', {
    isPrimary: true,
    vertexColors: true,
  });

  const mainGeos: THREE.BufferGeometry[] = [];

  if (variant === 'beam') {
    const len = Math.max(0.3, p.length ?? 2.4);
    const secW = Math.max(0.04, Math.min(len * 0.45, p.thickness ?? 0.16));
    const secH = Math.max(0.04, thickness);
    const baseY = secH * 0.52 + Math.max(0, -archHeight);
    const [r, g, b] = sampleTimberTone(rng, hasUserColor);

    const pts = [
      new THREE.Vector3(-len * 0.5, baseY, 0),
      new THREE.Vector3(-len * 0.18, baseY + archHeight * 0.78, (rng() - 0.5) * warp * 0.22),
      new THREE.Vector3(len * 0.18, baseY + archHeight * 0.78, (rng() - 0.5) * warp * 0.22),
      new THREE.Vector3(len * 0.5, baseY, 0),
    ];
    mainGeos.push(
      createHewnTimberSegment(pts, secW, secH, {
        rings: 12,
        warp,
        rng,
        toneR: r,
        toneG: g,
        toneB: b,
        clampMinY: 0,
      }),
    );
  } else if (variant === 'truss') {
    const span = Math.max(0.8, p.width ?? 2.8);
    const rise = Math.max(0.4, p.height ?? 1.3);
    const halfSpan = span * 0.5;
    const beamH = Math.max(0.06, thickness);
    const beamW = beamH * 0.92;
    const tieY = beamH * 0.52;
    const peakY = Math.max(tieY + beamH * 1.5, rise - beamH * 0.5);
    const availableRise = Math.max(0.05, peakY - tieY);
    const effectiveArch = Math.max(
      -availableRise * 0.25,
      Math.min(archHeight, availableRise * 0.45),
    );
    const positiveArch = Math.max(0, effectiveArch);

    // 1. Cambered tie-beam spanning the full width
    const [tr, tg, tb] = sampleTimberTone(rng, hasUserColor);
    const tieMidY = tieY + positiveArch;
    mainGeos.push(
      createHewnTimberSegment(
        [
          new THREE.Vector3(-halfSpan, tieY, 0),
          new THREE.Vector3(-halfSpan * 0.35, tieY + positiveArch * 0.72, 0),
          new THREE.Vector3(halfSpan * 0.35, tieY + positiveArch * 0.72, 0),
          new THREE.Vector3(halfSpan, tieY, 0),
        ],
        beamW,
        beamH,
        { rings: 12, warp, rng, toneR: tr, toneG: tg, toneB: tb, clampMinY: 0 },
      ),
    );

    // 2. Twin gently bowed principal rafters with rustic eaves overhang
    const overhang = Math.min(0.28, span * 0.08);
    for (const side of [-1, 1] as const) {
      const [rr, rg, rb] = sampleTimberTone(rng, hasUserColor);
      const eaveX = side * (halfSpan + overhang);
      const eaveY = Math.max(beamH * 0.45, tieY - overhang * (rise / halfSpan) * 0.25);
      const midX = side * halfSpan * 0.48;
      const midY = THREE.MathUtils.lerp(tieY, peakY, 0.52) + effectiveArch * 0.35;
      mainGeos.push(
        createHewnTimberSegment(
          [
            new THREE.Vector3(eaveX, eaveY, 0),
            new THREE.Vector3(midX, midY, (rng() - 0.5) * warp * 0.14),
            new THREE.Vector3(0, peakY, 0),
          ],
          beamW * 0.94,
          beamH * 0.96,
          { rings: 10, warp, rng, toneR: rr, toneG: rg, toneB: rb, clampMinY: 0 },
        ),
      );
    }

    // 3. Central king-post from tie-beam up to ridge peak
    const [kr, kg, kb] = sampleTimberTone(rng, hasUserColor);
    mainGeos.push(
      createHewnTimberSegment(
        [
          new THREE.Vector3(0, tieMidY, 0),
          new THREE.Vector3((rng() - 0.5) * warp * 0.1, (tieMidY + peakY) * 0.5, 0),
          new THREE.Vector3(0, peakY - beamH * 0.15, 0),
        ],
        beamW * 0.85,
        beamW * 0.85,
        {
          rings: 7,
          warp: warp * 0.8,
          rng,
          toneR: kr,
          toneG: kg,
          toneB: kb,
          clampMinY: 0,
          upHint: new THREE.Vector3(0, 0, 1),
        },
      ),
    );

    // 4. Twin diagonal knee braces connecting king-post to mid-rafters
    const braceStartY = Math.min(peakY - beamH * 0.75, tieMidY + beamH * 0.45);
    for (const side of [-1, 1] as const) {
      const [br, bg, bb] = sampleTimberTone(rng, hasUserColor);
      const targetX = side * halfSpan * 0.46;
      const targetY = THREE.MathUtils.lerp(tieY, peakY, 0.52) + effectiveArch * 0.28;
      mainGeos.push(
        createHewnTimberSegment(
          [
            new THREE.Vector3(0, braceStartY, 0),
            new THREE.Vector3(targetX * 0.52, (braceStartY + targetY) * 0.5 - effectiveArch * 0.15, 0),
            new THREE.Vector3(targetX, targetY, 0),
          ],
          beamW * 0.72,
          beamH * 0.72,
          { rings: 7, warp: warp * 0.75, rng, toneR: br, toneG: bg, toneB: bb, clampMinY: 0 },
        ),
      );
    }
  } else if (variant === 'plank_deck') {
    const deckW = Math.max(0.4, p.width ?? 2.4);
    const deckD = Math.max(0.4, p.depth ?? 1.6);
    const plankH = Math.max(0.03, Math.min(0.2, thickness));
    const count = Math.max(2, Math.min(24, p.plankCount ?? 8));
    const gap = Math.min(0.028, (deckD / count) * 0.12);
    const plankD = Math.max(0.04, (deckD - gap * (count - 1)) / count);
    const sleeperH = plankH * 0.72;
    const plankCenterY = sleeperH + plankH * 0.48;

    // 1. Two grounded transverse sleeper joists running along Z
    for (const sx of [-deckW * 0.36, deckW * 0.36]) {
      const [sr, sg, sb] = sampleTimberTone(rng, hasUserColor);
      mainGeos.push(
        createHewnTimberSegment(
          [
            new THREE.Vector3(sx, sleeperH * 0.5, -deckD * 0.46),
            new THREE.Vector3(sx, sleeperH * 0.5, 0),
            new THREE.Vector3(sx, sleeperH * 0.5, deckD * 0.46),
          ],
          plankH * 1.1,
          sleeperH,
          { rings: 6, warp: warp * 0.4, rng, toneR: sr * 0.88, toneG: sg * 0.88, toneB: sb * 0.88, clampMinY: 0 },
        ),
      );
    }

    // 2. Staggered chamfered floorboards along X with organic height & tone variation
    for (let i = 0; i < count; i++) {
      const z = -deckD * 0.5 + plankD * 0.5 + i * (plankD + gap);
      const overhangL = (rng() - 0.5) * Math.min(0.14, deckW * 0.08);
      const overhangR = (rng() - 0.5) * Math.min(0.14, deckW * 0.08);
      const yOff = (rng() - 0.5) * Math.min(0.014, plankH * 0.16);
      const midBow = (rng() - 0.5) * warp * 0.06;
      const [pr, pg, pb] = sampleTimberTone(rng, hasUserColor);

      mainGeos.push(
        createHewnTimberSegment(
          [
            new THREE.Vector3(-deckW * 0.5 + overhangL, plankCenterY + yOff, z),
            new THREE.Vector3(0, plankCenterY + yOff + midBow, z + (rng() - 0.5) * warp * 0.025),
            new THREE.Vector3(deckW * 0.5 + overhangR, plankCenterY + yOff, z),
          ],
          plankD * 0.98,
          plankH,
          {
            rings: 6,
            warp: warp * 0.45,
            rng,
            toneR: pr,
            toneG: pg,
            toneB: pb,
            clampMinY: 0,
          },
        ),
      );
    }
  } else {
    // 'bridge_stairs': gnarled stilt walkway stairs rising from +Z/2 (y=0) to -Z/2 (y=height)
    const stairW = Math.max(0.45, p.width ?? 1.1);
    const stairH = Math.max(0.35, p.height ?? 1.5);
    const stairD = Math.max(0.6, p.depth ?? 2.0);
    const stepCount = Math.max(2, Math.min(24, p.stepCount ?? 7));
    const halfW = stairW * 0.5;
    const halfD = stairD * 0.5;
    const beamT = Math.max(0.055, Math.min(0.16, thickness * 0.85));

    // 1. Twin sloped hand-hewn side stringers
    for (const side of [-1, 1] as const) {
      const [sr, sg, sb] = sampleTimberTone(rng, hasUserColor);
      const sx = side * (halfW - beamT * 0.55);
      mainGeos.push(
        createHewnTimberSegment(
          [
            new THREE.Vector3(sx, beamT * 0.5, halfD),
            new THREE.Vector3(sx + (rng() - 0.5) * warp * 0.12, stairH * 0.5 + archHeight * 0.25, 0),
            new THREE.Vector3(sx, stairH, -halfD),
          ],
          beamT * 0.85,
          beamT * 1.15,
          { rings: 10, warp, rng, toneR: sr, toneG: sg, toneB: sb, clampMinY: 0 },
        ),
      );
    }

    // 2. Organic gnarled stilt legs dropping cleanly from mid & upper landings to y = 0
    const stiltSpecs = [
      { zFrac: 0.52, hFrac: 0.50 },
      { zFrac: 0.96, hFrac: 0.96 },
    ];
    for (const st of stiltSpecs) {
      const sz = THREE.MathUtils.lerp(halfD, -halfD, st.zFrac);
      const topY = stairH * st.hFrac;
      for (const side of [-1, 1] as const) {
        const [pr, pg, pb] = sampleTimberTone(rng, hasUserColor);
        const sx = side * (halfW - beamT * 0.45);
        const splay = side * beamT * 0.65;
        mainGeos.push(
          createHewnTimberSegment(
            [
              new THREE.Vector3(sx + splay, 0, sz),
              new THREE.Vector3(
                sx + splay * 0.45 + (rng() - 0.5) * warp * 0.22,
                topY * 0.52,
                sz + (rng() - 0.5) * warp * 0.18,
              ),
              new THREE.Vector3(sx, topY, sz),
            ],
            beamT * 0.95,
            beamT * 0.95,
            {
              rings: 8,
              warp: warp * 1.1,
              rng,
              toneR: pr * 0.92,
              toneG: pg * 0.92,
              toneB: pb * 0.92,
              clampMinY: 0,
              upHint: new THREE.Vector3(0, 0, 1),
            },
          ),
        );
      }
      // Cross-tie brace between paired stilt legs
      const [cr, cg, cb] = sampleTimberTone(rng, hasUserColor);
      mainGeos.push(
        createHewnTimberSegment(
          [
            new THREE.Vector3(-halfW + beamT * 0.35, topY * 0.45, sz),
            new THREE.Vector3(0, topY * 0.48, sz),
            new THREE.Vector3(halfW - beamT * 0.35, topY * 0.45, sz),
          ],
          beamT * 0.65,
          beamT * 0.65,
          { rings: 5, warp: warp * 0.5, rng, toneR: cr * 0.9, toneG: cg * 0.9, toneB: cb * 0.9, clampMinY: 0 },
        ),
      );
    }

    // 3. Individual chamfered plank treads climbing from bottom (+Z) to top (-Z)
    const treadD = Math.max(0.08, (stairD / stepCount) * 0.84);
    const treadH = Math.max(0.035, beamT * 0.52);
    for (let s = 0; s < stepCount; s++) {
      const f = (s + 0.5) / stepCount;
      const tz = THREE.MathUtils.lerp(halfD, -halfD, f);
      const ty = THREE.MathUtils.lerp(treadH * 0.6, stairH + treadH * 0.45, f);
      const [tr, tg, tb] = sampleTimberTone(rng, hasUserColor);
      const overhang = (rng() - 0.5) * 0.06;
      mainGeos.push(
        createHewnTimberSegment(
          [
            new THREE.Vector3(-halfW - 0.03 + overhang, ty, tz),
            new THREE.Vector3(0, ty + (rng() - 0.5) * 0.012, tz),
            new THREE.Vector3(halfW + 0.03 + overhang, ty, tz),
          ],
          treadD,
          treadH,
          { rings: 5, warp: warp * 0.4, rng, toneR: tr, toneG: tg, toneB: tb, clampMinY: 0 },
        ),
      );
    }

    // 4. Optional organic handrails (O(1) subMinDetail toggle at detailLevel >= 40)
    const includeRails =
      p.handrails !== false && (ctx.includeSubDetailNodes || ctx.detailLevel >= 40);
    if (includeRails) {
      const railGeos: THREE.BufferGeometry[] = [];
      const railH = Math.max(0.45, Math.min(0.85, stairH * 0.48));
      const railT = Math.max(0.036, beamT * 0.58);

      for (const side of [-1, 1] as const) {
        const rx = side * (halfW - beamT * 0.35);
        // 3 upright handrail posts (bottom, middle, top)
        for (const pf of [0.04, 0.52, 0.98]) {
          const pz = THREE.MathUtils.lerp(halfD, -halfD, pf);
          const baseY = THREE.MathUtils.lerp(0, stairH, pf);
          const [pr, pg, pb] = sampleTimberTone(rng, hasUserColor);
          railGeos.push(
            createHewnTimberSegment(
              [
                new THREE.Vector3(rx, baseY, pz),
                new THREE.Vector3(rx + (rng() - 0.5) * warp * 0.14, baseY + railH * 0.5, pz),
                new THREE.Vector3(rx, baseY + railH, pz),
              ],
              railT,
              railT,
              {
                rings: 5,
                warp: warp * 0.85,
                rng,
                toneR: pr,
                toneG: pg,
                toneB: pb,
                clampMinY: 0,
                upHint: new THREE.Vector3(0, 0, 1),
              },
            ),
          );
        }

        // Flowing top handrail + lower guard rail
        for (const hMult of [1.0, 0.52]) {
          const [rr, rg, rb] = sampleTimberTone(rng, hasUserColor);
          const rOff = railH * hMult;
          railGeos.push(
            createHewnTimberSegment(
              [
                new THREE.Vector3(rx, rOff, halfD),
                new THREE.Vector3(rx + (rng() - 0.5) * warp * 0.14, stairH * 0.5 + rOff + archHeight * 0.2, 0),
                new THREE.Vector3(rx, stairH + rOff, -halfD),
              ],
              railT * (hMult > 0.8 ? 1.05 : 0.76),
              railT * (hMult > 0.8 ? 0.92 : 0.72),
              { rings: 9, warp: warp * 0.9, rng, toneR: rr, toneG: rg, toneB: rb, clampMinY: 0 },
            ),
          );
        }
      }

      if (railGeos.length > 0) {
        const railMesh = createStyledMesh(
          mergeGeometriesSafe(railGeos),
          woodMat,
          'timber_handrails',
        );
        railMesh.userData.subMinDetail = 40;
        railMesh.visible = ctx.detailLevel >= 40;
        group.add(railMesh);
      }
    }
  }

  if (mainGeos.length > 0) {
    const mergedMain = mergeGeometriesSafe(mainGeos);
    group.add(createStyledMesh(mergedMain, woodMat, `timber_${variant}`));
  }

  return group;
}
