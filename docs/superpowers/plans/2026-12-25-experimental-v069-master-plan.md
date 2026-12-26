# Master Implementation Plan — Experimental Branch v0.69 Upgrade

> **For agentic workers:** Break execution into one sub-plan per Phase (Phases 1–7) using `superpowers:subagent-driven-development` or `superpowers:executing-plans`. Each Phase must ship green (`npx tsc --noEmit`, `npx vitest run`, `npm run build`, and headless WebGL2 check) before starting the next.

**Goal:** Deliver the complete v0.69 experimental branch upgrade for `sxz simple builder`: 10×–100× load & runtime optimization, waterfall flow fix, clean 3-layer independent material architecture (Flat/Gradients, Auto-PBR, Stylized Shaders), single Hand-Paint instance, reactive used-only material palette with 3D hover highlight, unified simplified UI, Ctrl+Left-Click viewport multi-select, multi-group super-grouping, Ctrl+J duplication, bold hover highlight with cursor tooltip, artistic lighting with expressive terminator, foliage tone range shader, light-source glow/selective bloom (alpha-PNG safe), GPU particle shaders, Kernelbay-inspired fine-detail/bevel/curve generators, polygon mesh modeling + interactive builder, and instanced procedural foliage scatter around the building.

**Visual Benchmarks (verified via Steam screenshots & trailers):**
- **Minimum floor — Dragon Spot: Cozy Sandbox:** matte stylized surfaces, clear lit/shadow separation with cool lifted shadows, smooth vertical color gradients on foliage/roofs, chunky readable silhouettes, translucent water with crisp shoreline foam.
- **Geometry target — Kernelbay:** cleanly beveled/chamfered hero architecture & thick trims paired with crisp faceted rocks, tapered/bent silhouettes, subtle plank/stone irregularity, readable small props.
- **North-star — Tiny Glade:** per-stone/shingle/leaf hue-value variation, expressive warm-key/cool-shadow terminator & contact AO, soft warm emissive window/lantern bloom, fireflies/smoke/leaves particles, dense base-hugging grass/flowers/ivy grounding buildings into terrain.

**Tech Stack:** TypeScript, Three.js r187 (WebGL2 GLSL ES 3.00), `EffectComposer` + `N8AOPass` + `SelectiveBloomPass` + `PainterlyPostPass`, Web Workers / OffscreenCanvas, Zod 4, Zustand 5, React 19, Tailwind CSS 4, Express 5 + WebSocket + Chokidar, Vitest.

## Global Constraints

- Work strictly on experimental branch; never push or merge to `master` without explicit user approval.
- Zero external paid APIs or heavy ML/WASM runtime dependencies; preserve portable Windows build compatibility.
- 100% backward compatibility for existing `blueprint.json` and `studio-state.json` via transparent on-load migration (`migrateLegacyMaterialOverride`).
- All UI labels in Russian, quiet matte studio aesthetic, `EditableNumber` + `ParamResetButton` on every numeric/color control, zero trademarked names in UI.
- Difference-matted transparent `1024×1024` PNG export (`AlphaExporter.ts`) must remain halo-free (`alpha === 0` background) with Selective Bloom, Particles, Water, N8AO, and Kuwahara active.

## Review Focus

1. **Zero silent cross-layer leakage:** Toggling any of the 3 material layers (`color`, `pbr`, `stylized`) must never mutate or corrupt settings in the other two layers, nor silently multiply `color * texture.tint` or rescale `roughness` across layers.
2. **Alpha PNG export integrity with Bloom & Particles:** Emissive glow/bloom and GPU particle shaders must export cleanly to straight-alpha PNG with zero dark/white fringes and deterministic 24 FPS frame lock.
3. **No visual drift on multi-group super-grouping & ungrouping:** Re-parenting 2+ groups (including auto-categories with non-identity transforms) into a new super-group and ungrouping/baking must preserve exact world matrices (`< 1e-4` error).
4. **Performance regressions guarded by concrete budgets:** Indexed `mergeGeometriesSafe`, material-only fast path, 2-phase RAF hover raycast, on-demand shadow maps, and `InstancedMesh` foliage scatter must measurably cut cold load, draw calls, vertex count, and slider latency.
5. **Reactive palette & unified material editing under multi-select:** Adding/deleting/reassigning elements updates used-only palette immediately; hovering a palette slot highlights every matching mesh/sub-mesh; multi-selected elements batch-edit consistently.

---

## Phase 1: Performance Architecture (10×–100× Speedup) & Waterfall Fix

**Files:**
- Modify: `src/engine/WaterShader.ts`, `tests/waterSurface.test.ts`
- Modify: `src/engine/geometry/bevelUtils.ts` (`mergeGeometriesSafe` indexed merge)
- Modify: `src/engine/SceneManager.ts` (material-only fast path, shared group material keys, RAF 2-phase AABB hover raycast, `shadowMap.autoUpdate = false`, adaptive `N8AOPass` `halfRes`, time-sliced scene mount, remove `antialias`/`preserveDrawingBuffer` waste)
- Modify: `src/engine/StylizedMaterials.ts` (precomputed seamless noise/Voronoi LUT, lazy worker atlas, remove eager 12× 512px Canvas2D generation)
- Modify: `src/engine/HandPaintAO.ts` (incremental dirty-element AO + worker offload + no `geo.clone()` on shared geometries)
- Modify: `src/engine/PainterlyPostPass.ts` (half-res / faster Kuwahara pass)
- Create: `src/engine/workers/pbrWorker.ts`, `src/engine/workers/aoWorker.ts` (with graceful main-thread fallback in Node/Vitest)
- Modify: `src/engine/TexturePBRGenerator.ts` (worker bridge)
- Modify: `server/storage.ts`, `server/index.ts` (in-memory building summary cache + `GET /api/bootstrap`)
- Modify: `src/store/studioStore.ts` (single bootstrap fetch, remove redundant client Zod parse on trusted server payloads, structural-sharing Undo snapshots), `src/portable/bundledData.ts` (lazy dynamic import)

**Key Deliverables:**
- [ ] Fix waterfall direction in `WaterShader.ts` (5 `- t *` → `+ t *` sign flips) + unit test verifying downward UV flow.
- [ ] Preserve indexed `BufferGeometry` in `mergeGeometriesSafe` (3–6× vertex reduction).
- [ ] Separate `materialsOnlyChanged` from `elementsStructureChanged` in `SceneManager.ts`; remove `customMaterial ? '1' : '0'` from `paramsSig`; share `group:<groupId>` materials.
- [ ] Implement RAF-throttled 2-phase AABB + mesh hover raycaster.
- [ ] Set `shadowMap.autoUpdate = false` (dirty-flagged updates), adaptive `N8AOPass` halfRes during interaction, half-res Kuwahara, and LUT-based noise/Voronoi shader evaluation.
- [ ] Offload Auto-PBR generation & HandPaintAtlas synthesis to Web Workers; add incremental dirty-element `HandPaintAO`.
- [ ] Add server metadata cache + `GET /api/bootstrap` + eliminate triple Zod parsing + time-sliced progressive building mount + structural-sharing Undo.

---

## Phase 2: 3-Layer Independent Material Architecture, Single Hand-Paint & Reactive Palette

**Files:**
- Modify: `src/types/blueprint.ts` (`MaterialColorLayerSchema`, `MaterialPbrLayerSchema`, `MaterialStylizedLayerSchema`, `MaterialLayersSchema`, `migrateLegacyMaterialOverride`)
- Modify: `src/engine/StylizedMaterials.ts` (layer-gated `#define` compilation, solid/vertical/radial gradients, clean PBR replace/multiply blend, unified Hand-Paint, fix `crystal` layer support, `uHoverHighlight` uniform, `mat.userData.materialSlot`)
- Modify: `src/engine/stateMerge.ts`, `src/engine/SceneManager.ts` (`slotUsageMap` derivation & `setHoveredMaterialSlot`)
- Modify: `src/store/studioStore.ts` (`usedMaterialSlots`, `hoveredMaterialSlot`, layer update/toggle/reset actions)
- Modify: `src/ui/MaterialsTab.tsx`, `src/ui/TexturePBRPanel.tsx`, `src/ui/LightingTab.tsx`
- Create/Update tests: `tests/materialLayers.test.ts`, `tests/lightingAndMaterials.test.ts`

**Key Deliverables:**
- [ ] Define independent `colorLayer`, `pbrLayer`, `stylizedLayer` schemas with per-layer `enabled` toggles and non-destructive legacy migration.
- [ ] Compile shaders strictly for enabled layers; remove hidden procedural 2D bump maps on flat layer, hidden `color * tint` double multiply, and hidden `painterlyLighting` → `hpAutoBrushNormal` coupling.
- [ ] Remove duplicate Hand-Paint & foliage SSS controls from `LightingTab.tsx` and hidden `CustomTextureConfig.handPaintBlend`; leave a single unified Hand-Paint inside Layer 3.
- [ ] Derive `usedMaterialSlots` reactively from active visible/live scene elements in `SceneManager.ts`; render only project-used materials in the global palette.
- [ ] Implement 3D hover highlight of all meshes/sub-meshes using a hovered palette material via GPU `uHoverHighlight`.

---

## Phase 3: Simplified Unified UI, Ctrl+Click Multi-Select, Group-of-Groups, Ctrl+J & Cursor Hover

**Files:**
- Modify: `src/ui/MaterialsTab.tsx`, `src/ui/ElementsTab.tsx`, `src/ui/ViewportCanvas.tsx`, `src/ui/TopBar.tsx`, `src/ui/BlueprintMcpTab.tsx`, `src/ui/ExportPopover.tsx`
- Modify: `src/ui/shortcuts.ts`, `src/App.tsx`
- Modify: `src/store/studioStore.ts`, `src/engine/groupTransform.ts`, `src/engine/SceneManager.ts`
- Update tests: `tests/sceneManagerGroups.test.ts`, `tests/groupTransform.test.ts`, `tests/studioStore.test.ts`, `tests/hotkeysAndUi.test.ts`

**Key Deliverables:**
- [ ] Unify material editing across global palette, viewport selection, and outliner: always show active material badge (`● Slot` + active layers), default to editing the object's shared material slot with explicit 1-click switch to local override, support material slot reassignment, and fix multi-select batch material editing.
- [ ] Deduplicate UI controls across `TopBar`, `BlueprintMcpTab`, `LightingTab`, `MaterialsTab`, and fix `ExportPopover` VFX detection for `water_surface` & `particle_vfx`.
- [ ] Switch viewport multi-select from `Shift+Click` to `Ctrl+Left Click` (`ctrlKey || metaKey`) in `SceneManager.ts` & `ViewportCanvas.tsx`.
- [ ] Add `selectedGroupIds: string[]`, `Ctrl+Click` multi-group selection, allow `parentGroupId` on auto-categories in `groupTransform.ts`, enable super-grouping 2+ groups in `createGroupFromSelection` without destroying child groups, and preserve nested subgroups in `duplicateGroup`.
- [ ] Bind `Ctrl+J` (alongside `Ctrl+D`) to duplicate element, multi-selection, or group(s), calling `e.preventDefault()` unconditionally to block browser Downloads tab.
- [ ] Upgrade hover highlight to explicit GPU mesh rim/tint + adaptive accent box, wire Outliner→Viewport `SceneManager.setHoveredElement()`, and add zero-rerender DOM cursor tooltip displaying element name, parent group, and material swatch/label.

---

## Phase 4: Visual Leap (Dragon Spot → Tiny Glade) — Terminator Lighting, Foliage Tone Range, Glow & Particles

**Files:**
- Modify: `src/engine/LightingRig.ts`, `src/engine/StylizedMaterials.ts`, `src/ui/LightingTab.tsx`
- Create: `src/engine/SelectiveBloomPass.ts`, `src/engine/geometry/lightGlow.ts`, `src/engine/geometry/particleVfx.ts`
- Modify: `src/engine/AlphaExporter.ts`, `src/engine/SceneManager.ts`, `src/engine/geometry/foliage.ts`, `src/engine/geometry/index.ts`, `src/types/blueprint.ts`
- Create/Update tests: `tests/foliageToneAndParticles.test.ts`, `tests/alphaExporter.test.ts`, `tests/lightingAndMaterials.test.ts`

**Key Deliverables:**
- [ ] Add artistic lighting terminator controls (`terminatorSharpness`, `terminatorShift`, `terminatorWarmth`, `terminatorColor`, `rimIntensity`), recalibrate PMREM/fill contrast for true warm-key / cool-shadow separation, and ship updated presets («Золотой час», «Ясный день», «Сумерки / Огни», «Живопись»).
- [ ] Add deterministic `aLeafSeed` (`vec3`) vertex attribute in `foliage.ts` and GPU HSV tone-range uniforms (`foliageHueRange`, `foliageSatRange`, `foliageValRange`, crown warmth gradient) in Layer 3 working cleanly on any base color.
- [ ] Build `SelectiveBloomPass` (half-res 4-pass Dual Kawase Blur) + 3D Fresnel `light_glow` halo generator + alpha-safe bloom compositing in `AlphaExporter.ts`.
- [ ] Build GPU-instanced `particle_vfx` generator (`fireflies`, `chimney_smoke`, `falling_leaves`, `embers`, `magic_dust`, `sparkles`) locked to the 24 FPS timeline (`Space` pause + frame `0..47`).

---

## Phase 5: Fine-Detail / Bevel / Curve Generators (Kernelbay) & Polygon Mesh Modeling

**Files:**
- Create: `src/engine/geometry/chamferBlock.ts`, `src/engine/geometry/profileSweep.ts`, `src/engine/geometry/archDetail.ts`, `src/engine/geometry/polygonMesh.ts`, `src/engine/geometry/loftMesh.ts`
- Create: `src/ui/PolygonEditorPanel.tsx`, `src/engine/ViewportPolygonTool.ts`
- Modify: `src/engine/geometry/index.ts`, `src/types/blueprint.ts`, `src/ui/QuickAddMenu.tsx`, `src/engine/SceneManager.ts`
- Create tests: `tests/fineGeneratorsAndPolygons.test.ts`

**Key Deliverables:**
- [ ] Implement `chamfer_block` (independent top/side slopes, taper, flat-chamfer vs smooth-bevel, local bend/arch).
- [ ] Implement `profile_sweep` (2D preset or custom profile swept along 3D spline with scale profile, twist, caps, world UVs).
- [ ] Implement `arch_detail` (`corbel`, `shutter`, `awning`, `wall_lantern`, `quoin_column`, `roof_crest`, `catenary_chain`, `ivy_vine`).
- [ ] Implement `polygon_mesh` (`vertices`, `faces` with N-gon triangulation, `creaseAngle`, procedural `edgeBevel`, per-face material slots) and `loft_mesh` (multi-section loft).
- [ ] Build interactive studio Polygon Tool (2D/3D point placement on ground or object face → live Extrude/Taper/Bevel + Vertex/Face Edit + "Convert primitive to polygon mesh") and reorganize `QuickAddMenu` into clean categories exposing all generators.

---

## Phase 6: Procedural Foliage Scatter Around Building (`foliage_scatter`)

**Files:**
- Create: `src/engine/geometry/foliageScatter.ts`
- Modify: `src/engine/geometry/index.ts`, `src/types/blueprint.ts`, `src/engine/SceneManager.ts`, `src/ui/ElementsTab.tsx`, `src/ui/QuickAddMenu.tsx`, `src/store/studioStore.ts`
- Create tests: `tests/foliageScatter.test.ts`

**Key Deliverables:**
- [ ] Implement `foliage_scatter` computing building ground exclusion footprint automatically, scattering grass tufts, bushes, flowers, and trees via seeded Poisson-disc + cluster placement with `seed`, global & per-type `density`, `innerMargin`, `outerRadius`, `scaleRange`, and `clustering`.
- [ ] Render all scattered flora via `THREE.InstancedMesh` (4–6 draw calls total for 2,000+ tufts & 40+ trees/bushes), inheriting Layer 3 foliage tone range and SSS.
- [ ] Add "🎲 Случайный сид" UI controls and "Запечь в отдельные элементы" conversion action.

---

## Phase 7: End-to-End Verification, Performance Benchmark & Reference Visual Gate

**Files:**
- Modify: `mcp-server/index.ts`, `.agents/skills/building-studio-architect/SKILL.md`, `CHANGELOG_v0.69.md`
- Create: `scripts/benchmark-performance.mjs`

**Key Deliverables:**
- [ ] Full `npx tsc --noEmit`, `npx vitest run`, `npm run build`, and `npm run build:portable` verification.
- [ ] Automated headless Edge WebGL2 before/after performance benchmark on `neuschwanstein`, `timber-belfry`, and `orc-stronghold`.
- [ ] Headless `1024×1024` transparent PNG visual inspection verifying zero bloom/alpha halo, downward waterfall, clear terminator, foliage tone variation, particles, scatter, and Kernelbay/Tiny Glade/Dragon Spot quality gates.
