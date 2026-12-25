import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function runPython(args: string[]): string {
  return execFileSync('python', args, {
    cwd: ROOT,
    encoding: 'utf-8',
    timeout: 30_000,
  });
}

describe('Stage-0 Reference Metrology, Relief & Stage-4 Silhouette IoU', () => {
  let tmpDir: string;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sxz-ref-analysis-'));

    // Generate deterministic synthetic fixtures via Python PIL/NumPy
    const fixtureScript = `
import os, sys, numpy as np
from PIL import Image, ImageDraw

out = sys.argv[1]

# 1. Grounded house silhouette: wall 200px wide x 100px tall (2.0u), exact 45-deg gable roof 100px tall (1.0u)
#    plus PURE WHITE interior windows to prove border-seeded Lab floodfill creates 0 interior holes!
#    Total width = 200px (=> 4.0u at footprint=4.0 => 50 px/u), total height = 200px (=> 4.0u: wall 2.0u + roof 2.0u)
def draw_grounded_house(size=(320, 320), wall_color=(180, 120, 90), roof_color=(45, 95, 200)):
    im = Image.new("RGB", size, (255, 255, 255))
    d = ImageDraw.Draw(im)
    cx = size[0] // 2
    base_y = 280
    wall_h = 100
    wall_w = 200
    x0, x1 = cx - wall_w // 2, cx + wall_w // 2
    eave_y = base_y - wall_h
    peak_y = eave_y - 100  # 100px rise over 100px half-run => exact 45.0 deg slope!
    d.rectangle([x0, eave_y, x1, base_y], fill=wall_color)
    d.polygon([(x0, eave_y), (x1, eave_y), (cx, peak_y)], fill=roof_color)
    # Pure white windows inside wall (must NOT become holes!)
    d.rectangle([cx - 60, eave_y + 25, cx - 20, base_y - 25], fill=(255, 255, 255))
    d.rectangle([cx + 20, eave_y + 25, cx + 60, base_y - 25], fill=(255, 255, 255))
    return im

house = draw_grounded_house()
house.save(os.path.join(out, "single_house.png"))

# 2. Synthetic 3x2 turnaround sheet (front, rear, left, right, top, details)
sheet = Image.new("RGB", (960, 640), (255, 255, 255))
for idx in range(4):
    col, row = idx % 3, idx // 3
    sheet.paste(house, (col * 320, row * 320))
# Top view: circular/square roof footprint 200x200
top = Image.new("RGB", (320, 320), (255, 255, 255))
dt = ImageDraw.Draw(top)
dt.rectangle([60, 60, 260, 260], fill=(45, 95, 200))
dt.ellipse([110, 110, 210, 210], fill=(220, 175, 55))
sheet.paste(top, (320, 320))
sheet.paste(top, (640, 320))
sheet.save(os.path.join(out, "turnaround_sheet.png"))

# 3. Single-view shaded sphere + box for relief/pseudo-normal & palette extraction
sv = Image.new("RGB", (320, 320), (252, 252, 252))
arr = np.array(sv, dtype=np.float32)
yy, xx = np.mgrid[0:320, 0:320]
# Warm terracotta cube base
box_mask = (xx >= 80) & (xx <= 240) & (yy >= 170) & (yy <= 280)
arr[box_mask] = np.array([210, 115, 65], dtype=np.float32)
# Shaded cyan dome on top
dx = (xx - 160) / 70.0
dy = (yy - 165) / 70.0
r2 = dx * dx + dy * dy
dome = (r2 <= 1.0) & (yy <= 175)
nz = np.sqrt(np.clip(1.0 - r2, 0.0, 1.0))
shade = np.clip(0.55 + 0.45 * (-0.4 * dx - 0.5 * dy + 0.75 * nz), 0.25, 1.0)
arr[dome, 0] = 50 * shade[dome]
arr[dome, 1] = 195 * shade[dome]
arr[dome, 2] = 235 * shade[dome]
Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).save(os.path.join(out, "shaded_single.png"))

# 4. Pair of views for compare-views.py IoU verification (identical & narrower)
ref_dir = os.path.join(out, "cmp_ref")
ren_same = os.path.join(out, "cmp_same")
ren_narrow = os.path.join(out, "cmp_narrow")
for dpath in (ref_dir, ren_same, ren_narrow):
    os.makedirs(dpath, exist_ok=True)
house.save(os.path.join(ref_dir, "front.png"))
house.save(os.path.join(ren_same, "front.png"))

narrow = Image.new("RGB", (320, 320), (255, 255, 255))
dn = ImageDraw.Draw(narrow)
dn.rectangle([100, 180, 220, 280], fill=(180, 120, 90))
dn.polygon([(100, 180), (220, 180), (160, 80)], fill=(45, 95, 200))
narrow.save(os.path.join(ren_narrow, "front.png"))
`;
    runPython(['-c', fixtureScript, tmpDir]);
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('crops turnaround sheet with border-seeded mask (0 holes on white windows) and detects grounded datum', () => {
    const viewsDir = path.join(tmpDir, 'views_turnaround');
    const stdout = runPython([
      'scripts/crop-reference-sheet.py',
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
  }, 15_000);

  it('analyzes turnaround views: exact eave tier, 45-deg roof pitch, symmetry, solid mask, and palette zones', () => {
    const viewsDir = path.join(tmpDir, 'views_turnaround');
    runPython([
      'scripts/analyze-reference.py',
      viewsDir,
      '--footprint',
      '4.0',
    ]);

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

    // Must detect dominant ~45 deg roof pitch slope
    const has45 = front.slopes_deg.some(
      (s: { angle_deg: number }) => Math.abs(s.angle_deg - 45) <= 3.0,
    );
    expect(has45).toBe(true);

    // Must detect eave tier transition near y = 2.0u (wall -> roof taper)
    const hasEaveTier = front.tiers.some(
      (t: { y_u: number }) => Math.abs(t.y_u - 2.0) <= 0.25,
    );
    expect(hasEaveTier).toBe(true);

    // Top view circularity for a square should be around pi/4 (~0.785) and symmetry high
    expect(analysis.views.top.symmetry_lr).toBeGreaterThan(0.95);
    expect(analysis.views.top.occupancy_8x8).toHaveLength(8);
    expect(analysis.palette_zones.length).toBeGreaterThanOrEqual(2);
  });

  it('analyzes single-view shaded concept art with relief map and dominant hex colors', () => {
    const outDir = path.join(tmpDir, 'single_out');
    runPython([
      'scripts/analyze-reference.py',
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
  });

  it('computes accurate Silhouette IoU and underbuilt/overbuilt diff metrics in compare-views.py', () => {
    const sameJson = path.join(tmpDir, 'cmp_same.json');
    runPython([
      'scripts/compare-views.py',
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

    const narrowJson = path.join(tmpDir, 'cmp_narrow.json');
    runPython([
      'scripts/compare-views.py',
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
  });

  it('scales non-square 8x4 turnaround views consistently via inferred TOP depth and explicit --depth', () => {
    const rectSheet = path.join(tmpDir, 'rect_8x4_sheet.png');
    const makeRectScript = `
import sys
from PIL import Image, ImageDraw
out_path = sys.argv[1]
sheet = Image.new("RGB", (960, 640), (255, 255, 255))
def make_panel(w_px, h_px, color=(70, 140, 210)):
    im = Image.new("RGB", (320, 320), (255, 255, 255))
    d = ImageDraw.Draw(im)
    cx, base_y = 160, 280
    d.rectangle([cx - w_px // 2, base_y - h_px, cx + w_px // 2, base_y], fill=color)
    return im
# Scale: 30 px/u => W=8u -> 240px, D=4u -> 120px, H=6u -> 180px
front = make_panel(240, 180)
side = make_panel(120, 180)
top = Image.new("RGB", (320, 320), (255, 255, 255))
ImageDraw.Draw(top).rectangle([40, 100, 280, 220], fill=(45, 95, 200))
# 3x2 order: front, rear, left, right, top, details
panels = [front, front, side, side, top, top]
for idx, p in enumerate(panels):
    sheet.paste(p, ((idx % 3) * 320, (idx // 3) * 320))
sheet.save(out_path)
`;
    runPython(['-c', makeRectScript, rectSheet]);

    const rectViews = path.join(tmpDir, 'views_rect_8x4');
    const cropOut = runPython([
      'scripts/crop-reference-sheet.py',
      rectSheet,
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

    runPython([
      'scripts/analyze-reference.py',
      rectViews,
      '--footprint',
      '8.0',
    ]);
    const analysis = JSON.parse(fs.readFileSync(path.join(rectViews, 'analysis.json'), 'utf-8'));
    expect(analysis.depth_source).toBe('inferred_from_top');
    expect(analysis.depth_units).toBeCloseTo(4.0, 0);
    expect(analysis.views.front.height_u).toBeCloseTo(6.0, 1);
    expect(analysis.views.left.height_u).toBeCloseTo(6.0, 1);
    expect(analysis.views.right.height_u).toBeCloseTo(6.0, 1);
    expect(analysis.envelope.height_y_u).toBeCloseTo(6.0, 1);
  });
});
