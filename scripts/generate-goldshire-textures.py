#!/usr/bin/env python3
"""Generates bespoke seamless 512x512 hand-painted stylized textures for goldshire-inn."""

import math
import os
import random
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter


def tile_value_noise(size: int, grid: int, rng: np.random.Generator) -> np.ndarray:
    g = rng.random((grid, grid), dtype=np.float32)
    ys = np.linspace(0, grid, size, endpoint=False, dtype=np.float32)
    xs = np.linspace(0, grid, size, endpoint=False, dtype=np.float32)
    yi = np.floor(ys).astype(np.int32)
    xi = np.floor(xs).astype(np.int32)
    yf = ys - yi
    xf = xs - xi
    uy = yf * yf * yf * (yf * (yf * 6.0 - 15.0) + 10.0)
    ux = xf * xf * xf * (xf * (xf * 6.0 - 15.0) + 10.0)
    y0, y1 = yi % grid, (yi + 1) % grid
    x0, x1 = xi % grid, (xi + 1) % grid
    top = g[np.ix_(y0, x0)] * (1.0 - ux[None, :]) + g[np.ix_(y0, x1)] * ux[None, :]
    bot = g[np.ix_(y1, x0)] * (1.0 - ux[None, :]) + g[np.ix_(y1, x1)] * ux[None, :]
    return top * (1.0 - uy[:, None]) + bot * uy[:, None]


def tile_fbm(size: int, octaves: list[tuple[int, float]], rng: np.random.Generator) -> np.ndarray:
    acc = np.zeros((size, size), dtype=np.float32)
    tw = 0.0
    for grid, w in octaves:
        acc += tile_value_noise(size, grid, rng) * w
        tw += w
    return acc / max(tw, 1e-6)


def draw_wrapped_rect(draw: ImageDraw.ImageDraw, size: int, x0, y0, x1, y1, fill, outline=None, width=1, radius=0):
    for ox in (-size, 0, size):
        for oy in (-size, 0, size):
            rx0, ry0, rx1, ry1 = x0 + ox, y0 + oy, x1 + ox, y1 + oy
            if rx1 < 0 or rx0 > size or ry1 < 0 or ry0 > size:
                continue
            if radius > 0:
                draw.rounded_rectangle([rx0, ry0, rx1, ry1], radius=radius, fill=fill, outline=outline, width=width)
            else:
                draw.rectangle([rx0, ry0, rx1, ry1], fill=fill, outline=outline, width=width)


def make_blue_shingles(size: int = 512, seed: int = 101) -> Image.Image:
    """Chunky hand-painted WoW cobalt-blue overlapping roof shingles."""
    rng = np.random.default_rng(seed)
    pr = random.Random(seed)
    img = Image.new("RGB", (size, size), (42, 66, 108))
    draw = ImageDraw.Draw(img)

    rows = 8
    cols = 6
    rh = size / rows
    cw = size / cols

    for r in range(rows):
        y0 = r * rh
        y1 = (r + 1) * rh
        shift = (r % 2) * (cw * 0.5)
        for c in range(cols):
            x0 = (c * cw + shift) % size
            w = cw * (0.94 + pr.uniform(-0.04, 0.04))
            h = rh * (1.06 + pr.uniform(-0.05, 0.05))
            # Bright neutral-cool tintable shingle tones so Layer 1 cobalt blue stays vivid!
            tone = pr.uniform(-16, 18)
            base_r = int(np.clip(208 + tone * 0.85, 165, 245))
            base_g = int(np.clip(220 + tone * 0.90, 175, 250))
            base_b = int(np.clip(242 + tone * 0.65, 200, 255))

            # Dark under-shadow line
            draw_wrapped_rect(draw, size, x0 + 2, y0 + 5, x0 + w - 1, y0 + h + 4, (96, 114, 146), radius=6)
            # Main shingle body
            draw_wrapped_rect(draw, size, x0 + 2, y0 + 2, x0 + w - 2, y0 + h - 2, (base_r, base_g, base_b), outline=(110, 128, 160), width=2, radius=6)
            # Sunlit top bevel highlight
            hi = (min(255, base_r + 22), min(255, base_g + 20), min(255, base_b + 12))
            draw_wrapped_rect(draw, size, x0 + 6, y0 + 5, x0 + w - 6, y0 + 13, hi, radius=3)
            # Subtle bottom wear edge
            lo = (max(0, base_r - 24), max(0, base_g - 22), max(0, base_b - 18))
            draw_wrapped_rect(draw, size, x0 + 6, y0 + h - 10, x0 + w - 6, y0 + h - 4, lo, radius=2)

    arr = np.asarray(img, dtype=np.float32)
    brush = tile_fbm(size, [(16, 0.5), (32, 0.35), (64, 0.15)], rng)
    arr = np.clip(arr + (brush[:, :, None] - 0.5) * 28.0, 0, 255).astype(np.uint8)
    return Image.fromarray(arr).filter(ImageFilter.SMOOTH_MORE)


def make_chimney_brick(size: int = 512, seed: int = 202) -> Image.Image:
    """Chunky weathered hand-painted red brick masonry (bright neutral-warm for clean multiply tint)."""
    rng = np.random.default_rng(seed)
    pr = random.Random(seed)
    img = Image.new("RGB", (size, size), (126, 114, 108))
    draw = ImageDraw.Draw(img)

    rows = 10
    cols = 4
    rh = size / rows
    cw = size / cols
    gap = 4

    for r in range(rows):
        y0 = r * rh
        shift = (r % 2) * (cw * 0.5)
        for c in range(cols):
            x0 = (c * cw + shift) % size
            tone = pr.uniform(-22, 22)
            br = int(np.clip(226 + tone, 175, 250))
            bg = int(np.clip(188 + tone * 0.8, 145, 228))
            bb = int(np.clip(174 + tone * 0.7, 130, 215))
            draw_wrapped_rect(draw, size, x0 + gap, y0 + gap, x0 + cw - gap, y0 + rh - gap, (br, bg, bb), outline=(104, 90, 84), width=2, radius=5)
            hi = (min(255, br + 16), min(255, bg + 14), min(255, bb + 12))
            draw_wrapped_rect(draw, size, x0 + gap + 4, y0 + gap + 3, x0 + cw - gap - 4, y0 + gap + 9, hi, radius=2)

    arr = np.asarray(img, dtype=np.float32)
    n = tile_fbm(size, [(12, 0.5), (28, 0.35), (64, 0.15)], rng)
    arr = np.clip(arr + (n[:, :, None] - 0.5) * 32.0, 0, 255).astype(np.uint8)
    return Image.fromarray(arr)


def make_warm_plaster(size: int = 512, seed: int = 303) -> Image.Image:
    """Soft gouache hand-painted medieval plaster wall (neutral bright ~232 for clean tint)."""
    rng = np.random.default_rng(seed)
    base = tile_fbm(size, [(6, 0.45), (14, 0.30), (32, 0.18), (64, 0.07)], rng)
    fine = tile_fbm(size, [(48, 0.6), (96, 0.4)], rng)
    r = np.clip(236 + (base - 0.5) * 34 + (fine - 0.5) * 14, 185, 252)
    g = np.clip(230 + (base - 0.5) * 32 + (fine - 0.5) * 14, 180, 248)
    b = np.clip(218 + (base - 0.5) * 30 + (fine - 0.5) * 12, 170, 240)
    arr = np.stack([r, g, b], axis=-1).astype(np.uint8)
    return Image.fromarray(arr)


def make_oak_timber(size: int = 512, seed: int = 404) -> Image.Image:
    """Hand-hewn stylized medieval wood planks & carved grain (bright neutral for multiply tint)."""
    rng = np.random.default_rng(seed)
    ys = np.linspace(0, 1, size, endpoint=False, dtype=np.float32)
    xs = np.linspace(0, 1, size, endpoint=False, dtype=np.float32)
    warp = tile_fbm(size, [(6, 0.6), (14, 0.4)], rng)
    grain = np.sin((ys[:, None] * 18.0 + warp * 2.2) * math.pi * 2.0) * 0.5 + 0.5
    fine = tile_fbm(size, [(24, 0.55), (64, 0.45)], rng)

    # 4 horizontal plank seams
    plank_seam = np.ones((size, size), dtype=np.float32)
    for k in range(4):
        row = int(k * size / 4)
        for dy in range(-2, 3):
            plank_seam[(row + dy) % size, :] = 0.55 if abs(dy) <= 1 else 0.80

    val = (212.0 + (grain - 0.5) * 36.0 + (fine - 0.5) * 24.0) * plank_seam
    r = np.clip(val * 1.04, 90, 250)
    g = np.clip(val * 0.98, 84, 244)
    b = np.clip(val * 0.90, 76, 232)
    arr = np.stack([r, g, b], axis=-1).astype(np.uint8)
    return Image.fromarray(arr)


def make_cobble_stone(size: int = 512, seed: int = 505) -> Image.Image:
    """Rounded chunky Elwynn cobblestone foundation masonry."""
    rng = np.random.default_rng(seed)
    pr = random.Random(seed)
    img = Image.new("RGB", (size, size), (108, 106, 114))
    draw = ImageDraw.Draw(img)

    rows = 6
    rh = size / rows
    for r in range(rows):
        y0 = r * rh
        cols = 5 if r % 2 == 0 else 4
        cw = size / cols
        shift = (r % 2) * (cw * 0.45)
        for c in range(cols):
            x0 = (c * cw + shift) % size
            w = cw * pr.uniform(0.84, 0.94)
            h = rh * pr.uniform(0.78, 0.90)
            tone = pr.uniform(-24, 24)
            sr = int(np.clip(218 + tone, 165, 248))
            sg = int(np.clip(215 + tone, 162, 246))
            sb = int(np.clip(212 + tone * 0.9, 160, 245))
            draw_wrapped_rect(draw, size, x0 + 4, y0 + 5, x0 + w, y0 + h, (sr, sg, sb), outline=(92, 90, 98), width=3, radius=14)
            hi = (min(255, sr + 18), min(255, sg + 18), min(255, sb + 18))
            draw_wrapped_rect(draw, size, x0 + 10, y0 + 9, x0 + w - 8, y0 + 18, hi, radius=6)

    arr = np.asarray(img, dtype=np.float32)
    n = tile_fbm(size, [(10, 0.5), (24, 0.35), (64, 0.15)], rng)
    arr = np.clip(arr + (n[:, :, None] - 0.5) * 30.0, 0, 255).astype(np.uint8)
    return Image.fromarray(arr)


def main():
    out_dir = sys.argv[1] if len(sys.argv) > 1 else "."
    os.makedirs(out_dir, exist_ok=True)
    builders = {
        "roof_shingles_blue.png": make_blue_shingles,
        "chimney_brick.png": make_chimney_brick,
        "warm_plaster.png": make_warm_plaster,
        "oak_timber.png": make_oak_timber,
        "cobble_stone.png": make_cobble_stone,
    }
    for name, fn in builders.items():
        path = os.path.join(out_dir, name)
        fn(512).save(path, "PNG")
        print(f"Saved {path}")


if __name__ == "__main__":
    main()
