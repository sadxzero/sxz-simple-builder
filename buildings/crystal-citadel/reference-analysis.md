# Floating Crystal Citadel — Stage 0 Reference Analysis

**Reference:** 6-view orthographic turnaround sheet (`front`, `rear`, `left`, `right`, `top`, `details`)
**Grid Footprint:** `5 × 5` (`[-2.5, +2.5] × [-2.5, +2.5]`), island rim diameter `4.85` world units (`r = 2.425`).
**Vertical Datum:** `RIM_Y = 1.45` (grass/rock seam). All `dy` below are measured directly from `front_grid.png`, `rear_grid.png`, `left_grid.png`, `right_grid.png` (`Y = 1.45 + dy`).

## 1. Macro Silhouette & Vertical Proportions (Cross-Checked Across All 4 Elevations)
- **Rock underside (`dy = -1.25 .. 0.00`, `Y = 0.20 .. 1.45`):** ~24% of total height! Deep angular faceted cliff faces (`flatShaded: true`) with broad stepped main crag + flanking sharp stalactite rock points hovering cleanly above `Y = 0`.
- **Grass terrace rim (`dy = 0.00 .. +0.16`, `Y = 1.45 .. 1.61`):** Circular lush green turf overhanging rock edge (`r = 2.38`), enclosing sandy-beige front cobblestone courtyard (`x ∈ [-0.7, +0.7], z ∈ [+0.85, +1.72]`).
- **360° Unbroken Arched Perimeter Parapet (`dy = +0.12 .. +0.58`, `Y = 1.57 .. 2.03`):** Complete unbroken circular ring (`r ≈ 1.98`, slightly flattened/curved around front `+Z`) with ~22 dark recessed blind arches, projecting piers, lower plinth, and coping rim. **NO gap in the outer front wall!**
- **Total Citadel Height above rim:** `dy = +3.85` (`Y = 5.30`), matching `H/W ≈ 1.01` across all 4 elevations.

## 2. Measured Plan & Elevation Table (`Y = 1.45 + dy`)
| Component | `(x, z)` | Radius / Size | `dy` Range | Key Reference Features |
|---|---|---|---|---|
| Central Crown Keep | `(0.00, -0.55)` | base `0.42`, waist `0.26`, goblet flare `0.50`, crown drum `0.44` | `+0.95 .. +3.86` | Tall slender waisted Gothic neck (`dy=2.1..3.05`) with glowing magenta lancet ribs, concave flared cornice (`dy=3.10`), arched crown gallery with pink crystal windows in gold bezels, **faceted hexagonal glowing pink diamond** (`dy=3.45..3.86`, `flatShaded: true`) with gold base prongs |
| Tall Left Ruby Spire | `(-0.85, +0.28)` | plinth `0.42`, concave shaft `0.38→0.14`, collar `0.28`, crystal `0.21` | `+0.50 .. +3.78` | Flared stone base with ornate gold band (`dy=0.80..0.96`), tall sweeping concave column, terracotta-gold flared cap collar (`dy=2.52..2.74`), neck + **tall faceted ruby-crimson teardrop crystal** (`dy=2.98..3.78`, `#e03c38`) with gold prongs |
| Outer Left Amethyst Spire | `(-1.38, +0.10)` | slim shaft `0.14`, chalice capital `0.25`, crystal `0.20` | `+0.52 .. +3.28` | Tall slender vertical column, flared carved stone cup capital (`dy=2.05..2.38`), gold prongs + **tall faceted amethyst-violet teardrop crystal** (`dy=2.38..3.28`, `#8648e4`) |
| Mid-Left Pink Turret | `(-0.46, +0.10)` | shaft `0.15`, cup `0.21`, crystal `0.17` | `+1.35 .. +2.74` | Tucked between ruby spire and central portal; glowing faceted pink-magenta crystal (`#f468e8`) |
| Central Double-Tier Gothic Portal | `(0.00, +0.68)` | `0.94 × 0.56` | `+0.50 .. +2.14` | Lower Gothic stone portal (`dy=0.50..1.35`) with tall glowing magenta doorway + pointed lancet transom; upper pointed stone gable (`dy=1.35..2.14`) with tall glowing magenta gothic arch, round pink oculus above, and flanking pink side lancets |
| Front-Right Flared Rotunda & Plum Dome | `(+0.72, +0.25)` | lower neck `0.30`, flared goblet upper drum `0.44→0.58`, cornice `0.62`, dome `0.50` | `+0.95 .. +2.72` | Narrower stone neck supporting a **tiered outward-flaring rotunda** (`dy=1.50..2.38`) with pointed arch panel relief + two rings of golden triangular spikes/dentils + wide flared cornice + **low ornate plum-gold dome** (`dy=2.36..2.72`) with thick golden filigree collar band |
| Lower Front-Right Domed Annex | `(+0.68, +0.82)` | drum `0.44`, dome `0.44` | `+0.50 .. +1.08` | Low drum with warm golden-lit arched windows + low plum-gold dome tucked in front of right rotunda |
| Right Outer Colonnade & Mid-Right Annex | `(+1.15, -0.15)` / `(+0.98, -0.62)` | colonnade `0.60`, mid-right dome `0.45` | `+0.52 .. +1.42` | Semicircular colonnade arcade (`right_grid.png`) + secondary plum-gold dome (`dy=0.95..1.42`) |
| Rear-Left Crenellated Keep & Lavender Dome | `(-0.92, -0.82)` | drum `0.65`, flared skirt `0.72`, dome `0.55` | `+0.90 .. +2.32` | Wide fortified drum with dark pointed-arch windows, flared drip skirt, square crenellated battlements, **wide lavender-violet ribbed dome** (`#8b6ab8`, gold scalloped rim band) |
| Rear Central Bastion & Buttresses | `(0.00, -0.98)` | width `1.65`, depth `0.85` | `+0.14 .. +1.66` | Fortified rear ashlar retaining wall with 4 sloped stone buttresses (`dy=0.14..0.95`), upper gallery with 5 narrow dark pointed windows (`dy=0.95..1.48`), square crenellated parapet (`dy=1.48..1.66`) |
| Rear-Left & Rear-Right Crystal Turrets + Rear-Right Dome | `(-0.48, -1.42)`, `(+0.56, -1.24)`, `(+0.48, -0.86)` | turrets `0.15`, dome `0.36` | `+1.40 .. +2.74` | Rear-left small pink crystal turret, rear-right plum dome, and rear-right pink crystal spire (matching `rear_grid.png` and `right_grid.png`) |
| Left Sweeping Curved Staircase | `(-1.46, -0.85 .. -0.15)` | curved stepped ramp + cheek wall | `+0.14 .. +1.06` | Rises cleanly from front-left terrace (`z=-0.15`) sweeping backward up to the rear-left keep platform (`z=-1.25`) |
| Slender Cypress Trees (10) | From `top_grid.png` | `shape: 'cypress'`, `h = 0.72..1.18`, `r = 0.14..0.18` | `+0.12 .. +1.25` | `(-0.40, +0.92)`, `(+0.95, +1.52)`, `(+1.22, +0.62)`, `(-1.14, +0.16)`, `(-1.66, -1.25)`, `(-0.82, -1.52)`, `(-0.62, -1.58)`, `(+0.78, -1.54)`, `(+1.02, -1.46)`, `(+1.52, -1.28)` |

## 3. Sampled Palette
- Stone/Walls: `wall: "#d4ccd9"`, `stone: "#b9b0c2"`, `trim: "#e9e3f0"`
- Ornate Domes: `roof: "#985c94"` (plum-magenta), lavender keep dome `#8a6ab8`, `accent: "#b5699e"`
- Gold Filigree & Collars: `gold: "#e0a53c"`
- Glowing Crystals & Portals: `glass: "#f464e8"` (crown & portal magenta), ruby `#e03c38`, amethyst `#884ae4`
- Floating Rock Crags: `#8c6346` (lit), `#704d36` (mid), `#573b29` (deep)
- Grass & Cypresses: `grass: "#79bc3d"`, `foliage: "#4b8a32"`
