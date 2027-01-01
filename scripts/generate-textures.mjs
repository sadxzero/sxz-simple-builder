#!/usr/bin/env node
/**
 * Pure Node.js Height-First Procedural Hand-Painted PBR Texture Engine
 * (Zero Python, Zero External Dependencies — uses only `node:fs`, `node:path`, `node:zlib`)
 *
 * Stage 2 AAA Stylized Pipeline (Substance Designer–inspired Float32 Height-First Graph):
 *   1. Sculpt a seamless Float32Array height field H(x, y) using structural layouts,
 *      torus Flood Fill to Gradient (coherent 3D tile/facet tilt), iterative Slope Blur
 *      ('min' chipped rock/stone edges, 'max' rounded mortar/plaster swell, 'blur' painterly
 *      softening), and Directional Warp (wood grain knots, strata, brush flow).
 *   2. Synchronously derive 100% geometrically aligned PBR sibling maps from H(x, y):
 *        - <stem>.png        : Hand-painted 5-stop OKLab Albedo (70/20/10 visual calm)
 *        - <stem>_normal.png : OpenGL +Y tangent-space Normal map (neutral 128,128,255)
 *        - <stem>_orm.png    : Packed PBR map (R = 2D HBAO, G = Roughness, B = Height)
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// ============================================================================
// 1. Minimal Zero-Dependency PNG Encoder (RGB 8-bit)
// ============================================================================

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  if (typeof zlib.crc32 === 'function') {
    return zlib.crc32(buf) >>> 0;
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = p >= a ? p - a : a - p;
  const pb = p >= b ? p - b : b - p;
  const pc = p >= c ? p - c : c - p;
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function writeRgbPng(filePath, width, height, rgb) {
  const bpp = 3;
  const rowBytes = width * bpp;
  const raw = Buffer.alloc((rowBytes + 1) * height);
  const srcBuf = Buffer.isBuffer(rgb) ? rgb : Buffer.from(rgb.buffer, rgb.byteOffset, rgb.byteLength);
  for (let y = 0; y < height; y++) {
    const rowOff = y * (rowBytes + 1);
    const srcOff = y * rowBytes;
    const prevOff = (y - 1) * rowBytes;
    raw[rowOff] = 4; // PNG Paeth filter (lossless)
    for (let x = 0; x < rowBytes; x++) {
      const a = x >= bpp ? srcBuf[srcOff + x - bpp] : 0;
      const b = y > 0 ? srcBuf[prevOff + x] : 0;
      const c = x >= bpp && y > 0 ? srcBuf[prevOff + x - bpp] : 0;
      raw[rowOff + 1 + x] = (srcBuf[srcOff + x] - paethPredictor(a, b, c)) & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const idat = zlib.deflateSync(raw, { level: 9 });
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  fs.writeFileSync(filePath, png);
  return png.length;
}

// ============================================================================
// 2. Deterministic PRNG, Math & Perceptual OKLab Color Engine
// ============================================================================

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clampByte(v) {
  const r = Math.round(v);
  return r < 0 ? 0 : r > 255 ? 255 : r;
}

function mod(n, m) {
  const r = n % m;
  return r < 0 ? r + m : r;
}

function smoothstep(e0, e1, x) {
  if (e0 === e1) return x < e0 ? 0 : 1;
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Fast 4096-entry Linear -> sRGB byte LUT for zero-pow inner pixel loops
const LINEAR_TO_SRGB_LUT = (() => {
  const lut = new Uint8Array(4097);
  for (let i = 0; i <= 4096; i++) {
    const c = i / 4096;
    const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    lut[i] = clampByte(s * 255);
  }
  return lut;
})();

function srgbByteToLinear(b) {
  const c = clamp(b / 255, 0, 1);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function srgbRgbToOklab(rgb) {
  const r = srgbByteToLinear(rgb[0]);
  const g = srgbByteToLinear(rgb[1]);
  const b = srgbByteToLinear(rgb[2]);
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const l_ = Math.cbrt(l > 0 ? l : 0);
  const m_ = Math.cbrt(m > 0 ? m : 0);
  const s_ = Math.cbrt(s > 0 ? s : 0);
  return [
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  ];
}

function linearToSrgbByteFast(c) {
  if (c <= 0) return 0;
  if (c >= 1) return 255;
  return LINEAR_TO_SRGB_LUT[(c * 4096 + 0.5) | 0];
}

function writeOklabPixel(buf, offset, L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
  buf[offset] = linearToSrgbByteFast(r);
  buf[offset + 1] = linearToSrgbByteFast(g);
  buf[offset + 2] = linearToSrgbByteFast(bl);
}

function prepareOklabStops(stops) {
  const out = new Array(stops.length);
  for (let i = 0; i < stops.length; i++) {
    const lab = srgbRgbToOklab(stops[i][1]);
    out[i] = [stops[i][0], lab[0], lab[1], lab[2]];
  }
  return out;
}

function parseHexRgb(hex) {
  if (typeof hex !== 'string') return null;
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(cleaned)) {
    return [
      parseInt(cleaned[0] + cleaned[0], 16),
      parseInt(cleaned[1] + cleaned[1], 16),
      parseInt(cleaned[2] + cleaned[2], 16),
    ];
  }
  if (/^[0-9a-f]{6}$/i.test(cleaned)) {
    return [
      parseInt(cleaned.slice(0, 2), 16),
      parseInt(cleaned.slice(2, 4), 16),
      parseInt(cleaned.slice(4, 6), 16),
    ];
  }
  return null;
}

function oklabToSrgbRgb(L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  return [
    linearToSrgbByteFast(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    linearToSrgbByteFast(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    linearToSrgbByteFast(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
  ];
}

/**
 * Re-keys a 5-stop OKLab stylized ramp toward a target reference palette RGB color
 * while preserving the material's natural shadow-to-highlight contrast curve.
 */
function rekeyStopsToTarget(baseStops, targetRgb) {
  const baseLab = prepareOklabStops(baseStops);
  const bodyIdx = Math.min(baseLab.length - 1, Math.floor(baseLab.length / 2));
  const [, bL, bA, bB] = baseLab[bodyIdx];
  const [tL, tA, tB] = srgbRgbToOklab(targetRgb);

  const scaleDown = Math.min(1.0, Math.max(0.32, tL / Math.max(bL, 0.15)));
  const scaleUp = Math.min(1.0, Math.max(0.32, (0.98 - tL) / Math.max(0.98 - bL, 0.08)));

  const out = new Array(baseLab.length);
  for (let i = 0; i < baseLab.length; i++) {
    const [pos, oL, oA, oB] = baseLab[i];
    const dL = oL - bL;
    const newL = clamp(tL + dL * (dL < 0 ? scaleDown : scaleUp), 0.06, 0.98);
    const distFromBody = Math.abs(i - bodyIdx);
    const chromaWeight =
      i === bodyIdx
        ? 1.0
        : i < bodyIdx
          ? Math.max(0.68, 1.0 - distFromBody * 0.14)
          : Math.max(0.42, 1.0 - distFromBody * 0.28);
    const shiftA = clamp(oA - bA, -0.024, 0.024) * 0.45;
    const shiftB = clamp(oB - bB, -0.032, 0.032) * 0.45;
    const newA = clamp(tA * chromaWeight + shiftA, -0.32, 0.32);
    const newB = clamp(tB * chromaWeight + shiftB, -0.32, 0.32);
    out[i] = [pos, oklabToSrgbRgb(newL, newA, newB)];
  }
  return out;
}

function loadPaletteJson(filePath) {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Invalid palette JSON in "${filePath}"`);
  }
  const slotRgb = Object.create(null);
  const assignSlot = (slot, hex, overwrite = false) => {
    if (typeof slot !== 'string' || typeof hex !== 'string') return;
    const key = slot.trim().toLowerCase();
    if (!key) return;
    if (!overwrite && slotRgb[key]) return;
    const rgb = parseHexRgb(hex);
    if (rgb) slotRgb[key] = rgb;
  };

  if (Array.isArray(raw.palette_zones)) {
    for (const zone of raw.palette_zones) {
      if (zone && typeof zone === 'object' && typeof zone.hex === 'string' && Array.isArray(zone.suggested_slots)) {
        if (zone.suggested_slots.length > 0) assignSlot(zone.suggested_slots[0], zone.hex, false);
      }
    }
    for (const zone of raw.palette_zones) {
      if (zone && typeof zone === 'object' && typeof zone.hex === 'string' && Array.isArray(zone.suggested_slots)) {
        for (let i = 1; i < zone.suggested_slots.length; i++) {
          assignSlot(zone.suggested_slots[i], zone.hex, false);
        }
      }
    }
  }

  if (
    raw.sculta_spec &&
    typeof raw.sculta_spec === 'object' &&
    raw.sculta_spec.material_palette &&
    typeof raw.sculta_spec.material_palette === 'object'
  ) {
    for (const [k, v] of Object.entries(raw.sculta_spec.material_palette)) {
      assignSlot(k, v, true);
    }
  }
  if (raw.material_palette && typeof raw.material_palette === 'object') {
    for (const [k, v] of Object.entries(raw.material_palette)) {
      assignSlot(k, v, true);
    }
  }

  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') {
      assignSlot(k, v, true);
    }
  }

  return slotRgb;
}

// Active palette target RGB for synchronous per-material albedo re-keying (null when --palette-json omitted)
let activePaletteRgb = null;
let activeUnderPaletteRgb = null;

/**
 * 5-stop perceptual OKLab color ramp:
 *   stops: Array<[pos, [r, g, b]]> (deepShadow -> midShadow -> body -> warmHighlight -> edgeCatch)
 * Interpolates strictly in OKLab so shadows shift cool/rich and highlights shift warm/parchment
 * without muddy linear-RGB midpoints.
 */
function oklabGradientMap(t, stops) {
  let labStops = stops._oklabCache;
  if (!labStops) {
    labStops = prepareOklabStops(stops);
    stops._oklabCache = labStops;
  }
  const tc = clamp(t, 0, 1);
  const last = labStops.length - 1;
  let L, a, b;
  if (tc <= labStops[0][0]) {
    L = labStops[0][1];
    a = labStops[0][2];
    b = labStops[0][3];
  } else if (tc >= labStops[last][0]) {
    L = labStops[last][1];
    a = labStops[last][2];
    b = labStops[last][3];
  } else {
    let i = 0;
    while (i < last - 1 && tc > labStops[i + 1][0]) i++;
    const s0 = labStops[i];
    const s1 = labStops[i + 1];
    const span = Math.max(s1[0] - s0[0], 1e-6);
    const u = (tc - s0[0]) / span;
    L = s0[1] + (s1[1] - s0[1]) * u;
    a = s0[2] + (s1[2] - s0[2]) * u;
    b = s0[3] + (s1[3] - s0[3]) * u;
  }
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  return [
    linearToSrgbByteFast(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    linearToSrgbByteFast(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    linearToSrgbByteFast(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
  ];
}

function sampleOklabRamp(t, labStops, outLab) {
  const tc = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const last = labStops.length - 1;
  if (tc <= labStops[0][0]) {
    outLab[0] = labStops[0][1];
    outLab[1] = labStops[0][2];
    outLab[2] = labStops[0][3];
    return;
  }
  if (tc >= labStops[last][0]) {
    outLab[0] = labStops[last][1];
    outLab[1] = labStops[last][2];
    outLab[2] = labStops[last][3];
    return;
  }
  let i = 0;
  while (i < last - 1 && tc > labStops[i + 1][0]) i++;
  const s0 = labStops[i];
  const s1 = labStops[i + 1];
  const u = (tc - s0[0]) / Math.max(s1[0] - s0[0], 1e-6);
  outLab[0] = s0[1] + (s1[1] - s0[1]) * u;
  outLab[1] = s0[2] + (s1[2] - s0[2]) * u;
  outLab[2] = s0[3] + (s1[3] - s0[3]) * u;
}

// ============================================================================
// 3. Tileable Float32Array Height-First Operator Library
// ============================================================================

function sampleBilinear(field, size, x, y) {
  let fx = x - Math.floor(x / size) * size;
  if (fx < 0 || fx >= size) fx = 0;
  let fy = y - Math.floor(y / size) * size;
  if (fy < 0 || fy >= size) fy = 0;
  const x0 = fx | 0;
  const y0 = fy | 0;
  const x1 = x0 + 1 < size ? x0 + 1 : 0;
  const y1 = y0 + 1 < size ? y0 + 1 : 0;
  const tx = fx - x0;
  const ty = fy - y0;
  const row0 = y0 * size;
  const row1 = y1 * size;
  const a = field[row0 + x0] + (field[row0 + x1] - field[row0 + x0]) * tx;
  const b = field[row1 + x0] + (field[row1 + x1] - field[row1 + x0]) * tx;
  return a + (b - a) * ty;
}

function sampleBilinearPow2(field, size, mask, x, y) {
  const x0f = Math.floor(x);
  const y0f = Math.floor(y);
  const tx = x - x0f;
  const ty = y - y0f;
  const x0 = x0f & mask;
  const y0 = y0f & mask;
  const x1 = (x0 + 1) & mask;
  const y1 = (y0 + 1) & mask;
  const row0 = y0 * size;
  const row1 = y1 * size;
  const a = field[row0 + x0] + (field[row0 + x1] - field[row0 + x0]) * tx;
  const b = field[row1 + x0] + (field[row1 + x1] - field[row1 + x0]) * tx;
  return a + (b - a) * ty;
}

/**
 * Seamless periodic value noise on a periodic integer grid (quintic C2 fade).
 */
function tileValueNoise(size, grid, rng) {
  const g = Math.max(2, Math.round(grid));
  const lattice = new Float32Array(g * g);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rng();

  const x0Arr = new Int32Array(size);
  const x1Arr = new Int32Array(size);
  const uxArr = new Float32Array(size);
  const invSize = g / size;
  for (let x = 0; x < size; x++) {
    const xf = x * invSize;
    const xi = xf | 0;
    const tx = xf - xi;
    x0Arr[x] = xi % g;
    x1Arr[x] = (xi + 1) % g;
    uxArr[x] = tx * tx * tx * (tx * (tx * 6 - 15) + 10);
  }

  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const yf = y * invSize;
    const yi = yf | 0;
    const ty = yf - yi;
    const uy = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
    const y0 = (yi % g) * g;
    const y1 = ((yi + 1) % g) * g;
    const rowOff = y * size;
    for (let x = 0; x < size; x++) {
      const ix0 = x0Arr[x];
      const ix1 = x1Arr[x];
      const ux = uxArr[x];
      const top = lattice[y0 + ix0] + (lattice[y0 + ix1] - lattice[y0 + ix0]) * ux;
      const bot = lattice[y1 + ix0] + (lattice[y1 + ix1] - lattice[y1 + ix0]) * ux;
      out[rowOff + x] = top + (bot - top) * uy;
    }
  }
  return out;
}

/**
 * Seamless multi-octave periodic fBM on a torus grid.
 */
function tileFbm(size, octaves, rng) {
  const n = size * size;
  const acc = new Float32Array(n);
  let totalW = 0;
  for (let o = 0; o < octaves.length; o++) {
    const [grid, weight] = octaves[o];
    const layer = tileValueNoise(size, Math.max(2, grid), rng);
    for (let i = 0; i < n; i++) acc[i] += layer[i] * weight;
    totalW += weight;
  }
  const inv = 1 / Math.max(totalW, 1e-6);
  for (let i = 0; i < n; i++) acc[i] *= inv;
  return acc;
}

/**
 * O(N) separable wrap-around box blur (2-3 passes cleanly approximates Gaussian).
 */
function boxBlurSep(src, size, radius, passes = 2) {
  const n = size * size;
  const maxR = Math.max(0, (size >> 1) - 1);
  const r = clamp(Math.round(radius), 0, maxR);
  if (r <= 0 || passes <= 0) {
    return new Float32Array(src);
  }

  let cur = new Float32Array(src);
  let tmp = new Float32Array(n);
  const invW = 1 / (2 * r + 1);

  for (let p = 0; p < passes; p++) {
    // Horizontal pass (sliding window with Float64 accumulator to avoid drift)
    for (let y = 0; y < size; y++) {
      const row = y * size;
      let sum = 0;
      for (let k = -r; k <= r; k++) {
        const sx = k < 0 ? k + size : k >= size ? k - size : k;
        sum += cur[row + sx];
      }
      for (let x = 0; x < size; x++) {
        tmp[row + x] = sum * invW;
        let addX = x + r + 1;
        if (addX >= size) addX -= size;
        let subX = x - r;
        if (subX < 0) subX += size;
        sum += cur[row + addX] - cur[row + subX];
      }
    }

    // Vertical pass
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) {
        const sy = k < 0 ? k + size : k >= size ? k - size : k;
        sum += tmp[sy * size + x];
      }
      for (let y = 0; y < size; y++) {
        cur[y * size + x] = sum * invW;
        let addY = y + r + 1;
        if (addY >= size) addY -= size;
        let subY = y - r;
        if (subY < 0) subY += size;
        sum += tmp[addY * size + x] - tmp[subY * size + x];
      }
    }
  }
  return cur;
}

/**
 * Substance Designer–style iterative Slope Blur along the gradient of `guide`:
 *   mode = 'min'  : erodes peaks down slopes (chipped rock/stone bevels, edge wear)
 *   mode = 'max'  : dilates upward along slopes (rounded mortar, shingle puff, impasto)
 *   mode = 'blur' : painterly directional softening along guide slopes
 * `intensity` is specified in 512px reference pixels and auto-scaled by `size / 512`.
 */
function slopeBlur(height, guide, size, samples, intensity, mode = 'min') {
  const n = size * size;
  const steps = Math.max(1, Math.round(samples));
  const scaledIntensity = intensity * (size / 512);
  if (scaledIntensity <= 1e-4) return new Float32Array(height);

  const gx = new Float32Array(n);
  const gy = new Float32Array(n);
  let sumSq = 0;

  for (let y = 0; y < size; y++) {
    const ym = (y === 0 ? size - 1 : y - 1) * size;
    const yc = y * size;
    const yp = (y === size - 1 ? 0 : y + 1) * size;
    for (let x = 0; x < size; x++) {
      const xm = x === 0 ? size - 1 : x - 1;
      const xp = x === size - 1 ? 0 : x + 1;
      const dx = (guide[yc + xp] - guide[yc + xm]) * 0.5;
      const dy = (guide[yp + x] - guide[ym + x]) * 0.5;
      const i = yc + x;
      gx[i] = dx;
      gy[i] = dy;
      sumSq += dx * dx + dy * dy;
    }
  }

  const rms = Math.sqrt(sumSq / Math.max(n, 1)) + 1e-6;
  const invNorm = 1 / (rms * 1.35);
  for (let i = 0; i < n; i++) {
    let vx = gx[i] * invNorm;
    let vy = gy[i] * invNorm;
    const mag = Math.hypot(vx, vy);
    if (mag > 2.2) {
      const s = 2.2 / mag;
      vx *= s;
      vy *= s;
    }
    gx[i] = vx;
    gy[i] = vy;
  }

  const out = new Float32Array(n);
  const stepDist = scaledIntensity / steps;
  const isMin = mode === 'min';
  const isMax = mode === 'max';
  const isPow2 = (size & (size - 1)) === 0;
  const mask = size - 1;

  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const idx = row + x;
      let cx = x;
      let cy = y;
      let acc = height[idx];
      if (isPow2) {
        for (let s = 0; s < steps; s++) {
          const ix = ((cx + 0.5) | 0) & mask;
          const iy = ((cy + 0.5) | 0) & mask;
          const gIdx = iy * size + ix;
          cx += gx[gIdx] * stepDist;
          cy += gy[gIdx] * stepDist;
          const hv = sampleBilinearPow2(height, size, mask, cx, cy);
          if (isMin) {
            if (hv < acc) acc = hv;
          } else if (isMax) {
            if (hv > acc) acc = hv;
          } else {
            acc += hv;
          }
        }
      } else {
        for (let s = 0; s < steps; s++) {
          const ix = mod(Math.round(cx), size);
          const iy = mod(Math.round(cy), size);
          const gIdx = iy * size + ix;
          cx += gx[gIdx] * stepDist;
          cy += gy[gIdx] * stepDist;
          const hv = sampleBilinear(height, size, cx, cy);
          if (isMin) {
            if (hv < acc) acc = hv;
          } else if (isMax) {
            if (hv > acc) acc = hv;
          } else {
            acc += hv;
          }
        }
      }
      out[idx] = isMin || isMax ? acc : acc / (steps + 1);
    }
  }
  return out;
}

/**
 * Seamless Directional Warp: displaces `src` along `angleField` (radians) by `amount` pixels.
 */
function directionalWarp(src, angleField, size, amount) {
  const n = size * size;
  if (Math.abs(amount) <= 1e-5) return new Float32Array(src);
  const out = new Float32Array(n);
  const isPow2 = (size & (size - 1)) === 0;
  const mask = size - 1;
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const idx = row + x;
      const ang = angleField[idx];
      const sx = x + Math.cos(ang) * amount;
      const sy = y + Math.sin(ang) * amount;
      out[idx] = isPow2 ? sampleBilinearPow2(src, size, mask, sx, sy) : sampleBilinear(src, size, sx, sy);
    }
  }
  return out;
}

/**
 * Seamless Torus Flood Fill to Gradient:
 * Assigns each cell (`cellIds[i] >= 0`) a coherent 3D tilted plane + subtle height offset
 * using circular torus centroids so tiles straddling edges have zero seam discontinuity.
 */
function floodFillGradient(cellIds, cellCount, size, rng, tiltStrength) {
  const n = size * size;
  const out = new Float32Array(n);
  if (cellCount <= 0) return out;

  const cosT = new Float64Array(size);
  const sinT = new Float64Array(size);
  const twoPiOverS = (Math.PI * 2) / size;
  for (let i = 0; i < size; i++) {
    cosT[i] = Math.cos(i * twoPiOverS);
    sinT[i] = Math.sin(i * twoPiOverS);
  }

  const sumCosX = new Float64Array(cellCount);
  const sumSinX = new Float64Array(cellCount);
  const sumCosY = new Float64Array(cellCount);
  const sumSinY = new Float64Array(cellCount);
  const counts = new Int32Array(cellCount);

  for (let y = 0; y < size; y++) {
    const cyv = cosT[y];
    const syv = sinT[y];
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const c = cellIds[row + x];
      if (c >= 0 && c < cellCount) {
        sumCosX[c] += cosT[x];
        sumSinX[c] += sinT[x];
        sumCosY[c] += cyv;
        sumSinY[c] += syv;
        counts[c]++;
      }
    }
  }

  const cx = new Float32Array(cellCount);
  const cy = new Float32Array(cellCount);
  const wrapsX = new Uint8Array(cellCount);
  const wrapsY = new Uint8Array(cellCount);
  const invTwoPi = size / (Math.PI * 2);
  for (let c = 0; c < cellCount; c++) {
    if (counts[c] > 0) {
      const invCnt = 1 / counts[c];
      const rx = Math.hypot(sumCosX[c], sumSinX[c]) * invCnt;
      const ry = Math.hypot(sumCosY[c], sumSinY[c]) * invCnt;
      // Full-spanning strips (like vertical/horizontal planks) wrap continuously along that axis:
      // suppress linear tilt along the wrapping axis to eliminate torus wrap-seam steps!
      wrapsX[c] = rx < 0.12 ? 1 : 0;
      wrapsY[c] = ry < 0.12 ? 1 : 0;
      let ax = Math.atan2(sumSinX[c], sumCosX[c]);
      if (ax < 0) ax += Math.PI * 2;
      let ay = Math.atan2(sumSinY[c], sumCosY[c]);
      if (ay < 0) ay += Math.PI * 2;
      cx[c] = ax * invTwoPi;
      cy[c] = ay * invTwoPi;
    }
  }

  const half = size * 0.5;
  const maxR = new Float32Array(cellCount);
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const c = cellIds[row + x];
      if (c >= 0 && c < cellCount) {
        let dx = wrapsX[c] ? 0 : x - cx[c];
        if (dx > half) dx -= size;
        else if (dx < -half) dx += size;
        let dy = wrapsY[c] ? 0 : y - cy[c];
        if (dy > half) dy -= size;
        else if (dy < -half) dy += size;
        const r = Math.hypot(dx, dy);
        if (r > maxR[c]) maxR[c] = r;
      }
    }
  }

  const tx = new Float32Array(cellCount);
  const ty = new Float32Array(cellCount);
  const hOff = new Float32Array(cellCount);
  for (let c = 0; c < cellCount; c++) {
    const ang = rng() * Math.PI * 2;
    const slope = (0.45 + 0.55 * rng()) * tiltStrength;
    const invR = 1 / Math.max(maxR[c], 1.0);
    if (wrapsX[c] && !wrapsY[c]) {
      tx[c] = 0;
      ty[c] = (rng() < 0.5 ? -1 : 1) * slope * invR;
    } else if (wrapsY[c] && !wrapsX[c]) {
      tx[c] = (rng() < 0.5 ? -1 : 1) * slope * invR;
      ty[c] = 0;
    } else if (wrapsX[c] && wrapsY[c]) {
      tx[c] = 0;
      ty[c] = 0;
    } else {
      tx[c] = Math.cos(ang) * slope * invR;
      ty[c] = Math.sin(ang) * slope * invR;
    }
    hOff[c] = (rng() - 0.5) * tiltStrength * 0.72;
  }

  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const idx = row + x;
      const c = cellIds[idx];
      if (c >= 0 && c < cellCount) {
        let dx = wrapsX[c] ? 0 : x - cx[c];
        if (dx > half) dx -= size;
        else if (dx < -half) dx += size;
        let dy = wrapsY[c] ? 0 : y - cy[c];
        if (dy > half) dy -= size;
        else if (dy < -half) dy += size;
        out[idx] = hOff[c] + dx * tx[c] + dy * ty[c];
      }
    }
  }
  return out;
}

/**
 * Tangent-space OpenGL +Y Normal map from sculpted Float32 height field via 3x3 Sobel.
 * Neutral flat normal = RGB (128, 128, 255).
 * Resolution-invariant slope scaling via (size / 512).
 */
function heightToNormalSobel(height, size, strength = 2.6) {
  const n = size * size;
  const rgb = Buffer.allocUnsafe(n * 3);
  const k = (strength * 14.0 / 8.0) * (size / 512);

  for (let y = 0; y < size; y++) {
    const ym = (y === 0 ? size - 1 : y - 1) * size;
    const yc = y * size;
    const yp = (y === size - 1 ? 0 : y + 1) * size;
    for (let x = 0; x < size; x++) {
      const xm = x === 0 ? size - 1 : x - 1;
      const xp = x === size - 1 ? 0 : x + 1;

      const tl = height[ym + xm];
      const tm = height[ym + x];
      const tr = height[ym + xp];
      const ml = height[yc + xm];
      const mr = height[yc + xp];
      const bl = height[yp + xm];
      const bm = height[yp + x];
      const br = height[yp + xp];

      const gx = ((tr + 2 * mr + br) - (tl + 2 * ml + bl)) * k;
      const gy = ((bl + 2 * bm + br) - (tl + 2 * tm + tr)) * k;

      const p = (yc + x) * 3;
      if (Math.abs(gx) < 1e-7 && Math.abs(gy) < 1e-7) {
        rgb[p] = 128;
        rgb[p + 1] = 128;
        rgb[p + 2] = 255;
      } else {
        // OpenGL +Y tangent space: +U = right, +V = up (opposite image +y downward)
        // Top of a convex bump has dH/dy_image > 0 -> ny > 0 (bright green > 128).
        const invLen = 1 / Math.sqrt(gx * gx + gy * gy + 1.0);
        const nx = -gx * invLen;
        const ny = gy * invLen;
        const nz = invLen < 0.05 ? 0.05 : invLen;
        rgb[p] = clampByte(nx * 127.5 + 127.5);
        rgb[p + 1] = clampByte(ny * 127.5 + 127.5);
        rgb[p + 2] = clampByte(nz * 127.5 + 127.5);
      }
    }
  }
  return rgb;
}

/**
 * Multi-Scale Curvature Smooth via 4-scale Difference-of-Gaussians
 * (r = 1, 3, 7, 15 at 512px, scaled proportionally for smaller sizes like 64px).
 *   > 0.5 : convex bevel edge highlights & ridges
 *   = 0.5 : calm flat planes
 *   < 0.5 : recessed mortar, seams & cavities
 */
function curvatureSmoothMultiScale(height, size) {
  const n = size * size;
  const sc = size / 512;
  const maxR = Math.max(1, (size >> 1) - 1);
  const r0 = clamp(Math.max(1, Math.round(1 * sc)), 1, maxR);
  const r1 = clamp(Math.max(r0 + 1, Math.round(3 * sc)), 1, maxR);
  const r2 = clamp(Math.max(r1 + 1, Math.round(7 * sc)), 1, maxR);
  const r3 = clamp(Math.max(r2 + 1, Math.round(15 * sc)), 1, maxR);

  // Cascaded Gaussian-like B-spline pyramid (5 passes total instead of 8 -> faster & smoother!)
  const b0 = boxBlurSep(height, size, r0, 2);
  const b1 = boxBlurSep(b0, size, r1, 1);
  const b2 = boxBlurSep(b1, size, r2, 1);
  const b3 = boxBlurSep(b2, size, r3, 1);

  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const h = height[i];
    const raw =
      (h - b0[i]) * 0.34 +
      (b0[i] - b1[i]) * 0.32 +
      (b1[i] - b2[i]) * 0.22 +
      (b2[i] - b3[i]) * 0.12;
    out[i] = clamp(0.5 + Math.tanh(raw * 8.5) * 0.5, 0, 1);
  }
  return out;
}

/**
 * 2D Wrap-Around Horizon-Based Ambient Occlusion (HBAO):
 * 8 directions x 6 logarithmic steps -> [0..1] occlusion map.
 */
function heightToHBAO(height, size, strength = 1.15, heightScale = 0.068) {
  const n = size * size;
  const out = new Float32Array(n);
  const sc = size / 512;
  const baseRadii = [1.8, 3.6, 6.8, 11.5, 18.0, 27.0];

  // Precompute 8 dirs x 6 steps integer wrap offsets + resolution-independent slope weights
  const stepOffX = new Int32Array(48);
  const stepOffY = new Int32Array(48);
  const stepWeight = new Float32Array(48);

  for (let d = 0; d < 8; d++) {
    const ang = d * (Math.PI * 0.25);
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    let prevDist = 0;
    for (let s = 0; s < 6; s++) {
      let r = Math.max(prevDist + 1, Math.round(baseRadii[s] * sc));
      if (r >= size) r = size - 1;
      prevDist = r;
      let ox = Math.round(dx * r);
      let oy = Math.round(dy * r);
      if (ox === 0 && oy === 0) ox = dx >= 0 ? 1 : -1;
      const distUv = Math.hypot(ox, oy) / size;
      const falloff = 1.0 - (s / 6) * 0.42;
      const k = d * 6 + s;
      stepOffX[k] = ox;
      stepOffY[k] = oy;
      stepWeight[k] = (heightScale / Math.max(distUv, 1e-5)) * falloff;
    }
  }

  const isPow2 = (size & (size - 1)) === 0;
  const mask = size - 1;

  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const idx = row + x;
      const h0 = height[idx];
      let occSum = 0;

      for (let d = 0; d < 8; d++) {
        const base = d * 6;
        let maxSlope = 0;
        for (let s = 0; s < 6; s++) {
          const k = base + s;
          let sx = x + stepOffX[k];
          let sy = y + stepOffY[k];
          if (isPow2) {
            sx &= mask;
            sy &= mask;
          } else {
            sx = mod(sx, size);
            sy = mod(sy, size);
          }
          const dh = height[sy * size + sx] - h0;
          if (dh > 0) {
            const sl = dh * stepWeight[k];
            if (sl > maxSlope) maxSlope = sl;
          }
        }
        if (maxSlope > 0) {
          occSum += maxSlope / Math.sqrt(maxSlope * maxSlope + 1.0);
        }
      }
      out[idx] = clamp(1.0 - occSum * 0.125 * strength, 0.08, 1.0);
    }
  }
  return out;
}

/**
 * Derive physically coherent stylized Roughness from sculpted Height, HBAO, and Curvature:
 *   - Worn convex edges slightly smoother (-0.12)
 *   - Deep mortar/cavities dry & matte (+0.15)
 *   - Subtle macro variation across tiles/stones (`range`)
 */
function deriveRoughness(height, ao, curv, baseRough, range, macroVar = null) {
  const n = height.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const edgeWear = clamp((curv[i] - 0.52) * 2.4, 0, 1);
    const cavityMatte = clamp((1.0 - ao[i]) * 1.12 + Math.max(0, 0.46 - curv[i]) * 0.9, 0, 1);
    const macro = macroVar ? (macroVar[i] - 0.5) * range : (height[i] - 0.5) * range * 0.55;
    out[i] = clamp(baseRough - 0.12 * edgeWear + 0.15 * cavityMatte + macro, 0.08, 0.98);
  }
  return out;
}

function packOrmBuffer(ao, roughness, height, size) {
  const n = size * size;
  const buf = Buffer.allocUnsafe(n * 3);
  for (let i = 0; i < n; i++) {
    const p = i * 3;
    buf[p] = clampByte(ao[i] * 255);
    buf[p + 1] = clampByte(roughness[i] * 255);
    buf[p + 2] = clampByte(height[i] * 255);
  }
  return buf;
}

function normalizeHeight(height, minH = 0.04, maxH = 0.96) {
  const n = height.length;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = height[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = hi - lo;
  if (span < 1e-5) {
    height.fill(0.5);
    return height;
  }
  const scale = (maxH - minH) / span;
  for (let i = 0; i < n; i++) {
    height[i] = clamp(minH + (height[i] - lo) * scale, 0, 1);
  }
  return height;
}

// ============================================================================
// 4. Shared Painterly Albedo Synthesizer & Structural Helpers
// ============================================================================

/**
 * Generates coherent per-cell OKLab shifts (lightness, warm/cool, macro roughness)
 * so every stone/brick/shingle/plank has subtle hand-painted personality while
 * staying calm inside its face (70/20/10 rule).
 */
function buildCellVariationFields(cellIds, cellCount, size, rng, opts = {}) {
  const { lAmp = 0.045, warmAmp = 0.018, aAmp = 0.008 } = opts;
  const n = size * size;
  const dL = new Float32Array(n);
  const dA = new Float32Array(n);
  const dB = new Float32Array(n);
  const macro = new Float32Array(n);
  macro.fill(0.5);

  if (cellCount <= 0) return { dL, dA, dB, macro };
  const cL = new Float32Array(cellCount);
  const cA = new Float32Array(cellCount);
  const cB = new Float32Array(cellCount);
  const cM = new Float32Array(cellCount);
  for (let c = 0; c < cellCount; c++) {
    cL[c] = (rng() - 0.5) * 2 * lAmp;
    const w = (rng() - 0.48) * 2;
    cB[c] = w * warmAmp;
    cA[c] = w * aAmp + (rng() - 0.5) * aAmp;
    cM[c] = rng();
  }
  for (let i = 0; i < n; i++) {
    const c = cellIds[i];
    if (c >= 0 && c < cellCount) {
      dL[i] = cL[c];
      dA[i] = cA[c];
      dB[i] = cB[c];
      macro[i] = cM[c];
    }
  }
  return { dL, dA, dB, macro };
}

/**
 * Synchronously derives Normal, Curvature Smooth, 2D HBAO, Roughness, ORM, and
 * 5-stop OKLab Hand-Painted Albedo from a single sculpted Float32 height field.
 */
function synthesizePbrFromHeight(height, size, rng, opts) {
  const {
    stops,
    normalStrength = 2.8,
    aoStrength = 1.15,
    aoHeightScale = 0.068,
    baseRough = 0.82,
    roughRange = 0.12,
    cellVar = null,
    brushAngle = 0.25,
    brushStrength = 0.016,
    macroWashAmp = 0.024,
    edgeCatchBoost = 0.34,
    aoWeight = 0.40,
    curvWeight = 0.32,
    heightWeight = 0.16,
    topLightWeight = 0.12,
    customRoughness = null,
    postAlbedo = null,
  } = opts;

  const n = size * size;
  const normal = heightToNormalSobel(height, size, normalStrength);
  const curv = curvatureSmoothMultiScale(height, size);
  const ao = heightToHBAO(height, size, aoStrength, aoHeightScale);

  const macroWash = tileFbm(size, [[3, 0.65], [7, 0.35]], rng);
  const brushNoise = tileValueNoise(size, 10, rng);
  const brushAngles = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    brushAngles[i] = brushAngle + (brushNoise[i] - 0.5) * 0.75;
  }
  // Subtle directional painterly brushstroke cohesion (zero noisy speckles!)
  const brushFlow = directionalWarp(brushNoise, brushAngles, size, 10 * (size / 512));

  const roughMacro = cellVar ? cellVar.macro : macroWash;
  const roughness = customRoughness
    ? customRoughness(height, ao, curv, roughMacro)
    : deriveRoughness(height, ao, curv, baseRough, roughRange, roughMacro);

  const orm = packOrmBuffer(ao, roughness, height, size);

  const effectiveStops = activePaletteRgb ? rekeyStopsToTarget(stops, activePaletteRgb) : stops;
  const labStops = prepareOklabStops(effectiveStops);
  const albedo = Buffer.allocUnsafe(n * 3);
  const tmpLab = [0, 0, 0];

  for (let i = 0; i < n; i++) {
    const np = i * 3;
    // Reconstruct tangent normal to derive true 3D top-left sunlit catch-light
    const nx = normal[np] * (2 / 255) - 1;
    const ny = normal[np + 1] * (2 / 255) - 1;
    const topLight = clamp(0.5 + 0.5 * (-nx * 0.42 + ny * 0.88), 0, 1);

    const cVal = curv[i];
    const edgeHi = clamp((cVal - 0.55) * 2.2, 0, 1);
    const driver = clamp(
      ao[i] * aoWeight +
        cVal * curvWeight +
        height[i] * heightWeight +
        topLight * topLightWeight +
        edgeHi * edgeCatchBoost * 0.28,
      0,
      1,
    );

    sampleOklabRamp(driver, labStops, tmpLab);
    let L = tmpLab[0];
    let a = tmpLab[1];
    let b = tmpLab[2];

    if (cellVar) {
      // Fade cell tint subtly inside deep dark mortar crevices
      const faceMask = smoothstep(0.18, 0.48, ao[i]);
      L += cellVar.dL[i] * faceMask;
      a += cellVar.dA[i] * faceMask;
      b += cellVar.dB[i] * faceMask;
    }

    // 70/20/10 calm macro painterly wash + subtle tangent brushstroke modulation
    const mw = macroWash[i] - 0.5;
    const bf = brushFlow[i] - 0.5;
    L += mw * macroWashAmp + bf * brushStrength;
    b += mw * (macroWashAmp * 0.52);

    if (postAlbedo) {
      postAlbedo(i, tmpLab, L, a, b, height[i], ao[i], cVal, topLight);
      L = tmpLab[0];
      a = tmpLab[1];
      b = tmpLab[2];
    }

    writeOklabPixel(albedo, np, clamp(L, 0.04, 0.99), clamp(a, -0.35, 0.35), clamp(b, -0.35, 0.35));
  }

  return { albedo, normal, orm };
}

function partitionRow(size, cols, rng, jitter = 0.26) {
  const weights = [];
  let sum = 0;
  for (let c = 0; c < cols; c++) {
    const w = Math.max(0.58, 1.0 + (rng() - 0.5) * 2 * jitter);
    weights.push(w);
    sum += w;
  }
  const widths = [];
  let acc = 0;
  for (let c = 0; c < cols; c++) {
    const w = c === cols - 1 ? size - acc : (weights[c] / sum) * size;
    widths.push(w);
    acc += w;
  }
  return widths;
}

/**
 * Carves a clean angular crack directly into a Float32 height field so cracks appear
 * synchronously in Normal, Curvature, HBAO, Roughness, and OKLab Albedo.
 */
function carveHeightCrack(height, size, x0, y0, length, angle, width, depth, rng, bend = 0.28) {
  const steps = Math.max(8, Math.ceil(length * 1.15));
  let x = x0;
  let y = y0;
  let curAng = angle;
  const stepLen = length / steps;

  for (let s = 0; s < steps; s++) {
    const t = s / steps;
    const taper = Math.sin(t * Math.PI);
    const rad = Math.max(0.6, width * (0.25 + 0.75 * taper));
    curAng += (angle - curAng) * 0.30 + (rng() - 0.5) * bend;
    const ri = Math.ceil(rad + 1);
    const cx = Math.round(x);
    const cy = Math.round(y);
    for (let oy = -ri; oy <= ri; oy++) {
      const py = mod(cy + oy, size);
      const row = py * size;
      for (let ox = -ri; ox <= ri; ox++) {
        const px = mod(cx + ox, size);
        const d = Math.hypot(cx + ox - x, cy + oy - y);
        if (d <= rad + 0.5) {
          const w = clamp(1 - d / (rad + 0.5), 0, 1);
          const cut = depth * taper * w * w;
          const idx = row + px;
          height[idx] = Math.max(0.04, height[idx] - cut);
        }
      }
    }
    x += Math.cos(curAng) * stepLen;
    y += Math.sin(curAng) * stepLen;
  }
}

// ============================================================================
// 5. Height-First Stylized Material Graphs
// ============================================================================

/**
 * Sculpted Stone Masonry / Ashlar / Cobble / Chimney Brick:
 *   Rounded SDF blocks -> Torus Flood Fill 3D tilt -> Slope Blur 'min' edge chips
 *   -> Carved fissures -> Synchronous Normal + Curvature + HBAO + Roughness + OKLab Albedo
 */
function makeAshlar(size, seed, opts = {}) {
  const {
    rows = 10,
    cols = 5,
    gap = 3.0,
    bevel = 5.2,
    roundness = 0.22,
    tiltStrength = 0.14,
    chipIntensity = 4.6,
    crackChance = 0.35,
    normalStrength = 3.0,
    baseRough = 0.84,
    cellLAmp = 0.042,
    cellWarmAmp = 0.016,
    stops = [
      [0.00, [52, 50, 70]],
      [0.26, [118, 114, 134]],
      [0.54, [202, 196, 184]],
      [0.80, [232, 224, 206]],
      [1.00, [252, 244, 226]],
    ],
  } = opts;

  const rng = mulberry32(seed);
  const scale = size / 512;
  const n = size * size;
  const height = new Float32Array(n).fill(0.11);
  const cellIds = new Int32Array(n).fill(-1);
  const bevelMask = new Float32Array(n);

  const rowH = size / rows;
  const gapPx = Math.max(1.1, gap * scale);
  const bevelPx = Math.max(1.5, bevel * scale);
  let cellId = 0;

  for (let r = 0; r < rows; r++) {
    const y0 = r * rowH;
    const widths = partitionRow(size, cols, rng, 0.26);
    let xCur = (r % 2) * (size / cols) * 0.48 + (rng() - 0.5) * 10 * scale;

    for (let c = 0; c < cols; c++) {
      const bw = widths[c];
      const cx = xCur + bw * 0.5;
      const cy = y0 + rowH * 0.5;
      const halfW = Math.max(1.8, bw * 0.5 - gapPx * 0.5);
      const halfH = Math.max(1.8, rowH * 0.5 - gapPx * 0.5);
      const cornerR = Math.min(halfW, halfH) * roundness;

      const phT = rng() * 6.28;
      const phB = rng() * 6.28;
      const phL = rng() * 6.28;
      const phR = rng() * 6.28;
      const wobbleAmp = Math.max(0.4, Math.min(halfW, halfH) * 0.052);

      // Subtle 2-plane carved chisel break on stone face
      const fAng = (rng() - 0.5) * 1.2;
      const fCos = Math.cos(fAng);
      const fSin = Math.sin(fAng);
      const fShift = (rng() - 0.5) * 0.4;
      const fAmp = 0.028 + rng() * 0.025;

      const pad = Math.ceil(wobbleAmp + 2);
      const ix0 = Math.floor(xCur - pad);
      const ix1 = Math.ceil(xCur + bw + pad);
      const iy0 = Math.floor(y0 - pad);
      const iy1 = Math.ceil(y0 + rowH + pad);

      for (let y = iy0; y <= iy1; y++) {
        const dy = y - cy;
        const v = dy / Math.max(halfH, 1);
        const wy = mod(y, size);
        const row = wy * size;
        for (let x = ix0; x <= ix1; x++) {
          const dx = x - cx;
          const u = dx / Math.max(halfW, 1);

          const wTop = Math.sin(u * 4.0 + phT) * wobbleAmp;
          const wBot = Math.sin(u * 3.7 + phB) * wobbleAmp;
          const wLeft = Math.sin(v * 3.8 + phL) * wobbleAmp;
          const wRight = Math.sin(v * 4.2 + phR) * wobbleAmp;

          const ex = Math.abs(dx) - (halfW - cornerR) + (dx < 0 ? wLeft : wRight);
          const ey = Math.abs(dy) - (halfH - cornerR) + (dy < 0 ? wTop : wBot);
          const sdf = Math.hypot(Math.max(ex, 0), Math.max(ey, 0)) + Math.min(Math.max(ex, ey), 0) - cornerR;
          if (sdf > 1.2) continue;

          const edgeDist = Math.max(0, -sdf);
          const bevelProfile = smoothstep(-0.8, bevelPx, -sdf);
          const facetBreak = (smoothstep(-0.24, 0.24, u * fCos + v * fSin - fShift) - 0.5) * fAmp;
          const hVal = 0.11 + bevelProfile * (0.64 + facetBreak);

          const wx = mod(x, size);
          const idx = row + wx;
          if (hVal > height[idx]) {
            height[idx] = hVal;
            if (sdf <= 0.4) cellIds[idx] = cellId;
            bevelMask[idx] = 1.0 - smoothstep(0, bevelPx * 1.45, edgeDist);
          }
        }
      }

      if (rng() < crackChance && halfW > 4 && halfH > 3) {
        const crAng = rng() < 0.5 ? (rng() - 0.5) * 0.55 : Math.PI * 0.5 + (rng() - 0.5) * 0.55;
        carveHeightCrack(
          height,
          size,
          cx + (rng() - 0.5) * halfW * 0.7,
          cy + (rng() - 0.5) * halfH * 0.55,
          Math.min(halfW, halfH) * (0.65 + rng() * 0.55),
          crAng,
          Math.max(0.75, 1.25 * scale),
          0.16,
          rng,
          0.32,
        );
      }

      cellId++;
      xCur += bw;
    }
  }

  // Coherent 3D tilt + proudness per stone block
  const tilt = floodFillGradient(cellIds, cellId, size, rng, tiltStrength);
  const stoneSurface = tileFbm(size, [[6, 0.62], [16, 0.38]], rng);
  const mortarNoise = tileFbm(size, [[10, 0.6], [24, 0.4]], rng);

  for (let i = 0; i < n; i++) {
    if (cellIds[i] >= 0) {
      height[i] = clamp(height[i] + tilt[i] + (stoneSurface[i] - 0.5) * 0.036, 0.08, 0.96);
    } else {
      height[i] = clamp(height[i] + (mortarNoise[i] - 0.5) * 0.045, 0.04, 0.25);
    }
  }

  // Slope Blur 'min' chips/erodes stone corners organically while keeping 70% faces calm!
  const chipGuide = tileFbm(size, [[8, 0.55], [20, 0.45]], rng);
  const chipped = slopeBlur(height, chipGuide, size, 6, chipIntensity, 'min');
  for (let i = 0; i < n; i++) {
    const erodeWeight = 0.24 + 0.64 * bevelMask[i];
    height[i] = height[i] * (1 - erodeWeight) + chipped[i] * erodeWeight;
  }

  // Subtle rounding of mortar joints via Slope Blur 'max' in troughs only
  const mortarPuff = slopeBlur(height, mortarNoise, size, 3, 2.0, 'max');
  for (let i = 0; i < n; i++) {
    if (cellIds[i] < 0) {
      height[i] = height[i] * 0.65 + mortarPuff[i] * 0.35;
    }
  }

  normalizeHeight(height, 0.05, 0.95);
  const cellVar = buildCellVariationFields(cellIds, cellId, size, rng, {
    lAmp: cellLAmp,
    warmAmp: cellWarmAmp,
    aAmp: 0.007,
  });

  return synthesizePbrFromHeight(height, size, rng, {
    stops,
    normalStrength,
    aoStrength: 1.20,
    aoHeightScale: 0.072,
    baseRough,
    roughRange: 0.10,
    cellVar,
    brushAngle: 0.18,
    brushStrength: 0.014,
    macroWashAmp: 0.022,
  });
}

/**
 * Architectural Carved Trim Stone:
 * Dressed limestone courses + carved horizontal ogee cornice moldings + gentle chamfer wear.
 */
function makeTrimStone(size, seed, opts = {}) {
  const {
    stops = [
      [0.00, [74, 70, 92]],
      [0.25, [142, 138, 158]],
      [0.54, [216, 210, 198]],
      [0.80, [240, 234, 220]],
      [1.00, [254, 250, 238]],
    ],
  } = opts;
  const rng = mulberry32(seed);
  const scale = size / 512;
  const n = size * size;
  const height = new Float32Array(n).fill(0.14);
  const cellIds = new Int32Array(n).fill(-1);

  const rows = 4;
  const rowH = size / rows;
  const gapPx = Math.max(1.2, 2.8 * scale);
  const bevelPx = Math.max(1.8, 5.4 * scale);
  let cellId = 0;

  for (let r = 0; r < rows; r++) {
    const y0 = r * rowH;
    const cols = r % 2 === 0 ? 4 : 3;
    const widths = partitionRow(size, cols, rng, 0.16);
    let xCur = (r % 2) * (size / 6);

    for (let c = 0; c < cols; c++) {
      const bw = widths[c];
      const cx = xCur + bw * 0.5;
      const cy = y0 + rowH * 0.5;
      const halfW = Math.max(2, bw * 0.5 - gapPx * 0.5);
      const halfH = Math.max(2, rowH * 0.5 - gapPx * 0.5);
      const cornerR = Math.min(halfW, halfH) * 0.12;

      for (let y = Math.floor(y0 - 2); y <= Math.ceil(y0 + rowH + 2); y++) {
        const dy = y - cy;
        const wy = mod(y, size);
        const row = wy * size;
        const vNorm = clamp((dy + halfH) / Math.max(halfH * 2, 1), 0, 1);
        // Sculpted architectural cornice rib + recessed flute groove along horizontal center
        const flute = -Math.exp(-Math.pow((vNorm - 0.52) / 0.085, 2)) * 0.18;
        const ribTop = Math.exp(-Math.pow((vNorm - 0.34) / 0.075, 2)) * 0.10;
        const ribBot = Math.exp(-Math.pow((vNorm - 0.70) / 0.075, 2)) * 0.09;

        for (let x = Math.floor(xCur - 2); x <= Math.ceil(xCur + bw + 2); x++) {
          const dx = x - cx;
          const ex = Math.abs(dx) - (halfW - cornerR);
          const ey = Math.abs(dy) - (halfH - cornerR);
          const sdf = Math.hypot(Math.max(ex, 0), Math.max(ey, 0)) + Math.min(Math.max(ex, ey), 0) - cornerR;
          if (sdf > 1.0) continue;

          const bev = smoothstep(-0.7, bevelPx, -sdf);
          const hVal = 0.14 + bev * (0.62 + flute + ribTop + ribBot);
          const idx = row + mod(x, size);
          if (hVal > height[idx]) {
            height[idx] = hVal;
            if (sdf <= 0.3) cellIds[idx] = cellId;
          }
        }
      }
      cellId++;
      xCur += bw;
    }
  }

  const tilt = floodFillGradient(cellIds, cellId, size, rng, 0.07);
  const fine = tileFbm(size, [[8, 0.6], [20, 0.4]], rng);
  for (let i = 0; i < n; i++) {
    height[i] = clamp(height[i] + tilt[i] + (fine[i] - 0.5) * 0.024, 0.05, 0.96);
  }
  const chipped = slopeBlur(height, fine, size, 5, 2.8, 'min');
  for (let i = 0; i < n; i++) height[i] = height[i] * 0.65 + chipped[i] * 0.35;

  normalizeHeight(height, 0.08, 0.95);
  const cellVar = buildCellVariationFields(cellIds, cellId, size, rng, { lAmp: 0.028, warmAmp: 0.011 });

  return synthesizePbrFromHeight(height, size, rng, {
    stops,
    normalStrength: 2.8,
    aoStrength: 1.08,
    aoHeightScale: 0.064,
    baseRough: 0.80,
    roughRange: 0.08,
    cellVar,
    brushAngle: 0.05,
    brushStrength: 0.012,
    macroWashAmp: 0.018,
  });
}

/**
 * Overlapping Hand-Painted Roof Shingles (Slate / Cobalt Blue / Terracotta / Violet):
 * True overlapping ramp heightfield (lower under overlap -> thick exposed bottom lip)
 * so HBAO casts real contact shadows under every shingle course & Normal tilts upward cleanly.
 */
function makeShingles(size, seed, opts = {}) {
  const {
    rows = 9,
    cols = 7,
    baseRough = 0.58,
    stops = [
      [0.00, [46, 52, 82]],
      [0.26, [98, 108, 144]],
      [0.54, [164, 176, 202]],
      [0.80, [208, 218, 234]],
      [1.00, [246, 240, 226]],
    ],
  } = opts;

  const rng = mulberry32(seed);
  const scale = size / 512;
  const n = size * size;
  const height = new Float32Array(n).fill(0.10);
  const cellIds = new Int32Array(n).fill(-1);

  const rowH = size / rows;
  const rowDefs = [];
  let cellCounter = 0;

  for (let r = 0; r < rows; r++) {
    const widths = partitionRow(size, cols, rng, 0.18);
    const rowShift = (r % 2) * (size / cols) * 0.5;
    const tiles = [];
    let xCur = rowShift;
    for (let c = 0; c < cols; c++) {
      const tw = widths[c];
      tiles.push({
        id: cellCounter++,
        x0: xCur,
        tw,
        tilt: (rng() - 0.5) * 0.052,
        tipDrop: (rng() - 0.5) * 4.2 * scale,
        hasNotch: rng() < 0.30,
        notchX: (rng() - 0.5) * tw * 0.52,
        notchW: (3.0 + rng() * 4.4) * scale,
        notchD: (2.4 + rng() * 4.0) * scale,
        seedOff: rng() * 100,
      });
      xCur += tw;
    }
    rowDefs.push({ r, y0: r * rowH, tiles });
  }

  // Render bottom-to-top + wrap pass for row N-1 overhanging top of row 0 -> 100% seamless overlaps!
  const renderOrder = [];
  for (let r = rows - 1; r >= 0; r--) renderOrder.push({ ...rowDefs[r], wrapTop: false });
  renderOrder.push({ ...rowDefs[rows - 1], y0: -rowH, wrapTop: true });

  const seamPx = Math.max(0.8, 1.3 * scale);
  const bevelPx = Math.max(1.5, 4.4 * scale);

  for (const row of renderOrder) {
    const y0 = row.y0;
    for (const tile of row.tiles) {
      const { id, x0, tw, tilt, tipDrop, hasNotch, notchX, notchW, notchD, seedOff } = tile;
      const cx = x0 + tw * 0.5;
      const topY = y0 - rowH * 0.22;
      const botY = y0 + rowH + tipDrop;
      const cy = (topY + botY) * 0.5;
      const halfW = Math.max(1.8, tw * 0.5 - seamPx);
      const halfH = (botY - topY) * 0.5;
      const tipRound = Math.min(halfW, halfH) * 0.28;
      const cosT = Math.cos(tilt);
      const sinT = Math.sin(tilt);

      const yStart = row.wrapTop ? 0 : row.r === 0 ? 0 : Math.floor(topY - 2);
      const yEnd = Math.ceil(botY + 3);

      for (let y = yStart; y <= yEnd; y++) {
        if (row.wrapTop && y >= size) break;
        const dy0 = y - cy;
        const wy = mod(y, size);
        const rowOff = wy * size;
        for (let x = Math.floor(x0 - 3); x <= Math.ceil(x0 + tw + 3); x++) {
          const dx0 = x - cx;
          const dx = dx0 * cosT + dy0 * sinT;
          const dy = -dx0 * sinT + dy0 * cosT;

          const ex = Math.abs(dx) - (halfW - (dy > 0 ? tipRound : 0));
          const ey = dy > 0 ? dy - (halfH - tipRound) : -dy - halfH;
          let sdf =
            Math.hypot(Math.max(ex, 0), Math.max(ey, 0)) +
            Math.min(Math.max(ex, ey), 0) -
            (dy > 0 ? tipRound : 0);

          sdf += Math.sin(dx * 0.14 + seedOff) * 0.75 * scale;
          if (hasNotch && dy > 0) {
            const dn = Math.abs(dx - notchX);
            if (dn < notchW) sdf += (1.0 - dn / notchW) * notchD;
          }
          if (sdf > 0.8) continue;

          const vNorm = clamp((dy + halfH) / Math.max(2 * halfH, 1), 0, 1);
          const uNorm = dx / Math.max(halfW, 1);
          const lipBevel = smoothstep(-0.6, bevelPx, -sdf);
          // True overlapping shingle wedge: rises smoothly from upper tuck (0.28) to thick lower lip (0.78)
          const wedge = 0.28 + 0.50 * Math.pow(vNorm, 0.85);
          const slateRib = Math.sin(uNorm * 8.0 + seedOff) * 0.014;
          const hVal = 0.12 + lipBevel * (wedge - 0.12 + slateRib);

          const idx = rowOff + mod(x, size);
          // Upper courses always overwrite lower courses cleanly
          if (sdf <= 0.4) {
            height[idx] = hVal;
            cellIds[idx] = id;
          } else if (hVal > height[idx]) {
            height[idx] = hVal;
          }
        }
      }
    }
  }

  // Per-shingle 3D tilt + slight vertical cleavage warp
  const tilt = floodFillGradient(cellIds, cellCounter, size, rng, 0.13);
  const grain = tileFbm(size, [[5, 0.55], [14, 0.45]], rng);
  const angles = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    height[i] = clamp(height[i] + tilt[i] + (grain[i] - 0.5) * 0.028, 0.06, 0.96);
    angles[i] = Math.PI * 0.5 + (grain[i] - 0.5) * 0.45;
  }

  const warped = directionalWarp(height, angles, size, 1.4 * scale);
  const eroded = slopeBlur(warped, grain, size, 5, 2.8, 'min');
  const puffed = slopeBlur(eroded, grain, size, 3, 1.6, 'max');
  for (let i = 0; i < n; i++) {
    height[i] = height[i] * 0.48 + eroded[i] * 0.34 + puffed[i] * 0.18;
  }

  normalizeHeight(height, 0.05, 0.96);
  const cellVar = buildCellVariationFields(cellIds, cellCounter, size, rng, {
    lAmp: 0.055,
    warmAmp: 0.018,
    aAmp: 0.008,
  });

  return synthesizePbrFromHeight(height, size, rng, {
    stops,
    normalStrength: 3.1,
    aoStrength: 1.24,
    aoHeightScale: 0.078,
    baseRough,
    roughRange: 0.12,
    cellVar,
    brushAngle: Math.PI * 0.5,
    brushStrength: 0.016,
    macroWashAmp: 0.024,
  });
}

/**
 * Hand-Troweled Stucco & Torn Peeled-Plaster Wall (70/20/10 visual calm):
 * Broad restful trowel planes + organic recessed peeled-plaster patches revealing
 * warm under-masonry + delicate tapered age cracks.
 */
function makePlaster(size, seed, opts = {}) {
  const {
    peelThreshold = 0.72,
    stops = [
      [0.00, [132, 122, 144]],
      [0.24, [186, 176, 184]],
      [0.54, [232, 224, 206]],
      [0.80, [245, 238, 220]],
      [1.00, [255, 250, 236]],
    ],
    underStops = [
      [0.00, [104, 86, 84]],
      [0.35, [156, 130, 112]],
      [0.70, [196, 170, 142]],
      [1.00, [224, 198, 168]],
    ],
  } = opts;

  const rng = mulberry32(seed);
  const scale = size / 512;
  const n = size * size;

  const trowelA = tileFbm(size, [[3, 0.58], [7, 0.28], [16, 0.14]], rng);
  const trowelB = tileFbm(size, [[5, 0.55], [12, 0.45]], rng);
  const peelField = tileFbm(size, [[4, 0.54], [10, 0.30], [22, 0.16]], rng);
  const underBrick = tileFbm(size, [[10, 0.52], [24, 0.48]], rng);

  // Subtle sweeping directional trowel flow
  const trowelAng = new Float32Array(n);
  for (let i = 0; i < n; i++) trowelAng[i] = 0.38 + (trowelB[i] - 0.5) * 1.3;
  const sweptTrowel = directionalWarp(trowelA, trowelAng, size, 12 * scale);

  // Erode peel mask boundaries organically via slopeBlur 'min' for authentic torn stucco edges
  const peelMaskRaw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    peelMaskRaw[i] = smoothstep(peelThreshold - 0.028, peelThreshold + 0.028, peelField[i]);
  }
  const peelMask = slopeBlur(peelMaskRaw, underBrick, size, 5, 4.2, 'min');

  const height = new Float32Array(n);
  const brickH = Math.max(4, size / 14);
  const brickW = Math.max(8, size / 7);
  for (let y = 0; y < size; y++) {
    const row = y * size;
    const bRow = Math.floor(y / brickH);
    const by = (y % brickH) / brickH;
    const mortarY = Math.min(by, 1 - by) < 0.14 ? 0 : 1;
    const shift = (bRow & 1) * brickW * 0.5;
    for (let x = 0; x < size; x++) {
      const i = row + x;
      const pm = peelMask[i];
      const bx = (((x + shift) % brickW) + brickW) % brickW / brickW;
      const mortarX = Math.min(bx, 1 - bx) < 0.08 ? 0 : 1;
      const masonryRelief = mortarX * mortarY * 0.10;
      // Calm stucco face around 0.66..0.84; recessed peeled underlayer reveals faint aged brickwork
      const stuccoH = 0.74 + (sweptTrowel[i] - 0.5) * 0.16;
      const underH = 0.24 + masonryRelief + (underBrick[i] - 0.5) * 0.12;
      height[i] = stuccoH * (1 - pm) + underH * pm;
    }
  }

  // Impasto trowel puff on upper plaster coat
  const puffed = slopeBlur(height, trowelB, size, 3, 2.2, 'max');
  for (let i = 0; i < n; i++) {
    height[i] = height[i] * 0.72 + puffed[i] * 0.28;
  }

  // Delicate age cracks carved directly into heightfield
  const crackCount = Math.max(3, Math.round(4 + 3 * scale));
  for (let k = 0; k < crackCount; k++) {
    carveHeightCrack(
      height,
      size,
      rng() * size,
      rng() * size,
      (34 + rng() * 58) * scale,
      rng() * Math.PI * 2,
      Math.max(0.7, 1.15 * scale),
      0.18,
      rng,
      0.34,
    );
  }

  normalizeHeight(height, 0.12, 0.94);
  const effectiveUnderStops = activeUnderPaletteRgb ? rekeyStopsToTarget(underStops, activeUnderPaletteRgb) : underStops;
  const underLabStops = prepareOklabStops(effectiveUnderStops);
  const uTmp = [0, 0, 0];

  return synthesizePbrFromHeight(height, size, rng, {
    stops,
    normalStrength: 2.0,
    aoStrength: 1.05,
    aoHeightScale: 0.058,
    baseRough: 0.87,
    roughRange: 0.08,
    brushAngle: 0.36,
    brushStrength: 0.012,
    macroWashAmp: 0.022,
    customRoughness: (h, ao, curv, macro) => {
      const base = deriveRoughness(h, ao, curv, 0.86, 0.08, macro);
      for (let i = 0; i < n; i++) {
        // Exposed rough mortar/stone underlayer is slightly more matte than troweled stucco
        base[i] = clamp(base[i] + peelMask[i] * 0.07, 0.12, 0.98);
      }
      return base;
    },
    postAlbedo: (i, outLab, L, a, b, hVal, aoVal, cVal) => {
      const pm = peelMask[i];
      if (pm > 0.01) {
        const ut = clamp(aoVal * 0.45 + cVal * 0.35 + underBrick[i] * 0.20, 0, 1);
        sampleOklabRamp(ut, underLabStops, uTmp);
        outLab[0] = L * (1 - pm) + uTmp[0] * pm;
        outLab[1] = a * (1 - pm) + uTmp[1] * pm;
        outLab[2] = b * (1 - pm) + uTmp[2] * pm;
      } else {
        outLab[0] = L;
        outLab[1] = a;
        outLab[2] = b;
      }
    },
  });
}

/**
 * Carved Stylized Timber Planks (Vertical or Horizontal Oak Beams):
 * Beveled planks + Flood Fill plank-to-plank height/tilt + Directional Warp grain & knots
 * + Carved grain grooves & adzed notches.
 */
function makeTimber(size, seed, opts = {}) {
  const {
    planks = 5,
    horizontal = false,
    stops = [
      [0.00, [46, 34, 48]],
      [0.24, [104, 76, 66]],
      [0.54, [174, 138, 102]],
      [0.80, [214, 182, 138]],
      [1.00, [248, 228, 186]],
    ],
  } = opts;

  const rng = mulberry32(seed);
  const scale = size / 512;
  const n = size * size;
  const height = new Float32Array(n).fill(0.08);
  const cellIds = new Int32Array(n).fill(-1);

  const widths = partitionRow(size, planks, rng, 0.22);
  const gn = tileFbm(size, [[3, 0.54], [9, 0.31], [22, 0.15]], rng);
  const gapPx = Math.max(1.1, 2.5 * scale);
  const bevelPx = Math.max(1.8, 6.2 * scale);

  let pos = 0;
  for (let p = 0; p < planks; p++) {
    const pw = widths[p];
    const knotAlong = rng() * size;
    const knotAcross = pos + pw * (0.28 + rng() * 0.44);
    const knotR = Math.min(pw * 0.38, 22 * scale);

    const notchCount = 2 + Math.floor(rng() * 2);
    const notches = [];
    for (let k = 0; k < notchCount; k++) {
      notches.push({
        side: rng() < 0.5 ? 0 : 1,
        along: rng() * size,
        span: (7 + rng() * 14) * scale,
        depth: (2.8 + rng() * 5.0) * scale,
      });
    }

    for (let along = 0; along < size; along++) {
      const waveA = Math.sin((along / size) * Math.PI * 4 + p * 1.7) * 1.3 * scale;
      const waveB = Math.sin((along / size) * Math.PI * 4 + p * 2.4) * 1.3 * scale;
      let leftEdge = gapPx + waveA;
      let rightEdge = pw - gapPx + waveB;

      for (let k = 0; k < notches.length; k++) {
        const nt = notches[k];
        let d = Math.abs(along - nt.along);
        if (d > size * 0.5) d = size - d;
        if (d < nt.span) {
          const cut = (1.0 - d / nt.span) * nt.depth;
          if (nt.side === 0) leftEdge += cut;
          else rightEdge -= cut;
        }
      }

      const aStart = Math.floor(pos - 2);
      const aEnd = Math.ceil(pos + pw + 2);
      for (let across = aStart; across <= aEnd; across++) {
        const localA = across - pos;
        const distL = localA - leftEdge;
        const distR = rightEdge - localA;
        const edgeDist = Math.min(distL, distR);
        if (edgeDist < -1.0) continue;

        const x = horizontal ? along : across;
        const y = horizontal ? across : along;
        const wx = mod(x, size);
        const wy = mod(y, size);
        const idx = wy * size + wx;

        // Swirl wood grain around organic knots
        let kdx = across - knotAcross;
        let kdy = along - knotAlong;
        if (kdy > size * 0.5) kdy -= size;
        else if (kdy < -size * 0.5) kdy += size;
        const kDist = Math.hypot(kdx * 1.35, kdy * 0.46);
        const knotWarp = Math.exp(-Math.pow(kDist / Math.max(knotR, 3.5), 2)) * 2.45;

        const nVal = gn[idx];
        const grainPhase = (localA / Math.max(pw, 6)) * Math.PI * 6.0 + nVal * 3.8 + knotWarp;
        const gWave = Math.sin(grainPhase);
        const groove = gWave < -0.58 ? -Math.pow((-gWave - 0.58) / 0.42, 1.25) * 0.14 : 0;
        const ridge = gWave > 0 ? Math.pow(gWave, 0.7) * 0.045 : -Math.pow(-gWave, 1.15) * 0.035;

        const bev = smoothstep(-0.7, bevelPx, edgeDist);
        const hVal = 0.08 + bev * (0.66 + ridge + groove);
        if (hVal > height[idx]) {
          height[idx] = hVal;
          if (edgeDist >= 0) cellIds[idx] = p;
        }
      }
    }

    // Carved grain splits running along the plank
    const baseAng = horizontal ? 0 : Math.PI * 0.5;
    for (let g = 0; g < 3; g++) {
      const aPos = rng() * size;
      const cPos = pos + pw * (0.20 + rng() * 0.60);
      carveHeightCrack(
        height,
        size,
        horizontal ? aPos : cPos,
        horizontal ? cPos : aPos,
        (46 + rng() * 82) * scale,
        baseAng + (rng() - 0.5) * 0.06,
        Math.max(0.75, 1.25 * scale),
        0.14,
        rng,
        0.08,
      );
    }

    pos += pw;
  }

  // Plank-to-plank 3D tilt & height step + directional grain flow warp
  const tilt = floodFillGradient(cellIds, planks, size, rng, 0.095);
  const grainAngles = new Float32Array(n);
  const flowBase = horizontal ? 0 : Math.PI * 0.5;
  for (let i = 0; i < n; i++) {
    height[i] = clamp(height[i] + tilt[i], 0.05, 0.96);
    grainAngles[i] = flowBase + (gn[i] - 0.5) * 0.55;
  }

  const warped = directionalWarp(height, grainAngles, size, 2.2 * scale);
  const adzed = slopeBlur(warped, gn, size, 4, 2.2, 'min');
  for (let i = 0; i < n; i++) height[i] = height[i] * 0.55 + warped[i] * 0.25 + adzed[i] * 0.20;

  normalizeHeight(height, 0.05, 0.95);
  const cellVar = buildCellVariationFields(cellIds, planks, size, rng, {
    lAmp: 0.048,
    warmAmp: 0.020,
    aAmp: 0.008,
  });

  return synthesizePbrFromHeight(height, size, rng, {
    stops,
    normalStrength: 2.8,
    aoStrength: 1.18,
    aoHeightScale: 0.070,
    baseRough: 0.62,
    roughRange: 0.12,
    cellVar,
    brushAngle: flowBase,
    brushStrength: 0.018,
    macroWashAmp: 0.022,
  });
}

/**
 * Chiseled Fractured Cliff Crag Rock:
 * Torus Voronoi anisotropic crags -> Strong Flood Fill 3D facet tilt ->
 * Stratified geological ledges -> Slope Blur 'min' rock chips -> Subtle shelf moss.
 */
function makeFracturedCliffRock(size, seed, opts = {}) {
  const {
    stops = [
      [0.00, [42, 46, 66]],
      [0.25, [94, 98, 118]],
      [0.54, [158, 156, 152]],
      [0.80, [202, 194, 176]],
      [1.00, [242, 232, 208]],
    ],
  } = opts;

  const rng = mulberry32(seed);
  const scale = size / 512;
  const n = size * size;
  // 4x4 periodic jittered Voronoi grid -> only 9 neighbor checks per pixel (2.5x faster & well-spaced crags!)
  const gN = 4;
  const nPts = gN * gN;
  const px = new Float32Array(nPts);
  const py = new Float32Array(nPts);
  const cellSpan = size / gN;
  for (let gy = 0; gy < gN; gy++) {
    for (let gx = 0; gx < gN; gx++) {
      const idx = gy * gN + gx;
      px[idx] = (gx + 0.14 + rng() * 0.72) * cellSpan;
      py[idx] = (gy + 0.14 + rng() * 0.72) * cellSpan;
    }
  }

  const warpAng = tileFbm(size, [[4, 0.58], [11, 0.42]], rng);
  const strataNoise = tileFbm(size, [[4, 0.55], [12, 0.30], [26, 0.15]], rng);
  const mossNoise = tileFbm(size, [[4, 0.62], [10, 0.38]], rng);

  const rawHeight = new Float32Array(n);
  const cellIds = new Int32Array(n);
  const half = size * 0.5;
  const borderScale = 1.0 / Math.max(1, 9.0 * scale);
  const invCellSpan = gN / size;

  for (let y = 0; y < size; y++) {
    const row = y * size;
    const cyCell = (y * invCellSpan) | 0;
    for (let x = 0; x < size; x++) {
      const idx = row + x;
      const cxCell = (x * invCellSpan) | 0;
      let d1 = 1e9;
      let d2 = 1e9;
      let cid = 0;

      for (let oy = -1; oy <= 1; oy++) {
        const ny = (cyCell + oy + gN) % gN;
        const nRow = ny * gN;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = (cxCell + ox + gN) % gN;
          const i = nRow + nx;
          let dx = x - px[i];
          if (dx > half) dx -= size;
          else if (dx < -half) dx += size;
          let dy = y - py[i];
          if (dy > half) dy -= size;
          else if (dy < -half) dy += size;
          const sx = dx * 1.42 + dy * 0.24;
          const sy = dy * 0.68 - dx * 0.16;
          const dist = sx * sx + sy * sy;
          if (dist < d1) {
            d2 = d1;
            d1 = dist;
            cid = i;
          } else if (dist < d2) {
            d2 = dist;
          }
        }
      }

      const border = (Math.sqrt(d2) - Math.sqrt(d1)) * borderScale;
      const plateau = smoothstep(0.0, 0.72, border);
      const sp = (y / size) * Math.PI * 10 + (x / size) * Math.PI * 2 + (strataNoise[idx] - 0.5) * 2.0;
      const strataLedge = Math.sin(sp) * 0.105 + Math.cos(sp * 2.0) * 0.032;

      rawHeight[idx] = 0.20 + plateau * 0.58 + strataLedge;
      cellIds[idx] = border > 0.06 ? cid : -1;
    }
  }

  // Dramatic 3D chiseled plane tilt per rock crag cell
  const tilt = floodFillGradient(cellIds, nPts, size, rng, 0.24);
  const angles = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    rawHeight[i] = clamp(rawHeight[i] + tilt[i], 0.04, 0.96);
    angles[i] = warpAng[i] * Math.PI * 2;
  }

  const warped = directionalWarp(rawHeight, angles, size, 10 * scale);
  // Substance-style Slope Blur 'min' carves crisp angular crag chips & fractured ledges
  const chipped = slopeBlur(warped, strataNoise, size, 6, 6.4, 'min');
  const height = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    height[i] = warped[i] * 0.36 + chipped[i] * 0.64;
  }
  normalizeHeight(height, 0.06, 0.96);

  const cellVar = buildCellVariationFields(cellIds, nPts, size, rng, {
    lAmp: 0.045,
    warmAmp: 0.020,
    aAmp: 0.007,
  });
  const mossLab = srgbRgbToOklab([122, 154, 86]);

  return synthesizePbrFromHeight(height, size, rng, {
    stops,
    normalStrength: 3.5,
    aoStrength: 1.18,
    aoHeightScale: 0.075,
    baseRough: 0.86,
    roughRange: 0.10,
    cellVar,
    brushAngle: -0.24,
    brushStrength: 0.016,
    macroWashAmp: 0.026,
    postAlbedo: (i, outLab, L, a, b, hVal, aoVal, cVal, topLight) => {
      // Subtle moss settles only on sheltered upward-catching strata shelves
      const shelf = smoothstep(0.54, 0.82, mossNoise[i]) * smoothstep(0.52, 0.84, topLight) * smoothstep(0.35, 0.72, aoVal);
      const m = shelf * 0.52;
      outLab[0] = L * (1 - m) + mossLab[0] * m;
      outLab[1] = a * (1 - m) + mossLab[1] * m;
      outLab[2] = b * (1 - m) + mossLab[2] * m;
    },
  });
}

/**
 * Stylized Mossy Meadow Turf:
 * Soft pillowy moss mounds (Slope Blur 'max') + directional clumped grass tufts + wildflower flecks.
 */
function makeTurf(size, seed, opts = {}) {
  const {
    stops = [
      [0.00, [52, 82, 74]],
      [0.28, [86, 128, 92]],
      [0.56, [132, 168, 102]],
      [0.82, [178, 200, 114]],
      [1.00, [224, 228, 148]],
    ],
  } = opts;

  const rng = mulberry32(seed);
  const scale = size / 512;
  const n = size * size;

  const mounds = tileFbm(size, [[4, 0.58], [10, 0.42]], rng);
  const tufts = tileFbm(size, [[12, 0.52], [28, 0.34], [56, 0.14]], rng);
  const flow = tileFbm(size, [[5, 0.6], [12, 0.4]], rng);

  const angles = new Float32Array(n);
  for (let i = 0; i < n; i++) angles[i] = Math.PI * 0.5 + (flow[i] - 0.5) * 1.1;
  const combedTufts = directionalWarp(tufts, angles, size, 8 * scale);
  const softMounds = slopeBlur(mounds, tufts, size, 5, 4.5, 'max');

  const height = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    height[i] = softMounds[i] * 0.62 + combedTufts[i] * 0.38;
  }
  const softened = slopeBlur(height, flow, size, 3, 2.2, 'blur');
  for (let i = 0; i < n; i++) height[i] = height[i] * 0.55 + softened[i] * 0.45;
  normalizeHeight(height, 0.08, 0.94);

  // Sparse gentle wildflower accents baked softly onto turf peaks
  const flowerMask = new Float32Array(n);
  const flowerType = new Uint8Array(n);
  const flowerCount = Math.round(18 * scale + 6);
  for (let f = 0; f < flowerCount; f++) {
    const fx = rng() * size;
    const fy = rng() * size;
    const fr = Math.max(1.2, (2.2 + rng() * 2.4) * scale);
    const fCol = rng() < 0.35 ? 1 : 2;
    const ri = Math.ceil(fr + 1);
    for (let oy = -ri; oy <= ri; oy++) {
      const py = mod(Math.round(fy) + oy, size);
      for (let ox = -ri; ox <= ri; ox++) {
        const px = mod(Math.round(fx) + ox, size);
        const d = Math.hypot(ox, oy);
        if (d < fr) {
          const w = smoothstep(fr, 0, d);
          const idx = py * size + px;
          if (w > flowerMask[idx]) {
            flowerMask[idx] = w * 0.68;
            flowerType[idx] = fCol;
          }
        }
      }
    }
  }
  const flBlue = srgbRgbToOklab([166, 184, 240]);
  const flGold = srgbRgbToOklab([248, 228, 148]);

  return synthesizePbrFromHeight(height, size, rng, {
    stops,
    normalStrength: 2.2,
    aoStrength: 1.05,
    aoHeightScale: 0.056,
    baseRough: 0.88,
    roughRange: 0.08,
    brushAngle: Math.PI * 0.5,
    brushStrength: 0.016,
    macroWashAmp: 0.026,
    postAlbedo: (i, outLab, L, a, b) => {
      const fm = flowerMask[i];
      if (fm > 0.01) {
        const fc = flowerType[i] === 1 ? flBlue : flGold;
        outLab[0] = L * (1 - fm) + fc[0] * fm;
        outLab[1] = a * (1 - fm) + fc[1] * fm;
        outLab[2] = b * (1 - fm) + fc[2] * fm;
      } else {
        outLab[0] = L;
        outLab[1] = a;
        outLab[2] = b;
      }
    },
  });
}

/**
 * Leaded Stained / Amber Lancet Window Glass:
 * Raised rounded lead cames (Height 0.85, matte-metallic roughness ~0.62) framing gently
 * crowned hand-blown amber glass panes (glossy Tier-3 roughness ~0.24, warm OKLab glow).
 */
function makeAmberGlass(size, seed, opts = {}) {
  const {
    stops = [
      [0.00, [146, 86, 44]],
      [0.28, [202, 134, 58]],
      [0.56, [236, 178, 86]],
      [0.82, [250, 218, 132]],
      [1.00, [255, 246, 204]],
    ],
  } = opts;

  const rng = mulberry32(seed);
  const scale = size / 512;
  const n = size * size;
  const ripple = tileFbm(size, [[4, 0.55], [14, 0.45]], rng);
  const rawLead = new Float32Array(n);
  const paneGlow = new Float32Array(n);
  const height = new Float32Array(n);

  const nx = 6;
  const ny = 8;
  const dx = size / nx;
  const dy = size / ny;

  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const idx = row + x;
      const wobble = (ripple[idx] - 0.5) * 0.06;
      const u = ((x % dx) / dx) * 2 - 1;
      const v = ((y % dy) / dy) * 2 - 1;
      const dist = Math.abs(u) + Math.abs(v) + wobble;
      const leadDist = Math.abs(dist - 1.0);
      const leadMask = 1.0 - smoothstep(0.065, 0.135, leadDist);
      rawLead[idx] = leadMask;

      const crown = smoothstep(0.96, 0.06, Math.min(dist, Math.abs(2.0 - dist)));
      paneGlow[idx] = crown;
      // Gently crowned glass panes (0.34..0.52) with proud hand-soldered lead cames (0.86)
      const glassH = 0.34 + crown * 0.16 + (ripple[idx] - 0.5) * 0.06;
      height[idx] = glassH * (1 - leadMask) + 0.86 * leadMask;
    }
  }

  const smoothH = boxBlurSep(height, size, Math.max(1, Math.round(1.2 * scale)), 1);
  for (let i = 0; i < n; i++) height[i] = height[i] * 0.68 + smoothH[i] * 0.32;
  normalizeHeight(height, 0.18, 0.92);

  const leadLab = srgbRgbToOklab([58, 46, 52]);
  const leadHiLab = srgbRgbToOklab([92, 78, 86]);

  return synthesizePbrFromHeight(height, size, rng, {
    stops,
    normalStrength: 2.3,
    aoStrength: 0.95,
    aoHeightScale: 0.055,
    baseRough: 0.26,
    roughRange: 0.08,
    brushAngle: -0.58,
    brushStrength: 0.010,
    macroWashAmp: 0.018,
    customRoughness: (h, ao, curv, macro) => {
      const r = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const lm = rawLead[i];
        const glassR = clamp(0.24 + (macro[i] - 0.5) * 0.08 + (1 - ao[i]) * 0.08, 0.14, 0.42);
        const leadR = clamp(0.60 - Math.max(0, curv[i] - 0.5) * 0.14, 0.42, 0.76);
        r[i] = glassR * (1 - lm) + leadR * lm;
      }
      return r;
    },
    postAlbedo: (i, outLab, L, a, b, hVal, aoVal, cVal) => {
      const lm = rawLead[i];
      if (lm > 0.02) {
        const hi = clamp((cVal - 0.5) * 2.0, 0, 1);
        const lL = leadLab[0] * (1 - hi) + leadHiLab[0] * hi;
        const lA = leadLab[1] * (1 - hi) + leadHiLab[1] * hi;
        const lB = leadLab[2] * (1 - hi) + leadHiLab[2] * hi;
        outLab[0] = L * (1 - lm) + lL * lm;
        outLab[1] = a * (1 - lm) + lA * lm;
        outLab[2] = b * (1 - lm) + lB * lm;
      } else {
        // Warm luminous glass center
        outLab[0] = clamp(L + (paneGlow[i] - 0.45) * 0.10, 0.25, 0.98);
        outLab[1] = a;
        outLab[2] = b + paneGlow[i] * 0.02;
      }
    },
  });
}

/**
 * Hand-Painted Brushed & Riveted Stylized Metal (Stylized Iron & Brass):
 * Beveled architectural metal plates + raised hemispherical corner rivets + Flood Fill
 * subtle specular sheen tilt + Directional Warp brushed grain + Carved micro-scratches.
 */
function makePaintedMetal(size, seed, opts = {}) {
  const {
    baseRough = 0.34,
    stops = [
      [0.00, [62, 60, 86]],
      [0.26, [118, 116, 140]],
      [0.54, [182, 178, 180]],
      [0.80, [224, 218, 206]],
      [1.00, [254, 248, 234]],
    ],
  } = opts;

  const rng = mulberry32(seed);
  const scale = size / 512;
  const n = size * size;
  const height = new Float32Array(n).fill(0.18);
  const cellIds = new Int32Array(n).fill(-1);

  const rows = 2;
  const cols = 2;
  const rowH = size / rows;
  const colW = size / cols;
  const gapPx = Math.max(1.0, 2.2 * scale);
  const bevelPx = Math.max(1.5, 4.8 * scale);
  const rivetR = Math.max(1.8, 5.2 * scale);
  const rivetInset = Math.max(4.5, 18.0 * scale);
  let cid = 0;

  for (let r = 0; r < rows; r++) {
    const y0 = r * rowH;
    const xShift = (r & 1) * colW * 0.5;
    for (let c = 0; c < cols; c++) {
      const x0 = xShift + c * colW;
      const cx = x0 + colW * 0.5;
      const cy = y0 + rowH * 0.5;
      const halfW = colW * 0.5 - gapPx * 0.5;
      const halfH = rowH * 0.5 - gapPx * 0.5;
      const cornerR = Math.min(halfW, halfH) * 0.06;

      for (let y = Math.floor(y0 - 2); y <= Math.ceil(y0 + rowH + 2); y++) {
        const dy = y - cy;
        const wy = mod(y, size);
        const rowOff = wy * size;
        for (let x = Math.floor(x0 - 2); x <= Math.ceil(x0 + colW + 2); x++) {
          const dx = x - cx;
          const ex = Math.abs(dx) - (halfW - cornerR);
          const ey = Math.abs(dy) - (halfH - cornerR);
          const sdf = Math.hypot(Math.max(ex, 0), Math.max(ey, 0)) + Math.min(Math.max(ex, ey), 0) - cornerR;
          if (sdf > 1.0) continue;

          const bev = smoothstep(-0.6, bevelPx, -sdf);
          let hVal = 0.18 + bev * 0.54;

          // Proud corner rivets inset neatly along each metal plate's 4 corners
          const rdx = Math.abs(dx) - (halfW - rivetInset);
          const rdy = Math.abs(dy) - (halfH - rivetInset);
          const rDist = Math.hypot(rdx, rdy);
          if (rDist < rivetR) {
            const dome = Math.sqrt(Math.max(0, 1 - (rDist / rivetR) * (rDist / rivetR)));
            hVal += dome * 0.18;
          }

          const idx = rowOff + mod(x, size);
          if (hVal > height[idx]) {
            height[idx] = hVal;
            if (sdf <= 0.3) cellIds[idx] = cid;
          }
        }
      }
      cid++;
    }
  }

  const tilt = floodFillGradient(cellIds, cid, size, rng, 0.055);
  const hammer = tileFbm(size, [[5, 0.55], [13, 0.45]], rng);
  const grain = tileFbm(size, [[8, 0.5], [22, 0.5]], rng);
  const angles = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    angles[i] = -0.32 + (hammer[i] - 0.5) * 0.28;
  }
  // Directional brushed sheen & gentle painterly hammer undulation (zero Voronoi circles!)
  const brushedGrain = directionalWarp(grain, angles, size, 16 * scale);
  for (let i = 0; i < n; i++) {
    height[i] = clamp(height[i] + tilt[i] + (brushedGrain[i] - 0.5) * 0.055 + (hammer[i] - 0.5) * 0.045, 0.08, 0.96);
  }
  const soft = slopeBlur(height, hammer, size, 3, 2.2, 'blur');
  for (let i = 0; i < n; i++) height[i] = height[i] * 0.68 + soft[i] * 0.32;

  // Crisp brushed micro-scratches carved directly into heightfield
  const scratches = Math.max(6, Math.round(14 * scale + 4));
  for (let k = 0; k < scratches; k++) {
    carveHeightCrack(
      height,
      size,
      rng() * size,
      rng() * size,
      (24 + rng() * 44) * scale,
      -0.32 + (rng() - 0.5) * 0.18,
      Math.max(0.55, 0.9 * scale),
      0.09,
      rng,
      0.08,
    );
  }

  normalizeHeight(height, 0.12, 0.94);
  const cellVar = buildCellVariationFields(cellIds, cid, size, rng, {
    lAmp: 0.028,
    warmAmp: 0.012,
    aAmp: 0.006,
  });

  return synthesizePbrFromHeight(height, size, rng, {
    stops,
    normalStrength: 2.3,
    aoStrength: 1.02,
    aoHeightScale: 0.054,
    baseRough,
    roughRange: 0.10,
    cellVar,
    brushAngle: -0.32,
    brushStrength: 0.018,
    macroWashAmp: 0.020,
  });
}

// ============================================================================
// 6. Preset Packs & CLI Entrypoint
// ============================================================================

function parseArgs(argv) {
  const args = { out: '', size: 512, seed: 42, preset: 'medieval', paletteJson: '', help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') args.help = true;
    else if (a === '--out') args.out = argv[++i] ?? '';
    else if (a.startsWith('--out=')) args.out = a.slice('--out='.length);
    else if (a === '--size') args.size = Number(argv[++i] ?? 512);
    else if (a.startsWith('--size=')) args.size = Number(a.slice('--size='.length));
    else if (a === '--seed') args.seed = Number(argv[++i] ?? 42);
    else if (a.startsWith('--seed=')) args.seed = Number(a.slice('--seed='.length));
    else if (a === '--preset') args.preset = argv[++i] ?? 'medieval';
    else if (a.startsWith('--preset=')) args.preset = a.slice('--preset='.length);
    else if (a === '--palette-json') args.paletteJson = argv[++i] ?? '';
    else if (a.startsWith('--palette-json=')) args.paletteJson = a.slice('--palette-json='.length);
  }
  return args;
}

const MATERIAL_SLOT_PREFS = {
  plaster_wall: ['wall'],
  warm_plaster: ['wall'],
  arcane_plaster: ['wall'],
  stone_wall: ['stone'],
  limestone_ashlar: ['stone'],
  viaduct_weathered_stone: ['stone'],
  cobble_stone: ['stone'],
  arcane_stone: ['stone'],
  cliff_rock: ['stone'],
  cliff_crag_rock: ['stone'],
  arcane_rock: ['stone'],
  carved_trim: ['trim', 'stone'],
  carved_trim_stone: ['trim', 'stone'],
  arcane_trim: ['trim', 'stone'],
  roof_shingles: ['roof'],
  slate_shingles: ['roof'],
  roof_shingles_blue: ['roof'],
  arcane_shingles: ['roof'],
  terracotta_tiles: ['accent', 'roof'],
  chimney_brick: ['accent', 'stone'],
  wood_planks: ['wood'],
  weathered_timber: ['wood'],
  oak_timber: ['wood'],
  arcane_wood: ['wood'],
  meadow_turf: ['grass', 'foliage'],
  mossy_meadow_turf: ['grass', 'foliage'],
  arcane_turf: ['grass', 'foliage'],
  amber_glass: ['glass'],
  amber_lancet_glass: ['glass'],
  arcane_glass: ['glass'],
  arcane_metal: ['gold', 'trim'],
};

function resolvePaletteRgbForStem(stem, paletteMap) {
  if (!paletteMap) return null;
  const prefs = MATERIAL_SLOT_PREFS[stem];
  if (!prefs) return null;
  for (const slot of prefs) {
    if (paletteMap[slot]) return paletteMap[slot];
  }
  return null;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.out) {
    console.log(
      'Usage: node scripts/generate-textures.mjs --out <dir> [--preset medieval|cliffside|goldshire|arcane|all|medieval_tavern|violet_citadel] [--size 512] [--seed 42] [--palette-json <path>]',
    );
    process.exit(args.help ? 0 : 1);
  }
  const s = args.size;
  const sd = args.seed;
  const t0 = Date.now();
  const paletteMap = args.paletteJson ? loadPaletteJson(args.paletteJson) : null;

  const stoneStopsCool = [
    [0.00, [48, 48, 68]],
    [0.26, [112, 110, 128]],
    [0.54, [196, 192, 184]],
    [0.80, [226, 220, 206]],
    [1.00, [250, 244, 228]],
  ];
  const limestoneStops = [
    [0.00, [68, 64, 84]],
    [0.26, [138, 132, 148]],
    [0.54, [218, 212, 198]],
    [0.80, [242, 236, 220]],
    [1.00, [254, 250, 238]],
  ];
  const brickStops = [
    [0.00, [66, 44, 58]],
    [0.26, [132, 82, 80]],
    [0.54, [202, 136, 116]],
    [0.80, [230, 178, 148]],
    [1.00, [250, 218, 186]],
  ];
  const terracottaStops = [
    [0.00, [74, 42, 50]],
    [0.26, [142, 78, 68]],
    [0.54, [212, 132, 98]],
    [0.80, [236, 176, 134]],
    [1.00, [252, 222, 182]],
  ];
  const blueShingleStops = [
    [0.00, [38, 48, 86]],
    [0.26, [82, 102, 152]],
    [0.54, [142, 166, 210]],
    [0.80, [194, 212, 238]],
    [1.00, [244, 242, 232]],
  ];
  const arcaneShingleStops = [
    [0.00, [42, 40, 82]],
    [0.26, [88, 84, 146]],
    [0.54, [148, 144, 204]],
    [0.80, [198, 194, 232]],
    [1.00, [246, 232, 212]],
  ];
  const arcanePlasterStops = [
    [0.00, [118, 108, 142]],
    [0.24, [172, 160, 182]],
    [0.54, [230, 216, 188]],
    [0.80, [244, 234, 208]],
    [1.00, [254, 248, 228]],
  ];

  const packs = {
    medieval: {
      'plaster_wall.png': () => makePlaster(s, sd + 1),
      'stone_wall.png': () => makeAshlar(s, sd + 2, { rows: 8, cols: 4, gap: 3.4, stops: stoneStopsCool }),
      'carved_trim.png': () => makeTrimStone(s, sd + 3),
      'roof_shingles.png': () => makeShingles(s, sd + 4, { rows: 9, cols: 7 }),
      'terracotta_tiles.png': () => makeShingles(s, sd + 5, { rows: 9, cols: 8, stops: terracottaStops }),
      'cliff_rock.png': () => makeFracturedCliffRock(s, sd + 6),
      'wood_planks.png': () => makeTimber(s, sd + 7),
      'meadow_turf.png': () => makeTurf(s, sd + 8),
      'amber_glass.png': () => makeAmberGlass(s, sd + 9),
    },
    cliffside: {
      'limestone_ashlar.png': () => makeAshlar(s, sd + 101, { rows: 10, cols: 5, gap: 2.6, stops: limestoneStops, tiltStrength: 0.12 }),
      'carved_trim_stone.png': () => makeTrimStone(s, sd + 102),
      'slate_shingles.png': () => makeShingles(s, sd + 103, { rows: 9, cols: 7 }),
      'cliff_crag_rock.png': () => makeFracturedCliffRock(s, sd + 104),
      'viaduct_weathered_stone.png': () => makeAshlar(s, sd + 105, { rows: 8, cols: 4, gap: 3.4, stops: stoneStopsCool, chipIntensity: 5.4 }),
      'terracotta_tiles.png': () => makeShingles(s, sd + 106, { rows: 9, cols: 8, stops: terracottaStops }),
      'weathered_timber.png': () => makeTimber(s, sd + 107),
      'mossy_meadow_turf.png': () => makeTurf(s, sd + 108),
      'amber_lancet_glass.png': () => makeAmberGlass(s, sd + 109),
    },
    goldshire: {
      'warm_plaster.png': () => makePlaster(s, sd + 201, { peelThreshold: 0.72 }),
      'roof_shingles_blue.png': () => makeShingles(s, sd + 202, { rows: 9, cols: 7, stops: blueShingleStops }),
      'oak_timber.png': () => makeTimber(s, sd + 203, { planks: 5, horizontal: true }),
      'cobble_stone.png': () => makeAshlar(s, sd + 204, { rows: 7, cols: 4, gap: 3.8, stops: stoneStopsCool, tiltStrength: 0.16, chipIntensity: 5.5, crackChance: 0.42 }),
      'chimney_brick.png': () => makeAshlar(s, sd + 205, { rows: 12, cols: 6, gap: 2.6, stops: brickStops, tiltStrength: 0.11, chipIntensity: 3.8, crackChance: 0.26 }),
    },
    arcane: {
      'arcane_plaster.png': () => makePlaster(s, sd + 301, { peelThreshold: 0.70, stops: arcanePlasterStops }),
      'arcane_stone.png': () => makeAshlar(s, sd + 302, { rows: 8, cols: 4, gap: 3.2, stops: limestoneStops }),
      'arcane_trim.png': () => makeTrimStone(s, sd + 303),
      'arcane_shingles.png': () => makeShingles(s, sd + 304, { rows: 9, cols: 7, stops: arcaneShingleStops }),
      'arcane_wood.png': () => makeTimber(s, sd + 305, { planks: 5 }),
      'arcane_metal.png': () => makePaintedMetal(s, sd + 306),
      'arcane_rock.png': () => makeFracturedCliffRock(s, sd + 307),
      'arcane_turf.png': () => makeTurf(s, sd + 308),
      'arcane_glass.png': () => makeAmberGlass(s, sd + 309),
    },
  };

  const presetAliases = {
    medieval_tavern: 'goldshire',
    violet_citadel: 'arcane',
  };
  const resolvedPreset = presetAliases[args.preset] ?? args.preset;
  const selected =
    resolvedPreset === 'all'
      ? Object.assign({}, packs.medieval, packs.cliffside, packs.goldshire, packs.arcane)
      : packs[resolvedPreset];
  if (!selected) {
    const valid = [...Object.keys(packs), 'all', ...Object.keys(presetAliases)].join(', ');
    console.error(`Error: Unknown --preset "${args.preset}". Valid presets: ${valid}`);
    process.exit(1);
  }
  let totalFiles = 0;
  let rekeyedCount = 0;
  for (const [fname, fn] of Object.entries(selected)) {
    const stem = fname.replace(/\.png$/i, '');
    const targetRgb = resolvePaletteRgbForStem(stem, paletteMap);
    activePaletteRgb = targetRgb;
    activeUnderPaletteRgb =
      targetRgb && stem.includes('plaster')
        ? paletteMap?.stone ?? [
            clampByte(targetRgb[0] * 0.78),
            clampByte(targetRgb[1] * 0.74),
            clampByte(targetRgb[2] * 0.70),
          ]
        : null;
    let maps;
    try {
      maps = fn();
    } finally {
      activePaletteRgb = null;
      activeUnderPaletteRgb = null;
    }
    if (targetRgb) rekeyedCount++;
    const albedoBytes = writeRgbPng(path.join(args.out, `${stem}.png`), s, s, maps.albedo);
    const normalBytes = writeRgbPng(path.join(args.out, `${stem}_normal.png`), s, s, maps.normal);
    const ormBytes = writeRgbPng(path.join(args.out, `${stem}_orm.png`), s, s, maps.orm);
    totalFiles += 3;
    console.log(
      `  wrote ${stem.padEnd(28)} albedo=${(albedoBytes / 1024).toFixed(1).padStart(5)}KB  normal=${(normalBytes / 1024).toFixed(1).padStart(5)}KB  orm=${(ormBytes / 1024).toFixed(1).padStart(5)}KB${targetRgb ? `  [rekeyed rgb(${targetRgb.join(',')})]` : ''}`,
    );
  }
  console.log(
    `Generated ${totalFiles} PNG maps (${Object.keys(selected).length} materials x 3${rekeyedCount > 0 ? `, ${rekeyedCount} palette-keyed` : ''}) at ${s}x${s} in ${Date.now() - t0}ms`,
  );
}

// Keep oklabGradientMap referenced & ready for programmatic usage
void oklabGradientMap;

main();
