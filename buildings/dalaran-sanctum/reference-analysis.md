# Купольный магический санктуарий (`dalaran-sanctum`) — Reference Analysis & Metrology

## 1. Sources & Design Intent
- **Primary Geometry Reference:** `buildings/dalaran-sanctum/reference.jpg` (6-panel orthographic turnaround: `FRONT`, `REAR`, `LEFT`, `RIGHT`, `TOP`, `KEY DETAILS`).
- **Material, Lighting & Prop Reference:** `buildings/dalaran-sanctum/concept.jpg` (fantasy street concept art — adds the purple-canopy merchant cart in front of the main hall + validates sunset lavender-gold lighting and vibrant cyan crystals).
- **Footprint & Scale:** `8 × 6` grid cells (`footprint: { width: 8, depth: 6 }`), unified isotropic scale (`0.90 ×` raw `front_grid` / `top_grid` units so the entire complex spans `X ∈ [-3.65, +3.52]` (`7.17 u`), `Z_sxz ∈ [-2.70, +3.10]` (`5.80 u`), and total height `Y = 7.25 u` to the tall purple spire tip).
- **Coordinate Bridge (Sculta Z-up → sxz Y-up):**
  - Sculta `(x, y, z)` → `sxz` `(x, z, -y)` with `centerBottom: false` on `glb_mesh` for zero-drift alignment between Sculta architecture and native `sxz` cypresses, wisteria, `light_glow`, and `magic_dust`.

## 2. Plan & Elevation Table (`sxz` Y-up / Sculta Z-up)

| Sub-Assembly | Group | Plan X (`sxz`/`Sculta`) | Plan Z (`sxz`, front=`+Z`) | Height Y (`sxz` / Sculta Z) | Key Features |
|---|---|---:|---:|---:|---|
| Central Main Hall | `hall/*` | `-1.72 .. +1.52` | `-2.70 .. +2.42` | `0.00 .. 4.15` (walls) / `4.15 .. 5.40` (purple vault) / `6.55` (ridge spires) | 3 stories pale stone, corner pilasters + cyan sconces, 2nd & 3rd floor curved balconies with carved Gothic balustrades, central cyan wall crystal, front circular Golden Eye medallion (`y=4.82`), 2 golden ridge cupolas + spires, 2 left roof dormers |
| Right Wing | `wing_r/*` | `+1.52 .. +3.48` | `-2.42 .. +1.62` | `0.00 .. 3.36` (walls) / `3.36 .. 4.42` (purple skirt + golden ribbed dome) / `5.40` (pipes) | Front arched double door + 4 stone steps + lanterns, 3-bay right facade with 2 balconies & 2 side doors, curved purple tile skirt + ribbed golden barrel roof + cupola + 3 tall chimney pipes |
| Tall Purple Spire Tower | `towers/tall` | `cx = +1.55, r = 0.34..0.56` | `cz = -1.20` | `3.20 .. 7.25` | Slender white stone shaft, flared belfry gallery with arched openings, gold filigree collar, pointed purple ogive dome, golden needle finial |
| Left Courtyard & Eye Gate | `courtyard/*` | `-3.62 .. -1.72` | `-2.40 .. +2.05` | `0.00 .. 1.85` (wall + Gothic balustrade) / `2.38` (Eye arch) | Perimeter ashlar wall + pierced Gothic balustrade, corner piers with gold finials, iconic left arched portal with glowing cyan Eye tympanum & golden Art-Nouveau filigree |
| Left Rear Annex | `annex_l/*` | `-3.30 .. -1.72` | `-2.25 .. -0.55` | `0.00 .. 2.92` (walls + arcade) / `2.92 .. 3.52` (purple roof) | Upper arched gallery, hipped curved purple diamond roof with gold corner ribs |
| Left Golden Onion Turret | `towers/gold` | `cx = -2.65, r = 0.30..0.48` | `cz = -1.35` | `3.20 .. 5.72` | Slender stone turret drum, arched slits, flared collar, ribbed golden onion dome + spire |
| Street Merchant Cart | `props/cart` | `cx = +0.20` | `cz = +2.82` | `0.00 .. 1.38` | Spoked wooden wheels, timber cart box, turned posts, potions/wares, scalloped draped magenta-purple canopy (`accent`) with gold finial |
| Vegetation (Native `sxz`) | `foliage/*` | Perimeter & balconies | Front/Left/Courtyard | `0.00 .. 3.10` | 8 procedural `stylized_tree` (`cypress`) + `ivy_scatter` + drooping purple wisteria cascades (`arch_detail: ivy_vine` + purple `stylized_bush`/`flower_bed`) |

## 3. Lab K-Means Palette & 3-Layer Material Mapping

| `sxz` Slot | Russian Label | Base Hex | Sculta Material Names | Custom 512px Texture (Layer 2) | Layer 3 Stylized Config |
|---|---|---:|---|---|---|
| `wall` | Светлый резной мрамор | `#e8dfd4` | `dalaran_wall`, `wall_*` | `dalaran_stone.png` (carved ashlar limestone) | `plaster_stucco`, `handPaintStrength: 0.46`, `heightGradient: 0.18` |
| `trim` | Резные карнизы и балясины | `#d5cbc0` | `dalaran_trim`, `balustrade_*` | `dalaran_trim.png` (light sculpted stone moldings) | `edgeWear: 0.34`, `handPaintStrength: 0.48` |
| `stone` | Каменный цоколь и ступени | `#b2a89f` | `stone_plinth`, `stone_step` | `dalaran_plinth.png` (beveled pale-gray foundation blocks) | `edgeWear: 0.30`, `topCover: 0.04` |
| `roof` | Фиолетовая черепица | `#7c46a8` | `roof_purple`, `dome_purple` | `purple_diamond_shingles.png` (diagonal diamond tiles!) | `vertical_gradient` (`#9c5cd0` -> `#52277a`), `edgeWear: 0.34`, `handPaintStrength: 0.54` |
| `gold` | Сусальное золото | `#d9a441` | `gold_*`, `eye_gold`, `dome_gold` | `dalaran_gold.png` (burnished engraved filigree gold) | `metalness: 0.62`, `roughness: 0.32`, `edgeWear: 0.44` |
| `glass` | Тёплые витражи | `#ffc95c` | `window_amber`, `eye_glow` | `dalaran_window_glass.png` (leaded diamond amber tracery) | `emissiveGlowIntensity: 2.15`, `emissiveGlowColor: '#ffb838'` |
| `crystal` | Магические кристаллы | `#52e5ff` | `crystal_cyan`, `gate_eye_cyan` | — (clean faceted magic crystal) | `emissiveGlowIntensity: 2.40`, `emissiveGlowColor: '#3be3ff'` |
| `wood` | Тёмное дерево и двери | `#5b4152` | `door_wood`, `cart_wood`, `window_dark` | `dalaran_wood.png` (carved dark plum-oak panels) | `edgeWear: 0.32`, `handPaintStrength: 0.50` |
| `accent` | Тент и глициния | `#9d4ec4` | `cart_canopy`, `wisteria_blossom` | — (soft painterly lavender-magenta fabric/petals) | `vertical_gradient` (`#c27be8` -> `#7b389e`), `translucency: 0.45` |
| `foliage` | Кипарисы и лианы | `#537d3d` | — (native `sxz` trees/ivy) | — | `foliageHueRange: 0.12`, `foliageSatRange: 0.22`, `foliageValRange: 0.30`, `foliageCrownGradient: 0.52`, `translucency: 0.62` |
| `grass` | — | `#5e8a42` | (unused — clean silhouette) | — | — |
