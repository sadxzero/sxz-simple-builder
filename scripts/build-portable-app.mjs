import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const distDir = path.join(repoRoot, 'dist');

function resolveOutDir() {
  const outIdx = process.argv.indexOf('--out');
  const cliOut = outIdx >= 0 ? process.argv[outIdx + 1] : undefined;
  const raw = cliOut || process.env.PORTABLE_OUT_DIR;
  if (raw && raw.trim().length > 0) {
    return path.resolve(repoRoot, raw.trim());
  }
  return path.join(repoRoot, 'portable', 'sxz-simple-builder-portable');
}

const outDir = resolveOutDir();

const IMPORT_META_URL_BANNER =
  "const __portableImportMetaUrl = typeof __filename === 'string' ? require('node:url').pathToFileURL(__filename).href : '';";

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function computeDirSize(dirPath) {
  let total = 0;
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += await computeDirSize(full);
    } else if (entry.isFile()) {
      const st = await fs.stat(full);
      total += st.size;
    }
  }
  return total;
}

// Exclude temporary A/B benchmark duplicates from portable bundle (keep showcase + winning hybrids)
const PORTABLE_EXCLUDED_BUILDINGS = new Set([
  'nasa-finder-js',
  'nasa-finder-sculta',
  'nasa-finder-crater',
  'nasa-finder-hybrid',
  'blind-finder-js',
  'blind-finder-sculta',
  'blind-finder-crater',
  'goldshire-inn-crater',
]);

async function copyBuildingCleanly(srcBuildingDir, dstBuildingDir) {
  await fs.mkdir(dstBuildingDir, { recursive: true });

  const entries = await fs.readdir(srcBuildingDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcBuildingDir, entry.name);
    const dstPath = path.join(dstBuildingDir, entry.name);

    if (entry.isFile()) {
      // Copy blueprint.json and reference* images (skip local developer studio-state.json)
      if (
        entry.name === 'blueprint.json' ||
        /^reference(_hero)?\.(png|jpe?g|webp)$/i.test(entry.name)
      ) {
        await fs.copyFile(srcPath, dstPath);
      }
    } else if (entry.isDirectory() && (entry.name === 'textures' || entry.name === 'assets')) {
      const subFiles = await fs.readdir(srcPath);
      if (subFiles.length > 0) {
        await fs.cp(srcPath, dstPath, { recursive: true });
      }
    } else if (entry.isDirectory() && entry.name === 'reference-views') {
      // Copy cropped turnaround views & analysis.json so Portable Diff & --palette-json work out of the box
      const allowedViewFiles = new Set([
        'front.png',
        'rear.png',
        'left.png',
        'right.png',
        'top.png',
        'iso.png',
        'metrics.json',
        'analysis.json',
      ]);
      const subFiles = await fs.readdir(srcPath);
      const toCopy = subFiles.filter((f) => allowedViewFiles.has(f));
      if (toCopy.length > 0) {
        await fs.mkdir(dstPath, { recursive: true });
        for (const f of toCopy) {
          await fs.copyFile(path.join(srcPath, f), path.join(dstPath, f));
        }
      }
    }
  }
}

async function bundleNodeEntry(entryPoint, outFile, extraDefine = {}) {
  await esbuild.build({
    entryPoints: [entryPoint],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    minify: true,
    sourcemap: false,
    banner: { js: IMPORT_META_URL_BANNER },
    define: {
      'import.meta.url': '__portableImportMetaUrl',
      ...extraDefine,
    },
    logLevel: 'warning',
  });
}

function buildStartStudioBat() {
  const lines = [
    '@echo off',
    'setlocal',
    'chcp 65001 >nul 2>&1',
    'title sxz simple builder (Portable)',
    'set "STUDIO_ROOT=%~dp0"',
    'if "%PORT%"=="" set "PORT=4174"',
    'set "BUILDING_STUDIO_ROOT=%STUDIO_ROOT%"',
    'set "BUILDING_STUDIO_STATIC_DIR=%STUDIO_ROOT%app\\web"',
    'set "BUILDING_STUDIO_PORTABLE=1"',
    'set "BUILDING_STUDIO_OPEN_BROWSER=1"',
    '',
    'echo =====================================================================',
    'echo   sxz simple builder — Portable Edition',
    'echo =====================================================================',
    'echo   Студия (UI + Bridge API): http://127.0.0.1:%PORT% (авто-подбор при занятом порте)',
    'echo   Папка данных:             %STUDIO_ROOT%buildings',
    'echo   Запуск MCP для агентов:   %STUDIO_ROOT%Run-MCP.cmd',
    'echo.',
    'echo   Откройте вкладку "Проект" в студии, чтобы скопировать',
    'echo   готовый JSON-конфиг для Antigravity, Claude Desktop или Cursor.',
    'echo   Не закрывайте это окно, пока работаете со студией или MCP.',
    'echo =====================================================================',
    'echo.',
    '',
    '"%STUDIO_ROOT%runtime\\node.exe" "%STUDIO_ROOT%app\\studio-server.cjs" --open',
    'set "EXIT_CODE=%ERRORLEVEL%"',
    'if not "%EXIT_CODE%"=="0" (',
    '  echo.',
    '  echo [Ошибка] Сервер студии завершился с кодом %EXIT_CODE%.',
    '  pause',
    ')',
    'exit /b %EXIT_CODE%',
    '',
  ];
  return lines.join('\r\n');
}

function buildRunMcpCmd() {
  // CRITICAL: Pure ASCII, NO UTF-8 BOM, ZERO stdout output before node.exe runs (stdio JSON-RPC safety!)
  const lines = [
    '@echo off',
    'setlocal',
    'set "BUILDING_STUDIO_ROOT=%~dp0"',
    'if "%BUILDING_STUDIO_BRIDGE_URL%"=="" set "BUILDING_STUDIO_BRIDGE_URL=http://127.0.0.1:4174"',
    '"%~dp0runtime\\node.exe" "%~dp0app\\mcp-server.cjs" %*',
    '',
  ];
  return lines.join('\r\n');
}

function buildReadmePortableTxt() {
  const lines = [
    '========================================================================',
    '  SXZ SIMPLE BUILDER — ПОРТАТИВНОЕ ПРИЛОЖЕНИЕ (ZERO-INSTALL)',
    '========================================================================',
    '',
    'Эта папка содержит ПОЛНОЦЕННОЕ портативное приложение со встроенным',
    'Node.js, 3D-конструктором, локальным Bridge-сервером, MCP-сервером для',
    'AI-агентов, базой зданий и руководством по созданию новых моделей.',
    '',
    'На новом компьютере с Windows НЕ требуется устанавливать Node.js, npm',
    'или какие-либо зависимости.',
    '',
    '------------------------------------------------------------------------',
    '1. КАК ПЕРЕНЕСТИ НА НОВЫЙ КОМПЬЮТЕР',
    '------------------------------------------------------------------------',
    'Скопируйте всю папку sxz-simple-builder-portable в любое удобное место',
    '(например, D:\\Tools\\sxz-simple-builder-portable или на рабочий стол).',
    '',
    '------------------------------------------------------------------------',
    '2. КАК ЗАПУСТИТЬ СТУДИЮ',
    '------------------------------------------------------------------------',
    '1) Дважды кликните по файлу Start-Studio.bat.',
    '2) Откроется консольное окно локального сервера, а через пару секунд',
    '   в браузере автоматически откроется студия: http://127.0.0.1:4174',
    '3) Не закрывайте консольное окно, пока работаете со студией или MCP.',
    '',
    '------------------------------------------------------------------------',
    '3. КАК ПОДКЛЮЧИТЬ AI-АГЕНТА ПО MCP (Antigravity / Claude / Cursor)',
    '------------------------------------------------------------------------',
    '1) В открытой студии перейдите во вкладку «Проект» справа.',
    '2) Нажмите кнопку «Копировать» рядом с автоопределённым конфигом MCP —',
    '   студия автоматически подставит точный путь к Run-MCP.cmd на этом ПК.',
    '3) Вставьте конфиг в настройки MCP вашего клиента:',
    '',
    '   {',
    '     "mcpServers": {',
    '       "sxz-simple-builder": {',
    '         "command": "<ПУТЬ_К_ПАПКЕ>\\\\Run-MCP.cmd",',
    '         "args": []',
    '       }',
    '     }',
    '   }',
    '',
    '   Никакие node / npm / npx не нужны — Run-MCP.cmd запускает встроенный',
    '   runtime\\node.exe и автономный app\\mcp-server.cjs.',
    '',
    '4) После подключения агент сможет создавать и редактировать новые здания',
    '   в папке buildings\\, обновлять их в реальном времени в браузере,',
    '   а также делать превью (capture_preview / capture_views) и экспорт 1:1 PNG',
    '   в exports\\ даже в полностью headless-режиме без запуска Start-Studio.bat',
    '   (MCP сам запускает временный фоновый рендерер через системный Edge/Chrome).',
    '',
    '------------------------------------------------------------------------',
    '4. СТРУКТУРА ПАПКИ',
    '------------------------------------------------------------------------',
    '  Start-Studio.bat               — запуск студии и Bridge-сервера',
    '  Run-MCP.cmd                    — точка входа MCP-сервера (stdio)',
    '  runtime\\node.exe               — встроенный Node.js runtime',
    '  app\\web\\                       — собранный веб-интерфейс студии',
    '  app\\studio-server.cjs          — автономный HTTP/WebSocket сервер',
    '  app\\mcp-server.cjs             — автономный MCP-сервер (21 инструмент + headless-рендер)',
    '  app\\glb-pipeline.cjs           — автономный Node.js GLB-пайплайн (модули, батчинг draw calls, QA, авто-LOD1/2)',
    '  app\\generate-textures.cjs      — автономный Node.js генератор 512px Height-First PBR-текстур (albedo + _normal + _orm)',
    '  app\\crop-reference-sheet.cjs   — нарезка multi-view turnaround листов + метрическая сетка (0 Python)',
    '  app\\analyze-reference.cjs      — Stage-0 метрология, relief-карта, палитра Lab K-Means++ и sculta_spec (0 Python)',
    '  app\\compare-views.cjs          — Stage-4 diff-листы (IoU, Edge Alignment, CIE Lab Delta-E, actionable_hints, --single-ref)',
    '  buildings\\                     — чертежи зданий (blueprint.json, текстуры, GLB+LOD)',
    '  exports\\                       — сохранённые 1:1 прозрачные PNG',
    '  docs\\BUILDING_AUTHORING_GUIDE.md — подробное руководство для AI-агентов (38 генераторов + Sculta -> Node GLB -> sxz)',
    '  docs\\SKILL.md                  — скилл building-studio-architect для AI-агентов',
    '  docs\\SCULTA_SKILL.md           — скилл Sculta-Pipe CAD для AI-агентов',
    '  tools\\sculta\\sculta.exe       — встроенный CAD-движок Sculta 0.6.0 (MIT, 0 GPU)',
    '  THIRD_PARTY_NOTICES.md         — лицензии и уведомления сторонних компонентов (вкл. Node.js и Sculta)',
    '',
    '------------------------------------------------------------------------',
    '5. РЕКОМЕНДУЕМЫЙ WORKFLOW: SCULTA -> NODE GLB PIPELINE -> SXZ (0 PYTHON)',
    '------------------------------------------------------------------------',
    'Всё работает из коробки через встроенный runtime\\node.exe и sculta.exe:',
    '  1) Моделирование в tools\\sculta\\sculta.exe (~15-150 мс, 100% watertight).',
    '  2) Модульная нарезка, батчинг draw calls (-60..80%), QA и авто-LOD1/2:',
    '     runtime\\node.exe app\\glb-pipeline.cjs <scene.glb> buildings\\<slug>\\assets --spec <modules.json> --url-prefix /api/buildings/<slug>/assets --manifest <manifest.json>',
    '  3) (Опционально) Генерация 512px бесшовных PBR-текстур:',
    '     runtime\\node.exe app\\generate-textures.cjs --out buildings\\<slug>\\textures --preset medieval',
    '  4) Импорт в blueprint.json (glb_mesh с нативным params.lods) + 3-слойные материалы, свет, фолиаж и VFX в sxz.',
    '',
  ];
  return lines.join('\r\n');
}

async function main() {
  const startTime = Date.now();

  if (!(await pathExists(path.join(distDir, 'index.html')))) {
    throw new Error(
      `Missing production frontend at ${distDir}. Run "npm run build" before building the portable app.`,
    );
  }

  console.log(`[build-portable-app] Building portable package -> ${outDir}`);

  // 1. Ensure output directories (clean app/web only so running runtime/node.exe isn't blocked on Windows)
  await fs.mkdir(path.join(outDir, 'runtime'), { recursive: true });
  await fs.mkdir(path.join(outDir, 'app'), { recursive: true });
  await fs.mkdir(path.join(outDir, 'buildings'), { recursive: true });
  await fs.mkdir(path.join(outDir, 'exports'), { recursive: true });
  await fs.mkdir(path.join(outDir, 'docs'), { recursive: true });

  // 2. Copy bundled Node.js runtime (skip overwrite if identical file already exists / in use)
  const runtimeFileName = process.platform === 'win32' ? 'node.exe' : path.basename(process.execPath);
  const runtimeDst = path.join(outDir, 'runtime', runtimeFileName);
  let needCopyRuntime = true;
  if (await pathExists(runtimeDst)) {
    const [srcSt, dstSt] = await Promise.all([fs.stat(process.execPath), fs.stat(runtimeDst)]);
    if (srcSt.size === dstSt.size) {
      needCopyRuntime = false;
    }
  }
  if (needCopyRuntime) {
    await fs.copyFile(process.execPath, runtimeDst);
  }

  // 3. Refresh production Vite frontend (dist/ -> app/web/)
  const webDst = path.join(outDir, 'app', 'web');
  await fs.rm(webDst, { recursive: true, force: true });
  await fs.cp(distDir, webDst, { recursive: true });

  // 4. Bundle studio-server, mcp-server, glb-pipeline, generate-textures, and reference analysis tools (zero node_modules, zero Python!)
  const serverBundlePath = path.join(outDir, 'app', 'studio-server.cjs');
  const mcpBundlePath = path.join(outDir, 'app', 'mcp-server.cjs');
  const glbPipelineBundlePath = path.join(outDir, 'app', 'glb-pipeline.cjs');
  const textureGenBundlePath = path.join(outDir, 'app', 'generate-textures.cjs');
  const cropRefBundlePath = path.join(outDir, 'app', 'crop-reference-sheet.cjs');
  const analyzeRefBundlePath = path.join(outDir, 'app', 'analyze-reference.cjs');
  const compareViewsBundlePath = path.join(outDir, 'app', 'compare-views.cjs');

  await Promise.all([
    bundleNodeEntry(path.join(repoRoot, 'server', 'index.ts'), serverBundlePath),
    bundleNodeEntry(path.join(repoRoot, 'mcp-server', 'index.ts'), mcpBundlePath, {
      'process.env.BUILDING_STUDIO_MCP_ONLY': '"1"',
    }),
    bundleNodeEntry(path.join(repoRoot, 'scripts', 'glb-pipeline.mjs'), glbPipelineBundlePath),
    bundleNodeEntry(path.join(repoRoot, 'scripts', 'generate-textures.mjs'), textureGenBundlePath),
    bundleNodeEntry(path.join(repoRoot, 'scripts', 'crop-reference-sheet.mjs'), cropRefBundlePath),
    bundleNodeEntry(path.join(repoRoot, 'scripts', 'analyze-reference.mjs'), analyzeRefBundlePath),
    bundleNodeEntry(path.join(repoRoot, 'scripts', 'compare-views.mjs'), compareViewsBundlePath),
  ]);

  // 5. Sync buildings/ cleanly (explicit --buildings / PORTABLE_BUILDINGS, else git-tracked buildings minus benchmark clones)
  const buildingsRoot = path.join(repoRoot, 'buildings');
  const outBuildingsDir = path.join(outDir, 'buildings');
  await fs.rm(outBuildingsDir, { recursive: true, force: true });
  await fs.mkdir(outBuildingsDir, { recursive: true });

  const cliArg = process.argv.find((a) => a.startsWith('--buildings='));
  const explicitList = cliArg
    ? cliArg.slice('--buildings='.length)
    : process.env.PORTABLE_BUILDINGS;
  let allowedSlugs = null;
  if (explicitList && explicitList.trim().length > 0) {
    allowedSlugs = new Set(
      explicitList
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
  } else {
    try {
      const tracked = execFileSync('git', ['ls-files', 'buildings/*/blueprint.json'], {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const slugs = tracked
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => line.split('/')[1])
        .filter(Boolean);
      if (slugs.length > 0) {
        allowedSlugs = new Set(slugs);
      }
    } catch {
      // Fallback to copying all valid buildings/ when outside a git checkout
    }
  }

  const buildingEntries = await fs.readdir(buildingsRoot, { withFileTypes: true });
  const syncedSlugs = [];
  for (const entry of buildingEntries) {
    if (!entry.isDirectory()) continue;
    if (PORTABLE_EXCLUDED_BUILDINGS.has(entry.name)) continue;
    if (allowedSlugs && !allowedSlugs.has(entry.name)) continue;
    const srcBldg = path.join(buildingsRoot, entry.name);
    if (await pathExists(path.join(srcBldg, 'blueprint.json'))) {
      await copyBuildingCleanly(srcBldg, path.join(outBuildingsDir, entry.name));
      syncedSlugs.push(entry.name);
    }
  }
  const bundledBuildingCount = syncedSlugs.length;
  console.log(`[build-portable-app] Synced buildings (${bundledBuildingCount}): ${syncedSlugs.join(', ')}`);

  // 6. Initialize exports/ directory
  await fs.writeFile(path.join(outDir, 'exports', '.gitkeep'), '', 'utf8');

  // 7. Copy docs, skills, THIRD_PARTY_NOTICES.md, and Sculta CAD binary (100% zero-Python portable toolchain)
  // Clean up any legacy scripts/ or requirements-crater.txt from older builds
  await fs.rm(path.join(outDir, 'scripts'), { recursive: true, force: true });
  await fs.rm(path.join(outDir, 'requirements-crater.txt'), { force: true });
  await fs.rm(path.join(outDir, 'docs', 'PIPELINE_COMPARISON_SCULTA_CRATER_SXZ.md'), { force: true });

  const docCopies = [
    [path.join(repoRoot, 'docs', 'BUILDING_AUTHORING_GUIDE.md'), path.join(outDir, 'docs', 'BUILDING_AUTHORING_GUIDE.md')],
    [path.join(repoRoot, '.agents', 'skills', 'building-studio-architect', 'SKILL.md'), path.join(outDir, 'docs', 'SKILL.md')],
    [path.join(repoRoot, '.agents', 'skills', 'sculta', 'SKILL.md'), path.join(outDir, 'docs', 'SCULTA_SKILL.md')],
    [path.join(repoRoot, 'THIRD_PARTY_NOTICES.md'), path.join(outDir, 'THIRD_PARTY_NOTICES.md')],
  ];
  for (const [src, dst] of docCopies) {
    if (await pathExists(src)) {
      await fs.copyFile(src, dst);
    }
  }

  const scultaExeSrc = path.join(repoRoot, 'tools', 'sculta', 'sculta.exe');
  if (await pathExists(scultaExeSrc)) {
    await fs.mkdir(path.join(outDir, 'tools', 'sculta'), { recursive: true });
    await fs.copyFile(scultaExeSrc, path.join(outDir, 'tools', 'sculta', 'sculta.exe'));
  }

  // 8. Generate Start-Studio.bat, Run-MCP.cmd, and README-PORTABLE.txt
  await Promise.all([
    fs.writeFile(path.join(outDir, 'Start-Studio.bat'), buildStartStudioBat(), 'utf8'),
    fs.writeFile(path.join(outDir, 'Run-MCP.cmd'), buildRunMcpCmd(), 'ascii'),
    fs.writeFile(path.join(outDir, 'README-PORTABLE.txt'), buildReadmePortableTxt(), 'utf8'),
  ]);

  // 9. Report build summary
  const [runtimeStat, serverStat, mcpStat, webSize, totalSize] = await Promise.all([
    fs.stat(runtimeDst),
    fs.stat(serverBundlePath),
    fs.stat(mcpBundlePath),
    computeDirSize(webDst),
    computeDirSize(outDir),
  ]);

  const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(2);
  console.log(`[build-portable-app] Done in ${elapsedSec}s:`);
  console.log(`  - runtime/${runtimeFileName}: ${formatBytes(runtimeStat.size)}`);
  console.log(`  - app/web/: ${formatBytes(webSize)}`);
  console.log(`  - app/studio-server.cjs: ${formatBytes(serverStat.size)}`);
  console.log(`  - app/mcp-server.cjs: ${formatBytes(mcpStat.size)}`);
  console.log(`  - buildings/ bundled: ${bundledBuildingCount} showcase & hybrid models`);
  console.log(`  - app/glb-pipeline.cjs + app/generate-textures.cjs + app/*reference*/compare-views.cjs + tools/sculta/sculta.exe bundled (0 Python, 0 external deps)`);
  console.log(`  - Total portable package: ${formatBytes(totalSize)}`);
}

main().catch((err) => {
  console.error('[build-portable-app] Failed:', err);
  process.exit(1);
});
