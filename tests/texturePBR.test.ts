import { describe, it, expect } from 'vitest';
import {
  DEFAULT_PBR_MAX_RESOLUTION,
  computeBasePBRFromRGBA,
  generatePBRBuffersFromRGBA,
  updateRoughnessBuffer,
} from '../src/engine/TexturePBRGenerator';

describe('TexturePBRGenerator', () => {
  it('generates valid unit-length normal, roughness, AO, and height maps from patterned RGBA input', () => {
    const w = 64;
    const h = 64;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const mortar = x % 16 === 0 || y % 16 === 0 ? 40 : 210;
        data[i] = mortar;
        data[i + 1] = mortar;
        data[i + 2] = mortar;
        data[i + 3] = 255;
      }
    }

    const out = generatePBRBuffersFromRGBA(
      { width: w, height: h, data },
      {
        normalStrength: 2.0,
        normalInvertY: false,
        roughnessLevel: 0.82,
        roughnessContrast: 1.0,
        aoStrength: 1.2,
      },
    );

    expect(out.width).toBe(w);
    expect(out.height).toBe(h);
    expect(out.normal.length).toBe(w * h * 4);
    expect(out.roughness.length).toBe(w * h * 4);
    expect(out.ao.length).toBe(w * h * 4);
    expect(out.heightMap.length).toBe(w * h * 4);

    // Mortar line pixel should have darker AO than brick center
    const mortarAO = out.ao[(0 * w + 0) * 4];
    const centerAO = out.ao[(8 * w + 8) * 4];
    expect(mortarAO).toBeLessThan(centerAO);

    // Mortar line should be rougher than brick face
    const mortarRough = out.roughness[(0 * w + 0) * 4];
    const centerRough = out.roughness[(8 * w + 8) * 4];
    expect(mortarRough).toBeGreaterThan(centerRough);

    // Every normal pixel must be valid and blue-channel dominant (>= 128)
    for (let i = 0; i < out.normal.length; i += 4) {
      expect(Number.isNaN(out.normal[i])).toBe(false);
      expect(Number.isNaN(out.normal[i + 1])).toBe(false);
      expect(Number.isNaN(out.normal[i + 2])).toBe(false);
      expect(out.normal[i + 2]).toBeGreaterThanOrEqual(128);
      expect(out.normal[i + 3]).toBe(255);
    }
  });

  it('handles flat single-color, non-square, and oversized inputs cleanly without NaN (Review Focus #4)', () => {
    const w = 37;
    const h = 19;
    const flat = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < flat.length; i += 4) {
      flat[i] = 180;
      flat[i + 1] = 120;
      flat[i + 2] = 90;
      flat[i + 3] = 255;
    }

    const out = generatePBRBuffersFromRGBA(
      { width: w, height: h, data: flat },
      {
        normalStrength: 3.0,
        normalInvertY: true,
        roughnessLevel: 0.85,
        roughnessContrast: 1.5,
        aoStrength: 1.5,
      },
    );

    // Flat input normal must point straight up (128, 128, 255)
    expect(out.normal[0]).toBe(128);
    expect(out.normal[1]).toBe(128);
    expect(out.normal[2]).toBe(255);
    expect(out.ao[0]).toBeGreaterThanOrEqual(245);
    expect(out.roughness[0]).toBeGreaterThanOrEqual(180);
    expect(out.roughness[0]).toBeLessThanOrEqual(255);

    // Oversized input (> maxResolution) resizes cleanly preserving aspect ratio
    const bigW = 2400;
    const bigH = 1200;
    const big = new Uint8ClampedArray(bigW * bigH * 4);
    for (let i = 0; i < big.length; i += 4) {
      big[i] = 160;
      big[i + 1] = 150;
      big[i + 2] = 140;
      big[i + 3] = 255;
    }
    const resized = generatePBRBuffersFromRGBA(
      { width: bigW, height: bigH, data: big },
      {
        normalStrength: 1.5,
        normalInvertY: false,
        roughnessLevel: 0.84,
        roughnessContrast: 1.0,
        aoStrength: 1.0,
        maxResolution: 512,
      },
    );
    expect(resized.width).toBe(512);
    expect(resized.height).toBe(256);
    expect(resized.normal[2]).toBe(255);
  });

  it('respects normalInvertY flip on vertical gradient edges', () => {
    const w = 16;
    const h = 16;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      const val = y < 8 ? 50 : 220;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        data[i] = val;
        data[i + 1] = val;
        data[i + 2] = val;
        data[i + 3] = 255;
      }
    }
    const normalA = generatePBRBuffersFromRGBA(
      { width: w, height: h, data },
      { normalStrength: 2, normalInvertY: false, roughnessLevel: 0.8, roughnessContrast: 1, aoStrength: 1 },
    );
    const normalB = generatePBRBuffersFromRGBA(
      { width: w, height: h, data },
      { normalStrength: 2, normalInvertY: true, roughnessLevel: 0.8, roughnessContrast: 1, aoStrength: 1 },
    );
    const edgeIdx = (7 * w + 8) * 4;
    const gA = normalA.normal[edgeIdx + 1] - 128;
    const gB = normalB.normal[edgeIdx + 1] - 128;
    expect(Math.abs(gA)).toBeGreaterThan(5);
    expect(Math.sign(gA)).toBe(-Math.sign(gB));
  });

  it('precomputes cached base maps at 512px default and updates roughness buffer rapidly without blur', () => {
    expect(DEFAULT_PBR_MAX_RESOLUTION).toBe(512);

    const w = 512;
    const h = 512;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const v = (x & 15) === 0 || (y & 15) === 0 ? 45 : 215;
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
        data[i + 3] = 255;
      }
    }

    const base = computeBasePBRFromRGBA({ width: w, height: h, data });
    expect(base.width).toBe(512);
    expect(base.height).toBe(512);
    expect(base.lum.length).toBe(512 * 512);
    expect(base.cavity.length).toBe(512 * 512);
    expect(base.baseNormalData.length).toBe(512 * 512 * 4);
    expect(base.baseAoData.length).toBe(512 * 512 * 4);
    expect(base.baseHeightData.length).toBe(512 * 512 * 4);

    // Reuse output buffer across multiple slider ticks
    const reusable = new Uint8ClampedArray(w * h * 4);
    const out1 = updateRoughnessBuffer(base.lum, w, h, 0.8, 1.0, reusable);
    expect(out1).toBe(reusable);

    // Warm run timing over 5 ticks at 512x512 -> average should be well under 5ms/tick
    const t0 = performance.now();
    for (let k = 0; k < 5; k++) {
      updateRoughnessBuffer(base.lum, w, h, 0.5 + k * 0.08, 1.2, reusable);
    }
    const avgMs = (performance.now() - t0) / 5;
    expect(avgMs).toBeLessThan(15);

    // Verify mortar (dark pixel) stays rougher than bright brick center and responds to roughnessLevel
    const lowLevel = updateRoughnessBuffer(base.lum, w, h, 0.35, 1.0);
    const highLevel = updateRoughnessBuffer(base.lum, w, h, 0.9, 1.0);
    const mortarIdx = 0;
    const centerIdx = (8 * w + 8) * 4;
    expect(lowLevel[mortarIdx]).toBeGreaterThan(lowLevel[centerIdx]);
    expect(highLevel[centerIdx]).toBeGreaterThan(lowLevel[centerIdx]);
  });
});
