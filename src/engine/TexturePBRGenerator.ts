import * as THREE from 'three';

export interface PBRGenOptions {
  normalStrength: number;
  normalInvertY: boolean;
  roughnessLevel: number;
  roughnessContrast: number;
  aoStrength: number;
  maxResolution?: number;
  /** Optional cache key (e.g., texture URL) for cross-instance base PBR reuse */
  cacheKey?: string;
  /**
   * When true, Normal & AO maps are synthesized once at canonical strength 1.0
   * so `normalStrength`, `normalInvertY`, and `aoStrength` can be driven purely
   * on the GPU via `mat.normalScale` and `mat.aoMapIntensity` with zero CPU regen.
   */
  canonicalForGPU?: boolean;
  /** When false, defers `canvas.toDataURL('image/png')` thumbnail encoding until `ensurePreviewDataUrls()` is called. */
  generatePreviews?: boolean;
}

export interface RawImageBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface CachedImagePBRBase {
  width: number;
  height: number;
  lum: Float32Array;
  meanLum: number;
  cavity: Float32Array;
  baseNormalData: Uint8ClampedArray<ArrayBuffer>;
  baseAoData: Uint8ClampedArray<ArrayBuffer>;
  baseHeightData: Uint8ClampedArray<ArrayBuffer>;
}

export interface GeneratedPBRBuffers {
  width: number;
  height: number;
  normal: Uint8ClampedArray<ArrayBuffer>;
  roughness: Uint8ClampedArray<ArrayBuffer>;
  ao: Uint8ClampedArray<ArrayBuffer>;
  heightMap: Uint8ClampedArray<ArrayBuffer>;
}

export interface GeneratedPBRPreviewUrls {
  normal: string;
  roughness: string;
  ao: string;
  height: string;
}

export interface GeneratedPBRTextures {
  normalMap: THREE.Texture;
  roughnessMap: THREE.CanvasTexture;
  aoMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  previewDataUrls: GeneratedPBRPreviewUrls;
  cachedBase: CachedImagePBRBase;
  updateRoughness(roughnessLevel: number, roughnessContrast: number): void;
  refreshRoughnessPreview(): string;
  ensurePreviewDataUrls(): GeneratedPBRPreviewUrls;
  dispose(): void;
}

export const DEFAULT_PBR_MAX_RESOLUTION = 512;

const lumMeanCache = new WeakMap<Float32Array, number>();
const imageBaseCache = new WeakMap<object, Map<number, CachedImagePBRBase>>();
const urlBaseCache = new Map<string, CachedImagePBRBase>();
const MAX_URL_CACHE_ENTRIES = 32;

declare const __PORTABLE_BUILD__: boolean | undefined;

let pbrWorkerInstance: Worker | null = null;
let pbrWorkerPromise: Promise<Worker | null> | null = null;
let pbrWorkerFailed = false;
let pbrWorkerReqSeq = 1;
const pendingPbrRequests = new Map<
  number,
  {
    resolve: (base: CachedImagePBRBase) => void;
    reject: (err: Error) => void;
  }
>();

async function getPbrWorkerAsync(): Promise<Worker | null> {
  if (typeof __PORTABLE_BUILD__ !== 'undefined' && __PORTABLE_BUILD__) {
    return null;
  }
  if (pbrWorkerFailed || typeof Worker === 'undefined') return null;
  if (pbrWorkerInstance) return pbrWorkerInstance;
  if (pbrWorkerPromise) return pbrWorkerPromise;

  pbrWorkerPromise = (async () => {
    try {
      const { default: PbrWorkerCtor } = await import('./workers/pbrWorker.ts?worker');
      const worker = new PbrWorkerCtor();
      worker.onmessage = (event: MessageEvent<{
        id: number;
        ok: boolean;
        result?: CachedImagePBRBase;
        error?: string;
      }>) => {
        const { id, ok, result, error } = event.data;
        const pending = pendingPbrRequests.get(id);
        if (!pending) return;
        pendingPbrRequests.delete(id);
        if (ok && result) {
          lumMeanCache.set(result.lum, result.meanLum);
          pending.resolve(result);
        } else {
          pending.reject(new Error(error || 'PBR worker failed'));
        }
      };
      worker.onerror = () => {
        pbrWorkerFailed = true;
        for (const [id, pending] of pendingPbrRequests.entries()) {
          pendingPbrRequests.delete(id);
          pending.reject(new Error('PBR worker error'));
        }
        worker.terminate();
        if (pbrWorkerInstance === worker) pbrWorkerInstance = null;
      };
      pbrWorkerInstance = worker;
      return worker;
    } catch {
      pbrWorkerFailed = true;
      return null;
    } finally {
      pbrWorkerPromise = null;
    }
  })();

  return pbrWorkerPromise;
}

/**
 * Computes base PBR buffers off the main thread using a lightweight Web Worker
 * when available, falling back seamlessly to synchronous execution in Node/Vitest
 * or single-file portable HTML builds.
 */
export async function computeBasePBRAsync(
  input: RawImageBuffer,
  maxResolution: number = DEFAULT_PBR_MAX_RESOLUTION,
): Promise<CachedImagePBRBase> {
  const maxRes = Math.max(
    16,
    Math.min(2048, Math.round(maxResolution || DEFAULT_PBR_MAX_RESOLUTION)),
  );
  const worker = await getPbrWorkerAsync();
  if (!worker) {
    return computeBasePBRFromRGBA(input, maxRes);
  }

  const copy = new Uint8ClampedArray(input.data);
  const id = pbrWorkerReqSeq++;
  try {
    return await new Promise<CachedImagePBRBase>((resolve, reject) => {
      pendingPbrRequests.set(id, { resolve, reject });
      worker.postMessage(
        {
          id,
          width: input.width,
          height: input.height,
          data: copy,
          maxResolution: maxRes,
        },
        [copy.buffer],
      );
    });
  } catch {
    pendingPbrRequests.delete(id);
    // Graceful main-thread fallback if worker is blocked by CSP or singlefile bundling
    return computeBasePBRFromRGBA(input, maxRes);
  }
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v: number): number {
  if (!Number.isFinite(v)) return 0;
  const r = Math.round(v);
  return r < 0 ? 0 : r > 255 ? 255 : r;
}

function wrapIndex(i: number, size: number): number {
  const m = i % size;
  return m < 0 ? m + size : m;
}

/**
 * Downsamples an RGBA buffer cleanly using bilinear sampling when larger than maxResolution.
 */
function resizeRGBABufferIfNeeded(
  input: RawImageBuffer,
  maxResolution: number,
): RawImageBuffer {
  const srcW = Math.max(1, Math.floor(input.width));
  const srcH = Math.max(1, Math.floor(input.height));
  const maxDim = Math.max(srcW, srcH);

  if (maxDim <= maxResolution) {
    return { width: srcW, height: srcH, data: input.data };
  }

  const scale = maxResolution / maxDim;
  const dstW = Math.max(1, Math.round(srcW * scale));
  const dstH = Math.max(1, Math.round(srcH * scale));
  const dst = new Uint8ClampedArray(dstW * dstH * 4);
  const src = input.data;

  for (let y = 0; y < dstH; y++) {
    const sy = ((y + 0.5) * srcH) / dstH - 0.5;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));

    for (let x = 0; x < dstW; x++) {
      const sx = ((x + 0.5) * srcW) / dstW - 0.5;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;
      const outIdx = (y * dstW + x) * 4;

      for (let c = 0; c < 4; c++) {
        const top = src[i00 + c] * (1 - fx) + src[i10 + c] * fx;
        const bot = src[i01 + c] * (1 - fx) + src[i11 + c] * fx;
        dst[outIdx + c] = clampByte(top * (1 - fy) + bot * fy);
      }
    }
  }

  return { width: dstW, height: dstH, data: dst };
}

/**
 * Fast O(N) separable box blur with wrap-around indexing (tileable, non-square safe).
 */
function separableBoxBlur(
  src: Float32Array,
  w: number,
  h: number,
  radius: number,
): Float32Array {
  const r = Math.max(1, Math.min(radius, Math.max(1, Math.floor(Math.min(w, h) / 2))));
  const temp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const kernelSize = 2 * r + 1;
  const invK = 1 / kernelSize;

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    let sum = 0;
    for (let k = -r; k <= r; k++) {
      sum += src[rowOff + wrapIndex(k, w)];
    }
    temp[rowOff] = sum * invK;
    for (let x = 1; x < w; x++) {
      sum -= src[rowOff + wrapIndex(x - r - 1, w)];
      sum += src[rowOff + wrapIndex(x + r, w)];
      temp[rowOff + x] = sum * invK;
    }
  }

  // Vertical pass
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) {
      sum += temp[wrapIndex(k, h) * w + x];
    }
    dst[x] = sum * invK;
    for (let y = 1; y < h; y++) {
      sum -= temp[wrapIndex(y - r - 1, h) * w + x];
      sum += temp[wrapIndex(y + r, h) * w + x];
      dst[y * w + x] = sum * invK;
    }
  }

  return dst;
}

function buildNormalBuffer(
  lum: Float32Array,
  blurSmall: Float32Array,
  w: number,
  h: number,
  normalStrength: number,
  normalInvertY: boolean,
): Uint8ClampedArray<ArrayBuffer> {
  const normal = new Uint8ClampedArray(w * h * 4);
  const strength = Math.max(0, Number.isFinite(normalStrength) ? normalStrength : 1.0);
  const scale = (strength * 4.5) / 32;
  const yScale = normalInvertY ? -scale : scale;

  for (let y = 0; y < h; y++) {
    const ym = (y === 0 ? h - 1 : y - 1) * w;
    const yc = y * w;
    const yp = (y === h - 1 ? 0 : y + 1) * w;

    for (let x = 0; x < w; x++) {
      const xm = x === 0 ? w - 1 : x - 1;
      const xp = x === w - 1 ? 0 : x + 1;
      const p = (yc + x) * 4;

      // Fine Scharr gradient on lum
      const fTl = lum[ym + xm];
      const fTm = lum[ym + x];
      const fTr = lum[ym + xp];
      const fMl = lum[yc + xm];
      const fMr = lum[yc + xp];
      const fBl = lum[yp + xm];
      const fBm = lum[yp + x];
      const fBr = lum[yp + xp];
      const fdx = 3 * (fTr - fTl) + 10 * (fMr - fMl) + 3 * (fBr - fBl);
      const fdy = 3 * (fBl - fTl) + 10 * (fBm - fTm) + 3 * (fBr - fTr);

      // Macro Scharr gradient on blurSmall
      const cTl = blurSmall[ym + xm];
      const cTm = blurSmall[ym + x];
      const cTr = blurSmall[ym + xp];
      const cMl = blurSmall[yc + xm];
      const cMr = blurSmall[yc + xp];
      const cBl = blurSmall[yp + xm];
      const cBm = blurSmall[yp + x];
      const cBr = blurSmall[yp + xp];
      const cdx = 3 * (cTr - cTl) + 10 * (cMr - cMl) + 3 * (cBr - cBl);
      const cdy = 3 * (cBl - cTl) + 10 * (cBm - cTm) + 3 * (cBr - cTr);

      const gx = (0.65 * fdx + 0.35 * cdx) * scale;
      const gy = (0.65 * fdy + 0.35 * cdy) * yScale;

      if (Math.abs(gx) < 1e-7 && Math.abs(gy) < 1e-7) {
        normal[p] = 128;
        normal[p + 1] = 128;
        normal[p + 2] = 255;
        normal[p + 3] = 255;
      } else {
        const invLen = 1 / Math.sqrt(gx * gx + gy * gy + 1.0);
        const nx = -gx * invLen;
        const ny = -gy * invLen;
        const nz = invLen < 0.05 ? 0.05 : invLen;

        normal[p] = clampByte((nx * 0.5 + 0.5) * 255);
        normal[p + 1] = clampByte((ny * 0.5 + 0.5) * 255);
        normal[p + 2] = clampByte((nz * 0.5 + 0.5) * 255);
        normal[p + 3] = 255;
      }
    }
  }

  return normal;
}

function buildAoBuffer(
  cavity: Float32Array,
  count: number,
  aoStrength: number,
): Uint8ClampedArray<ArrayBuffer> {
  const ao = new Uint8ClampedArray(count * 4);
  const strength = Math.max(0, Number.isFinite(aoStrength) ? aoStrength : 1.0) * 2.4;

  for (let i = 0, p = 0; i < count; i++, p += 4) {
    let aoVal = 1.0 - cavity[i] * strength;
    if (aoVal < 0.2) aoVal = 0.2;
    else if (aoVal > 1.0) aoVal = 1.0;
    const aoByte = (aoVal * 255 + 0.5) | 0;
    ao[p] = aoByte;
    ao[p + 1] = aoByte;
    ao[p + 2] = aoByte;
    ao[p + 3] = 255;
  }
  return ao;
}

/**
 * Ultra-fast zero-blur roughness buffer update from cached luminance.
 * Reuses `outBuffer` when provided so interactive 512px slider drags take < 1ms with zero allocations.
 */
export function updateRoughnessBuffer(
  cachedLum: Float32Array,
  width: number,
  height: number,
  roughnessLevel: number,
  roughnessContrast: number,
  outBuffer?: Uint8ClampedArray<ArrayBuffer>,
): Uint8ClampedArray<ArrayBuffer> {
  const count = Math.max(0, Math.floor(width) * Math.floor(height));
  const out =
    outBuffer && outBuffer.length === count * 4
      ? outBuffer
      : new Uint8ClampedArray(count * 4);

  let meanLum = lumMeanCache.get(cachedLum);
  if (meanLum === undefined) {
    if (count > 0) {
      let sum = 0;
      for (let i = 0; i < count; i++) sum += cachedLum[i];
      meanLum = sum / count;
    } else {
      meanLum = 0.5;
    }
    lumMeanCache.set(cachedLum, meanLum);
  }

  const level = clamp01(Number.isFinite(roughnessLevel) ? roughnessLevel : 0.84);
  const contrast = Math.max(
    0,
    Number.isFinite(roughnessContrast) ? roughnessContrast : 1.0,
  );
  const scale = contrast * 0.45;

  for (let i = 0, p = 0; i < count; i++, p += 4) {
    let roughVal = level + (meanLum - cachedLum[i]) * scale;
    if (roughVal < 0.08) roughVal = 0.08;
    else if (roughVal > 0.99) roughVal = 0.99;
    const b = (roughVal * 255 + 0.5) | 0;
    out[p] = b;
    out[p + 1] = b;
    out[p + 2] = b;
    out[p + 3] = 255;
  }

  return out;
}

/**
 * Precomputes and caches luminance, cavity, canonical Normal (strength 1.0),
 * canonical AO (strength 1.0), and normalized Height ONCE per source RGBA image.
 */
export function computeBasePBRFromRGBA(
  input: RawImageBuffer,
  maxResolution: number = DEFAULT_PBR_MAX_RESOLUTION,
): CachedImagePBRBase {
  const maxRes = Math.max(
    16,
    Math.min(2048, Math.round(maxResolution || DEFAULT_PBR_MAX_RESOLUTION)),
  );
  const resized = resizeRGBABufferIfNeeded(input, maxRes);
  const w = resized.width;
  const h = resized.height;
  const src = resized.data;
  const count = w * h;

  const lum = new Float32Array(count);
  let sumLum = 0;
  let minLum = Infinity;
  let maxLum = -Infinity;

  for (let i = 0, p = 0; i < count; i++, p += 4) {
    const l = (0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2]) / 255;
    lum[i] = l;
    sumLum += l;
    if (l < minLum) minLum = l;
    if (l > maxLum) maxLum = l;
  }

  const meanLum = count > 0 ? sumLum / count : 0.5;
  const lumSpan = maxLum - minLum;
  lumMeanCache.set(lum, meanLum);

  // Multi-scale blurs computed ONCE per image
  const blurSmall = separableBoxBlur(lum, w, h, 2);
  const medRadius = Math.max(3, Math.min(10, Math.round(Math.min(w, h) / 10)));
  const blurMed = separableBoxBlur(lum, w, h, medRadius);

  const cavity = new Float32Array(count);
  const baseHeightData = new Uint8ClampedArray(count * 4);
  const invSpan = lumSpan > 1e-4 ? 1 / lumSpan : 0;

  for (let i = 0, p = 0; i < count; i++, p += 4) {
    const l = lum[i];
    const cavSmall = blurSmall[i] > l ? blurSmall[i] - l : 0;
    const cavMed = blurMed[i] > l ? blurMed[i] - l : 0;
    cavity[i] = 0.55 * cavSmall + 0.45 * cavMed;

    const stretched = invSpan > 0 ? (l - minLum) * invSpan : l;
    const heightVal = clamp01(0.7 * stretched + 0.3 * l);
    const heightByte = (heightVal * 255 + 0.5) | 0;
    baseHeightData[p] = heightByte;
    baseHeightData[p + 1] = heightByte;
    baseHeightData[p + 2] = heightByte;
    baseHeightData[p + 3] = 255;
  }

  const baseNormalData = buildNormalBuffer(lum, blurSmall, w, h, 1.0, false);
  const baseAoData = buildAoBuffer(cavity, count, 1.0);

  return {
    width: w,
    height: h,
    lum,
    meanLum,
    cavity,
    baseNormalData,
    baseAoData,
    baseHeightData,
  };
}

/**
 * Pure client-side PBR map synthesis from raw RGBA pixels (zero DOM dependency).
 * Synthesizes multi-scale Scharr Normal, stylized matte Roughness, multi-radius
 * Cavity AO, and normalized Height maps safely for flat, non-square, or oversized inputs.
 */
export function generatePBRBuffersFromRGBA(
  input: RawImageBuffer,
  options: PBRGenOptions,
): GeneratedPBRBuffers {
  const maxRes = Math.max(
    16,
    Math.min(2048, Math.round(options.maxResolution ?? DEFAULT_PBR_MAX_RESOLUTION)),
  );
  const resized = resizeRGBABufferIfNeeded(input, maxRes);
  const w = resized.width;
  const h = resized.height;
  const src = resized.data;
  const count = w * h;

  const lum = new Float32Array(count);
  let sumLum = 0;
  let minLum = Infinity;
  let maxLum = -Infinity;

  for (let i = 0, p = 0; i < count; i++, p += 4) {
    const l = (0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2]) / 255;
    lum[i] = l;
    sumLum += l;
    if (l < minLum) minLum = l;
    if (l > maxLum) maxLum = l;
  }

  const meanLum = count > 0 ? sumLum / count : 0.5;
  const lumSpan = maxLum - minLum;
  lumMeanCache.set(lum, meanLum);

  const blurSmall = separableBoxBlur(lum, w, h, 2);
  const medRadius = Math.max(3, Math.min(10, Math.round(Math.min(w, h) / 10)));
  const blurMed = separableBoxBlur(lum, w, h, medRadius);

  const cavity = new Float32Array(count);
  const heightMap = new Uint8ClampedArray(count * 4);
  const invSpan = lumSpan > 1e-4 ? 1 / lumSpan : 0;

  for (let i = 0, p = 0; i < count; i++, p += 4) {
    const l = lum[i];
    const cavSmall = blurSmall[i] > l ? blurSmall[i] - l : 0;
    const cavMed = blurMed[i] > l ? blurMed[i] - l : 0;
    cavity[i] = 0.55 * cavSmall + 0.45 * cavMed;

    const stretched = invSpan > 0 ? (l - minLum) * invSpan : l;
    const heightVal = clamp01(0.7 * stretched + 0.3 * l);
    const heightByte = (heightVal * 255 + 0.5) | 0;
    heightMap[p] = heightByte;
    heightMap[p + 1] = heightByte;
    heightMap[p + 2] = heightByte;
    heightMap[p + 3] = 255;
  }

  const normal = buildNormalBuffer(
    lum,
    blurSmall,
    w,
    h,
    options.normalStrength,
    options.normalInvertY,
  );
  const ao = buildAoBuffer(cavity, count, options.aoStrength);
  const roughness = updateRoughnessBuffer(
    lum,
    w,
    h,
    options.roughnessLevel,
    options.roughnessContrast,
  );

  return { width: w, height: h, normal, roughness, ao, heightMap };
}

export function clearPBRImageCache(urlPrefix?: string): void {
  if (!urlPrefix) {
    urlBaseCache.clear();
    return;
  }
  for (const key of Array.from(urlBaseCache.keys())) {
    if (key.startsWith(urlPrefix)) {
      urlBaseCache.delete(key);
    }
  }
}

export function getOrComputeCachedImagePBRBase(
  image: HTMLImageElement | ImageBitmap | HTMLCanvasElement,
  options: { cacheKey?: string; maxResolution?: number } = {},
): CachedImagePBRBase {
  const maxRes = Math.max(
    16,
    Math.min(2048, Math.round(options.maxResolution ?? DEFAULT_PBR_MAX_RESOLUTION)),
  );
  const urlKey = options.cacheKey ? `${options.cacheKey}@${maxRes}` : undefined;
  if (urlKey) {
    const hit = urlBaseCache.get(urlKey);
    if (hit) return hit;
  }

  let byRes = imageBaseCache.get(image);
  const weakHit = byRes?.get(maxRes);
  if (weakHit) {
    if (urlKey) {
      if (urlBaseCache.size >= MAX_URL_CACHE_ENTRIES) {
        const oldest = urlBaseCache.keys().next().value;
        if (oldest !== undefined) urlBaseCache.delete(oldest);
      }
      urlBaseCache.set(urlKey, weakHit);
    }
    return weakHit;
  }

  const srcW =
    'naturalWidth' in image && image.naturalWidth > 0
      ? image.naturalWidth
      : image.width;
  const srcH =
    'naturalHeight' in image && image.naturalHeight > 0
      ? image.naturalHeight
      : image.height;

  const maxDim = Math.max(1, srcW, srcH);
  const scale = maxDim > maxRes ? maxRes / maxDim : 1;
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = targetW;
  workCanvas.height = targetH;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context for source image extraction');
  }
  ctx.drawImage(image, 0, 0, targetW, targetH);
  const imgData = ctx.getImageData(0, 0, targetW, targetH);

  const base = computeBasePBRFromRGBA(
    { width: targetW, height: targetH, data: imgData.data },
    maxRes,
  );

  if (!byRes) {
    byRes = new Map<number, CachedImagePBRBase>();
    imageBaseCache.set(image, byRes);
  }
  byRes.set(maxRes, base);

  if (urlKey) {
    if (urlBaseCache.size >= MAX_URL_CACHE_ENTRIES) {
      const oldest = urlBaseCache.keys().next().value;
      if (oldest !== undefined) urlBaseCache.delete(oldest);
    }
    urlBaseCache.set(urlKey, base);
  }

  return base;
}

export function createCanvasPreviewDataUrl(
  source: HTMLCanvasElement | HTMLImageElement,
  previewSize: number = 128,
): string {
  const srcW =
    'naturalWidth' in source && source.naturalWidth > 0 ? source.naturalWidth : source.width;
  const srcH =
    'naturalHeight' in source && source.naturalHeight > 0 ? source.naturalHeight : source.height;
  const thumbCanvas = document.createElement('canvas');
  const scale = Math.min(1, previewSize / Math.max(1, srcW, srcH));
  thumbCanvas.width = Math.max(1, Math.round(srcW * scale));
  thumbCanvas.height = Math.max(1, Math.round(srcH * scale));
  const thumbCtx = thumbCanvas.getContext('2d');
  if (!thumbCtx) return '';
  thumbCtx.drawImage(source, 0, 0, thumbCanvas.width, thumbCanvas.height);
  return thumbCanvas.toDataURL('image/png');
}

function bufferToCanvasTexture(
  data: Uint8ClampedArray<ArrayBuffer>,
  width: number,
  height: number,
  previewSize: number = 128,
  generatePreview: boolean = true,
): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  imageData: ImageData;
  texture: THREE.CanvasTexture;
  previewDataUrl: string;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context for PBR texture generation');
  }
  const imageData = new ImageData(new Uint8ClampedArray(data), width, height);
  ctx.putImageData(imageData, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;

  const previewDataUrl = generatePreview ? createCanvasPreviewDataUrl(canvas, previewSize) : '';
  return { canvas, ctx, imageData, texture, previewDataUrl };
}

function buildGeneratedPBRTexturesFromBase(
  cachedBase: CachedImagePBRBase,
  options: PBRGenOptions,
): GeneratedPBRTextures {
  const { width, height, lum, cavity } = cachedBase;
  const useCanonical = options.canonicalForGPU !== false;
  const wantPreviews = options.generatePreviews !== false;

  const normalData =
    useCanonical || (options.normalStrength === 1.0 && !options.normalInvertY)
      ? cachedBase.baseNormalData
      : buildNormalBuffer(
          lum,
          separableBoxBlur(lum, width, height, 2),
          width,
          height,
          options.normalStrength,
          options.normalInvertY,
        );

  const aoData =
    useCanonical || options.aoStrength === 1.0
      ? cachedBase.baseAoData
      : buildAoBuffer(cavity, width * height, options.aoStrength);

  const roughData = updateRoughnessBuffer(
    lum,
    width,
    height,
    options.roughnessLevel,
    options.roughnessContrast,
  );

  const normalBuilt = bufferToCanvasTexture(normalData, width, height, 128, wantPreviews);
  const roughBuilt = bufferToCanvasTexture(roughData, width, height, 128, wantPreviews);
  const aoBuilt = bufferToCanvasTexture(aoData, width, height, 128, wantPreviews);
  const heightBuilt = bufferToCanvasTexture(
    cachedBase.baseHeightData,
    width,
    height,
    128,
    wantPreviews,
  );

  const previewDataUrls: GeneratedPBRPreviewUrls = {
    normal: normalBuilt.previewDataUrl,
    roughness: roughBuilt.previewDataUrl,
    ao: aoBuilt.previewDataUrl,
    height: heightBuilt.previewDataUrl,
  };

  return {
    normalMap: normalBuilt.texture,
    roughnessMap: roughBuilt.texture,
    aoMap: aoBuilt.texture,
    bumpMap: heightBuilt.texture,
    previewDataUrls,
    cachedBase,
    updateRoughness(roughnessLevel: number, roughnessContrast: number): void {
      updateRoughnessBuffer(
        lum,
        width,
        height,
        roughnessLevel,
        roughnessContrast,
        roughBuilt.imageData.data as Uint8ClampedArray<ArrayBuffer>,
      );
      roughBuilt.ctx.putImageData(roughBuilt.imageData, 0, 0);
      roughBuilt.texture.needsUpdate = true;
    },
    refreshRoughnessPreview(): string {
      const nextUrl = createCanvasPreviewDataUrl(roughBuilt.canvas, 128);
      previewDataUrls.roughness = nextUrl;
      return nextUrl;
    },
    ensurePreviewDataUrls(): GeneratedPBRPreviewUrls {
      if (!previewDataUrls.normal) {
        previewDataUrls.normal = createCanvasPreviewDataUrl(normalBuilt.canvas, 128);
      }
      if (!previewDataUrls.roughness) {
        previewDataUrls.roughness = createCanvasPreviewDataUrl(roughBuilt.canvas, 128);
      }
      if (!previewDataUrls.ao) {
        previewDataUrls.ao = createCanvasPreviewDataUrl(aoBuilt.canvas, 128);
      }
      if (!previewDataUrls.height) {
        previewDataUrls.height = createCanvasPreviewDataUrl(heightBuilt.canvas, 128);
      }
      return { ...previewDataUrls };
    },
    dispose(): void {
      normalBuilt.texture.dispose();
      roughBuilt.texture.dispose();
      aoBuilt.texture.dispose();
      heightBuilt.texture.dispose();
    },
  };
}

/**
 * Browser helper: extracts RGBA pixels from an uploaded PNG/JPEG image (cached ONCE
 * per image/URL at `maxResolution = 512`), builds Normal / Roughness / AO / Height
 * Three.js CanvasTextures, and returns an in-place `updateRoughness` fast updater.
 */
export function generatePBRTexturesFromImage(
  image: HTMLImageElement | ImageBitmap | HTMLCanvasElement,
  options: PBRGenOptions,
): GeneratedPBRTextures {
  const maxRes = Math.max(
    16,
    Math.min(2048, Math.round(options.maxResolution ?? DEFAULT_PBR_MAX_RESOLUTION)),
  );
  const cachedBase = getOrComputeCachedImagePBRBase(image, {
    cacheKey: options.cacheKey,
    maxResolution: maxRes,
  });
  return buildGeneratedPBRTexturesFromBase(cachedBase, options);
}

/**
 * Non-blocking async variant of `generatePBRTexturesFromImage` that offloads
 * base PBR synthesis to the shared Web Worker on cache miss.
 */
export async function generatePBRTexturesFromImageAsync(
  image: HTMLImageElement | ImageBitmap | HTMLCanvasElement,
  options: PBRGenOptions,
): Promise<GeneratedPBRTextures> {
  const maxRes = Math.max(
    16,
    Math.min(2048, Math.round(options.maxResolution ?? DEFAULT_PBR_MAX_RESOLUTION)),
  );
  const urlKey = options.cacheKey ? `${options.cacheKey}@${maxRes}` : undefined;
  if (urlKey) {
    const hit = urlBaseCache.get(urlKey);
    if (hit) return buildGeneratedPBRTexturesFromBase(hit, options);
  }
  const byRes = imageBaseCache.get(image);
  const weakHit = byRes?.get(maxRes);
  if (weakHit) {
    return buildGeneratedPBRTexturesFromBase(weakHit, options);
  }

  const srcW =
    'naturalWidth' in image && image.naturalWidth > 0
      ? image.naturalWidth
      : image.width;
  const srcH =
    'naturalHeight' in image && image.naturalHeight > 0
      ? image.naturalHeight
      : image.height;
  const maxDim = Math.max(1, srcW, srcH);
  const scale = maxDim > maxRes ? maxRes / maxDim : 1;
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = targetW;
  workCanvas.height = targetH;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context for source image extraction');
  }
  ctx.drawImage(image, 0, 0, targetW, targetH);
  const imgData = ctx.getImageData(0, 0, targetW, targetH);

  const base = await computeBasePBRAsync(
    { width: targetW, height: targetH, data: imgData.data },
    maxRes,
  );

  let nextByRes = imageBaseCache.get(image);
  if (!nextByRes) {
    nextByRes = new Map<number, CachedImagePBRBase>();
    imageBaseCache.set(image, nextByRes);
  }
  nextByRes.set(maxRes, base);

  if (urlKey) {
    if (urlBaseCache.size >= MAX_URL_CACHE_ENTRIES) {
      const oldest = urlBaseCache.keys().next().value;
      if (oldest !== undefined) urlBaseCache.delete(oldest);
    }
    urlBaseCache.set(urlKey, base);
  }

  return buildGeneratedPBRTexturesFromBase(base, options);
}

/**
 * Derives coherent Height-First sibling map URLs (`<stem>_normal.png` and
 * `<stem>_orm.png`, where ORM packs R=HBAO, G=Roughness, B=Height) from a
 * standard albedo PNG URL. Returns `null` for data/blob URLs or already-suffixed maps.
 */
export function deriveSiblingPBRUrls(
  albedoUrl: string,
): { normalUrl: string; ormUrl: string } | null {
  if (!albedoUrl || albedoUrl.startsWith('data:') || albedoUrl.startsWith('blob:')) {
    return null;
  }
  const qIdx = albedoUrl.indexOf('?');
  const pathPart = qIdx >= 0 ? albedoUrl.slice(0, qIdx) : albedoUrl;
  const queryPart = qIdx >= 0 ? albedoUrl.slice(qIdx) : '';
  const match = /^(.*?)(\.png)$/i.exec(pathPart);
  if (!match) return null;
  const stem = match[1];
  if (/(?:_normal|_orm|_roughness|_ao|_height)$/i.test(stem)) {
    return null;
  }
  return {
    normalUrl: `${stem}_normal.png${queryPart}`,
    ormUrl: `${stem}_orm.png${queryPart}`,
  };
}

/**
 * Builds a `GeneratedPBRTextures` bundle directly from pre-baked Height-First
 * sibling maps (`_normal.png` + `_orm.png`, R=AO, G=Roughness, B=Height).
 * Avoids guessing normals from painted albedo RGB while keeping live GPU
 * `updateRoughness(level, contrast)` modulation working seamlessly.
 */
export function buildPBRTexturesFromSiblingMaps(
  normalImg: HTMLImageElement | HTMLCanvasElement,
  ormImg: HTMLImageElement | HTMLCanvasElement,
  options: PBRGenOptions,
): GeneratedPBRTextures {
  const maxRes = Math.max(
    16,
    Math.min(2048, Math.round(options.maxResolution ?? DEFAULT_PBR_MAX_RESOLUTION)),
  );
  const wantPreviews = options.generatePreviews !== false;
  const srcW =
    'naturalWidth' in ormImg && ormImg.naturalWidth > 0
      ? ormImg.naturalWidth
      : ormImg.width;
  const srcH =
    'naturalHeight' in ormImg && ormImg.naturalHeight > 0
      ? ormImg.naturalHeight
      : ormImg.height;
  const maxDim = Math.max(1, srcW, srcH);
  const scale = maxDim > maxRes ? maxRes / maxDim : 1;
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const count = width * height;

  // Direct GPU texture upload for normalImg (zero canvas copy, zero pixel loop!)
  const normalMap = new THREE.Texture(normalImg);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.needsUpdate = true;

  const ormCanvas = document.createElement('canvas');
  ormCanvas.width = width;
  ormCanvas.height = height;
  const ormCtx = ormCanvas.getContext('2d', { willReadFrequently: true });
  if (!ormCtx) throw new Error('Failed to acquire 2D canvas context for sibling ORM map');
  ormCtx.drawImage(ormImg, 0, 0, width, height);
  const rawOrm = ormCtx.getImageData(0, 0, width, height).data;

  const baseNormalData = new Uint8ClampedArray(new ArrayBuffer(0));
  const baseAoData = new Uint8ClampedArray(new ArrayBuffer(count * 4));
  const baseHeightData = new Uint8ClampedArray(new ArrayBuffer(count * 4));
  const authoredRough = new Float32Array(count);
  const cavity = new Float32Array(count);
  const lum = new Float32Array(count);

  let roughSum = 0;
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const ao = rawOrm[p];
    const rough = rawOrm[p + 1];
    const hVal = rawOrm[p + 2];

    baseAoData[p] = ao;
    baseAoData[p + 1] = ao;
    baseAoData[p + 2] = ao;
    baseAoData[p + 3] = 255;

    baseHeightData[p] = hVal;
    baseHeightData[p + 1] = hVal;
    baseHeightData[p + 2] = hVal;
    baseHeightData[p + 3] = 255;

    const rNorm = rough / 255;
    authoredRough[i] = rNorm;
    roughSum += rNorm;
    cavity[i] = 1 - ao / 255;
    lum[i] = hVal / 255;
  }

  const meanAuthoredRough = roughSum / Math.max(1, count);

  const writeAuthoredRoughness = (
    roughnessLevel: number,
    roughnessContrast: number,
    out: Uint8ClampedArray<ArrayBuffer>,
  ) => {
    const lvl = Number.isFinite(roughnessLevel) ? Math.max(0.04, Math.min(1, roughnessLevel)) : 0.84;
    const ctr = Number.isFinite(roughnessContrast) ? Math.max(0, Math.min(3, roughnessContrast)) : 1.0;
    for (let i = 0; i < count; i++) {
      // Preserve authored micro-roughness detail around the user's roughnessLevel slider!
      const delta = (authoredRough[i] - meanAuthoredRough) * ctr;
      const val = Math.max(0.04, Math.min(1, lvl + delta));
      const byte = Math.round(val * 255);
      const p = i * 4;
      out[p] = byte;
      out[p + 1] = byte;
      out[p + 2] = byte;
      out[p + 3] = 255;
    }
  };

  const roughData = new Uint8ClampedArray(new ArrayBuffer(count * 4));
  writeAuthoredRoughness(options.roughnessLevel, options.roughnessContrast, roughData);

  const roughBuilt = bufferToCanvasTexture(roughData, width, height, 128, wantPreviews);
  const aoBuilt = bufferToCanvasTexture(baseAoData, width, height, 128, wantPreviews);
  // B-channel -> bumpMap (Height) preserved for Height-Lerp topCover & groundDampness!
  const heightBuilt = bufferToCanvasTexture(baseHeightData, width, height, 128, wantPreviews);

  const previewDataUrls: GeneratedPBRPreviewUrls = {
    normal: wantPreviews ? createCanvasPreviewDataUrl(normalImg, 128) : '',
    roughness: roughBuilt.previewDataUrl,
    ao: aoBuilt.previewDataUrl,
    height: heightBuilt.previewDataUrl,
  };

  const cachedBase: CachedImagePBRBase = {
    width,
    height,
    lum,
    meanLum: 0.5,
    cavity,
    baseNormalData,
    baseAoData,
    baseHeightData,
  };

  return {
    normalMap,
    roughnessMap: roughBuilt.texture,
    aoMap: aoBuilt.texture,
    bumpMap: heightBuilt.texture,
    previewDataUrls,
    cachedBase,
    updateRoughness(roughnessLevel: number, roughnessContrast: number): void {
      writeAuthoredRoughness(
        roughnessLevel,
        roughnessContrast,
        roughBuilt.imageData.data as Uint8ClampedArray<ArrayBuffer>,
      );
      roughBuilt.ctx.putImageData(roughBuilt.imageData, 0, 0);
      roughBuilt.texture.needsUpdate = true;
    },
    refreshRoughnessPreview(): string {
      const nextUrl = createCanvasPreviewDataUrl(roughBuilt.canvas, 128);
      previewDataUrls.roughness = nextUrl;
      return nextUrl;
    },
    ensurePreviewDataUrls(): GeneratedPBRPreviewUrls {
      if (!previewDataUrls.normal) {
        previewDataUrls.normal = createCanvasPreviewDataUrl(normalImg, 128);
      }
      if (!previewDataUrls.roughness) {
        previewDataUrls.roughness = createCanvasPreviewDataUrl(roughBuilt.canvas, 128);
      }
      if (!previewDataUrls.ao) {
        previewDataUrls.ao = createCanvasPreviewDataUrl(aoBuilt.canvas, 128);
      }
      if (!previewDataUrls.height) {
        previewDataUrls.height = createCanvasPreviewDataUrl(heightBuilt.canvas, 128);
      }
      return { ...previewDataUrls };
    },
    dispose(): void {
      normalMap.dispose();
      roughBuilt.texture.dispose();
      aoBuilt.texture.dispose();
      heightBuilt.texture.dispose();
    },
  };
}
