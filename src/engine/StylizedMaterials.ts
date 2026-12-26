import * as THREE from 'three';
import {
  DEFAULT_DEFORM,
  DEFAULT_LIGHTING,
  DEFAULT_PALETTE,
  migrateLegacyMaterialOverride,
  resolveEffectiveMaterialLayers,
  type CustomMaterialOverride,
  type CustomTextureConfig,
  type DeformConfig,
  type HandPaintStyle,
  type LightingConfig,
  type MaterialColorFillMode,
  type MaterialSlotName,
  type ProceduralSurfaceType,
} from '../types/blueprint';
import {
  BUILDING_DEFORM_GLSL_HELPERS,
  isDeformActive,
  normalizeDeformConfig,
  type DeformBounds,
} from './geometry/deformers';
import { computeSunPosition } from './LightingRig';
import { mergeCustomMaterialOverrides } from './groupTransform';

const COLOR_FILL_MODE_INDEX: Record<MaterialColorFillMode, number> = {
  solid: 0,
  vertical_gradient: 1,
  radial_gradient: 2,
};

const HOVER_HIGHLIGHT_RGB: readonly [number, number, number] = [0.97, 0.72, 0.24];
const HOVER_HIGHLIGHT_STRENGTH = 0.72;

const HAND_PAINT_STYLE_INDEX: Record<HandPaintStyle, number> = {
  combo: 0,
  brush: 1,
  hatch: 2,
  halftone: 3,
};

export const PROCEDURAL_SURFACE_INDEX: Record<ProceduralSurfaceType, number> = {
  none: 0,
  wood_grain: 1,
  stone_moss: 2,
  plaster_stucco: 3,
  bark: 4,
  shingle_grain: 5,
};

const DEFAULT_TOP_COVER_COLOR = '#5e9c38';

let cachedHandPaintAtlas: THREE.DataTexture | null = null;
let cachedNoiseLUT: THREE.DataTexture | null = null;
const moduleProceduralCache = new Map<
  ProceduralTextureKind,
  { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } | null
>();

/**
 * Generates a single shared seamless 128x128 RGBA noise & Worley-Voronoi LUT (< 3ms):
 *  - R: smooth periodic value noise (low-mid freq)
 *  - G: smooth periodic value noise (higher freq)
 *  - B: periodic Worley/Voronoi F1 Euclidean distance
 *  - A: periodic Voronoi cell random ID
 */
export function getSharedNoiseLUT(): THREE.DataTexture {
  if (cachedNoiseLUT) return cachedNoiseLUT;

  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const rand = mulberry32(4219);

  const makeGrid = (cells: number): Float32Array => {
    const g = new Float32Array(cells * cells);
    for (let i = 0; i < g.length; i++) g[i] = rand();
    return g;
  };
  const sampleGrid = (grid: Float32Array, cells: number, u: number, v: number): number => {
    const fx = u * cells;
    const fy = v * cells;
    const x0 = Math.floor(fx) % cells;
    const y0 = Math.floor(fy) % cells;
    const x1 = (x0 + 1) % cells;
    const y1 = (y0 + 1) % cells;
    const tx = fx - Math.floor(fx);
    const ty = fy - Math.floor(fy);
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const a = grid[y0 * cells + x0];
    const b = grid[y0 * cells + x1];
    const c = grid[y1 * cells + x0];
    const d = grid[y1 * cells + x1];
    return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
  };

  const gLo = makeGrid(8);
  const gHi = makeGrid(16);

  const vCells = 6;
  const ptsX = new Float32Array(vCells * vCells);
  const ptsY = new Float32Array(vCells * vCells);
  const ptsId = new Float32Array(vCells * vCells);
  for (let cy = 0; cy < vCells; cy++) {
    for (let cx = 0; cx < vCells; cx++) {
      const idx = cy * vCells + cx;
      ptsX[idx] = cx + 0.12 + rand() * 0.76;
      ptsY[idx] = cy + 0.12 + rand() * 0.76;
      ptsId[idx] = rand();
    }
  }

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const vy = v * vCells;
    const cy = Math.floor(vy);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const r = sampleGrid(gLo, 8, u, v);
      const g = sampleGrid(gHi, 16, u, v);

      const vx = u * vCells;
      const cx = Math.floor(vx);
      let bestD2 = 8.0;
      let bestId = 0.5;
      for (let oy = -1; oy <= 1; oy++) {
        const ny = (cy + oy + vCells) % vCells;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = (cx + ox + vCells) % vCells;
          const idx = ny * vCells + nx;
          let dx = ptsX[idx] - vx;
          let dy = ptsY[idx] - vy;
          if (dx > vCells * 0.5) dx -= vCells;
          else if (dx < -vCells * 0.5) dx += vCells;
          if (dy > vCells * 0.5) dy -= vCells;
          else if (dy < -vCells * 0.5) dy += vCells;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestId = ptsId[idx];
          }
        }
      }
      const f1 = Math.min(1, Math.sqrt(bestD2));

      const p = (y * size + x) * 4;
      data[p] = Math.max(0, Math.min(255, Math.round(r * 255)));
      data[p + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
      data[p + 2] = Math.max(0, Math.min(255, Math.round(f1 * 255)));
      data[p + 3] = Math.max(0, Math.min(255, Math.round(bestId * 255)));
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;

  cachedNoiseLUT = tex;
  return tex;
}

/**
 * Generates a single shared seamless 256x256 RGBA procedural texture atlas for
 * stylized hand-paint rendering (0 external assets, works in Browser + Node, ~4x faster startup):
 *  - R: Long directional flat-brush gouache strokes with bristle streaks
 *  - G: Short counter-angled painterly dabs with thick pigment edges
 *  - B: Hand-drawn cross-hatching strokes (primary + secondary diagonals)
 *  - A: Hand-drawn organic halftone distance field (variable dot sizing in shadows/joints)
 */
export function getSharedHandPaintAtlas(): THREE.DataTexture {
  if (cachedHandPaintAtlas) return cachedHandPaintAtlas;

  const size = 256;
  const data = new Uint8Array(size * size * 4);

  const rBuf = new Float32Array(size * size).fill(0.5);
  const gBuf = new Float32Array(size * size).fill(0.5);
  const bBuf = new Float32Array(size * size).fill(1.0);
  const aBuf = new Float32Array(size * size).fill(1.0);

  const rand = mulberry32(9473);

  const stampStroke = (
    buf: Float32Array,
    cx: number,
    cy: number,
    len: number,
    wid: number,
    angle: number,
    value: number,
    alpha: number,
    bristleFreq: number,
  ) => {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const halfL = len * 0.5;
    const halfW = wid * 0.5;
    const bound = Math.ceil(Math.hypot(halfL, halfW)) + 1;
    const ix0 = Math.floor(cx - bound);
    const ix1 = Math.ceil(cx + bound);
    const iy0 = Math.floor(cy - bound);
    const iy1 = Math.ceil(cy + bound);
    const bristlePhase = rand() * Math.PI * 2;

    for (let y = iy0; y <= iy1; y++) {
      const wy = ((y % size) + size) % size;
      const dy = y - cy;
      for (let x = ix0; x <= ix1; x++) {
        const wx = ((x % size) + size) % size;
        const dx = x - cx;
        const lx = dx * cos + dy * sin;
        const ly = -dx * sin + dy * cos;
        const u = lx / halfL;
        const v = ly / halfW;
        if (Math.abs(u) > 1.0 || Math.abs(v) > 1.0) continue;

        const r2 = u * u * u * u + v * v;
        if (r2 > 1.0) continue;

        const tipFade = Math.max(0, 1.0 - r2);
        const edgeRidge = 0.84 + 0.28 * Math.min(1, v * v * 1.4);
        const bristle =
          0.74 +
          0.26 * Math.sin(v * bristleFreq + bristlePhase + u * 1.1) +
          0.14 * Math.cos(v * bristleFreq * 2.1 - bristlePhase);
        const w = Math.min(1, tipFade * 2.4) * alpha * Math.max(0.25, Math.min(1.2, bristle * edgeRidge));

        const idx = wy * size + wx;
        buf[idx] = buf[idx] * (1 - w) + value * w;
      }
    }
  };

  // Channel R: Long directional flat-brush gouache strokes (~18 deg)
  for (let i = 0; i < 165; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const len = 29 + rand() * 49;
    const wid = 6.5 + rand() * 9;
    const ang = 0.32 + (rand() - 0.5) * 0.26;
    const val = i % 2 === 0 ? 0.14 + rand() * 0.24 : 0.64 + rand() * 0.30;
    stampStroke(rBuf, cx, cy, len, wid, ang, val, 0.58, 9.0 + rand() * 6.0);
  }

  // Channel G: Short energetic counter-angled brush dabs (~-36 deg)
  for (let i = 0; i < 310; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const len = 10 + rand() * 17;
    const wid = 4.5 + rand() * 7;
    const ang = -0.64 + (rand() - 0.5) * 0.42;
    const val = i % 2 === 0 ? 0.12 + rand() * 0.26 : 0.66 + rand() * 0.30;
    stampStroke(gBuf, cx, cy, len, wid, ang, val, 0.62, 7.0 + rand() * 5.0);
  }

  // Channel B: Hand-drawn 2-tier cross-hatching
  const drawHatchLayer = (count: number, baseAngle: number, targetMin: number) => {
    for (let i = 0; i < count; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const len = 24 + rand() * 42;
      const wid = 1.3 + rand() * 1.2;
      const ang = baseAngle + (rand() - 0.5) * 0.14;
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);
      const halfL = len * 0.5;
      const halfW = wid * 0.5;
      const bound = Math.ceil(Math.hypot(halfL, halfW)) + 1;
      const wavPhase = rand() * Math.PI * 2;
      const wavAmp = 0.2 + rand() * 0.4;

      for (let y = Math.floor(cy - bound); y <= Math.ceil(cy + bound); y++) {
        const wy = ((y % size) + size) % size;
        const dy = y - cy;
        for (let x = Math.floor(cx - bound); x <= Math.ceil(cx + bound); x++) {
          const wx = ((x % size) + size) % size;
          const dx = x - cx;
          const lx = dx * cos + dy * sin;
          const ly = -dx * sin + dy * cos + Math.sin(lx * 0.18 + wavPhase) * wavAmp;
          const u = Math.abs(lx) / halfL;
          const v = Math.abs(ly) / halfW;
          if (u > 1.0 || v > 1.0) continue;
          const pressure = (1.0 - u * u) * (1.0 - v * v);
          if (pressure <= 0.02) continue;
          const idx = wy * size + wx;
          const strokeInk = 1.0 - pressure * (1.0 - targetMin);
          if (strokeInk < bBuf[idx]) bBuf[idx] = strokeInk;
        }
      }
    }
  };
  drawHatchLayer(260, 0.56, 0.16);
  drawHatchLayer(180, -0.92, 0.44);

  // Channel A: Hand-drawn organic halftone dot distance field (16x16 staggered cells)
  const cells = 16;
  const cellSize = size / cells;
  const dotCenters: Array<{ x: number; y: number; sx: number; sy: number; ang: number }> = [];
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const stagger = (cy % 2) * 0.5;
      dotCenters.push({
        x: ((cx + stagger + 0.5 + (rand() - 0.5) * 0.18) * cellSize) % size,
        y: ((cy + 0.5 + (rand() - 0.5) * 0.18) * cellSize) % size,
        sx: 0.88 + rand() * 0.24,
        sy: 0.88 + rand() * 0.24,
        ang: rand() * Math.PI,
      });
    }
  }
  const maxDotR = cellSize * 0.56;
  for (const d of dotCenters) {
    const cos = Math.cos(d.ang);
    const sin = Math.sin(d.ang);
    const bound = Math.ceil(maxDotR * 1.25) + 1;
    for (let dy = -bound; dy <= bound; dy++) {
      const wy = ((Math.round(d.y) + dy) % size + size) % size;
      for (let dx = -bound; dx <= bound; dx++) {
        const wx = ((Math.round(d.x) + dx) % size + size) % size;
        const rx = (dx * cos + dy * sin) / (maxDotR * d.sx);
        const ry = (-dx * sin + dy * cos) / (maxDotR * d.sy);
        const dist = Math.hypot(rx, ry);
        if (dist < 1.0) {
          const idx = wy * size + wx;
          if (dist < aBuf[idx]) aBuf[idx] = dist;
        }
      }
    }
  }

  for (let i = 0; i < size * size; i++) {
    data[i * 4] = Math.max(0, Math.min(255, Math.round(rBuf[i] * 255)));
    data[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(gBuf[i] * 255)));
    data[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(bBuf[i] * 255)));
    data[i * 4 + 3] = Math.max(0, Math.min(255, Math.round(aBuf[i] * 255)));
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;

  cachedHandPaintAtlas = tex;
  return tex;
}
import {
  DEFAULT_PBR_MAX_RESOLUTION,
  generatePBRTexturesFromImageAsync,
  type GeneratedPBRPreviewUrls,
  type GeneratedPBRTextures,
} from './TexturePBRGenerator';

export type ProceduralTextureKind =
  | 'plaster'
  | 'shingle'
  | 'stone'
  | 'wood'
  | 'grass'
  | 'foliage'
  | 'none';

export interface StylizedMaterialSpec {
  slot: MaterialSlotName;
  color: string;
  roughness: number;
  metalness: number;
  emissive: string;
  emissiveIntensity: number;
  gradientTop: number;
  gradientBottom: number;
  textureKind: ProceduralTextureKind;
  bumpScale: number;
}

export interface MaterialOptions {
  colorOverride?: string;
  lockStaticColor?: boolean;
  customMaterial?: CustomMaterialOverride;
  elementKey?: string;
  vertexColors?: boolean;
  transparent?: boolean;
  opacity?: number;
  alphaMap?: THREE.Texture;
  alphaTest?: number;
  doubleSided?: boolean;
  emissive?: string;
  emissiveIntensity?: number;
}

/**
 * Returns calibrated Screen-2 casual hand-paint PBR defaults for each material slot.
 * Velvety matte roughness (0.78-0.92) for architecture, warm emissive glow for windows,
 * satin metallic finish for gold accents.
 */
export function createStylizedMaterialConfig(
  slot: MaterialSlotName,
  color: string,
): StylizedMaterialSpec {
  switch (slot) {
    case 'wall':
      return {
        slot,
        color,
        roughness: 0.86,
        metalness: 0.0,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.08,
        gradientBottom: 0.1,
        textureKind: 'plaster',
        bumpScale: 0.012,
      };
    case 'roof':
      return {
        slot,
        color,
        roughness: 0.81,
        metalness: 0.04,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.11,
        gradientBottom: 0.13,
        textureKind: 'shingle',
        bumpScale: 0.018,
      };
    case 'trim':
      return {
        slot,
        color,
        roughness: 0.84,
        metalness: 0.0,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.07,
        gradientBottom: 0.09,
        textureKind: 'plaster',
        bumpScale: 0.01,
      };
    case 'stone':
      return {
        slot,
        color,
        roughness: 0.9,
        metalness: 0.0,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.06,
        gradientBottom: 0.12,
        textureKind: 'stone',
        bumpScale: 0.022,
      };
    case 'wood':
      return {
        slot,
        color,
        roughness: 0.84,
        metalness: 0.0,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.06,
        gradientBottom: 0.1,
        textureKind: 'wood',
        bumpScale: 0.016,
      };
    case 'glass':
      return {
        slot,
        color,
        roughness: 0.22,
        metalness: 0.08,
        emissive: color,
        emissiveIntensity: 0.85,
        gradientTop: 0.04,
        gradientBottom: 0.04,
        textureKind: 'none',
        bumpScale: 0,
      };
    case 'crystal':
      return {
        slot,
        color,
        roughness: 0.14,
        metalness: 0.06,
        emissive: color,
        emissiveIntensity: 0.34,
        gradientTop: 0.16,
        gradientBottom: 0.18,
        textureKind: 'none',
        bumpScale: 0,
      };
    case 'gold':
      return {
        slot,
        color,
        roughness: 0.3,
        metalness: 0.6,
        emissive: '#78500a',
        emissiveIntensity: 0.18,
        gradientTop: 0.04,
        gradientBottom: 0.04,
        textureKind: 'none',
        bumpScale: 0,
      };
    case 'foliage':
      return {
        slot,
        color,
        roughness: 0.88,
        metalness: 0.0,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.1,
        gradientBottom: 0.12,
        textureKind: 'foliage',
        bumpScale: 0.008,
      };
    case 'grass':
      return {
        slot,
        color,
        roughness: 0.9,
        metalness: 0.0,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.08,
        gradientBottom: 0.1,
        textureKind: 'grass',
        bumpScale: 0.012,
      };
    case 'accent':
    default:
      return {
        slot: 'accent',
        color,
        roughness: 0.8,
        metalness: 0.05,
        emissive: '#000000',
        emissiveIntensity: 0,
        gradientTop: 0.07,
        gradientBottom: 0.09,
        textureKind: 'plaster',
        bumpScale: 0.012,
      };
  }
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates subtle near-white tileable hand-painted canvas maps (albedo + bump)
 * so untextured architectural slots read as velvety painted clay/plaster instead
 * of flat uniform plastic. Skips gracefully in headless Node environments.
 */
function createProceduralTexturePair(kind: ProceduralTextureKind): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} | null {
  if (kind === 'none' || typeof document === 'undefined') {
    return null;
  }

  const size = 256;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (!ctx || !bCtx) return null;

  const seedMap: Record<ProceduralTextureKind, number> = {
    plaster: 101,
    shingle: 202,
    stone: 303,
    wood: 404,
    grass: 505,
    foliage: 606,
    none: 0,
  };
  const rand = mulberry32(seedMap[kind]);

  // Helper that stamps across periodic tile boundaries for seamless wrapping
  const tileOffsets = [-size, 0, size];

  ctx.fillStyle = '#f8f6f3';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  if (kind === 'plaster') {
    for (let i = 0; i < 360; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const rx = 20 + rand() * 52;
      const ry = 10 + rand() * 26;
      const ang = rand() * Math.PI;
      const warm = rand() > 0.45;
      const alpha = 0.032 + rand() * 0.045;
      ctx.fillStyle = warm
        ? `rgba(255, 246, 232, ${alpha})`
        : `rgba(216, 210, 228, ${alpha})`;
      const bv = Math.round(112 + rand() * 36);
      bCtx.fillStyle = `rgba(${bv}, ${bv}, ${bv}, 0.14)`;
      for (const ox of tileOffsets) {
        for (const oy of tileOffsets) {
          if (x + ox < -rx || x + ox > size + rx || y + oy < -ry || y + oy > size + ry) continue;
          ctx.beginPath();
          ctx.ellipse(x + ox, y + oy, rx, ry, ang, 0, Math.PI * 2);
          ctx.fill();
          bCtx.beginPath();
          bCtx.ellipse(x + ox, y + oy, rx * 0.8, ry * 0.8, ang, 0, Math.PI * 2);
          bCtx.fill();
        }
      }
    }
  } else if (kind === 'stone') {
    // Seamless hand-painted subtle ashlar courses + beveled stone dabs
    const rows = 8;
    const rowH = size / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      const cols = 4;
      const colW = size / cols;
      const stagger = (r % 2) * (colW * 0.5);
      for (let c = -1; c <= cols; c++) {
        const bx = c * colW + stagger;
        const tone = Math.round(234 + (rand() - 0.5) * 26);
        const warm = Math.round((rand() - 0.5) * 10);
        ctx.fillStyle = `rgb(${Math.min(255, tone + warm)}, ${tone}, ${Math.min(255, tone - warm)})`;
        ctx.fillRect(bx + 3, y + 3, colW - 6, rowH - 6);
        // Subtle sunlit top highlight edge + cool bottom bevel
        ctx.fillStyle = 'rgba(255, 253, 248, 0.28)';
        ctx.fillRect(bx + 4, y + 4, colW - 8, 4);
        ctx.fillStyle = 'rgba(170, 162, 184, 0.24)';
        ctx.fillRect(bx + 4, y + rowH - 7, colW - 8, 4);
        // Mortar groove
        ctx.strokeStyle = 'rgba(155, 148, 168, 0.34)';
        ctx.lineWidth = 3;
        ctx.strokeRect(bx + 1.5, y + 1.5, colW - 3, rowH - 3);

        const bv = Math.round(138 + (rand() - 0.5) * 28);
        bCtx.fillStyle = `rgb(${bv}, ${bv}, ${bv})`;
        bCtx.fillRect(bx + 4, y + 4, colW - 8, rowH - 8);
        bCtx.strokeStyle = 'rgb(62, 62, 62)';
        bCtx.lineWidth = 4;
        bCtx.strokeRect(bx + 2, y + 2, colW - 4, rowH - 4);
      }
    }
    // Painterly gouache speckles over ashlar
    for (let i = 0; i < 240; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const rad = 8 + rand() * 24;
      const tone = Math.round(224 + rand() * 30);
      ctx.fillStyle = `rgba(${tone}, ${tone - 3}, ${tone - 5}, 0.1)`;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'shingle') {
    for (let i = 0; i < 420; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const w = 5 + rand() * 14;
      const h = 34 + rand() * 68;
      const bright = rand() > 0.5;
      ctx.fillStyle = bright
        ? 'rgba(255, 255, 255, 0.065)'
        : 'rgba(176, 190, 218, 0.075)';
      ctx.fillRect(x, y, w, h);

      const bv = bright ? 158 : 102;
      bCtx.fillStyle = `rgba(${bv}, ${bv}, ${bv}, 0.18)`;
      bCtx.fillRect(x, y, w, h);
    }
  } else if (kind === 'wood') {
    for (let i = 0; i < 260; i++) {
      const y = rand() * size;
      const h = 2 + rand() * 7;
      const dark = rand() > 0.55;
      ctx.fillStyle = dark
        ? 'rgba(190, 168, 148, 0.13)'
        : 'rgba(255, 245, 232, 0.09)';
      ctx.fillRect(0, y, size, h);

      const bv = dark ? 98 : 152;
      bCtx.fillStyle = `rgba(${bv}, ${bv}, ${bv}, 0.22)`;
      bCtx.fillRect(0, y, size, h);
    }
  } else if (kind === 'grass' || kind === 'foliage') {
    for (let i = 0; i < 480; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const rx = 6 + rand() * 16;
      const ry = 14 + rand() * 34;
      const ang = (rand() - 0.5) * 0.9;
      const warm = rand() > 0.44;
      ctx.fillStyle = warm
        ? 'rgba(255, 252, 210, 0.09)'
        : 'rgba(182, 210, 186, 0.095)';
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, ang, 0, Math.PI * 2);
      ctx.fill();

      const bv = Math.round(108 + rand() * 44);
      bCtx.fillStyle = `rgba(${bv}, ${bv}, ${bv}, 0.16)`;
      bCtx.beginPath();
      bCtx.ellipse(x, y, rx * 0.7, ry * 0.7, ang, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.repeat.set(1.5, 1.5);
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.repeat.set(1.5, 1.5);
  bumpMap.needsUpdate = true;

  return { map, bumpMap };
}

interface SharedPbrBundle {
  url: string;
  albedoCanvas: HTMLCanvasElement;
  albedoTexture: THREE.CanvasTexture;
  pbr: GeneratedPBRTextures;
  roughnessLevel: number;
  roughnessContrast: number;
  repeatX: number;
  repeatY: number;
  offsetX: number;
  offsetY: number;
  rotation: number;
}

interface AttachedCustomResources {
  url: string;
  previewTargetKey: string;
  albedoTexture: THREE.CanvasTexture;
  pbr: GeneratedPBRTextures;
  ownsPbr: boolean;
  lastRoughnessLevel: number;
  lastRoughnessContrast: number;
  pendingRoughness: { level: number; contrast: number } | null;
  roughnessRafId: number | null;
  previewTimerId: ReturnType<typeof setTimeout> | null;
}

export interface StylizedUniforms {
  uStylizedEnabled: { value: number };
  uColorFillMode: { value: number };
  uGradTopColor: { value: THREE.Color };
  uGradBottomColor: { value: THREE.Color };
  uGradBias: { value: number };
  uGradContrast: { value: number };
  uPbrTintStrength: { value: number };
  uHoverHighlight: { value: THREE.Vector4 };
  uGlobalHandPaint: { value: number };
  uHandPaintStrength: { value: number };
  uMaterialHandPaintBlend: { value: number };
  uHandPaintStyle: { value: number };
  uHandPaintAtlas: { value: THREE.DataTexture };
  uNoiseLUT: { value: THREE.DataTexture };
  uBuildingRotCS: { value: THREE.Vector2 };
  uGradientTop: { value: number };
  uGradientBottom: { value: number };
  uProcSurfaceKind: { value: number };
  uProcSurfaceScale: { value: number };
  uProcSurfaceStrength: { value: number };
  uEdgeWear: { value: number };
  uTopCover: { value: number };
  uTopCoverColor: { value: THREE.Color };
  uHeightGradStrength: { value: number };
  uBuildingHeight: { value: number };
  uBrushNormalStrength: { value: number };
  uBrushNormalScale: { value: number };
  uBrushFacets: { value: number };
  uTranslucency: { value: number };
  uGlobalPainterly: { value: number };
  uGlobalPainterlyBands: { value: number };
  uGlobalPainterlyShadow: { value: THREE.Color };
  uGlobalFoliageSSS: { value: number };
  uSunDirection: { value: THREE.Vector3 };
  uIsFoliageSlot: { value: number };
  uTerminatorSharpness: { value: number };
  uTerminatorShift: { value: number };
  uTerminatorWarmth: { value: number };
  uTerminatorColor: { value: THREE.Color };
  uRimIntensity: { value: number };
  uShadowTintColor: { value: THREE.Color };
  uFoliageHueRange: { value: number };
  uFoliageSatRange: { value: number };
  uFoliageValRange: { value: number };
  uFoliageCrownGradient: { value: number };
}

interface CachedMaterialEntry {
  material: THREE.MeshStandardMaterial;
  slot: MaterialSlotName;
  elementKey?: string;
  staticColorOverride?: string;
  lockStaticColor?: boolean;
  staticEmissive?: string;
  staticEmissiveIntensity?: number;
  adHocOverride?: CustomMaterialOverride;
  spec: StylizedMaterialSpec;
  loadingUrl?: string;
}

interface SharedPainterlyGlobals {
  painterly: { value: number };
  painterlyBands: { value: number };
  painterlyShadow: { value: THREE.Color };
  foliageSSS: { value: number };
  sunDirection: { value: THREE.Vector3 };
  terminatorSharpness: { value: number };
  terminatorShift: { value: number };
  terminatorWarmth: { value: number };
  terminatorColor: { value: THREE.Color };
  rimIntensity: { value: number };
  shadowTintColor: { value: THREE.Color };
}

export interface SharedBuildingDeformGlobals {
  enabled: { value: number };
  boundsMin: { value: THREE.Vector3 };
  boundsMax: { value: THREE.Vector3 };
  paramsA: { value: THREE.Vector4 };
  paramsB: { value: THREE.Vector4 };
  paramsC: { value: THREE.Vector4 };
}

function attachHandPaintShader(
  material: THREE.MeshStandardMaterial,
  globalStrengthUniform: { value: number },
  globalStyleUniform: { value: number },
  buildingRotCSUniform: { value: THREE.Vector2 },
  buildingHeightUniform: { value: number },
  painterlyGlobals: SharedPainterlyGlobals,
  deformGlobals: SharedBuildingDeformGlobals,
  isFoliageSlot: boolean,
  gradientTop: number,
  gradientBottom: number,
  materialBlend: number,
): StylizedUniforms {
  const atlas = getSharedHandPaintAtlas();
  const noiseLUT = getSharedNoiseLUT();
  const uniforms: StylizedUniforms = {
    uStylizedEnabled: { value: 0 },
    uColorFillMode: { value: 0 },
    uGradTopColor: { value: new THREE.Color('#ffffff') },
    uGradBottomColor: { value: new THREE.Color('#ffffff') },
    uGradBias: { value: 0 },
    uGradContrast: { value: 1 },
    uPbrTintStrength: { value: 1 },
    uHoverHighlight: { value: new THREE.Vector4(0, 0, 0, 0) },
    uGlobalHandPaint: globalStrengthUniform,
    uHandPaintStrength: globalStrengthUniform,
    uMaterialHandPaintBlend: { value: materialBlend },
    uHandPaintStyle: { value: globalStyleUniform.value },
    uHandPaintAtlas: { value: atlas },
    uNoiseLUT: { value: noiseLUT },
    uBuildingRotCS: buildingRotCSUniform,
    uGradientTop: { value: gradientTop },
    uGradientBottom: { value: gradientBottom },
    uProcSurfaceKind: { value: 0 },
    uProcSurfaceScale: { value: 1.0 },
    uProcSurfaceStrength: { value: 0 },
    uEdgeWear: { value: 0 },
    uTopCover: { value: 0 },
    uTopCoverColor: { value: new THREE.Color(DEFAULT_TOP_COVER_COLOR) },
    uHeightGradStrength: { value: 0 },
    uBuildingHeight: buildingHeightUniform,
    uBrushNormalStrength: { value: 0 },
    uBrushNormalScale: { value: 2.0 },
    uBrushFacets: { value: 0 },
    uTranslucency: { value: 0 },
    uGlobalPainterly: painterlyGlobals.painterly,
    uGlobalPainterlyBands: painterlyGlobals.painterlyBands,
    uGlobalPainterlyShadow: painterlyGlobals.painterlyShadow,
    uGlobalFoliageSSS: painterlyGlobals.foliageSSS,
    uSunDirection: painterlyGlobals.sunDirection,
    uIsFoliageSlot: { value: isFoliageSlot ? 1.0 : 0.0 },
    uTerminatorSharpness: painterlyGlobals.terminatorSharpness,
    uTerminatorShift: painterlyGlobals.terminatorShift,
    uTerminatorWarmth: painterlyGlobals.terminatorWarmth,
    uTerminatorColor: painterlyGlobals.terminatorColor,
    uRimIntensity: painterlyGlobals.rimIntensity,
    uShadowTintColor: painterlyGlobals.shadowTintColor,
    uFoliageHueRange: { value: 0 },
    uFoliageSatRange: { value: 0 },
    uFoliageValRange: { value: 0 },
    uFoliageCrownGradient: { value: 0 },
  };

  material.customProgramCacheKey = () => 'stylized_hand_paint_pbr_v5';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uStylizedEnabled = uniforms.uStylizedEnabled;
    shader.uniforms.uColorFillMode = uniforms.uColorFillMode;
    shader.uniforms.uGradTopColor = uniforms.uGradTopColor;
    shader.uniforms.uGradBottomColor = uniforms.uGradBottomColor;
    shader.uniforms.uGradBias = uniforms.uGradBias;
    shader.uniforms.uGradContrast = uniforms.uGradContrast;
    shader.uniforms.uPbrTintStrength = uniforms.uPbrTintStrength;
    shader.uniforms.uHoverHighlight = uniforms.uHoverHighlight;
    shader.uniforms.uGlobalHandPaint = uniforms.uGlobalHandPaint;
    shader.uniforms.uMaterialHandPaintBlend = uniforms.uMaterialHandPaintBlend;
    shader.uniforms.uHandPaintStyle = uniforms.uHandPaintStyle;
    shader.uniforms.uHandPaintAtlas = uniforms.uHandPaintAtlas;
    shader.uniforms.uNoiseLUT = uniforms.uNoiseLUT;
    shader.uniforms.uBuildingRotCS = uniforms.uBuildingRotCS;
    shader.uniforms.uGradientTop = uniforms.uGradientTop;
    shader.uniforms.uGradientBottom = uniforms.uGradientBottom;
    shader.uniforms.uProcSurfaceKind = uniforms.uProcSurfaceKind;
    shader.uniforms.uProcSurfaceScale = uniforms.uProcSurfaceScale;
    shader.uniforms.uProcSurfaceStrength = uniforms.uProcSurfaceStrength;
    shader.uniforms.uEdgeWear = uniforms.uEdgeWear;
    shader.uniforms.uTopCover = uniforms.uTopCover;
    shader.uniforms.uTopCoverColor = uniforms.uTopCoverColor;
    shader.uniforms.uHeightGradStrength = uniforms.uHeightGradStrength;
    shader.uniforms.uBuildingHeight = uniforms.uBuildingHeight;
    shader.uniforms.uBrushNormalStrength = uniforms.uBrushNormalStrength;
    shader.uniforms.uBrushNormalScale = uniforms.uBrushNormalScale;
    shader.uniforms.uBrushFacets = uniforms.uBrushFacets;
    shader.uniforms.uTranslucency = uniforms.uTranslucency;
    shader.uniforms.uGlobalPainterly = uniforms.uGlobalPainterly;
    shader.uniforms.uGlobalPainterlyBands = uniforms.uGlobalPainterlyBands;
    shader.uniforms.uGlobalPainterlyShadow = uniforms.uGlobalPainterlyShadow;
    shader.uniforms.uSunDirection = uniforms.uSunDirection;
    shader.uniforms.uIsFoliageSlot = uniforms.uIsFoliageSlot;
    shader.uniforms.uTerminatorSharpness = uniforms.uTerminatorSharpness;
    shader.uniforms.uTerminatorShift = uniforms.uTerminatorShift;
    shader.uniforms.uTerminatorWarmth = uniforms.uTerminatorWarmth;
    shader.uniforms.uTerminatorColor = uniforms.uTerminatorColor;
    shader.uniforms.uRimIntensity = uniforms.uRimIntensity;
    shader.uniforms.uShadowTintColor = uniforms.uShadowTintColor;
    shader.uniforms.uFoliageHueRange = uniforms.uFoliageHueRange;
    shader.uniforms.uFoliageSatRange = uniforms.uFoliageSatRange;
    shader.uniforms.uFoliageValRange = uniforms.uFoliageValRange;
    shader.uniforms.uFoliageCrownGradient = uniforms.uFoliageCrownGradient;
    shader.uniforms.uDeformEnabled = deformGlobals.enabled;
    shader.uniforms.uDeformBoundsMin = deformGlobals.boundsMin;
    shader.uniforms.uDeformBoundsMax = deformGlobals.boundsMax;
    shader.uniforms.uDeformParamsA = deformGlobals.paramsA;
    shader.uniforms.uDeformParamsB = deformGlobals.paramsB;
    shader.uniforms.uDeformParamsC = deformGlobals.paramsC;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec2 uBuildingRotCS;
${BUILDING_DEFORM_GLSL_HELPERS}
attribute vec2 aHandPaintAO;
attribute vec3 aLeafSeed;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec2 vHpAO;
varying vec3 vLeafSeed;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
vec3 hpObjNormal = objectNormal;
#ifdef USE_INSTANCING
  mat3 hpIm = mat3( instanceMatrix );
  hpObjNormal /= max( vec3( dot( hpIm[ 0 ], hpIm[ 0 ] ), dot( hpIm[ 1 ], hpIm[ 1 ] ), dot( hpIm[ 2 ], hpIm[ 2 ] ) ), vec3( 1e-6 ) );
  hpObjNormal = hpIm * hpObjNormal;
#endif
vWorldNormal = normalize( mat3( modelMatrix ) * hpObjNormal );`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vLocalPos = transformed;
vec4 hpWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  hpWp = instanceMatrix * hpWp;
#endif
hpWp = modelMatrix * hpWp;
vec3 bdFinalWorldPos = hpWp.xyz;
#ifndef USE_INSTANCING
  if ( uDeformEnabled > 0.5 ) {
    vec3 bdBPos = bdWorldToBuilding( hpWp.xyz );
    vec3 bdBDef = bdEvaluateDeform( bdBPos );
    vec3 bdBNrm = bdWorldToBuilding( vWorldNormal );
    vec3 bdBDefNrm = bdTransformNormal( bdBPos, bdBDef, bdBNrm );
    vWorldNormal = normalize( bdBuildingToWorld( bdBDefNrm ) );
    vec3 bdViewNrm = normalize( mat3( viewMatrix ) * vWorldNormal );
    transformedNormal = bdViewNrm;
    #ifndef FLAT_SHADED
      vNormal = bdViewNrm;
    #endif
    bdFinalWorldPos = bdBuildingToWorld( bdBDef );
  }
#endif
vWorldPos = bdFinalWorldPos;
// WebGL binds missing vertex attributes to vec2(0.0, 0.0); computed aHandPaintAO.x is always >= 0.18
vHpAO = ( aHandPaintAO.x + aHandPaintAO.y ) < 0.01 ? vec2( 1.0, 0.0 ) : aHandPaintAO;
vec3 hpLeafSeed = ( aLeafSeed.x + aLeafSeed.y + aLeafSeed.z ) < 0.001 ? vec3( 0.5, 0.5, 0.5 ) : aLeafSeed;
#ifdef USE_INSTANCING
  vec2 hpInstHash = fract( sin( vec2(
    dot( instanceMatrix[3].xyz, vec3( 12.9898, 78.233, 37.719 ) ),
    dot( instanceMatrix[3].xyz, vec3( 39.346, 11.135, 83.155 ) )
  ) ) * 43758.5453 );
  hpLeafSeed.x = fract( hpLeafSeed.x + hpInstHash.x );
  hpLeafSeed.y = fract( hpLeafSeed.y + hpInstHash.y );
#endif
vLeafSeed = hpLeafSeed;`,
      )
      .replace(
        '#include <project_vertex>',
        `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
  mvPosition = modelViewMatrix * mvPosition;
#else
  if ( uDeformEnabled > 0.5 ) {
    mvPosition = viewMatrix * vec4( bdFinalWorldPos, 1.0 );
  } else {
    mvPosition = modelViewMatrix * mvPosition;
  }
#endif
gl_Position = projectionMatrix * mvPosition;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
  #ifndef USE_INSTANCING
    if ( uDeformEnabled > 0.5 ) {
      worldPosition = vec4( bdFinalWorldPos, 1.0 );
    }
  #endif
#endif`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uStylizedEnabled;
uniform float uColorFillMode;
uniform vec3 uGradTopColor;
uniform vec3 uGradBottomColor;
uniform float uGradBias;
uniform float uGradContrast;
uniform float uPbrTintStrength;
uniform vec4 uHoverHighlight;
uniform float uGlobalHandPaint;
uniform float uMaterialHandPaintBlend;
uniform float uHandPaintStyle;
uniform sampler2D uHandPaintAtlas;
uniform sampler2D uNoiseLUT;
uniform vec2 uBuildingRotCS;
uniform float uGradientTop;
uniform float uGradientBottom;
uniform float uProcSurfaceKind;
uniform float uProcSurfaceScale;
uniform float uProcSurfaceStrength;
uniform float uEdgeWear;
uniform float uTopCover;
uniform vec3 uTopCoverColor;
uniform float uHeightGradStrength;
uniform float uBuildingHeight;
uniform float uBrushNormalStrength;
uniform float uBrushNormalScale;
uniform float uBrushFacets;
uniform float uTranslucency;
uniform float uGlobalPainterly;
uniform float uGlobalPainterlyBands;
uniform vec3 uGlobalPainterlyShadow;
uniform vec3 uSunDirection;
uniform float uIsFoliageSlot;
uniform float uTerminatorSharpness;
uniform float uTerminatorShift;
uniform float uTerminatorWarmth;
uniform vec3 uTerminatorColor;
uniform float uRimIntensity;
uniform vec3 uShadowTintColor;
uniform float uFoliageHueRange;
uniform float uFoliageSatRange;
uniform float uFoliageValRange;
uniform float uFoliageCrownGradient;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec2 vHpAO;
varying vec3 vLeafSeed;

// Fast NaN-safe RGB <-> HSV conversion for procedural foliage tone range
vec3 hpRgbToHsv( vec3 c ) {
  vec4 K = vec4( 0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0 );
  vec4 p = mix( vec4( c.bg, K.wz ), vec4( c.gb, K.xy ), step( c.b, c.g ) );
  vec4 q = mix( vec4( p.xyw, c.r ), vec4( c.r, p.yzx ), step( p.x, c.r ) );
  float d = q.x - min( q.w, q.y );
  float e = 1.0e-5;
  return vec3( abs( q.z + ( q.w - q.y ) / ( 6.0 * d + e ) ), d / ( q.x + e ), q.x );
}

vec3 hpHsvToRgb( vec3 c ) {
  vec3 p = abs( fract( c.xxx + vec3( 1.0, 2.0 / 3.0, 1.0 / 3.0 ) ) * 6.0 - 3.0 );
  return c.z * mix( vec3( 1.0 ), clamp( p - 1.0, 0.0, 1.0 ), clamp( c.y, 0.0, 1.0 ) );
}

// Evaluates Layer 1 color fill gradient (0=solid, 1=vertical_gradient, 2=radial_gradient)
vec3 hpEvalLayer1Gradient( vec3 localPos, vec3 bldgPos ) {
  float rawT = 0.5;
  if ( uColorFillMode < 1.5 ) {
    rawT = clamp( bldgPos.y / max( uBuildingHeight, 0.5 ), 0.0, 1.0 );
  } else {
    float rDist = length( vec3( localPos.x, localPos.y * 0.5, localPos.z ) );
    rawT = clamp( rDist / max( uBuildingHeight * 0.35, 0.75 ), 0.0, 1.0 );
  }
  float gT = clamp( ( rawT - 0.5 + uGradBias * 0.5 ) * uGradContrast + 0.5, 0.0, 1.0 );
  return mix( uGradBottomColor, uGradTopColor, gT );
}

// Fast LUT-backed 3D Voronoi F1 & value noise (2 texture taps instead of 27-cell hash loop + Ashima simplex)
vec4 hpVoronoi3D( vec3 p ) {
  vec4 sXY = texture2D( uNoiseLUT, p.xy * 0.1667 );
  vec4 sZY = texture2D( uNoiseLUT, p.zy * 0.1667 + vec2( 0.37, 0.71 ) );
  float f1 = mix( sXY.b, sZY.b, 0.48 );
  float rX = sXY.a;
  float rY = sZY.a;
  float rZ = fract( ( sXY.a + sZY.a ) * 1.6180339 );
  return vec4( max( f1, 1e-4 ), rX, rY, rZ );
}

float hpSimplex( vec2 v ) {
  vec2 s = texture2D( uNoiseLUT, v * 0.125 ).rg;
  return ( s.x * 0.65 + s.y * 0.35 ) * 2.0 - 1.0;
}

float hpFbm2( vec2 p ) {
  vec2 n1 = texture2D( uNoiseLUT, p * 0.085 ).rg;
  vec2 n2 = texture2D( uNoiseLUT, p * 0.195 + vec2( 0.31, 0.63 ) ).rg;
  float v = ( n1.x * 0.45 + n1.y * 0.27 + n2.x * 0.18 + n2.y * 0.10 );
  return v * 2.0 - 1.0;
}

vec3 hpTriplanarWeights( vec3 nrm ) {
  vec3 aw = abs( nrm );
  vec3 w = aw * aw;
  w = w * w;
  return w / max( w.x + w.y + w.z, 1e-4 );
}

float hpTriplanarFbm( vec3 pos, vec3 nrm, float scale ) {
  vec3 w = hpTriplanarWeights( nrm );
  float sx = hpFbm2( pos.zy * scale );
  float sy = hpFbm2( pos.xz * scale + vec2( 4.1, 7.3 ) );
  float sz = hpFbm2( pos.xy * scale + vec2( -3.7, 5.9 ) );
  return sx * w.x + sy * w.y + sz * w.z;
}

// Evaluates seamless 3D/triplanar stylized surface pattern in building-local space.
// Returns vec3( albedoMultiplier, roughnessDelta, bumpHeight )
vec3 hpEvalSurface( float kind, vec3 pos, vec3 nrm, float scale ) {
  vec3 w = hpTriplanarWeights( nrm );
  float sc = max( scale, 0.25 );

  if ( kind < 1.5 ) {
    // 1: wood_grain — domain-warped timber fibers, organic knots & subtle plank courses
    vec2 uvX = vec2( pos.z * 0.62, pos.y * 3.8 ) * sc;
    vec2 uvY = vec2( pos.x * 0.62, pos.z * 3.8 ) * sc;
    vec2 uvZ = vec2( pos.x * 0.62, pos.y * 3.8 ) * sc;

    float wX = hpFbm2( uvX * vec2( 1.2, 0.45 ) );
    float wY = hpFbm2( uvY * vec2( 1.2, 0.45 ) + vec2( 3.1, 1.7 ) );
    float wZ = hpFbm2( uvZ * vec2( 1.2, 0.45 ) + vec2( 6.4, -2.3 ) );

    float fX = 0.5 + 0.5 * sin( ( uvX.y + wX * 2.1 ) * 3.4 );
    float fY = 0.5 + 0.5 * sin( ( uvY.y + wY * 2.1 ) * 3.4 );
    float fZ = 0.5 + 0.5 * sin( ( uvZ.y + wZ * 2.1 ) * 3.4 );
    float grain = fX * w.x + fY * w.y + fZ * w.z;

    float fine = hpTriplanarFbm( pos * vec3( 0.85, 3.4, 0.85 ), nrm, sc * 2.2 ) * 0.5 + 0.5;
    float sX = 1.0 - smoothstep( 0.0, 0.08, abs( fract( pos.y * sc * 1.15 ) - 0.5 ) );
    float sY = 1.0 - smoothstep( 0.0, 0.08, abs( fract( pos.z * sc * 1.15 ) - 0.5 ) );
    float sZ = 1.0 - smoothstep( 0.0, 0.08, abs( fract( pos.y * sc * 1.15 ) - 0.5 ) );
    float seam = ( sX * w.x + sY * w.y + sZ * w.z ) * 0.65;

    float albedo = 0.90 + grain * 0.20 + ( fine - 0.5 ) * 0.14 - seam * 0.22;
    float roughD = ( 0.5 - grain ) * 0.10 + seam * 0.18;
    float height = grain * 0.52 + fine * 0.24 - seam * 0.48;
    return vec3( albedo, roughD, height );
  } else if ( kind < 2.5 ) {
    // 2: stone_moss — stratified mineral grain, fractured rock veins & chiseled specks
    float nLo = hpTriplanarFbm( pos, nrm, sc * 1.45 );
    float nHi = hpTriplanarFbm( pos + vec3( 5.3, -2.7, 3.1 ), nrm, sc * 4.4 );
    float strata = 0.5 + 0.5 * sin( pos.y * sc * 5.4 + nLo * 2.6 );
    float ridge = abs( hpTriplanarFbm( pos + vec3( -1.9, 4.2, 2.7 ), nrm, sc * 2.15 ) );
    float cCrack = clamp( 1.0 - ridge * 2.35, 0.0, 1.0 );
    float crack = cCrack * cCrack * cCrack;

    float albedo = 0.92 + strata * 0.14 + nHi * 0.11 - crack * 0.28;
    float roughD = crack * 0.16 - strata * 0.05 + nHi * 0.06;
    float height = strata * 0.42 + nLo * 0.34 - crack * 0.58;
    return vec3( albedo, roughD, height );
  } else if ( kind < 3.5 ) {
    // 3: plaster_stucco — warm hand-troweled lime blotches & delicate plaster micro-pitting
    float blotch = hpTriplanarFbm( pos, nrm, sc * 1.15 );
    vec3 warpPos = pos + vec3( blotch * 0.22, -blotch * 0.18, blotch * 0.16 );
    float trowel = hpTriplanarFbm( warpPos, nrm, sc * 2.65 );
    float grit = hpTriplanarFbm( pos + vec3( 2.4, 8.1, -4.2 ), nrm, sc * 8.2 );

    float albedo = 0.98 + blotch * 0.12 + trowel * 0.08 + grit * 0.04;
    float roughD = grit * 0.11 - blotch * 0.05;
    float height = trowel * 0.40 + grit * 0.22;
    return vec3( albedo, roughD, height );
  } else if ( kind < 4.5 ) {
    // 4: bark — deep vertical gnarled bark ridges & dark fissures wrapping smoothly around trunks
    vec2 bx = vec2( pos.z * 3.8, pos.y * 0.68 ) * sc;
    vec2 by = vec2( pos.x * 2.6, pos.z * 2.6 ) * sc;
    vec2 bz = vec2( pos.x * 3.8, pos.y * 0.68 ) * sc;

    float wx = hpSimplex( bx * 0.55 ) * 0.85;
    float wz = hpSimplex( bz * 0.55 + vec2( 4.2, -1.9 ) ) * 0.85;
    float rx = 1.0 - abs( hpSimplex( bx + vec2( wx, 0.0 ) ) );
    float ry = 1.0 - abs( hpSimplex( by + vec2( 2.7, -3.4 ) ) );
    float rz = 1.0 - abs( hpSimplex( bz + vec2( wz, 0.0 ) ) );
    float ridge = pow( clamp( rx * w.x + ry * w.y + rz * w.z, 1e-4, 1.0 ), 1.45 );
    float fissure = pow( clamp( 1.0 - ridge, 1e-4, 1.0 ), 2.2 );
    float rootShade = mix( 0.86, 1.0, smoothstep( 0.0, 0.55, pos.y ) );

    float albedo = ( 0.84 + ridge * 0.30 - fissure * 0.28 ) * rootShade;
    float roughD = fissure * 0.18 - ridge * 0.05;
    float height = ridge * 0.68 - fissure * 0.52;
    return vec3( albedo, roughD, height );
  } else {
    // 5: shingle_grain — weathered roof shingle streaks & subtle row-step tonal variation
    float streak = hpTriplanarFbm( pos * vec3( 2.6, 0.65, 2.6 ), nrm, sc * 2.2 );
    float rowNoise = hpTriplanarFbm( pos, nrm, sc * 0.95 ) * 0.18;
    float rowFrac = fract( pos.y * sc * 2.5 + rowNoise );
    float courseLip = smoothstep( 0.0, 0.14, rowFrac );
    float courseTone = 0.90 + rowFrac * 0.16;

    float albedo = ( courseTone + streak * 0.12 ) * ( 0.84 + 0.16 * courseLip );
    float roughD = ( 0.5 - rowFrac ) * 0.08 + streak * 0.08;
    float height = rowFrac * 0.52 + streak * 0.22 - ( 1.0 - courseLip ) * 0.35;
    return vec3( albedo, roughD, height );
  }
}

// Self-contained pixel-size-independent screen-space bump mapping (no USE_BUMPMAP dependency)
vec3 hpPerturbNormal( vec3 surfPos, vec3 surfNorm, float dHdx, float dHdy, float strength ) {
  vec3 vSigmaX = dFdx( surfPos );
  vec3 vSigmaY = dFdy( surfPos );
  vec3 vN = normalize( surfNorm );
  vec3 R1 = cross( vSigmaY, vN );
  vec3 R2 = cross( vN, vSigmaX );
  float fDet = dot( vSigmaX, R1 );
  if ( abs( fDet ) < 1e-7 ) return vN;
  vec3 worldGrad = ( sign( fDet ) / max( abs( fDet ), 1e-7 ) ) * ( dHdx * R1 + dHdy * R2 );
  float gLen = length( worldGrad );
  if ( gLen > 2.5 ) worldGrad *= ( 2.5 / gLen );
  return normalize( vN - strength * worldGrad );
}

vec4 hpTriplanarAtlas( vec3 pos, vec3 nrm, float scale ) {
  vec3 w = hpTriplanarWeights( nrm );

  vec2 wX = vec2( hpSimplex( pos.zy * 1.4 ), hpSimplex( pos.zy * 1.4 + vec2( 5.2, 1.3 ) ) ) * 0.045;
  vec2 wY = vec2( hpSimplex( pos.xz * 1.4 ), hpSimplex( pos.xz * 1.4 + vec2( 3.7, 7.1 ) ) ) * 0.045;
  vec2 wZ = vec2( hpSimplex( pos.xy * 1.4 ), hpSimplex( pos.xy * 1.4 + vec2( 8.1, 2.9 ) ) ) * 0.045;

  vec4 sx = texture2D( uHandPaintAtlas, pos.zy * scale + wX );
  vec4 sy = texture2D( uHandPaintAtlas, pos.xz * scale + wY );
  vec4 sz = texture2D( uHandPaintAtlas, pos.xy * scale + wZ );
  return sx * w.x + sy * w.y + sz * w.z;
}

vec2 hpTriplanarBrush( vec3 pos, vec3 nrm ) {
  vec4 aMain = hpTriplanarAtlas( pos, nrm, 0.52 );
  vec4 aFine = hpTriplanarAtlas( pos + vec3( 1.37, -0.83, 2.11 ), nrm, 1.15 );
  float longS = ( aMain.r - 0.5 ) * 2.0;
  float shortS = ( aFine.g - 0.5 ) * 2.0;
  float combined = clamp( longS * 0.62 + shortS * 0.52, -1.0, 1.0 );
  float poster = ( floor( ( combined * 0.5 + 0.5 ) * 5.0 ) + smoothstep( 0.22, 0.78, fract( ( combined * 0.5 + 0.5 ) * 5.0 ) ) ) / 5.0;
  float strokeVal = clamp( mix( combined, ( poster - 0.5 ) * 2.0, 0.42 ), -1.0, 1.0 );
  float roughMod = clamp( ( aFine.g - aMain.r ) * 1.6, -1.0, 1.0 );
  return vec2( strokeVal, roughMod );
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
// Building-local rotation-invariant coordinates shared by Layer 1 gradients and Layer 3 stylized shaders
vec3 hpPos = vec3(
  vWorldPos.x * uBuildingRotCS.x - vWorldPos.z * uBuildingRotCS.y,
  vWorldPos.y,
  vWorldPos.x * uBuildingRotCS.y + vWorldPos.z * uBuildingRotCS.x
);
float hpNLen = length( vWorldNormal );
vec3 hpSafeWN = hpNLen > 1e-5 ? ( vWorldNormal / hpNLen ) : vec3( 0.0, 1.0, 0.0 );
vec3 hpNrm = normalize( vec3(
  hpSafeWN.x * uBuildingRotCS.x - hpSafeWN.z * uBuildingRotCS.y,
  hpSafeWN.y,
  hpSafeWN.x * uBuildingRotCS.y + hpSafeWN.z * uBuildingRotCS.x
) );

// Layer 1: Independent vertical / radial color gradient (runs solo cleanly even when Layer 2/3 are off!)
if ( uColorFillMode > 0.5 && uPbrTintStrength > 0.001 ) {
  vec3 layer1Grad = hpEvalLayer1Gradient( vLocalPos, hpPos );
  diffuseColor.rgb *= mix( vec3( 1.0 ), layer1Grad, uPbrTintStrength );
}

// Layer 3: Single Hand-Paint source strictly gated by uStylizedEnabled (no hidden global multiplier!)
float hpRawEff = uStylizedEnabled * clamp( uMaterialHandPaintBlend, 0.0, 1.0 );
float hpEff = hpRawEff <= 0.0005 ? 0.0 : clamp( pow( hpRawEff, 0.72 ) * 1.16, 0.0, 1.0 );
float hpBrushRoughDelta = 0.0;
float hpPaintedCrevice = 0.0;
vec4 hpPatternSample = vec4( 0.5, 0.5, 1.0, 1.0 );
float hpSurfHeight = 0.0;
float hpSurfRoughDelta = 0.0;
float hpEdgeMask = 0.0;
float hpTopMask = 0.0;
float hpBrushHeight = 0.0;
float hpBrushDab = 0.5;
vec3 hpBrushCellTilt = vec3( 0.0 );
// Brush relief & facets are strictly driven by Layer 3 user sliders (no hidden global painterly auto-injection!)
float hpEffBrushNormal = uStylizedEnabled * clamp( uBrushNormalStrength, 0.0, 1.0 );
float hpEffBrushFacets = uStylizedEnabled * clamp( uBrushFacets, 0.0, 1.0 );

// A0. 3D Voronoi F1 + fBM Painted Normals & Flat-Brush Stroke Cells (impasto cone & painted-normal tower style)
if ( uStylizedEnabled > 0.5 && ( hpEffBrushNormal > 0.001 || hpEffBrushFacets > 0.001 ) ) {
  float bScale = max( uBrushNormalScale, 0.25 );
  float fbmWarp = hpTriplanarFbm( hpPos, hpNrm, bScale * 0.42 );
  vec3 brushCoord = ( hpPos + vec3( fbmWarp * 0.22, -fbmWarp * 0.16, fbmWarp * 0.20 ) ) * vec3( 1.0, 1.38, 1.0 ) * ( bScale * 0.62 );
  vec4 vor = hpVoronoi3D( brushCoord );
  float bristle = hpTriplanarFbm( hpPos * vec3( 1.0, 1.85, 1.0 ), hpNrm, bScale * 1.05 );
  float ridgeEdge = smoothstep( 0.0, 0.28, vor.x );
  hpBrushHeight = ( 1.0 - clamp( vor.x, 0.0, 1.2 ) ) * 0.58 + ridgeEdge * 0.24 + bristle * 0.18;
  hpBrushDab = clamp( vor.y * 0.72 + ( bristle * 0.5 + 0.5 ) * 0.28, 0.0, 1.0 );
  hpBrushCellTilt = ( vor.yzw - 0.5 ) * 2.0;

  // Painterly warm/cool gouache pigment variation per broad brush dab
  float pigAmp = max( hpEffBrushNormal, hpEffBrushFacets ) * 0.12;
  vec3 dabWarmCool = mix( vec3( 0.94, 0.96, 1.06 ), vec3( 1.07, 1.03, 0.93 ), vor.z );
  diffuseColor.rgb *= mix( vec3( 1.0 ), dabWarmCool * ( 0.93 + hpBrushDab * 0.15 ), min( 1.0, pigAmp * 4.2 ) );
}

// A. Seamless 3D Triplanar Procedural Surface Pattern (0=none, 1=wood, 2=stone, 3=plaster, 4=bark, 5=shingle)
if ( uStylizedEnabled > 0.5 && uProcSurfaceKind > 0.5 && uProcSurfaceStrength > 0.001 ) {
  vec3 hpSurf = hpEvalSurface( uProcSurfaceKind, hpPos, hpNrm, uProcSurfaceScale );
  diffuseColor.rgb *= mix( 1.0, hpSurf.x, uProcSurfaceStrength );
  hpSurfRoughDelta = hpSurf.y * uProcSurfaceStrength;
  hpSurfHeight = hpSurf.z;
}

// B. Hand-Paint Brush/Crevice/Ridge Stylization
if ( hpEff > 0.0005 ) {
  vec2 hpBrush = hpTriplanarBrush( hpPos, hpNrm );
  hpPatternSample = hpTriplanarAtlas( hpPos, hpNrm, 0.92 );
  float strokeVal = hpBrush.x;
  hpBrushRoughDelta = hpBrush.y;

  // Mode masks: 0=combo, 1=brush, 2=hatch, 3=halftone
  float mCombo = 1.0 - step( 0.5, uHandPaintStyle );
  float mBrushOnly = step( 0.5, uHandPaintStyle ) * ( 1.0 - step( 1.5, uHandPaintStyle ) );
  float brushWeight = clamp( mCombo * 0.92 + mBrushOnly * 1.15 + ( 1.0 - mCombo - mBrushOnly ) * 0.35, 0.0, 1.15 );

  // 1. Textured crevice/joint brush darkening (bold dark strokes at object joints, clean mid-faces!)
  float rawCrevice = clamp( 1.0 - vHpAO.x, 0.0, 1.0 );
  float strokeEdge = strokeVal * 0.24 * smoothstep( 0.03, 0.48, rawCrevice );
  hpPaintedCrevice = clamp( rawCrevice + strokeEdge, 0.0, 1.0 );
  float creviceCurve = pow( max( hpPaintedCrevice, 1e-4 ), 0.85 );
  float aoDarken = mix( 1.0, mix( 1.0, 0.44, creviceCurve ), hpEff * ( 0.72 + 0.28 * brushWeight ) );
  vec3 crevicePigment = mix( vec3( 1.0 ), vec3( 0.86, 0.80, 0.96 ), hpPaintedCrevice * hpEff * 0.72 );

  // 2. Expressive gouache long+short brush texture (centered at 1.0 so open middles keep their natural color!)
  float dabAmp = 0.24 * hpEff * brushWeight * ( 1.0 - 0.15 * hpPaintedCrevice );
  float dabVal = 1.0 + strokeVal * dabAmp;
  vec3 dabTemp = mix(
    vec3( 0.925, 0.955, 1.065 ),
    vec3( 1.065, 1.022, 0.925 ),
    strokeVal * 0.5 + 0.5
  );
  vec3 dabTint = mix( vec3( 1.0 ), dabTemp, hpEff * min( 1.0, brushWeight ) ) * dabVal;

  // 3. Exposed upper-edge / ridge dry-brush crisp highlight
  float ridgeMask = clamp( vHpAO.y, 0.0, 1.0 ) * ( 0.65 + 0.35 * ( strokeVal * 0.5 + 0.5 ) );
  vec3 ridgeLift = mix( vec3( 1.0 ), vec3( 1.18, 1.145, 1.06 ), ridgeMask * hpEff );

  // 4. Subtle vertical warmth gradient
  float hNorm = clamp( hpPos.y / 6.0, 0.0, 1.0 );
  float upFace = smoothstep( -0.25, 0.85, hpNrm.y );
  float warmMask = clamp( hNorm * 0.55 + upFace * 0.45, 0.0, 1.0 );
  vec3 warmTint = mix( vec3( 1.0 ), vec3( 1.05, 1.025, 0.96 ), warmMask * uGradientTop * hpEff * 1.4 );
  vec3 coolTint = mix( vec3( 1.0 ), vec3( 0.93, 0.91, 0.98 ), ( 1.0 - warmMask ) * uGradientBottom * hpEff * 1.1 );

  diffuseColor.rgb *= ( vec3( aoDarken ) * crevicePigment ) * dabTint * ridgeLift * warmTint * coolTint;
}

// C. Stylized Curvature Edge Wear / Rim Highlight (NaN-safe clamped fwidth denominator)
if ( uStylizedEnabled > 0.5 && uEdgeWear > 0.001 ) {
  float hpCurv = clamp( length( fwidth( vWorldNormal ) ) / max( length( fwidth( vWorldPos ) ), 1e-4 ), 0.0, 6.0 );
  float hpGeoEdge = smoothstep( 1.15, 4.2, hpCurv );
  float hpRidgeEdge = clamp( vHpAO.y, 0.0, 1.0 );
  hpEdgeMask = clamp( max( hpGeoEdge * 0.78, hpRidgeEdge * 0.85 ), 0.0, 1.0 ) * uEdgeWear;
  vec3 hpEdgeTint = mix( diffuseColor.rgb * 1.24 + vec3( 0.05, 0.045, 0.03 ), vec3( 1.0, 0.98, 0.92 ), 0.14 );
  diffuseColor.rgb = mix( diffuseColor.rgb, hpEdgeTint, hpEdgeMask * 0.72 );
}

// D. Upward-Normal Top Cover (Organic Moss / Snow / Dust Accumulation)
if ( uStylizedEnabled > 0.5 && uTopCover > 0.001 ) {
  float hpCoverNoise = hpTriplanarFbm( hpPos, hpNrm, 1.85 ) * 0.5 + 0.5;
  float hpUpScore = hpNrm.y + ( hpCoverNoise - 0.5 ) * 0.36 + ( 1.0 - vHpAO.x ) * 0.16;
  float hpCovThresh = mix( 0.82, 0.24, uTopCover );
  hpTopMask = smoothstep( hpCovThresh - 0.14, hpCovThresh + 0.18, hpUpScore ) * smoothstep( 0.0, 0.18, uTopCover );
  vec3 hpCovVar = uTopCoverColor * ( 0.90 + hpCoverNoise * 0.22 );
  diffuseColor.rgb = mix( diffuseColor.rgb, hpCovVar, clamp( hpTopMask * 0.92, 0.0, 0.94 ) );
}

// E. Building-Scale Ground-to-Crown Height Gradient
if ( uStylizedEnabled > 0.5 && uHeightGradStrength > 0.001 ) {
  float hpHFrac = clamp( hpPos.y / max( uBuildingHeight, 0.5 ), 0.0, 1.0 );
  vec3 hpGroundTint = vec3( 0.74, 0.73, 0.82 );
  vec3 hpCrownTint = vec3( 1.12, 1.09, 1.02 );
  vec3 hpHeightTint = hpHFrac < 0.42
    ? mix( hpGroundTint, vec3( 1.0 ), smoothstep( 0.0, 0.42, hpHFrac ) )
    : mix( vec3( 1.0 ), hpCrownTint, smoothstep( 0.42, 1.0, hpHFrac ) );
  diffuseColor.rgb *= mix( vec3( 1.0 ), hpHeightTint, uHeightGradStrength );
}

// F. Foliage Per-Leaf / Per-Cluster HSV Tone Range & Crown Gradient (Layer 3 only)
if ( uIsFoliageSlot > 0.5 && uStylizedEnabled > 0.5 ) {
  float fSpread = uFoliageHueRange + uFoliageSatRange + uFoliageValRange + uFoliageCrownGradient;
  if ( fSpread > 0.0005 ) {
    vec3 fHsv = hpRgbToHsv( max( diffuseColor.rgb, vec3( 0.0 ) ) );
    float leafJ = ( vLeafSeed.x - 0.5 ) * 2.0;
    float lobeJ = ( vLeafSeed.y - 0.5 ) * 2.0;
    float crownT = clamp( vLeafSeed.z, 0.0, 1.0 );
    float crownSigned = ( crownT - 0.45 ) * 2.0;

    float hueShift = ( leafJ * 0.55 + lobeJ * 0.45 ) * uFoliageHueRange - crownSigned * uFoliageCrownGradient * 0.045;
    float satShift = ( leafJ * 0.45 + lobeJ * 0.55 ) * uFoliageSatRange + ( crownT - 0.5 ) * uFoliageCrownGradient * 0.14;
    float valShift = ( leafJ * 0.50 + lobeJ * 0.50 ) * uFoliageValRange + crownSigned * uFoliageCrownGradient * 0.24;

    fHsv.x = fract( fHsv.x + hueShift + 1.0 );
    fHsv.y = clamp( fHsv.y + satShift, 0.0, 1.0 );
    fHsv.z = clamp( fHsv.z * ( 1.0 + valShift ), 0.02, 2.0 );
    diffuseColor.rgb = hpHsvToRgb( fHsv );
  }
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
if ( uStylizedEnabled > 0.5 && uProcSurfaceKind > 0.5 && uProcSurfaceStrength > 0.001 ) {
  roughnessFactor = clamp( roughnessFactor + hpSurfRoughDelta, 0.06, 1.0 );
}
if ( hpEff > 0.0005 ) {
  roughnessFactor = clamp( roughnessFactor + hpBrushRoughDelta * 0.13 * hpEff + hpPaintedCrevice * 0.09 * hpEff, 0.06, 1.0 );
}
if ( uStylizedEnabled > 0.5 && hpEdgeMask > 0.001 ) {
  roughnessFactor = clamp( roughnessFactor - hpEdgeMask * 0.14, 0.06, 1.0 );
}
if ( uStylizedEnabled > 0.5 && hpTopMask > 0.001 ) {
  float hpCovLum = dot( uTopCoverColor, vec3( 0.299, 0.587, 0.114 ) );
  float hpTargetCoverRough = mix( 0.90, 0.62, smoothstep( 0.45, 0.88, hpCovLum ) );
  roughnessFactor = mix( roughnessFactor, hpTargetCoverRough, hpTopMask * 0.78 );
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
// Foliage leaf-dab & vine cards carry pre-transferred spherical canopy-outward vertex normals;
// undo Three.js's DOUBLE_SIDED back-face flip so back-facing crossed cards stay sunlit with the canopy cloud!
#ifdef DOUBLE_SIDED
if ( uIsFoliageSlot > 0.5 ) {
  normal *= faceDirection;
}
#endif
if ( uStylizedEnabled > 0.5 && uProcSurfaceKind > 0.5 && uProcSurfaceStrength > 0.001 ) {
  normal = hpPerturbNormal( -vViewPosition, normal, dFdx( hpSurfHeight ), dFdy( hpSurfHeight ), uProcSurfaceStrength * 0.14 );
}
float hpNormRoughGate = mix( 1.0, smoothstep( 0.20, 0.50, roughnessFactor ), step( max( uBrushNormalStrength, uBrushFacets ), 0.001 ) );
if ( uStylizedEnabled > 0.5 && hpEffBrushNormal * hpNormRoughGate > 0.001 ) {
  normal = hpPerturbNormal( -vViewPosition, normal, dFdx( hpBrushHeight ), dFdy( hpBrushHeight ), hpEffBrushNormal * hpNormRoughGate * 0.24 );
}
if ( uStylizedEnabled > 0.5 && hpEffBrushFacets * hpNormRoughGate > 0.001 ) {
  vec3 worldTilt = vec3(
    hpBrushCellTilt.x * uBuildingRotCS.x + hpBrushCellTilt.z * uBuildingRotCS.y,
    hpBrushCellTilt.y,
    -hpBrushCellTilt.x * uBuildingRotCS.y + hpBrushCellTilt.z * uBuildingRotCS.x
  );
  vec3 viewTilt = normalize( mat3( viewMatrix ) * worldTilt + vec3( 0.0, 0.0, 1e-5 ) );
  normal = normalize( normal + viewTilt * ( hpEffBrushFacets * hpNormRoughGate * 0.56 ) );
}`,
      )
      .replace(
        '#include <opaque_fragment>',
        `{
  // Artistic Expressive Terminator Lighting (Tiny Glade / Dragon Spot+ crisp shadow/light separation + warm scatter band + rim)
  {
    vec3 hpSunW = normalize( uSunDirection );
    float ndotl = dot( hpSafeWN, hpSunW );
    float baseLumT = max( dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) ), 0.04 );
    float nonMetalT = max( 1.0 - metalnessFactor, 0.12 );
    float directLT = dot( reflectedLight.directDiffuse, vec3( 0.299, 0.587, 0.114 ) );
    float directShadowFactor = clamp( directLT / max( baseLumT * nonMetalT * 0.42, 0.015 ), 0.0, 1.0 );

    float tSharp = clamp( uTerminatorSharpness, 0.0, 1.0 );
    float tHalfW = mix( 0.48, 0.08, tSharp );
    float tLitGeom = smoothstep( uTerminatorShift - tHalfW, uTerminatorShift + tHalfW, ndotl );
    float tLit = min( tLitGeom, mix( 1.0, directShadowFactor, 0.55 ) );
    float tCoreShadow = 1.0 - tLit;

    if ( tSharp > 0.001 ) {
      vec3 coolCoreTint = mix( vec3( 1.0 ), mix( vec3( 0.72, 0.75, 0.88 ), uShadowTintColor * 1.15, 0.65 ), tCoreShadow * tSharp * 0.52 );
      vec3 skyBounceLift = uShadowTintColor * ( 0.025 + 0.035 * baseLumT ) * tCoreShadow * tSharp * ( 1.0 - metalnessFactor * 0.6 );
      outgoingLight = outgoingLight * coolCoreTint + skyBounceLift;
    }

    if ( uTerminatorWarmth > 0.001 ) {
      float bandWidth = mix( 2.8, 7.5, tSharp );
      float tDelta = ( ndotl - uTerminatorShift ) * bandWidth;
      float tBand = exp( -min( tDelta * tDelta, 24.0 ) );
      float bandVis = mix( 0.35, 1.0, smoothstep( 0.0, 0.45, directShadowFactor + 0.22 ) );
      vec3 warmBand = uTerminatorColor * diffuseColor.rgb * ( uTerminatorWarmth * 0.55 * tBand * bandVis * nonMetalT );
      outgoingLight += warmBand;
    }

    if ( uRimIntensity > 0.001 ) {
      vec3 hpViewW = normalize( cameraPosition - vWorldPos );
      float ndotv = clamp( abs( dot( hpSafeWN, hpViewW ) ), 0.0, 1.0 );
      float fresRim = pow( max( 1.0 - ndotv, 1e-4 ), 3.0 );
      float upSunWeight = clamp( hpSafeWN.y * 0.45 + 0.55, 0.15, 1.0 ) * smoothstep( -0.55, 0.65, ndotl + 0.25 );
      vec3 rimCol = mix( vec3( 0.94, 0.96, 1.0 ), vec3( 1.0, 0.95, 0.86 ), clamp( ndotl * 0.5 + 0.5, 0.0, 1.0 ) );
      outgoingLight += rimCol * fresRim * upSunWeight * uRimIntensity * 0.38;
    }
  }

  if ( uStylizedEnabled > 0.5 && uGlobalPainterly > 0.001 ) {
    // Account for Three.js Lambertian 1/PI * (1 - metalness) diffuse scaling so sunlit matte & metallic faces map cleanly!
    float baseLum = max( dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) ), 0.04 );
    float nonMetal = max( 1.0 - metalnessFactor, 0.12 );
    float directL = dot( reflectedLight.directDiffuse, vec3( 0.299, 0.587, 0.114 ) );
    float litRaw = clamp( directL / max( baseLum * nonMetal * 0.46, 0.015 ), 0.0, 1.45 );
    float litWarped = clamp( litRaw + ( hpBrushDab - 0.5 ) * 0.24 * ( 0.42 + 0.58 * uGlobalPainterlyBands ), 0.0, 1.35 );

    // Softly stepped 3-band gouache light ramp (shadow -> midtone -> sunlit highlight)
    float bandScaled = clamp( litWarped, 0.0, 1.0 ) * 3.0;
    float bandStepped = ( floor( bandScaled ) + smoothstep( 0.22, 0.78, fract( bandScaled ) ) ) / 3.0;
    float litFinal = mix( litWarped, bandStepped, uGlobalPainterlyBands * 0.86 );

    float shadowMask = 1.0 - smoothstep( 0.04, 0.50, litFinal );
    float hiMask = smoothstep( 0.46, 0.92, litFinal );

    // Vivid cool cerulean/indigo shadow hue shift (so white plaster casts crisp sky-blue shadows!)
    vec3 shadowTinted = diffuseColor.rgb * mix( vec3( 0.44 ), uGlobalPainterlyShadow * 1.48, 0.82 );
    vec3 shadowSkyBounce = uGlobalPainterlyShadow * ( 0.16 + 0.26 * baseLum );
    vec3 shadowAlbedo = mix( shadowTinted, shadowTinted * 0.68 + shadowSkyBounce, 0.45 );

    // Rich midtone & bright warm sunlit cream highlight
    vec3 midAlbedo = diffuseColor.rgb * ( 0.94 + 0.14 * hpBrushDab );
    vec3 litAlbedo = diffuseColor.rgb * vec3( 1.20, 1.13, 0.96 ) + vec3( 0.032, 0.022, 0.006 );

    vec3 gouacheColor = mix( midAlbedo, shadowAlbedo, shadowMask );
    gouacheColor = mix( gouacheColor, litAlbedo, hiMask * 0.82 );

    // Impasto brush-modulated warm specular highlight
    float specLum = dot( reflectedLight.directSpecular, vec3( 0.299, 0.587, 0.114 ) );
    float impastoSpec = smoothstep( 0.05, 0.30, specLum ) * ( 0.62 + 0.38 * hpBrushDab );
    gouacheColor += mix( vec3( 1.0, 0.96, 0.88 ), diffuseColor.rgb + vec3( 0.32 ), 0.30 ) * impastoSpec * 0.52;

    float aoKeep = mix( 0.72, 1.04, clamp( vHpAO.x, 0.0, 1.0 ) );
    vec3 painterlyOut =
      gouacheColor * aoKeep +
      reflectedLight.indirectDiffuse * 0.14 +
      reflectedLight.indirectSpecular * ( 0.25 + 0.75 * metalnessFactor ) +
      totalEmissiveRadiance;
    float gouacheMix = uGlobalPainterly * 0.88 * ( 1.0 - metalnessFactor * 0.65 );
    outgoingLight = mix( outgoingLight, painterlyOut, gouacheMix );
  }

  // Apply backlit translucency (SSS) strictly from Layer 3 uTranslucency (no hidden global foliageTranslucency override!)
  float hpEffSSS = uStylizedEnabled * clamp( uTranslucency, 0.0, 1.0 );
  if ( hpEffSSS > 0.001 ) {
    vec3 hpViewW = normalize( cameraPosition - vWorldPos );
    vec3 hpSunW = normalize( uSunDirection );
    float backScatter = pow( clamp( dot( hpViewW, -hpSunW ), 1e-4, 1.0 ), 2.0 );
    float wrapSun = smoothstep( -0.30, 0.72, dot( hpSafeWN, hpSunW ) );
    float crownThin = clamp( vHpAO.x * 0.72 + 0.28, 0.0, 1.0 );
    float sssMask = clamp( ( wrapSun * 0.72 + backScatter * 0.85 ) * crownThin, 0.0, 1.0 );
    vec3 sssTint = diffuseColor.rgb * vec3( 1.65, 1.42, 0.40 ) + vec3( 0.09, 0.065, 0.0 );
    outgoingLight += sssTint * sssMask * hpEffSSS * 0.48;
  }
}
if ( hpEff > 0.0005 ) {
  float directLum = dot( reflectedLight.directDiffuse, vec3( 0.299, 0.587, 0.114 ) );
  float shadowZone = smoothstep( 0.62, 0.08, directLum );
  float jointZone = smoothstep( 0.08, 0.68, hpPaintedCrevice );
  float inkZone = clamp( max( shadowZone * 0.88, jointZone * 1.10 ), 0.0, 1.0 );

  float mCombo = 1.0 - step( 0.5, uHandPaintStyle );
  float mHatch = step( 1.5, uHandPaintStyle ) * ( 1.0 - step( 2.5, uHandPaintStyle ) );
  float mHalftone = step( 2.5, uHandPaintStyle );

  // Cross-hatching (channel B): single strokes in mid-shadow, crisp cross-hatch in deep joints
  float hatchWeight = mCombo * 0.58 + mHatch * 1.05;
  if ( hatchWeight > 0.01 && inkZone > 0.02 ) {
    float hatchThresh = mix( 0.12, 0.92, inkZone );
    float hatchInk = 1.0 - smoothstep( hatchThresh - 0.14, hatchThresh + 0.06, hpPatternSample.b );
    float hStr = hatchInk * inkZone * hpEff * hatchWeight;
    vec3 hatchDark = outgoingLight * vec3( 0.42, 0.37, 0.52 );
    outgoingLight = mix( outgoingLight, hatchDark, clamp( hStr * 0.72, 0.0, 0.78 ) );
  }

  // Hand-drawn Halftone (channel A): dot radius grows smoothly inside joints & shadow sides!
  float halftoneWeight = mCombo * 0.48 + mHalftone * 1.05;
  if ( halftoneWeight > 0.01 && inkZone > 0.04 ) {
    float dotRadius = inkZone * 0.92;
    float dotMask = 1.0 - smoothstep( dotRadius - 0.12, dotRadius + 0.06, hpPatternSample.a );
    float htStr = dotMask * smoothstep( 0.06, 0.42, inkZone ) * hpEff * halftoneWeight;
    vec3 dotDark = outgoingLight * vec3( 0.48, 0.43, 0.60 );
    outgoingLight = mix( outgoingLight, dotDark, clamp( htStr * 0.68, 0.0, 0.74 ) );
  }

  float openCrevice = 1.0 - hpPaintedCrevice * 0.78;
  outgoingLight += diffuseColor.rgb * vec3( 0.045, 0.036, 0.080 ) * shadowZone * openCrevice * hpEff * 0.30;
}
if ( uHoverHighlight.w > 0.001 ) {
  vec3 hhView = normalize( vViewPosition );
  vec3 hhNorm = normalize( normal );
  float hhFres = pow( clamp( 1.0 - abs( dot( hhNorm, hhView ) ), 1e-4, 1.0 ), 1.9 );
  float hhMask = clamp( 0.28 + hhFres * 0.85, 0.0, 1.0 ) * uHoverHighlight.w;
  outgoingLight = mix( outgoingLight, uHoverHighlight.rgb, hhMask * 0.65 ) + uHoverHighlight.rgb * hhFres * uHoverHighlight.w * 0.35;
}
#include <opaque_fragment>`,
      );
  };

  material.userData.stylizedUniforms = uniforms;
  return uniforms;
}

/**
 * Dedicated stylized translucent jewel / crystal shader for the `crystal` slot.
 * Delivers crisp hand-painted facet separation, glowing translucent Fresnel edges,
 * rich deep saturated gem core, internal upward radiance, and crisp specular glints
 * for ANY base hue (pink diamond, ruby, amethyst, emerald, sapphire, amber).
 */
function attachCrystalShader(
  material: THREE.MeshStandardMaterial,
  globalStrengthUniform: { value: number },
  buildingRotCSUniform: { value: THREE.Vector2 },
  buildingHeightUniform: { value: number },
  painterlyGlobals: SharedPainterlyGlobals,
  deformGlobals: SharedBuildingDeformGlobals,
  gradientTop: number,
  gradientBottom: number,
  materialBlend: number,
): StylizedUniforms {
  const atlas = getSharedHandPaintAtlas();
  const noiseLUT = getSharedNoiseLUT();
  const uniforms: StylizedUniforms = {
    uStylizedEnabled: { value: 0 },
    uColorFillMode: { value: 0 },
    uGradTopColor: { value: new THREE.Color('#ffffff') },
    uGradBottomColor: { value: new THREE.Color('#ffffff') },
    uGradBias: { value: 0 },
    uGradContrast: { value: 1 },
    uPbrTintStrength: { value: 1 },
    uHoverHighlight: { value: new THREE.Vector4(0, 0, 0, 0) },
    uGlobalHandPaint: globalStrengthUniform,
    uHandPaintStrength: globalStrengthUniform,
    uMaterialHandPaintBlend: { value: materialBlend },
    uHandPaintStyle: { value: 0 },
    uHandPaintAtlas: { value: atlas },
    uNoiseLUT: { value: noiseLUT },
    uBuildingRotCS: buildingRotCSUniform,
    uGradientTop: { value: gradientTop },
    uGradientBottom: { value: gradientBottom },
    uProcSurfaceKind: { value: 0 },
    uProcSurfaceScale: { value: 1.0 },
    uProcSurfaceStrength: { value: 0 },
    uEdgeWear: { value: 0 },
    uTopCover: { value: 0 },
    uTopCoverColor: { value: new THREE.Color(DEFAULT_TOP_COVER_COLOR) },
    uHeightGradStrength: { value: 0 },
    uBuildingHeight: buildingHeightUniform,
    uBrushNormalStrength: { value: 0 },
    uBrushNormalScale: { value: 2.0 },
    uBrushFacets: { value: 0 },
    uTranslucency: { value: 0 },
    uGlobalPainterly: painterlyGlobals.painterly,
    uGlobalPainterlyBands: painterlyGlobals.painterlyBands,
    uGlobalPainterlyShadow: painterlyGlobals.painterlyShadow,
    uGlobalFoliageSSS: painterlyGlobals.foliageSSS,
    uSunDirection: painterlyGlobals.sunDirection,
    uIsFoliageSlot: { value: 0 },
    uTerminatorSharpness: painterlyGlobals.terminatorSharpness,
    uTerminatorShift: painterlyGlobals.terminatorShift,
    uTerminatorWarmth: painterlyGlobals.terminatorWarmth,
    uTerminatorColor: painterlyGlobals.terminatorColor,
    uRimIntensity: painterlyGlobals.rimIntensity,
    uShadowTintColor: painterlyGlobals.shadowTintColor,
    uFoliageHueRange: { value: 0 },
    uFoliageSatRange: { value: 0 },
    uFoliageValRange: { value: 0 },
    uFoliageCrownGradient: { value: 0 },
  };

  material.customProgramCacheKey = () => 'stylized_crystal_gem_v2';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uStylizedEnabled = uniforms.uStylizedEnabled;
    shader.uniforms.uColorFillMode = uniforms.uColorFillMode;
    shader.uniforms.uGradTopColor = uniforms.uGradTopColor;
    shader.uniforms.uGradBottomColor = uniforms.uGradBottomColor;
    shader.uniforms.uGradBias = uniforms.uGradBias;
    shader.uniforms.uGradContrast = uniforms.uGradContrast;
    shader.uniforms.uPbrTintStrength = uniforms.uPbrTintStrength;
    shader.uniforms.uHoverHighlight = uniforms.uHoverHighlight;
    shader.uniforms.uMaterialHandPaintBlend = uniforms.uMaterialHandPaintBlend;
    shader.uniforms.uHandPaintStyle = uniforms.uHandPaintStyle;
    shader.uniforms.uHandPaintAtlas = uniforms.uHandPaintAtlas;
    shader.uniforms.uBuildingRotCS = uniforms.uBuildingRotCS;
    shader.uniforms.uBuildingHeight = uniforms.uBuildingHeight;
    shader.uniforms.uEdgeWear = uniforms.uEdgeWear;
    shader.uniforms.uTopCover = uniforms.uTopCover;
    shader.uniforms.uTopCoverColor = uniforms.uTopCoverColor;
    shader.uniforms.uHeightGradStrength = uniforms.uHeightGradStrength;
    shader.uniforms.uTranslucency = uniforms.uTranslucency;
    shader.uniforms.uSunDirection = uniforms.uSunDirection;
    shader.uniforms.uDeformEnabled = deformGlobals.enabled;
    shader.uniforms.uDeformBoundsMin = deformGlobals.boundsMin;
    shader.uniforms.uDeformBoundsMax = deformGlobals.boundsMax;
    shader.uniforms.uDeformParamsA = deformGlobals.paramsA;
    shader.uniforms.uDeformParamsB = deformGlobals.paramsB;
    shader.uniforms.uDeformParamsC = deformGlobals.paramsC;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec2 uBuildingRotCS;
${BUILDING_DEFORM_GLSL_HELPERS}
attribute vec2 aHandPaintAO;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec2 vHpAO;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
vec3 hpObjNormal = objectNormal;
#ifdef USE_INSTANCING
  mat3 hpIm = mat3( instanceMatrix );
  hpObjNormal /= max( vec3( dot( hpIm[ 0 ], hpIm[ 0 ] ), dot( hpIm[ 1 ], hpIm[ 1 ] ), dot( hpIm[ 2 ], hpIm[ 2 ] ) ), vec3( 1e-6 ) );
  hpObjNormal = hpIm * hpObjNormal;
#endif
vWorldNormal = normalize( mat3( modelMatrix ) * hpObjNormal );`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vLocalPos = transformed;
vec4 hpWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  hpWp = instanceMatrix * hpWp;
#endif
hpWp = modelMatrix * hpWp;
vec3 bdFinalWorldPos = hpWp.xyz;
#ifndef USE_INSTANCING
  if ( uDeformEnabled > 0.5 ) {
    vec3 bdBPos = bdWorldToBuilding( hpWp.xyz );
    vec3 bdBDef = bdEvaluateDeform( bdBPos );
    vec3 bdBNrm = bdWorldToBuilding( vWorldNormal );
    vec3 bdBDefNrm = bdTransformNormal( bdBPos, bdBDef, bdBNrm );
    vWorldNormal = normalize( bdBuildingToWorld( bdBDefNrm ) );
    vec3 bdViewNrm = normalize( mat3( viewMatrix ) * vWorldNormal );
    transformedNormal = bdViewNrm;
    #ifndef FLAT_SHADED
      vNormal = bdViewNrm;
    #endif
    bdFinalWorldPos = bdBuildingToWorld( bdBDef );
  }
#endif
vWorldPos = bdFinalWorldPos;
vHpAO = ( aHandPaintAO.x + aHandPaintAO.y ) < 0.01 ? vec2( 1.0, 0.0 ) : aHandPaintAO;`,
      )
      .replace(
        '#include <project_vertex>',
        `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
  mvPosition = modelViewMatrix * mvPosition;
#else
  if ( uDeformEnabled > 0.5 ) {
    mvPosition = viewMatrix * vec4( bdFinalWorldPos, 1.0 );
  } else {
    mvPosition = modelViewMatrix * mvPosition;
  }
#endif
gl_Position = projectionMatrix * mvPosition;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
  #ifndef USE_INSTANCING
    if ( uDeformEnabled > 0.5 ) {
      worldPosition = vec4( bdFinalWorldPos, 1.0 );
    }
  #endif
#endif`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uStylizedEnabled;
uniform float uColorFillMode;
uniform vec3 uGradTopColor;
uniform vec3 uGradBottomColor;
uniform float uGradBias;
uniform float uGradContrast;
uniform float uPbrTintStrength;
uniform vec4 uHoverHighlight;
uniform float uMaterialHandPaintBlend;
uniform float uHandPaintStyle;
uniform sampler2D uHandPaintAtlas;
uniform vec2 uBuildingRotCS;
uniform float uBuildingHeight;
uniform float uEdgeWear;
uniform float uTopCover;
uniform vec3 uTopCoverColor;
uniform float uHeightGradStrength;
uniform float uTranslucency;
uniform vec3 uSunDirection;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec2 vHpAO;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 cHpPos = vec3(
  vWorldPos.x * uBuildingRotCS.x - vWorldPos.z * uBuildingRotCS.y,
  vWorldPos.y,
  vWorldPos.x * uBuildingRotCS.y + vWorldPos.z * uBuildingRotCS.x
);
if ( uColorFillMode > 0.5 && uPbrTintStrength > 0.001 ) {
  float cRawT = 0.5;
  if ( uColorFillMode < 1.5 ) {
    cRawT = clamp( cHpPos.y / max( uBuildingHeight, 0.5 ), 0.0, 1.0 );
  } else {
    float cDist = length( vec3( vLocalPos.x, vLocalPos.y * 0.5, vLocalPos.z ) );
    cRawT = clamp( cDist / max( uBuildingHeight * 0.35, 0.75 ), 0.0, 1.0 );
  }
  float cGT = clamp( ( cRawT - 0.5 + uGradBias * 0.5 ) * uGradContrast + 0.5, 0.0, 1.0 );
  vec3 cGrad = mix( uGradBottomColor, uGradTopColor, cGT );
  diffuseColor.rgb *= mix( vec3( 1.0 ), cGrad, uPbrTintStrength );
}
vec3 cNrm = normalize( vWorldNormal );
// Crisp faceted jewel separation with rich saturated gem depth (zero milky desaturation under AgX!)
float facetKey = dot( cNrm, normalize( vec3( -0.52, 0.72, 0.46 ) ) );
float facetUp = clamp( cNrm.y * 0.5 + 0.5, 0.0, 1.0 );
float facetBright = smoothstep( -0.45, 0.85, facetKey * 0.72 + facetUp * 0.42 );
float facetStep = mix( facetBright, floor( facetBright * 4.5 + 0.35 ) / 4.5, 0.38 );
vec3 satBase = pow( max( diffuseColor.rgb, vec3( 0.001 ) ), vec3( 1.24 ) );
vec3 deepCore = pow( max( diffuseColor.rgb, vec3( 0.001 ) ), vec3( 1.85 ) ) * 0.58;
vec3 jewelMid = satBase * 1.18;
vec3 pastelCrown = mix( satBase * 1.38, vec3( 1.0, 0.94, 0.98 ), 0.22 );
vec3 facetColor = facetStep < 0.5
  ? mix( deepCore, jewelMid, facetStep * 2.0 )
  : mix( jewelMid, pastelCrown, ( facetStep - 0.5 ) * 2.0 );
float seatAO = mix( 0.64, 1.08, clamp( vHpAO.x, 0.0, 1.0 ) );
diffuseColor.rgb = facetColor * seatAO;
if ( uStylizedEnabled > 0.5 ) {
  float cHp = clamp( uMaterialHandPaintBlend, 0.0, 1.0 );
  if ( cHp > 0.001 ) {
    vec4 cAtlas = texture2D( uHandPaintAtlas, cHpPos.xy * 0.55 + cHpPos.zy * 0.35 );
    float mCombo = 1.0 - step( 0.5, uHandPaintStyle );
    float mBrush = step( 0.5, uHandPaintStyle ) * ( 1.0 - step( 1.5, uHandPaintStyle ) );
    float mHatch = step( 1.5, uHandPaintStyle ) * ( 1.0 - step( 2.5, uHandPaintStyle ) );
    float mHalftone = step( 2.5, uHandPaintStyle );
    float cBrush = ( cAtlas.r - 0.5 ) * 0.22;
    float cHatch = ( cAtlas.b - 1.0 ) * 0.32 * ( 1.0 - facetStep * 0.65 );
    float cDot = ( 1.0 - smoothstep( 0.15, 0.65, cAtlas.a ) ) * -0.24 * ( 1.0 - facetStep * 0.65 );
    float cDelta =
      mCombo * ( cBrush * 0.72 + cHatch * 0.48 + cDot * 0.38 ) +
      mBrush * cBrush +
      mHatch * cHatch +
      mHalftone * cDot;
    diffuseColor.rgb *= ( 1.0 + cDelta * cHp );
  }
  if ( uEdgeWear > 0.001 ) {
    float cEdge = clamp( vHpAO.y, 0.0, 1.0 ) * uEdgeWear;
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 1.0, 0.98, 1.0 ), cEdge * 0.45 );
  }
  if ( uTopCover > 0.001 ) {
    float cUpMask = smoothstep( mix( 0.85, 0.25, uTopCover ), 0.95, cNrm.y ) * smoothstep( 0.0, 0.18, uTopCover );
    diffuseColor.rgb = mix( diffuseColor.rgb, uTopCoverColor, cUpMask * 0.75 );
  }
  if ( uHeightGradStrength > 0.001 ) {
    float cHF = clamp( cHpPos.y / max( uBuildingHeight, 0.5 ), 0.0, 1.0 );
    diffuseColor.rgb *= mix( vec3( 1.0 ), mix( vec3( 0.78, 0.76, 0.88 ), vec3( 1.12, 1.10, 1.04 ), cHF ), uHeightGradStrength );
  }
}`,
      )
      .replace(
        '#include <opaque_fragment>',
        `{
  vec3 cViewDir = normalize( vViewPosition );
  vec3 cViewNrm = normalize( normal );
  float ndotv = clamp( abs( dot( cViewNrm, cViewDir ) ), 0.0, 1.0 );
  float fresnel = pow( clamp( 1.0 - ndotv, 1e-4, 1.0 ), 2.5 );
  float crispEdge = smoothstep( 0.62, 0.96, 1.0 - ndotv );

  // Saturated jewel Fresnel rim glow keeping rich gem color
  vec3 rimGlow = mix( diffuseColor.rgb * 1.85, vec3( 1.0, 0.94, 0.99 ), 0.26 );
  outgoingLight += rimGlow * ( fresnel * 0.46 + crispEdge * 0.26 );

  if ( uStylizedEnabled > 0.5 && uTranslucency > 0.001 ) {
    vec3 cViewW = normalize( cameraPosition - vWorldPos );
    vec3 cSunW = normalize( uSunDirection );
    float cBack = pow( clamp( dot( cViewW, -cSunW ), 1e-4, 1.0 ), 2.0 );
    outgoingLight += diffuseColor.rgb * vec3( 1.45, 1.35, 1.55 ) * cBack * uTranslucency * 0.42;
  }

  // Crisp stylized diamond specular spark on sun-catching crown facets
  vec3 cKeyDir = normalize( ( viewMatrix * vec4( -0.58, 0.72, 0.44, 0.0 ) ).xyz );
  vec3 cHalf = normalize( cKeyDir + cViewDir );
  float spec = pow( max( dot( cViewNrm, cHalf ), 0.0 ), 72.0 );
  float sharpSpark = smoothstep( 0.42, 0.78, spec );
  outgoingLight += vec3( 1.0, 0.97, 1.0 ) * ( spec * 0.7 + sharpSpark * 0.62 );
}
if ( uHoverHighlight.w > 0.001 ) {
  vec3 hhView = normalize( vViewPosition );
  vec3 hhNorm = normalize( normal );
  float hhFres = pow( clamp( 1.0 - abs( dot( hhNorm, hhView ) ), 1e-4, 1.0 ), 1.9 );
  float hhMask = clamp( 0.28 + hhFres * 0.85, 0.0, 1.0 ) * uHoverHighlight.w;
  outgoingLight = mix( outgoingLight, uHoverHighlight.rgb, hhMask * 0.65 ) + uHoverHighlight.rgb * hhFres * uHoverHighlight.w * 0.35;
}
#include <opaque_fragment>`,
      );
  };

  material.userData.stylizedUniforms = uniforms;
  return uniforms;
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load custom texture image: ${url}`));
    img.src = url;
  });
}

/**
 * Updates UV transform uniforms on an existing texture in place WITHOUT triggering
 * a costly WebGL `texImage2D` pixel re-upload (`needsUpdate` stays false!).
 */
function updateTextureTransformInPlace(
  tex: THREE.Texture,
  config: CustomTextureConfig,
  uploadPixels: boolean = false,
): void {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(config.repeat[0], config.repeat[1]);
  tex.offset.set(config.offset[0], config.offset[1]);
  tex.rotation = config.rotation;
  tex.center.set(0.5, 0.5);
  tex.updateMatrix();
  if (uploadPixels) {
    tex.needsUpdate = true;
  }
}

export class StylizedMaterialLibrary {
  public onPreviewsReady?: (
    key: string,
    previews: GeneratedPBRPreviewUrls,
  ) => void;
  public onMaterialDirty?: () => void;

  private palette: Record<string, string>;
  private slotOverrides: Record<string, CustomMaterialOverride> = {};
  private elementOverrides: Record<string, CustomMaterialOverride> = {};
  private readonly globalHandPaintStrength = { value: 0.65 };
  private globalHandPaintStyle: HandPaintStyle = 'combo';
  private readonly globalHandPaintStyleIndex = { value: 0 };
  private readonly buildingRotCS = { value: new THREE.Vector2(1, 0) };
  private readonly buildingHeight = { value: 5.0 };
  private readonly buildingDeformGlobals: SharedBuildingDeformGlobals = {
    enabled: { value: 0.0 },
    boundsMin: { value: new THREE.Vector3(-2, 0, -2) },
    boundsMax: { value: new THREE.Vector3(2, 4, 2) },
    paramsA: { value: new THREE.Vector4(0, 0, 0, 0) },
    paramsB: { value: new THREE.Vector4(0, 0, 0, 0) },
    paramsC: { value: new THREE.Vector4(0, 0, 0, 1) },
  };
  private readonly deformDepthMaterialCache = new Map<string, THREE.MeshDepthMaterial>();
  private readonly painterlyGlobals: SharedPainterlyGlobals = {
    painterly: { value: DEFAULT_LIGHTING.painterlyLighting },
    painterlyBands: { value: DEFAULT_LIGHTING.painterlyBands },
    painterlyShadow: { value: new THREE.Color(DEFAULT_LIGHTING.painterlyShadowColor) },
    foliageSSS: { value: DEFAULT_LIGHTING.foliageTranslucency },
    sunDirection: {
      value: computeSunPosition(DEFAULT_LIGHTING.sunAzimuth, DEFAULT_LIGHTING.sunElevation, 1.0).normalize(),
    },
    terminatorSharpness: { value: DEFAULT_LIGHTING.terminatorSharpness },
    terminatorShift: { value: DEFAULT_LIGHTING.terminatorShift },
    terminatorWarmth: { value: DEFAULT_LIGHTING.terminatorWarmth },
    terminatorColor: { value: new THREE.Color(DEFAULT_LIGHTING.terminatorColor) },
    rimIntensity: { value: DEFAULT_LIGHTING.rimIntensity },
    shadowTintColor: { value: new THREE.Color(DEFAULT_LIGHTING.shadowTint) },
  };

  private readonly materialCache = new Map<string, CachedMaterialEntry>();
  private readonly customResources = new WeakMap<
    THREE.MeshStandardMaterial,
    AttachedCustomResources
  >();
  private readonly sharedPbrByUrl = new Map<string, SharedPbrBundle>();
  private readonly imagePromiseCache = new Map<string, Promise<HTMLImageElement>>();
  private readonly previewCache = new Map<string, GeneratedPBRPreviewUrls>();
  private readonly pendingTextureLoads = new Set<Promise<void>>();
  private hoveredMaterialSlot: MaterialSlotName | null = null;
  private disposed = false;

  constructor(palette: Record<string, string>) {
    this.palette = { ...DEFAULT_PALETTE, ...palette };
  }

  public updatePalette(palette: Record<string, string>): void {
    this.palette = { ...DEFAULT_PALETTE, ...palette };
    for (const entry of this.materialCache.values()) {
      this.syncEntryInPlace(entry);
    }
  }

  public updateMaterialOverrides(
    overrides: Record<string, CustomMaterialOverride>,
  ): void {
    this.slotOverrides = { ...overrides };
    for (const entry of this.materialCache.values()) {
      this.syncEntryInPlace(entry);
    }
  }

  public updateElementOverrides(
    overrides: Record<string, CustomMaterialOverride | undefined>,
  ): void {
    const clean: Record<string, CustomMaterialOverride> = {};
    for (const [k, v] of Object.entries(overrides)) {
      if (v) clean[k] = v;
    }
    this.elementOverrides = clean;
    for (const entry of this.materialCache.values()) {
      if (entry.elementKey) {
        this.syncEntryInPlace(entry);
      }
    }
  }

  /**
   * Single-pass in-place sync of palette + slot overrides + per-element overrides
   * onto all cached materials with ZERO allocations, ZERO geometry rebuilds, and
   * ZERO shader recompilations during slider drags.
   */
  public syncAllOverrides(
    palette: Record<string, string>,
    slotOverrides: Record<string, CustomMaterialOverride>,
    elementOverrides: Record<string, CustomMaterialOverride | undefined>,
  ): void {
    this.palette = { ...DEFAULT_PALETTE, ...palette };
    this.slotOverrides = { ...slotOverrides };
    const cleanEl: Record<string, CustomMaterialOverride> = {};
    for (const [k, v] of Object.entries(elementOverrides)) {
      if (v) cleanEl[k] = v;
    }
    this.elementOverrides = cleanEl;

    for (const entry of this.materialCache.values()) {
      this.syncEntryInPlace(entry);
    }
  }

  public setHandPaintStrength(strength: number): void {
    const safe = Number.isFinite(strength) ? strength : 0.65;
    this.globalHandPaintStrength.value = Math.max(0, Math.min(1, safe));
  }

  public getHandPaintStrength(): number {
    return this.globalHandPaintStrength.value;
  }

  public setHandPaintStyle(style: HandPaintStyle): void {
    const next: HandPaintStyle = style in HAND_PAINT_STYLE_INDEX ? style : 'combo';
    this.globalHandPaintStyle = next;
    this.globalHandPaintStyleIndex.value = HAND_PAINT_STYLE_INDEX[next];
    for (const entry of this.materialCache.values()) {
      const eff = this.resolveEffectiveOverride(entry);
      const uniforms = entry.material.userData.stylizedUniforms as StylizedUniforms | undefined;
      if (uniforms) {
        const resolved = eff?.stylizedLayer?.handPaintStyle ?? this.globalHandPaintStyle;
        uniforms.uHandPaintStyle.value = HAND_PAINT_STYLE_INDEX[resolved] ?? 0;
      }
    }
  }

  public setHoveredMaterialSlot(slot: MaterialSlotName | null): void {
    if (this.hoveredMaterialSlot === slot) return;
    this.hoveredMaterialSlot = slot;
    for (const entry of this.materialCache.values()) {
      const uniforms = entry.material.userData.stylizedUniforms as StylizedUniforms | undefined;
      if (!uniforms) continue;
      if (slot !== null && entry.slot === slot) {
        uniforms.uHoverHighlight.value.set(
          HOVER_HIGHLIGHT_RGB[0],
          HOVER_HIGHLIGHT_RGB[1],
          HOVER_HIGHLIGHT_RGB[2],
          HOVER_HIGHLIGHT_STRENGTH,
        );
      } else {
        uniforms.uHoverHighlight.value.set(0, 0, 0, 0);
      }
    }
  }

  public getHoveredMaterialSlot(): MaterialSlotName | null {
    return this.hoveredMaterialSlot;
  }

  public getHandPaintStyle(): HandPaintStyle {
    return this.globalHandPaintStyle;
  }

  public setBuildingRotationY(degrees: number): void {
    const rad = Number.isFinite(degrees) ? THREE.MathUtils.degToRad(degrees) : 0;
    this.buildingRotCS.value.set(Math.cos(rad), Math.sin(rad));
  }

  public setBuildingHeight(height: number): void {
    const safe = Number.isFinite(height) ? Math.max(0.5, height) : 5.0;
    this.buildingHeight.value = safe;
  }

  public getBuildingRotCSUniform(): { value: THREE.Vector2 } {
    return this.buildingRotCS;
  }

  public getBuildingDeformGlobals(): SharedBuildingDeformGlobals {
    return this.buildingDeformGlobals;
  }

  /**
   * Updates the shared GPU vertex-shader whole-building Space Warp uniforms in O(1) (~0.005ms).
   * Zero CPU vertex loops, zero buffer re-uploads, zero shader recompilation!
   */
  public setBuildingDeform(
    rawCfg?: Partial<DeformConfig> | null,
    bounds?: DeformBounds | null,
  ): void {
    const active = Boolean(bounds) && isDeformActive(rawCfg);
    if (!active || !bounds) {
      this.buildingDeformGlobals.enabled.value = 0.0;
      this.buildingDeformGlobals.paramsA.value.set(0, 0, 0, 0);
      this.buildingDeformGlobals.paramsB.value.set(0, 0, 0, 0);
      this.buildingDeformGlobals.paramsC.value.set(0, 0, 0, 1);
      return;
    }
    const cfg = normalizeDeformConfig(rawCfg, DEFAULT_DEFORM.yStart);
    this.buildingDeformGlobals.enabled.value = 1.0;
    this.buildingDeformGlobals.boundsMin.value.set(bounds.minX, bounds.minY, bounds.minZ);
    this.buildingDeformGlobals.boundsMax.value.set(bounds.maxX, bounds.maxY, bounds.maxZ);
    this.buildingDeformGlobals.paramsA.value.set(cfg.taper, cfg.flare, cfg.bulge, cfg.twist);
    this.buildingDeformGlobals.paramsB.value.set(cfg.leanX, cfg.leanZ, cfg.bendX, cfg.bendZ);
    this.buildingDeformGlobals.paramsC.value.set(cfg.sag, cfg.jitter, cfg.yStart, cfg.seed);
  }

  /**
   * Returns a cached GPU-deformed `MeshDepthMaterial` matching `srcMat`'s alphaMap/alphaTest/side
   * so directional shadow maps warp identically to the rendered silhouette at 120 FPS.
   */
  public getBuildingDeformDepthMaterial(
    srcMat?: THREE.Material | THREE.Material[],
  ): THREE.MeshDepthMaterial {
    const first = Array.isArray(srcMat) ? srcMat[0] : srcMat;
    const std = first instanceof THREE.MeshStandardMaterial ? first : null;
    const alphaMap = std?.alphaMap ?? null;
    const alphaTest = std?.alphaTest ?? 0;
    const side = std?.side ?? THREE.FrontSide;
    const key = `${alphaMap ? alphaMap.uuid : 'none'}|${alphaTest}|${side}`;

    const cached = this.deformDepthMaterialCache.get(key);
    if (cached) return cached;

    const depthMat = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      alphaMap,
      alphaTest,
      side,
    });
    const rotCS = this.buildingRotCS;
    const defG = this.buildingDeformGlobals;
    depthMat.onBeforeCompile = (shader) => {
      shader.uniforms.uBuildingRotCS = rotCS;
      shader.uniforms.uDeformEnabled = defG.enabled;
      shader.uniforms.uDeformBoundsMin = defG.boundsMin;
      shader.uniforms.uDeformBoundsMax = defG.boundsMax;
      shader.uniforms.uDeformParamsA = defG.paramsA;
      shader.uniforms.uDeformParamsB = defG.paramsB;
      shader.uniforms.uDeformParamsC = defG.paramsC;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec2 uBuildingRotCS;
${BUILDING_DEFORM_GLSL_HELPERS}`,
        )
        .replace(
          '#include <project_vertex>',
          `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
  mvPosition = modelViewMatrix * mvPosition;
#else
  if ( uDeformEnabled > 0.5 ) {
    vec4 bdWp = modelMatrix * mvPosition;
    vec3 bdBDef = bdEvaluateDeform( bdWorldToBuilding( bdWp.xyz ) );
    vec3 bdWDef = bdBuildingToWorld( bdBDef );
    mvPosition = viewMatrix * vec4( bdWDef, 1.0 );
  } else {
    mvPosition = modelViewMatrix * mvPosition;
  }
#endif
gl_Position = projectionMatrix * mvPosition;`,
        );
    };
    depthMat.customProgramCacheKey = () => `bd_depth_${key}`;
    this.deformDepthMaterialCache.set(key, depthMat);
    return depthMat;
  }

  public setPainterlyLightingConfig(
    config: Partial<LightingConfig> &
      Pick<
        LightingConfig,
        | 'painterlyLighting'
        | 'painterlyBands'
        | 'painterlyShadowColor'
        | 'foliageTranslucency'
        | 'sunAzimuth'
        | 'sunElevation'
      >,
  ): void {
    const p = Number.isFinite(config.painterlyLighting) ? config.painterlyLighting : 0;
    const b = Number.isFinite(config.painterlyBands) ? config.painterlyBands : 0;
    const sss = Number.isFinite(config.foliageTranslucency) ? config.foliageTranslucency : 0;
    this.painterlyGlobals.painterly.value = Math.max(0, Math.min(1, p));
    this.painterlyGlobals.painterlyBands.value = Math.max(0, Math.min(1, b));
    this.painterlyGlobals.painterlyShadow.value.set(
      config.painterlyShadowColor || DEFAULT_LIGHTING.painterlyShadowColor,
    );
    this.painterlyGlobals.foliageSSS.value = Math.max(0, Math.min(1, sss));
    const sunVec = computeSunPosition(
      Number.isFinite(config.sunAzimuth) ? config.sunAzimuth : DEFAULT_LIGHTING.sunAzimuth,
      Number.isFinite(config.sunElevation) ? config.sunElevation : DEFAULT_LIGHTING.sunElevation,
      1.0,
    );
    if (sunVec.lengthSq() > 1e-6) {
      this.painterlyGlobals.sunDirection.value.copy(sunVec).normalize();
    }
    this.setArtisticLightingConfig(config);
  }

  public setArtisticLightingConfig(
    config: Partial<
      Pick<
        LightingConfig,
        | 'terminatorSharpness'
        | 'terminatorShift'
        | 'terminatorWarmth'
        | 'terminatorColor'
        | 'rimIntensity'
        | 'shadowTint'
        | 'sunAzimuth'
        | 'sunElevation'
      >
    >,
  ): void {
    if (config.terminatorSharpness !== undefined && Number.isFinite(config.terminatorSharpness)) {
      this.painterlyGlobals.terminatorSharpness.value = Math.max(
        0,
        Math.min(1, config.terminatorSharpness),
      );
    }
    if (config.terminatorShift !== undefined && Number.isFinite(config.terminatorShift)) {
      this.painterlyGlobals.terminatorShift.value = Math.max(
        -0.5,
        Math.min(0.5, config.terminatorShift),
      );
    }
    if (config.terminatorWarmth !== undefined && Number.isFinite(config.terminatorWarmth)) {
      this.painterlyGlobals.terminatorWarmth.value = Math.max(
        0,
        Math.min(1, config.terminatorWarmth),
      );
    }
    if (config.terminatorColor) {
      this.painterlyGlobals.terminatorColor.value.set(config.terminatorColor);
    }
    if (config.rimIntensity !== undefined && Number.isFinite(config.rimIntensity)) {
      this.painterlyGlobals.rimIntensity.value = Math.max(
        0,
        Math.min(1.5, config.rimIntensity),
      );
    }
    if (config.shadowTint) {
      this.painterlyGlobals.shadowTintColor.value.set(config.shadowTint);
    }
    if (
      config.sunAzimuth !== undefined &&
      config.sunElevation !== undefined &&
      Number.isFinite(config.sunAzimuth) &&
      Number.isFinite(config.sunElevation)
    ) {
      const sunVec = computeSunPosition(config.sunAzimuth, config.sunElevation, 1.0);
      if (sunVec.lengthSq() > 1e-6) {
        this.painterlyGlobals.sunDirection.value.copy(sunVec).normalize();
      }
    }
  }

  private getProceduralTextures(kind: ProceduralTextureKind): {
    map: THREE.CanvasTexture;
    bumpMap: THREE.CanvasTexture;
  } | null {
    if (moduleProceduralCache.has(kind)) {
      return moduleProceduralCache.get(kind) ?? null;
    }
    const created = createProceduralTexturePair(kind);
    moduleProceduralCache.set(kind, created);
    return created;
  }

  private getOrLoadImage(url: string): Promise<HTMLImageElement> {
    const existing = this.imagePromiseCache.get(url);
    if (existing) return existing;
    const p = loadImageElement(url).catch((err) => {
      this.imagePromiseCache.delete(url);
      throw err;
    });
    this.imagePromiseCache.set(url, p);
    return p;
  }

  private resolveEffectiveOverride(
    entry: CachedMaterialEntry,
  ): CustomMaterialOverride | undefined {
    const slotOverride = this.slotOverrides[entry.slot];
    const localOverride = entry.elementKey
      ? (this.elementOverrides[entry.elementKey] ?? entry.adHocOverride)
      : entry.adHocOverride;

    if (!slotOverride && !localOverride) return undefined;
    const normSlot = slotOverride ? migrateLegacyMaterialOverride(slotOverride) : undefined;
    const normLocal = localOverride ? migrateLegacyMaterialOverride(localOverride) : undefined;
    return mergeCustomMaterialOverrides(normSlot, normLocal);
  }

  private disposeAttachedCustom(mat: THREE.MeshStandardMaterial): void {
    const prev = this.customResources.get(mat);
    if (!prev) return;
    if (prev.roughnessRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(prev.roughnessRafId);
      prev.roughnessRafId = null;
    }
    if (prev.previewTimerId !== null) {
      clearTimeout(prev.previewTimerId);
      prev.previewTimerId = null;
    }
    if (prev.ownsPbr) {
      prev.albedoTexture.dispose();
      prev.pbr.dispose();
    }
    this.customResources.delete(mat);
  }

  private scheduleRoughnessUpdate(
    mat: THREE.MeshStandardMaterial,
    attached: AttachedCustomResources,
    level: number,
    contrast: number,
  ): void {
    attached.pendingRoughness = { level, contrast };

    const flush = () => {
      attached.roughnessRafId = null;
      if (this.disposed || this.customResources.get(mat) !== attached) return;
      const pending = attached.pendingRoughness;
      if (!pending) return;
      attached.pendingRoughness = null;

      if (
        pending.level === attached.lastRoughnessLevel &&
        pending.contrast === attached.lastRoughnessContrast
      ) {
        return;
      }

      attached.lastRoughnessLevel = pending.level;
      attached.lastRoughnessContrast = pending.contrast;
      attached.pbr.updateRoughness(pending.level, pending.contrast);
      this.onMaterialDirty?.();

      // Throttle roughness thumbnail regeneration so drag never triggers 60fps PNG encodes
      if (attached.previewTimerId !== null) {
        clearTimeout(attached.previewTimerId);
      }
      attached.previewTimerId = setTimeout(() => {
        attached.previewTimerId = null;
        if (this.disposed || this.customResources.get(mat) !== attached) return;
        attached.pbr.refreshRoughnessPreview();
        const nextPreviews = { ...attached.pbr.previewDataUrls };
        this.previewCache.set(attached.previewTargetKey, nextPreviews);
        this.onPreviewsReady?.(attached.previewTargetKey, nextPreviews);
      }, 180);
    };

    if (typeof requestAnimationFrame === 'function') {
      if (attached.roughnessRafId === null) {
        attached.roughnessRafId = requestAnimationFrame(flush);
      }
    } else {
      flush();
    }
  }

  private applyGpuCustomTextureUniforms(
    mat: THREE.MeshStandardMaterial,
    config: CustomTextureConfig,
    hasAttachedMaps: boolean,
    blendMode: 'replace' | 'multiply',
    tintStrength: number,
    layer1Enabled: boolean,
    layer1FillMode: MaterialColorFillMode,
    layer1ColorHex: string,
  ): void {
    const clampedTint = Number.isFinite(tintStrength) ? Math.max(0, Math.min(1, tintStrength)) : 0.35;
    if (!layer1Enabled || blendMode === 'replace') {
      mat.color.set('#ffffff');
    } else if (layer1FillMode === 'solid') {
      mat.color.set('#ffffff').lerp(new THREE.Color(layer1ColorHex), clampedTint);
    } else {
      // Gradient tint multiplies directly inside GLSL via uPbrTintStrength
      mat.color.set('#ffffff');
    }

    const ns = Math.max(
      0,
      Number.isFinite(config.normalStrength) ? config.normalStrength : 1.6,
    );
    mat.normalScale.set(ns, config.normalInvertY ? -ns : ns);
    mat.aoMapIntensity = Math.max(
      0,
      Number.isFinite(config.aoStrength) ? config.aoStrength : 1.1,
    );
    mat.bumpScale = Math.max(
      0,
      Number.isFinite(config.bumpScale) ? config.bumpScale : 0.025,
    );
    // Layer 2 roughness comes strictly from Auto-PBR map (no effectiveRoughness/mapMean division!)
    mat.roughness = hasAttachedMaps
      ? 1.0
      : Number.isFinite(config.roughnessLevel)
        ? Math.max(0.02, Math.min(1.0, config.roughnessLevel))
        : 0.84;
  }

  private syncEntryInPlace(entry: CachedMaterialEntry): void {
    const mat = entry.material;
    const rawSlot = this.slotOverrides[entry.slot];
    const rawLocal = entry.elementKey
      ? (this.elementOverrides[entry.elementKey] ?? entry.adHocOverride)
      : entry.adHocOverride;
    const normSlot = rawSlot ? migrateLegacyMaterialOverride(rawSlot) : undefined;
    const normLocal = rawLocal ? migrateLegacyMaterialOverride(rawLocal) : undefined;
    const mergedOv = mergeCustomMaterialOverrides(normSlot, normLocal);

    const localColor = normLocal?.colorLayer?.color;
    const slotColor = normSlot?.colorLayer?.color;
    const baseFallback = entry.lockStaticColor
      ? (localColor ??
          entry.staticColorOverride ??
          slotColor ??
          this.palette[entry.slot] ??
          DEFAULT_PALETTE[entry.slot])
      : (localColor ??
          slotColor ??
          entry.staticColorOverride ??
          this.palette[entry.slot] ??
          DEFAULT_PALETTE[entry.slot]);

    const resolved = resolveEffectiveMaterialLayers(mergedOv, baseFallback, entry.spec);
    const { colorLayer, pbrLayer, stylizedLayer } = resolved;

    // Respect lockStaticColor when only slot override set a color
    const layer1Color = colorLayer.enabled
      ? entry.lockStaticColor && !localColor && entry.staticColorOverride
        ? entry.staticColorOverride
        : (colorLayer.color ?? baseFallback)
      : '#ffffff';
    const activePbrTex = pbrLayer.enabled && pbrLayer.texture?.url ? pbrLayer.texture : undefined;

    const uniforms = mat.userData.stylizedUniforms as StylizedUniforms | undefined;
    if (uniforms) {
      // Layer 1 fill mode & gradient uniforms
      const fillMode = colorLayer.enabled ? colorLayer.fillMode : 'solid';
      uniforms.uColorFillMode.value = COLOR_FILL_MODE_INDEX[fillMode] ?? 0;
      uniforms.uGradTopColor.value.set(colorLayer.gradientTopColor || layer1Color);
      uniforms.uGradBottomColor.value.set(colorLayer.gradientBottomColor || layer1Color);
      uniforms.uGradBias.value = Number.isFinite(colorLayer.gradientBias)
        ? Math.max(-1, Math.min(1, colorLayer.gradientBias))
        : 0;
      uniforms.uGradContrast.value = Number.isFinite(colorLayer.gradientContrast)
        ? Math.max(0.2, Math.min(3, colorLayer.gradientContrast))
        : 1;
      if (activePbrTex) {
        uniforms.uPbrTintStrength.value =
          colorLayer.enabled && pbrLayer.blendMode === 'multiply'
            ? Math.max(0, Math.min(1, pbrLayer.tintStrength))
            : 0;
      } else {
        uniforms.uPbrTintStrength.value = colorLayer.enabled ? 1.0 : 0.0;
      }

      // Layer 3 strictly gated by uStylizedEnabled — disabling zeroes all stylization uniforms!
      const styOn = stylizedLayer.enabled;
      uniforms.uStylizedEnabled.value = styOn ? 1.0 : 0.0;
      const resolvedStyle =
        mergedOv?.stylizedLayer?.handPaintStyle ?? this.globalHandPaintStyle;
      uniforms.uHandPaintStyle.value = HAND_PAINT_STYLE_INDEX[resolvedStyle] ?? 0;

      if (styOn) {
        const hpStr = Number.isFinite(stylizedLayer.handPaintStrength)
          ? Math.max(0, Math.min(1, stylizedLayer.handPaintStrength))
          : 0.65;
        uniforms.uMaterialHandPaintBlend.value = hpStr;

        const surfaceKind = PROCEDURAL_SURFACE_INDEX[stylizedLayer.proceduralSurface] ?? 0;
        const rawStrength = surfaceKind === 0 ? 0 : stylizedLayer.surfaceStrength;
        uniforms.uProcSurfaceKind.value = surfaceKind;
        uniforms.uProcSurfaceScale.value = Number.isFinite(stylizedLayer.surfaceScale)
          ? Math.max(0.25, Math.min(6, stylizedLayer.surfaceScale))
          : 1.0;
        uniforms.uProcSurfaceStrength.value = Number.isFinite(rawStrength)
          ? Math.max(0, Math.min(1, rawStrength))
          : 0;
        uniforms.uEdgeWear.value = Number.isFinite(stylizedLayer.edgeWear)
          ? Math.max(0, Math.min(1, stylizedLayer.edgeWear))
          : 0;
        uniforms.uTopCover.value = Number.isFinite(stylizedLayer.topCover)
          ? Math.max(0, Math.min(1, stylizedLayer.topCover))
          : 0;
        uniforms.uTopCoverColor.value.set(stylizedLayer.topCoverColor || DEFAULT_TOP_COVER_COLOR);
        uniforms.uHeightGradStrength.value = Number.isFinite(stylizedLayer.heightGradient)
          ? Math.max(0, Math.min(1, stylizedLayer.heightGradient))
          : 0;
        uniforms.uBrushNormalStrength.value = Number.isFinite(stylizedLayer.brushNormalStrength)
          ? Math.max(0, Math.min(1, stylizedLayer.brushNormalStrength))
          : 0;
        uniforms.uBrushNormalScale.value = Number.isFinite(stylizedLayer.brushNormalScale)
          ? Math.max(0.25, Math.min(8, stylizedLayer.brushNormalScale))
          : 2.0;
        uniforms.uBrushFacets.value = Number.isFinite(stylizedLayer.brushFacets)
          ? Math.max(0, Math.min(1, stylizedLayer.brushFacets))
          : 0;
        uniforms.uTranslucency.value = Number.isFinite(stylizedLayer.translucency)
          ? Math.max(0, Math.min(1, stylizedLayer.translucency))
          : 0;
        uniforms.uFoliageHueRange.value = Number.isFinite(stylizedLayer.foliageHueRange)
          ? Math.max(0, Math.min(0.25, stylizedLayer.foliageHueRange))
          : 0.045;
        uniforms.uFoliageSatRange.value = Number.isFinite(stylizedLayer.foliageSatRange)
          ? Math.max(0, Math.min(0.5, stylizedLayer.foliageSatRange))
          : 0.12;
        uniforms.uFoliageValRange.value = Number.isFinite(stylizedLayer.foliageValRange)
          ? Math.max(0, Math.min(0.5, stylizedLayer.foliageValRange))
          : 0.16;
        uniforms.uFoliageCrownGradient.value = Number.isFinite(stylizedLayer.foliageCrownGradient)
          ? Math.max(0, Math.min(1, stylizedLayer.foliageCrownGradient))
          : 0.35;
      } else {
        uniforms.uMaterialHandPaintBlend.value = 0;
        uniforms.uProcSurfaceKind.value = 0;
        uniforms.uProcSurfaceStrength.value = 0;
        uniforms.uEdgeWear.value = 0;
        uniforms.uTopCover.value = 0;
        uniforms.uHeightGradStrength.value = 0;
        uniforms.uBrushNormalStrength.value = 0;
        uniforms.uBrushFacets.value = 0;
        uniforms.uTranslucency.value = 0;
        uniforms.uFoliageHueRange.value = 0;
        uniforms.uFoliageSatRange.value = 0;
        uniforms.uFoliageValRange.value = 0;
        uniforms.uFoliageCrownGradient.value = 0;
      }

      if (this.hoveredMaterialSlot !== null && entry.slot === this.hoveredMaterialSlot) {
        uniforms.uHoverHighlight.value.set(
          HOVER_HIGHLIGHT_RGB[0],
          HOVER_HIGHLIGHT_RGB[1],
          HOVER_HIGHLIGHT_RGB[2],
          HOVER_HIGHLIGHT_STRENGTH,
        );
      } else {
        uniforms.uHoverHighlight.value.set(0, 0, 0, 0);
      }
    }

    mat.metalness = colorLayer.enabled
      ? (colorLayer.metalness ?? entry.spec.metalness)
      : entry.spec.metalness;
    const hasUserColorOverride = Boolean(localColor || slotColor);
    const defaultSlotEmissive = !colorLayer.enabled
      ? '#000000'
      : entry.slot === 'glass' || entry.slot === 'crystal'
        ? layer1Color
        : entry.slot === 'gold' && hasUserColorOverride
          ? layer1Color
          : entry.spec.emissive;
    const defaultSlotEmissiveIntensity = !colorLayer.enabled
      ? 0
      : entry.slot === 'gold' && hasUserColorOverride
        ? 0.08
        : entry.spec.emissiveIntensity;
    const hasLayer3Emissive =
      stylizedLayer.enabled &&
      stylizedLayer.emissiveGlowIntensity !== undefined &&
      Number.isFinite(stylizedLayer.emissiveGlowIntensity) &&
      stylizedLayer.emissiveGlowIntensity > 0.001;
    const emissiveHex = hasLayer3Emissive
      ? (stylizedLayer.emissiveGlowColor || layer1Color)
      : (normLocal?.emissive ??
          entry.staticEmissive ??
          normSlot?.emissive ??
          defaultSlotEmissive);
    mat.emissive.set(emissiveHex);
    mat.emissiveIntensity = hasLayer3Emissive
      ? Math.max(0, Math.min(4, stylizedLayer.emissiveGlowIntensity!))
      : (normLocal?.emissiveIntensity ??
          entry.staticEmissiveIntensity ??
          normSlot?.emissiveIntensity ??
          defaultSlotEmissiveIntensity);

    let attached = this.customResources.get(mat);

    if (activePbrTex) {
      // Fast synchronous reuse of already-generated PBR bundle for the same URL (0ms per-element clone!)
      if (!attached) {
        const shared = this.sharedPbrByUrl.get(activePbrTex.url);
        if (
          shared &&
          Math.abs(shared.roughnessLevel - activePbrTex.roughnessLevel) < 1e-4 &&
          Math.abs(shared.roughnessContrast - activePbrTex.roughnessContrast) < 1e-4 &&
          Math.abs(shared.repeatX - activePbrTex.repeat[0]) < 1e-4 &&
          Math.abs(shared.repeatY - activePbrTex.repeat[1]) < 1e-4 &&
          Math.abs(shared.offsetX - activePbrTex.offset[0]) < 1e-4 &&
          Math.abs(shared.offsetY - activePbrTex.offset[1]) < 1e-4 &&
          Math.abs(shared.rotation - activePbrTex.rotation) < 1e-4
        ) {
          attached = {
            url: shared.url,
            previewTargetKey: entry.elementKey ? entry.elementKey : `slot:${entry.slot}`,
            albedoTexture: shared.albedoTexture,
            pbr: shared.pbr,
            ownsPbr: false,
            lastRoughnessLevel: shared.roughnessLevel,
            lastRoughnessContrast: shared.roughnessContrast,
            pendingRoughness: null,
            roughnessRafId: null,
            previewTimerId: null,
          };
          this.customResources.set(mat, attached);
          mat.map = shared.albedoTexture;
          mat.normalMap = shared.pbr.normalMap;
          mat.roughnessMap = shared.pbr.roughnessMap;
          mat.aoMap = shared.pbr.aoMap;
          mat.bumpMap = shared.pbr.bumpMap;
          mat.needsUpdate = true;
          this.previewCache.set(attached.previewTargetKey, { ...shared.pbr.previewDataUrls });
        }
      }

      // Drive normalStrength, normalInvertY, aoStrength, bumpScale, blendMode, tintStrength on GPU!
      this.applyGpuCustomTextureUniforms(
        mat,
        activePbrTex,
        Boolean(attached),
        pbrLayer.blendMode,
        pbrLayer.tintStrength,
        colorLayer.enabled,
        colorLayer.fillMode,
        layer1Color,
      );

      if (attached && attached.url === activePbrTex.url) {
        const needsOwnClone =
          !attached.ownsPbr &&
          (Math.abs(activePbrTex.roughnessLevel - attached.lastRoughnessLevel) > 1e-4 ||
            Math.abs(activePbrTex.roughnessContrast - attached.lastRoughnessContrast) > 1e-4 ||
            Math.abs(activePbrTex.repeat[0] - attached.albedoTexture.repeat.x) > 1e-4 ||
            Math.abs(activePbrTex.repeat[1] - attached.albedoTexture.repeat.y) > 1e-4 ||
            Math.abs(activePbrTex.offset[0] - attached.albedoTexture.offset.x) > 1e-4 ||
            Math.abs(activePbrTex.offset[1] - attached.albedoTexture.offset.y) > 1e-4 ||
            Math.abs(activePbrTex.rotation - attached.albedoTexture.rotation) > 1e-4);

        if (!needsOwnClone) {
          if (attached.ownsPbr) {
            updateTextureTransformInPlace(attached.albedoTexture, activePbrTex, false);
            updateTextureTransformInPlace(attached.pbr.normalMap, activePbrTex, false);
            updateTextureTransformInPlace(attached.pbr.roughnessMap, activePbrTex, false);
            updateTextureTransformInPlace(attached.pbr.aoMap, activePbrTex, false);
            updateTextureTransformInPlace(attached.pbr.bumpMap, activePbrTex, false);

            if (
              activePbrTex.roughnessLevel !== attached.lastRoughnessLevel ||
              activePbrTex.roughnessContrast !== attached.lastRoughnessContrast
            ) {
              this.scheduleRoughnessUpdate(
                mat,
                attached,
                activePbrTex.roughnessLevel,
                activePbrTex.roughnessContrast,
              );
            }
          }
          return;
        }
      }

      // New texture URL -> load asynchronously once in browser
      if (
        typeof Image !== 'undefined' &&
        typeof document !== 'undefined' &&
        entry.loadingUrl !== activePbrTex.url
      ) {
        const previewTargetKey = entry.elementKey
          ? entry.elementKey
          : `slot:${entry.slot}`;
        entry.loadingUrl = activePbrTex.url;
        const loadTask = this.applyCustomTextureToMaterial(mat, activePbrTex, previewTargetKey)
          .then(({ previewDataUrls }) => {
            if (this.disposed) return;
            if (entry.loadingUrl === activePbrTex.url) {
              entry.loadingUrl = undefined;
            }
            // Re-sync latest slider values that may have moved while image was loading
            this.syncEntryInPlace(entry);
            this.previewCache.set(previewTargetKey, previewDataUrls);
            this.onPreviewsReady?.(previewTargetKey, previewDataUrls);
            this.onMaterialDirty?.();
          })
          .catch((err) => {
            if (entry.loadingUrl === activePbrTex.url) {
              entry.loadingUrl = undefined;
            }
            console.warn('Custom texture PBR generation failed:', err);
          })
          .finally(() => {
            this.pendingTextureLoads.delete(loadTask);
          });
        this.pendingTextureLoads.add(loadTask);
      }
      return;
    }

    // Layer 2 disabled or no texture -> detach maps immediately WITHOUT disposing sharedPbrByUrl cache!
    entry.loadingUrl = undefined;
    if (attached || mat.map || mat.normalMap || mat.roughnessMap || mat.aoMap || mat.bumpMap) {
      if (attached) this.disposeAttachedCustom(mat);
      mat.map = null;
      mat.normalMap = null;
      mat.roughnessMap = null;
      mat.aoMap = null;
      mat.bumpMap = null;
      mat.bumpScale = 0;
      mat.needsUpdate = true;
    }

    // In vertical/radial gradient mode, set mat.color = #ffffff so GLSL gradient runs without double multiplication
    if (colorLayer.enabled && colorLayer.fillMode !== 'solid') {
      mat.color.set('#ffffff');
    } else {
      mat.color.set(layer1Color);
    }
    mat.roughness = colorLayer.enabled
      ? (colorLayer.roughness ?? entry.spec.roughness)
      : entry.spec.roughness;
  }

  public getMaterial(
    slot: MaterialSlotName,
    options: MaterialOptions = {},
  ): THREE.MeshStandardMaterial {
    const slotOverride = this.slotOverrides[slot];
    const isAdHocOverride =
      !options.elementKey &&
      Boolean(options.customMaterial) &&
      options.customMaterial !== slotOverride;

    const cacheKey = JSON.stringify([
      slot,
      options.elementKey ?? '',
      options.colorOverride ?? '',
      options.lockStaticColor ? 1 : 0,
      options.vertexColors ? 1 : 0,
      options.transparent ? 1 : 0,
      options.transparent ? (options.opacity ?? 1) : 1,
      options.alphaMap ? options.alphaMap.uuid : '',
      options.alphaTest ?? 0,
      options.doubleSided ? 1 : 0,
      options.emissive ?? '',
      options.emissiveIntensity ?? '',
      isAdHocOverride ? 'adhoc' : '',
    ]);

    const existing = this.materialCache.get(cacheKey);
    if (existing) {
      if (options.elementKey && options.customMaterial) {
        this.elementOverrides[options.elementKey] = options.customMaterial;
      } else if (isAdHocOverride) {
        existing.adHocOverride = options.customMaterial;
      }
      this.syncEntryInPlace(existing);
      return existing.material;
    }

    if (options.elementKey && options.customMaterial) {
      this.elementOverrides[options.elementKey] = options.customMaterial;
    }

    const baseColor =
      options.colorOverride ??
      options.customMaterial?.colorLayer?.color ??
      options.customMaterial?.color ??
      slotOverride?.colorLayer?.color ??
      slotOverride?.color ??
      this.palette[slot] ??
      DEFAULT_PALETTE[slot];
    const spec = createStylizedMaterialConfig(slot, baseColor);

    // Layer 1 renders velvety, clean, and matte with NO secret Canvas2D bump/color textures!
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(baseColor),
      roughness: spec.roughness,
      metalness: spec.metalness,
      emissive: new THREE.Color(options.emissive ?? spec.emissive),
      emissiveIntensity: options.emissiveIntensity ?? spec.emissiveIntensity,
      vertexColors: Boolean(options.vertexColors),
      transparent: Boolean(options.transparent),
      opacity: options.opacity ?? 1,
      alphaMap: options.alphaMap ?? null,
      alphaTest: options.alphaTest ?? 0,
      side: options.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      map: null,
      bumpMap: null,
      bumpScale: 0,
    });

    mat.name = `stylized_${slot}${options.elementKey ? '_' + options.elementKey : ''}`;
    mat.userData.materialSlot = slot;
    mat.userData.hasGpuBuildingDeform = true;

    if (slot === 'crystal') {
      attachCrystalShader(
        mat,
        this.globalHandPaintStrength,
        this.buildingRotCS,
        this.buildingHeight,
        this.painterlyGlobals,
        this.buildingDeformGlobals,
        spec.gradientTop,
        spec.gradientBottom,
        0.0,
      );
    } else {
      attachHandPaintShader(
        mat,
        this.globalHandPaintStrength,
        this.globalHandPaintStyleIndex,
        this.buildingRotCS,
        this.buildingHeight,
        this.painterlyGlobals,
        this.buildingDeformGlobals,
        slot === 'foliage' || slot === 'grass',
        spec.gradientTop,
        spec.gradientBottom,
        0.0,
      );
    }

    const entry: CachedMaterialEntry = {
      material: mat,
      slot,
      elementKey: options.elementKey,
      staticColorOverride: options.colorOverride,
      lockStaticColor: Boolean(options.lockStaticColor),
      staticEmissive: options.emissive,
      staticEmissiveIntensity: options.emissiveIntensity,
      adHocOverride: isAdHocOverride ? options.customMaterial : undefined,
      spec,
    };

    this.materialCache.set(cacheKey, entry);
    this.syncEntryInPlace(entry);

    return mat;
  }

  public getCachedPreviews(key: string): GeneratedPBRPreviewUrls | undefined {
    return this.previewCache.get(key);
  }

  /**
   * Resolves once all in-flight asynchronous custom Auto-PBR textures have finished
   * loading and uploading to the GPU (used before headless & live captures).
   */
  public async waitForPendingTextures(timeoutMs: number = 10_000): Promise<void> {
    const deadline = Date.now() + Math.max(500, timeoutMs);
    while (this.pendingTextureLoads.size > 0 && !this.disposed) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const batch = Array.from(this.pendingTextureLoads);
      await Promise.race([
        Promise.allSettled(batch),
        new Promise<void>((r) => setTimeout(r, Math.min(remaining, 250))),
      ]);
    }
  }

  public async applyCustomTextureToMaterial(
    mat: THREE.MeshStandardMaterial,
    config: CustomTextureConfig,
    previewTargetKey: string = mat.name || 'custom',
  ): Promise<{ previewDataUrls: GeneratedPBRPreviewUrls }> {
    const existing = this.customResources.get(mat);
    if (existing && existing.url === config.url && existing.ownsPbr) {
      this.applyGpuCustomTextureUniforms(mat, config, true, 'replace', 0, false, 'solid', '#ffffff');
      updateTextureTransformInPlace(existing.albedoTexture, config, false);
      updateTextureTransformInPlace(existing.pbr.normalMap, config, false);
      updateTextureTransformInPlace(existing.pbr.roughnessMap, config, false);
      updateTextureTransformInPlace(existing.pbr.aoMap, config, false);
      updateTextureTransformInPlace(existing.pbr.bumpMap, config, false);

      if (
        config.roughnessLevel !== existing.lastRoughnessLevel ||
        config.roughnessContrast !== existing.lastRoughnessContrast
      ) {
        existing.lastRoughnessLevel = config.roughnessLevel;
        existing.lastRoughnessContrast = config.roughnessContrast;
        existing.pbr.updateRoughness(
          config.roughnessLevel,
          config.roughnessContrast,
        );
      }

      return { previewDataUrls: { ...existing.pbr.previewDataUrls } };
    }

    const cachedBundle = this.sharedPbrByUrl.get(config.url);
    let albedoCanvas: HTMLCanvasElement;
    if (cachedBundle) {
      albedoCanvas = cachedBundle.albedoCanvas;
    } else {
      const img = await this.getOrLoadImage(config.url);
      if (this.disposed) {
        return {
          previewDataUrls: { normal: '', roughness: '', ao: '', height: '' },
        };
      }

      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;
      const maxDim = Math.max(1, srcW, srcH);
      const scale =
        maxDim > DEFAULT_PBR_MAX_RESOLUTION
          ? DEFAULT_PBR_MAX_RESOLUTION / maxDim
          : 1;
      const w = Math.max(1, Math.round(srcW * scale));
      const h = Math.max(1, Math.round(srcH * scale));

      albedoCanvas = document.createElement('canvas');
      albedoCanvas.width = w;
      albedoCanvas.height = h;
      const ctx = albedoCanvas.getContext('2d');
      if (!ctx) {
        throw new Error('Failed to create 2D canvas for albedo texture');
      }
      ctx.drawImage(img, 0, 0, w, h);
    }

    const albedoTexture = new THREE.CanvasTexture(albedoCanvas);
    albedoTexture.colorSpace = THREE.SRGBColorSpace;
    updateTextureTransformInPlace(albedoTexture, config, true);

    const pbr = await generatePBRTexturesFromImageAsync(albedoCanvas, {
      normalStrength: 1.0,
      normalInvertY: false,
      roughnessLevel: config.roughnessLevel,
      roughnessContrast: config.roughnessContrast,
      aoStrength: 1.0,
      maxResolution: DEFAULT_PBR_MAX_RESOLUTION,
      cacheKey: config.url,
      canonicalForGPU: true,
    });

    if (this.disposed) {
      albedoTexture.dispose();
      pbr.dispose();
      return {
        previewDataUrls: { normal: '', roughness: '', ao: '', height: '' },
      };
    }

    updateTextureTransformInPlace(pbr.normalMap, config, true);
    updateTextureTransformInPlace(pbr.roughnessMap, config, true);
    updateTextureTransformInPlace(pbr.aoMap, config, true);
    updateTextureTransformInPlace(pbr.bumpMap, config, true);

    const hadCustomMaps = Boolean(this.customResources.get(mat));
    this.disposeAttachedCustom(mat);

    const ownsPbr = !this.sharedPbrByUrl.has(config.url);
    if (ownsPbr) {
      this.sharedPbrByUrl.set(config.url, {
        url: config.url,
        albedoCanvas,
        albedoTexture,
        pbr,
        roughnessLevel: config.roughnessLevel,
        roughnessContrast: config.roughnessContrast,
        repeatX: config.repeat[0],
        repeatY: config.repeat[1],
        offsetX: config.offset[0],
        offsetY: config.offset[1],
        rotation: config.rotation,
      });
    }

    this.customResources.set(mat, {
      url: config.url,
      previewTargetKey,
      albedoTexture,
      pbr,
      ownsPbr: !ownsPbr, // Shared bundle is owned & disposed by sharedPbrByUrl!
      lastRoughnessLevel: config.roughnessLevel,
      lastRoughnessContrast: config.roughnessContrast,
      pendingRoughness: null,
      roughnessRafId: null,
      previewTimerId: null,
    });

    mat.map = albedoTexture;
    mat.normalMap = pbr.normalMap;
    mat.roughnessMap = pbr.roughnessMap;
    mat.aoMap = pbr.aoMap;
    mat.bumpMap = pbr.bumpMap;
    this.applyGpuCustomTextureUniforms(mat, config, true, 'replace', 0, false, 'solid', '#ffffff');

    // Recompile shader ONLY on transition into textured state (or first attachment)
    if (!hadCustomMaps) {
      mat.needsUpdate = true;
    }

    return { previewDataUrls: { ...pbr.previewDataUrls } };
  }

  public dispose(): void {
    this.disposed = true;
    for (const entry of this.materialCache.values()) {
      this.disposeAttachedCustom(entry.material);
      entry.material.dispose();
    }
    this.materialCache.clear();

    for (const shared of this.sharedPbrByUrl.values()) {
      shared.albedoTexture.dispose();
      shared.pbr.dispose();
    }
    this.sharedPbrByUrl.clear();

    for (const dm of this.deformDepthMaterialCache.values()) {
      dm.dispose();
    }
    this.deformDepthMaterialCache.clear();

    this.imagePromiseCache.clear();
    this.previewCache.clear();
  }
}
