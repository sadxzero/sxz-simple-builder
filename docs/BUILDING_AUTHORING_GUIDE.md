# Building Authoring Guide (AI Agent Playbook)

This playbook is the authoritative reference for authoring stylized casual mobile-game 3D buildings for **sxz simple builder** via MCP (`get_building_schema`, `create_or_update_building`, `patch_elements`, `set_studio_params`, `apply_texture`, `bake_building_copy`, `capture_preview`, `capture_views`, `export_png`) or direct JSON files in `buildings/<slug>/blueprint.json`.

> **Agent Skill:** Also load `building-studio-architect` (`.agents/skills/building-studio-architect/SKILL.md` or portable `docs/SKILL.md`) before starting any new building or major rebuild.

---

## 1. Exact Camera & Coordinate Contract

The Studio viewport uses a distortion-free **3D orthographic camera** with two locked presets (plus free orbit and 5 cardinal inspection views):

- **Default Locked Trimetric (`trimetric_25_50`):** Elevation `48.20016°`, Azimuth `32.02735°` (camera direction `(+0.3535, +0.7455, +0.5651)`).
  - **`+Y` (Vertical):** Projects strictly straight up on screen (`Δx = 0`).
  - **Main Hero Facade (`+Z` face):** From nearest corner `(+W/2, 0, +D/2)`, runs along **`-X`** going **up-left on screen at exact `25.00°`**.
  - **Right Secondary Wall (`+X` face):** From nearest corner `(+W/2, 0, +D/2)`, runs along **`-Z`** going **up-right on screen at exact `50.00°`**.
- **Standard Isometric (`isometric`):** Azimuth `45°`, Elevation `35.26439°` (`30°/30°` ground axes).
- **Cardinal Inspection Views (`capture_views` / `capture_preview`):**
  - `front` (`+Z`), `rear` (`-Z`), `left` (`-X`), `right` (`+X`), `top` (`+Y` looking down with `+Z` front at bottom of frame).
- **Grid & Ground Datum:**
  - `1.0` world unit = `1` grid cell on `Y = 0`, centered on `X ∈ [-W/2, +W/2]`, `Z ∈ [-D/2, +D/2]`.
  - Keep `Y = 0` clear for the ground shadow catcher. Grounded buildings start at `Y = 0`; floating islands/bases hover cleanly above `Y ≥ 0.20` with datum `RIM_Y = rockHeight + 0.20`.

```text
                      (-W/2, 0, -D/2)  Far Rear Corner
                         /       \
          Right-back    /         \   Left-back
                       /           \
  (-W/2, 0, +D/2)     /   Building  \      (+W/2, 0, -D/2)
  Left-front corner  \   Footprint   /     Right-rear corner
                      \    W x D    /
  Main Facade (+Z)     \           /   Right Wall (+X)
  runs -X up-left 25°   \         /    runs -Z up-right 50°
                         \       /
                      (+W/2, 0, +D/2)  Nearest Corner (Camera views from +X, +Y, +Z)
```

---

## 2. Deterministic General-to-Specific Authoring Workflow

Treat building creation as a **deterministic compiler** (`scripts/generate-<slug>.mjs`), not trial-and-error JSON eyeballing:

### Stage 0 — Measure & Plan Before Writing Geometry
1. **Multi-view orthographic turnaround sheet:** Crop and apply calibrated metric ruler grids first:
   ```bash
   python scripts/crop-reference-sheet.py <sheet.png> buildings/<slug>/reference-views --footprint <W>
   ```
   Inspect `top_grid.png`, `front_grid.png`, `rear_grid.png`, `left_grid.png`, `right_grid.png`, and `details.png`.
2. **Single photo / concept illustration:** Establish grid footprint `W × D`, estimate H/W ratio, classify foundation type (grounded stone plinth vs floating rock island), roof grammar (pitched/hip/dome/vault), wall geometry (rectangular vs curved arcades), and ornament tier (Gothic, timber, crystal, conservatory, industrial).
3. Record a compact coordinate & material table in `buildings/<slug>/reference-analysis.md`:
   - Plan `(x, z)` and radius/size for every primary volume.
   - Elevation `dy` ranges cross-checked across ≥ 2 views.
   - Topology checks (closed 360° ring vs open gateway, smooth vs ribbed domes, recessed arcades vs solid walls).
   - Sampled palette hexes + which material slots benefit from custom Auto-PBR textures.

### Stage 1–3 — Compile Macro → Secondary → Details + Auto-PBR Textures
- **Stage 1 (`minDetail: 0`):** Foundation (`masonry_base` or `floating_rock_island`), primary enclosures (`facade_wall` or `curved_arcade_ring`), inner cores, primary towers/rotundas/portals.
- **Stage 2:** Roofs (`pitched_roof`, `hip_roof`, `dome`, `glass_vault`), stairs, battlements, buttresses, and particle foliage (`stylized_tree`, `stylized_bush`, `flower_bed` with 3D `leafParticles` & `grassTufts`).
- **Stage 3 (`minDetail: 15..85`):** `ornate_crown` features (`faceted_crystal`, `filigree_band`, `flared_rotunda`, `gothic_chalice`, `gothic_portal`), dormers, bartizans, balconies, props, and staggered `minDetail` thresholds so scrubbing the Detail slider peels layers gracefully.
- **Prevent Z-fighting & clipping:** Offset coplanar parallel walls by `±0.03–0.08`, keep inner plinth cores cleanly behind deeply recessed portals/arcades, and seat dormers/turrets cleanly inside parent roofs.
- **Preserve user constructor edits:** Keep element `id` values stable (`base-plinth`, `perimeter-arcade-ring`, `central-crown-crystal`). `blueprint.json` and `studio-state.json` stay separate; pushing updated blueprints preserves manual user overrides unless `resetUserOverrides: true`.

---

## 3. Material Slots (11 Slots), Crystal Shader & Blueprint Auto-PBR Textures

### Material Slots & Calibration
Every slot has calibrated AgX + N8AO + Hand-Paint AO defaults and 512×512 procedural fallback textures:

| Slot | Role | Shader / PBR Character | Recommended Palette Range |
| :--- | :--- | :--- | :--- |
| `wall` | Main plaster, stucco, carved castle walls | Velvety matte (`roughness 0.86`) + Hand-Paint AO | `#f3e6cf`, `#d6cedc`, `#efe6d8` |
| `roof` | Shingled roofs, tiled spires, painted domes | Matte satin (`roughness 0.81`) | `#2c72c4`, `#a65c9a`, `#c9543e`, `#4e7c6d` |
| `trim` | Window frames, moldings, cornices, Gothic ribs | Velvety matte (`roughness 0.84`) | `#efe1c8`, `#ebe4f2` |
| `stone` | Ashlar foundations, stairs, buttresses, paving | Matte (`roughness 0.90`) | `#cfc0aa`, `#c7bfd0` |
| `wood` | Timber doors, beams, tree trunks, props | Matte (`roughness 0.84`) | `#8f5a38`, `#7a543c` |
| `glass` | Warm glowing architectural windows & lanterns | Glossy (`roughness 0.22`) + warm emissive (`0.85`) | `#f6b84c`, `#ffd97d` |
| `crystal` | **Faceted gems, magic crystals, glowing portals** | **Dedicated Fresnel jewel shader**: crisp facet contrast, deep saturated core, translucent pastel Fresnel rim, sharp specular spark (works for ANY `colorOverride` hue!) | `#f864ec` (pink diamond), `#e63a38` (ruby), `#8844ec` (amethyst), `#28d67a` (emerald), `#3888ff` (sapphire) |
| `gold` | Filigree collars, dentils, prongs, ridge finials | Satin fairytale gold (`metalness 0.60`, `roughness 0.30`, warm subtle emissive) | `#f5b82e`, `#e6aa3e` |
| `foliage` | Tree canopies & 3D leaf-cluster particles | Velvety matte (`roughness 0.88`) + radial normals | `#e64539`, `#f27c24`, `#f7b728`, `#4c8d32` |
| `grass` | Lawns, bushes & 3D grass-blade tufts | Velvety matte (`roughness 0.90`) | `#8ac926`, `#79bc3d` |
| `accent` | Banners, flowers, dedicated textured rock/cliff slot | Velvety matte (`roughness 0.80`) | `#d9534f`, `#b48a6b` |

### Binding Seamless Hand-Paint Auto-PBR Textures (`defaultMaterialOverrides`)
Instead of leaving rich architectural surfaces flat, generate seamless 512×512 hand-painted PNG textures and bind them directly in `blueprint.json` via `defaultMaterialOverrides`:
```bash
python scripts/generate-handpaint-textures.py --out buildings/<slug>/textures --size 512 --seed 42
```
Generated seamless textures ready for Auto-PBR (`Normal + Roughness + AO + Height` auto-synthesized on load):
- `ashlar_stone.png` — neutral carved stone blocks + mortar grooves (bind to `wall` / `stone`; multiplies cleanly with any `colorOverride`!).
- `cliff_rock.png` — angular Voronoi fractured cliff rock with dark umber crevices (ideal for `floating_rock_island` on a dedicated slot such as `accent`).
- `gold_filigree.png` — luminous embossed golden arabesque scroll & pearl band (`metalness: 0.46`, `tint: "#ffefa8"` so gold gleams richly without turning dark bronze).
- `painted_dome.png` — neutral velvety gouache brushwork (bind to `roof`; tints cleanly to plum, lavender, cobalt, terracotta, emerald).
- `stylized_turf.png` — neutral-bright painterly meadow grass (bind to `grass`).

Example `defaultMaterialOverrides` block inside `blueprint.json` (shipped automatically in portable builds and editable/resettable per parameter in the Studio Materials tab):
```json
"defaultMaterialOverrides": {
  "wall": {
    "handPaintBlend": 0.58,
    "texture": {
      "url": "/api/buildings/<slug>/textures/ashlar_stone.png",
      "repeat": [1.35, 1.35],
      "normalStrength": 1.45,
      "roughnessLevel": 0.86,
      "aoStrength": 1.1,
      "bumpScale": 0.022,
      "tint": "#ffffff",
      "handPaintBlend": 0.58
    }
  }
}
```
> **Important:** Because `StylizedMaterialLibrary` multiplies `texture.tint` with an element's `colorOverride` when inheriting a slot texture, ONE neutral texture on `wall` or `roof` works cleanly across multiple differently-colored wings and domes!

---

## 4. Detail Level (`0–100%`) & Zero-Lag Architecture

- **Category defaults:** `structure: 0`, `opening: 0`, `foliage: 25`, `support: 45`, `trim: 55`, `prop: 65`.
- **Automatic opening consolidation (`3 → 2 → 1`):** `facade_wall` (`openings`/`doors`) and `round_tower` (`windowRows`) automatically merge multiple narrow openings into fewer bolder iconic openings as Detail decreases (customizable via `detailVariants`).
- **O(1) micro-detail toggles:** 3D leaf-cluster particles (`subMinDetail: 30`), grass blade tufts (`subMinDetail: 25`), filigree bosses (`30`), gold dentils (`35`), battlements (`35`), and crystal prongs (`25`) toggle `.visible` in `< 2ms` with zero geometry rebuilds.

---

## 5. All 24 Parametric Generator Recipes

Every element uses the standard envelope (`id`, `name`, `type`, `category`, `minDetail?`, `maxDetail?`, `groupId?`, `position`, `rotation`, `scale`, `materialSlot?`, `colorOverride?`, `params`).

### Foundations & Terrain
1. **`masonry_base`** — Staggered beveled ashlar plinth, coping slabs, beveled lawn inset/pads + automatic 3D grass-blade tufts (`grassTufts: true`, `grassTuftDensity: 1.0`):
   ```json
   { "id": "base", "name": "Stone Plinth", "type": "masonry_base", "category": "structure", "position": [0, 0, 0],
     "params": { "width": 6, "depth": 4, "height": 0.45, "blockSize": 0.38, "coping": true, "grassInset": false, "grassTufts": true, "grassTuftDensity": 1.0, "grassPads": [{ "x": -1.8, "z": 1.4, "width": 2.1, "depth": 0.9, "height": 0.07 }], "seed": 1 } }
   ```
2. **`floating_rock_island`** — Voronoi-fractured chiseled cliff island with flat-shaded angular facets, deep crevices, hanging boulder stalactites, overhanging rock rim, scalloped grass cap + 3D grass-blade fringe (`Y = 0` at bottom rock tip, `Y = height` at rim):
   ```json
   { "id": "island", "name": "Floating Rock Island", "type": "floating_rock_island", "category": "structure", "position": [0, 0.2, 0], "materialSlot": "accent",
     "params": { "radius": 2.48, "height": 1.26, "rimOverhang": 0.19, "radialSegments": 20, "verticalRings": 8, "cragCount": 10, "fractureDepth": 0.34, "grassCap": true, "grassInset": 0.18, "grassHeight": 0.15, "grassColor": "#78bc3c", "grassTufts": true, "grassTuftDensity": 1.35, "seed": 17 } }
   ```
3. **`stone_stairs`** — Carved beveled stone flight with nosing treads, top landing, and cheek walls:
   ```json
   { "id": "stairs", "name": "Front Steps", "type": "stone_stairs", "category": "opening", "position": [0.4, 0, 2.05],
     "params": { "width": 1.1, "height": 0.45, "depth": 0.65, "steps": 4, "cheekWalls": true, "cheekWidth": 0.12, "topLandingDepth": 0.16 } }
   ```

### Walls, Arcades & Roofs
4. **`facade_wall`** — Thick beveled rectangular wall mass with real recessed arched/pointed/rect windows (`openings`), doors (`doors`), corner quoins, plinth, cornice, and stringcourses (`stringCourseY`).
5. **`curved_arcade_ring`** — True 3D curved circular (`arcAngle: 6.283`) or open C-arc (`arcAngle < 2π`) wall with real carved recessed arched openings, pilasters, plinth, coping cornice, optional glowing crystal/glass backing, gold/trim frames, and square battlements (`crenellations`):
   ```json
   { "id": "perimeter", "name": "360° Arched Wall", "type": "curved_arcade_ring", "category": "structure", "position": [0, 1.57, 0], "materialSlot": "wall",
     "params": { "radius": 2.02, "height": 0.46, "thickness": 0.21, "archCount": 22, "arcStart": 0, "arcAngle": 6.2832, "archStyle": "arched", "archWidthRatio": 0.56, "archHeightRatio": 0.68, "recessDepth": 0.115, "openThrough": false, "backingColor": "#31273e", "glowingBacking": false, "archTrimSlot": "trim", "pilasters": true, "plinthHeight": 0.065, "corniceHeight": 0.065, "crenellations": false } }
   ```
6. **`pitched_roof`** — Shingled gable or crow-stepped gable roof (`ridgeAxis: "x"|"z"`, `steppedGable`, `shingles`, `ridgeCap`, `endFinials`).
7. **`hip_roof`** — Shingled hipped roof (`ridgeLength`, `shingles`, `ridgeCap`, `endFinials`).
8. **`dome`** — Segmented dome with optional chamfered drum, meridian ribs (`ribs: 0` for smooth velvety domes, `6..12` for ribbed), cupola `lantern`, and gold `finial`.
9. **`glass_vault`** — Conservatory arched glass barrel vault with masonry base wall and structural ribs (`ribs`, `baseWallHeight`, `ribMaterial`).

### Towers, Openings & Architectural Features
10. **`round_tower`** — Turned circular tower with plinth, adaptive curved `windowRows`, `corbelRing`, `galleryRing`, `crenellations`, scalloped conical spire (`spireHeight`, `shingleTiers`), and `finial`.
11. **`bartizan`** — Cantilevered corner mini-turret with curved corbel base and conical spire.
12. **`gatehouse`** — Arched portal block (`topStyle: "stepped_gable"|"crenellated"|"pitched"`) with recessed timber gate, keystone, and upper window.
13. **`dormer`** — Roof dormer with pitched/hip mini-roof and glowing arched/pointed/rect window.
14. **`oriel_bay`** — Corbelled projecting bay window with side glazing and mini roof.
15. **`balcony`** — Corbelled pillared balcony (`arched: true` colonnade or X-lattice) with optional canopy roof.
16. **`buttress`** — Tiered `sloped`, `stepped`, or `corbel` stone wall support.

### High-Craft Ornate & Gothic Features
17. **`ornate_crown`** — Versatile 5-style ornamental generator (`style`):
    - **`faceted_crystal`**: Brilliant-cut `diamond_crown`, tall `teardrop_flame`, or `obelisk_cluster` gem (`materialSlot: "crystal"`) + sculpted curved gold claw prongs (`hasProngs: true`):
      ```json
      { "id": "crown-gem", "name": "Pink Crown Diamond", "type": "ornate_crown", "category": "structure", "position": [0, 4.86, -0.52], "materialSlot": "crystal", "colorOverride": "#f864ec",
        "params": { "style": "faceted_crystal", "crystalShape": "diamond_crown", "radius": 0.365, "height": 0.55, "segments": 6, "hasProngs": true, "trimSlot": "gold" } }
      ```
    - **`filigree_band`**: 3D sculpted gold/trim ornamental band with beaded torus rails, diamond fleuron bosses, and cylindrical scroll UVs for domes/towers (`radius`, `topRadius`, `height`, `ribCount`, `trimSlot`).
    - **`flared_rotunda`**: Outward-flaring tiered rotunda drum with recessed pointed blind-arch niches and sculpted 3D golden triangular dentil spike rings (`radius`, `topRadius`, `height`, `tiers`, `ribCount`, `dentilCount`, `trimSlot`).
    - **`gothic_chalice`**: Concave waisted Gothic tower neck with curved projecting interlaced stone ribs & deeply recessed glowing lancet windows (`radius`, `topRadius`, `height`, `ribCount`, `accentSlot`, `accentColor`).
    - **`gothic_portal`**: Deeply recessed double-tier stepped Gothic portal (`width`, `height`, `depth`, `tiers: 2`, `hasOculus: true`, `trimColor`, `accentSlot`, `accentColor`).

### Foliage (With 3D Leaf-Cluster & Grass-Blade Particles!)
18. **`stylized_tree`** — Curved root-flared trunk + velvety radially-shaded inner canopy + **3D stylized diamond leaf-cluster particles** (`leafParticles: true`, `leafDensity: 1.0`) + root collar grass tufts (`grassTufts: true`). Supports `shape: "round" | "layered" | "cypress"`.
19. **`stylized_bush`** — Multi-lobed shrub cushion + **3D cupped leaf-cluster sprigs** (`leafParticles: true`, `leafDensity: 1.0`), optional `flowers`, and base grass tufts (`grassTufts: true`).
20. **`flower_bed`** — Beveled planter curb, soil bed, leafy cushion, **3D grass blades** (`grassTufts: true`), and colorful blossoms with gold centers.

### Props & Custom Escape Hatches
21. **`prop`** — `chimney`, `finial_cross`, `finial_spire`, `lamp`, `planter`, `banner`, `fence`, `crate`, `barrel`, `bench`.
22. **`custom_extrude`** — Arbitrary beveled 2D polygon extrusion (`points`, `depth`, `bevelSize`, `bevelThickness`, `centerZ`).
23. **`custom_lathe`** — Turned `[radius, y]` profile (`segments >= 3`, `flatShaded: true` for crisp faceted prisms/boulders/spikes, `false` for smooth shafts/horns, `uvMode: 'box' | 'lathe'` — use `'lathe'` with a pure sloped profile for radial planks & concentric stripes on conical roofs/domes!).
24. **`glb_mesh`** — External `.glb`/`.gltf` accent uploaded to `/api/buildings/<slug>/assets/<file>.glb` (`targetHeight`, `centerBottom`).
25. **`energy_vfx`** — Procedural animated VFX (`style: 'lightning_ring' | 'lightning_arcs' | 'plasma_aura'`, `radius`, `outerRadius`, `height`, `boltCount`, `branches`, `thickness`, `color`, `coreColor`, `glowOpacity`, `lightIntensity`, `sparkCount`, `animate`, `seed`). Non-shadow-casting (`isVfx: true`), 24 FPS crackling animation with pause & frame selector (`0–47`) for exact alpha difference-matting PNG export.
26. **`tapered_curve`** — Single seamless smoothly tapered 3D tube along `CatmullRomCurve3(points)` (`radiusStart`, `radiusEnd`, `radiusMid?`, `profile?`, `tubularSegments`, `radialSegments`, `baseColor?`, `tipColor?` smooth vertex-color gradient). Ideal for horns, tusks, curved rafters, bent spires, tree boughs, and hanging banners with ZERO segment seams.

### Organic Architectural Deformations (`defaultDeform` & `element.deform`)
- **Whole-building `defaultDeform`** (`taper`, `flare`, `bulge`, `sag`, `bendX`, `bendZ`, `leanX`, `leanZ`, `twist`, `jitter`, `yStart: 0.12`, `seed`): applies a continuous Space Warp across the entire building in local space so walls, windows, roofs, rafters, shields, and chains curve together with **zero cracked seams** while keeping the foundation locked to `Y = 0` and the `W × D` grid.
- **Per-element `deform`**: applies the same deformation field (with automatic `subdivideLongEdges` and Jacobian normal transform) inside any single element's group (e.g., billowing banners, sagging timber lintels, flared roofs).
- **Hand-Paint Modes (`handPaintStyle`)**: `'combo'` (default: gouache brush strokes + cross-hatching & hand-drawn halftone in joints/shadows), `'brush'`, `'hatch'`, or `'halftone'` — settable globally in `defaultLighting.handPaintStyle` or per-slot/per-element in `defaultMaterialOverrides`.

---

## 6. One-Pass Multi-View Verification & Export Loop (MCP)

1. **Inspect schema if needed:** Call `get_building_schema`.
2. **Generate & bind textures (optional):** Run `scripts/generate-handpaint-textures.py` (or call `apply_texture` for custom PNG/JPEG art) and wire `defaultMaterialOverrides` inside `blueprint.json`.
3. **Compile & push:** Run `scripts/generate-<slug>.mjs` and push via `create_or_update_building({ blueprint })` (preserves user overrides cleanly).
4. **Batch multi-view check (works live OR 100% headless!):** Call `capture_views({ slug, resolution: 512, views: ["front","rear","left","right","top","trimetric_25_50"], transparent: true })` in **one** MCP call. If the Studio browser tab is not running, the MCP server automatically launches an ephemeral headless Edge/Chrome renderer and closes it cleanly after idle timeout (no manual console startup needed!).
   - When working from a turnaround sheet, run `python scripts/compare-views.py buildings/<slug>/reference-views <render_dir> exports/<slug>_compare.png` and inspect the single 5-view overlay sheet with `read_file`.
   - When working from a single photo/concept, inspect `trimetric_25_50` + `front` + `top` for contacts, silhouette, lighting, crystals/gold, and foliage density.
5. **Apply all fixes in one batch** (via generator script or `patch_elements`), re-capture once, and test `detailLevel: 50` and `detailLevel: 15` via `set_studio_params` if needed.
6. **Non-destructive copy & production export:**
   - Use `bake_building_copy` whenever baking edits/rotation into a new building (never mutates the original).
   - Call `export_png({ slug, resolution: 1024, includeGroundShadow: true, framing: "autofit", marginRatio: 0.08, enforceLockedAngle: true })` (supports `512`, `1024`, `2048` and optional `cameraPreset: "isometric"`).
