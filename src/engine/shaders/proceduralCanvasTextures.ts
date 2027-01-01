import * as THREE from 'three';
import type {
  CustomTextureConfig,
  MaterialColorFillMode,
} from '../../types/blueprint';
import { DEFAULT_PBR_MAX_RESOLUTION } from '../TexturePBRGenerator';
import {
  createDefaultBuildingDeformGlobals,
  type PbrCacheContainer,
  type PlaceholderPBRMaps,
  type ProceduralTextureKind,
  type SharedTexturePool,
} from './stylizedTypes';

let cachedHandPaintAtlas: THREE.DataTexture | null = null;
let cachedNoiseLUT: THREE.DataTexture | null = null;
let cachedPlaceholderPBRMaps: PlaceholderPBRMaps | null = null;

const moduleProceduralCache = new Map<
  ProceduralTextureKind,
  { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } | null
>();

const activePbrCacheContainers = new Set<PbrCacheContainer>();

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

        const r2 = Math.pow(Math.abs(u), 3.6) + Math.pow(Math.abs(v), 2.8);
        if (r2 > 1.0) continue;

        const tipFade = Math.max(0, 1.0 - r2);
        const edgeRidge = 0.80 + 0.36 * Math.min(1, v * v * 1.5);
        const bristle =
          0.66 +
          0.32 * Math.sin(v * bristleFreq + bristlePhase + u * 1.1) +
          0.16 * Math.cos(v * bristleFreq * 2.2 - bristlePhase);
        const dryTail = u > 0.2 ? Math.max(0.18, 1.0 - (u - 0.2) * 0.72 * (0.5 + 0.5 * Math.sin(v * bristleFreq * 1.5))) : 1.0;
        const w = Math.min(1, tipFade * 3.1) * alpha * Math.max(0.22, Math.min(1.25, bristle * edgeRidge * dryTail));

        const idx = wy * size + wx;
        buf[idx] = buf[idx] * (1 - w) + value * w;
      }
    }
  };

  // Channel R: Crisp directional flat-brush gouache / palette-knife strokes (~18 deg)
  for (let i = 0; i < 195; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const len = 30 + rand() * 52;
    const wid = 7.0 + rand() * 10.5;
    const ang = 0.32 + (rand() - 0.5) * 0.28;
    const val = i % 2 === 0 ? 0.08 + rand() * 0.22 : 0.70 + rand() * 0.28;
    stampStroke(rBuf, cx, cy, len, wid, ang, val, 0.72, 10.0 + rand() * 6.0);
  }

  // Channel G: Energetic counter-angled flat-brush gouache dabs (~-36 deg)
  for (let i = 0; i < 340; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const len = 11 + rand() * 19;
    const wid = 5.0 + rand() * 8.0;
    const ang = -0.64 + (rand() - 0.5) * 0.44;
    const val = i % 2 === 0 ? 0.08 + rand() * 0.22 : 0.70 + rand() * 0.28;
    stampStroke(gBuf, cx, cy, len, wid, ang, val, 0.74, 8.0 + rand() * 5.0);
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

/**
 * Generates subtle near-white tileable hand-painted canvas maps (albedo + bump)
 * so untextured architectural slots read as velvety painted clay/plaster instead
 * of flat uniform plastic. Skips gracefully in headless Node environments.
 */
export function createProceduralTexturePair(kind: ProceduralTextureKind): {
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

export function getCachedProceduralTexturePair(kind: ProceduralTextureKind): {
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

export function loadImageElement(url: string): Promise<HTMLImageElement> {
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
export function updateTextureTransformInPlace(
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

export function createAlbedoCanvasFromImage(img: HTMLImageElement): HTMLCanvasElement {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const maxDim = Math.max(1, srcW, srcH);
  const scale =
    maxDim > DEFAULT_PBR_MAX_RESOLUTION
      ? DEFAULT_PBR_MAX_RESOLUTION / maxDim
      : 1;
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = w;
  albedoCanvas.height = h;
  const ctx = albedoCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create 2D canvas for albedo texture');
  }
  ctx.drawImage(img, 0, 0, w, h);
  return albedoCanvas;
}

export function shouldProbeSiblingPbrMaps(
  manifest: { slug: string; files: Set<string> } | null,
  albedoUrl: string,
  normalUrl: string,
  ormUrl: string,
): boolean {
  if (!manifest) return true;

  const extractScopedFile = (rawUrl: string): { slug: string; file: string } | null => {
    const qIdx = rawUrl.indexOf('?');
    const pathOnly = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
    const m = /(?:^|\/)api\/buildings\/([^/]+)\/textures\/([^/]+)$/.exec(pathOnly);
    if (!m) return null;
    try {
      return { slug: decodeURIComponent(m[1]), file: decodeURIComponent(m[2]) };
    } catch {
      return { slug: m[1], file: m[2] };
    }
  };

  const albedoParsed = extractScopedFile(albedoUrl);
  if (!albedoParsed || albedoParsed.slug !== manifest.slug) {
    // Cross-building or non-API URL -> probe normally
    return true;
  }
  // If the albedo file itself wasn't in the snapshot manifest (e.g. added on disk via Chokidar),
  // allow probing sibling maps instead of trusting a stale manifest.
  if (!manifest.files.has(albedoParsed.file)) {
    return true;
  }

  const normalParsed = extractScopedFile(normalUrl);
  const ormParsed = extractScopedFile(ormUrl);
  if (!normalParsed || !ormParsed) return true;
  return manifest.files.has(normalParsed.file) && manifest.files.has(ormParsed.file);
}

export function applyGpuCustomTextureUniforms(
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
    typeof config.bumpScale === 'number' && Number.isFinite(config.bumpScale)
      ? config.bumpScale
      : 0.025,
  );
  // Layer 2 roughness comes strictly from Auto-PBR map (no effectiveRoughness/mapMean division!)
  mat.roughness = hasAttachedMaps
    ? 1.0
    : Number.isFinite(config.roughnessLevel)
      ? Math.max(0.02, Math.min(1.0, config.roughnessLevel))
      : 0.84;
}

export function registerPbrCacheContainer(container: PbrCacheContainer): void {
  activePbrCacheContainers.add(container);
}

export function unregisterPbrCacheContainer(container: PbrCacheContainer): void {
  activePbrCacheContainers.delete(container);
}

export function clearPbrCacheContainer(container: PbrCacheContainer, urlPrefix?: string): void {
  if (!urlPrefix) {
    for (const shared of container.sharedPbrByUrl.values()) {
      shared.albedoTexture.dispose();
      shared.pbr.dispose();
    }
    container.sharedPbrByUrl.clear();
    container.imagePromiseCache.clear();
    container.previewCache.clear();
    return;
  }

  for (const [url, shared] of Array.from(container.sharedPbrByUrl.entries())) {
    if (url.startsWith(urlPrefix)) {
      container.sharedPbrByUrl.delete(url);
      shared.albedoTexture.dispose();
      shared.pbr.dispose();
    }
  }
  for (const url of Array.from(container.imagePromiseCache.keys())) {
    if (url.startsWith(urlPrefix)) {
      container.imagePromiseCache.delete(url);
    }
  }
  for (const pk of Array.from(container.previewCache.keys())) {
    const sep = pk.indexOf('|');
    const url = sep >= 0 ? pk.slice(sep + 1) : pk;
    if (url.startsWith(urlPrefix)) {
      container.previewCache.delete(pk);
    }
  }
}

/**
 * Disposes and removes cached GPU PBR texture bundles (plus associated image promise
 * and thumbnail preview entries) matching `urlPrefix` (or all entries when omitted).
 */
export function clearSharedPbrCache(
  urlPrefix?: string,
  pool?: SharedTexturePool,
): void {
  if (pool) {
    clearPbrCacheContainer(pool, urlPrefix);
    return;
  }
  for (const container of activePbrCacheContainers) {
    clearPbrCacheContainer(container, urlPrefix);
  }
}

export function createSharedTexturePool(): SharedTexturePool {
  const pool: SharedTexturePool = {
    sharedPbrByUrl: new Map(),
    imagePromiseCache: new Map(),
    previewCache: new Map(),
    buildingRotCS: { value: new THREE.Vector2(1, 0) },
    buildingDeformGlobals: createDefaultBuildingDeformGlobals(),
  };
  activePbrCacheContainers.add(pool);
  return pool;
}

export function disposeSharedTexturePool(pool: SharedTexturePool): void {
  activePbrCacheContainers.delete(pool);
  clearPbrCacheContainer(pool);
}

function make1x1DataTex(
  r: number,
  g: number,
  b: number,
  a: number,
  srgb: boolean,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    new Uint8Array([r, g, b, a]),
    1,
    1,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function getPlaceholderPBRMaps(): PlaceholderPBRMaps {
  if (cachedPlaceholderPBRMaps) return cachedPlaceholderPBRMaps;
  cachedPlaceholderPBRMaps = {
    albedo: make1x1DataTex(255, 255, 255, 255, true),
    normal: make1x1DataTex(128, 128, 255, 255, false),
    roughness: make1x1DataTex(255, 255, 255, 255, false),
    ao: make1x1DataTex(255, 255, 255, 255, false),
    bump: make1x1DataTex(128, 128, 128, 255, false),
  };
  return cachedPlaceholderPBRMaps;
}

export function previewCacheKey(targetKey: string, textureUrl: string): string {
  return `${targetKey}|${textureUrl}`;
}
