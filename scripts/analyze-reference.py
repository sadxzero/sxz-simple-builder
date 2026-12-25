#!/usr/bin/env python3
"""
Stage-0 zero-neural geometric metrology, architectural tier/slope detector,
shading-derived surface relief map, and Lab K-Means color-zone analyzer.

Works identically on:
  1. Multi-view orthographic turnaround directories (from crop-reference-sheet.py)
  2. Single concept-art / isometric reference images (--mode single)

Usage:
  python scripts/analyze-reference.py buildings/<slug>/reference-views --footprint 5.0
  python scripts/analyze-reference.py ref.jpg --mode single --out buildings/<slug>/reference-views --footprint 5.0
"""
import argparse
import importlib.util
import json
import math
import os
import cv2
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage


def _load_crop_helpers():
    script_dir = os.path.dirname(os.path.abspath(__file__))
    crop_path = os.path.join(script_dir, "crop-reference-sheet.py")
    spec = importlib.util.spec_from_file_location("crop_reference_sheet", crop_path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_CROP = _load_crop_helpers()
detect_foreground_mask = _CROP.detect_foreground_mask
find_tight_bbox = _CROP.find_tight_bbox
detect_elevation_datum = _CROP.detect_elevation_datum


def compute_mask_and_hole_ratio(rgb: np.ndarray, alpha: np.ndarray | None = None):
    """Returns (solid_mask, interior_hole_ratio_on_final_mask)."""
    if alpha is not None and alpha.min() < 245:
        raw_mask = alpha > 20
        solid = ndimage.binary_fill_holes(raw_mask)
    else:
        solid = detect_foreground_mask(rgb, dist_thresh=16.0)

    # Check if any residual holes exist in the final solid mask (should be ~0.0)
    filled = ndimage.binary_fill_holes(solid)
    area = max(1, int(filled.sum()))
    holes = int((filled & (~solid)).sum())
    return solid, round(holes / float(area), 5)


def extract_height_profile(
    mask: np.ndarray,
    top_y: int,
    bottom_y: int,
    datum_y: int,
    cx_px: float,
    px_per_u: float,
    num_slices: int = 20,
):
    """Slices silhouette into horizontal bands and computes exact world widths and x-bounds."""
    sil_h = max(1, bottom_y - top_y + 1)
    slices = []
    for k in range(num_slices):
        y_frac = (k + 0.5) / float(num_slices)
        # y_frac = 0 at bottom, 1 at top
        py = int(round(bottom_y - y_frac * (sil_h - 1)))
        py = max(top_y, min(bottom_y, py))
        xs = np.where(mask[py])[0]
        if len(xs) == 0:
            continue
        x_min_u = (float(xs[0]) - cx_px) / px_per_u
        x_max_u = (float(xs[-1]) - cx_px) / px_per_u
        width_u = (float(xs[-1] - xs[0] + 1)) / px_per_u
        center_x_u = 0.5 * (x_min_u + x_max_u)
        y_u = (float(datum_y - py)) / px_per_u
        slices.append({
            "y_frac": round(y_frac, 3),
            "y_u": round(y_u, 3),
            "x_min_u": round(x_min_u, 3),
            "x_max_u": round(x_max_u, 3),
            "width_u": round(width_u, 3),
            "center_x_u": round(center_x_u, 3),
        })
    return slices


def detect_architectural_tiers(
    mask: np.ndarray,
    top_y: int,
    bottom_y: int,
    datum_y: int,
    px_per_u: float,
    footprint_w: float,
):
    """
    Detects horizontal architectural transitions:
      - Sharp step ledges (|dw/dy| peaks: terrace -> wall, balcony, tower step)
      - Taper knees (|d2w/dy2| peaks: vertical wall -> slanted gable/conical roof eave)
    """
    sil_h = max(4, bottom_y - top_y + 1)
    # Build dense bottom-up width curve in world units
    widths = np.zeros(sil_h, dtype=np.float32)
    for i in range(sil_h):
        py = bottom_y - i
        xs = np.where(mask[py])[0]
        if len(xs) > 1:
            widths[i] = float(xs[-1] - xs[0] + 1) / px_per_u

    # Smooth gently to suppress 1-2px antialiasing jitter while keeping crisp corners
    sigma = max(1.0, min(3.0, sil_h / 100.0))
    smooth_w = ndimage.gaussian_filter1d(widths, sigma=sigma)

    # Dimensionless slope change |dw/dy_above - dw/dy_below| (in world-width per world-height):
    #   - Zero on straight vertical walls (0 -> 0) AND zero on constant-pitch roofs (-2 -> -2)!
    #   - Razor-sharp isolated peak at every eave knee, overhang, terrace ledge, or spire base!
    win = max(4, int(round(sil_h * 0.045)))
    dy_u = max(1e-4, float(win) / px_per_u)
    knee = np.zeros(sil_h, dtype=np.float32)
    step = np.zeros(sil_h, dtype=np.float32)
    for i in range(win, sil_h - win):
        slope_below = (smooth_w[i] - smooth_w[i - win]) / dy_u
        slope_above = (smooth_w[i + win] - smooth_w[i]) / dy_u
        knee[i] = abs(slope_above - slope_below)
        # Excess step jump over the mean slope of both sides (detects abrupt horizontal shelves)
        local_jump = abs(smooth_w[i + max(2, win // 2)] - smooth_w[i - max(2, win // 2)])
        expected_linear = 0.5 * abs(slope_below + slope_above) * (2.0 * max(2, win // 2) / px_per_u)
        step[i] = max(0.0, local_jump - expected_linear)

    margin = max(win + 2, int(sil_h * 0.06))
    candidates = []

    # Score combines dimensionless slope change (e.g. >= 0.45) and abrupt shelf jump (>= 5% footprint)
    knee_thresh = 0.45
    step_thresh = max(0.16, footprint_w * 0.05)

    score = np.maximum(knee / knee_thresh, step / step_thresh)
    local_max = (score >= 1.0) & (score == ndimage.maximum_filter1d(score, size=max(9, win * 2 + 1)))
    peak_indices = np.where(local_max)[0]

    for idx in peak_indices:
        if idx < margin or idx > sil_h - margin:
            continue
        w_below = float(np.median(widths[max(0, idx - win * 2):max(1, idx - 1)]))
        w_above = float(np.median(widths[min(sil_h - 1, idx + 2):min(sil_h, idx + win * 2 + 1)]))
        py = bottom_y - int(idx)
        y_u = float(datum_y - py) / px_per_u
        delta = w_above - w_below

        if delta > footprint_w * 0.04:
            hint = "eave_overhang"
        elif w_above < footprint_w * 0.22 and w_below >= footprint_w * 0.22:
            hint = "spire_base"
        elif abs(delta) < footprint_w * 0.08:
            hint = "roof_taper"
        elif idx < sil_h * 0.35:
            hint = "base_to_wall"
        else:
            hint = "tier_step"

        candidates.append({
            "y_u": round(y_u, 3),
            "py": int(py),
            "width_below_u": round(w_below, 3),
            "width_above_u": round(w_above, 3),
            "step_delta_u": round(delta, 3),
            "hint": hint,
            "strength": round(float(score[idx]), 2),
        })

    # Deduplicate tiers closer than 0.22 world units (keep strongest)
    candidates.sort(key=lambda c: c["strength"], reverse=True)
    kept = []
    for cand in candidates:
        if all(abs(cand["y_u"] - k["y_u"]) >= 0.22 for k in kept):
            kept.append(cand)
        if len(kept) >= 6:
            break

    kept.sort(key=lambda c: c["y_u"])
    return kept


def detect_dominant_slopes(rgb: np.ndarray, mask: np.ndarray, px_per_u: float):
    """
    Uses OpenCV Line Segment Detector (LSD) restricted to the foreground silhouette & interior
    to extract exact roof pitch and wall lean/taper angles in degrees (0=horizontal, 90=vertical).
    """
    h, w = mask.shape
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    # Also combine with silhouette boundary so strong roof outlines are always detected cleanly
    mask_u8 = (mask.astype(np.uint8)) * 255
    dilated_mask = cv2.dilate(mask_u8, np.ones((5, 5), np.uint8), iterations=1)

    lsd = cv2.createLineSegmentDetector(0)
    lines_rgb, _, _, _ = lsd.detect(gray)
    lines_sil, _, _, _ = lsd.detect(mask_u8)

    all_segs = []
    min_len = max(14.0, 0.065 * min(h, w))

    def collect(lines_arr, weight_mult: float):
        if lines_arr is None:
            return
        for row in lines_arr:
            x1, y1, x2, y2 = [float(v) for v in row[0]]
            dx = x2 - x1
            dy = y2 - y1
            length = math.hypot(dx, dy)
            if length < min_len:
                continue
            mx = int(np.clip(round(0.5 * (x1 + x2)), 0, w - 1))
            my = int(np.clip(round(0.5 * (y1 + y2)), 0, h - 1))
            if dilated_mask[my, mx] == 0:
                continue
            # Angle from horizontal in [0, 90] deg
            ang = math.degrees(math.atan2(abs(dy), abs(dx)))
            if ang < 8.0 or ang > 82.0:
                continue
            all_segs.append((ang, length * weight_mult, (x1, y1, x2, y2)))

    collect(lines_rgb, 1.0)
    collect(lines_sil, 1.4)

    if not all_segs:
        return [], []

    # Histogram in 3-deg bins, weighted by segment length
    bins = np.zeros(31, dtype=np.float64)
    bin_angles = [[] for _ in range(31)]
    bin_counts = [0] * 31
    for ang, wlen, _ in all_segs:
        b = int(min(30, max(0, ang // 3.0)))
        bins[b] += wlen
        bin_angles[b].append((ang, wlen))
        bin_counts[b] += 1

    # Merge neighboring bins into peaks
    top_bins = np.argsort(bins)[::-1]
    used = set()
    slopes = []
    for b in top_bins:
        if bins[b] <= 0 or b in used:
            continue
        group_ang = []
        total_w = 0.0
        total_cnt = 0
        for nb in (b - 1, b, b + 1):
            if 0 <= nb <= 30 and nb not in used and bins[nb] > 0:
                used.add(nb)
                total_w += bins[nb]
                total_cnt += bin_counts[nb]
                group_ang.extend(bin_angles[nb])
        if not group_ang:
            continue
        mean_ang = sum(a * wl for a, wl in group_ang) / max(1e-6, sum(wl for _, wl in group_ang))
        kind = "wall_taper" if mean_ang >= 70.0 else ("roof_pitch" if mean_ang >= 20.0 else "low_slope")
        slopes.append({
            "angle_deg": round(mean_ang, 1),
            "total_length_u": round(total_w / max(px_per_u, 1.0), 2),
            "count": total_cnt,
            "kind": kind,
        })
        if len(slopes) >= 5:
            break

    # Keep top ~24 longest angled segments for clean visual overlay
    vis_segs = sorted(all_segs, key=lambda s: s[1], reverse=True)[:24]
    return slopes, vis_segs


def compute_symmetry_lr(mask: np.ndarray) -> float:
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return 0.0
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    sub = mask[y0:y1, x0:x1]
    flipped = np.fliplr(sub)
    inter = int((sub & flipped).sum())
    union = int((sub | flipped).sum())
    return round(inter / float(max(1, union)), 4)


def compute_top_metrics(mask: np.ndarray, footprint_w: float):
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return {}
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    sub = mask[y0:y1, x0:x1]
    sh, sw = sub.shape
    px_per_u = max(1.0, float(sw) / footprint_w)

    # Symmetry L/R and Front/Back
    sym_lr = round(float((sub & np.fliplr(sub)).sum()) / max(1.0, float((sub | np.fliplr(sub)).sum())), 4)
    sym_fb = round(float((sub & np.flipud(sub)).sum()) / max(1.0, float((sub | np.flipud(sub)).sum())), 4)

    # Circularity = 4*pi*Area / Perimeter^2 (circle=1.0, square=~0.785, cross/L-shape < 0.65)
    cnts, _ = cv2.findContours(sub.astype(np.uint8) * 255, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    area = float(sub.sum())
    perim = float(sum(cv2.arcLength(c, True) for c in cnts)) if cnts else 1.0
    circularity = round(min(1.0, (4.0 * math.pi * area) / max(1.0, perim * perim)), 4)

    # 8x8 world occupancy grid (+X right, +Z down/front)
    occ = []
    for rz in range(8):
        row_bits = []
        zy0 = int(round(rz * sh / 8.0))
        zy1 = max(zy0 + 1, int(round((rz + 1) * sh / 8.0)))
        for rx in range(8):
            xx0 = int(round(rx * sw / 8.0))
            xx1 = max(xx0 + 1, int(round((rx + 1) * sw / 8.0)))
            cell = sub[zy0:zy1, xx0:xx1]
            row_bits.append(1 if float(cell.mean()) >= 0.35 else 0)
        occ.append(row_bits)

    return {
        "px_per_unit": round(px_per_u, 2),
        "width_x_u": round(sw / px_per_u, 3),
        "depth_z_u": round(sh / px_per_u, 3),
        "depth_to_width_ratio": round(sh / float(max(1, sw)), 4),
        "circularity": circularity,
        "symmetry_lr": sym_lr,
        "symmetry_fb": sym_fb,
        "occupancy_8x8": occ,
    }


def suggest_material_slots(rgb_tuple: tuple[int, int, int], y_mean_frac: float) -> list[str]:
    r, g, b = [c / 255.0 for c in rgb_tuple]
    cmax, cmin = max(r, g, b), min(r, g, b)
    delta = cmax - cmin
    sat = 0.0 if cmax < 1e-5 else delta / cmax
    val = cmax
    if delta < 1e-5:
        hue = 0.0
    elif cmax == r:
        hue = 60.0 * (((g - b) / delta) % 6.0)
    elif cmax == g:
        hue = 60.0 * (((b - r) / delta) + 2.0)
    else:
        hue = 60.0 * (((r - g) / delta) + 4.0)

    if sat < 0.16:
        if val > 0.78:
            return ["wall", "trim"]
        return ["stone", "wall"]
    if 65 <= hue <= 165:
        return ["grass", "foliage"] if y_mean_frac < 0.35 else ["foliage", "grass"]
    if 165 < hue <= 255:
        return ["glass", "roof"] if val > 0.65 else ["roof", "glass"]
    if 38 <= hue < 65:
        return ["gold", "glass"] if sat > 0.42 else ["wall", "trim"]
    if 15 <= hue < 38:
        return ["wood", "stone"] if val < 0.58 else ["wall", "wood"]
    return ["roof", "accent"] if y_mean_frac > 0.45 else ["accent", "wood"]


def extract_palette_zones(
    rgb: np.ndarray,
    mask: np.ndarray,
    top_y: int,
    bottom_y: int,
    datum_y: int,
    cx_px: float,
    px_per_u: float,
    max_k: int = 8,
):
    """Runs fast masked K-Means in CIE Lab to extract dominant color hexes + spatial elevation ranges."""
    ys, xs = np.where(mask)
    if len(xs) < 20:
        return [], np.zeros_like(rgb)

    lab_img = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)
    fg_lab = lab_img[ys, xs].astype(np.float32)
    fg_rgb = rgb[ys, xs].astype(np.float32)

    # Subsample cleanly for ~10ms K-Means runtime
    n_pts = len(xs)
    stride = max(1, n_pts // 12000)
    sample_lab = fg_lab[::stride]

    # Estimate unique color count so synthetic 2-color shapes don't create redundant clusters
    q_colors = np.unique((fg_rgb[::stride] // 24).astype(np.int32), axis=0)
    k = max(1, min(max_k, len(q_colors)))

    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 25, 0.5)
    _, _, centers_lab = cv2.kmeans(
        sample_lab, k, None, criteria, 3, cv2.KMEANS_PP_CENTERS
    )

    # Assign all foreground pixels to nearest cluster center in Lab
    dists = np.linalg.norm(fg_lab[:, None, :] - centers_lab[None, :, :], axis=2)
    labels = np.argmin(dists, axis=1)

    sil_h = max(1, bottom_y - top_y + 1)
    zones = []
    seg_vis = np.full_like(rgb, 248)

    for ci in range(k):
        idx = labels == ci
        cnt = int(idx.sum())
        if cnt < max(15, int(n_pts * 0.008)):
            continue
        mean_rgb = np.clip(np.round(fg_rgb[idx].mean(axis=0)), 0, 255).astype(int)
        hex_col = f"#{mean_rgb[0]:02x}{mean_rgb[1]:02x}{mean_rgb[2]:02x}"
        cys = ys[idx]
        cxs = xs[idx]
        y_min_u = float(datum_y - int(np.percentile(cys, 95))) / px_per_u
        y_max_u = float(datum_y - int(np.percentile(cys, 5))) / px_per_u
        y_mean_u = float(datum_y - float(cys.mean())) / px_per_u
        x_mean_u = (float(cxs.mean()) - cx_px) / px_per_u
        y_mean_frac = float(bottom_y - cys.mean()) / float(sil_h)

        seg_vis[cys, cxs] = mean_rgb.astype(np.uint8)
        zones.append({
            "hex": hex_col,
            "area_pct": round(100.0 * cnt / float(n_pts), 1),
            "y_min_u": round(y_min_u, 2),
            "y_max_u": round(y_max_u, 2),
            "y_mean_u": round(y_mean_u, 2),
            "x_mean_u": round(x_mean_u, 2),
            "suggested_slots": suggest_material_slots(
                (int(mean_rgb[0]), int(mean_rgb[1]), int(mean_rgb[2])), y_mean_frac
            ),
        })

    zones.sort(key=lambda z: z["area_pct"], reverse=True)
    return zones, seg_vis


def compute_relief_normal_map(rgb: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """
    Generates a shading-derived tangent-space surface relief / pseudo-normal map in ~15ms
    (zero neural weights). Highlights domes, faceted slopes, eaves, and architectural creases.
    """
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)
    luma = lab[:, :, 0].astype(np.float32) / 255.0
    smooth = cv2.bilateralFilter(luma, d=7, sigmaColor=0.08, sigmaSpace=7)

    gx = cv2.Scharr(smooth, cv2.CV_32F, 1, 0) * 0.45
    gy = cv2.Scharr(smooth, cv2.CV_32F, 0, 1) * 0.45

    # Suppress hard outer-border silhouette jump so interior form gradients read cleanly
    inner = cv2.erode(mask.astype(np.uint8), np.ones((5, 5), np.uint8), iterations=1) > 0
    gx = np.where(inner, gx, 0.0)
    gy = np.where(inner, gy, 0.0)

    nz = np.ones_like(gx) * 0.65
    inv_len = 1.0 / np.sqrt(gx * gx + gy * gy + nz * nz + 1e-6)
    nx = -gx * inv_len
    ny = gy * inv_len
    nz = nz * inv_len

    # Subtle architectural crease overlay
    edges = cv2.Canny((smooth * 255).astype(np.uint8), 32, 95)
    crease = (edges > 0) & inner

    out = np.full_like(rgb, 242)
    out[:, :, 0] = np.clip((0.5 + 0.5 * nx) * 255.0, 0, 255).astype(np.uint8)
    out[:, :, 1] = np.clip((0.5 + 0.5 * ny) * 255.0, 0, 255).astype(np.uint8)
    out[:, :, 2] = np.clip((0.5 + 0.5 * nz) * 255.0, 0, 255).astype(np.uint8)
    out[~mask] = [245, 246, 248]
    out[crease] = (out[crease].astype(np.float32) * 0.45).astype(np.uint8)
    return out


def render_annotated_view(
    rgb: np.ndarray,
    tiers: list[dict],
    vis_segs: list,
    datum_y: int,
    title: str,
) -> Image.Image:
    im = Image.fromarray(rgb).convert("RGB")
    draw = ImageDraw.Draw(im)
    w, h = im.size

    # Draw datum baseline
    draw.line([(0, datum_y), (w, datum_y)], fill=(220, 40, 40), width=2)

    # Draw detected architectural tiers
    for t in tiers:
        py = t["py"]
        draw.line([(0, py), (w, py)], fill=(25, 165, 95), width=2)
        draw.text((4, max(2, py - 12)), f"y={t['y_u']:+.2f} ({t['hint']})", fill=(15, 120, 65))

    # Draw strongest angled slope segments
    for ang, _, (x1, y1, x2, y2) in vis_segs[:10]:
        draw.line([(x1, y1), (x2, y2)], fill=(240, 120, 20), width=2)
    if vis_segs:
        ang0, _, (x1, y1, x2, y2) = vis_segs[0]
        draw.text((int(0.5 * (x1 + x2)), max(4, int(0.5 * (y1 + y2)) - 10)), f"{ang0:.0f}deg", fill=(210, 75, 0))

    draw.text((6, 4), title, fill=(25, 28, 36))
    return im


def draw_palette_strip(zones: list[dict], width: int) -> Image.Image:
    bar_h = 54
    strip = Image.new("RGB", (width, bar_h), (242, 243, 246))
    draw = ImageDraw.Draw(strip)
    if not zones:
        return strip
    n = len(zones)
    cw = max(1, width // n)
    for idx, z in enumerate(zones):
        x0 = idx * cw + 4
        x1 = (idx + 1) * cw - 4 if idx < n - 1 else width - 4
        hx = z["hex"]
        r, g, b = int(hx[1:3], 16), int(hx[3:5], 16), int(hx[5:7], 16)
        draw.rectangle([x0, 4, x1, 28], fill=(r, g, b), outline=(90, 95, 105))
        draw.text((x0 + 2, 30), f"{hx} {z['area_pct']:.0f}%", fill=(30, 32, 38))
        draw.text((x0 + 2, 41), f"y:{z['y_min_u']:.1f}..{z['y_max_u']:.1f}", fill=(95, 100, 112))
    return strip


def analyze_elevation_image(
    img_path: str,
    footprint_w: float,
    datum_mode: str = "auto",
):
    rgba = Image.open(img_path).convert("RGBA")
    arr_rgba = np.array(rgba)
    rgb = arr_rgba[:, :, :3]
    alpha = arr_rgba[:, :, 3]
    mask, hole_ratio = compute_mask_and_hole_ratio(rgb, alpha)

    # Trim tightly so single-view concept art & cropped sheets behave identically
    x0, y0, x1, y1 = find_tight_bbox(mask, pad=8)
    rgb = rgb[y0:y1, x0:x1]
    mask = mask[y0:y1, x0:x1]

    ch, cw = mask.shape
    datum = detect_elevation_datum(mask, mode=datum_mode)
    ref_w = datum["ref_width_px"]
    datum_y = datum["datum_y"]
    top_y = datum["top_y"]
    bottom_y = datum["bottom_y"]
    px_per_u = max(1.0, ref_w / footprint_w)

    ys, xs = np.where(mask)
    cx_px = 0.5 * (float(xs.min()) + float(xs.max())) if len(xs) > 0 else cw * 0.5
    width_u = float(xs.max() - xs.min() + 1) / px_per_u if len(xs) > 0 else footprint_w
    height_u = float(bottom_y - top_y + 1) / px_per_u if len(ys) > 0 else 0.0

    profile = extract_height_profile(mask, top_y, bottom_y, datum_y, cx_px, px_per_u, 20)
    tiers = detect_architectural_tiers(mask, top_y, bottom_y, datum_y, px_per_u, footprint_w)
    slopes, vis_segs = detect_dominant_slopes(rgb, mask, px_per_u)
    sym_lr = compute_symmetry_lr(mask)

    view_data = {
        "datum_type": datum["datum_type"],
        "px_per_unit": round(px_per_u, 2),
        "width_u": round(width_u, 3),
        "height_u": round(height_u, 3),
        "aspect_h_over_w": round(height_u / max(width_u, 1e-4), 4),
        "center_offset_x_u": round((cx_px - cw * 0.5) / px_per_u, 3),
        "symmetry_lr": sym_lr,
        "interior_hole_ratio": hole_ratio,
        "tiers": [{k: v for k, v in t.items() if k != "py"} for t in tiers],
        "slopes_deg": slopes,
        "height_profile": profile,
    }
    return {
        "data": view_data,
        "rgb": rgb,
        "mask": mask,
        "tiers": tiers,
        "vis_segs": vis_segs,
        "datum_y": datum_y,
        "top_y": top_y,
        "bottom_y": bottom_y,
        "cx_px": cx_px,
        "px_per_u": px_per_u,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input", help="Turnaround views directory OR single concept-art image file")
    ap.add_argument("--mode", choices=["auto", "turnaround", "single"], default="auto")
    ap.add_argument("--out", default=None, help="Output directory (defaults to input dir for turnaround)")
    ap.add_argument("--footprint", type=float, default=5.0, help="Target world width W in grid units")
    ap.add_argument("--depth", type=float, default=None, help="Optional target world depth D for non-square WxD buildings (defaults to auto from TOP view)")
    ap.add_argument("--datum", choices=["auto", "ground", "floating"], default="auto")
    args = ap.parse_args()

    mode = args.mode
    if mode == "auto":
        mode = "single" if os.path.isfile(args.input) else "turnaround"

    if mode == "single":
        out_dir = args.out or os.path.dirname(os.path.abspath(args.input))
        os.makedirs(out_dir, exist_ok=True)
        res = analyze_elevation_image(args.input, args.footprint, args.datum)
        zones, seg_vis = extract_palette_zones(
            res["rgb"], res["mask"], res["top_y"], res["bottom_y"],
            res["datum_y"], res["cx_px"], res["px_per_u"]
        )
        relief = compute_relief_normal_map(res["rgb"], res["mask"])

        # Compose single-view 3-panel diagnostic sheet + palette strip
        th = 360
        ann = render_annotated_view(
            res["rgb"], res["tiers"], res["vis_segs"], res["datum_y"],
            f"SINGLE ({res['data']['datum_type']}) H/W={res['data']['aspect_h_over_w']:.2f}"
        )
        rel_im = Image.fromarray(relief)
        seg_im = Image.fromarray(seg_vis)
        ImageDraw.Draw(rel_im).text((6, 4), "SURFACE RELIEF / NORMALS", fill=(25, 28, 36))
        ImageDraw.Draw(seg_im).text((6, 4), "COLOR ZONES (K-MEANS)", fill=(25, 28, 36))

        pw = max(160, int(round(ann.width * th / max(1, ann.height))))
        p1 = ann.resize((pw, th), Image.Resampling.LANCZOS)
        p2 = rel_im.resize((pw, th), Image.Resampling.LANCZOS)
        p3 = seg_im.resize((pw, th), Image.Resampling.LANCZOS)

        gap = 10
        sheet_w = pw * 3 + gap * 4
        pal_strip = draw_palette_strip(zones, sheet_w)
        sheet = Image.new("RGB", (sheet_w, th + pal_strip.height + gap * 2), (235, 237, 241))
        sheet.paste(p1, (gap, gap))
        sheet.paste(p2, (gap * 2 + pw, gap))
        sheet.paste(p3, (gap * 3 + pw * 2, gap))
        sheet.paste(pal_strip, (0, th + gap * 2))
        sheet.save(os.path.join(out_dir, "analysis_sheet.png"))

        report = {
            "mode": "single",
            "footprint_units": args.footprint,
            "envelope": {
                "width_x_u": res["data"]["width_u"],
                "height_y_u": res["data"]["height_u"],
                "height_to_width_ratio": res["data"]["aspect_h_over_w"],
                "discrepancies": [],
            },
            "views": {"single": res["data"]},
            "palette_zones": zones,
        }
    else:
        views_dir = args.input
        out_dir = args.out or views_dir
        os.makedirs(out_dir, exist_ok=True)

        views_out = {}
        annotated_panels = []
        primary_res = None

        # Analyze TOP first so non-square WxD buildings scale LEFT/RIGHT by depth D instead of width W
        top_data = None
        top_rgb = None
        top_path = os.path.join(views_dir, "top.png")
        if os.path.exists(top_path):
            top_rgba = np.array(Image.open(top_path).convert("RGBA"))
            top_mask, _ = compute_mask_and_hole_ratio(top_rgba[:, :, :3], top_rgba[:, :, 3])
            tx0, ty0, tx1, ty1 = find_tight_bbox(top_mask, pad=8)
            top_rgb = top_rgba[ty0:ty1, tx0:tx1, :3]
            top_mask_c = top_mask[ty0:ty1, tx0:tx1]
            top_data = compute_top_metrics(top_mask_c, args.footprint)

        effective_depth = args.footprint
        depth_source = "footprint_square"
        if args.depth is not None:
            effective_depth = args.depth
            depth_source = "explicit_depth"
        elif top_data is not None and abs(top_data.get("depth_to_width_ratio", 1.0) - 1.0) > 0.12:
            effective_depth = round(float(top_data["depth_z_u"]), 3)
            depth_source = "inferred_from_top"

        for vname in ("front", "rear", "left", "right"):
            vpath = os.path.join(views_dir, f"{vname}.png")
            if not os.path.exists(vpath):
                continue
            span_u = effective_depth if vname in ("left", "right") else args.footprint
            res = analyze_elevation_image(vpath, span_u, args.datum)
            res["data"]["span_units"] = round(float(span_u), 3)
            views_out[vname] = res["data"]
            if primary_res is None:
                primary_res = res
            ann = render_annotated_view(
                res["rgb"], res["tiers"], res["vis_segs"], res["datum_y"],
                f"{vname.upper()} H={res['data']['height_u']:.2f}u sym={res['data']['symmetry_lr']:.2f}"
            )
            annotated_panels.append(ann)

        if top_data is not None and top_rgb is not None:
            views_out["top"] = top_data
            top_im = Image.fromarray(top_rgb)
            ImageDraw.Draw(top_im).text(
                (6, 4),
                f"TOP circ={top_data.get('circularity', 0):.2f} D/W={top_data.get('depth_to_width_ratio', 1):.2f}",
                fill=(25, 28, 36),
            )
            annotated_panels.append(top_im)

        # Palette zones from front (or first available elevation)
        zones = []
        if primary_res is not None:
            zones, _ = extract_palette_zones(
                primary_res["rgb"], primary_res["mask"], primary_res["top_y"],
                primary_res["bottom_y"], primary_res["datum_y"],
                primary_res["cx_px"], primary_res["px_per_u"],
            )

        # Cross-view consistency & envelope calculation
        discrepancies = []
        front_h = views_out.get("front", {}).get("height_u")
        rear_h = views_out.get("rear", {}).get("height_u")
        left_h = views_out.get("left", {}).get("height_u")
        right_h = views_out.get("right", {}).get("height_u")
        heights = [h for h in (front_h, rear_h, left_h, right_h) if h is not None]
        mean_h = float(np.median(heights)) if heights else 0.0

        if front_h and rear_h:
            pct = abs(front_h - rear_h) / max(front_h, rear_h) * 100.0
            if pct > 6.0:
                discrepancies.append(f"FRONT height ({front_h:.2f}u) vs REAR ({rear_h:.2f}u) differ by {pct:.1f}%")
        if left_h and right_h:
            pct = abs(left_h - right_h) / max(left_h, right_h) * 100.0
            if pct > 6.0:
                discrepancies.append(f"LEFT height ({left_h:.2f}u) vs RIGHT ({right_h:.2f}u) differ by {pct:.1f}%")

        width_x = views_out.get("front", {}).get("width_u", args.footprint)
        depth_z = views_out.get("top", {}).get("depth_z_u", views_out.get("right", {}).get("width_u", args.footprint))

        # Compose turnaround diagnostic sheet
        if annotated_panels:
            th = 280
            scaled = []
            for p in annotated_panels:
                pw = max(140, int(round(p.width * th / max(1, p.height))))
                scaled.append(p.resize((pw, th), Image.Resampling.LANCZOS))
            gap = 10
            sheet_w = sum(p.width for p in scaled) + gap * (len(scaled) + 1)
            pal_strip = draw_palette_strip(zones, sheet_w)
            sheet = Image.new("RGB", (sheet_w, th + pal_strip.height + gap * 2), (235, 237, 241))
            cx = gap
            for p in scaled:
                sheet.paste(p, (cx, gap))
                cx += p.width + gap
            sheet.paste(pal_strip, (0, th + gap * 2))
            sheet.save(os.path.join(out_dir, "analysis_sheet.png"))

        report = {
            "mode": "turnaround",
            "footprint_units": args.footprint,
            "depth_units": round(float(effective_depth), 3),
            "depth_source": depth_source,
            "envelope": {
                "width_x_u": round(float(width_x), 3),
                "depth_z_u": round(float(depth_z), 3),
                "height_y_u": round(mean_h, 3),
                "height_to_width_ratio": round(mean_h / max(float(width_x), 1e-4), 4),
                "depth_to_width_ratio": round(float(depth_z) / max(float(width_x), 1e-4), 4),
                "discrepancies": discrepancies,
            },
            "views": views_out,
            "palette_zones": zones,
        }

    out_json = os.path.join(out_dir, "analysis.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
