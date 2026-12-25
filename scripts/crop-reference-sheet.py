#!/usr/bin/env python3
"""
Reusable multi-view turnaround reference sheet cropper & metric grid overlay generator.
Uses border-seeded CIE Lab background floodfill (preventing holes on bright white interior
features like roofs, skulls, snow, or foam) and automatic grounded vs. floating datum detection.

Usage:
  python scripts/crop-reference-sheet.py <input.png> <out_dir> [--grid 3x2] [--labels front,rear,left,right,top,details] [--footprint 5] [--datum auto|ground|floating]
"""
import argparse
import json
import os
import cv2
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage


def detect_foreground_mask(
    sub: np.ndarray,
    dist_thresh: float = 16.0,
    strip_shadow: bool = False,
) -> np.ndarray:
    """
    Detect solid foreground mask against a light/uniform sheet background using
    border-seeded CIE Lab floodfill so white/bright interior details never become holes.
    """
    h, w = sub.shape[:2]
    lab = cv2.cvtColor(sub.astype(np.uint8), cv2.COLOR_RGB2LAB).astype(np.float32)

    # Sample thin border strips around all 4 edges (safe even on tight crops)
    m = max(2, min(10, h // 16, w // 16))
    border_pixels = np.concatenate([
        lab[:m, :, :].reshape(-1, 3),
        lab[max(0, h - m):, :, :].reshape(-1, 3),
        lab[:, :m, :].reshape(-1, 3),
        lab[:, max(0, w - m):, :].reshape(-1, 3),
    ], axis=0)
    bg_lab = np.median(border_pixels, axis=0)
    mad = np.median(np.abs(border_pixels - bg_lab), axis=0)
    adaptive_thresh = max(dist_thresh, float(np.linalg.norm(mad) * 3.5 + 8.0))

    diff = np.linalg.norm(lab - bg_lab, axis=2)
    is_bg_candidate = diff <= adaptive_thresh

    if strip_shadow:
        # Optional soft floor-shadow rejection (low chroma gray slightly darker than white bg)
        chroma = np.hypot(lab[:, :, 1] - bg_lab[1], lab[:, :, 2] - bg_lab[2])
        light_drop = bg_lab[0] - lab[:, :, 0]
        soft_shadow = (chroma < 8.0) & (light_drop > 0) & (light_drop < 32.0)
        is_bg_candidate = is_bg_candidate | soft_shadow

    # Floodfill ONLY background connected to the outer border -> interior white features stay solid!
    bg_labeled, _ = ndimage.label(is_bg_candidate)
    border_labels = set(np.unique(bg_labeled[0, :]))
    border_labels.update(np.unique(bg_labeled[-1, :]))
    border_labels.update(np.unique(bg_labeled[:, 0]))
    border_labels.update(np.unique(bg_labeled[:, -1]))
    border_labels.discard(0)

    if border_labels:
        exterior_bg = np.isin(bg_labeled, list(border_labels))
        mask = ~exterior_bg
    else:
        mask = ~is_bg_candidate

    # Remove tiny specks while keeping meaningful detached details (e.g. smoke puffs, finials)
    labeled, n = ndimage.label(mask)
    if n > 0:
        counts = np.bincount(labeled.ravel())
        counts[0] = 0
        max_area = int(counts.max())
        min_keep = max(120, int(max_area * 0.008))
        keep = counts >= min_keep
        mask = keep[labeled]

    # Fill any tiny residual enclosed holes inside foreground silhouette
    mask = ndimage.binary_fill_holes(mask)
    return mask


def find_tight_bbox(mask: np.ndarray, pad: int = 6):
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return 0, 0, mask.shape[1], mask.shape[0]
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(mask.shape[1], int(xs.max()) + 1 + pad)
    y1 = min(mask.shape[0], int(ys.max()) + 1 + pad)
    return x0, y0, x1, y1


def detect_elevation_datum(mask: np.ndarray, mode: str = "auto"):
    """
    Determines whether an elevation view is grounded (widest span near bottom edge -> y=0 at base)
    or floating (widest rim above tapered rock crags -> dy=0 at rim).
    """
    ch, cw = mask.shape
    ys, xs = np.where(mask)
    if len(ys) == 0:
        return {
            "datum_type": "ground",
            "datum_y": ch - 1,
            "top_y": 0,
            "bottom_y": ch - 1,
            "ref_width_px": float(cw),
        }

    top_y = int(ys.min())
    bottom_y = int(ys.max())
    sil_h = max(1, bottom_y - top_y + 1)

    row_w = np.zeros(ch, dtype=np.float32)
    for y in range(top_y, bottom_y + 1):
        rxs = np.where(mask[y])[0]
        if len(rxs) > 4:
            row_w[y] = float(rxs[-1] - rxs[0] + 1)

    max_w = float(row_w.max()) if row_w.max() > 0 else float(xs.max() - xs.min() + 1)
    # Find the lowest row achieving >= 96% of max width (handles flat vertical grounded bases accurately)
    near_max_rows = np.where(row_w >= max_w * 0.96)[0]
    lowest_widest_y = int(near_max_rows[-1]) if len(near_max_rows) > 0 else bottom_y
    widest_frac_from_bottom = (bottom_y - lowest_widest_y) / float(sil_h)

    if mode == "ground" or (mode == "auto" and widest_frac_from_bottom <= 0.22):
        return {
            "datum_type": "ground",
            "datum_y": bottom_y,
            "top_y": top_y,
            "bottom_y": bottom_y,
            "ref_width_px": max_w,
        }

    # Floating island: widest rim row is dy = 0, crags hang below
    rim_y = int(np.argmax(row_w))
    return {
        "datum_type": "floating_rim",
        "datum_y": rim_y,
        "top_y": top_y,
        "bottom_y": bottom_y,
        "ref_width_px": max_w,
    }


def draw_elevation_ruler(
    crop_img: Image.Image,
    ref_width_px: float,
    datum_y: int,
    datum_type: str,
    footprint_w: float,
    title: str,
) -> Image.Image:
    """Overlay world-unit X and Y ruler lines onto an elevation crop for exact coordinate reading."""
    im = crop_img.copy().convert("RGB")
    draw = ImageDraw.Draw(im)
    w, h = im.size
    px_per_unit = max(1.0, ref_width_px / footprint_w)
    cx = w / 2.0
    y_prefix = "y=" if datum_type == "ground" else "dy="

    # Vertical X grid lines every 0.5 world units
    max_half_x = max(6, int(np.ceil((w / 2.0) / (0.5 * px_per_unit))))
    for half_step in range(-max_half_x, max_half_x + 1):
        xw = half_step * 0.5
        px = int(round(cx + xw * px_per_unit))
        if 0 <= px < w:
            is_int = (half_step % 2 == 0)
            color = (0, 140, 220) if xw == 0 else ((180, 210, 235) if is_int else (225, 232, 240))
            draw.line([(px, 0), (px, h)], fill=color, width=1)
            if is_int:
                draw.text((px + 2, 4), f"x={xw:+.0f}", fill=(0, 100, 180))

    # Horizontal Y grid lines relative to datum_y
    min_half_y = 0 if datum_type == "ground" else -8
    max_half_y = max(14, int(np.ceil(datum_y / (0.5 * px_per_unit))) + 1)
    for half_step in range(min_half_y, max_half_y + 1):
        yw = half_step * 0.5
        py = int(round(datum_y - yw * px_per_unit))
        if 0 <= py < h:
            is_int = (half_step % 2 == 0)
            color = (220, 40, 40) if yw == 0 else ((230, 175, 175) if is_int else (238, 225, 225))
            draw.line([(0, py), (w, py)], fill=color, width=2 if yw == 0 else 1)
            if is_int or abs(yw - 0.5) < 1e-6 or abs(yw + 1.5) < 1e-6:
                draw.text((4, max(0, py - 11)), f"{y_prefix}{yw:+.1f}", fill=(190, 30, 30))

    draw.text((6, h - 16), f"{title} ({datum_type}) | 1u={px_per_unit:.1f}px", fill=(20, 20, 20))
    return im


def draw_top_grid(
    crop_img: Image.Image,
    footprint_w: float,
    footprint_d: float | None = None,
) -> Image.Image:
    """Overlay exact [-W/2, +W/2] x [-D/2, +D/2] world grid onto TOP VIEW (+X right, +Z down/front)."""
    im = crop_img.copy().convert("RGB")
    draw = ImageDraw.Draw(im)
    w, h = im.size
    # Always scale by TOP width / footprint_w (never min(w, h), which breaks non-square WxD plans!)
    px_per_unit = max(1.0, max(10, w - 16) / footprint_w)
    eff_d = footprint_d if footprint_d is not None else max(10, h - 16) / px_per_unit
    cx, cy = w / 2.0, h / 2.0

    max_half_x = max(6, int(np.ceil((w / 2.0) / (0.5 * px_per_unit))))
    for half_step in range(-max_half_x, max_half_x + 1):
        val = half_step * 0.5
        px = int(round(cx + val * px_per_unit))
        is_int = (half_step % 2 == 0)
        if 0 <= px < w:
            col = (0, 130, 220) if val == 0 else ((170, 205, 235) if is_int else (225, 232, 240))
            draw.line([(px, 0), (px, h)], fill=col, width=2 if val == 0 else 1)
            if is_int:
                draw.text((px + 2, 4), f"x={val:+.0f}", fill=(0, 95, 175))

    max_half_z = max(4, int(np.ceil((h / 2.0) / (0.5 * px_per_unit))))
    for half_step in range(-max_half_z, max_half_z + 1):
        val = half_step * 0.5
        py = int(round(cy + val * px_per_unit))
        is_int = (half_step % 2 == 0)
        if 0 <= py < h:
            col = (210, 45, 45) if val == 0 else ((230, 175, 175) if is_int else (238, 225, 225))
            draw.line([(0, py), (w, py)], fill=col, width=2 if val == 0 else 1)
            if is_int:
                draw.text((4, py + 2), f"z={val:+.0f}", fill=(185, 30, 30))

    # Draw subtle footprint rectangle (and circle guide only when near-square)
    half_w = (footprint_w * 0.5) * px_per_unit
    half_d = (eff_d * 0.5) * px_per_unit
    draw.rectangle([cx - half_w, cy - half_d, cx + half_w, cy + half_d], outline=(40, 170, 80), width=1)
    if abs(eff_d - footprint_w) / max(footprint_w, 1e-4) < 0.15:
        r_half = 0.5 * (half_w + half_d)
        draw.ellipse([cx - r_half, cy - r_half, cx + r_half, cy + r_half], outline=(220, 130, 20), width=1)

    return im


def strip_bottom_caption_components(mask: np.ndarray, bottom_band_frac: float = 0.18) -> np.ndarray:
    """
    Removes detached small caption text (e.g. 'FRONT VIEW', 'TOP VIEW') sitting in the
    bottom margin of a turnaround cell without blindly slicing off the building's foundation.
    """
    h, w = mask.shape
    labeled, n = ndimage.label(mask)
    if n <= 1:
        return mask

    counts = np.bincount(labeled.ravel())
    counts[0] = 0
    main_label = int(np.argmax(counts))
    main_area = int(counts[main_label])
    band_y = int(h * (1.0 - bottom_band_frac))

    keep_mask = np.zeros_like(mask)
    slices = ndimage.find_objects(labeled)
    for lbl, sl in enumerate(slices, start=1):
        if sl is None:
            continue
        ys, xs = sl
        comp_h = ys.stop - ys.start
        comp_area = int(counts[lbl])
        is_small_bottom_text = (
            lbl != main_label
            and ys.start >= band_y
            and comp_h <= max(28, int(h * 0.09))
            and comp_area < max(4000, int(main_area * 0.06))
        )
        if not is_small_bottom_text:
            keep_mask[labeled == lbl] = True
    return keep_mask


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input")
    ap.add_argument("out_dir")
    ap.add_argument("--grid", default="3x2")
    ap.add_argument("--labels", default="front,rear,left,right,top,details")
    ap.add_argument("--footprint", type=float, default=4.85, help="World width W of the building base")
    ap.add_argument("--depth", type=float, default=None, help="Optional world depth D for non-square WxD buildings (defaults to auto from TOP view)")
    ap.add_argument("--datum", choices=["auto", "ground", "floating"], default="auto")
    ap.add_argument("--label-cut", type=float, default=None, help="Optional hard vertical cut fraction (default: smart caption strip)")
    args = ap.parse_args()

    cols, rows = [int(v) for v in args.grid.lower().split("x")]
    labels = [s.strip() for s in args.labels.split(",")]
    os.makedirs(args.out_dir, exist_ok=True)

    im = Image.open(args.input).convert("RGB")
    arr = np.array(im)
    W, H = im.size
    pw, ph = W // cols, H // rows

    # Pass 1: crop all cells so TOP aspect ratio can inform non-square LEFT/RIGHT depth scaling
    cropped = {}
    for idx, name in enumerate(labels):
        col = idx % cols
        row = idx // cols
        x0, y0 = col * pw + 6, row * ph + 6
        x1 = (col + 1) * pw - 6
        if args.label_cut is not None:
            cut_h = int(ph * (args.label_cut if name != "details" else min(0.92, args.label_cut + 0.04))) - 6
        else:
            cut_h = ph - 12
        sub = arr[y0:y0 + cut_h, x0:x1]
        mask = detect_foreground_mask(sub, 16.0)
        if args.label_cut is None and name != "details":
            mask = strip_bottom_caption_components(mask)
        bx0, by0, bx1, by1 = find_tight_bbox(mask, pad=8)
        crop_arr = sub[by0:by1, bx0:bx1]
        crop_mask = mask[by0:by1, bx0:bx1]
        crop = Image.fromarray(crop_arr)
        crop.save(os.path.join(args.out_dir, f"{name}.png"))
        cropped[name] = (crop, crop_arr, crop_mask)

    # Resolve world depth D for LEFT/RIGHT views and TOP grid
    effective_depth = args.footprint
    depth_source = "footprint_square"
    if args.depth is not None:
        effective_depth = args.depth
        depth_source = "explicit_depth"
    elif "top" in cropped:
        _, _, tmask = cropped["top"]
        tys, txs = np.where(tmask)
        if len(txs) > 0:
            tw = float(txs.max() - txs.min() + 1)
            th = float(tys.max() - tys.min() + 1)
            dw_ratio = th / max(tw, 1.0)
            if abs(dw_ratio - 1.0) > 0.12:
                effective_depth = round(args.footprint * dw_ratio, 3)
                depth_source = "inferred_from_top"

    report = {
        "sheet": [W, H],
        "footprint": args.footprint,
        "depth": effective_depth,
        "depth_source": depth_source,
        "views": {},
    }
    for name in labels:
        crop, crop_arr, crop_mask = cropped[name]
        ch, cw = crop_arr.shape[:2]
        info = {"w": cw, "h": ch, "aspect_h_over_w": round(ch / max(cw, 1), 4)}

        if name in ("front", "rear", "left", "right"):
            span_u = effective_depth if name in ("left", "right") else args.footprint
            datum = detect_elevation_datum(crop_mask, mode=args.datum)
            ref_w = datum["ref_width_px"]
            datum_y = datum["datum_y"]
            top_y = datum["top_y"]
            bottom_y = datum["bottom_y"]
            px_per_u = max(1.0, ref_w / span_u)
            rock_depth_u = max(0.0, (bottom_y - datum_y) / px_per_u)
            above_rim_u = max(0.0, (datum_y - top_y + 1) / px_per_u)
            info.update({
                "datum_type": datum["datum_type"],
                "span_units": round(span_u, 3),
                "island_w_px": int(round(ref_w)),
                "rim_y_px": int(datum_y),
                "px_per_unit": round(px_per_u, 2),
                "rock_depth_units": round(rock_depth_u, 3),
                "above_rim_units": round(above_rim_u, 3),
                "total_height_units": round(rock_depth_u + above_rim_u, 3),
            })
            ruler = draw_elevation_ruler(
                crop, ref_w, datum_y, datum["datum_type"], span_u, name.upper()
            )
            ruler.save(os.path.join(args.out_dir, f"{name}_grid.png"))
        elif name == "top":
            grid_top = draw_top_grid(crop, args.footprint, effective_depth)
            grid_top.save(os.path.join(args.out_dir, "top_grid.png"))

        report["views"][name] = info

    with open(os.path.join(args.out_dir, "metrics.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
