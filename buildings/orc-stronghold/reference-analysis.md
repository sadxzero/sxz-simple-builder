# Племенная деревянно-каменная крепость (`orc-stronghold`) — Reference Analysis

Multi-view orthographic turnaround (`6 × 6` grid footprint, `Y = 0.0` grounded, `ppu ≈ 99.5–100.0 px/unit`).
Sheet layout: `[FRONT, BACK, TOP]` / `[LEFT, RIGHT, KEY DETAILS]`.

## Coordinate & Elevation Summary
| Layer | Base Y | Mid / Eave Y | Peak Y | Plan Size / Radius |
|---|---:|---:|---:|---|
| Outer earthen ground disc | 0.00 | — | 0.07 | `r = 2.74` |
| Hall rough stone plinth | 0.00 | — | 0.30 | `r = 1.84` |
| Hall timber drum + X-braced walls | 0.28 | — | 1.38 | `r = 1.68` |
| Lower conical war-roof | 1.24 | — | 2.48 | `r = 2.12 → 0.86` |
| Glowing electric-blue clerestory core | 2.38 | 2.78 | 3.16 | `r = 0.78` (+ crystal spikes) |
| Clerestory 8 struts + 8 outward bone horns | 2.42 | 2.96 | 3.24 | `r = 0.86 → 1.48` |
| Upper conical war-roof | 3.04 | — | 4.02 | `r = 1.44 → 0.14` |
| Apex mast, mini-horns, spearhead, crimson flag | 3.98 | 5.04 | 5.56 | `x = 0, z = 0` |
| Front corner stone horn pillars (`±1.54, +1.50`) | 0.00 | 1.86 (pier) | 3.20 (tusk) | `r = 0.60 → 0.40` |
| Rear corner stone horn pillars (`±1.64, -1.64`) | 0.00 | 2.14 (pier) | 3.92 (tusk) | `r = 0.64 → 0.42` |
| Front gate piers & bridge (`z = +1.96..+2.90`) | 0.00 | 1.72 (lintel) | 2.28 (skull) | piers `x = ±0.76` |
| Outer iron-banded palisade ring + 8–10 spikes | 0.00 | 0.66 (logs) | 1.26 (spikes) | `r = 2.62` |
| Rear twin 4-stake picket fences (`z = -2.28`) | 0.00 | 0.56 (rail) | 1.18 (stakes) | `x = ±1.06` |

## Topology & Silhouette Decisions
- **Circular war-hall** centered at `(0, 0)` with 4 heavy diagonal corner rafters connecting straight to the 4 corner boulder pillars, PLUS 3 thick horizontal rope-bound ridge logs (`-X`, `+X`, `-Z`).
- **4 massive angular stone corner horn pillars** with thick rope collars, giant inward-curving multi-segment ivory tusks (rear pair taller than front pair for dramatic silhouette depth), and **forged dark-iron catenary chains** linking the upper clerestory drum to all 4 piers.
- **Right-rear pillar prop:** painted red/white bullseye target shield + embedded iron battle-axe on the `+X` face.
- **Front gate:** wooden threshold bridge flanked by spiked stone cheek blocks, 2 rugged stone piers with iron corner plates & round iron-rimmed shields, heavy timber lintel, 6 iron-tipped vertical portcullis poles + 3 crossbars + iron ring handle, crowned by an ivory **horned skull & crossed double-bladed battle-axes**.
- **Outer palisade:** front/left/right curved ring of iron-banded short round logs interspersed with massive octagonal sharpened wood spikes seated in iron-collared timber/stone sockets; rear side preserves open sightline to the X-braced timber hall flanked by **two 4-stake tied picket fences** matching `BACK VIEW` and `KEY DETAILS`.
- **Side weapon racks:** 3 tall angled wooden spears with iron spearheads tucked inside the palisade beside the left and right walls.

## Palette & Auto-PBR Texture Strategy
| Slot | Hex / Tint | Texture | Role |
|---|---|---|---|
| `roof` | `#ffffff` (baked colors) / `#b84a32` | `war_roof_planks.png` | Radial reddish-brown planks with bold crimson horizontal war-stripes on conical roofs |
| `wood` | `#8c5d3a` | `tribal_wood.png` | Logs, rafters, palisade stakes, X-braced walls, gate bars (explicit `colorOverride` per element) |
| `stone` | `#7e8692` | `rough_stone.png` | Corner boulder horn pillars, gate piers, plinth, iron-rimmed collars |
| `trim` | `#dfd1b2` | — | Curved ivory horns/tusks, horned skull, rope bands |
| `accent` | `#444a54` | — | Forged dark-iron chains, collars, rivets, axe blades, portcullis tips |
| `crystal` | `#52c4ff` | — | Glowing electric-blue clerestory core & lightning shards (Fresnel shader) |
| `banner` | `#c82824` | — | Tattered apex crimson war-banner & bullseye shield accents |
| `grass` | `#9c7852` | `stylized_turf.png` | Packed dusty earth mound disc beneath the fortress |
