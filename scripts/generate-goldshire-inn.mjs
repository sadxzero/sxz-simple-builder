#!/usr/bin/env node
/**
 * Deterministic v0.69 Compiler for "Goldshire Inn" (Таверна Златоземья)
 * Showcases the full experimental branch feature set:
 *  - Kernelbay chamfer_block (tapered WoW corner pillars + diamond inlays + frames)
 *  - Kernelbay profile_sweep (curved gable bargeboards & arched window surrounds)
 *  - Kernelbay arch_detail (eave corbels, wall lanterns, shutters)
 *  - organic_timber (hand-hewn wrap beams, diagonal braces, porch posts & fence)
 *  - polygon_mesh (exact gable infill walls & carved door surround)
 *  - pitched_roof with per-element organic swayback sag & upturned eave flare
 *  - 3-Layer independent materials (colorLayer + Auto-PBR pbrLayer + stylizedLayer)
 *  - Artistic Terminator Lighting + Selective Bloom + calibrated light_glow
 *  - Single-draw-call GPU particle_vfx (chimney_smoke + Elwynn fireflies)
 *  - Elliptical/circular procedural foliage_scatter (zero rectangular cutout!)
 *  - Subtle GPU building silhouette deform + semantic groupId hierarchy
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import * as THREE from 'three';

const SLUG = 'goldshire-inn';
const TEX_BASE = `/api/buildings/${SLUG}/textures`;

const UP = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
function beamRotationFromEndpoints(a, b) {
  const va = new THREE.Vector3(a[0], a[1], a[2]);
  const vb = new THREE.Vector3(b[0], b[1], b[2]);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  const mid = va.clone().add(vb).multiplyScalar(0.5);
  // organic_timber (variant: 'beam') is authored along +X!
  const q = new THREE.Quaternion().setFromUnitVectors(X_AXIS, dir.normalize());
  const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  return {
    position: [round4(mid.x), round4(mid.y), round4(mid.z)],
    rotation: [round4(e.x), round4(e.y), round4(e.z)],
    length: round4(len),
  };
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

/** Builds a watertight triangular gable wall as a polygon_mesh in local space. */
function makeGablePolygon(halfSpan, height, thickness, axis = 'z') {
  const t = thickness * 0.5;
  if (axis === 'z') {
    // Faces +/-Z, spans X in [-halfSpan, +halfSpan], Y in [0, height]
    const vertices = [
      [-halfSpan, 0, t],
      [halfSpan, 0, t],
      [0, height, t],
      [-halfSpan, 0, -t],
      [halfSpan, 0, -t],
      [0, height, -t],
    ];
    const faces = [
      [0, 1, 2],       // +Z front
      [4, 3, 5],       // -Z back
      [3, 4, 1, 0],    // bottom
      [1, 4, 5, 2],    // +X slope
      [3, 0, 2, 5],    // -X slope
    ];
    return { vertices, faces, creaseAngle: 45, edgeBevel: 0.015 };
  }
  // Faces +/-X, spans Z in [-halfSpan, +halfSpan], Y in [0, height]
  const vertices = [
    [t, 0, halfSpan],
    [t, 0, -halfSpan],
    [t, height, 0],
    [-t, 0, halfSpan],
    [-t, 0, -halfSpan],
    [-t, height, 0],
  ];
  const faces = [
    [0, 1, 2],       // +X
    [4, 3, 5],       // -X
    [3, 4, 1, 0],    // bottom
    [1, 4, 5, 2],    // -Z slope
    [3, 0, 2, 5],    // +Z slope
  ];
  return { vertices, faces, creaseAngle: 45, edgeBevel: 0.015 };
}

/** Builds an arched window assembly (glowing glass + curved oak arch rib + timber mullions + sill). */
function buildArchedWindowElements(prefix, cx, cy, cz, yawRad, opts = {}) {
  const w = opts.width ?? 0.88;
  const h = opts.height ?? 0.82;
  const groupId = opts.groupId ?? 'windows';
  const els = [];

  const qYaw = new THREE.Quaternion().setFromAxisAngle(UP, yawRad);
  const toWorld = (lx, ly, lz) => {
    const v = new THREE.Vector3(lx, ly, lz).applyQuaternion(qYaw);
    return [round4(cx + v.x), round4(cy + v.y), round4(cz + v.z)];
  };

  // 1. Glowing warm candlelit window pane (recessed slightly inside arch)
  els.push({
    id: `${prefix}_glass_rect`,
    name: `${opts.label ?? 'Арочное окно'} (стекло)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'glass',
    minDetail: 10,
    position: toWorld(0, 0.06, 0.01),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(w * 0.78),
      height: round4(h * 0.56),
      depth: 0.07,
      bevelSize: 0.01,
    },
  });
  els.push({
    id: `${prefix}_glass_arch`,
    name: `${opts.label ?? 'Арочное окно'} (верх стекла)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'glass',
    minDetail: 10,
    position: toWorld(0, h * 0.56, 0.01),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(w * 0.72),
      height: round4(h * 0.28),
      depth: 0.07,
      taperTopX: 0.56,
      bevelSize: 0.015,
      bevelStyle: 'smooth',
    },
  });

  // 2. Curved chunky oak arch surround (profile_sweep arch_rib!)
  const archPts = [];
  const segs = 9;
  const halfW = w * 0.48;
  const springY = h * 0.48;
  const archR = w * 0.46;
  archPts.push([-halfW, 0.02, 0.06]);
  for (let i = 0; i <= segs; i++) {
    const a = Math.PI - (i / segs) * Math.PI;
    archPts.push([
      round4(Math.cos(a) * halfW),
      round4(springY + Math.sin(a) * archR * 0.88),
      0.06,
    ]);
  }
  archPts.push([halfW, 0.02, 0.06]);

  els.push({
    id: `${prefix}_arch_frame`,
    name: `${opts.label ?? 'Арочное окно'} (резная арка)`,
    type: 'profile_sweep',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 15,
    position: [round4(cx), round4(cy), round4(cz)],
    rotation: [0, round4(yawRad), 0],
    params: {
      points: archPts,
      profilePreset: 'arch_rib',
      profileWidth: 0.13,
      profileHeight: 0.16,
      scaleStart: 1.05,
      scaleMid: 1.12,
      scaleEnd: 1.05,
      tubularSegments: 22,
    },
  });

  // 3. Chunky timber sill + cross mullions
  els.push({
    id: `${prefix}_sill`,
    name: `${opts.label ?? 'Арочное окно'} (подоконник)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 15,
    position: toWorld(0, -0.02, 0.08),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(w * 1.14),
      height: 0.11,
      depth: 0.22,
      bevelSize: 0.025,
    },
  });
  els.push({
    id: `${prefix}_mullion_v`,
    name: `${opts.label ?? 'Арочное окно'} (переплёт V)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 30,
    position: toWorld(0, 0.08, 0.055),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: 0.06,
      height: round4(h * 0.72),
      depth: 0.06,
      bevelSize: 0.012,
    },
  });
  els.push({
    id: `${prefix}_mullion_h`,
    name: `${opts.label ?? 'Арочное окно'} (переплёт H)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 30,
    position: toWorld(0, h * 0.42, 0.055),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(w * 0.80),
      height: 0.06,
      depth: 0.06,
      bevelSize: 0.012,
    },
  });

  return els;
}

/** Builds a wide ground-floor Lattice Window with chunky lintel/sill, side shutters & diamond mullions. */
function buildLatticeWindowElements(prefix, cx, cy, cz, yawRad, opts = {}) {
  const w = opts.width ?? 1.24;
  const h = opts.height ?? 0.62;
  const withShutters = opts.shutters !== false;
  const groupId = opts.groupId ?? 'windows';
  const els = [];

  const qYaw = new THREE.Quaternion().setFromAxisAngle(UP, yawRad);
  const toWorld = (lx, ly, lz) => {
    const v = new THREE.Vector3(lx, ly, lz).applyQuaternion(qYaw);
    return [round4(cx + v.x), round4(cy + v.y), round4(cz + v.z)];
  };

  // Glowing golden glass backing
  const glassW = withShutters ? w * 0.58 : w * 0.82;
  els.push({
    id: `${prefix}_glass`,
    name: `${opts.label ?? 'Решётчатое окно'} (стекло)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'glass',
    minDetail: 10,
    position: toWorld(0, 0.08, 0.02),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(glassW),
      height: round4(h * 0.74),
      depth: 0.06,
      bevelSize: 0.008,
    },
  });

  // Heavy top lintel + bottom sill + side jambs
  els.push({
    id: `${prefix}_lintel`,
    name: `${opts.label ?? 'Решётчатое окно'} (перемычка)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 15,
    position: toWorld(0, h * 0.84, 0.07),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(w * 1.12),
      height: 0.13,
      depth: 0.22,
      bevelSize: 0.025,
    },
  });
  els.push({
    id: `${prefix}_sill`,
    name: `${opts.label ?? 'Решётчатое окно'} (подоконник)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 15,
    position: toWorld(0, -0.02, 0.07),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(w * 1.08),
      height: 0.11,
      depth: 0.20,
      bevelSize: 0.025,
    },
  });
  for (const side of [-1, 1]) {
    els.push({
      id: `${prefix}_jamb_${side > 0 ? 'r' : 'l'}`,
      name: `${opts.label ?? 'Решётчатое окно'} (стойка)`,
      type: 'chamfer_block',
      category: 'opening',
      groupId,
      materialSlot: 'wood',
      minDetail: 20,
      position: toWorld(side * (w * 0.48), 0.08, 0.055),
      rotation: [0, round4(yawRad), 0],
      params: {
        width: 0.11,
        height: round4(h * 0.78),
        depth: 0.16,
        bevelSize: 0.02,
      },
    });
    if (withShutters) {
      els.push({
        id: `${prefix}_shutter_${side > 0 ? 'r' : 'l'}`,
        name: `${opts.label ?? 'Решётчатое окно'} (ставня)`,
        type: 'chamfer_block',
        category: 'opening',
        groupId,
        materialSlot: 'trim',
        minDetail: 25,
        position: toWorld(side * (w * 0.34), 0.10, 0.055),
        rotation: [0, round4(yawRad), 0],
        params: {
          width: round4(w * 0.18),
          height: round4(h * 0.72),
          depth: 0.08,
          bevelSize: 0.016,
        },
      });
    }
  }

  // Center vertical & horizontal + diagonal diamond lattice mullions
  els.push({
    id: `${prefix}_mullion_v`,
    name: `${opts.label ?? 'Решётчатое окно'} (решётка V)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 35,
    position: toWorld(0, 0.10, 0.055),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: 0.05,
      height: round4(h * 0.72),
      depth: 0.05,
      bevelSize: 0.01,
    },
  });
  els.push({
    id: `${prefix}_mullion_h`,
    name: `${opts.label ?? 'Решётчатое окно'} (решётка H)`,
    type: 'chamfer_block',
    category: 'opening',
    groupId,
    materialSlot: 'wood',
    minDetail: 35,
    position: toWorld(0, h * 0.44, 0.055),
    rotation: [0, round4(yawRad), 0],
    params: {
      width: round4(glassW * 1.02),
      height: 0.045,
      depth: 0.05,
      bevelSize: 0.01,
    },
  });
  for (const [di, roll] of [
    ['d1', Math.PI / 4],
    ['d2', -Math.PI / 4],
  ]) {
    const qRoll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll);
    const e = new THREE.Euler().setFromQuaternion(qYaw.clone().multiply(qRoll), 'XYZ');
    els.push({
      id: `${prefix}_mullion_${di}`,
      name: `${opts.label ?? 'Решётчатое окно'} (переплёт X)`,
      type: 'chamfer_block',
      category: 'opening',
      groupId,
      materialSlot: 'wood',
      minDetail: 45,
      position: toWorld(0, h * 0.24, 0.052),
      rotation: [round4(e.x), round4(e.y), round4(e.z)],
      params: {
        width: 0.032,
        height: round4(Math.min(glassW, h * 0.72) * 0.92),
        depth: 0.035,
        bevelSize: 0.006,
      },
    });
  }

  return els;
}

/** Builds an iconic WoW tapered carved corner buttress pillar with vertical recessed diamond inlays. */
function buildCarvedButtressPillar(id, label, x, z, height = 2.34, faceYaw = 0, addSideDiamonds = false) {
  const els = [];
  els.push({
    id,
    name: label,
    type: 'chamfer_block',
    category: 'support',
    groupId: 'pillars',
    materialSlot: 'trim',
    minDetail: 0,
    position: [round4(x), 0, round4(z)],
    rotation: [0, round4(faceYaw), 0],
    params: {
      width: 0.46,
      height: round4(height),
      depth: 0.46,
      taperTopX: 0.56,
      taperTopZ: 0.56,
      bevelSize: 0.055,
      bevelStyle: 'chamfer',
      subdivisions: 6,
    },
  });

  // 4 carved recessed diamond lozenge inlays climbing the pillar face!
  const diamondYs = [0.42, 0.92, 1.42, 1.90];
  const faces = addSideDiamonds ? [faceYaw, faceYaw + Math.PI / 2] : [faceYaw];
  for (let fi = 0; fi < faces.length; fi++) {
    const yaw = faces[fi];
    const q = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
    for (let di = 0; di < diamondYs.length; di++) {
      const y = diamondYs[di];
      const frac = y / height;
      const halfDepthAtY = (0.46 * (1 - frac + 0.56 * frac)) * 0.5;
      const off = new THREE.Vector3(0, 0, halfDepthAtY + 0.005).applyQuaternion(q);
      // Combine face yaw + 45-degree Z diamond roll cleanly via quaternion!
      const qRoll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 4);
      const qComb = q.clone().multiply(qRoll);
      const e = new THREE.Euler().setFromQuaternion(qComb, 'XYZ');
      els.push({
        id: `${id}_dia_${fi}_${di}`,
        name: `${label} (ромб ${di + 1})`,
        type: 'chamfer_block',
        category: 'trim',
        groupId: 'pillars',
        materialSlot: 'wood',
        minDetail: 40,
        position: [round4(x + off.x), round4(y - 0.075), round4(z + off.z)],
        rotation: [round4(e.x), round4(e.y), round4(e.z)],
        params: {
          width: 0.11,
          height: 0.11,
          depth: 0.04,
          bevelSize: 0.015,
        },
      });
    }
  }
  return els;
}

function buildGoldshireInnBlueprint() {
  const elements = [];

  // =========================================================================
  // 1. FOUNDATION (Cobblestone plinth + Porch step + Chimney base stones)
  // =========================================================================
  elements.push(
    {
      id: 'plinth_main',
      name: 'Булыжный фундамент',
      type: 'masonry_base',
      category: 'structure',
      groupId: 'foundation',
      materialSlot: 'stone',
      minDetail: 0,
      position: [0, 0, -0.15],
      params: {
        width: 5.14,
        depth: 3.34,
        height: 0.30,
        grassInset: false,
        bevelSize: 0.055,
      },
    },
    {
      id: 'plinth_porch',
      name: 'Фундамент крыльца',
      type: 'masonry_base',
      category: 'structure',
      groupId: 'foundation',
      materialSlot: 'stone',
      minDetail: 0,
      position: [-1.05, 0, 1.88],
      params: {
        width: 1.56,
        depth: 0.96,
        height: 0.24,
        grassInset: false,
        bevelSize: 0.045,
      },
    },
    {
      id: 'porch_step',
      name: 'Каменная ступень крыльца',
      type: 'chamfer_block',
      category: 'structure',
      groupId: 'foundation',
      materialSlot: 'stone',
      minDetail: 10,
      position: [-1.05, 0, 2.38],
      params: {
        width: 1.24,
        height: 0.14,
        depth: 0.30,
        bevelSize: 0.03,
      },
    },
    {
      id: 'chimney_plinth',
      name: 'Каменная основа трубы',
      type: 'chamfer_block',
      category: 'structure',
      groupId: 'foundation',
      materialSlot: 'stone',
      minDetail: 0,
      position: [-2.62, 0, -0.52],
      params: {
        width: 0.92,
        height: 0.34,
        depth: 1.06,
        taperTopX: 0.92,
        taperTopZ: 0.92,
        bevelSize: 0.05,
      },
    },
  );

  // =========================================================================
  // 2. MAIN HALL (Plaster walls, story timber belt, vertical posts, gables)
  // =========================================================================
  elements.push(
    {
      id: 'hall_walls',
      name: 'Стены таверны',
      type: 'facade_wall',
      category: 'structure',
      groupId: 'main_hall',
      materialSlot: 'wall',
      minDetail: 0,
      position: [0, 0.30, -0.15],
      params: {
        width: 4.96,
        depth: 3.16,
        height: 2.08,
        quoins: false,
        plinthHeight: 0,
        cornice: false,
        bevelSize: 0.03,
      },
    },
    // Heavy mid-story horizontal timber wrap beams (Y = 1.38) on all 4 facades (organic_timber runs along X!)
    {
      id: 'belt_front',
      name: 'Поясная балка (фасад)',
      type: 'organic_timber',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 0,
      position: [0, 1.38, 1.46],
      rotation: [0, 0, 0],
      params: { variant: 'beam', length: 5.06, thickness: 0.22, archHeight: 0.02, warp: 0.03, seed: 11 },
    },
    {
      id: 'belt_rear',
      name: 'Поясная балка (зад)',
      type: 'organic_timber',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 0,
      position: [0, 1.38, -1.76],
      rotation: [0, 0, 0],
      params: { variant: 'beam', length: 5.06, thickness: 0.22, archHeight: 0.02, warp: 0.03, seed: 12 },
    },
    {
      id: 'belt_left',
      name: 'Поясная балка (левая)',
      type: 'organic_timber',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 0,
      position: [-2.50, 1.38, -0.15],
      rotation: [0, Math.PI / 2, 0],
      params: { variant: 'beam', length: 3.24, thickness: 0.22, archHeight: 0.02, warp: 0.03, seed: 13 },
    },
    {
      id: 'belt_right',
      name: 'Поясная балка (правая)',
      type: 'organic_timber',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 0,
      position: [2.50, 1.38, -0.15],
      rotation: [0, Math.PI / 2, 0],
      params: { variant: 'beam', length: 3.24, thickness: 0.22, archHeight: 0.02, warp: 0.03, seed: 14 },
    },
    // Upper plate beams right under the eaves (Y = 2.26)
    {
      id: 'plate_front_l',
      name: 'Карнизная балка (фасад лев.)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 15,
      position: [-1.28, 2.24, 1.44],
      params: { width: 2.52, height: 0.16, depth: 0.16, bevelSize: 0.025 },
    },
    {
      id: 'plate_rear_r',
      name: 'Карнизная балка (зад прав.)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 15,
      position: [-1.28, 2.24, -1.74],
      params: { width: 2.52, height: 0.16, depth: 0.16, bevelSize: 0.025 },
    },
  );

  // Vertical half-timbering studs on front, rear, left, right walls
  const timberStuds = [
    // Front wall studs
    { id: 'stud_f1', x: -1.96, z: 1.43, y: 0.30, h: 1.98 },
    { id: 'stud_f2', x: -0.68, z: 1.43, y: 1.44, h: 0.84 },
    { id: 'stud_f3', x: 0.44, z: 1.43, y: 0.30, h: 2.56 },
    { id: 'stud_f4', x: 1.86, z: 1.43, y: 0.30, h: 2.56 },
    // Rear wall studs
    { id: 'stud_r1', x: -1.85, z: -1.73, y: 0.30, h: 1.98 },
    { id: 'stud_r2', x: -0.82, z: -1.73, y: 0.30, h: 1.98 },
    { id: 'stud_r3', x: 0.44, z: -1.73, y: 0.30, h: 2.56 },
    { id: 'stud_r4', x: 1.86, z: -1.73, y: 0.30, h: 2.56 },
    // Right wall studs
    { id: 'stud_rt1', x: 2.48, z: -0.15, y: 0.30, h: 3.12 },
    { id: 'stud_rt2', x: 2.48, z: -1.35, y: 0.30, h: 2.02 },
    { id: 'stud_rt3', x: 2.48, z: 1.05, y: 0.30, h: 2.02 },
    // Left wall studs
    { id: 'stud_lt1', x: -2.48, z: 0.08, y: 0.30, h: 2.86 },
    { id: 'stud_lt2', x: -2.48, z: 1.06, y: 0.30, h: 2.02 },
    { id: 'stud_lt3', x: -2.48, z: -1.35, y: 0.30, h: 2.02 },
  ];
  for (const s of timberStuds) {
    elements.push({
      id: s.id,
      name: 'Фахверковая стойка',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 15,
      position: [s.x, s.y, s.z],
      params: { width: 0.14, height: s.h, depth: 0.14, bevelSize: 0.022 },
    });
  }

  // Exact diagonal half-timbering braces computed via THREE.Quaternion!
  const diagBraces = [
    { id: 'brace_f_mid', a: [-0.36, 0.36, 1.44], b: [0.22, 1.32, 1.44] },
    { id: 'brace_r_mid', a: [0.36, 0.36, -1.74], b: [-0.05, 1.30, -1.74] },
    { id: 'brace_r_l', a: [2.36, 0.36, -1.74], b: [1.92, 1.30, -1.74] },
    { id: 'brace_gable_f_l', a: [0.46, 2.52, 1.44], b: [1.02, 3.24, 1.44] },
    { id: 'brace_gable_f_r', a: [1.84, 2.52, 1.44], b: [1.28, 3.24, 1.44] },
    { id: 'brace_gable_rt_l', a: [2.49, 2.48, -1.02], b: [2.49, 3.18, -0.22] },
    { id: 'brace_gable_rt_r', a: [2.49, 2.48, 0.72], b: [2.49, 3.18, -0.08] },
  ];
  for (const br of diagBraces) {
    const tr = beamRotationFromEndpoints(br.a, br.b);
    elements.push({
      id: br.id,
      name: 'Укосина фахверка',
      type: 'organic_timber',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 25,
      position: tr.position,
      rotation: tr.rotation,
      params: { variant: 'beam', length: tr.length, thickness: 0.11, archHeight: 0.02, warp: 0.02, seed: 23 },
    });
  }

  // Horizontal gable collar beams proud in front of pitched_roof's flush gable walls!
  elements.push(
    {
      id: 'gable_collar_front',
      name: 'Ригель фронтона (фасад)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 20,
      position: [1.15, 2.60, 1.46],
      params: { width: 2.28, height: 0.13, depth: 0.14, bevelSize: 0.02 },
    },
    {
      id: 'gable_collar_rear',
      name: 'Ригель фронтона (зад)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 20,
      position: [1.15, 2.60, -1.76],
      params: { width: 2.18, height: 0.13, depth: 0.14, bevelSize: 0.02 },
    },
    {
      id: 'gable_collar_right',
      name: 'Ригель фронтона (правый)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 20,
      position: [2.50, 2.56, -0.15],
      params: { width: 0.14, height: 0.13, depth: 2.66, bevelSize: 0.02 },
    },
    {
      id: 'gable_collar_left',
      name: 'Ригель фронтона (левый)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'main_hall',
      materialSlot: 'wood',
      minDetail: 20,
      position: [-2.50, 2.56, -0.15],
      params: { width: 0.14, height: 0.13, depth: 2.66, bevelSize: 0.02 },
    },
  );

  // =========================================================================
  // 3. ICONIC WOW CARVED TAPERED CORNER BUTTRESS PILLARS (6 pillars!)
  // =========================================================================
  elements.push(
    ...buildCarvedButtressPillar('pillar_fl', 'Резной угловой столб (перед-лев)', -2.46, 1.40, 2.42, 0, true),
    ...buildCarvedButtressPillar('pillar_fr', 'Резной угловой столб (перед-прав)', 2.46, 1.40, 2.42, 0, true),
    ...buildCarvedButtressPillar('pillar_bl', 'Резной угловой столб (зад-лев)', -2.46, -1.70, 2.42, Math.PI, true),
    ...buildCarvedButtressPillar('pillar_br', 'Резной угловой столб (зад-прав)', 2.46, -1.70, 2.42, Math.PI, true),
    ...buildCarvedButtressPillar('pillar_f_mid', 'Промежуточный столб (фасад)', -0.14, 1.40, 2.34, 0, false),
    ...buildCarvedButtressPillar('pillar_b_mid', 'Промежуточный столб (зад)', -0.14, -1.70, 2.34, Math.PI, false),
  );

  // =========================================================================
  // 4. SWAYBACKED CROSS-GABLE COBALT-BLUE SHINGLE ROOF + RIDGE BEAMS + CORBELS
  // =========================================================================
  elements.push(
    // Main E-W pitched roof: width/depth match hall_walls so built-in gables sit flush at X=±2.47!
    {
      id: 'roof_main_ew',
      name: 'Основная крыша (синяя черепица)',
      type: 'pitched_roof',
      category: 'structure',
      groupId: 'roof',
      materialSlot: 'roof',
      minDetail: 0,
      position: [0, 2.36, -0.15],
      deform: { sag: 0.22, flare: 0.11, yStart: 0.0 },
      params: {
        width: 4.94,
        depth: 3.16,
        height: 1.46,
        overhang: 0.24,
        ridgeAxis: 'x',
        shingles: true,
        shingleRows: 8,
        ridgeCap: true,
        gableMaterial: 'wall',
      },
    },
    // Intersecting N-S Cross-Gable roof over right half: built-in gables sit flush at Z=+1.42/-1.72!
    {
      id: 'roof_cross_ns',
      name: 'Поперечный фронтон крыши',
      type: 'pitched_roof',
      category: 'structure',
      groupId: 'roof',
      materialSlot: 'roof',
      minDetail: 0,
      position: [1.15, 2.36, -0.15],
      deform: { sag: 0.14, flare: 0.09, yStart: 0.0 },
      params: {
        width: 2.54,
        depth: 3.14,
        height: 1.56,
        overhang: 0.24,
        ridgeAxis: 'z',
        shingles: true,
        shingleRows: 8,
        ridgeCap: true,
        gableMaterial: 'wall',
      },
    },

    // Chunky protruding ridge beam ends with carved medallions at all 4 gable peaks!
    {
      id: 'ridge_end_front',
      name: 'Коньковый брус (фасад)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'roof',
      materialSlot: 'trim',
      minDetail: 15,
      position: [1.15, 3.64, 1.58],
      params: { width: 0.28, height: 0.30, depth: 0.36, bevelSize: 0.04 },
    },
    {
      id: 'ridge_end_rear',
      name: 'Коньковый брус (зад)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'roof',
      materialSlot: 'trim',
      minDetail: 15,
      position: [1.15, 3.64, -1.88],
      params: { width: 0.28, height: 0.30, depth: 0.36, bevelSize: 0.04 },
    },
    {
      id: 'ridge_end_right',
      name: 'Коньковый брус (правый)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'roof',
      materialSlot: 'trim',
      minDetail: 15,
      position: [2.66, 3.54, -0.15],
      params: { width: 0.36, height: 0.28, depth: 0.26, bevelSize: 0.04 },
    },
    {
      id: 'ridge_end_left',
      name: 'Коньковый брус (левый)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'roof',
      materialSlot: 'trim',
      minDetail: 15,
      position: [-2.66, 3.54, -0.15],
      params: { width: 0.36, height: 0.28, depth: 0.26, bevelSize: 0.04 },
    },
  );

  // Heavy WoW protruding wooden eave corbel brackets tucked cleanly under the Y=2.36 eaves!
  const corbelSpecs = [
    { id: 'corbel_f1', x: -1.86, y: 1.94, z: 1.48, yaw: 0 },
    { id: 'corbel_f2', x: -0.34, y: 1.94, z: 1.48, yaw: 0 },
    { id: 'corbel_r1', x: -1.86, y: 1.94, z: -1.78, yaw: Math.PI },
    { id: 'corbel_r2', x: -0.34, y: 1.94, z: -1.78, yaw: Math.PI },
  ];
  for (const c of corbelSpecs) {
    elements.push({
      id: c.id,
      name: 'Кронштейн свеса крыши',
      type: 'arch_detail',
      category: 'trim',
      groupId: 'roof',
      materialSlot: 'trim',
      minDetail: 25,
      position: [c.x, c.y, c.z],
      rotation: [0, c.yaw, 0],
      params: { variant: 'corbel', width: 0.22, height: 0.34, depth: 0.24 },
    });
  }

  // =========================================================================
  // 5. WINDOWS ON ALL 4 FACADES (Matching turnaround views 1-to-1!)
  // =========================================================================
  elements.push(
    // FRONT: Ground wide lattice window + Upper arched window + Small attic window
    ...buildLatticeWindowElements('win_front_g', 1.15, 0.46, 1.44, 0, {
      label: 'Решётчатое окно (фасад)',
      width: 1.38,
      height: 0.64,
      shutters: true,
    }),
    ...buildArchedWindowElements('win_front_u', 1.15, 1.46, 1.44, 0, {
      label: 'Арочное окно (фасад)',
      width: 0.94,
      height: 0.82,
    }),
    // Small glowing attic window under front gable ridge
    {
      id: 'win_front_attic_glass',
      name: 'Чердачное окно (стекло)',
      type: 'chamfer_block',
      category: 'opening',
      groupId: 'windows',
      materialSlot: 'glass',
      minDetail: 20,
      position: [1.15, 2.76, 1.44],
      params: { width: 0.34, height: 0.30, depth: 0.06, bevelSize: 0.008 },
    },
    {
      id: 'win_front_attic_frame',
      name: 'Чердачное окно (рама)',
      type: 'chamfer_block',
      category: 'opening',
      groupId: 'windows',
      materialSlot: 'wood',
      minDetail: 20,
      position: [1.15, 2.72, 1.46],
      params: { width: 0.44, height: 0.07, depth: 0.12, bevelSize: 0.015 },
    },
    {
      id: 'win_front_attic_top',
      name: 'Чердачное окно (верх рамы)',
      type: 'chamfer_block',
      category: 'opening',
      groupId: 'windows',
      materialSlot: 'wood',
      minDetail: 20,
      position: [1.15, 3.04, 1.46],
      params: { width: 0.46, height: 0.07, depth: 0.12, bevelSize: 0.015 },
    },

    // REAR: Ground-floor wide lattice window + Upper cross-gable window
    ...buildLatticeWindowElements('win_rear_g', -0.96, 0.46, -1.74, Math.PI, {
      label: 'Решётчатое окно (зад)',
      width: 1.34,
      height: 0.62,
      shutters: true,
    }),
    ...buildLatticeWindowElements('win_rear_u', 1.15, 1.62, -1.74, Math.PI, {
      label: 'Верхнее окно (зад)',
      width: 0.86,
      height: 0.56,
      shutters: false,
    }),

    // LEFT (-X): Two upper arched windows flanking chimney + one ground lattice window
    ...buildArchedWindowElements('win_left_u1', -2.49, 1.46, -1.16, -Math.PI / 2, {
      label: 'Арочное окно (лев-зад)',
      width: 0.72,
      height: 0.72,
    }),
    ...buildArchedWindowElements('win_left_u2', -2.49, 1.46, 0.58, -Math.PI / 2, {
      label: 'Арочное окно (лев-перед)',
      width: 0.76,
      height: 0.74,
    }),
    ...buildLatticeWindowElements('win_left_g', -2.49, 0.46, 0.58, -Math.PI / 2, {
      label: 'Окно 1-го этажа (лев.)',
      width: 0.82,
      height: 0.58,
      shutters: false,
    }),

    // RIGHT (+X): Two upper arched windows + Two ground lattice windows
    ...buildArchedWindowElements('win_right_u1', 2.49, 1.46, -0.82, Math.PI / 2, {
      label: 'Арочное окно (прав-зад)',
      width: 0.78,
      height: 0.74,
    }),
    ...buildArchedWindowElements('win_right_u2', 2.49, 1.46, 0.54, Math.PI / 2, {
      label: 'Арочное окно (прав-перед)',
      width: 0.78,
      height: 0.74,
    }),
    ...buildLatticeWindowElements('win_right_g1', 2.49, 0.46, -0.82, Math.PI / 2, {
      label: 'Окно 1-го этажа (прав-зад)',
      width: 0.82,
      height: 0.58,
      shutters: false,
    }),
    ...buildLatticeWindowElements('win_right_g2', 2.49, 0.46, 0.54, Math.PI / 2, {
      label: 'Окно 1-го этажа (прав-перед)',
      width: 0.82,
      height: 0.58,
      shutters: false,
    }),
  );

  // =========================================================================
  // 6. PROJECTING ENTRY PORCH + INN DOOR + STORMWIND MAILBOX
  // =========================================================================
  elements.push(
    // Porch side plaster walls (low wainscoting + plaster upper)
    {
      id: 'porch_wall_l',
      name: 'Боковая стена крыльца (лев.)',
      type: 'chamfer_block',
      category: 'structure',
      groupId: 'porch',
      materialSlot: 'wall',
      minDetail: 0,
      position: [-1.72, 0.24, 1.88],
      params: { width: 0.14, height: 1.06, depth: 0.88, bevelSize: 0.02 },
    },
    {
      id: 'porch_wall_r',
      name: 'Боковая стена крыльца (прав.)',
      type: 'chamfer_block',
      category: 'structure',
      groupId: 'porch',
      materialSlot: 'wall',
      minDetail: 0,
      position: [-0.38, 0.24, 1.88],
      params: { width: 0.14, height: 1.06, depth: 0.88, bevelSize: 0.02 },
    },
    // Porch timber corner posts
    {
      id: 'porch_post_fl',
      name: 'Стойка крыльца (лев.)',
      type: 'chamfer_block',
      category: 'support',
      groupId: 'porch',
      materialSlot: 'wood',
      minDetail: 0,
      position: [-1.68, 0.22, 2.26],
      params: { width: 0.18, height: 1.12, depth: 0.18, taperTopX: 0.86, taperTopZ: 0.86, bevelSize: 0.028 },
    },
    {
      id: 'porch_post_fr',
      name: 'Стойка крыльца (прав.)',
      type: 'chamfer_block',
      category: 'support',
      groupId: 'porch',
      materialSlot: 'wood',
      minDetail: 0,
      position: [-0.42, 0.22, 2.26],
      params: { width: 0.18, height: 1.12, depth: 0.18, taperTopX: 0.86, taperTopZ: 0.86, bevelSize: 0.028 },
    },
    // Porch front header beam + gable triangle
    {
      id: 'porch_header',
      name: 'Перемычка крыльца',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'porch',
      materialSlot: 'wood',
      minDetail: 10,
      position: [-1.05, 1.24, 2.26],
      params: { width: 1.48, height: 0.15, depth: 0.18, bevelSize: 0.025 },
    },
    {
      id: 'porch_gable',
      name: 'Фронтон крыльца',
      type: 'polygon_mesh',
      category: 'structure',
      groupId: 'porch',
      materialSlot: 'wood',
      minDetail: 10,
      position: [-1.05, 1.32, 2.18],
      params: makeGablePolygon(0.68, 0.48, 0.14, 'z'),
    },
    // Porch pitched blue-shingle roof!
    {
      id: 'porch_roof',
      name: 'Крыша крыльца (черепица)',
      type: 'pitched_roof',
      category: 'structure',
      groupId: 'porch',
      materialSlot: 'roof',
      minDetail: 0,
      position: [-1.05, 1.28, 1.88],
      deform: { flare: 0.12, sag: 0.08, yStart: 0.0 },
      params: {
        width: 1.42,
        depth: 0.88,
        height: 0.62,
        overhang: 0.20,
        ridgeAxis: 'z',
        shingles: true,
        shingleRows: 5,
        ridgeCap: true,
        gableMaterial: 'wood',
      },
    },
    // Recessed heavy plank inn door + frame + forged iron ring handle
    {
      id: 'inn_door_frame',
      name: 'Косяк двери таверны',
      type: 'chamfer_block',
      category: 'opening',
      groupId: 'porch',
      materialSlot: 'wood',
      minDetail: 10,
      position: [-1.05, 0.24, 1.52],
      params: { width: 0.96, height: 1.06, depth: 0.16, bevelSize: 0.025 },
    },
    {
      id: 'inn_door_leaf',
      name: 'Дверь таверны',
      type: 'chamfer_block',
      category: 'opening',
      groupId: 'porch',
      materialSlot: 'trim',
      minDetail: 10,
      position: [-1.05, 0.26, 1.56],
      params: { width: 0.78, height: 0.96, depth: 0.12, bevelSize: 0.02 },
    },
    {
      id: 'inn_door_handle',
      name: 'Кольцо-ручка двери',
      type: 'chamfer_block',
      category: 'prop',
      groupId: 'porch',
      materialSlot: 'gold',
      minDetail: 35,
      position: [-0.82, 0.68, 1.64],
      params: { width: 0.09, height: 0.11, depth: 0.05, bevelSize: 0.02, bevelStyle: 'smooth' },
    },
    // Iconic Stormwind / Goldshire Inn Mailbox beside left porch post!
    {
      id: 'mailbox_pedestal',
      name: 'Почтовый ящик (постамент)',
      type: 'chamfer_block',
      category: 'prop',
      groupId: 'porch',
      materialSlot: 'stone',
      minDetail: 25,
      position: [-1.84, 0, 2.26],
      params: { width: 0.24, height: 0.42, depth: 0.24, taperTopX: 0.85, taperTopZ: 0.85, bevelSize: 0.03 },
    },
    {
      id: 'mailbox_body',
      name: 'Почтовый ящик (короб)',
      type: 'chamfer_block',
      category: 'prop',
      groupId: 'porch',
      materialSlot: 'gold',
      minDetail: 25,
      position: [-1.84, 0.42, 2.26],
      params: { width: 0.28, height: 0.26, depth: 0.28, bevelSize: 0.04, bevelStyle: 'smooth' },
    },
    {
      id: 'mailbox_flag',
      name: 'Флажок почтового ящика',
      type: 'chamfer_block',
      category: 'prop',
      groupId: 'porch',
      materialSlot: 'roof',
      minDetail: 40,
      position: [-1.72, 0.56, 2.26],
      params: { width: 0.05, height: 0.14, depth: 0.10, bevelSize: 0.01 },
    },
  );

  // =========================================================================
  // 7. STEPPED RED TERRACOTTA BRICK CHIMNEY (LEFT-REAR WALL, Y = 0.34..4.46)
  // =========================================================================
  elements.push(
    {
      id: 'chimney_lower',
      name: 'Кирпичная труба (низ)',
      type: 'chamfer_block',
      category: 'structure',
      groupId: 'chimney',
      materialSlot: 'accent',
      minDetail: 0,
      position: [-2.58, 0.32, -0.52],
      params: {
        width: 0.82,
        height: 1.24,
        depth: 0.94,
        taperTopX: 0.88,
        taperTopZ: 0.86,
        bevelSize: 0.045,
      },
    },
    {
      id: 'chimney_mid_collar',
      name: 'Кирпичная труба (карниз)',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'chimney',
      materialSlot: 'stone',
      minDetail: 15,
      position: [-2.56, 1.54, -0.52],
      params: { width: 0.78, height: 0.12, depth: 0.88, bevelSize: 0.03 },
    },
    {
      id: 'chimney_shaft',
      name: 'Кирпичная труба (ствол)',
      type: 'chamfer_block',
      category: 'structure',
      groupId: 'chimney',
      materialSlot: 'accent',
      minDetail: 0,
      position: [-2.54, 1.64, -0.52],
      params: {
        width: 0.68,
        height: 2.58,
        depth: 0.76,
        taperTopX: 0.92,
        taperTopZ: 0.92,
        bevelSize: 0.04,
      },
    },
    {
      id: 'chimney_cap',
      name: 'Оголовок трубы',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'chimney',
      materialSlot: 'stone',
      minDetail: 10,
      position: [-2.54, 4.20, -0.52],
      params: {
        width: 0.74,
        height: 0.24,
        depth: 0.80,
        taperTopX: 0.84,
        taperTopZ: 0.84,
        bevelSize: 0.04,
      },
    },
    {
      id: 'chimney_flue',
      name: 'Дымоход трубы',
      type: 'chamfer_block',
      category: 'trim',
      groupId: 'chimney',
      materialSlot: 'wood',
      minDetail: 20,
      position: [-2.54, 4.38, -0.52],
      params: { width: 0.42, height: 0.09, depth: 0.46, bevelSize: 0.015 },
    },
  );

  // =========================================================================
  // 8. PROPS & COZY WARM LANTERN LIGHTING (Elwynn lantern post, fence, barrels)
  // =========================================================================
  elements.push(
    // Iconic Elwynn Wooden Lantern Post on the right-front corner (seen in WoW screenshots!)
    {
      id: 'lantern_post_pole',
      name: 'Фонарный столб Элвинна',
      type: 'chamfer_block',
      category: 'prop',
      groupId: 'props_and_lighting',
      materialSlot: 'trim',
      minDetail: 15,
      position: [3.02, 0, 1.56],
      params: { width: 0.16, height: 2.08, depth: 0.16, taperTopX: 0.82, taperTopZ: 0.82, bevelSize: 0.025 },
    },
    {
      id: 'lantern_post_arm',
      name: 'Кронштейн фонаря',
      type: 'chamfer_block',
      category: 'prop',
      groupId: 'props_and_lighting',
      materialSlot: 'wood',
      minDetail: 20,
      position: [2.84, 1.88, 1.56],
      params: { width: 0.46, height: 0.10, depth: 0.10, bevelSize: 0.02 },
    },
    {
      id: 'lantern_post_lamp',
      name: 'Уличный фонарь',
      type: 'arch_detail',
      category: 'prop',
      groupId: 'props_and_lighting',
      materialSlot: 'gold',
      minDetail: 20,
      position: [2.66, 1.54, 1.56],
      params: { variant: 'wall_lantern', width: 0.24, height: 0.34, depth: 0.24, glowing: true },
    },
    {
      id: 'lantern_post_glow',
      name: 'Свечение уличного фонаря',
      type: 'light_glow',
      category: 'prop',
      groupId: 'props_and_lighting',
      minDetail: 20,
      position: [2.66, 1.66, 1.56],
      params: {
        style: 'lantern_halo',
        color: '#ffbe55',
        coreColor: '#fff5d1',
        radius: 0.28,
        intensity: 1.32,
        haloOpacity: 0.68,
        pulseSpeed: 1.4,
        pulseAmount: 0.12,
        castPointLight: true,
        lightIntensity: 1.55,
        lightDistance: 4.0,
      },
    },
    // Cozy warm lantern tucked under the Entry Porch gable
    {
      id: 'porch_lantern_glow',
      name: 'Свечение фонаря крыльца',
      type: 'light_glow',
      category: 'prop',
      groupId: 'props_and_lighting',
      minDetail: 25,
      position: [-1.05, 1.46, 2.34],
      params: {
        style: 'lantern_halo',
        color: '#ffb44a',
        coreColor: '#fff3cc',
        radius: 0.24,
        intensity: 1.25,
        haloOpacity: 0.64,
        pulseSpeed: 1.1,
        pulseAmount: 0.10,
        castPointLight: true,
        lightIntensity: 1.35,
        lightDistance: 3.4,
      },
    },
    // Tavern barrels & rustic fence by the front yard (matching WoW screenshots!)
    {
      id: 'tavern_barrel_1',
      name: 'Бочка у таверны (1)',
      type: 'prop',
      category: 'prop',
      groupId: 'props_and_lighting',
      materialSlot: 'wood',
      minDetail: 30,
      position: [0.16, 0, 1.72],
      params: { variant: 'barrel', scale: 0.92 },
    },
    {
      id: 'tavern_barrel_2',
      name: 'Бочка у таверны (2)',
      type: 'prop',
      category: 'prop',
      groupId: 'props_and_lighting',
      materialSlot: 'wood',
      minDetail: 35,
      position: [0.56, 0, 1.76],
      params: { variant: 'barrel', scale: 0.78 },
    },
    {
      id: 'yard_fence_front',
      name: 'Деревянная изгородь',
      type: 'prop',
      category: 'prop',
      groupId: 'props_and_lighting',
      materialSlot: 'trim',
      minDetail: 30,
      position: [-2.18, 0, 2.52],
      rotation: [0, 0.12, 0],
      params: { variant: 'fence', width: 1.42, height: 0.56 },
    },
  );

  // =========================================================================
  // 9. GPU PARTICLES (Chimney smoke + Warm Elwynn forest fireflies)
  // =========================================================================
  elements.push(
    {
      id: 'vfx_chimney_smoke',
      name: 'Дым из трубы',
      type: 'particle_vfx',
      category: 'prop',
      groupId: 'vfx',
      minDetail: 20,
      position: [-2.54, 4.46, -0.52],
      params: {
        style: 'chimney_smoke',
        count: 22,
        areaRadius: 0.42,
        areaHeight: 1.95,
        size: 0.34,
        speed: 0.72,
        color: '#e5e8f0',
        secondaryColor: '#aeb6c8',
        opacity: 0.52,
        windX: 0.28,
        windZ: 0.10,
        seed: 77,
      },
    },
    {
      id: 'vfx_elwynn_fireflies',
      name: 'Светлячки Элвинна',
      type: 'particle_vfx',
      category: 'prop',
      groupId: 'vfx',
      minDetail: 35,
      position: [0.3, 0.45, 0.8],
      params: {
        style: 'fireflies',
        count: 26,
        areaRadius: 3.6,
        areaHeight: 2.0,
        size: 0.12,
        speed: 0.65,
        color: '#ffe57f',
        secondaryColor: '#ffaa44',
        opacity: 0.82,
        windX: 0.08,
        windZ: 0.05,
        seed: 109,
      },
    },
  );

  // =========================================================================
  // 10. PROCEDURAL ELLIPTICAL / CIRCULAR LANDSCAPING (foliage_scatter + hero oaks!)
  // =========================================================================
  elements.push(
    {
      id: 'elwynn_foliage_scatter',
      name: 'Авто-озеленение (Элвиннский лес)',
      type: 'foliage_scatter',
      category: 'foliage',
      groupId: 'foliage',
      minDetail: 20,
      position: [0, 0, -0.15],
      params: {
        seed: 2026,
        density: 1.0,
        grassDensity: 1.35,
        bushDensity: 0.82,
        treeDensity: 0.72,
        flowerDensity: 0.85,
        exclusionShape: 'ellipse',
        innerMargin: -0.06,
        outerRadius: 2.45,
        footprintWidth: 5.4,
        footprintDepth: 3.8,
        scaleMin: 0.72,
        scaleMax: 1.28,
        clustering: 0.62,
        treeShapes: ['round', 'layered'],
        hugWalls: true,
        groundY: 0,
      },
    },
    // Hero procedural Elwynn Forest oaks framing the rear corners (driven uniformly by Layer 3 foliageHueRange!)
    {
      id: 'elwynn_oak_rear_left',
      name: 'Дуб Элвиннского леса (лев-зад)',
      type: 'stylized_tree',
      category: 'foliage',
      groupId: 'foliage',
      materialSlot: 'foliage',
      minDetail: 25,
      position: [-3.65, 0, -2.25],
      params: {
        trunkHeight: 1.75,
        trunkRadius: 0.24,
        canopyRadius: 1.38,
        canopyShape: 'round',
        canopyClusterCount: 6,
        leafParticles: true,
        grassTufts: true,
        trunkMaterial: 'wood',
        seed: 41,
      },
    },
    {
      id: 'elwynn_oak_rear_right',
      name: 'Дуб Элвиннского леса (прав-зад)',
      type: 'stylized_tree',
      category: 'foliage',
      groupId: 'foliage',
      materialSlot: 'foliage',
      minDetail: 25,
      position: [3.75, 0, -2.35],
      params: {
        trunkHeight: 1.55,
        trunkRadius: 0.21,
        canopyRadius: 1.24,
        canopyShape: 'layered',
        canopyClusterCount: 5,
        leafParticles: true,
        grassTufts: true,
        trunkMaterial: 'wood',
        seed: 73,
      },
    },
  );

  return {
    schemaVersion: 1,
    slug: SLUG,
    name: 'Таверна Златоземья (Goldshire Inn)',
    description:
      'Стилизованная двухэтажная таверна в духе Элвиннского леса (World of Warcraft) с изогнутой синей черепичной крышей, резными угловыми столбами, кирпичной трубой с дымом, тёплыми светящимися окнами, фонарным столбом и процедурным овальным озеленением.',
    footprint: { width: 6, depth: 5 },
    defaultDetailLevel: 100,
    palette: {
      wall: '#ecdec4',
      roof: '#4f88d6',
      trim: '#c49a68',
      stone: '#9c968e',
      wood: '#7d5434',
      glass: '#ffe57f',
      crystal: '#7be0ff',
      gold: '#667080',
      foliage: '#5d983c',
      grass: '#689e3c',
      accent: '#c95c3e',
    },
    defaultMaterialLabels: {
      wall: 'Тёплая штукатурка',
      roof: 'Синяя черепица',
      trim: 'Резные столбы',
      stone: 'Булыжный фундамент',
      wood: 'Тёмный дуб',
      glass: 'Тёплый свет окон',
      gold: 'Кованое железо',
      foliage: 'Листва Элвинна',
      grass: 'Трава Элвинна',
      accent: 'Кирпич трубы',
    },
    defaultMaterialOverrides: {
      roof: {
        colorLayer: {
          enabled: true,
          color: '#4f88d6',
          fillMode: 'vertical_gradient',
          gradientTopColor: '#6ca8f2',
          gradientBottomColor: '#3160a6',
          gradientBias: 0.08,
          gradientContrast: 1.15,
          roughness: 0.72,
        },
        pbrLayer: {
          enabled: true,
          blendMode: 'multiply',
          tintStrength: 0.78,
          texture: {
            url: `${TEX_BASE}/roof_shingles_blue.png`,
            repeat: [2.2, 2.0],
            offset: [0, 0],
            rotation: 0,
            normalStrength: 1.85,
            normalInvertY: false,
            roughnessLevel: 0.72,
            roughnessContrast: 1.15,
            aoStrength: 1.2,
            bumpScale: 0.032,
          },
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.56,
          handPaintStyle: 'combo',
          edgeWear: 0.36,
          topCover: 0.0,
          topCoverColor: '#5c8f3d',
          heightGradient: 0.14,
        },
      },
      wall: {
        colorLayer: {
          enabled: true,
          color: '#ecdec4',
          roughness: 0.88,
        },
        pbrLayer: {
          enabled: true,
          blendMode: 'multiply',
          tintStrength: 0.68,
          texture: {
            url: `${TEX_BASE}/warm_plaster.png`,
            repeat: [1.8, 1.8],
            offset: [0, 0],
            rotation: 0,
            normalStrength: 1.0,
            normalInvertY: false,
            roughnessLevel: 0.88,
            roughnessContrast: 0.9,
            aoStrength: 0.8,
            bumpScale: 0.014,
          },
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.52,
          handPaintStyle: 'brush',
          proceduralSurface: 'plaster_stucco',
          surfaceScale: 1.25,
          surfaceStrength: 0.34,
          heightGradient: 0.22,
        },
      },
      wood: {
        colorLayer: {
          enabled: true,
          color: '#7d5434',
          roughness: 0.80,
        },
        pbrLayer: {
          enabled: true,
          blendMode: 'multiply',
          tintStrength: 0.68,
          texture: {
            url: `${TEX_BASE}/oak_timber.png`,
            repeat: [1.6, 1.6],
            offset: [0, 0],
            rotation: 0,
            normalStrength: 1.65,
            normalInvertY: false,
            roughnessLevel: 0.80,
            roughnessContrast: 1.1,
            aoStrength: 1.1,
            bumpScale: 0.025,
          },
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.58,
          handPaintStyle: 'combo',
          edgeWear: 0.36,
          heightGradient: 0.16,
        },
      },
      trim: {
        colorLayer: {
          enabled: true,
          color: '#c49a68',
          roughness: 0.78,
        },
        pbrLayer: {
          enabled: true,
          blendMode: 'multiply',
          tintStrength: 0.68,
          texture: {
            url: `${TEX_BASE}/oak_timber.png`,
            repeat: [1.4, 2.0],
            offset: [0, 0],
            rotation: 0,
            normalStrength: 1.45,
            normalInvertY: false,
            roughnessLevel: 0.78,
            roughnessContrast: 1.05,
            aoStrength: 1.05,
            bumpScale: 0.022,
          },
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.56,
          handPaintStyle: 'combo',
          edgeWear: 0.40,
          heightGradient: 0.20,
        },
      },
      stone: {
        colorLayer: {
          enabled: true,
          color: '#9c968e',
          roughness: 0.86,
        },
        pbrLayer: {
          enabled: true,
          blendMode: 'multiply',
          tintStrength: 0.66,
          texture: {
            url: `${TEX_BASE}/cobble_stone.png`,
            repeat: [2.4, 1.2],
            offset: [0, 0],
            rotation: 0,
            normalStrength: 1.9,
            normalInvertY: false,
            roughnessLevel: 0.86,
            roughnessContrast: 1.1,
            aoStrength: 1.25,
            bumpScale: 0.030,
          },
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.54,
          handPaintStyle: 'combo',
          edgeWear: 0.32,
          topCover: 0.03,
          topCoverColor: '#5e8c3a',
        },
      },
      accent: {
        colorLayer: {
          enabled: true,
          color: '#c95c3e',
          roughness: 0.84,
        },
        pbrLayer: {
          enabled: true,
          blendMode: 'multiply',
          tintStrength: 0.68,
          texture: {
            url: `${TEX_BASE}/chimney_brick.png`,
            repeat: [1.4, 2.2],
            offset: [0, 0],
            rotation: 0,
            normalStrength: 1.9,
            normalInvertY: false,
            roughnessLevel: 0.84,
            roughnessContrast: 1.1,
            aoStrength: 1.25,
            bumpScale: 0.030,
          },
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.56,
          handPaintStyle: 'combo',
          edgeWear: 0.30,
          heightGradient: 0.18,
        },
      },
      glass: {
        colorLayer: {
          enabled: true,
          color: '#ffea8a',
          roughness: 0.22,
          metalness: 0.05,
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.20,
          emissiveGlowIntensity: 2.35,
          emissiveGlowColor: '#ffd257',
        },
      },
      gold: {
        colorLayer: {
          enabled: true,
          color: '#667080',
          roughness: 0.48,
          metalness: 0.42,
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.45,
          edgeWear: 0.42,
        },
      },
      foliage: {
        colorLayer: {
          enabled: true,
          color: '#5d983c',
          roughness: 0.86,
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.52,
          handPaintStyle: 'brush',
          translucency: 0.65,
          foliageHueRange: 0.11,
          foliageSatRange: 0.22,
          foliageValRange: 0.28,
          foliageCrownGradient: 0.56,
        },
      },
      grass: {
        colorLayer: {
          enabled: true,
          color: '#689e3c',
          roughness: 0.88,
        },
        stylizedLayer: {
          enabled: true,
          handPaintStrength: 0.45,
          handPaintStyle: 'brush',
          translucency: 0.55,
          foliageHueRange: 0.10,
          foliageSatRange: 0.20,
          foliageValRange: 0.26,
          foliageCrownGradient: 0.42,
        },
      },
    },
    defaultLighting: {
      sunAzimuth: 38,
      sunElevation: 44,
      sunIntensity: 2.35,
      sunColor: '#fff1d6',
      hemiIntensity: 0.82,
      hemiSkyColor: '#c4dcff',
      hemiGroundColor: '#6d5e4c',
      fillIntensity: 0.48,
      fillColor: '#9ebce8',
      rimIntensity: 0.44,
      rimColor: '#ffe0a8',
      exposure: 1.06,
      aoEnabled: true,
      aoRadius: 0.72,
      aoIntensity: 1.45,
      aoTint: '#363b54',
      groundShadowOpacity: 0.24,
      painterlyLighting: 0.35,
      painterlyBands: 0.15,
      painterlyShadowColor: '#3c4870',
      foliageTranslucency: 0.55,
      terminatorSharpness: 0.62,
      terminatorShift: 0.04,
      terminatorWarmth: 0.46,
      terminatorColor: '#3f4d7a',
      bloomEnabled: true,
      bloomStrength: 0.54,
      bloomThreshold: 0.86,
      bloomRadius: 0.64,
    },
    defaultDeform: {
      taper: 0.04,
      bulge: 0.04,
      sag: 0.05,
      jitter: 0.012,
      yStart: 0.28,
      seed: 17,
    },
    elements,
  };
}

async function main() {
  const targetRoot =
    process.argv[2] ||
    'E:\\KB_Pro\\ОСТРОВ\\РАКУРС\\3D\\portable_experimental';
  const outDir = path.join(targetRoot, 'buildings', SLUG);
  await fs.mkdir(outDir, { recursive: true });
  const bp = buildGoldshireInnBlueprint();
  const bpPath = path.join(outDir, 'blueprint.json');
  await fs.writeFile(bpPath, JSON.stringify(bp, null, 2), 'utf8');
  console.log(
    `Compiled ${SLUG}: ${bp.elements.length} elements -> ${bpPath}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
