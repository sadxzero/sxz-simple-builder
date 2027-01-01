# Stage-0 Reference Analysis — `guildhall-gatehouse`

- **Footprint:** `7 × 5` grid units (`core W ≈ 6.5u, D ≈ 3.8u, H = 5.75u`, datum: `ground`, `Y = 0`).
- **Sources:** 5-view turnaround sheet (`reference.jpg`, cropped via `crop-reference-sheet.mjs --layout "front,right,rear;left,iso"`) + high-res hero concept art (`reference_hero.jpg`).
- **Auto-metrology (`analysis.json` / `sculta_spec`):**
  - `plinth_z = 0.88`, `eave_z = 2.77` (hall) / `3.52` (tower), `ridge_z = 5.75` (spire finial), `roof_pitch_deg = 69.8°` (spire) / `~38°` (hall gable).
  - Palette: timber `#5d4239`, stucco `#dfd4c0`, indigo shingle roof `#444886`, terracotta brick `#b86346`, cobble/chimney `#9a9494`, sky-blue shutters `#3889c7`, teal door `#3c8d8c`, crimson canopy `#c94141`.

## Plan & Elevation Summary (`Sculta Z-up`: `+X` Right, `-Y` Front, `+Z` Up)
| Sub-Assembly | X Range | Y Range (`-Y`=Front) | Z Range | Key Features |
|---|---|---|---|---|
| Left Watchtower | `[-2.25, -0.85]` | `[-1.25, +0.25]` | `0.00..5.75` | 3 jettied stories, arched teal door + steps + sword crest, twin pointed 2F windows, front gabled dormer w/ blue shutters, concave 4-sided indigo spire + iron finial |
| Center Archway | `[-0.95, +0.65]` | `[-0.85, +0.25]` | `0.00..2.22` | Semicircular open tunnel (`R=0.64`), 2 hanging lanterns, 4 timber corbels, indigo saddle roof + central gable dormer |
| Right Guildhall | `[+0.55, +2.75]` | `[-1.55, +1.55]` | `0.00..4.65` | Brick plinth + cellar hatch + rear shed, curved-arch timber 1F, 4-bay gothic arched 2F window arcade, heavy king-post gable truss + blue-shuttered attic window, swaybacked indigo gable roof, 3 dormers, tall tapered stone chimney |
| Courtyard & Street Props | `[-3.15, +3.10]` | `[-1.95, +1.90]` | `0.00..1.15` | Left red market canopy + barrels/crates, front-right quest notice board w/ parchments, paired barrels, crates, stone-rimmed hedge planter boxes |
