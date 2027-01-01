import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RasterCanvas, decodeViaOsFallback, loadImage, savePng } from '../scripts/lib/ref-image-core.mjs';

const ROOT = process.cwd();

function runNode(args: string[]): string {
  return execFileSync(process.execPath, args, {
    cwd: ROOT,
    encoding: 'utf-8',
    timeout: 30_000,
  });
}

function drawGroundedHouse(
  {
    size = 320,
    wallColor = [180, 120, 90] as [number, number, number],
    roofColor = [45, 95, 200] as [number, number, number],
    wallW = 200,
    wallH = 100,
    roofH = 100,
    windows = true,
    altWindows = false,
  } = {},
): RasterCanvas {
  const c = new RasterCanvas(size, size, [255, 255, 255, 255]);
  const cx = Math.floor(size / 2);
  const baseY = 280;
  const x0 = cx - Math.floor(wallW / 2);
  const x1 = cx + Math.floor(wallW / 2);
  const eaveY = baseY - wallH;
  const peakY = eaveY - roofH;

  c.fillRect(x0, eaveY, x1, baseY, wallColor);
  c.fillPolygon(
    [
      [x0, eaveY],
      [x1, eaveY],
      [cx, peakY],
    ],
    roofColor,
  );
  if (windows) {
    if (altWindows) {
      // Shifted single central tall door + high tiny window -> same outer silhouette, different internal edges!
      c.fillRect(cx - 18, eaveY + 35, cx + 18, baseY - 2, [255, 255, 255]);
      c.fillRect(cx - 12, peakY + 42, cx + 12, peakY + 64, [245, 210, 90]);
    } else {
      // Pure white interior windows (must NOT become mask holes!)
      c.fillRect(cx - 60, eaveY + 25, cx - 20, baseY - 25, [255, 255, 255]);
      c.fillRect(cx + 20, eaveY + 25, cx + 60, baseY - 25, [255, 255, 255]);
    }
  }
  return c;
}

describe('Stage-0 Pure-Node Reference Metrology, Sculta Spec & Stage-4 Diff Comparator', () => {
  let tmpDir: string;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sxz-ref-node-'));

    // 1. Grounded house silhouette (200px wide => 4.0u at 50 px/u, wall 2.0u + 45-deg roof 2.0u = 4.0u)
    const house = drawGroundedHouse();
    savePng(path.join(tmpDir, 'single_house.png'), house);

    // 2. Synthetic 3x2 turnaround sheet (front, rear, left, right, top, details)
    const sheet = new RasterCanvas(960, 640, [255, 255, 255, 255]);
    for (let idx = 0; idx < 4; idx++) {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      sheet.paste(house, col * 320, row * 320);
    }
    const top = new RasterCanvas(320, 320, [255, 255, 255, 255]);
    top.fillRect(60, 60, 260, 260, [45, 95, 200]);
    top.fillEllipse(110, 110, 210, 210, [220, 175, 55]);
    sheet.paste(top, 320, 320);
    sheet.paste(top, 640, 320);
    savePng(path.join(tmpDir, 'turnaround_sheet.png'), sheet);

    // 3. Single-view shaded dome + terracotta base for relief/pseudo-normal & palette extraction
    const sv = new RasterCanvas(320, 320, [252, 252, 252, 255]);
    sv.fillRect(80, 170, 240, 280, [210, 115, 65]);
    for (let y = 90; y <= 175; y++) {
      for (let x = 90; x <= 230; x++) {
        const dx = (x - 160) / 70;
        const dy = (y - 165) / 70;
        const r2 = dx * dx + dy * dy;
        if (r2 <= 1.0) {
          const nz = Math.sqrt(Math.max(0, 1.0 - r2));
          const shade = Math.max(0.25, Math.min(1.0, 0.55 + 0.45 * (-0.4 * dx - 0.5 * dy + 0.75 * nz)));
          sv.setPixel(x, y, [Math.round(50 * shade), Math.round(195 * shade), Math.round(235 * shade)]);
        }
      }
    }
    savePng(path.join(tmpDir, 'shaded_single.png'), sv);

    // 4. Comparison fixtures: identical, narrow, shifted-edges, and lighter-roof color shift
    const refDir = path.join(tmpDir, 'cmp_ref');
    const renSame = path.join(tmpDir, 'cmp_same');
    const renNarrow = path.join(tmpDir, 'cmp_narrow');
    const renAltEdges = path.join(tmpDir, 'cmp_alt_edges');
    const renLightRoof = path.join(tmpDir, 'cmp_light_roof');
    for (const d of [refDir, renSame, renNarrow, renAltEdges, renLightRoof]) {
      fs.mkdirSync(d, { recursive: true });
    }
    savePng(path.join(refDir, 'front.png'), house);
    savePng(path.join(renSame, 'front.png'), house);
    savePng(path.join(renNarrow, 'front.png'), drawGroundedHouse({ wallW: 120, windows: false }));
    savePng(path.join(renAltEdges, 'front.png'), drawGroundedHouse({ altWindows: true }));
    savePng(path.join(renLightRoof, 'front.png'), drawGroundedHouse({ roofColor: [185, 215, 250] }));

    // 5. Non-square 8x4 turnaround sheet (30 px/u => W=8u -> 240px, D=4u -> 120px, H=6u -> 180px)
    const rectSheet = new RasterCanvas(960, 640, [255, 255, 255, 255]);
    const makePanel = (wPx: number, hPx: number) => {
      const p = new RasterCanvas(320, 320, [255, 255, 255, 255]);
      p.fillRect(160 - Math.floor(wPx / 2), 280 - hPx, 160 + Math.floor(wPx / 2), 280, [70, 140, 210]);
      return p;
    };
    const rFront = makePanel(240, 180);
    const rSide = makePanel(120, 180);
    const rTop = new RasterCanvas(320, 320, [255, 255, 255, 255]);
    rTop.fillRect(40, 100, 280, 220, [45, 95, 200]);
    const panels = [rFront, rFront, rSide, rSide, rTop, rTop];
    panels.forEach((p, idx) => rectSheet.paste(p, (idx % 3) * 320, Math.floor(idx / 3) * 320));
    savePng(path.join(tmpDir, 'rect_8x4_sheet.png'), rectSheet);
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('crops turnaround sheet with border-seeded mask (0 holes on white windows) and detects grounded datum', () => {
    const viewsDir = path.join(tmpDir, 'views_turnaround');
    const stdout = runNode([
      'scripts/crop-reference-sheet.mjs',
      path.join(tmpDir, 'turnaround_sheet.png'),
      viewsDir,
      '--footprint',
      '4.0',
    ]);
    const report = JSON.parse(stdout);
    expect(report.views.front.datum_type).toBe('ground');
    expect(report.views.front.total_height_units).toBeCloseTo(4.0, 1);
    expect(fs.existsSync(path.join(viewsDir, 'front_grid.png'))).toBe(true);
    expect(fs.existsSync(path.join(viewsDir, 'top_grid.png'))).toBe(true);
  });

  it('analyzes turnaround views: exact eave tier, 45-deg roof pitch, symmetry, solid mask, palette zones & sculta_spec', () => {
    const viewsDir = path.join(tmpDir, 'views_turnaround');
    runNode(['scripts/analyze-reference.mjs', viewsDir, '--footprint', '4.0']);

    const analysisPath = path.join(viewsDir, 'analysis.json');
    const sheetPath = path.join(viewsDir, 'analysis_sheet.png');
    expect(fs.existsSync(analysisPath)).toBe(true);
    expect(fs.existsSync(sheetPath)).toBe(true);

    const analysis = JSON.parse(fs.readFileSync(analysisPath, 'utf-8'));
    expect(analysis.mode).toBe('turnaround');
    expect(analysis.envelope.width_x_u).toBeCloseTo(4.0, 1);
    expect(analysis.envelope.height_y_u).toBeCloseTo(4.0, 1);

    const front = analysis.views.front;
    expect(front.datum_type).toBe('ground');
    expect(front.symmetry_lr).toBeGreaterThan(0.95);
    expect(front.interior_hole_ratio).toBeLessThan(0.01);
    expect(front.height_profile.length).toBeGreaterThanOrEqual(15);

    const has45 = front.slopes_deg.some(
      (s: { angle_deg: number }) => Math.abs(s.angle_deg - 45) <= 3.0,
    );
    expect(has45).toBe(true);

    const hasEaveTier = front.tiers.some(
      (t: { y_u: number }) => Math.abs(t.y_u - 2.0) <= 0.25,
    );
    expect(hasEaveTier).toBe(true);

    expect(analysis.views.top.symmetry_lr).toBeGreaterThan(0.95);
    expect(analysis.views.top.occupancy_8x8).toHaveLength(8);
    expect(analysis.palette_zones.length).toBeGreaterThanOrEqual(2);

    // Upgrade 3: Ready-to-use Sculta Z-up coordinate spec
    expect(analysis.sculta_spec).toBeDefined();
    expect(analysis.sculta_spec.coord_system).toBe('sculta_z_up_to_sxz_y_up');
    expect(analysis.sculta_spec.footprint_x).toBeCloseTo(4.0, 1);
    expect(analysis.sculta_spec.total_height_z).toBeCloseTo(4.0, 1);
    expect(analysis.sculta_spec.eave_z).toBeCloseTo(2.0, 0);
    expect(Math.abs((analysis.sculta_spec.roof_pitch_deg ?? 0) - 45)).toBeLessThanOrEqual(3.0);
    expect(analysis.sculta_spec.plan_shape).toBe('square');
    expect(Object.keys(analysis.sculta_spec.material_palette).length).toBeGreaterThanOrEqual(2);
  });

  it('analyzes single-view shaded concept art with relief map, palette zones, and sculta_spec', () => {
    const outDir = path.join(tmpDir, 'single_out');
    runNode([
      'scripts/analyze-reference.mjs',
      path.join(tmpDir, 'shaded_single.png'),
      '--mode',
      'single',
      '--footprint',
      '4.0',
      '--out',
      outDir,
    ]);

    const analysisPath = path.join(outDir, 'analysis.json');
    const sheetPath = path.join(outDir, 'analysis_sheet.png');
    expect(fs.existsSync(analysisPath)).toBe(true);
    expect(fs.existsSync(sheetPath)).toBe(true);

    const analysis = JSON.parse(fs.readFileSync(analysisPath, 'utf-8'));
    expect(analysis.mode).toBe('single');
    expect(analysis.views.single.height_profile.length).toBeGreaterThanOrEqual(15);
    expect(analysis.palette_zones.length).toBeGreaterThanOrEqual(2);
    expect(analysis.palette_zones[0].hex).toMatch(/^#[0-9a-f]{6}$/);
    expect(analysis.sculta_spec.footprint_x).toBeCloseTo(4.0, 1);
  });

  it('computes Silhouette IoU, internal edge alignment, per-zone CIE Lab Delta-E, and actionable hints', () => {
    // Identical pair -> ~100% IoU, ~100% edge alignment, ~0 Delta-E, 0 actionable hints
    const sameJson = path.join(tmpDir, 'cmp_same.json');
    runNode([
      'scripts/compare-views.mjs',
      path.join(tmpDir, 'cmp_ref'),
      path.join(tmpDir, 'cmp_same'),
      path.join(tmpDir, 'cmp_same.png'),
      '--views',
      'front',
      '--json-out',
      sameJson,
    ]);
    const sameMetrics = JSON.parse(fs.readFileSync(sameJson, 'utf-8'));
    expect(sameMetrics.views.front.iou_pct).toBeGreaterThanOrEqual(98.5);
    expect(sameMetrics.views.front.underbuilt_pct).toBeLessThan(1.0);
    expect(sameMetrics.views.front.edge_alignment_pct).toBeGreaterThanOrEqual(95.0);
    expect(sameMetrics.views.front.color_delta_e).toBeLessThan(1.5);
    expect(sameMetrics.actionable_hints).toHaveLength(0);

    // Narrow render -> low IoU, high underbuilt, high aspect error, actionable UNDERBUILT hints
    const narrowJson = path.join(tmpDir, 'cmp_narrow.json');
    runNode([
      'scripts/compare-views.mjs',
      path.join(tmpDir, 'cmp_ref'),
      path.join(tmpDir, 'cmp_narrow'),
      path.join(tmpDir, 'cmp_narrow.png'),
      '--views',
      'front',
      '--json-out',
      narrowJson,
    ]);
    const narrowMetrics = JSON.parse(fs.readFileSync(narrowJson, 'utf-8'));
    expect(narrowMetrics.views.front.iou_pct).toBeLessThan(85);
    expect(narrowMetrics.views.front.underbuilt_pct).toBeGreaterThan(15);
    expect(narrowMetrics.views.front.aspect_err_pct).toBeGreaterThan(20);
    expect(narrowMetrics.views.front.quadrant_errors).toHaveProperty('bottom_left');
    expect(
      narrowMetrics.actionable_hints.some((h: { direction?: string }) => h.direction === 'UNDERBUILT'),
    ).toBe(true);

    // Same outer silhouette, altered internal windows -> high IoU, LOW edge alignment!
    const altEdgesJson = path.join(tmpDir, 'cmp_alt_edges.json');
    runNode([
      'scripts/compare-views.mjs',
      path.join(tmpDir, 'cmp_ref'),
      path.join(tmpDir, 'cmp_alt_edges'),
      path.join(tmpDir, 'cmp_alt_edges.png'),
      '--views',
      'front',
      '--json-out',
      altEdgesJson,
    ]);
    const altEdges = JSON.parse(fs.readFileSync(altEdgesJson, 'utf-8'));
    expect(altEdges.views.front.iou_pct).toBeGreaterThanOrEqual(98.0);
    expect(altEdges.views.front.edge_alignment_pct).toBeLessThan(70.0);

    // Lighter roof color -> high IoU, high roof Delta-E with verdict 'too_light' & color hint
    const lightRoofJson = path.join(tmpDir, 'cmp_light_roof.json');
    runNode([
      'scripts/compare-views.mjs',
      path.join(tmpDir, 'cmp_ref'),
      path.join(tmpDir, 'cmp_light_roof'),
      path.join(tmpDir, 'cmp_light_roof.png'),
      '--views',
      'front',
      '--json-out',
      lightRoofJson,
    ]);
    const lightRoof = JSON.parse(fs.readFileSync(lightRoofJson, 'utf-8'));
    expect(lightRoof.views.front.iou_pct).toBeGreaterThanOrEqual(98.0);
    expect(lightRoof.views.front.zone_color_deltas.roof.delta_e).toBeGreaterThan(20);
    expect(lightRoof.views.front.zone_color_deltas.roof.verdict).toBe('too_light');
    expect(lightRoof.views.front.zone_color_deltas.plinth.delta_e).toBeLessThan(3);
    expect(
      lightRoof.actionable_hints.some((h: { target: string }) => h.target === 'front.color.roof'),
    ).toBe(true);
  });

  it('supports --single-ref 3/4 concept art comparison mode', () => {
    const outPng = path.join(tmpDir, 'single_cmp.png');
    const outJson = path.join(tmpDir, 'single_cmp.json');
    runNode([
      'scripts/compare-views.mjs',
      '--single-ref',
      path.join(tmpDir, 'cmp_ref', 'front.png'),
      path.join(tmpDir, 'cmp_narrow', 'front.png'),
      outPng,
      '--label',
      'trimetric',
      '--json-out',
      outJson,
    ]);
    expect(fs.existsSync(outPng)).toBe(true);
    const report = JSON.parse(fs.readFileSync(outJson, 'utf-8'));
    expect(report.mode).toBe('single_ref');
    expect(report.views.trimetric).toBeDefined();
    expect(report.views.trimetric.iou_pct).toBeLessThan(85);
    expect(report.actionable_hints.length).toBeGreaterThan(0);
  });

  it('scales non-square 8x4 turnaround views consistently via inferred TOP depth', () => {
    const rectViews = path.join(tmpDir, 'views_rect_8x4');
    const cropOut = runNode([
      'scripts/crop-reference-sheet.mjs',
      path.join(tmpDir, 'rect_8x4_sheet.png'),
      rectViews,
      '--footprint',
      '8.0',
    ]);
    const cropReport = JSON.parse(cropOut);
    expect(cropReport.depth_source).toBe('inferred_from_top');
    expect(cropReport.depth).toBeCloseTo(4.0, 0);
    expect(cropReport.views.front.total_height_units).toBeCloseTo(6.0, 1);
    expect(cropReport.views.left.total_height_units).toBeCloseTo(6.0, 1);
    expect(cropReport.views.right.total_height_units).toBeCloseTo(6.0, 1);

    runNode(['scripts/analyze-reference.mjs', rectViews, '--footprint', '8.0']);
    const analysis = JSON.parse(fs.readFileSync(path.join(rectViews, 'analysis.json'), 'utf-8'));
    expect(analysis.depth_source).toBe('inferred_from_top');
    expect(analysis.depth_units).toBeCloseTo(4.0, 0);
    expect(analysis.views.front.height_u).toBeCloseTo(6.0, 1);
    expect(analysis.views.left.height_u).toBeCloseTo(6.0, 1);
    expect(analysis.views.right.height_u).toBeCloseTo(6.0, 1);
    expect(analysis.envelope.height_y_u).toBeCloseTo(6.0, 1);
    expect(analysis.sculta_spec.plan_shape).toBe('rectangular');
  });

  it('auto-detects uneven white gutters in variable --layout sheets (e.g. 3+2 turnaround)', () => {
    const varSheet = new RasterCanvas(1000, 600, [255, 255, 255, 255]);
    // Top row (y=0..300): wide FRONT (x=20..360), narrow RIGHT (x=420..580), wide REAR (x=640..980)
    varSheet.fillRect(20, 40, 360, 260, [180, 120, 90]);
    varSheet.fillRect(420, 40, 580, 260, [45, 95, 200]);
    varSheet.fillRect(640, 40, 980, 260, [180, 120, 90]);
    // Bottom row (y=300..600): LEFT (x=140..300) and ISO (x=540..880)
    varSheet.fillRect(140, 340, 300, 560, [45, 95, 200]);
    varSheet.fillRect(540, 340, 880, 560, [90, 160, 110]);
    const sheetPath = path.join(tmpDir, 'var_3plus2_sheet.png');
    savePng(sheetPath, varSheet);

    const outDir = path.join(tmpDir, 'views_var_3plus2');
    const out = runNode([
      'scripts/crop-reference-sheet.mjs',
      sheetPath,
      outDir,
      '--layout',
      'front,right,rear;left,iso',
      '--footprint',
      '7.0',
      '--depth',
      '3.3',
    ]);
    const report = JSON.parse(out);
    // Wide FRONT (~340px) and narrow RIGHT (~160px) must NOT bleed into each other!
    expect(report.views.front.island_w_px).toBeGreaterThanOrEqual(330);
    expect(report.views.right.island_w_px).toBeLessThanOrEqual(170);
    expect(report.views.left.island_w_px).toBeLessThanOrEqual(170);
    expect(fs.existsSync(path.join(outDir, 'iso.png'))).toBe(true);
  });

  it('decodes real JPEG reference via loadImage and OS fallback cleanly', () => {
    const jpgPath = path.join(ROOT, 'buildings', 'orc-stronghold', 'reference.jpg');
    expect(fs.existsSync(jpgPath)).toBe(true);
    const loaded = loadImage(jpgPath);
    expect(loaded.width).toBeGreaterThan(100);
    expect(loaded.height).toBeGreaterThan(100);
    expect(loaded.data.length).toBe(loaded.width * loaded.height * 4);

    if (process.platform === 'win32' || process.platform === 'darwin') {
      const viaOs = decodeViaOsFallback(jpgPath);
      expect(viaOs.width).toBe(loaded.width);
      expect(viaOs.height).toBe(loaded.height);
      expect(viaOs.data.length).toBe(loaded.data.length);
    }
  });

  it('supports --render-prefix with fallback and exits with code 1 when 0 views match', () => {
    const refDir = path.join(tmpDir, 'prefix_ref');
    const renDir = path.join(tmpDir, 'prefix_ren');
    const emptyRenDir = path.join(tmpDir, 'prefix_empty');
    fs.mkdirSync(refDir, { recursive: true });
    fs.mkdirSync(renDir, { recursive: true });
    fs.mkdirSync(emptyRenDir, { recursive: true });

    const house = drawGroundedHouse();
    savePng(path.join(refDir, 'front.png'), house);
    savePng(path.join(refDir, 'rear.png'), house);
    // front uses prefixed capture_views name, rear falls back to unprefixed rear.png
    savePng(path.join(renDir, 'orc_v2_front.png'), house);
    savePng(path.join(renDir, 'rear.png'), house);

    const outPng = path.join(tmpDir, 'prefix_cmp.png');
    const outJson = path.join(tmpDir, 'prefix_cmp.json');
    runNode([
      'scripts/compare-views.mjs',
      refDir,
      renDir,
      outPng,
      '--views',
      'front,rear',
      '--render-prefix',
      'orc_v2',
      '--json-out',
      outJson,
    ]);
    const report = JSON.parse(fs.readFileSync(outJson, 'utf-8'));
    expect(Object.keys(report.views).sort()).toEqual(['front', 'rear']);
    expect(report.views.front.iou_pct).toBeGreaterThanOrEqual(98.5);
    expect(report.views.rear.iou_pct).toBeGreaterThanOrEqual(98.5);

    const missing = spawnSync(
      process.execPath,
      [
        'scripts/compare-views.mjs',
        refDir,
        emptyRenDir,
        path.join(tmpDir, 'missing_cmp.png'),
        '--views',
        'front,rear',
        '--render-prefix',
        'orc_v2',
      ],
      { cwd: ROOT, encoding: 'utf-8', timeout: 30_000 },
    );
    expect(missing.status).toBe(1);
    expect(missing.stderr).toMatch(/No matching views found/i);
  });
});
