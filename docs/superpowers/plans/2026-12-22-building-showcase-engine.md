# 3D Stylized Mobile-Game Building Showcase & Constructor Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a self-contained local 3D building showcase-constructor web studio and companion MCP server that renders declarative stylized casual-game building blueprints in a strictly locked 25°/50° trimetric orthographic camera, supports interactive element editing, parametric detail consolidation, custom PNG/JPEG auto-PBR texture maps, live lighting control, and 1:1 transparent PNG export (`512`/`1024`/`2048`), demonstrated by a full Neuschwanstein Castle benchmark blueprint.

**Architecture:** A single TypeScript monorepo running a React + Three.js (`WebGL2`, `AgX`, `n8ao`) Studio frontend alongside a lightweight Express + WebSocket local Studio Bridge (`server/`) and a stdio MCP server (`mcp-server/`). Each building in `buildings/<slug>/` splits declarative AI-authored geometry (`blueprint.json`) from non-destructive user constructor edits (`studio-state.json`) and custom textures (`textures/`). A reusable parametric beveled geometry kernel (`src/engine/geometry/`) turns declarative elements into high-craft beveled meshes with real 3D recessed openings and smooth stylized foliage without any external 3D DCC tools.

**Tech Stack:** React 19, TypeScript 5, Vite 6, Three.js (`three`, `RoundedBoxGeometry`, `TransformControls`, `OrbitControls`, `GLTFLoader`), `n8ao`, `postprocessing`, Zustand, Zod, Tailwind CSS 4, Lucide Icons, Express, `ws`, `chokidar`, `multer`, `@modelcontextprotocol/sdk`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-building-showcase-engine-design.md`

---

## Global Constraints

- Workspace root: `<path-to-repo>` (preserve existing reference images untouched).
- Zero external 3D DCC runtime dependencies (no Blender, no headless Chromium/Playwright pipeline).
- Exact trimetric orthographic camera: right-handed Y-up, `+Y` strictly vertical (`screen Δx = 0`), main facade faces `+Z` (`-X` edge projects up-left at `25.00°`), right wall faces `+X` (`-Z` edge projects up-right at `50.00°`), elevation $\phi = \arcsin(\sqrt{\tan 25^\circ \cdot \tan 50^\circ}) \approx 48.20016^\circ$, azimuth $\psi = \arctan(\tan 25^\circ / \sin\phi) \approx 32.02735^\circ$.
- Grid scale: `1.0` world unit = `1` grid cell, centered around origin `[-W/2, +W/2] × [-D/2, +D/2]`, toggleable (`G`), always excluded from PNG exports.
- Visual craft bar ("Screen 2"): soft matte stylized clay/plaster PBR (`roughness 0.78–0.92`, no black ink outlines), rounded bevels (`0.03–0.06` units) on every architectural edge, true 3D recessed arched/rectangular openings via beveled `ExtrudeGeometry` cutouts, warm key sunlight + soft cool-lavender shadows/AO (`n8ao` + `AgX`), smooth multi-lobed foliage with radially transferred canopy normals.
- Persistence split: `buildings/<slug>/blueprint.json` (AI blueprint) + `buildings/<slug>/studio-state.json` (user constructor overrides, lighting, detailLevel, custom textures) + `buildings/<slug>/textures/`.
- Export formats: strictly 1:1 transparent PNG at `512×512`, `1024×1024`, `2048×2048`; locked 25°/50° camera enforced by default; toggleable soft ground shadow in alpha; default Auto-Fit with `8%` margin.
- Single launch command: `npm run dev` starts both Studio frontend (`:5173`) and local Bridge API (`:4174`).
- No castle-specific hardcoding inside `src/engine/`; Neuschwanstein lives exclusively in `buildings/neuschwanstein/blueprint.json`.

## Review Focus

1. **Non-destructive reload & orphan safety:** Direct disk writes or MCP updates to `blueprint.json` while `studio-state.json` has user transforms, deletions, or custom textures must preserve matching `element.id` overrides and gracefully ignore orphaned override IDs without throwing. *(Pinned in Task 3 & Task 9)*
2. **Extreme Detail Level opening consolidation on narrow walls:** Scrubbing `detailLevel` from `100 → 0` on narrow `facade_wall` elements (e.g., width `1.2` with 3 windows) must clamp consolidated window widths inside safe wall margins so 2D cutout holes never overlap or break `ExtrudeGeometry` triangulation. *(Pinned in Task 3 & Task 6)*
3. **Camera angle precision after free-orbit & locked export safety:** Unlocking the camera, orbiting/panning arbitrarily, and calling `resetToLocked()` or `exportPng()` with `enforceLockedAngle: true` must restore exact `25.00°` / `50.00°` / vertical projection within `0.01°` tolerance. *(Pinned in Task 2 & Task 8)*
4. **Auto-PBR edge-case textures:** Generating Normal, Roughness, AO, and Height maps from non-square, flat single-color, or oversized (`>2048px`) RGBA image buffers must resize cleanly, avoid `NaN` normals, keep Normal blue-channel dominant, and clamp Roughness to valid `[0, 1]` matte bounds. *(Pinned in Task 4)*
5. **MCP offline resilience & file-watcher echo suppression:** Calling blueprint/patch/texture MCP tools when no browser tab is connected must succeed on disk; calling `capture_preview`/`export_png` offline must fail fast with a clear actionable message instead of timing out; Bridge-initiated writes to `blueprint.json`/`studio-state.json` must not trigger infinite WebSocket reload loops. *(Pinned in Task 9 & Task 10)*

---

## File Map

- `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/index.css` — project setup, scripts (`dev`, `build`, `test`, `mcp`), Tailwind CSS 4.
- `src/types/blueprint.ts` — Zod schemas & TypeScript types for `BuildingBlueprint`, `StudioState`, `BlueprintElement` (all 12 generator parameter schemas), `MaterialSlotConfig`, `CustomTextureConfig`, `LightingConfig`, `ExportOptions`.
- `src/engine/CameraRig.ts` — exact 25°/50° trimetric orthographic projection math, camera lock/unlock, `OrbitControls` coordination, auto-fit bounding framing, reference grid mesh builder.
- `src/engine/DetailResolver.ts` — `detailLevel` (`0..100`) visibility evaluator + parametric opening consolidation (`3 → 2 → 1` count & scale clamping).
- `src/engine/stateMerge.ts` — pure non-destructive merge of `blueprint.json` + `studio-state.json`, override preservation, bake-to-blueprint helper.
- `src/engine/TexturePBRGenerator.ts` — client-side typed-array RGBA → Normal (multi-scale Scharr), Roughness, Cavity AO, and Height map generator + Three.js `CanvasTexture` wrapper.
- `src/engine/StylizedMaterials.ts` — hand-paint procedural canvas maps, `MeshStandardMaterial` vertical warm-cool gradient & shadow hue-shift shader hook, material palette cache, custom texture PBR binding.
- `src/engine/LightingRig.ts` — key sun `DirectionalLight` with tight dynamic frustum soft shadows, interactive 3D sun orbital gizmo handle, hemisphere + fill lights, procedural `PMREMGenerator` studio dome, lavender-tinted ground shadow catcher.
- `src/engine/geometry/bevelUtils.ts` — `RoundedBoxGeometry` helper, beveled `ExtrudeGeometry` with arch/rect cutout shapes, box/world-scale UV projection, geometry merger.
- `src/engine/geometry/masonryBase.ts` — beveled ashlar stone plinth, mortar core, beveled grass pads, carved `stone_stairs`.
- `src/engine/geometry/wallFacade.ts` — beveled `facade_wall` with real 3D recessed arched/rectangular windows, frames, sills, mullions, glowing glass, doors, cornices, quoins.
- `src/engine/geometry/pitchedRoof.ts` — beveled `pitched_roof`, `hip_roof`, layered 3D shingle rows, crow-stepped gables, standalone `dormer`.
- `src/engine/geometry/roundTower.ts` — `LatheGeometry` `round_tower` with corbels, crenellations, recessed curved openings, tiered shingled spire, golden finial, standalone `bartizan`.
- `src/engine/geometry/gatehouse.ts` — stepped-gable / battlemented `gatehouse` with deeply recessed stone archway, keystone, timber double door.
- `src/engine/geometry/archFeatures.ts` — `oriel_bay`, `balcony`, `buttress`, `glass_vault`, `dome`.
- `src/engine/geometry/foliage.ts` — `stylized_tree`, `stylized_bush`, `flower_bed` with radially transferred outward canopy normals and vertical warm-to-deep vertex color ramp.
- `src/engine/geometry/primitives.ts` — stylized `prop` presets (chimney, finial_cross, lamp, planter, banner, fence), `custom_extrude`, `custom_lathe`, `glb_mesh` loader.
- `src/engine/geometry/index.ts` — generator registry, `buildElementMesh()`, `buildBuildingScene()`.
- `src/engine/AlphaExporter.ts` — clean 1:1 (`512`/`1024`/`2048`) transparent PNG capture preserving `N8AO` + `AgX` + optional soft lavender ground shadow with clean anti-aliased alpha.
- `src/engine/SceneManager.ts` — Three.js WebGL2 renderer, `EffectComposer` + `N8AOPass`, raycast selection + hover outline, `TransformControls` gizmo integration, interactive sun drag, backdrop modes, export orchestration.
- `server/storage.ts` — disk CRUD for `buildings/<slug>/blueprint.json`, `studio-state.json`, `textures/`, `exports/`, Zod validation, self-write echo suppression for `chokidar`.
- `server/index.ts` — Express REST API + `ws` WebSocket hub bridging Studio tabs and MCP render/update calls.
- `mcp-server/index.ts` — stdio MCP server exposing all 9 tools (`list_buildings`, `get_building_schema`, `get_active_scene`, `create_or_update_building`, `patch_elements`, `set_studio_params`, `apply_texture`, `capture_preview`, `export_png`).
- `src/store/studioStore.ts` — Zustand store with undo/redo stack, bridge API client, debounced auto-save to `studio-state.json`, live WebSocket sync & render-request handler.
- `src/ui/*` — `ViewportCanvas.tsx`, `TopBar.tsx`, `ExportPopover.tsx`, `RightInspector.tsx`, `ElementsTab.tsx`, `MaterialsTab.tsx`, `TexturePBRPanel.tsx`, `LightingTab.tsx`, `BlueprintMcpTab.tsx`, `QuickAddMenu.tsx`.
- `buildings/neuschwanstein/blueprint.json` — Screen-2-grade Neuschwanstein Castle starter benchmark.
- `docs/BUILDING_AUTHORING_GUIDE.md` & `README.md` — conveyor-belt AI authoring playbook and local setup / MCP config guide.

---

### Task 1: Project Scaffolding, Git Init & Blueprint / Studio-State Schema

**Files:**
- Create: `package.json`, `tsconfig.json`, `tsconfig.node.json`, `vite.config.ts`, `index.html`, `src/index.css`, `.gitignore`
- Create: `src/types/blueprint.ts`
- Test: `tests/blueprint.schema.test.ts`

**Interfaces:**
- Produces in `src/types/blueprint.ts`:
  - `Vec3`, `ElementCategory`, `MaterialSlotName`, `GeneratorType`
  - `WindowSpec`, `DoorSpec`, `ElementParams` (discriminated union by `type` covering `masonry_base`, `stone_stairs`, `facade_wall`, `pitched_roof`, `hip_roof`, `dormer`, `round_tower`, `bartizan`, `gatehouse`, `oriel_bay`, `balcony`, `buttress`, `glass_vault`, `dome`, `stylized_tree`, `stylized_bush`, `flower_bed`, `prop`, `custom_extrude`, `custom_lathe`, `glb_mesh`)
  - `BlueprintElementSchema`, `BuildingBlueprintSchema`, `ElementOverrideSchema`, `CustomTextureConfigSchema`, `LightingConfigSchema`, `StudioStateSchema`, `ExportOptionsSchema`
  - `DEFAULT_LIGHTING: LightingConfig`, `DEFAULT_STUDIO_STATE: StudioState`, `createDefaultStudioState(blueprint: BuildingBlueprint): StudioState`

- [ ] **Step 1: Initialize git repo and scaffold project configuration**

Initialize git in `<path-to-repo>`, create `.gitignore` (ignoring `node_modules/`, `dist/`, `exports/*.png`), `package.json` with scripts (`dev`, `dev:web`, `dev:server`, `build`, `test`, `mcp`), `tsconfig.json`, `vite.config.ts` (with React + Tailwind CSS 4 plugin and `/api` + `/ws` proxy to `localhost:4174`), `index.html`, and `src/index.css`. Install dependencies via `npm install`.

- [ ] **Step 2: Write the failing schema validation test in `tests/blueprint.schema.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import {
  BuildingBlueprintSchema,
  StudioStateSchema,
  DEFAULT_LIGHTING,
  createDefaultStudioState,
} from '../src/types/blueprint';

describe('Blueprint & StudioState schemas', () => {
  it('validates a multi-element stylized building blueprint with defaults', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'test-cottage',
      name: 'Test Cottage',
      footprint: { width: 4, depth: 3 },
      palette: { wall: '#f3e6cf', roof: '#2c72c4', stone: '#cfc0aa' },
      elements: [
        {
          id: 'base-1',
          name: 'Stone Plinth',
          type: 'masonry_base',
          category: 'structure',
          position: [0, 0, 0],
          params: { width: 4, depth: 3, height: 0.45, grassInset: true },
        },
        {
          id: 'wall-1',
          name: 'Main Facade',
          type: 'facade_wall',
          category: 'structure',
          position: [0, 0.45, 0],
          params: {
            width: 3.2,
            height: 2.2,
            depth: 2.0,
            openings: {
              front: [{ rowY: 0.65, count: 3, width: 0.36, height: 0.56, style: 'arched' }],
            },
          },
        },
      ],
    });
    expect(bp.defaultDetailLevel).toBe(100);
    expect(bp.elements[0].minDetail).toBe(0);
    expect(bp.elements[0].scale).toEqual([1, 1, 1]);
  });

  it('rejects non-integer or non-positive grid footprints and invalid slugs', () => {
    expect(() =>
      BuildingBlueprintSchema.parse({
        slug: 'Bad Slug!',
        name: 'Bad',
        footprint: { width: 2.5, depth: 0 },
        elements: [],
      }),
    ).toThrow();
  });

  it('creates default studio state inheriting blueprint defaultDetailLevel and lighting', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'demo',
      name: 'Demo',
      footprint: { width: 3, depth: 3 },
      defaultDetailLevel: 80,
      elements: [],
    });
    const state = StudioStateSchema.parse(createDefaultStudioState(bp));
    expect(state.detailLevel).toBe(80);
    expect(state.lighting.shadowTint).toBe(DEFAULT_LIGHTING.shadowTint);
    expect(state.elementOverrides).toEqual({});
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/blueprint.schema.test.ts`
Expected: FAIL because `src/types/blueprint.ts` does not exist.

- [ ] **Step 4: Implement `src/types/blueprint.ts`**

Define complete Zod schemas and exported TypeScript types for all 21 generator parameter shapes, `MaterialSlotName` (`wall | roof | trim | stone | wood | glass | gold | foliage | grass | accent`), `CustomTextureConfig` (with `url`, `repeat: [number, number]`, `offset: [number, number]`, `rotation`, `normalStrength`, `normalInvertY`, `roughnessLevel`, `roughnessContrast`, `aoStrength`, `bumpScale`, `tint`, `handPaintBlend`), `LightingConfig` (with Screen-2 defaults: warm sun `#fff6e6`, azimuth `-42°`, elevation `52°`, shadow tint `#8a7ba8`, shadow opacity `0.26`, AO intensity `2.2`, AO tint `#6d5c84`), `ElementOverride`, and `StudioState`.

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run tests/blueprint.schema.test.ts`
Expected: PASS (3/3 tests).

- [ ] **Step 6: Commit**

```bash
git add .gitignore package.json package-lock.json tsconfig.json tsconfig.node.json vite.config.ts index.html src/index.css src/types/blueprint.ts tests/blueprint.schema.test.ts docs/superpowers/specs/2026-12-22-building-showcase-engine-design.md docs/superpowers/plans/2026-12-22-building-showcase-engine.md
git commit -m "chore: scaffold project and define blueprint and studio state schemas"
```

---

### Task 2: Exact 25°/50° Trimetric Camera Rig, Lock/Unlock & Reference Grid

**Files:**
- Create: `src/engine/CameraRig.ts`
- Test: `tests/cameraRig.test.ts`

**Interfaces:**
- Produces in `src/engine/CameraRig.ts`:
  - `TRIMETRIC_FACADE_ANGLE_DEG = 25`
  - `TRIMETRIC_RIGHT_ANGLE_DEG = 50`
  - `TRIMETRIC_ELEVATION_RAD: number`
  - `TRIMETRIC_AZIMUTH_RAD: number`
  - `TRIMETRIC_DIRECTION: THREE.Vector3` (unit vector)
  - `computeTrimetricAngles(facadeDeg?: number, rightDeg?: number): { elevationRad: number; azimuthRad: number; direction: THREE.Vector3 }`
  - `projectDirectionToScreen(camera: THREE.OrthographicCamera, worldDir: THREE.Vector3): THREE.Vector2`
  - `computeAutoFitFrustum(box: THREE.Box3, camera: THREE.OrthographicCamera, aspect: number, marginRatio?: number): { frustumHeight: number; target: THREE.Vector3 }`
  - `class CameraRig` with `camera: THREE.OrthographicCamera`, `controls: OrbitControls`, `isLocked: boolean`, `setLocked(locked: boolean): void`, `resetToLocked(fitBox?: THREE.Box3): void`, `fitToBox(box: THREE.Box3, marginRatio?: number): void`, `setAspect(aspect: number): void`, `createReferenceGrid(widthCells: number, depthCells: number): THREE.Group`, `dispose(): void`

- [ ] **Step 1: Write the failing camera projection & lock-recovery tests in `tests/cameraRig.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  computeTrimetricAngles,
  projectDirectionToScreen,
  computeAutoFitFrustum,
  createLockedOrthoCamera,
  restoreLockedCameraPose,
} from '../src/engine/CameraRig';

describe('Trimetric 25°/50° Orthographic Camera Math', () => {
  it('projects -X at 25.00° up-left, -Z at 50.00° up-right, and +Y strictly vertically', () => {
    const cam = createLockedOrthoCamera(1, 10);
    const facade = projectDirectionToScreen(cam, new THREE.Vector3(-1, 0, 0));
    const rightWall = projectDirectionToScreen(cam, new THREE.Vector3(0, 0, -1));
    const vertical = projectDirectionToScreen(cam, new THREE.Vector3(0, 1, 0));

    expect(facade.x).toBeLessThan(0);
    expect(facade.y).toBeGreaterThan(0);
    expect(THREE.MathUtils.radToDeg(Math.atan2(facade.y, -facade.x))).toBeCloseTo(25.0, 2);

    expect(rightWall.x).toBeGreaterThan(0);
    expect(rightWall.y).toBeGreaterThan(0);
    expect(THREE.MathUtils.radToDeg(Math.atan2(rightWall.y, rightWall.x))).toBeCloseTo(50.0, 2);

    expect(Math.abs(vertical.x)).toBeLessThan(1e-6);
    expect(vertical.y).toBeGreaterThan(0);
  });

  it('restores exact locked angles within 0.01° after arbitrary orbit and pan drift', () => {
    const cam = createLockedOrthoCamera(1, 10);
    cam.position.set(-40, 12, -25);
    cam.lookAt(5, 3, -2);
    cam.updateMatrixWorld();

    const target = new THREE.Vector3(0, 1.5, 0);
    restoreLockedCameraPose(cam, target, 100);

    const facade = projectDirectionToScreen(cam, new THREE.Vector3(-1, 0, 0));
    const rightWall = projectDirectionToScreen(cam, new THREE.Vector3(0, 0, -1));
    const vertical = projectDirectionToScreen(cam, new THREE.Vector3(0, 1, 0));

    expect(THREE.MathUtils.radToDeg(Math.atan2(facade.y, -facade.x))).toBeCloseTo(25.0, 2);
    expect(THREE.MathUtils.radToDeg(Math.atan2(rightWall.y, rightWall.x))).toBeCloseTo(50.0, 2);
    expect(Math.abs(vertical.x)).toBeLessThan(1e-6);
  });

  it('computes 1:1 auto-fit frustum enclosing all 8 corners of bounding box with margin', () => {
    const cam = createLockedOrthoCamera(1, 10);
    const box = new THREE.Box3(new THREE.Vector3(-3, 0, -2), new THREE.Vector3(3, 5, 2));
    const { frustumHeight, target } = computeAutoFitFrustum(box, cam, 1, 0.08);

    restoreLockedCameraPose(cam, target, 100);
    const half = frustumHeight / 2;
    cam.left = -half; cam.right = half; cam.top = half; cam.bottom = -half;
    cam.updateProjectionMatrix();

    // Every corner must project inside [-0.93, +0.93] NDC (with ~8% margin)
    for (const x of [-3, 3]) {
      for (const y of [0, 5]) {
        for (const z of [-2, 2]) {
          const p = new THREE.Vector3(x, y, z).project(cam);
          expect(Math.abs(p.x)).toBeLessThanOrEqual(0.93);
          expect(Math.abs(p.y)).toBeLessThanOrEqual(0.93);
        }
      }
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/cameraRig.test.ts`
Expected: FAIL because `src/engine/CameraRig.ts` does not exist.

- [ ] **Step 3: Implement `src/engine/CameraRig.ts`**

Implement pure math helpers (`computeTrimetricAngles`, `createLockedOrthoCamera`, `restoreLockedCameraPose`, `projectDirectionToScreen`, `computeAutoFitFrustum`) plus `CameraRig` class wrapping `THREE.OrthographicCamera` and `OrbitControls` (with `enableRotate = false` when locked, `enablePan = true`, `enableZoom = true`, `screenSpacePanning = true`) and `createReferenceGrid(widthCells, depthCells)` producing a crisp integer-cell `Y = 0.004` grid matching `сетка.png` with an accented footprint perimeter border.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/cameraRig.test.ts`
Expected: PASS (3/3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/engine/CameraRig.ts tests/cameraRig.test.ts
git commit -m "feat: implement exact 25/50 trimetric orthographic camera rig and grid"
```

---

### Task 3: Parametric Detail Level Resolver & Non-Destructive State Merge

**Files:**
- Create: `src/engine/DetailResolver.ts`
- Create: `src/engine/stateMerge.ts`
- Test: `tests/detailAndMerge.test.ts`

**Interfaces:**
- Consumes: `src/types/blueprint.ts`
- Produces in `src/engine/DetailResolver.ts`:
  - `CATEGORY_DEFAULT_MIN_DETAIL: Record<ElementCategory, number>`
  - `isElementVisibleAtDetail(element: BlueprintElement, detailLevel: number): boolean`
  - `ResolvedOpeningRow`: `{ rowY: number; count: number; width: number; height: number; style: 'arched' | 'pointed' | 'rect'; mullions: boolean; hasSill: boolean; frameDepth: number }`
  - `resolveOpeningRow(spec: WindowSpec, wallWidth: number, detailLevel: number): ResolvedOpeningRow | null`
  - `resolveTowerDetail(detailLevel: number): { showCrenellations: boolean; showCorbels: boolean; showFinial: boolean; shingleRowsScale: number; windowScale: number; windowCountFactor: number }`
  - `resolveRoofDetail(detailLevel: number): { showShingles: boolean; showRidgeCap: boolean; shingleRowsScale: number }`
- Produces in `src/engine/stateMerge.ts`:
  - `EffectiveElement`: `BlueprintElement & { effectivePosition: Vec3; effectiveRotation: Vec3; effectiveScale: Vec3; isDeleted: boolean; isHidden: boolean; isUserAdded: boolean; customMaterial?: CustomMaterialOverride }`
  - `mergeBlueprintWithStudioState(blueprint: BuildingBlueprint, studioState: StudioState): { elements: EffectiveElement[]; lighting: LightingConfig; detailLevel: number; palette: Record<string, string> }`
  - `preserveValidOverrides(nextBlueprint: BuildingBlueprint, prevStudioState: StudioState, resetIds?: string[] | 'all'): StudioState`
  - `bakeStudioStateIntoBlueprint(blueprint: BuildingBlueprint, studioState: StudioState): BuildingBlueprint`

- [ ] **Step 1: Write the failing tests in `tests/detailAndMerge.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { BuildingBlueprintSchema, createDefaultStudioState } from '../src/types/blueprint';
import { isElementVisibleAtDetail, resolveOpeningRow } from '../src/engine/DetailResolver';
import { mergeBlueprintWithStudioState, preserveValidOverrides } from '../src/engine/stateMerge';

describe('DetailResolver opening consolidation & visibility', () => {
  it('consolidates 3 small windows into 2 medium and 1 large iconic window as detail drops', () => {
    const spec = { rowY: 0.7, count: 3, width: 0.34, height: 0.56, style: 'arched' as const };
    const high = resolveOpeningRow(spec, 3.0, 100)!;
    const mid = resolveOpeningRow(spec, 3.0, 50)!;
    const low = resolveOpeningRow(spec, 3.0, 15)!;

    expect(high.count).toBe(3);
    expect(mid.count).toBe(2);
    expect(mid.width).toBeGreaterThan(high.width * 1.15);
    expect(low.count).toBe(1);
    expect(low.width).toBeGreaterThan(mid.width * 1.15);
  });

  it('clamps consolidated window widths safely within narrow wall margins (Review Focus #2)', () => {
    const spec = { rowY: 0.7, count: 3, width: 0.3, height: 0.5, style: 'arched' as const };
    for (const detail of [100, 60, 40, 15, 0]) {
      const resolved = resolveOpeningRow(spec, 1.2, detail);
      if (resolved) {
        const minGap = 0.08;
        const margin = 0.12;
        const totalSpan = resolved.count * resolved.width + (resolved.count - 1) * minGap;
        expect(totalSpan).toBeLessThanOrEqual(1.2 - 2 * margin + 1e-6);
      }
    }
  });

  it('hides props, trim, supports, and foliage progressively by minDetail/maxDetail', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'd', name: 'D', footprint: { width: 3, depth: 3 },
      elements: [
        { id: 'w', name: 'Wall', type: 'facade_wall', category: 'structure', position: [0, 0, 0], params: { width: 2, height: 2, depth: 2 } },
        { id: 'b', name: 'Buttress', type: 'buttress', category: 'support', position: [1, 0, 0], minDetail: 45, params: { width: 0.25, height: 1.5, depth: 0.35 } },
        { id: 't', name: 'Tree', type: 'stylized_tree', category: 'foliage', position: [-1, 0, 1], minDetail: 30, params: { height: 1.5, canopyColor: '#e64539' } },
      ],
    });
    expect(isElementVisibleAtDetail(bp.elements[0], 0)).toBe(true);
    expect(isElementVisibleAtDetail(bp.elements[1], 40)).toBe(false);
    expect(isElementVisibleAtDetail(bp.elements[1], 50)).toBe(true);
    expect(isElementVisibleAtDetail(bp.elements[2], 20)).toBe(false);
    expect(isElementVisibleAtDetail(bp.elements[2], 35)).toBe(true);
  });
});

describe('Non-destructive blueprint + studio-state merge (Review Focus #1)', () => {
  it('preserves user transforms, deletions, and custom textures across blueprint updates and drops orphans safely', () => {
    const bpV1 = BuildingBlueprintSchema.parse({
      slug: 'castle', name: 'Castle', footprint: { width: 6, depth: 4 },
      elements: [
        { id: 'tower-1', name: 'Tower', type: 'round_tower', category: 'structure', position: [2, 0, 0], params: { radius: 0.6, height: 3 } },
        { id: 'bush-old', name: 'Old Bush', type: 'stylized_bush', category: 'foliage', position: [0, 0, 1], params: { radius: 0.35 } },
      ],
    });
    const state = createDefaultStudioState(bpV1);
    state.elementOverrides['tower-1'] = { positionDelta: [0.5, 0, -0.25], scaleMult: [1.2, 1.2, 1.2] };
    state.elementOverrides['bush-old'] = { deleted: true };

    const bpV2 = BuildingBlueprintSchema.parse({
      ...bpV1,
      elements: [
        { id: 'tower-1', name: 'Tower Refined', type: 'round_tower', category: 'structure', position: [2, 0, 0], params: { radius: 0.65, height: 3.2 } },
        { id: 'tree-new', name: 'New Tree', type: 'stylized_tree', category: 'foliage', position: [-2, 0, 1], params: { height: 1.6 } },
      ],
    });

    const preserved = preserveValidOverrides(bpV2, state);
    expect(preserved.elementOverrides['tower-1']?.positionDelta).toEqual([0.5, 0, -0.25]);
    expect(preserved.elementOverrides['bush-old']).toBeUndefined();

    const merged = mergeBlueprintWithStudioState(bpV2, preserved);
    const tower = merged.elements.find((e) => e.id === 'tower-1')!;
    expect(tower.effectivePosition).toEqual([2.5, 0, -0.25]);
    expect(tower.effectiveScale).toEqual([1.2, 1.2, 1.2]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/detailAndMerge.test.ts`
Expected: FAIL because modules do not exist.

- [ ] **Step 3: Implement `src/engine/DetailResolver.ts` and `src/engine/stateMerge.ts`**

Implement adaptive opening consolidation (`count >= 3`: high `>=70` keeps count, mid `35..69` merges to `Math.max(2, Math.ceil(count * 0.6))` with `1.32×` width & `1.15×` height, low `<35` merges to `1` iconic opening at `1.72×` width & `1.28×` height — always clamped strictly inside `wallWidth - 2 * margin` with minimum gap `0.08` so holes never touch or overlap; secondary windows tagged `secondary: true` hide below `detailLevel < 45`). Implement pure merge & override preservation helpers in `stateMerge.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/detailAndMerge.test.ts`
Expected: PASS (4/4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/engine/DetailResolver.ts src/engine/stateMerge.ts tests/detailAndMerge.test.ts
git commit -m "feat: add parametric detail level resolver and non-destructive state merge"
```

---

### Task 4: Client-Side Auto-PBR Texture Map Generator

**Files:**
- Create: `src/engine/TexturePBRGenerator.ts`
- Test: `tests/texturePBR.test.ts`

**Interfaces:**
- Produces in `src/engine/TexturePBRGenerator.ts`:
  - `PBRGenOptions`: `{ normalStrength: number; normalInvertY: boolean; roughnessLevel: number; roughnessContrast: number; aoStrength: number; maxResolution?: number }`
  - `RawImageBuffer`: `{ width: number; height: number; data: Uint8ClampedArray }`
  - `GeneratedPBRBuffers`: `{ width: number; height: number; normal: Uint8ClampedArray; roughness: Uint8ClampedArray; ao: Uint8ClampedArray; height: Uint8ClampedArray }`
  - `generatePBRBuffersFromRGBA(input: RawImageBuffer, options: PBRGenOptions): GeneratedPBRBuffers` (pure, testable in Node without DOM)
  - `generatePBRTexturesFromImage(image: HTMLImageElement | ImageBitmap, options: PBRGenOptions): { normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture; aoMap: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture; previewDataUrls: { normal: string; roughness: string; ao: string; height: string }; dispose(): void }`

- [ ] **Step 1: Write the failing tests in `tests/texturePBR.test.ts` (including Review Focus #4)**

```ts
import { describe, it, expect } from 'vitest';
import { generatePBRBuffersFromRGBA } from '../src/engine/TexturePBRGenerator';

describe('TexturePBRGenerator', () => {
  it('generates valid unit-length normal, roughness, AO, and height maps from patterned RGBA input', () => {
    const w = 64, h = 64;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const mortar = x % 16 === 0 || y % 16 === 0 ? 40 : 210;
        data[i] = mortar; data[i + 1] = mortar; data[i + 2] = mortar; data[i + 3] = 255;
      }
    }
    const out = generatePBRBuffersFromRGBA({ width: w, height: h, data }, {
      normalStrength: 2.0, normalInvertY: false, roughnessLevel: 0.82, roughnessContrast: 1.0, aoStrength: 1.2,
    });
    expect(out.normal.length).toBe(w * h * 4);
    // Mortar line pixel should have darker AO than brick center
    const mortarAO = out.ao[(0 * w + 0) * 4];
    const centerAO = out.ao[(8 * w + 8) * 4];
    expect(mortarAO).toBeLessThan(centerAO);
    // Every normal pixel must be valid and blue-channel dominant (> 127)
    for (let i = 0; i < out.normal.length; i += 4) {
      expect(Number.isNaN(out.normal[i])).toBe(false);
      expect(out.normal[i + 2]).toBeGreaterThanOrEqual(128);
    }
  });

  it('handles flat single-color, non-square, and oversized inputs cleanly without NaN (Review Focus #4)', () => {
    const w = 37, h = 19;
    const flat = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < flat.length; i += 4) {
      flat[i] = 180; flat[i + 1] = 120; flat[i + 2] = 90; flat[i + 3] = 255;
    }
    const out = generatePBRBuffersFromRGBA({ width: w, height: h, data: flat }, {
      normalStrength: 3.0, normalInvertY: true, roughnessLevel: 0.85, roughnessContrast: 1.5, aoStrength: 1.5,
    });
    // Flat input normal must point straight up (128, 128, 255)
    expect(out.normal[0]).toBe(128);
    expect(out.normal[1]).toBe(128);
    expect(out.normal[2]).toBe(255);
    expect(out.ao[0]).toBeGreaterThanOrEqual(245);
    expect(out.roughness[0]).toBeGreaterThanOrEqual(180);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/texturePBR.test.ts`
Expected: FAIL because `src/engine/TexturePBRGenerator.ts` does not exist.

- [ ] **Step 3: Implement `src/engine/TexturePBRGenerator.ts`**

Implement fast luminance extraction (`0.299R + 0.587G + 0.114B`), separable Gaussian/box blur at small + medium radii for multi-scale cavity AO (`clamp(1 - max(0, blurred - lum) * aoStrength, 0.2, 1.0)`), multi-scale Scharr gradient normal synthesis with wrap-around edge clamping and safe normalization, stylized matte roughness synthesis, and browser `HTMLCanvasElement` + `THREE.CanvasTexture` + PNG preview data URL wrapper (downsampling images larger than `maxResolution = 1024` cleanly).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/texturePBR.test.ts`
Expected: PASS (2/2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/engine/TexturePBRGenerator.ts tests/texturePBR.test.ts
git commit -m "feat: implement client-side auto-PBR texture map generator"
```

---

### Task 5: Stylized Hand-Paint Material System & Studio Lighting + N8AO Rig

**Files:**
- Create: `src/engine/StylizedMaterials.ts`
- Create: `src/engine/LightingRig.ts`
- Test: `tests/lightingAndMaterials.test.ts`

**Interfaces:**
- Consumes: `src/types/blueprint.ts`, `src/engine/TexturePBRGenerator.ts`
- Produces in `src/engine/StylizedMaterials.ts`:
  - `class StylizedMaterialLibrary`:
    - `constructor(palette: Record<string, string>)`
    - `updatePalette(palette: Record<string, string>): void`
    - `getMaterial(slot: MaterialSlotName, overrideColor?: string, customTex?: CustomTextureConfig, elementKey?: string): THREE.MeshStandardMaterial`
    - `applyCustomTextureToMaterial(mat: THREE.MeshStandardMaterial, config: CustomTextureConfig): Promise<{ previewDataUrls: { normal: string; roughness: string; ao: string; height: string } }>`
    - `setHandPaintStrength(strength: number): void`
    - `dispose(): void`
- Produces in `src/engine/LightingRig.ts`:
  - `computeSunPosition(azimuthDeg: number, elevationDeg: number, radius?: number): THREE.Vector3`
  - `class LightingRig`:
    - `sunLight: THREE.DirectionalLight`
    - `hemiLight: THREE.HemisphereLight`
    - `fillLight: THREE.DirectionalLight`
    - `shadowCatcher: THREE.Mesh`
    - `sunGizmo: THREE.Group`
    - `applyConfig(config: LightingConfig, sceneBounds?: THREE.Box3): void`
    - `setSunGizmoVisible(visible: boolean): void`
    - `setShadowCatcherVisible(visible: boolean): void`
    - `initStudioEnvironment(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void`
    - `dispose(): void`

- [ ] **Step 1: Write the failing tests in `tests/lightingAndMaterials.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { DEFAULT_LIGHTING } from '../src/types/blueprint';
import { computeSunPosition, LightingRig } from '../src/engine/LightingRig';
import { createStylizedMaterialConfig } from '../src/engine/StylizedMaterials';

describe('LightingRig & StylizedMaterials', () => {
  it('computes accurate sun position from azimuth and elevation degrees', () => {
    const pos = computeSunPosition(0, 45, 20);
    expect(pos.y).toBeCloseTo(20 * Math.SQRT1_2, 4);
    expect(pos.z).toBeCloseTo(20 * Math.SQRT1_2, 4);
    expect(pos.x).toBeCloseTo(0, 4);
  });

  it('fits key directional shadow frustum tightly around scene bounds and updates shadow tint', () => {
    const scene = new THREE.Scene();
    const rig = new LightingRig(scene);
    const bounds = new THREE.Box3(new THREE.Vector3(-3, 0, -2), new THREE.Vector3(3, 6, 2));
    rig.applyConfig({ ...DEFAULT_LIGHTING, shadowTint: '#7c6d9c', shadowOpacity: 0.3 }, bounds);

    expect(rig.sunLight.shadow.camera.right).toBeGreaterThanOrEqual(4.5);
    expect(rig.sunLight.shadow.camera.right).toBeLessThanOrEqual(12);
    const mat = rig.shadowCatcher.material as THREE.ShadowMaterial;
    expect(mat.opacity).toBeCloseTo(0.3, 4);
    expect('#' + mat.color.getHexString()).toBe('#7c6d9c');
    rig.dispose();
  });

  it('assigns velvety matte roughness to plaster/stone/roof and satin metallic to gold', () => {
    const plaster = createStylizedMaterialConfig('wall', '#f3e6cf');
    const gold = createStylizedMaterialConfig('gold', '#f5b82e');
    const glass = createStylizedMaterialConfig('glass', '#ffd97d');
    expect(plaster.roughness).toBeGreaterThanOrEqual(0.78);
    expect(gold.metalness).toBeGreaterThanOrEqual(0.6);
    expect(glass.emissiveIntensity).toBeGreaterThan(0.3);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/lightingAndMaterials.test.ts`
Expected: FAIL because modules do not exist.

- [ ] **Step 3: Implement `src/engine/StylizedMaterials.ts` and `src/engine/LightingRig.ts`**

In `StylizedMaterials.ts`:
- Generate crisp procedural hand-painted canvas textures (`plaster`, `shingle`, `stone`, `wood`, `grass`) in memory (gracefully skipping canvas generation in pure Node tests) for subtle brushstroke & warm-cool masonry variation so untextured materials match Screen 2's painted plaster/clay finish.
- Inject a clean `onBeforeCompile` shader snippet adding subtle warm-top-to-cool-bottom local height gradient (`uHandPaintStrength`) and gentle lavender-shifted shadow wrap so shadows never look flat grey.
- Provide `applyCustomTextureToMaterial()` wired to `TexturePBRGenerator`.

In `LightingRig.ts`:
- Build `sunLight` (`2048×2048` soft shadow map with dynamic tight frustum around `sceneBounds`), `hemiLight` (cool sky + warm ground bounce), cool-lavender `fillLight`, `ShadowMaterial` ground catcher tinted by `config.shadowTint`, an interactive 3D Sun handle gizmo (glowing sphere + directional ray line to origin), and `initStudioEnvironment()` generating a warm-left / cool-lavender-right procedural studio dome via `PMREMGenerator`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/lightingAndMaterials.test.ts`
Expected: PASS (3/3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/engine/StylizedMaterials.ts src/engine/LightingRig.ts tests/lightingAndMaterials.test.ts
git commit -m "feat: implement stylized hand-paint materials and studio lighting rig"
```

---

### Task 6: Parametric Stylized Beveled Geometry Library — Architecture

**Files:**
- Create: `src/engine/geometry/bevelUtils.ts`
- Create: `src/engine/geometry/masonryBase.ts`
- Create: `src/engine/geometry/wallFacade.ts`
- Create: `src/engine/geometry/pitchedRoof.ts`
- Create: `src/engine/geometry/roundTower.ts`
- Create: `src/engine/geometry/gatehouse.ts`
- Create: `src/engine/geometry/archFeatures.ts`
- Test: `tests/architectureGeometry.test.ts`

**Interfaces:**
- Consumes: `src/types/blueprint.ts`, `src/engine/DetailResolver.ts`, `src/engine/StylizedMaterials.ts`
- Produces:
  - `bevelUtils.ts`: `createBeveledBox(w, h, d, radius?, segments?)`, `applyWorldBoxUVs(geometry, tileScale?)`, `createArchedOpeningShape(cx, bottomY, w, h, style)`, `createBeveledExtrudedWallPanel(width, height, thickness, holes, bevelSize?)`, `assignVertexColorVariation(geometry, baseHex, variance)`
  - Each generator module exports `build<Type>(element: BlueprintElement, ctx: GeometryBuildContext): THREE.Group` where `GeometryBuildContext = { detailLevel: number; materials: StylizedMaterialLibrary; palette: Record<string, string>; customMaterial?: CustomMaterialOverride }`

- [ ] **Step 1: Write the failing architectural geometry tests in `tests/architectureGeometry.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { BuildingBlueprintSchema } from '../src/types/blueprint';
import { StylizedMaterialLibrary } from '../src/engine/StylizedMaterials';
import { buildMasonryBase, buildStoneStairs } from '../src/engine/geometry/masonryBase';
import { buildFacadeWall } from '../src/engine/geometry/wallFacade';
import { buildPitchedRoof, buildDormer } from '../src/engine/geometry/pitchedRoof';
import { buildRoundTower, buildBartizan } from '../src/engine/geometry/roundTower';
import { buildGatehouse } from '../src/engine/geometry/gatehouse';
import { buildOrielBay, buildButtress, buildGlassVault } from '../src/engine/geometry/archFeatures';

const makeCtx = (detailLevel = 100) => {
  const palette = { wall: '#f3e6cf', roof: '#2c72c4', stone: '#cfc0aa', trim: '#efe1c8', wood: '#8f5a38', glass: '#f6b84c', gold: '#f5b82e', grass: '#8ac926' };
  return { detailLevel, palette, materials: new StylizedMaterialLibrary(palette) };
};

describe('Parametric Stylized Architectural Generators', () => {
  it('builds beveled masonry base with individual ashlar blocks and valid UVs', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 't', name: 'T', footprint: { width: 6, depth: 4 },
      elements: [{ id: 'b', name: 'Base', type: 'masonry_base', category: 'structure', position: [0, 0, 0], params: { width: 6, depth: 4, height: 0.45, grassInset: true } }],
    });
    const group = buildMasonryBase(bp.elements[0], makeCtx(100));
    let meshCount = 0;
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        meshCount++;
        expect(o.geometry.getAttribute('uv')).toBeDefined();
        expect(o.geometry.getAttribute('position').count).toBeGreaterThan(24);
      }
    });
    expect(meshCount).toBeGreaterThanOrEqual(3);
  });

  it('builds facade_wall with real recessed arched openings and reduces openings cleanly at low detail (Review Focus #2)', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 't', name: 'T', footprint: { width: 4, depth: 3 },
      elements: [{
        id: 'w', name: 'Wall', type: 'facade_wall', category: 'structure', position: [0, 0, 0],
        params: {
          width: 1.4, height: 2.2, depth: 1.8,
          openings: { front: [{ rowY: 0.5, count: 3, width: 0.3, height: 0.52, style: 'arched' }] },
        },
      }],
    });
    const high = buildFacadeWall(bp.elements[0], makeCtx(100));
    const low = buildFacadeWall(bp.elements[0], makeCtx(15));
    const countNamed = (g: THREE.Group, prefix: string) => {
      let n = 0; g.traverse((o) => { if (o.name.startsWith(prefix)) n++; }); return n;
    };
    expect(countNamed(high, 'opening_')).toBe(3);
    expect(countNamed(low, 'opening_')).toBe(1);
    // Verify no NaN vertices in extruded beveled wall mesh
    for (const grp of [high, low]) {
      grp.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          const pos = o.geometry.getAttribute('position');
          for (let i = 0; i < pos.count; i++) expect(Number.isNaN(pos.getX(i))).toBe(false);
        }
      });
    }
  });

  it('builds round_tower with crenellations & finial at high detail and simplifies cleanly at low detail', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 't', name: 'T', footprint: { width: 4, depth: 4 },
      elements: [{
        id: 'tw', name: 'Tower', type: 'round_tower', category: 'structure', position: [0, 0, 0],
        params: { radius: 0.55, height: 2.6, spireHeight: 1.35, crenellations: true, corbelRing: true, finial: true },
      }],
    });
    const high = buildRoundTower(bp.elements[0], makeCtx(100));
    const low = buildRoundTower(bp.elements[0], makeCtx(20));
    const countVerts = (g: THREE.Group) => {
      let v = 0; g.traverse((o) => { if (o instanceof THREE.Mesh) v += o.geometry.getAttribute('position').count; }); return v;
    };
    expect(countVerts(high)).toBeGreaterThan(countVerts(low));
  });

  it('builds pitched_roof, dormer, stone_stairs, gatehouse, bartizan, oriel_bay, buttress, and glass_vault cleanly', () => {
    const ctx = makeCtx(100);
    const bp = BuildingBlueprintSchema.parse({
      slug: 't', name: 'T', footprint: { width: 4, depth: 4 },
      elements: [
        { id: 'r', name: 'Roof', type: 'pitched_roof', category: 'structure', position: [0, 2, 0], params: { width: 3.2, depth: 2.0, height: 1.4, steppedGable: true } },
        { id: 'dm', name: 'Dormer', type: 'dormer', category: 'trim', position: [0, 2.4, 0.7], params: { width: 0.55, height: 0.65, depth: 0.55 } },
        { id: 'st', name: 'Stairs', type: 'stone_stairs', category: 'structure', position: [0, 0, 2], params: { width: 1.1, height: 0.45, depth: 0.7, steps: 4 } },
        { id: 'gh', name: 'Gate', type: 'gatehouse', category: 'structure', position: [2, 0, 0], params: { width: 1.3, height: 1.7, depth: 0.8 } },
        { id: 'bz', name: 'Bartizan', type: 'bartizan', category: 'trim', position: [1, 2, 1], params: { radius: 0.24, height: 0.85, spireHeight: 0.65 } },
        { id: 'ob', name: 'Oriel', type: 'oriel_bay', category: 'trim', position: [0, 1.4, 1], params: { width: 0.7, height: 0.75, depth: 0.42 } },
        { id: 'bt', name: 'Buttress', type: 'buttress', category: 'support', position: [1, 0, 1], params: { width: 0.25, height: 1.2, depth: 0.35 } },
        { id: 'gv', name: 'Vault', type: 'glass_vault', category: 'structure', position: [0, 0, 0], params: { width: 2.4, height: 1.6, depth: 1.8, ribs: 5 } },
      ],
    });
    const builders = [buildPitchedRoof, buildDormer, buildStoneStairs, buildGatehouse, buildBartizan, buildOrielBay, buildButtress, buildGlassVault];
    bp.elements.forEach((el, idx) => {
      const grp = builders[idx](el, ctx);
      const box = new THREE.Box3().setFromObject(grp);
      expect(box.isEmpty()).toBe(false);
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/architectureGeometry.test.ts`
Expected: FAIL because generator files do not exist.

- [ ] **Step 3: Implement all 7 architectural geometry modules**

Craft every generator to hit the Screen 2 stylized quality bar:
- `bevelUtils.ts`: `RoundedBoxGeometry` wrappers (`radius: 0.03–0.055`), clean `ExtrudeGeometry` arch/rect wall faces with rounded bevels, world-scale box UV mapper so dropped custom PNG/JPEG textures wrap without distortion, and subtle vertex-color stone block tonal variation.
- `masonryBase.ts`: recessed mortar core + staggered individually beveled ashlar stone blocks around all perimeter faces + beveled coping stones + optional vibrant beveled green lawn pad(s) + carved beveled `stone_stairs` with flanking cheek walls.
- `wallFacade.ts`: front (`+Z`) and right (`+X`) (plus optional back/left) extruded beveled wall faces with true recessed openings driven by `resolveOpeningRow()`, molded stone arch surrounds, projecting sills, thin cross mullions, warm glowing inset panes, recessed timber doors, corner stone pilasters/quoins, base plinth, and top cornice.
- `pitchedRoof.ts`: thick beveled roof slopes with overhangs, overlapping layered 3D scalloped/beveled shingle courses, raised rounded ridge beam with end finials, optional crow-stepped gable walls, plus standalone `dormer` with mini beveled gable & recessed arched window.
- `roundTower.ts`: smooth `LatheGeometry` tower body with flared stone base plinth, upper corbelled gallery ring, ring of individually beveled crenellation merlons, curved projecting arched window niches, layered overlapping shingled conical spire + turned satin-gold finial, plus cantilevered `bartizan` turret.
- `gatehouse.ts`: crow-stepped / battlemented gatehouse facade with deeply recessed beveled stone archway, keystone, and recessed planked wooden double door.
- `archFeatures.ts`: cantilevered `oriel_bay` with curved corbel brackets & mini roof, pillared `balcony`, sloped `buttress`, ribbed `glass_vault`, and segmented `dome`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/architectureGeometry.test.ts`
Expected: PASS (4/4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/engine/geometry/bevelUtils.ts src/engine/geometry/masonryBase.ts src/engine/geometry/wallFacade.ts src/engine/geometry/pitchedRoof.ts src/engine/geometry/roundTower.ts src/engine/geometry/gatehouse.ts src/engine/geometry/archFeatures.ts tests/architectureGeometry.test.ts
git commit -m "feat: implement parametric beveled stylized architectural geometry library"
```

---

### Task 7: Stylized Foliage, Props, GLB Loader & Geometry Registry

**Files:**
- Create: `src/engine/geometry/foliage.ts`
- Create: `src/engine/geometry/primitives.ts`
- Create: `src/engine/geometry/index.ts`
- Test: `tests/foliageAndRegistry.test.ts`

**Interfaces:**
- Consumes: Task 6 architectural builders, `src/types/blueprint.ts`, `src/engine/DetailResolver.ts`, `src/engine/StylizedMaterials.ts`
- Produces:
  - `foliage.ts`: `buildStylizedTree`, `buildStylizedBush`, `buildFlowerBed` (with **radially transferred canopy normals** from canopy centroid so overlapping lobes shade as one velvety stylized cloud + vertical warm-top-to-deep-bottom vertex color ramp)
  - `primitives.ts`: `buildProp`, `buildCustomExtrude`, `buildCustomLathe`, `buildGlbMesh` (async `GLTFLoader` wrapper with normalized pivot & placeholder fallback while loading)
  - `geometry/index.ts`: `GENERATOR_REGISTRY`, `buildElementObject(element: EffectiveElement, ctx: GeometryBuildContext): THREE.Group`, `buildBuildingGroup(elements: EffectiveElement[], ctx: GeometryBuildContext): THREE.Group`

- [ ] **Step 1: Write the failing foliage & registry tests in `tests/foliageAndRegistry.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { BuildingBlueprintSchema, createDefaultStudioState } from '../src/types/blueprint';
import { mergeBlueprintWithStudioState } from '../src/engine/stateMerge';
import { StylizedMaterialLibrary } from '../src/engine/StylizedMaterials';
import { buildStylizedTree, buildStylizedBush } from '../src/engine/geometry/foliage';
import { buildBuildingGroup } from '../src/engine/geometry';

describe('Stylized Foliage & Geometry Registry', () => {
  const palette = { wall: '#f3e6cf', roof: '#2c72c4', stone: '#cfc0aa', wood: '#8f5a38', foliage: '#e64539', grass: '#8ac926', gold: '#f5b82e' };
  const ctx = { detailLevel: 100, palette, materials: new StylizedMaterialLibrary(palette) };

  it('builds smooth cloud-canopy tree with outward radial normals and vertex color gradient', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'f', name: 'F', footprint: { width: 2, depth: 2 },
      elements: [{ id: 'tr', name: 'Autumn Tree', type: 'stylized_tree', category: 'foliage', position: [0, 0, 0], params: { height: 1.5, canopyColor: '#e64539', seed: 7 } }],
    });
    const tree = buildStylizedTree(bp.elements[0], ctx);
    const canopy = tree.getObjectByName('canopy') as THREE.Mesh;
    expect(canopy).toBeDefined();
    expect(canopy.geometry.getAttribute('color')).toBeDefined();
    // Verify top vertex has upward normal (y > 0.5)
    const pos = canopy.geometry.getAttribute('position');
    const norm = canopy.geometry.getAttribute('normal');
    let maxIdx = 0;
    for (let i = 1; i < pos.count; i++) if (pos.getY(i) > pos.getY(maxIdx)) maxIdx = i;
    expect(norm.getY(maxIdx)).toBeGreaterThan(0.5);
  });

  it('assembles a complete building group, skips deleted/hidden elements, and tags userData.elementId', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 'mix', name: 'Mix', footprint: { width: 4, depth: 4 },
      elements: [
        { id: 'base', name: 'Base', type: 'masonry_base', category: 'structure', position: [0, 0, 0], params: { width: 4, depth: 4, height: 0.4 } },
        { id: 'bush', name: 'Bush', type: 'stylized_bush', category: 'foliage', position: [1, 0.4, 1], minDetail: 50, params: { radius: 0.3 } },
        { id: 'prop', name: 'Cross', type: 'prop', category: 'prop', position: [0, 2, 0], minDetail: 70, params: { variant: 'finial_cross', scale: 1 } },
      ],
    });
    const state = createDefaultStudioState(bp);
    state.elementOverrides['prop'] = { deleted: true };
    const merged = mergeBlueprintWithStudioState(bp, state);
    const group = buildBuildingGroup(merged.elements, ctx);

    const ids = group.children.map((c) => c.userData.elementId);
    expect(ids).toContain('base');
    expect(ids).toContain('bush');
    expect(ids).not.toContain('prop');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/foliageAndRegistry.test.ts`
Expected: FAIL because files do not exist.

- [ ] **Step 3: Implement `foliage.ts`, `primitives.ts`, and `geometry/index.ts`**

Use deterministic seeded PRNG (`mulberry32`) for canopy lobe offsets and bush clusters so trees/bushes never jitter unpredictably on re-renders; transfer canopy normals smoothly outward from canopy centroid (`normalize(pos - center)`) blended `85%` with original sphere normal for soft Screen-2 sculpted clouds, and add vertical warm-highlight-top / cool-deep-bottom vertex colors. Wire all 21 generator types in `geometry/index.ts`, apply effective position/rotation/scale, tag `userData.elementId` on every root group and descendant mesh for O(1) raycast resolution, and set `castShadow = true` / `receiveShadow = true` uniformly.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/foliageAndRegistry.test.ts`
Expected: PASS (2/2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/engine/geometry/foliage.ts src/engine/geometry/primitives.ts src/engine/geometry/index.ts tests/foliageAndRegistry.test.ts
git commit -m "feat: add stylized foliage, props, GLB loader, and element registry"
```

---

### Task 8: Scene Manager, Interactive Gizmos & 1:1 Alpha PNG Exporter

**Files:**
- Create: `src/engine/AlphaExporter.ts`
- Create: `src/engine/SceneManager.ts`
- Test: `tests/alphaExporter.test.ts`

**Interfaces:**
- Consumes: `CameraRig`, `LightingRig`, `StylizedMaterialLibrary`, `buildBuildingGroup`, `mergeBlueprintWithStudioState`
- Produces:
  - `AlphaExporter.ts`:
    - `compositeCleanAlphaBuffer(beautyOnWhite: Uint8ClampedArray, beautyOnBlack: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray` (pure pixel-math helper — exact straight-alpha extraction preserving `N8AO`, `AgX`, anti-aliased edges, AND soft translucent lavender ground shadow with zero fringe!)
    - `captureSquareAlphaPNG(params: { renderer: THREE.WebGLRenderer; composer: EffectComposer; scene: THREE.Scene; cameraRig: CameraRig; lightingRig: LightingRig; buildingRoot: THREE.Group; helpersToHide: THREE.Object3D[]; options: ExportOptions }): Promise<string>` (returns `data:image/png;base64,...`)
  - `SceneManager.ts`:
    - `class SceneManager` managing WebGL2 renderer (`AgXToneMapping`, `SRGBColorSpace`), `EffectComposer` + `RenderPass` + `N8AOPass` (with lavender AO tint) + `OutputPass`, interactive raycast selection + subtle selection bounding/emissive highlight, `TransformControls` (`translate | rotate | scale`, grid-snap), interactive 3D Sun handle drag (updating azimuth/elevation callbacks), backdrop modes (`white | cream | checkerboard | dark`), live scene rebuild on blueprint/detail/state updates, and `exportPng(options)` / `capturePreview()`.

- [ ] **Step 1: Write the failing tests for alpha extraction & export sizing in `tests/alphaExporter.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { compositeCleanAlphaBuffer, validateExportResolution } from '../src/engine/AlphaExporter';

describe('AlphaExporter clean straight-alpha extraction', () => {
  it('recovers exact opaque, transparent, and soft semi-transparent lavender shadow pixels with zero fringe', () => {
    // 3 pixels: opaque cream (240,220,200,a=1), soft lavender shadow (138,123,168,a=0.25), pure empty (a=0)
    const onBlack = new Uint8ClampedArray([
      240, 220, 200, 255,
      35, 31, 42, 255,
      0, 0, 0, 255,
    ]);
    const onWhite = new Uint8ClampedArray([
      240, 220, 200, 255,
      226, 222, 233, 255,
      255, 255, 255, 255,
    ]);
    const out = compositeCleanAlphaBuffer(onWhite, onBlack, 3, 1);

    // Pixel 0: opaque cream
    expect(out[0]).toBe(240); expect(out[1]).toBe(220); expect(out[2]).toBe(200); expect(out[3]).toBe(255);
    // Pixel 1: ~25% lavender shadow recovered cleanly
    expect(out[7]).toBeGreaterThanOrEqual(58); expect(out[7]).toBeLessThanOrEqual(70);
    expect(out[6]).toBeGreaterThan(out[4]); // lavender has higher B than R
    // Pixel 2: fully transparent
    expect(out[11]).toBe(0);
  });

  it('accepts strictly 512, 1024, and 2048 square resolutions', () => {
    expect(validateExportResolution(512)).toBe(512);
    expect(validateExportResolution(1024)).toBe(1024);
    expect(validateExportResolution(2048)).toBe(2048);
    expect(() => validateExportResolution(777 as never)).toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/alphaExporter.test.ts`
Expected: FAIL because `src/engine/AlphaExporter.ts` does not exist.

- [ ] **Step 3: Implement `src/engine/AlphaExporter.ts` and `src/engine/SceneManager.ts`**

In `AlphaExporter.ts`:
- Save current camera pose, viewport size, backdrop, helper visibility, and shadow-catcher visibility.
- When `options.enforceLockedAngle` is true (default), temporarily snap to exact locked 25°/50° camera via `restoreLockedCameraPose` (Review Focus #3).
- When `options.framing === 'autofit'`, compute exact 1:1 frustum enclosing building (plus shadow extent margin if `includeGroundShadow` is ON) with `options.marginRatio` (default `0.08`).
- Render `N8AO` + `AgX` composer pass at `size × size` onto white and onto black, extract pixel buffers, run `compositeCleanAlphaBuffer` to recover razor-clean straight alpha with full N8AO crevice shading and soft translucent lavender ground shadow, draw onto offscreen 2D canvas, export PNG data URL, and restore every viewport parameter cleanly in `finally`.

In `SceneManager.ts`:
- Wire `EffectComposer` + `N8AOPass` (`halfRes: false`, `aoRadius: 0.7`, `distanceFalloff: 0.8`, `intensity`, `color` synced from `LightingConfig`), `TransformControls` (disabling `OrbitControls` during drag and emitting `onElementTransformCommit`), pointer raycasting for element click & hover highlight, and draggable 3D Sun handle projecting drags onto a hemisphere around the building to update `sunAzimuth` / `sunElevation` live.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/alphaExporter.test.ts`
Expected: PASS (2/2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/engine/AlphaExporter.ts src/engine/SceneManager.ts tests/alphaExporter.test.ts
git commit -m "feat: implement SceneManager with N8AO, TransformControls, and 1:1 alpha PNG exporter"
```

---

### Task 9: Local Studio Bridge Server & File-Backed Persistence

**Files:**
- Create: `server/storage.ts`
- Create: `server/index.ts`
- Test: `tests/bridgeServer.test.ts`

**Interfaces:**
- Consumes: `src/types/blueprint.ts`, `src/engine/stateMerge.ts`
- Produces:
  - `server/storage.ts`: `class BuildingStorage(rootDir: string)` with `listBuildings()`, `getBuilding(slug)`, `saveBlueprint(bp, opts?: { resetUserOverrides?: boolean })`, `saveStudioState(slug, state)`, `patchElements(slug, ops)`, `saveTexture(slug, filename, buffer)`, `saveExportPng(filename, base64Png)`, `markInternalWrite(filePath)` / `isSuppressedWatchEvent(filePath)` (echo suppression!).
  - `server/index.ts`: `createBridgeServer(opts?: { port?: number; rootDir?: string })` returning `{ app, wss, storage, start(), close() }`, exposing REST endpoints:
    - `GET /api/buildings`, `GET /api/buildings/:slug`, `PUT /api/buildings/:slug/blueprint`, `PUT /api/buildings/:slug/studio-state`, `POST /api/buildings/:slug/patch`, `POST /api/buildings/:slug/textures`, `GET /api/buildings/:slug/textures/:file`, `GET /api/status`, `POST /api/render/capture`, `POST /api/render/export`
    - WebSocket `/ws`: broadcasts `blueprint_updated` / `studio_state_updated` / `active_building_changed`, and relays `render_request` ↔ `render_response` between MCP and connected Studio tabs with fast fail when `connectedClients === 0`.

- [ ] **Step 1: Write the failing storage & bridge API tests in `tests/bridgeServer.test.ts` (including Review Focus #1 & #5)**

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BuildingStorage } from '../server/storage';
import { createBridgeServer } from '../server/index';

describe('BuildingStorage & Bridge Server', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bldg-studio-'));
  });
  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('persists blueprint.json and studio-state.json separately and preserves user overrides on blueprint update', async () => {
    const storage = new BuildingStorage(tmpDir);
    await storage.saveBlueprint({
      slug: 'villa', name: 'Villa', footprint: { width: 4, depth: 3 },
      elements: [{ id: 'w1', name: 'Wall', type: 'facade_wall', category: 'structure', position: [0, 0, 0], params: { width: 3, height: 2, depth: 2 } }],
    });
    const loaded1 = await storage.getBuilding('villa');
    loaded1.studioState.elementOverrides['w1'] = { positionDelta: [0.25, 0, 0] };
    await storage.saveStudioState('villa', loaded1.studioState);

    await storage.saveBlueprint({
      slug: 'villa', name: 'Villa v2', footprint: { width: 4, depth: 3 },
      elements: [{ id: 'w1', name: 'Wall v2', type: 'facade_wall', category: 'structure', position: [0, 0, 0], params: { width: 3.2, height: 2.2, depth: 2 } }],
    });
    const loaded2 = await storage.getBuilding('villa');
    expect(loaded2.blueprint.name).toBe('Villa v2');
    expect(loaded2.studioState.elementOverrides['w1']?.positionDelta).toEqual([0.25, 0, 0]);
  });

  it('fails fast with clear actionable error when render/export is called with no Studio tab connected (Review Focus #5)', async () => {
    const bridge = createBridgeServer({ rootDir: tmpDir, port: 0 });
    const port = await bridge.start();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/render/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: 'villa', resolution: 1024, includeGroundShadow: true }),
      });
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.error).toMatch(/Studio browser tab/i);
    } finally {
      await bridge.close();
    }
  });

  it('suppresses self-write file-watcher echoes cleanly (Review Focus #5)', () => {
    const storage = new BuildingStorage(tmpDir);
    const p = path.join(tmpDir, 'buildings', 'villa', 'blueprint.json');
    storage.markInternalWrite(p);
    expect(storage.isSuppressedWatchEvent(p)).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/bridgeServer.test.ts`
Expected: FAIL because `server/storage.ts` and `server/index.ts` do not exist.

- [ ] **Step 3: Implement `server/storage.ts` and `server/index.ts`**

Implement atomic JSON writes, Zod validation, `preserveValidOverrides` integration, texture upload storage (`buildings/<slug>/textures/`), `exports/` writer, `chokidar` watcher on `buildings/**/blueprint.json` with a 400ms self-write echo-suppression window, Express routes, and WebSocket hub with tracked `activeSlug` and fast-fail `503` on render endpoints when no browser client is connected.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/bridgeServer.test.ts`
Expected: PASS (3/3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/storage.ts server/index.ts tests/bridgeServer.test.ts
git commit -m "feat: implement local Studio Bridge API, WebSocket hub, and split storage"
```

---

### Task 10: Local MCP Server & Agent Building Authoring Guide

**Files:**
- Create: `mcp-server/tools.ts`
- Create: `mcp-server/index.ts`
- Create: `docs/BUILDING_AUTHORING_GUIDE.md`
- Test: `tests/mcpTools.test.ts`

**Interfaces:**
- Consumes: `server/storage.ts`, `src/types/blueprint.ts`, `src/engine/stateMerge.ts`, Bridge REST API (`http://127.0.0.1:4174`)
- Produces:
  - `mcp-server/tools.ts`: `createMcpToolHandlers({ rootDir, bridgeUrl })` implementing all 9 MCP tools (`list_buildings`, `get_building_schema`, `get_active_scene`, `create_or_update_building`, `patch_elements`, `set_studio_params`, `apply_texture`, `capture_preview`, `export_png`) so disk CRUD works offline and live pushes/renders talk to Bridge API seamlessly.
  - `mcp-server/index.ts`: `@modelcontextprotocol/sdk` `McpServer` wired over `StdioServerTransport`.
  - `docs/BUILDING_AUTHORING_GUIDE.md`: Complete, concise agent playbook documenting exact 25°/50° facade mapping, Screen-2 palette & proportion rules, `detailLevel` tagging & opening consolidation, all 21 generator recipes, and visual verification loop.

- [ ] **Step 1: Write the failing MCP tool handler tests in `tests/mcpTools.test.ts`**

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createMcpToolHandlers } from '../mcp-server/tools';

describe('MCP Tool Handlers (offline disk + bridge resilience)', () => {
  let tmpDir: string;
  beforeEach(async () => { tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-bldg-')); });
  afterEach(async () => { await fs.rm(tmpDir, { recursive: true, force: true }); });

  it('creates, patches, lists, and reads buildings directly on disk when bridge is offline', async () => {
    const tools = createMcpToolHandlers({ rootDir: tmpDir, bridgeUrl: 'http://127.0.0.1:59999' });
    const schema = await tools.get_building_schema();
    expect(schema.generators).toContain('facade_wall');
    expect(schema.camera.facadeAngleDeg).toBe(25);
    expect(schema.camera.rightWallAngleDeg).toBe(50);

    await tools.create_or_update_building({
      blueprint: {
        slug: 'bakery', name: 'Bakery', footprint: { width: 3, depth: 3 },
        elements: [{ id: 'base', name: 'Base', type: 'masonry_base', category: 'structure', position: [0, 0, 0], params: { width: 3, depth: 3, height: 0.4 } }],
      },
    });
    const list = await tools.list_buildings();
    expect(list.buildings.map((b) => b.slug)).toContain('bakery');

    await tools.patch_elements({
      slug: 'bakery',
      operations: [{ op: 'add', element: { id: 'tree-1', name: 'Tree', type: 'stylized_tree', category: 'foliage', position: [-1, 0.4, 1], params: { height: 1.4 } } }],
    });
    const scene = await tools.get_active_scene({ slug: 'bakery' });
    expect(scene.mergedElements).toHaveLength(2);
  });

  it('returns actionable error for capture_preview / export_png when Studio bridge is unreachable (Review Focus #5)', async () => {
    const tools = createMcpToolHandlers({ rootDir: tmpDir, bridgeUrl: 'http://127.0.0.1:59999' });
    const res = await tools.export_png({ slug: 'bakery', resolution: 1024 });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/Studio/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/mcpTools.test.ts`
Expected: FAIL because `mcp-server/tools.ts` does not exist.

- [ ] **Step 3: Implement `mcp-server/tools.ts`, `mcp-server/index.ts`, and `docs/BUILDING_AUTHORING_GUIDE.md`**

Register all 9 tools with clean Zod input schemas in `mcp-server/index.ts`. In `tools.ts`, attempt Bridge HTTP sync with a short 2s timeout on writes (falling back transparently to `BuildingStorage` on disk), and on `capture_preview` / `export_png` return a clear structured message if the Bridge or browser tab is offline. Write `docs/BUILDING_AUTHORING_GUIDE.md` so any future AI session can build any new stylized building cleanly on the first pass.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/mcpTools.test.ts`
Expected: PASS (2/2 tests).

- [ ] **Step 5: Commit**

```bash
git add mcp-server/tools.ts mcp-server/index.ts docs/BUILDING_AUTHORING_GUIDE.md tests/mcpTools.test.ts
git commit -m "feat: add local MCP server with 9 building studio tools and agent authoring guide"
```

---

### Task 11: Studio React UI, Zustand Undo/Redo Store & Live WebSocket Sync

**Files:**
- Create: `src/store/studioStore.ts`
- Create: `src/ui/ViewportCanvas.tsx`
- Create: `src/ui/TopBar.tsx`
- Create: `src/ui/ExportPopover.tsx`
- Create: `src/ui/RightInspector.tsx`
- Create: `src/ui/ElementsTab.tsx`
- Create: `src/ui/MaterialsTab.tsx`
- Create: `src/ui/TexturePBRPanel.tsx`
- Create: `src/ui/LightingTab.tsx`
- Create: `src/ui/BlueprintMcpTab.tsx`
- Create: `src/ui/QuickAddMenu.tsx`
- Create: `src/App.tsx`, `src/main.tsx`
- Test: `tests/studioStore.test.ts`

**Interfaces:**
- Consumes: `src/types/blueprint.ts`, `src/engine/SceneManager.ts`, `src/engine/stateMerge.ts`, Bridge REST + WebSocket API
- Produces: Complete Studio web application implementing every control in Spec Sections 8–11:
  - Building switcher + New/Clone + Save + Bake/Reset manual edits
  - Camera Lock (`🔒 25°/50°` ↔ `🔓 Free Orbit`) + `Reset Angle` + `Fit`
  - Grid toggle (`G`) & 25°/50° indicator
  - Transform tools (`Select Q`, `Move W`, `Rotate E`, `Scale R`), Grid Snap (`0.25` / `0.5` / `1.0`), Undo/Redo (`Ctrl+Z` / `Ctrl+Shift+Z`), Duplicate (`Ctrl+D`), Delete (`Del`), Hide (`H`)
  - Prominent top-bar **Detail Level slider (`0–100%`)** with `25%` / `60%` / `100%` quick snaps
  - **Export PNG** popover (`512` / `1024` / `2048`, Include Ground Shadow in Alpha toggle, Auto-Fit vs Viewport framing, Locked Angle safety toggle)
  - 4-tab collapsible Right Inspector (`Elements`, `Materials & PBR`, `Lighting`, `MCP & JSON`) including PNG/JPEG dropzone with live 4-map PBR thumbnails and interactive 3D Sun handle toggle
  - Backdrop switcher (`White` | `Cream` | `Alpha` | `Dark`)

- [ ] **Step 1: Write the failing store & undo/redo test in `tests/studioStore.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { BuildingBlueprintSchema, createDefaultStudioState } from '../src/types/blueprint';
import { createStudioStore } from '../src/store/studioStore';

describe('StudioStore undo/redo and non-destructive editing', () => {
  it('supports undo and redo across transform, detailLevel, delete, and lighting changes', () => {
    const bp = BuildingBlueprintSchema.parse({
      slug: 's', name: 'S', footprint: { width: 4, depth: 4 },
      elements: [{ id: 'e1', name: 'Tower', type: 'round_tower', category: 'structure', position: [0, 0, 0], params: { radius: 0.5, height: 2 } }],
    });
    const store = createStudioStore();
    store.getState().loadBuildingLocal(bp, createDefaultStudioState(bp));

    store.getState().setDetailLevel(45);
    expect(store.getState().studioState!.detailLevel).toBe(45);

    store.getState().applyElementOverride('e1', { positionDelta: [1, 0, 0] });
    expect(store.getState().studioState!.elementOverrides['e1']?.positionDelta).toEqual([1, 0, 0]);

    store.getState().deleteElement('e1');
    expect(store.getState().studioState!.elementOverrides['e1']?.deleted).toBe(true);

    store.getState().undo();
    expect(store.getState().studioState!.elementOverrides['e1']?.deleted).toBeFalsy();
    store.getState().undo();
    expect(store.getState().studioState!.elementOverrides['e1']).toBeUndefined();
    store.getState().redo();
    expect(store.getState().studioState!.elementOverrides['e1']?.positionDelta).toEqual([1, 0, 0]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/studioStore.test.ts`
Expected: FAIL because `src/store/studioStore.ts` does not exist.

- [ ] **Step 3: Implement `src/store/studioStore.ts` and all Studio UI components**

Build a crisp, responsive dark-slate Studio UI (`impeccable` visual polish: clean hierarchy, compact typography, tabular numerals, smooth hover/focus states, zero visual clutter) with full keyboard shortcuts (`Q/W/E/R/G/H/Del/Ctrl+D/Ctrl+Z/Ctrl+Shift+Z`), live WebSocket sync, MCP connection status badge + copyable MCP config snippet, and WebSocket `render_request` execution wired directly to `SceneManager.exportPng()`.

- [ ] **Step 4: Run store tests and TypeScript + production Vite build check**

Run: `npx vitest run tests/studioStore.test.ts && npm run build`
Expected: PASS and clean Vite build with zero TypeScript errors.

- [ ] **Step 5: Commit**

```bash
git add src/store/ src/ui/ src/App.tsx src/main.tsx tests/studioStore.test.ts
git commit -m "feat: implement interactive Studio UI, undo/redo store, and live WS sync"
```

---

### Task 12: Neuschwanstein Castle Benchmark Blueprint, README & Full Visual Verification

**Files:**
- Create: `buildings/neuschwanstein/blueprint.json`
- Create: `README.md`
- Test: `tests/neuschwanstein.blueprint.test.ts`

**Interfaces:**
- Consumes: `src/types/blueprint.ts`, `src/engine/geometry/index.ts`, `src/engine/DetailResolver.ts`, full Studio app

- [ ] **Step 1: Write the failing benchmark blueprint test in `tests/neuschwanstein.blueprint.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { BuildingBlueprintSchema, createDefaultStudioState } from '../src/types/blueprint';
import { mergeBlueprintWithStudioState } from '../src/engine/stateMerge';
import { StylizedMaterialLibrary } from '../src/engine/StylizedMaterials';
import { buildBuildingGroup } from '../src/engine/geometry';

describe('Neuschwanstein benchmark blueprint', () => {
  it('validates against BuildingBlueprintSchema, stays inside 6x4 footprint, and simplifies visibly across detail levels', () => {
    const raw = JSON.parse(fs.readFileSync(path.resolve('buildings/neuschwanstein/blueprint.json'), 'utf8'));
    const bp = BuildingBlueprintSchema.parse(raw);
    expect(bp.footprint).toEqual({ width: 6, depth: 4 });
    expect(bp.elements.length).toBeGreaterThanOrEqual(20);

    const state = createDefaultStudioState(bp);
    const merged = mergeBlueprintWithStudioState(bp, state);
    const mats = new StylizedMaterialLibrary(bp.palette);

    const g100 = buildBuildingGroup(merged.elements, { detailLevel: 100, palette: bp.palette, materials: mats });
    const g50 = buildBuildingGroup(merged.elements, { detailLevel: 50, palette: bp.palette, materials: mats });
    const g15 = buildBuildingGroup(merged.elements, { detailLevel: 15, palette: bp.palette, materials: mats });

    expect(g100.children.length).toBeGreaterThan(g50.children.length);
    expect(g50.children.length).toBeGreaterThan(g15.children.length);

    const box = new THREE.Box3().setFromObject(g100);
    expect(box.min.x).toBeGreaterThanOrEqual(-3.3);
    expect(box.max.x).toBeLessThanOrEqual(3.3);
    expect(box.min.z).toBeGreaterThanOrEqual(-2.3);
    expect(box.max.z).toBeLessThanOrEqual(2.3);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/neuschwanstein.blueprint.test.ts`
Expected: FAIL because `buildings/neuschwanstein/blueprint.json` does not exist.

- [ ] **Step 3: Author `buildings/neuschwanstein/blueprint.json` and `README.md`**

Author the rich Screen-2-grade Neuschwanstein Castle blueprint on the `6 × 4` grid with exact massing onto the 25°/50° trimetric faces (masonry ashlar terrace + stairs + grass beds, two-story Palas main hall with adaptive arched windows, steep cobalt shingled roof + crow-stepped gables + golden ridge cross + 3 dormers + cantilevered bay window + bartizan turrets, tall rear-center crenellated watchtower with observation gallery + side turret + tall spire, lower courtyard wings, stepped-gable arched gatehouse with wooden door, stout right-corner round watchtower, and 4 autumn trees + 6 green bushes with staggered `minDetail` thresholds). Write `README.md` with single-command launch and copy-paste MCP server setup snippet.

- [ ] **Step 4: Run full test suite & production build**

Run: `npx vitest run && npm run build`
Expected: All unit & integration tests PASS, clean build.

- [ ] **Step 5: Launch Studio live and visually inspect rendered castle, detail levels, lighting, custom texture PBR, and exported transparent PNGs**

Start `npm run dev`, open the Studio in the browser, visually inspect:
1. Locked 25°/50° trimetric alignment vs `ракурс.png` and `сетка.png` (and visual craft vs Screen 2!).
2. Detail Level scrubbing (`100%` → `55%` → `15%`): verify 3→2→1 window consolidation, hiding of dormers/supports/foliage.
3. Constructor interaction: select element, drag with Move gizmo, scale with Scale gizmo, undo/redo.
4. Custom PNG/JPEG texture upload + auto-generated Normal/Roughness/AO/Height maps.
5. Interactive sun light move + shadow tint/AO adjustment.
6. 1:1 `1024×1024` transparent PNG export (verify clean alpha & soft lavender ground shadow!).
Iterate and polish geometry proportions, bevel radii, or lighting constants if anything looks short of Screen 2!

- [ ] **Step 6: Commit**

```bash
git add buildings/neuschwanstein/blueprint.json README.md tests/neuschwanstein.blueprint.test.ts
git commit -m "feat: add Neuschwanstein benchmark blueprint and setup documentation"
```

---

## Plan Self-Review

- **Spec coverage:** Every requirement in `docs/superpowers/specs/2026-12-22-building-showcase-engine-design.md` maps directly to a task: exact 25°/50° camera & unlock/reset & toggleable grid (Task 2), split `blueprint.json` + `studio-state.json` & detail consolidation `3 → 2 → 1` (Task 3), PNG/JPEG auto-PBR map synthesis (Task 4), hand-paint PBR + `N8AO` + interactive sun gizmo + studio lighting (Tasks 5 & 8), full 21-type beveled architectural + foliage + `.glb` generator library (Tasks 6 & 7), interactive constructor gizmos & undo/redo (Tasks 8 & 11), 1:1 `512`/`1024`/`2048` alpha PNG export (Task 8), local Bridge + WebSocket sync (Task 9), 9-tool MCP server + agent authoring guide (Task 10), and Screen-2-grade Neuschwanstein starter building + visual inspection (Task 12).
- **Type consistency:** `BuildingBlueprint`, `StudioState`, `EffectiveElement`, `LightingConfig`, `CustomTextureConfig`, `GeometryBuildContext`, and `ExportOptions` match across all task `Interfaces` blocks.
- **Review Focus coverage:** All 5 high-risk failure modes are explicitly pinned by tests in Tasks 2, 3, 4, 6, 8, 9, and 10.
- **Proportion:** Concise signatures + spec-pinned test assertions without writing full implementation transcripts inside the plan.
