#!/usr/bin/env node
/**
 * Reusable multi-view turnaround reference sheet cropper & metric grid overlay generator
 * (100% pure Node.js, zero Python, zero external npm dependencies).
 *
 * Uses border-seeded CIE Lab background floodfill (preventing holes on bright white interior
 * features like roofs, windows, snow, or foam) and automatic grounded vs. floating datum detection.
 *
 * Usage:
 *   node scripts/crop-reference-sheet.mjs <input.png|jpg> <out_dir>
 *     [--grid 3x2] [--labels front,rear,left,right,top,details]
 *     [--footprint 4.85] [--depth D] [--datum auto|ground|floating] [--label-cut frac]
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  RasterCanvas,
  compositeOnWhite,
  cropMask,
  detectElevationDatum,
  detectForegroundMask,
  findTightBbox,
  getMaskExtents,
  loadImage,
  parseCliArgs,
  savePng,
  stripBottomCaptionComponents,
} from './lib/ref-image-core.mjs';

function fmtSigned(v, digits = 0) {
  const s = Math.abs(v).toFixed(digits);
  if (Math.abs(v) < 1e-6) return `+${(0).toFixed(digits)}`;
  return (v >= 0 ? '+' : '-') + s;
}

function drawElevationRuler(cropImg, refWidthPx, datumY, datumType, footprintW, title) {
  const canvas = RasterCanvas.fromImage(compositeOnWhite(cropImg));
  const w = canvas.width;
  const h = canvas.height;
  const pxPerUnit = Math.max(1.0, refWidthPx / footprintW);
  const cx = w * 0.5;
  const yPrefix = datumType === 'ground' ? 'y=' : 'dy=';

  const maxHalfX = Math.max(6, Math.ceil((w * 0.5) / (0.5 * pxPerUnit)));
  for (let hs = -maxHalfX; hs <= maxHalfX; hs++) {
    const xw = hs * 0.5;
    const px = Math.round(cx + xw * pxPerUnit);
    if (px >= 0 && px < w) {
      const isInt = hs % 2 === 0;
      const col = xw === 0 ? [0, 140, 220] : (isInt ? [180, 210, 235] : [225, 232, 240]);
      canvas.drawLine(px, 0, px, h - 1, col, 1);
      if (isInt) {
        canvas.drawText(px + 2, 4, `x=${fmtSigned(xw, 0)}`, [0, 100, 180], 1, [255, 255, 255, 210]);
      }
    }
  }

  const minHalfY = datumType === 'ground' ? 0 : -8;
  const maxHalfY = Math.max(14, Math.ceil(datumY / (0.5 * pxPerUnit)) + 1);
  for (let hs = minHalfY; hs <= maxHalfY; hs++) {
    const yw = hs * 0.5;
    const py = Math.round(datumY - yw * pxPerUnit);
    if (py >= 0 && py < h) {
      const isInt = hs % 2 === 0;
      const col = yw === 0 ? [220, 40, 40] : (isInt ? [230, 175, 175] : [238, 225, 225]);
      canvas.drawLine(0, py, w - 1, py, col, yw === 0 ? 2 : 1);
      if (isInt || Math.abs(yw - 0.5) < 1e-6 || Math.abs(yw + 1.5) < 1e-6) {
        canvas.drawText(4, Math.max(2, py - 10), `${yPrefix}${fmtSigned(yw, 1)}`, [190, 30, 30], 1, [255, 255, 255, 210]);
      }
    }
  }

  canvas.drawText(
    6,
    Math.max(4, h - 12),
    `${title} (${datumType}) | 1u=${pxPerUnit.toFixed(1)}px`,
    [20, 20, 20],
    1,
    [255, 255, 255, 220],
  );
  return canvas;
}

function drawTopGrid(cropImg, footprintW, footprintD) {
  const canvas = RasterCanvas.fromImage(compositeOnWhite(cropImg));
  const w = canvas.width;
  const h = canvas.height;
  const pxPerUnit = Math.max(1.0, Math.max(10, w - 16) / footprintW);
  const effD = footprintD != null ? footprintD : Math.max(10, h - 16) / pxPerUnit;
  const cx = w * 0.5;
  const cy = h * 0.5;

  const maxHalfX = Math.max(6, Math.ceil((w * 0.5) / (0.5 * pxPerUnit)));
  for (let hs = -maxHalfX; hs <= maxHalfX; hs++) {
    const val = hs * 0.5;
    const px = Math.round(cx + val * pxPerUnit);
    const isInt = hs % 2 === 0;
    if (px >= 0 && px < w) {
      const col = val === 0 ? [0, 130, 220] : (isInt ? [170, 205, 235] : [225, 232, 240]);
      canvas.drawLine(px, 0, px, h - 1, col, val === 0 ? 2 : 1);
      if (isInt) {
        canvas.drawText(px + 2, 4, `x=${fmtSigned(val, 0)}`, [0, 95, 175], 1, [255, 255, 255, 210]);
      }
    }
  }

  const maxHalfZ = Math.max(4, Math.ceil((h * 0.5) / (0.5 * pxPerUnit)));
  for (let hs = -maxHalfZ; hs <= maxHalfZ; hs++) {
    const val = hs * 0.5;
    const py = Math.round(cy + val * pxPerUnit);
    const isInt = hs % 2 === 0;
    if (py >= 0 && py < h) {
      const col = val === 0 ? [210, 45, 45] : (isInt ? [230, 175, 175] : [238, 225, 225]);
      canvas.drawLine(0, py, w - 1, py, col, val === 0 ? 2 : 1);
      if (isInt) {
        canvas.drawText(4, py + 2, `z=${fmtSigned(val, 0)}`, [185, 30, 30], 1, [255, 255, 255, 210]);
      }
    }
  }

  const halfW = footprintW * 0.5 * pxPerUnit;
  const halfD = effD * 0.5 * pxPerUnit;
  canvas.strokeRect(cx - halfW, cy - halfD, cx + halfW, cy + halfD, [40, 170, 80], 1);
  if (Math.abs(effD - footprintW) / Math.max(footprintW, 1e-4) < 0.15) {
    const rHalf = 0.5 * (halfW + halfD);
    canvas.drawEllipseOutline(cx - rHalf, cy - rHalf, cx + rHalf, cy + rHalf, [220, 130, 20], 1);
  }
  return canvas;
}

function main() {
  const { positionals, flags } = parseCliArgs(process.argv.slice(2));
  if (positionals.length < 2 || flags.help) {
    console.error(
      'Usage: node scripts/crop-reference-sheet.mjs <input> <out_dir> [--grid 3x2] [--labels front,rear,left,right,top,details] [--footprint 4.85] [--depth D] [--datum auto|ground|floating] [--label-cut frac]',
    );
    process.exit(flags.help ? 0 : 1);
  }

  const inputPath = positionals[0];
  const outDir = positionals[1];
  const gridStr = String(flags.grid || '3x2').toLowerCase();
  const [cols, rows] = gridStr.split('x').map((v) => parseInt(v, 10));
  const layoutStr = flags.layout ? String(flags.layout) : null;
  const footprint = flags.footprint != null ? parseFloat(flags.footprint) : 4.85;
  const depthArg = flags.depth != null ? parseFloat(flags.depth) : null;
  const datumMode = String(flags.datum || 'auto');
  const labelCut = flags['label-cut'] != null ? parseFloat(flags['label-cut']) : null;

  fs.mkdirSync(outDir, { recursive: true });
  const sheetImg = compositeOnWhite(loadImage(inputPath));
  const sheetCanvas = RasterCanvas.fromImage(sheetImg);
  const W = sheetImg.width;
  const H = sheetImg.height;

  // Helper: find best vertical white-gutter split X coordinates inside a row strip
  // Handles uneven view widths (e.g. wide FRONT + narrow RIGHT + wide BACK in the same row!)
  function findRowSplitXs(rowY0, rowY1, count) {
    if (count <= 1) return [0, W];
    const rowSlice = sheetCanvas.crop(0, rowY0, W, rowY1);
    const rMask = detectForegroundMask(rowSlice.data, rowSlice.width, rowSlice.height, { distThresh: 16.0 });
    const colCnt = new Int32Array(W);
    for (let y = 0; y < rowSlice.height; y++) {
      const ro = y * W;
      for (let x = 0; x < W; x++) if (rMask[ro + x]) colCnt[x]++;
    }
    // Find contiguous low-density gutter runs (<= 2 foreground px, ignores thin baseline shadow)
    const gutters = [];
    let inGap = false, gStart = 0;
    for (let x = 0; x < W; x++) {
      const isEmpty = colCnt[x] <= 2;
      if (isEmpty && !inGap) { inGap = true; gStart = x; }
      else if (!isEmpty && inGap) {
        inGap = false;
        if (gStart > 12 && x < W - 12) gutters.push({ start: gStart, end: x, width: x - gStart, mid: Math.floor((gStart + x) / 2) });
      }
    }
    const splits = [0];
    for (let k = 1; k < count; k++) {
      const nominal = Math.floor((W * k) / count);
      const searchRad = Math.floor(W / (count * 2.2));
      const cands = gutters.filter((g) => Math.abs(g.mid - nominal) <= searchRad && g.width >= 10);
      if (cands.length > 0) {
        cands.sort((a, b) => b.width - a.width);
        splits.push(cands[0].mid);
      } else {
        splits.push(nominal);
      }
    }
    splits.push(W);
    return splits;
  }

  // Build cell specs: either per-row variable layout (`--layout front,right,rear;left,iso`) or uniform `--grid CxR`
  const cellSpecs = [];
  if (layoutStr) {
    const rowGroups = layoutStr
      .split(';')
      .map((r) => r.split(',').map((s) => s.trim()).filter(Boolean))
      .filter((g) => g.length > 0);
    const ph = Math.floor(H / rowGroups.length);
    for (let r = 0; r < rowGroups.length; r++) {
      const grp = rowGroups[r];
      const ry0 = r * ph;
      const ry1 = r === rowGroups.length - 1 ? H : (r + 1) * ph;
      const xs = findRowSplitXs(ry0 + 6, ry1 - 6, grp.length);
      for (let c = 0; c < grp.length; c++) {
        cellSpecs.push({ name: grp[c], x0: xs[c] + 4, y0: ry0 + 6, x1: xs[c + 1] - 4, ph: ry1 - ry0 });
      }
    }
  } else {
    const labels = String(flags.labels || 'front,rear,left,right,top,details')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const ph = Math.floor(H / rows);
    for (let r = 0; r < rows; r++) {
      const ry0 = r * ph;
      const ry1 = r === rows - 1 ? H : (r + 1) * ph;
      const xs = findRowSplitXs(ry0 + 6, ry1 - 6, cols);
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        if (idx >= labels.length) break;
        cellSpecs.push({ name: labels[idx], x0: xs[c] + 4, y0: ry0 + 6, x1: xs[c + 1] - 4, ph: ry1 - ry0 });
      }
    }
  }
  const labels = cellSpecs.map((c) => c.name);

  // Pass 1: crop all cells so TOP aspect ratio informs non-square LEFT/RIGHT depth scaling
  const cropped = {};
  for (const cell of cellSpecs) {
    const { name, x0, y0, x1, ph } = cell;
    const cutH = labelCut != null
      ? Math.floor(ph * (name !== 'details' ? labelCut : Math.min(0.92, labelCut + 0.04))) - 6
      : ph - 12;

    const sub = sheetCanvas.crop(x0, y0, x1, y0 + cutH);
    let mask = detectForegroundMask(sub.data, sub.width, sub.height, { distThresh: 16.0 });
    if (labelCut == null && name !== 'details') {
      mask = stripBottomCaptionComponents(mask, sub.width, sub.height);
    }
    const [bx0, by0, bx1, by1] = findTightBbox(mask, sub.width, sub.height, 8);
    const cropImg = sub.crop(bx0, by0, bx1, by1);
    const cropM = cropMask(mask, sub.width, bx0, by0, bx1, by1);
    savePng(path.join(outDir, `${name}.png`), cropImg);
    cropped[name] = { cropImg, cropMask: cropM };
  }

  // Resolve world depth D for LEFT/RIGHT views and TOP grid
  let effectiveDepth = footprint;
  let depthSource = 'footprint_square';
  if (depthArg != null && !Number.isNaN(depthArg)) {
    effectiveDepth = depthArg;
    depthSource = 'explicit_depth';
  } else if (cropped.top) {
    const { cropImg, cropMask: tmask } = cropped.top;
    const ext = getMaskExtents(tmask, cropImg.width, cropImg.height);
    if (ext.count > 0) {
      const tw = ext.xMax - ext.xMin + 1;
      const th = ext.yMax - ext.yMin + 1;
      const dwRatio = th / Math.max(tw, 1);
      if (Math.abs(dwRatio - 1.0) > 0.12) {
        effectiveDepth = Number((footprint * dwRatio).toFixed(3));
        depthSource = 'inferred_from_top';
      }
    }
  }

  const report = {
    sheet: [W, H],
    footprint,
    depth: effectiveDepth,
    depth_source: depthSource,
    views: {},
  };

  for (const name of labels) {
    const { cropImg, cropMask: cmask } = cropped[name];
    const cw = cropImg.width;
    const ch = cropImg.height;
    const info = { w: cw, h: ch, aspect_h_over_w: Number((ch / Math.max(cw, 1)).toFixed(4)) };

    if (['front', 'rear', 'left', 'right'].includes(name)) {
      const spanU = name === 'left' || name === 'right' ? effectiveDepth : footprint;
      const datum = detectElevationDatum(cmask, cw, ch, datumMode);
      const refW = datum.ref_width_px;
      const datumY = datum.datum_y;
      const topY = datum.top_y;
      const bottomY = datum.bottom_y;
      const pxPerU = Math.max(1.0, refW / spanU);
      const rockDepthU = Math.max(0.0, (bottomY - datumY) / pxPerU);
      const aboveRimU = Math.max(0.0, (datumY - topY + 1) / pxPerU);

      Object.assign(info, {
        datum_type: datum.datum_type,
        span_units: Number(spanU.toFixed(3)),
        island_w_px: Math.round(refW),
        rim_y_px: datumY,
        px_per_unit: Number(pxPerU.toFixed(2)),
        rock_depth_units: Number(rockDepthU.toFixed(3)),
        above_rim_units: Number(aboveRimU.toFixed(3)),
        total_height_units: Number((rockDepthU + aboveRimU).toFixed(3)),
      });

      const ruler = drawElevationRuler(cropImg, refW, datumY, datum.datum_type, spanU, name.toUpperCase());
      savePng(path.join(outDir, `${name}_grid.png`), ruler);
    } else if (name === 'top') {
      const gridTop = drawTopGrid(cropImg, footprint, effectiveDepth);
      savePng(path.join(outDir, 'top_grid.png'), gridTop);
    }

    report.views[name] = info;
  }

  fs.writeFileSync(path.join(outDir, 'metrics.json'), JSON.stringify(report, null, 2), 'utf-8');
  console.log(JSON.stringify(report, null, 2));
}

main();
