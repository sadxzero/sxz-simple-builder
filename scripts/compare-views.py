#!/usr/bin/env python3
"""
Side-by-side contact sheet builder comparing cropped turnaround reference views
against 3D renders, with 10% horizontal guide lines, quantitative Silhouette IoU,
and color-coded underbuilt (blue) / overbuilt (red) silhouette diff overlay.

Usage:
  python scripts/compare-views.py <ref_dir> <render_dir> <out_png> [--views front,rear,left,right,top] [--json-out metrics.json]
"""
import argparse
import importlib.util
import json
import os
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage


def _load_mask_helper():
    script_dir = os.path.dirname(os.path.abspath(__file__))
    crop_path = os.path.join(script_dir, "crop-reference-sheet.py")
    spec = importlib.util.spec_from_file_location("crop_reference_sheet", crop_path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.detect_foreground_mask


_detect_fg = _load_mask_helper()


def extract_foreground_mask(rgba: Image.Image) -> np.ndarray:
    arr = np.array(rgba.convert("RGBA"))
    if arr[:, :, 3].min() < 250:
        return ndimage.binary_fill_holes(arr[:, :, 3] > 18)
    return _detect_fg(arr[:, :, :3], dist_thresh=16.0)


def trim_alpha_or_bg(im: Image.Image, pad: int = 8):
    rgba = im.convert("RGBA")
    mask = extract_foreground_mask(rgba)
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return rgba, mask
    arr = np.array(rgba)
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(arr.shape[1], int(xs.max()) + 1 + pad)
    y1 = min(arr.shape[0], int(ys.max()) + 1 + pad)
    return rgba.crop((x0, y0, x1, y1)), mask[y0:y1, x0:x1]


def composite_on_white(rgba: Image.Image) -> Image.Image:
    bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
    return Image.alpha_composite(bg, rgba).convert("RGB")


def extract_mask_outline(mask: np.ndarray) -> np.ndarray:
    padded = np.pad(mask, 1, mode="constant", constant_values=False)
    eroded = (
        padded[:-2, 1:-1]
        & padded[2:, 1:-1]
        & padded[1:-1, :-2]
        & padded[1:-1, 2:]
        & mask
    )
    return mask & (~eroded)


def compute_silhouette_metrics(
    ref_mask: np.ndarray,
    ren_mask: np.ndarray,
    ref_aspect: float,
    ren_aspect: float,
) -> dict:
    inter = int((ref_mask & ren_mask).sum())
    union = int((ref_mask | ren_mask).sum())
    ref_area = max(1, int(ref_mask.sum()))
    under = int((ref_mask & (~ren_mask)).sum())
    over = int((ren_mask & (~ref_mask)).sum())

    iou_pct = round(100.0 * inter / float(max(1, union)), 2)
    underbuilt_pct = round(100.0 * under / float(ref_area), 2)
    overbuilt_pct = round(100.0 * over / float(ref_area), 2)
    aspect_err_pct = round(100.0 * abs(ren_aspect - ref_aspect) / max(ref_aspect, 1e-4), 2)

    h, w = ref_mask.shape
    my, mx = h // 2, w // 2
    quads = {
        "top_left": (slice(0, my), slice(0, mx)),
        "top_right": (slice(0, my), slice(mx, w)),
        "bottom_left": (slice(my, h), slice(0, mx)),
        "bottom_right": (slice(my, h), slice(mx, w)),
    }
    quadrant_errors = {}
    for qname, (sy, sx) in quads.items():
        q_ref = ref_mask[sy, sx]
        q_ren = ren_mask[sy, sx]
        q_union = int((q_ref | q_ren).sum())
        q_diff = int((q_ref ^ q_ren).sum())
        quadrant_errors[qname] = round(100.0 * q_diff / float(max(1, q_union)), 1)

    return {
        "iou_pct": iou_pct,
        "underbuilt_pct": underbuilt_pct,
        "overbuilt_pct": overbuilt_pct,
        "aspect_err_pct": aspect_err_pct,
        "ref_aspect_h_over_w": round(ref_aspect, 4),
        "render_aspect_h_over_w": round(ren_aspect, 4),
        "quadrant_errors": quadrant_errors,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("ref_dir")
    ap.add_argument("render_dir")
    ap.add_argument("out_png")
    ap.add_argument("--views", default="front,rear,left,right,top")
    ap.add_argument("--cell-h", type=int, default=380)
    ap.add_argument("--json-out", default=None, help="Optional path to save quantitative IoU JSON")
    args = ap.parse_args()

    views = [v.strip() for v in args.views.split(",")]
    rows_imgs = []
    max_w = 0
    metrics_report = {"views": {}}

    for view in views:
        ref_path = os.path.join(args.ref_dir, f"{view}.png")
        ren_path = os.path.join(args.render_dir, f"{view}.png")
        if not os.path.exists(ref_path) or not os.path.exists(ren_path):
            continue

        ref_trim, ref_mask_raw = trim_alpha_or_bg(Image.open(ref_path))
        ren_trim, ren_mask_raw = trim_alpha_or_bg(Image.open(ren_path))

        ref_aspect = ref_trim.height / float(max(1, ref_trim.width))
        ren_aspect = ren_trim.height / float(max(1, ren_trim.width))

        # Scale both to target cell height preserving aspect ratio
        th = args.cell_h
        ref_w = max(1, int(round(ref_trim.width * th / max(1, ref_trim.height))))
        ren_w = max(1, int(round(ren_trim.width * th / max(1, ren_trim.height))))
        ref_r = ref_trim.resize((ref_w, th), Image.Resampling.LANCZOS)
        ren_r = ren_trim.resize((ren_w, th), Image.Resampling.LANCZOS)

        ref_m_r = np.array(
            Image.fromarray(ref_mask_raw.astype(np.uint8) * 255).resize((ref_w, th), Image.Resampling.NEAREST)
        ) > 127
        ren_m_r = np.array(
            Image.fromarray(ren_mask_raw.astype(np.uint8) * 255).resize((ren_w, th), Image.Resampling.NEAREST)
        ) > 127

        # Build aligned masks on shared box_w x th canvas
        box_w = max(ref_w, ren_w)
        ref_canvas_m = np.zeros((th, box_w), dtype=bool)
        ren_canvas_m = np.zeros((th, box_w), dtype=bool)
        rx0 = (box_w - ref_w) // 2
        nx0 = (box_w - ren_w) // 2
        ref_canvas_m[:, rx0:rx0 + ref_w] = ref_m_r
        ren_canvas_m[:, nx0:nx0 + ren_w] = ren_m_r

        m_view = compute_silhouette_metrics(ref_canvas_m, ren_canvas_m, ref_aspect, ren_aspect)
        metrics_report["views"][view] = m_view

        # Build 3rd panel: reference + translucent blue underbuilt / red overbuilt + crisp outline
        overlay_ref = Image.new("RGB", (box_w, th), (255, 255, 255))
        overlay_ref.paste(composite_on_white(ref_r), (rx0, 0))
        ov_arr = np.array(overlay_ref, dtype=np.float32)

        under_mask = ref_canvas_m & (~ren_canvas_m)
        over_mask = ren_canvas_m & (~ref_canvas_m)
        ov_arr[under_mask] = ov_arr[under_mask] * 0.58 + np.array([40, 120, 245], dtype=np.float32) * 0.42
        ov_arr[over_mask] = ov_arr[over_mask] * 0.58 + np.array([235, 50, 85], dtype=np.float32) * 0.42

        outline = extract_mask_outline(ren_canvas_m)
        ov_arr[outline] = [225, 20, 85]
        overlay_img = Image.fromarray(np.clip(ov_arr, 0, 255).astype(np.uint8))

        gap = 16
        row_w = box_w * 3 + gap * 4
        row = Image.new("RGB", (row_w, th + 30), (246, 246, 248))
        draw = ImageDraw.Draw(row)

        ref_panel = Image.new("RGB", (box_w, th), (255, 255, 255))
        ref_panel.paste(composite_on_white(ref_r), (rx0, 0))
        ren_panel = Image.new("RGB", (box_w, th), (255, 255, 255))
        ren_panel.paste(composite_on_white(ren_r), (nx0, 0))

        row.paste(ref_panel, (gap, 24))
        row.paste(ren_panel, (gap * 2 + box_w, 24))
        row.paste(overlay_img, (gap * 3 + box_w * 2, 24))

        # 10% horizontal guide lines across all 3 columns
        for k in range(1, 10):
            gy = 24 + int(round(th * k / 10.0))
            draw.line([(gap, gy), (row_w - gap, gy)], fill=(195, 205, 220), width=1)

        draw.text((gap + 4, 6), f"{view.upper()} — REFERENCE", fill=(40, 40, 48))
        draw.text((gap * 2 + box_w + 4, 6), f"{view.upper()} — 3D RENDER", fill=(40, 40, 48))
        draw.text(
            (gap * 3 + box_w * 2 + 4, 6),
            f"{view.upper()} IoU {m_view['iou_pct']:.1f}% (-{m_view['underbuilt_pct']:.0f}% / +{m_view['overbuilt_pct']:.0f}%)",
            fill=(180, 20, 70),
        )

        rows_imgs.append(row)
        max_w = max(max_w, row_w)

    if not rows_imgs:
        print("No matching views found to compare.")
        return

    ious = [v["iou_pct"] for v in metrics_report["views"].values()]
    metrics_report["mean_iou_pct"] = round(float(np.mean(ious)), 2) if ious else 0.0

    total_h = sum(r.height for r in rows_imgs) + 12 * (len(rows_imgs) + 1)
    sheet = Image.new("RGB", (max_w, total_h), (235, 236, 240))
    y = 12
    for r in rows_imgs:
        sheet.paste(r, ((max_w - r.width) // 2, y))
        y += r.height + 12

    os.makedirs(os.path.dirname(os.path.abspath(args.out_png)), exist_ok=True)
    sheet.save(args.out_png)
    if args.json_out:
        os.makedirs(os.path.dirname(os.path.abspath(args.json_out)), exist_ok=True)
        with open(args.json_out, "w", encoding="utf-8") as f:
            json.dump(metrics_report, f, indent=2)
    print(json.dumps(metrics_report, indent=2))


if __name__ == "__main__":
    main()
