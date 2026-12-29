# Reference Analysis — Goldshire Inn (`goldshire-inn`)

- **Footprint:** `6 × 5` grid units (`width = 6`, `depth = 5`, `datum = ground` at `Y = 0`)
- **Envelope (measured from 5-view orthographic sheet, 0 discrepancies):**
  - Width X: `6.00 u` (main walls `X ∈ [-2.50, +2.50]`, roof overhang `X ∈ [-2.96, +2.96]`)
  - Depth Z: `4.49 u` (main walls `Z ∈ [-1.75, +1.45]`, entry porch `Z ∈ [+1.45, +2.35]`, roof overhang `Z ∈ [-2.05, +1.85]`)
  - Height Y: `4.48 u` (stone plinth `0.00..0.30`, mid-story timber belt `1.38`, eaves `2.18..2.32`, main ridge `3.55`, cross-gable peak `3.85`, chimney crown `4.45`)

## Plan `(x, z)` & Elevation `(y)` Breakdown
| Sub-Assembly (`groupId`) | Plan `(x, z)` | Elevation `Y` | Key Geometry |
|---|---|---|---|
| `foundation` | `[-2.56,+2.56] × [-1.81,+1.51]` + porch `[-1.78,-0.32] × [+1.40,+2.34]` | `0.00..0.30` | Cobblestone `masonry_base` plinths + stone porch step |
| `main_hall` | `[-2.50,+2.50] × [-1.75,+1.45]` | `0.30..2.32` | Plaster `facade_wall`, mid-story `organic_timber` wrap beams, corner/mid posts, diagonal braces, 4 gable infill triangles (`polygon_mesh`) |
| `pillars` | 6 flared piers: `(±2.46,+1.40)`, `(±2.46,-1.70)`, `(-0.12,+1.40)`, `(-0.12,-1.70)` | `0.00..2.36` | Tapered `chamfer_block` buttress pillars (`trim`) with vertical 45° recessed diamond inlays |
| `roof` | Main E-W `[-2.96,+2.96] × [-2.08,+1.78]`; Cross-Gable N-S `[x=+1.15, w=2.84, d=4.14]` | `2.16..3.86` | Intersecting swaybacked `pitched_roof` wings (`deform` sag + flare), curved `profile_sweep` arch bargeboards, protruding ridge beams, eave `corbel` brackets |
| `windows` | Front: wide lattice + arched upper + attic; Rear: ground lattice + upper; Left: 2 arched + 1 lattice; Right: 2 arched + 2 lattice | `0.45..2.98` | Recessed HDR glowing `glass`, chunky oak `chamfer_block` frames, `profile_sweep` arched moldings, diamond mullions, carved shutters |
| `porch` | `x = -1.05, z = +1.88` (`w=1.68, d=1.12`) | `0.24..2.02` | Pitched blue shingle porch roof, timber posts & knee braces, recessed wooden inn door + iron ring handle, Elwynn stone/iron mailbox (`x=-1.82, z=+2.22`) |
| `chimney` | `x = -2.56, z = -0.52` (`0.92 × 0.84` base → `0.68 × 0.62` top) | `0.24..4.46` | Stepped red terracotta brick `chamfer_block` tiers + corbelled stone crown & dark flue |
| `props_and_lighting` | Lantern post `(+2.95, +1.30)`, porch lantern `(-1.05, +2.32)`, fence, barrels & crates | `0.00..2.35` | `arch_detail(wall_lantern)` + warm `light_glow` (`radius: 0.26..0.28`, `intensity: 1.3`), rustic fence & tavern barrels |
| `vfx` | Chimney top `(-2.56, 4.52, -0.52)` + garden fireflies `(0, 0.35, 0.5)` | `0.35..5.80` | `particle_vfx(chimney_smoke)` + `particle_vfx(fireflies)` |
| `foliage` | Elliptical clearing around inn (`exclusionShape: 'ellipse'`, `innerMargin: -0.10`, `outerRadius: 2.35`) | `0.00` | Procedural `foliage_scatter` (Elwynn grass, wildflowers, bushes & oak trees) |

## 3-Layer Material Plan
- `roof` («Синяя черепица»): L1 `#4c7cb3`, L2 `roof_shingles_blue.png` (`multiply`, `tintStrength: 0.55`), L3 Hand-Paint `0.58`, `edgeWear: 0.35`, `topCover: 0.08`
- `wall` («Тёплая штукатурка»): L1 `#dfd0b4`, L2 `warm_plaster.png` (`multiply`, `tintStrength: 0.72`), L3 Hand-Paint `0.55`, `proceduralSurface: 'plaster_stucco'`, `heightGradient: 0.25`
- `wood` («Тёмный дуб»): L1 `#6d4c32`, L2 `oak_timber.png` (`multiply`, `tintStrength: 0.68`), L3 Hand-Paint `0.62`, `edgeWear: 0.32`
- `trim` («Резные столбы»): L1 `#b18e67`, L2 `oak_timber.png` (`multiply`, `tintStrength: 0.75`), L3 Hand-Paint `0.60`, `edgeWear: 0.38`
- `stone` («Булыжный фундамент»): L1 `#8e8983`, L2 `cobble_stone.png` (`multiply`, `tintStrength: 0.68`), L3 Hand-Paint `0.58`, `edgeWear: 0.32`, `topCover: 0.14`
- `accent` («Кирпич трубы»): L1 `#ba5a42`, L2 `chimney_brick.png` (`multiply`, `tintStrength: 0.65`), L3 Hand-Paint `0.58`, `edgeWear: 0.28`
- `glass` («Свечение окон»): L1 `#ffe088`, L3 HDR `emissiveGlowIntensity: 1.68`, `emissiveGlowColor: '#ffd46a'`
- `gold` («Кованое железо»): L1 `#667080`, `metalness: 0.42`, `roughness: 0.48`
- `foliage` / `grass` («Листва Элвинна» / «Трава Элвинна»): L1 `#5f9a3e` / `#679e3c`, L3 `foliageHueRange: 0.11`, `foliageSatRange: 0.22`, `foliageValRange: 0.28`, `foliageCrownGradient: 0.55`, `translucency: 0.65`
