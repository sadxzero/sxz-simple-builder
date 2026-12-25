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
- **Semantic `groupId` -> Automatic Interactive 3D Groups:** Every `groupId` authored on blueprint elements (`wing_l`, `wing_r`, `pav_l`, `pav_r`, `center_portico`, `rear_apse`, `domes`, `foundation`, `towers`, `foliage`, `props`, etc.) is **automatically promoted into a first-class interactive Group** in the Outliner and 3D scene (shared centroid pivot, `G`/`R`/`S` group transform, shared material/shading override, visibility, duplicate, delete, and nested custom subgroups via `Ctrl+G`). Always group elements into clean, spatially coherent `groupId` sub-assemblies — split mirrored wings, towers, porticoes, domes, and foliage into **separate `groupId`s** instead of dumping everything into `'main'` or omitting `groupId`.
- **Per-Building Material Labels (`defaultMaterialLabels`):** Populate human-friendly Russian slot labels in `blueprint.json` `defaultMaterialLabels` (e.g., `wall: 'Голубая штукатурка'`, `gold: 'Сусальное золото'`) so the Materials tab is self-documenting and individually renameable per building.
- **Do NOT use `/swarm` for 3D modeling** — work sequentially in one compiler script.

## Deterministic 4-Stage Pipeline

### Stage 0 — Analyze & Measure Before Writing Geometry (Required)
Zero-neural CPU analysis (no Depth Anything / ONNX overhead; uses already-installed `PIL`, `numpy`, `cv2`, `scipy`):
- **Multi-view orthographic turnaround sheet:**
  1. Crop with border-seeded CIE Lab floodfill (`0` interior holes on white walls/windows/skulls/snow), smart detached bottom caption stripping, auto `ground` vs `floating_rim` datum detection, and metric ruler grids:
     ```bash
     python scripts/crop-reference-sheet.py <sheet.png> buildings/<slug>/reference-views --grid 3x2 --labels front,rear,top,left,right,details --footprint <W> [--depth <D>] [--datum auto|ground|floating]
     ```
     On non-square `W × D` buildings (e.g., `8 × 4`), `top_grid.png` always scales by `TOP` width / `W` (never `min(w, h)`), and `LEFT`/`RIGHT` automatically infer `D` from `TOP` (`depth_source: "inferred_from_top"`) when `|D/W - 1| > 0.12` — pass explicit `--depth <D>` whenever `TOP` is noisy or missing.
  2. Extract structured metrology (`analysis.json`: envelope, dimensionless `|Δ(dw/dy)|` tier knees, OpenCV LSD dominant `slopes_deg`, `symmetry_lr`, `top` circularity & `8×8` occupancy, 8 Lab K-Means `palette_zones`) and annotated diagnostic sheet (`analysis_sheet.png`):
     ```bash
     python scripts/analyze-reference.py buildings/<slug>/reference-views --footprint <W> [--depth <D>] [--datum auto|ground|floating]
     ```
  3. Always visually inspect `reference.jpg`, `analysis_sheet.png`, `top_grid.png`, `front_grid.png`, `rear_grid.png`, `left_grid.png`, `right_grid.png`, and `details.png` before coding.
     - Sheet layouts vary (e.g., `[FRONT, BACK, TOP] / [LEFT, RIGHT, DETAILS]`) — verify each cropped file matches its label.
     - When AI turnaround views disagree (e.g., flat rectangular rear bay in `TOP` vs 3-faceted apse in `REAR`, or different wing depths / dome Z-spacing in `LEFT`/`RIGHT` vs `TOP`), record the conflict in `reference-analysis.md` and favor the 3D geometry that reads cleanest in `trimetric_25_50` and key elevations.
- **Single concept art / photo:** Run single-view relief/pseudo-normal & palette analysis (produces 3-panel `analysis_sheet.png` with metric grid, bilateral/Scharr surface relief map, and K-Means color zones + `analysis.json`):
  ```bash
  python scripts/analyze-reference.py <ref.jpg> --mode single --out buildings/<slug>/reference-views --footprint <W> [--datum auto|ground|floating]
  ```
  Establish footprint `W × D`, verify H/W ratio, read domes/bevels/creases from the relief panel, and classify foundation, wall grammar, roof type, and ornament tier.
- Write `buildings/<slug>/reference-analysis.md` with plan `(x, z)` table, cross-checked elevation table (`y`/`dy` base/eave/peak), detected LSD slopes, topology/inconsistency notes, Lab K-Means palette hexes, and slot texture mapping.

### Stage 1–3 — Compile General → Specific + Bind Auto-PBR Textures
1. **Textures (`defaultMaterialOverrides`):**
   - For ashlar stone, cliff rock, gold filigree, painted domes, or turf:
     ```bash
     python scripts/generate-handpaint-textures.py --out buildings/<slug>/textures --size 512 --seed 42
     ```
   - **Color-temperature match:** Do NOT reuse dark-brown `cliff_rock.png` on cool gray granite — generate a bright cool-neutral periodic Voronoi stone texture (mean brightness ~215/255, soft gray seams, no dots; see `make_rough_stone` in `scripts/generate-orc-textures.py`).
   - For radial/striped conical roofs, paint vertical wood planks + horizontal painted bands in PIL (`war_roof_planks.png`) and set **`uvMode: 'lathe'`** on the cone.
   - Bind textures in `blueprint.json` `defaultMaterialOverrides` so they auto-load, ship in portable builds, and remain resettable in the Materials tab.
   - **Zero-UV-Seam 3D Procedural Surfaces & Impasto Painted Normals (`defaultMaterialOverrides`):** Any slot, category group, subgroup, or element can drive GPU triplanar 3D surface shaders without PNG files: `proceduralSurface` (`'wood_grain' | 'stone_moss' | 'plaster_stucco' | 'bark' | 'shingle_grain'`), `surfaceScale` (`0.25..6`), `surfaceStrength` (`0..1`), curvature `edgeWear` (`0..1`), upward-normal `topCover` (`0..1`) + `topCoverColor` (moss `#5e9c38` / snow `#f2f7ff`), and ground-to-crown `heightGradient` (`0..1`). For painterly brush-stroke geometry relief, add 3D Voronoi/fBM painted normals: `brushNormalStrength` (`0..1`), `brushFacets` (`0..1`, flat gouache brush planes), `brushNormalScale` (`0.25..8`), and `translucency` (`0..1`, warm backlit foliage/cloth SSS).
   - **Gouache Painterly Lighting & Kuwahara (`defaultLighting`):** All painterly lighting fields default to `0` (exact no-op on existing models). To author a rich hand-painted gouache look out-of-the-box (matching the Studio «Живопись» preset), set `painterlyLighting` (`0.65..0.85`), `painterlyBands` (`0.40..0.60`), `painterlyShadowColor` (`'#3d6fa8'` cerulean / `'#3f3a7a'` indigo / `'#7a334e'` crimson), `kuwaharaStrength` (`0.30..0.48`), `kuwaharaRadius` (`2..4`), and `foliageTranslucency` (`0.55..0.75`).
   - **Explicit tint rule:** When a slot uses a neutral texture with `tint: '#ffffff'`, **every** element on that slot MUST carry an explicit `colorOverride` (use a `defaultColorForSlot(slot)` helper) or it renders pure white.
2. **Deterministic generator script (`scripts/generate-<slug>.mjs`):**
   - **Always import `three`** for angled beams, X-braces, rafters, chains, spears, and curved horns — compute rotation with `new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir), 'XYZ')`. Never hand-compute `[tilt, yaw, 0]` Euler angles (see `makeBeamBetween` / `makeTaperedLink` in `scripts/generate-timber-belfry.mjs` and `scripts/generate-orc-stronghold.mjs`).
   - **Stage 1 (Macro Massing, `minDetail: 0`):** Foundation, primary walls/enclosures, inner cores, main towers/pillars.
   - **Stage 2 (Secondary Forms):** Roofs (`pitched_roof`, `hip_roof`, `dome`, `glass_vault`, or sloped `custom_lathe` with `uvMode: 'lathe'`), heavy rafters, chains, stairs, buttresses, particle foliage (`leafParticles: true`, `grassTufts: true`).
   - **Watertight `custom_lathe` caps & polygon alignment:** Open profiles like `[[R, 0], [R, h]]` leave hollow tubes visible in `TOP`/`REAR`. Close solid plinths, walls, cornices, collars, and flat roofs with center cap points (`[0.001, 0]` ... `[0.001, h]`; exception: conical roofs with `uvMode: 'lathe'` keep the underside in a separate disc). `THREE.LatheGeometry` places vertices at `i · 2π/N` and flat faces at `(i + 0.5) · 2π/N`, so rotate polygonal drums/apses by **`[0, Math.PI / N, 0]`** whenever mounting windows/doors on cardinal or 45° axes.
   - **Stylized daylight gold & plaster balance:** Without an HDR env map, high `metalness` (`0.6+`) turns gold dull olive-brass and darkens shaded cream. For cheerful mobile-game brightness, use `gold` `metalness: 0.28..0.38`, `roughness: 0.26..0.32`, warm subtle `emissiveIntensity: 0.14..0.18`, bright `hemiIntensity: 0.95..1.10`, and moderate `aoIntensity: 1.4..1.8`.

   - **Stage 3 (Close-Up Details & `minDetail`):** `ornate_crown`, dormers, crests, shields, skulls, weapon racks, props with staggered `minDetail` (`15..85`). Place emblems/crests proud of parent piers/overhangs (`+0.04..+0.07`).

### Stage 4 — One-Pass Headless Verification & Quantitative IoU Diff
1. If you modified engine files (`src/engine/*` or `src/types/*`), run **`npm run build` first** — `headlessRenderer.ts` serves `dist/`.
2. Push via MCP `create_or_update_building({ blueprint })` (preserves user `studio-state.json` overrides unless `resetUserOverrides: true`).
3. Capture all 6 views in ONE MCP call (leave `headlessIdleTtlMs` ≥ `45000`; works live OR automatically via headless Edge/Chrome fallback with no manual server startup). Note that `capture_views` returns **`cap.views`** as an object keyed by view name (`{ front: { path, filename }, ... }`), **not** an array `cap.captures`:
   ```ts
   capture_views({ slug, resolution: 512, views: ['front','rear','left','right','top','trimetric_25_50'], transparent: true, prefix })
   ```
   For `export_png`, pass **flat** fields (NOT nested `options`):
   ```ts
   export_png({ slug, resolution: 1024, includeGroundShadow: true, enforceLockedAngle: true, filename: '<slug>_1024.png' })
   ```
4. For turnaround sheets, stage `{front,rear,left,right,top}.png` into `<render_dir>` and call `compare-views.py` with **positional args only** plus optional `--json-out` to compute per-view **Silhouette IoU (%)**, **blue underbuilt (`-miss%`) / red overbuilt (`+over%`)** diff overlay, `aspect_err_pct`, and `quadrant_errors`:
   ```bash
   python scripts/compare-views.py buildings/<slug>/reference-views <render_dir> exports/<slug>_compare.png --json-out exports/<slug>_iou.json
   ```
   Remember that slight curved-base illustrations in AI references vs flat `y = 0` geometry typically account for `~2–4%` bottom-edge diff — focus refinement on real overhang/dome/wing/stair mismatches highlighted in solid blue/red.
5. Inspect the compare sheet + `1024×1024` PNG via `read_file`, batch **all** silhouette/depth/texture/lighting fixes into **one** edit pass (never hide an existing side/rear feature behind an expanded block just to chase `TOP` IoU), re-capture once, remove temporary view PNGs/JSONs, rebuild portable (`npm run build:portable`) when app code changed, and commit cleanly.

## Studio Hierarchy & Editing Compatibility (For Artist Hand-Off)
- **Auto-Category Groups & Custom Subgroups:** Blueprint `groupId` categories become top-level editable groups (`source: 'category'`, zero noise in `studio-state.json` until modified). Artists select the category for whole-assembly transforms/shading/hiding, drill down to custom subgroups (`Ctrl+G` inside a category creates a nested subgroup; across categories creates a top-level group), or drill down to individual elements (`Alt+Click` or repeat-click in 3D, direct click in Outliner) for isolated element transforms/materials layered on top (`Element > Subgroup > Category > Slot`).
- **List vs Viewport Selection Contract:** In the Elements list, `Ctrl+Click` toggles individual items and `Shift+Click` selects a contiguous visible range (`Ctrl+Shift+Click` adds a range); on the 3D model, `Shift+Click` toggles individual meshes while normal click drills down `Category -> Subgroup -> Element`.
- **Non-Destructive Bake Safety:** All nested category/subgroup transforms and inherited materials/textures compose cleanly via `composeGroupChainElementTransform` and `mergeGroupChainMaterials` on `Запечь копию` without modifying the source `blueprint.json`.

## Adaptive Generator Selection (29 Generators, 11 Material Slots)
| Reference Feature | Generator & Key Params |
|---|---|
| Rectangular stone terrace / courtyard lawn | `masonry_base` (`grassInset`/`grassPads`, `grassTufts: true`) |
| Floating rock islands, cliff bases, crags | `floating_rock_island` (`fractureDepth: 0.3+`, `cragCount: 8..12`, `grassTufts: true`, `cliff_rock.png`) |
| Grounded stratified boulders, rock clusters & waterfall cliffs | `layered_rock` (`variant: 'boulder'\|'cluster'\|'cliff_ledge'`, `layers`, `rockCount`, `cragginess`, `mossCap: true`, `grassTufts: true`) |
| Hand-hewn beams, conservatory roof trusses, plank decks & stilt stairs | `organic_timber` (`variant: 'beam'\|'truss'\|'plank_deck'\|'bridge_stairs'`, `archHeight`, `warp`, `plankCount`, `stepCount`, `handrails`) |
| 360° or C-arc recessed arched walls & galleries | `curved_arcade_ring` (`radius`, `height`, `archCount`, `arcAngle`, `recessDepth`, `glowingBacking`, `crenellations`) |
| Adaptive rectangular walls with 3→2→1 openings | `facade_wall` (`openings`, `doors`, `quoins`, `stringCourseY`, `style`) |
| Cut glowing jewels, crystal spires & energy cores | `ornate_crown` (`style: 'faceted_crystal'`, `crystalShape`, `materialSlot: 'crystal'`, `hasProngs`) |
| Gold/trim scroll collars, rotundas, chalices, portals | `ornate_crown` (`filigree_band`, `flared_rotunda`, `gothic_chalice`, `gothic_portal`) |
| Pitched/hip roofs, smooth/ribbed domes, vaults | `pitched_roof`, `hip_roof`, `dome` (`ribs: 0` smooth or `6..12`), `glass_vault` |
| Castles, turrets, bays, balconies, buttresses, stairs | `round_tower`, `bartizan`, `gatehouse`, `dormer`, `oriel_bay`, `balcony`, `buttress`, `stone_stairs` |
| Trees, bushes & flower beds with painted leaf-dab clouds | `stylized_tree` (`round`/`layered`/`cypress`/`branching` with `branchCount`, `branchSpread`, `rootCount`, `leafParticles: true`, `hangingVines: true`, `grassTufts: true`), `stylized_bush`, `flower_bed` |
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
| `custom_lathe` roof/plinth renders hollow in `TOP` or windows sit on sharp octagon corners | Open 2-point profile `[[R,0],[R,h]]` has no end caps; `LatheGeometry` vertices lie at `i·2π/N` while flat faces sit at `(i+0.5)·2π/N` | Add `[0.001, 0]` / `[0.001, h]` cap vertices for solid roofs/slabs; rotate `N`-segment drums/apses by `[0, Math.PI / N, 0]` for cardinal/`45°` wall faces |
| Non-square `W × D` building shows `2×` inflated `LEFT`/`RIGHT` heights or stretched `top_grid.png` Z axis | Dividing side-view width (`D`) or `min(w, h)` by `footprint` (`W`) | Use updated Stage-0 scripts (`top` width scales `top_grid.png`; `LEFT`/`RIGHT` infer `D` from `TOP` automatically or take explicit `--depth <D>`) |
| Script calling `capture_views` fails reading `cap.captures` | `capture_views` returns object map `cap.views[name].path`, not an array | Iterate `Object.entries(cap.views)` |
| Bright gold looks olive-brass or cream plaster turns dull taupe-gray | High `metalness` without HDR env map, heavy `aoIntensity`, or low `hemiIntensity` | Lower `gold.metalness` (`0.28..0.38`) + subtle warm `emissiveIntensity: 0.14..0.18`, boost `hemiIntensity` (`~1.0`), moderate `aoIntensity` (`1.4..1.8`) |
| Elements dumped into a single `'main'` `groupId` or missing `groupId` | Category auto-grouping lumps the whole building into one monolithic group (weak centroid pivot & coarse editing) | Split every architectural sub-assembly (`wing_l`, `wing_r`, `portico`, `domes`, `towers`, `foliage`, `props`) into dedicated `groupId`s so artists get instant modular 3D groups and clean subgrouping |
| Flat pancake island, pasted arches, milky gems, blobby foliage | Wrong generator choice or particles disabled | Use `floating_rock_island`, `curved_arcade_ring`, `materialSlot: 'crystal'`, and keep `leafParticles`/`grassTufts: true` |

For full parameter schemas and JSON recipes, see `docs/BUILDING_AUTHORING_GUIDE.md` or call MCP `get_building_schema`.
