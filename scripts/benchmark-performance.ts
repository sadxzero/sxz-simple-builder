import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import * as THREE from 'three';
import {
  BuildingBlueprintSchema,
  DEFAULT_PALETTE,
  FoliageScatterParamsSchema,
  createDefaultStudioState,
  resolveEffectiveMaterialLayers,
  type CustomMaterialOverride,
} from '../src/types/blueprint';
import { mergeBlueprintWithStudioState } from '../src/engine/stateMerge';
import { StylizedMaterialLibrary } from '../src/engine/StylizedMaterials';
import {
  buildBuildingGroup,
  buildFoliageScatter,
  computeFoliageScatterPlacements,
  disposeObject3D,
  estimateGroundExclusionBoxes,
} from '../src/engine/geometry';
import { applyBuildingHandPaintAO } from '../src/engine/HandPaintAO';
import { BuildingStorage } from '../server/storage';

const ROOT_DIR = process.cwd();
const TARGET_SLUGS = ['goldshire-inn-poly', 'timber-belfry', 'orc-stronghold'] as const;

interface BuildingBenchResult {
  slug: string;
  elementCount: number;
  meshCount: number;
  indexedVerts: number;
  expandedVerts: number;
  reductionRatio: number;
  buildMs: number;
  aoColdMs: number;
  aoIncrementalMs: number;
  aoMemoizedMs: number;
  aoSpeedup: number;
  dirtyElementId: string;
}

function fmt(n: number, digits = 2): string {
  return n.toFixed(digits);
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function benchmarkBuildings(): Promise<BuildingBenchResult[]> {
  const results: BuildingBenchResult[] = [];

  for (const slug of TARGET_SLUGS) {
    const bpPath = path.join(ROOT_DIR, 'buildings', slug, 'blueprint.json');
    if (!(await fileExists(bpPath))) continue;

    const raw = JSON.parse(await fs.readFile(bpPath, 'utf8')) as unknown;
    const blueprint = BuildingBlueprintSchema.parse(raw);
    const studioState = createDefaultStudioState(blueprint);
    const merged = mergeBlueprintWithStudioState(blueprint, studioState);

    const materials = new StylizedMaterialLibrary(merged.palette);
    const exclusionBoxes = estimateGroundExclusionBoxes(merged.elements, blueprint.footprint);

    const tBuild0 = performance.now();
    const group = buildBuildingGroup(merged.elements, {
      detailLevel: merged.detailLevel,
      palette: merged.palette,
      materials,
      materialOverrides: merged.materialOverrides,
      footprint: blueprint.footprint,
      exclusionBoxes,
    });
    const buildMs = performance.now() - tBuild0;

    let meshCount = 0;
    let indexedVerts = 0;
    let expandedVerts = 0;
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.geometry) return;
      const pos = child.geometry.getAttribute('position');
      if (!pos || pos.count === 0) return;
      meshCount++;
      indexedVerts += pos.count;
      const triCount = child.geometry.index
        ? Math.floor(child.geometry.index.count / 3)
        : Math.floor(pos.count / 3);
      expandedVerts += triCount * 3;
    });

    // Cold HandPaintAO bake
    const tAoCold0 = performance.now();
    applyBuildingHandPaintAO(group, true);
    const aoColdMs = performance.now() - tAoCold0;

    // Memoized no-op pass
    const tAoMemo0 = performance.now();
    applyBuildingHandPaintAO(group, false);
    const aoMemoizedMs = performance.now() - tAoMemo0;

    // Incremental single-element dirty update (perturb one child slightly so signature changes)
    const targetChild = group.children[Math.floor(group.children.length / 2)] ?? group.children[0];
    const dirtyElementId =
      typeof targetChild?.userData?.elementId === 'string'
        ? (targetChild.userData.elementId as string)
        : merged.elements[0]?.id ?? 'unknown';
    if (targetChild) {
      targetChild.position.x += 0.05;
      targetChild.updateMatrix();
    }

    const tAoInc0 = performance.now();
    applyBuildingHandPaintAO(group, false, new Set([dirtyElementId]));
    const aoIncrementalMs = performance.now() - tAoInc0;

    results.push({
      slug,
      elementCount: group.children.length,
      meshCount,
      indexedVerts,
      expandedVerts,
      reductionRatio: indexedVerts > 0 ? expandedVerts / indexedVerts : 1,
      buildMs,
      aoColdMs,
      aoIncrementalMs,
      aoMemoizedMs,
      aoSpeedup: aoIncrementalMs > 0 ? aoColdMs / aoIncrementalMs : 1,
      dirtyElementId,
    });

    disposeObject3D(group);
    materials.dispose();
  }

  return results;
}

async function benchmarkStorageCache() {
  const storage = new BuildingStorage(ROOT_DIR);

  const tCold0 = performance.now();
  const coldList = await storage.listBuildings();
  const coldMs = performance.now() - tCold0;

  const warmRuns = 10;
  const tWarm0 = performance.now();
  let warmCount = 0;
  for (let i = 0; i < warmRuns; i++) {
    const res = await storage.listBuildings();
    warmCount = res.length;
  }
  const warmTotalMs = performance.now() - tWarm0;
  const warmAvgMs = warmTotalMs / warmRuns;

  return {
    buildingCount: coldList.length,
    warmCount,
    coldMs,
    warmAvgMs,
    speedup: warmAvgMs > 0 ? coldMs / warmAvgMs : 1,
  };
}

function benchmarkFoliageScatter() {
  const footprint = { width: 6, depth: 5 };
  const exclusionBoxes = [
    { minX: -3.0, maxX: 3.0, minZ: -2.5, maxZ: 2.5 },
    { minX: -0.9, maxX: 0.9, minZ: 2.5, maxZ: 3.3 },
  ];

  const densities = [1.0, 2.0] as const;
  const rows: Array<{
    density: number;
    grass: number;
    flowers: number;
    bushes: number;
    trees: number;
    totalFlora: number;
    planMs: number;
    buildMs: number;
    totalMs: number;
    drawCalls: number;
  }> = [];

  const materials = new StylizedMaterialLibrary({ ...DEFAULT_PALETTE });

  for (const density of densities) {
    const params = FoliageScatterParamsSchema.parse({
      seed: 42,
      density,
      grassDensity: 1.0,
      bushDensity: 0.85,
      treeDensity: 0.7,
      flowerDensity: 0.8,
      innerMargin: 0.14,
      outerRadius: 3.2,
      clustering: 0.55,
      hugWalls: true,
    });

    const tPlan0 = performance.now();
    const plan = computeFoliageScatterPlacements(params, footprint, exclusionBoxes, 100);
    const planMs = performance.now() - tPlan0;

    const scatterEl = {
      id: `scatter-${density}`,
      name: `Scatter ${density}`,
      type: 'foliage_scatter' as const,
      category: 'foliage' as const,
      minDetail: 25,
      position: [0, 0, 0] as [number, number, number],
      rotation: [0, 0, 0] as [number, number, number],
      scale: [1, 1, 1] as [number, number, number],
      params,
    };

    const tBuild0 = performance.now();
    const group = buildFoliageScatter(scatterEl, {
      detailLevel: 100,
      palette: { ...DEFAULT_PALETTE },
      materials,
      footprint,
      exclusionBoxes,
    });
    const buildMs = performance.now() - tBuild0;

    let drawCalls = 0;
    group.traverse((child) => {
      if (child instanceof THREE.InstancedMesh) drawCalls++;
    });

    const totalFlora =
      plan.grassTufts.length +
      plan.flowers.length +
      plan.bushes.length +
      plan.trees.length;

    rows.push({
      density,
      grass: plan.grassTufts.length,
      flowers: plan.flowers.length,
      bushes: plan.bushes.length,
      trees: plan.trees.length,
      totalFlora,
      planMs,
      buildMs,
      totalMs: planMs + buildMs,
      drawCalls,
    });

    disposeObject3D(group);
  }

  materials.dispose();
  return rows;
}

function benchmarkMaterialLayerResolution() {
  const samples: Array<CustomMaterialOverride | undefined> = [
    undefined,
    {
      color: '#d4c3a3',
      roughness: 0.84,
      handPaintBlend: 0.6,
      handPaintStyle: 'combo',
      proceduralSurface: 'stone_moss',
      edgeWear: 0.35,
      texture: {
        url: '/api/buildings/demo/textures/ashlar.png',
        repeat: [2, 2],
        offset: [0, 0],
        rotation: 0,
        normalStrength: 1.5,
        normalInvertY: false,
        roughnessLevel: 0.85,
        roughnessContrast: 1.0,
        aoStrength: 1.1,
        bumpScale: 0.02,
        tint: '#ffffff',
      },
    },
    {
      colorLayer: {
        enabled: true,
        color: '#2c72c4',
        fillMode: 'vertical_gradient',
        gradientTopColor: '#4c94e0',
        gradientBottomColor: '#1b477e',
        roughness: 0.78,
      },
      pbrLayer: {
        enabled: false,
        blendMode: 'multiply',
        tintStrength: 0.4,
      },
      stylizedLayer: {
        enabled: true,
        handPaintStrength: 0.65,
        handPaintStyle: 'brush',
        foliageHueRange: 0.06,
        foliageSatRange: 0.14,
        foliageValRange: 0.18,
        foliageCrownGradient: 0.4,
        emissiveGlowIntensity: 1.2,
        emissiveGlowColor: '#ffd478',
      },
    },
    {
      colorLayer: { enabled: false },
      pbrLayer: {
        enabled: true,
        blendMode: 'replace',
        tintStrength: 0,
      },
      stylizedLayer: { enabled: false },
    },
  ];

  const iterations = 10_000;
  // Warm up JIT
  for (let i = 0; i < 500; i++) {
    resolveEffectiveMaterialLayers(samples[i & 3], '#f3e6cf', { roughness: 0.86, metalness: 0 });
  }

  let checksum = 0;
  const t0 = performance.now();
  for (let i = 0; i < iterations; i++) {
    const resolved = resolveEffectiveMaterialLayers(
      samples[i & 3],
      '#f3e6cf',
      { roughness: 0.86, metalness: 0 },
      0.65,
    );
    checksum += resolved.colorLayer.enabled ? 1 : 0;
    checksum += resolved.stylizedLayer.handPaintStrength;
  }
  const totalMs = performance.now() - t0;

  return {
    iterations,
    totalMs,
    usPerCall: (totalMs * 1000) / iterations,
    callsPerMs: iterations / Math.max(1e-6, totalMs),
    checksum,
  };
}

async function main() {
  console.log('=== sxz simple builder v0.7 — Performance Benchmark ===\n');

  // 1 & 2. Geometry Build, Indexing Efficiency & HandPaintAO
  const buildingResults = await benchmarkBuildings();
  console.log('1. Geometry Build & Indexing Efficiency');
  for (const r of buildingResults) {
    console.log(
      `   - ${r.slug}: elements=${r.elementCount}, meshes=${r.meshCount}, ` +
        `indexedVerts=${r.indexedVerts.toLocaleString('en-US')}, ` +
        `expandedVerts=${r.expandedVerts.toLocaleString('en-US')}, ` +
        `reduction=${fmt(r.reductionRatio)}x, build=${fmt(r.buildMs)}ms`,
    );
  }

  console.log('\n2. HandPaintAO Cold vs Incremental Single-Element Update');
  for (const r of buildingResults) {
    console.log(
      `   - ${r.slug} (dirty="${r.dirtyElementId}"): ` +
        `cold=${fmt(r.aoColdMs)}ms, incremental=${fmt(r.aoIncrementalMs)}ms ` +
        `(${fmt(r.aoSpeedup)}x faster), memoized=${fmt(r.aoMemoizedMs)}ms`,
    );
  }

  // 3. BuildingStorage Directory Summary Cache
  const storageRes = await benchmarkStorageCache();
  console.log('\n3. BuildingStorage Directory Summary Cache');
  console.log(
    `   - buildings=${storageRes.buildingCount}: ` +
      `cold=${fmt(storageRes.coldMs)}ms, warmAvg(10x)=${fmt(storageRes.warmAvgMs)}ms ` +
      `(${fmt(storageRes.speedup)}x faster)`,
  );

  // 4. GPU-Instanced foliage_scatter
  const scatterRes = benchmarkFoliageScatter();
  console.log('\n4. GPU-Instanced foliage_scatter Performance');
  for (const s of scatterRes) {
    console.log(
      `   - density=${fmt(s.density, 1)}: totalFlora=${s.totalFlora} ` +
        `(grass=${s.grass}, flowers=${s.flowers}, bushes=${s.bushes}, trees=${s.trees}), ` +
        `plan=${fmt(s.planMs)}ms, build=${fmt(s.buildMs)}ms, total=${fmt(s.totalMs)}ms, ` +
        `InstancedMesh drawCalls=${s.drawCalls} (<= 7: ${s.drawCalls <= 7 ? 'PASS' : 'FAIL'})`,
    );
  }

  // 5. Material Layer Resolution Throughput
  const matRes = benchmarkMaterialLayerResolution();
  console.log('\n5. Material Layer Resolution (resolveEffectiveMaterialLayers)');
  console.log(
    `   - ${matRes.iterations.toLocaleString('en-US')} calls: ` +
      `total=${fmt(matRes.totalMs)}ms, avg=${fmt(matRes.usPerCall, 3)}us/call ` +
      `(${Math.round(matRes.callsPerMs).toLocaleString('en-US')} calls/ms, checksum=${fmt(matRes.checksum, 1)})`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
