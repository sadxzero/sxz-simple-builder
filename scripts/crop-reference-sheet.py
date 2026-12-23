#!/usr/bin/env python3
"""
Reusable multi-view turnaround reference sheet cropper & metric grid overlay generator.
Usage:
  python scripts/crop-reference-sheet.py <input.png> <out_dir> [--grid 3x2] [--labels front,rear,left,right,top,details] [--footprint 5]
"""
import argparse
import json
import os
import sys
import numpy as np
from PIL import Image, ImageDraw


def detect_foreground_mask(sub: np.ndarray, dist_thresh: float = 24.0) -> np.ndarray:
    """Detect foreground object pixels against a clean white/light sheet background."""
    h, w, _ = sub.shape
    # Sample interior border margin (skipping outer 12px sheet edge artifacts)
    m = min(14, h // 8, w // 8)
    samples = np.concatenate([
        sub[m:m+8, m:m+8].reshape(-1, 3),
        sub[m:m+8, max(0, w - m - 8):max(1, w - m)].reshape(-1, 3),
    ], axis=0)
    bg = np.median(samples, axis=0)
    diff = np.linalg.norm(sub.astype(np.float32) - bg.astype(np.float32), axis=2)
    mask = diff > dist_thresh
    # Keep only the largest connected component (or components > 150px) to ignore stray specks
    try:
        from scipy import ndimage
        labeled, n = ndimage.label(mask)
        if n > 0:
            counts = np.bincount(labeled.ravel())
            counts[0] = 0
            keep = counts >= 180
            mask = keep[labeled]
    except Exception:
        pass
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


def draw_elevation_ruler(crop_img: Image.Image, island_w: float, rim_y: int, footprint_w: float, title: str) -> Image.Image:
    """Overlay world-unit X and Y ruler lines onto an elevation crop for exact coordinate reading."""
    im = crop_img.copy().convert("RGB")
    draw = ImageDraw.Draw(im)
    w, h = im.size
    px_per_unit = island_w / footprint_w
    cx = w / 2.0

    # Vertical X grid lines every 0.5 world units
    for half_step in range(-6, 7):
        xw = half_step * 0.5
        px = int(round(cx + xw * px_per_unit))
        if 0 <= px < w:
            is_int = (half_step % 2 == 0)
            color = (0, 140, 220) if xw == 0 else ((180, 210, 235) if is_int else (225, 232, 240))
            draw.line([(px, 0), (px, h)], fill=color, width=1)
            if is_int:
                draw.text((px + 2, 4), f"x={xw:+.0f}", fill=(0, 100, 180))

    # Horizontal Y grid lines relative to grass rim (0.0 = rim, negative = rock below, positive = citadel above)
    for half_step in range(-6, 14):
        yw = half_step * 0.5
        py = int(round(rim_y - yw * px_per_unit))
        if 0 <= py < h:
            is_int = (half_step % 2 == 0)
            color = (220, 40, 40) if yw == 0 else ((230, 175, 175) if is_int else (238, 225, 225))
            draw.line([(0, py), (w, py)], fill=color, width=2 if yw == 0 else 1)
            if is_int or abs(yw - 0.5) < 1e-6 or abs(yw + 1.5) < 1e-6:
                draw.text((4, max(0, py - 11)), f"dy={yw:+.1f}", fill=(190, 30, 30))

    draw.text((6, h - 16), f"{title} | 1u={px_per_unit:.1f}px", fill=(20, 20, 20))
    return im


def draw_top_grid(crop_img: Image.Image, footprint_w: float) -> Image.Image:
    """Overlay exact [-W/2, +W/2] x [-D/2, +D/2] world grid onto TOP VIEW (+X right, +Z down/front)."""
    im = crop_img.copy().convert("RGB")
    draw = ImageDraw.Draw(im)
    w, h = im.size
    diam = min(w, h) - 12
    px_per_unit = diam / footprint_w
    cx, cy = w / 2.0, h / 2.0

    for half_step in range(-6, 7):
        val = half_step * 0.5
        px = int(round(cx + val * px_per_unit))
        py = int(round(cy + val * px_per_unit))
        is_int = (half_step % 2 == 0)
        if 0 <= px < w:
            col = (0, 130, 220) if val == 0 else ((170, 205, 235) if is_int else (225, 232, 240))
            draw.line([(px, 0), (px, h)], fill=col, width=2 if val == 0 else 1)
            if is_int:
                draw.text((px + 2, 4), f"x={val:+.0f}", fill=(0, 95, 175))
        if 0 <= py < h:
            col = (210, 45, 45) if val == 0 else ((230, 175, 175) if is_int else (238, 225, 225))
            draw.line([(0, py), (w, py)], fill=col, width=2 if val == 0 else 1)
            if is_int:
                draw.text((4, py + 2), f"z={val:+.0f}", fill=(185, 30, 30))

    # Draw circle for r=2.0 and r=2.4
    for r_u, col in [(2.0, (40, 170, 80)), (2.4, (220, 130, 20))]:
        rr = r_u * px_per_unit
        draw.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], outline=col, width=1)

    return im


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input")
    ap.add_argument("out_dir")
    ap.add_argument("--grid", default="3x2")
    ap.add_argument("--labels", default="front,rear,left,right,top,details")
    ap.add_argument("--footprint", type=float, default=4.85, help="World diameter of the island/base rim")
    ap.add_argument("--label-cut", type=float, default=0.86, help="Fraction of cell height above bottom text label")
    args = ap.parse_args()

    cols, rows = [int(v) for v in args.grid.lower().split("x")]
    labels = [s.strip() for s in args.labels.split(",")]
    os.makedirs(args.out_dir, exist_ok=True)

    im = Image.open(args.input).convert("RGB")
    arr = np.array(im)
    W, H = im.size
    pw, ph = W // cols, H // rows

    report = {"sheet": [W, H], "footprint": args.footprint, "views": {}}
    for idx, name in enumerate(labels):
        col = idx % cols
        row = idx // cols
        x0, y0 = col * pw + 10, row * ph + 10
        x1 = (col + 1) * pw - 10
        cut_h = int(ph * (args.label_cut if name != "details" else 0.88)) - 10
        sub = arr[y0:y0 + cut_h, x0:x1]
        mask = detect_foreground_mask(sub, 24.0)
        bx0, by0, bx1, by1 = find_tight_bbox(mask, pad=8)
        crop_arr = sub[by0:by1, bx0:bx1]
        crop_mask = mask[by0:by1, bx0:bx1]
        crop = Image.fromarray(crop_arr)
        out_path = os.path.join(args.out_dir, f"{name}.png")
        crop.save(out_path)

        ch, cw = crop_arr.shape[:2]
        info = {"w": cw, "h": ch, "aspect_h_over_w": round(ch / max(cw, 1), 4)}

        if name in ("front", "rear", "left", "right"):
            # Find widest horizontal row (the island rim!)
            row_w = np.zeros(ch, dtype=int)
            for y in range(ch):
                xs = np.where(crop_mask[y])[0]
                if len(xs) > 10:
                    row_w[y] = int(xs[-1] - xs[0])
            rim_y = int(np.argmax(row_w))
            island_w = float(row_w[rim_y])
            px_per_u = island_w / args.footprint
            rock_depth_u = (ch - 8 - rim_y) / px_per_u
            above_rim_u = (rim_y - 8) / px_per_u
            info.update({
                "island_w_px": int(island_w),
                "rim_y_px": rim_y,
                "px_per_unit": round(px_per_u, 2),
                "rock_depth_units": round(rock_depth_u, 3),
                "above_rim_units": round(above_rim_u, 3),
                "total_height_units": round(rock_depth_u + above_rim_u, 3),
            })
            ruler = draw_elevation_ruler(crop, island_w, rim_y, args.footprint, name.upper())
            ruler.save(os.path.join(args.out_dir, f"{name}_grid.png"))
        elif name == "top":
            grid_top = draw_top_grid(crop, args.footprint)
            grid_top.save(os.path.join(args.out_dir, "top_grid.png"))

        report["views"][name] = info

    with open(os.path.join(args.out_dir, "metrics.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
