# Stage-0 Silhouette Metrology, Surface Relief & Quantitative Diff Plan

> **Status:** Draft plan for battle-test BEFORE updating `.agents/skills/building-studio-architect/SKILL.md` (do NOT modify `SKILL.md` until validated on a live user reference building).

**Goal:** Add a fast (<250 ms CPU, zero-neural-net, zero new dependencies) Stage-0 geometric pre-analyzer (`scripts/analyze-reference.py`) and quantitative Stage-4 silhouette IoU diff (`scripts/compare-views.py`) so the agent compiles stylized 3D buildings with exact measured `W:D:H` envelopes, tier break heights, roof/wall slope angles, color-zone palettes, and shading-derived surface relief maps—without adding PyTorch/ONNX bloat or burning extra vision tokens.

**Architecture:** Reuse already-installed Python libraries (`PIL`, `numpy`, `cv2`, `scipy`) in a standalone `scripts/analyze-reference.py` CLI that works identically for both **multi-view orthographic turnarounds** (4–6 views cropped by `crop-reference-sheet.py`) and **single-view concept art** (`--mode single`). Output one machine-readable `analysis.json` (feeding Stage-0 `reference-analysis.md` and Stage-1 generator constants directly) plus one compact diagnostic image sheet (`analysis_sheet.png`). Upgrade `scripts/compare-views.py` to compute per-view Silhouette IoU, under-built/over-built error regions, and aspect-ratio deltas in Stage 4.

**Tech Stack:** Python 3, OpenCV (`cv2`), NumPy, SciPy, Pillow (`PIL`) — all verified already installed locally.

## Global Constraints

- **Do NOT edit `.agents/skills/building-studio-architect/SKILL.md` yet**; validate on a real reference test building first, then sync the proven workflow into `SKILL.md`.
- **Zero new dependencies and 0 MB impact on portable builds:** keep all analysis strictly inside `scripts/` using already-installed `cv2`, `numpy`, `scipy`, `PIL`.
- **Token budget discipline:** emit at most **1 combined diagnostic image** (`analysis_sheet.png`) + **1 compact JSON** (`analysis.json`) per building rather than 6 separate depth/normal PNGs.
- **Keep existing CLI compatibility:** `scripts/crop-reference-sheet.py` and `scripts/compare-views.py` positional argument contracts remain 100% backward-compatible.

---

## Integration into Existing 4-Stage Pipeline (Without Changing `SKILL.md` Yet)

| Existing Stage | Current Flow | Enhanced Flow (Battle-Test) |
|---|---|---|
| **Stage 0 (Analyze)** | `crop-reference-sheet.py` -> inspect crops + eyeball coordinates into `reference-analysis.md` | 1) Turnaround: `crop-reference-sheet.py` -> `analyze-reference.py <views_dir> --footprint <W>`<br>2) Single-view: `analyze-reference.py <ref.jpg> --mode single --footprint <W> --out <dir>`<br>3) Read `analysis.json` + inspect `analysis_sheet.png` -> write exact measured `reference-analysis.md` |
| **Stage 1 (Macro Massing)** | Estimate `W, D, H`, roof pitch, tier `dy` visually | Lock base footprint `W × D`, total height `H`, tier break heights `y_u`, taper/lean angles, and roof pitch directly from `analysis.json` (`envelope`, `tiers`, `slopes_deg`) |
| **Stage 2–3 (Details & Palette)** | Eyeball hex colors and layer order | Seed `palette` and per-tier `colorOverride` from `palette_zones` (Lab K-Means hexes + vertical `y` bounds); use `relief` panel on 1-view refs to read domes/recesses/overhangs |
| **Stage 4 (Verify & Refine)** | Visual inspection of `compare-views.py` outline | `compare-views.py` outputs **per-view Silhouette IoU (%)**, **height/width error (%)**, and **blue/red under-build vs. over-build diff map** -> targeted single-pass fix |

---

## File Map

- Create: `scripts/analyze-reference.py` — Stage-0 geometric metrology, tier detector, slope/edge extractor, shading relief map, and Lab K-Means color-zone analyzer (supports turnaround directory OR single concept-art image).
- Modify: `scripts/crop-reference-sheet.py` — upgrade `detect_foreground_mask` to border-connected Lab floodfill so bright white roofs/snow/skulls inside the silhouette never become background holes, and support grounded buildings (`--grounded` / auto-detect bottom baseline instead of assuming floating island rim).
- Modify: `scripts/compare-views.py` — add quantitative Silhouette IoU, under-built/over-built pixel percentages, height/width ratio error, color-coded diff overlay (blue = missing mass, red = excess mass), and optional `--json-out` metrics file.
- Test: `tests/analyzeReference.test.ts` (or quick Python `unittest` / Vitest wrapper running synthetic shapes: known rectangle, pitched gable roof at exact 45°, dome/cylinder, and grounded vs. floating silhouettes to verify mathematical accuracy!).

---

### Task 1: Robust Border-Connected Foreground Mask & Grounded/Floating Auto-Datum

**Files:**
- Modify: `scripts/crop-reference-sheet.py`

**Behavior:**
- Replace naive global `diff > thresh` thresholding with **border-seeded floodfill in CIE Lab space** (`cv2.cvtColor(..., cv2.COLOR_RGB2LAB)`):
  1. Sample border strip pixels to compute background Lab median & MAD (handles pure white, cream, light gray, or neutral backdrop).
  2. Mark border-connected pixels within background Lab tolerance as exterior background (`scipy.ndimage.label` / `cv2.floodFill`), so bright interior details (white skulls, snow caps, glowing windows, foam) stay **100% solid inside the foreground mask**.
  3. Filter out soft ambient floor shadows under grounded buildings via saturation + lightness guard near bottom edge (optional `--strip-shadow` threshold).
  4. Keep connected components ≥ 1% of largest component (drops floating text labels / stray specks cleanly while preserving floating smoke puffs / separated finials!).
- Auto-detect **grounded vs. floating** elevation datum:
  - If widest horizontal span sits in the bottom 18% of silhouette height -> `datum = "ground"` (`y = 0` at bottom edge).
  - Else -> `datum = "floating_rim"` (`dy = 0` at widest rim row, negative below for rock crags, positive above for architecture).
  - Allow explicit override `--datum ground|floating|auto`.

---

### Task 2: Stage-0 Geometric Metrology & Relief Analyzer (`scripts/analyze-reference.py`)

**Files:**
- Create: `scripts/analyze-reference.py`

**CLI Interface:**
```bash
# Turnaround directory (produced by crop-reference-sheet.py):
python scripts/analyze-reference.py buildings/<slug>/reference-views --footprint 5.0

# Single-view concept art / photo:
python scripts/analyze-reference.py <ref_image> --mode single --out buildings/<slug>/reference-views --footprint 5.0
```

**Outputs written to `<out_dir>`:**
1. **`analysis.json`** (compact, < 4 KB, directly readable by agent):
   - `mode`: `"turnaround"` | `"single"`
   - `footprint_units`: requested `W` (world units)
   - `envelope`:
     - Turnaround: cross-checked `width_x_u`, `depth_z_u`, `height_y_u`, `height_to_width_ratio`, `depth_to_width_ratio`, plus `discrepancies: [...]` warning whenever `front` vs `rear` height or width differ by > 6% or `top` aspect disagrees with `front`/`right`.
     - Single-view: `height_to_width_ratio`, `width_u`, `height_u`, `aspect_bbox`.
   - `views[view_name]`:
     - `px_per_unit`, `datum_type` (`"ground"` | `"floating_rim"`), `width_u`, `height_u`, `center_offset_x_u`
     - `height_profile`: 20-step vertical slice table (`y_frac`, `y_u`, `x_min_u`, `x_max_u`, `width_u`, `center_x_u`)
     - `tiers`: auto-detected architectural horizontal breaks (`y_u`, `width_below_u`, `width_above_u`, `step_delta_u`, `hint` e.g. `"base_to_wall"`, `"eave_overhang"`, `"roof_taper"`, `"spire_base"`)
     - `slopes_deg`: dominant non-horizontal/non-vertical architectural edge angles extracted via OpenCV Line Segment Detector (`cv2.createLineSegmentDetector`) filtered to foreground interior & silhouette contour — gives exact **roof pitch angles** (e.g. `42°`, `58°`) and **wall lean/taper angles** (e.g. `6°` outward flare)!
     - `symmetry_lr` (`0..1` IoU of left half vs. mirrored right half — immediately tells agent whether to author symmetrically or asymmetrically!)
     - For `top` view: `circularity` (`4πA/P²` — `> 0.78` hints circular/octagonal massing like `round_tower` / `curved_arcade_ring`, `< 0.70` hints rectangular/multi-wing massing), `symmetry_lr`, `symmetry_fb`, and compact `8x8` binary occupancy grid in world `(x, z)` coordinates!
   - `palette_zones`: K-Means (`K = 8` in CIE Lab, foreground-only) sorted by area:
     - `{ hex, area_pct, y_min_u, y_max_u, y_mean_u, x_mean_u, suggested_slots: [...] }`
2. **`analysis_sheet.png`** (single compact visual diagnostic sheet for 1-look inspection):
   - **Turnaround mode:** 2-row strip showing for each view (`front`, `rear`, `left`, `right`, `top`):
     - Annotated silhouette + tier break horizontal lines (labeled with exact `y_u`) + detected roof/wall slope segments (labeled in `°`) + right-side miniature width-profile curve.
     - Bottom swatch bar showing the 8 extracted `palette_zones` hexes with `%` area and `y` elevation range.
   - **Single-view mode:** crisp 3-panel horizontal strip:
     - Panel 1: Original reference with world-unit metric grid, tier break lines (`y_u`), and measured slope angles (`°`).
     - Panel 2: **Shading-Derived Surface Relief / Pseudo-Normal Map** (bilateral-filtered luminance gradients `(dx, dy)` mapped to tangent-space RGB normals `(0.5 + 0.5*nx, 0.5 + 0.5*ny, nz)` inside clean foreground mask + dark structural crevice edges — reveals curved domes, bevel facets, recessed windows, overhanging eaves, and surface curvature in 15 ms with zero neural weights!).
     - Panel 3: Quantized K-Means color-zone segmentation map with hex labels and vertical elevation bands.

---

### Task 3: Quantitative Stage-4 Silhouette IoU & Error Map in `scripts/compare-views.py`

**Files:**
- Modify: `scripts/compare-views.py`

**Upgrades (backward compatible with existing CLI):**
- For each matched view (`front`, `rear`, `left`, `right`, `top`), align trimmed foreground masks on identical normalized canvas and compute:
  - `iou_pct`: `intersection / union * 100`
  - `underbuilt_pct`: reference pixels missing from 3D render (colored translucent **blue** on 3rd diff panel)
  - `overbuilt_pct`: 3D render pixels sticking outside reference (colored translucent **red** on 3rd diff panel)
  - `aspect_err_pct`: difference between render `H/W` and reference `H/W`
  - `quadrant_errors`: `{ top_left, top_right, bottom_left, bottom_right }` mismatch shares so the agent sees immediately *where* the silhouette diverges!
- Stamp `IoU: XX.X% | -miss% / +over% | H/W err: ±X%` right in the 3rd column header of each row in `<out_png>`.
- Print compact JSON summary to stdout (and optionally save to `--json-out <path>`).

---

### Task 4: Synthetic Ground-Truth Verification Suite

**Files:**
- Create: `tests/referenceAnalysis.test.ts` (runs `scripts/analyze-reference.py` and `scripts/compare-views.py` via `child_process` on deterministically generated synthetic PNGs in `os.tmpdir()`)

**Verification assertions:**
1. Synthetic **grounded house silhouette** (rectangular wall `2.0u` tall + `45°` pitched roof `1.5u` tall + white window cutouts inside):
   - Foreground mask has **0 interior holes** (white windows stay solid inside mask).
   - `datum_type === "ground"`.
   - Detected tier break within `±0.12u` of true eave height (`2.0u`).
   - Detected dominant roof pitch angle within `±2.5°` of `45°`.
   - `symmetry_lr > 0.95`.
2. Synthetic **single-view shaded sphere + box**:
   - Generates `analysis_sheet.png` (non-empty 3-panel image) + `analysis.json` in `< 1.5s`.
   - Extracts the 2 dominant colors accurately within ΔE/RGB tolerance.
3. Synthetic **`compare-views.py` IoU check**:
   - Identical pair returns `iou_pct >= 99.0`.
   - Slightly narrower render returns predictable `underbuilt_pct > 0` and exact `aspect_err_pct`.

---

### Task 5: Battle-Test Execution Protocol (When User Provides Reference)

1. Run Stage-0 (`crop-reference-sheet.py` if turnaround, then `analyze-reference.py`) on the user's new test reference.
2. Inspect `analysis.json` + `analysis_sheet.png` (and original views).
3. Author the building blueprint strictly locked to the measured `envelope`, `tiers`, `slopes_deg`, and `palette_zones`.
4. Run Stage-4 headless capture + upgraded `compare-views.py` -> record **Pass-1 IoU** and **Post-Refinement IoU** (target: `>= 82%` per view on turnaround, visually verified hero `1024×1024` PNG).
5. Report objective battle-test metrics back to the user; **only if the user approves the results**, fold `analyze-reference.py` and IoU gates into `.agents/skills/building-studio-architect/SKILL.md` in a follow-up step.
