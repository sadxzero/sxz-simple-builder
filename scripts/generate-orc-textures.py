#!/usr/bin/env python3
"""Generate seamless 512x512 hand-painted Auto-PBR textures for orc-stronghold (v2).

Outputs to buildings/orc-stronghold/textures/:
- war_roof_planks.png (vertical weathered reddish-brown planks + 2 bold concentric crimson war stripes)
- tribal_wood.png     (neutral-bright weathered bark/timber grain for clean tint multiplication)
- rough_stone.png     (BRIGHT cool-neutral hand-painted angular granite masonry — zero muddy brown!)
- stylized_turf.png   (neutral-bright painted dusty earth ground noise)
"""
from __future__ import annotations

import math
import random
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

OUT_DIR = Path("buildings/orc-stronghold/textures")
SIZE = 512


def clamp(v: float, lo: float = 0.0, hi: float = 255.0) -> int:
    return max(int(lo), min(int(hi), int(round(v))))


def wrap_draw(draw: ImageDraw.ImageDraw, fn, size: int = SIZE) -> None:
    for ox in (-size, 0, size):
        for oy in (-size, 0, size):
            fn(ox, oy)


def make_war_roof_planks(seed: int = 101) -> Image.Image:
    """Vertical weathered wood planks with bold painted crimson horizontal war-stripes.

    Designed for pure sloped conical LatheGeometry (U = angle, V = slope 0=eave -> 1=apex).
    In PIL, Y=0 is apex (top of texture) and Y=SIZE is eave (bottom of texture).
    """
    rng = random.Random(seed)
    img = Image.new("RGB", (SIZE, SIZE), (168, 76, 46))
    draw = ImageDraw.Draw(img)

    n_planks = 28
    pw = SIZE / n_planks
    for i in range(n_planks):
        x0 = i * pw
        x1 = (i + 1) * pw
        tone = rng.randint(-16, 16)
        r = clamp(174 + tone)
        g = clamp(82 + tone * 0.55)
        b = clamp(50 + tone * 0.40)
        draw.rectangle([x0, 0, x1, SIZE], fill=(r, g, b))

        # Crisp hand-painted plank woodgrain lines
        for _ in range(9):
            gx = x0 + rng.uniform(2, pw - 2)
            y_a = rng.randint(0, SIZE)
            y_b = y_a + rng.randint(50, 200)
            dt = rng.randint(-20, 18)
            col = (clamp(r + dt), clamp(g + dt * 0.6), clamp(b + dt * 0.4))
            draw.line([(gx, y_a), (gx + rng.uniform(-1.0, 1.0), y_b)], fill=col, width=rng.choice([1, 2]))
            if y_b > SIZE:
                draw.line([(gx, y_a - SIZE), (gx, y_b - SIZE)], fill=col, width=1)

        # Occasional small wood knot
        if rng.random() < 0.35:
            kx = x0 + rng.uniform(5, pw - 5)
            ky = rng.randint(40, SIZE - 40)
            draw.ellipse([kx - 2.5, ky - 5, kx + 2.5, ky + 5], fill=(clamp(r - 36), clamp(g - 24), clamp(b - 18)))

        # Crisp bevel edge highlight + dark plank groove
        draw.line([(x0, 0), (x0, SIZE)], fill=(54, 20, 14), width=2)
        draw.line([(x0 + 2, 0), (x0 + 2, SIZE)], fill=(clamp(r + 28), clamp(g + 16), clamp(b + 12)), width=1)

    # Single bold mid-band + upper subtle band (crisp radial concentric stripes in top & front views!)
    bands = [
        (int(SIZE * 0.30), int(SIZE * 0.46)),
        (int(SIZE * 0.68), int(SIZE * 0.80)),
    ]
    overlay = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    for y_top, y_bot in bands:
        for i in range(n_planks):
            x0 = i * pw + 1.5
            x1 = (i + 1) * pw - 1.0
            jt0 = rng.randint(-5, 6)
            jt1 = rng.randint(-5, 6)
            jb0 = rng.randint(-5, 6)
            jb1 = rng.randint(-5, 6)
            cr = clamp(222 + rng.randint(-10, 12))
            cg = clamp(42 + rng.randint(-8, 8))
            cb = clamp(32 + rng.randint(-6, 6))
            od.polygon(
                [(x0, y_top + jt0), (x1, y_top + jt1), (x1, y_bot + jb1), (x0, y_bot + jb0)],
                fill=(cr, cg, cb, 238),
            )
            od.line([(x0, y_top + jt0 + 2), (x1, y_top + jt1 + 2)], fill=(248, 96, 68, 110), width=2)

    img = Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")
    draw = ImageDraw.Draw(img)
    for i in range(n_planks):
        x0 = i * pw
        draw.line([(x0, 0), (x0, SIZE)], fill=(48, 18, 12), width=2)

    # Slight soft AO darkening near eave (bottom) and apex collar (top)
    ao = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    ad = ImageDraw.Draw(ao)
    for y in range(42):
        alpha = int((1.0 - y / 42.0) ** 1.6 * 76)
        ad.line([(0, SIZE - 1 - y), (SIZE, SIZE - 1 - y)], fill=(28, 12, 10, alpha))
    for y in range(24):
        alpha = int((1.0 - y / 24.0) ** 1.5 * 55)
        ad.line([(0, y), (SIZE, y)], fill=(28, 12, 10, alpha))
    img = Image.alpha_composite(img.convert("RGBA"), ao).convert("RGB")
    return img.filter(ImageFilter.SMOOTH)


def make_tribal_wood(seed: int = 202) -> Image.Image:
    """Neutral-bright weathered timber grain for clean tint multiplication."""
    rng = random.Random(seed)
    img = Image.new("RGB", (SIZE, SIZE), (224, 218, 208))
    draw = ImageDraw.Draw(img)
    n_boards = 8
    bw = SIZE / n_boards
    for i in range(n_boards):
        x0 = i * bw
        x1 = (i + 1) * bw
        t = rng.randint(-12, 12)
        base = (clamp(224 + t), clamp(218 + t), clamp(208 + t))
        draw.rectangle([x0, 0, x1, SIZE], fill=base)
        for _ in range(26):
            gx = x0 + rng.uniform(3, bw - 3)
            y0 = rng.randint(0, SIZE)
            ln = rng.randint(50, 220)
            dt = rng.randint(-26, 18)
            col = (clamp(base[0] + dt), clamp(base[1] + dt), clamp(base[2] + dt))
            draw.line([(gx, y0), (gx + rng.uniform(-2, 2), y0 + ln)], fill=col, width=rng.choice([1, 2, 3]))
            if y0 + ln > SIZE:
                draw.line([(gx, y0 - SIZE), (gx, y0 + ln - SIZE)], fill=col, width=2)
        if rng.random() < 0.65:
            kx = x0 + rng.uniform(10, bw - 10)
            ky = rng.randint(30, SIZE - 30)
            draw.ellipse([kx - 5, ky - 10, kx + 5, ky + 10], outline=(154, 146, 134), width=2)
            draw.ellipse([kx - 2.5, ky - 5, kx + 2.5, ky + 5], fill=(138, 130, 120))
        draw.line([(x0, 0), (x0, SIZE)], fill=(124, 116, 108), width=3)
        draw.line([(x0 + 3, 0), (x0 + 3, SIZE)], fill=(246, 242, 234), width=2)
    return img.filter(ImageFilter.SMOOTH)


def make_rough_stone(seed: int = 303) -> Image.Image:
    """BRIGHT clean seamless hand-painted angular granite blocks (NO dark brown crevices!)."""
    rng = random.Random(seed)
    # Periodic Voronoi distance field on a coarse grid upscaled cleanly for crisp stylized facets!
    n_pts = 28
    pts = [(rng.uniform(0, 1), rng.uniform(0, 1)) for _ in range(n_pts)]
    tones = [rng.uniform(0.82, 1.0) for _ in range(n_pts)]

    work = 256
    img = Image.new("RGB", (work, work))
    px = img.load()
    for y in range(work):
        v = y / work
        for x in range(work):
            u = x / work
            d1 = 10.0
            d2 = 10.0
            idx1 = 0
            for i, (pu, pv) in enumerate(pts):
                du = abs(u - pu)
                dv = abs(v - pv)
                if du > 0.5:
                    du = 1.0 - du
                if dv > 0.5:
                    dv = 1.0 - dv
                # Slightly squashed vertical facets for chunky stone blocks
                d = math.sqrt(du * du + (dv * 1.15) ** 2)
                if d < d1:
                    d2 = d1
                    d1 = d
                    idx1 = i
                elif d < d2:
                    d2 = d
            edge = d2 - d1
            base = tones[idx1]
            # Crisp painted stone mortar groove + soft inner bevel highlight
            if edge < 0.012:
                val = 0.48
            elif edge < 0.026:
                t = (edge - 0.012) / 0.014
                val = 0.48 + (base * 1.04 - 0.48) * t
            elif edge < 0.045:
                val = min(1.0, base * 1.05)
            else:
                val = base
            # Cool neutral-bright granite bias (multiplies cleanly with STONE_MAIN #9ca6b6!)
            r = clamp(val * 232)
            g = clamp(val * 236)
            b = clamp(val * 244)
            px[x, y] = (r, g, b)

    img = img.resize((SIZE, SIZE), Image.Resampling.BICUBIC)
    # Add a few crisp hand-painted angular highlight strokes & shallow fissures
    draw = ImageDraw.Draw(img)
    for pu, pv in pts[:18]:
        cx = pu * SIZE
        cy = pv * SIZE
        ang = rng.uniform(0, math.tau)
        ln = rng.uniform(22, 48)
        ex = cx + math.cos(ang) * ln
        ey = cy + math.sin(ang) * ln
        wrap_draw(draw, lambda ox, oy: draw.line([(cx + ox, cy + oy), (ex + ox, ey + oy)], fill=(154, 160, 172), width=2))
    return img.filter(ImageFilter.SMOOTH)


def make_earth_turf(seed: int = 404) -> Image.Image:
    """Neutral-bright dusty packed earth ground texture."""
    rng = random.Random(seed)
    img = Image.new("RGB", (SIZE, SIZE), (218, 210, 196))
    draw = ImageDraw.Draw(img)
    for _ in range(360):
        px = rng.uniform(0, SIZE)
        py = rng.uniform(0, SIZE)
        rx = rng.uniform(10, 32)
        ry = rng.uniform(8, 24)
        dt = rng.randint(-22, 20)
        col = (clamp(218 + dt), clamp(210 + dt), clamp(196 + dt))
        wrap_draw(draw, lambda ox, oy: draw.ellipse([px + ox - rx, py + oy - ry, px + ox + rx, py + oy + ry], fill=col))
    return img.filter(ImageFilter.SMOOTH)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    make_war_roof_planks().save(OUT_DIR / "war_roof_planks.png")
    make_tribal_wood().save(OUT_DIR / "tribal_wood.png")
    make_rough_stone().save(OUT_DIR / "rough_stone.png")
    make_earth_turf().save(OUT_DIR / "stylized_turf.png")
    print(f"Generated 4 v2 custom textures in {OUT_DIR}")


if __name__ == "__main__":
    main()
