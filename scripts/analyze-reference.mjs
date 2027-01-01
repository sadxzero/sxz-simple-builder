#!/usr/bin/env node
/**
 * Stage-0 zero-Python geometric metrology, architectural tier/slope detector,
 * shading-derived surface relief map, Lab K-Means++ color-zone analyzer,
 * and ready-to-use Sculta Z-up authoring spec generator.
 *
 * Works identically on:
 *   1. Multi-view orthographic turnaround directories (from crop-reference-sheet.mjs)
 *   2. Single concept-art / isometric reference images (--mode single)
 *
 * Usage:
 *   node scripts/analyze-reference.mjs buildings/<slug>/reference-views --footprint 5.0
 *   node scripts/analyze-reference.mjs ref.jpg --mode single --out buildings/<slug>/reference-views --footprint 5.0
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  RasterCanvas,
  buildScultaSpec,
  compositeOnWhite,
  computeMaskAndHoleRatio,
  computeReliefNormalMap,
  computeSymmetryLR,
  computeTopMetrics,
  cropMask,
  detectArchitecturalTiers,
  detectDominantSlopes,
  detectElevationDatum,
  extractHeightProfile,
  extractPaletteZones,
  findTightBbox,
  getMaskExtents,
  loadImage,
  medianOf,
  parseCliArgs,
  savePng,
} from './lib/ref-image-core.mjs';

function hexToRgb(hx) {
  return [
    parseInt(hx.slice(1, 3), 16),
    parseInt(hx.slice(3, 5), 16),
    parseInt(hx.slice(5, 7), 16),
  ];
}

function renderAnnotatedView(img, tiers, visSegs, datumY, title) {
  const canvas = RasterCanvas.fromImage(compositeOnWhite(img));
  const w = canvas.width;

  // Datum baseline
  canvas.drawLine(0, datumY, w - 1, datumY, [220, 40, 40], 2);

  // Detected architectural tiers
  for (const t of tiers) {
    const py = t.py;
    canvas.drawLine(0, py, w - 1, py, [25, 165, 95], 2);
    const sign = t.y_u >= 0 ? '+' : '';
    canvas.drawText(
      4,
      Math.max(14, py - 11),
      `y=${sign}${t.y_u.toFixed(2)} (${t.hint})`,
      [15, 120, 65],
      1,
      [255, 255, 255, 215],
    );
  }

  // Strongest angled slope segments
  for (let i = 0; i < Math.min(10, visSegs.length); i++) {
    const [x1, y1, x2, y2] = visSegs[i].seg;
    canvas.drawLine(x1, y1, x2, y2, [240, 120, 20], 2);
  }
  if (visSegs.length > 0) {
    const { ang, seg: [x1, y1, x2, y2] } = visSegs[0];
    canvas.drawText(
      Math.round(0.5 * (x1 + x2)),
      Math.max(14, Math.round(0.5 * (y1 + y2)) - 10),
      `${ang.toFixed(0)}deg`,
      [200, 70, 0],
      1,
      [255, 255, 255, 215],
    );
  }

  canvas.drawText(6, 4, title, [25, 28, 36], 1, [255, 255, 255, 225]);
  return canvas;
}

function drawPaletteStrip(zones, width) {
  const barH = 56;
  const strip = new RasterCanvas(width, barH, [242, 243, 246, 255]);
  if (!zones || zones.length === 0) return strip;

  const n = zones.length;
  const cw = Math.max(1, Math.floor(width / n));
  for (let idx = 0; idx < n; idx++) {
    const z = zones[idx];
    const x0 = idx * cw + 4;
    const x1 = idx < n - 1 ? (idx + 1) * cw - 4 : width - 4;
    const rgb = hexToRgb(z.hex);
    strip.fillRect(x0, 4, x1, 28, rgb);
    strip.strokeRect(x0, 4, x1, 28, [90, 95, 105], 1);
    strip.drawText(x0 + 2, 32, `${z.hex} ${z.area_pct.toFixed(0)}%`, [30, 32, 38]);
    strip.drawText(x0 + 2, 43, `y:${z.y_min_u.toFixed(1)}..${z.y_max_u.toFixed(1)}`, [95, 100, 112]);
  }
  return strip;
}

function analyzeElevationImage(imgPath, footprintW, datumMode = 'auto') {
  const rawImg = loadImage(imgPath);
  const { mask: rawMask, holeRatio } = computeMaskAndHoleRatio(rawImg);

  const [x0, y0, x1, y1] = findTightBbox(rawMask, rawImg.width, rawImg.height, 8);
  const cropImg = RasterCanvas.fromImage(compositeOnWhite(rawImg)).crop(x0, y0, x1, y1);
  const mask = cropMask(rawMask, rawImg.width, x0, y0, x1, y1);
  const cw = cropImg.width;
  const ch = cropImg.height;

  const datum = detectElevationDatum(mask, cw, ch, datumMode);
  const refW = datum.ref_width_px;
  const datumY = datum.datum_y;
  const topY = datum.top_y;
  const bottomY = datum.bottom_y;
  const pxPerU = Math.max(1.0, refW / footprintW);

  const ext = getMaskExtents(mask, cw, ch);
  const cxPx = ext.count > 0 ? 0.5 * (ext.xMin + ext.xMax) : cw * 0.5;
  const widthU = ext.count > 0 ? (ext.xMax - ext.xMin + 1) / pxPerU : footprintW;
  const heightU = ext.count > 0 ? (bottomY - topY + 1) / pxPerU : 0;

  const profile = extractHeightProfile(mask, cw, topY, bottomY, datumY, cxPx, pxPerU, 20);
  const tiers = detectArchitecturalTiers(mask, cw, topY, bottomY, datumY, pxPerU, footprintW);
  const { slopes, visSegs } = detectDominantSlopes(cropImg.data, cw, ch, mask, pxPerU);
  const symLR = computeSymmetryLR(mask, cw, ch);

  const viewData = {
    datum_type: datum.datum_type,
    px_per_unit: Number(pxPerU.toFixed(2)),
    width_u: Number(widthU.toFixed(3)),
    height_u: Number(heightU.toFixed(3)),
    aspect_h_over_w: Number((heightU / Math.max(widthU, 1e-4)).toFixed(4)),
    center_offset_x_u: Number(((cxPx - cw * 0.5) / pxPerU).toFixed(3)),
    symmetry_lr: symLR,
    interior_hole_ratio: holeRatio,
    tiers: tiers.map(({ py: _py, ...rest }) => rest),
    slopes_deg: slopes,
    height_profile: profile,
  };

  return {
    data: viewData,
    img: cropImg,
    mask,
    tiers,
    visSegs,
    datumY,
    topY,
    bottomY,
    cxPx,
    pxPerU,
  };
}

function main() {
  const { positionals, flags } = parseCliArgs(process.argv.slice(2));
  if (positionals.length < 1 || flags.help) {
    console.error(
      'Usage: node scripts/analyze-reference.mjs <views_dir|image> [--mode auto|turnaround|single] [--out dir] [--footprint 5.0] [--depth D] [--datum auto|ground|floating]',
    );
    process.exit(flags.help ? 0 : 1);
  }

  const inputPath = positionals[0];
  let mode = String(flags.mode || 'auto');
  if (mode === 'auto') {
    const st = fs.statSync(inputPath);
    mode = st.isFile() ? 'single' : 'turnaround';
  }
  const footprint = flags.footprint != null ? parseFloat(flags.footprint) : 5.0;
  const depthArg = flags.depth != null ? parseFloat(flags.depth) : null;
  const datumMode = String(flags.datum || 'auto');

  let outDir;
  let report;

  if (mode === 'single') {
    outDir = flags.out ? String(flags.out) : path.dirname(path.resolve(inputPath));
    fs.mkdirSync(outDir, { recursive: true });

    const res = analyzeElevationImage(inputPath, footprint, datumMode);
    const { zones, segVis } = extractPaletteZones(
      res.img, res.mask, res.topY, res.bottomY, res.datumY, res.cxPx, res.pxPerU,
    );
    const relief = computeReliefNormalMap(res.img, res.mask);

    const th = 360;
    const ann = renderAnnotatedView(
      res.img, res.tiers, res.visSegs, res.datumY,
      `SINGLE (${res.data.datum_type}) H/W=${res.data.aspect_h_over_w.toFixed(2)}`,
    );
    relief.drawText(6, 4, 'SURFACE RELIEF / NORMALS', [25, 28, 36], 1, [255, 255, 255, 220]);
    segVis.drawText(6, 4, 'COLOR ZONES (K-MEANS)', [25, 28, 36], 1, [255, 255, 255, 220]);

    const pw = Math.max(160, Math.round((ann.width * th) / Math.max(1, ann.height)));
    const p1 = ann.resize(pw, th);
    const p2 = relief.resize(pw, th);
    const p3 = segVis.resize(pw, th);

    const gap = 10;
    const sheetW = pw * 3 + gap * 4;
    const palStrip = drawPaletteStrip(zones, sheetW);
    const sheet = new RasterCanvas(sheetW, th + palStrip.height + gap * 2, [235, 237, 241, 255]);
    sheet.paste(p1, gap, gap);
    sheet.paste(p2, gap * 2 + pw, gap);
    sheet.paste(p3, gap * 3 + pw * 2, gap);
    sheet.paste(palStrip, 0, th + gap * 2);
    savePng(path.join(outDir, 'analysis_sheet.png'), sheet);

    report = {
      mode: 'single',
      footprint_units: footprint,
      envelope: {
        width_x_u: res.data.width_u,
        height_y_u: res.data.height_u,
        height_to_width_ratio: res.data.aspect_h_over_w,
        discrepancies: [],
      },
      views: { single: res.data },
      palette_zones: zones,
    };
    report.sculta_spec = buildScultaSpec(report);
  } else {
    const viewsDir = inputPath;
    outDir = flags.out ? String(flags.out) : viewsDir;
    fs.mkdirSync(outDir, { recursive: true });

    const viewsOut = {};
    const annotatedPanels = [];
    let primaryRes = null;

    // Analyze TOP first so non-square WxD buildings scale LEFT/RIGHT by depth D
    let topData = null;
    let topCanvas = null;
    const topPath = path.join(viewsDir, 'top.png');
    if (fs.existsSync(topPath)) {
      const topRaw = loadImage(topPath);
      const { mask: tMask } = computeMaskAndHoleRatio(topRaw);
      const [tx0, ty0, tx1, ty1] = findTightBbox(tMask, topRaw.width, topRaw.height, 8);
      topCanvas = RasterCanvas.fromImage(compositeOnWhite(topRaw)).crop(tx0, ty0, tx1, ty1);
      const tMaskC = cropMask(tMask, topRaw.width, tx0, ty0, tx1, ty1);
      topData = computeTopMetrics(tMaskC, topCanvas.width, topCanvas.height, footprint);
    }

    let effectiveDepth = footprint;
    let depthSource = 'footprint_square';
    if (depthArg != null && !Number.isNaN(depthArg)) {
      effectiveDepth = depthArg;
      depthSource = 'explicit_depth';
    } else if (topData && Math.abs((topData.depth_to_width_ratio ?? 1.0) - 1.0) > 0.12) {
      effectiveDepth = Number(topData.depth_z_u.toFixed(3));
      depthSource = 'inferred_from_top';
    }

    for (const vname of ['front', 'rear', 'left', 'right']) {
      const vpath = path.join(viewsDir, `${vname}.png`);
      if (!fs.existsSync(vpath)) continue;
      const spanU = vname === 'left' || vname === 'right' ? effectiveDepth : footprint;
      const res = analyzeElevationImage(vpath, spanU, datumMode);
      res.data.span_units = Number(spanU.toFixed(3));
      viewsOut[vname] = res.data;
      if (!primaryRes) primaryRes = res;
      const ann = renderAnnotatedView(
        res.img, res.tiers, res.visSegs, res.datumY,
        `${vname.toUpperCase()} H=${res.data.height_u.toFixed(2)}u sym=${res.data.symmetry_lr.toFixed(2)}`,
      );
      annotatedPanels.push(ann);
    }

    if (topData && topCanvas) {
      viewsOut.top = topData;
      topCanvas.drawText(
        6, 4,
        `TOP circ=${(topData.circularity ?? 0).toFixed(2)} D/W=${(topData.depth_to_width_ratio ?? 1).toFixed(2)}`,
        [25, 28, 36], 1, [255, 255, 255, 220],
      );
      annotatedPanels.push(topCanvas);
    }

    let zones = [];
    if (primaryRes) {
      zones = extractPaletteZones(
        primaryRes.img, primaryRes.mask, primaryRes.topY, primaryRes.bottomY,
        primaryRes.datumY, primaryRes.cxPx, primaryRes.pxPerU,
      ).zones;
    }

    const discrepancies = [];
    const frontH = viewsOut.front?.height_u;
    const rearH = viewsOut.rear?.height_u;
    const leftH = viewsOut.left?.height_u;
    const rightH = viewsOut.right?.height_u;
    const heights = [frontH, rearH, leftH, rightH].filter((v) => typeof v === 'number');
    const meanH = heights.length > 0 ? medianOf(heights) : 0;

    if (frontH && rearH) {
      const pct = (Math.abs(frontH - rearH) / Math.max(frontH, rearH)) * 100;
      if (pct > 6.0) {
        discrepancies.push(`FRONT height (${frontH.toFixed(2)}u) vs REAR (${rearH.toFixed(2)}u) differ by ${pct.toFixed(1)}%`);
      }
    }
    if (leftH && rightH) {
      const pct = (Math.abs(leftH - rightH) / Math.max(leftH, rightH)) * 100;
      if (pct > 6.0) {
        discrepancies.push(`LEFT height (${leftH.toFixed(2)}u) vs RIGHT (${rightH.toFixed(2)}u) differ by ${pct.toFixed(1)}%`);
      }
    }

    const widthX = viewsOut.front?.width_u ?? footprint;
    const depthZ = viewsOut.top?.depth_z_u ?? viewsOut.right?.width_u ?? footprint;

    if (annotatedPanels.length > 0) {
      const th = 280;
      const scaled = annotatedPanels.map((p) => {
        const pw = Math.max(140, Math.round((p.width * th) / Math.max(1, p.height)));
        return p.resize(pw, th);
      });
      const gap = 10;
      const sheetW = scaled.reduce((s, p) => s + p.width, 0) + gap * (scaled.length + 1);
      const palStrip = drawPaletteStrip(zones, sheetW);
      const sheet = new RasterCanvas(sheetW, th + palStrip.height + gap * 2, [235, 237, 241, 255]);
      let cx = gap;
      for (const p of scaled) {
        sheet.paste(p, cx, gap);
        cx += p.width + gap;
      }
      sheet.paste(palStrip, 0, th + gap * 2);
      savePng(path.join(outDir, 'analysis_sheet.png'), sheet);
    }

    report = {
      mode: 'turnaround',
      footprint_units: footprint,
      depth_units: Number(effectiveDepth.toFixed(3)),
      depth_source: depthSource,
      envelope: {
        width_x_u: Number(widthX.toFixed(3)),
        depth_z_u: Number(depthZ.toFixed(3)),
        height_y_u: Number(meanH.toFixed(3)),
        height_to_width_ratio: Number((meanH / Math.max(widthX, 1e-4)).toFixed(4)),
        depth_to_width_ratio: Number((depthZ / Math.max(widthX, 1e-4)).toFixed(4)),
        discrepancies,
      },
      views: viewsOut,
      palette_zones: zones,
    };
    report.sculta_spec = buildScultaSpec(report);
  }

  const outJson = path.join(outDir, 'analysis.json');
  fs.writeFileSync(outJson, JSON.stringify(report, null, 2), 'utf-8');
  console.log(JSON.stringify(report, null, 2));
}

main();
