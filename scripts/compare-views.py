#!/usr/bin/env python3
"""
Side-by-side contact sheet builder comparing cropped turnaround reference views
against 3D renders, with 10% horizontal guide lines and silhouette outline overlay.
Usage:
  python scripts/compare-views.py <ref_dir> <render_dir> <out_png> [--views front,rear,left,right,top]
"""
import argparse
import os
import numpy as np
from PIL import Image, ImageDraw


def trim_alpha_or_bg(im: Image.Image, pad: int = 8) -> Image.Image:
    rgba = im.convert("RGBA")
    arr = np.array(rgba)
    if arr[:, :, 3].min() < 250:
        mask = arr[:, :, 3] > 18
    else:
        bg = np.median(arr[0:6, 0:6, :3].reshape(-1, 3), axis=0)
        mask = np.linalg.norm(arr[:, :, :3].astype(np.float32) - bg, axis=2) > 18
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return rgba
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(arr.shape[1], int(xs.max()) + 1 + pad)
    y1 = min(arr.shape[0], int(ys.max()) + 1 + pad)
    return rgba.crop((x0, y0, x1, y1))


def composite_on_white(rgba: Image.Image) -> Image.Image:
    bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
    return Image.alpha_composite(bg, rgba).convert("RGB")


def extract_alpha_outline(rgba: Image.Image) -> np.ndarray:
    alpha = np.array(rgba.convert("RGBA"))[:, :, 3] > 24
    padded = np.pad(alpha, 1, mode="constant", constant_values=False)
    eroded = (
        padded[:-2, 1:-1]
        & padded[2:, 1:-1]
        & padded[1:-1, :-2]
        & padded[1:-1, 2:]
        & alpha
    )
    return alpha & (~eroded)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("ref_dir")
    ap.add_argument("render_dir")
    ap.add_argument("out_png")
    ap.add_argument("--views", default="front,rear,left,right,top")
    ap.add_argument("--cell-h", type=int, default=380)
    args = ap.parse_args()

    views = [v.strip() for v in args.views.split(",")]
    rows_imgs = []
    max_w = 0

    for view in views:
        ref_path = os.path.join(args.ref_dir, f"{view}.png")
        ren_path = os.path.join(args.render_dir, f"{view}.png")
        if not os.path.exists(ref_path) or not os.path.exists(ren_path):
            continue

        ref_trim = trim_alpha_or_bg(Image.open(ref_path))
        ren_trim = trim_alpha_or_bg(Image.open(ren_path))

        # Scale both to target cell height preserving aspect ratio
        th = args.cell_h
        ref_w = max(1, int(round(ref_trim.width * th / max(1, ref_trim.height))))
        ren_w = max(1, int(round(ren_trim.width * th / max(1, ren_trim.height))))
        ref_r = ref_trim.resize((ref_w, th), Image.Resampling.LANCZOS)
        ren_r = ren_trim.resize((ren_w, th), Image.Resampling.LANCZOS)

        # Build 3rd panel: reference with render silhouette outline overlaid in bright cyan/red
        box_w = max(ref_w, ren_w)
        overlay_ref = Image.new("RGB", (box_w, th), (255, 255, 255))
        overlay_ref.paste(composite_on_white(ref_r), ((box_w - ref_w) // 2, 0))
        ren_pad = Image.new("RGBA", (box_w, th), (0, 0, 0, 0))
        ren_pad.paste(ren_r, ((box_w - ren_w) // 2, 0))
        outline = extract_alpha_outline(ren_pad)
        ov_arr = np.array(overlay_ref)
        ov_arr[outline] = [235, 30, 90]
        overlay_img = Image.fromarray(ov_arr)

        gap = 16
        row_w = box_w * 3 + gap * 4
        row = Image.new("RGB", (row_w, th + 30), (246, 246, 248))
        draw = ImageDraw.Draw(row)

        ref_panel = Image.new("RGB", (box_w, th), (255, 255, 255))
        ref_panel.paste(composite_on_white(ref_r), ((box_w - ref_w) // 2, 0))
        ren_panel = Image.new("RGB", (box_w, th), (255, 255, 255))
        ren_panel.paste(composite_on_white(ren_r), ((box_w - ren_w) // 2, 0))

        row.paste(ref_panel, (gap, 24))
        row.paste(ren_panel, (gap * 2 + box_w, 24))
        row.paste(overlay_img, (gap * 3 + box_w * 2, 24))

        # 10% horizontal guide lines across all 3 columns
        for k in range(1, 10):
            gy = 24 + int(round(th * k / 10.0))
            draw.line([(gap, gy), (row_w - gap, gy)], fill=(195, 205, 220), width=1)

        draw.text((gap + 4, 6), f"{view.upper()} — REFERENCE", fill=(40, 40, 48))
        draw.text((gap * 2 + box_w + 4, 6), f"{view.upper()} — 3D RENDER", fill=(40, 40, 48))
        draw.text((gap * 3 + box_w * 2 + 4, 6), f"{view.upper()} — SILHOUETTE OVERLAY", fill=(180, 20, 70))

        rows_imgs.append(row)
        max_w = max(max_w, row_w)

    if not rows_imgs:
        print("No matching views found to compare.")
        return

    total_h = sum(r.height for r in rows_imgs) + 12 * (len(rows_imgs) + 1)
    sheet = Image.new("RGB", (max_w, total_h), (235, 236, 240))
    y = 12
    for r in rows_imgs:
        sheet.paste(r, ((max_w - r.width) // 2, y))
        y += r.height + 12

    os.makedirs(os.path.dirname(os.path.abspath(args.out_png)), exist_ok=True)
    sheet.save(args.out_png)
    print(f"Saved compare contact sheet: {args.out_png} ({sheet.size[0]}x{sheet.size[1]})")


if __name__ == "__main__":
    main()
