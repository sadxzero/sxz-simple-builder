#!/usr/bin/env tsx
/**
 * Renders cliffside-citadel in one warm headless sxz WebGL2 session:
 * - Concept-art matching front panoramic hero view (1024px)
 * - Locked Trimetric 25/50 & Isometric 30/30 production PNGs (1024px)
 * - 6-view orthographic turnaround (512px)
 * - Native Crater LOD progression at detailLevel 100 / 50 / 20 (512px)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createMcpToolHandlers } from '../mcp-server/tools';

async function main() {
  const rootDir = process.cwd();
  const slug = 'cliffside-citadel';
  const tools = createMcpToolHandlers({
    rootDir,
    bridgeUrl: 'http://127.0.0.1:49999',
    bridgeTimeoutMs: 400,
    enableHeadlessFallback: true,
    headlessIdleTtlMs: 45_000,
  });

  const timings: Record<string, number> = {};
  const outputs: Record<string, string> = {};

  try {
    await tools.set_studio_params({
      slug,
      detailLevel: 100,
      vfxPaused: true,
      vfxFrame: 8,
      camera: { locked: true, preset: 'trimetric_25_50' },
    });

    const tViews = performance.now();
    const cap = await tools.capture_views({
      slug,
      resolution: 512,
      views: ['front', 'rear', 'left', 'right', 'top', 'trimetric_25_50'],
      transparent: true,
      prefix: 'cliffside_view',
    });
    timings.capture_views_ms = Math.round(performance.now() - tViews);
    if (!cap.ok || !cap.views) throw new Error(`capture_views failed: ${JSON.stringify(cap)}`);
    const viewsDir = path.join(rootDir, 'exports', 'experiments', 'cliffside_views');
    await fs.mkdir(viewsDir, { recursive: true });
    for (const [vn, info] of Object.entries(cap.views)) {
      if (info?.path) {
        const dst = path.join(viewsDir, `${vn}.png`);
        await fs.copyFile(info.path, dst);
        outputs[`view_${vn}`] = dst;
      }
    }

    const tTri = performance.now();
    const tri = await tools.export_png({
      slug,
      resolution: 1024,
      includeGroundShadow: true,
      enforceLockedAngle: true,
      cameraPreset: 'trimetric_25_50',
      marginRatio: 0.05,
      filename: 'cliffside_trimetric_25_50_1024.png',
    });
    timings.export_trimetric_ms = Math.round(performance.now() - tTri);
    if (!tri.ok || !tri.path) throw new Error(`trimetric failed: ${JSON.stringify(tri)}`);
    outputs.trimetric_25_50 = tri.path;

    const tIso = performance.now();
    const iso = await tools.export_png({
      slug,
      resolution: 1024,
      includeGroundShadow: true,
      enforceLockedAngle: true,
      cameraPreset: 'isometric',
      marginRatio: 0.05,
      filename: 'cliffside_isometric_30_30_1024.png',
    });
    timings.export_isometric_ms = Math.round(performance.now() - tIso);
    if (!iso.ok || !iso.path) throw new Error(`isometric failed: ${JSON.stringify(iso)}`);
    outputs.isometric_30_30 = iso.path;

    // Concept-art matching front panoramic low-angle hero view
    await tools.set_studio_params({
      slug,
      detailLevel: 100,
      vfxPaused: true,
      vfxFrame: 8,
      camera: {
        locked: false,
        target: [0.0, 3.8, 0.0],
        position: [-2.5, 5.2, 100.0],
        zoom: 1.0,
      },
    });
    const tHero = performance.now();
    const hero = await tools.export_png({
      slug,
      resolution: 1024,
      includeGroundShadow: false,
      enforceLockedAngle: false,
      framing: 'autofit',
      marginRatio: 0.04,
      filename: 'cliffside_front_hero_1024.png',
    });
    timings.export_hero_ms = Math.round(performance.now() - tHero);
    if (!hero.ok || !hero.path) throw new Error(`hero failed: ${JSON.stringify(hero)}`);
    outputs.front_hero = hero.path;

    // Zoomed-in hero close-up matching the user's inspection crop (bell tower -> east cliff arch)
    await tools.set_studio_params({
      slug,
      detailLevel: 100,
      vfxPaused: true,
      vfxFrame: 8,
      camera: {
        locked: false,
        target: [-1.15, 5.15, 0.0],
        position: [-1.15, 5.45, 100.0],
        zoom: 0.88,
      },
    });
    const tZoom = performance.now();
    const zoom = await tools.export_png({
      slug,
      resolution: 1024,
      includeGroundShadow: false,
      enforceLockedAngle: false,
      framing: 'viewport',
      filename: 'cliffside_zoom_crop_1024.png',
    });
    timings.export_zoom_ms = Math.round(performance.now() - tZoom);
    if (!zoom.ok || !zoom.path) throw new Error(`zoom crop failed: ${JSON.stringify(zoom)}`);
    outputs.zoom_crop = zoom.path;

    // Native LOD progression (Detail 100 / 50 / 20 in Trimetric 25/50)
    await tools.set_studio_params({
      slug,
      camera: { locked: true, preset: 'trimetric_25_50' },
    });
    for (const dl of [100, 50, 20]) {
      await tools.set_studio_params({ slug, detailLevel: dl, vfxPaused: true, vfxFrame: 8 });
      const tL = performance.now();
      const res = await tools.export_png({
        slug,
        resolution: 512,
        includeGroundShadow: true,
        enforceLockedAngle: true,
        cameraPreset: 'trimetric_25_50',
        marginRatio: 0.05,
        filename: `cliffside_lod_d${dl}_512.png`,
      });
      timings[`export_lod_d${dl}_ms`] = Math.round(performance.now() - tL);
      if (!res.ok || !res.path) throw new Error(`lod ${dl} failed: ${JSON.stringify(res)}`);
      outputs[`lod_d${dl}`] = res.path;
    }

    // Restore clean studio state
    await tools.set_studio_params({
      slug,
      detailLevel: 100,
      vfxPaused: false,
      camera: { locked: true, preset: 'trimetric_25_50' },
    });

    console.log(JSON.stringify({ ok: true, slug, timings, outputs }, null, 2));
  } finally {
    await tools.dispose();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
