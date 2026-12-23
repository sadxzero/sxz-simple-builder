#!/usr/bin/env python3
"""
Reusable Seamless Tileable Hand-Paint Texture Suite Generator for sxz simple builder.

Synthesizes crisp, seamless 512x512 hand-painted stylized PNG textures designed
specifically to pair with the engine's Auto-PBR generator (Normal + Roughness + AO + Height):
  1. ashlar_stone.png   — Neutral warm-cool carved castle masonry with hand-painted mortar grooves,
                          chiseled stone bevel highlights, and gouache brushwork (tintable via colorOverride!)
  2. cliff_rock.png     — Angular stylized fantasy cliff rock with Voronoi chiseled facets,
                          deep umber crack crevices, and warm ochre dry-brush ridges
  3. gold_filigree.png  — Seamless ornate golden arabesque scroll / filigree relief trim band
                          (dark recessed background + luminous embossed gold curves for real Normal+AO relief!)
  4. painted_dome.png   — Neutral hand-painted gouache dome/plaster surface with subtle ornamental
                          scallop relief and painterly brushwork (tintable to plum, lavender, teal, blue!)
  5. stylized_turf.png  — Seamless painted casual-game meadow turf with directional grass brush strokes
                          and warm sunlit clover variation

Usage:
  python scripts/generate-handpaint-textures.py --out buildings/crystal-citadel/textures [--size 512] [--seed 42]
"""

import argparse
import math
import os
import random
import numpy as np
from PIL import Image, ImageDraw, ImageFilter


def tile_value_noise(size: int, grid: int, rng: np.random.Generator) -> np.ndarray:
    """Seamless periodic 2D smooth value noise on [0, 1]."""
    g = rng.random((grid, grid), dtype=np.float32)
    ys = np.linspace(0, grid, size, endpoint=False, dtype=np.float32)
    xs = np.linspace(0, grid, size, endpoint=False, dtype=np.float32)
    yi = np.floor(ys).astype(np.int32)
    xi = np.floor(xs).astype(np.int32)
    yf = ys - yi
    xf = xs - xi
    # Quintic smoothstep
    uy = yf * yf * yf * (yf * (yf * 6.0 - 15.0) + 10.0)
    ux = xf * xf * xf * (xf * (xf * 6.0 - 15.0) + 10.0)

    y0 = yi % grid
    y1 = (yi + 1) % grid
    x0 = xi % grid
    x1 = (xi + 1) % grid

    v00 = g[np.ix_(y0, x0)]
    v10 = g[np.ix_(y0, x1)]
    v01 = g[np.ix_(y1, x0)]
    v11 = g[np.ix_(y1, x1)]

    top = v00 * (1.0 - ux[None, :]) + v10 * ux[None, :]
    bot = v01 * (1.0 - ux[None, :]) + v11 * ux[None, :]
    return top * (1.0 - uy[:, None]) + bot * uy[:, None]


def tile_fbm(size: int, octaves: list[tuple[int, float]], rng: np.random.Generator) -> np.ndarray:
    acc = np.zeros((size, size), dtype=np.float32)
    total_w = 0.0
    for grid, w in octaves:
        acc += tile_value_noise(size, grid, rng) * w
        total_w += w
    return acc / max(total_w, 1e-6)


def make_ashlar_stone(size: int, seed: int) -> Image.Image:
    """
    Neutral near-white carved hand-painted ashlar stone blocks with recessed mortar seams,
    sunlit top bevel edges, cool bottom shadows, and painterly gouache strokes.
    Neutral brightness (~225-248) so any wall/stone palette or colorOverride tints it cleanly!
    """
    rng = np.random.default_rng(seed)
    py_rng = random.Random(seed)
    img = Image.new("RGB", (size, size), (156, 150, 166))
    draw = ImageDraw.Draw(img)

    rows = 8
    row_h = size / rows
    mortar = max(2, round(size * 0.0085))

    for r in range(rows):
        y0 = round(r * row_h)
        y1 = round((r + 1) * row_h)
        cols = 4 if r % 2 == 0 else 5
        # Slightly varied block widths that still sum cleanly to `size`
        weights = [0.78 + py_rng.random() * 0.44 for _ in range(cols)]
        wsum = sum(weights)
        widths = [w / wsum * size for w in weights]
        shift = (r % 2) * (size / cols * 0.45)

        cur_x = -shift
        for rep in range(2):
            for c_idx, bw in enumerate(widths):
                x0 = cur_x
                x1 = cur_x + bw
                cur_x = x1
                if x1 < -4 or x0 > size + 4:
                    continue

                # Wrap-consistent block color per (r, c_idx)
                b_rng = random.Random(seed * 1009 + r * 97 + c_idx * 13)
                base_v = 232 + b_rng.randint(-12, 12)
                warm = b_rng.randint(-6, 7)
                r_col = max(185, min(252, base_v + warm))
                g_col = max(185, min(252, base_v + int(warm * 0.35)))
                b_col = max(185, min(252, base_v - int(warm * 0.65)))

                bx0 = round(x0 + mortar)
                by0 = round(y0 + mortar)
                bx1 = round(x1 - mortar)
                by1 = round(y1 - mortar)
                if bx1 <= bx0 + 2 or by1 <= by0 + 2:
                    continue

                # Outer dark bevel shadow
                draw.rounded_rectangle([bx0 - 1, by0 - 1, bx1 + 1, by1 + 1], radius=5, fill=(172, 166, 182))
                # Main carved stone face
                draw.rounded_rectangle([bx0, by0, bx1, by1], radius=4, fill=(r_col, g_col, b_col))
                # Top sunlit chisel highlight bevel
                hi_r = min(255, r_col + 15)
                hi_g = min(255, g_col + 14)
                hi_b = min(255, b_col + 12)
                draw.line([(bx0 + 4, by0 + 2), (bx1 - 4, by0 + 2)], fill=(hi_r, hi_g, hi_b), width=2)
                draw.line([(bx0 + 2, by0 + 4), (bx0 + 2, by1 - 5)], fill=(hi_r - 4, hi_g - 4, hi_b - 2), width=2)
                # Bottom & right cool shaded stone bevel
                sh_r = max(150, r_col - 26)
                sh_g = max(146, g_col - 28)
                sh_b = max(158, b_col - 20)
                draw.line([(bx0 + 4, by1 - 2), (bx1 - 3, by1 - 2)], fill=(sh_r, sh_g, sh_b), width=2)
                draw.line([(bx1 - 2, by0 + 4), (bx1 - 2, by1 - 3)], fill=(sh_r, sh_g, sh_b), width=2)

                # Subtle organic stone chip / mottled painterly shade on ~30% of blocks
                if b_rng.random() < 0.30:
                    cx = b_rng.uniform(bx0 + 8, bx1 - 8)
                    cy = b_rng.uniform(by0 + 8, by1 - 8)
                    rad_x = b_rng.uniform(5, 14)
                    rad_y = b_rng.uniform(3, 8)
                    shade_v = r_col - 14 if b_rng.random() < 0.5 else min(255, r_col + 10)
                    draw.ellipse(
                        [cx - rad_x, cy - rad_y, cx + rad_x, cy + rad_y],
                        fill=(shade_v, max(150, shade_v - 2), min(255, shade_v + 2)),
                    )

    # Layer seamless gouache fBM brushwork & subtle softening
    img = img.filter(ImageFilter.GaussianBlur(radius=0.85))
    arr = np.asarray(img, dtype=np.float32)
    brush = tile_fbm(size, [(6, 0.45), (14, 0.35), (28, 0.20)], rng)
    grain = (brush - 0.5) * 26.0
    arr[:, :, 0] += grain * 1.06
    arr[:, :, 1] += grain * 0.98
    arr[:, :, 2] += grain * 0.92
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGB")


def make_cliff_rock(size: int, seed: int) -> Image.Image:
    """
    Seamless stylized fantasy cliff rock using periodic Voronoi rock cells:
    crisp angular stone planes, deep umber fracture cracks, warm ochre ridge dry-brushing.
    """
    rng = np.random.default_rng(seed + 101)
    n_pts = 28
    px = rng.random(n_pts, dtype=np.float32)
    py = rng.random(n_pts, dtype=np.float32)
    cell_tilt = rng.uniform(-1.0, 1.0, size=(n_pts, 2)).astype(np.float32)
    cell_tone = rng.uniform(-0.12, 0.14, size=n_pts).astype(np.float32)

    coords = np.linspace(0.0, 1.0, size, endpoint=False, dtype=np.float32)
    gx, gy = np.meshgrid(coords, coords)

    # Warp coordinates subtly with seamless fBM for hand-chiseled rocky edges
    warp_x = (tile_fbm(size, [(6, 0.65), (14, 0.35)], rng) - 0.5) * 0.055
    warp_y = (tile_fbm(size, [(6, 0.65), (14, 0.35)], rng) - 0.5) * 0.055
    wx = (gx + warp_x) % 1.0
    wy = (gy + warp_y) % 1.0

    d1 = np.full((size, size), 1e9, dtype=np.float32)
    d2 = np.full((size, size), 1e9, dtype=np.float32)
    best_id = np.zeros((size, size), dtype=np.int32)
    best_dx = np.zeros((size, size), dtype=np.float32)
    best_dy = np.zeros((size, size), dtype=np.float32)

    for i in range(n_pts):
        dx = wx - px[i]
        dx -= np.round(dx)
        dy = wy - py[i]
        dy -= np.round(dy)
        # Slightly vertically stretched angular crag cells
        dist = np.sqrt(dx * dx * 1.15 + dy * dy * 0.85)
        m1 = dist < d1
        m2 = (~m1) & (dist < d2)
        d2 = np.where(m1, d1, np.where(m2, dist, d2))
        d1 = np.where(m1, dist, d1)
        best_id = np.where(m1, i, best_id)
        best_dx = np.where(m1, dx, best_dx)
        best_dy = np.where(m1, dy, best_dy)

    edge = d2 - d1  # 0 at fracture seam, larger inside rock facet
    crack_mask = np.clip(edge / 0.028, 0.0, 1.0)
    ridge_mask = np.clip(1.0 - np.abs(edge - 0.038) / 0.024, 0.0, 1.0)

    # Planar directional shading inside each chiseled Voronoi boulder facet
    tx = cell_tilt[best_id, 0]
    ty = cell_tilt[best_id, 1]
    plane_shade = np.clip(0.54 + best_dx * tx * 2.6 - best_dy * ty * 2.4 + cell_tone[best_id], 0.12, 1.0)

    brush = tile_fbm(size, [(10, 0.5), (24, 0.3), (48, 0.2)], rng)
    val = plane_shade * (0.88 + 0.24 * brush)

    # Neutral-warm earthy rock colors (works directly on neutral white OR tints cleanly!)
    deep_col = np.array([72.0, 50.0, 42.0], dtype=np.float32)
    mid_col = np.array([154.0, 114.0, 86.0], dtype=np.float32)
    lit_col = np.array([216.0, 174.0, 134.0], dtype=np.float32)

    rgb = np.zeros((size, size, 3), dtype=np.float32)
    t_lo = np.clip(val * 2.0, 0.0, 1.0)[..., None]
    t_hi = np.clip((val - 0.5) * 2.0, 0.0, 1.0)[..., None]
    rock_face = np.where(val[..., None] < 0.5, deep_col + (mid_col - deep_col) * t_lo, mid_col + (lit_col - mid_col) * t_hi)

    # Warm dry-brush highlight right beside rock ridges
    rock_face = rock_face + ridge_mask[..., None] * np.array([26.0, 22.0, 14.0], dtype=np.float32)
    # Deep dark painted umber fracture seams
    rgb = deep_col * 0.62 * (1.0 - crack_mask[..., None]) + rock_face * crack_mask[..., None]

    img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), "RGB")
    return img.filter(ImageFilter.GaussianBlur(radius=0.45))


def make_gold_filigree(size: int, seed: int) -> Image.Image:
    """
    Seamless ornate baroque/fantasy golden filigree scroll & bead trim texture.
    Warm luminous burnished gold recesses + bright satin gold scrolls so every gold collar,
    prong cup, and dentil gleams like fairytale mobile-game gold (never muddy brown!).
    """
    rng = np.random.default_rng(seed + 202)
    img = Image.new("RGB", (size, size), (186, 134, 48))
    draw = ImageDraw.Draw(img)

    bands = 2
    band_h = size // bands
    for b in range(bands):
        y_top = b * band_h
        y_mid = y_top + band_h // 2
        y_bot = y_top + band_h

        # Warm burnished-gold recessed band interior
        draw.rectangle([0, y_top + 14, size, y_bot - 14], fill=(172, 120, 42))
        # Raised gold upper/lower rail borders
        for ry in (y_top + 6, y_bot - 10):
            draw.rectangle([0, ry, size, ry + 8], fill=(244, 198, 84))
            draw.line([(0, ry + 1), (size, ry + 1)], fill=(255, 240, 168), width=2)
            draw.line([(0, ry + 7), (size, ry + 7)], fill=(182, 128, 44), width=2)

        reps = 4
        step = size / reps
        for i in range(-1, reps + 1):
            cx = i * step + step * 0.5
            pts_a = []
            pts_b = []
            for s in range(33):
                t = s / 32.0
                px = i * step + t * step
                amp = band_h * 0.24
                ya = y_mid + math.sin(t * math.pi * 2.0) * amp
                yb = y_mid - math.sin(t * math.pi * 2.0) * amp
                pts_a.append((px, ya))
                pts_b.append((px, yb))
            draw.line([(x, y + 3) for x, y in pts_a], fill=(142, 96, 34), width=11)
            draw.line([(x, y + 3) for x, y in pts_b], fill=(142, 96, 34), width=11)
            draw.line(pts_a, fill=(246, 198, 78), width=9)
            draw.line(pts_b, fill=(246, 198, 78), width=9)
            draw.line([(x, y - 1) for x, y in pts_a], fill=(255, 242, 172), width=3)
            draw.line([(x, y - 1) for x, y in pts_b], fill=(255, 242, 172), width=3)

            r_boss = band_h * 0.15
            poly = [
                (cx, y_mid - r_boss * 1.15),
                (cx + r_boss * 0.95, y_mid),
                (cx, y_mid + r_boss * 1.15),
                (cx - r_boss * 0.95, y_mid),
            ]
            draw.polygon([(x, y + 3) for x, y in poly], fill=(140, 94, 32))
            draw.polygon(poly, fill=(252, 208, 92))
            inner_poly = [
                (cx, y_mid - r_boss * 0.62),
                (cx + r_boss * 0.52, y_mid),
                (cx, y_mid + r_boss * 0.62),
                (cx - r_boss * 0.52, y_mid),
            ]
            draw.polygon(inner_poly, fill=(255, 246, 186))

            for p_idx in range(4):
                bx = i * step + (p_idx + 0.5) * (step / 4.0)
                for by in (y_top + 19, y_bot - 19):
                    draw.ellipse([bx - 5, by - 4, bx + 5, by + 6], fill=(146, 98, 34))
                    draw.ellipse([bx - 4, by - 4, bx + 4, by + 4], fill=(252, 210, 96))
                    draw.ellipse([bx - 2, by - 3, bx + 1, by], fill=(255, 246, 190))

    img = img.filter(ImageFilter.GaussianBlur(radius=0.5))
    arr = np.asarray(img, dtype=np.float32)
    noise = (tile_fbm(size, [(16, 0.6), (32, 0.4)], rng) - 0.5) * 14.0
    arr += noise[..., None]
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGB")


def make_painted_dome(size: int, seed: int) -> Image.Image:
    """
    Neutral velvety hand-painted gouache dome/roof surface with soft layered painterly dabs
    and gentle warm/cool luminous brushwork (no harsh grid seams!). Multiplies cleanly with
    any roof/dome hue (plum, lavender, royal blue, emerald, terracotta).
    """
    rng = np.random.default_rng(seed + 303)
    py_rng = random.Random(seed + 303)
    img = Image.new("RGB", (size, size), (232, 228, 236))
    draw = ImageDraw.Draw(img)

    # Layered periodic painterly gouache elliptical brush dabs
    for _ in range(420):
        x = py_rng.random() * size
        y = py_rng.random() * size
        rx = py_rng.uniform(14, 42)
        ry = py_rng.uniform(10, 28)
        tone = py_rng.randint(206, 250)
        warm = py_rng.randint(-8, 10)
        col = (
            max(180, min(255, tone + warm)),
            max(180, min(255, tone - 2)),
            max(180, min(255, tone + 4 - warm // 2)),
        )
        for ox in (-size, 0, size):
            for oy in (-size, 0, size):
                px = x + ox
                py = y + oy
                if -50 <= px <= size + 50 and -50 <= py <= size + 50:
                    draw.ellipse([px - rx, py - ry, px + rx, py + ry], fill=col)

    # Subtle hand-painted radial/vertical scalloped stitch sheen
    img = img.filter(ImageFilter.GaussianBlur(radius=3.2))
    arr = np.asarray(img, dtype=np.float32)
    brush = tile_fbm(size, [(6, 0.45), (14, 0.35), (32, 0.20)], rng)
    delta = (brush - 0.5) * 34.0
    arr[:, :, 0] += delta * 1.06
    arr[:, :, 1] += delta * 0.94
    arr[:, :, 2] += delta * 1.08
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGB")


def make_stylized_turf(size: int, seed: int) -> Image.Image:
    """
    Neutral-bright velvety painterly meadow grass with soft mottled clover patches and
    tapered triangular painted grass-blade tufts (zero rectangular stick artifacts!).
    """
    rng = np.random.default_rng(seed + 404)
    py_rng = random.Random(seed + 404)
    img = Image.new("RGB", (size, size), (222, 232, 212))
    draw = ImageDraw.Draw(img)

    # Soft mottled sunlit/shaded meadow patches
    for _ in range(180):
        x = py_rng.random() * size
        y = py_rng.random() * size
        rad = py_rng.uniform(20, 56)
        v = py_rng.randint(196, 246)
        col = (min(255, v - 4), min(255, v + 6), max(160, v - 16))
        for ox in (-size, 0, size):
            for oy in (-size, 0, size):
                if -60 <= x + ox <= size + 60 and -60 <= y + oy <= size + 60:
                    draw.ellipse([x + ox - rad, y + oy - rad, x + ox + rad, y + oy + rad], fill=col)

    img = img.filter(ImageFilter.GaussianBlur(radius=5.0))
    draw = ImageDraw.Draw(img)

    # Tapered painted triangular grass-blade tufts (periodic seamless tiling)
    for _ in range(420):
        x = py_rng.random() * size
        y = py_rng.random() * size
        length = py_rng.uniform(14, 28)
        hw = py_rng.uniform(2.5, 5.2)
        ang = py_rng.uniform(-0.45, 0.45)
        dx = math.sin(ang) * length
        dy = -math.cos(ang) * length
        px_v = math.cos(ang) * hw
        py_v = math.sin(ang) * hw
        bright = py_rng.random()
        if bright > 0.55:
            col = (244, 254, 214)
        elif bright > 0.25:
            col = (218, 236, 198)
        else:
            col = (182, 206, 168)
        for ox in (-size, 0, size):
            for oy in (-size, 0, size):
                bx = x + ox
                by = y + oy
                if -36 <= bx <= size + 36 and -36 <= by <= size + 36:
                    poly = [(bx - px_v, by - py_v), (bx + px_v, by + py_v), (bx + dx, by + dy)]
                    draw.polygon(poly, fill=col)

    img = img.filter(ImageFilter.GaussianBlur(radius=0.85))
    arr = np.asarray(img, dtype=np.float32)
    var = (tile_fbm(size, [(6, 0.55), (16, 0.45)], rng) - 0.5) * 26.0
    arr[:, :, 0] += var * 1.04
    arr[:, :, 1] += var * 1.02
    arr[:, :, 2] += var * 0.86
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGB")


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate seamless hand-paint Auto-PBR textures")
    parser.add_argument("--out", required=True, help="Output textures directory (e.g. buildings/crystal-citadel/textures)")
    parser.add_argument("--size", type=int, default=512, help="Square resolution (default 512)")
    parser.add_argument("--seed", type=int, default=42, help="Deterministic seed")
    args = parser.parse_args()

    os.makedirs(args.out, exist_ok=True)
    builders = {
        "ashlar_stone.png": make_ashlar_stone,
        "cliff_rock.png": make_cliff_rock,
        "gold_filigree.png": make_gold_filigree,
        "painted_dome.png": make_painted_dome,
        "stylized_turf.png": make_stylized_turf,
    }
    for filename, fn in builders.items():
        img = fn(args.size, args.seed)
        out_path = os.path.join(args.out, filename)
        img.save(out_path, "PNG", optimize=True)
        print(f"Generated {out_path} ({args.size}x{args.size})")


if __name__ == "__main__":
    main()
