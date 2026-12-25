# Procedural 3D Surface Shaders & Organic Generators Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade `sxz simple builder` on a dedicated feature branch (`feat/procedural-materials-organics`) with seamless GPU 3D/triplanar procedural surface shaders (`wood_grain`, `stone_moss`, `plaster_stucco`, `bark`, `shingle_grain`, edge wear/curvature highlight, upward-normal moss/snow cover, height gradient) and richer procedural organic geometry (`stylized_tree` branching skeleton, `organic_timber` hand-hewn beams/trusses/planks/stilt stairs, `layered_rock` stratified boulders/ledges).

**Architecture:** All 3D surface patterns and stylized shading modifiers inject into the existing single-program `MeshStandardMaterial` uber-shader in `src/engine/StylizedMaterials.ts` (reusing rotation-invariant `hpPos`/`hpNrm` via `uBuildingRotCS`, `vHpAO`, and Ashima 2D Simplex Noise) so every slot, auto-category group, custom subgroup, and individual element gets instant 0-recompilation slider updates and zero UV seams. Organic geometry extends the 27-generator registry cleanly to 29 generators (`organic_timber`, `layered_rock`) plus a new `'branching'` mode on `stylized_tree`, fully integrated with `QuickAddMenu`, `MaterialsTab`, `stateMerge`, `HandPaintAO`, and `SKILL.md`.

**Tech Stack:** TypeScript, Three.js r187 (WebGL2 GLSL ES 3.00 via `onBeforeCompile`), Zod, Zustand, React 19, Tailwind CSS, Vitest, Headless Edge CDP verification.

**Spec:** User Pillar 4 request in conversation `10d3cf2d-0803-4b21-8283-0936fe485f8a` ("Процедурные 3D/трипланарные материалы + богатые генераторы органики на отдельной ветке разработки").

## Global Constraints

- Work strictly on a dedicated git branch `feat/procedural-materials-organics`; **never** push to GitHub or merge into `master` until the user reviews and approves.
- Zero external runtime assets or heavy ML/WASM dependencies (`+0 MB` to portable bundle).
- 100% backward compatibility: existing blueprints with no procedural surface overrides must render unchanged with `0` manual edits on load.
- All user-facing UI labels in Russian, quiet matte studio aesthetic (zero slop, `EditableNumber` + `ParamResetButton` on every numeric/color control, zero trademarked studio/game names).
- Every task must pass `npx tsc --noEmit` and its targeted `npx vitest run` suite before moving on; final verification includes full `npx vitest run`, `npm run build`, and headless Edge WebGL2 screenshot inspection with `0` console errors.

## Review Focus

1. **Zero-regression default behavior:** When `proceduralSurface`, `edgeWear`, `topCover`, and `heightGradient` are omitted (`undefined`), shader uniforms default to exact no-ops (`uProcSurfaceKind = 0`, `uSurfaceStrength = 0`, `uEdgeWear = 0`, `uTopCover = 0`, `uHeightGradStrength = 0`) and existing blueprints incur zero visual drift or spurious `countManualEdits`. (Pinned in Task 1 & Task 2.)
2. **Rotation invariance & `fwidth` NaN safety:** All 3D procedural patterns, moss/snow cover, and height gradient evaluate in building-local space (`hpPos`, `hpNrm` via `uBuildingRotCS`), and screen-space curvature `edgeWear` clamps `max(length(fwidth(vWorldPos)), 1e-4)` so flat faces and distant sub-pixel triangles never produce NaN or white fireflies. (Pinned in Task 2 & Task 7.)
3. **WebGL2 / SwiftShader / N8AO / Alpha PNG compatibility:** The upgraded uber-shader (`stylized_hand_paint_pbr_v4`) must compile with zero GLSL errors on WebGL2 SwiftShader, keep `diffuseColor.a` intact for difference-matted transparent PNG export, and respect `aoDebugMode`. (Pinned in Task 7.)
4. **Watertight NaN-free organic geometry & user color override fidelity:** `stylized_tree` (`shape: 'branching'`), `organic_timber` (all 4 variants), and `layered_rock` (all 3 variants) must produce finite non-empty geometry grounded at `y >= 0`, respect `detailLevel`, and preserve user color overrides cleanly instead of tinting them muddy brown/green via baked vertex colors. (Pinned in Task 3, Task 4 & Task 5.)
5. **Hierarchical group inheritance & per-property reset / bake:** Procedural surface overrides set on a Category Group or Custom Subgroup inherit down to member elements via `mergeGroupChainMaterials`, allow per-element overrides and single-field reset (`resetMaterialProperty` / `resetGroupMaterialProperty` / `resetElementMaterialProperty`), and persist cleanly through `createBakedCopyBlueprint`. (Pinned in Task 1 & Task 6.)

---

### Task 1: Schema Extensions (`ProceduralSurfaceType`, `CustomMaterialOverride`, Organic Generator Schemas)

**Files:**
- Modify: `src/types/blueprint.ts`
- Test: `tests/proceduralMaterials.test.ts` (create)

**Interfaces:**
- Produces in `src/types/blueprint.ts`:
  - `PROCEDURAL_SURFACE_TYPES = ['none', 'wood_grain', 'stone_moss', 'plaster_stucco', 'bark', 'shingle_grain'] as const`
  - `ProceduralSurfaceTypeSchema`, `type ProceduralSurfaceType`
  - Optional fields on `CustomMaterialOverrideSchema`:
    - `proceduralSurface?: ProceduralSurfaceType`
    - `surfaceScale?: number` (`0.25..6`)
    - `surfaceStrength?: number` (`0..1`)
    - `edgeWear?: number` (`0..1`)
    - `topCover?: number` (`0..1`)
    - `topCoverColor?: string`
    - `heightGradient?: number` (`0..1`)
  - Extended `StylizedTreeParamsSchema`: `shape: z.enum(['round', 'layered', 'cypress', 'branching'])`, plus optional `branchCount` (`2..8`), `branchSpread` (`0.25..1.2`), `rootCount` (`0..8`).
  - `OrganicTimberParamsSchema` (`variant: 'beam' | 'truss' | 'plank_deck' | 'bridge_stairs'`, `length`, `width`, `depth`, `thickness`, `height`, `archHeight`, `warp`, `plankCount`, `stepCount`, `handrails`, `seed`) & `type OrganicTimberParams`.
  - `LayeredRockParamsSchema` (`variant: 'boulder' | 'cluster' | 'cliff_ledge'`, `width`, `depth`, `height`, `layers`, `rockCount`, `cragginess`, `mossCap`, `mossColor`, `grassTufts`, `rockColor`, `creviceColor`, `seed`) & `type LayeredRockParams`.
  - Register `'organic_timber'` and `'layered_rock'` in `GENERATOR_TYPES`, `ParamsByType`, and `RawBlueprintElementSchema`.

- [ ] **Step 1: Write the failing schema & inheritance test in `tests/proceduralMaterials.test.ts`**

Create `tests/proceduralMaterials.test.ts` testing:
1. `PROCEDURAL_SURFACE_TYPES` contains all 6 values (`none`, `wood_grain`, `stone_moss`, `plaster_stucco`, `bark`, `shingle_grain`).
2. `CustomMaterialOverrideSchema.parse({})` keeps all new procedural fields `undefined` (Review Focus #1).
3. `CustomMaterialOverrideSchema.parse({ proceduralSurface: 'stone_moss', surfaceScale: 1.8, surfaceStrength: 0.75, edgeWear: 0.45, topCover: 0.6, topCoverColor: '#5e9c38', heightGradient: 0.35 })` validates and rejects out-of-range values.
4. `GENERATOR_TYPES` includes `'organic_timber'` and `'layered_rock'`; `StylizedTreeParamsSchema` accepts `shape: 'branching'`.
5. `mergeGroupChainMaterials` + `createBakedCopyBlueprint` inherit and preserve new procedural surface fields cleanly (`Element > Subgroup > Category > Slot`, Review Focus #5).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/proceduralMaterials.test.ts`
Expected: FAIL with missing exports `PROCEDURAL_SURFACE_TYPES`, `OrganicTimberParamsSchema`, `LayeredRockParamsSchema`.

- [ ] **Step 3: Implement schema additions in `src/types/blueprint.ts`**

Add `PROCEDURAL_SURFACE_TYPES`, `ProceduralSurfaceTypeSchema`, optional procedural surface fields on `CustomMaterialOverrideSchema`, `'branching'` + branch/root params on `StylizedTreeParamsSchema`, `OrganicTimberParamsSchema`, `LayeredRockParamsSchema`, and discriminated union branches for `'organic_timber'` and `'layered_rock'`.

- [ ] **Step 4: Run test & typecheck**

Run: `npx vitest run tests/proceduralMaterials.test.ts tests/blueprint.schema.test.ts && npx tsc --noEmit`
Expected: PASS (all assertions green; note `GENERATOR_REGISTRY` stub or placeholder not needed yet until Tasks 4–5 — wait: `GENERATOR_REGISTRY: GeneratorRegistry` requires keys for every `GeneratorType`! Therefore either keep `GENERATOR_TYPES` registration in Tasks 4 & 5 OR add temporary empty stubs? Better: add `organic_timber` and `layered_rock` to `GENERATOR_TYPES` inside Tasks 4 and 5 right alongside their builders so `npx tsc --noEmit` stays 100% green at every single commit!).
Let's scope Task 1 strictly to `PROCEDURAL_SURFACE_TYPES`, `CustomMaterialOverrideSchema`, and `StylizedTreeParamsSchema` extensions, and register `organic_timber` in Task 4 and `layered_rock` in Task 5.

- [ ] **Step 5: Commit Task 1**

```bash
git add src/types/blueprint.ts tests/proceduralMaterials.test.ts
git commit -m "feat: add procedural 3D surface override schema and branching tree params"
```

---

### Task 2: Triplanar 3D Procedural Surface Shader, Edge Wear, Top-Face Cover & Height Gradient (`StylizedMaterials.ts` + `SceneManager.ts`)

**Files:**
- Modify: `src/engine/StylizedMaterials.ts`
- Modify: `src/engine/SceneManager.ts`
- Test: `tests/proceduralMaterials.test.ts`

**Interfaces:**
- Consumes: `ProceduralSurfaceType`, `CustomMaterialOverride` from `src/types/blueprint.ts`.
- Produces in `src/engine/StylizedMaterials.ts`:
  - `PROCEDURAL_SURFACE_INDEX: Record<ProceduralSurfaceType, number>` (`none: 0, wood_grain: 1, stone_moss: 2, plaster_stucco: 3, bark: 4, shingle_grain: 5`)
  - Extended `StylizedUniforms`:
    - `uProcSurfaceKind: { value: number }`
    - `uProcSurfaceScale: { value: number }`
    - `uProcSurfaceStrength: { value: number }`
    - `uEdgeWear: { value: number }`
    - `uTopCover: { value: number }`
    - `uTopCoverColor: { value: THREE.Color }`
    - `uHeightGradStrength: { value: number }`
    - `uBuildingHeight: { value: number }` (shared library uniform updated by `SceneManager.ts` from building bounds!)
  - `StylizedMaterialLibrary.setBuildingHeight(height: number): void`
  - `StylizedMaterialLibrary.syncEntryInPlace` updates all new uniforms in-place with zero shader recompilations and zero allocations.

- [ ] **Step 1: Add failing unit tests for uniform wiring & defaults to `tests/proceduralMaterials.test.ts`**

Test:
1. Fresh `StylizedMaterialLibrary` material has `uProcSurfaceKind.value === 0`, `uProcSurfaceStrength.value === 0`, `uEdgeWear.value === 0`, `uTopCover.value === 0`, `uHeightGradStrength.value === 0` (Review Focus #1).
2. `syncAllOverrides` with slot override `{ proceduralSurface: 'wood_grain', surfaceScale: 2.2, surfaceStrength: 0.8, edgeWear: 0.5, topCover: 0.4, topCoverColor: '#55aa33', heightGradient: 0.6 }` updates every uniform accurately on cached materials in place.
3. Element override `{ topCover: 0.9, topCoverColor: '#ffffff' }` overrides slot values while inheriting `proceduralSurface: 'wood_grain'` and `edgeWear: 0.5`.
4. `setBuildingHeight(8.5)` updates shared `uBuildingHeight.value` across all cached materials and clamps `< 0.5` safely to `0.5`.
5. GLSL fragment source injected by `onBeforeCompile` contains `uBuildingRotCS` rotation-invariant `hpPos`/`hpNrm` usage for procedural surface evaluation and clamped `max( length( fwidth( vWorldPos ) ), 1e-4 )` for `uEdgeWear` (Review Focus #2).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/proceduralMaterials.test.ts`
Expected: FAIL (`setBuildingHeight` / new uniforms undefined).

- [ ] **Step 3: Implement GLSL 3D procedural surface routines & uniform syncing in `src/engine/StylizedMaterials.ts` and `setBuildingHeight` call in `src/engine/SceneManager.ts`**

Shader algorithm details (evaluated in rotation-invariant building-local `hpPos`, `hpNrm`, cache key `'stylized_hand_paint_pbr_v4'`):
- Helper `hpFbm2(vec2 p)`: 3-octave Ashima `hpSimplex` FBM.
- Helper `hpTriplanarFbm(vec3 p, vec3 n, float scale)`: power-4 triplanar FBM blend.
- Procedural surface evaluator `hpEvalSurface(int kind, vec3 p, vec3 n, float scale)` returning `vec3(albedoFactor, roughDelta, heightVal)`:
  - `1` (`wood_grain`): domain-warped stretched fibers along dominant horizontal/vertical axis + elliptical growth knots + subtle plank-course grooves (`fract`), roughness lower on fibers / higher in grooves.
  - `2` (`stone_moss`): 2-scale fractured stone mineral grain + cellular mortar/cracks + subtle warm/cool mineral speckling.
  - `3` (`plaster_stucco`): soft multi-frequency hand-troweled lime blotches + subtle pitting roughness contrast.
  - `4` (`bark`): deep vertical domain-warped bark ridges along `p.y` + dark fissure cracks + subtle root-collar darkening near `p.y < 0.6`.
  - `5` (`shingle_grain`): directional weathered shingle streaks + row-step tonal variation.
- Screen-space bump perturbation in `#include <normal_fragment_maps>`: when `uProcSurfaceKind > 0.5 && uProcSurfaceStrength > 0.001`, perturb `normal` slightly using `dFdx(hpSurfHeight)` / `dFdy(hpSurfHeight)` scaled by `uProcSurfaceStrength * 0.14` (clamped safely to avoid NaN!).
- **Edge Wear (`uEdgeWear`):** compute `float curv = clamp( length( fwidth( vWorldNormal ) ) / max( length( fwidth( vWorldPos ) ), 1e-4 ), 0.0, 6.0 )`; combine geometric edge `smoothstep( 1.2, 4.2, curv ) * 0.72` with `vHpAO.y * 0.65`, brighten diffuse warmly (`+18%`) and slightly lower roughness (`-0.12`) on crisp edges.
- **Top-Face Cover (`uTopCover`, `uTopCoverColor`):** `upMask = smoothstep( 0.42, 0.86, hpNrm.y + ( nBreakup - 0.5 ) * 0.35 + ( 1.0 - vHpAO.x ) * 0.18 )`; blend `diffuseColor.rgb` toward `uTopCoverColor` and adjust roughness (`0.88` matte moss / `0.62` crisp snow based on luminance of `uTopCoverColor`) modulated by `uTopCover`.
- **Height Gradient (`uHeightGradStrength`):** `hFrac = clamp( hpPos.y / max( uBuildingHeight, 0.5 ), 0.0, 1.0 )`; ground base (`hFrac < 0.35`) gets subtle cool shadow grounding (`* 0.78`), upper crown gets warm sunlight lift (`* 1.10`), smoothly blended by `uHeightGradStrength`.
- In `src/engine/SceneManager.ts`: whenever `geometryBoundsChanged` or `isNewBuilding`, call `this.materialLibrary.setBuildingHeight(Math.max(1.0, bounds.max.y - bounds.min.y))`.

- [ ] **Step 4: Run tests & typecheck**

Run: `npx vitest run tests/proceduralMaterials.test.ts tests/lightingAndMaterials.test.ts && npx tsc --noEmit`
Expected: PASS (0 TS errors, all tests green).

- [ ] **Step 5: Commit Task 2**

```bash
git add src/engine/StylizedMaterials.ts src/engine/SceneManager.ts tests/proceduralMaterials.test.ts
git commit -m "feat: add 3D triplanar procedural surface shaders, edge wear, top cover, and height gradient"
```

---

### Task 3: Upgrade `stylized_tree` with Real Branching Skeleton (`shape: 'branching'`)

**Files:**
- Modify: `src/engine/geometry/foliage.ts`
- Test: `tests/foliageAndRegistry.test.ts`

**Interfaces:**
- Consumes: `StylizedTreeParams` (`shape: 'branching'`, `branchCount`, `branchSpread`, `rootCount`, `leafParticles`, `grassTufts`, `seed`).
- Produces: `buildStylizedTree` builds a multi-branch curved Catmull-Rom trunk + flared buttress roots + primary boughs + secondary forks, with multi-lobed canopy pads & 3D leaf sprig clusters positioned specifically around each branch crown (visible woody branching silhouette beneath foliage).

- [ ] **Step 1: Add failing test to `tests/foliageAndRegistry.test.ts`**

Test:
1. `buildStylizedTree` with `shape: 'branching'`, `branchCount: 5`, `rootCount: 4`, `leafParticles: true` produces `trunk` mesh (with significantly more vertices/branch spread than a single cylinder), `canopy` mesh, `canopy_leaves` particle mesh, and `base_grass_tufts`, with all vertices finite and `minY >= -0.02` (Review Focus #4).
2. `detailLevel: 25` vs `detailLevel: 100` scales branch sub-forks / leaf density cleanly without errors.
3. User color override on `'foliage'` / element override neutralizes baked canopy color hues cleanly (Review Focus #4).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/foliageAndRegistry.test.ts`
Expected: FAIL (`shape: 'branching'` falls through to `'round'` without branching boughs).

- [ ] **Step 3: Implement `createBranchingSkeletonGeometry` and `'branching'` canopy builder in `src/engine/geometry/foliage.ts`**

- Reuse a clean tapered tube sweep along `CatmullRomCurve3` (no external deps) for:
  1. Gnarled flared main trunk (`0 -> trunkH`) + `rootCount` radial flared buttress roots sweeping smoothly down to `y = 0`.
  2. `branchCount` (`3..7`, default `5`) primary curved boughs distributed by golden angle, arching outward (`branchSpread`) and upward, returning each bough tip position.
  3. At `detailLevel >= 45`: 2 shorter secondary forks branching from each primary bough's 55% point, returning sub-tip positions.
- Place canopy lobes (`lobeSpecs`) clustered around the returned bough/sub-branch tips (each cluster gets 2–3 flattened plump cloud lobes + `createLeafClusterParticlesGeometry` scattered across them), keeping the dark-to-warm forked bough skeleton visibly framing the underside of the crown!
- When `hasUserFoliageColorOverride` is set, use neutral luminance-only vertex gradient so any user color override tints accurately.

- [ ] **Step 4: Run tests & typecheck**

Run: `npx vitest run tests/foliageAndRegistry.test.ts && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit Task 3**

```bash
git add src/engine/geometry/foliage.ts tests/foliageAndRegistry.test.ts
git commit -m "feat: add branching skeleton mode with buttress roots to stylized_tree"
```

---

### Task 4: New Generator #28 — `organic_timber` (Hand-Hewn Beams, Curved Trusses, Plank Decks, Stilt Stairs)

**Files:**
- Create: `src/engine/geometry/organicTimber.ts`
- Modify: `src/types/blueprint.ts` (add `OrganicTimberParamsSchema` + `'organic_timber'` to `GENERATOR_TYPES`, `ParamsByType`, union)
- Modify: `src/engine/geometry/index.ts` (register `organic_timber: buildOrganicTimber`)
- Test: `tests/organicGenerators.test.ts` (create)

**Interfaces:**
- Produces: `buildOrganicTimber(element: BuildableElement, ctx: GeometryBuildContext): THREE.Group`
  - Variants:
    - `'beam'`: chamfered hand-hewn timber beam along X (`length`, `width`, `thickness`, `archHeight`, `warp`) with subtle organic bow, knot swells, and beveled end caps.
    - `'truss'`: complete A-frame / conservatory roof truss (`width` span, `height` rise, `thickness`, `archHeight`, `warp`) with twin bowed rafters, tie-beam, king-post, and diagonal knee braces.
    - `'plank_deck'`: `plankCount` staggered chamfered floorboards (`width`, `depth`, `thickness`, `warp`, `seed`) with realistic narrow gaps, per-plank slight tilt/warp, and per-plank warm/cool vertex tone variation (neutralized cleanly on user color override!).
    - `'bridge_stairs'`: rustic stilt walkway staircase (`width`, `height`, `depth`, `stepCount`, `handrails`, `warp`, `seed`) with curved gnarled stilt legs, uneven plank treads, twin stringers, and organic railings.

- [ ] **Step 1: Write failing tests in `tests/organicGenerators.test.ts`**

Test all 4 `organic_timber` variants (`beam`, `truss`, `plank_deck`, `bridge_stairs`):
1. Schema parses defaults and rejects invalid negative dimensions.
2. Each variant builds non-empty, finite, NaN-free geometry grounded near `y >= -0.02`, with expected bounding-box span matching `width`/`height`/`depth` within tolerance (Review Focus #4).
3. `bridge_stairs` with `handrails: true` produces handrail meshes and hides fine bolt/rail detail at low `detailLevel`.
4. User color override on `wood` / element keeps neutral grayscale vertex tones so custom color renders faithfully (Review Focus #4).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/organicGenerators.test.ts`
Expected: FAIL (`organic_timber` not in `GENERATOR_TYPES` / missing module).

- [ ] **Step 3: Implement `OrganicTimberParamsSchema` in `src/types/blueprint.ts`, `buildOrganicTimber` in `src/engine/geometry/organicTimber.ts`, and register in `src/engine/geometry/index.ts`**

Use chamfered extruded cross-sections swept along bowed 3D splines for beams/trusses/rails and beveled warped plank slabs for decks/treads, merging wood pieces cleanly into single draw-call meshes via `mergeGeometriesSafe` + `sanitizeGeometry`.

- [ ] **Step 4: Run tests & typecheck**

Run: `npx vitest run tests/organicGenerators.test.ts tests/blueprint.schema.test.ts && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit Task 4**

```bash
git add src/types/blueprint.ts src/engine/geometry/organicTimber.ts src/engine/geometry/index.ts tests/organicGenerators.test.ts
git commit -m "feat: add organic_timber procedural generator (beam, truss, plank_deck, bridge_stairs)"
```

---

### Task 5: New Generator #29 — `layered_rock` (Stratified Boulders, Rock Clusters & Cliff Ledges)

**Files:**
- Create: `src/engine/geometry/layeredRock.ts`
- Modify: `src/types/blueprint.ts` (add `LayeredRockParamsSchema` + `'layered_rock'` to `GENERATOR_TYPES`, `ParamsByType`, union)
- Modify: `src/engine/geometry/index.ts` (register `layered_rock: buildLayeredRock`)
- Test: `tests/organicGenerators.test.ts`

**Interfaces:**
- Produces: `buildLayeredRock(element: BuildableElement, ctx: GeometryBuildContext): THREE.Group`
  - Variants:
    - `'boulder'`: grounded angular stratified boulder (`width`, `depth`, `height`, `layers`, `cragginess`, `seed`) with horizontal sedimentary shelf steps, chiseled flat-shaded facets, and optional lush top moss cap (`mossCap`) + stylized grass tufts (`grassTufts`).
    - `'cluster'`: asymmetric hero boulder flanked by `rockCount - 1` interlocking companion boulders & scree pebbles, grounded cleanly on `y = 0`.
    - `'cliff_ledge'`: multi-tiered stepped rock terrace/waterfall backdrop (`width`, `depth`, `height`, `layers`, `mossCap`, `grassTufts`) ideal for garden ponds, waterfalls, and rocky building terraces.

- [ ] **Step 1: Append failing tests for `layered_rock` to `tests/organicGenerators.test.ts`**

Test all 3 variants (`boulder`, `cluster`, `cliff_ledge`):
1. Schema parses defaults and registers `'layered_rock'` in `GENERATOR_TYPES`.
2. Each variant generates watertight, NaN-free geometry grounded at `minY >= -0.02`, with `mossCap: true` + `grassTufts: true` adding `'moss_cap'` and `'rock_grass_tufts'` meshes (Review Focus #4).
3. Changing `seed` produces distinct deterministic geometry; user color override on `'stone'` / element neutralizes baked vertex tint cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/organicGenerators.test.ts`
Expected: FAIL (`layered_rock` not defined).

- [ ] **Step 3: Implement `LayeredRockParamsSchema`, `buildLayeredRock`, and registry wiring**

Reuse `mulberry32`, `createGrassTuftsGeometry`, `mergeGeometriesSafe`, `applyWorldBoxUVs`, and `sanitizeGeometry` so rocks share the exact hand-painted crisp chiseled aesthetic of `floating_rock_island` while grounding cleanly at `y = 0`.

- [ ] **Step 4: Run tests & typecheck**

Run: `npx vitest run tests/organicGenerators.test.ts tests/blueprint.schema.test.ts && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit Task 5**

```bash
git add src/types/blueprint.ts src/engine/geometry/layeredRock.ts src/engine/geometry/index.ts tests/organicGenerators.test.ts
git commit -m "feat: add layered_rock procedural generator (boulder, cluster, cliff_ledge)"
```

---

### Task 6: Studio UI Controls (`MaterialsTab.tsx` Procedural Surface Inspector + `QuickAddMenu.tsx` Presets)

**Files:**
- Modify: `src/ui/MaterialsTab.tsx`
- Modify: `src/ui/QuickAddMenu.tsx`
- Test: `tests/studioStore.test.ts`

**Interfaces:**
- Consumes: `PROCEDURAL_SURFACE_TYPES`, `CustomMaterialOverride` fields, `setMaterialOverride`/`resetMaterialProperty`, `setGroupMaterialOverride`/`resetGroupMaterialProperty`, `setElementMaterialOverride`/`resetElementMaterialProperty`, `addUserElement`.
- Produces:
  - Collapsible **«Процедурная фактура (3D)»** section in `src/ui/MaterialsTab.tsx` (placed directly under «Стилизация Hand-Paint», works identically across `Палитра`, `Группа / Категория / Подгруппа`, and `Элемент` scopes!):
    - 6-chip selector: `Выкл`, `Дерево`, `Камень`, `Штукатурка`, `Кора`, `Черепица`
    - When active (`!== 'none'`): `Сила фактуры` (`0..100%`) & `Масштаб` (`0.25..6`) sliders + `EditableNumber` + `ParamResetButton`
    - Always-available stylized shading sliders (even without pattern):
      - `Подсветка граней` (`edgeWear`: `0..100%`)
      - `Покрытие верха (мох/снег)` (`topCover`: `0..100%`) + `EditableHexColor` (`topCoverColor`, default `#5e9c38`, plus tiny 1-click swatches for Moss `#5e9c38` and Snow `#f2f7ff`)
      - `Градиент высоты` (`heightGradient`: `0..100%`)
  - 3 new presets in `src/ui/QuickAddMenu.tsx`:
    - **«Ветвистое дерево»** (`stylized_tree`, `shape: 'branching'`, `branchCount: 5`, `leafParticles: true`, `grassTufts: true`)
    - **«Балки / настил»** (`organic_timber`, `variant: 'truss'`)
    - **«Слоистая скала»** (`layered_rock`, `variant: 'cluster'`, `mossCap: true`, `grassTufts: true`)

- [ ] **Step 1: Add store round-trip & per-property reset test to `tests/studioStore.test.ts`**

Test: setting `proceduralSurface`, `edgeWear`, `topCover`, `topCoverColor`, `heightGradient` on a slot, category group, and element, then resetting individual properties (`resetMaterialProperty`, `resetGroupMaterialProperty`, `resetElementMaterialProperty`) and verifying Undo/Redo & `countManualEdits` cleanup (Review Focus #5).

- [ ] **Step 2: Run test to verify store behavior**

Run: `npx vitest run tests/studioStore.test.ts`
Expected: PASS (verifying store handles all new `CustomMaterialOverride` keys cleanly).

- [ ] **Step 3: Implement UI controls in `src/ui/MaterialsTab.tsx` and presets in `src/ui/QuickAddMenu.tsx`**

Wire every slider with `beginHistoryBatch` / `endHistoryBatch`, `EditableNumber`, and `ParamResetButton`; inherit baseline defaults cleanly through `inheritedGroupOverride` so subgroup/element scopes show accurate inherited defaults.

- [ ] **Step 4: Run typecheck & tests**

Run: `npx tsc --noEmit && npx vitest run tests/studioStore.test.ts tests/proceduralMaterials.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit Task 6**

```bash
git add src/ui/MaterialsTab.tsx src/ui/QuickAddMenu.tsx tests/studioStore.test.ts
git commit -m "feat: add 3D procedural surface controls to MaterialsTab and organic presets to QuickAddMenu"
```

---

### Task 7: Full Verification, Headless WebGL2 Visual Proof & `SKILL.md` Update

**Files:**
- Modify: `.agents/skills/building-studio-architect/SKILL.md` (document `organic_timber`, `layered_rock`, `stylized_tree` `shape: 'branching'`, and procedural 3D surface shader properties `proceduralSurface`, `edgeWear`, `topCover`, `heightGradient`)
- Scratch verification script (NOT committed): `<artifactDir>/scratch/verify_pillar4_webgl2.ts`

- [ ] **Step 1: Update `.agents/skills/building-studio-architect/SKILL.md`**

Update generator count (`27 -> 29`), add `organic_timber` and `layered_rock` rows to the generator table, note `stylized_tree` `shape: 'branching'`, and add a concise bullet on procedural 3D surface overrides (`proceduralSurface`, `edgeWear`, `topCover`, `heightGradient`) in `defaultMaterialOverrides`.

- [ ] **Step 2: Run full build + full Vitest suite**

Run: `npx tsc --noEmit && npx vitest run && npm run build`
Expected: `0` TS errors, all test files & tests green, clean `dist/` bundle.

- [ ] **Step 3: Run headless Edge WebGL2 visual & shader compilation verification**

Build a temporary in-memory showcase blueprint combining:
- `layered_rock` (`cluster` + `cliff_ledge` with `stone_moss` + `topCover` moss + `edgeWear`)
- `organic_timber` (`truss` + `plank_deck` + `bridge_stairs` with `wood_grain` + `edgeWear`)
- `stylized_tree` (`shape: 'branching'`, `bark` + `leafParticles: true`)
- `water_surface` (`pond` + `waterfall`)
Render via headless Edge CDP (`dist/`), verify **`0` WebGL/GLSL/console errors**, verify `aoDebugMode` toggle and transparent `1024px` alpha PNG export (Review Focus #2 & #3), and visually inspect the rendered screenshot via `read_file`!

- [ ] **Step 4: Commit final docs on `feat/procedural-materials-organics` (NO merge to `master`, NO push to GitHub)**

```bash
git add .agents/skills/building-studio-architect/SKILL.md
git commit -m "docs: document procedural 3D surface shaders and organic generators in SKILL.md"
```

- [ ] **Step 5: Present visual renders + branch diff summary to user for merge decision**
