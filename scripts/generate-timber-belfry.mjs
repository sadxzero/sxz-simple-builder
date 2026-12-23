#!/usr/bin/env node
/**
 * High-Precision Architectural Compiler for `timber-belfry` v3
 * ("Timber Belfry Village Hall")
 *
 * Driven directly by the `belfry_v2_compare.png` 5-view silhouette overlay:
 * - Full rich half-timbering (king-posts, tie-beams, curved queen-braces, bargeboards, peak blocks)
 *   on ALL 4 hall gable/side faces + front porch gable + 3-tier belfry shaft!
 * - Sweeping 3-segment concave curved pagoda spire rafters with flared stone-capped eave tips
 *   + bold bracketed open belfry cage + larger hero bronze bell with clapper!
 * - Exact bowed upturned main roof ridge beam with 2 stone clasps & delicate curled scroll hook.
 * - True rounded-arch plank entrance door framed by recessed arch molding + iron straps + glowing arm lanterns.
 * - Snug cobalt roof dormer with timber framing & mullions; right elevated deck with side plank door & X-rails.
 * - Compact wishing well oriented to exact TOP VIEW angle with rope drum & crank winch.
 * - Rich green perimeter grass ring + organic sandy path + bold rounded stepping stones.
 *
 * Usage:
 *   node scripts/generate-timber-belfry.mjs [--out buildings/timber-belfry/blueprint.json]
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import * as THREE from 'three';

const R3 = (n) => Number(n.toFixed(3));
const UP = new THREE.Vector3(0, 1, 0);

const WOOD_HEX = '#9a6b45';
const WOOD_DARK_HEX = '#7b5233';
const WOOD_LIGHT_HEX = '#b28258';
const IRON_HEX = '#464c56';
const STONE_HEX = '#9097a2';
const STONE_DARK_HEX = '#7c838e';
const STONE_CAP_HEX = '#a6aeb9';
const PLASTER_HEX = '#e7d7bc';
const ROOF_HEX = '#3b64c6';

function defaultColorForSlot(slot) {
  if (slot === 'wood') return WOOD_HEX;
  if (slot === 'stone') return STONE_HEX;
  if (slot === 'wall') return PLASTER_HEX;
  if (slot === 'roof') return ROOF_HEX;
  if (slot === 'gold') return '#e2b048';
  if (slot === 'grass') return '#74a842';
  return undefined;
}

function makeBox(id, name, pos, w, h, d, opts = {}) {
  const slot = opts.materialSlot ?? 'wood';
  const color = opts.colorOverride ?? defaultColorForSlot(slot);
  return {
    id,
    name,
    type: 'custom_extrude',
    category: opts.category ?? 'trim',
    minDetail: opts.minDetail ?? 0,
    groupId: opts.groupId ?? 'timber',
    position: pos.map(R3),
    rotation: (opts.rotation ?? [0, 0, 0]).map(R3),
    scale: (opts.scale ?? [1, 1, 1]).map(R3),
    materialSlot: slot,
    ...(color ? { colorOverride: color } : {}),
    params: {
      points: [
        [R3(-w / 2), 0],
        [R3(w / 2), 0],
        [R3(w / 2), R3(h)],
        [R3(-w / 2), R3(h)],
      ],
      depth: R3(d),
      bevelSize: R3(opts.bevelSize ?? Math.min(0.015, Math.min(w, h, d) * 0.2)),
      bevelThickness: R3(opts.bevelThickness ?? Math.min(0.015, Math.min(w, h, d) * 0.2)),
      bevelSegments: opts.bevelSegments ?? 2,
      centerZ: true,
    },
  };
}

function makeBeamBetween(id, name, p1, p2, thickness, depth, opts = {}) {
  const v1 = new THREE.Vector3(p1[0], p1[1], p1[2]);
  const v2 = new THREE.Vector3(p2[0], p2[1], p2[2]);
  const delta = new THREE.Vector3().subVectors(v2, v1);
  const len = Math.max(0.02, delta.length());
  const dir = delta.clone().divideScalar(len);
  const quat = new THREE.Quaternion().setFromUnitVectors(UP, dir);
  const euler = new THREE.Euler().setFromQuaternion(quat, 'XYZ');

  const slot = opts.materialSlot ?? 'wood';
  const color = opts.colorOverride ?? defaultColorForSlot(slot);

  return {
    id,
    name,
    type: 'custom_extrude',
    category: opts.category ?? 'trim',
    minDetail: opts.minDetail ?? 15,
    groupId: opts.groupId ?? 'timber',
    position: [R3(p1[0]), R3(p1[1]), R3(p1[2])],
    rotation: [R3(euler.x), R3(euler.y), R3(euler.z)],
    scale: [1, 1, 1],
    materialSlot: slot,
    ...(color ? { colorOverride: color } : {}),
    params: {
      points: [
        [R3(-thickness / 2), 0],
        [R3(thickness / 2), 0],
        [R3(thickness / 2), R3(len)],
        [R3(-thickness / 2), R3(len)],
      ],
      depth: R3(depth),
      bevelSize: R3(Math.min(0.014, thickness * 0.2)),
      bevelThickness: R3(Math.min(0.014, depth * 0.2)),
      bevelSegments: 2,
      centerZ: true,
    },
  };
}

function makePolylineBeam(idPrefix, label, pts, thickness, depth, opts = {}) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    out.push(
      makeBeamBetween(
        `${idPrefix}-${i + 1}`,
        `${label} ${i + 1}`,
        pts[i],
        pts[i + 1],
        thickness,
        depth,
        opts,
      ),
    );
  }
  return out;
}

function makeLathe(id, name, pos, profile, opts = {}) {
  const slot = opts.materialSlot ?? 'stone';
  const color = opts.colorOverride ?? defaultColorForSlot(slot);
  return {
    id,
    name,
    type: 'custom_lathe',
    category: opts.category ?? 'structure',
    minDetail: opts.minDetail ?? 0,
    groupId: opts.groupId ?? 'hall',
    position: pos.map(R3),
    rotation: (opts.rotation ?? [0, 0, 0]).map(R3),
    scale: (opts.scale ?? [1, 1, 1]).map(R3),
    materialSlot: slot,
    ...(color ? { colorOverride: color } : {}),
    params: {
      profile: profile.map(([rx, ry]) => [R3(rx), R3(ry)]),
      segments: opts.segments ?? 20,
      flatShaded: Boolean(opts.flatShaded),
    },
  };
}

function makeArchedExtrude(id, name, pos, w, h, depth, opts = {}) {
  const hw = w / 2;
  const springY = h * 0.56;
  const segs = 10;
  const pts = [
    [-hw, 0],
    [hw, 0],
    [hw, springY],
  ];
  for (let i = 1; i <= segs; i++) {
    const a = (i / segs) * Math.PI;
    pts.push([Math.cos(a) * hw, springY + Math.sin(a) * (h - springY)]);
  }
  const slot = opts.materialSlot ?? 'wood';
  const color = opts.colorOverride ?? defaultColorForSlot(slot);
  return {
    id,
    name,
    type: 'custom_extrude',
    category: opts.category ?? 'opening',
    minDetail: opts.minDetail ?? 0,
    groupId: opts.groupId ?? 'porch',
    position: pos.map(R3),
    rotation: (opts.rotation ?? [0, 0, 0]).map(R3),
    scale: [1, 1, 1],
    materialSlot: slot,
    ...(color ? { colorOverride: color } : {}),
    params: {
      points: pts.map(([px, py]) => [R3(px), R3(py)]),
      depth: R3(depth),
      bevelSize: R3(opts.bevelSize ?? 0.012),
      bevelThickness: R3(opts.bevelThickness ?? 0.012),
      bevelSegments: 2,
      centerZ: true,
    },
  };
}

function buildTimberBelfryBlueprint() {
  const elements = [];

  // ==========================================================================
  // 1. COURTYARD TURF, ORGANIC SANDY PATH & ROUNDED STEPPING STONES
  // ==========================================================================
  elements.push(
    makeLathe(
      'courtyard-grass-disc',
      'Courtyard Grass Disc',
      [0, 0, 0],
      [
        [0.01, 0],
        [2.78, 0],
        [2.82, 0.05],
        [2.76, 0.115],
        [0.01, 0.115],
      ],
      { groupId: 'ground', materialSlot: 'grass', colorOverride: '#74a942', segments: 36 },
    ),
  );
  // Smaller organic sandy courtyard path (leaves lush wide green grass ring around inner wall!)
  elements.push(
    makeLathe(
      'courtyard-dirt-front',
      'Courtyard Sandy Path',
      [0.0, 0.018, 1.38],
      [
        [0.01, 0],
        [1.18, 0],
        [1.20, 0.088],
        [1.06, 0.105],
        [0.01, 0.105],
      ],
      { groupId: 'ground', materialSlot: 'accent', colorOverride: '#c8a679', segments: 24, scale: [1.18, 1.0, 0.86] },
    ),
  );
  elements.push(
    makeLathe(
      'courtyard-dirt-well',
      'Well Ground Patch',
      [-1.78, 0.016, 0.42],
      [
        [0.01, 0],
        [0.86, 0],
        [0.88, 0.086],
        [0.74, 0.102],
        [0.01, 0.102],
      ],
      { groupId: 'ground', materialSlot: 'accent', colorOverride: '#c8a679', segments: 20, scale: [1.1, 1.0, 0.9] },
    ),
  );
  elements.push(
    makeLathe(
      'courtyard-dirt-deck',
      'Deck Stair Ground Patch',
      [1.46, 0.016, 0.62],
      [
        [0.01, 0],
        [0.82, 0],
        [0.84, 0.086],
        [0.70, 0.102],
        [0.01, 0.102],
      ],
      { groupId: 'ground', materialSlot: 'accent', colorOverride: '#c8a679', segments: 20, scale: [1.05, 1.0, 0.95] },
    ),
  );
  // Flat rounded stepping stones leading from front gate steps straight to porch steps (TOP VIEW!)
  const cobbles = [
    [-0.18, 2.24, 0.28, 0.22, 0.22],
    [0.22, 2.12, 0.26, 0.21, -0.32],
    [-0.02, 1.84, 0.30, 0.23, 0.14],
    [-0.26, 1.56, 0.24, 0.20, 0.44],
    [0.24, 1.52, 0.25, 0.20, -0.18],
    [-1.44, 1.24, 0.22, 0.18, 0.28],
    [-1.78, 0.98, 0.20, 0.16, -0.36],
  ];
  cobbles.forEach(([sx, sz, sw, sd, rot], idx) => {
    elements.push(
      makeBox(`stepping-stone-${idx + 1}`, `Stepping Stone ${idx + 1}`, [sx, 0.095, sz], sw, 0.048, sd, {
        groupId: 'ground',
        category: 'prop',
        minDetail: 30,
        materialSlot: 'stone',
        colorOverride: '#9ba2ab',
        rotation: [0, rot, 0],
        bevelSize: 0.022,
        bevelThickness: 0.018,
      }),
    );
  });

  // ==========================================================================
  // 2. CIRCULAR STONE & TIMBER PERIMETER RING WALL (OPEN FRONT GATE)
  // ==========================================================================
  const wallR = 2.74;
  const gateHalfAngle = 0.235;
  elements.push({
    id: 'ring-wall-stone',
    name: 'Circular Ashlar Stone Ring Wall',
    type: 'curved_arcade_ring',
    category: 'structure',
    minDetail: 0,
    groupId: 'perimeter',
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'stone',
    colorOverride: '#8f96a0',
    params: {
      radius: wallR,
      height: 0.72,
      thickness: 0.28,
      archCount: 16,
      arcStart: gateHalfAngle,
      arcAngle: Math.PI * 2 - gateHalfAngle * 2,
      archStyle: 'rect',
      archWidthRatio: 0.56,
      archHeightRatio: 0.55,
      recessDepth: 0.038,
      openThrough: false,
      backingColor: '#787e88',
      archTrimSlot: 'stone',
      archTrimColor: '#989fa8',
      pilasters: false,
      plinthHeight: 0.16,
      corniceHeight: 0.04,
      crenellations: false,
    },
  });

  // Smooth 20-segment chamfered timber coping rail atop stone ring wall
  const railSegs = 20;
  const totalArc = Math.PI * 2 - gateHalfAngle * 2;
  for (let i = 0; i < railSegs; i++) {
    const a0 = gateHalfAngle + (i / railSegs) * totalArc;
    const a1 = gateHalfAngle + ((i + 1) / railSegs) * totalArc;
    const midA = (a0 + a1) * 0.5;
    const segLen = 2 * (wallR - 0.12) * Math.sin((a1 - a0) * 0.5) + 0.09;
    elements.push(
      makeBox(
        `ring-wall-rail-${i + 1}`,
        `Ring Wall Timber Rail ${i + 1}`,
        [Math.sin(midA) * (wallR - 0.12), 0.70, Math.cos(midA) * (wallR - 0.12)],
        segLen,
        0.105,
        0.34,
        {
          groupId: 'perimeter',
          category: 'structure',
          minDetail: 0,
          materialSlot: 'wood',
          colorOverride: '#9e6f49',
          rotation: [0, midA, 0],
          bevelSize: 0.028,
          bevelThickness: 0.028,
        },
      ),
    );
  }

  // 6 Tall Stone Piers with Overhanging Pyramidal Slate Caps
  const bigPierAngles = [
    gateHalfAngle + 0.04,
    Math.PI * 2 - gateHalfAngle - 0.04,
    Math.PI * 0.50,
    Math.PI * 1.50,
    Math.PI * 0.84,
    Math.PI * 1.16,
  ];
  bigPierAngles.forEach((ang, idx) => {
    const px = Math.sin(ang) * (wallR - 0.05);
    const pz = Math.cos(ang) * (wallR - 0.05);
    elements.push(
      makeBox(`ring-pier-base-${idx + 1}`, `Stone Pier Base ${idx + 1}`, [px, 0, pz], 0.50, 0.24, 0.50, {
        groupId: 'perimeter',
        category: 'structure',
        materialSlot: 'stone',
        colorOverride: STONE_DARK_HEX,
        rotation: [0, ang, 0],
      }),
    );
    elements.push(
      makeBox(`ring-pier-shaft-${idx + 1}`, `Stone Pier Shaft ${idx + 1}`, [px, 0.22, pz], 0.42, 0.72, 0.42, {
        groupId: 'perimeter',
        category: 'structure',
        materialSlot: 'stone',
        colorOverride: STONE_HEX,
        rotation: [0, ang, 0],
      }),
    );
    elements.push(
      makeBox(`ring-pier-collar-${idx + 1}`, `Stone Pier Collar ${idx + 1}`, [px, 0.90, pz], 0.48, 0.08, 0.48, {
        groupId: 'perimeter',
        category: 'trim',
        materialSlot: 'stone',
        colorOverride: STONE_CAP_HEX,
        rotation: [0, ang, 0],
      }),
    );
    elements.push(
      makeLathe(
        `ring-pier-cap-${idx + 1}`,
        `Stone Pier Cap ${idx + 1}`,
        [px, 0.975, pz],
        [
          [0.01, 0],
          [0.37, 0],
          [0.01, 0.24],
        ],
        {
          groupId: 'perimeter',
          category: 'trim',
          materialSlot: 'stone',
          colorOverride: '#a9b1bc',
          segments: 4,
          flatShaded: true,
          rotation: [0, ang + Math.PI / 4, 0],
        },
      ),
    );
  });

  // 11 Timber Buttress Posts with Square Slate Caps
  const smallPostAngles = [
    0.59, 0.98, 1.28,
    1.94, 2.29,
    Math.PI,
    Math.PI * 2 - 2.29, Math.PI * 2 - 1.94,
    Math.PI * 2 - 1.28, Math.PI * 2 - 0.98, Math.PI * 2 - 0.59,
  ];
  smallPostAngles.forEach((ang, idx) => {
    const px = Math.sin(ang) * (wallR - 0.08);
    const pz = Math.cos(ang) * (wallR - 0.08);
    elements.push(
      makeBox(`ring-post-${idx + 1}`, `Timber Wall Post ${idx + 1}`, [px, 0.0, pz], 0.16, 0.80, 0.36, {
        groupId: 'perimeter',
        category: 'trim',
        minDetail: 20,
        materialSlot: 'wood',
        colorOverride: WOOD_DARK_HEX,
        rotation: [0, ang, 0],
      }),
    );
    elements.push(
      makeBox(`ring-post-cap-${idx + 1}`, `Wall Post Slate Cap ${idx + 1}`, [px, 0.78, pz], 0.28, 0.10, 0.34, {
        groupId: 'perimeter',
        category: 'trim',
        minDetail: 25,
        materialSlot: 'stone',
        colorOverride: STONE_CAP_HEX,
        rotation: [0, ang, 0],
      }),
    );
  });

  // Front Gate Wide Stone Steps descending outward
  elements.push({
    id: 'front-gate-steps',
    name: 'Front Gate Stone Steps',
    type: 'stone_stairs',
    category: 'opening',
    minDetail: 0,
    groupId: 'perimeter',
    position: [0, 0, 2.86],
    rotation: [0, Math.PI, 0],
    scale: [1, 1, 1],
    materialSlot: 'stone',
    colorOverride: STONE_HEX,
    params: {
      width: 1.12,
      height: 0.20,
      depth: 0.70,
      steps: 4,
      cheekWalls: true,
      cheekWidth: 0.15,
      topLandingDepth: 0.18,
    },
  });

  // ==========================================================================
  // 3. MAIN HALF-TIMBERED HALL (FULL 4-SIDE TIMBERING & GABLE QUEEN-BRACES!)
  // ==========================================================================
  const hallX = -0.15;
  const hallZ = -1.16;
  const hallW = 3.06;
  const hallD = 1.66;
  const plinthH = 0.42;
  const hallWallH = 1.06;

  elements.push({
    id: 'hall-stone-plinth',
    name: 'Hall Ashlar Stone Plinth',
    type: 'masonry_base',
    category: 'structure',
    minDetail: 0,
    groupId: 'hall',
    position: [hallX, 0.08, hallZ],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'stone',
    colorOverride: '#8b929c',
    params: {
      width: hallW + 0.12,
      depth: hallD + 0.12,
      height: plinthH,
      blockSize: 0.34,
      coping: true,
      grassInset: false,
      grassTufts: false,
      seed: 3,
    },
  });

  elements.push({
    id: 'hall-plaster-walls',
    name: 'Hall Half-Timbered Plaster Walls',
    type: 'facade_wall',
    category: 'structure',
    minDetail: 0,
    groupId: 'hall',
    position: [hallX, plinthH + 0.06, hallZ],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'wall',
    colorOverride: PLASTER_HEX,
    params: {
      width: hallW,
      height: hallWallH,
      depth: hallD,
      wallThickness: 0.20,
      quoins: false,
      plinthHeight: 0.06,
      cornice: true,
      corniceHeight: 0.06,
      bevelSize: 0.025,
      openings: {
        front: [
          {
            rowY: 0.28,
            count: 1,
            width: 0.32,
            height: 0.44,
            style: 'arched',
            offsetX: 0.92,
            glowing: false,
            glassColor: '#4c5260',
            frameMaterial: 'wood',
          },
        ],
      },
      doors: {
        right: [
          {
            offsetX: 0.08,
            width: 0.44,
            height: 0.74,
            style: 'rect',
            doubleDoor: false,
            hasKeystone: false,
            material: 'wood',
            frameMaterial: 'wood',
          },
        ],
      },
    },
  });

  const wallBotY = plinthH + 0.06;
  const wallTopY = wallBotY + hallWallH;
  const roofH = 1.44;
  const ridgeY = wallTopY + roofH - 0.03;

  // Front & Rear wall framing + diagonal braces
  for (const [sideLabel, fz] of [
    ['front', hallZ + hallD / 2 + 0.02],
    ['rear', hallZ - hallD / 2 - 0.02],
  ]) {
    elements.push(makeBox(`hall-sill-${sideLabel}`, `Hall Sill ${sideLabel}`, [hallX, wallBotY, fz], hallW + 0.10, 0.085, 0.085, { groupId: 'hall', colorOverride: WOOD_DARK_HEX }));
    elements.push(makeBox(`hall-plate-${sideLabel}`, `Hall Plate ${sideLabel}`, [hallX, wallTopY - 0.06, fz], hallW + 0.14, 0.095, 0.11, { groupId: 'hall', colorOverride: WOOD_HEX }));
    for (const [i, ox] of [-hallW / 2, -0.52, 0.48, hallW / 2].entries()) {
      elements.push(makeBox(`hall-post-${sideLabel}-${i}`, `Hall Post ${sideLabel} ${i}`, [hallX + ox, wallBotY, fz], 0.11, hallWallH, 0.095, { groupId: 'hall', colorOverride: WOOD_DARK_HEX }));
    }
    if (sideLabel === 'rear') {
      elements.push(makeBeamBetween('hall-brace-rear-r', 'Rear Diagonal Brace R', [hallX + 0.48, wallBotY + 0.06, fz], [hallX + hallW / 2 - 0.04, wallTopY - 0.06, fz], 0.08, 0.075, { groupId: 'hall', colorOverride: WOOD_HEX }));
      elements.push(makeBeamBetween('hall-brace-rear-l', 'Rear Diagonal Brace L', [hallX - hallW / 2 + 0.04, wallBotY + 0.06, fz], [hallX - 0.52, wallTopY - 0.06, fz], 0.075, 0.07, { groupId: 'hall', colorOverride: WOOD_HEX }));
    }
  }

  // Steep Cobalt-Blue Shingled Pitched Roof (`ridgeAxis: 'x'`)
  elements.push({
    id: 'hall-main-roof',
    name: 'Main Cobalt Shingled Roof',
    type: 'pitched_roof',
    category: 'structure',
    minDetail: 0,
    groupId: 'hall',
    position: [hallX, wallTopY - 0.02, hallZ],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'roof',
    colorOverride: ROOF_HEX,
    params: {
      width: hallW + 0.16,
      depth: hallD + 0.18,
      height: roofH,
      overhang: 0.18,
      ridgeAxis: 'x',
      steppedGable: false,
      shingles: true,
      shingleRows: 7,
      ridgeCap: false,
      endFinials: false,
      gableMaterial: 'wall',
    },
  });

  // RICH HALF-TIMBERED GABLE ENDS (flush proud outside pitched_roof outer face = hallW/2 + 0.08 + 0.025!)
  for (const [sLabel, sign] of [
    ['right', 1],
    ['left', -1],
  ]) {
    const wallFx = hallX + sign * (hallW / 2 + 0.025);
    const gx = hallX + sign * (hallW / 2 + 0.115);
    const eaveX = hallX + sign * (hallW / 2 + 0.24);
    // Horizontal lower sill & lower side posts on the lower wall body
    elements.push(makeBox(`hall-g-sill-${sLabel}`, `Gable Sill ${sLabel}`, [wallFx, wallBotY, hallZ], 0.09, 0.085, hallD + 0.08, { groupId: 'hall', colorOverride: WOOD_DARK_HEX }));
    elements.push(makeBox(`hall-g-post-l-${sLabel}`, `Gable Post L ${sLabel}`, [wallFx, wallBotY, hallZ - hallD * 0.24], 0.085, hallWallH, 0.09, { groupId: 'hall', colorOverride: WOOD_DARK_HEX }));
    elements.push(makeBox(`hall-g-post-r-${sLabel}`, `Gable Post R ${sLabel}`, [wallFx, wallBotY, hallZ + hallD * 0.24], 0.085, hallWallH, 0.09, { groupId: 'hall', colorOverride: WOOD_DARK_HEX }));
    // Heavy upper tie-beam & center vertical king-post proudly on the outer gable face!
    elements.push(makeBox(`hall-g-tie-${sLabel}`, `Gable Tie Beam ${sLabel}`, [gx, wallTopY - 0.04, hallZ], 0.10, 0.10, hallD + 0.26, { groupId: 'hall', colorOverride: WOOD_HEX }));
    elements.push(makeBox(`hall-g-king-${sLabel}`, `Gable King Post ${sLabel}`, [gx, wallTopY, hallZ], 0.095, roofH + 0.02, 0.115, { groupId: 'hall', colorOverride: WOOD_DARK_HEX }));
    // Sweeping curved diagonal queen-braces fanning from center tie-beam outward to rafters!
    for (const sz of [-1, 1]) {
      elements.push(...makePolylineBeam(
        `hall-g-brace-${sLabel}-${sz}`,
        `Gable Queen Brace ${sLabel}`,
        [
          [gx + sign * 0.015, wallTopY + 0.04, hallZ + sz * 0.04],
          [gx + sign * 0.015, wallTopY + roofH * 0.28, hallZ + sz * 0.36],
          [gx + sign * 0.015, wallTopY + roofH * 0.56, hallZ + sz * 0.50],
        ],
        0.08,
        0.085,
        { groupId: 'hall', colorOverride: WOOD_HEX },
      ));
      elements.push(makeBeamBetween(`hall-g-lowbr-${sLabel}-${sz}`, `Gable Low Brace ${sLabel}`, [wallFx, wallBotY + 0.08, hallZ + sz * (hallD * 0.45)], [wallFx, wallTopY - 0.04, hallZ + sz * (hallD * 0.22)], 0.072, 0.075, { groupId: 'hall', colorOverride: WOOD_HEX }));
      // Bold overhanging timber gable bargeboards capping the blue roof edge!
      elements.push(makeBeamBetween(`hall-g-barge-${sLabel}-${sz}`, `Gable Bargeboard ${sLabel}`, [eaveX, wallTopY - 0.14, hallZ + sz * (hallD / 2 + 0.26)], [eaveX, ridgeY + 0.07, hallZ], 0.115, 0.13, { groupId: 'hall', colorOverride: WOOD_HEX }));
    }
    elements.push(makeBox(`hall-g-peak-${sLabel}`, `Gable Peak Block ${sLabel}`, [eaveX, ridgeY - 0.02, hallZ], 0.18, 0.18, 0.21, { groupId: 'hall', colorOverride: WOOD_LIGHT_HEX }));
  }

  // Bowed upturned timber ridge beam + 2 gray stone clasps + right curly scroll hook!
  elements.push(makeBox('hall-ridge-center', 'Hall Timber Ridge Beam', [hallX, ridgeY - 0.05, hallZ], hallW + 0.26, 0.115, 0.19, { groupId: 'hall', colorOverride: WOOD_HEX }));
  elements.push(makeBeamBetween('hall-ridge-flare-l', 'Ridge Flare Left', [hallX - hallW / 2 - 0.04, ridgeY + 0.01, hallZ], [hallX - hallW / 2 - 0.48, ridgeY + 0.16, hallZ], 0.115, 0.18, { groupId: 'hall', colorOverride: WOOD_HEX }));
  elements.push(makeBeamBetween('hall-ridge-flare-r', 'Ridge Flare Right', [hallX + hallW / 2 + 0.04, ridgeY + 0.01, hallZ], [hallX + hallW / 2 + 0.50, ridgeY + 0.17, hallZ], 0.115, 0.18, { groupId: 'hall', colorOverride: WOOD_HEX }));
  for (const [idx, ox] of [-0.36, 0.72].entries()) {
    elements.push(makeBox(`hall-ridge-cap-${idx + 1}`, `Ridge Stone Clasp ${idx + 1}`, [hallX + ox, ridgeY - 0.06, hallZ], 0.23, 0.17, 0.27, { groupId: 'hall', materialSlot: 'stone', colorOverride: '#9ba3ae' }));
  }
  elements.push(...makePolylineBeam(
    'hall-ridge-scroll',
    'Ridge Scroll Hook',
    [
      [hallX + hallW / 2 + 0.36, ridgeY + 0.06, hallZ],
      [hallX + hallW / 2 + 0.56, ridgeY - 0.16, hallZ],
      [hallX + hallW / 2 + 0.78, ridgeY - 0.06, hallZ],
      [hallX + hallW / 2 + 0.76, ridgeY - 0.24, hallZ],
      [hallX + hallW / 2 + 0.62, ridgeY - 0.20, hallZ],
    ],
    0.056,
    0.068,
    { groupId: 'hall', category: 'prop', minDetail: 45, colorOverride: WOOD_HEX },
  ));
  // Subtle ochre accent replacement shingles (REAR VIEW!)
  elements.push(makeBox('roof-accent-shingle-1', 'Accent Shingle 1', [hallX - 0.58, wallTopY + 0.80, hallZ - 0.54], 0.14, 0.04, 0.12, { groupId: 'hall', category: 'prop', minDetail: 65, materialSlot: 'accent', colorOverride: '#c69354', rotation: [-0.82, 0, 0] }));
  elements.push(makeBox('roof-accent-shingle-2', 'Accent Shingle 2', [hallX + 0.62, wallTopY + 0.46, hallZ - 0.76], 0.16, 0.04, 0.12, { groupId: 'hall', category: 'prop', minDetail: 65, materialSlot: 'accent', colorOverride: '#c69354', rotation: [-0.82, 0, 0] }));

  // ==========================================================================
  // 4. FRONT ARCHED GABLE PORCH & DUAL LANTERNS (`details.png` bottom-right!)
  // ==========================================================================
  const porchW = 1.20;
  const porchD = 1.12;
  const porchZ = 0.06;
  elements.push(makeBox('porch-stone-base', 'Porch Stone Base', [0, 0.08, porchZ], porchW + 0.08, 0.30, porchD + 0.08, { groupId: 'porch', category: 'structure', materialSlot: 'stone', colorOverride: STONE_HEX }));
  elements.push({
    id: 'porch-steps',
    name: 'Front Porch Wooden Steps',
    type: 'stone_stairs',
    category: 'opening',
    minDetail: 0,
    groupId: 'porch',
    position: [0, 0.08, porchZ + porchD / 2 + 0.24],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'wood',
    colorOverride: WOOD_LIGHT_HEX,
    params: { width: 0.78, height: 0.30, depth: 0.46, steps: 3, cheekWalls: true, cheekWidth: 0.08, topLandingDepth: 0.12 },
  });
  elements.push({
    id: 'porch-facade',
    name: 'Front Entrance Gable Body',
    type: 'facade_wall',
    category: 'structure',
    minDetail: 0,
    groupId: 'porch',
    position: [0, 0.36, porchZ - 0.08],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'wall',
    colorOverride: PLASTER_HEX,
    params: {
      width: porchW - 0.06,
      height: 0.96,
      depth: porchD - 0.16,
      wallThickness: 0.18,
      quoins: false,
      plinthHeight: 0.04,
      cornice: true,
      corniceHeight: 0.05,
      bevelSize: 0.022,
      doors: {
        front: [
          {
            offsetX: 0,
            width: 0.56,
            height: 0.78,
            style: 'arched',
            doubleDoor: false,
            hasKeystone: false,
            material: 'wood',
            frameMaterial: 'wood',
          },
        ],
      },
    },
  });
  // True arched wooden plank entrance door + molded arch timber surround + iron straps & ring!
  elements.push(makeArchedExtrude('porch-door-frame', 'Porch Door Arch Surround', [0, 0.36, porchZ + 0.30], 0.64, 0.84, 0.09, { groupId: 'porch', category: 'trim', materialSlot: 'wood', colorOverride: WOOD_HEX }));
  elements.push(makeArchedExtrude('porch-door-arch', 'Porch Arched Wooden Door', [0, 0.38, porchZ + 0.34], 0.52, 0.76, 0.06, { groupId: 'porch', category: 'opening', materialSlot: 'wood', colorOverride: WOOD_DARK_HEX }));
  elements.push(makeBox('porch-door-strap-1', 'Door Iron Strap 1', [0, 0.62, porchZ + 0.38], 0.44, 0.036, 0.03, { groupId: 'porch', category: 'prop', minDetail: 45, materialSlot: 'stone', colorOverride: IRON_HEX }));
  elements.push(makeBox('porch-door-strap-2', 'Door Iron Strap 2', [0, 0.86, porchZ + 0.38], 0.40, 0.036, 0.03, { groupId: 'porch', category: 'prop', minDetail: 45, materialSlot: 'stone', colorOverride: IRON_HEX }));
  // Gold knocker ring
  elements.push(makeBox('porch-door-ring', 'Door Knock Ring', [0.10, 0.73, porchZ + 0.39], 0.06, 0.06, 0.03, { groupId: 'porch', category: 'prop', minDetail: 50, materialSlot: 'gold', colorOverride: '#d8a648' }));

  // Chunky Porch Corner Posts on Tapered Stone Boots + Hanging Glowing Arm Lanterns!
  for (const [side, sx] of [
    ['l', -porchW / 2 + 0.08],
    ['r', porchW / 2 - 0.08],
  ]) {
    elements.push(makeBox(`porch-boot-${side}`, `Porch Stone Boot ${side}`, [sx, 0.08, porchZ + porchD / 2 - 0.08], 0.25, 0.32, 0.25, { groupId: 'porch', category: 'structure', materialSlot: 'stone', colorOverride: STONE_DARK_HEX }));
    elements.push(makeBox(`porch-post-${side}`, `Porch Timber Post ${side}`, [sx, 0.38, porchZ + porchD / 2 - 0.08], 0.145, 0.96, 0.145, { groupId: 'porch', category: 'structure', materialSlot: 'wood', colorOverride: WOOD_HEX }));
    // Hanging iron arm + lantern outside porch front
    const lx = sx * 1.04;
    const lz = porchZ + porchD / 2 + 0.14;
    elements.push(makeBox(`porch-lan-arm-${side}`, `Lantern Bracket ${side}`, [lx, 1.18, lz - 0.08], 0.04, 0.04, 0.22, { groupId: 'porch', category: 'prop', minDetail: 35, materialSlot: 'stone', colorOverride: IRON_HEX }));
    elements.push({
      id: `porch-lantern-${side}`,
      name: `Porch Lantern ${side}`,
      type: 'prop',
      category: 'prop',
      minDetail: 35,
      groupId: 'porch',
      position: [lx, 0.86, lz],
      rotation: [0, 0, 0],
      scale: [0.58, 0.58, 0.58],
      materialSlot: 'glass',
      params: { variant: 'lamp', scale: 0.72 },
    });
  }

  elements.push({
    id: 'porch-gable-roof',
    name: 'Entrance Gable Blue Roof',
    type: 'pitched_roof',
    category: 'structure',
    minDetail: 0,
    groupId: 'porch',
    position: [0, 1.30, porchZ + 0.02],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'roof',
    colorOverride: ROOF_HEX,
    params: {
      width: porchW + 0.14,
      depth: porchD + 0.28,
      height: 1.08,
      overhang: 0.14,
      ridgeAxis: 'z',
      steppedGable: false,
      shingles: true,
      shingleRows: 6,
      ridgeCap: true,
      endFinials: false,
      gableMaterial: 'wall',
    },
  });
  // RICH FRONT PORCH GABLE TIMBERING (flush proud outside porch pitched_roof gable face = porchZ + 0.02 + 0.70 + 0.025 = 0.805!)
  const gableFaceZ = porchZ + 0.02 + (porchD + 0.28) / 2 + 0.015;
  const bargeZ = gableFaceZ + 0.065;
  elements.push(makeBox('porch-upper-beam', 'Porch Cross Beam', [0, 1.28, gableFaceZ - 0.01], porchW + 0.12, 0.10, 0.12, { groupId: 'porch', colorOverride: WOOD_HEX }));
  elements.push(makeBox('porch-gable-king', 'Porch Gable Center Post', [0, 1.36, gableFaceZ + 0.01], 0.085, 0.96, 0.085, { groupId: 'porch', colorOverride: WOOD_DARK_HEX }));
  for (const sx of [-1, 1]) {
    elements.push(makeBeamBetween(`porch-g-strut-${sx}`, 'Porch Gable Strut', [sx * 0.28, 1.34, gableFaceZ + 0.01], [sx * 0.42, 1.72, gableFaceZ + 0.01], 0.068, 0.075, { groupId: 'porch', colorOverride: WOOD_HEX }));
    elements.push(makeBeamBetween(`porch-barge-${sx}`, 'Porch Bargeboard', [sx * (porchW / 2 + 0.13), 1.26, bargeZ], [0, 2.40, bargeZ], 0.105, 0.12, { groupId: 'porch', colorOverride: WOOD_HEX }));
  }
  elements.push(makeArchedExtrude('porch-gable-win-frame', 'Porch Gable Window Frame', [0, 1.54, gableFaceZ + 0.025], 0.34, 0.44, 0.07, { groupId: 'porch', category: 'trim', minDetail: 20, materialSlot: 'wood', colorOverride: WOOD_DARK_HEX }));
  elements.push(makeArchedExtrude('porch-gable-win-glass', 'Porch Gable Window Pane', [0, 1.58, gableFaceZ + 0.05], 0.24, 0.35, 0.05, { groupId: 'porch', category: 'opening', minDetail: 20, materialSlot: 'glass', colorOverride: '#5a5058' }));
  elements.push(makeBox('porch-gable-win-mull-v', 'Window Mullion V', [0, 1.58, gableFaceZ + 0.075], 0.028, 0.34, 0.03, { groupId: 'porch', category: 'trim', minDetail: 30, materialSlot: 'wood', colorOverride: WOOD_DARK_HEX }));
  elements.push(makeBox('porch-gable-win-mull-h', 'Window Mullion H', [0, 1.74, gableFaceZ + 0.075], 0.24, 0.028, 0.03, { groupId: 'porch', category: 'trim', minDetail: 30, materialSlot: 'wood', colorOverride: WOOD_DARK_HEX }));
  elements.push(makeBox('porch-peak-cap', 'Porch Ridge Cap Block', [0, 2.32, bargeZ - 0.02], 0.19, 0.16, 0.24, { groupId: 'porch', materialSlot: 'wood', colorOverride: WOOD_LIGHT_HEX }));

  // Front-Right Cobalt Roof Dormer (snug on main hall roof!)
  elements.push({
    id: 'front-right-dormer',
    name: 'Front-Right Roof Dormer',
    type: 'dormer',
    category: 'trim',
    minDetail: 30,
    groupId: 'hall',
    position: [0.78, 1.88, -0.56],
    rotation: [0, 0, 0],
    scale: [1.05, 1.08, 1.05],
    materialSlot: 'roof',
    colorOverride: ROOF_HEX,
    params: {
      width: 0.54,
      height: 0.62,
      depth: 0.68,
      roofPitch: 0.42,
      windowStyle: 'arched',
      finial: false,
      glowing: false,
    },
  });

  // ==========================================================================
  // 5. RIGHT ELEVATED TIMBER BALCONY DECK & STAIRCASE
  // ==========================================================================
  const deckX = 1.74;
  const deckZ = -0.92;
  const deckW = 0.72;
  const deckD = 1.44;
  const deckY = 0.88;
  for (const [label, px, pz] of [
    ['fl', deckX - deckW * 0.4, deckZ + deckD * 0.42],
    ['fr', deckX + deckW * 0.4, deckZ + deckD * 0.42],
    ['rl', deckX - deckW * 0.4, deckZ - deckD * 0.42],
    ['rr', deckX + deckW * 0.4, deckZ - deckD * 0.42],
  ]) {
    elements.push(makeBox(`deck-boot-${label}`, `Deck Stone Boot ${label}`, [px, 0.08, pz], 0.19, 0.20, 0.19, { groupId: 'deck', materialSlot: 'stone', colorOverride: STONE_DARK_HEX }));
    elements.push(makeBox(`deck-post-${label}`, `Deck Support Post ${label}`, [px, 0.26, pz], 0.11, deckY + 0.42 - 0.26, 0.11, { groupId: 'deck', materialSlot: 'wood', colorOverride: WOOD_DARK_HEX }));
  }
  elements.push(makeBox('deck-floor', 'Timber Balcony Deck', [deckX, deckY - 0.06, deckZ], deckW + 0.08, 0.10, deckD + 0.08, { groupId: 'deck', category: 'structure', materialSlot: 'wood', colorOverride: WOOD_LIGHT_HEX }));
  elements.push(makeBox('deck-rail-r', 'Deck Outer Rail', [deckX + deckW * 0.4, deckY + 0.36, deckZ], 0.085, 0.075, deckD - 0.06, { groupId: 'deck', category: 'trim', minDetail: 25, colorOverride: WOOD_HEX }));
  elements.push(makeBeamBetween('deck-xr-1', 'Deck X-Brace 1', [deckX + deckW * 0.4, deckY + 0.04, deckZ - deckD * 0.38], [deckX + deckW * 0.4, deckY + 0.38, deckZ + deckD * 0.38], 0.058, 0.058, { groupId: 'deck', minDetail: 35, colorOverride: WOOD_HEX }));
  elements.push(makeBeamBetween('deck-xr-2', 'Deck X-Brace 2', [deckX + deckW * 0.4, deckY + 0.04, deckZ + deckD * 0.38], [deckX + deckW * 0.4, deckY + 0.38, deckZ - deckD * 0.38], 0.058, 0.058, { groupId: 'deck', minDetail: 35, colorOverride: WOOD_HEX }));
  elements.push(makeBox('deck-rail-b', 'Deck Rear Rail', [deckX, deckY + 0.36, deckZ - deckD * 0.42], deckW - 0.04, 0.075, 0.085, { groupId: 'deck', category: 'trim', minDetail: 25, colorOverride: WOOD_HEX }));
  elements.push(makeBeamBetween('deck-xb-1', 'Deck Rear X 1', [deckX - deckW * 0.38, deckY + 0.04, deckZ - deckD * 0.42], [deckX + deckW * 0.38, deckY + 0.38, deckZ - deckD * 0.42], 0.052, 0.052, { groupId: 'deck', minDetail: 35, colorOverride: WOOD_HEX }));
  elements.push(makeBeamBetween('deck-xb-2', 'Deck Rear X 2', [deckX + deckW * 0.38, deckY + 0.04, deckZ - deckD * 0.42], [deckX - deckW * 0.38, deckY + 0.38, deckZ - deckD * 0.42], 0.052, 0.052, { groupId: 'deck', minDetail: 35, colorOverride: WOOD_HEX }));
  const stTopZ = deckZ + deckD * 0.44;
  const stBotZ = stTopZ + 0.72;
  for (const [side, sx] of [
    ['l', deckX - 0.22],
    ['r', deckX + 0.22],
  ]) {
    elements.push(makeBeamBetween(`deck-stringer-${side}`, `Deck Stair Stringer ${side}`, [sx, 0.08, stBotZ], [sx, deckY, stTopZ], 0.07, 0.085, { groupId: 'deck', category: 'structure', minDetail: 15, colorOverride: WOOD_DARK_HEX }));
  }
  for (let s = 1; s <= 5; s++) {
    const t = s / 6;
    const ty = 0.08 + t * (deckY - 0.08);
    const tz = stBotZ + t * (stTopZ - stBotZ);
    elements.push(makeBox(`deck-tread-${s}`, `Deck Stair Tread ${s}`, [deckX, ty - 0.02, tz], 0.48, 0.048, 0.13, { groupId: 'deck', category: 'structure', minDetail: 15, colorOverride: WOOD_LIGHT_HEX }));
  }

  // ==========================================================================
  // 6. HERO TALL OPEN TIMBER BELFRY WATCHTOWER (SWEEPING CURVED PAGODA SPIRE!)
  // ==========================================================================
  const bx = -1.20;
  const bz = -0.58;
  const baseW = 0.86;
  const shaftW = 0.70;
  const cageW = 0.86;
  const shaftTopY = 2.68;
  const floorY = 3.08;
  const cageTopY = 4.08;
  const peakY = 5.26;

  elements.push({
    id: 'belfry-stone-plinth',
    name: 'Belfry Stone Foundation',
    type: 'masonry_base',
    category: 'structure',
    minDetail: 0,
    groupId: 'belfry',
    position: [bx, 0.08, bz],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'stone',
    colorOverride: '#8b929c',
    params: { width: baseW, depth: baseW, height: 0.38, blockSize: 0.28, coping: true, grassInset: false, grassTufts: false, seed: 11 },
  });

  // Closed Half-Timbered Lower Tower Shaft with bold 3-tier framing + X/V braces on ALL 4 sides!
  elements.push(makeBox('belfry-shaft-plaster', 'Belfry Plaster Shaft', [bx, 0.44, bz], shaftW - 0.06, shaftTopY - 0.44, shaftW - 0.06, { groupId: 'belfry', category: 'structure', materialSlot: 'wall', colorOverride: PLASTER_HEX }));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      elements.push(makeBox(`belfry-shaft-post-${sx}${sz}`, 'Belfry Corner Post', [bx + sx * (shaftW / 2 - 0.03), 0.44, bz + sz * (shaftW / 2 - 0.03)], 0.115, shaftTopY - 0.44, 0.115, { groupId: 'belfry', category: 'structure', colorOverride: WOOD_DARK_HEX }));
    }
  }
  for (const [bIdx, by] of [0.46, 1.18, 1.94, 2.64].entries()) {
    elements.push(makeBox(`belfry-belt-${bIdx}`, `Belfry Belt Beam ${bIdx}`, [bx, by, bz], shaftW + 0.08, 0.095, shaftW + 0.08, { groupId: 'belfry', category: 'structure', colorOverride: WOOD_HEX }));
  }
  // X-braces on middle tier + V-braces on lower & upper tiers across ALL 4 faces!
  for (const face of [
    { a: [-1, 1], b: [1, 1] },
    { a: [-1, -1], b: [1, -1] },
    { a: [1, -1], b: [1, 1] },
    { a: [-1, -1], b: [-1, 1] },
  ]) {
    const hHalf = shaftW / 2 - 0.01;
    const key = `${face.a.join('')}${face.b.join('')}`;
    // Lower V brace (0.50 -> 1.18)
    const mx = bx + (face.a[0] + face.b[0]) * 0.5 * hHalf;
    const mz = bz + (face.a[1] + face.b[1]) * 0.5 * hHalf;
    elements.push(makeBeamBetween(`belfry-lo-v1-${key}`, 'Belfry Lower V1', [bx + face.a[0] * hHalf, 0.50, bz + face.a[1] * hHalf], [mx, 1.18, mz], 0.06, 0.06, { groupId: 'belfry', minDetail: 25, colorOverride: WOOD_HEX }));
    elements.push(makeBeamBetween(`belfry-lo-v2-${key}`, 'Belfry Lower V2', [bx + face.b[0] * hHalf, 0.50, bz + face.b[1] * hHalf], [mx, 1.18, mz], 0.06, 0.06, { groupId: 'belfry', minDetail: 25, colorOverride: WOOD_HEX }));
    // Middle X brace (1.22 -> 1.94)
    elements.push(makeBeamBetween(`belfry-mid-x1-${key}`, 'Belfry Shaft X1', [bx + face.a[0] * hHalf, 1.24, bz + face.a[1] * hHalf], [bx + face.b[0] * hHalf, 1.94, bz + face.b[1] * hHalf], 0.068, 0.068, { groupId: 'belfry', minDetail: 20, colorOverride: WOOD_HEX }));
    elements.push(makeBeamBetween(`belfry-mid-x2-${key}`, 'Belfry Shaft X2', [bx + face.b[0] * hHalf, 1.24, bz + face.b[1] * hHalf], [bx + face.a[0] * hHalf, 1.94, bz + face.a[1] * hHalf], 0.068, 0.068, { groupId: 'belfry', minDetail: 20, colorOverride: WOOD_HEX }));
    // Upper X brace (1.98 -> 2.64)
    elements.push(makeBeamBetween(`belfry-up-x1-${key}`, 'Belfry Upper X1', [bx + face.a[0] * hHalf, 1.98, bz + face.a[1] * hHalf], [bx + face.b[0] * hHalf, 2.64, bz + face.b[1] * hHalf], 0.062, 0.062, { groupId: 'belfry', minDetail: 20, colorOverride: WOOD_HEX }));
    elements.push(makeBeamBetween(`belfry-up-x2-${key}`, 'Belfry Upper X2', [bx + face.b[0] * hHalf, 1.98, bz + face.b[1] * hHalf], [bx + face.a[0] * hHalf, 2.64, bz + face.a[1] * hHalf], 0.062, 0.062, { groupId: 'belfry', minDetail: 20, colorOverride: WOOD_HEX }));
  }

  // Open Bracketed Belfry Lantern Cage (Y = 2.68 .. 4.08)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      // Sweeping flared corner posts rising up from shaftW -> cageW -> cageTopY
      elements.push(...makePolylineBeam(
        `belfry-corbel-${sx}${sz}`,
        'Belfry Flared Support',
        [
          [bx + sx * (shaftW / 2 - 0.02), shaftTopY, bz + sz * (shaftW / 2 - 0.02)],
          [bx + sx * (cageW / 2 - 0.04), (shaftTopY + floorY) * 0.52, bz + sz * (cageW / 2 - 0.04)],
          [bx + sx * (cageW / 2 - 0.02), floorY + 0.04, bz + sz * (cageW / 2 - 0.02)],
        ],
        0.115,
        0.115,
        { groupId: 'belfry', category: 'structure', colorOverride: WOOD_HEX },
      ));
      elements.push(makeBeamBetween(`belfry-cage-post-${sx}${sz}`, 'Belfry Cage Post', [bx + sx * (cageW / 2 - 0.02), floorY, bz + sz * (cageW / 2 - 0.02)], [bx + sx * (cageW / 2 - 0.02), cageTopY, bz + sz * (cageW / 2 - 0.02)], 0.11, 0.11, { groupId: 'belfry', category: 'structure', colorOverride: WOOD_DARK_HEX }));
    }
  }
  for (const [label, fy, fw] of [
    ['sill', floorY, cageW + 0.14],
    ['top', cageTopY - 0.04, cageW + 0.18],
  ]) {
    for (const sz of [-1, 1]) {
      elements.push(makeBox(`belfry-${label}-z-${sz}`, `Belfry ${label} Beam Z`, [bx, fy, bz + sz * (cageW / 2 - 0.02)], fw, 0.105, 0.115, { groupId: 'belfry', category: 'structure', colorOverride: WOOD_HEX }));
    }
    for (const sx of [-1, 1]) {
      elements.push(makeBox(`belfry-${label}-x-${sx}`, `Belfry ${label} Beam X`, [bx + sx * (cageW / 2 - 0.02), fy, bz], 0.115, 0.105, fw, { groupId: 'belfry', category: 'structure', colorOverride: WOOD_HEX }));
    }
  }
  for (const [lbl, ox, oz] of [
    ['f', 0, cageW / 2 - 0.02],
    ['b', 0, -(cageW / 2 - 0.02)],
    ['r', cageW / 2 - 0.02, 0],
    ['l', -(cageW / 2 - 0.02), 0],
  ]) {
    elements.push(makeBox(`belfry-cage-bar-${lbl}`, `Belfry Mullion ${lbl}`, [bx + ox, floorY + 0.06, bz + oz], 0.065, cageTopY - floorY - 0.08, 0.065, { groupId: 'belfry', minDetail: 30, colorOverride: WOOD_LIGHT_HEX }));
  }

  // Hero Hanging Satin-Gold / Bronze Bell + Clapper Ball!
  elements.push(makeBox('belfry-bell-yoke', 'Bell Yoke Beam', [bx, 3.88, bz], cageW - 0.06, 0.09, 0.11, { groupId: 'belfry', category: 'structure', colorOverride: WOOD_DARK_HEX }));
  elements.push(makeBox('belfry-bell-rod', 'Bell Suspension Rod', [bx, 3.70, bz], 0.045, 0.22, 0.045, { groupId: 'belfry', materialSlot: 'stone', colorOverride: IRON_HEX }));
  elements.push(
    makeLathe(
      'belfry-bronze-bell',
      'Hanging Bronze Bell',
      [bx, 3.40, bz],
      [
        [0.01, 0.0],
        [0.08, 0.02],
        [0.24, 0.045],
        [0.21, 0.11],
        [0.13, 0.26],
        [0.10, 0.34],
        [0.01, 0.36],
      ],
      { groupId: 'belfry', category: 'structure', materialSlot: 'gold', colorOverride: '#e6b44a', segments: 24 },
    ),
  );
  elements.push(
    makeLathe(
      'belfry-bell-clapper',
      'Bell Clapper',
      [bx, 3.34, bz],
      [
        [0.01, 0.0],
        [0.045, 0.04],
        [0.01, 0.08],
      ],
      { groupId: 'belfry', category: 'prop', minDetail: 35, materialSlot: 'gold', colorOverride: '#9c7224', segments: 12 },
    ),
  );

  // Sweeping 3-Segment Concave Curved Pagoda Spire Frame (`Y = 4.02 .. 5.26`, details.png top-left!)
  elements.push(makeBox('belfry-king-post', 'Belfry Spire King Post', [bx, 3.92, bz], 0.095, peakY - 3.92, 0.095, { groupId: 'belfry', category: 'structure', colorOverride: WOOD_DARK_HEX }));
  const midRingW = 0.56;
  for (const sz of [-1, 1]) {
    elements.push(makeBox(`belfry-midring-z-${sz}`, 'Spire Tie Beam Z', [bx, 4.58, bz + sz * (midRingW / 2)], midRingW + 0.08, 0.085, 0.085, { groupId: 'belfry', category: 'structure', colorOverride: WOOD_HEX }));
  }
  for (const sx of [-1, 1]) {
    elements.push(makeBox(`belfry-midring-x-${sx}`, 'Spire Tie Beam X', [bx + sx * (midRingW / 2), 4.58, bz], 0.085, 0.085, midRingW + 0.08, { groupId: 'belfry', category: 'structure', colorOverride: WOOD_HEX }));
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const tipX = bx + sx * 0.72;
      const tipZ = bz + sz * 0.72;
      elements.push(...makePolylineBeam(
        `belfry-rafter-${sx}${sz}`,
        'Spire Curved Rafter',
        [
          [tipX, 4.02, tipZ],
          [bx + sx * 0.52, 4.18, bz + sz * 0.52],
          [bx + sx * 0.31, 4.62, bz + sz * 0.31],
          [bx, peakY - 0.04, bz],
        ],
        0.095,
        0.095,
        { groupId: 'belfry', category: 'structure', colorOverride: WOOD_HEX },
      ));
      elements.push(makeBox(`belfry-eave-cap-${sx}${sz}`, 'Spire Eave Stone Cap', [tipX, 4.01, tipZ], 0.145, 0.09, 0.145, { groupId: 'belfry', category: 'trim', minDetail: 35, materialSlot: 'stone', colorOverride: STONE_CAP_HEX }));
    }
  }

  // ==========================================================================
  // 7. COURTYARD STONE WISHING WELL (EXACT COMPACT PROPORTIONS & ANGLE!)
  // ==========================================================================
  const wx = -2.02;
  const wz = 0.36;
  elements.push(
    makeLathe(
      'well-stone-ring',
      'Wishing Well Stone Basin',
      [wx, 0.08, wz],
      [
        [0.34, 0],
        [0.32, 0.05],
        [0.30, 0.36],
        [0.34, 0.39],
        [0.34, 0.44],
        [0.22, 0.44],
        [0.22, 0.12],
      ],
      { groupId: 'well', category: 'prop', minDetail: 20, materialSlot: 'stone', colorOverride: STONE_HEX, segments: 18 },
    ),
  );
  elements.push(
    makeLathe(
      'well-water-surface',
      'Well Water Surface',
      [wx, 0.34, wz],
      [
        [0.01, 0],
        [0.23, 0],
        [0.23, 0.04],
        [0.01, 0.04],
      ],
      { groupId: 'well', category: 'prop', minDetail: 20, materialSlot: 'glass', colorOverride: '#2b5572', segments: 16 },
    ),
  );
  const wAng = 0.55;
  for (const [s, ox] of [
    ['l', -0.28],
    ['r', 0.28],
  ]) {
    const px = wx + Math.cos(wAng) * ox;
    const pz = wz - Math.sin(wAng) * ox;
    elements.push(makeBox(`well-post-${s}`, `Well Post ${s}`, [px, 0.08, pz], 0.075, 0.84, 0.075, { groupId: 'well', category: 'prop', minDetail: 20, colorOverride: WOOD_DARK_HEX, rotation: [0, wAng, 0] }));
  }
  elements.push(makeBox('well-winch-axle', 'Well Winch Axle', [wx, 0.66, wz], 0.72, 0.05, 0.05, { groupId: 'well', category: 'prop', minDetail: 35, colorOverride: WOOD_DARK_HEX, rotation: [0, wAng, 0] }));
  elements.push(makeBox('well-winch-arm', 'Well Winch Crank', [wx + Math.cos(wAng) * 0.36, 0.56, wz - Math.sin(wAng) * 0.36], 0.04, 0.13, 0.04, { groupId: 'well', category: 'prop', minDetail: 45, colorOverride: WOOD_DARK_HEX, rotation: [0, wAng, 0] }));
  elements.push({
    id: 'well-roof',
    name: 'Wishing Well Wood Roof',
    type: 'pitched_roof',
    category: 'prop',
    minDetail: 20,
    groupId: 'well',
    position: [wx, 0.88, wz],
    rotation: [0, wAng, 0],
    scale: [1, 1, 1],
    materialSlot: 'wood',
    colorOverride: '#a9774d',
    params: { width: 0.72, depth: 0.58, height: 0.34, overhang: 0.07, ridgeAxis: 'x', shingles: true, shingleRows: 3, ridgeCap: true, endFinials: false, gableMaterial: 'wood' },
  });

  // Rear Hanging Lantern
  elements.push({
    id: 'rear-eave-lantern',
    name: 'Rear Hanging Lantern',
    type: 'prop',
    category: 'prop',
    minDetail: 50,
    groupId: 'hall',
    position: [-1.72, 1.18, -1.78],
    rotation: [0, 0, 0],
    scale: [0.55, 0.55, 0.55],
    materialSlot: 'glass',
    params: { variant: 'lamp', scale: 0.72 },
  });

  // Subtle low grassy-edge shrubs with 3D leaf & grass particles!
  const wallMossBushes = [
    ['moss-bush-1', -2.18, 1.24, 0.19, 55, '#689d3c'],
    ['moss-bush-2', -1.42, 2.08, 0.18, 60, '#72a840'],
    ['moss-bush-3', 1.48, 2.04, 0.19, 55, '#689d3c'],
    ['moss-bush-4', 2.24, 0.96, 0.18, 60, '#72a840'],
  ];
  wallMossBushes.forEach(([id, mx, mz, rad, minD, col], idx) => {
    elements.push({
      id,
      name: `Wall Edge Shrub ${idx + 1}`,
      type: 'stylized_bush',
      category: 'foliage',
      minDetail: minD,
      groupId: 'foliage',
      position: [mx, 0.09, mz],
      rotation: [0, 0, 0],
      scale: [1.1, 0.55, 1.1],
      materialSlot: 'grass',
      params: { radius: rad, heightScale: 0.55, color: col, lobes: 4, flowers: false, leafParticles: true, leafDensity: 1.0, grassTufts: true, seed: 41 + idx * 9 },
    });
  });

  return {
    schemaVersion: 1,
    slug: 'timber-belfry',
    name: 'Деревянная Колокольня',
    description:
      'High-precision stylized medieval half-timbered village hall with sweeping curved open timber belfry spire, hanging bronze bell, circular stone & timber courtyard wall, wishing well, elevated balcony deck, full gable timbering, Auto-PBR textures, and 3D grass/leaf particles.',
    footprint: { width: 6, depth: 6 },
    palette: {
      wall: PLASTER_HEX,
      roof: ROOF_HEX,
      trim: '#dfd0b8',
      stone: STONE_HEX,
      wood: WOOD_HEX,
      glass: '#ffbe54',
      crystal: '#88c8ff',
      gold: '#e2b048',
      foliage: '#689d3c',
      grass: '#74a842',
      accent: '#c8a679',
    },
    defaultDetailLevel: 100,
    defaultLighting: {
      sunColor: '#fff4df',
      sunIntensity: 2.22,
      sunAzimuth: -46,
      sunElevation: 48,
      shadowSoftness: 6,
      shadowOpacity: 0.23,
      shadowTint: '#7f789a',
      hemiSkyColor: '#dce8ff',
      hemiGroundColor: '#cfb594',
      hemiIntensity: 0.62,
      fillColor: '#a8a2d4',
      fillIntensity: 0.28,
      aoEnabled: true,
      aoIntensity: 3.1,
      aoRadius: 0.5,
      aoDistanceFalloff: 0.68,
      aoTint: '#595070',
      exposure: 1.05,
      handPaintStrength: 0.65,
      envIntensity: 0.34,
    },
    defaultMaterialOverrides: {
      stone: {
        handPaintBlend: 0.58,
        texture: {
          url: '/api/buildings/timber-belfry/textures/ashlar_stone.png',
          repeat: [1.7, 1.7],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 1.9,
          normalInvertY: false,
          roughnessLevel: 0.88,
          roughnessContrast: 1.05,
          aoStrength: 1.2,
          bumpScale: 0.025,
          tint: '#ffffff',
          handPaintBlend: 0.58,
        },
      },
      roof: {
        handPaintBlend: 0.45,
        texture: {
          url: '/api/buildings/timber-belfry/textures/roof_shingles.png',
          repeat: [1.8, 1.8],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 1.85,
          normalInvertY: false,
          roughnessLevel: 0.82,
          roughnessContrast: 1.0,
          aoStrength: 1.1,
          bumpScale: 0.024,
          tint: '#ffffff',
          handPaintBlend: 0.45,
        },
      },
      wood: {
        handPaintBlend: 0.52,
        texture: {
          url: '/api/buildings/timber-belfry/textures/timber_grain.png',
          repeat: [1.4, 1.4],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 1.35,
          normalInvertY: false,
          roughnessLevel: 0.84,
          roughnessContrast: 1.0,
          aoStrength: 0.9,
          bumpScale: 0.018,
          tint: '#ffffff',
          handPaintBlend: 0.52,
        },
      },
      wall: {
        handPaintBlend: 0.62,
        texture: {
          url: '/api/buildings/timber-belfry/textures/warm_plaster.png',
          repeat: [1.2, 1.2],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 0.75,
          normalInvertY: false,
          roughnessLevel: 0.88,
          roughnessContrast: 0.95,
          aoStrength: 0.75,
          bumpScale: 0.012,
          tint: '#ffffff',
          handPaintBlend: 0.62,
        },
      },
      grass: {
        handPaintBlend: 0.46,
        texture: {
          url: '/api/buildings/timber-belfry/textures/stylized_turf.png',
          repeat: [1.6, 1.6],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 0.85,
          normalInvertY: false,
          roughnessLevel: 0.9,
          roughnessContrast: 0.9,
          aoStrength: 0.75,
          bumpScale: 0.014,
          tint: '#ffffff',
          handPaintBlend: 0.46,
        },
      },
    },
    referenceImage: '/api/buildings/timber-belfry/reference',
    elements,
  };
}

async function main() {
  const args = process.argv.slice(2);
  let outPath = path.resolve('buildings/timber-belfry/blueprint.json');
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out' && args[i + 1]) outPath = path.resolve(args[++i]);
  }
  const bp = buildTimberBelfryBlueprint();
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(bp, null, 2) + '\n', 'utf8');
  console.log(`Generated timber-belfry v3 -> ${outPath} (${bp.elements.length} elements)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
