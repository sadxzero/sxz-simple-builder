# Painterly Gouache Shaders & Luminous Organics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade `sxz simple builder` on experimental branch `feat/procedural-materials-organics` to deliver rich artistic hand-painted rendering purely in WebGL2 (zero Blender, +0 MB external assets): 3D Voronoi/fBM Painted Normals + Hue-Shifted Gouache Light Ramp + Depth-Aware Anisotropic Kuwahara brush post-pass for hard-surface/architecture, paired with dense painterly leaf-dab foliage clouds + backlit translucency (SSS) + stepped Voronoi stylized water for living organics.

**Architecture:** Extends the existing single-program uber-shader (`src/engine/StylizedMaterials.ts`, `stylized_hand_paint_pbr_v5`) with 3D cellular Voronoi F1 + fBM normal perturbation, quantized brush planes, hue-shifted stepped gouache lighting, and backlit foliage translucency; adds a self-contained edge-preserving Anisotropic Kuwahara pass (`src/engine/PainterlyPostPass.ts`) in `SceneManager`'s `EffectComposer` (bypassed at `strength === 0` and during `aoDebugMode`); upgrades `stylized_tree` & `stylized_bush` to dense procedural alpha-tested painted leaf-dab cards with spherical outward normals + hanging vines; upgrades `src/engine/WaterShader.ts` to stepped cellular Voronoi patches, bright caustic veins, and crisp ripple rings; and adds a 1-click «Живопись» preset + Russian studio sliders in `LightingTab` and `MaterialsTab`.

**Tech Stack:** TypeScript, Three.js r187 (WebGL2 GLSL ES 3.00), Post-processing `EffectComposer` / `Pass`, Zod, Zustand, React 19, Tailwind CSS, Vitest, Headless Edge CDP verification.

**Spec:** User visual direction in conversation `10d3cf2d-0803-4b21-8283-0936fe485f8a` (combine Blender Cone / White Tower impasto painted normals + gouache shading on architecture/solids with sunlit painterly forest / mossy cliff / isometric water & backlit foliage on organics, strictly on experimental branch `feat/procedural-materials-organics`).

## Global Constraints

- Work strictly on experimental git branch `feat/procedural-materials-organics`; **never** merge to `master` or push to GitHub.
- Zero external image/ML/WASM runtime dependencies (`+0 MB` portable footprint).
- Zero-regression defaults: all new shader & lighting fields default to exact no-ops (`0`) so existing buildings open visually unchanged with `0` manual edits unless the user selects the «Живопись» preset or adjusts controls.
- All UI labels in Russian, quiet matte studio aesthetic, `EditableNumber` + `ParamResetButton` on every slider/color, zero trademarked names.
- All tasks strictly follow TDD (RED -> GREEN -> commit); final verification includes full `npx tsc --noEmit`, `npx vitest run`, `npm run build`, headless Edge WebGL2 showcase renders (including `1024×1024` alpha PNG halo check & AO Debug check), fresh whole-branch code review, and rebuilt portable package.

## Review Focus

1. **Zero-regression defaults & clean override clearing:** When new `LightingConfig` (`painterlyLighting`, `painterlyBands`, `kuwaharaStrength`, `foliageTranslucency`) and `CustomMaterialOverride` (`brushNormalStrength`, `brushFacets`, `translucency`) fields are omitted/default `0`, shaders and post-pass execute exact no-ops with `0` manual edits and zero GPU overhead for Kuwahara. (Pinned in Task 1, Task 2, Task 3, Task 6.)
2. **Halo-free transparent `1024×1024` alpha PNG export under Kuwahara + Gouache lighting:** Difference-matted transparent PNG extraction (`AlphaExporter.ts`) MUST produce exact `alpha === 0` background corners and zero dark/white fringe when `kuwaharaStrength > 0` and `painterlyLighting > 0`, and `aoDebugMode` MUST bypass Kuwahara to render pure B&W AO. (Pinned in Task 3 & Task 7.)
3. **WebGL2 / GLSL ES 3.00 NaN safety & rotation invariance:** All 3D Voronoi painted normals, brush facets, backlit SSS, and stepped water caustics must evaluate in building/local space (`hpPos`/`hpNrm` via `uBuildingRotCS`, `uSunDirection` rotated into building space or world space cleanly), guard every `pow()` base (`>= 1e-4`), and clamp every division/gradient against `0` to prevent NaN speckles on D3D11/Metal/SwiftShader. (Pinned in Task 2, Task 3, Task 5, Task 7.)
4. **Painted leaf-dab foliage quality, outward normals & user color override fidelity:** `stylized_tree` and `stylized_bush` alpha-tested leaf-dab cards must generate finite NaN-free geometry with spherical outward normals, clean `alphaMap` disposal/reuse (no GPU memory leak), detail-level scaling, hanging vines grounded cleanly above `y = 0`, and pure neutral grayscale vertex colors when user overrides foliage color. (Pinned in Task 4.)
5. **Group/subgroup inheritance, bake persistence & undo cleanliness:** New material fields (`brushNormalStrength`, `brushNormalScale`, `brushFacets`, `translucency`) must inherit through `Category -> Subgroup -> Element`, clear cleanly without ghost edits when returned to inherited default, and survive `createBakedCopyBlueprint`. (Pinned in Task 1 & Task 6.)

---

### Task 1: Schema Extensions (`CustomMaterialOverride`, `LightingConfig`, `StylizedTreeParams`)

**Files:**
- Modify: `src/types/blueprint.ts`
- Test: `tests/painterlyStyle.test.ts` (create)

**Interfaces:**
- Produces in `src/types/blueprint.ts`:
  - `CustomMaterialOverrideSchema` optional fields:
    - `brushNormalStrength?: number` (`0..1`)
    - `brushNormalScale?: number` (`0.25..8`)
    - `brushFacets?: number` (`0..1`)
    - `translucency?: number` (`0..1`)
  - `LightingConfigSchema` fields (with exact no-op defaults):
    - `painterlyLighting: number` (`0..1`, default `0`)
    - `painterlyBands: number` (`0..1`, default `0`)
    - `painterlyShadowColor: string` (default `'#3d6fa8'`)
    - `kuwaharaStrength: number` (`0..1`, default `0`)
    - `kuwaharaRadius: number` (int `2..6`, default `3`)
    - `foliageTranslucency: number` (`0..1`, default `0`)
  - `StylizedTreeParamsSchema`: `hangingVines?: boolean`.

- [ ] **Step 1: Write failing schema, default no-op, and bake persistence test in `tests/painterlyStyle.test.ts`**
- [ ] **Step 2: Run `npx vitest run tests/painterlyStyle.test.ts` -> verify FAIL**
- [ ] **Step 3: Add fields to `src/types/blueprint.ts`**
- [ ] **Step 4: Run `npx vitest run tests/painterlyStyle.test.ts tests/blueprint.schema.test.ts && npx tsc --noEmit` -> verify PASS**
- [ ] **Step 5: Commit Task 1**

---

### Task 2: 3D Voronoi Painted Normals, Hue-Shifted Gouache Light Ramp & Backlit SSS (`StylizedMaterials.ts` + `SceneManager.ts`)

**Files:**
- Modify: `src/engine/StylizedMaterials.ts`
- Modify: `src/engine/SceneManager.ts`
- Test: `tests/painterlyStyle.test.ts`

**Interfaces:**
- Produces in `src/engine/StylizedMaterials.ts`:
  - Extended `StylizedUniforms`:
    - `uBrushNormalStrength: { value: number }`
    - `uBrushNormalScale: { value: number }`
    - `uBrushFacets: { value: number }`
    - `uTranslucency: { value: number }`
    - `uGlobalPainterly: { value: number }`
    - `uGlobalPainterlyBands: { value: number }`
    - `uGlobalPainterlyShadow: { value: THREE.Color }`
    - `uGlobalFoliageSSS: { value: number }`
    - `uSunDirection: { value: THREE.Vector3 }`
    - `uIsFoliageSlot: { value: number }` (`1.0` for `foliage`/`grass`, `0.0` otherwise)
  - `StylizedMaterialLibrary.setPainterlyLightingConfig(config: Pick<LightingConfig, 'painterlyLighting' | 'painterlyBands' | 'painterlyShadowColor' | 'foliageTranslucency' | 'sunAzimuth' | 'sunElevation'>): void`
  - `customProgramCacheKey` updated to `'stylized_hand_paint_pbr_v5'`.
- Consumes in `src/engine/SceneManager.ts`: calls `this.materialLibrary.setPainterlyLightingConfig(mergedLighting)` on `lightingChanged` and extends `lightingConfigsEqual` to compare all 6 new `LightingConfig` fields.

- [ ] **Step 1: Append failing tests for new uniforms, defaults, `setPainterlyLightingConfig`, and GLSL 3D Voronoi normal painting / NaN-safe `pow` guards to `tests/painterlyStyle.test.ts`**
- [ ] **Step 2: Run `npx vitest run tests/painterlyStyle.test.ts` -> verify FAIL**
- [ ] **Step 3: Implement `hpVoronoi3D`, painted normal perturbation + flat-brush facet quantization in `#include <normal_fragment_maps>`, hue-shifted stepped gouache lighting + impasto specular + backlit SSS in `#include <opaque_fragment>`, and `SceneManager` wiring**
- [ ] **Step 4: Run `npx vitest run tests/painterlyStyle.test.ts tests/proceduralMaterials.test.ts tests/lightingAndMaterials.test.ts && npx tsc --noEmit` -> verify PASS**
- [ ] **Step 5: Commit Task 2**

---

### Task 3: Edge-Preserving Anisotropic Kuwahara Post-Pass (`PainterlyPostPass.ts` + `SceneManager.ts`)

**Files:**
- Create: `src/engine/PainterlyPostPass.ts`
- Modify: `src/engine/SceneManager.ts`
- Test: `tests/painterlyStyle.test.ts`

**Interfaces:**
- Produces in `src/engine/PainterlyPostPass.ts`:
  - `export class PainterlyPostPass extends Pass`
    - `setParams(strength: number, radius: number): void`
    - `setSize(width: number, height: number): void`
    - `dispose(): void`
    - `readonly uniforms`: `tDiffuse`, `uResolution`, `uStrength`, `uRadius`
    - Automatically sets `this.enabled = strength > 0.001` (exact 0-cost bypass when off!).
  - `export function resolvePainterlyPassEnabled(kuwaharaStrength: number, aoDebugMode: boolean): boolean`
- Algorithm: Single-pass structure-tensor-guided **Anisotropic Kuwahara** (4 directional sectors aligned to local Sobel structure tensor eigenvector, sharp variance weighting `1 / pow(max(var, 1e-5), 4)` + flat-background bypass so background pixels with zero local variance pass through untouched, preserving crisp `alpha === 0` difference matting with zero halo!).
- Consumes in `src/engine/SceneManager.ts`: inserts `PainterlyPostPass` into `EffectComposer` between `n8aoPass` and `outputPass`, updates via `applyLightingAndAO` and `setAoDebugMode`, and disposes cleanly in `dispose()`.

- [ ] **Step 1: Append failing tests for `PainterlyPostPass` creation, `enabled` toggle, `resolvePainterlyPassEnabled`, uniform clamping, resize, and GLSL zero-division guards to `tests/painterlyStyle.test.ts`**
- [ ] **Step 2: Run `npx vitest run tests/painterlyStyle.test.ts` -> verify FAIL**
- [ ] **Step 3: Implement `src/engine/PainterlyPostPass.ts` and integrate into `src/engine/SceneManager.ts`**
- [ ] **Step 4: Run `npx vitest run tests/painterlyStyle.test.ts tests/aoDebugMode.test.ts && npx tsc --noEmit` -> verify PASS**
- [ ] **Step 5: Commit Task 3**

---

### Task 4: Painterly Leaf-Dab Foliage Clouds & Hanging Vines (`foliage.ts` + `StylizedMaterials.ts`)

**Files:**
- Modify: `src/engine/StylizedMaterials.ts` (support `alphaMap` / `alphaTest` / `side: DoubleSide` cleanly on `MaterialOptions` so leaf-card materials reuse `StylizedMaterialLibrary` + Gouache + Backlit SSS!)
- Modify: `src/engine/geometry/foliage.ts`
- Test: `tests/foliageAndRegistry.test.ts`

**Interfaces:**
- Produces in `src/engine/geometry/foliage.ts`:
  - `getSharedLeafDabAlphaMap(): THREE.DataTexture` (cached 256×256 procedural soft cluster of 8 overlapping hand-painted brushstroke leaf petals; works identically in Node + Browser, zero external files).
  - Upgraded `createLeafClusterParticlesGeometry` generating dense crossed/oriented painterly leaf-dab cards with UV `[0..1]`, smooth spherical outward normals from canopy `centroid`, and rich sunlit-tip -> shadowed-base vertex color gradient (pure neutral grayscale on user color override!).
  - `createHangingVinesGeometry(...)`: curved vertical draped vine tendrils with painted leaf-dab cards (`tree_hanging_vines`, `subMinDetail = 50`, grounded strictly `y >= 0.05`) on `stylized_tree` when `hangingVines === true` (defaults `true` for `shape: 'branching'`).
  - Inner sphere core shrinks to `0.62` (tucked cleanly inside the dense leaf cloud so zero bare spheres/spikes show!).

- [ ] **Step 1: Append failing tests to `tests/foliageAndRegistry.test.ts`** verifying `getSharedLeafDabAlphaMap()` non-empty alpha coverage, `canopy_leaves` cards carrying `[0..1]` UVs + outward normals + `alphaTest > 0`, `tree_hanging_vines` on `shape: 'branching'` grounded `y >= 0`, and pure grayscale vertex colors on user color override.
- [ ] **Step 2: Run `npx vitest run tests/foliageAndRegistry.test.ts` -> verify FAIL**
- [ ] **Step 3: Implement `alphaMap` / `alphaTest` / `doubleSided` support in `StylizedMaterials.ts`, procedural `getSharedLeafDabAlphaMap`, dense leaf-dab card builder, and hanging vines in `src/engine/geometry/foliage.ts`**
- [ ] **Step 4: Run `npx vitest run tests/foliageAndRegistry.test.ts && npx tsc --noEmit` -> verify PASS**
- [ ] **Step 5: Commit Task 4**

---

### Task 5: Stepped Voronoi Stylized Water Shader (`WaterShader.ts`)

**Files:**
- Modify: `src/engine/WaterShader.ts`
- Test: `tests/waterSurface.test.ts`

**Interfaces:**
- Preserves exact `StylizedWaterShaderOptions` & `createStylizedWaterMaterial` API while upgrading `WATER_FRAGMENT_SHADER`:
  - Posterized 3-step Voronoi depth/light islands (painterly watercolor pools like Image 1 & Image 6).
  - Bright glowing electric-cyan Voronoi caustic veins with double-frequency interference.
  - Crisp concentric hard-edged animated shoreline/obstacle ripple rings (`vEdgeMask`).
  - Sharp 4-point diamond star glints + crisp stepped waterfall foam ribbons.

- [ ] **Step 1: Append failing shader assertions to `tests/waterSurface.test.ts`** verifying stepped cellular water patch math, dual-tier ripple rings, and safe guarded `pow` calls.
- [ ] **Step 2: Run `npx vitest run tests/waterSurface.test.ts` -> verify FAIL**
- [ ] **Step 3: Upgrade `WATER_FRAGMENT_SHADER` in `src/engine/WaterShader.ts`**
- [ ] **Step 4: Run `npx vitest run tests/waterSurface.test.ts && npx tsc --noEmit` -> verify PASS**
- [ ] **Step 5: Commit Task 5**

---

### Task 6: Studio UI — 1-Click «Живопись» Preset, Gouache Lighting Controls & Impasto Normal Controls (`LightingTab.tsx` + `MaterialsTab.tsx`)

**Files:**
- Modify: `src/ui/LightingTab.tsx`
- Modify: `src/ui/MaterialsTab.tsx`
- Test: `tests/studioStore.test.ts`

**Interfaces:**
- Produces in `src/ui/LightingTab.tsx`:
  - 4th preset **«Живопись»** in `LIGHTING_PRESETS` (grid 4-col: `День | Закат | Студия | Живопись`).
  - Section **«Живописный рендер (Гуашь)»**: `Живописный свет`, `Ступеньки гуаши`, `Оттенок теней` (+ 3 quick swatches: Небесный `#3d6fa8`, Индиго `#3f3a7a`, Кармин `#7a334e`), `Кистевой фильтр (Kuwahara)` + `Радиус кисти`, `Просвечивание листвы`.
- Produces in `src/ui/MaterialsTab.tsx`:
  - Inside «Процедурная фактура (3D)»: **«Мазки нормалей (Импасто)»** sliders (`Рельеф кисти`, `Плоскости мазков`, `Размер мазка`, `Просвечивание (SSS)`), all using `setProceduralField` so returning to default clears overrides cleanly.

- [ ] **Step 1: Add store round-trip & single-field reset tests for all new lighting + material fields to `tests/studioStore.test.ts`**
- [ ] **Step 2: Run `npx vitest run tests/studioStore.test.ts` -> verify PASS**
- [ ] **Step 3: Implement UI controls in `src/ui/LightingTab.tsx` and `src/ui/MaterialsTab.tsx`**
- [ ] **Step 4: Run `npx tsc --noEmit && npx vitest run tests/studioStore.test.ts tests/painterlyStyle.test.ts` -> verify PASS**
- [ ] **Step 5: Commit Task 6**

---

### Task 7: `SKILL.md` Update, Full Suite, Headless WebGL2 Visual Proof, Fresh Code Review & Portable Rebuild

**Files:**
- Modify: `.agents/skills/building-studio-architect/SKILL.md`
- Scratch verification script (NOT committed): `<artifactDir>/scratch/verify_painterly_v2.ts`

- [ ] **Step 1: Update `SKILL.md`** with concise documentation for painted normals (`brushNormalStrength`, `brushFacets`), gouache lighting (`painterlyLighting`, `painterlyBands`, `painterlyShadowColor`, `kuwaharaStrength`, `foliageTranslucency`), and painterly leaf-dab trees + `hangingVines`.
- [ ] **Step 2: Run full `npx tsc --noEmit && npx vitest run && npm run build`**
- [ ] **Step 3: Run headless Edge WebGL2 showcase verification** rendering the forest pavilion + white plaster tower with **«Живопись»** preset active (`painterlyLighting`, `painterlyBands`, `kuwaharaStrength`, `brushNormalStrength`, `brushFacets`, `foliageTranslucency`, `hangingVines`, upgraded stepped Voronoi water):
  - Verify `0` console/WebGL/GLSL errors
  - Verify `1024×1024` transparent alpha PNG export has `cornerA === 0` and clean halo-free silhouette under Kuwahara
  - Verify `aoDebugMode` bypasses Kuwahara and renders clean B&W AO
  - Visually inspect rendered screenshots via `read_file`
- [ ] **Step 4: Dispatch ONE fresh whole-branch code reviewer (`research`) on `git diff 7764e12..HEAD`**, re-grade findings, fix all Critical/Important in ONE TDD pass, commit, and rebuild portable (`npm run build:portable`).
- [ ] **Step 5: Present visual renders + branch status to user (NO merge to `master`, NO GitHub push).**
