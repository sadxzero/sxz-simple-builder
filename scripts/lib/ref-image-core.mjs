/**
 * Shared pure-Node.js image codec (PNG + baseline JPEG + OS fallback),
 * 2D raster drawing canvas with embedded 5x7 bitmap font, CIE Lab color science,
 * border-seeded segmentation, architectural metrology, relief normals,
 * edge/color diffing, actionable directives, and Sculta Z-up spec builder.
 *
 * Zero external npm dependencies, zero Python.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

// ============================================================================
// 1. CRC32 & Pure-JS PNG Codec (Color Types 0, 2, 3, 4, 6; 1/2/4/8/16-bit; Adam7)
// ============================================================================

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf, start = 0, len = buf.length - start) {
  let c = 0xffffffff;
  const end = start + len;
  for (let i = start; i < end; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilterScanline(filterType, raw, off, prev, dst, rowBytes, bpp) {
  if (filterType === 0) {
    for (let i = 0; i < rowBytes; i++) dst[i] = raw[off + i];
  } else if (filterType === 1) {
    for (let i = 0; i < rowBytes; i++) {
      const a = i >= bpp ? dst[i - bpp] : 0;
      dst[i] = (raw[off + i] + a) & 0xff;
    }
  } else if (filterType === 2) {
    for (let i = 0; i < rowBytes; i++) {
      const b = prev ? prev[i] : 0;
      dst[i] = (raw[off + i] + b) & 0xff;
    }
  } else if (filterType === 3) {
    for (let i = 0; i < rowBytes; i++) {
      const a = i >= bpp ? dst[i - bpp] : 0;
      const b = prev ? prev[i] : 0;
      dst[i] = (raw[off + i] + ((a + b) >> 1)) & 0xff;
    }
  } else if (filterType === 4) {
    for (let i = 0; i < rowBytes; i++) {
      const a = i >= bpp ? dst[i - bpp] : 0;
      const b = prev ? prev[i] : 0;
      const c = i >= bpp && prev ? prev[i - bpp] : 0;
      dst[i] = (raw[off + i] + paethPredictor(a, b, c)) & 0xff;
    }
  } else {
    throw new Error(`Unsupported PNG filter type: ${filterType}`);
  }
}

function samplesPerPixel(colorType) {
  switch (colorType) {
    case 0: return 1; // Grayscale
    case 2: return 3; // Truecolor RGB
    case 3: return 1; // Indexed
    case 4: return 2; // Grayscale + Alpha
    case 6: return 4; // Truecolor RGBA
    default: throw new Error(`Unsupported PNG colorType: ${colorType}`);
  }
}

function readSampleBits(row, pixelIndex, bitDepth) {
  if (bitDepth === 8) return row[pixelIndex];
  if (bitDepth === 16) return row[pixelIndex * 2]; // high byte -> 8-bit
  const perByte = 8 / bitDepth;
  const byteIdx = Math.floor(pixelIndex / perByte);
  const shift = 8 - bitDepth * ((pixelIndex % perByte) + 1);
  const mask = (1 << bitDepth) - 1;
  return (row[byteIdx] >>> shift) & mask;
}

function decodeRowToRgba(row, width, bitDepth, colorType, palette, trns, dstRgba, dstRowOffset, dstXStart, dstXStep) {
  const maxVal = (1 << Math.min(bitDepth, 8)) - 1;
  const scale = bitDepth < 8 ? 255 / maxVal : 1;

  for (let x = 0; x < width; x++) {
    const outIdx = (dstRowOffset + dstXStart + x * dstXStep) * 4;
    let r = 0, g = 0, b = 0, a = 255;

    if (colorType === 6) {
      if (bitDepth === 8) {
        const i = x * 4;
        r = row[i]; g = row[i + 1]; b = row[i + 2]; a = row[i + 3];
      } else {
        const i = x * 8;
        r = row[i]; g = row[i + 2]; b = row[i + 4]; a = row[i + 6];
      }
    } else if (colorType === 2) {
      if (bitDepth === 8) {
        const i = x * 3;
        r = row[i]; g = row[i + 1]; b = row[i + 2];
        if (trns && trns.length >= 6) {
          const tr = trns[1], tg = trns[3], tb = trns[5];
          if (r === tr && g === tg && b === tb) a = 0;
        }
      } else {
        const i = x * 6;
        r = row[i]; g = row[i + 2]; b = row[i + 4];
        if (trns && trns.length >= 6) {
          if (row[i] === trns[0] && row[i + 1] === trns[1] &&
              row[i + 2] === trns[2] && row[i + 3] === trns[3] &&
              row[i + 4] === trns[4] && row[i + 5] === trns[5]) a = 0;
        }
      }
    } else if (colorType === 0) {
      const raw = readSampleBits(row, x, bitDepth);
      const v = Math.round(raw * scale);
      r = g = b = v;
      if (trns && trns.length >= 2) {
        const tv = bitDepth === 16 ? trns[0] : trns[1];
        if (raw === tv) a = 0;
      }
    } else if (colorType === 4) {
      if (bitDepth === 8) {
        const i = x * 2;
        r = g = b = row[i]; a = row[i + 1];
      } else {
        const i = x * 4;
        r = g = b = row[i]; a = row[i + 2];
      }
    } else if (colorType === 3) {
      const idx = readSampleBits(row, x, bitDepth);
      if (palette && idx * 3 + 2 < palette.length) {
        r = palette[idx * 3];
        g = palette[idx * 3 + 1];
        b = palette[idx * 3 + 2];
      }
      if (trns && idx < trns.length) {
        a = trns[idx];
      }
    }

    dstRgba[outIdx] = r;
    dstRgba[outIdx + 1] = g;
    dstRgba[outIdx + 2] = b;
    dstRgba[outIdx + 3] = a;
  }
}

export function decodePng(buf) {
  if (
    buf.length < 33 ||
    buf[0] !== 137 || buf[1] !== 80 || buf[2] !== 78 || buf[3] !== 71 ||
    buf[4] !== 13 || buf[5] !== 10 || buf[6] !== 26 || buf[7] !== 10
  ) {
    throw new Error('Invalid PNG signature');
  }

  let width = 0, height = 0, bitDepth = 8, colorType = 6, interlace = 0;
  let palette = null;
  let trns = null;
  const idatChunks = [];
  let off = 8;

  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const dataStart = off + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) break;

    if (type === 'IHDR') {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      interlace = buf[dataStart + 12];
    } else if (type === 'PLTE') {
      palette = buf.subarray(dataStart, dataEnd);
    } else if (type === 'tRNS') {
      trns = buf.subarray(dataStart, dataEnd);
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    off = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || idatChunks.length === 0) {
    throw new Error('Malformed PNG: missing IHDR or IDAT');
  }

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const spp = samplesPerPixel(colorType);
  const bpp = Math.max(1, Math.ceil((spp * bitDepth) / 8));
  const rgba = new Uint8Array(width * height * 4);

  if (interlace === 0) {
    const rowBytes = Math.ceil((width * spp * bitDepth) / 8);
    let prev = null;
    let cur = new Uint8Array(rowBytes);
    let srcOff = 0;
    for (let y = 0; y < height; y++) {
      const ftype = raw[srcOff++];
      unfilterScanline(ftype, raw, srcOff, prev, cur, rowBytes, bpp);
      srcOff += rowBytes;
      decodeRowToRgba(cur, width, bitDepth, colorType, palette, trns, rgba, y * width, 0, 1);
      const tmp = prev || new Uint8Array(rowBytes);
      prev = cur;
      cur = tmp;
    }
  } else if (interlace === 1) {
    // Adam7 interlacing
    const xStart = [0, 4, 0, 2, 0, 1, 0];
    const yStart = [0, 0, 4, 0, 2, 0, 1];
    const xStep = [8, 8, 4, 4, 2, 2, 1];
    const yStep = [8, 8, 8, 4, 4, 2, 2];
    let srcOff = 0;
    for (let p = 0; p < 7; p++) {
      const pw = Math.ceil((width - xStart[p]) / xStep[p]);
      const ph = Math.ceil((height - yStart[p]) / yStep[p]);
      if (pw <= 0 || ph <= 0) continue;
      const rowBytes = Math.ceil((pw * spp * bitDepth) / 8);
      let prev = null;
      let cur = new Uint8Array(rowBytes);
      for (let py = 0; py < ph; py++) {
        const ftype = raw[srcOff++];
        unfilterScanline(ftype, raw, srcOff, prev, cur, rowBytes, bpp);
        srcOff += rowBytes;
        const dstY = yStart[p] + py * yStep[p];
        decodeRowToRgba(cur, pw, bitDepth, colorType, palette, trns, rgba, dstY * width, xStart[p], xStep[p]);
        const tmp = prev || new Uint8Array(rowBytes);
        prev = cur;
        cur = tmp;
      }
    }
  } else {
    throw new Error(`Unsupported PNG interlace method: ${interlace}`);
  }

  return { width, height, data: rgba };
}

function makePngChunk(type, payload) {
  const chunk = Buffer.allocUnsafe(12 + payload.length);
  chunk.writeUInt32BE(payload.length, 0);
  chunk.write(type, 4, 4, 'ascii');
  payload.copy(chunk, 8);
  const crc = crc32(chunk, 4, 4 + payload.length);
  chunk.writeUInt32BE(crc, 8 + payload.length);
  return chunk;
}

export function encodePng(width, height, rgba, { alpha = false, level = 6 } = {}) {
  const channels = alpha ? 4 : 3;
  const colorType = alpha ? 6 : 2;
  const rowBytes = width * channels;
  const raw = Buffer.allocUnsafe((rowBytes + 1) * height);

  // Use Sub filter (1) for compact, fast encoding of diagrams and photos
  for (let y = 0; y < height; y++) {
    const outRow = y * (rowBytes + 1);
    raw[outRow] = 1; // Sub
    const inRow = y * width * 4;
    for (let x = 0; x < width; x++) {
      const si = inRow + x * 4;
      const di = outRow + 1 + x * channels;
      const pi = x > 0 ? inRow + (x - 1) * 4 : -1;
      for (let c = 0; c < channels; c++) {
        const cur = rgba[si + c];
        const prev = pi >= 0 ? rgba[pi + c] : 0;
        raw[di + c] = (cur - prev) & 0xff;
      }
    }
  }

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ============================================================================
// 2. Pure-JS Baseline JPEG Decoder (SOF0) + Graceful OS Fallback
// ============================================================================

const ZIGZAG = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10,
  17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34,
  27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36,
  29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46,
  53, 60, 61, 54, 47, 55, 62, 63,
]);

const IDCT_COS = (() => {
  const c = new Float64Array(64);
  for (let u = 0; u < 8; u++) {
    const cu = u === 0 ? 1 / Math.SQRT2 : 1;
    for (let x = 0; x < 8; x++) {
      c[u * 8 + x] = cu * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
    }
  }
  return c;
})();

function idct8x8(block, out) {
  const tmp = new Float64Array(64);
  // Rows
  for (let y = 0; y < 8; y++) {
    const rowOff = y * 8;
    for (let x = 0; x < 8; x++) {
      let s = 0;
      for (let u = 0; u < 8; u++) {
        s += block[rowOff + u] * IDCT_COS[u * 8 + x];
      }
      tmp[rowOff + x] = s * 0.5;
    }
  }
  // Columns
  for (let x = 0; x < 8; x++) {
    for (let y = 0; y < 8; y++) {
      let s = 0;
      for (let v = 0; v < 8; v++) {
        s += tmp[v * 8 + x] * IDCT_COS[v * 8 + y];
      }
      const val = Math.round(s * 0.5 + 128);
      out[y * 8 + x] = val < 0 ? 0 : val > 255 ? 255 : val;
    }
  }
}

function buildHuffmanTable(counts, symbols) {
  const maxCode = new Int32Array(17);
  const minCode = new Int32Array(17);
  const valPtr = new Int32Array(17);
  let code = 0;
  let k = 0;
  for (let bits = 1; bits <= 16; bits++) {
    valPtr[bits] = k;
    minCode[bits] = code;
    const cnt = counts[bits - 1];
    if (cnt > 0) {
      maxCode[bits] = code + cnt - 1;
      code += cnt;
      k += cnt;
    } else {
      maxCode[bits] = -1;
    }
    code <<= 1;
  }
  return { maxCode, minCode, valPtr, symbols };
}

export function decodeJpegBaseline(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    throw new Error('Invalid JPEG signature');
  }
  const quantTables = new Array(4).fill(null);
  const huffDC = new Array(4).fill(null);
  const huffAC = new Array(4).fill(null);
  let width = 0, height = 0;
  let components = [];
  let restartInterval = 0;
  let pos = 2;

  while (pos < buf.length) {
    if (buf[pos] !== 0xff) {
      pos++;
      continue;
    }
    while (pos < buf.length && buf[pos] === 0xff) pos++;
    if (pos >= buf.length) break;
    const marker = buf[pos++];
    if (marker === 0xd9) break; // EOI
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    if (pos + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(pos);
    const segStart = pos + 2;
    const segEnd = pos + segLen;

    if (marker === 0xdb) {
      // DQT
      let p = segStart;
      while (p < segEnd) {
        const pqTq = buf[p++];
        const prec = pqTq >> 4;
        const tq = pqTq & 0x0f;
        const qt = new Int32Array(64);
        for (let i = 0; i < 64; i++) {
          qt[ZIGZAG[i]] = prec === 0 ? buf[p++] : (buf.readUInt16BE(p), (p += 2), buf.readUInt16BE(p - 2));
        }
        quantTables[tq] = qt;
      }
    } else if (marker === 0xc4) {
      // DHT
      let p = segStart;
      while (p < segEnd) {
        const tcTh = buf[p++];
        const tc = tcTh >> 4;
        const th = tcTh & 0x0f;
        const counts = new Uint8Array(16);
        let total = 0;
        for (let i = 0; i < 16; i++) {
          counts[i] = buf[p++];
          total += counts[i];
        }
        const symbols = new Uint8Array(total);
        for (let i = 0; i < total; i++) symbols[i] = buf[p++];
        const tbl = buildHuffmanTable(counts, symbols);
        if (tc === 0) huffDC[th] = tbl;
        else huffAC[th] = tbl;
      }
    } else if (marker === 0xdd) {
      restartInterval = buf.readUInt16BE(segStart);
    } else if (marker === 0xc0) {
      // SOF0 Baseline DCT
      const precision = buf[segStart];
      if (precision !== 8) throw new Error(`Unsupported JPEG precision: ${precision}`);
      height = buf.readUInt16BE(segStart + 1);
      width = buf.readUInt16BE(segStart + 3);
      const nf = buf[segStart + 5];
      components = [];
      let p = segStart + 6;
      for (let i = 0; i < nf; i++) {
        const id = buf[p++];
        const hv = buf[p++];
        const tq = buf[p++];
        components.push({
          id,
          h: hv >> 4,
          v: hv & 0x0f,
          tq,
          td: 0,
          ta: 0,
          pred: 0,
        });
      }
    } else if (marker === 0xc2) {
      throw new Error('JPEG_PROGRESSIVE_UNSUPPORTED');
    } else if (marker === 0xda) {
      // SOS - entropy coded scan
      if (!width || !height || components.length === 0) {
        throw new Error('JPEG SOS encountered before SOF0');
      }
      const ns = buf[segStart];
      let p = segStart + 1;
      const scanComps = [];
      for (let i = 0; i < ns; i++) {
        const cs = buf[p++];
        const tdta = buf[p++];
        const comp = components.find((c) => c.id === cs);
        if (!comp) throw new Error(`Unknown JPEG component id ${cs}`);
        comp.td = tdta >> 4;
        comp.ta = tdta & 0x0f;
        scanComps.push(comp);
      }

      const maxH = Math.max(...components.map((c) => c.h));
      const maxV = Math.max(...components.map((c) => c.v));
      const mcuW = maxH * 8;
      const mcuH = maxV * 8;
      const mcusX = Math.ceil(width / mcuW);
      const mcusY = Math.ceil(height / mcuH);

      // Allocate component planes at sampled resolution
      for (const c of components) {
        c.planeW = mcusX * c.h * 8;
        c.planeH = mcusY * c.v * 8;
        c.plane = new Uint8Array(c.planeW * c.planeH);
      }

      let bytePos = segEnd;
      let bitBuf = 0;
      let bitCnt = 0;

      const nextByte = () => {
        if (bytePos >= buf.length) return 0;
        const b = buf[bytePos++];
        if (b === 0xff) {
          const nxt = bytePos < buf.length ? buf[bytePos] : 0;
          if (nxt === 0x00) {
            bytePos++; // stuffed zero
            return 0xff;
          }
          // Restart marker or EOI encountered unexpectedly inside stream
          bytePos--;
          return 0;
        }
        return b;
      };

      const readBit = () => {
        if (bitCnt === 0) {
          bitBuf = nextByte();
          bitCnt = 8;
        }
        bitCnt--;
        return (bitBuf >>> bitCnt) & 1;
      };

      const readBits = (n) => {
        let v = 0;
        for (let i = 0; i < n; i++) v = (v << 1) | readBit();
        return v;
      };

      const extend = (v, t) => {
        if (t === 0) return 0;
        const vt = 1 << (t - 1);
        return v < vt ? v + ((-1 << t) + 1) : v;
      };

      const decodeHuff = (tbl) => {
        let code = 0;
        for (let bits = 1; bits <= 16; bits++) {
          code = (code << 1) | readBit();
          if (tbl.maxCode[bits] >= 0 && code <= tbl.maxCode[bits]) {
            const idx = tbl.valPtr[bits] + (code - tbl.minCode[bits]);
            return tbl.symbols[idx];
          }
        }
        throw new Error('Invalid JPEG Huffman code');
      };

      const coeff = new Int32Array(64);
      const spatial = new Uint8Array(64);
      let mcuCount = 0;

      for (let my = 0; my < mcusY; my++) {
        for (let mx = 0; mx < mcusX; mx++) {
          if (restartInterval > 0 && mcuCount > 0 && mcuCount % restartInterval === 0) {
            // Align to next RST marker
            bitCnt = 0;
            while (bytePos < buf.length && buf[bytePos] !== 0xff) bytePos++;
            if (bytePos + 1 < buf.length && buf[bytePos] === 0xff && buf[bytePos + 1] >= 0xd0 && buf[bytePos + 1] <= 0xd7) {
              bytePos += 2;
            }
            for (const c of scanComps) c.pred = 0;
          }

          for (const c of scanComps) {
            const dcTbl = huffDC[c.td];
            const acTbl = huffAC[c.ta];
            const qt = quantTables[c.tq];
            if (!dcTbl || !acTbl || !qt) throw new Error('Missing JPEG Huffman/Quant table');

            for (let bv = 0; bv < c.v; bv++) {
              for (let bh = 0; bh < c.h; bh++) {
                coeff.fill(0);
                const t = decodeHuff(dcTbl);
                const diff = t > 0 ? extend(readBits(t), t) : 0;
                c.pred += diff;
                coeff[0] = c.pred * qt[0];

                let k = 1;
                while (k < 64) {
                  const rs = decodeHuff(acTbl);
                  if (rs === 0) break; // EOB
                  const r = rs >> 4;
                  const s = rs & 0x0f;
                  if (s === 0) {
                    if (r === 15) {
                      k += 16; // ZRL
                      continue;
                    }
                    break;
                  }
                  k += r;
                  if (k >= 64) break;
                  const acVal = extend(readBits(s), s);
                  const zz = ZIGZAG[k];
                  coeff[zz] = acVal * qt[zz];
                  k++;
                }

                idct8x8(coeff, spatial);
                const bx0 = (mx * c.h + bh) * 8;
                const by0 = (my * c.v + bv) * 8;
                for (let py = 0; py < 8; py++) {
                  const dstRow = (by0 + py) * c.planeW + bx0;
                  const srcRow = py * 8;
                  for (let px = 0; px < 8; px++) {
                    c.plane[dstRow + px] = spatial[srcRow + px];
                  }
                }
              }
            }
          }
          mcuCount++;
        }
      }

      // Convert component planes to RGBA
      const rgba = new Uint8Array(width * height * 4);
      if (components.length === 1) {
        const c0 = components[0];
        for (let y = 0; y < height; y++) {
          const sy = Math.floor((y * c0.v) / maxV);
          for (let x = 0; x < width; x++) {
            const sx = Math.floor((x * c0.h) / maxH);
            const v = c0.plane[sy * c0.planeW + sx];
            const o = (y * width + x) * 4;
            rgba[o] = v; rgba[o + 1] = v; rgba[o + 2] = v; rgba[o + 3] = 255;
          }
        }
      } else if (components.length >= 3) {
        const cY = components[0];
        const cCb = components[1];
        const cCr = components[2];
        for (let y = 0; y < height; y++) {
          const yY = Math.floor((y * cY.v) / maxV) * cY.planeW;
          const yCb = Math.floor((y * cCb.v) / maxV) * cCb.planeW;
          const yCr = Math.floor((y * cCr.v) / maxV) * cCr.planeW;
          for (let x = 0; x < width; x++) {
            const Y = cY.plane[yY + Math.floor((x * cY.h) / maxH)];
            const Cb = cCb.plane[yCb + Math.floor((x * cCb.h) / maxH)] - 128;
            const Cr = cCr.plane[yCr + Math.floor((x * cCr.h) / maxH)] - 128;
            const r = Math.round(Y + 1.402 * Cr);
            const g = Math.round(Y - 0.344136 * Cb - 0.714136 * Cr);
            const b = Math.round(Y + 1.772 * Cb);
            const o = (y * width + x) * 4;
            rgba[o] = r < 0 ? 0 : r > 255 ? 255 : r;
            rgba[o + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
            rgba[o + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
            rgba[o + 3] = 255;
          }
        }
      }
      return { width, height, data: rgba };
    }

    pos = segEnd;
  }
  throw new Error('Incomplete JPEG stream');
}

export function decodeViaOsFallback(filePath) {
  const tmpPng = path.join(os.tmpdir(), `sxz-img-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.png`);
  try {
    if (process.platform === 'win32') {
      const psScript = [
        'Add-Type -AssemblyName System.Drawing;',
        '$img = [System.Drawing.Image]::FromFile($env:SXZ_IMG_SRC);',
        '$img.Save($env:SXZ_IMG_DST, [System.Drawing.Imaging.ImageFormat]::Png);',
        '$img.Dispose();',
      ].join(' ');
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
        stdio: 'pipe',
        timeout: 15_000,
        env: {
          ...process.env,
          SXZ_IMG_SRC: path.resolve(filePath),
          SXZ_IMG_DST: tmpPng,
        },
      });
    } else if (process.platform === 'darwin') {
      execFileSync('sips', ['-s', 'format', 'png', filePath, '--out', tmpPng], {
        stdio: 'pipe',
        timeout: 15_000,
      });
    } else {
      throw new Error(`Unsupported image format on ${process.platform}: ${filePath}`);
    }
    return decodePng(fs.readFileSync(tmpPng));
  } finally {
    try { fs.unlinkSync(tmpPng); } catch { /* ignore */ }
  }
}

export function loadImage(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 8 && buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71) {
    return decodePng(buf);
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    try {
      return decodeJpegBaseline(buf);
    } catch {
      return decodeViaOsFallback(filePath);
    }
  }
  return decodeViaOsFallback(filePath);
}

export function savePng(filePath, img, opts = {}) {
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  const pngBuf = encodePng(img.width, img.height, img.data, opts);
  fs.writeFileSync(filePath, pngBuf);
}

export function compositeOnWhite(img) {
  const { width, height, data } = img;
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    const inv = 1 - a;
    out[i] = Math.round(data[i] * a + 255 * inv);
    out[i + 1] = Math.round(data[i + 1] * a + 255 * inv);
    out[i + 2] = Math.round(data[i + 2] * a + 255 * inv);
    out[i + 3] = 255;
  }
  return { width, height, data: out };
}

// ============================================================================
// 3. Embedded 5x7 Pixel Font & RasterCanvas 2D Drawing
// ============================================================================

const FONT_5X7 = {
  ' ': [0, 0, 0, 0, 0, 0, 0],
  '!': [4, 4, 4, 4, 4, 0, 4],
  '"': [10, 10, 0, 0, 0, 0, 0],
  '#': [10, 31, 10, 10, 31, 10, 0],
  '%': [25, 26, 4, 4, 11, 19, 0],
  '&': [12, 18, 20, 8, 21, 18, 13],
  "'": [4, 4, 0, 0, 0, 0, 0],
  '(': [2, 4, 8, 8, 8, 4, 2],
  ')': [8, 4, 2, 2, 2, 4, 8],
  '*': [0, 4, 21, 14, 21, 4, 0],
  '+': [0, 4, 4, 31, 4, 4, 0],
  ',': [0, 0, 0, 0, 0, 4, 8],
  '-': [0, 0, 0, 31, 0, 0, 0],
  '.': [0, 0, 0, 0, 0, 12, 12],
  '/': [1, 2, 2, 4, 8, 8, 16],
  '0': [14, 17, 19, 21, 25, 17, 14],
  '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 6, 8, 16, 31],
  '3': [31, 2, 4, 2, 1, 17, 14],
  '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [6, 8, 16, 30, 17, 17, 14],
  '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 2, 12],
  ':': [0, 12, 12, 0, 12, 12, 0],
  ';': [0, 12, 12, 0, 12, 4, 8],
  '<': [2, 4, 8, 16, 8, 4, 2],
  '=': [0, 0, 31, 0, 31, 0, 0],
  '>': [8, 4, 2, 1, 2, 4, 8],
  '?': [14, 17, 1, 2, 4, 0, 4],
  '@': [14, 17, 23, 21, 23, 16, 14],
  'A': [14, 17, 17, 31, 17, 17, 17],
  'B': [30, 17, 17, 30, 17, 17, 30],
  'C': [14, 17, 16, 16, 16, 17, 14],
  'D': [28, 18, 17, 17, 17, 18, 28],
  'E': [31, 16, 16, 30, 16, 16, 31],
  'F': [31, 16, 16, 30, 16, 16, 16],
  'G': [14, 17, 16, 23, 17, 17, 15],
  'H': [17, 17, 17, 31, 17, 17, 17],
  'I': [14, 4, 4, 4, 4, 4, 14],
  'J': [7, 2, 2, 2, 2, 18, 12],
  'K': [17, 18, 20, 24, 20, 18, 17],
  'L': [16, 16, 16, 16, 16, 16, 31],
  'M': [17, 27, 21, 21, 17, 17, 17],
  'N': [17, 25, 21, 19, 17, 17, 17],
  'O': [14, 17, 17, 17, 17, 17, 14],
  'P': [30, 17, 17, 30, 16, 16, 16],
  'Q': [14, 17, 17, 17, 21, 18, 13],
  'R': [30, 17, 17, 30, 20, 18, 17],
  'S': [15, 16, 16, 14, 1, 1, 30],
  'T': [31, 4, 4, 4, 4, 4, 4],
  'U': [17, 17, 17, 17, 17, 17, 14],
  'V': [17, 17, 17, 17, 17, 10, 4],
  'W': [17, 17, 17, 21, 21, 27, 17],
  'X': [17, 17, 10, 4, 10, 17, 17],
  'Y': [17, 17, 10, 4, 4, 4, 4],
  'Z': [31, 1, 2, 4, 8, 16, 31],
  '[': [14, 8, 8, 8, 8, 8, 14],
  ']': [14, 2, 2, 2, 2, 2, 14],
  '_': [0, 0, 0, 0, 0, 0, 31],
  '|': [4, 4, 4, 4, 4, 4, 4],
  'a': [0, 0, 14, 1, 15, 17, 15],
  'b': [16, 16, 22, 25, 17, 17, 30],
  'c': [0, 0, 14, 16, 16, 17, 14],
  'd': [1, 1, 13, 19, 17, 17, 15],
  'e': [0, 0, 14, 17, 31, 16, 14],
  'f': [6, 9, 8, 28, 8, 8, 8],
  'g': [0, 15, 17, 15, 1, 17, 14],
  'h': [16, 16, 22, 25, 17, 17, 17],
  'i': [4, 0, 12, 4, 4, 4, 14],
  'j': [2, 0, 6, 2, 2, 18, 12],
  'k': [16, 16, 18, 20, 24, 20, 18],
  'l': [12, 4, 4, 4, 4, 4, 14],
  'm': [0, 0, 26, 21, 21, 21, 17],
  'n': [0, 0, 22, 25, 17, 17, 17],
  'o': [0, 0, 14, 17, 17, 17, 14],
  'p': [0, 0, 30, 17, 30, 16, 16],
  'q': [0, 0, 13, 19, 15, 1, 1],
  'r': [0, 0, 22, 25, 16, 16, 16],
  's': [0, 0, 15, 16, 14, 1, 30],
  't': [8, 8, 28, 8, 8, 9, 6],
  'u': [0, 0, 17, 17, 17, 19, 13],
  'v': [0, 0, 17, 17, 17, 10, 4],
  'w': [0, 0, 17, 17, 21, 21, 10],
  'x': [0, 0, 17, 10, 4, 10, 17],
  'y': [0, 0, 17, 17, 15, 1, 14],
  'z': [0, 0, 31, 2, 4, 8, 31],
};

export class RasterCanvas {
  constructor(width, height, fillRgba = [255, 255, 255, 255]) {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.data = new Uint8Array(this.width * this.height * 4);
    const [r, g, b, a = 255] = fillRgba;
    for (let i = 0; i < this.data.length; i += 4) {
      this.data[i] = r;
      this.data[i + 1] = g;
      this.data[i + 2] = b;
      this.data[i + 3] = a;
    }
  }

  static fromImage(img) {
    const c = Object.create(RasterCanvas.prototype);
    c.width = img.width;
    c.height = img.height;
    c.data = new Uint8Array(img.data);
    return c;
  }

  clone() {
    return RasterCanvas.fromImage(this);
  }

  setPixel(x, y, color) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return;
    const o = (iy * this.width + ix) * 4;
    const a = color.length >= 4 ? color[3] : 255;
    if (a >= 255) {
      this.data[o] = color[0];
      this.data[o + 1] = color[1];
      this.data[o + 2] = color[2];
      this.data[o + 3] = 255;
    } else if (a > 0) {
      const f = a / 255;
      const inv = 1 - f;
      this.data[o] = Math.round(color[0] * f + this.data[o] * inv);
      this.data[o + 1] = Math.round(color[1] * f + this.data[o + 1] * inv);
      this.data[o + 2] = Math.round(color[2] * f + this.data[o + 2] * inv);
      this.data[o + 3] = 255;
    }
  }

  fillRect(x0, y0, x1, y1, color) {
    const ix0 = Math.max(0, Math.round(Math.min(x0, x1)));
    const iy0 = Math.max(0, Math.round(Math.min(y0, y1)));
    const ix1 = Math.min(this.width, Math.round(Math.max(x0, x1)));
    const iy1 = Math.min(this.height, Math.round(Math.max(y0, y1)));
    const a = color.length >= 4 ? color[3] : 255;
    if (a >= 255) {
      for (let y = iy0; y < iy1; y++) {
        let o = (y * this.width + ix0) * 4;
        for (let x = ix0; x < ix1; x++, o += 4) {
          this.data[o] = color[0];
          this.data[o + 1] = color[1];
          this.data[o + 2] = color[2];
          this.data[o + 3] = 255;
        }
      }
    } else {
      for (let y = iy0; y < iy1; y++) {
        for (let x = ix0; x < ix1; x++) this.setPixel(x, y, color);
      }
    }
  }

  strokeRect(x0, y0, x1, y1, color, width = 1) {
    const t = Math.max(1, Math.round(width));
    this.fillRect(x0, y0, x1 + 1, y0 + t, color);
    this.fillRect(x0, y1 - t + 1, x1 + 1, y1 + 1, color);
    this.fillRect(x0, y0, x0 + t, y1 + 1, color);
    this.fillRect(x1 - t + 1, y0, x1 + 1, y1 + 1, color);
  }

  drawLine(x0, y0, x1, y1, color, width = 1) {
    let ix0 = Math.round(x0), iy0 = Math.round(y0);
    const ix1 = Math.round(x1), iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const dy = -Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx + dy;
    const r = Math.floor(Math.max(1, width) / 2);

    while (true) {
      if (width <= 1) {
        this.setPixel(ix0, iy0, color);
      } else {
        for (let oy = -r; oy <= r; oy++) {
          for (let ox = -r; ox <= r; ox++) {
            this.setPixel(ix0 + ox, iy0 + oy, color);
          }
        }
      }
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; ix0 += sx; }
      if (e2 <= dx) { err += dx; iy0 += sy; }
    }
  }

  drawEllipseOutline(x0, y0, x1, y1, color, width = 1) {
    const cx = 0.5 * (x0 + x1);
    const cy = 0.5 * (y0 + y1);
    const rx = Math.max(1, Math.abs(x1 - x0) * 0.5);
    const ry = Math.max(1, Math.abs(y1 - y0) * 0.5);
    const steps = Math.max(64, Math.ceil(Math.PI * (rx + ry)));
    let px = cx + rx;
    let py = cy;
    for (let i = 1; i <= steps; i++) {
      const th = (2 * Math.PI * i) / steps;
      const nx = cx + rx * Math.cos(th);
      const ny = cy + ry * Math.sin(th);
      this.drawLine(px, py, nx, ny, color, width);
      px = nx; py = ny;
    }
  }

  fillEllipse(x0, y0, x1, y1, color) {
    const cx = 0.5 * (x0 + x1);
    const cy = 0.5 * (y0 + y1);
    const rx = Math.max(0.5, Math.abs(x1 - x0) * 0.5);
    const ry = Math.max(0.5, Math.abs(y1 - y0) * 0.5);
    const iy0 = Math.max(0, Math.floor(Math.min(y0, y1)));
    const iy1 = Math.min(this.height - 1, Math.ceil(Math.max(y0, y1)));
    const ix0 = Math.max(0, Math.floor(Math.min(x0, x1)));
    const ix1 = Math.min(this.width - 1, Math.ceil(Math.max(x0, x1)));
    for (let y = iy0; y <= iy1; y++) {
      const dy = (y - cy) / ry;
      const dy2 = dy * dy;
      if (dy2 > 1) continue;
      for (let x = ix0; x <= ix1; x++) {
        const dx = (x - cx) / rx;
        if (dx * dx + dy2 <= 1) this.setPixel(x, y, color);
      }
    }
  }

  fillPolygon(points, color) {
    if (points.length < 3) return;
    let minY = Infinity, maxY = -Infinity;
    for (const [, y] of points) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const iy0 = Math.max(0, Math.floor(minY));
    const iy1 = Math.min(this.height - 1, Math.ceil(maxY));
    const n = points.length;
    for (let y = iy0; y <= iy1; y++) {
      const scanY = y + 0.5;
      const xs = [];
      for (let i = 0; i < n; i++) {
        const [x1, y1] = points[i];
        const [x2, y2] = points[(i + 1) % n];
        if ((y1 <= scanY && y2 > scanY) || (y2 <= scanY && y1 > scanY)) {
          const t = (scanY - y1) / (y2 - y1);
          xs.push(x1 + t * (x2 - x1));
        }
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const lx = Math.max(0, Math.ceil(xs[i]));
        const rx = Math.min(this.width - 1, Math.floor(xs[i + 1]));
        for (let x = lx; x <= rx; x++) this.setPixel(x, y, color);
      }
    }
  }

  drawText(x, y, text, color = [20, 20, 20], scale = 1, bgColor = null) {
    const str = String(text);
    const s = Math.max(1, Math.round(scale));
    const charW = 6 * s;
    const charH = 7 * s;
    if (bgColor) {
      this.fillRect(x - 2, y - 1, x + str.length * charW + 1, y + charH + 2, bgColor);
    }
    let cx = Math.round(x);
    const cy = Math.round(y);
    for (let idx = 0; idx < str.length; idx++) {
      const ch = str[idx];
      const glyph = FONT_5X7[ch] || FONT_5X7[ch.toUpperCase()] || FONT_5X7[' '];
      for (let row = 0; row < 7; row++) {
        const bits = glyph[row];
        if (!bits) continue;
        for (let col = 0; col < 5; col++) {
          if ((bits >>> (4 - col)) & 1) {
            if (s === 1) {
              this.setPixel(cx + col, cy + row, color);
            } else {
              this.fillRect(cx + col * s, cy + row * s, cx + (col + 1) * s, cy + (row + 1) * s, color);
            }
          }
        }
      }
      cx += charW;
    }
  }

  paste(src, dx, dy) {
    const ix0 = Math.round(dx);
    const iy0 = Math.round(dy);
    const sw = src.width, sh = src.height;
    const sdata = src.data;
    const dw = this.width, dh = this.height;
    const ddata = this.data;

    const sxStart = Math.max(0, -ix0);
    const syStart = Math.max(0, -iy0);
    const sxEnd = Math.min(sw, dw - ix0);
    const syEnd = Math.min(sh, dh - iy0);

    for (let sy = syStart; sy < syEnd; sy++) {
      const dyRow = (iy0 + sy) * dw;
      const syRow = sy * sw;
      for (let sx = sxStart; sx < sxEnd; sx++) {
        const si = (syRow + sx) * 4;
        const di = (dyRow + ix0 + sx) * 4;
        const a = sdata[si + 3];
        if (a === 255) {
          ddata[di] = sdata[si];
          ddata[di + 1] = sdata[si + 1];
          ddata[di + 2] = sdata[si + 2];
          ddata[di + 3] = 255;
        } else if (a > 0) {
          const f = a / 255;
          const inv = 1 - f;
          ddata[di] = Math.round(sdata[si] * f + ddata[di] * inv);
          ddata[di + 1] = Math.round(sdata[si + 1] * f + ddata[di + 1] * inv);
          ddata[di + 2] = Math.round(sdata[si + 2] * f + ddata[di + 2] * inv);
          ddata[di + 3] = 255;
        }
      }
    }
  }

  crop(x0, y0, x1, y1) {
    const cx0 = Math.max(0, Math.min(this.width, Math.round(x0)));
    const cy0 = Math.max(0, Math.min(this.height, Math.round(y0)));
    const cx1 = Math.max(cx0 + 1, Math.min(this.width, Math.round(x1)));
    const cy1 = Math.max(cy0 + 1, Math.min(this.height, Math.round(y1)));
    const nw = cx1 - cx0;
    const nh = cy1 - cy0;
    const out = new Uint8Array(nw * nh * 4);
    for (let y = 0; y < nh; y++) {
      const srcOff = ((cy0 + y) * this.width + cx0) * 4;
      const dstOff = y * nw * 4;
      out.set(this.data.subarray(srcOff, srcOff + nw * 4), dstOff);
    }
    return RasterCanvas.fromImage({ width: nw, height: nh, data: out });
  }

  resize(newW, newH) {
    const nw = Math.max(1, Math.round(newW));
    const nh = Math.max(1, Math.round(newH));
    if (nw === this.width && nh === this.height) return this.clone();
    const out = new Uint8Array(nw * nh * 4);
    const sw = this.width, sh = this.height;
    const src = this.data;
    const scaleX = sw / nw;
    const scaleY = sh / nh;

    if (scaleX > 1.8 || scaleY > 1.8) {
      // Area/box average for crisp alias-free downscaling
      for (let dy = 0; dy < nh; dy++) {
        const sy0 = dy * scaleY;
        const sy1 = Math.min(sh, (dy + 1) * scaleY);
        const iy0 = Math.floor(sy0);
        const iy1 = Math.max(iy0 + 1, Math.ceil(sy1));
        for (let dx = 0; dx < nw; dx++) {
          const sx0 = dx * scaleX;
          const sx1 = Math.min(sw, (dx + 1) * scaleX);
          const ix0 = Math.floor(sx0);
          const ix1 = Math.max(ix0 + 1, Math.ceil(sx1));
          let r = 0, g = 0, b = 0, a = 0, wSum = 0;
          for (let y = iy0; y < iy1; y++) {
            const wy = Math.min(y + 1, sy1) - Math.max(y, sy0);
            if (wy <= 0) continue;
            const rowOff = y * sw;
            for (let x = ix0; x < ix1; x++) {
              const wx = Math.min(x + 1, sx1) - Math.max(x, sx0);
              const w = wx * wy;
              if (w <= 0) continue;
              const o = (rowOff + x) * 4;
              r += src[o] * w;
              g += src[o + 1] * w;
              b += src[o + 2] * w;
              a += src[o + 3] * w;
              wSum += w;
            }
          }
          const inv = wSum > 0 ? 1 / wSum : 1;
          const di = (dy * nw + dx) * 4;
          out[di] = Math.round(r * inv);
          out[di + 1] = Math.round(g * inv);
          out[di + 2] = Math.round(b * inv);
          out[di + 3] = Math.round(a * inv);
        }
      }
    } else {
      // Bilinear interpolation
      for (let dy = 0; dy < nh; dy++) {
        const sy = (dy + 0.5) * scaleY - 0.5;
        const y0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)));
        const y1 = Math.min(sh - 1, y0 + 1);
        const fy = Math.max(0, Math.min(1, sy - y0));
        const ify = 1 - fy;
        for (let dx = 0; dx < nw; dx++) {
          const sx = (dx + 0.5) * scaleX - 0.5;
          const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)));
          const x1 = Math.min(sw - 1, x0 + 1);
          const fx = Math.max(0, Math.min(1, sx - x0));
          const ifx = 1 - fx;

          const o00 = (y0 * sw + x0) * 4;
          const o10 = (y0 * sw + x1) * 4;
          const o01 = (y1 * sw + x0) * 4;
          const o11 = (y1 * sw + x1) * 4;
          const w00 = ifx * ify, w10 = fx * ify, w01 = ifx * fy, w11 = fx * fy;
          const di = (dy * nw + dx) * 4;
          for (let c = 0; c < 4; c++) {
            out[di + c] = Math.round(src[o00 + c] * w00 + src[o10 + c] * w10 + src[o01 + c] * w01 + src[o11 + c] * w11);
          }
        }
      }
    }
    return RasterCanvas.fromImage({ width: nw, height: nh, data: out });
  }
}

export function resizeMaskNearest(mask, sw, sh, nw, nh) {
  const out = new Uint8Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(sh - 1, Math.floor(((y + 0.5) * sh) / nh));
    const sRow = sy * sw;
    const dRow = y * nw;
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(sw - 1, Math.floor(((x + 0.5) * sw) / nw));
      out[dRow + x] = mask[sRow + sx];
    }
  }
  return out;
}

export function cropMask(mask, w, x0, y0, x1, y1) {
  const nw = x1 - x0;
  const nh = y1 - y0;
  const out = new Uint8Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    const srcOff = (y0 + y) * w + x0;
    out.set(mask.subarray(srcOff, srcOff + nw), y * nw);
  }
  return out;
}

// ============================================================================
// 4. CIE Lab Color Science (True CIELAB + OpenCV-compatible [0..255] Lab)
// ============================================================================

const SRGB_TO_LIN = (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    lut[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }
  return lut;
})();

function labF(t) {
  return t > 0.008856451679035631 ? Math.cbrt(t) : 7.787037037037037 * t + 16 / 116;
}

export function rgbToTrueLab(r, g, b) {
  const rl = SRGB_TO_LIN[r & 255];
  const gl = SRGB_TO_LIN[g & 255];
  const bl = SRGB_TO_LIN[b & 255];
  // D65 sRGB -> XYZ
  const X = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047;
  const Y = 0.2126729 * rl + 0.7151522 * gl + 0.0721750 * bl;
  const Z = (0.0193339 * rl + 0.1191920 * gl + 0.9503041 * bl) / 1.08883;
  const fx = labF(X);
  const fy = labF(Y);
  const fz = labF(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function rgbToCvLab(r, g, b) {
  const [L, a, bb] = rgbToTrueLab(r, g, b);
  return [L * 2.55, a + 128, bb + 128];
}

export function computeCvLabField(rgba, w, h) {
  const n = w * h;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const rl = SRGB_TO_LIN[rgba[o]];
    const gl = SRGB_TO_LIN[rgba[o + 1]];
    const bl = SRGB_TO_LIN[rgba[o + 2]];
    const X = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047;
    const Y = 0.2126729 * rl + 0.7151522 * gl + 0.0721750 * bl;
    const Z = (0.0193339 * rl + 0.1191920 * gl + 0.9503041 * bl) / 1.08883;
    const fx = labF(X);
    const fy = labF(Y);
    const fz = labF(Z);
    const lo = i * 3;
    out[lo] = (116 * fy - 16) * 2.55;
    out[lo + 1] = 500 * (fx - fy) + 128;
    out[lo + 2] = 200 * (fy - fz) + 128;
  }
  return out;
}

export function rgbToHex(r, g, b) {
  const to2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${to2(r)}${to2(g)}${to2(b)}`;
}

// ============================================================================
// 5. Morphology, Connected Components, Border-Seeded Foreground Segmentation
// ============================================================================

export function medianOf(arr) {
  if (arr.length === 0) return 0;
  const s = Float64Array.from(arr).sort();
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : 0.5 * (s[mid - 1] + s[mid]);
}

export function percentileOf(arr, pct) {
  if (arr.length === 0) return 0;
  const s = Float64Array.from(arr).sort();
  const idx = Math.max(0, Math.min(s.length - 1, (pct / 100) * (s.length - 1)));
  const lo = Math.floor(idx);
  const hi = Math.min(s.length - 1, lo + 1);
  return s[lo] + (s[hi] - s[lo]) * (idx - lo);
}

export function labelConnectedComponents(mask, w, h, connectivity = 4) {
  const n = w * h;
  const labels = new Int32Array(n);
  const counts = [0]; // 1-indexed component sizes
  const queue = new Int32Array(n);
  let curLabel = 0;

  for (let i = 0; i < n; i++) {
    if (!mask[i] || labels[i] !== 0) continue;
    curLabel++;
    let head = 0, tail = 0;
    queue[tail++] = i;
    labels[i] = curLabel;
    let area = 0;

    while (head < tail) {
      const idx = queue[head++];
      area++;
      const x = idx % w;
      const y = (idx - x) / w;

      if (x > 0 && mask[idx - 1] && !labels[idx - 1]) { labels[idx - 1] = curLabel; queue[tail++] = idx - 1; }
      if (x + 1 < w && mask[idx + 1] && !labels[idx + 1]) { labels[idx + 1] = curLabel; queue[tail++] = idx + 1; }
      if (y > 0 && mask[idx - w] && !labels[idx - w]) { labels[idx - w] = curLabel; queue[tail++] = idx - w; }
      if (y + 1 < h && mask[idx + w] && !labels[idx + w]) { labels[idx + w] = curLabel; queue[tail++] = idx + w; }

      if (connectivity === 8) {
        if (x > 0 && y > 0 && mask[idx - w - 1] && !labels[idx - w - 1]) { labels[idx - w - 1] = curLabel; queue[tail++] = idx - w - 1; }
        if (x + 1 < w && y > 0 && mask[idx - w + 1] && !labels[idx - w + 1]) { labels[idx - w + 1] = curLabel; queue[tail++] = idx - w + 1; }
        if (x > 0 && y + 1 < h && mask[idx + w - 1] && !labels[idx + w - 1]) { labels[idx + w - 1] = curLabel; queue[tail++] = idx + w - 1; }
        if (x + 1 < w && y + 1 < h && mask[idx + w + 1] && !labels[idx + w + 1]) { labels[idx + w + 1] = curLabel; queue[tail++] = idx + w + 1; }
      }
    }
    counts.push(area);
  }
  return { labels, counts, numComponents: curLabel };
}

export function binaryFillHoles(mask, w, h) {
  const n = w * h;
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;

  const trySeed = (idx) => {
    if (!mask[idx] && !visited[idx]) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    trySeed(x);
    trySeed((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    trySeed(y * w);
    trySeed(y * w + w - 1);
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0 && !mask[idx - 1] && !visited[idx - 1]) { visited[idx - 1] = 1; queue[tail++] = idx - 1; }
    if (x + 1 < w && !mask[idx + 1] && !visited[idx + 1]) { visited[idx + 1] = 1; queue[tail++] = idx + 1; }
    if (y > 0 && !mask[idx - w] && !visited[idx - w]) { visited[idx - w] = 1; queue[tail++] = idx - w; }
    if (y + 1 < h && !mask[idx + w] && !visited[idx + w]) { visited[idx + w] = 1; queue[tail++] = idx + w; }
  }

  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = visited[i] ? 0 : 1;
  return out;
}

export function erodeMask(mask, w, h, radius = 1) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      let ok = true;
      for (let oy = -radius; oy <= radius && ok; oy++) {
        const ny = y + oy;
        if (ny < 0 || ny >= h) { ok = false; break; }
        const row = ny * w;
        for (let ox = -radius; ox <= radius; ox++) {
          const nx = x + ox;
          if (nx < 0 || nx >= w || !mask[row + nx]) { ok = false; break; }
        }
      }
      if (ok) out[y * w + x] = 1;
    }
  }
  return out;
}

export function dilateMask(mask, w, h, radius = 1) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(h - 1, y + radius);
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      for (let ny = y0; ny <= y1; ny++) {
        const row = ny * w;
        for (let nx = x0; nx <= x1; nx++) out[row + nx] = 1;
      }
    }
  }
  return out;
}

export function extractMaskOutline(mask, w, h) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (!mask[row + x]) continue;
      const interior =
        x > 0 && x + 1 < w && y > 0 && y + 1 < h &&
        mask[row + x - 1] && mask[row + x + 1] &&
        mask[row - w + x] && mask[row + w + x];
      if (!interior) out[row + x] = 1;
    }
  }
  return out;
}

/**
 * Border-seeded CIE Lab floodfill foreground mask.
 * Bright/white interior windows/snow/skulls never become holes!
 */
export function detectForegroundMask(rgba, w, h, { distThresh = 16.0, stripShadow = false } = {}) {
  const lab = computeCvLabField(rgba, w, h);
  const m = Math.max(2, Math.min(10, Math.floor(h / 16), Math.floor(w / 16)));
  const bL = [], bA = [], bB = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (y < m || y >= h - m || x < m || x >= w - m) {
        const lo = (y * w + x) * 3;
        bL.push(lab[lo]);
        bA.push(lab[lo + 1]);
        bB.push(lab[lo + 2]);
      }
    }
  }

  const bgL = medianOf(bL);
  const bgA = medianOf(bA);
  const bgB = medianOf(bB);
  const madL = medianOf(bL.map((v) => Math.abs(v - bgL)));
  const madA = medianOf(bA.map((v) => Math.abs(v - bgA)));
  const madB = medianOf(bB.map((v) => Math.abs(v - bgB)));
  const madNorm = Math.hypot(madL, madA, madB);
  const adaptiveThresh = Math.max(distThresh, madNorm * 3.5 + 8.0);
  const threshSq = adaptiveThresh * adaptiveThresh;

  const n = w * h;
  const isBgCandidate = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const lo = i * 3;
    const dL = lab[lo] - bgL;
    const dA = lab[lo + 1] - bgA;
    const dB = lab[lo + 2] - bgB;
    let bg = (dL * dL + dA * dA + dB * dB) <= threshSq;
    if (!bg && stripShadow) {
      const chroma = Math.hypot(dA, dB);
      const lightDrop = bgL - lab[lo];
      if (chroma < 8.0 && lightDrop > 0 && lightDrop < 32.0) bg = true;
    }
    if (bg) isBgCandidate[i] = 1;
  }

  // Floodfill ONLY background connected to outer border
  const exteriorBg = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  const seed = (idx) => {
    if (isBgCandidate[idx] && !exteriorBg[idx]) {
      exteriorBg[idx] = 1;
      queue[tail++] = idx;
    }
  };
  for (let x = 0; x < w; x++) {
    seed(x);
    seed((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    seed(y * w);
    seed(y * w + w - 1);
  }
  let anyExterior = tail > 0;
  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0 && isBgCandidate[idx - 1] && !exteriorBg[idx - 1]) { exteriorBg[idx - 1] = 1; queue[tail++] = idx - 1; }
    if (x + 1 < w && isBgCandidate[idx + 1] && !exteriorBg[idx + 1]) { exteriorBg[idx + 1] = 1; queue[tail++] = idx + 1; }
    if (y > 0 && isBgCandidate[idx - w] && !exteriorBg[idx - w]) { exteriorBg[idx - w] = 1; queue[tail++] = idx - w; }
    if (y + 1 < h && isBgCandidate[idx + w] && !exteriorBg[idx + w]) { exteriorBg[idx + w] = 1; queue[tail++] = idx + w; }
  }

  const mask = new Uint8Array(n);
  if (anyExterior) {
    for (let i = 0; i < n; i++) mask[i] = exteriorBg[i] ? 0 : 1;
  } else {
    for (let i = 0; i < n; i++) mask[i] = isBgCandidate[i] ? 0 : 1;
  }

  // Remove tiny specks while keeping meaningful detached details
  const { labels, counts, numComponents } = labelConnectedComponents(mask, w, h, 4);
  if (numComponents > 0) {
    let maxArea = 0;
    for (let c = 1; c <= numComponents; c++) if (counts[c] > maxArea) maxArea = counts[c];
    const minKeep = Math.max(120, Math.floor(maxArea * 0.008));
    for (let i = 0; i < n; i++) {
      const lbl = labels[i];
      mask[i] = lbl > 0 && counts[lbl] >= minKeep ? 1 : 0;
    }
  }

  return binaryFillHoles(mask, w, h);
}

export function extractForegroundMaskFromRgba(img, distThresh = 16.0, { stripShadow = false } = {}) {
  const { width, height, data } = img;
  let minAlpha = 255;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < minAlpha) {
      minAlpha = data[i];
      if (minAlpha < 245) break;
    }
  }
  if (minAlpha < 245) {
    const raw = new Uint8Array(width * height);
    for (let i = 0; i < raw.length; i++) raw[i] = data[i * 4 + 3] > 20 ? 1 : 0;
    return binaryFillHoles(raw, width, height);
  }
  return detectForegroundMask(data, width, height, { distThresh, stripShadow });
}

export function computeMaskAndHoleRatio(img) {
  const solid = extractForegroundMaskFromRgba(img, 16.0);
  const filled = binaryFillHoles(solid, img.width, img.height);
  let area = 0, holes = 0;
  for (let i = 0; i < solid.length; i++) {
    if (filled[i]) {
      area++;
      if (!solid[i]) holes++;
    }
  }
  return { mask: solid, holeRatio: Number((holes / Math.max(1, area)).toFixed(5)) };
}

export function stripBottomCaptionComponents(mask, w, h, bottomBandFrac = 0.18) {
  const { labels, counts, numComponents } = labelConnectedComponents(mask, w, h, 4);
  if (numComponents <= 1) return mask;

  let mainLabel = 1, mainArea = counts[1];
  for (let c = 2; c <= numComponents; c++) {
    if (counts[c] > mainArea) { mainArea = counts[c]; mainLabel = c; }
  }

  const minY = new Int32Array(numComponents + 1).fill(h);
  const maxY = new Int32Array(numComponents + 1).fill(-1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const lbl = labels[row + x];
      if (lbl > 0) {
        if (y < minY[lbl]) minY[lbl] = y;
        if (y > maxY[lbl]) maxY[lbl] = y;
      }
    }
  }

  const bandY = Math.floor(h * (1 - bottomBandFrac));
  const keep = new Uint8Array(numComponents + 1);
  for (let lbl = 1; lbl <= numComponents; lbl++) {
    const compH = maxY[lbl] - minY[lbl] + 1;
    const compArea = counts[lbl];
    const isSmallBottomText =
      lbl !== mainLabel &&
      minY[lbl] >= bandY &&
      compH <= Math.max(28, Math.floor(h * 0.09)) &&
      compArea < Math.max(4000, Math.floor(mainArea * 0.06));
    keep[lbl] = isSmallBottomText ? 0 : 1;
  }

  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) {
    const lbl = labels[i];
    if (lbl > 0 && keep[lbl]) out[i] = 1;
  }
  return out;
}

export function findTightBbox(mask, w, h, pad = 6) {
  let xMin = w, yMin = h, xMax = -1, yMax = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (mask[row + x]) {
        if (x < xMin) xMin = x;
        if (x > xMax) xMax = x;
        if (y < yMin) yMin = y;
        if (y > yMax) yMax = y;
      }
    }
  }
  if (xMax < 0) return [0, 0, w, h];
  return [
    Math.max(0, xMin - pad),
    Math.max(0, yMin - pad),
    Math.min(w, xMax + 1 + pad),
    Math.min(h, yMax + 1 + pad),
  ];
}

// ============================================================================
// 6. Architectural Metrology (Datum, Profile, Tiers, Slopes, Symmetry, Top)
// ============================================================================

export function getMaskExtents(mask, w, h) {
  let xMin = w, yMin = h, xMax = -1, yMax = -1, count = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (mask[row + x]) {
        count++;
        if (x < xMin) xMin = x;
        if (x > xMax) xMax = x;
        if (y < yMin) yMin = y;
        if (y > yMax) yMax = y;
      }
    }
  }
  return { xMin, yMin, xMax, yMax, count };
}

function getRowSpan(mask, w, y) {
  const row = y * w;
  let left = -1, right = -1;
  for (let x = 0; x < w; x++) {
    if (mask[row + x]) { left = x; break; }
  }
  if (left < 0) return null;
  for (let x = w - 1; x >= left; x--) {
    if (mask[row + x]) { right = x; break; }
  }
  return [left, right];
}

export function detectElevationDatum(mask, w, h, mode = 'auto') {
  const ext = getMaskExtents(mask, w, h);
  if (ext.count === 0) {
    return { datum_type: 'ground', datum_y: h - 1, top_y: 0, bottom_y: h - 1, ref_width_px: w };
  }
  const topY = ext.yMin;
  const bottomY = ext.yMax;
  const silH = Math.max(1, bottomY - topY + 1);

  const rowW = new Float32Array(h);
  let maxW = 0;
  let argMaxW = bottomY;
  for (let y = topY; y <= bottomY; y++) {
    const sp = getRowSpan(mask, w, y);
    if (sp && (sp[1] - sp[0] + 1) > 4) {
      const rw = sp[1] - sp[0] + 1;
      rowW[y] = rw;
      if (rw > maxW) { maxW = rw; argMaxW = y; }
    }
  }
  if (maxW <= 0) maxW = ext.xMax - ext.xMin + 1;

  let lowestWidestY = bottomY;
  const thresh = maxW * 0.96;
  for (let y = bottomY; y >= topY; y--) {
    if (rowW[y] >= thresh) { lowestWidestY = y; break; }
  }
  const widestFracFromBottom = (bottomY - lowestWidestY) / silH;

  if (mode === 'ground' || (mode === 'auto' && widestFracFromBottom <= 0.22)) {
    return { datum_type: 'ground', datum_y: bottomY, top_y: topY, bottom_y: bottomY, ref_width_px: maxW };
  }
  return { datum_type: 'floating_rim', datum_y: argMaxW, top_y: topY, bottom_y: bottomY, ref_width_px: maxW };
}

export function extractHeightProfile(mask, w, topY, bottomY, datumY, cxPx, pxPerU, numSlices = 20) {
  const silH = Math.max(1, bottomY - topY + 1);
  const slices = [];
  for (let k = 0; k < numSlices; k++) {
    const yFrac = (k + 0.5) / numSlices;
    const py = Math.max(topY, Math.min(bottomY, Math.round(bottomY - yFrac * (silH - 1))));
    const sp = getRowSpan(mask, w, py);
    if (!sp) continue;
    const xMinU = (sp[0] - cxPx) / pxPerU;
    const xMaxU = (sp[1] - cxPx) / pxPerU;
    const widthU = (sp[1] - sp[0] + 1) / pxPerU;
    const centerXU = 0.5 * (xMinU + xMaxU);
    const yU = (datumY - py) / pxPerU;
    slices.push({
      y_frac: Number(yFrac.toFixed(3)),
      y_u: Number(yU.toFixed(3)),
      x_min_u: Number(xMinU.toFixed(3)),
      x_max_u: Number(xMaxU.toFixed(3)),
      width_u: Number(widthU.toFixed(3)),
      center_x_u: Number(centerXU.toFixed(3)),
    });
  }
  return slices;
}

function gaussianFilter1d(arr, sigma) {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kSize = radius * 2 + 1;
  const kernel = new Float64Array(kSize);
  let kSum = 0;
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + radius] = v;
    kSum += v;
  }
  for (let i = 0; i < kSize; i++) kernel[i] /= kSum;

  const n = arr.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = -radius; k <= radius; k++) {
      const idx = Math.max(0, Math.min(n - 1, i + k));
      s += arr[idx] * kernel[k + radius];
    }
    out[i] = s;
  }
  return out;
}

export function detectArchitecturalTiers(mask, w, topY, bottomY, datumY, pxPerU, footprintW) {
  const silH = Math.max(4, bottomY - topY + 1);
  const widths = new Float32Array(silH);
  for (let i = 0; i < silH; i++) {
    const sp = getRowSpan(mask, w, bottomY - i);
    if (sp && sp[1] > sp[0]) widths[i] = (sp[1] - sp[0] + 1) / pxPerU;
  }

  const sigma = Math.max(1.0, Math.min(3.0, silH / 100.0));
  const smoothW = gaussianFilter1d(widths, sigma);

  const win = Math.max(4, Math.round(silH * 0.045));
  const halfWin = Math.max(2, Math.floor(win / 2));
  const dyU = Math.max(1e-4, win / pxPerU);
  const knee = new Float32Array(silH);
  const step = new Float32Array(silH);

  for (let i = win; i < silH - win; i++) {
    const slopeBelow = (smoothW[i] - smoothW[i - win]) / dyU;
    const slopeAbove = (smoothW[i + win] - smoothW[i]) / dyU;
    knee[i] = Math.abs(slopeAbove - slopeBelow);
    const localJump = Math.abs(smoothW[i + halfWin] - smoothW[i - halfWin]);
    const expectedLin = 0.5 * Math.abs(slopeBelow + slopeAbove) * ((2 * halfWin) / pxPerU);
    step[i] = Math.max(0, localJump - expectedLin);
  }

  const margin = Math.max(win + 2, Math.floor(silH * 0.06));
  const kneeThresh = 0.45;
  const stepThresh = Math.max(0.16, footprintW * 0.05);
  const score = new Float32Array(silH);
  for (let i = 0; i < silH; i++) {
    score[i] = Math.max(knee[i] / kneeThresh, step[i] / stepThresh);
  }

  const nmsHalf = Math.max(4, win);
  const candidates = [];
  for (let idx = margin; idx <= silH - margin; idx++) {
    if (score[idx] < 1.0) continue;
    let isMax = true;
    const lo = Math.max(0, idx - nmsHalf);
    const hi = Math.min(silH - 1, idx + nmsHalf);
    for (let j = lo; j <= hi; j++) {
      if (score[j] > score[idx] || (score[j] === score[idx] && j < idx)) {
        isMax = false;
        break;
      }
    }
    if (!isMax) continue;

    const belowArr = widths.subarray(Math.max(0, idx - win * 2), Math.max(1, idx - 1));
    const aboveArr = widths.subarray(Math.min(silH - 1, idx + 2), Math.min(silH, idx + win * 2 + 1));
    const wBelow = medianOf(belowArr);
    const wAbove = medianOf(aboveArr);
    const py = bottomY - idx;
    const yU = (datumY - py) / pxPerU;
    const delta = wAbove - wBelow;

    let hint;
    if (delta > footprintW * 0.04) hint = 'eave_overhang';
    else if (wAbove < footprintW * 0.22 && wBelow >= footprintW * 0.22) hint = 'spire_base';
    else if (Math.abs(delta) < footprintW * 0.08) hint = 'roof_taper';
    else if (idx < silH * 0.35) hint = 'base_to_wall';
    else hint = 'tier_step';

    candidates.push({
      y_u: Number(yU.toFixed(3)),
      py,
      width_below_u: Number(wBelow.toFixed(3)),
      width_above_u: Number(wAbove.toFixed(3)),
      step_delta_u: Number(delta.toFixed(3)),
      hint,
      strength: Number(score[idx].toFixed(2)),
    });
  }

  candidates.sort((a, b) => b.strength - a.strength);
  const kept = [];
  for (const cand of candidates) {
    if (kept.every((k) => Math.abs(cand.y_u - k.y_u) >= 0.22)) {
      kept.push(cand);
    }
    if (kept.length >= 6) break;
  }
  kept.sort((a, b) => a.y_u - b.y_u);
  return kept;
}

// Douglas-Peucker polyline simplification for clean silhouette roof/wall segments
function douglasPeucker(pts, eps) {
  if (pts.length <= 2) return pts;
  const [x1, y1] = pts[0];
  const [x2, y2] = pts[pts.length - 1];
  const dx = x2 - x1;
  const dy = y2 - y1;
  const denom = Math.hypot(dx, dy);

  let maxD = -1, maxIdx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i];
    const d = denom > 1e-6 ? Math.abs(dy * px - dx * py + x2 * y1 - y2 * x1) / denom : Math.hypot(px - x1, py - y1);
    if (d > maxD) { maxD = d; maxIdx = i; }
  }
  if (maxD > eps) {
    const left = douglasPeucker(pts.slice(0, maxIdx + 1), eps);
    const right = douglasPeucker(pts.slice(maxIdx), eps);
    return left.slice(0, -1).concat(right);
  }
  return [pts[0], pts[pts.length - 1]];
}

// Extract left & right silhouette envelope chains + interior coherent Sobel segments
export function detectDominantSlopes(rgba, w, h, mask, pxPerU) {
  const minLen = Math.max(14.0, 0.065 * Math.min(h, w));
  const allSegs = [];

  // 1) Silhouette outer envelope segments (left edge, right edge, top/bottom edges)
  const ext = getMaskExtents(mask, w, h);
  if (ext.count > 0) {
    const leftChain = [];
    const rightChain = [];
    for (let y = ext.yMin; y <= ext.yMax; y++) {
      const sp = getRowSpan(mask, w, y);
      if (sp) {
        leftChain.push([sp[0], y]);
        rightChain.push([sp[1], y]);
      }
    }
    const eps = Math.max(1.8, Math.min(3.5, Math.min(w, h) * 0.008));
    for (const chain of [leftChain, rightChain]) {
      if (chain.length < 4) continue;
      const simp = douglasPeucker(chain, eps);
      for (let i = 0; i + 1 < simp.length; i++) {
        const [x1, y1] = simp[i];
        const [x2, y2] = simp[i + 1];
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.hypot(dx, dy);
        if (len < minLen) continue;
        const ang = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
        if (ang < 8.0 || ang > 82.0) continue;
        allSegs.push({ ang, weight: len * 1.4, seg: [x1, y1, x2, y2] });
      }
    }
  }

  // 2) Interior Sobel coherent edge segments (for interior dormers, roof ridges, beams)
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    gray[i] = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
  }
  const dilated = dilateMask(mask, w, h, 2);
  const edgeBin = new Int8Array(w * h).fill(-1);
  const magThresh = 32;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      if (!dilated[row + x]) continue;
      const gx =
        -gray[row - w + x - 1] + gray[row - w + x + 1]
        - 2 * gray[row + x - 1] + 2 * gray[row + x + 1]
        - gray[row + w + x - 1] + gray[row + w + x + 1];
      const gy =
        -gray[row - w + x - 1] - 2 * gray[row - w + x] - gray[row - w + x + 1]
        + gray[row + w + x - 1] + 2 * gray[row + w + x] + gray[row + w + x + 1];
      const mag = Math.hypot(gx, gy) * 0.25;
      if (mag < magThresh) continue;
      // Tangent direction is perpendicular to gradient: (-gy, gx)
      let tang = (Math.atan2(gx, -gy) * 180) / Math.PI;
      if (tang < 0) tang += 180;
      const elevAng = tang <= 90 ? tang : 180 - tang;
      if (elevAng < 8.0 || elevAng > 82.0) continue;
      edgeBin[row + x] = Math.floor(tang / 10); // 18 coarse direction buckets
    }
  }

  // Group connected same-bucket pixels into fitted line segments
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const b = edgeBin[i];
    if (b < 0 || visited[i]) continue;
    let head = 0, tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    let sumX = 0, sumY = 0, count = 0;
    const ptsX = [], ptsY = [];

    while (head < tail) {
      const idx = queue[head++];
      const x = idx % w;
      const y = (idx - x) / w;
      sumX += x; sumY += y; count++;
      ptsX.push(x); ptsY.push(y);
      for (let oy = -1; oy <= 1; oy++) {
        const ny = y + oy;
        if (ny < 0 || ny >= h) continue;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = x + ox;
          if (nx < 0 || nx >= w) continue;
          const nidx = ny * w + nx;
          if (!visited[nidx] && edgeBin[nidx] >= 0 && Math.abs(edgeBin[nidx] - b) <= 1) {
            visited[nidx] = 1;
            queue[tail++] = nidx;
          }
        }
      }
    }

    if (count < minLen * 0.7) continue;
    const mx = sumX / count, my = sumY / count;
    let sxx = 0, syy = 0, sxy = 0;
    for (let k = 0; k < count; k++) {
      const dx = ptsX[k] - mx;
      const dy = ptsY[k] - my;
      sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
    }
    const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const vx = Math.cos(theta), vy = Math.sin(theta);
    let minT = Infinity, maxT = -Infinity;
    for (let k = 0; k < count; k++) {
      const t = (ptsX[k] - mx) * vx + (ptsY[k] - my) * vy;
      if (t < minT) minT = t;
      if (t > maxT) maxT = t;
    }
    const len = maxT - minT;
    if (len < minLen) continue;
    const ang = (Math.atan2(Math.abs(vy), Math.abs(vx)) * 180) / Math.PI;
    if (ang < 8.0 || ang > 82.0) continue;
    allSegs.push({
      ang,
      weight: len,
      seg: [mx + minT * vx, my + minT * vy, mx + maxT * vx, my + maxT * vy],
    });
  }

  if (allSegs.length === 0) return { slopes: [], visSegs: [] };

  const bins = new Float64Array(31);
  const binAngles = Array.from({ length: 31 }, () => []);
  const binCounts = new Int32Array(31);

  for (const s of allSegs) {
    const b = Math.min(30, Math.max(0, Math.floor(s.ang / 3.0)));
    bins[b] += s.weight;
    binAngles[b].push([s.ang, s.weight]);
    binCounts[b]++;
  }

  const order = Array.from({ length: 31 }, (_, i) => i).sort((a, b) => bins[b] - bins[a]);
  const used = new Set();
  const slopes = [];

  for (const b of order) {
    if (bins[b] <= 0 || used.has(b)) continue;
    const group = [];
    let totalW = 0, totalCnt = 0;
    for (const nb of [b - 1, b, b + 1]) {
      if (nb >= 0 && nb <= 30 && !used.has(nb) && bins[nb] > 0) {
        used.add(nb);
        totalW += bins[nb];
        totalCnt += binCounts[nb];
        for (const item of binAngles[nb]) group.push(item);
      }
    }
    if (group.length === 0) continue;
    let num = 0, den = 0;
    for (const [a, wl] of group) { num += a * wl; den += wl; }
    const meanAng = num / Math.max(1e-6, den);
    const kind = meanAng >= 70.0 ? 'wall_taper' : (meanAng >= 20.0 ? 'roof_pitch' : 'low_slope');
    slopes.push({
      angle_deg: Number(meanAng.toFixed(1)),
      total_length_u: Number((totalW / Math.max(pxPerU, 1.0)).toFixed(2)),
      count: totalCnt,
      kind,
    });
    if (slopes.length >= 5) break;
  }

  const visSegs = [...allSegs].sort((a, b) => b.weight - a.weight).slice(0, 24);
  return { slopes, visSegs };
}

export function computeSymmetryLR(mask, w, h) {
  const ext = getMaskExtents(mask, w, h);
  if (ext.count === 0) return 0;
  const sw = ext.xMax - ext.xMin + 1;
  let inter = 0, union = 0;
  for (let y = ext.yMin; y <= ext.yMax; y++) {
    const row = y * w;
    for (let x = 0; x < sw; x++) {
      const a = mask[row + ext.xMin + x];
      const b = mask[row + ext.xMax - x];
      if (a && b) inter++;
      if (a || b) union++;
    }
  }
  return Number((inter / Math.max(1, union)).toFixed(4));
}

export function computeTopMetrics(mask, w, h, footprintW) {
  const ext = getMaskExtents(mask, w, h);
  if (ext.count === 0) return {};
  const sw = ext.xMax - ext.xMin + 1;
  const sh = ext.yMax - ext.yMin + 1;
  const pxPerU = Math.max(1.0, sw / footprintW);

  let interLR = 0, unionLR = 0, interFB = 0, unionFB = 0, area = 0;
  let perimSteps = 0;

  for (let dy = 0; dy < sh; dy++) {
    const y = ext.yMin + dy;
    const row = y * w;
    const flipRow = (ext.yMax - dy) * w;
    for (let dx = 0; dx < sw; dx++) {
      const x = ext.xMin + dx;
      const a = mask[row + x];
      const bLR = mask[row + ext.xMax - dx];
      const bFB = mask[flipRow + x];
      if (a) {
        area++;
        // Count exposed boundary edges (Crofton/contour approximation, matches 4-connected perimeter well)
        const up = dy > 0 ? mask[row - w + x] : 0;
        const dn = dy + 1 < sh ? mask[row + w + x] : 0;
        const lt = dx > 0 ? mask[row + x - 1] : 0;
        const rt = dx + 1 < sw ? mask[row + x + 1] : 0;
        const exposed = (1 - up) + (1 - dn) + (1 - lt) + (1 - rt);
        if (exposed === 1) perimSteps += 1.0;
        else if (exposed === 2) perimSteps += (up !== dn && lt !== rt) ? Math.SQRT2 : 2.0;
        else if (exposed > 2) perimSteps += exposed;
      }
      if (a && bLR) interLR++;
      if (a || bLR) unionLR++;
      if (a && bFB) interFB++;
      if (a || bFB) unionFB++;
    }
  }

  const circularity = Math.min(1.0, (4.0 * Math.PI * area) / Math.max(1.0, perimSteps * perimSteps));

  const occ = [];
  for (let rz = 0; rz < 8; rz++) {
    const rowBits = [];
    const zy0 = Math.round((rz * sh) / 8);
    const zy1 = Math.max(zy0 + 1, Math.round(((rz + 1) * sh) / 8));
    for (let rx = 0; rx < 8; rx++) {
      const xx0 = Math.round((rx * sw) / 8);
      const xx1 = Math.max(xx0 + 1, Math.round(((rx + 1) * sw) / 8));
      let sum = 0, total = 0;
      for (let dy = zy0; dy < zy1 && dy < sh; dy++) {
        const row = (ext.yMin + dy) * w;
        for (let dx = xx0; dx < xx1 && dx < sw; dx++) {
          sum += mask[row + ext.xMin + dx];
          total++;
        }
      }
      rowBits.push(sum / Math.max(1, total) >= 0.35 ? 1 : 0);
    }
    occ.push(rowBits);
  }

  return {
    px_per_unit: Number(pxPerU.toFixed(2)),
    width_x_u: Number((sw / pxPerU).toFixed(3)),
    depth_z_u: Number((sh / pxPerU).toFixed(3)),
    depth_to_width_ratio: Number((sh / Math.max(1, sw)).toFixed(4)),
    circularity: Number(circularity.toFixed(4)),
    symmetry_lr: Number((interLR / Math.max(1, unionLR)).toFixed(4)),
    symmetry_fb: Number((interFB / Math.max(1, unionFB)).toFixed(4)),
    occupancy_8x8: occ,
  };
}

// ============================================================================
// 7. Palette Zone Extraction (Deterministic CIE Lab K-Means++) & Relief Map
// ============================================================================

export function suggestMaterialSlots([r8, g8, b8], yMeanFrac) {
  const r = r8 / 255, g = g8 / 255, b = b8 / 255;
  const cmax = Math.max(r, g, b);
  const cmin = Math.min(r, g, b);
  const delta = cmax - cmin;
  const sat = cmax < 1e-5 ? 0 : delta / cmax;
  const val = cmax;
  let hue = 0;
  if (delta >= 1e-5) {
    if (cmax === r) hue = 60 * (((g - b) / delta + 6) % 6);
    else if (cmax === g) hue = 60 * ((b - r) / delta + 2);
    else hue = 60 * ((r - g) / delta + 4);
  }
  if (sat < 0.16) return val > 0.78 ? ['wall', 'trim'] : ['stone', 'wall'];
  if (hue >= 65 && hue <= 165) return yMeanFrac < 0.35 ? ['grass', 'foliage'] : ['foliage', 'grass'];
  if (hue > 165 && hue <= 255) return val > 0.65 ? ['glass', 'roof'] : ['roof', 'glass'];
  if (hue >= 38 && hue < 65) return sat > 0.42 ? ['gold', 'glass'] : ['wall', 'trim'];
  if (hue >= 15 && hue < 38) return val < 0.58 ? ['wood', 'stone'] : ['wall', 'wood'];
  return yMeanFrac > 0.45 ? ['roof', 'accent'] : ['accent', 'wood'];
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function runKMeansPlusPlus(samples, nSamples, k, attempts = 3, maxIter = 25) {
  let bestCenters = null;
  let bestSSE = Infinity;

  for (let att = 0; att < attempts; att++) {
    const rng = mulberry32(1337 + att * 97);
    const centers = new Float32Array(k * 3);

    // K-Means++ initialization
    const first = Math.floor(rng() * nSamples);
    centers[0] = samples[first * 3];
    centers[1] = samples[first * 3 + 1];
    centers[2] = samples[first * 3 + 2];

    const minDistSq = new Float64Array(nSamples).fill(Infinity);
    for (let c = 1; c < k; c++) {
      let distSum = 0;
      const cl = centers[(c - 1) * 3];
      const ca = centers[(c - 1) * 3 + 1];
      const cb = centers[(c - 1) * 3 + 2];
      for (let i = 0; i < nSamples; i++) {
        const dL = samples[i * 3] - cl;
        const dA = samples[i * 3 + 1] - ca;
        const dB = samples[i * 3 + 2] - cb;
        const d2 = dL * dL + dA * dA + dB * dB;
        if (d2 < minDistSq[i]) minDistSq[i] = d2;
        distSum += minDistSq[i];
      }
      let target = rng() * distSum;
      let chosen = nSamples - 1;
      for (let i = 0; i < nSamples; i++) {
        target -= minDistSq[i];
        if (target <= 0) { chosen = i; break; }
      }
      centers[c * 3] = samples[chosen * 3];
      centers[c * 3 + 1] = samples[chosen * 3 + 1];
      centers[c * 3 + 2] = samples[chosen * 3 + 2];
    }

    const assign = new Int32Array(nSamples);
    const sums = new Float64Array(k * 3);
    const cnts = new Int32Array(k);
    let sse = Infinity;

    for (let iter = 0; iter < maxIter; iter++) {
      sums.fill(0);
      cnts.fill(0);
      sse = 0;
      for (let i = 0; i < nSamples; i++) {
        const l = samples[i * 3], a = samples[i * 3 + 1], b = samples[i * 3 + 2];
        let bestC = 0, bestD = Infinity;
        for (let c = 0; c < k; c++) {
          const dL = l - centers[c * 3];
          const dA = a - centers[c * 3 + 1];
          const dB = b - centers[c * 3 + 2];
          const d2 = dL * dL + dA * dA + dB * dB;
          if (d2 < bestD) { bestD = d2; bestC = c; }
        }
        assign[i] = bestC;
        sse += bestD;
        sums[bestC * 3] += l;
        sums[bestC * 3 + 1] += a;
        sums[bestC * 3 + 2] += b;
        cnts[bestC]++;
      }

      let maxShift = 0;
      for (let c = 0; c < k; c++) {
        if (cnts[c] === 0) continue;
        const nl = sums[c * 3] / cnts[c];
        const na = sums[c * 3 + 1] / cnts[c];
        const nb = sums[c * 3 + 2] / cnts[c];
        const shift = Math.hypot(nl - centers[c * 3], na - centers[c * 3 + 1], nb - centers[c * 3 + 2]);
        if (shift > maxShift) maxShift = shift;
        centers[c * 3] = nl;
        centers[c * 3 + 1] = na;
        centers[c * 3 + 2] = nb;
      }
      if (maxShift < 0.5) break;
    }

    if (sse < bestSSE) {
      bestSSE = sse;
      bestCenters = new Float32Array(centers);
    }
  }
  return bestCenters;
}

export function extractPaletteZones(img, mask, topY, bottomY, datumY, cxPx, pxPerU, maxK = 8) {
  const { width: w, height: h, data: rgba } = img;
  const fgIdx = [];
  for (let i = 0; i < w * h; i++) {
    if (mask[i]) fgIdx.push(i);
  }
  const nPts = fgIdx.length;
  if (nPts < 20) {
    return { zones: [], segVis: new RasterCanvas(w, h, [248, 248, 248, 255]) };
  }

  const lab = computeCvLabField(rgba, w, h);
  const stride = Math.max(1, Math.floor(nPts / 12000));
  const sampleCount = Math.ceil(nPts / stride);
  const sampleLab = new Float32Array(sampleCount * 3);
  const qSet = new Set();

  let si = 0;
  for (let k = 0; k < nPts; k += stride) {
    const px = fgIdx[k];
    const lo = px * 3;
    sampleLab[si * 3] = lab[lo];
    sampleLab[si * 3 + 1] = lab[lo + 1];
    sampleLab[si * 3 + 2] = lab[lo + 2];
    si++;
    const ro = px * 4;
    qSet.add(((rgba[ro] / 24) | 0) * 144 + ((rgba[ro + 1] / 24) | 0) * 12 + ((rgba[ro + 2] / 24) | 0));
  }

  const k = Math.max(1, Math.min(maxK, qSet.size));
  const centers = runKMeansPlusPlus(sampleLab, si, k, 3, 25);

  // Assign every foreground pixel to nearest center
  const clusters = Array.from({ length: k }, () => ({
    rSum: 0, gSum: 0, bSum: 0, xSum: 0, ySum: 0, ys: [], pixels: [],
  }));
  for (let i = 0; i < nPts; i++) {
    const px = fgIdx[i];
    const lo = px * 3;
    const l = lab[lo], a = lab[lo + 1], b = lab[lo + 2];
    let bestC = 0, bestD = Infinity;
    for (let c = 0; c < k; c++) {
      const dL = l - centers[c * 3];
      const dA = a - centers[c * 3 + 1];
      const dB = b - centers[c * 3 + 2];
      const d2 = dL * dL + dA * dA + dB * dB;
      if (d2 < bestD) { bestD = d2; bestC = c; }
    }
    const cl = clusters[bestC];
    const ro = px * 4;
    const x = px % w;
    const y = (px - x) / w;
    cl.rSum += rgba[ro];
    cl.gSum += rgba[ro + 1];
    cl.bSum += rgba[ro + 2];
    cl.xSum += x;
    cl.ySum += y;
    cl.ys.push(y);
    cl.pixels.push(px);
  }

  const silH = Math.max(1, bottomY - topY + 1);
  const segVis = new RasterCanvas(w, h, [248, 248, 248, 255]);
  const zones = [];
  const minCluster = Math.max(15, Math.floor(nPts * 0.008));

  for (let c = 0; c < k; c++) {
    const cl = clusters[c];
    const cnt = cl.pixels.length;
    if (cnt < minCluster) continue;
    const mr = Math.round(cl.rSum / cnt);
    const mg = Math.round(cl.gSum / cnt);
    const mb = Math.round(cl.bSum / cnt);
    const hex = rgbToHex(mr, mg, mb);

    const yMinU = (datumY - percentileOf(cl.ys, 95)) / pxPerU;
    const yMaxU = (datumY - percentileOf(cl.ys, 5)) / pxPerU;
    const yMean = cl.ySum / cnt;
    const yMeanU = (datumY - yMean) / pxPerU;
    const xMeanU = (cl.xSum / cnt - cxPx) / pxPerU;
    const yMeanFrac = (bottomY - yMean) / silH;

    for (const px of cl.pixels) {
      const o = px * 4;
      segVis.data[o] = mr;
      segVis.data[o + 1] = mg;
      segVis.data[o + 2] = mb;
      segVis.data[o + 3] = 255;
    }

    zones.push({
      hex,
      area_pct: Number(((100 * cnt) / nPts).toFixed(1)),
      y_min_u: Number(yMinU.toFixed(2)),
      y_max_u: Number(yMaxU.toFixed(2)),
      y_mean_u: Number(yMeanU.toFixed(2)),
      x_mean_u: Number(xMeanU.toFixed(2)),
      suggested_slots: suggestMaterialSlots([mr, mg, mb], yMeanFrac),
    });
  }

  zones.sort((a, b) => b.area_pct - a.area_pct);
  return { zones, segVis };
}

export function computeReliefNormalMap(img, mask) {
  const { width: w, height: h, data: rgba } = img;
  const n = w * h;
  const luma = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    luma[i] = (0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2]) / 255.0;
  }

  // Bilateral filter (radius 3, sigmaColor 0.08, sigmaSpace 3.5)
  const rad = 3;
  const inv2SC = -0.5 / (0.08 * 0.08);
  const spatialW = new Float32Array((rad * 2 + 1) * (rad * 2 + 1));
  for (let oy = -rad; oy <= rad; oy++) {
    for (let ox = -rad; ox <= rad; ox++) {
      spatialW[(oy + rad) * (rad * 2 + 1) + (ox + rad)] = Math.exp(-(ox * ox + oy * oy) / (2 * 3.5 * 3.5));
    }
  }
  const smooth = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ci = y * w + x;
      if (!mask[ci]) { smooth[ci] = luma[ci]; continue; }
      const cVal = luma[ci];
      let sum = 0, wSum = 0;
      for (let oy = -rad; oy <= rad; oy++) {
        const ny = Math.max(0, Math.min(h - 1, y + oy));
        const nRow = ny * w;
        const kRow = (oy + rad) * (rad * 2 + 1);
        for (let ox = -rad; ox <= rad; ox++) {
          const nx = Math.max(0, Math.min(w - 1, x + ox));
          const v = luma[nRow + nx];
          const dv = v - cVal;
          const wt = spatialW[kRow + ox + rad] * Math.exp(dv * dv * inv2SC);
          sum += v * wt;
          wSum += wt;
        }
      }
      smooth[ci] = wSum > 0 ? sum / wSum : cVal;
    }
  }

  const inner = erodeMask(mask, w, h, 2);
  const out = new RasterCanvas(w, h, [245, 246, 248, 255]);

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      if (!mask[idx]) continue;
      let gx = 0, gy = 0;
      if (inner[idx]) {
        // Scharr 3x3 scaled like cv2.Scharr * 0.45
        gx = (
          -3 * smooth[row - w + x - 1] + 3 * smooth[row - w + x + 1]
          - 10 * smooth[row + x - 1] + 10 * smooth[row + x + 1]
          - 3 * smooth[row + w + x - 1] + 3 * smooth[row + w + x + 1]
        ) * 0.45;
        gy = (
          -3 * smooth[row - w + x - 1] - 10 * smooth[row - w + x] - 3 * smooth[row - w + x + 1]
          + 3 * smooth[row + w + x - 1] + 10 * smooth[row + w + x] + 3 * smooth[row + w + x + 1]
        ) * 0.45;
      }
      const nzRaw = 0.65;
      const invLen = 1 / Math.sqrt(gx * gx + gy * gy + nzRaw * nzRaw + 1e-6);
      const nx = -gx * invLen;
      const ny = gy * invLen;
      const nz = nzRaw * invLen;
      let r = Math.max(0, Math.min(255, Math.round((0.5 + 0.5 * nx) * 255)));
      let g = Math.max(0, Math.min(255, Math.round((0.5 + 0.5 * ny) * 255)));
      let b = Math.max(0, Math.min(255, Math.round((0.5 + 0.5 * nz) * 255)));

      // Architectural crease overlay
      const gradMag = Math.hypot(gx, gy);
      if (inner[idx] && gradMag > 0.72) {
        r = Math.round(r * 0.45);
        g = Math.round(g * 0.45);
        b = Math.round(b * 0.45);
      }
      const o = idx * 4;
      out.data[o] = r;
      out.data[o + 1] = g;
      out.data[o + 2] = b;
      out.data[o + 3] = 255;
    }
  }
  return out;
}

// ============================================================================
// 8. Upgrades Over Legacy Python:
//    (1) Internal Edge Alignment + Per-Zone CIE Lab Delta-E
//    (2) Actionable Diff Directives (actionable_hints)
//    (3) Ready-to-use Sculta Z-Up Spec (sculta_spec)
// ============================================================================

function computeInternalEdges(rgba, mask, w, h) {
  const inner = erodeMask(mask, w, h, 2);
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    gray[i] = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
  }
  const mags = new Float32Array(w * h);
  const innerMags = [];
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      if (!inner[idx]) continue;
      const gx =
        -gray[row - w + x - 1] + gray[row - w + x + 1]
        - 2 * gray[row + x - 1] + 2 * gray[row + x + 1]
        - gray[row + w + x - 1] + gray[row + w + x + 1];
      const gy =
        -gray[row - w + x - 1] - 2 * gray[row - w + x] - gray[row - w + x + 1]
        + gray[row + w + x - 1] + 2 * gray[row + w + x] + gray[row + w + x + 1];
      const mag = Math.hypot(gx, gy) * 0.25;
      mags[idx] = mag;
      if (mag > 4) innerMags.push(mag);
    }
  }
  const adaptive = innerMags.length > 20 ? Math.max(18, percentileOf(innerMags, 78)) : 22;
  const edgeMask = new Uint8Array(w * h);
  let count = 0;
  for (let i = 0; i < w * h; i++) {
    if (mags[i] >= adaptive) { edgeMask[i] = 1; count++; }
  }
  return { edgeMask, count };
}

export function computeEdgeAlignment(refImg, renImg, refMask, renMask, w, h) {
  const refE = computeInternalEdges(refImg.data, refMask, w, h);
  const renE = computeInternalEdges(renImg.data, renMask, w, h);
  if (refE.count === 0 && renE.count === 0) return 100.0;
  if (refE.count === 0 || renE.count === 0) return 0.0;

  const tol = Math.max(2, Math.min(5, Math.round(Math.min(w, h) * 0.012)));
  const refDil = dilateMask(refE.edgeMask, w, h, tol);
  const renDil = dilateMask(renE.edgeMask, w, h, tol);

  let refHit = 0, renHit = 0;
  for (let i = 0; i < w * h; i++) {
    if (refE.edgeMask[i] && renDil[i]) refHit++;
    if (renE.edgeMask[i] && refDil[i]) renHit++;
  }
  const recall = refHit / refE.count;
  const precision = renHit / renE.count;
  const f1 = (precision + recall) > 1e-6 ? (2 * precision * recall) / (precision + recall) : 0;
  return Number((f1 * 100).toFixed(1));
}

function summarizeZoneColor(refData, renData, indices) {
  if (indices.length < 12) return null;
  let rL = 0, rA = 0, rB = 0, rR = 0, rG = 0, rBl = 0;
  let nL = 0, nA = 0, nB = 0, nR = 0, nG = 0, nBl = 0;
  for (const idx of indices) {
    const o = idx * 4;
    const [rl, ra, rb] = rgbToTrueLab(refData[o], refData[o + 1], refData[o + 2]);
    const [nl, na, nb] = rgbToTrueLab(renData[o], renData[o + 1], renData[o + 2]);
    rL += rl; rA += ra; rB += rb;
    rR += refData[o]; rG += refData[o + 1]; rBl += refData[o + 2];
    nL += nl; nA += na; nB += nb;
    nR += renData[o]; nG += renData[o + 1]; nBl += renData[o + 2];
  }
  const inv = 1 / indices.length;
  rL *= inv; rA *= inv; rB *= inv;
  nL *= inv; nA *= inv; nB *= inv;

  const dL = nL - rL;
  const dA = nA - rA;
  const dB = nB - rB;
  const deltaE = Math.hypot(dL, dA, dB);
  const rC = Math.hypot(rA, rB);
  const nC = Math.hypot(nA, nB);
  const dC = nC - rC;
  const rH = (Math.atan2(rB, rA) * 180) / Math.PI;
  const nH = (Math.atan2(nB, nA) * 180) / Math.PI;
  let dH = nH - rH;
  if (dH > 180) dH -= 360;
  if (dH < -180) dH += 360;

  let verdict = 'match';
  if (deltaE >= 8.0) {
    if (Math.abs(dL) * 1.3 >= Math.abs(dC) && Math.abs(dL) >= 6.0) {
      verdict = dL > 0 ? 'too_light' : 'too_dark';
    } else if (Math.abs(dC) >= 6.0) {
      verdict = dC > 0 ? 'oversaturated' : 'desaturated';
    } else {
      verdict = 'hue_shift';
    }
  }

  return {
    delta_e: Number(deltaE.toFixed(1)),
    delta_l: Number(dL.toFixed(1)),
    delta_c: Number(dC.toFixed(1)),
    delta_h_deg: Number(dH.toFixed(1)),
    ref_hex: rgbToHex(rR * inv, rG * inv, rBl * inv),
    render_hex: rgbToHex(nR * inv, nG * inv, nBl * inv),
    verdict,
  };
}

export function computeZoneColorDeltas(refImg, renImg, refMask, renMask, w, h) {
  let yMin = h, yMax = -1;
  const allIdx = [];
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      if (refMask[idx] && renMask[idx]) {
        allIdx.push(idx);
        if (y < yMin) yMin = y;
        if (y > yMax) yMax = y;
      }
    }
  }
  if (allIdx.length < 16) {
    return { overall_delta_e: 0, zones: {} };
  }

  const spanH = Math.max(1, yMax - yMin + 1);
  const roofIdx = [], wallIdx = [], plinthIdx = [];
  for (const idx of allIdx) {
    const y = Math.floor(idx / w);
    const fracFromTop = (y - yMin) / spanH;
    if (fracFromTop < 0.35) roofIdx.push(idx);
    else if (fracFromTop < 0.75) wallIdx.push(idx);
    else plinthIdx.push(idx);
  }

  const overall = summarizeZoneColor(refImg.data, renImg.data, allIdx);
  const zones = {};
  const zRoof = summarizeZoneColor(refImg.data, renImg.data, roofIdx);
  const zWall = summarizeZoneColor(refImg.data, renImg.data, wallIdx);
  const zPlinth = summarizeZoneColor(refImg.data, renImg.data, plinthIdx);
  if (zRoof) zones.roof = zRoof;
  if (zWall) zones.wall = zWall;
  if (zPlinth) zones.plinth = zPlinth;

  return {
    overall_delta_e: overall ? overall.delta_e : 0,
    overall,
    zones,
  };
}

export function computeSilhouetteMetrics(refMask, renMask, w, h, refAspect, renAspect, refImg = null, renImg = null) {
  let inter = 0, union = 0, refArea = 0, under = 0, over = 0;
  for (let i = 0; i < w * h; i++) {
    const a = refMask[i];
    const b = renMask[i];
    if (a) refArea++;
    if (a && b) inter++;
    if (a || b) union++;
    if (a && !b) under++;
    if (b && !a) over++;
  }
  refArea = Math.max(1, refArea);
  const iouPct = Number(((100 * inter) / Math.max(1, union)).toFixed(2));
  const underbuiltPct = Number(((100 * under) / refArea).toFixed(2));
  const overbuiltPct = Number(((100 * over) / refArea).toFixed(2));
  const aspectErrPct = Number(((100 * Math.abs(renAspect - refAspect)) / Math.max(refAspect, 1e-4)).toFixed(2));

  const my = Math.floor(h / 2);
  const mx = Math.floor(w / 2);
  const quadDefs = {
    top_left: [0, my, 0, mx],
    top_right: [0, my, mx, w],
    bottom_left: [my, h, 0, mx],
    bottom_right: [my, h, mx, w],
  };

  const quadrantErrors = {};
  const quadrantDetail = {};
  for (const [qname, [y0, y1, x0, x1]] of Object.entries(quadDefs)) {
    let qUnion = 0, qDiff = 0, qRef = 0, qUnder = 0, qOver = 0;
    for (let y = y0; y < y1; y++) {
      const row = y * w;
      for (let x = x0; x < x1; x++) {
        const a = refMask[row + x];
        const b = renMask[row + x];
        if (a) qRef++;
        if (a || b) qUnion++;
        if (a !== b) qDiff++;
        if (a && !b) qUnder++;
        if (b && !a) qOver++;
      }
    }
    const errPct = Number(((100 * qDiff) / Math.max(1, qUnion)).toFixed(1));
    const uPct = Number(((100 * qUnder) / Math.max(1, qRef || qUnion)).toFixed(1));
    const oPct = Number(((100 * qOver) / Math.max(1, qRef || qUnion)).toFixed(1));
    quadrantErrors[qname] = errPct;
    quadrantDetail[qname] = { error_pct: errPct, underbuilt_pct: uPct, overbuilt_pct: oPct };
  }

  const result = {
    iou_pct: iouPct,
    underbuilt_pct: underbuiltPct,
    overbuilt_pct: overbuiltPct,
    aspect_err_pct: aspectErrPct,
    ref_aspect_h_over_w: Number(refAspect.toFixed(4)),
    render_aspect_h_over_w: Number(renAspect.toFixed(4)),
    quadrant_errors: quadrantErrors,
    quadrant_detail: quadrantDetail,
  };

  if (refImg && renImg) {
    result.edge_alignment_pct = computeEdgeAlignment(refImg, renImg, refMask, renMask, w, h);
    const color = computeZoneColorDeltas(refImg, renImg, refMask, renMask, w, h);
    result.color_delta_e = color.overall_delta_e;
    result.zone_color_deltas = color.zones;
  }

  return result;
}

export function buildActionableHints(viewName, m) {
  const hints = [];

  if (m.aspect_err_pct >= 8.0) {
    const taller = m.render_aspect_h_over_w > m.ref_aspect_h_over_w;
    hints.push({
      target: `${viewName}.aspect`,
      severity: m.aspect_err_pct >= 18 ? 'high' : 'medium',
      delta_pct: Number((taller ? m.aspect_err_pct : -m.aspect_err_pct).toFixed(1)),
      message: taller
        ? `${viewName}: render H/W (${m.render_aspect_h_over_w}) is ${m.aspect_err_pct.toFixed(1)}% narrower/taller than ref (${m.ref_aspect_h_over_w}) — widen X/Y mass or lower ridge height`
        : `${viewName}: render H/W (${m.render_aspect_h_over_w}) is ${m.aspect_err_pct.toFixed(1)}% wider/shorter than ref (${m.ref_aspect_h_over_w}) — narrow footprint or raise height`,
    });
  }

  const qDetail = m.quadrant_detail || {};
  const zoneLabel = {
    top_left: 'upper-left roof/gable',
    top_right: 'upper-right roof/gable',
    bottom_left: 'lower-left wall/plinth',
    bottom_right: 'lower-right wall/plinth',
  };
  for (const [qname, qd] of Object.entries(qDetail)) {
    if (qd.underbuilt_pct >= 8.0 && qd.underbuilt_pct >= qd.overbuilt_pct) {
      hints.push({
        target: `${viewName}.${qname}`,
        severity: qd.underbuilt_pct >= 16 ? 'high' : 'medium',
        direction: 'UNDERBUILT',
        delta_pct: -qd.underbuilt_pct,
        message: `${viewName}.${qname}: UNDERBUILT -${qd.underbuilt_pct.toFixed(1)}% — extend or thicken ${zoneLabel[qname]}`,
      });
    } else if (qd.overbuilt_pct >= 8.0) {
      hints.push({
        target: `${viewName}.${qname}`,
        severity: qd.overbuilt_pct >= 16 ? 'high' : 'medium',
        direction: 'OVERBUILT',
        delta_pct: qd.overbuilt_pct,
        message: `${viewName}.${qname}: OVERBUILT +${qd.overbuilt_pct.toFixed(1)}% — trim or narrow ${zoneLabel[qname]}`,
      });
    }
  }

  if (typeof m.edge_alignment_pct === 'number' && m.edge_alignment_pct < 65.0) {
    hints.push({
      target: `${viewName}.edges`,
      severity: m.edge_alignment_pct < 45 ? 'high' : 'medium',
      edge_alignment_pct: m.edge_alignment_pct,
      message: `${viewName}.edges: internal edge alignment is ${m.edge_alignment_pct.toFixed(1)}% — check window/door/eave/beam placement inside silhouette`,
    });
  }

  if (m.zone_color_deltas) {
    for (const [zname, zd] of Object.entries(m.zone_color_deltas)) {
      if (zd.delta_e >= 10.0) {
        hints.push({
          target: `${viewName}.color.${zname}`,
          severity: zd.delta_e >= 20 ? 'high' : 'medium',
          delta_e: zd.delta_e,
          verdict: zd.verdict,
          message: `${viewName}.color.${zname}: dE=${zd.delta_e} (${zd.verdict}, dL=${zd.delta_l >= 0 ? '+' : ''}${zd.delta_l}, dC=${zd.delta_c >= 0 ? '+' : ''}${zd.delta_c}) — shift ${zd.render_hex} toward ${zd.ref_hex}`,
        });
      }
    }
  }

  const sevRank = { high: 0, medium: 1, low: 2 };
  hints.sort((a, b) => (sevRank[a.severity] ?? 2) - (sevRank[b.severity] ?? 2));
  return hints;
}

export function buildScultaSpec(report) {
  const views = report.views || {};
  const primary = views.front || views.single || Object.values(views)[0] || {};
  const top = views.top || null;
  const env = report.envelope || {};
  const zones = report.palette_zones || [];

  const footprintX = Number((env.width_x_u ?? report.footprint_units ?? 5.0).toFixed(3));
  const depthY = Number((env.depth_z_u ?? report.depth_units ?? footprintX).toFixed(3));
  const totalHeightZ = Number((env.height_y_u ?? primary.height_u ?? 0).toFixed(3));
  const tiers = primary.tiers || [];

  const baseTier = tiers.find((t) => t.hint === 'base_to_wall');
  const eaveTier = tiers.find((t) => t.hint === 'eave_overhang' || t.hint === 'roof_taper') || tiers[tiers.length - 1];
  const plinthZ = baseTier ? Number(Math.max(0, baseTier.y_u).toFixed(3)) : 0;
  const eaveZ = eaveTier ? Number(Math.max(0, eaveTier.y_u).toFixed(3)) : Number((totalHeightZ * 0.55).toFixed(3));
  const overhang = eaveTier && eaveTier.step_delta_u > 0 ? Number((eaveTier.step_delta_u * 0.5).toFixed(3)) : 0;

  const slopes = primary.slopes_deg || [];
  const roofSlope = slopes.find((s) => s.kind === 'roof_pitch') || slopes[0];
  const roofPitchDeg = roofSlope ? roofSlope.angle_deg : null;

  let planShape = 'unknown';
  if (top && typeof top.circularity === 'number') {
    const isNearSquare = Math.abs((top.depth_to_width_ratio ?? 1) - 1) <= 0.14;
    if (top.circularity >= 0.82 && isNearSquare) planShape = 'circular';
    else if (top.circularity < 0.58) planShape = 'irregular';
    else if (isNearSquare) planShape = 'square';
    else planShape = 'rectangular';
  } else if (Math.abs(depthY - footprintX) / Math.max(footprintX, 1e-4) > 0.14) {
    planShape = 'rectangular';
  } else {
    planShape = 'square';
  }

  const materialPalette = {};
  for (const z of zones) {
    const slot = (z.suggested_slots && z.suggested_slots[0]) || 'accent';
    if (!materialPalette[slot]) materialPalette[slot] = z.hex;
  }

  return {
    coord_system: 'sculta_z_up_to_sxz_y_up',
    axis_map: { x: 'right (+X)', y: 'depth (-Y=front, +Y=rear)', z: 'up (+Z)' },
    datum_type: primary.datum_type || 'ground',
    footprint_x: footprintX,
    depth_y: depthY,
    total_height_z: totalHeightZ,
    plinth_z: plinthZ,
    eave_z: eaveZ,
    ridge_z: totalHeightZ,
    roof_pitch_deg: roofPitchDeg,
    eave_overhang: overhang,
    symmetry_x: primary.symmetry_lr ?? null,
    symmetry_y: top ? top.symmetry_fb : null,
    plan_shape: planShape,
    tiers_z: tiers.map((t) => ({ z: t.y_u, width_below: t.width_below_u, width_above: t.width_above_u, hint: t.hint })),
    material_palette: materialPalette,
  };
}

// ============================================================================
// 9. Simple CLI Argument Parser
// ============================================================================

export function parseCliArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith('--')) {
      const eq = tok.indexOf('=');
      if (eq >= 0) {
        flags[tok.slice(2, eq)] = tok.slice(eq + 1);
      } else {
        const key = tok.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(tok);
    }
  }
  return { positionals, flags };
}
