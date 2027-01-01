#!/usr/bin/env node
/**
 * High-Precision Architectural Compiler for `orc-stronghold`
 * ("Племенная деревянно-каменная крепость" — Tribal Horned War-Citadel)
 *
 * Driven directly from the 6-view turnaround reference sheet (`buildings/orc-stronghold/reference.jpg`)
 * and metric ruler grids (`buildings/orc-stronghold/reference-views/`).
 *
 * Usage:
 *   node scripts/generate-orc-stronghold.mjs [--out buildings/orc-stronghold/blueprint.json]
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import * as THREE from 'three';

const R3 = (n) => Number(n.toFixed(3));
const UP = new THREE.Vector3(0, 1, 0);

// Calibrated palette (explicit colorOverride on every textured element so tint: '#ffffff' never washes out!)
const ROOF_HEX = '#ffffff';
const WOOD_DARK = '#72492d';
const WOOD_BARK = '#8a5b3b';
const WOOD_MID = '#9f6b44';
const WOOD_WARM = '#b68052';
const WOOD_CUT = '#cb9e6c';
const SPIKE_TIP = '#dcb076';
const VOID_DARK = '#1e140f';

const STONE_MAIN = '#9ea8b8';
const STONE_DARK = '#8690a2';
const STONE_LIGHT = '#b8c2d2';

const IRON_DARK = '#646e80';
const IRON_MID = '#7c879c';
const IRON_LIGHT = '#9ca8be';

const BONE_BASE = '#d0bc92';
const BONE_MID = '#e4d6b4';
const BONE_TIP = '#f4ebd2';
const ROPE_HEX = '#ab875d';

const CRYSTAL_CORE = '#5ad0ff';
const CRYSTAL_GLOW = '#8ee6ff';
const CRYSTAL_SPARK = '#c8f8ff';

const BANNER_RED = '#d02a24';
const BANNER_DARK = '#a8201c';
const EARTH_HEX = '#ad8b62';

function defaultColorForSlot(slot) {
  if (slot === 'roof') return ROOF_HEX;
  if (slot === 'wood') return WOOD_MID;
  if (slot === 'stone') return STONE_MAIN;
  if (slot === 'gold') return IRON_MID;
  if (slot === 'trim') return BONE_MID;
  if (slot === 'crystal') return CRYSTAL_CORE;
  if (slot === 'accent') return BANNER_RED;
  if (slot === 'grass') return EARTH_HEX;
  return undefined;
}

function makeBox(id, name, pos, w, h, d, opts = {}) {
  const slot = opts.materialSlot ?? 'wood';
  const color = opts.colorOverride ?? defaultColorForSlot(slot);
  return {
    id,
    name,
    type: 'custom_extrude',
    category: opts.category ?? 'structure',
    minDetail: opts.minDetail ?? 0,
    groupId: opts.groupId ?? 'main',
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
      bevelSize: R3(opts.bevelSize ?? Math.min(0.018, Math.min(w, h, d) * 0.18)),
      bevelThickness: R3(opts.bevelThickness ?? Math.min(0.018, Math.min(w, h, d) * 0.18)),
      bevelSegments: opts.bevelSegments ?? 2,
      centerZ: true,
    },
  };
}

function makeBeamBetween(id, name, p1, p2, w, d, opts = {}) {
  const v1 = new THREE.Vector3(...p1);
  const v2 = new THREE.Vector3(...p2);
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
    minDetail: opts.minDetail ?? 0,
    groupId: opts.groupId ?? 'main',
    position: p1.map(R3),
    rotation: [R3(euler.x), R3(euler.y), R3(euler.z)],
    scale: [1, 1, 1],
    materialSlot: slot,
    ...(color ? { colorOverride: color } : {}),
    params: {
      points: [
        [R3(-w / 2), 0],
        [R3(w / 2), 0],
        [R3(w / 2), R3(len)],
        [R3(-w / 2), R3(len)],
      ],
      depth: R3(d),
      bevelSize: R3(Math.min(0.016, Math.min(w, d) * 0.18)),
      bevelThickness: R3(Math.min(0.016, Math.min(w, d) * 0.18)),
      bevelSegments: 2,
      centerZ: true,
    },
  };
}

function makeTaperedLink(id, name, p1, p2, r1, r2, opts = {}) {
  const v1 = new THREE.Vector3(...p1);
  const v2 = new THREE.Vector3(...p2);
  const delta = new THREE.Vector3().subVectors(v2, v1);
  const len = Math.max(0.02, delta.length());
  const dir = delta.clone().divideScalar(len);
  const quat = new THREE.Quaternion().setFromUnitVectors(UP, dir);
  const euler = new THREE.Euler().setFromQuaternion(quat, 'XYZ');
  const slot = opts.materialSlot ?? 'trim';
  const color = opts.colorOverride ?? defaultColorForSlot(slot);
  const overlap = opts.overlap ?? 0.04;

  return {
    id,
    name,
    type: 'custom_lathe',
    category: opts.category ?? 'trim',
    minDetail: opts.minDetail ?? 0,
    groupId: opts.groupId ?? 'horns',
    position: p1.map(R3),
    rotation: [R3(euler.x), R3(euler.y), R3(euler.z)],
    scale: (opts.scale ?? [1, 1, 1]).map(R3),
    materialSlot: slot,
    ...(color ? { colorOverride: color } : {}),
    params: {
      profile: [
        [R3(r1), R3(-overlap)],
        [R3(opts.capTip ? Math.max(0.001, r2 * 0.5) : r2), R3(opts.capTip ? len * 0.86 : len + overlap * 0.6)],
        ...(opts.capTip ? [[0.001, R3(len)]] : []),
      ],
      segments: opts.segments ?? 10,
      flatShaded: Boolean(opts.flatShaded),
    },
  };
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
    groupId: opts.groupId ?? 'main',
    position: pos.map(R3),
    rotation: (opts.rotation ?? [0, 0, 0]).map(R3),
    scale: (opts.scale ?? [1, 1, 1]).map(R3),
    materialSlot: slot,
    ...(color ? { colorOverride: color } : {}),
    params: {
      profile: profile.map(([rx, ry]) => [R3(rx), R3(ry)]),
      segments: opts.segments ?? 16,
      flatShaded: Boolean(opts.flatShaded),
      ...(opts.uvMode ? { uvMode: opts.uvMode } : {}),
    },
  };
}

function makePolyExtrude(id, name, pos, points, depth, opts = {}) {
  const slot = opts.materialSlot ?? 'accent';
  const color = opts.colorOverride ?? defaultColorForSlot(slot);
  return {
    id,
    name,
    type: 'custom_extrude',
    category: opts.category ?? 'prop',
    minDetail: opts.minDetail ?? 0,
    groupId: opts.groupId ?? 'main',
    position: pos.map(R3),
    rotation: (opts.rotation ?? [0, 0, 0]).map(R3),
    scale: (opts.scale ?? [1, 1, 1]).map(R3),
    materialSlot: slot,
    ...(color ? { colorOverride: color } : {}),
    ...(opts.deform ? { deform: opts.deform } : {}),
    params: {
      points: points.map(([x, y]) => [R3(x), R3(y)]),
      depth: R3(depth),
      bevelSize: R3(opts.bevelSize ?? 0.012),
      bevelThickness: R3(opts.bevelThickness ?? 0.012),
      bevelSegments: opts.bevelSegments ?? 2,
      centerZ: opts.centerZ ?? true,
    },
  };
}

/** Single seamless organically curved horn/tusk built with `tapered_curve` (ZERO segmented seams!) */
function makeCurvedHorn(idPrefix, label, pts, rStart, rEnd, opts = {}) {
  const origin = pts[0];
  const relPts = pts.map(([x, y, z]) => [R3(x - origin[0]), R3(y - origin[1]), R3(z - origin[2])]);
  return [
    {
      id: idPrefix,
      name: label,
      type: 'tapered_curve',
      category: opts.category ?? 'trim',
      minDetail: opts.minDetail ?? 0,
      groupId: opts.groupId ?? 'horns',
      position: origin.map(R3),
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      materialSlot: 'trim',
      params: {
        points: relPts,
        radiusStart: R3(rStart),
        radiusEnd: R3(Math.max(0.002, rEnd)),
        tubularSegments: opts.tubularSegments ?? (pts.length > 4 ? 22 : 14),
        radialSegments: opts.segments ?? 12,
        capStart: true,
        capEnd: true,
        flatShaded: false,
        baseColor: BONE_BASE,
        tipColor: BONE_TIP,
      },
    },
  ];
}

/** Heavy forged dark-iron catenary chain connecting pStart to pEnd */
function makeChain(idPrefix, label, pStart, pEnd, sag, linkCount, opts = {}) {
  const out = [];
  const pts = [];
  for (let i = 0; i <= linkCount; i++) {
    const t = i / linkCount;
    const x = pStart[0] + (pEnd[0] - pStart[0]) * t;
    const z = pStart[2] + (pEnd[2] - pStart[2]) * t;
    const baseLineY = pStart[1] + (pEnd[1] - pStart[1]) * t;
    const drop = Math.sin(t * Math.PI) * sag;
    pts.push([x, baseLineY - drop, z]);
  }
  for (let i = 0; i < linkCount; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const isFlat = i % 2 === 0;
    const linkW = isFlat ? 0.13 : 0.068;
    const linkD = isFlat ? 0.068 : 0.13;
    out.push(
      makeBeamBetween(
        `${idPrefix}-link-${i + 1}`,
        `${label} ${i + 1}`,
        a,
        b,
        linkW,
        linkD,
        {
          materialSlot: 'gold',
          colorOverride: i % 2 === 0 ? IRON_DARK : IRON_MID,
          category: 'support',
          groupId: 'chains',
          minDetail: opts.minDetail ?? 20,
        },
      ),
    );
  }
  return out;
}

/** Massive octagonal sharpened wood spike seated in an iron-collared socket */
function makeGiantPalisadeSpike(idPrefix, label, x, z, yaw, height = 1.24, radius = 0.25, opts = {}) {
  const g = 'palisade';
  const minD = opts.minDetail ?? 10;
  return [
    // Dark stone/wood octagonal socket base
    makeLathe(
      `${idPrefix}-socket`,
      `${label} Socket`,
      [x, 0, z],
      [
        [radius * 1.38, 0.0],
        [radius * 1.44, 0.14],
        [radius * 1.30, 0.44],
        [0.01, 0.44],
      ],
      { materialSlot: 'stone', colorOverride: STONE_DARK, segments: 8, flatShaded: true, groupId: g, minDetail: minD, rotation: [0, yaw, 0] },
    ),
    // Thick forged iron strap ring around the socket
    makeLathe(
      `${idPrefix}-iron`,
      `${label} Iron Collar`,
      [x, 0.19, z],
      [
        [radius * 1.48, 0.0],
        [radius * 1.50, 0.19],
        [radius * 1.36, 0.19],
      ],
      { materialSlot: 'gold', colorOverride: IRON_MID, segments: 8, flatShaded: true, groupId: g, minDetail: minD, rotation: [0, yaw, 0] },
    ),
    // Short rough bark log collar protruding above socket
    makeLathe(
      `${idPrefix}-bark`,
      `${label} Bark Cuff`,
      [x, 0.36, z],
      [
        [radius * 1.16, 0.0],
        [radius * 1.12, 0.28],
        [radius * 0.98, 0.34],
      ],
      { materialSlot: 'wood', colorOverride: WOOD_BARK, segments: 8, flatShaded: true, groupId: g, minDetail: minD, rotation: [0, yaw, 0] },
    ),
    // Massive sharpened 8-sided light-wood pyramid spike tip
    makeLathe(
      `${idPrefix}-tip`,
      `${label} Spike Tip`,
      [x, 0.56, z],
      [
        [radius * 1.06, 0.0],
        [radius * 0.96, 0.14],
        [radius * 0.62, (height - 0.56) * 0.56],
        [0.01, height - 0.56],
      ],
      { materialSlot: 'wood', colorOverride: SPIKE_TIP, segments: 8, flatShaded: true, groupId: g, minDetail: minD, rotation: [0, yaw, 0] },
    ),
  ];
}

/** Detailed round iron-rimmed wooden orc shield with vertical planks, 4 scalloped brackets + rivets, bolted boss collar & domed umbo */
function makeRoundShield(idPrefix, label, pos, rot, radius = 0.27, opts = {}) {
  const out = [];
  const g = opts.groupId ?? 'gate';
  const minD = opts.minDetail ?? 25;
  const rx = rot[0] ?? 0;
  const ry = rot[1] ?? 0;
  const rz = rot[2] ?? 0;
  const euler = new THREE.Euler(rx, ry, rz, 'XYZ');
  const quat = new THREE.Quaternion().setFromEuler(euler);
  const origin = new THREE.Vector3(...pos);
  const toWorld = (lx, ly, lz) => {
    const v = new THREE.Vector3(lx, ly, lz).applyQuaternion(quat).add(origin);
    return [R3(v.x), R3(v.y), R3(v.z)];
  };

  // 1. Warm recessed wood backing disc (eliminates any perimeter gaps behind planks)
  out.push(
    makeLathe(
      `${idPrefix}-wood`,
      `${label} Wood`,
      pos,
      [
        [0.01, -0.022],
        [radius * 0.89, -0.022],
        [radius * 0.89, 0.036],
        [0.01, 0.036],
      ],
      {
        materialSlot: 'wood',
        colorOverride: WOOD_DARK,
        segments: 24,
        groupId: g,
        category: 'prop',
        minDetail: minD,
        rotation: [Math.PI / 2 + rx, ry, rz],
      },
    ),
  );

  // 2. Five vertical beveled wooden planks tightly filling the circular iron rim
  const innerR = radius * 0.86;
  const plankCount = 5;
  const plankStep = (innerR * 1.94) / plankCount;
  const plankW = plankStep * 0.88;
  for (let i = 0; i < plankCount; i++) {
    const px = -((plankCount - 1) / 2) * plankStep + i * plankStep;
    const sampleX = Math.max(0, Math.abs(px) - plankW * 0.18);
    if (sampleX >= innerR * 0.99) continue;
    const halfH = Math.sqrt(Math.max(0.001, innerR * innerR - sampleX * sampleX));
    const chordH = Math.max(0.10, halfH * 1.96);
    out.push(
      makeBox(
        `${idPrefix}-plank-${i + 1}`,
        `${label} Plank ${i + 1}`,
        toWorld(px, -chordH / 2, 0.038),
        plankW,
        chordH,
        0.026,
        {
          materialSlot: 'wood',
          colorOverride: i % 2 === 0 ? WOOD_WARM : WOOD_MID,
          bevelSize: 0.006,
          bevelThickness: 0.006,
          groupId: g,
          category: 'prop',
          minDetail: minD + 5,
          rotation: [rx, ry, rz],
        },
      ),
    );
  }

  // 3. Heavy chamfered forged-iron outer rim (24-segment smooth ring)
  out.push(
    makeLathe(
      `${idPrefix}-rim`,
      `${label} Rim`,
      pos,
      [
        [radius * 0.80, -0.026],
        [radius * 1.01, -0.026],
        [radius * 1.04, 0.015],
        [radius * 1.02, 0.056],
        [radius * 0.94, 0.068],
        [radius * 0.82, 0.064],
        [radius * 0.79, 0.038],
      ],
      {
        materialSlot: 'gold',
        colorOverride: IRON_MID,
        segments: 24,
        groupId: g,
        category: 'prop',
        minDetail: minD,
        rotation: [Math.PI / 2 + rx, ry, rz],
      },
    ),
  );

  // 4. Four inward scalloped triangular iron reinforcement brackets (N/E/S/W) with raised rivets
  const bracketAngles = [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2];
  bracketAngles.forEach((ang, idx) => {
    const dirX = Math.sin(ang);
    const dirY = Math.cos(ang);
    const tanX = Math.cos(ang);
    const tanY = -Math.sin(ang);
    const rOut = radius * 0.90;
    const rMid = radius * 0.77;
    const rTip = radius * 0.65;
    const halfBase = radius * 0.24;
    const halfNeck = radius * 0.11;
    const pt = (r, t) => [dirX * r + tanX * t, dirY * r + tanY * t];

    out.push(
      makePolyExtrude(
        `${idPrefix}-bracket-${idx + 1}`,
        `${label} Bracket ${idx + 1}`,
        toWorld(0, 0, 0.054),
        [
          pt(rOut, -halfBase),
          pt(rMid, -halfNeck),
          pt(rTip, 0),
          pt(rMid, halfNeck),
          pt(rOut, halfBase),
          pt(radius * 0.96, 0),
        ],
        0.026,
        {
          materialSlot: 'gold',
          colorOverride: IRON_MID,
          bevelSize: 0.006,
          bevelThickness: 0.006,
          groupId: g,
          category: 'prop',
          minDetail: minD + 10,
          rotation: [rx, ry, rz],
        },
      ),
    );

    // Raised domed rivet stud centered on each bracket
    const rivR = radius * 0.835;
    out.push(
      makeLathe(
        `${idPrefix}-rivet-${idx + 1}`,
        `${label} Rivet ${idx + 1}`,
        toWorld(dirX * rivR, dirY * rivR, 0.064),
        [
          [radius * 0.068, 0],
          [radius * 0.060, 0.015],
          [radius * 0.032, 0.026],
          [0.003, 0.030],
        ],
        {
          materialSlot: 'gold',
          colorOverride: IRON_LIGHT,
          segments: 10,
          groupId: g,
          category: 'prop',
          minDetail: minD + 15,
          rotation: [Math.PI / 2 + rx, ry, rz],
        },
      ),
    );
  });

  // 5. Bolted forged-iron boss collar flange + smooth hemispherical central umbo dome
  out.push(
    makeLathe(
      `${idPrefix}-boss-collar`,
      `${label} Boss Collar`,
      pos,
      [
        [radius * 0.25, 0.036],
        [radius * 0.37, 0.036],
        [radius * 0.36, 0.062],
        [radius * 0.26, 0.066],
      ],
      {
        materialSlot: 'gold',
        colorOverride: IRON_DARK,
        segments: 18,
        groupId: g,
        category: 'prop',
        minDetail: minD,
        rotation: [Math.PI / 2 + rx, ry, rz],
      },
    ),
  );
  out.push(
    makeLathe(
      `${idPrefix}-boss`,
      `${label} Boss`,
      pos,
      [
        [radius * 0.28, 0.052],
        [radius * 0.27, 0.074],
        [radius * 0.22, 0.104],
        [radius * 0.14, 0.126],
        [radius * 0.06, 0.138],
        [0.005, 0.142],
      ],
      {
        materialSlot: 'gold',
        colorOverride: IRON_LIGHT,
        segments: 18,
        groupId: g,
        category: 'prop',
        minDetail: minD,
        rotation: [Math.PI / 2 + rx, ry, rz],
      },
    ),
  );
  // 4 diagonal mini bolts around the boss collar
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const br = radius * 0.315;
    out.push(
      makeLathe(
        `${idPrefix}-boss-bolt-${i + 1}`,
        `${label} Boss Bolt ${i + 1}`,
        toWorld(Math.cos(a) * br, Math.sin(a) * br, 0.058),
        [
          [radius * 0.036, 0],
          [radius * 0.026, 0.014],
          [0.003, 0.018],
        ],
        {
          materialSlot: 'gold',
          colorOverride: IRON_LIGHT,
          segments: 8,
          groupId: g,
          category: 'prop',
          minDetail: minD + 20,
          rotation: [Math.PI / 2 + rx, ry, rz],
        },
      ),
    );
  }

  return out;
}

/** Massive corner stone boulder horn pillar with rope wrap & giant curved ivory tusk */
function makeCornerHornPillar(idPrefix, label, x, z, pierHeight, tuskPeakY, yawOut, opts = {}) {
  const out = [];
  const g = 'pillars';
  const rBase = opts.baseRadius ?? 0.62;
  const rTop = opts.topRadius ?? 0.39;

  // Main rough angular boulder monolith
  out.push(
    makeLathe(
      `${idPrefix}-core`,
      `${label} Core`,
      [x, 0, z],
      [
        [rBase * 1.06, 0.0],
        [rBase * 1.12, pierHeight * 0.28],
        [rBase * 0.94, pierHeight * 0.62],
        [rTop * 1.08, pierHeight * 0.88],
        [rTop * 0.96, pierHeight],
        [0.02, pierHeight + 0.04],
      ],
      {
        materialSlot: 'stone',
        colorOverride: STONE_MAIN,
        segments: 7,
        flatShaded: true,
        groupId: g,
        rotation: [0, yawOut + 0.25, 0],
      },
    ),
  );

  // Overlapping buttress shoulder boulders for organic craggy silhouette
  const boulderAngles = [yawOut - 0.65, yawOut + 0.55, yawOut + Math.PI - 0.4];
  boulderAngles.forEach((a, idx) => {
    const bx = x + Math.cos(a) * rBase * 0.48;
    const bz = z + Math.sin(a) * rBase * 0.48;
    const bh = pierHeight * (idx === 2 ? 0.52 : 0.72 + idx * 0.08);
    const br = rBase * (idx === 2 ? 0.48 : 0.58);
    out.push(
      makeLathe(
        `${idPrefix}-boulder-${idx + 1}`,
        `${label} Boulder ${idx + 1}`,
        [bx, 0, bz],
        [
          [br * 1.08, 0.0],
          [br * 1.14, bh * 0.42],
          [br * 0.86, bh * 0.86],
          [br * 0.45, bh],
          [0.01, bh + 0.03],
        ],
        {
          materialSlot: 'stone',
          colorOverride: idx === 1 ? STONE_LIGHT : STONE_DARK,
          segments: 6,
          flatShaded: true,
          groupId: g,
          minDetail: 10,
          rotation: [0, a, 0],
        },
      ),
    );
  });

  // Heavy beveled stone cap block collar
  out.push(
    makeLathe(
      `${idPrefix}-cap`,
      `${label} Cap`,
      [x, pierHeight - 0.22, z],
      [
        [rTop * 1.16, 0.0],
        [rTop * 1.24, 0.14],
        [rTop * 1.04, 0.30],
        [0.02, 0.30],
      ],
      {
        materialSlot: 'stone',
        colorOverride: STONE_LIGHT,
        segments: 7,
        flatShaded: true,
        groupId: g,
        rotation: [0, yawOut - 0.1, 0],
      },
    ),
  );

  // Braided rope collars wrapped right beneath the cap
  for (let i = 0; i < 3; i++) {
    out.push(
      makeLathe(
        `${idPrefix}-rope-${i + 1}`,
        `${label} Rope ${i + 1}`,
        [x, pierHeight - 0.34 - i * 0.085, z],
        [
          [rTop * 1.22, 0.0],
          [rTop * 1.28, 0.035],
          [rTop * 1.22, 0.07],
        ],
        {
          materialSlot: 'trim',
          colorOverride: i === 1 ? '#b28e60' : ROPE_HEX,
          segments: 12,
          groupId: g,
          category: 'trim',
          minDetail: 30,
        },
      ),
    );
  }

  // Dark forged iron chain bracket on the hall-facing side
  const inDirX = -x / Math.hypot(x, z);
  const inDirZ = -z / Math.hypot(x, z);
  const bracketX = x + inDirX * (rTop * 1.12);
  const bracketZ = z + inDirZ * (rTop * 1.12);
  out.push(
    makeBox(
      `${idPrefix}-bracket`,
      `${label} Chain Bracket`,
      [bracketX, pierHeight - 0.18, bracketZ],
      0.24,
      0.22,
      0.24,
      { materialSlot: 'gold', colorOverride: IRON_DARK, groupId: 'chains', category: 'support', minDetail: 20, rotation: [0, yawOut, 0] },
    ),
  );

  // Giant curved ivory tusk sweeping boldly outward, then gracefully inward toward the citadel apex!
  const outX = Math.cos(yawOut);
  const outZ = Math.sin(yawOut);
  const hSpan = tuskPeakY - (pierHeight - 0.02);
  const tuskPts = [
    [x, pierHeight - 0.02, z],
    [x + outX * 0.24, pierHeight + hSpan * 0.24, z + outZ * 0.24],
    [x + outX * 0.34, pierHeight + hSpan * 0.50, z + outZ * 0.34],
    [x + outX * 0.22, pierHeight + hSpan * 0.74, z + outZ * 0.22],
    [x - outX * 0.02, pierHeight + hSpan * 0.91, z - outZ * 0.02],
    [x - outX * 0.26, tuskPeakY, z - outZ * 0.26],
  ];
  out.push(...makeCurvedHorn(`${idPrefix}-tusk`, `${label} Tusk`, tuskPts, 0.29, 0.015, { segments: 12, flatShaded: false }));

  // Forged iron socket flange hugging the tusk root
  out.push(
    makeLathe(
      `${idPrefix}-flange`,
      `${label} Tusk Socket`,
      [x, pierHeight + 0.02, z],
      [
        [0.33, 0.0],
        [0.34, 0.10],
        [0.29, 0.14],
      ],
      { materialSlot: 'gold', colorOverride: IRON_DARK, segments: 8, flatShaded: true, groupId: g, minDetail: 25 },
    ),
  );

  return out;
}

/** Detailed sculpted orc skull emblem: domed cranium, V-angled angry brow ridges, flared cheekbones, almond sockets, double-nostril nose, carved teeth & downward curved saber fangs */
function makeMiniSkull(idPrefix, label, pos, yaw = 0, scale = 1.0, minDetail = 25) {
  const out = [];
  const rotY = yaw;
  const cx = pos[0], cy = pos[1], cz = pos[2];
  const fwd = [Math.sin(rotY), Math.cos(rotY)];
  const rgt = [Math.cos(rotY), -Math.sin(rotY)];
  const at = (dx, dy, dz) => [
    R3(cx + rgt[0] * dx * scale + fwd[0] * dz * scale),
    R3(cy + dy * scale),
    R3(cz + rgt[1] * dx * scale + fwd[1] * dz * scale),
  ];
  const S = (v) => R3(v * scale);

  // 1. Sculpted rounded cranial vault (smooth 16-segment silhouette)
  out.push(
    makeLathe(
      `${idPrefix}-cranium`,
      `${label} Cranium`,
      at(0, -0.02, 0),
      [
        [0.105 * scale, 0.0],
        [0.155 * scale, 0.055 * scale],
        [0.184 * scale, 0.135 * scale],
        [0.180 * scale, 0.215 * scale],
        [0.146 * scale, 0.282 * scale],
        [0.088 * scale, 0.324 * scale],
        [0.008 * scale, 0.340 * scale],
      ],
      {
        materialSlot: 'trim',
        colorOverride: BONE_TIP,
        segments: 16,
        groupId: 'crest',
        category: 'prop',
        minDetail,
        rotation: [0, rotY, 0],
      },
    ),
  );

  // 2. Sculpted angry V-angled supraorbital brow ridges (seamless tapered curves!)
  [-1, 1].forEach((side) => {
    const tag = side < 0 ? 'l' : 'r';
    out.push({
      id: `${idPrefix}-brow-${tag}`,
      name: `${label} Brow ${tag.toUpperCase()}`,
      type: 'tapered_curve',
      category: 'prop',
      minDetail,
      groupId: 'crest',
      position: at(0, 0.105, 0.165),
      rotation: [0, rotY, 0],
      scale: [1, 1, 1],
      materialSlot: 'trim',
      params: {
        points: [
          [S(side * 0.006), S(-0.010), S(0.016)],
          [S(side * 0.068), S(0.030), S(0.010)],
          [S(side * 0.138), S(0.032), S(-0.026)],
          [S(side * 0.172), S(-0.006), S(-0.072)],
        ],
        radiusStart: S(0.028),
        radiusMid: S(0.032),
        radiusEnd: S(0.018),
        tubularSegments: 12,
        radialSegments: 8,
        capStart: true,
        capEnd: true,
        flatShaded: false,
        baseColor: BONE_TIP,
        tipColor: BONE_MID,
      },
    });
  });

  // 3. Flared zygomatic cheekbones framing the eye sockets & tapering into the upper jaw
  [-1, 1].forEach((side) => {
    const tag = side < 0 ? 'l' : 'r';
    out.push(
      makePolyExtrude(
        `${idPrefix}-cheek-${tag}`,
        `${label} Cheekbone ${tag.toUpperCase()}`,
        at(side * 0.102, 0.004, 0.105),
        [
          [S(side * -0.052), S(0.028)],
          [S(side * 0.032), S(0.042)],
          [S(side * 0.082), S(0.012)],
          [S(side * 0.072), S(-0.038)],
          [S(side * 0.018), S(-0.056)],
          [S(side * -0.052), S(-0.036)],
        ],
        S(0.110),
        {
          materialSlot: 'trim',
          colorOverride: BONE_TIP,
          bevelSize: S(0.022),
          bevelThickness: S(0.022),
          bevelSegments: 3,
          groupId: 'crest',
          category: 'prop',
          minDetail,
          rotation: [0, rotY, 0],
        },
      ),
    );
  });

  // 4. Tapered sculpted upper maxilla / snout jaw (smooth organic contour, NOT a cube!)
  out.push(
    makePolyExtrude(
      `${idPrefix}-jaw`,
      `${label} Upper Jaw`,
      at(0, -0.065, 0.098),
      [
        [S(-0.116), S(0.058)],
        [S(0.116), S(0.058)],
        [S(0.102), S(-0.034)],
        [S(0.066), S(-0.064)],
        [S(-0.066), S(-0.064)],
        [S(-0.102), S(-0.034)],
      ],
      S(0.145),
      {
        materialSlot: 'trim',
        colorOverride: BONE_MID,
        bevelSize: S(0.020),
        bevelThickness: S(0.020),
        bevelSegments: 3,
        groupId: 'crest',
        category: 'prop',
        minDetail,
        rotation: [0, rotY, 0],
      },
    ),
  );

  // Dark mouth shadow recess tucked behind the upper teeth & fangs
  out.push(
    makePolyExtrude(
      `${idPrefix}-mouth-void`,
      `${label} Mouth Recess`,
      at(0, -0.112, 0.112),
      [
        [S(-0.072), S(0.018)],
        [S(0.072), S(0.018)],
        [S(0.058), S(-0.042)],
        [S(-0.058), S(-0.042)],
      ],
      S(0.065),
      {
        materialSlot: 'wood',
        colorOverride: VOID_DARK,
        bevelSize: S(0.008),
        bevelThickness: S(0.008),
        groupId: 'crest',
        category: 'prop',
        minDetail: minDetail + 10,
        rotation: [0, rotY, 0],
      },
    ),
  );

  // 5. Four carved upper incisor teeth between the saber fangs
  [-0.048, -0.017, 0.017, 0.048].forEach((tx, idx) => {
    const th = idx === 1 || idx === 2 ? 0.052 : 0.042;
    out.push(
      makeBox(
        `${idPrefix}-tooth-${idx + 1}`,
        `${label} Tooth ${idx + 1}`,
        at(tx, -0.156, 0.172),
        S(0.022),
        S(th),
        S(0.032),
        {
          materialSlot: 'trim',
          colorOverride: BONE_TIP,
          bevelSize: S(0.006),
          bevelThickness: S(0.006),
          groupId: 'crest',
          category: 'prop',
          minDetail: minDetail + 10,
          rotation: [0, rotY, 0],
        },
      ),
    );
  });

  // 6. Slanted sculpted almond/teardrop dark recessed eye sockets (angled fiercely under the V-brow!)
  [-1, 1].forEach((side, i) => {
    out.push(
      makePolyExtrude(
        `${idPrefix}-eye-${i + 1}`,
        `${label} Eye Socket ${i + 1}`,
        at(side * 0.078, 0.068, 0.156),
        [
          [S(side * -0.046), S(0.012)],
          [S(side * -0.010), S(0.038)],
          [S(side * 0.036), S(0.044)],
          [S(side * 0.054), S(0.012)],
          [S(side * 0.042), S(-0.028)],
          [S(side * 0.002), S(-0.044)],
          [S(side * -0.038), S(-0.030)],
        ],
        S(0.052),
        {
          materialSlot: 'wood',
          colorOverride: VOID_DARK,
          bevelSize: S(0.009),
          bevelThickness: S(0.009),
          bevelSegments: 2,
          groupId: 'crest',
          category: 'prop',
          minDetail,
          rotation: [0, rotY, 0],
        },
      ),
    );
  });

  // 7. Sculpted inverted-heart nasal cavity with twin dark nostrils & bone septum bridge
  [-1, 1].forEach((side, i) => {
    out.push(
      makePolyExtrude(
        `${idPrefix}-nostril-${i + 1}`,
        `${label} Nostril ${i + 1}`,
        at(side * 0.017, 0.004, 0.172),
        [
          [S(side * -0.008), S(0.032)],
          [S(side * 0.012), S(0.018)],
          [S(side * 0.020), S(-0.014)],
          [S(side * 0.006), S(-0.030)],
          [S(side * -0.010), S(-0.018)],
        ],
        S(0.038),
        {
          materialSlot: 'wood',
          colorOverride: VOID_DARK,
          bevelSize: S(0.005),
          bevelThickness: S(0.005),
          groupId: 'crest',
          category: 'prop',
          minDetail,
          rotation: [0, rotY, 0],
        },
      ),
    );
  });
  out.push(
    makeBox(
      `${idPrefix}-septum`,
      `${label} Nasal Bridge`,
      at(0, -0.022, 0.184),
      S(0.014),
      S(0.068),
      S(0.024),
      {
        materialSlot: 'trim',
        colorOverride: BONE_TIP,
        bevelSize: S(0.004),
        bevelThickness: S(0.004),
        groupId: 'crest',
        category: 'prop',
        minDetail: minDetail + 10,
        rotation: [0, rotY, 0],
      },
    ),
  );

  // 8. Two iconic curved downward-pointing saber fangs framing the jaw (exact reference match!)
  [-1, 1].forEach((side, i) => {
    out.push({
      id: `${idPrefix}-fang-${i + 1}`,
      name: `${label} Saber Fang ${i + 1}`,
      type: 'tapered_curve',
      category: 'prop',
      minDetail,
      groupId: 'crest',
      position: at(side * 0.088, -0.085, 0.145),
      rotation: [0, rotY, 0],
      scale: [1, 1, 1],
      materialSlot: 'trim',
      params: {
        points: [
          [0, 0, 0],
          [S(side * 0.016), S(-0.065), S(0.024)],
          [S(side * 0.008), S(-0.138), S(0.032)],
          [S(side * -0.020), S(-0.205), S(0.018)],
        ],
        radiusStart: S(0.034),
        radiusMid: S(0.026),
        radiusEnd: S(0.005),
        tubularSegments: 12,
        radialSegments: 8,
        capStart: true,
        capEnd: true,
        flatShaded: false,
        baseColor: BONE_BASE,
        tipColor: BONE_TIP,
      },
    });
  });

  return out;
}

/** Detailed stylized double-beveled crescent battle-axe (turned haft, leather grip wraps, iron socket, sweeping notched crescent front blade + wicked curved back-fluke) */
function makeDetailedBattleAxe(idPrefix, label, headPos, side, rollZ, opts = {}) {
  const out = [];
  const g = opts.groupId ?? 'crest';
  const minD = opts.minDetail ?? 20;
  const s = opts.scale ?? 1.0;
  const rot = opts.rotation ?? [0, 0, rollZ];
  const euler = new THREE.Euler(rot[0], rot[1], rot[2], 'XYZ');
  const quat = new THREE.Quaternion().setFromEuler(euler);
  const origin = new THREE.Vector3(...headPos);
  const toWorld = (lx, ly, lz) => {
    const v = new THREE.Vector3(lx * s, ly * s, lz * s).applyQuaternion(quat).add(origin);
    return [R3(v.x), R3(v.y), R3(v.z)];
  };
  // `bladeDir` = +1 means main crescent blade faces +X (inward toward skull for Left axe),
  //              -1 means main crescent blade faces -X (inward toward skull for Right axe)
  const dir = side < 0 ? 1 : -1;

  // 1. Turned wooden battle-axe haft running cleanly through the socket & tucking behind the shield rim
  const haftBottom = toWorld(0, opts.haftLength ?? -0.36, opts.haftTailZ ?? -0.04);
  const haftTop = toWorld(0, 0.14, 0);
  out.push(
    makeBeamBetween(`${idPrefix}-haft`, `${label} Haft`, haftBottom, haftTop, 0.056 * s, 0.056 * s, {
      materialSlot: 'wood',
      colorOverride: WOOD_WARM,
      groupId: g,
      category: 'prop',
      minDetail: minD,
    }),
  );

  // Leather wrap grip bands below the iron socket
  [-0.14, -0.22].forEach((gy, i) => {
    out.push(
      makeBox(
        `${idPrefix}-wrap-${i + 1}`,
        `${label} Grip Wrap ${i + 1}`,
        toWorld(0, gy, 0),
        0.072 * s,
        0.036 * s,
        0.072 * s,
        {
          materialSlot: 'trim',
          colorOverride: ROPE_HEX,
          bevelSize: 0.008 * s,
          bevelThickness: 0.008 * s,
          groupId: g,
          category: 'prop',
          minDetail: minD + 15,
          rotation: rot,
        },
      ),
    );
  });

  // 2. Sculpted forged-iron socket collar & beveled top pommel cap
  out.push(
    makeBox(
      `${idPrefix}-socket`,
      `${label} Iron Socket`,
      toWorld(0, -0.075, 0),
      0.105 * s,
      0.165 * s,
      0.092 * s,
      {
        materialSlot: 'gold',
        colorOverride: IRON_DARK,
        bevelSize: 0.014 * s,
        bevelThickness: 0.014 * s,
        groupId: g,
        category: 'prop',
        minDetail: minD,
        rotation: rot,
      },
    ),
  );
  out.push(
    makeBox(
      `${idPrefix}-cap`,
      `${label} Pommel Cap`,
      toWorld(0, 0.11, 0),
      0.076 * s,
      0.045 * s,
      0.076 * s,
      {
        materialSlot: 'gold',
        colorOverride: IRON_LIGHT,
        bevelSize: 0.012 * s,
        bevelThickness: 0.012 * s,
        groupId: g,
        category: 'prop',
        minDetail: minD + 10,
        rotation: rot,
      },
    ),
  );

  // 3. Sweeping concave-necked crescent main axe blade body (thick forged steel core)
  const mainBodyPts = [
    [dir * 0.03, 0.055],
    [dir * 0.12, 0.088],
    [dir * 0.21, 0.165],
    [dir * 0.29, 0.245],
    [dir * 0.34, 0.135],
    [dir * 0.36, 0.010],
    [dir * 0.34, -0.125],
    [dir * 0.28, -0.235],
    [dir * 0.19, -0.155],
    [dir * 0.11, -0.082],
    [dir * 0.03, -0.052],
  ].map(([x, y]) => [x * s, y * s]);

  out.push(
    makePolyExtrude(
      `${idPrefix}-blade-body`,
      `${label} Crescent Blade`,
      toWorld(0, 0, 0),
      mainBodyPts,
      0.044 * s,
      {
        materialSlot: 'gold',
        colorOverride: IRON_MID,
        bevelSize: 0.011 * s,
        bevelThickness: 0.011 * s,
        bevelSegments: 2,
        groupId: g,
        category: 'prop',
        minDetail: minD,
        rotation: rot,
      },
    ),
  );

  // 4. Bright sharpened double-beveled razor edge arc with battle-notches (exact reference detail!)
  const edgePts = [
    [dir * 0.24, 0.195],
    [dir * 0.31, 0.275],
    [dir * 0.37, 0.175],
    [dir * 0.395, 0.075],
    [dir * 0.368, 0.048], // crisp battle notch 1
    [dir * 0.402, 0.010],
    [dir * 0.396, -0.082],
    [dir * 0.365, -0.112], // crisp battle notch 2
    [dir * 0.378, -0.152],
    [dir * 0.31, -0.268],
    [dir * 0.23, -0.185],
    [dir * 0.295, -0.115],
    [dir * 0.325, 0.0],
    [dir * 0.295, 0.115],
  ].map(([x, y]) => [x * s, y * s]);

  out.push(
    makePolyExtrude(
      `${idPrefix}-blade-edge`,
      `${label} Razor Edge`,
      toWorld(0, 0, 0),
      edgePts,
      0.018 * s,
      {
        materialSlot: 'gold',
        colorOverride: IRON_LIGHT,
        bevelSize: 0.008 * s,
        bevelThickness: 0.008 * s,
        bevelSegments: 2,
        groupId: g,
        category: 'prop',
        minDetail: minD + 5,
        rotation: rot,
      },
    ),
  );

  // 5. Sharp curved twin-pointed back-fluke / rear crescent spur (classic war-axe silhouette!)
  const backFlukePts = [
    [dir * -0.03, 0.052],
    [dir * -0.11, 0.078],
    [dir * -0.185, 0.140],
    [dir * -0.165, 0.042],
    [dir * -0.155, -0.035],
    [dir * -0.175, -0.112],
    [dir * -0.105, -0.068],
    [dir * -0.03, -0.048],
  ].map(([x, y]) => [x * s, y * s]);

  out.push(
    makePolyExtrude(
      `${idPrefix}-back-fluke`,
      `${label} Back Fluke`,
      toWorld(0, 0, 0),
      backFlukePts,
      0.032 * s,
      {
        materialSlot: 'gold',
        colorOverride: IRON_LIGHT,
        bevelSize: 0.008 * s,
        bevelThickness: 0.008 * s,
        bevelSegments: 2,
        groupId: g,
        category: 'prop',
        minDetail: minD + 5,
        rotation: rot,
      },
    ),
  );

  return out;
}

/** 4-stake tied picket fence segment (matches BACK VIEW & KEY DETAILS) */
function makePicketFence(idPrefix, label, center, yaw, minDetail = 20) {
  const out = [];
  const cx = center[0], cz = center[2];
  const rgt = [Math.cos(yaw), -Math.sin(yaw)];
  const offsets = [-0.42, -0.14, 0.14, 0.42];
  const heights = [1.04, 1.18, 1.14, 0.98];

  offsets.forEach((off, i) => {
    const sx = cx + rgt[0] * off;
    const sz = cz + rgt[1] * off;
    const h = heights[i];
    out.push(
      makeLathe(
        `${idPrefix}-stake-${i + 1}-shaft`,
        `${label} Stake ${i + 1}`,
        [sx, 0, sz],
        [
          [0.095, 0],
          [0.10, h * 0.68],
          [0.09, h * 0.72],
        ],
        { materialSlot: 'wood', colorOverride: WOOD_BARK, segments: 7, flatShaded: true, groupId: 'palisade', minDetail, rotation: [0, yaw, 0] },
      ),
    );
    out.push(
      makeLathe(
        `${idPrefix}-stake-${i + 1}-tip`,
        `${label} Tip ${i + 1}`,
        [sx, h * 0.70, sz],
        [
          [0.098, 0],
          [0.06, h * 0.18],
          [0.008, h * 0.30],
        ],
        { materialSlot: 'wood', colorOverride: SPIKE_TIP, segments: 7, flatShaded: true, groupId: 'palisade', minDetail, rotation: [0, yaw, 0] },
      ),
    );
    // Rope cross lashing at rail height
    out.push(
      makeLathe(
        `${idPrefix}-rope-${i + 1}`,
        `${label} Rope ${i + 1}`,
        [sx, 0.44, sz],
        [
          [0.115, 0],
          [0.12, 0.08],
          [0.115, 0.16],
        ],
        { materialSlot: 'trim', colorOverride: ROPE_HEX, segments: 8, groupId: 'palisade', category: 'trim', minDetail: minDetail + 15 },
      ),
    );
  });

  // Horizontal binding rail behind stakes
  const fwd = [Math.sin(yaw), Math.cos(yaw)];
  const pA = [cx + rgt[0] * -0.58 - fwd[0] * 0.09, 0.52, cz + rgt[1] * -0.58 - fwd[1] * 0.09];
  const pB = [cx + rgt[0] * 0.58 - fwd[0] * 0.09, 0.52, cz + rgt[1] * 0.58 - fwd[1] * 0.09];
  out.push(makeBeamBetween(`${idPrefix}-rail`, `${label} Rail`, pA, pB, 0.11, 0.11, { materialSlot: 'wood', colorOverride: WOOD_MID, groupId: 'palisade', minDetail }));
  return out;
}

export function buildOrcStrongholdBlueprint() {
  const elements = [];

  // ============================================================================
  // STAGE 1: Ground Mound, Stone Plinth & Circular Timber War-Hall
  // ============================================================================
  elements.push(
    makeLathe(
      'ground-mound',
      'Packed Earth Mound',
      [0, 0, 0],
      [
        [2.50, 0.0],
        [2.48, 0.04],
        [2.32, 0.07],
        [0.02, 0.08],
      ],
      { materialSlot: 'grass', colorOverride: EARTH_HEX, segments: 28, groupId: 'foundation' },
    ),
  );

  // Hall circular stone plinth
  elements.push(
    makeLathe(
      'hall-plinth',
      'Hall Stone Plinth',
      [0, 0, 0],
      [
        [1.90, 0.0],
        [1.86, 0.24],
        [1.76, 0.34],
        [0.02, 0.34],
      ],
      { materialSlot: 'stone', colorOverride: STONE_DARK, segments: 14, flatShaded: true, groupId: 'hall' },
    ),
  );

  // Hall main timber drum wall
  elements.push(
    makeLathe(
      'hall-wall',
      'Circular Timber Wall',
      [0, 0.30, 0],
      [
        [1.68, 0.0],
        [1.66, 1.08],
        [0.02, 1.08],
      ],
      { materialSlot: 'wood', colorOverride: WOOD_BARK, segments: 14, flatShaded: true, groupId: 'hall' },
    ),
  );

  // 8 heavy vertical timber framing posts around the circular drum
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const px = Math.sin(a) * 1.67;
    const pz = Math.cos(a) * 1.67;
    elements.push(
      makeBox(
        `hall-post-${i + 1}`,
        `Hall Wall Post ${i + 1}`,
        [px, 0.26, pz],
        0.22,
        1.12,
        0.22,
        { materialSlot: 'wood', colorOverride: WOOD_DARK, groupId: 'hall', rotation: [0, a, 0], minDetail: 10 },
      ),
    );
  }

  // Bold X-braced timber panels on Rear (-Z), Left (-X), and Right (+X) walls
  const braceFaces = [
    { name: 'rear', angle: Math.PI },
    { name: 'left', angle: -Math.PI / 2 },
    { name: 'right', angle: Math.PI / 2 },
  ];
  for (const face of braceFaces) {
    const nx = Math.sin(face.angle);
    const nz = Math.cos(face.angle);
    const tx = Math.cos(face.angle);
    const tz = -Math.sin(face.angle);
    const dist = 1.66;
    const cx = nx * dist;
    const cz = nz * dist;
    // Recessed horizontal backing plank panel
    elements.push(
      makeBox(
        `hall-panel-${face.name}`,
        `Hall ${face.name} Panel`,
        [cx - nx * 0.04, 0.34, cz - nz * 0.04],
        1.32,
        0.92,
        0.10,
        { materialSlot: 'wood', colorOverride: WOOD_MID, groupId: 'hall', rotation: [0, face.angle, 0], minDetail: 15 },
      ),
    );
    // Bold top/bottom rails
    elements.push(
      makeBox(
        `hall-rail-bot-${face.name}`,
        `Hall ${face.name} Bottom Rail`,
        [cx, 0.32, cz],
        1.42,
        0.14,
        0.18,
        { materialSlot: 'wood', colorOverride: WOOD_WARM, groupId: 'hall', rotation: [0, face.angle, 0], minDetail: 20 },
      ),
    );
    elements.push(
      makeBox(
        `hall-rail-top-${face.name}`,
        `Hall ${face.name} Top Rail`,
        [cx, 1.14, cz],
        1.42,
        0.14,
        0.18,
        { materialSlot: 'wood', colorOverride: WOOD_WARM, groupId: 'hall', rotation: [0, face.angle, 0], minDetail: 20 },
      ),
    );
    // Bold diagonal X-braces
    const bl = [cx - tx * 0.58, 0.42, cz - tz * 0.58];
    const br = [cx + tx * 0.58, 0.42, cz + tz * 0.58];
    const tl = [cx - tx * 0.58, 1.16, cz - tz * 0.58];
    const tr = [cx + tx * 0.58, 1.16, cz + tz * 0.58];
    elements.push(
      makeBeamBetween(`hall-x1-${face.name}`, `Hall ${face.name} X-Brace 1`, bl, tr, 0.13, 0.13, {
        materialSlot: 'wood',
        colorOverride: WOOD_DARK,
        groupId: 'hall',
        minDetail: 20,
      }),
    );
    elements.push(
      makeBeamBetween(`hall-x2-${face.name}`, `Hall ${face.name} X-Brace 2`, br, tl, 0.13, 0.13, {
        materialSlot: 'wood',
        colorOverride: WOOD_DARK,
        groupId: 'hall',
        minDetail: 20,
      }),
    );
  }

  // ============================================================================
  // STAGE 2: Tiered Conical Striped War-Roofs, Glowing Energy Core & Apex Flag
  // ============================================================================
  // Lower conical war-roof (pure sloped profile for crisp radial plank & concentric stripe UVs!)
  elements.push(
    makeLathe(
      'roof-lower',
      'Lower War-Roof Cone',
      [0, 1.24, 0],
      [
        [2.20, 0.0],
        [1.76, 0.30],
        [1.40, 0.62],
        [1.10, 0.96],
        [0.86, 1.28],
      ],
      { materialSlot: 'roof', colorOverride: ROOF_HEX, segments: 28, groupId: 'roof', uvMode: 'lathe' },
    ),
  );
  // Dark solid underside cap under lower roof so no interior gap is ever visible
  elements.push(
    makeLathe(
      'roof-lower-cap',
      'Lower Roof Underside',
      [0, 1.23, 0],
      [
        [0.02, 0.0],
        [2.08, 0.0],
      ],
      { materialSlot: 'wood', colorOverride: VOID_DARK, segments: 24, groupId: 'roof' },
    ),
  );

  // Heavy lower roof eave rim shadow skirt
  elements.push(
    makeLathe(
      'roof-lower-rim',
      'Lower Roof Eave Rim',
      [0, 1.20, 0],
      [
        [2.14, 0.0],
        [2.18, 0.05],
        [2.02, 0.09],
      ],
      { materialSlot: 'wood', colorOverride: WOOD_DARK, segments: 28, groupId: 'roof', minDetail: 20 },
    ),
  );

  // 4 heavy diagonal corner spine rafters running cleanly toward the 4 corner stone horn pillars
  const diagAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
  diagAngles.forEach((a, idx) => {
    const pTop = [Math.sin(a) * 0.84, 2.52, Math.cos(a) * 0.84];
    const pBot = [Math.sin(a) * 2.02, 1.38, Math.cos(a) * 2.02];
    elements.push(
      makeBeamBetween(`rafter-diag-${idx + 1}`, `Diagonal Rafter ${idx + 1}`, pTop, pBot, 0.24, 0.16, {
        materialSlot: 'wood',
        colorOverride: WOOD_MID,
        groupId: 'roof',
        minDetail: 10,
      }),
    );
    // Forged iron strap band at lower tip
    const pBand = [Math.sin(a) * 1.84, 1.56, Math.cos(a) * 1.84];
    const pBand2 = [Math.sin(a) * 1.96, 1.44, Math.cos(a) * 1.96];
    elements.push(
      makeBeamBetween(`rafter-iron-${idx + 1}`, `Diagonal Rafter Iron ${idx + 1}`, pBand, pBand2, 0.28, 0.19, {
        materialSlot: 'gold',
        colorOverride: IRON_DARK,
        groupId: 'roof',
        minDetail: 30,
      }),
    );
  });

  // 3 thick rope-bound ridge logs protruding at Left (-X), Right (+X), and Rear (-Z) (exact TOP VIEW!)
  const ridgeAngles = [Math.PI * 0.5, -Math.PI * 0.5, Math.PI];
  ridgeAngles.forEach((a, idx) => {
    const pTop = [Math.sin(a) * 0.84, 2.50, Math.cos(a) * 0.84];
    const pBot = [Math.sin(a) * 2.28, 1.24, Math.cos(a) * 2.28];
    elements.push(
      makeBeamBetween(`rafter-card-${idx + 1}`, `Cardinal Ridge Log ${idx + 1}`, pTop, pBot, 0.28, 0.19, {
        materialSlot: 'wood',
        colorOverride: WOOD_WARM,
        groupId: 'roof',
        minDetail: 15,
      }),
    );
    // Braided rope wrap near mid-lower log
    const pRopeA = [Math.sin(a) * 1.72, 1.72, Math.cos(a) * 1.72];
    const pRopeB = [Math.sin(a) * 1.86, 1.60, Math.cos(a) * 1.86];
    elements.push(
      makeBeamBetween(`rafter-rope-${idx + 1}`, `Ridge Log Rope ${idx + 1}`, pRopeA, pRopeB, 0.33, 0.24, {
        materialSlot: 'trim',
        colorOverride: ROPE_HEX,
        groupId: 'roof',
        category: 'trim',
        minDetail: 35,
      }),
    );
  });

  // Clerestory base collar drum
  elements.push(
    makeLathe(
      'clerestory-collar-bot',
      'Clerestory Lower Collar',
      [0, 2.40, 0],
      [
        [0.94, 0.0],
        [0.98, 0.10],
        [0.88, 0.16],
      ],
      { materialSlot: 'wood', colorOverride: WOOD_DARK, segments: 16, groupId: 'clerestory' },
    ),
  );

  // HERO: Glowing Electric-Blue Clerestory Core (Fresnel `crystal` shader!)
  elements.push(
    makeLathe(
      'arcane-core-drum',
      'Энергетическое ядро',
      [0, 2.44, 0],
      [
        [0.78, 0.0],
        [0.82, 0.38],
        [0.76, 0.72],
        [0.02, 0.72],
      ],
      { materialSlot: 'crystal', colorOverride: CRYSTAL_CORE, segments: 12, flatShaded: true, groupId: 'clerestory' },
    ),
  );

  // Faceted obelisk crystal cluster inside clerestory for rich icy facets & sparkles
  elements.push({
    id: 'arcane-crystal-cluster',
    name: 'Магические кристаллы',
    type: 'ornate_crown',
    category: 'structure',
    minDetail: 15,
    groupId: 'clerestory',
    position: [0, 2.44, 0],
    rotation: [0, 0.3, 0],
    scale: [1, 1, 1],
    materialSlot: 'crystal',
    colorOverride: CRYSTAL_GLOW,
    params: {
      style: 'faceted_crystal',
      radius: 0.84,
      height: 0.78,
      segments: 8,
      crystalShape: 'obelisk_cluster',
      hasProngs: false,
      trimSlot: 'gold',
      trimColor: IRON_DARK,
      accentSlot: 'crystal',
      accentColor: CRYSTAL_GLOW,
      seed: 7,
    },
  });

  // Procedural Electric-Blue Lightning & Plasma Aura VFX under the upper roof!
  elements.push({
    id: 'arcane-lightning-ring',
    name: 'Кольцо электрических разрядов',
    type: 'energy_vfx',
    category: 'trim',
    minDetail: 15,
    groupId: 'clerestory',
    position: [0, 2.38, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'crystal',
    colorOverride: '#36bcff',
    params: {
      style: 'lightning_ring',
      radius: 0.90,
      outerRadius: 1.62,
      height: 0.84,
      boltCount: 12,
      branches: 2,
      thickness: 0.032,
      color: '#1f9eff',
      coreColor: '#ffffff',
      glowOpacity: 0.90,
      lightIntensity: 5.2,
      lightDistance: 5.0,
      sparkCount: 28,
      animate: true,
      seed: 11,
    },
  });

  // 8 thick slanted dark-wood clerestory support struts with forged iron bands
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const pBot = [Math.sin(a) * 0.88, 2.40, Math.cos(a) * 0.88];
    const pTop = [Math.sin(a) * 0.98, 3.16, Math.cos(a) * 0.98];
    elements.push(
      makeBeamBetween(`clerestory-strut-${i + 1}`, `Clerestory Strut ${i + 1}`, pBot, pTop, 0.14, 0.14, {
        materialSlot: 'wood',
        colorOverride: WOOD_DARK,
        groupId: 'clerestory',
      }),
    );
    // Iron strap collar mid-strut
    const pM1 = [Math.sin(a) * 0.92, 2.74, Math.cos(a) * 0.92];
    const pM2 = [Math.sin(a) * 0.94, 2.86, Math.cos(a) * 0.94];
    elements.push(
      makeBeamBetween(`clerestory-band-${i + 1}`, `Clerestory Strut Band ${i + 1}`, pM1, pM2, 0.18, 0.18, {
        materialSlot: 'gold',
        colorOverride: IRON_MID,
        groupId: 'clerestory',
        minDetail: 30,
      }),
    );
  }

  // 8 bold curved outward ivory bone horns right under the upper roof eave (signature spiky crown!)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const sx = Math.sin(a), sz = Math.cos(a);
    const hornPts = [
      [sx * 0.86, 2.98, sz * 0.86],
      [sx * 1.24, 2.94, sz * 1.24],
      [sx * 1.56, 3.08, sz * 1.56],
      [sx * 1.76, 3.32, sz * 1.76],
    ];
    elements.push(
      ...makeCurvedHorn(`eave-horn-${i + 1}`, `Upper Eave Horn ${i + 1}`, hornPts, 0.14, 0.014, {
        segments: 9,
        flatShaded: false,
        minDetail: 15,
      }),
    );
  }

  // Upper conical war-roof (concave flared pagoda swoop + crisp radial planks & crimson rings!)
  elements.push(
    makeLathe(
      'roof-upper',
      'Upper War-Roof Cone',
      [0, 3.10, 0],
      [
        [1.50, 0.0],
        [1.08, 0.22],
        [0.72, 0.48],
        [0.40, 0.74],
        [0.14, 0.96],
      ],
      { materialSlot: 'roof', colorOverride: ROOF_HEX, segments: 24, groupId: 'roof', uvMode: 'lathe' },
    ),
  );
  elements.push(
    makeLathe(
      'roof-upper-cap',
      'Upper Roof Underside',
      [0, 3.09, 0],
      [
        [0.02, 0.0],
        [1.40, 0.0],
      ],
      { materialSlot: 'wood', colorOverride: VOID_DARK, segments: 24, groupId: 'roof' },
    ),
  );

  // Upper eave rim wood skirt
  elements.push(
    makeLathe(
      'roof-upper-rim',
      'Upper Roof Eave Rim',
      [0, 3.06, 0],
      [
        [1.44, 0.0],
        [1.48, 0.05],
        [1.34, 0.08],
      ],
      { materialSlot: 'wood', colorOverride: WOOD_DARK, segments: 24, groupId: 'roof', minDetail: 20 },
    ),
  );

  // Apex War-Banner Mast, Mini Horns, Spearhead & Tattered Crimson Flag
  elements.push(
    makeLathe(
      'apex-mast',
      'War-Banner Mast',
      [0, 3.96, 0],
      [
        [0.14, 0.0],
        [0.11, 0.28],
        [0.075, 1.24],
        [0.055, 1.32],
      ],
      { materialSlot: 'wood', colorOverride: WOOD_DARK, segments: 10, groupId: 'apex' },
    ),
  );
  // Iron collars on mast
  [4.26, 4.98].forEach((cy, idx) => {
    elements.push(
      makeLathe(
        `apex-collar-${idx + 1}`,
        `Mast Iron Collar ${idx + 1}`,
        [0, cy, 0],
        [
          [0.115, 0.0],
          [0.125, 0.09],
          [0.105, 0.11],
        ],
        { materialSlot: 'gold', colorOverride: IRON_MID, segments: 10, groupId: 'apex', minDetail: 20 },
      ),
    );
  });
  // Top spearhead blade
  elements.push(
    makePolyExtrude(
      'apex-spearhead',
      'Apex Spearhead',
      [0, 5.14, 0],
      [
        [0, 0.0],
        [0.10, 0.14],
        [0.0, 0.44],
        [-0.10, 0.14],
      ],
      0.045,
      { materialSlot: 'gold', colorOverride: IRON_LIGHT, groupId: 'apex', category: 'trim' },
    ),
  );
  // Crossbar + paired mini ivory horns at Y = 5.08
  elements.push(
    makeBox('apex-crossbar', 'Apex Crossbar', [0, 5.04, 0], 0.42, 0.075, 0.08, {
      materialSlot: 'wood',
      colorOverride: WOOD_MID,
      groupId: 'apex',
      category: 'trim',
    }),
  );
  [-1, 1].forEach((s) => {
    const pts = [
      [s * 0.16, 5.08, 0],
      [s * 0.28, 5.14, 0],
      [s * 0.36, 5.26, 0],
    ];
    elements.push(
      ...makeCurvedHorn(`apex-horn-${s > 0 ? 'r' : 'l'}`, `Apex Mini Horn ${s > 0 ? 'R' : 'L'}`, pts, 0.055, 0.009, {
        segments: 6,
        minDetail: 20,
      }),
    );
  });
  // Tattered crimson cloth war-banner hanging toward +Z with gentle wind billow!
  elements.push(
    makePolyExtrude(
      'apex-flag',
      'Tattered Crimson War-Banner',
      [0, 4.30, 0.06],
      [
        [-0.22, 0.74],
        [0.22, 0.74],
        [0.20, 0.36],
        [0.24, 0.04],
        [0.12, 0.16],
        [0.02, 0.02],
        [-0.08, 0.18],
        [-0.21, 0.0],
        [-0.18, 0.34],
      ],
      0.04,
      {
        materialSlot: 'accent',
        colorOverride: BANNER_RED,
        groupId: 'apex',
        category: 'prop',
        bevelSize: 0.008,
        deform: { bendZ: -0.22, bulge: 0.10, jitter: 0.015 },
      },
    ),
  );
  // Subtle darker vertical fold strip on flag
  elements.push(
    makeBox('apex-flag-fold', 'War-Banner Fold', [0, 4.54, 0.085], 0.08, 0.44, 0.025, {
      materialSlot: 'accent',
      colorOverride: BANNER_DARK,
      groupId: 'apex',
      category: 'prop',
      minDetail: 35,
    }),
  );

  // Subtle arching electric-blue lightning crawling over upper roof apex (matches details.png!)
  elements.push({
    id: 'apex-lightning-arcs',
    name: 'Roof Apex Lightning Arcs VFX',
    type: 'energy_vfx',
    category: 'trim',
    minDetail: 25,
    groupId: 'apex',
    position: [0, 3.56, 0],
    rotation: [0, 0.4, 0],
    scale: [1, 1, 1],
    materialSlot: 'crystal',
    colorOverride: '#40c2ff',
    params: {
      style: 'lightning_arcs',
      radius: 0.48,
      outerRadius: 1.06,
      height: 0.68,
      boltCount: 4,
      branches: 1,
      thickness: 0.024,
      color: '#22a6ff',
      coreColor: '#ffffff',
      glowOpacity: 0.82,
      lightIntensity: 2.2,
      lightDistance: 3.0,
      sparkCount: 14,
      animate: true,
      seed: 29,
    },
  });

  // ============================================================================
  // STAGE 2B: 4 Massive Corner Boulder Horn Pillars + Catenary Iron Chains
  // ============================================================================
  const pillars = [
    { id: 'fl', name: 'Front-Left Horn Pillar', x: -1.72, z: 1.50, pierH: 1.92, peakY: 3.30, yawOut: Math.atan2(1.50, -1.72), chainY: 1.84 },
    { id: 'fr', name: 'Front-Right Horn Pillar', x: 1.72, z: 1.50, pierH: 1.92, peakY: 3.30, yawOut: Math.atan2(1.50, 1.72), chainY: 1.84 },
    { id: 'rl', name: 'Rear-Left Horn Pillar', x: -1.84, z: -1.68, pierH: 2.20, peakY: 4.02, yawOut: Math.atan2(-1.68, -1.84), chainY: 2.08 },
    { id: 'rr', name: 'Rear-Right Horn Pillar', x: 1.84, z: -1.68, pierH: 2.20, peakY: 4.02, yawOut: Math.atan2(-1.68, 1.84), chainY: 2.08 },
  ];
  for (const p of pillars) {
    elements.push(...makeCornerHornPillar(`pillar-${p.id}`, p.name, p.x, p.z, p.pierH, p.peakY, p.yawOut));
    // Catenary forged dark-iron chain from upper clerestory drum to pillar bracket
    const dLen = Math.hypot(p.x, p.z);
    const ux = p.x / dLen;
    const uz = p.z / dLen;
    const chainStart = [ux * 0.90, 2.84, uz * 0.90];
    const chainEnd = [p.x - ux * 0.36, p.chainY, p.z - uz * 0.36];
    elements.push(...makeChain(`chain-${p.id}`, `${p.name} Chain`, chainStart, chainEnd, 0.24, 10));
  }

  // Mini trophy skulls mounted on the upper outer sides of the front pillars (seen in LEFT/RIGHT views!)
  elements.push(...makeMiniSkull('trophy-skull-l', 'Left Pillar Trophy Skull', [-2.22, 1.90, 1.42], -Math.PI * 0.45, 0.72, 45));
  elements.push(...makeMiniSkull('trophy-skull-r', 'Right Pillar Trophy Skull', [2.22, 1.90, 1.42], Math.PI * 0.45, 0.72, 45));

  // Rear-Right pillar bullseye painted shield target & embedded battle-axe (exact RIGHT VIEW & TOP VIEW!)
  elements.push(
    makeLathe(
      'target-outer',
      'Target Shield Rim',
      [2.34, 1.26, -1.68],
      [
        [0.01, -0.02],
        [0.32, -0.02],
        [0.32, 0.05],
        [0.01, 0.05],
      ],
      { materialSlot: 'wood', colorOverride: WOOD_DARK, segments: 14, groupId: 'props', category: 'prop', minDetail: 35, rotation: [0, 0, -Math.PI / 2] },
    ),
  );
  elements.push(
    makeLathe(
      'target-white',
      'Target White Ring',
      [2.38, 1.26, -1.68],
      [
        [0.01, 0.0],
        [0.26, 0.0],
        [0.26, 0.04],
        [0.01, 0.04],
      ],
      { materialSlot: 'trim', colorOverride: BONE_TIP, segments: 14, groupId: 'props', category: 'prop', minDetail: 35, rotation: [0, 0, -Math.PI / 2] },
    ),
  );
  elements.push(
    makeLathe(
      'target-red',
      'Target Red Ring',
      [2.40, 1.26, -1.68],
      [
        [0.01, 0.0],
        [0.16, 0.0],
        [0.16, 0.035],
        [0.01, 0.035],
      ],
      { materialSlot: 'accent', colorOverride: BANNER_RED, segments: 14, groupId: 'props', category: 'prop', minDetail: 35, rotation: [0, 0, -Math.PI / 2] },
    ),
  );
  // Embedded sculpted crescent battle-axe stuck into target shield
  elements.push(
    ...makeDetailedBattleAxe('target-axe', 'Target Battle-Axe', [2.52, 1.24, -1.64], 1, 0, {
      groupId: 'props',
      minDetail: 45,
      scale: 0.72,
      haftTailZ: 0,
      rotation: [0.22, Math.PI * 0.48, -0.58],
    }),
  );

  // ============================================================================
  // STAGE 3: Hero Front Spiked Palisade Gate, Shields & Skull + Crossed Axes
  // ============================================================================
  // Wooden plank threshold bridge
  for (let i = 0; i < 4; i++) {
    elements.push(
      makeBox(`gate-plank-${i + 1}`, `Bridge Plank ${i + 1}`, [0, 0.04, 2.26 + i * 0.20], 0.96, 0.11, 0.17, {
        materialSlot: 'wood',
        colorOverride: i % 2 === 0 ? WOOD_WARM : WOOD_MID,
        groupId: 'gate',
      }),
    );
  }
  // Stone spiked cheek blocks flanking bridge
  [-0.56, 0.56].forEach((cx, idx) => {
    elements.push(
      makeBox(`gate-cheek-${idx + 1}`, `Gate Cheek Block ${idx + 1}`, [cx, 0.0, 2.66], 0.24, 0.26, 0.44, {
        materialSlot: 'stone',
        colorOverride: STONE_LIGHT,
        groupId: 'gate',
      }),
    );
    [2.52, 2.78].forEach((sz, j) => {
      elements.push(
        makeLathe(
          `gate-cheek-stud-${idx + 1}-${j + 1}`,
          `Cheek Stud ${idx + 1}-${j + 1}`,
          [cx, 0.26, sz],
          [
            [0.045, 0.0],
            [0.006, 0.09],
          ],
          { materialSlot: 'gold', colorOverride: IRON_LIGHT, segments: 4, flatShaded: true, groupId: 'gate', minDetail: 40 },
        ),
      );
    });
  });

  // 2 rugged stone gate piers with iron corner plates & pyramid studs
  [-0.78, 0.78].forEach((px, idx) => {
    elements.push(
      makeBox(`gate-pier-${idx + 1}`, `Gate Stone Pier ${idx + 1}`, [px, 0.0, 1.98], 0.48, 1.92, 0.52, {
        materialSlot: 'stone',
        colorOverride: STONE_MAIN,
        groupId: 'gate',
        bevelSize: 0.04,
      }),
    );
    elements.push(
      makeBox(`gate-pier-cap-${idx + 1}`, `Gate Pier Cap ${idx + 1}`, [px, 1.88, 1.98], 0.54, 0.22, 0.58, {
        materialSlot: 'stone',
        colorOverride: STONE_LIGHT,
        groupId: 'gate',
        bevelSize: 0.035,
      }),
    );
    // Iron corner collar plate + 2 tiny spikes on top
    elements.push(
      makeBox(`gate-pier-iron-${idx + 1}`, `Gate Pier Iron Plate ${idx + 1}`, [px, 1.72, 1.98], 0.57, 0.14, 0.60, {
        materialSlot: 'gold',
        colorOverride: IRON_DARK,
        groupId: 'gate',
        minDetail: 20,
      }),
    );
    [-0.14, 0.14].forEach((ox, s) => {
      elements.push(
        makeLathe(
          `gate-pier-stud-${idx + 1}-${s + 1}`,
          `Pier Spike ${idx + 1}-${s + 1}`,
          [px + ox, 2.08, 2.10],
          [
            [0.055, 0],
            [0.006, 0.11],
          ],
          { materialSlot: 'gold', colorOverride: IRON_LIGHT, segments: 4, flatShaded: true, groupId: 'gate', minDetail: 35 },
        ),
      );
    });
    // Detailed round planked orc shield with 4 scalloped iron brackets, rivets & domed boss (proud of axe hafts!)
    elements.push(...makeRoundShield(`gate-shield-${idx + 1}`, `Gate Shield ${idx + 1}`, [px, 1.44, 2.30], [0, 0, 0], 0.275));
  });

  // Heavy timber lintel beam spanning the gate
  elements.push(
    makeBox('gate-lintel', 'Gate Lintel Beam', [0, 1.56, 1.98], 1.78, 0.28, 0.36, {
      materialSlot: 'wood',
      colorOverride: WOOD_WARM,
      groupId: 'gate',
      bevelSize: 0.025,
    }),
  );

  // Dark recessed doorway interior backing
  elements.push(
    makeBox('gate-backing', 'Gate Dark Interior', [0, 0.12, 1.76], 1.16, 1.48, 0.08, {
      materialSlot: 'wood',
      colorOverride: VOID_DARK,
      groupId: 'gate',
    }),
  );

  // 6 vertical iron-tipped spiked portcullis poles
  for (let i = 0; i < 6; i++) {
    const gx = -0.45 + i * 0.18;
    elements.push(
      makeBox(`portcullis-pole-${i + 1}`, `Portcullis Pole ${i + 1}`, [gx, 0.12, 2.00], 0.068, 1.38, 0.068, {
        materialSlot: 'wood',
        colorOverride: WOOD_MID,
        groupId: 'gate',
      }),
    );
    elements.push(
      makeLathe(
        `portcullis-tip-${i + 1}`,
        `Portcullis Iron Tip ${i + 1}`,
        [gx, 1.46, 2.00],
        [
          [0.044, 0],
          [0.006, 0.13],
        ],
        { materialSlot: 'gold', colorOverride: IRON_LIGHT, segments: 4, flatShaded: true, groupId: 'gate', minDetail: 20 },
      ),
    );
  }
  // 3 horizontal portcullis crossbars + ring handle
  [0.42, 0.88, 1.30].forEach((by, i) => {
    elements.push(
      makeBox(`portcullis-bar-${i + 1}`, `Portcullis Crossbar ${i + 1}`, [0, by, 2.02], 1.14, 0.075, 0.06, {
        materialSlot: 'wood',
        colorOverride: WOOD_DARK,
        groupId: 'gate',
      }),
    );
  });
  elements.push(
    makeLathe(
      'portcullis-ring',
      'Gate Iron Ring Handle',
      [0.24, 0.88, 2.09],
      [
        [0.08, -0.02],
        [0.095, 0.0],
        [0.08, 0.02],
      ],
      { materialSlot: 'gold', colorOverride: IRON_LIGHT, segments: 12, groupId: 'gate', category: 'prop', minDetail: 40, rotation: [Math.PI / 2, 0, 0] },
    ),
  );

  // HERO: Gate Sculpted Skull, Twin Crescent Battle-Axes & Crossed Rear War Weapons (exact reference crest!)
  // 1. Rear crossed tapered wooden war-club (upper-left to lower-right behind skull)
  elements.push({
    id: 'crest-club-l',
    name: 'Crossed War-Club Haft',
    type: 'tapered_curve',
    category: 'prop',
    minDetail: 20,
    groupId: 'crest',
    position: [-0.52, 2.24, 2.22],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'wood',
    colorOverride: WOOD_WARM,
    params: {
      points: [
        [0, 0, 0],
        [0.44, -0.19, 0],
        [0.88, -0.36, 0],
      ],
      radiusStart: 0.054,
      radiusMid: 0.042,
      radiusEnd: 0.032,
      tubularSegments: 10,
      radialSegments: 10,
      capStart: true,
      capEnd: true,
      flatShaded: false,
    },
  });

  // 2. Rear crossed iron-guarded broadsword/blade (upper-right hilt to lower-left behind skull)
  elements.push(
    makeBeamBetween('crest-sword-hilt', 'Crossed Sword Hilt', [0.50, 2.20, 2.24], [0.24, 2.09, 2.24], 0.058, 0.058, {
      materialSlot: 'wood',
      colorOverride: WOOD_WARM,
      groupId: 'crest',
      category: 'prop',
      minDetail: 20,
    }),
  );
  elements.push(
    makeBeamBetween('crest-sword-blade', 'Crossed Sword Blade', [0.24, 2.09, 2.24], [-0.38, 1.84, 2.23], 0.068, 0.030, {
      materialSlot: 'gold',
      colorOverride: IRON_LIGHT,
      groupId: 'crest',
      category: 'prop',
      minDetail: 20,
    }),
  );
  elements.push(
    makeBox('crest-sword-guard', 'Crossed Sword Crossguard', [0.33, 2.09, 2.26], 0.056, 0.26, 0.056, {
      materialSlot: 'gold',
      colorOverride: IRON_DARK,
      bevelSize: 0.010,
      bevelThickness: 0.010,
      groupId: 'crest',
      category: 'prop',
      minDetail: 25,
      rotation: [0, 0, 0.36],
    }),
  );

  // 3. Twin detailed crescent double-beveled battle-axes flanking the skull right above the shields
  elements.push(
    ...makeDetailedBattleAxe('crest-axe-l', 'Left Gate Battle-Axe', [-0.47, 1.93, 2.31], -1, -0.56, {
      groupId: 'crest',
      minDetail: 20,
      scale: 0.96,
      haftLength: -0.38,
      haftTailZ: -0.05,
    }),
  );
  elements.push(
    ...makeDetailedBattleAxe('crest-axe-r', 'Right Gate Battle-Axe', [0.47, 1.93, 2.31], 1, 0.56, {
      groupId: 'crest',
      minDetail: 20,
      scale: 0.96,
      haftLength: -0.38,
      haftTailZ: -0.05,
    }),
  );

  // 4. Central sculpted ivory orc skull with angry V-brow, cheekbones, carved teeth & saber fangs
  elements.push(...makeMiniSkull('gate-skull', 'Gate Crest Skull', [0, 1.95, 2.36], 0, 1.16, 15));

  // ============================================================================
  // STAGE 3B: Outer Iron-Banded Log Palisade Ring, 8 Hero Spikes, Rear Pickets & Spears
  // ============================================================================
  const spikeAngles = [
    // Front gate flanking
    Math.atan2(2.44, -0.94),
    Math.atan2(2.44, 0.94),
    // Front-side
    Math.atan2(1.42, -2.26),
    Math.atan2(1.42, 2.26),
    // Mid-side
    Math.atan2(0.02, -2.66),
    Math.atan2(0.02, 2.66),
    // Rear-side (flanking behind corner pillars, keeping center -Z open!)
    Math.atan2(-1.42, -2.22),
    Math.atan2(-1.42, 2.22),
  ];
  spikeAngles.forEach((a, idx) => {
    const r = idx < 2 ? 2.60 : 2.66;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const h = idx < 2 ? 1.28 : 1.18 + (idx % 2) * 0.08;
    elements.push(...makeGiantPalisadeSpike(`palisade-spike-${idx + 1}`, `Palisade Spike ${idx + 1}`, x, z, -a, h, 0.25));
  });

  // Short upright bark logs filling every gap on front/left/right curved palisade arc!
  const logArcs = [
    // Between Front-Left & Left-Front
    { a0: Math.atan2(2.44, -0.94) - 0.14, a1: Math.atan2(1.42, -2.26) + 0.14, count: 4 },
    // Between Left-Front & Left-Mid
    { a0: Math.atan2(1.42, -2.26) - 0.14, a1: Math.atan2(0.02, -2.66) + 0.14, count: 3 },
    // Between Left-Mid & Left-Rear
    { a0: Math.atan2(0.02, -2.66) - 0.14, a1: Math.atan2(-1.42, -2.22) + 0.14, count: 3 },
    // Between Front-Right & Right-Front
    { a0: Math.atan2(2.44, 0.94) + 0.14, a1: Math.atan2(1.42, 2.26) - 0.14, count: 4 },
    // Between Right-Front & Right-Mid
    { a0: Math.atan2(1.42, 2.26) + 0.14, a1: Math.atan2(0.02, 2.66) - 0.14, count: 3 },
    // Between Right-Mid & Right-Rear
    { a0: Math.atan2(0.02, 2.66) + 0.14, a1: Math.atan2(-1.42, 2.22) - 0.14, count: 3 },
  ];
  let logIdx = 0;
  for (const arc of logArcs) {
    // Handle wrap-around cleanly by converting to continuous delta
    let dA = arc.a1 - arc.a0;
    if (dA > Math.PI) dA -= Math.PI * 2;
    if (dA < -Math.PI) dA += Math.PI * 2;
    for (let i = 0; i < arc.count; i++) {
      logIdx++;
      const t = arc.count === 1 ? 0.5 : i / (arc.count - 1);
      const a = arc.a0 + dA * t;
      const lx = Math.cos(a) * 2.64;
      const lz = Math.sin(a) * 2.64;
      const lh = 0.56 + ((logIdx * 37) % 5) * 0.036;
      const lr = 0.155 + ((logIdx * 19) % 3) * 0.012;
      elements.push(
        makeLathe(
          `palisade-log-${logIdx}`,
          `Palisade Log ${logIdx}`,
          [lx, 0, lz],
          [
            [lr * 1.04, 0],
            [lr, lh],
            [0.01, lh],
          ],
          { materialSlot: 'wood', colorOverride: logIdx % 2 === 0 ? WOOD_BARK : WOOD_DARK, segments: 9, flatShaded: true, groupId: 'palisade', minDetail: 10 },
        ),
      );
      // Warm light cut-end top cap disc
      elements.push(
        makeLathe(
          `palisade-log-cap-${logIdx}`,
          `Palisade Log Cap ${logIdx}`,
          [lx, lh - 0.01, lz],
          [
            [lr * 0.94, 0],
            [lr * 0.90, 0.03],
            [0.01, 0.03],
          ],
          { materialSlot: 'wood', colorOverride: WOOD_CUT, segments: 9, groupId: 'palisade', minDetail: 25 },
        ),
      );
      // Forged iron strap segments connecting consecutive logs
      if (i < arc.count - 1) {
        const na = arc.a0 + dA * ((i + 1) / (arc.count - 1));
        elements.push(
          makeBeamBetween(
            `palisade-band-${logIdx}`,
            `Palisade Iron Band ${logIdx}`,
            [lx, 0.34, lz],
            [Math.cos(na) * 2.64, 0.34, Math.sin(na) * 2.64],
            0.34,
            0.14,
            { materialSlot: 'gold', colorOverride: IRON_MID, groupId: 'palisade', category: 'support', minDetail: 20 },
          ),
        );
      }
    }
  }

  // Rear twin 4-stake tied picket fences flanking the rear X-braced wall (exact BACK VIEW & KEY DETAILS!)
  elements.push(...makePicketFence('rear-picket-l', 'Rear Picket Fence L', [-1.06, 0, -2.26], -0.22));
  elements.push(...makePicketFence('rear-picket-r', 'Rear Picket Fence R', [1.06, 0, -2.26], 0.22));

  // Side weapon racks: 3 tall angled wooden spears with forged iron spearheads on both left & right sides
  [-1, 1].forEach((side) => {
    const label = side < 0 ? 'Left' : 'Right';
    const baseOffsets = [
      [side * 1.94, 0.08, 0.16, -0.18],
      [side * 1.88, 0.08, 0.34, 0.06],
      [side * 1.98, 0.08, 0.50, 0.24],
    ];
    baseOffsets.forEach(([bx, by, bz, tiltZ], idx) => {
      const tx = bx + side * tiltZ * 0.6;
      const ty = 1.24 + idx * 0.08;
      const tz = bz + (idx - 1) * 0.10;
      elements.push(
        makeBeamBetween(`spear-${label.toLowerCase()}-${idx + 1}`, `${label} Spear ${idx + 1}`, [bx, by, bz], [tx, ty, tz], 0.042, 0.042, {
          materialSlot: 'wood',
          colorOverride: WOOD_WARM,
          groupId: 'props',
          category: 'prop',
          minDetail: 45,
        }),
      );
      elements.push(
        makeLathe(
          `spear-tip-${label.toLowerCase()}-${idx + 1}`,
          `${label} Spearhead ${idx + 1}`,
          [tx, ty - 0.02, tz],
          [
            [0.015, 0],
            [0.055, 0.08],
            [0.008, 0.26],
          ],
          { materialSlot: 'gold', colorOverride: IRON_LIGHT, segments: 4, flatShaded: true, groupId: 'props', category: 'prop', minDetail: 45 },
        ),
      );
    });
  });

  return {
    schemaVersion: 1,
    slug: 'orc-stronghold',
    name: 'Племенная деревянно-каменная крепость',
    description: 'Укреплённая деревянно-каменная крепость с полосатыми коническими крышами, светящимся синим магическим ядром, гигантскими рогами на угловых каменных башнях, цепями, воротами и кольцевым частоколом.',
    footprint: { width: 6, depth: 6 },
    defaultDetailLevel: 100,
    defaultLighting: {
      sunIntensity: 2.35,
      hemiIntensity: 0.78,
      fillIntensity: 0.34,
      envIntensity: 0.46,
      aoIntensity: 2.6,
      exposure: 1.08,
      handPaintStrength: 0.72,
      handPaintStyle: 'combo',
    },
    defaultDeform: {
      taper: 0.09,
      flare: 0.10,
      bulge: 0.05,
      sag: 0.06,
      leanX: 0.015,
      jitter: 0.016,
      yStart: 0.14,
      seed: 19,
    },
    palette: {
      wall: IRON_DARK,
      roof: ROOF_HEX,
      trim: BONE_MID,
      stone: STONE_MAIN,
      wood: WOOD_MID,
      glass: '#64d2ff',
      crystal: CRYSTAL_CORE,
      gold: IRON_MID,
      foliage: '#5d8a3c',
      grass: EARTH_HEX,
      accent: BANNER_RED,
    },
    defaultMaterialOverrides: {
      roof: {
        roughness: 0.80,
        metalness: 0.0,
        handPaintBlend: 0.44,
        texture: {
          url: '/api/buildings/orc-stronghold/textures/war_roof_planks.png',
          repeat: [1.0, 1.0],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 1.55,
          normalInvertY: false,
          roughnessLevel: 0.80,
          roughnessContrast: 1.0,
          aoStrength: 1.05,
          bumpScale: 0.022,
          tint: '#ffffff',
          handPaintBlend: 0.44,
        },
      },
      wood: {
        roughness: 0.84,
        metalness: 0.0,
        handPaintBlend: 0.50,
        texture: {
          url: '/api/buildings/orc-stronghold/textures/tribal_wood.png',
          repeat: [1.4, 1.4],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 1.35,
          normalInvertY: false,
          roughnessLevel: 0.84,
          roughnessContrast: 1.0,
          aoStrength: 0.92,
          bumpScale: 0.018,
          tint: '#ffffff',
          handPaintBlend: 0.50,
        },
      },
      stone: {
        roughness: 0.86,
        metalness: 0.0,
        handPaintBlend: 0.58,
        texture: {
          url: '/api/buildings/orc-stronghold/textures/rough_stone.png',
          repeat: [1.2, 1.2],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 1.75,
          normalInvertY: false,
          roughnessLevel: 0.86,
          roughnessContrast: 1.0,
          aoStrength: 1.15,
          bumpScale: 0.026,
          tint: '#ffffff',
          handPaintBlend: 0.58,
        },
      },
      gold: {
        roughness: 0.50,
        metalness: 0.34,
        handPaintBlend: 0.44,
      },
      trim: {
        roughness: 0.72,
        metalness: 0.0,
        handPaintBlend: 0.52,
      },
      accent: {
        roughness: 0.82,
        metalness: 0.0,
        handPaintBlend: 0.46,
      },
      grass: {
        roughness: 0.92,
        metalness: 0.0,
        handPaintBlend: 0.48,
        texture: {
          url: '/api/buildings/orc-stronghold/textures/stylized_turf.png',
          repeat: [1.5, 1.5],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 0.85,
          normalInvertY: false,
          roughnessLevel: 0.92,
          roughnessContrast: 0.95,
          aoStrength: 0.75,
          bumpScale: 0.014,
          tint: '#ffffff',
          handPaintBlend: 0.48,
        },
      },
    },
    referenceImage: '/api/buildings/orc-stronghold/reference',
    elements,
  };
}

async function main() {
  const args = process.argv.slice(2);
  let outPath = path.resolve('buildings/orc-stronghold/blueprint.json');
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out' && args[i + 1]) outPath = path.resolve(args[++i]);
  }
  const bp = buildOrcStrongholdBlueprint();
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(bp, null, 2) + '\n', 'utf8');
  console.log(`Generated orc-stronghold -> ${outPath} (${bp.elements.length} elements)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
