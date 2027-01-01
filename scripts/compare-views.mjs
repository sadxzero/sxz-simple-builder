#!/usr/bin/env node
/**
 * Side-by-side contact sheet builder & quantitative comparator (100% pure Node.js, zero Python).
 *
 * Metrics per view:
 *   - Silhouette IoU, underbuilt % (blue), overbuilt % (red), aspect error %, quadrant errors
 *   - Internal Edge Alignment % (interior Sobel architectural detail overlap)
 *   - Perceptual CIE Lab Color Delta-E (overall + roof/wall/plinth ΔL/ΔC/ΔH)
 *   - Actionable Diff Directives (`actionable_hints`) for targeted CAD/material fixes
 *
 * Modes:
 *   1) Multi-view turnaround comparison:
 *      node scripts/compare-views.mjs <ref_dir> <render_dir> <out_png> [--views front,rear,left,right,top] [--render-prefix <prefix>] [--cell-h 380] [--json-out metrics.json]
 *   2) Single-image 3/4 concept art comparison:
 *      node scripts/compare-views.mjs --single-ref <ref_img> <render_img> <out_png> [--label hero] [--cell-h 420] [--json-out metrics.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  RasterCanvas,
  buildActionableHints,
  compositeOnWhite,
  computeSilhouetteMetrics,
  cropMask,
  extractForegroundMaskFromRgba,
  extractMaskOutline,
  findTightBbox,
  loadImage,
  parseCliArgs,
  resizeMaskNearest,
  savePng,
} from './lib/ref-image-core.mjs';

function trimAlphaOrBg(img, pad = 8, stripShadow = false) {
  const mask = extractForegroundMaskFromRgba(img, 16.0, { stripShadow });
  const [x0, y0, x1, y1] = findTightBbox(mask, img.width, img.height, pad);
  const trimmed = RasterCanvas.fromImage(img).crop(x0, y0, x1, y1);
  const trimmedMask = cropMask(mask, img.width, x0, y0, x1, y1);
  return { trimmed, mask: trimmedMask };
}

function comparePair(viewName, refPath, renPath, cellH, stripShadow = false) {
  const refRaw = loadImage(refPath);
  const renRaw = loadImage(renPath);
  const { trimmed: refTrim, mask: refMaskRaw } = trimAlphaOrBg(refRaw, 8, stripShadow);
  const { trimmed: renTrim, mask: renMaskRaw } = trimAlphaOrBg(renRaw, 8, stripShadow);

  const refAspect = refTrim.height / Math.max(1, refTrim.width);
  const renAspect = renTrim.height / Math.max(1, renTrim.width);

  const th = cellH;
  const refW = Math.max(1, Math.round((refTrim.width * th) / Math.max(1, refTrim.height)));
  const renW = Math.max(1, Math.round((renTrim.width * th) / Math.max(1, renTrim.height)));

  const refR = refTrim.resize(refW, th);
  const renR = renTrim.resize(renW, th);
  const refMR = resizeMaskNearest(refMaskRaw, refTrim.width, refTrim.height, refW, th);
  const renMR = resizeMaskNearest(renMaskRaw, renTrim.width, renTrim.height, renW, th);

  const boxW = Math.max(refW, renW);
  const rx0 = Math.floor((boxW - refW) / 2);
  const nx0 = Math.floor((boxW - renW) / 2);

  const refCanvasM = new Uint8Array(boxW * th);
  const renCanvasM = new Uint8Array(boxW * th);
  for (let y = 0; y < th; y++) {
    refCanvasM.set(refMR.subarray(y * refW, (y + 1) * refW), y * boxW + rx0);
    renCanvasM.set(renMR.subarray(y * renW, (y + 1) * renW), y * boxW + nx0);
  }

  const refPanel = new RasterCanvas(boxW, th, [255, 255, 255, 255]);
  refPanel.paste(compositeOnWhite(refR), rx0, 0);

  const renPanel = new RasterCanvas(boxW, th, [255, 255, 255, 255]);
  renPanel.paste(compositeOnWhite(renR), nx0, 0);

  const metrics = computeSilhouetteMetrics(
    refCanvasM, renCanvasM, boxW, th, refAspect, renAspect, refPanel, renPanel,
  );
  metrics.actionable_hints = buildActionableHints(viewName, metrics);

  // Build 3rd panel: reference + translucent blue underbuilt / red overbuilt + crisp render outline
  const overlay = refPanel.clone();
  const ov = overlay.data;
  const outline = extractMaskOutline(renCanvasM, boxW, th);
  for (let i = 0; i < boxW * th; i++) {
    const o = i * 4;
    const isRef = refCanvasM[i];
    const isRen = renCanvasM[i];
    if (isRef && !isRen) {
      ov[o] = Math.round(ov[o] * 0.58 + 40 * 0.42);
      ov[o + 1] = Math.round(ov[o + 1] * 0.58 + 120 * 0.42);
      ov[o + 2] = Math.round(ov[o + 2] * 0.58 + 245 * 0.42);
    } else if (isRen && !isRef) {
      ov[o] = Math.round(ov[o] * 0.58 + 235 * 0.42);
      ov[o + 1] = Math.round(ov[o + 1] * 0.58 + 50 * 0.42);
      ov[o + 2] = Math.round(ov[o + 2] * 0.58 + 85 * 0.42);
    }
    if (outline[i]) {
      ov[o] = 225;
      ov[o + 1] = 20;
      ov[o + 2] = 85;
    }
  }

  const gap = 16;
  const rowW = boxW * 3 + gap * 4;
  const row = new RasterCanvas(rowW, th + 30, [246, 246, 248, 255]);
  row.paste(refPanel, gap, 24);
  row.paste(renPanel, gap * 2 + boxW, 24);
  row.paste(overlay, gap * 3 + boxW * 2, 24);

  // 10% horizontal guide lines across all 3 columns
  for (let k = 1; k < 10; k++) {
    const gy = 24 + Math.round((th * k) / 10);
    row.drawLine(gap, gy, rowW - gap, gy, [195, 205, 220], 1);
  }

  const tag = viewName.toUpperCase();
  row.drawText(gap + 4, 8, `${tag} - REFERENCE`, [40, 40, 48]);
  row.drawText(gap * 2 + boxW + 4, 8, `${tag} - 3D RENDER`, [40, 40, 48]);
  row.drawText(
    gap * 3 + boxW * 2 + 4,
    8,
    `${tag} IoU ${metrics.iou_pct.toFixed(1)}% E:${metrics.edge_alignment_pct.toFixed(0)}% dE:${metrics.color_delta_e.toFixed(1)}`,
    [180, 20, 70],
  );

  return { row, metrics };
}

function main() {
  const { positionals, flags } = parseCliArgs(process.argv.slice(2));
  const isSingleRef = Boolean(flags['single-ref']);

  // Support both `--single-ref <ref> <ren> <out>` and `<ref> <ren> <out> --single-ref`
  if (typeof flags['single-ref'] === 'string') {
    positionals.unshift(flags['single-ref']);
  }

  if (positionals.length < 3 || flags.help) {
    console.error(
      'Usage:\n' +
      '  node scripts/compare-views.mjs <ref_dir> <render_dir> <out_png> [--views front,rear,left,right,top] [--render-prefix <prefix>] [--cell-h 380] [--json-out metrics.json]\n' +
      '  node scripts/compare-views.mjs --single-ref <ref_img> <render_img> <out_png> [--label hero] [--cell-h 420] [--json-out metrics.json]',
    );
    process.exit(flags.help ? 0 : 1);
  }

  const cellH = flags['cell-h'] != null ? parseInt(flags['cell-h'], 10) : (isSingleRef ? 420 : 380);
  const stripShadow = Boolean(flags['strip-shadow']);
  const jsonOut = flags['json-out'] ? String(flags['json-out']) : null;
  const outPng = positionals[2];

  const rowsImgs = [];
  let maxW = 0;
  const metricsReport = {
    mode: isSingleRef ? 'single_ref' : 'turnaround',
    views: {},
    actionable_hints: [],
  };

  if (isSingleRef) {
    const refImgPath = positionals[0];
    const renImgPath = positionals[1];
    const label = String(flags.label || 'hero').trim();
    const { row, metrics } = comparePair(label, refImgPath, renImgPath, cellH, stripShadow);
    metricsReport.views[label] = metrics;
    metricsReport.actionable_hints.push(...metrics.actionable_hints);
    rowsImgs.push(row);
    maxW = Math.max(maxW, row.width);
  } else {
    const refDir = positionals[0];
    const renDir = positionals[1];
    const renderPrefix = typeof flags['render-prefix'] === 'string'
      ? flags['render-prefix'].trim().replace(/_+$/, '')
      : '';
    const views = String(flags.views || 'front,rear,left,right,top')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    for (const view of views) {
      const refPath = path.join(refDir, `${view}.png`);
      if (!fs.existsSync(refPath)) continue;
      let renPath = path.join(renDir, `${view}.png`);
      if (renderPrefix) {
        const prefixedPath = path.join(renDir, `${renderPrefix}_${view}.png`);
        if (fs.existsSync(prefixedPath)) {
          renPath = prefixedPath;
        }
      }
      if (!fs.existsSync(renPath)) continue;
      const { row, metrics } = comparePair(view, refPath, renPath, cellH, stripShadow);
      metricsReport.views[view] = metrics;
      metricsReport.actionable_hints.push(...metrics.actionable_hints);
      rowsImgs.push(row);
      maxW = Math.max(maxW, row.width);
    }
  }

  if (rowsImgs.length === 0) {
    console.error(
      `Error: No matching views found to compare between "${positionals[0]}" and "${positionals[1]}"` +
      (flags['render-prefix'] ? ` (render-prefix: "${flags['render-prefix']}")` : '') +
      '.',
    );
    process.exit(1);
  }

  const viewValues = Object.values(metricsReport.views);
  const meanOf = (arr) => arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : 0;
  metricsReport.mean_iou_pct = meanOf(viewValues.map((v) => v.iou_pct));
  metricsReport.mean_edge_alignment_pct = meanOf(viewValues.map((v) => v.edge_alignment_pct ?? 0));
  metricsReport.mean_color_delta_e = meanOf(viewValues.map((v) => v.color_delta_e ?? 0));

  const totalH = rowsImgs.reduce((s, r) => s + r.height, 0) + 12 * (rowsImgs.length + 1);
  const sheet = new RasterCanvas(maxW, totalH, [235, 236, 240, 255]);
  let y = 12;
  for (const r of rowsImgs) {
    sheet.paste(r, Math.floor((maxW - r.width) / 2), y);
    y += r.height + 12;
  }

  savePng(outPng, sheet);
  if (jsonOut) {
    fs.mkdirSync(path.dirname(path.resolve(jsonOut)), { recursive: true });
    fs.writeFileSync(jsonOut, JSON.stringify(metricsReport, null, 2), 'utf-8');
  }
  console.log(JSON.stringify(metricsReport, null, 2));
}

main();
