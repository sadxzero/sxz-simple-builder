# 3D Stylized Mobile-Game Building Showcase & Constructor Engine — Design Specification

**Date:** 2026-12-22
**Status:** Draft (pending user approval)
**Workspace:** `<path-to-repo>`

---

## 1. Intent & Why This Exists

This project is a **reusable, conveyor-belt 3D building showcase-constructor engine with native MCP / agentic integration** for producing stylized casual mobile-game buildings at scale.

### End-to-End Production Workflow
1. The user supplies a reference image or description of a new building (e.g., a real-world photo like Neuschwanstein Castle or a concept sketch) to an AI agent.
2. The AI agent translates the reference into a declarative **Building Blueprint (JSON)** built on the engine's parametric stylized architectural library—strictly following the game's grid, camera angle, visual style, and detail-tier rules—and sends it directly into the running engine via its local **MCP server** (or saves it to `buildings/<slug>/blueprint.json` with live reload).
3. The building renders immediately in the browser viewport at the strictly locked 25°/50° trimetric camera angle.
4. The user acts as art director / constructor inside the engine:
   - Selects, moves, scales, rotates, duplicates, or deletes individual architectural & environment elements.
   - Scrubs the **Detail Level slider** to simplify or enrich the building (including collapsing groups of small openings into fewer larger iconic openings, and toggling supports, decor, and foliage).
   - Applies custom PNG/JPEG textures to individual parts with automatic client-side PBR map generation (Normal, Roughness, AO/Cavity, Height).
   - Moves the primary light source and adjusts studio lighting, shadows, and ambient occlusion.
   - Optionally unlocks the camera to inspect the model from any angle, then snaps back to the exact locked angle.
   - Saves tweaks back into the building's blueprint so the AI agent can read and iterate on the user's edited state.
5. The user exports a crisp **1:1 transparent PNG** (`512`, `1024`, or `2048` px), which goes to game artists for light, targeted final polish.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Exact Trimetric Camera & Grid:** Pure 3D orthographic projection locked to `ракурс.png` and `сетка.png` (front-right corner nearest, main facade up-left at 25°, right wall up-right at 50°, strictly vertical verticals), with toggleable grid, unlockable free orbit, and drift-free reset.
- **High-Craft Stylized Geometry Without Blender:** Self-contained browser engine (no external DCC tools in the pipeline) powered by a parametric stylized architectural geometry kit capable of achieving the visual bar of the user's target reference (chunky beveled masonry, real 3D recessed arched windows/doors with frames and mullions, crenellated towers with corbels and layered shingled spires, stepped gables, dormers, sculpted multi-lobed stylized foliage).
- **Casual Hand-Paint Studio Shading & Lighting:** Real-time screen-space ambient occlusion (`N8AO`), warm sunlight + cool lavender shadow bounce, soft cast shadows, stylized hand-painted tonal variation, and `AgX` tone mapping—interactive in real time with draggable sun direction and full parameter sliders.
- **Parametric Detail Level Slider (`0–100%`):** Simultaneously controls visibility of secondary elements (decor, supports/buttresses, small props, vegetation) AND parametrically simplifies/enlarges grouped openings (e.g., 3 small windows → 2 medium → 1 large chunky window).
- **Constructor Capabilities:** Select, drag/move (with optional grid snap), scale, rotate, duplicate, delete, undo/redo, plus adding quick props or external `.glb` parts.
- **Custom Texture + Auto-PBR Maps:** Per-element or per-material-slot PNG/JPEG upload that automatically generates Normal, Roughness, AO/Cavity, and Height maps with interactive controls.
- **1:1 Alpha PNG Export:** Clean `512×512`, `1024×1024`, and `2048×2048` transparent PNG export with optional soft ground shadow rendered cleanly into alpha.
- **First-Class MCP & Agent Workflow:** Local MCP server + live WebSocket sync + validated declarative blueprint schema + reusable agent authoring guide so future buildings are produced rapidly on a conveyor belt.
- **Benchmark Starter Building:** Neuschwanstein Castle (from the user's autumn photo reference, styled to the target casual game render bar) built purely via the declarative blueprint system—zero castle-specific hardcoding inside the engine.

### Non-Goals
- No Blender, Maya, Unity, or external 3D DCC runtime dependency.
- No polygon/vertex mesh sculpting or 3D brush texture painting inside the browser.
- No game-engine atlas packing, fixed multi-building pixel-per-tile runtime export rules, or animation/rigging (artists handle targeted post-export polish).
- No multi-user cloud storage, authentication, or remote hosting (100% local studio tool).

### Anti-Goals (Failure Conditions)
- **Blocky "Screen 1" geometry:** Sharp unbeveled boxes, flat glowing stickers pasted onto walls instead of real recessed windows, smooth bare cones/cylinders, noisy lumpy low-poly spheres for trees.
- **Harsh vanilla Three.js lighting:** Flat shadows, muddy black ambient occlusion, plastic specular highlights, no warm/cool stylized color bounce.
- **One-shot hardcoded showcase:** Any building-specific geometry logic baked into the renderer instead of expressed cleanly in a reusable blueprint + parametric component kit.
- **Destructive edits:** Moving the Detail Level slider or re-syncing via MCP wiping out the user's manual element transforms, deletions, or custom textures.
- **Camera drift:** Unlocking and returning to the locked angle producing even slight angular error relative to 25° / 50° / vertical.

---

## 3. Camera, Projection & Grid Mathematics

### Coordinate System (Right-Handed, Y-Up)
- `+Y` = Vertical up (projects strictly vertically on screen: screen Δx = 0).
- Ground plane = `XZ` (`Y = 0`).
- 1 grid cell = `1.0` world unit (builder's call, matching standard architectural proportioning; buildings specify integer `footprint: { width, depth }` cells centered around the origin).
- Main facade runs along the `X` axis facing `+Z`; from the nearest corner `(+W/2, 0, +D/2)`, the facade edge runs along `-X` (up-left on screen at **25.00°**).
- Right wall runs along the `Z` axis facing `+X`; from the nearest corner `(+W/2, 0, +D/2)`, the right wall edge runs along `-Z` (up-right on screen at **50.00°**).

### Exact Trimetric Orthographic Camera
Because $\tan(25^\circ)\cdot\tan(50^\circ) \approx 0.555724 < 1$, an **exact, distortion-free 3D orthographic camera** produces the exact angles of `ракурс.png` with strictly vertical verticals:
- Elevation above `XZ` plane:
  $$\phi = \arcsin\!\left(\sqrt{\tan 25^\circ \cdot \tan 50^\circ}\right) \approx 48.20016^\circ \quad (\sin\phi \approx 0.745469,\ \cos\phi \approx 0.666540)$$
- Azimuth from `+Z` toward `+X`:
  $$\psi = \arctan\!\left(\frac{\tan 25^\circ}{\sin\phi}\right) \approx 32.02735^\circ$$
- Unit camera direction vector from target:
  $$\hat{v} = (\cos\phi\sin\psi,\ \sin\phi,\ \cos\phi\cos\psi) \approx (0.353495,\ 0.745469,\ 0.565088)$$
- Camera `up = (0, 1, 0)`. Camera sits at `target + distance * v` (`distance = 100`, near `0.1`, far `500`) with orthographic frustum scaled by zoom.

### Camera Lock & Controls
- **Locked Mode (default):** Rotation/orbit is strictly disabled. Scroll zooms orthographic frustum; right/middle-drag (or space+drag) pans strictly within the view plane for framing comfort.
- **Unlocked Mode:** Toggle button enables full `OrbitControls` rotation to inspect back walls, roofs, and recesses.
- **Reset to Locked Angle:** Single click (and automatically available when re-locking) restores the exact $(\phi, \psi)$ locked vector and centers framing cleanly.

### Reference Grid
- Rendered on `Y = 0` aligned to `1.0`-unit cells matching `сетка.png`, with subtle extended ground grid lines and a highlighted crisp border around the building's declared `width × depth` footprint.
- Toggleable via toolbar button and hotkey (`G`). Always excluded from PNG exports.
- *(Builder's call)* Pure undistorted square `1.0 × 1.0` cells in 3D project to exact 25°/50° lines (with ~1.134:1 projected side ratio, ensuring circular towers remain true undistorted circles when unlocked and orbited).

---

## 4. Architecture & Tech Stack *(Builder's Call)*

A single self-contained Node.js / TypeScript repository with two tightly coupled local packages/entry points:

```
3D/
├── package.json
├── vite.config.ts
├── docs/
│   ├── superpowers/specs/2026-12-22-building-showcase-engine-design.md
│   └── BUILDING_AUTHORING_GUIDE.md   # Playbook for AI agents generating new buildings
├── buildings/
│   └── neuschwanstein/
│       ├── blueprint.json            # AI/declarative architectural blueprint (safe to regenerate)
│       ├── studio-state.json         # User constructor overrides, custom textures, lighting, detailLevel
│       └── textures/                 # Uploaded custom PNG/JPEG textures for this building
├── exports/                          # PNG exports triggered from MCP (or copied on request)
├── server/
│   ├── index.ts                      # Local Studio Bridge API (Express + WebSocket)
│   └── storage.ts                    # Blueprint JSON validation, file watch & texture storage
├── mcp-server/
│   └── index.ts                      # Local MCP server (stdio via @modelcontextprotocol/sdk)
└── src/
    ├── main.tsx
    ├── App.tsx
    ├── types/
    │   └── blueprint.ts              # Zod-validated schema for BuildingBlueprint & elements
    ├── store/
    │   └── studioStore.ts            # Zustand state + Undo/Redo history + WS sync
    ├── engine/
    │   ├── SceneManager.ts           # Three.js WebGL2, N8AO, AgX, shadow catcher, exporter
    │   ├── CameraRig.ts              # Locked 25°/50° orthographic camera + unlock/reset
    │   ├── LightingRig.ts            # Interactive sun gizmo, soft shadows, studio PMREM IBL
    │   ├── DetailResolver.ts         # Detail Level (0-100) visibility & opening consolidation
    │   ├── TexturePBRGenerator.ts    # Client-side PNG/JPEG → Normal, Roughness, AO, Height
    │   ├── StylizedMaterials.ts      # Hand-paint PBR shader & procedural casual base textures
    │   └── geometry/                 # Parametric stylized beveled 3D component generators
    │       ├── index.ts              # Generator registry & element factory
    │       ├── bevelUtils.ts         # RoundedBox, beveled Shape extrusion, UV projection
    │       ├── masonryBase.ts        # Ashlar stone base, retaining walls, grass pads, stairs
    │       ├── wallFacade.ts         # Walls with real 3D recessed arched/rect windows & doors
    │       ├── pitchedRoof.ts        # Layered shingled gable/hip roofs, dormers, stepped gables
    │       ├── roundTower.ts         # Lathe towers, corbels, battlements, bartizans, spires
    │       ├── gatehouse.ts          # Stepped/arched gateways with recessed timber doors
    │       ├── archFeatures.ts       # Bay windows (oriels), balconies, buttresses, glass vaults
    │       ├── foliage.ts            # Sculpted multi-lobed stylized trees, bushes, flowers
    │       └── primitives.ts         # Generic stylized props, custom extrude/lathe, GLB loader
    └── ui/
        ├── TopBar.tsx                # Building switcher, Camera Lock, Grid, Tools, Detail, Export
        ├── RightInspector.tsx        # Tabbed panel: Elements / Materials / Lighting / Blueprint
        ├── ExportPopover.tsx         # 512 / 1024 / 2048 1:1 PNG export controls
        ├── TexturePBRPanel.tsx       # Drag-drop PNG/JPEG + 4 live generated map previews
        └── ViewportCanvas.tsx        # Canvas host, selection, hover, TransformControls, sun handle
```

### Runtime & Dependencies *(Builder's Call)*
- **Frontend:** React 19, TypeScript, Vite, Three.js (`three`), `postprocessing` + `n8ao` (high-quality orthographic-compatible real-time AO), Zustand (state + undo/redo), Zod (strict blueprint validation), Lucide icons, Tailwind CSS.
- **Local Bridge:** Express + `ws` (WebSocket) started alongside Vite via `npm run dev` (single command starts both Studio UI and local Bridge API on localhost, e.g., UI `:5173`, Bridge API `:4174`).
- **MCP Server:** Standalone Node/TypeScript stdio MCP server (`mcp-server/index.ts`, using `@modelcontextprotocol/sdk`) communicating with the Bridge API when the Studio is open and reading/writing `buildings/` on disk seamlessly even if the browser tab is closed.

---

## 5. Parametric Stylized Geometry Library

Every generator outputs a cleanly grouped `THREE.Group` with:
- Unique `element.id`, logical pivot at the element's bottom-center (or mounting point) for intuitive scaling/dragging.
- **Real beveled silhouettes everywhere** (zero razor-sharp box edges).
- **Consistent world-scale triplanar / box UV generation** so dropping any custom PNG/JPEG texture onto any building part maps evenly without stretched UVs.
- **Named material roles** (`wall`, `roof`, `trim`, `stone`, `wood`, `glass`, `gold`, `foliage`, `grass`, `accent`) so material overrides and custom textures target either a whole shared palette material OR one individual element cleanly.

### Element Granularity & Hierarchy *(Builder's Call)*
To keep `blueprint.json` simple and prevent brittle live 3D boolean/CSG bugs while giving full constructor control:
- **Independently selectable top-level elements:** Every major architectural mass, roof, dormer, tower, bartizan mini-turret, bay window, balcony, buttress/support, gatehouse, stair, chimney, finial, prop, tree, bush, and `.glb` import is its **own top-level element** in `elements[]` with its own `id`, `category`, `minDetail`, world-space transform, and optional `groupId` (for visual grouping in the Outliner). Clicking, dragging, scaling, duplicating, deleting, or retexturing operates cleanly on that element without breaking neighbors.
- **Wall-owned recessed openings:** Recessed arched/rectangular windows and wall doors are parametric properties of their parent `facade_wall` / `round_tower` / `gatehouse` so 2D `ExtrudeGeometry` cutouts stay airtight, beveled, and cleanly adapt when the Detail Level slider consolidates openings (`3 → 2 → 1`).

### Generator Catalog (Reusable Across All Future Buildings)
1. **`masonry_base`:** Grid-aligned foundation plinth composed of individually beveled rounded stone ashlar blocks (`RoundedBoxGeometry`) with subtle per-block tonal & depth variation over a dark recessed mortar core, optional beveled grass lawn terrace pads, and corner coping caps.
2. **`stone_stairs`:** Stepped beveled stone staircase with low flanking stone cheek walls and top landing.
3. **`facade_wall`:** Beveled wall mass with **true 3D recessed openings** (arched, pointed-arch, or rectangular) generated via 2D `THREE.Shape` with cutout holes + multi-segment beveled `ExtrudeGeometry`. Each opening includes a 3D molded frame, projecting sill, optional mullions/crossbars, and recessed warm-glowing window pane or wooden door panel. Supports optional corner quoins, base plinth, and horizontal cornice band.
4. **`pitched_roof` / `hip_roof`:** Thick beveled roof slabs with deep overhangs, raised rounded ridge cap, optional **crow-stepped / pointed gable end walls**, and layered 3D beveled shingle rows or tile ridges.
5. **`dormer`:** Standalone selectable mini-gable roof dormer with recessed arched window and overhanging beveled eaves (placed on roof slopes and tagged `category: 'trim'`).
6. **`round_tower`:** Smooth multi-profile `LatheGeometry` tower shaft (chamfered stone base, slight organic entasis, projecting corbelled collar/gallery rings), optional individual beveled **crenellation merlons**, recessed arched slit/window surrounds around the cylinder, and a **tiered scalloped shingle conical spire** with golden turned finial (spire can also be placed as an independent `spire` element if desired).
7. **`bartizan`:** Standalone selectable cantilevered corner/wall mini-turret with tapered stone corbel base and conical shingled cap (`category: 'trim'`).
8. **`gatehouse`:** Stepped-gable or crenellated arched portal structure with deeply recessed beveled stone archway, keystone, and planked wooden double door.
9. **`oriel_bay` / `balcony` / `buttress`:** Standalone selectable projecting bay windows, pillared balconies, arched colonnades, and curved corbel brackets/buttresses (tagged as `support` or `trim` for detail-level control).
10. **`glass_vault` / `dome`:** Ribbed arched glass conservatory vaults and segmented domes (supporting future greenhouses, gazebos, and civic landmarks like the style references).
11. **`stylized_tree` / `stylized_bush` / `flower_bed`:** Curved tapered trunk with flared base + lush multi-lobed cloud canopy built from overlapping smooth spheres using **radially transferred canopy normals** (eliminating harsh sphere intersections) and a vertical warm-top-to-deep-bottom vertex color ramp for velvety stylized foliage.
12. **`prop` / `custom_extrude` / `custom_lathe` / `glb_mesh`:** Stylized chimneys, ridge finials/crosses, lamps, fences, planters, banners, arbitrary beveled 2D extrusions or turned lathe profiles, plus optional `.glb` import for any unique sculpted accent.

---

## 6. Parametric Detail Level System (`detailLevel: 0 .. 100`)

The Detail Level slider (`0%` to `100%`, with quick marks at `25%`, `60%`, `100%`) dynamically reshapes the building across two coordinated mechanisms:

### 6.1 Category & Threshold Visibility
Every blueprint element specifies:
- `category`: `'structure' | 'opening' | 'trim' | 'support' | 'foliage' | 'prop'`
- `minDetail` (default by category: `structure: 0`, `opening: 0`, `foliage: 25–75` staggered per plant, `support: 45`, `trim: 55`, `prop: 65`)
- Optional `maxDetail` (allows swapping an alternate simplified chunky element at low detail if desired).

As the slider moves downward:
- Small props, roof finials, and extra bushes disappear first (`< 70%`).
- Dormers, battlements, corbel brackets, buttresses, and secondary turrets hide next (`< 50%`).
- Remaining foliage thins and hides (`< 30%`), leaving a crisp iconic silhouette.

### 6.2 Parametric Opening Consolidation ("3 Small → 1 Big")
Every `facade_wall`, `round_tower`, and `gatehouse` defines structured opening specs (`windowGrid`, `doors`) supporting adaptive detail rules:
- **High Detail (`70–100%`):** Full authored count (e.g., 3 narrow recessed arched windows per floor, intricate mullions, secondary attic/slit windows).
- **Medium Detail (`35–69%`):** Consolidates count (e.g., `3 → 2` windows per bay) while scaling opening width/height up (`~1.3×`) and thickening frames so they stay legible at smaller mobile screen sizes.
- **Low Detail (`0–34%`):** Consolidates to iconic focal openings (e.g., `3 → 1` bold oversized arched window at `~1.65–1.8×` scale, simplified mullions; secondary side/rear micro-windows hidden; multiple small doors consolidated into the main entrance).

Each blueprint element can override these thresholds explicitly (`detailVariants`) or rely on the smart automatic defaults built into the generators.

### 6.3 Non-Destructive Persistence & Override Semantics *(Builder's Call)*
Each building directory (`buildings/<slug>/`) separates declarative authoring from manual constructor tweaks into two files:
- **`blueprint.json`:** Owned by the AI agent / blueprint definition (`meta`, `footprint`, `palette`, `elements[]`, `defaultLighting`, `defaultDetailLevel`). Safe to regenerate or edit directly on disk at any time.
- **`studio-state.json`:** Owned by the Studio UI (`detailLevel`, `lighting`, `camera`, `materialOverrides`, `elementOverrides` keyed by `element.id`: `{ positionDelta, rotationDelta, scaleMult, deleted, hidden, customMaterial }`, plus `userAddedElements[]`).

**Precedence rules:**
- Runtime scene = `merge(blueprint.json, studio-state.json)`.
- Scrubbing `detailLevel` rebuilds affected parametric geometry while preserving `elementOverrides` by `element.id`.
- When an AI agent updates `blueprint.json` (on disk or via `create_or_update_building` / `patch_elements`), existing user overrides in `studio-state.json` remain intact for matching IDs unless the agent explicitly passes `resetUserOverrides: true` (or resets specific element IDs).
- `get_active_scene` returns the base blueprint, the active `studio-state.json` overrides, and the merged effective state so the agent always sees manual user edits.
- The Studio UI also offers **"Reset Manual Edits"** and **"Bake Edits to Blueprint"** buttons.

---

## 7. Lighting, Stylized Hand-Paint Shading & Auto-PBR Texture System

### Target Visual Look-Dev Bar (Reference Summary)
- **What to reject ("Screen 1" anti-goal):** Unbeveled raw boxes/cylinders, flat glowing rectangles glued on walls, harsh grey/black shadows, noisy lumpy low-poly foliage, raw tiled stone textures with zero crevice shading.
- **Target aesthetic ("Screen 2" craft bar):** Soft matte stylized clay/plaster PBR (no black ink outlines). Every stone block, cornice, stair, battlement, dormer, and roof ridge carries clean rounded bevels (`0.03–0.06` world units). Lighting is bright, warm, and inviting: creamy warm key sun from front-left-top, soft cool lavender-tinted shadows and crevice AO, subtly painted vertical warm-to-cool gradients on walls and roofs, velvet-matte roughness (`0.78–0.92`), glowing warm-amber recessed arched windows, satin metallic gold finials, and silky smooth multi-lobed stylized trees.

### Studio Lighting & AO Pipeline
- **Tone Mapping & Color:** `THREE.AgXToneMapping` + `THREE.SRGBColorSpace` (prevents blown-out pastel highlights and preserves rich casual color saturation).
- **Real-Time AO (`n8ao`):** Orthographic-calibrated multi-sample screen-space ambient occlusion with configurable radius, intensity, and **tinted shadow color** (warm-violet crevice tint instead of muddy black).
- **Key Light (Interactive Sun):** `DirectionalLight` with high-resolution (`2048×2048` / `4096×4096`) soft shadows tightly fitted to the building's bounding volume.
  - Controllable via sliders (Azimuth, Elevation, Intensity, Color, Shadow Softness, Shadow Opacity, Shadow Tint Color) **and** directly in the 3D viewport via a toggleable draggable 3D Sun orbital handle.
- **Stylized Bounce & IBL:**
  - `HemisphereLight` (cool sky tint + warm bounce ground) + subtle cool-lavender rim/fill light.
  - Procedural studio `PMREMGenerator` environment map (soft warm studio key dome + cool lilac ambient bounce) for smooth velvety falloff and clean metallic highlights on gold finials.
- **Ground Shadow Catcher:** Dedicated transparent plane at `Y = 0` receiving the key light's soft shadow tinted with the user's chosen shadow color (default soft cool lavender `#7c6d9c`, matching Screen 2).

### Built-In Hand-Paint Material System
- Custom `MeshStandardMaterial` extension (`onBeforeCompile`) + lightweight procedural canvas maps providing:
  - Subtle warm-top to cool-bottom vertical gradient per mesh (gives instant stylized hand-painted volume).
  - Soft hue-shifted shadow wrap so shaded sides shift gently toward cool violet/blue rather than flat grey.
  - Subtle procedural brushstroke / plaster / slate / masonry albedo + micro-roughness variation so untextured default materials already read as hand-painted clay/plaster rather than flat plastic.
  - Matte velvety roughness defaults (`0.78–0.92`) for architecture, warm emissive glow for windows, satin metallic for gold accents.

### Custom Texture Upload & Automatic PBR Map Generation
When a user selects any element (or shared material slot) and drops/uploads a `PNG` or `JPEG`:
1. The image is saved to `buildings/<slug>/textures/<id>.<ext>` via the local Bridge API and loaded as the base `map` (albedo).
2. `TexturePBRGenerator` automatically synthesizes 4 companion maps client-side in real time (using fast typed-array convolution on offscreen canvases, normalized to power-of-two up to `1024×1024`):
   - **Normal Map:** Multi-scale Scharr/Sobel gradient from luminance (smooth large forms + crisp micro-grain), adjustable strength & invert Y.
   - **Roughness Map:** Inverted & contrast-shaped luminance remapped into stylized matte bounds (`[minRough, maxRough]`), adjustable roughness bias & contrast.
   - **Ambient Occlusion (AO / Cavity) Map:** Multi-radius local dark-cavity extraction (difference-of-blurred luminance), darkening mortar lines, wood grain, and crevices cleanly; adjustable AO strength.
   - **Height / Bump Map:** Normalized luminance heightfield for subtle bump relief.
3. The Materials inspector displays **live thumbnail previews** of Albedo + all 4 auto-generated maps alongside sliders for:
   - UV Tiling (`repeatX`, `repeatY`), Offset, Rotation
   - Normal Strength, Roughness Level/Contrast, AO Strength, Bump Scale
   - Color Tint & Hand-Paint Gradient Blend
   - One-click **"Reset to Default Material"**.

---

## 8. Interactive Constructor Features

- **Selection:** Click directly on any element in the 3D viewport (raycast resolves to the top-level editable element group, with subtle hover outline & selection highlight) or select in the **Outliner**.
- **Transform Gizmo (`TransformControls`):**
  - **Move (`W`)**, **Scale (`R`)**, **Rotate (`E`)** on any element, with clean pointer handoff so dragging a gizmo never fights camera controls.
  - **Scaling behavior *(Builder's Call)*:** `Scale (R)` applies smooth spatial `scaleMult` directly to the element group for instant 60fps feedback; deep parametric geometry edits (such as changing window row counts, roof pitch, or tower gallery rings) are controlled via the Detail Level slider, MCP tools, or the Blueprint JSON tab rather than per-generator form builders.
  - **Snap to Grid** toggle (step sizes `0.25`, `0.5`, `1.0` cells; `15°` angle snap).
- **Element Management:**
  - **Delete (`Delete`/`Backspace`)**, **Duplicate (`Ctrl+D`)**, **Toggle Visibility (`H`)**, **Reset Transform**, and editing `category` / `minDetail` / `maxDetail` thresholds in the Elements Inspector.
  - **Quick Add Menu:** Insert well-proportioned preset stylized elements (`stylized_tree`, `stylized_bush`, `round_tower`, `facade_wall`, `pitched_roof`, `dormer`, `stone_stairs`, `prop`, or upload a local `.glb`) onto the grid.
- **Undo / Redo (`Ctrl+Z` / `Ctrl+Shift+Z`):** Full state history covering transforms, element additions/deletions, detail slider, lighting, and material/texture changes.
- **Save / Auto-Save:** Persists user edits to `studio-state.json` cleanly through the local Bridge API without corrupting `blueprint.json`.

---

## 9. 1:1 Transparent PNG Export (`512`, `1024`, `2048`)

- **Resolutions:** `512×512`, `1024×1024`, `2048×2048` (strictly 1:1 square).
- **Clean Alpha Pipeline:**
  - Temporarily hides grid, selection outlines, transform gizmos, and sun handle; switches background to full transparency (`alpha = 0`).
  - Preserves the full post-processing / `N8AO` + `AgX` studio look in the exported square render at target resolution (with clean multisampled anti-aliasing / supersampling so silhouette edges against transparency are razor-clean with zero halo artifacts).
  - **Include Ground Shadow in Alpha** toggle (default **ON**): captures the soft lavender ground shadow smoothly into the transparent alpha channel; turning it OFF exports pure isolated building geometry on transparent alpha.
  - **Framing Mode:** **Auto-Fit 1:1** (default, centers visible building bounds with configurable margin, e.g., `8%`, maximizing usable pixels for artists) or **Current Viewport Framing**.
  - **Camera Safety:** If the user currently has the camera unlocked, export warns or offers a 1-click "Export at Locked 25°/50° Angle" default (always defaulting to the locked 25°/50° camera so wrong-angle PNGs never slip into production!).
- Browser triggers immediate PNG download (`<slug>_<size>_d<detail>.png`); MCP `export_png` writes the exact PNG to `exports/<slug>_<size>.png` and returns the file path.

---

## 10. MCP Server & Agentic Pipeline Design

### Bridge + MCP Architecture
- **Studio Bridge Server (`server/index.ts`, localhost `:4174`):**
  - REST endpoints for `GET/POST/PUT/DELETE /api/buildings`, texture upload `POST /api/buildings/:slug/textures`, and export saving `POST /api/exports`.
  - WebSocket channel (`/ws`) connecting the live browser studio with the bridge:
    - Pushes blueprint/lighting/detail updates from MCP → browser immediately.
    - Streams user constructor edits from browser → disk (`blueprint.json`).
    - Relays `capture_preview` and `export_png` render requests from MCP → active browser WebGL renderer → PNG file on disk (returning the exact path so the AI agent can inspect its own render with `read_file` and iterate visually!).
- **Local MCP Server (`mcp-server/index.ts`, stdio):**
  - Registered easily in Antigravity / Claude / Cursor MCP config (we'll include a ready-to-paste config snippet in `README.md` and the UI's MCP tab).
  - **Browser-open vs. offline contract *(Builder's Call)*:** To keep the pipeline lean (no heavy Playwright/SwiftShader headless-Chromium stack), all blueprint CRUD, schema inspection, element patching, studio parameter updates, and texture registration tools work directly on disk even when the Studio browser tab is closed (syncing automatically once opened). The two WebGL render tools (`capture_preview` and `export_png`) render through the live open Studio browser tab over WebSocket so captured pixels match the GPU `N8AO` + `AgX` viewport 1:1; if no tab is connected, they return a clear actionable error prompting to open the Studio URL.
  - **Exposed Tools:**
    1. `list_buildings` — list available buildings with grid size, element count, and modified timestamp.
    2. `get_building_schema` — return the concise JSON schema, available generator types, material slots, and grid conventions for authoring new buildings.
    3. `get_active_scene` — read the active building's `blueprint.json`, `studio-state.json` user overrides, and merged effective scene state.
    4. `create_or_update_building` — validate (Zod) and save a full `blueprint.json`, select it as active, and hot-reload the live browser viewport (preserving existing `studio-state.json` overrides unless `resetUserOverrides: true` is passed).
    5. `patch_elements` — add, modify, move, scale, retexture, or delete specific elements by ID in `blueprint.json` (with optional `clearOverride` flag per ID).
    6. `set_studio_params` — update `detailLevel`, lighting parameters, grid visibility, or camera lock state live in `studio-state.json` and broadcast over WebSocket.
    7. `apply_texture` — copy a local PNG/JPEG into the building's `textures/` folder and bind it to an element or material slot with auto-PBR map settings.
    8. `capture_preview` — capture the current locked-camera viewport render from the connected Studio tab to a PNG path for visual inspection by the agent.
    9. `export_png` — export a production 1:1 transparent PNG (`512` / `1024` / `2048`) via the connected Studio tab to `exports/`.
- **Agent Authoring Playbook (`docs/BUILDING_AUTHORING_GUIDE.md`):**
  - Step-by-step guide for future AI sessions: how to break down any photo/art reference onto an integer `W × D` grid, map main facade to `+Z` (25° left-up) and right wall to `+X` (50° right-up), layer `detailLevel` categories and opening consolidation, pick bright stylized hand-paint palettes, and self-verify via `capture_preview`.

---

## 11. UI Layout *(Builder's Call)*

Clean, focused dark-neutral studio chrome so the colorful stylized building is the visual hero. Viewport backdrop is toggleable between **Pure White** (matches Screen 2 preview), **Soft Warm Cream**, **Alpha Checkerboard**, and **Dark Slate** (backdrop never enters transparent PNG exports).

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ [Building ▼] [🔒 25°/50° | ↺] [Grid] | [Sel][Move][Scale][Rot][Snap] [↩ ↪] │
│                         Detail: [━━━━━━●━━] 100%         [Export PNG ▾]     │
├──────────────────────────────────────────────────────────┬───────────────────┤
│                                                          │ Elements|Mat|Lit|MCP│
│                                                          ├───────────────────┤
│                                                          │ • Base Masonry    │
│                3D Orthographic Viewport                  │ • Main Palas Wall │
│               (Exact 25° / 50° Locked)                   │ • Main Blue Roof  │
│                                                          │ • Tall Watchtower │
│              [Optional 3D Sun Gizmo]                     │ • Gatehouse       │
│              [TransformControls on Selection]            │ • Corner Tower    │
│                                                          │ • Autumn Trees    │
│                                                          ├───────────────────┤
│                                                          │ Inspector Details │
│  [Backdrop: White|Cream|Alpha]   [6×4 grid · 25°/50°]    │ (Transform / PBR  │
│                                                          │  Maps / Lighting) │
└──────────────────────────────────────────────────────────┴───────────────────┘
```

---

## 12. Starter Benchmark Building: Neuschwanstein Castle

Delivered as `buildings/neuschwanstein/blueprint.json` built **100% through the general parametric blueprint schema** (zero special-case renderer code), matching the target reference palette and massing onto the 25°/50° trimetric grid:
- **Palette:** Warm ivory-cream plaster (`#f3e6cf`), warm beige-grey stone ashlar (`#cfc0aa` with light `#dcd0bc` / dark `#b8a892` block variation and `#9b8c79` mortar), cobalt-royal shingled blue roofs (`#2c72c4` / `#4b96e0` / `#1d4f91`), satin gold finials (`#f5b82e`), warm glowing arched windows (`#f6b84c`–`#ffd97d`), chestnut timber gate (`#8f5a38`), bright green lawn pads (`#8ac926`), autumn foliage in crimson (`#e64539`), tangerine (`#f27c24`), golden-amber (`#f7b728`), and berry (`#b82d4d`), plus soft lavender ground shadow (`#8a7ba8`).
- **Grid Footprint (`6 × 4` cells):** `masonry_base` with beveled warm-grey stone ashlar blocks, recessed front-right-center carved `stone_stairs`, and vibrant green beveled lawn pads along the perimeter terrace.
- **Main Palas Wing (Front-Left along 25° axis, facing `+Z`):** Warm cream plaster `facade_wall` (2 stories of real 3D recessed arched glowing windows that consolidate `3 → 2 → 1` across Detail Level), deep cobalt-blue layered-shingle `pitched_roof` with crow-stepped gable crest, golden ridge cross/finials, 3 standalone `dormer` elements, cantilevered `oriel_bay` supported by corbels, and corner `bartizan` mini-turrets plus engaged mid-facade round turret.
- **Tall Rear-Center Watchtower:** Multi-tiered `round_tower` rising behind the main Palas roof with a projecting corbelled observation ring, crenellated gallery, attached side `bartizan` mini-turret, and tall scalloped blue spire with golden needle finial.
- **Courtyard & Arched Gatehouse (Front-Right along 50° axis, facing `+X`):** Lower cream courtyard wings framing an inner court, stepped-gable `gatehouse` facing `+X` with deeply recessed stone archway and planked wooden double door.
- **Right Corner Round Tower:** Stout cylindrical `round_tower` on the far-right corner with flared crenellated parapet, recessed arched slit windows, and conical shingled blue spire.
- **Autumn Foliage:** 4 standalone `stylized_tree` specimens (crimson left-front, tangerine mid-front, golden-amber right-front near gate, berry behind right tower) paired with 6 rounded bright-green `stylized_bush` clusters—progressively thinning and hiding as Detail Level is lowered.

---

## 13. Builder-Settled Calls Summary

The following decisions were settled with sensible defaults and can be adjusted before implementation begins:
1. **Tech stack:** React + TypeScript + Vite + Three.js + `postprocessing` (`n8ao`) + Zustand + Zod + Express/WebSocket local bridge + `@modelcontextprotocol/sdk` stdio MCP server.
2. **Grid scale:** `1.0` world unit = 1 grid cell; pure undistorted 3D trimetric orthographic projection (`48.20°` elevation, `32.03°` azimuth) so 25°/50° and verticality are exact and free-orbit inspection has zero geometric skew.
3. **Element granularity:** Architectural masses, roofs, dormers, towers, bartizans, bay windows, stairs, buttresses, finials, trees, bushes, and `.glb` parts are independent selectable elements; recessed windows/doors belong parametrically to their parent wall/tower so cutouts stay beveled, airtight, and cleanly consolidate (`3 → 2 → 1`) with the Detail Level slider.
4. **Non-destructive persistence split:** Each building uses `blueprint.json` (AI/declarative geometry) + `studio-state.json` (user constructor overrides, lighting, detail level, custom textures), so AI regenerations never wipe user manual edits unless explicitly requested.
5. **MCP render contract:** Blueprint/schema/texture MCP tools work directly on disk anytime; `capture_preview` and `export_png` render live through the open Studio browser tab over WebSocket (avoiding a heavy Playwright/SwiftShader headless-Chromium pipeline).
6. **Constructor Inspector scope:** Spatial transforms (`W`/`E`/`R` gizmos with standard spatial scaling), visibility, detail thresholds, materials/auto-PBR textures, Quick Add presets, `.glb` drop-in, Duplicate, Delete, Grid Snap, and Undo/Redo; deeper architectural geometry parameters live in MCP / Blueprint JSON + live Detail Level slider.
7. **Export defaults:** Auto-fit 1:1 with `8%` margin, soft lavender ground shadow included in alpha (toggleable), and locked 25°/50° angle enforced by default on export.
8. **Single launch command:** `npm run dev` runs both the Studio frontend and local Bridge API; the MCP server connects automatically over localhost.
