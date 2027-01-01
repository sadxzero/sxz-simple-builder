import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  MATERIAL_SLOT_NAMES,
  type CustomExtrudeParams,
  type CustomLatheParams,
  type GlbMeshParams,
  type MaterialSlotName,
  type PropParams,
} from '../../types/blueprint';
import {
  applyRadialOutwardNormals,
  applyRoofContinuousUVs,
  applyUniformVertexColor,
  applyVerticalVertexGradient,
  applyWorldBoxUVs,
  createBeveledBox,
  createStyledMesh,
  mergeGeometriesSafe,
  sanitizeGeometry,
} from './bevelUtils';
import { createTurnedGoldFinialGeometry } from './pitchedRoof';
import { resolveGlbLodUrl } from '../DetailResolver';
import {
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

/**
 * Generates stylized beveled architectural & environment props (`prop`) across all 10 variants:
 * chimney, finial_cross, finial_spire, lamp, planter, banner, fence, crate, barrel, bench.
 */
export function buildProp(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as PropParams;
  const group = new THREE.Group();
  group.name = element.name || `prop_${p.variant}`;

  const s = Math.max(0.15, p.scale ?? 1);
  const inner = new THREE.Group();
  inner.scale.setScalar(s);
  group.add(inner);

  const colorOpt = p.color ?? element.colorOverride;
  const stoneMat = resolveElementMaterial(element, ctx, 'stone', {
    isPrimary: p.variant === 'chimney' || p.variant === 'planter',
    colorOverride: p.variant === 'chimney' || p.variant === 'planter' ? colorOpt : undefined,
    vertexColors: p.variant === 'chimney',
  });
  const goldMat = resolveElementMaterial(element, ctx, 'gold', {
    isPrimary: p.variant === 'finial_cross' || p.variant === 'finial_spire',
    colorOverride: p.variant === 'finial_cross' || p.variant === 'finial_spire' ? colorOpt : undefined,
  });
  const woodMat = resolveElementMaterial(element, ctx, 'wood', {
    isPrimary:
      p.variant === 'lamp' ||
      p.variant === 'fence' ||
      p.variant === 'crate' ||
      p.variant === 'barrel' ||
      p.variant === 'bench',
    colorOverride:
      p.variant === 'lamp' ||
      p.variant === 'fence' ||
      p.variant === 'crate' ||
      p.variant === 'barrel' ||
      p.variant === 'bench'
        ? colorOpt
        : undefined,
    vertexColors: p.variant === 'crate' || p.variant === 'barrel',
  });
  const trimMat = ctx.materials.getMaterial('trim', {
    customMaterial: ctx.materialOverrides?.trim,
  });
  const accentMat = resolveElementMaterial(element, ctx, 'accent', {
    isPrimary: p.variant === 'banner',
    colorOverride: p.variant === 'banner' ? colorOpt : undefined,
  });
  const glassMat = ctx.materials.getMaterial('glass', {
    customMaterial: ctx.materialOverrides?.glass,
  });
  const grassMat = ctx.materials.getMaterial('grass', {
    customMaterial: ctx.materialOverrides?.grass,
    vertexColors: true,
  });

  switch (p.variant) {
    case 'chimney': {
      const w = p.width ?? 0.34;
      const h = p.height ?? 0.72;
      const d = p.depth ?? 0.34;
      const geos: THREE.BufferGeometry[] = [];

      const base = createBeveledBox(w * 1.15, h * 0.24, d * 1.15, 0.025, 3);
      base.translate(0, (h * 0.24) / 2, 0);
      applyUniformVertexColor(base, 0.91, 0.9, 0.89);
      geos.push(base);

      const shaft = createBeveledBox(w * 0.88, h * 0.64, d * 0.88, 0.026, 3);
      shaft.translate(0, h * 0.22 + (h * 0.64) / 2, 0);
      applyUniformVertexColor(shaft, 0.96, 0.95, 0.94);
      geos.push(shaft);

      const crown = createBeveledBox(w * 1.18, h * 0.14, d * 1.18, 0.022, 3);
      crown.translate(0, h - (h * 0.14) / 2, 0);
      applyUniformVertexColor(crown, 0.99, 0.98, 0.96);
      geos.push(crown);

      // Chimney pot on top
      const pot = new THREE.LatheGeometry(
        [
          new THREE.Vector2(w * 0.22, h),
          new THREE.Vector2(w * 0.18, h + 0.12),
          new THREE.Vector2(w * 0.23, h + 0.16),
          new THREE.Vector2(w * 0.14, h + 0.16),
        ],
        14,
      );
      pot.computeVertexNormals();
      applyWorldBoxUVs(pot);
      applyUniformVertexColor(pot, 0.86, 0.84, 0.82);
      geos.push(pot);

      inner.add(createStyledMesh(mergeGeometriesSafe(geos), stoneMat, 'prop_chimney'));
      break;
    }

    case 'finial_cross': {
      const h = p.height ?? 0.44;
      const geos: THREE.BufferGeometry[] = [];

      const base = createTurnedGoldFinialGeometry(h * 0.95);
      geos.push(base);

      const barW = h * 0.56;
      const barThick = h * 0.14;
      const crossBar = createBeveledBox(barW, barThick, barThick, barThick * 0.38, 3);
      crossBar.translate(0, h * 0.56, 0);
      geos.push(crossBar);

      const vertBar = createBeveledBox(barThick, h * 0.55, barThick, barThick * 0.38, 3);
      vertBar.translate(0, h * 0.54, 0);
      geos.push(vertBar);

      // Decorative trefoil end beads on all 3 upper arms
      for (const [bx, by] of [
        [-barW / 2, h * 0.56],
        [barW / 2, h * 0.56],
        [0, h * 0.84],
      ]) {
        const bead = new THREE.SphereGeometry(barThick * 0.62, 12, 10);
        bead.translate(bx, by, 0);
        applyWorldBoxUVs(bead);
        geos.push(bead);
      }

      inner.add(createStyledMesh(mergeGeometriesSafe(geos), goldMat, 'prop_finial_cross'));
      break;
    }

    case 'finial_spire': {
      const h = p.height ?? 0.55;
      const finGeo = createTurnedGoldFinialGeometry(h / 0.44);
      inner.add(createStyledMesh(finGeo, goldMat, 'prop_finial_spire'));

      // Cute fairytale miniature pennant flag waving near the spire tip
      const flagShape = new THREE.Shape();
      flagShape.moveTo(0, 0);
      flagShape.lineTo(h * 0.34, h * 0.04);
      flagShape.lineTo(h * 0.26, h * 0.09);
      flagShape.lineTo(h * 0.34, h * 0.14);
      flagShape.lineTo(0, h * 0.16);
      flagShape.closePath();

      const flagGeo = new THREE.ExtrudeGeometry(flagShape, {
        depth: 0.018,
        bevelEnabled: true,
        bevelThickness: 0.005,
        bevelSize: 0.005,
        bevelSegments: 2,
      });
      flagGeo.translate(0, h * 0.72, -0.009);
      applyWorldBoxUVs(flagGeo);
      inner.add(createStyledMesh(flagGeo, accentMat, 'prop_finial_flag'));
      break;
    }

    case 'lamp': {
      const h = p.height ?? 0.78;
      const postGeos: THREE.BufferGeometry[] = [];
      const basePts: THREE.Vector2[] = [
        new THREE.Vector2(0.001, 0),
        new THREE.Vector2(0.1, 0),
        new THREE.Vector2(0.09, 0.08),
        new THREE.Vector2(0.045, 0.14),
        new THREE.Vector2(0.032, h * 0.72),
        new THREE.Vector2(0.055, h * 0.76),
        new THREE.Vector2(0.001, h * 0.78),
      ];
      const post = new THREE.LatheGeometry(basePts, 14);
      post.computeVertexNormals();
      applyWorldBoxUVs(post);
      postGeos.push(post);

      // Lantern cap & corner bars
      const lanY = h * 0.78;
      const lanH = h * 0.2;
      const cap = new THREE.LatheGeometry(
        [
          new THREE.Vector2(0.11, lanY + lanH),
          new THREE.Vector2(0.06, lanY + lanH + 0.07),
          new THREE.Vector2(0.001, lanY + lanH + 0.12),
        ],
        12,
      );
      cap.computeVertexNormals();
      applyWorldBoxUVs(cap);
      postGeos.push(cap);

      inner.add(createStyledMesh(mergeGeometriesSafe(postGeos), woodMat, 'prop_lamp_post'));

      // Glowing beveled lantern housing
      const glassGeo = createBeveledBox(0.13, lanH, 0.13, 0.025, 3);
      glassGeo.translate(0, lanY + lanH / 2, 0);
      inner.add(createStyledMesh(glassGeo, glassMat, 'prop_lamp_glass'));
      break;
    }

    case 'planter': {
      const r = (p.width ?? 0.36) * 0.5;
      const h = p.height ?? 0.34;
      const potPts: THREE.Vector2[] = [
        new THREE.Vector2(0.001, 0),
        new THREE.Vector2(r * 0.74, 0),
        new THREE.Vector2(r * 0.92, h * 0.72),
        new THREE.Vector2(r * 1.08, h * 0.84),
        new THREE.Vector2(r * 1.08, h),
        new THREE.Vector2(r * 0.84, h),
        new THREE.Vector2(0.001, h * 0.85),
      ];
      const potGeo = new THREE.LatheGeometry(potPts, 18);
      potGeo.computeVertexNormals();
      applyWorldBoxUVs(potGeo);
      inner.add(createStyledMesh(potGeo, stoneMat, 'prop_planter_pot'));

      // Mini plush cloud shrub inside planter
      const lobes: THREE.BufferGeometry[] = [];
      const core = new THREE.SphereGeometry(r * 0.86, 14, 10);
      core.translate(0, h + r * 0.55, 0);
      lobes.push(core);
      for (let i = 0; i < 4; i++) {
        const ang = (i / 4) * Math.PI * 2 + 0.4;
        const side = new THREE.SphereGeometry(r * 0.56, 12, 9);
        side.translate(Math.cos(ang) * r * 0.45, h + r * 0.38, Math.sin(ang) * r * 0.45);
        lobes.push(side);
      }
      const bushGeo = mergeGeometriesSafe(lobes);
      applyRadialOutwardNormals(bushGeo, new THREE.Vector3(0, h + r * 0.35, 0), 0.85, 0.2);
      applyVerticalVertexGradient(
        bushGeo,
        new THREE.Color(0.62, 0.58, 0.68),
        new THREE.Color(0.92, 0.95, 0.9),
        new THREE.Color(1.0, 1.0, 0.9),
        h,
        h + r * 1.4,
      );
      inner.add(createStyledMesh(bushGeo, grassMat, 'prop_planter_foliage'));
      break;
    }

    case 'banner': {
      const w = p.width ?? 0.34;
      const h = p.height ?? 0.78;

      const pole = createBeveledBox(w + 0.14, 0.045, 0.045, 0.018, 2);
      pole.translate(0, h - 0.03, 0);
      const ballL = new THREE.SphereGeometry(0.038, 10, 8);
      ballL.translate(-(w + 0.14) / 2, h - 0.03, 0);
      const ballR = new THREE.SphereGeometry(0.038, 10, 8);
      ballR.translate((w + 0.14) / 2, h - 0.03, 0);
      inner.add(createStyledMesh(mergeGeometriesSafe([pole, ballL, ballR]), goldMat, 'prop_banner_bar'));

      // Heraldic swallowtail pennant
      const shape = new THREE.Shape();
      shape.moveTo(-w / 2, h - 0.04);
      shape.lineTo(w / 2, h - 0.04);
      shape.lineTo(w / 2, h * 0.22);
      shape.lineTo(0, 0);
      shape.lineTo(-w / 2, h * 0.22);
      shape.closePath();

      const cloth = new THREE.ExtrudeGeometry(shape, {
        depth: 0.026,
        bevelEnabled: true,
        bevelThickness: 0.008,
        bevelSize: 0.008,
        bevelSegments: 2,
      });
      cloth.translate(0, 0, -0.013);
      applyWorldBoxUVs(cloth);
      inner.add(createStyledMesh(cloth, accentMat, 'prop_banner_cloth'));
      break;
    }

    case 'fence': {
      const w = p.width ?? 1.0;
      const h = p.height ?? 0.44;
      const geos: THREE.BufferGeometry[] = [];

      // End posts with cozy finial balls
      for (const sx of [-1, 1]) {
        const post = createBeveledBox(0.08, h, 0.08, 0.02, 2);
        post.translate(sx * (w / 2 - 0.04), h / 2, 0);
        geos.push(post);

        const cap = new THREE.SphereGeometry(0.052, 10, 8);
        cap.translate(sx * (w / 2 - 0.04), h + 0.032, 0);
        applyWorldBoxUVs(cap);
        geos.push(cap);
      }

      // Top and bottom horizontal rails
      for (const ry of [h * 0.28, h * 0.74]) {
        const rail = createBeveledBox(w - 0.04, 0.048, 0.048, 0.014, 2);
        rail.translate(0, ry, 0);
        geos.push(rail);
      }

      // Vertical beveled pickets
      const pickets = Math.max(3, Math.round(w / 0.16));
      for (let i = 1; i < pickets; i++) {
        const px = -w / 2 + (i / pickets) * w;
        const pk = createBeveledBox(0.052, h * 0.88, 0.038, 0.014, 2);
        pk.translate(px, h * 0.44, 0);
        geos.push(pk);
      }

      inner.add(createStyledMesh(mergeGeometriesSafe(geos), woodMat, 'prop_fence'));
      break;
    }

    case 'crate': {
      const w = p.width ?? 0.36;
      const h = p.height ?? 0.36;
      const d = p.depth ?? 0.36;
      const geos: THREE.BufferGeometry[] = [];

      const core = createBeveledBox(w * 0.9, h * 0.9, d * 0.9, 0.02, 2);
      core.translate(0, h / 2, 0);
      applyUniformVertexColor(core, 0.86, 0.84, 0.82);
      geos.push(core);

      const frameT = 0.045;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const corner = createBeveledBox(frameT, h, frameT, 0.012, 2);
          corner.translate(sx * (w / 2 - frameT / 2), h / 2, sz * (d / 2 - frameT / 2));
          applyUniformVertexColor(corner, 0.98, 0.96, 0.94);
          geos.push(corner);
        }
      }
      for (const sy of [frameT / 2, h - frameT / 2]) {
        const railX = createBeveledBox(w, frameT, d, 0.014, 2);
        railX.translate(0, sy, 0);
        applyUniformVertexColor(railX, 0.96, 0.95, 0.93);
        geos.push(railX);
      }

      inner.add(createStyledMesh(mergeGeometriesSafe(geos), woodMat, 'prop_crate'));
      break;
    }

    case 'barrel': {
      const r = (p.width ?? 0.32) * 0.5;
      const h = p.height ?? 0.44;
      const pts: THREE.Vector2[] = [
        new THREE.Vector2(0.001, 0),
        new THREE.Vector2(r * 0.84, 0),
        new THREE.Vector2(r * 0.96, h * 0.22),
        new THREE.Vector2(r * 1.03, h * 0.5),
        new THREE.Vector2(r * 0.96, h * 0.78),
        new THREE.Vector2(r * 0.84, h),
        new THREE.Vector2(0.001, h * 0.96),
      ];
      const barrelGeo = new THREE.LatheGeometry(pts, 18);
      barrelGeo.computeVertexNormals();
      applyWorldBoxUVs(barrelGeo);
      applyVerticalVertexGradient(
        barrelGeo,
        new THREE.Color(0.84, 0.8, 0.78),
        new THREE.Color(0.96, 0.95, 0.93),
        new THREE.Color(0.92, 0.9, 0.88),
        0,
        h,
      );
      inner.add(createStyledMesh(barrelGeo, woodMat, 'prop_barrel_wood'));

      // Twin beveled iron bands around barrel
      const hoopGeos: THREE.BufferGeometry[] = [];
      for (const frac of [0.22, 0.78]) {
        const hoop = new THREE.TorusGeometry(r * 0.975, 0.018, 8, 18);
        hoop.rotateX(Math.PI / 2);
        hoop.translate(0, h * frac, 0);
        applyWorldBoxUVs(hoop);
        hoopGeos.push(hoop);
      }
      inner.add(createStyledMesh(mergeGeometriesSafe(hoopGeos), trimMat, 'prop_barrel_hoops'));
      break;
    }

    case 'bench': {
      const w = p.width ?? 0.85;
      const h = p.height ?? 0.44;
      const d = p.depth ?? 0.36;
      const geos: THREE.BufferGeometry[] = [];

      const seatY = h * 0.52;
      // Legs
      for (const sx of [-1, 1]) {
        const leg = createBeveledBox(0.075, seatY, d * 0.88, 0.018, 2);
        leg.translate(sx * (w / 2 - 0.1), seatY / 2, 0);
        geos.push(leg);
      }
      // Planked seat
      const seat = createBeveledBox(w, 0.06, d, 0.02, 3);
      seat.translate(0, seatY, 0);
      geos.push(seat);

      // Angled backrest
      const back = createBeveledBox(w, h * 0.42, 0.055, 0.018, 3);
      back.rotateX(-0.18);
      back.translate(0, seatY + h * 0.28, -d / 2 + 0.03);
      geos.push(back);

      inner.add(createStyledMesh(mergeGeometriesSafe(geos), woodMat, 'prop_bench'));
      break;
    }
  }

  return group;
}

/**
 * Generates an arbitrary beveled 2D extrusion (`custom_extrude`) from blueprint points.
 */
export function buildCustomExtrude(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as CustomExtrudeParams;
  const group = new THREE.Group();
  group.name = element.name || 'custom_extrude';

  const pts = p.points;
  if (!pts || pts.length < 3) {
    return group;
  }

  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], pts[i][1]);
  }
  shape.closePath();

  const bSize = Math.max(0, p.bevelSize ?? 0.03);
  const bThick = Math.max(0, p.bevelThickness ?? 0.03);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, p.depth ?? 0.5),
    bevelEnabled: bSize > 0.001 && bThick > 0.001,
    bevelSize: bSize,
    bevelThickness: bThick,
    bevelSegments: Math.max(1, Math.min(6, p.bevelSegments ?? 2)),
  });

  if (p.centerZ) {
    geo.translate(0, 0, -(p.depth ?? 0.5) / 2);
  }
  geo.computeVertexNormals();
  applyWorldBoxUVs(geo);
  sanitizeGeometry(geo);

  const mat = resolveElementMaterial(element, ctx, 'wall', { isPrimary: true });
  group.add(createStyledMesh(geo, mat, 'custom_extrude_mesh'));
  return group;
}

/**
 * Generates a smooth turned geometry (`custom_lathe`) from blueprint 2D profile points.
 */
export function buildCustomLathe(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as CustomLatheParams;
  const group = new THREE.Group();
  group.name = element.name || 'custom_lathe';

  const profile = p.profile;
  if (!profile || profile.length < 2) {
    return group;
  }

  const pts = profile.map(([rx, ry]) => new THREE.Vector2(Math.max(0.001, rx), ry));
  const segs = Math.max(3, Math.min(64, p.segments ?? 24));
  let geo: THREE.BufferGeometry = new THREE.LatheGeometry(pts, segs);
  if (p.flatShaded) {
    const nonIndexed = geo.toNonIndexed();
    geo.dispose();
    geo = nonIndexed;
  }
  geo.computeVertexNormals();
  if (p.uvMode !== 'lathe') {
    applyWorldBoxUVs(geo);
  }
  sanitizeGeometry(geo);

  const mat = resolveElementMaterial(element, ctx, 'stone', { isPrimary: true });
  group.add(createStyledMesh(geo, mat, 'custom_lathe_mesh'));
  return group;
}

const VALID_GLB_SLOT_SET = new Set<string>(MATERIAL_SLOT_NAMES);

const AUTO_GLB_SLOT_RULES: ReadonlyArray<{
  slot: MaterialSlotName;
  keywords: readonly string[];
}> = [
  { slot: 'glass', keywords: ['glass', 'window', 'glow', 'pane', 'lantern', 'lamp', 'emissive'] },
  { slot: 'crystal', keywords: ['crystal', 'gem', 'mana', 'arcane', 'rune', 'prism'] },
  { slot: 'roof', keywords: ['roof', 'shingle', 'thatch', 'slate', 'ridge', 'tile'] },
  {
    slot: 'accent',
    keywords: ['brick', 'chimney', 'terracotta', 'cloth', 'banner', 'flag', 'awning', 'fabric', 'accent'],
  },
  {
    slot: 'gold',
    keywords: ['gold', 'brass', 'bronze', 'iron', 'steel', 'metal', 'copper', 'chain', 'handle', 'hinge'],
  },
  {
    slot: 'wood',
    keywords: ['wood', 'timber', 'oak', 'pine', 'plank', 'beam', 'pillar', 'post', 'door', 'shutter', 'barge', 'corbel', 'rafter', 'bark', 'porch_frame', 'porch_gable'],
  },
  {
    slot: 'stone',
    keywords: ['stone', 'cobble', 'plinth', 'rock', 'cliff', 'granite', 'marble', 'masonry', 'foundation', 'curb', 'step', 'cap'],
  },
  { slot: 'trim', keywords: ['trim', 'molding', 'cornice', 'soot', 'flue', 'mortar', 'finial'] },
  { slot: 'foliage', keywords: ['foliage', 'leaf', 'leaves', 'bush', 'hedge', 'vine', 'ivy', 'canopy', 'tree'] },
  { slot: 'grass', keywords: ['grass', 'lawn', 'turf', 'moss', 'meadow'] },
  { slot: 'wall', keywords: ['wall', 'plaster', 'stucco', 'facade', 'gable', 'concrete', 'adobe', 'clay'] },
];

function matchExplicitSlotMap(
  nameLower: string,
  slotMap: Record<string, MaterialSlotName> | undefined,
): MaterialSlotName | null {
  if (!nameLower || !slotMap) return null;
  for (const [rawPattern, slot] of Object.entries(slotMap)) {
    if (!VALID_GLB_SLOT_SET.has(slot)) continue;
    const pat = rawPattern.trim().toLowerCase();
    if (!pat) continue;
    if (pat.endsWith('*')) {
      const prefix = pat.slice(0, -1);
      if (prefix && nameLower.startsWith(prefix)) return slot;
    } else if (pat.startsWith('*')) {
      const suffix = pat.slice(1);
      if (suffix && nameLower.endsWith(suffix)) return slot;
    } else if (nameLower === pat || nameLower.startsWith(`${pat}_`) || nameLower.startsWith(`${pat}-`)) {
      return slot;
    }
  }
  return null;
}

/**
 * Resolves which of the 11 `sxz` 3-layer MaterialSlots a GLB sub-mesh should bind to.
 * Returns `null` when the original GLB PBR material should be preserved untouched.
 */
export function resolveGlbMaterialSlot(
  materialName: string | undefined,
  meshName: string | undefined,
  params: Partial<GlbMeshParams> = {},
): MaterialSlotName | null {
  const mode = params.materialMappingMode ?? 'auto';
  if (mode === 'preserve') return null;

  const matLower = (materialName ?? '').trim().toLowerCase();
  const meshLower = (meshName ?? '').trim().toLowerCase();

  // 1. Explicit materialSlotMap always takes highest priority (material name first, then mesh name)
  const fromExplicitMat = matchExplicitSlotMap(matLower, params.materialSlotMap);
  if (fromExplicitMat) return fromExplicitMat;
  const fromExplicitMesh = matchExplicitSlotMap(meshLower, params.materialSlotMap);
  if (fromExplicitMesh) return fromExplicitMesh;

  if (mode === 'explicit') return null;

  // 2. Direct exact/prefixed slot name match (e.g. `mat("roof", ...)` or `mat("wood_dark", ...)`)
  for (const candidate of [matLower, meshLower]) {
    if (!candidate) continue;
    if (VALID_GLB_SLOT_SET.has(candidate)) {
      return candidate as MaterialSlotName;
    }
    for (const slot of MATERIAL_SLOT_NAMES) {
      if (candidate.startsWith(`${slot}_`) || candidate.startsWith(`${slot}-`)) {
        return slot;
      }
    }
  }

  // 3. Semantic keyword matching on material name first, then mesh name
  for (const candidate of [matLower, meshLower]) {
    if (!candidate) continue;
    for (const rule of AUTO_GLB_SLOT_RULES) {
      for (const kw of rule.keywords) {
        if (candidate.includes(kw)) {
          return rule.slot;
        }
      }
    }
  }

  return null;
}

/**
 * Binds GLB sub-meshes onto `sxz`'s 3-layer StylizedMaterialLibrary slots, synthesizes
 * missing UVs (seam-free curved-roof projection on `roof`, world-box UVs elsewhere),
 * and records bindings so live Material Tab / MCP edits update the GLB in place.
 */
export function applyGlbMaterialSlotMapping(
  model: THREE.Object3D,
  element: BuildableElement,
  ctx: GeometryBuildContext,
  params: Partial<GlbMeshParams> = {},
): {
  mappedSlots: MaterialSlotName[];
  mappedMeshCount: number;
  bindings: Array<{ mesh: THREE.Mesh; slot: MaterialSlotName; options: { vertexColors: boolean; doubleSided: boolean } }>;
} {
  const autoBoxUV = params.autoBoxUV !== false;
  const uvScale = params.uvScale ?? 1.0;
  const mappedSlotSet = new Set<MaterialSlotName>();
  const bindings: Array<{
    mesh: THREE.Mesh;
    slot: MaterialSlotName;
    options: { vertexColors: boolean; doubleSided: boolean };
  }> = [];
  let mappedMeshCount = 0;

  model.updateMatrixWorld(true);
  const processedGeos = new WeakSet<THREE.BufferGeometry>();
  const replacedOrigMats = new Set<THREE.Material>();
  const worldScale = new THREE.Vector3();

  model.traverse((child) => {
    child.userData.elementId = element.id;
    if (!(child instanceof THREE.Mesh)) return;

    child.castShadow = true;
    child.receiveShadow = true;

    const origMats = Array.isArray(child.material) ? child.material : [child.material];
    const primaryOrigMat = origMats[0];
    const slot = resolveGlbMaterialSlot(primaryOrigMat?.name, child.name, params);

    if (!slot) {
      // Unmapped material: preserve original GLB PBR and mark for safe disposal unless shared
      for (const m of origMats) {
        if (m && m.userData?.sharedCachedMaterial !== true) {
          m.userData.disposeWithObject = true;
        }
      }
      return;
    }

    // Synthesize world-scale UVs if the GLB mesh lacks TEXCOORD_0 (typical for Sculta/CAD GLBs)
    let geo = child.geometry as THREE.BufferGeometry | undefined;
    if (geo && autoBoxUV && !geo.getAttribute('uv') && !processedGeos.has(geo)) {
      if (geo.userData?.sharedCachedGeometry === true) {
        const clonedGeo = geo.clone();
        clonedGeo.userData = { ...geo.userData, sharedCachedGeometry: false };
        child.geometry = clonedGeo;
        geo = clonedGeo;
      }
      child.getWorldScale(worldScale);
      const avgScale = (Math.abs(worldScale.x) + Math.abs(worldScale.y) + Math.abs(worldScale.z)) / 3 || 1;
      const effScale = avgScale * uvScale;
      if (slot === 'roof') {
        applyRoofContinuousUVs(geo, effScale);
      } else {
        applyWorldBoxUVs(geo, effScale);
      }
      processedGeos.add(geo);
    }

    const hasVertexColors = Boolean(geo?.getAttribute('color'));
    const doubleSided = primaryOrigMat?.side === THREE.DoubleSide;
    const matOptions = {
      vertexColors: hasVertexColors,
      doubleSided,
    };

    const styledMat = ctx.materials.getMaterial(slot, {
      ...matOptions,
      customMaterial: ctx.materialOverrides?.[slot],
    });

    child.material = styledMat;
    child.userData.materialSlot = slot;
    mappedSlotSet.add(slot);
    mappedMeshCount++;
    bindings.push({ mesh: child, slot, options: matOptions });

    for (const m of origMats) {
      if (m && m !== styledMat) {
        replacedOrigMats.add(m);
      }
    }
  });

  // Dispose replaced original GLB materials (skipping shared cached template materials)
  for (const m of replacedOrigMats) {
    if (m.userData?.sharedCachedMaterial !== true) {
      m.dispose();
    }
  }

  return {
    mappedSlots: Array.from(mappedSlotSet),
    mappedMeshCount,
    bindings,
  };
}

let sharedGltfLoader: GLTFLoader | null = null;
const parsedGltfCache = new Map<string, Promise<GLTF>>();
const MAX_PARSED_GLTF_CACHE = 128;

const GLTF_TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'emissiveMap',
  'alphaMap',
  'bumpMap',
  'lightMap',
  'envMap',
] as const;

function disposeCachedGltfScene(root: THREE.Object3D): void {
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  const disposedTexs = new Set<THREE.Texture>();

  root.traverse((child) => {
    if (
      child instanceof THREE.Mesh ||
      child instanceof THREE.Line ||
      child instanceof THREE.Points
    ) {
      if (child instanceof THREE.InstancedMesh) {
        child.dispose();
      }
      if (child.geometry && !disposedGeos.has(child.geometry)) {
        disposedGeos.add(child.geometry);
        if (child.geometry.userData) {
          delete child.geometry.userData.sharedCachedGeometry;
        }
        child.geometry.dispose();
      }
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (!m || disposedMats.has(m)) continue;
        disposedMats.add(m);
        if (m.userData) {
          delete m.userData.sharedCachedMaterial;
        }
        const matRecord = m as unknown as Record<string, unknown>;
        for (const slot of GLTF_TEXTURE_SLOTS) {
          const tex = matRecord[slot];
          if (tex instanceof THREE.Texture && !disposedTexs.has(tex)) {
            disposedTexs.add(tex);
            tex.dispose();
          }
        }
        m.dispose();
      }
    }
  });
}

function disposeCachedGltfPromise(promise: Promise<GLTF>): void {
  promise
    .then((gltf) => {
      if (gltf?.scene) {
        disposeCachedGltfScene(gltf.scene);
      }
    })
    .catch(() => {
      // Failed loads have no GPU resources to dispose
    });
}

export function clearParsedGltfCache(urlPrefix?: string): void {
  if (!urlPrefix) {
    for (const promise of parsedGltfCache.values()) {
      disposeCachedGltfPromise(promise);
    }
    parsedGltfCache.clear();
    return;
  }
  for (const [key, promise] of Array.from(parsedGltfCache.entries())) {
    if (key.startsWith(urlPrefix)) {
      parsedGltfCache.delete(key);
      disposeCachedGltfPromise(promise);
    }
  }
}

function markTemplateSharedResources(root: THREE.Object3D): void {
  root.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      if (child.geometry) {
        child.geometry.userData.sharedCachedGeometry = true;
      }
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (m) {
          m.userData.sharedCachedMaterial = true;
        }
      }
    }
  });
}

function getOrLoadCachedGltf(url: string): Promise<GLTF> {
  const existing = parsedGltfCache.get(url);
  if (existing) {
    parsedGltfCache.delete(url);
    parsedGltfCache.set(url, existing);
    return existing;
  }
  if (!sharedGltfLoader) {
    sharedGltfLoader = new GLTFLoader();
  }
  const promise = sharedGltfLoader
    .loadAsync(url)
    .then((gltf) => {
      if (gltf.scene) {
        markTemplateSharedResources(gltf.scene);
      }
      return gltf;
    })
    .catch((err) => {
      if (parsedGltfCache.get(url) === promise) {
        parsedGltfCache.delete(url);
      }
      throw err;
    });

  if (parsedGltfCache.size >= MAX_PARSED_GLTF_CACHE) {
    const oldestKey = parsedGltfCache.keys().next().value;
    if (oldestKey !== undefined) {
      const oldestPromise = parsedGltfCache.get(oldestKey);
      parsedGltfCache.delete(oldestKey);
      if (oldestPromise) {
        disposeCachedGltfPromise(oldestPromise);
      }
    }
  }
  parsedGltfCache.set(url, promise);
  return promise;
}

/**
 * Loads an external .glb/.gltf model asynchronously (`glb_mesh`) with an immediate
 * beveled placeholder mesh, normalized target height & bottom-center pivot, automatic
 * 3-layer sxz MaterialSlot binding + UV synthesis, and `onAsyncAssetStart/Loaded/Failed`
 * lifecycle hooks so headless captures wait deterministically for full GLB load.
 */
export function buildGlbMesh(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as GlbMeshParams;
  const group = new THREE.Group();
  group.name = element.name || 'glb_mesh';

  // Immediate clean beveled placeholder so selection & bounding box work before network load finishes
  const placeholderH = p.targetHeight ?? 0.7;
  const placeholderGeo = createBeveledBox(
    placeholderH * 0.7,
    placeholderH,
    placeholderH * 0.7,
    0.035,
    3,
  );
  placeholderGeo.translate(0, placeholderH / 2, 0);
  const placeholderMat = resolveElementMaterial(element, ctx, 'accent', {
    isPrimary: true,
    transparent: true,
    opacity: 0.75,
  });
  const placeholder = createStyledMesh(placeholderGeo, placeholderMat, 'glb_placeholder');
  group.add(placeholder);

  // Select active LOD URL for current detailLevel (zero overhead when `lods` is absent)
  const resolvedLod = resolveGlbLodUrl(p, ctx.detailLevel);
  const activeUrl = resolvedLod.url;

  // Only invoke GLTFLoader when running in a browser-like environment with valid URL
  const canLoadInRuntime =
    typeof window !== 'undefined' && typeof fetch === 'function' && Boolean(activeUrl);

  if (canLoadInRuntime) {
    ctx.onAsyncAssetStart?.();
    getOrLoadCachedGltf(activeUrl).then(
      (gltf) => {
        if (group.userData.aborted === true) {
          ctx.onAsyncAssetFailed?.(new Error(`GLB "${activeUrl}" load aborted after switch`));
          return;
        }
        if (!gltf.scene) {
          ctx.onAsyncAssetFailed?.(new Error(`GLB "${activeUrl}" had no scene`));
          return;
        }

        const model = gltf.scene.clone(true);
        // Isolate cached template geometries before UV synthesis, deform, or HandPaintAO mutates attributes
        const clonedGeoMap = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
        model.traverse((child) => {
          if (child instanceof THREE.Mesh && child.geometry) {
            const g = child.geometry as THREE.BufferGeometry;
            if (g.userData?.sharedCachedGeometry === true) {
              let isolated = clonedGeoMap.get(g);
              if (!isolated) {
                isolated = g.clone();
                isolated.userData = { ...g.userData, sharedCachedGeometry: false };
                clonedGeoMap.set(g, isolated);
              }
              child.geometry = isolated;
            }
          }
        });

        // Normalize target height & center-bottom pivot
        model.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(model);
        const size = new THREE.Vector3();
        box.getSize(size);

        if (p.targetHeight && size.y > 1e-4) {
          const factor = p.targetHeight / size.y;
          model.scale.multiplyScalar(factor);
          model.updateMatrixWorld(true);
          box.setFromObject(model);
        }

        if (p.centerBottom !== false) {
          const center = new THREE.Vector3();
          box.getCenter(center);
          model.position.x -= center.x;
          model.position.z -= center.z;
          model.position.y -= box.min.y;
        }

        // Map GLB sub-meshes to sxz 3-layer MaterialSlots & synthesize missing UVs
        const mapped = applyGlbMaterialSlotMapping(model, element, ctx, p);

        // Register mapped bindings so in-place material slot edits update GLB sub-meshes
        if (mapped.bindings.length > 0) {
          group.userData.primaryMaterialBindings = mapped.bindings;
        }

        // Swap out placeholder cleanly
        group.remove(placeholder);
        placeholder.geometry.dispose();
        group.add(model);

        ctx.onAsyncAssetLoaded?.();
      },
      (err) => {
        console.warn(`[glb_mesh] Failed to load "${activeUrl}":`, err);
        ctx.onAsyncAssetFailed?.(err);
      },
    );
  }

  return group;
}
