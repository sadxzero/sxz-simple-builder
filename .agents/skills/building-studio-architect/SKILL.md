---
name: building-studio-architect
description: Use when creating, rebuilding, or refining a 3D stylized game building blueprint in sxz simple builder from photos, concept art, or multi-view orthographic turnaround sheets.
---

# sxz simple builder — Architect Skill (`v0.8.1`)

## Overview
Treat stylized 3D building authoring as a **deterministic compiler**, not freehand JSON eyeballing: inspect the reference, choose the right foundation/enclosure/roof/bevel/polygon/ornament/VFX generators and valid material slots, compose materials cleanly across the **3 independent layers** (`colorLayer`, `pbrLayer`, `stylizedLayer`), tune **artistic terminator lighting + selective bloom + foliage HSV tone range + instanced landscaping (`foliage_scatter`)**, compile strictly from general massing to close-up details, and verify in one batch multi-view headless pass via the **15 MCP tools**.

## Coordinate, Schema & Camera Contract
- Right-handed Y-up; `1.0` unit = `1` grid cell centered on `[-W/2, +W/2] × [-D/2, +D/2]`.
- `FRONT` = `+Z` (25° left-up in locked `trimetric_25_50`), `RIGHT` = `+X` (50° right-up), `LEFT` = `-X`, `REAR` = `-Z`, `TOP` = `+Y` looking down with `+Z` at bottom of frame.
- Keep `Y = 0` clear for the grid and ground shadow catcher. Grounded buildings start on `Y = 0`; floating islands hover above `Y ≥ 0.20` with datum `RIM_Y = rockHeight + 0.20`.
- Root blueprint field is **`slug`** (not `id`). `footprint.width` and `footprint.depth` MUST be positive **integers**.
- Only **11 valid `materialSlot`s** exist: `wall`, `roof`, `trim`, `stone`, `wood`, `glass`, `crystal`, `gold`, `foliage`, `grass`, `accent` (no `banner`/`iron` slots — use `accent` for cloth/paint and override `gold` to dark steel `#646e80..#9ca8be`, `metalness: 0.34..0.42` for forged iron/chains). The Studio palette reactively displays **only** slots actually used in the scene (`get_active_scene().usedMaterialSlots`).
- **Semantic `groupId` -> Automatic Interactive 3D Groups & Super-Groups:** Every `groupId` authored on blueprint elements (`foundation`, `wing_l`, `wing_r`, `portico`, `domes`, `towers`, `water_garden`, `details`, `vfx`, `foliage`, `props`, etc.) becomes a first-class interactive Group in the Outliner and 3D scene (shared centroid pivot, `G`/`R`/`S` group transform, shared material/shading override, visibility, `Ctrl+J` duplicate, delete, nested subgroups, and multi-group **super-groups** via `Ctrl+G` or MCP `manage_groups`). Always split distinct architectural sub-assemblies into separate `groupId`s.
- **Per-Building Material Labels (`defaultMaterialLabels`):** Populate human-friendly Russian slot labels in `blueprint.json` `defaultMaterialLabels` (e.g., `wall: 'Тёплая штукатурка'`, `roof: 'Черепица терракота'`, `gold: 'Сусальное золото'`) so the Materials tab is self-documenting.
- **Do NOT use `/swarm` for 3D modeling** — work sequentially in one compiler script.

## Full MCP Toolset (21 Tools — Use All of Them!)
1. **Inspection & Schema:**
   - `list_buildings` — list all buildings + live Studio Bridge status.
   - `get_building_schema` — exact camera angles, all **38 generators** & param guides, 3-layer material contract, terminator/bloom lighting, `foliage_scatter`, `ivy_scatter`.
   - `get_active_scene({ slug })` — read `blueprint`, `studioState`, `mergedElements`, `effectiveGroups`, reactive **`usedMaterialSlots`**, `effectiveLighting`, `effectivePalette`, `textures`, `assets`.
2. **Authoring & Geometry:**
   - `create_or_update_building({ blueprint, resetUserOverrides?, clearOverrides? })` — save validated full blueprint (preserves user `studio-state.json` overrides).
   - `patch_elements({ slug, operations, clearOverrides? })` — incremental `add` / `update` / `remove` on `blueprint.json`.
   - `build_polygon_mesh({ slug, elementId, contour2D?, height?, taperTop?, slopeTopX?, slopeTopZ?, vertices?, faces?, faceSlots?, edgeBevel?, creaseAngle?, extrudeTop?, ... })` — **NEW:** build arbitrary beveled/tapered/sloped/concave `polygon_mesh` shapes straight from a 2D XZ contour (or explicit vertices/faces + per-face `faceSlots`), or extrude the top face of an existing `polygon_mesh` with zero manual index math!
   - `scatter_foliage({ slug, action: 'upsert'|'bake'|'remove', seed?, randomizeSeed?, density?, grassDensity?, bushDensity?, treeDensity?, flowerDensity?, innerMargin?, outerRadius?, clustering?, hugWalls?, treeShapes?, keepGroundCover? })` — **NEW:** add, tune, re-seed, or bake GPU-instanced procedural landscaping (`<= 7` `InstancedMesh` draw calls) automatically avoiding ground walls/stairs/ponds!
3. **Materials, Textures, Lighting & Groups:**
   - `set_material_layers({ slug, targetType: 'materialSlot'|'element'|'group', targetId, scope?: 'studioState'|'blueprint', colorLayer?, pbrLayer?, stylizedLayer?, materialSlot?, label?, reset? })` — **NEW:** toggle and configure each of the **3 independent material layers** (including foliage HSV tone range, HDR `emissiveGlowIntensity`, single Hand-Paint, triplanar `proceduralSurface`, moss/snow `topCover`) without touching sibling layers, reassign `materialSlot`, or persist slot defaults directly into `blueprint.json` (`scope: 'blueprint'`)!
   - `apply_texture({ slug, targetType: 'materialSlot'|'element'|'group', targetId, sourcePath?|base64?, blendMode?: 'multiply'|'replace', tintStrength?, textureConfig? })` — upload PNG/JPEG/WebP and bind cleanly to **Layer 2 (`pbrLayer`)** with Auto-PBR Normal/Roughness/AO/Height synthesis.
   - `set_studio_params({ slug, detailLevel?, lighting?, materialLabels?, showGrid?, backdrop?, cameraPreset?, buildingRotationY?, vfxPaused?, vfxFrame?, camera? })` — live lighting (including artistic **Terminator** & **Selective Bloom**), 24 FPS VFX frame lock, material labels, detail slider, rotation, camera.
   - `manage_groups({ slug, action: 'list'|'create'|'merge_groups'|'rename'|'transform'|'set_visibility'|'set_material_slot'|'duplicate'|'ungroup', ... })` — **NEW:** organize groups, combine multiple groups (including auto-categories) into **super-groups**, duplicate elements/groups, transform, hide, or assign group materials.
4. **Non-Destructive Copy & Visual Verification (Live OR 100% Headless):**
   - `bake_building_copy({ slug, newSlug?, newName? })` — bake active overrides into a brand-new building copy without touching the source.
   - `delete_building({ slug })` — safely delete a building directory from `buildings/` (refuses deleting the last remaining building).
   - `capture_preview({ slug, resolution: 512|1024, view?, transparent?, filename?, returnImage? })` — single view capture (pass `returnImage: true` to receive an inline MCP image block).
   - `capture_views({ slug, resolution: 512|1024, views?, transparent?, prefix? })` — 6-view orthographic turnaround batch in 1 call (returns `cap.views[name].path`).
   - `export_png({ slug, resolution: 512|1024|2048, includeGroundShadow?, framing?, marginRatio?, enforceLockedAngle?, cameraPreset?, filename? })` — alpha-safe production PNG export (automatically composites `SelectiveBloomPass` cleanly onto straight-alpha PNG with zero halo artifacts!).
5. **Zero-Python Pipeline Tools (Dev & Portable):**
   - `run_sculta_build({ slug, scultaPath?, modulesPath?, autoSpec?, emitBlueprint?, creaseAngle?, renderQuad? })` — runs `sculta` → `glb-pipeline` (`--spec`/`--auto-spec`, QEM `LOD1/LOD2`, surface QA) in one call.
   - `analyze_reference({ slug, inputPath?, mode?, layout?, grid?, footprint?, depth?, datum? })` — runs Stage-0 crop & metrology (`analysis.json` + `sculta_spec` + `analysis_sheet.png`).
   - `compare_views({ slug, mode?, refPath?, renderDir?, renderPrefix?, renderPath?, views?, stripShadow?, returnImage? })` — runs Stage-4 visual diff (`IoU`, `edge_alignment_pct`, CIE Lab `ΔE`, `actionable_hints`, optional inline MCP image).
   - `generate_pbr_textures({ slug, preset?, size?, seed?, paletteFromAnalysis?, paletteJsonPath? })` — generates 512px Height-First PBR triplets (`albedo + _normal + _orm`), optionally re-keyed in OKLab from `analysis.json`.

## Deterministic 4-Stage Pipeline

### Stage 0 — Analyze & Measure Before Writing Geometry (Required, Pure Node.js, 0 Python)
1. **Run the zero-Python Node.js reference metrology tools** (also bundled inside portable `app/*.cjs`):
   - **Multi-view turnaround sheet (`3x2`):**
     ```powershell
     node scripts/crop-reference-sheet.mjs buildings/<slug>/reference.jpg buildings/<slug>/reference-views --footprint 5.0
     node scripts/analyze-reference.mjs buildings/<slug>/reference-views --footprint 5.0
     ```
   - **Single concept-art / 3/4 reference image:**
     ```powershell
     node scripts/analyze-reference.mjs buildings/<slug>/reference.jpg --mode single --out buildings/<slug>/reference-views --footprint 5.0
     ```
2. Visually inspect the reference AND generated `analysis_sheet.png` (+ `front_grid.png` / `top_grid.png`) via `read_file`, and read `analysis.json` — it outputs exact datum (`ground` vs `floating_rim`), cross-view heights, architectural tiers, roof pitch slopes, Lab K-Means++ `palette_zones`, and a ready-to-use Z-up **`sculta_spec`** block (`plinth_z`, `eave_z`, `ridge_z`, `roof_pitch_deg`, `plan_shape`, `material_palette`).
3. Write a compact `buildings/<slug>/reference-analysis.md` with plan `(x, z)` table, elevation table (`y`/`dy`), slopes, palette hexes, and 3-layer material plan.

### Stage 1–3 — Compile General → Specific + 3-Layer Materials + Atmospheric Foliage
1. **3-Layer Independent Material Strategy (`defaultMaterialOverrides` or `set_material_layers`):**
   - **Layer 1 (`colorLayer` — matte base floor):** Clean solid or `fillMode: 'vertical_gradient' | 'radial_gradient'` (`color`, `gradientTopColor`, `gradientBottomColor`, `gradientBias`, `gradientContrast`, `roughness`, `metalness`). Zero forced Canvas2D bump textures — even with Layers 2 & 3 OFF, surfaces read as velvety matte stylized game art!
   - **Layer 2 (`pbrLayer` — Auto-PBR textures):** Optional seamless 512px PNGs (`node scripts/generate-textures.mjs --out buildings/<slug>/textures --preset medieval --size 512 --seed 42`, or inside portable: `runtime\node.exe app\generate-textures.cjs --out ...`, or `apply_texture`) with Web Worker Normal/Roughness/AO/Height synthesis and explicit `blendMode: 'multiply' | 'replace'` + `tintStrength` (`0..1`). Never clashes with Layer 1 roughness.
   - **Layer 3 (`stylizedLayer` — stylized painterly shader):** Single source of truth for Hand-Paint (`handPaintStrength`, `handPaintStyle: 'combo'|'brush'|'hatch'|'halftone'`), zero-UV-seam 3D triplanar surfaces (`proceduralSurface: 'wood_grain'|'stone_moss'|'plaster_stucco'|'bark'|'shingle_grain'`), curvature `edgeWear`, upward-facing moss/snow (`topCover`, `topCoverColor`), impasto brush normals (`brushNormalStrength`, `brushFacets`), **Foliage HSV Tone Range** (`foliageHueRange: 0.10..0.18`, `foliageSatRange: 0.18..0.30`, `foliageValRange: 0.24..0.36`, `foliageCrownGradient: 0.45..0.70`, `translucency: 0.55..0.75`), and **HDR Emissive Glow** (`emissiveGlowIntensity: 1.4..2.4`, `emissiveGlowColor` on `glass`/`crystal` to feed `SelectiveBloomPass`).
   - **Explicit tint rule:** When using a neutral white texture with `blendMode: 'replace'` or `tint: '#ffffff'`, ensure elements carry an explicit `colorOverride` or use `blendMode: 'multiply'` so Layer 1 colors tint the texture cleanly.
2. **Artistic Terminator Lighting, Selective Bloom & Atmosphere (`defaultLighting` / `set_studio_params`):**
   - Always calibrate the **Terminator** (`terminatorSharpness: 0.48..0.80`, `terminatorShift: 0.0..0.12`, `terminatorWarmth: 0.22..0.72`, cool `terminatorColor: '#453478'` / `'#4c5f8a'`, `rimIntensity: 0.28..0.60`) so lit and shadow planes separate cleanly with warm/cool contrast (no flat gray shadows, no crushed black).
   - Enable **Selective Bloom** (`bloomEnabled: true`, `bloomThreshold: 0.78..0.92`, `bloomStrength: 0.45..0.85`, `bloomRadius: 0.55..0.78`) whenever the scene has glowing windows (`glass` with `emissiveGlowIntensity`), lanterns (`light_glow`), crystals (`crystal`), or fireflies (`particle_vfx`).
   - **Calibrate `light_glow` carefully:** Keep `radius: 0.24..0.34`, `intensity: 1.2..1.55`, `haloOpacity: 0.65..0.78`, `lightIntensity: 1.4..2.0` so lanterns and crystals cast cozy warm halos without clipping adjacent walls to flat white!
   - **Add atmospheric life (`particle_vfx`):** `chimney_smoke` above chimneys, `fireflies` near ponds/gardens, `falling_leaves` near hero trees, `embers` / `magic_dust` / `sparkles` around forges or portals (1 draw call each, locked to 24 FPS via `vfxPaused: true, vfxFrame: 6..12` for crisp reproducible renders & alpha PNGs).
3. **Deterministic Generator Script (`scripts/generate-<slug>.mjs`):**
   - **Always import `three`** for angled beams, X-braces, rafters, chains, and horns (`Quaternion.setFromUnitVectors(UP, dir)` → `Euler('XYZ')`). Never hand-compute `[tilt, yaw, 0]`.
   - **Polygon-First Silhouette Rule (Curved Roofs & Custom Shells):** Whenever the reference has a non-straight silhouette — arched/bell/swaybacked roofs, flared gable eaves ("ears"), trapezoidal/tapered hulls, curved bay windows, or irregular stone plinths — build the primary shell per material slot (`roof`, `wall`, `stone`) using parametric **`polygon_mesh`** with explicit **`uvs` + `uvMode: 'explicit'`** and `creaseAngle: 45..60` (so shingles/plaster follow roof curvature with zero box-projection seam and crisp eaves/ridges) instead of forcing rigid `pitched_roof` primitives.
   - **Exact Structural Surface Termination (`roofY(x, z)`):** Define a shared mathematical roof surface function `roofY(x, z)` in your compiler script so the gable wall infill, every half-timbering stud, diagonal brace, collar beam, chimney collar, and bargeboard terminates **flush against the exact curved roof underside** — never hardcode beam heights that float mid-air or poke through shingles!
   - **Stage 1 (Macro Massing, `minDetail: 0`):** Foundation (`masonry_base`, `floating_rock_island`, `layered_rock`, or `polygon_mesh`), primary enclosures (`polygon_mesh`, `facade_wall`, `curved_arcade_ring`, `chamfer_block`, `loft_mesh`), main towers.
   - **Stage 2 (Secondary Forms):** Curved/custom roofs (`polygon_mesh` with `uvMode: 'explicit'` + `uvs` for arched/swaybacked/flared silhouettes; `pitched_roof`/`hip_roof`/`dome`/`glass_vault`/`custom_lathe(uvMode: 'lathe')` for standard geometric roofs), `organic_timber`, `water_surface` (pond/pool/downward waterfall), `stone_stairs`, `buttress`, hero `stylized_tree`/`stylized_bush` (`leafParticles: true`, `grassTufts: true`).
   - **Stage 3 (Fine Architectural Details & Landscaping, `minDetail: 15..85`):** `chamfer_block` (wedges, sills, bent arches), `profile_sweep` (cornices, Gothic arch ribs, moldings), `arch_detail` (`corbel`, `shutter`, `awning`, `wall_lantern`, `quoin_column`, `roof_crest`, `catenary_chain`, `ivy_vine`), `ornate_crown`, `light_glow`, `particle_vfx`, and **`foliage_scatter`** (or MCP `scatter_foliage`) hugging the building perimeter!
   - **Procedural Foliage Rule (Mandatory):** ALL vegetation (trees, bushes, grass, flowers, vines) MUST be authored exclusively with procedural foliage generators (`foliage_scatter` / MCP `scatter_foliage` for landscaping around buildings; `stylized_tree` / `stylized_bush` / `flower_bed` / `arch_detail(variant: 'ivy_vine')` for hero courtyard plants) — NEVER static primitives (`custom_lathe`, `polygon_mesh`, `prop`). Avoid hardcoding `canopyTipColor`/`canopyShadowColor` unless a specific seasonal accent is required; drive tonal variation through Layer 3 `foliageHueRange`/`foliageCrownGradient` so all vegetation responds uniformly to scene-wide styling.
   - **Watertight `custom_lathe` caps & polygon alignment:** Close solid plinths/walls with `[0.001, 0]` / `[0.001, h]` cap points (except conical roofs using `uvMode: 'lathe'`). Rotate `N`-segment polygonal drums by `[0, Math.PI / N, 0]` so flat faces align on cardinal/45° axes.

### Stage 4 — One-Pass Headless Verification & Export
1. If you modified engine files (`src/engine/*` or `src/types/*`), run **`npm run build` first** — `headlessRenderer.ts` serves `dist/`.
2. Push via `create_or_update_building({ blueprint })` (and optionally refine layers/landscaping/groups via `set_material_layers`, `scatter_foliage`, `build_polygon_mesh`, `manage_groups`).
3. Lock VFX frame if animated (`set_studio_params({ slug, vfxPaused: true, vfxFrame: 8 })`), then capture all 6 views in ONE call:
   ```ts
   capture_views({ slug, resolution: 512, views: ['front','rear','left','right','top','trimetric_25_50'], transparent: true, prefix })
   ```
   Remember `capture_views` returns `cap.views` keyed by view name (NOT an array), and `export_png` takes **flat** parameters:
   ```ts
   export_png({ slug, resolution: 1024, includeGroundShadow: true, enforceLockedAngle: true, filename: '<slug>_1024.png' })
   ```
4. **Quantitative Visual Diff (`scripts/compare-views.mjs`, 0 Python):**
   - Multi-view turnaround comparison:
     ```powershell
     node scripts/compare-views.mjs buildings/<slug>/reference-views <render_dir> exports/<slug>_compare.png --json-out exports/<slug>_compare.json
     ```
   - Single-image 3/4 concept art comparison:
     ```powershell
     node scripts/compare-views.mjs --single-ref buildings/<slug>/reference.jpg exports/<slug>_1024.png exports/<slug>_compare.png --label trimetric --json-out exports/<slug>_compare.json
     ```
   - Inspect `exports/<slug>_compare.png` + `exports/<slug>_compare.json` (`iou_pct`, `edge_alignment_pct`, per-zone `zone_color_deltas` CIE Lab `ΔE/ΔL/ΔC/ΔH`, and prioritized `actionable_hints`), batch all fixes into one pass, re-capture once, clean temporary files, and rebuild portable (`npm run build:portable`) when app code changed.

## Studio Hierarchy & Editing Compatibility (For Artist Hand-Off)
- **Groups, Subgroups & Super-Groups:** Blueprint `groupId` categories become interactive top-level groups. Artists can select multiple groups (`Ctrl+Click` / `Shift+Click` in Outliner) and merge them into a **super-group (`Ctrl+G`)**, duplicate elements or full group hierarchies (`Ctrl+J` or `Ctrl+D`), or edit via MCP `manage_groups`. Material inheritance stacks cleanly: `Element > Subgroup > Category > Super-Group > Slot`.
- **List vs Viewport Selection Contract:** In the Elements Outliner, `Ctrl+Click` toggles individual items/groups and `Shift+Click` selects a range; on the **3D viewport**, **`Ctrl + Left Click`** toggles multi-selection while normal click drills down `Super-Group -> Category -> Subgroup -> Element` (with Fresnel hover glow + live cursor tooltip showing name & material).
- **Non-Destructive Bake Safety:** Nested group transforms and 3-layer materials compose cleanly on `bake_building_copy` without mutating the source `blueprint.json`.

## Adaptive Generator Selection (37 Generators, 11 Material Slots)
| Reference Feature | Generator & Key Params |
|---|---|
| Rectangular stone terrace / courtyard lawn | `masonry_base` (`grassInset`/`grassPads`, `grassTufts: true`) |
| Floating rock islands, cliff bases, crags | `floating_rock_island` (`fractureDepth: 0.3+`, `cragCount: 8..12`, `grassTufts: true`) |
| Grounded stratified boulders, rock clusters & waterfall cliffs | `layered_rock` (`variant: 'boulder'\|'cluster'\|'cliff_ledge'`, `layers`, `cragginess`, `mossCap: true`, `grassTufts: true`) |
| Hand-hewn beams, roof trusses, plank decks & stilt stairs | `organic_timber` (`variant: 'beam'\|'truss'\|'plank_deck'\|'bridge_stairs'`, `archHeight`, `warp`, `handrails`) |
| Beveled blocks, wedges, sloped caps & bent arches | `chamfer_block` (`taperTopX/Z`, `slopeTopX/Z`, `bevelSize`, `bevelStyle: 'chamfer'\|'smooth'`, `bendAxis`, `bendAngle`) |
| Curved cornices, Gothic arch ribs & trim sweeps | `profile_sweep` (`points`, `profilePreset: 'bevel_rect'\|'cornice'\|'arch_rib'\|'molding'\|'octagon'\|'custom'`, `twist`, `scaleStart/Mid/End`, `closed`) |
| Fine architectural details | `arch_detail` (`variant: 'corbel'\|'shutter'\|'awning'\|'wall_lantern'\|'quoin_column'\|'roof_crest'\|'catenary_chain'\|'ivy_vine'`, `count`, `sag`, `glowing`) |
| Arbitrary faceted/curved/beveled/concave 3D polygon shells & curved roofs | `polygon_mesh` (`vertices`, `faces`, optional `uvs` + `uvMode: 'explicit'`, `creaseAngle: 28..65`, `edgeBevel`, per-face `faceSlots` — or author via MCP **`build_polygon_mesh`**!) |
| Multi-section tapered/twisted towers, spires & organic vessels | `loft_mesh` (`sections: [{ y, points, scale?, rotationY?, offsetX?, offsetZ? }]`, `capBottom`, `capTop`, `flatShaded`) |
| 360° or C-arc recessed arched walls & galleries | `curved_arcade_ring` (`radius`, `height`, `archCount`, `arcAngle`, `recessDepth`, `glowingBacking`, `crenellations`) |
| Adaptive rectangular walls with 3→2→1 openings | `facade_wall` (`openings: { front/right/back/left }`, `doors: { front/... }`, `quoins`, `stringCourseY`) |
| Cut glowing jewels, crystal spires & energy cores | `ornate_crown` (`style: 'faceted_crystal'`, `crystalShape`, `materialSlot: 'crystal'`, `hasProngs`) |
| Gold/trim scroll collars, rotundas, chalices, portals | `ornate_crown` (`filigree_band`, `flared_rotunda`, `gothic_chalice`, `gothic_portal`) |
| Pitched/hip roofs, smooth/ribbed domes, vaults | `pitched_roof`, `hip_roof`, `dome` (`ribs: 0` smooth or `6..12`), `glass_vault` |
| Castles, turrets, bays, balconies, buttresses, stairs | `round_tower`, `bartizan`, `gatehouse`, `dormer`, `oriel_bay`, `balcony`, `buttress`, `stone_stairs` |
| Hero trees, bushes & flower beds with HSV tone range | `stylized_tree` (`round`/`layered`/`cypress`/`branching`, `leafParticles: true`, `hangingVines`, `grassTufts: true`), `stylized_bush`, `flower_bed` |
| Procedural landscaping around building (`<= 7` draw calls) | `foliage_scatter` / MCP **`scatter_foliage`** (`seed`, `density`, `grassDensity`, `bushDensity`, `treeDensity`, `flowerDensity`, `innerMargin`, `outerRadius`, `clustering`, `hugWalls: true`) |
| Stylized animated ponds, pools & downward waterfalls | `water_surface` (`shape: 'pond'\|'pool'\|'waterfall'`, `shallowColor`, `deepColor`, `foamColor`, `causticsStrength`, `sparkleStrength`, 24 FPS synced!) |
| Glowing light halos, lantern auras & warm point lights | `light_glow` (`style: 'orb'\|'lantern_halo'\|'window_beam'\|'crystal_aura'`, `radius: 0.24..0.34`, `intensity: 1.2..1.55`, `castPointLight`) |
| Single-draw-call GPU particles (smoke, fireflies, leaves, embers) | `particle_vfx` (`style: 'fireflies'\|'chimney_smoke'\|'falling_leaves'\|'embers'\|'magic_dust'\|'sparkles'`, `count`, `areaRadius`, `areaHeight`, `windX/Z`) |
| Smooth tusks, horns, curved rafters, bent spires, boughs | `tapered_curve` (`points`, `radiusStart`, `radiusEnd`, `baseColor`, `tipColor`, zero segment seams!) |
| Animated lightning & plasma magic arcs | `energy_vfx` (`style: 'lightning_ring'\|'lightning_arcs'\|'plasma_aura'`, `boltCount`, `lightIntensity`, `animate: true`) |
| Conical/striped roofs, extrusions, props, GLB + Multi-LOD | `custom_lathe` (`uvMode: 'lathe'`), `custom_extrude`, `prop`, `glb_mesh` (`materialMappingMode: 'auto'\|'explicit'\|'preserve'`, `materialSlotMap`, `autoBoxUV`, `uvScale`, `lods: [{ maxDetail, url }]`) |
| Organic stylized silhouette (no ruler-straight boxes!) | Building-wide `defaultDeform` (`taper`, `flare`, `bulge`, `sag`, `leanX/Z`, `bendX/Z`, `jitter`, `yStart: 0.12`) + per-element `deform` |

## Hybrid `Sculta → Node GLB Pipeline → sxz` (Default Recommended Workflow, 0 Python)
100% portable zero-Python stack (`Node.js` + `tools/sculta/sculta.exe`, 100% MIT, runs directly inside `portable/` via bundled `runtime\node.exe app\glb-pipeline.cjs`): ~2× lower token cost than manual procedural scripts, `-60..80%` draw calls, automatic QEM `LOD1/LOD2` (`-45..67%` tris), and watertight/contact QA in `~300–500 ms`. Use this as the **primary workflow** for complex buildings, architecture, vehicles, and hard-surface props, mixing freely with native `sxz` `foliage_scatter`, `ivy_scatter`, `stylized_tree`, `stylized_bush`, `water_surface`, `light_glow`, and `particle_vfx`:

1. **Author watertight CAD geometry in Sculta (`sculta/<slug>.sculta`):**
   - **Coordinate contract:** Sculta is **Z-up** and glTF export maps `(x, y, z) -> sxz (x, z, -y)` (so in Sculta: `+X` = `sxz +X` Right/Nose, `-Y` = `sxz +Z` Front/Starboard, `+Z` = `sxz +Y` Up).
   - **Use Sculta's real CAD operators** (`fillet2d` + `extrude2d`, `loft`, `revolve`, `cut`/`add`, `bevel()`, `shell`/`solidify`, `bezier` + `sweep`, `arc_tube`, `text3d | map_surface`, `inst`, `radial`). Prefer `scale(1, -1, 1)` over `mirror(y)` for single-shell L/R mirrors (avoids `FLOATING_SHELL` warnings).
   - **Semantic materials & groups:** Prefix materials to auto-bind to `sxz` 3-layer slots (`wall_*`, `roof_*`, `trim_*`, `stone_*`, `wood_*`, `gold_*`, `accent_*`, `glass_*`, `crystal_*`). For fine 3D logos/text (`text3d`) that must stay sharp on LODs, include `decal`/`text`/`logo`/`badge` in the material name (e.g. `wood_decal_logo`). Tag every part and `inst(...)` with semantic `group("wing/part")` paths.
   - **Organic cliffs & rock strata in Sculta:** Evaluate 3D fBM `noise(x, y, z, seed)` (integer `seed`!) directly inside multi-tier `loft` rings + vertical `rock_rib` buttresses + carved fissures rather than running post-union `deform("noise")` on boolean seams (avoids `--strict` self-intersections). Keep any static turf caps strictly inset inside solid rock footprints (never overhanging ledges!), and pair cliff `stone` with large-scale sheared strata PBR textures (14–20 slabs, not 40+ uniform pebbles).
   - **Fast 2–3 pass visual refinement in milliseconds:**
     ```powershell
     .\tools\sculta\sculta.exe eval --strict --critique --profile visual --scene --render exports\<slug>_quad.png --view quad --size 1024 --out exports\<slug>_raw.glb sculta\<slug>.sculta
     ```
     Inspect `exports/<slug>_quad.png` with `read_file` and refine until `100% WT=ok NM=0 B=0` and `WARN_COUNT=0` (zero `FLOATING_SHELL` / `PART_INTERSECTION`).
2. **Define semantic Outliner modules (`sculta/<slug>-modules.json`):**
   - Group `group(...)` prefixes into `8–25` pivot-centered editable `sxz` modules (`[{ id, name, groupId, category, minDetail, materialSlot, prefixes, protectLod? }]`) covering 100% of scene leaves. Set `"protectLod": true` on fine text/emblem/scaffolding modules if needed.
3. **Split, batch, QA & auto-LOD with pure Node.js (`scripts/glb-pipeline.mjs`, 0 external deps!):**
   ```powershell
   node scripts/glb-pipeline.mjs exports\<slug>_raw.glb buildings\<slug>\assets --spec sculta\<slug>-modules.json --url-prefix /api/buildings/<slug>/assets --manifest sculta\<slug>-manifest.json --qa-out sculta\<slug>-qa.json --crease-angle 45
   ```
   *(Inside the portable package, run `.\runtime\node.exe app\glb-pipeline.cjs ...` with the exact same flags — zero installation needed!)*
   - Emits flat pivot-centered `.glb` + `_lod1.glb` (`maxDetail: 65`) + `_lod2.glb` (`maxDetail: 30`) directly inside `buildings/<slug>/assets/` (single-segment filenames for `/api/buildings/:slug/assets/:file`), batches same-material primitives (`-60..80%` draw calls), packs `uint16` indices, welds & computes crease-angle normals, verifies `watertight` and `0` floating modules, and outputs `sculta/<slug>-manifest.json`.
4. **Register modular `glb_mesh` + native `lods` in `blueprint.json`:**
   - For each manifest entry, emit a `glb_mesh` element with `centerBottom: false`, `position: mod.position`, `materialMappingMode: 'auto'`, `materialSlotMap`, `autoBoxUV: true`, and `lods: mod.lods` (`[{ maxDetail: 65, url: ..._lod1.glb }, { maxDetail: 30, url: ..._lod2.glb }]`) — `sxz`'s `DetailResolver` automatically swaps LODs via the `detailLevel` slider without pre-downloading unused tiers!
   - Layer native `sxz` `foliage_scatter`, `ivy_scatter`, `stylized_tree`, `stylized_bush`, `water_surface`, `light_glow`, and `particle_vfx` around the modular GLB architecture in the same `blueprint.json`.
5. **Verify in one headless `sxz` pass:**
   - `SceneManager.waitUntilReady()` waits for all async `GLTFLoader` parts + Auto-PBR synthesis before capturing.
   - Use `capture_views` + `export_png` (locked `trimetric_25_50`), and for custom hero/close-up angles (e.g. sci-fi props/vehicles or low-angle architectural checks), unlock camera via `set_studio_params({ slug, camera: { locked: false, position, target, zoom } })` + `export_png({ enforceLockedAngle: false, framing: 'autofit' | 'viewport' })`.

## Highest-Cost Pitfalls & Fastest Fixes
| Problem / Symptom | Root Cause | Fastest Proven Fix |
|---|---|---|
| `ZodError` on blueprint save (`footprint`, `facade_wall`, `round_tower`) | Non-integer `footprint`, array instead of face-keyed object for `openings`/`doors`, or `y` instead of `rowY` | Use integer `footprint: { width, depth }`, `openings: { front: [{ rowY, ... }] }`, `doors: { front: [{ offsetX, ... }] }`, `windowRows: [{ rowY, ... }]` |
| `light_glow` halo clips nearby wall to harsh flat white | `radius > 0.42` or `intensity > 1.9` + high `lightIntensity` | Keep `radius: 0.24..0.34`, `intensity: 1.2..1.55`, `lightIntensity: 1.4..2.0` and let `SelectiveBloomPass` create the soft glow |
| Foliage looks flat plastic single-green | Layer 3 `foliageHueRange`/`foliageValRange`/`foliageCrownGradient` left at `0` | Enable Layer 3 on `foliage`/`grass` via `set_material_layers` (`foliageHueRange: 0.14`, `foliageSatRange: 0.24`, `foliageValRange: 0.32`, `foliageCrownGradient: 0.55`, `translucency: 0.65`) |
| Flat gray shadows or washed-out noon lighting | Terminator controls left neutral or `hemiIntensity` too high | Tune `terminatorSharpness: 0.55..0.78`, `terminatorWarmth: 0.35..0.70`, cool `terminatorColor: '#453478'`, `rimIntensity: 0.35..0.55` |
| Diagonal rafters, X-braces, horns, or chains twisted/misaligned | Hand-computed `[tilt, yaw, 0]` Euler angles, or `organic_timber` treated as `+Y` instead of `+X` | Import `three`: use `Quaternion.setFromUnitVectors(X_AXIS, dir)` for `organic_timber` (`+X` local axis) and `UP` for `+Y` primitives → `Euler('XYZ')` |
| Roof curves look straight/rigid or half-timbering studs float mid-air | Using straight `pitched_roof` on bowed/flared silhouettes, or hardcoding beam heights | Author the curved roof + gable shell as `polygon_mesh` (`uvMode: 'explicit'`, explicit `uvs`) from a shared `roofY(x, z)` function, and compute every stud/brace endpoint directly from `roofY(x, z)` |
| Conical roof stripes run straight across top instead of concentric circles | `custom_lathe` defaults to `uvMode: 'box'`, or flat bottom cap inside same lathe | Use pure sloped cone profile + **`uvMode: 'lathe'`**; put underside cap in a separate disc |
| `headless` render misses engine edit, or `capture_views` script fails | Stale `dist/` or reading `cap.captures` instead of `cap.views` | Run `npm run build` after `src/` edits; iterate `Object.entries(cap.views)`; pass flat params to `export_png` |
| Animated water/particles/glow shift between renders | `vfxPaused` is `false` | Call `set_studio_params({ slug, vfxPaused: true, vfxFrame: 8 })` before `capture_views` / `export_png` |
| Elements dumped into a single `'main'` `groupId` | Coarse grouping & weak centroid pivot | Split sub-assemblies (`foundation`, `cottage`, `tower`, `water_garden`, `details`, `vfx`, `foliage`) into dedicated `groupId`s, and merge related ones with `manage_groups` |
| Grass blades, trees, or ivy float on sloped hills / cliff faces | Flat `foliage_scatter` `groundY`, `grassTufts: true` on slopes, overhanging turf lofts, or long `ivy_scatter` `droop` | Remove `foliage_scatter` on curved hills; set `grassTufts: false` on sloped-terrain `stylized_tree`/`stylized_bush` and sink bases `-0.10..-0.16` into exact surface height; keep cliff `ivy_scatter` on `targetZones: ['stone']` with `climbLength: 0.65..0.85`, `droop: 0.12..0.20` |
| Tall `layered_rock` cliffs read as stacked green pancakes | Multi-tier `cliff_ledge` with `mossCap: true` on vertical faces | Sculpt sheer cliffs via Sculta 3D `noise()` lofts + fractured strata PBR + `stone` `topCover`; reserve `layered_rock` for low shoreline/foot talus (`variant: 'cluster'`, `layers: 3`, `mossCap: false`, `grassTufts: false`, `Y = 0`) |
| Stray bright dots in sky or neon yellow windows on dark/stormy castles | Wide `magic_dust` `particle_vfx`, or glowing `glass` + `light_glow` inside dark belfries/arches | Keep gothic slits/belfries as recessed dark geometry matching the reference; reserve subtle `glass`/`light_glow` for actual hearths/lanterns; omit wide `magic_dust` against transparent/dark renders |

For full parameter schemas and JSON recipes, see `docs/BUILDING_AUTHORING_GUIDE.md` or call MCP `get_building_schema`.
