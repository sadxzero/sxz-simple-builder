import * as THREE from 'three';
import type { LayeredRockParams } from '../../types/blueprint';
import {
  applyVerticalVertexGradient,
  applyWorldBoxUVs,
  createStyledMesh,
  mergeGeometriesSafe,
  mulberry32,
  sanitizeGeometry,
} from './bevelUtils';
import { createGrassTuftsGeometry, type GrassTuftPlacement } from './foliage';
import {
  hasMaterialColorOverrideOrDisabled,
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

interface StratifiedChunkResult {
  rockGeo: THREE.BufferGeometry;
  topRing: THREE.Vector3[];
  topCenter: THREE.Vector3;
}

/**
 * Builds a single grounded, watertight, flat-shaded stratified rock chunk (`y >= 0`)
 * with distinct sedimentary shelf ledges and chiseled angular facets.
 */
function createStratifiedRockChunk(
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  height: number,
  layers: number,
  cragginess: number,
  rng: () => number,
  colors: {
    lit: THREE.Color;
    mid: THREE.Color;
    crevice: THREE.Color;
  },
  options: {
    baseY?: number;
    sides?: number;
    topSlopeZ?: number;
    flatCrown?: boolean;
  } = {},
): StratifiedChunkResult {
  const baseY = Math.max(0, options.baseY ?? 0);
  const segs = Math.max(7, Math.min(14, options.sides ?? 10));
  const rings = Math.max(4, layers * 2);
  const topSlopeZ = options.topSlopeZ ?? 0;

  // Seeded angular silhouette scales so the rock never looks like a regular cylinder
  const sideScales: number[] = [];
  const sidePhase = rng() * Math.PI * 2;
  for (let s = 0; s < segs; s++) {
    const a = (s / segs) * Math.PI * 2;
    const lobe =
      1 +
      cragginess * 0.42 * Math.sin(a * 3 + sidePhase) +
      cragginess * 0.28 * Math.cos(a * 5 - sidePhase * 0.7) +
      (rng() - 0.5) * cragginess * 0.55;
    sideScales.push(Math.max(0.58, Math.min(1.42, lobe)));
  }

  const leanX = (rng() - 0.5) * rx * cragginess * 0.45;
  const leanZ = (rng() - 0.5) * rz * cragginess * 0.45;

  const ringCoords: THREE.Vector3[][] = [];
  const ringCrevice: number[] = [];

  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    // Sedimentary step rhythm: alternating protruding shelf lip & recessed horizontal crease
    const layerPhase = t * layers;
    const frac = layerPhase - Math.floor(layerPhase);
    const shelfBump =
      r === 0 || r === rings
        ? 0
        : (frac < 0.35 ? -0.09 : 0.065) * (0.65 + cragginess * 0.9);
    ringCrevice.push(r === 0 ? 0.15 : frac < 0.35 ? 0.25 : 0.85);

    // Taper smoothly from sturdy wide grounded base to slightly inset flat-topped crown
    const taper =
      t === 0
        ? 1.04
        : t < 0.78
          ? THREE.MathUtils.lerp(1.02, 0.82, t / 0.78)
          : THREE.MathUtils.lerp(0.82, options.flatCrown ? 0.68 : 0.56, (t - 0.78) / 0.22);

    const row: THREE.Vector3[] = [];
    for (let s = 0; s < segs; s++) {
      const ang = (s / segs) * Math.PI * 2 + (r % 2) * (Math.PI / segs) * 0.24;
      const jitter = 1 + (rng() - 0.5) * cragginess * 0.34;
      const radMult = Math.max(0.32, (taper + shelfBump) * sideScales[s] * jitter);
      const lx = Math.cos(ang) * rx * radMult + leanX * t;
      const lz = Math.sin(ang) * rz * radMult + leanZ * t;
      let ly = baseY + t * height;
      if (r === 0) {
        ly = baseY;
      } else if (r === rings) {
        ly =
          baseY +
          height +
          (lz / Math.max(0.2, rz)) * topSlopeZ +
          (rng() - 0.5) * height * cragginess * 0.12;
      } else {
        ly += (rng() - 0.5) * (height / rings) * cragginess * 0.45;
      }
      row.push(new THREE.Vector3(cx + lx, Math.max(baseY, ly), cz + lz));
    }
    ringCoords.push(row);
  }

  const topCenter = new THREE.Vector3(
    cx + leanX,
    baseY + height + (options.flatCrown ? 0.02 * height : 0.08 * height),
    cz + leanZ,
  );
  const botCenter = new THREE.Vector3(cx, baseY, cz);

  const posOut: number[] = [];
  const normOut: number[] = [];
  const uvOut: number[] = [];
  const colOut: number[] = [];
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const fn = new THREE.Vector3();
  const tmpCol = new THREE.Color();

  const pushTri = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    creviceBias: number,
  ) => {
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    fn.crossVectors(ab, ac);
    if (fn.lengthSq() < 1e-10) return;
    fn.normalize();

    const avgY = ((a.y + b.y + c.y) / 3 - baseY) / Math.max(0.05, height);
    const upLight = fn.y * 0.5 + 0.5;
    const facetTone = THREE.MathUtils.clamp(
      avgY * 0.34 + upLight * 0.44 + creviceBias * 0.24 + (rng() - 0.5) * 0.10,
      0,
      1,
    );

    if (facetTone < 0.45) {
      tmpCol.copy(colors.crevice).lerp(colors.mid, facetTone / 0.45);
    } else {
      tmpCol.copy(colors.mid).lerp(colors.lit, (facetTone - 0.45) / 0.55);
    }

    const verts = [a, b, c];
    for (let k = 0; k < 3; k++) {
      const v = verts[k];
      posOut.push(v.x, v.y, v.z);
      normOut.push(fn.x, fn.y, fn.z);
      uvOut.push(v.x * 0.85 + v.z * 0.35, v.y * 0.85);
      colOut.push(tmpCol.r, tmpCol.g, tmpCol.b);
    }
  };

  // Bottom grounded cap (outward -Y normal, CCW from below)
  for (let s = 0; s < segs; s++) {
    const sn = (s + 1) % segs;
    pushTri(botCenter, ringCoords[0][s], ringCoords[0][sn], 0.1);
  }
  // Stratified chiseled side rings (outward radial normals, CCW from outside)
  for (let r = 0; r < rings; r++) {
    const bias = (ringCrevice[r] + ringCrevice[r + 1]) * 0.5;
    for (let s = 0; s < segs; s++) {
      const sn = (s + 1) % segs;
      const a = ringCoords[r][s];
      const b = ringCoords[r][sn];
      const c = ringCoords[r + 1][sn];
      const d = ringCoords[r + 1][s];
      pushTri(a, c, b, bias);
      pushTri(a, d, c, bias);
    }
  }
  // Crown cap (outward +Y normal, CCW from above)
  for (let s = 0; s < segs; s++) {
    const sn = (s + 1) % segs;
    pushTri(topCenter, ringCoords[rings][sn], ringCoords[rings][s], 0.92);
  }

  const rockGeo = new THREE.BufferGeometry();
  rockGeo.setAttribute('position', new THREE.Float32BufferAttribute(posOut, 3));
  rockGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normOut, 3));
  rockGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvOut, 2));
  rockGeo.setAttribute('color', new THREE.Float32BufferAttribute(colOut, 3));

  return {
    rockGeo: sanitizeGeometry(rockGeo),
    topRing: ringCoords[rings],
    topCenter,
  };
}

/**
 * Builds a plump, draped stylized moss pillow capping a rock plateau with overhanging lip.
 */
function createMossCapFromRing(
  topRing: readonly THREE.Vector3[],
  topCenter: THREE.Vector3,
  capThickness: number,
  rng: () => number,
  neutralOnly: boolean,
): THREE.BufferGeometry {
  const segs = topRing.length;
  const skirtRing: THREE.Vector3[] = [];
  const shoulderRing: THREE.Vector3[] = [];

  for (let s = 0; s < segs; s++) {
    const pt = topRing[s];
    const dirX = pt.x - topCenter.x;
    const dirZ = pt.z - topCenter.z;
    const drape = 1.03 + rng() * 0.06;
    const drop = capThickness * (0.45 + rng() * 0.55);
    skirtRing.push(
      new THREE.Vector3(
        topCenter.x + dirX * drape,
        Math.max(0.01, pt.y - drop),
        topCenter.z + dirZ * drape,
      ),
    );
    shoulderRing.push(
      new THREE.Vector3(
        topCenter.x + dirX * 0.92,
        pt.y + capThickness * (0.45 + rng() * 0.25),
        topCenter.z + dirZ * 0.92,
      ),
    );
  }

  const crown = new THREE.Vector3(
    topCenter.x,
    topCenter.y + capThickness * 0.85,
    topCenter.z,
  );
  const under = new THREE.Vector3(
    topCenter.x,
    Math.max(0.01, topCenter.y - capThickness * 0.4),
    topCenter.z,
  );

  const positions: number[] = [];
  const indices: number[] = [];
  const addVert = (v: THREE.Vector3): number => {
    const idx = positions.length / 3;
    positions.push(v.x, v.y, v.z);
    return idx;
  };

  const underIdx = addVert(under);
  const crownIdx = addVert(crown);
  const skirtIdxs = skirtRing.map(addVert);
  const shIdxs = shoulderRing.map(addVert);

  for (let s = 0; s < segs; s++) {
    const sn = (s + 1) % segs;
    indices.push(underIdx, skirtIdxs[s], skirtIdxs[sn]);
    indices.push(skirtIdxs[s], shIdxs[sn], skirtIdxs[sn]);
    indices.push(skirtIdxs[s], shIdxs[s], shIdxs[sn]);
    indices.push(crownIdx, shIdxs[sn], shIdxs[s]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  applyWorldBoxUVs(geo, 1.5);
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  if (neutralOnly) {
    applyVerticalVertexGradient(
      geo,
      new THREE.Color(0.62, 0.62, 0.62),
      new THREE.Color(0.88, 0.88, 0.88),
      new THREE.Color(1.0, 1.0, 1.0),
      bb.min.y,
      Math.max(bb.min.y + 0.05, bb.max.y),
    );
  } else {
    applyVerticalVertexGradient(
      geo,
      new THREE.Color(0.56, 0.66, 0.48),
      new THREE.Color(0.88, 0.96, 0.78),
      new THREE.Color(1.0, 1.0, 0.82),
      bb.min.y,
      Math.max(bb.min.y + 0.05, bb.max.y),
    );
  }
  return sanitizeGeometry(geo);
}

/**
 * Generates grounded stratified stylized rocks (`layered_rock`) with 3 variants:
 * - `boulder`: single sculpted stratified boulder with optional moss pillow & grass tufts
 * - `cluster`: asymmetric hero boulder flanked by interlocking companion boulders & scree
 * - `cliff_ledge`: multi-tiered stepped rock terrace/waterfall backdrop grounded cleanly on y = 0
 */
export function buildLayeredRock(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as LayeredRockParams;
  const group = new THREE.Group();
  group.name = element.name || 'layered_rock';

  const rng = mulberry32(p.seed ?? 1);
  const variant = p.variant ?? 'boulder';
  const width = Math.max(0.3, p.width ?? 1.6);
  const depth = Math.max(0.3, p.depth ?? 1.3);
  const height = Math.max(0.2, p.height ?? 1.0);
  const layers = Math.max(2, Math.min(8, p.layers ?? 4));
  const cragginess = Math.max(0, Math.min(0.8, p.cragginess ?? 0.32));

  const effectiveRockSlot = element.materialSlot ?? 'stone';
  const hasUserRockColor =
    hasMaterialColorOverrideOrDisabled(element.customMaterial) ||
    hasMaterialColorOverrideOrDisabled(ctx.materialOverrides?.[effectiveRockSlot]);
  const hasExplicitRockColor = Boolean(p.rockColor || p.creviceColor) && !hasUserRockColor;

  const rockColors = hasUserRockColor
    ? {
        lit: new THREE.Color(1.0, 1.0, 1.0),
        mid: new THREE.Color(0.83, 0.83, 0.83),
        crevice: new THREE.Color(0.54, 0.54, 0.54),
      }
    : hasExplicitRockColor
      ? {
          lit: new THREE.Color(p.rockColor ?? '#9e958a'),
          mid: new THREE.Color(p.rockColor ?? '#9e958a').multiplyScalar(0.82),
          crevice: new THREE.Color(p.creviceColor ?? '#544e4a'),
        }
      : {
          lit: new THREE.Color(1.0, 0.99, 0.96),
          mid: new THREE.Color(0.84, 0.83, 0.85),
          crevice: new THREE.Color(0.55, 0.53, 0.58),
        };

  const rockMat = resolveElementMaterial(element, ctx, 'stone', {
    isPrimary: true,
    colorOverride: hasExplicitRockColor
      ? '#ffffff'
      : hasUserRockColor
        ? undefined
        : element.colorOverride,
    vertexColors: true,
  });

  const hasUserGrassColor = hasMaterialColorOverrideOrDisabled(ctx.materialOverrides?.grass);
  const mossMat = ctx.materials.getMaterial('grass', {
    colorOverride: hasUserGrassColor ? undefined : p.mossColor,
    customMaterial: ctx.materialOverrides?.grass,
    vertexColors: true,
  });

  const rockGeos: THREE.BufferGeometry[] = [];
  const mossGeos: THREE.BufferGeometry[] = [];
  const tuftPlacements: GrassTuftPlacement[] = [];

  const registerTuftsAroundRing = (
    ring: readonly THREE.Vector3[],
    center: THREE.Vector3,
    count: number,
    onGround: boolean,
  ) => {
    for (let i = 0; i < count; i++) {
      const idx = Math.floor(rng() * ring.length);
      const pt = ring[idx];
      const dx = pt.x - center.x;
      const dz = pt.z - center.z;
      const len = Math.max(0.05, Math.hypot(dx, dz));
      const lerpF = onGround ? 1.06 + rng() * 0.14 : 0.62 + rng() * 0.25;
      tuftPlacements.push({
        x: center.x + dx * lerpF,
        y: onGround ? 0 : pt.y + 0.02,
        z: center.z + dz * lerpF,
        scale: (onGround ? 0.82 : 0.62) + rng() * 0.35,
        leanOutX: (dx / len) * 0.55,
        leanOutZ: (dz / len) * 0.55,
      });
    }
  };

  if (variant === 'boulder') {
    const chunk = createStratifiedRockChunk(
      0,
      0,
      width * 0.5,
      depth * 0.5,
      height,
      layers,
      cragginess,
      rng,
      rockColors,
      { sides: 10 },
    );
    rockGeos.push(chunk.rockGeo);

    if (p.mossCap !== false) {
      mossGeos.push(
        createMossCapFromRing(
          chunk.topRing,
          chunk.topCenter,
          Math.max(0.05, height * 0.11),
          rng,
          hasUserGrassColor,
        ),
      );
    }
    registerTuftsAroundRing(chunk.topRing, chunk.topCenter, 5, false);
    registerTuftsAroundRing(chunk.topRing, chunk.topCenter, 6, true);
  } else if (variant === 'cluster') {
    const count = Math.max(2, Math.min(10, p.rockCount ?? 5));
    // Hero centerpiece boulder slightly offset back-left
    const heroRx = width * 0.36;
    const heroRz = depth * 0.36;
    const hero = createStratifiedRockChunk(
      -width * 0.06,
      -depth * 0.06,
      heroRx,
      heroRz,
      height,
      layers,
      cragginess,
      rng,
      rockColors,
      { sides: 10 },
    );
    rockGeos.push(hero.rockGeo);
    if (p.mossCap !== false) {
      mossGeos.push(
        createMossCapFromRing(
          hero.topRing,
          hero.topCenter,
          Math.max(0.05, height * 0.10),
          rng,
          hasUserGrassColor,
        ),
      );
    }
    registerTuftsAroundRing(hero.topRing, hero.topCenter, 4, false);

    // Interlocking companion boulders around the hero rock
    const startAng = rng() * Math.PI * 2;
    for (let i = 1; i < count; i++) {
      const frac = (i - 1) / Math.max(1, count - 1);
      const ang = startAng + frac * Math.PI * 2 + (rng() - 0.5) * 0.42;
      const scale = Math.max(0.32, 0.72 - frac * 0.36 + (rng() - 0.5) * 0.14);
      const distX = width * (0.28 + rng() * 0.14);
      const distZ = depth * (0.28 + rng() * 0.14);
      const bx = Math.cos(ang) * distX;
      const bz = Math.sin(ang) * distZ;
      const bRx = Math.max(0.14, width * 0.28 * scale);
      const bRz = Math.max(0.14, depth * 0.28 * scale);
      const bH = Math.max(0.16, height * (0.42 + scale * 0.42));

      const comp = createStratifiedRockChunk(
        bx,
        bz,
        bRx,
        bRz,
        bH,
        Math.max(2, Math.round(layers * scale) + 1),
        cragginess,
        rng,
        rockColors,
        { sides: 8 },
      );
      rockGeos.push(comp.rockGeo);

      if (p.mossCap !== false && i <= Math.ceil(count * 0.6)) {
        mossGeos.push(
          createMossCapFromRing(
            comp.topRing,
            comp.topCenter,
            Math.max(0.04, bH * 0.11),
            rng,
            hasUserGrassColor,
          ),
        );
      }
      registerTuftsAroundRing(comp.topRing, comp.topCenter, 3, true);
    }
  } else {
    // 'cliff_ledge': multi-tiered stepped rock terrace rising toward -Z (ideal waterfall backdrop)
    const tiers = Math.max(2, Math.min(5, Math.round(layers * 0.75)));
    for (let t = 0; t < tiers; t++) {
      const frac = tiers > 1 ? t / (tiers - 1) : 1;
      const tierH = height * (0.34 + frac * 0.66);
      const tierW = width * (1.0 - frac * 0.20);
      const tierD = depth * (0.52 - frac * 0.10);
      const tierZ = THREE.MathUtils.lerp(depth * 0.22, -depth * 0.24, frac);
      const tierX = (rng() - 0.5) * width * 0.10;

      const shelf = createStratifiedRockChunk(
        tierX,
        tierZ,
        tierW * 0.5,
        tierD * 0.5,
        tierH,
        Math.max(2, Math.round(layers * (0.65 + frac * 0.45))),
        cragginess * 0.85,
        rng,
        rockColors,
        { sides: 12, flatCrown: true },
      );
      rockGeos.push(shelf.rockGeo);

      if (p.mossCap !== false) {
        mossGeos.push(
          createMossCapFromRing(
            shelf.topRing,
            shelf.topCenter,
            Math.max(0.045, tierH * 0.08),
            rng,
            hasUserGrassColor,
          ),
        );
      }
      registerTuftsAroundRing(shelf.topRing, shelf.topCenter, 4, false);
    }

    // Flanking grounded corner crags anchoring the cliff sides
    for (const side of [-1, 1] as const) {
      const flank = createStratifiedRockChunk(
        side * width * 0.42,
        depth * 0.14 + (rng() - 0.5) * depth * 0.12,
        width * 0.22,
        depth * 0.24,
        height * (0.45 + rng() * 0.22),
        Math.max(2, layers - 1),
        cragginess,
        rng,
        rockColors,
        { sides: 8 },
      );
      rockGeos.push(flank.rockGeo);
      registerTuftsAroundRing(flank.topRing, flank.topCenter, 3, true);
    }
  }

  if (rockGeos.length > 0) {
    group.add(
      createStyledMesh(
        mergeGeometriesSafe(rockGeos),
        rockMat,
        'layered_rock_mass',
      ),
    );
  }

  if (mossGeos.length > 0) {
    group.add(
      createStyledMesh(mergeGeometriesSafe(mossGeos), mossMat, 'moss_cap'),
    );
  }

  const includeTufts =
    p.grassTufts !== false &&
    tuftPlacements.length > 0 &&
    (ctx.includeSubDetailNodes || ctx.detailLevel >= 35);
  if (includeTufts) {
    const tuftGeo = createGrassTuftsGeometry(tuftPlacements, rng, {
      bladeHeight: Math.min(0.14, Math.max(0.07, height * 0.12)),
      bladeWidth: 0.032,
      bladesPerTuft: 4,
      rootColor: hasUserGrassColor ? new THREE.Color(0.62, 0.62, 0.62) : undefined,
      midColor: hasUserGrassColor ? new THREE.Color(0.88, 0.88, 0.88) : undefined,
      tipColor: hasUserGrassColor ? new THREE.Color(1.0, 1.0, 1.0) : undefined,
    });
    const tuftMesh = createStyledMesh(tuftGeo, mossMat, 'rock_grass_tufts');
    tuftMesh.userData.subMinDetail = 35;
    tuftMesh.visible = ctx.detailLevel >= 35;
    group.add(tuftMesh);
  }

  return group;
}
