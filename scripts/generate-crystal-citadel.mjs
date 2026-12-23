#!/usr/bin/env node
/**
 * High-Craft Parametric Blueprint Compiler for `crystal-citadel`
 * ("Floating Crystal Citadel"), powered by the reusable sxz simple builder
 * high-detail generators (`floating_rock_island`, `curved_arcade_ring`, `ornate_crown`),
 * dedicated `crystal` jewel shader, 3D leaf & grass particle foliage, and seamless
 * hand-painted Auto-PBR textures (`defaultMaterialOverrides`).
 *
 * Strictly driven by measured coordinates from `buildings/crystal-citadel/reference-analysis.md`.
 *
 * Usage:
 *   node scripts/generate-crystal-citadel.mjs [--stage 1|2|3] [--out buildings/crystal-citadel/blueprint.json]
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const RIM_Y = 1.45; // Grass/rock seam; rock tips hover cleanly above Y = 0 shadow plane at Y = 0.20
const Y = (dy) => Number((RIM_Y + dy).toFixed(3));
const R3 = (n) => Number(n.toFixed(3));

function makeLathe(id, name, pos, profile, opts = {}) {
  return {
    id,
    name,
    type: 'custom_lathe',
    category: opts.category ?? 'structure',
    minDetail: opts.minDetail ?? 0,
    groupId: opts.groupId ?? 'citadel',
    position: pos.map(R3),
    rotation: (opts.rotation ?? [0, 0, 0]).map(R3),
    scale: (opts.scale ?? [1, 1, 1]).map(R3),
    materialSlot: opts.materialSlot ?? 'wall',
    ...(opts.colorOverride ? { colorOverride: opts.colorOverride } : {}),
    params: {
      profile: profile.map(([rx, ry]) => [R3(rx), R3(ry)]),
      segments: opts.segments ?? 24,
      flatShaded: Boolean(opts.flatShaded),
    },
  };
}

function makeExtrude(id, name, pos, points, opts = {}) {
  return {
    id,
    name,
    type: 'custom_extrude',
    category: opts.category ?? 'trim',
    minDetail: opts.minDetail ?? 35,
    groupId: opts.groupId ?? 'details',
    position: pos.map(R3),
    rotation: (opts.rotation ?? [0, 0, 0]).map(R3),
    scale: (opts.scale ?? [1, 1, 1]).map(R3),
    materialSlot: opts.materialSlot ?? 'stone',
    ...(opts.colorOverride ? { colorOverride: opts.colorOverride } : {}),
    params: {
      points: points.map(([px, py]) => [R3(px), R3(py)]),
      depth: R3(opts.depth ?? 0.08),
      bevelSize: R3(opts.bevelSize ?? 0.015),
      bevelThickness: R3(opts.bevelThickness ?? 0.015),
      bevelSegments: opts.bevelSegments ?? 2,
      centerZ: opts.centerZ ?? true,
    },
  };
}

function buildCitadelBlueprint(stage = 3) {
  const elements = [];

  // ==========================================================================
  // STAGE 1 — MACRO MASSING (Sculpted Floating Rock Island, 360° Arched Wall, Core Volumes)
  // ==========================================================================

  // 1A. Sculpted Voronoi-Fractured Floating Rock Island + Lush Grass Terrace & 3D Grass Blade Fringe
  // Uses `accent` slot dedicated to `cliff_rock.png` Auto-PBR normal/AO maps!
  elements.push({
    id: 'floating-rock-island',
    name: 'Floating Chiseled Rock Island',
    type: 'floating_rock_island',
    category: 'structure',
    minDetail: 0,
    groupId: 'island',
    position: [0, Y(-1.25), 0],
    rotation: [0, 0.15, 0],
    scale: [1, 1, 1],
    materialSlot: 'accent',
    params: {
      radius: 2.48,
      height: 1.26,
      rimOverhang: 0.19,
      radialSegments: 20,
      verticalRings: 8,
      cragCount: 10,
      fractureDepth: 0.34,
      grassCap: true,
      grassInset: 0.18,
      grassHeight: 0.15,
      grassColor: '#78bc3c',
      grassTufts: true,
      grassTuftDensity: 1.35,
      seed: 17,
    },
  });

  // Front Cobblestone Courtyard Paving (matches TOP VIEW warm sandy stone plaza!)
  elements.push(
    makeLathe(
      'front-forecourt-paving',
      'Front Courtyard Paving',
      [0, Y(0.13), 1.26],
      [
        [0.74, 0.0],
        [0.76, 0.04],
        [0.70, 0.06],
        [0.01, 0.06],
      ],
      {
        groupId: 'island',
        materialSlot: 'stone',
        colorOverride: '#d4c8b6',
        segments: 20,
        scale: [1.05, 1.0, 0.78],
      },
    ),
  );

  // 1B. TRUE 3D 360° UNBROKEN RECESSED ARCHED PERIMETER PARAPET WALL
  // Replaces 23 pasted flat pieces with genuine carved vaulted arched niches, piers, plinth & coping!
  elements.push({
    id: 'perimeter-arcade-ring',
    name: '360° Recessed Arched Perimeter Wall',
    type: 'curved_arcade_ring',
    category: 'structure',
    minDetail: 0,
    groupId: 'perimeter',
    position: [0, Y(0.12), 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'wall',
    colorOverride: '#d6cedc',
    params: {
      radius: 2.02,
      height: 0.46,
      thickness: 0.21,
      archCount: 22,
      arcStart: 0,
      arcAngle: Math.PI * 2,
      archStyle: 'arched',
      archWidthRatio: 0.56,
      archHeightRatio: 0.68,
      recessDepth: 0.115,
      openThrough: false,
      backingColor: '#31273e',
      glowingBacking: false,
      archTrimSlot: 'trim',
      archTrimColor: '#e7e0ee',
      pilasters: true,
      plinthHeight: 0.065,
      corniceHeight: 0.065,
      crenellations: false,
    },
  });

  // 1C. Inner Citadel Core Platform (solidifies central massing cleanly with zero daylight gaps)
  elements.push(
    makeLathe(
      'citadel-inner-plinth',
      'Inner Citadel Plinth',
      [0, Y(0.14), -0.18],
      [
        [1.22, 0.0],
        [1.24, 0.78],
        [1.18, 0.84],
        [0.01, 0.84],
      ],
      {
        groupId: 'core',
        materialSlot: 'stone',
        colorOverride: '#c8c0d0',
        segments: 24,
        scale: [1.02, 1.0, 0.72],
      },
    ),
  );

  // 1D. Central Crown Keep — Base Drum + Sculpted Gothic Chalice Neck + Recessed Gold-Bezel Crown Gallery
  elements.push(
    makeLathe(
      'central-keep-base',
      'Central Keep Base Drum',
      [0, Y(0.92), -0.52],
      [
        [0.48, 0.0],
        [0.44, 0.55],
        [0.40, 1.15],
        [0.44, 1.20],
        [0.44, 1.25],
        [0.01, 1.25],
      ],
      {
        groupId: 'central-keep',
        materialSlot: 'wall',
        colorOverride: '#d4ccda',
        segments: 24,
      },
    ),
  );
  elements.push({
    id: 'central-keep-chalice',
    name: 'Central Keep Gothic Chalice Shaft',
    type: 'ornate_crown',
    category: 'structure',
    minDetail: 0,
    groupId: 'central-keep',
    position: [0, Y(2.14), -0.52],
    rotation: [0, Math.PI / 6, 0],
    scale: [1, 1, 1],
    materialSlot: 'wall',
    colorOverride: '#dcd4e3',
    params: {
      style: 'gothic_chalice',
      radius: 0.37,
      topRadius: 0.52,
      height: 1.06,
      segments: 24,
      ribCount: 6,
      accentSlot: 'crystal',
      accentColor: '#f256ec',
    },
  });
  // Recessed 8-bay Crown Gallery Drum with Glowing Pink Crystal Windows & Sculpted Gold Bezels!
  elements.push({
    id: 'central-keep-crown-gallery',
    name: 'Central Keep Crystal Crown Gallery',
    type: 'curved_arcade_ring',
    category: 'structure',
    minDetail: 0,
    groupId: 'central-keep',
    position: [0, Y(3.16), -0.52],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'wall',
    colorOverride: '#dfd8e6',
    params: {
      radius: 0.465,
      height: 0.31,
      thickness: 0.16,
      archCount: 8,
      arcStart: 0,
      arcAngle: Math.PI * 2,
      archStyle: 'pointed',
      archWidthRatio: 0.54,
      archHeightRatio: 0.72,
      recessDepth: 0.08,
      openThrough: false,
      glowingBacking: true,
      backingSlot: 'crystal',
      backingColor: '#f86cee',
      archTrimSlot: 'gold',
      archTrimColor: '#e6ac40',
      pilasters: true,
      plinthHeight: 0.035,
      corniceHeight: 0.048,
      crenellations: false,
    },
  });

  // 1E. Tall Left-Front Ruby Spire Shaft + Outer Amethyst Spire + Mid-Left Pink Turret
  elements.push(
    makeLathe(
      'ruby-spire-shaft',
      'Tall Ruby Spire Flared Shaft',
      [-0.85, Y(0.50), 0.26],
      [
        [0.44, 0.0],
        [0.43, 0.44],
        [0.46, 0.48],
        [0.44, 0.54],
        [0.39, 0.62],
        [0.28, 1.02],
        [0.20, 1.52],
        [0.15, 1.98],
        [0.19, 2.04],
        [0.29, 2.14],
        [0.28, 2.22],
        [0.16, 2.28],
        [0.14, 2.42],
        [0.20, 2.50],
        [0.01, 2.50],
      ],
      {
        groupId: 'left-spires',
        materialSlot: 'wall',
        colorOverride: '#dcd4e2',
        segments: 24,
      },
    ),
  );
  elements.push(
    makeLathe(
      'amethyst-spire-shaft',
      'Outer Left Amethyst Spire Shaft',
      [-1.38, Y(0.52), 0.10],
      [
        [0.19, 0.0],
        [0.15, 0.16],
        [0.14, 1.52],
        [0.18, 1.68],
        [0.26, 1.82],
        [0.26, 1.88],
        [0.19, 1.90],
        [0.01, 1.90],
      ],
      {
        groupId: 'left-spires',
        materialSlot: 'wall',
        colorOverride: '#d6cedb',
        segments: 20,
      },
    ),
  );
  elements.push(
    makeLathe(
      'mid-left-turret-shaft',
      'Mid-Left Pink Turret Shaft',
      [-0.46, Y(1.35), 0.10],
      [
        [0.17, 0.0],
        [0.15, 0.56],
        [0.22, 0.70],
        [0.22, 0.76],
        [0.01, 0.76],
      ],
      {
        groupId: 'left-spires',
        materialSlot: 'wall',
        colorOverride: '#d4ccda',
        segments: 18,
      },
    ),
  );

  // 1F. Front-Right Flared Tiered Rotunda with Blind Pointed Arches & 3D Golden Dentil Spikes!
  elements.push({
    id: 'front-right-rotunda',
    name: 'Front-Right Flared Tiered Rotunda',
    type: 'ornate_crown',
    category: 'structure',
    minDetail: 0,
    groupId: 'right-rotunda',
    position: [0.72, Y(0.92), 0.24],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'wall',
    colorOverride: '#d7cfdd',
    params: {
      style: 'flared_rotunda',
      radius: 0.34,
      topRadius: 0.62,
      height: 1.48,
      segments: 24,
      tiers: 2,
      ribCount: 10,
      dentilCount: 12,
      trimSlot: 'gold',
      trimColor: '#e6aa3e',
    },
  });

  // 1G. Lower Front-Right Domed Annex with Warm Glowing Recessed Arched Windows!
  elements.push({
    id: 'front-right-annex-drum',
    name: 'Front-Right Lower Annex Gallery',
    type: 'curved_arcade_ring',
    category: 'structure',
    minDetail: 0,
    groupId: 'right-rotunda',
    position: [0.68, Y(0.50), 0.84],
    rotation: [0, 0.25, 0],
    scale: [1, 1, 1],
    materialSlot: 'wall',
    colorOverride: '#d4ccda',
    params: {
      radius: 0.455,
      height: 0.36,
      thickness: 0.16,
      archCount: 8,
      arcStart: 0,
      arcAngle: Math.PI * 2,
      archStyle: 'arched',
      archWidthRatio: 0.54,
      archHeightRatio: 0.64,
      recessDepth: 0.08,
      openThrough: false,
      glowingBacking: true,
      backingSlot: 'glass',
      backingColor: '#f5b850',
      archTrimSlot: 'trim',
      archTrimColor: '#e9e2f0',
      pilasters: true,
      plinthHeight: 0.045,
      corniceHeight: 0.05,
    },
  });

  // 1H. Right Outer Semicircular Recessed Colonnade & Mid-Right Annex Drum
  elements.push({
    id: 'right-outer-colonnade',
    name: 'Right Semicircular Arched Colonnade',
    type: 'curved_arcade_ring',
    category: 'structure',
    minDetail: 0,
    groupId: 'right-wing',
    position: [1.14, Y(0.50), -0.10],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'wall',
    colorOverride: '#d0c8d6',
    params: {
      radius: 0.60,
      height: 0.50,
      thickness: 0.22,
      archCount: 10,
      arcStart: 0,
      arcAngle: Math.PI * 2,
      archStyle: 'pointed',
      archWidthRatio: 0.56,
      archHeightRatio: 0.66,
      recessDepth: 0.10,
      openThrough: false,
      backingColor: '#342942',
      archTrimSlot: 'trim',
      archTrimColor: '#e5deec',
      pilasters: true,
      plinthHeight: 0.055,
      corniceHeight: 0.06,
    },
  });
  elements.push(
    makeLathe(
      'mid-right-annex-drum',
      'Mid-Right Domed Wing',
      [0.98, Y(0.95), -0.60],
      [
        [0.46, 0.0],
        [0.45, 0.24],
        [0.48, 0.28],
        [0.01, 0.28],
      ],
      {
        groupId: 'right-wing',
        materialSlot: 'wall',
        colorOverride: '#d0c8d6',
        segments: 22,
      },
    ),
  );

  // 1I. Rear-Left Crenellated Keep Drum with Real Recessed Pointed Windows & Battlements!
  elements.push({
    id: 'rear-left-keep-drum',
    name: 'Rear-Left Crenellated Keep Arcade',
    type: 'curved_arcade_ring',
    category: 'structure',
    minDetail: 0,
    groupId: 'rear-left',
    position: [-0.92, Y(0.88), -0.82],
    rotation: [0, 0.15, 0],
    scale: [1, 1, 1],
    materialSlot: 'wall',
    colorOverride: '#d2cad8',
    params: {
      radius: 0.66,
      height: 1.02,
      thickness: 0.24,
      archCount: 10,
      arcStart: 0,
      arcAngle: Math.PI * 2,
      archStyle: 'pointed',
      archWidthRatio: 0.48,
      archHeightRatio: 0.46,
      recessDepth: 0.11,
      openThrough: false,
      backingColor: '#322740',
      archTrimSlot: 'trim',
      archTrimColor: '#e4ddeb',
      pilasters: true,
      plinthHeight: 0.12,
      corniceHeight: 0.08,
      crenellations: true,
      merlonHeight: 0.145,
      merlonCount: 12,
    },
  });
  // Flared stone drip skirt collar around mid-height of rear-left keep
  elements.push(
    makeLathe(
      'rear-left-keep-skirt',
      'Rear-Left Keep Flared Molding',
      [-0.92, Y(1.50), -0.82],
      [
        [0.64, 0.0],
        [0.72, 0.05],
        [0.72, 0.10],
        [0.65, 0.16],
      ],
      {
        groupId: 'rear-left',
        category: 'trim',
        minDetail: 25,
        materialSlot: 'trim',
        colorOverride: '#dfd8e6',
        segments: 24,
      },
    ),
  );

  // 1J. Rear Central Fortified Bastion Wall (ashlar lower + recessed pointed gallery upper)
  elements.push({
    id: 'rear-central-bastion-lower',
    name: 'Rear Retaining Bastion Lower',
    type: 'facade_wall',
    category: 'structure',
    minDetail: 0,
    groupId: 'rear-bastion',
    position: [0.0, Y(0.14), -0.96],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'stone',
    colorOverride: '#c9c1d0',
    params: {
      width: 1.66,
      height: 0.84,
      depth: 0.78,
      wallThickness: 0.20,
      quoins: true,
      plinthHeight: 0.12,
      cornice: true,
      corniceHeight: 0.09,
      bevelSize: 0.03,
    },
  });
  elements.push({
    id: 'rear-central-bastion-upper',
    name: 'Rear Arched Gallery Wall',
    type: 'facade_wall',
    category: 'structure',
    minDetail: 0,
    groupId: 'rear-bastion',
    position: [0.0, Y(0.98), -0.90],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'wall',
    colorOverride: '#d4ccda',
    params: {
      width: 1.34,
      height: 0.56,
      depth: 0.66,
      wallThickness: 0.18,
      quoins: false,
      plinthHeight: 0.05,
      cornice: true,
      corniceHeight: 0.07,
      bevelSize: 0.028,
      openings: {
        back: [
          {
            rowY: 0.09,
            count: 5,
            width: 0.14,
            height: 0.30,
            style: 'pointed',
            mullions: false,
            hasSill: true,
            glowing: false,
            glassColor: '#322740',
          },
        ],
      },
    },
  });

  // 1K. DEEPLY RECESSED DOUBLE-TIER GOTHIC PORTAL (replaces 9 flat extrudes!)
  elements.push({
    id: 'central-gothic-portal',
    name: 'Central Double-Tier Gothic Portal',
    type: 'ornate_crown',
    category: 'structure',
    minDetail: 0,
    groupId: 'portal',
    position: [0.0, Y(0.50), 0.64],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'wall',
    colorOverride: '#d8d0df',
    params: {
      style: 'gothic_portal',
      width: 0.96,
      height: 1.62,
      depth: 0.58,
      tiers: 2,
      hasOculus: true,
      trimColor: '#eae3f2',
      accentSlot: 'crystal',
      accentColor: '#ee52ea',
    },
  });

  if (stage === 1) {
    return buildFinalEnvelope(elements);
  }

  // ==========================================================================
  // STAGE 2 — SECONDARY FORMS (Domes, Filigree Bands, Buttresses, Curved Stairs, Particle Cypresses)
  // ==========================================================================

  // 2A. Front-Right Smooth Velvety Plum Dome + 3D Sculpted Gold Filigree Collar Band
  elements.push({
    id: 'front-right-plum-dome',
    name: 'Front-Right Plum-Gold Dome',
    type: 'dome',
    category: 'structure',
    minDetail: 0,
    groupId: 'right-rotunda',
    position: [0.72, Y(2.38), 0.24],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'roof',
    colorOverride: '#a65c9a',
    params: {
      radius: 0.505,
      height: 0.35,
      drumHeight: 0.04,
      ribs: 0,
      lantern: false,
      finial: true,
      segments: 24,
    },
  });
  elements.push({
    id: 'front-right-dome-filigree',
    name: 'Front-Right Dome Gold Filigree Band',
    type: 'ornate_crown',
    category: 'trim',
    minDetail: 20,
    groupId: 'right-rotunda',
    position: [0.72, Y(2.40), 0.24],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'gold',
    params: {
      style: 'filigree_band',
      radius: 0.525,
      topRadius: 0.48,
      height: 0.16,
      ribCount: 14,
      trimSlot: 'gold',
    },
  });

  // 2B. Lower Front-Right Plum Dome + Gold Filigree Band
  elements.push({
    id: 'front-right-annex-dome',
    name: 'Lower Front-Right Plum Dome',
    type: 'dome',
    category: 'structure',
    minDetail: 0,
    groupId: 'right-rotunda',
    position: [0.68, Y(0.84), 0.84],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'roof',
    colorOverride: '#a65c9a',
    params: {
      radius: 0.445,
      height: 0.27,
      drumHeight: 0.02,
      ribs: 0,
      lantern: false,
      finial: true,
      segments: 22,
    },
  });
  elements.push({
    id: 'annex-dome-filigree',
    name: 'Lower Annex Gold Filigree Band',
    type: 'ornate_crown',
    category: 'trim',
    minDetail: 30,
    groupId: 'right-rotunda',
    position: [0.68, Y(0.85), 0.84],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'gold',
    params: {
      style: 'filigree_band',
      radius: 0.46,
      topRadius: 0.425,
      height: 0.11,
      ribCount: 12,
      trimSlot: 'gold',
    },
  });

  // 2C. Mid-Right Annex Plum Dome + Gold Filigree Band
  elements.push({
    id: 'mid-right-annex-dome',
    name: 'Mid-Right Plum Dome',
    type: 'dome',
    category: 'structure',
    minDetail: 15,
    groupId: 'right-wing',
    position: [0.98, Y(1.20), -0.60],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'roof',
    colorOverride: '#a65c9a',
    params: {
      radius: 0.445,
      height: 0.28,
      drumHeight: 0.02,
      ribs: 0,
      lantern: false,
      finial: false,
      segments: 20,
    },
  });
  elements.push({
    id: 'mid-right-dome-filigree',
    name: 'Mid-Right Dome Gold Filigree Band',
    type: 'ornate_crown',
    category: 'trim',
    minDetail: 35,
    groupId: 'right-wing',
    position: [0.98, Y(1.21), -0.60],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'gold',
    params: {
      style: 'filigree_band',
      radius: 0.455,
      topRadius: 0.42,
      height: 0.10,
      ribCount: 10,
      trimSlot: 'gold',
    },
  });

  // 2D. Rear-Left Wide Lavender Ribbed Dome + Gold Filigree Collar Band
  elements.push({
    id: 'rear-left-lavender-dome',
    name: 'Rear-Left Lavender Ribbed Dome',
    type: 'dome',
    category: 'structure',
    minDetail: 0,
    groupId: 'rear-left',
    position: [-0.92, Y(1.88), -0.82],
    rotation: [0, 0.2, 0],
    scale: [1, 1, 1],
    materialSlot: 'roof',
    colorOverride: '#8b68bc',
    params: {
      radius: 0.565,
      height: 0.41,
      drumHeight: 0.04,
      ribs: 10,
      lantern: false,
      finial: true,
      segments: 24,
    },
  });
  elements.push({
    id: 'rear-left-dome-filigree',
    name: 'Rear-Left Dome Gold Filigree Band',
    type: 'ornate_crown',
    category: 'trim',
    minDetail: 30,
    groupId: 'rear-left',
    position: [-0.92, Y(1.90), -0.82],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'gold',
    params: {
      style: 'filigree_band',
      radius: 0.575,
      topRadius: 0.535,
      height: 0.13,
      ribCount: 14,
      trimSlot: 'gold',
    },
  });

  // 2E. Rear-Right Plum Dome + Secondary Crystal Turret Shafts + Front-Right Mini Bartizan
  elements.push(
    makeLathe(
      'rear-right-dome-drum',
      'Rear-Right Upper Drum',
      [0.58, Y(1.42), -1.22],
      [
        [0.37, 0.0],
        [0.36, 0.46],
        [0.39, 0.50],
        [0.01, 0.50],
      ],
      {
        groupId: 'rear-right',
        materialSlot: 'wall',
        colorOverride: '#d1c9d8',
        segments: 20,
      },
    ),
  );
  elements.push({
    id: 'rear-right-plum-dome',
    name: 'Rear-Right Plum Dome',
    type: 'dome',
    category: 'structure',
    minDetail: 15,
    groupId: 'rear-right',
    position: [0.58, Y(1.90), -1.22],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'roof',
    colorOverride: '#a65c9a',
    params: {
      radius: 0.355,
      height: 0.26,
      drumHeight: 0.02,
      ribs: 0,
      lantern: false,
      finial: false,
      segments: 18,
    },
  });
  elements.push(
    makeLathe(
      'rear-right-crystal-turret-shaft',
      'Rear-Right Crystal Turret',
      [0.48, Y(1.52), -0.86],
      [
        [0.16, 0.0],
        [0.14, 0.46],
        [0.20, 0.58],
        [0.20, 0.64],
        [0.01, 0.64],
      ],
      {
        groupId: 'rear-right',
        minDetail: 25,
        materialSlot: 'wall',
        colorOverride: '#d6cedb',
        segments: 18,
      },
    ),
  );
  elements.push(
    makeLathe(
      'rear-left-crystal-turret-shaft',
      'Rear-Left Crystal Turret',
      [-0.48, Y(1.48), -1.42],
      [
        [0.16, 0.0],
        [0.14, 0.48],
        [0.20, 0.58],
        [0.20, 0.64],
        [0.01, 0.64],
      ],
      {
        groupId: 'rear-left',
        minDetail: 30,
        materialSlot: 'wall',
        colorOverride: '#d6cedb',
        segments: 18,
      },
    ),
  );
  elements.push({
    id: 'front-right-mini-bartizan',
    name: 'Front-Right Mini Turret',
    type: 'bartizan',
    category: 'trim',
    minDetail: 50,
    groupId: 'right-rotunda',
    position: [0.84, Y(1.12), 0.60],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'wall',
    colorOverride: '#d7cfdd',
    params: {
      radius: 0.14,
      height: 0.24,
      spireHeight: 0.22,
      corbelHeight: 0.14,
      windowCount: 2,
      finial: false,
    },
  });

  // 2F. Square Battlements on Rear Central Bastion + 4 Sloped Stone Buttresses
  for (let i = 0; i < 6; i++) {
    const mx = -0.58 + i * 0.232;
    elements.push(
      makeExtrude(
        `rear-bastion-merlon-${i + 1}`,
        `Bastion Merlon ${i + 1}`,
        [mx, Y(1.53), -1.21],
        [
          [-0.075, 0],
          [0.075, 0],
          [0.075, 0.14],
          [-0.075, 0.14],
        ],
        {
          groupId: 'rear-bastion',
          category: 'trim',
          minDetail: 35,
          depth: 0.10,
          bevelSize: 0.014,
          bevelThickness: 0.014,
          materialSlot: 'wall',
          colorOverride: '#d8d0e2',
        },
      ),
    );
  }
  for (const [idx, bx] of [-0.62, -0.22, 0.22, 0.62].entries()) {
    elements.push({
      id: `rear-bastion-buttress-${idx + 1}`,
      name: `Rear Buttress ${idx + 1}`,
      type: 'buttress',
      category: 'support',
      minDetail: 35,
      groupId: 'rear-bastion',
      position: [bx, Y(0.14), -1.38],
      rotation: [0, Math.PI, 0],
      scale: [1, 1, 1],
      materialSlot: 'stone',
      colorOverride: '#d1c8d8',
      params: {
        width: 0.17,
        height: 0.72,
        depth: 0.22,
        tiers: 2,
        style: 'sloped',
      },
    });
  }

  // 2G. Sweeping Curved Left-Side Stone Staircase (exact match to LEFT SIDE VIEW!)
  const stairSteps = 9;
  for (let i = 0; i < stairSteps; i++) {
    const t = i / (stairSteps - 1);
    const ang = -Math.PI * 0.56 - t * 0.78;
    const rad = 1.54 - t * 0.08;
    const sx = Math.cos(ang) * rad;
    const sz = Math.sin(ang) * rad;
    const stepTop = 0.14 + (t + 0.12) * 0.88;
    elements.push(
      makeExtrude(
        `left-stair-step-${i + 1}`,
        `Curved Stair Step ${i + 1}`,
        [sx, Y(0.14), sz],
        [
          [-0.17, 0],
          [0.17, 0],
          [0.17, stepTop - 0.14],
          [-0.17, stepTop - 0.14],
        ],
        {
          groupId: 'left-stairs',
          category: 'structure',
          minDetail: 0,
          rotation: [0, -ang + Math.PI / 2, 0],
          depth: 0.26,
          bevelSize: 0.015,
          bevelThickness: 0.015,
          materialSlot: 'stone',
          colorOverride: '#cdc5d5',
        },
      ),
    );
  }

  // 2H. 10 Bristling 3D Leaf-Particle Tuscan Cypress Trees (EXACT positions from top_grid.png!)
  const cypresses = [
    ['cypress-front-left', -0.40, 0.94, 0.90, 0.145, 25, '#4c8e32'],
    ['cypress-front-right-outer', 0.96, 1.50, 0.86, 0.145, 25, '#4e9133'],
    ['cypress-mid-right', 1.22, 0.62, 0.96, 0.155, 35, '#44842d'],
    ['cypress-mid-left', -1.16, 0.18, 1.10, 0.165, 30, '#46862e'],
    ['cypress-rear-far-left', -1.64, -1.24, 0.94, 0.15, 45, '#4c8d32'],
    ['cypress-rear-left-a', -0.82, -1.52, 1.06, 0.165, 35, '#43822c'],
    ['cypress-rear-left-b', -0.60, -1.58, 0.84, 0.135, 55, '#509436'],
    ['cypress-rear-right-a', 0.78, -1.54, 1.08, 0.165, 35, '#44832d'],
    ['cypress-rear-right-b', 1.02, -1.46, 0.84, 0.135, 55, '#4f9235'],
    ['cypress-rear-far-right', 1.52, -1.26, 0.98, 0.155, 45, '#46862e'],
  ];
  cypresses.forEach(([id, cx, cz, h, rad, minD, col], idx) => {
    elements.push({
      id,
      name: `Cypress Tree ${idx + 1}`,
      type: 'stylized_tree',
      category: 'foliage',
      minDetail: minD,
      groupId: 'foliage',
      position: [R3(cx), Y(0.14), R3(cz)],
      rotation: [0, R3(idx * 0.7), 0],
      scale: [1, 1, 1],
      materialSlot: 'foliage',
      params: {
        height: h,
        canopyRadius: rad,
        trunkRadius: 0.044,
        canopyColor: col,
        canopyTipColor: '#82c848',
        canopyShadowColor: '#2a5a1d',
        trunkColor: '#6d4c37',
        lobes: 6,
        shape: 'cypress',
        leafParticles: true,
        leafDensity: 1.3,
        grassTufts: true,
        seed: 21 + idx * 7,
      },
    });
  });

  if (stage === 2) {
    return buildFinalEnvelope(elements);
  }

  // ==========================================================================
  // STAGE 3 — FACETED TRANSLUCENT CRYSTALS (`crystal` SHADER!) & GOLD FILIGREE COLLARS
  // ==========================================================================

  // 3A. SIGNATURE CENTRAL BRILLIANT-CUT HEXAGONAL PINK DIAMOND CRYSTAL + 6 GOLD CLAW PRONGS
  elements.push({
    id: 'central-crown-crystal',
    name: 'Central Brilliant-Cut Pink Diamond',
    type: 'ornate_crown',
    category: 'structure',
    minDetail: 0,
    groupId: 'central-keep',
    position: [0, Y(3.41), -0.52],
    rotation: [0, Math.PI / 6, 0],
    scale: [1, 1, 1],
    materialSlot: 'crystal',
    colorOverride: '#f864ec',
    params: {
      style: 'faceted_crystal',
      crystalShape: 'diamond_crown',
      radius: 0.365,
      height: 0.55,
      segments: 6,
      hasProngs: true,
      trimSlot: 'gold',
      trimColor: '#e8ae42',
    },
  });

  // 3B. TALL LEFT RUBY-CRIMSON FLAME CRYSTAL SPIRE + ORNATE GOLD FILIGREE BANDS
  elements.push({
    id: 'ruby-spire-base-filigree',
    name: 'Ruby Spire Base Gold Filigree Band',
    type: 'ornate_crown',
    category: 'trim',
    minDetail: 30,
    groupId: 'left-spires',
    position: [-0.85, Y(0.84), 0.26],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'gold',
    params: {
      style: 'filigree_band',
      radius: 0.455,
      topRadius: 0.45,
      height: 0.16,
      ribCount: 12,
      trimSlot: 'gold',
    },
  });
  elements.push({
    id: 'ruby-spire-collar-filigree',
    name: 'Ruby Spire Upper Gold Collar',
    type: 'ornate_crown',
    category: 'trim',
    minDetail: 25,
    groupId: 'left-spires',
    position: [-0.85, Y(2.58), 0.26],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    materialSlot: 'gold',
    params: {
      style: 'filigree_band',
      radius: 0.295,
      topRadius: 0.275,
      height: 0.14,
      ribCount: 10,
      trimSlot: 'gold',
    },
  });
  elements.push({
    id: 'ruby-spire-crystal',
    name: 'Ruby-Crimson Faceted Teardrop Crystal',
    type: 'ornate_crown',
    category: 'structure',
    minDetail: 0,
    groupId: 'left-spires',
    position: [-0.85, Y(2.96), 0.26],
    rotation: [0, 0.2, 0],
    scale: [1, 1, 1],
    materialSlot: 'crystal',
    colorOverride: '#e63a38',
    params: {
      style: 'faceted_crystal',
      crystalShape: 'teardrop_flame',
      radius: 0.195,
      height: 1.00,
      segments: 8,
      hasProngs: true,
      trimSlot: 'gold',
      trimColor: '#e8ae42',
    },
  });

  // 3C. OUTER LEFT AMETHYST-VIOLET FLAME CRYSTAL SPIRE + GOLD CLAW PRONGS
  elements.push({
    id: 'amethyst-spire-crystal',
    name: 'Amethyst-Violet Faceted Teardrop Crystal',
    type: 'ornate_crown',
    category: 'structure',
    minDetail: 0,
    groupId: 'left-spires',
    position: [-1.38, Y(2.38), 0.10],
    rotation: [0, 0.35, 0],
    scale: [1, 1, 1],
    materialSlot: 'crystal',
    colorOverride: '#8844ec',
    params: {
      style: 'faceted_crystal',
      crystalShape: 'teardrop_flame',
      radius: 0.19,
      height: 1.02,
      segments: 8,
      hasProngs: true,
      trimSlot: 'gold',
      trimColor: '#e8ae42',
    },
  });

  // 3D. MID-LEFT, REAR-RIGHT & REAR-LEFT FACETED PINK CRYSTAL TURRET FLAMES
  elements.push({
    id: 'mid-left-pink-crystal',
    name: 'Mid-Left Pink Faceted Crystal',
    type: 'ornate_crown',
    category: 'structure',
    minDetail: 15,
    groupId: 'left-spires',
    position: [-0.46, Y(2.08), 0.10],
    rotation: [0, 0.1, 0],
    scale: [1, 1, 1],
    materialSlot: 'crystal',
    colorOverride: '#f868ee',
    params: {
      style: 'faceted_crystal',
      crystalShape: 'teardrop_flame',
      radius: 0.18,
      height: 0.68,
      segments: 8,
      hasProngs: true,
      trimSlot: 'gold',
      trimColor: '#e8ae42',
    },
  });
  elements.push({
    id: 'rear-right-crystal',
    name: 'Rear-Right Pink Faceted Crystal',
    type: 'ornate_crown',
    category: 'trim',
    minDetail: 25,
    groupId: 'rear-right',
    position: [0.48, Y(2.12), -0.86],
    rotation: [0, 0.4, 0],
    scale: [1, 1, 1],
    materialSlot: 'crystal',
    colorOverride: '#f664ea',
    params: {
      style: 'faceted_crystal',
      crystalShape: 'teardrop_flame',
      radius: 0.17,
      height: 0.64,
      segments: 8,
      hasProngs: true,
      trimSlot: 'gold',
      trimColor: '#e8ae42',
    },
  });
  elements.push({
    id: 'rear-left-crystal',
    name: 'Rear-Left Pink Faceted Crystal',
    type: 'ornate_crown',
    category: 'trim',
    minDetail: 30,
    groupId: 'rear-left',
    position: [-0.48, Y(2.08), -1.42],
    rotation: [0, 0.25, 0],
    scale: [1, 1, 1],
    materialSlot: 'crystal',
    colorOverride: '#e658ea',
    params: {
      style: 'faceted_crystal',
      crystalShape: 'teardrop_flame',
      radius: 0.16,
      height: 0.56,
      segments: 8,
      hasProngs: true,
      trimSlot: 'gold',
      trimColor: '#e8ae42',
    },
  });

  // 3E. Subtle Courtyard Accent Shrubs (with 3D leaf particles!) tucking nicely around stair & portal
  const bushes = [
    ['courtyard-bush-left', -0.78, 1.38, 0.20, 45, '#5ca438'],
    ['courtyard-bush-right', 1.36, 1.06, 0.21, 50, '#5ca438'],
  ];
  bushes.forEach(([id, bx, bz, rad, minD, col], idx) => {
    elements.push({
      id,
      name: `Courtyard Bush ${idx + 1}`,
      type: 'stylized_bush',
      category: 'foliage',
      minDetail: minD,
      groupId: 'foliage',
      position: [R3(bx), Y(0.14), R3(bz)],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      materialSlot: 'grass',
      params: {
        radius: rad,
        heightScale: 0.72,
        color: col,
        lobes: 5,
        flowers: false,
        leafParticles: true,
        leafDensity: 1.25,
        grassTufts: true,
        seed: 71 + idx * 13,
      },
    });
  });

  return buildFinalEnvelope(elements);
}

function buildFinalEnvelope(elements) {
  return {
    schemaVersion: 1,
    slug: 'crystal-citadel',
    name: 'Парящая Кристальная Цитадель',
    description:
      'Stylized floating magical crystal citadel built with high-craft chiseled rock island, recessed curved arcades, Gothic tracery, Fresnel faceted crystals, Auto-PBR hand-paint textures, and 3D leaf/grass particles.',
    footprint: { width: 5, depth: 5 },
    palette: {
      wall: '#d6cedc',
      roof: '#a65c9a',
      trim: '#ebe4f2',
      stone: '#c7bfd0',
      wood: '#7a543c',
      glass: '#f5b850',
      crystal: '#f664ec',
      gold: '#e6aa3e',
      foliage: '#4c8d32',
      grass: '#79bc3d',
      accent: '#b48a6b',
    },
    defaultDetailLevel: 100,
    defaultLighting: {
      sunColor: '#fff2de',
      sunIntensity: 2.18,
      sunAzimuth: -48,
      sunElevation: 48,
      shadowSoftness: 6,
      shadowOpacity: 0.22,
      shadowTint: '#8573a0',
      hemiSkyColor: '#e2ebff',
      hemiGroundColor: '#ceb3a0',
      hemiIntensity: 0.62,
      fillColor: '#b7a4dc',
      fillIntensity: 0.30,
      aoEnabled: true,
      aoIntensity: 3.1,
      aoRadius: 0.50,
      aoDistanceFalloff: 0.68,
      aoTint: '#5e4a76',
      exposure: 1.05,
      handPaintStrength: 0.68,
      envIntensity: 0.34,
    },
    defaultMaterialOverrides: {
      wall: {
        handPaintBlend: 0.58,
        texture: {
          url: '/api/buildings/crystal-citadel/textures/ashlar_stone.png',
          repeat: [1.35, 1.35],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 1.45,
          normalInvertY: false,
          roughnessLevel: 0.86,
          roughnessContrast: 1.0,
          aoStrength: 1.1,
          bumpScale: 0.022,
          tint: '#ffffff',
          handPaintBlend: 0.58,
        },
      },
      stone: {
        handPaintBlend: 0.62,
        texture: {
          url: '/api/buildings/crystal-citadel/textures/ashlar_stone.png',
          repeat: [1.55, 1.55],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 1.85,
          normalInvertY: false,
          roughnessLevel: 0.89,
          roughnessContrast: 1.05,
          aoStrength: 1.25,
          bumpScale: 0.028,
          tint: '#ffffff',
          handPaintBlend: 0.62,
        },
      },
      accent: {
        handPaintBlend: 0.48,
        texture: {
          url: '/api/buildings/crystal-citadel/textures/cliff_rock.png',
          repeat: [0.9, 0.9],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 2.35,
          normalInvertY: false,
          roughnessLevel: 0.9,
          roughnessContrast: 1.15,
          aoStrength: 1.45,
          bumpScale: 0.036,
          tint: '#ffffff',
          handPaintBlend: 0.48,
        },
      },
      roof: {
        handPaintBlend: 0.55,
        texture: {
          url: '/api/buildings/crystal-citadel/textures/painted_dome.png',
          repeat: [1.3, 1.3],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 0.85,
          normalInvertY: false,
          roughnessLevel: 0.78,
          roughnessContrast: 0.95,
          aoStrength: 0.75,
          bumpScale: 0.014,
          tint: '#ffffff',
          handPaintBlend: 0.55,
        },
      },
      gold: {
        metalness: 0.46,
        handPaintBlend: 0.22,
        texture: {
          url: '/api/buildings/crystal-citadel/textures/gold_filigree.png',
          repeat: [1.1, 1.1],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 1.9,
          normalInvertY: false,
          roughnessLevel: 0.34,
          roughnessContrast: 1.1,
          aoStrength: 0.95,
          bumpScale: 0.025,
          tint: '#ffefa8',
          handPaintBlend: 0.22,
        },
      },
      grass: {
        handPaintBlend: 0.48,
        texture: {
          url: '/api/buildings/crystal-citadel/textures/stylized_turf.png',
          repeat: [1.5, 1.5],
          offset: [0, 0],
          rotation: 0,
          normalStrength: 0.8,
          normalInvertY: false,
          roughnessLevel: 0.88,
          roughnessContrast: 0.9,
          aoStrength: 0.75,
          bumpScale: 0.015,
          tint: '#ffffff',
          handPaintBlend: 0.48,
        },
      },
    },
    referenceImage: '/api/buildings/crystal-citadel/reference',
    elements,
  };
}

async function main() {
  const args = process.argv.slice(2);
  let stage = 3;
  let outPath = path.resolve('buildings/crystal-citadel/blueprint.json');
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--stage' && args[i + 1]) stage = Number(args[++i]);
    if (args[i] === '--out' && args[i + 1]) outPath = path.resolve(args[++i]);
  }
  const bp = buildCitadelBlueprint(stage);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(bp, null, 2) + '\n', 'utf8');
  console.log(`Generated crystal-citadel stage=${stage} -> ${outPath} (${bp.elements.length} elements)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
