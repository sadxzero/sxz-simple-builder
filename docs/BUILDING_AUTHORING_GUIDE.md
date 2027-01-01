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

### Stage 0 — Measure & Plan Before Writing Geometry (Pure Node.js, 0 Python)
1. **Run automated reference metrology (zero-dependency Node.js):**
   - Turnaround sheet: `node scripts/crop-reference-sheet.mjs <ref> buildings/<slug>/reference-views --footprint 5.0` followed by `node scripts/analyze-reference.mjs buildings/<slug>/reference-views --footprint 5.0` (or `runtime\node.exe app\crop-reference-sheet.cjs` / `app\analyze-reference.cjs` in portable).
   - Single 3/4 concept art: `node scripts/analyze-reference.mjs <ref> --mode single --out buildings/<slug>/reference-views --footprint 5.0`.
   - Generates `analysis_sheet.png` (tiers, slopes, relief normals, Lab K-Means++ palette strip) + `analysis.json` including a ready-to-use Z-up **`sculta_spec`** block.
2. **Inspect reference & `analysis_sheet.png` at high resolution (`read_file`):** Verify integer grid footprint `W × D`, H/W ratio, foundation type (`ground` vs `floating_rim`), roof grammar, wall geometry, and ornament tier.
3. Record a compact coordinate & material table in `buildings/<slug>/reference-analysis.md` (plan `(x, z)`, elevation `dy` ranges, topology checks, palette hexes, 3-layer material plan).
4. **Stage-4 quantitative diff (`scripts/compare-views.mjs`):** After capturing views, run `node scripts/compare-views.mjs <ref_dir> <render_dir> exports/<slug>_compare.png --json-out exports/<slug>_compare.json` (or `--single-ref <ref_img> <render_img> <out_png>` for single-image concept art) to get Silhouette IoU, internal Edge Alignment %, per-zone CIE Lab Delta-E (`roof`/`wall`/`plinth`), and prioritized `actionable_hints`.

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

### 3-Layer Independent Material Architecture (`colorLayer`, `pbrLayer`, `stylizedLayer`)
Every material override (`defaultMaterialOverrides` on a slot, group override, or element override) composes **3 strictly independent, toggleable layers** inherited sparsely along `Slot → Category → Subgroup → Element`:
1. **Layer 1 — Color & Gradient (`colorLayer`):** `{ enabled, color, fillMode: "solid" | "vertical_gradient" | "radial_gradient", gradientTopColor, gradientBottomColor, gradientBias, gradientContrast, roughness, metalness }`. Untextured materials render cleanly matte with zero forced noise; disabling `colorLayer` leaves albedo neutral `#ffffff` so Layer 2 PBR textures show unadulterated.
2. **Layer 2 — Auto-PBR Texture (`pbrLayer`):** `{ enabled, blendMode: "replace" | "multiply", tintStrength (0..1), texture: { url, repeat, offset, rotation, normalStrength, normalInvertY, roughnessLevel, roughnessContrast, aoStrength, bumpScale } }`. Off-thread Web Worker synthesis (`Normal + Roughness + AO + Height`); `replace` renders pure texture albedo, `multiply` tints toward Layer 1 by `tintStrength`.
3. **Layer 3 — Stylized Shader (`stylizedLayer`):** `{ enabled, handPaintStrength, handPaintStyle ("combo"|"brush"|"hatch"|"halftone"), proceduralSurface ("none"|"wood_grain"|"stone_moss"|"plaster_stucco"|"bark"|"shingle_grain"), surfaceScale, surfaceStrength, edgeWear, topCover, topCoverColor, heightGradient, brushNormalStrength, brushNormalScale, brushFacets, translucency, emissiveGlowIntensity (0..4), emissiveGlowColor, foliageHueRange (0..0.25), foliageSatRange (0..0.5), foliageValRange (0..0.5), foliageCrownGradient (0..1) }`.
   - **Single Hand-Paint Source:** Hand-Paint strength & style live solely inside `stylizedLayer` (never double-multiplied with global Lighting controls).
   - **Foliage HSV Tone Range:** On `foliage` and `grass` slots (plus `foliage_scatter` GPU instances), `aLeafSeed` drives per-leaf/per-cluster HSV variation and crown vertical light gradient when `stylizedLayer.enabled = true`.
   - **HDR Emissive Glow:** Set `emissiveGlowIntensity > 0` (and optional `emissiveGlowColor`) on any material to feed the selective bloom pass.

### Artistic Terminator & Alpha-Safe Selective Bloom (`defaultLighting`)
- **Artistic Terminator:** `terminatorSharpness` (`0..1`, default `0.35`), `terminatorShift` (`-0.5..0.5`, default `0`), `terminatorWarmth` (`0..1`, default `0.45`), `terminatorColor` (`#e8783a`), and grazing `rimIntensity` (`0..1.5`, default `0.28`) carve a crisp warm-scattered terminator ridge and cool-tinted shadow core across stylized silhouettes.
- **Alpha-Safe Selective Bloom:** `bloomEnabled` (`true`), `bloomThreshold` (`0.92`), `bloomStrength` (`0.45`), and `bloomRadius` (`1.0`). Runs a half-res 4-tap depth-masked Dual Kawase Blur pyramid that never blooms light viewports and composites cleanly into straight-alpha PNG exports (`alpha === 0` sky, zero dark/white fringe).

### Binding Seamless Hand-Paint Auto-PBR Textures (`defaultMaterialOverrides`)
Instead of leaving rich architectural surfaces flat, generate seamless 512×512 hand-painted PNG textures using the zero-dependency Node.js generator and bind them directly in `blueprint.json` via `defaultMaterialOverrides`:
```powershell
node scripts/generate-textures.mjs --out buildings/<slug>/textures --preset medieval --size 512 --seed 42
```
*(In the portable package: `.\runtime\node.exe app\generate-textures.cjs --out buildings\<slug>\textures --preset medieval`.)*
Generated seamless textures ready for Auto-PBR (`Normal + Roughness + AO + Height` auto-synthesized on load):
- `ashlar_stone.png` — neutral carved stone blocks + mortar grooves (bind to `wall` / `stone`; multiplies cleanly with any `colorOverride`!).
- `cliff_rock.png` — angular Voronoi fractured cliff rock with dark umber crevices (ideal for `floating_rock_island` on a dedicated slot such as `accent`).
- `gold_filigree.png` — luminous embossed golden arabesque scroll & pearl band (`metalness: 0.46` so gold gleams richly without turning dark bronze).
- `painted_dome.png` — neutral velvety gouache brushwork (bind to `roof`; tints cleanly to plum, lavender, cobalt, terracotta, emerald).
- `stylized_turf.png` — neutral-bright painterly meadow grass (bind to `grass`).

Example 3-layer `defaultMaterialOverrides` block inside `blueprint.json` (shipped automatically in portable builds and editable/resettable per parameter in the Studio Materials tab):
```json
"defaultMaterialOverrides": {
  "wall": {
    "pbrLayer": {
      "enabled": true,
      "blendMode": "multiply",
      "tintStrength": 1.0,
      "texture": {
        "url": "/api/buildings/<slug>/textures/ashlar_stone.png",
        "repeat": [1.35, 1.35],
        "normalStrength": 1.45,
        "roughnessLevel": 0.86,
        "aoStrength": 1.1,
        "bumpScale": 0.022
      }
    },
    "stylizedLayer": {
      "enabled": true,
      "handPaintStrength": 0.58,
      "handPaintStyle": "combo"
    }
  }
}
```
> **Important:** Because `pbrLayer` (`blendMode: "multiply"`) blends neutral slot textures with Layer 1 `color` / element `colorOverride`, ONE neutral texture on `wall` or `roof` works cleanly across multiple differently-colored wings and domes!

---

## 4. Detail Level (`0–100%`), Studio Selection & Zero-Lag Architecture

- **Category defaults:** `structure: 0`, `opening: 0`, `foliage: 25`, `support: 45`, `trim: 55`, `prop: 65`.
- **Automatic opening consolidation (`3 → 2 → 1`):** `facade_wall` (`openings`/`doors`) and `round_tower` (`windowRows`) automatically merge multiple narrow openings into fewer bolder iconic openings as Detail decreases (customizable via `detailVariants`).
- **O(1) micro-detail toggles:** 3D leaf-cluster particles (`subMinDetail: 30`), grass blade tufts (`subMinDetail: 25`), filigree bosses (`30`), gold dentils (`35`), battlements (`35`), and crystal prongs (`25`) toggle `.visible` in `< 2ms` with zero geometry rebuilds.
- **Studio Selection, Multi-Group & Hotkeys:**
  - **Viewport Multi-Select:** **`Ctrl + Left Click`** (`Cmd + Left Click`) toggles individual meshes in the 3D viewport (consistent with the Outliner). Normal click drills down `Category → Subgroup → Element`; `Alt + Left Click` jumps straight to the clicked element.
  - **Outliner Selection & Super-Groups:** `Ctrl + Click` toggles elements or groups; `Shift + Click` selects a contiguous visible range. Selecting 2+ groups (including auto-category groups) and pressing **`Ctrl + G`** merges them into a higher-level **super-group** with zero-drift matrix composition.
  - **Duplicate & Hover:** **`Ctrl + J`** (alongside `Ctrl + D`) duplicates selected elements, groups, or nested group hierarchies in place; hovering in 3D or the Outliner displays a crisp Fresnel rim highlight + floating cursor tooltip (name, parent group, material swatch).

---

## 5. All 37 Parametric Generator Recipes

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

### Foliage, Landscaping & Natural Terrain (With 3D Leaf-Cluster & Grass-Blade Particles!)
> **Procedural Foliage Rule (Mandatory):** ALL vegetation (trees, bushes, grass, flowers, vines) MUST be authored exclusively with procedural foliage generators (`foliage_scatter` / MCP `scatter_foliage` for landscaping around buildings; `stylized_tree`, `stylized_bush`, `flower_bed`, and `arch_detail` with `variant: "ivy_vine"` for hero courtyard plants) — **NEVER** static primitives (`custom_lathe`, `polygon_mesh`, `prop`). Avoid hardcoding `canopyTipColor`/`canopyShadowColor` unless a specific seasonal accent is required; drive tonal variation through Layer 3 `foliageHueRange`/`foliageCrownGradient` so all vegetation responds uniformly to scene-wide styling.

18. **`stylized_tree`** — Curved root-flared trunk + velvety radially-shaded inner canopy + **3D stylized diamond leaf-cluster particles** (`leafParticles: true`, `leafDensity: 1.0`, `aLeafSeed` HSV tone variation) + root collar grass tufts (`grassTufts: true`). Supports `shape: "round" | "layered" | "cypress" | "branching"` (`branchCount`, `branchSpread`, `rootCount`, `hangingVines`).
19. **`stylized_bush`** — Multi-lobed shrub cushion + **3D cupped leaf-cluster sprigs** (`leafParticles: true`, `leafDensity: 1.0`), optional `flowers`, and base grass tufts (`grassTufts: true`).
20. **`flower_bed`** — Beveled planter curb, soil bed, leafy cushion, **3D grass blades** (`grassTufts: true`), and colorful blossoms with gold centers.
21. **`foliage_scatter`** — GPU-instanced procedural landscaping around the building footprint (`<= 7` `InstancedMesh` draw calls) with Poisson-disc spacing, clustered groves, wall-hugging perimeter bands, automatic ground-level exclusion boxes, and per-instance HSV tone variation:
    ```json
    { "id": "landscaping", "name": "Around-Building Flora", "type": "foliage_scatter", "category": "foliage", "position": [0, 0, 0],
      "params": { "seed": 42, "density": 1.0, "grassDensity": 1.0, "bushDensity": 0.8, "treeDensity": 0.6, "flowerDensity": 0.7, "innerMargin": 0.12, "outerRadius": 2.6, "clustering": 0.55, "hugWalls": true, "treeShapes": ["round", "layered", "cypress"] } }
    ```
22. **`water_surface`** — Single-pass stylized GLSL water (`shape: "pond" | "pool" | "waterfall"`, `width`, `depth`, `height`, `radius`, `shallowColor`, `deepColor`, `foamColor`, `opacity`, `foamWidth`, `waveScale`, `waveSpeed`, `causticsStrength`, `sparkleStrength`), with Voronoi caustics, top-to-bottom waterfall flow, batched `InstancedMesh` splash puffs, and 24 FPS timeline sync.
23. **`organic_timber`** — Hand-hewn stylized timberwork (`variant: "beam" | "truss" | "plank_deck" | "bridge_stairs"`, `length`, `width`, `depth`, `thickness`, `height`, `archHeight`, `warp`, `plankCount`, `stepCount`, `handrails`, `seed`).
24. **`layered_rock`** — Grounded stratified boulders, clusters, and cliff ledges (`variant: "boulder" | "cluster" | "cliff_ledge"`, `width`, `depth`, `height`, `layers`, `rockCount`, `cragginess`, `mossCap`, `mossColor`, `grassTufts`, `rockColor`, `creviceColor`, `seed`).

### Props, Fine Details, Curves, Polygons & VFX
25. **`prop`** — `chimney`, `finial_cross`, `finial_spire`, `lamp`, `planter`, `banner`, `fence`, `crate`, `barrel`, `bench`.
26. **`custom_extrude`** — Arbitrary beveled 2D polygon extrusion (`points`, `depth`, `bevelSize`, `bevelThickness`, `centerZ`).
27. **`custom_lathe`** — Turned `[radius, y]` profile (`segments >= 3`, `flatShaded: true` for crisp faceted prisms/boulders/spikes, `false` for smooth shafts/horns, `uvMode: 'box' | 'lathe'` — use `'lathe'` with a pure sloped profile for radial planks & concentric stripes on conical roofs/domes!).
28. **`glb_mesh`** — External `.glb`/`.gltf` module uploaded to `/api/buildings/<slug>/assets/<file>.glb` (`targetHeight`, `centerBottom`, `materialMappingMode: 'auto' | 'explicit' | 'preserve'`, `materialSlotMap`, `autoBoxUV`, `uvScale`, and native **`lods: [{ maxDetail, url }]`** driven by `detailLevel` `0..100%`). Preferred target for the `Sculta → Node GLB Pipeline → sxz` modular pipeline (see Section 7).
29. **`energy_vfx`** — Procedural animated VFX (`style: 'lightning_ring' | 'lightning_arcs' | 'plasma_aura'`, `radius`, `outerRadius`, `height`, `boltCount`, `branches`, `thickness`, `color`, `coreColor`, `glowOpacity`, `lightIntensity`, `sparkCount`, `animate`, `seed`). Non-shadow-casting (`isVfx: true`), 24 FPS crackling animation with pause & frame selector (`0–47`) for exact alpha difference-matting PNG export.
30. **`tapered_curve`** — Single seamless smoothly tapered 3D tube along `CatmullRomCurve3(points)` (`radiusStart`, `radiusEnd`, `radiusMid?`, `profile?`, `tubularSegments`, `radialSegments`, `baseColor?`, `tipColor?` smooth vertex-color gradient). Ideal for horns, tusks, curved rafters, bent spires, tree boughs, and hanging banners with ZERO segment seams.
31. **`light_glow`** — Volumetric Fresnel glow halo & optional live `PointLight` feeding selective HDR bloom (`style: "orb" | "lantern_halo" | "window_beam" | "crystal_aura"`, `color`, `coreColor`, `radius`, `intensity`, `haloOpacity`, `pulseSpeed`, `pulseAmount`, `castPointLight`, `lightIntensity`, `lightDistance`).
32. **`particle_vfx`** — Single-draw-call GPU-instanced billboard particles (`style: "fireflies" | "chimney_smoke" | "falling_leaves" | "embers" | "magic_dust" | "sparkles"`, `count`, `areaRadius`, `areaHeight`, `size`, `speed`, `color`, `secondaryColor`, `opacity`, `windX`, `windZ`, `seed`), synced to 24 FPS playback & alpha export.
33. **`chamfer_block`** — Parametric beveled/tapered/sloped/bent block (`width`, `height`, `depth`, `taperTopX`, `taperTopZ`, `slopeTopX`, `slopeTopZ`, `bevelSize`, `bevelStyle: "chamfer" | "smooth"`, `bendAngle`, `bendAxis: "x" | "y" | "z"`, `subdivisions`) grounded cleanly at `Y = 0`.
34. **`profile_sweep`** — Sweeps architectural cross-sections (`profilePreset: "bevel_rect" | "cornice" | "arch_rib" | "molding" | "octagon" | "custom"`, `customProfile`, `profileWidth`, `profileHeight`, `scaleStart`, `scaleMid`, `scaleEnd`, `twist`, `closed`, `tubularSegments`) along open or closed 3D splines with twist-free parallel transport frames.
35. **`arch_detail`** — 8 stylized fine architectural details (`variant: "corbel" | "shutter" | "awning" | "wall_lantern" | "quoin_column" | "roof_crest" | "catenary_chain" | "ivy_vine"`, `width`, `height`, `depth`, `count`, `sag`, `glowing`, `seed`).
36. **`polygon_mesh`** — Arbitrary indexed 3D polygon mesh (`vertices: [[x,y,z], ...]`, `faces: [[i0,i1,i2,...], ...]`, `creaseAngle`, `edgeBevel`, `faceSlots?`, `uvMode: "box" | "planar"`) supporting convex/concave N-gons, crease-angle normal splitting, and per-face material slots.
37. **`loft_mesh`** — Multi-section 3D loft blending arbitrary 2D cross-section rings (`sections: [{ y, points, scale?, rotationY?, offsetX?, offsetZ? }, ...]`, `capBottom`, `capTop`, `flatShaded`) with automatic arc-length resampling & twist minimization.

### Organic Architectural Deformations (`defaultDeform` & `element.deform`)
- **Whole-building `defaultDeform`** (`taper`, `flare`, `bulge`, `sag`, `bendX`, `bendZ`, `leanX`, `leanZ`, `twist`, `jitter`, `yStart: 0.12`, `seed`): applies a continuous Space Warp across the entire building in local space so walls, windows, roofs, rafters, shields, and chains curve together with **zero cracked seams** while keeping the foundation locked to `Y = 0` and the `W × D` grid.
- **Per-element `deform`**: applies the same deformation field (with automatic `subdivideLongEdges` and Jacobian normal transform) inside any single element's group (e.g., billowing banners, sagging timber lintels, flared roofs).
- **Hand-Paint Modes (`stylizedLayer.handPaintStyle`)**: `'combo'` (default: gouache brush strokes + cross-hatching & hand-drawn halftone in joints/shadows), `'brush'`, `'hatch'`, or `'halftone'` — settable inside `stylizedLayer` per slot, group, or element.

---

## 6. All 15 MCP Tools & One-Pass Multi-View Verification Loop

### Available MCP Tools (`mcp-server/index.ts`, v0.7.0)
| Category | Tool | Purpose |
|---|---|---|
| **Inspect** | `list_buildings` | List all buildings + live Bridge connection status |
| **Inspect** | `get_building_schema` | Full contract: camera, all 37 generators, 3-layer materials, terminator/bloom, `foliage_scatter` |
| **Inspect** | `get_active_scene` | Read `blueprint`, `studioState`, `mergedElements`, `effectiveGroups`, reactive `usedMaterialSlots` |
| **Author** | `create_or_update_building` | Validate & save complete `blueprint.json` (preserves user overrides) |
| **Author** | `patch_elements` | Incremental `add` / `update` / `remove` on `blueprint.json` |
| **Author** | `build_polygon_mesh` | Build beveled/tapered/sloped/concave `polygon_mesh` directly from `contour2D` (or explicit `vertices`/`faces`/`faceSlots`, or `extrudeTop`) |
| **Author** | `scatter_foliage` | Upsert, randomize seed, bake into editable elements, or remove GPU-instanced `foliage_scatter` around the building (`<= 7` draw calls) |
| **Style** | `set_material_layers` | Independently toggle/edit `colorLayer`, `pbrLayer`, `stylizedLayer` (foliage HSV tone range, HDR glow, single Hand-Paint, triplanar surfaces, moss), reassign `materialSlot`, or persist to `blueprint.json` |
| **Style** | `apply_texture` | Upload PNG/JPEG/WebP and bind to Layer 2 (`pbrLayer`, `multiply`/`replace`, Auto-PBR) on a `materialSlot`, `element`, or `group` |
| **Style** | `set_studio_params` | Live `detailLevel`, terminator & bloom `lighting`, `materialLabels`, `vfxPaused`/`vfxFrame`, `cameraPreset`, `buildingRotationY` |
| **Organize** | `manage_groups` | `list`, `create`, `merge_groups` (super-groups), `rename`, `transform`, `set_visibility`, `set_material_slot`, `duplicate`, `ungroup` |
| **Export** | `bake_building_copy` | Non-destructive baked copy (never mutates original `blueprint.json`) |
| **Export** | `capture_preview` | Single-view PNG preview (live or automatic headless Edge/Chrome) |
| **Export** | `capture_views` | Batch 6-view turnaround capture in one call |
| **Export** | `export_png` | Production `512`/`1024`/`2048` straight-alpha PNG with soft ground shadow & alpha-safe `SelectiveBloomPass` |

### Recommended Verification Loop
1. **Inspect schema if needed:** Call `get_building_schema` (and `get_active_scene` to check `usedMaterialSlots` & `effectiveGroups`).
2. **Generate & bind textures (optional):** Run `node scripts/generate-textures.mjs --out buildings/<slug>/textures` (or call `apply_texture` for custom PNG/JPEG art) and configure 3-layer materials via `defaultMaterialOverrides` or `set_material_layers`.
3. **Compile & push:** Run `scripts/generate-<slug>.mjs` and push via `create_or_update_building({ blueprint })`, optionally adding custom polygon contours (`build_polygon_mesh`) and procedural landscaping (`scatter_foliage`).
4. **Batch multi-view check (works live OR 100% headless!):** Lock animated VFX (`set_studio_params({ slug, vfxPaused: true, vfxFrame: 8 })`), then call `capture_views({ slug, resolution: 512, views: ["front","rear","left","right","top","trimetric_25_50"], transparent: true })` in **one** MCP call and inspect `trimetric_25_50` + `front` + `top` via `read_file` for contacts, silhouette, terminator lighting, bloom/crystals/gold, and foliage density.
5. **Apply all fixes in one batch** (via generator script, `patch_elements`, `set_material_layers`, `scatter_foliage`, or `manage_groups`), re-capture once, and test `detailLevel: 50` and `detailLevel: 15` via `set_studio_params` if needed.
6. **Non-destructive copy & production export:**
   - Use `bake_building_copy` whenever baking edits/rotation into a new building (never mutates the original).
   - Call `export_png({ slug, resolution: 1024, includeGroundShadow: true, framing: "autofit", marginRatio: 0.08, enforceLockedAngle: true })` (supports `512`, `1024`, `2048` and optional `cameraPreset: "isometric"`). For custom hero/close-up angles, call `set_studio_params({ slug, camera: { locked: false, position, target, zoom } })` followed by `export_png({ enforceLockedAngle: false, framing: "autofit" | "viewport" })`.

---

## 7. Recommended Production Pipeline: `Sculta → Node GLB Pipeline → sxz` (Zero Python)

For complex buildings, multi-part props, curved roofs, beveled armor/stonework, and boolean-carved openings, author geometry in **Sculta (`0.6.0`, MIT)**, optimize/split/QA/LOD with our zero-dependency **`scripts/glb-pipeline.mjs`** (pure Node.js, also bundled as `app/glb-pipeline.cjs` inside `portable/`), and style/assemble with **`sxz`**'s 3-layer PBR, lighting, foliage, and VFX:

### Coordinate & Material Contract
- **Axes:** Sculta is Z-up; glTF export maps Sculta `(x, y, z)` → `sxz` `(x, z, -y)` (`+X` Right, `-Y` Front/`+Z`, `+Z` Up/`+Y`).
- **Materials:** Prefix Sculta `mat("...")` names with `wall_`, `roof_`, `trim_`, `stone_`, `wood_`, `gold_`, `accent_`, `glass_`, `crystal_` so `glb_mesh` (`materialMappingMode: 'auto'`) maps them into `sxz`'s reactive 3-layer Material Slots. Add `decal`/`text`/`logo`/`badge` to fine 3D lettering material names to protect them from LOD decimation.
- **Symmetry:** Use `scale(1, -1, 1)` instead of `mirror(y)` on off-axis parts to avoid disconnected multi-shell warnings (`FLOATING_SHELL`).

### End-to-End Commands (Windows PowerShell 5.1 — 0 Python!)
```powershell
# 1. Model & visually inspect in Sculta (15–150 ms per pass, strict watertight validation)
.\tools\sculta\sculta.exe eval --strict --critique --profile visual --scene --render exports\<slug>_quad.png --view quad --size 1024 --out exports\<slug>_raw.glb sculta\<slug>.sculta

# 2. Split into Outliner modules + batch draw calls + watertight/contact QA + native QEM LOD1/LOD2
node scripts/glb-pipeline.mjs exports\<slug>_raw.glb buildings\<slug>\assets --spec sculta\<slug>-modules.json --url-prefix /api/buildings/<slug>/assets --manifest sculta\<slug>-manifest.json --qa-out sculta\<slug>-qa.json --crease-angle 45
```

- **Portable zero-install mode:** Run `.\runtime\node.exe app\glb-pipeline.cjs ...` directly inside `portable\sxz-simple-builder-portable\` — zero external Node/Python installation required!
- **Module spec (`sculta/<slug>-modules.json`):** JSON array of `{ id, name, groupId, category, minDetail, materialSlot, prefixes, protectLod? }` covering 100% of Sculta `group(...)` paths.
- **Multi-LOD `glb_mesh` entry:** Copy `position`, `filename`, and `lods` (`[{ maxDetail: 65, url }, { maxDetail: 30, url }]`) from `sculta/<slug>-manifest.json` into `buildings/<slug>/blueprint.json` with `centerBottom: false`, `materialMappingMode: "auto"`, `autoBoxUV: true`. Combine with native `sxz` `foliage_scatter`, `ivy_scatter`, `stylized_tree`, `water_surface`, `light_glow`, and `particle_vfx`.
