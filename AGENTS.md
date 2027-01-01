# sxz simple builder (`v0.8.2`) — Project Guide

## Stack & Layout (Zero Python, 100% Node.js + Sculta)
- **Frontend / 3D Engine:** React 19, TypeScript, Vite 8, Tailwind CSS 4, Three.js (`0.187`), `postprocessing`, `n8ao`, Zustand, Zod (`src/`).
- **Local Bridge & MCP Server:** Express 5 + WebSocket (localhost `Origin`-guarded, live hot-reload for `blueprint.json`, `assets/*.glb`, `textures/*.png`, REST `/generate-textures`, `/compare-reference`, `.png/.glb/.json` `/api/exports`) + Chokidar (`server/`), MCP SDK stdio server with 21 tools (incl. `scatter_ivy`, `delete_building`, `run_sculta_build`, `analyze_reference`, `compare_views`, `generate_pbr_textures`, `returnImage: true`) + headless WebGL2 renderer (`mcp-server/`).
- **Default 3D Authoring Stack (`Sculta → Node GLB Pipeline → sxz`, 100% MIT, Zero Python):**
  - `tools/sculta/sculta.exe` (`v0.6.0`): single-binary Rust headless CAD engine for fast parametric modeling (`sculta/<slug>.sculta` → watertight GLB + quad preview in ~15–150 ms, 0 GPU).
  - `scripts/glb-pipeline.mjs`: zero-dependency pure Node.js GLB post-processor (~300–500 ms) for bottom-center modular splitting (`--spec` or `--auto-spec`, optional `--emit-blueprint`), draw-call batching (`−60..80%`), crease-angle normals, surface-to-surface watertight/contact QA, and Garland-Heckbert QEM `LOD1/LOD2` generation.
  - `scripts/generate-textures.mjs`: zero-dependency pure Node.js 512×512 seamless PBR texture generator (`node:zlib`, lossless PNG Paeth Filter 4).
  - `scripts/crop-reference-sheet.mjs`, `scripts/analyze-reference.mjs`, `scripts/compare-views.mjs` (+ `scripts/lib/ref-image-core.mjs`): zero-dependency pure Node.js Stage-0 reference metrology (`--layout` auto-gutters, `sculta_spec`, Lab K-Means++ palette, relief map, tiers/slopes) and Stage-4 visual comparator (`--render-prefix`, Silhouette IoU, Internal Edge Alignment, per-zone CIE Lab ΔE, `actionable_hints`, `--single-ref`).
  - `sxz`: 3-layer PBR/stylized renderer, interactive Outliner modules (`glb_mesh` + native `lods`), artistic terminator/bloom lighting, plus native `foliage_scatter`, `ivy_scatter`, `stylized_tree`, `water_surface`, `light_glow`, `particle_vfx`.

## Core Commands (Windows PowerShell 5.1)
```powershell
npm run dev                # Web UI (5173) + Bridge API (4174)
npm run build              # tsc --noEmit && vite build (REQUIRED after src/ edits before headless renders!)
npm test                   # Vitest suite
npm run build:portable     # Build zero-install Windows portable package -> portable/sxz-simple-builder-portable/
```

### Standard `Sculta → Node GLB Pipeline → sxz` Model Build Loop
```powershell
# 0. Analyze reference (turnaround sheet OR single 3/4 concept art -> analysis.json + sculta_spec + analysis_sheet.png)
node scripts/crop-reference-sheet.mjs buildings\<slug>\reference.jpg buildings\<slug>\reference-views --footprint 5.0
node scripts/analyze-reference.mjs buildings\<slug>\reference-views --footprint 5.0
#    (Or single image: node scripts/analyze-reference.mjs <ref.jpg> --mode single --out buildings\<slug>\reference-views --footprint 5.0)

# 1. Author & visually refine watertight CAD model in Sculta (Z-up -> sxz Y-up: (x,y,z) -> (x,z,-y))
.\tools\sculta\sculta.exe eval --strict --critique --profile visual --scene --render exports\<slug>_quad.png --view quad --size 1024 --out exports\<slug>_raw.glb sculta\<slug>.sculta

# 2. Split into pivot-centered Outliner modules + batch draw calls + watertight/contact QA + QEM LOD1/LOD2 (pure Node.js)
node scripts/glb-pipeline.mjs exports\<slug>_raw.glb buildings\<slug>\assets --spec sculta\<slug>-modules.json --url-prefix /api/buildings/<slug>/assets --manifest sculta\<slug>-manifest.json --qa-out sculta\<slug>-qa.json --crease-angle 45

# 3. (Optional) Generate seamless 512px hand-painted PBR textures (pure Node.js)
node scripts/generate-textures.mjs --out buildings\<slug>\textures --preset medieval --size 512 --seed 42

# 4. Assemble blueprint.json, capture views in sxz, and compare quantitatively (IoU + Edge Alignment + Lab ΔE + actionable_hints)
node scripts/compare-views.mjs buildings\<slug>\reference-views <render_dir> exports\<slug>_compare.png --json-out exports\<slug>_compare.json
#    (Or single 3/4 ref: node scripts/compare-views.mjs --single-ref <ref.jpg> <render.png> exports\<slug>_compare.png --json-out exports\<slug>_compare.json)
```

## Key Engineering Rules
- **Zero Python / zero heavy external dependencies:** Keep everything strictly inside Node.js + `tools/sculta/sculta.exe`. Do not add Python `.venv`, native binaries, or bloated toolchains.
- **Prefer `Sculta → Node GLB Pipeline → sxz`** for new complex buildings, props, and hard-surface models; reserve native JS procedural generators primarily for foliage (`foliage_scatter`, `ivy_scatter`, `stylized_tree`), `water_surface`, `light_glow`, `particle_vfx`, and quick architectural edits.
- **Coordinate mapping:** `sxz` is Y-up (`+Z` Front, `+X` Right, `+Y` Up); Sculta is Z-up and glTF export maps `(x, y, z) -> (x, z, -y)` (so in Sculta: `+X` Right, `-Y` Front, `+Z` Up).
- **LOD protection:** Name 3D text/logo/decal materials with `decal`/`text`/`logo`/`badge` (or set `"protectLod": true` in `modules.json`) so `glb-pipeline.mjs` preserves them cleanly on LOD1/LOD2.
- **Portable self-containment:** `build-portable-app.mjs` bundles `runtime/node.exe`, `app/web/`, `app/studio-server.cjs`, `app/mcp-server.cjs`, `app/glb-pipeline.cjs`, `app/generate-textures.cjs`, `app/crop-reference-sheet.cjs`, `app/analyze-reference.cjs`, `app/compare-views.cjs`, `tools/sculta/sculta.exe`, showcase `buildings/`, and agent skills/docs — zero installation required on a fresh Windows PC.
- **Skills:** Follow `.agents/skills/building-studio-architect/SKILL.md` and `.agents/skills/sculta/SKILL.md`.
