import * as THREE from 'three';
import type { OrnateCrownParams } from '../../types/blueprint';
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
  sanitizeGeometry,
} from './bevelUtils';
import {
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

/**
 * Helper: builds a crisp flat-shaded faceted cut jewel mesh from concentric faceted rings
 * with optional alternating star-facet phase offsets between girdle and crown rings!
 */
function createCutJewelGeometry(
  rings: Array<{ r: number; y: number; phase?: number }>,
  sides: number,
): THREE.BufferGeometry {
  const segs = Math.max(4, Math.min(16, sides));
  const posOut: number[] = [];
  const normOut: number[] = [];
  const uvOut: number[] = [];

  const ringPts: THREE.Vector3[][] = rings.map(({ r, y, phase = 0 }) => {
    const row: THREE.Vector3[] = [];
    for (let s = 0; s < segs; s++) {
      const ang = (s / segs) * Math.PI * 2 + phase;
      row.push(new THREE.Vector3(Math.sin(ang) * r, y, Math.cos(ang) * r));
    }
    return row;
  });

  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const fn = new THREE.Vector3();

  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    fn.crossVectors(ab, ac);
    if (fn.lengthSq() < 1e-10) return;
    fn.normalize();
    const verts = [a, b, c];
    for (let k = 0; k < 3; k++) {
      const v = verts[k];
      posOut.push(v.x, v.y, v.z);
      normOut.push(fn.x, fn.y, fn.z);
      uvOut.push(v.x * 1.5, v.y * 1.5);
    }
  };

  const botCenter = new THREE.Vector3(0, rings[0].y, 0);
  const topCenter = new THREE.Vector3(0, rings[rings.length - 1].y, 0);

  if (rings[0].r > 1e-3) {
    for (let s = 0; s < segs; s++) {
      const sn = (s + 1) % segs;
      pushTri(botCenter, ringPts[0][sn], ringPts[0][s]);
    }
  }

  for (let r = 0; r < rings.length - 1; r++) {
    const curR = rings[r].r;
    const nxtR = rings[r + 1].r;
    for (let s = 0; s < segs; s++) {
      const sn = (s + 1) % segs;
      if (curR <= 1e-3) {
        pushTri(ringPts[r][0], ringPts[r + 1][sn], ringPts[r + 1][s]);
      } else if (nxtR <= 1e-3) {
        pushTri(ringPts[r][s], ringPts[r][sn], ringPts[r + 1][0]);
      } else {
        const a = ringPts[r][s];
        const b = ringPts[r][sn];
        const c = ringPts[r + 1][sn];
        const d = ringPts[r + 1][s];
        pushTri(a, b, c);
        pushTri(a, c, d);
      }
    }
  }

  if (rings[rings.length - 1].r > 1e-3) {
    const last = ringPts[rings.length - 1];
    for (let s = 0; s < segs; s++) {
      const sn = (s + 1) % segs;
      pushTri(topCenter, last[s], last[sn]);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(posOut, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normOut, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvOut, 2));
  return sanitizeGeometry(geo);
}

/**
 * Style 1: `faceted_crystal`
 * True cut multi-faceted jewel crystal (diamond_crown / teardrop_flame / obelisk_cluster)
 * with sculpted curved metallic claw-prong bezel cup!
 */
function buildFacetedCrystal(
  p: OrnateCrownParams,
  element: BuildableElement,
  ctx: GeometryBuildContext,
  group: THREE.Group,
): void {
  const r = Math.max(0.08, p.radius ?? 0.34);
  const h = Math.max(0.18, p.height ?? 0.65);
  const sides = Math.max(5, Math.min(12, p.segments ?? 6));
  const halfStep = Math.PI / sides;

  const crystalMat = resolveElementMaterial(element, ctx, 'crystal', {
    isPrimary: true,
    colorOverride: element.colorOverride ?? p.accentColor,
  });
  const trimMat = ctx.materials.getMaterial(p.trimSlot ?? 'gold', {
    colorOverride: p.trimColor,
    customMaterial: ctx.materialOverrides?.[p.trimSlot ?? 'gold'],
  });

  const crystalGeos: THREE.BufferGeometry[] = [];
  const shape = p.crystalShape ?? 'diamond_crown';

  if (shape === 'diamond_crown') {
    // Authentic brilliant-cut hexagonal/octagonal jewel crown with alternating star-cut upper facets!
    crystalGeos.push(
      createCutJewelGeometry(
        [
          { r: r * 0.72, y: 0.0, phase: 0 },
          { r: r * 1.0, y: h * 0.26, phase: 0 },
          { r: r * 0.88, y: h * 0.56, phase: halfStep * 0.5 },
          { r: r * 0.50, y: h * 0.84, phase: 0 },
          { r: r * 0.16, y: h * 0.96, phase: halfStep * 0.5 },
          { r: 0.0, y: h, phase: 0 },
        ],
        sides,
      ),
    );
  } else if (shape === 'teardrop_flame') {
    // Tall faceted ruby/amethyst spire crystal with crisp alternating beveled facets & sharp spear apex
    crystalGeos.push(
      createCutJewelGeometry(
        [
          { r: r * 0.45, y: 0.0, phase: 0 },
          { r: r * 0.92, y: h * 0.2, phase: 0 },
          { r: r * 1.02, y: h * 0.38, phase: halfStep * 0.4 },
          { r: r * 0.78, y: h * 0.64, phase: 0 },
          { r: r * 0.40, y: h * 0.84, phase: halfStep * 0.4 },
          { r: 0.0, y: h, phase: 0 },
        ],
        sides,
      ),
    );
  } else {
    // Obelisk cluster: central faceted crystal spire + 3 angled side crystal shards!
    const rng = mulberry32(p.seed ?? 1);
    crystalGeos.push(
      createCutJewelGeometry(
        [
          { r: r * 0.72, y: 0.0, phase: 0 },
          { r: r * 0.88, y: h * 0.25, phase: 0 },
          { r: r * 0.68, y: h * 0.74, phase: halfStep * 0.35 },
          { r: 0.0, y: h, phase: 0 },
        ],
        sides,
      ),
    );
    for (let i = 0; i < 3; i++) {
      const ang = (i / 3) * Math.PI * 2 + rng() * 0.5;
      const sr = r * (0.42 + rng() * 0.14);
      const sh = h * (0.52 + rng() * 0.2);
      const shard = createCutJewelGeometry(
        [
          { r: sr * 0.7, y: 0.0, phase: 0 },
          { r: sr, y: sh * 0.3, phase: 0 },
          { r: sr * 0.65, y: sh * 0.75, phase: 0.2 },
          { r: 0.0, y: sh, phase: 0 },
        ],
        5,
      );
      shard.rotateZ(0.32 + rng() * 0.12);
      shard.rotateY(ang);
      shard.translate(Math.cos(ang) * r * 0.55, 0, Math.sin(ang) * r * 0.55);
      crystalGeos.push(shard);
    }
  }

  group.add(createStyledMesh(mergeGeometriesSafe(crystalGeos), crystalMat, 'crystal_gem'));

  // Sculpted Golden Claw-Prong Setting Cup cradling the gem base!
  const includeProngs = p.hasProngs !== false && (ctx.includeSubDetailNodes || ctx.detailLevel >= 25);
  if (includeProngs) {
    const prongGeos: THREE.BufferGeometry[] = [];
    // Molded bezel collar ring
    const bezelR = r * (shape === 'diamond_crown' ? 0.96 : 0.88);
    const ring = new THREE.TorusGeometry(bezelR, Math.max(0.022, r * 0.12), 8, Math.max(12, sides * 2));
    ring.rotateX(Math.PI / 2);
    ring.translate(0, h * 0.06, 0);
    applyWorldBoxUVs(ring);
    prongGeos.push(ring);

    // Individual sculptural pointed golden calyx prongs gripping upward onto the facets
    const prongCount = Math.min(sides, 8);
    const prongH = h * (shape === 'diamond_crown' ? 0.34 : 0.30);
    const prongW = Math.max(0.035, r * 0.28);
    for (let i = 0; i < prongCount; i++) {
      const ang = (i / prongCount) * Math.PI * 2;
      const pShape = new THREE.Shape();
      pShape.moveTo(-prongW * 0.55, 0);
      pShape.lineTo(prongW * 0.55, 0);
      pShape.lineTo(prongW * 0.32, prongH * 0.68);
      pShape.lineTo(0, prongH);
      pShape.lineTo(-prongW * 0.32, prongH * 0.68);
      pShape.closePath();

      const pGeo = new THREE.ExtrudeGeometry(pShape, {
        depth: Math.max(0.02, r * 0.11),
        bevelEnabled: true,
        bevelThickness: 0.008,
        bevelSize: 0.007,
        bevelSegments: 2,
      });
      pGeo.translate(0, 0, -Math.max(0.01, r * 0.055));
      // Lean prong outward slightly to hug crystal flare
      pGeo.rotateX(shape === 'diamond_crown' ? 0.24 : 0.18);
      pGeo.rotateY(ang);
      pGeo.translate(
        Math.sin(ang) * bezelR * 0.94,
        h * 0.02,
        Math.cos(ang) * bezelR * 0.94,
      );
      applyWorldBoxUVs(pGeo);
      prongGeos.push(pGeo);
    }

    const prongMesh = createStyledMesh(mergeGeometriesSafe(prongGeos), trimMat, 'crystal_prongs');
    prongMesh.userData.subMinDetail = 25;
    prongMesh.visible = ctx.detailLevel >= 25;
    group.add(prongMesh);
  }
}

/**
 * Style 2: `filigree_band`
 * Sculpted 3D ornate scalloped/arabesque gold or stone collar ring hugging any dome or tower!
 */
function buildFiligreeBand(
  p: OrnateCrownParams,
  element: BuildableElement,
  ctx: GeometryBuildContext,
  group: THREE.Group,
): void {
  const rBot = Math.max(0.12, p.radius ?? 0.5);
  const rTop = Math.max(0.08, p.topRadius ?? rBot * 0.92);
  const h = Math.max(0.05, p.height ?? 0.15);
  const scallops = Math.max(6, Math.min(32, p.ribCount ?? 14));
  const segs = Math.max(24, scallops * 2);

  const primaryMat = resolveElementMaterial(element, ctx, 'gold', { isPrimary: true });
  const trimMat = ctx.materials.getMaterial(p.trimSlot ?? 'gold', {
    colorOverride: p.trimColor ?? element.colorOverride,
    customMaterial: ctx.materialOverrides?.[p.trimSlot ?? 'gold'],
  });

  // 1. Sloped ornamental base backing band (catches Auto-PBR gold_filigree.png relief!)
  const bandGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(rBot * 0.96, 0),
      new THREE.Vector2(rBot, 0),
      new THREE.Vector2(rTop, h),
      new THREE.Vector2(rTop * 0.96, h),
    ],
    segs,
  );
  bandGeo.computeVertexNormals();
  // Cylindrical UVs around circumference so filigree band scrolls wrap horizontally seamlessly!
  const bPos = bandGeo.getAttribute('position');
  const bUvs = new Float32Array(bPos.count * 2);
  const wraps = Math.max(2, Math.round(rBot * 5));
  for (let i = 0; i < bPos.count; i++) {
    const ang = Math.atan2(bPos.getX(i), bPos.getZ(i));
    bUvs[i * 2] = ((ang / (Math.PI * 2)) + 0.5) * wraps;
    bUvs[i * 2 + 1] = (bPos.getY(i) / Math.max(0.01, h)) * 0.5;
  }
  bandGeo.setAttribute('uv', new THREE.Float32BufferAttribute(bUvs, 2));
  group.add(createStyledMesh(bandGeo, primaryMat, 'filigree_band_base'));

  // 2. Raised 3D Beaded Rim Moldings + Scalloped Diamond Fleuron Bosses around the collar!
  const reliefGeos: THREE.BufferGeometry[] = [];
  const tubeR = Math.max(0.014, h * 0.14);
  for (const [ry, rr] of [
    [tubeR * 0.8, rBot + tubeR * 0.3],
    [h - tubeR * 0.8, rTop + tubeR * 0.3],
  ]) {
    const torus = new THREE.TorusGeometry(rr, tubeR, 8, segs);
    torus.rotateX(Math.PI / 2);
    torus.translate(0, ry, 0);
    applyWorldBoxUVs(torus);
    reliefGeos.push(torus);
  }

  // Periodic raised 3D scalloped fleurons & wave arches
  const midR = (rBot + rTop) * 0.5 + tubeR * 0.45;
  const bossSize = Math.max(0.022, Math.min(h * 0.42, (2 * Math.PI * midR) / (scallops * 2.2)));
  const slopeTilt = Math.atan2(rBot - rTop, h);

  for (let i = 0; i < scallops; i++) {
    const ang = (i / scallops) * Math.PI * 2;
    // Diamond sculpted boss
    const boss = new THREE.OctahedronGeometry(bossSize, 0);
    boss.scale(0.85, 1.15, 0.55);
    boss.rotateX(-slopeTilt);
    boss.rotateY(ang);
    boss.translate(Math.sin(ang) * midR, h * 0.5, Math.cos(ang) * midR);
    applyWorldBoxUVs(boss);
    reliefGeos.push(boss);

    // Small pearl bead midway between bosses
    const midAng = ang + Math.PI / scallops;
    const pearl = new THREE.SphereGeometry(bossSize * 0.46, 8, 6);
    pearl.translate(Math.sin(midAng) * midR, h * 0.5, Math.cos(midAng) * midR);
    applyWorldBoxUVs(pearl);
    reliefGeos.push(pearl);
  }

  const reliefMesh = createStyledMesh(mergeGeometriesSafe(reliefGeos), trimMat, 'filigree_relief');
  reliefMesh.userData.subMinDetail = 30;
  reliefMesh.visible = ctx.detailLevel >= 30;
  group.add(reliefMesh);
}

/**
 * Style 3: `flared_rotunda`
 * Sweeping outward-flaring tiered palace/observatory rotunda drum with real recessed Gothic
 * blind-arch relief panels, crisp molded cornices, and 3D golden triangular dentil/chevron spike rings!
 */
function buildFlaredRotunda(
  p: OrnateCrownParams,
  element: BuildableElement,
  ctx: GeometryBuildContext,
  group: THREE.Group,
): void {
  const baseR = Math.max(0.18, p.radius ?? 0.34);
  const topR = Math.max(baseR * 1.15, p.topRadius ?? baseR * 1.82);
  const h = Math.max(0.45, p.height ?? 1.48);
  const segs = Math.max(16, Math.min(40, p.segments ?? 24));
  const tiers = Math.max(1, Math.min(3, p.tiers ?? 2));
  const dentils = Math.max(0, Math.min(28, p.dentilCount ?? 12));

  const wallMat = resolveElementMaterial(element, ctx, 'wall', { isPrimary: true });
  const recessMat = ctx.materials.getMaterial('stone', { colorOverride: '#51445e' });
  const trimMat = ctx.materials.getMaterial(p.trimSlot ?? 'gold', {
    colorOverride: p.trimColor,
    customMaterial: ctx.materialOverrides?.[p.trimSlot ?? 'gold'],
  });

  // 1. Stepped Concave-Flared Architectural Drum Profile (Y = 0 .. h)
  const rMid1 = THREE.MathUtils.lerp(baseR, topR, 0.38);
  const rMid2 = THREE.MathUtils.lerp(baseR, topR, 0.72);
  const profile: [number, number][] = [
    [0.01, 0],
    [baseR * 1.06, 0],
    [baseR * 0.94, h * 0.34],
    [rMid1 * 0.98, h * 0.42],
    [rMid1 * 1.04, h * 0.46],
    [rMid1 * 1.01, h * 0.62],
    [rMid2 * 1.03, h * 0.66],
    [rMid2 * 1.00, h * 0.80],
    [topR * 1.02, h * 0.85],
    [topR * 0.98, h * 0.94],
    [topR * 1.07, h * 0.97],
    [topR * 1.04, h],
    [0.01, h],
  ];
  const bodyGeo = new THREE.LatheGeometry(
    profile.map(([rx, ry]) => new THREE.Vector2(rx, ry)),
    segs,
  );
  bodyGeo.computeVertexNormals();
  applyWorldBoxUVs(bodyGeo, 1.1);
  group.add(createStyledMesh(bodyGeo, wallMat, 'rotunda_body'));

  // 2. Carved Pointed Arch Relief Panels + Projecting Molded Ribs around Upper Tiers
  const archCount = Math.max(6, Math.min(18, p.ribCount ?? 10));
  const ribGeos: THREE.BufferGeometry[] = [];
  const nicheGeos: THREE.BufferGeometry[] = [];

  const tierBandY = h * 0.47;
  const tierBandH = h * 0.145;
  const bandR = rMid1 * 1.02;
  const chord = (2 * Math.PI * bandR) / archCount;
  const archW = Math.max(0.08, chord * 0.58);

  for (let i = 0; i < archCount; i++) {
    const ang = (i / archCount) * Math.PI * 2;
    const frame = createOpeningFrameGeometry(archW, tierBandH, 'pointed', 0.024, 0.048, true);
    frame.rotateY(ang);
    frame.translate(Math.sin(ang) * (bandR + 0.012), tierBandY, Math.cos(ang) * (bandR + 0.012));
    ribGeos.push(frame);

    const nShape = createArchedOpeningShape(0, 0, archW * 0.94, tierBandH * 0.94, 'pointed', 10);
    const nGeo = new THREE.ExtrudeGeometry(nShape, { depth: 0.022, bevelEnabled: false });
    nGeo.rotateY(ang);
    nGeo.translate(Math.sin(ang) * (bandR - 0.004), tierBandY + 0.004, Math.cos(ang) * (bandR - 0.004));
    applyWorldBoxUVs(nGeo);
    nicheGeos.push(nGeo);
  }

  // Vertical slender stone pilasters along flared neck
  for (let i = 0; i < archCount; i++) {
    const ang = ((i + 0.5) / archCount) * Math.PI * 2;
    const pil = createBeveledBox(0.036, h * 0.34, 0.042, 0.01, 2);
    pil.rotateY(ang);
    pil.translate(Math.sin(ang) * (baseR * 0.99), h * 0.18, Math.cos(ang) * (baseR * 0.99));
    ribGeos.push(pil);
  }

  if (ribGeos.length > 0) {
    const ribMesh = createStyledMesh(mergeGeometriesSafe(ribGeos), wallMat, 'rotunda_ribs');
    ribMesh.userData.subMinDetail = 30;
    ribMesh.visible = ctx.detailLevel >= 30;
    group.add(ribMesh);
  }
  if (nicheGeos.length > 0) {
    const nicheMesh = createStyledMesh(mergeGeometriesSafe(nicheGeos), recessMat, 'rotunda_niches');
    nicheMesh.userData.subMinDetail = 30;
    nicheMesh.visible = ctx.detailLevel >= 30;
    group.add(nicheMesh);
  }

  // 3. Sculpted 3D Golden Triangular Dentil / Chevron Spike Rings + Gold Moldings!
  if (dentils > 0) {
    const goldGeos: THREE.BufferGeometry[] = [];
    const tierSpecs =
      tiers >= 2
        ? [
            { y: h * 0.66, r: rMid2 * 1.03, s: 0.9 },
            { y: h * 0.84, r: topR * 1.01, s: 1.05 },
          ]
        : [{ y: h * 0.82, r: topR * 1.01, s: 1.0 }];

    for (let tIdx = 0; tIdx < tierSpecs.length; tIdx++) {
      const ts = tierSpecs[tIdx];
      // Thin golden base bead ring
      const bead = new THREE.TorusGeometry(ts.r + 0.012, 0.018, 8, segs);
      bead.rotateX(Math.PI / 2);
      bead.translate(0, ts.y, 0);
      applyWorldBoxUVs(bead);
      goldGeos.push(bead);

      // Sharp 4-sided faceted triangular gold spikes/dentils pointing upward
      const spikeW = Math.max(0.032, ((2 * Math.PI * ts.r) / dentils) * 0.34);
      const spikeH = h * 0.088 * ts.s;
      for (let i = 0; i < dentils; i++) {
        const ang = (i / dentils) * Math.PI * 2 + tIdx * (Math.PI / dentils);
        const spike = createCutJewelGeometry(
          [
            { r: spikeW, y: 0, phase: Math.PI / 4 },
            { r: spikeW * 0.82, y: spikeH * 0.32, phase: Math.PI / 4 },
            { r: 0.0, y: spikeH, phase: 0 },
          ],
          4,
        );
        spike.rotateY(ang);
        spike.translate(
          Math.sin(ang) * (ts.r + 0.018),
          ts.y + 0.005,
          Math.cos(ang) * (ts.r + 0.018),
        );
        goldGeos.push(spike);
      }
    }

    const goldMesh = createStyledMesh(mergeGeometriesSafe(goldGeos), trimMat, 'rotunda_gold_dentils');
    goldMesh.userData.subMinDetail = 35;
    goldMesh.visible = ctx.detailLevel >= 35;
    group.add(goldMesh);
  }
}

/**
 * Style 4: `gothic_chalice`
 * Concave waisted Gothic tower neck flaring into a carved goblet crown with curved interlaced
 * Gothic stone ribs & deeply recessed glowing lancet windows!
 */
function buildGothicChalice(
  p: OrnateCrownParams,
  element: BuildableElement,
  ctx: GeometryBuildContext,
  group: THREE.Group,
): void {
  const baseR = Math.max(0.16, p.radius ?? 0.36);
  const topR = Math.max(baseR * 1.15, p.topRadius ?? baseR * 1.48);
  const h = Math.max(0.45, p.height ?? 1.12);
  const segs = Math.max(16, Math.min(36, p.segments ?? 24));
  const ribCount = Math.max(4, Math.min(16, p.ribCount ?? 6));
  const waistR = baseR * 0.68;

  const wallMat = resolveElementMaterial(element, ctx, 'wall', { isPrimary: true });
  const trimMat = ctx.materials.getMaterial('trim', {
    customMaterial: ctx.materialOverrides?.trim,
  });
  const accentMat = ctx.materials.getMaterial(p.accentSlot ?? 'crystal', {
    colorOverride: p.accentColor ?? '#ee54ea',
    customMaterial: ctx.materialOverrides?.[p.accentSlot ?? 'crystal'],
  });

  // 1. Concave-Waisted Sculpted Goblet Core
  const sampleRadius = (t: number): number => {
    if (t < 0.5) {
      const u = t / 0.5;
      return THREE.MathUtils.lerp(baseR, waistR, Math.sin(u * Math.PI * 0.5));
    }
    const u = (t - 0.5) / 0.5;
    return THREE.MathUtils.lerp(waistR, topR, u * u);
  };

  const pts: THREE.Vector2[] = [new THREE.Vector2(0.01, 0)];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push(new THREE.Vector2(sampleRadius(t), t * h * 0.91));
  }
  // Overhanging molded crown cornice lip at top of chalice
  pts.push(new THREE.Vector2(topR * 1.07, h * 0.94));
  pts.push(new THREE.Vector2(topR * 1.05, h));
  pts.push(new THREE.Vector2(0.01, h));

  const coreGeo = new THREE.LatheGeometry(pts, segs);
  coreGeo.computeVertexNormals();
  applyWorldBoxUVs(coreGeo, 1.1);
  group.add(createStyledMesh(coreGeo, wallMat, 'chalice_core'));

  // 2. Curved Projecting Gothic Stone Tracery Ribs hugging the Concave Waist + Flared Goblet
  const ribGeos: THREE.BufferGeometry[] = [];
  const ribThick = Math.max(0.028, baseR * 0.11);
  const ribSegs = 8;

  for (let i = 0; i < ribCount; i++) {
    const ang = (i / ribCount) * Math.PI * 2;
    for (let s = 0; s < ribSegs; s++) {
      const t0 = 0.04 + (s / ribSegs) * 0.86;
      const t1 = 0.04 + ((s + 1) / ribSegs) * 0.86;
      const r0 = sampleRadius(t0) + ribThick * 0.35;
      const r1 = sampleRadius(t1) + ribThick * 0.35;
      const p0 = new THREE.Vector3(Math.sin(ang) * r0, t0 * h * 0.91, Math.cos(ang) * r0);
      const p1 = new THREE.Vector3(Math.sin(ang) * r1, t1 * h * 0.91, Math.cos(ang) * r1);
      const dir = new THREE.Vector3().subVectors(p1, p0);
      const len = dir.length();
      if (len > 0.008) {
        const seg = createBeveledBox(ribThick, len + 0.016, ribThick * 1.2, 0.01, 2);
        const q = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          dir.clone().normalize(),
        );
        seg.applyQuaternion(q);
        const mid = p0.clone().add(p1).multiplyScalar(0.5);
        seg.translate(mid.x, mid.y, mid.z);
        ribGeos.push(seg);
      }
    }

    // Interlacing pointed Gothic chevron ribs spanning the flared upper chalice bowl!
    const nextAng = ((i + 1) / ribCount) * Math.PI * 2;
    const midAng = (ang + nextAng) * 0.5;
    const pLeft = new THREE.Vector3(
      Math.sin(ang) * (sampleRadius(0.62) + ribThick * 0.45),
      h * 0.57,
      Math.cos(ang) * (sampleRadius(0.62) + ribThick * 0.45),
    );
    const pRight = new THREE.Vector3(
      Math.sin(nextAng) * (sampleRadius(0.62) + ribThick * 0.45),
      h * 0.57,
      Math.cos(nextAng) * (sampleRadius(0.62) + ribThick * 0.45),
    );
    const pApex = new THREE.Vector3(
      Math.sin(midAng) * (sampleRadius(0.88) + ribThick * 0.45),
      h * 0.82,
      Math.cos(midAng) * (sampleRadius(0.88) + ribThick * 0.45),
    );
    for (const [pa, pb] of [
      [pLeft, pApex],
      [pRight, pApex],
    ]) {
      const dir = new THREE.Vector3().subVectors(pb, pa);
      const len = dir.length();
      if (len > 0.01) {
        const brace = createBeveledBox(ribThick * 0.82, len + 0.015, ribThick * 0.9, 0.008, 2);
        brace.applyQuaternion(
          new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()),
        );
        const mid = pa.clone().add(pb).multiplyScalar(0.5);
        brace.translate(mid.x, mid.y, mid.z);
        ribGeos.push(brace);
      }
    }
  }

  // 3. Recessed Glowing Gothic Lancet Windows tucked between the Curved Waist Ribs!
  const lancetGeos: THREE.BufferGeometry[] = [];
  const winW = Math.max(0.06, ((2 * Math.PI * waistR) / ribCount) * 0.46);
  const winH = h * 0.48;
  for (let i = 0; i < ribCount; i++) {
    const midAng = ((i + 0.5) / ribCount) * Math.PI * 2;
    const frame = createOpeningFrameGeometry(winW, winH, 'pointed', 0.022, 0.055, false);
    frame.rotateY(midAng);
    frame.translate(
      Math.sin(midAng) * (waistR + 0.022),
      h * 0.14,
      Math.cos(midAng) * (waistR + 0.022),
    );
    ribGeos.push(frame);

    const gShape = createArchedOpeningShape(0, 0, winW * 0.94, winH * 0.94, 'pointed', 10);
    const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: 0.03, bevelEnabled: false });
    gGeo.rotateY(midAng);
    gGeo.translate(
      Math.sin(midAng) * (waistR + 0.012),
      h * 0.145,
      Math.cos(midAng) * (waistR + 0.012),
    );
    applyWorldBoxUVs(gGeo);
    lancetGeos.push(gGeo);
  }

  const ribMesh = createStyledMesh(mergeGeometriesSafe(ribGeos), trimMat, 'chalice_ribs');
  ribMesh.userData.subMinDetail = 20;
  ribMesh.visible = ctx.detailLevel >= 20;
  group.add(ribMesh);

  if (lancetGeos.length > 0) {
    group.add(createStyledMesh(mergeGeometriesSafe(lancetGeos), accentMat, 'chalice_lancets'));
  }
}

/**
 * Style 5: `gothic_portal`
 * Deeply recessed double-tier stepped Gothic portal facing +Z (details.png top-right!)
 * with molded double-stepped pointed arch voussoirs, glowing recessed portal & diamond transom,
 * upper pointed gable hood, recessed upper lancet window, circular oculus, and flanking piers!
 */
function buildGothicPortal(
  p: OrnateCrownParams,
  element: BuildableElement,
  ctx: GeometryBuildContext,
  group: THREE.Group,
): void {
  const w = Math.max(0.55, p.width ?? 0.96);
  const h = Math.max(0.85, p.height ?? 1.62);
  const d = Math.max(0.32, p.depth ?? 0.56);
  const hasUpper = (p.tiers ?? 2) >= 2;

  const wallMat = resolveElementMaterial(element, ctx, 'wall', { isPrimary: true });
  const trimMat = ctx.materials.getMaterial('trim', {
    colorOverride: p.trimColor,
    customMaterial: ctx.materialOverrides?.trim,
  });
  const crystalMat = ctx.materials.getMaterial(p.accentSlot ?? 'crystal', {
    colorOverride: p.accentColor ?? '#ee52ea',
    customMaterial: ctx.materialOverrides?.[p.accentSlot ?? 'crystal'],
  });
  const recessDarkMat = ctx.materials.getMaterial('stone', { colorOverride: '#3a2d4a' });

  const lowerH = hasUpper ? h * 0.54 : h;
  const upperH = hasUpper ? h - lowerH : 0;

  const wallGeos: THREE.BufferGeometry[] = [];
  const trimGeos: THREE.BufferGeometry[] = [];
  const crystalGeos: THREE.BufferGeometry[] = [];
  const darkGeos: THREE.BufferGeometry[] = [];

  // 1. Lower Portal Mass with REAL Recessed Pointed Archway Cutout!
  const doorW = w * 0.36;
  const doorH = lowerH * 0.72;
  const frontThickness = Math.min(0.18, d * 0.34);

  const lowerFront = createBeveledExtrudedWallPanel(
    w,
    lowerH,
    frontThickness,
    [],
    0.022,
    [{ cx: 0, width: doorW, height: doorH, style: 'pointed' }],
  );
  lowerFront.translate(0, 0, d * 0.5 - frontThickness * 0.5);
  wallGeos.push(lowerFront);

  // Solid rear block behind the deeply recessed archway
  const backD = Math.max(0.12, d - frontThickness * 0.85);
  const lowerBack = createBeveledBox(w - 0.02, lowerH, backD, 0.024, 2);
  lowerBack.translate(0, lowerH * 0.5, -d * 0.5 + backD * 0.5);
  wallGeos.push(lowerBack);

  // Recessed glowing pointed portal door seated clearly inside the deep pointed archway
  const doorShape = createArchedOpeningShape(0, 0, doorW * 0.96, doorH * 0.96, 'pointed', 12);
  const doorGlow = new THREE.ExtrudeGeometry(doorShape, { depth: 0.04, bevelEnabled: false });
  doorGlow.translate(0, 0.01, d * 0.5 - frontThickness * 0.52);
  applyWorldBoxUVs(doorGlow);
  crystalGeos.push(doorGlow);

  // Double-stepped molded Gothic pointed arch surround & projecting jamb piers
  const outerArch = createOpeningFrameGeometry(doorW + 0.05, doorH + 0.03, 'pointed', 0.055, 0.095, true);
  outerArch.translate(0, 0, d * 0.5 + 0.022);
  trimGeos.push(outerArch);

  const innerArch = createOpeningFrameGeometry(doorW * 0.96, doorH * 0.96, 'pointed', 0.03, 0.075, true);
  innerArch.translate(0, 0, d * 0.5 - 0.02);
  trimGeos.push(innerArch);

  // Sculpted Gothic pointed gable hood + glowing diamond transom right above lower archway!
  const transomY = doorH - 0.02;
  const transomH = Math.max(0.16, lowerH - transomY + 0.06);
  const diaW = doorW * 0.36;
  const diaShape = new THREE.Shape();
  diaShape.moveTo(0, 0);
  diaShape.lineTo(diaW * 0.5, transomH * 0.48);
  diaShape.lineTo(0, transomH * 0.96);
  diaShape.lineTo(-diaW * 0.5, transomH * 0.48);
  diaShape.closePath();
  const diaGem = new THREE.ExtrudeGeometry(diaShape, {
    depth: 0.035,
    bevelEnabled: true,
    bevelSize: 0.006,
    bevelThickness: 0.006,
    bevelSegments: 1,
  });
  diaGem.translate(0, transomY + 0.02, d * 0.5 + 0.015);
  applyWorldBoxUVs(diaGem);
  crystalGeos.push(diaGem);

  // Projecting flanking stepped stone piers on left & right of portal
  const pierW = Math.max(0.08, w * 0.14);
  for (const sx of [-1, 1]) {
    const px = sx * (w * 0.5 - pierW * 0.42);
    const pier = createBeveledBox(pierW, lowerH + 0.05, d * 0.32, 0.018, 2);
    pier.translate(px, (lowerH + 0.05) * 0.5, d * 0.5 - d * 0.08);
    trimGeos.push(pier);
  }

  // Molded horizontal cornice between lower and upper portal tiers
  const midCornice = createBeveledBox(w + 0.09, 0.072, d + 0.08, 0.02, 2);
  midCornice.translate(0, lowerH, 0.01);
  trimGeos.push(midCornice);

  // 2. Upper Gothic Pointed Gable Tier with Deep Recessed Lancet, Rose Oculus & Side Lancets!
  if (hasUpper && upperH > 0.2) {
    const upW = w * 0.84;
    const upD = d * 0.78;
    const upZ = -d * 0.06;

    // Backing block behind upper pointed gable
    const upCore = createBeveledBox(upW, upperH * 0.72, upD * 0.76, 0.022, 2);
    upCore.translate(0, lowerH + upperH * 0.36, upZ - upD * 0.1);
    wallGeos.push(upCore);

    // Sculpted tall pointed Gothic gable facade with real central recessed window hole!
    const gableW = upW * 0.82;
    const gableH = upperH * 1.04;
    const upWinW = gableW * 0.38;
    const upWinH = gableH * 0.54;
    const gableShape = createArchedOpeningShape(0, 0, gableW, gableH, 'pointed', 14);
    const gableHole = createArchedOpeningShape(0, 0.05, upWinW, upWinH, 'pointed', 12);
    gableShape.holes.push(new THREE.Path(gableHole.getPoints(12).reverse()));

    const gableGeo = new THREE.ExtrudeGeometry(gableShape, {
      depth: 0.12,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.016,
      bevelSegments: 2,
    });
    gableGeo.translate(0, lowerH, upZ + upD * 0.36);
    applyWorldBoxUVs(gableGeo);
    trimGeos.push(gableGeo);

    // Recessed glowing upper pointed lancet window + carved stone mullion rib
    const upWinShape = createArchedOpeningShape(0, 0, upWinW * 0.96, upWinH * 0.96, 'pointed', 12);
    const upWinGlow = new THREE.ExtrudeGeometry(upWinShape, { depth: 0.04, bevelEnabled: false });
    upWinGlow.translate(0, lowerH + 0.055, upZ + upD * 0.42);
    applyWorldBoxUVs(upWinGlow);
    crystalGeos.push(upWinGlow);

    const mullion = createBeveledBox(0.024, upWinH * 0.88, 0.032, 0.006, 2);
    mullion.translate(0, lowerH + 0.055 + upWinH * 0.44, upZ + upD * 0.47);
    trimGeos.push(mullion);

    // Glowing Circular Rose Oculus nested cleanly proud in the upper pointed gable apex!
    if (p.hasOculus !== false) {
      const ocR = Math.max(0.045, Math.min(0.09, gableW * 0.12));
      const ocY = lowerH + gableH * 0.74;
      const ocZ = upZ + upD * 0.36 + 0.145;

      const ocRing = new THREE.TorusGeometry(ocR + 0.016, 0.018, 8, 16);
      ocRing.translate(0, ocY, ocZ);
      applyWorldBoxUVs(ocRing);
      trimGeos.push(ocRing);

      const ocGem = new THREE.CylinderGeometry(ocR, ocR, 0.032, 12);
      ocGem.rotateX(Math.PI / 2);
      ocGem.translate(0, ocY, ocZ - 0.002);
      applyWorldBoxUVs(ocGem);
      crystalGeos.push(ocGem);
    }

    // Flanking narrow pointed side lancets on left & right of upper gable
    const sideW = Math.max(0.06, upW * 0.12);
    const sideH = upperH * 0.38;
    for (const sx of [-1, 1]) {
      const lx = sx * (upW * 0.4);
      const lFrame = createOpeningFrameGeometry(sideW, sideH, 'pointed', 0.02, 0.055, false);
      lFrame.translate(lx, lowerH + 0.07, upZ + upD * 0.38);
      trimGeos.push(lFrame);

      const lShape = createArchedOpeningShape(0, 0, sideW * 0.92, sideH * 0.92, 'pointed', 10);
      const lGlow = new THREE.ExtrudeGeometry(lShape, { depth: 0.03, bevelEnabled: false });
      lGlow.translate(lx, lowerH + 0.075, upZ + upD * 0.375);
      applyWorldBoxUVs(lGlow);
      crystalGeos.push(lGlow);
    }
  }

  // Subtle dark shadow lining inside recessed door depth
  const darkLiner = createBeveledBox(doorW * 0.98, doorH * 0.94, 0.02, 0.005, 1);
  darkLiner.translate(0, doorH * 0.47, d * 0.5 - frontThickness * 0.88);
  darkGeos.push(darkLiner);

  group.add(createStyledMesh(mergeGeometriesSafe(wallGeos), wallMat, 'portal_wall'));
  group.add(createStyledMesh(mergeGeometriesSafe(trimGeos), trimMat, 'portal_trim'));
  group.add(createStyledMesh(mergeGeometriesSafe(crystalGeos), crystalMat, 'portal_crystal'));
  if (darkGeos.length > 0) {
    group.add(createStyledMesh(mergeGeometriesSafe(darkGeos), recessDarkMat, 'portal_recess'));
  }
}

/**
 * Versatile reusable Gothic / fantasy / ornate architectural ornament generator (`ornate_crown`):
 * - `'faceted_crystal'`: Cut diamond crown / teardrop flame / obelisk cluster + golden claw prongs
 * - `'filigree_band'`: 3D sculpted arabesque scalloped gold/trim ring hugging any dome or tower
 * - `'flared_rotunda'`: Tiered outward-flaring rotunda drum with blind arches & 3D golden dentil spikes
 * - `'gothic_chalice'`: Waisted concave Gothic spire shaft with curved stone ribs & glowing lancets
 * - `'gothic_portal'`: Deeply recessed stepped double-tier Gothic entrance portal with transom & oculus
 */
export function buildOrnateCrown(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as OrnateCrownParams;
  const group = new THREE.Group();
  group.name = element.name || `ornate_${p.style ?? 'crystal'}`;

  switch (p.style) {
    case 'filigree_band':
      buildFiligreeBand(p, element, ctx, group);
      break;
    case 'flared_rotunda':
      buildFlaredRotunda(p, element, ctx, group);
      break;
    case 'gothic_chalice':
      buildGothicChalice(p, element, ctx, group);
      break;
    case 'gothic_portal':
      buildGothicPortal(p, element, ctx, group);
      break;
    case 'faceted_crystal':
    default:
      buildFacetedCrystal(p, element, ctx, group);
      break;
  }

  return group;
}
