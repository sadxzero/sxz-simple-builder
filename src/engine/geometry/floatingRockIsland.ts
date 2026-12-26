import * as THREE from 'three';
import type { FloatingRockIslandParams } from '../../types/blueprint';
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

interface RockSeedPoint {
  x: number;
  y: number;
  z: number;
  bump: number;
}

/**
 * Evaluates a deterministic 3D Voronoi cellular field around the rock volume.
 * Returns { edgeDist, cellBump } where small `edgeDist` identifies sharp rock fracture
 * crevices and `cellBump` gives per-chunk protruding boulder offset.
 */
function sampleRockVoronoi(
  x: number,
  y: number,
  z: number,
  seeds: readonly RockSeedPoint[],
): { edgeDist: number; cellBump: number; d1: number } {
  let d1 = 1e9;
  let d2 = 1e9;
  let bump = 0;
  for (let i = 0; i < seeds.length; i++) {
    const s = seeds[i];
    const dx = x - s.x;
    const dy = (y - s.y) * 1.15;
    const dz = z - s.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist < d1) {
      d2 = d1;
      d1 = dist;
      bump = s.bump;
    } else if (dist < d2) {
      d2 = dist;
    }
  }
  return { edgeDist: d2 - d1, cellBump: bump, d1 };
}

/**
 * Builds a single chiseled angular stalactite / hanging cliff crag boulder (watertight, flat-shaded)
 * with baked crevice-to-ridge painterly vertex colors.
 */
function createAngularCragGeometry(
  topRadius: number,
  height: number,
  sides: number,
  rng: () => number,
  litColor: THREE.Color,
  midColor: THREE.Color,
  creviceColor: THREE.Color,
): THREE.BufferGeometry {
  const segs = Math.max(5, Math.min(9, sides));
  const rings = 4;
  // Asymmetric angular radii per side so crags read as chiseled fractured stone, never regular prisms
  const sideScale: number[] = [];
  for (let s = 0; s < segs; s++) {
    sideScale.push(0.74 + rng() * 0.48);
  }
  const tipX = (rng() - 0.5) * topRadius * 0.28;
  const tipZ = (rng() - 0.5) * topRadius * 0.28;

  const ringCoords: THREE.Vector3[][] = [];
  for (let r = 0; r <= rings; r++) {
    const t = r / rings; // 0 = bottom sharp point, 1 = top rim
    const y = t * height;
    // Bulge near upper shoulder then chisel cleanly down to craggy point
    const env =
      t === 0
        ? 0.0
        : t < 0.72
          ? Math.pow(t / 0.72, 0.85) * 0.94
          : t < 0.9
            ? 1.04
            : 0.86;
    const row: THREE.Vector3[] = [];
    for (let s = 0; s < segs; s++) {
      const ang = (s / segs) * Math.PI * 2 + (r % 2) * (Math.PI / segs) * 0.35;
      const rad = topRadius * env * sideScale[s] * (0.9 + rng() * 0.2);
      const cx = THREE.MathUtils.lerp(tipX, 0, Math.min(1, t * 1.35));
      const cz = THREE.MathUtils.lerp(tipZ, 0, Math.min(1, t * 1.35));
      row.push(new THREE.Vector3(cx + Math.cos(ang) * rad, y, cz + Math.sin(ang) * rad));
    }
    ringCoords.push(row);
  }

  const posOut: number[] = [];
  const normOut: number[] = [];
  const uvOut: number[] = [];
  const colOut: number[] = [];
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const fn = new THREE.Vector3();
  const tmpCol = new THREE.Color();

  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    fn.crossVectors(ab, ac);
    if (fn.lengthSq() < 1e-10) return;
    fn.normalize();

    const avgY = (a.y + b.y + c.y) / (3 * Math.max(0.01, height));
    const shade = THREE.MathUtils.clamp(
      avgY * 0.55 + (fn.y * 0.5 + 0.5) * 0.5 + (rng() - 0.5) * 0.14,
      0,
      1,
    );
    if (shade < 0.45) {
      tmpCol.copy(creviceColor).lerp(midColor, shade / 0.45);
    } else {
      tmpCol.copy(midColor).lerp(litColor, (shade - 0.45) / 0.55);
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

  const botTip = new THREE.Vector3(tipX, 0, tipZ);
  const topCenter = new THREE.Vector3(0, height, 0);

  // Bottom tip fan
  for (let s = 0; s < segs; s++) {
    const sn = (s + 1) % segs;
    pushTri(botTip, ringCoords[1][sn], ringCoords[1][s]);
  }
  // Side faceted quads split into 2 crisp triangles
  for (let r = 1; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const sn = (s + 1) % segs;
      const a = ringCoords[r][s];
      const b = ringCoords[r][sn];
      const c = ringCoords[r + 1][sn];
      const d = ringCoords[r + 1][s];
      pushTri(a, b, c);
      pushTri(a, c, d);
    }
  }
  // Top cap
  for (let s = 0; s < segs; s++) {
    const sn = (s + 1) % segs;
    pushTri(topCenter, ringCoords[rings][s], ringCoords[rings][sn]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(posOut, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normOut, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvOut, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colOut, 3));
  return sanitizeGeometry(geo);
}

/**
 * Generates a sculpted chiseled floating rock island / cliff base (`floating_rock_island`)
 * resting with its lowest rock tip at local Y = 0 and its upper cliff rim at Y = height:
 * - True Voronoi-carved flat-shaded angular cliff mass with deep painted fracture crevices
 * - Overhanging rocky lip visibly framing the terrace in top and side views
 * - Interlocking sculpted hanging boulder crags and stalactite underside points
 * - Optional scalloped lush grass terrace cap (`grassCap`) with 3D stylized grass-blade particle tufts!
 */
export function buildFloatingRockIsland(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as FloatingRockIslandParams;
  const group = new THREE.Group();
  group.name = element.name || 'floating_rock_island';

  const rng = mulberry32(p.seed ?? 1);
  const radius = Math.max(0.5, p.radius ?? 2.3);
  const height = Math.max(0.35, p.height ?? 1.25);
  const rimOverhang = Math.max(0, Math.min(0.45, p.rimOverhang ?? 0.16));
  const segs = Math.max(10, Math.min(32, p.radialSegments ?? 18));
  const rings = Math.max(4, Math.min(14, p.verticalRings ?? 7));
  const fractureDepth = Math.max(0, Math.min(0.6, p.fractureDepth ?? 0.28));

  // Vertex-color shading palette (multiplicative around neutral white when using textured slot
  // or user color override, or tinted via rockColor/creviceColor defaults)
  const effectiveRockSlot = element.materialSlot ?? 'stone';
  const hasUserRockColor =
    hasMaterialColorOverrideOrDisabled(element.customMaterial) ||
    hasMaterialColorOverrideOrDisabled(ctx.materialOverrides?.[effectiveRockSlot]);
  const hasExplicitRockColor = Boolean(p.rockColor || p.creviceColor) && !hasUserRockColor;
  const litCol = hasUserRockColor
    ? new THREE.Color(1.0, 1.0, 1.0)
    : hasExplicitRockColor && p.rockColor
      ? new THREE.Color(p.rockColor)
      : new THREE.Color(1.0, 0.99, 0.97);
  const midCol = hasUserRockColor
    ? new THREE.Color(0.84, 0.84, 0.84)
    : hasExplicitRockColor && p.rockColor
      ? new THREE.Color(p.rockColor).multiplyScalar(0.8)
      : new THREE.Color(0.84, 0.83, 0.84);
  const creviceCol = hasUserRockColor
    ? new THREE.Color(0.52, 0.52, 0.52)
    : hasExplicitRockColor && p.creviceColor
      ? new THREE.Color(p.creviceColor)
      : new THREE.Color(0.52, 0.50, 0.54);

  const rockMat = resolveElementMaterial(element, ctx, 'stone', {
    isPrimary: true,
    colorOverride: hasExplicitRockColor
      ? '#ffffff'
      : hasUserRockColor
        ? undefined
        : element.colorOverride,
    vertexColors: true,
  });

  // 1. Seed 3D Voronoi boulder fracture centers around the cliff shell
  const seeds: RockSeedPoint[] = [];
  const seedCount = 26;
  for (let i = 0; i < seedCount; i++) {
    const ang = (i / seedCount) * Math.PI * 2 + rng() * 0.6;
    const t = 0.18 + rng() * 0.78;
    const r = radius * (0.35 + t * 0.72);
    seeds.push({
      x: Math.cos(ang) * r,
      y: t * height,
      z: Math.sin(ang) * r,
      bump: (rng() * 2 - 1) * 0.55 + 0.2,
    });
  }

  // 2. Sculpted Voronoi-Fractured Main Cliff Mass (Y = 0 .. height)
  // Precompute scalloped angular rim outline so rock rim reads rugged & organic in TOP VIEW too!
  const rimMod: number[] = [];
  for (let s = 0; s < segs; s++) {
    const a = (s / segs) * Math.PI * 2;
    const wave =
      Math.sin(a * 5 + 0.6) * 0.045 +
      Math.cos(a * 9 - 1.1) * 0.032 +
      (rng() - 0.5) * 0.06;
    rimMod.push(1.0 + wave);
  }

  const gridPts: THREE.Vector3[][] = [];
  const gridCrevice: number[][] = [];

  for (let r = 0; r <= rings; r++) {
    const t = r / rings; // 0 = tip, 1 = top rim
    const rowPts: THREE.Vector3[] = [];
    const rowCrev: number[] = [];

    // Classic stylized floating island profile: rugged tapered keel -> bulging cliff wall -> overhanging rock lip
    let baseR: number;
    if (t === 0) {
      baseR = 0;
    } else if (t < 0.78) {
      baseR = radius * (1.0 - rimOverhang * 0.38) * Math.pow(t / 0.78, 0.94);
    } else if (t < 0.93) {
      const u = (t - 0.78) / 0.15;
      baseR = radius * THREE.MathUtils.lerp(1.0 - rimOverhang * 0.38, 1.04, u);
    } else {
      const u = (t - 0.93) / 0.07;
      baseR = radius * THREE.MathUtils.lerp(1.04, 0.985, u);
    }

    for (let s = 0; s < segs; s++) {
      const ang = (s / segs) * Math.PI * 2 + (r % 2) * (Math.PI / segs) * 0.28;
      const rScaled = baseR * rimMod[s];
      const bx = Math.cos(ang) * rScaled;
      const by = t * height;
      const bz = Math.sin(ang) * rScaled;

      if (t === 0) {
        rowPts.push(new THREE.Vector3(0, 0, 0));
        rowCrev.push(0.2);
      } else {
        const vor = sampleRockVoronoi(bx, by, bz, seeds);
        // Sharp V-groove crease along Voronoi cell borders + angular outward boulder step
        const seamCut = THREE.MathUtils.clamp(1.0 - vor.edgeDist / (radius * 0.16), 0, 1);
        const topDamp = t > 0.9 ? 0.32 : 1.0;
        const dispR =
          (vor.cellBump * fractureDepth * 0.24 - seamCut * fractureDepth * 0.22) *
          radius *
          topDamp *
          Math.sin(t * Math.PI * 0.95);
        const dispY =
          (vor.cellBump * 0.08 - seamCut * 0.06) * height * topDamp * (1 - Math.abs(t - 0.55));
        const finalR = Math.max(0.05, rScaled + dispR);
        const finalY = Math.max(0.02, Math.min(height, by + dispY));
        rowPts.push(new THREE.Vector3(Math.cos(ang) * finalR, finalY, Math.sin(ang) * finalR));
        rowCrev.push(seamCut);
      }
    }
    gridPts.push(rowPts);
    gridCrevice.push(rowCrev);
  }

  // Triangulate main rock mass into flat-shaded facets with baked crevice/sunlight shading
  const posOut: number[] = [];
  const normOut: number[] = [];
  const uvOut: number[] = [];
  const colOut: number[] = [];
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const fn = new THREE.Vector3();
  const tmpCol = new THREE.Color();

  const pushRockTri = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    crevA: number,
    crevB: number,
    crevC: number,
  ) => {
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    fn.crossVectors(ab, ac);
    if (fn.lengthSq() < 1e-10) return;
    fn.normalize();

    const avgY = (a.y + b.y + c.y) / (3 * height);
    const avgCrev = (crevA + crevB + crevC) / 3;
    // Key light bias + upward face highlight + deep Voronoi crevice occlusion!
    const upBias = fn.y * 0.42 + 0.5;
    const keyBias = Math.max(-0.25, fn.x * -0.18 + fn.z * 0.16);
    const facetTone = THREE.MathUtils.clamp(
      avgY * 0.46 + upBias * 0.52 + keyBias - avgCrev * 0.44 + (rng() - 0.5) * 0.09,
      0,
      1,
    );
    if (facetTone < 0.48) {
      tmpCol.copy(creviceCol).lerp(midCol, facetTone / 0.48);
    } else {
      tmpCol.copy(midCol).lerp(litCol, (facetTone - 0.48) / 0.52);
    }

    const verts = [a, b, c];
    const crevs = [crevA, crevB, crevC];
    for (let k = 0; k < 3; k++) {
      const v = verts[k];
      const darkPin = 1.0 - crevs[k] * 0.24;
      posOut.push(v.x, v.y, v.z);
      normOut.push(fn.x, fn.y, fn.z);
      // Clean triplanar-like rock UVs
      const ax = Math.abs(fn.x);
      const ay = Math.abs(fn.y);
      const az = Math.abs(fn.z);
      if (ay >= ax && ay >= az) {
        uvOut.push(v.x * 0.55, v.z * 0.55);
      } else if (ax >= az) {
        uvOut.push(v.z * 0.55, v.y * 0.55);
      } else {
        uvOut.push(v.x * 0.55, v.y * 0.55);
      }
      colOut.push(
        Math.max(0, Math.min(1, tmpCol.r * darkPin)),
        Math.max(0, Math.min(1, tmpCol.g * darkPin)),
        Math.max(0, Math.min(1, tmpCol.b * darkPin)),
      );
    }
  };

  const botCenter = new THREE.Vector3(0, 0, 0);
  const topCenter = new THREE.Vector3(0, height, 0);

  for (let s = 0; s < segs; s++) {
    const sn = (s + 1) % segs;
    pushRockTri(botCenter, gridPts[1][sn], gridPts[1][s], 0.35, gridCrevice[1][sn], gridCrevice[1][s]);
  }
  for (let r = 1; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const sn = (s + 1) % segs;
      const a = gridPts[r][s];
      const b = gridPts[r][sn];
      const c = gridPts[r + 1][sn];
      const d = gridPts[r + 1][s];
      const ca = gridCrevice[r][s];
      const cb = gridCrevice[r][sn];
      const cc = gridCrevice[r + 1][sn];
      const cd = gridCrevice[r + 1][s];
      // Alternate quad diagonal for crisp jagged rock facets
      if ((r + s) % 2 === 0) {
        pushRockTri(a, b, c, ca, cb, cc);
        pushRockTri(a, c, d, ca, cc, cd);
      } else {
        pushRockTri(a, b, d, ca, cb, cd);
        pushRockTri(b, c, d, cb, cc, cd);
      }
    }
  }
  for (let s = 0; s < segs; s++) {
    const sn = (s + 1) % segs;
    pushRockTri(topCenter, gridPts[rings][s], gridPts[rings][sn], 0.0, 0.05, 0.05);
  }

  const mainRockGeo = new THREE.BufferGeometry();
  mainRockGeo.setAttribute('position', new THREE.Float32BufferAttribute(posOut, 3));
  mainRockGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normOut, 3));
  mainRockGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvOut, 2));
  mainRockGeo.setAttribute('color', new THREE.Float32BufferAttribute(colOut, 3));

  const rockGeos: THREE.BufferGeometry[] = [sanitizeGeometry(mainRockGeo)];

  // 3. Interlocking Sculpted Hanging Cliff Crags & Stalactite Spikes (bold iconic silhouette!)
  const cragCount = Math.max(0, Math.min(16, p.cragCount ?? 9));
  for (let i = 0; i < cragCount; i++) {
    const ang = (i / Math.max(1, cragCount)) * Math.PI * 2 + (rng() - 0.5) * 0.35;
    const isStalactite = i % 3 === 1;
    const dist = radius * (isStalactite ? 0.56 + rng() * 0.24 : 0.42 + rng() * 0.28);
    const cragR = radius * (isStalactite ? 0.22 + rng() * 0.12 : 0.32 + rng() * 0.14);
    const cragH = height * (isStalactite ? 0.72 + rng() * 0.24 : 0.68 + rng() * 0.26);
    const baseY = isStalactite
      ? height * (0.04 + rng() * 0.14)
      : height * (0.14 + rng() * 0.18);
    const clampedH = Math.min(cragH, height - baseY - 0.02);
    if (clampedH < 0.15) continue;

    const cragGeo = createAngularCragGeometry(
      cragR,
      clampedH,
      5 + (i % 3),
      rng,
      litCol,
      midCol,
      creviceCol,
    );
    // Tilt outward subtly for dynamic overhanging rock strata
    cragGeo.rotateX((rng() - 0.5) * 0.18);
    cragGeo.rotateZ((rng() - 0.5) * 0.18);
    cragGeo.rotateY(ang);
    cragGeo.translate(Math.cos(ang) * dist, baseY, Math.sin(ang) * dist);
    rockGeos.push(cragGeo);
  }

  const mergedRock = mergeGeometriesSafe(rockGeos);
  group.add(createStyledMesh(mergedRock, rockMat, 'rock_mass'));

  // 4. Sculpted Lush Grass Terrace Cap + 3D Stylized Grass-Blade Particle Fringe!
  if (p.grassCap !== false) {
    const grassMat = ctx.materials.getMaterial('grass', {
      colorOverride: p.grassColor,
      customMaterial: ctx.materialOverrides?.grass,
      vertexColors: true,
    });

    const gInset = Math.min(radius * 0.35, Math.max(0.02, p.grassInset ?? 0.14));
    const gRadius = Math.max(0.25, radius - gInset);
    const gH = Math.max(0.04, p.grassHeight ?? 0.14);
    const gSegs = Math.max(24, segs * 2);

    // Organic gently scalloped grass cap with soft rounded overhanging rim cushion
    const gProfile: [number, number][] = [
      [0.01, 0],
      [gRadius * 0.96, 0],
      [gRadius * 1.02, gH * 0.36],
      [gRadius * 0.99, gH * 0.78],
      [gRadius * 0.92, gH],
      [0.01, gH],
    ];
    const grassGeo = new THREE.LatheGeometry(
      gProfile.map(([rx, ry]) => new THREE.Vector2(rx, ry)),
      gSegs,
    );
    // Gently undulate outer grass edge organically so it hugs the rocky rim naturally
    const gPos = grassGeo.getAttribute('position');
    for (let i = 0; i < gPos.count; i++) {
      const vx = gPos.getX(i);
      const vy = gPos.getY(i);
      const vz = gPos.getZ(i);
      const rDist = Math.hypot(vx, vz);
      if (rDist > gRadius * 0.65) {
        const ang = Math.atan2(vz, vx);
        const rimFactor = (rDist - gRadius * 0.65) / (gRadius * 0.37);
        const w =
          1.0 +
          (Math.sin(ang * 5 + 0.6) * 0.038 +
            Math.cos(ang * 9 - 1.1) * 0.026 +
            Math.sin(ang * 13 + 2.0) * 0.016) *
            rimFactor;
        gPos.setXYZ(i, vx * w, vy, vz * w);
      }
    }
    grassGeo.translate(0, height - 0.015, 0);
    grassGeo.computeVertexNormals();
    applyWorldBoxUVs(grassGeo, 0.85);
    applyVerticalVertexGradient(
      grassGeo,
      new THREE.Color(0.66, 0.78, 0.58),
      new THREE.Color(0.92, 0.97, 0.86),
      new THREE.Color(1.0, 1.0, 0.9),
      height - 0.02,
      height + gH,
    );
    group.add(createStyledMesh(grassGeo, grassMat, 'grass_terrace'));

    // Lush 3D Stylized Grass-Blade Particle Fringe overhanging the rock rim & dotting the outer meadow!
    const includeTufts =
      p.grassTufts !== false && (ctx.includeSubDetailNodes || ctx.detailLevel >= 25);
    if (includeTufts) {
      const density = Math.max(0.2, Math.min(2.5, p.grassTuftDensity ?? 1.0));
      const placements: GrassTuftPlacement[] = [];
      const rimCount = Math.max(24, Math.round(gRadius * 24 * density));
      const topY = height + gH - 0.022;

      for (let i = 0; i < rimCount; i++) {
        const ang = (i / rimCount) * Math.PI * 2 + (rng() - 0.5) * 0.08;
        const w =
          1.0 +
          Math.sin(ang * 5 + 0.6) * 0.036 +
          Math.cos(ang * 9 - 1.1) * 0.024;
        const r = gRadius * w * (0.93 + rng() * 0.075);
        placements.push({
          x: Math.cos(ang) * r,
          y: topY,
          z: Math.sin(ang) * r,
          scale: 0.82 + rng() * 0.55,
          leanOutX: Math.cos(ang) * 0.75,
          leanOutZ: Math.sin(ang) * 0.75,
        });
      }

      // Secondary inner grassy ring tufts (inside outer perimeter so meadow looks rich and feathery)
      const innerCount = Math.max(12, Math.round(gRadius * 11 * density));
      for (let i = 0; i < innerCount; i++) {
        const ang = (i / innerCount) * Math.PI * 2 + rng() * 0.25;
        const r = gRadius * (0.76 + rng() * 0.16);
        placements.push({
          x: Math.cos(ang) * r,
          y: topY + 0.008,
          z: Math.sin(ang) * r,
          scale: 0.7 + rng() * 0.42,
          leanOutX: Math.cos(ang) * 0.25,
          leanOutZ: Math.sin(ang) * 0.25,
        });
      }

      const tuftsGeo = createGrassTuftsGeometry(placements, rng, {
        bladeHeight: Math.max(0.11, gH * 1.05),
        bladeWidth: 0.032,
        bladesPerTuft: 4,
      });
      const tuftsMesh = createStyledMesh(tuftsGeo, grassMat, 'grass_blades');
      tuftsMesh.userData.subMinDetail = 25;
      tuftsMesh.visible = ctx.detailLevel >= 25;
      group.add(tuftsMesh);
    }
  }

  return group;
}
