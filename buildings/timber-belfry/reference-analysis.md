# Timber Belfry Village Hall — Stage 0 Reference Analysis

**Reference:** 6-view orthographic turnaround sheet (`front`, `rear`, `left`, `right`, `top`, `details`)
**Grid Footprint:** `6 × 6` (`[-3.0, +3.0] × [-3.0, +3.0]`), circular perimeter wall radius `r = 2.75`, outer stone piers to `2.96`.
**Vertical Datum:** `Y = 0.0` (grounded courtyard base). `px_per_unit ≈ 97.5`, total peak height `Y = 5.20`.

## 1. Plan & Elevation Measurements
| Component | `(x, z)` | Size / Radius | `Y` Range | Reference Features |
|---|---|---|---|---|
| Circular Courtyard Turf | `(0, 0)` | `r = 2.76` | `0.00 .. 0.12` | Lush grassy rim + warm sandy dirt center + stepping stones + 3D grass tufts |
| 12-Segment Ring Wall | `(0, 0)` | `r = 2.74`, `t = 0.28` | `0.00 .. 0.78` | Carved gray ashlar stone base, thick rounded timber cap rail, front gate gap `x ∈ [-0.46, +0.46]` |
| 6 Tall Stone Piers | `±0.78, +2.64`; `±2.76, +0.25`; `±1.42, -2.42` | `0.42 × 0.42` | `0.00 .. 1.12` | Stepped stone bases + pyramidal slate cap roofs |
| 10 Timber Wall Posts | Remaining ring bays | `0.22 × 0.22` | `0.00 .. 0.88` | Vertical timber buttress posts with square gray stone caps |
| Front Gate Steps | `(0.0, +2.86)` | `w = 0.94, d = 0.82` | `0.00 .. 0.16` | 3–4 beveled wide stone steps leading to stepped path |
| Main Half-Timbered Hall | `(-0.15, -1.05)` | `3.04 × 1.62` | `0.00 .. 1.46` | Stone plinth (`h=0.42`) + cream plaster walls + thick beveled timber framing/diagonal braces |
| Main Blue Shingled Roof | `(-0.15, -1.05)` | `3.18 × 1.84` | `1.44 .. 2.82` | Steep cobalt-blue shingle roof (`ridgeAxis: 'x'`), bowed upturned ridge beam + right curly wooden scroll + 2 gray ridge clasp caps |
| Front Arched Gable Porch | `(0.0, +0.18)` | `1.28 × 1.12` | `0.00 .. 2.48` | Stone steps, arched plank door w/ iron straps, corner timber posts on stone boots, 2 glowing hanging lanterns, upper arched mullioned gable window |
| Front-Right Roof Dormer | `(+0.78, -0.38)` | `0.62 × 0.74` | `1.56 .. 2.46` | Blue pitched mini-roof, half-timbered face, arched glowing window |
| Right Elevated Timber Deck | `(+1.74, -0.78)` | `0.78 × 1.42` | `0.00 .. 1.38` | Posts on stone boots, plank deck at `Y=0.88`, X-cross timber railing, front wooden open-tread stair descending to `z=+0.58` |
| Tall Open Timber Belfry | `(-1.16, -0.45)` | base `0.84`, shaft `0.68`, bell `0.78` | `0.00 .. 5.20` | Stone plinth + half-timbered X-braced shaft (`0.44..2.75`) + open bracketed bell cage (`2.75..4.02`) + hanging bronze bell + concave skeletal 4-rafter spire (`4.02..5.20`) w/ gray finial caps |
| Courtyard Wishing Well | `(-2.02, +0.34)` | `r = 0.34` | `0.00 .. 1.24` | Circular ashlar stone well, deep water, timber posts, pitched wood-shingle roof, winch axle & crank handle |

## 2. Palette & Auto-PBR Textures
- **Stone (`stone`):** `#8d949e` (cool slate ashlar) + `ashlar_stone.png`
- **Plaster Walls (`wall`):** `#e6d5b8` (warm parchment cream)
- **Timber (`wood`):** `#9a6c48` (warm honey-chestnut oak) + custom `timber_grain.png`
- **Roof Shingles (`roof`):** `#3c64c4` (vivid royal cobalt shingles) + custom `cobalt_shingles.png`
- **Bell / Lantern Gold (`gold`):** `#d9a446` (warm satin bronze-gold)
- **Lantern / Window Glow (`glass`):** `#ffbe54` (cozy amber candlelight)
- **Courtyard Turf (`grass`):** `#76a844` + `stylized_turf.png` (center dirt path overlaid via `accent` warm ochre `#b79668`)
