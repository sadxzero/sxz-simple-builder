---
name: building-studio-architect
description: Use when creating, rebuilding, or refining a 3D stylized game building blueprint in sxz simple builder from photos, concept art, or multi-view orthographic turnaround sheets.
---

# sxz simple builder — Architect Skill

## Overview
Treat stylized 3D building authoring as a **deterministic compiler**, not freehand JSON eyeballing: inspect the reference, choose the right foundation/enclosure/roof/ornament generators and valid material slots, bind bright neutral Auto-PBR textures when surfaces benefit from relief, compile strictly from general massing to close-up details, and verify in one batch multi-view headless pass.

## Coordinate, Schema & Camera Contract
- Right-handed Y-up; `1.0` unit = `1` grid cell centered on `[-W/2, +W/2] × [-D/2, +D/2]`.
- `FRONT` = `+Z` (25° left-up in locked `trimetric_25_50`), `RIGHT` = `+X` (50° right-up), `LEFT` = `-X`, `REAR` = `-Z`, `TOP` = `+Y` looking down with `+Z` at bottom of frame.
- Keep `Y = 0` clear for the grid and ground shadow catcher. Grounded buildings start on `Y = 0`; floating islands hover above `Y ≥ 0.20` with datum `RIM_Y = rockHeight + 0.20`.
- Root blueprint field is **`slug`** (not `id`). Only **11 valid `materialSlot`s** exist: `wall`, `roof`, `trim`, `stone`, `wood`, `glass`, `crystal`, `gold`, `foliage`, `grass`, `accent` (no `banner`/`iron` slots — use `accent` for cloth/paint and override `gold` to dark steel `#646e80..#9ca8be`, `metalness: 0.34..0.42` for forged iron/chains).
- **Do NOT use `/swarm` for 3D modeling** — work sequentially in one compiler script.

## Deterministic 4-Stage Pipeline

### Stage 0 — Analyze & Measure Before Writing Geometry (Required)
- **Multi-view orthographic turnaround sheet:** Crop and apply metric ruler grids:
  ```bash
  python scripts/crop-reference-sheet.py <sheet.png> buildings/<slug>/reference-views --footprint <W>
  ```
  Always visually inspect `reference.jpg`, `top_grid.png`, `front_grid.png`, `rear_grid.png`, `left_grid.png`, `right_grid.png`, and `details.png` before coding.
  - Sheet layouts vary (e.g., `[FRONT, BACK, TOP] / [LEFT, RIGHT, DETAILS]`) — verify each cropped file matches its label and ignore stray bottom text strips.
  - When AI turnaround views disagree (e.g., closed ring in `TOP` vs open rear X-wall in `BACK`), favor the geometry that reads cleanest in `trimetric_25_50` and keeps primary facade/rear details unobstructed.
- **Single concept art / photo:** Establish footprint `W × D`, estimate H/W ratio, classify foundation, wall grammar, roof type, and ornament tier.
- Write `buildings/<slug>/reference-analysis.md` with plan `(x, z)` table, cross-checked elevation table (`dy` base/eave/peak), topology checks, palette hexes, and slot texture mapping.

### Stage 1–3 — Compile General → Specific + Bind Auto-PBR Textures
1. **Textures (`defaultMaterialOverrides`):**
   - For ashlar stone, cliff rock, gold filigree, painted domes, or turf:
     ```bash
     python scripts/generate-handpaint-textures.py --out buildings/<slug>/textures --size 512 --seed 42
     ```
   - **Color-temperature match:** Do NOT reuse dark-brown `cliff_rock.png` on cool gray granite — generate a bright cool-neutral periodic Voronoi stone texture (mean brightness ~215/255, soft gray seams, no dots; see `make_rough_stone` in `scripts/generate-orc-textures.py`).
   - For radial/striped conical roofs, paint vertical wood planks + horizontal painted bands in PIL (`war_roof_planks.png`) and set **`uvMode: 'lathe'`** on the cone.
   - Bind textures in `blueprint.json` `defaultMaterialOverrides` so they auto-load, ship in portable builds, and remain resettable in the Materials tab.
   - **Explicit tint rule:** When a slot uses a neutral texture with `tint: '#ffffff'`, **every** element on that slot MUST carry an explicit `colorOverride` (use a `defaultColorForSlot(slot)` helper) or it renders pure white.
2. **Deterministic generator script (`scripts/generate-<slug>.mjs`):**
   - **Always import `three`** for angled beams, X-braces, rafters, chains, spears, and curved horns — compute rotation with `new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir), 'XYZ')`. Never hand-compute `[tilt, yaw, 0]` Euler angles (see `makeBeamBetween` / `makeTaperedLink` in `scripts/generate-timber-belfry.mjs` and `scripts/generate-orc-stronghold.mjs`).
   - **Stage 1 (Macro Massing, `minDetail: 0`):** Foundation, primary walls/enclosures, inner cores, main towers/pillars.
   - **Stage 2 (Secondary Forms):** Roofs (`pitched_roof`, `hip_roof`, `dome`, `glass_vault`, or sloped `custom_lathe` with `uvMode: 'lathe'`), heavy rafters, chains, stairs, buttresses, particle foliage (`leafParticles: true`, `grassTufts: true`).
   - **Stage 3 (Close-Up Details & `minDetail`):** `ornate_crown`, dormers, crests, shields, skulls, weapon racks, props with staggered `minDetail` (`15..85`). Place emblems/crests proud of parent piers/overhangs (`+0.04..+0.07`).

### Stage 4 — One-Pass Headless Verification & Export
1. If you modified engine files (`src/engine/*` or `src/types/*`), run **`npm run build` first** — `headlessRenderer.ts` serves `dist/`.
2. Push via MCP `create_or_update_building({ blueprint })` (preserves user `studio-state.json` overrides unless `resetUserOverrides: true`).
3. Capture all 6 views in ONE MCP call (leave `headlessIdleTtlMs` ≥ `45000`; works live OR automatically via headless Edge/Chrome fallback with no manual server startup):
   ```ts
   capture_views({ slug, resolution: 512, views: ['front','rear','left','right','top','trimetric_25_50'], transparent: true, prefix })
   ```
   For `export_png`, pass **flat** fields (NOT nested `options`):
   ```ts
   export_png({ slug, resolution: 1024, includeGroundShadow: true, enforceLockedAngle: true, filename: '<slug>_1024.png' })
   ```
4. For turnaround sheets, stage `{front,rear,left,right,top}.png` into `<render_dir>` and call `compare-views.py` with **positional args only** (no `--ref`/`--out` flags):
   ```bash
   python scripts/compare-views.py buildings/<slug>/reference-views <render_dir> exports/<slug>_compare.png
   ```
5. Inspect the compare sheet + `1024×1024` PNG via `read_file`, batch **all** silhouette/depth/texture/lighting fixes into **one** edit pass, re-capture once, remove temporary view PNGs, rebuild portable (`npm run build:portable`), and commit cleanly.

## Adaptive Generator Selection (27 Generators, 11 Material Slots)
| Reference Feature | Generator & Key Params |
|---|---|
| Rectangular stone terrace / courtyard lawn | `masonry_base` (`grassInset`/`grassPads`, `grassTufts: true`) |
| Floating rock islands, cliff bases, crags | `floating_rock_island` (`fractureDepth: 0.3+`, `cragCount: 8..12`, `grassTufts: true`, `cliff_rock.png`) |
| 360° or C-arc recessed arched walls & galleries | `curved_arcade_ring` (`radius`, `height`, `archCount`, `arcAngle`, `recessDepth`, `glowingBacking`, `crenellations`) |
| Adaptive rectangular walls with 3→2→1 openings | `facade_wall` (`openings`, `doors`, `quoins`, `stringCourseY`, `style`) |
| Cut glowing jewels, crystal spires & energy cores | `ornate_crown` (`style: 'faceted_crystal'`, `crystalShape`, `materialSlot: 'crystal'`, `hasProngs`) |
| Gold/trim scroll collars, rotundas, chalices, portals | `ornate_crown` (`filigree_band`, `flared_rotunda`, `gothic_chalice`, `gothic_portal`) |
| Pitched/hip roofs, smooth/ribbed domes, vaults | `pitched_roof`, `hip_roof`, `dome` (`ribs: 0` smooth or `6..12`), `glass_vault` |
| Castles, turrets, bays, balconies, buttresses, stairs | `round_tower`, `bartizan`, `gatehouse`, `dormer`, `oriel_bay`, `balcony`, `buttress`, `stone_stairs` |
| Trees, bushes & flower beds with 3D leaf/grass particles | `stylized_tree` (`round`/`layered`/`cypress`, `leafParticles: true`, `grassTufts: true`), `stylized_bush`, `flower_bed` |
| Smooth tusks, horns, curved rafters, bent spires, boughs | `tapered_curve` (`points`, `radiusStart`, `radiusEnd`, `baseColor`, `tipColor`, zero segment seams!) |
| Animated lightning, plasma cores, roof/tower magic arcs | `energy_vfx` (`style: 'lightning_ring'\|'lightning_arcs'\|'plasma_aura'`, `boltCount`, `lightIntensity`, `animate: true`) |
| Stylized animated ponds, pools, canals & waterfalls | `water_surface` (`shape: 'pond'\|'pool'\|'waterfall'`, `width`, `depth`, `height`, `shallowColor`, `deepColor`, `foamColor`, `opacity`, `foamWidth`, `causticsStrength`, `sparkleStrength`, synced to 24 FPS pause/frame!) |
| Conical/striped roofs, boulders, spikes, props | `custom_lathe` (`uvMode: 'lathe'` for radial UVs; concave sloped profile for stylized roofs), `custom_extrude`, `prop`, `glb_mesh` |
| Organic stylized silhouette (no ruler-straight boxes!) | Building-wide `defaultDeform` (`taper`, `flare`, `bulge`, `sag`, `leanX/Z`, `bendX/Z`, `jitter`, `yStart: 0.12` locks base!) + per-element `deform` (flags, beams, towers) |

## Highest-Cost Pitfalls & Fastest Fixes (From `timber-belfry` & `orc-stronghold`)
| Problem / Symptom | Root Cause | Fastest Proven Fix |
|---|---|---|
| Diagonal rafters, X-braces, horns, or chains twisted/misaligned | Hand-computed `[tilt, yaw, 0]` Euler angles | Import `three` and convert `Quaternion.setFromUnitVectors(UP, dir)` → `Euler('XYZ')` |
| Elements on textured slots turn pure white | Neutral texture uses `tint: '#ffffff'` and element lacks `colorOverride` | Apply `defaultColorForSlot(slot)` helper so every element carries explicit `colorOverride` |
| Conical roof stripes run straight across top instead of concentric circles | `custom_lathe` defaults to `uvMode: 'box'` (`applyWorldBoxUVs`), or flat bottom cap lies inside same lathe | Use pure sloped cone profile + **`uvMode: 'lathe'`**; put underside cap in a separate dark disc |
| Rigid ruler-straight buildings or segmented stepped tusks/horns | Straight cones/boxes without organic deformation or stacked lathe links for horns | Set building-level `defaultDeform` (`taper`, `flare`, `bulge`, `sag`, `jitter`, `yStart: 0.12` keeps seams welded & base locked!), use `tapered_curve` for horns/tusks/curved timbers, and concave profiles on conical roofs |
| Gray stone turns dark muddy brown / metallic iron turns near-black | Reusing brown `cliff_rock.png` on gray stone, or dark hex + high `metalness` | Generate bright cool Voronoi stone (`~215/255`), lift iron hexes (`#646e80..#9ca8be`, `metalness: 0.34`), boost `defaultLighting` (`sunIntensity: 2.35`, `hemiIntensity: 0.78`, `envIntensity: 0.46`, `aoIntensity: 2.6`, `handPaintStyle: 'combo'`) |
| Flat crests/axes hidden inside piers or gable overhangs | Placed flush with nominal pier/wall center instead of front bevel face | Place crests proud of outer pier/overhang face (`+0.04..+0.07`; note `pitched_roof` gable sits at `±(span/2 + overhang)`) |
| `ZodError` on save/export or invalid material slot | Using `id` instead of `slug`, nested `options` in `export_png`, or invented slot (`banner`/`iron`) | Use root `slug`, flat `export_png` params, and only the 11 valid `materialSlot`s |
| `headless` render misses engine edit, or `compare-views.py` / `tsx -e` errors | Stale `dist/`, `--ref`/`--out` flags, or CJS top-level `await` | Run `npm run build` after `src/` edits; pass positional args to `compare-views.py` with `{front,rear,left,right,top}.png`; wrap `tsx -e` in `(async () => { ... })()` or run a `.ts` script |
| Flat pancake island, pasted arches, milky gems, blobby foliage | Wrong generator choice or particles disabled | Use `floating_rock_island`, `curved_arcade_ring`, `materialSlot: 'crystal'`, and keep `leafParticles`/`grassTufts: true` |

For full parameter schemas and JSON recipes, see `docs/BUILDING_AUTHORING_GUIDE.md` or call MCP `get_building_schema`.
