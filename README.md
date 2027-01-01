# sxz simple builder (`v0.8.3`)

Интерактивный браузерный 3D-конструктор стилизованных игровых зданий и ассетов с фиксированным ортографическим ракурсом (**25° / 50°** триметрия, **30° / 30°** изометрия и свободная камера), автономным CAD-пайплайном **`Sculta → Node GLB Pipeline → sxz`** (без Python и внешних зависимостей), локальным MCP-сервером (21 инструмент), экспортом в **1:1 PNG / 4 изометрических или 5 прямых орто-видов / 24 FPS VFX-спрайтшит / 3D `.glb`** и портативной сборкой для Windows (zero-install, 100% MIT).

![sxz simple builder](docs/assets/preview.jpg)

## Функционал

- **Фиксированная ортографическая камера:** триметрический ракурс `25° / 50°` (главный фасад влево-вверх под `25°`, правая стена вправо-вверх под `50°`, вертикали строго вертикальны) и переключатель на стандартную изометрию `30° / 30°`. Можно разблокировать для свободного облёта и вернуть одним кликом.
- **Гибридный пайплайн `Sculta → Node GLB Pipeline → sxz` (основной workflow, 0 Python):** параметрическое моделирование watertight 3D-форм в чистом Rust CAD-движке **Sculta (`0.6.0`, MIT)** за `~15–150 мс` без GPU, автоматическая разбивка на модули Outliner, батчинг draw calls (`−60..80%`), watertight/contact QA и генерация нативных QEM `LOD1/LOD2` в нулезависимом `scripts/glb-pipeline.mjs` (`~300–500 мс` на чистом Node.js), рендер и стилизация в `sxz` с нативным `glb_mesh.params.lods`.
- **Height-First процедурный движок PBR-текстур (`scripts/generate-textures.mjs`):** чистый Node.js (`Float32Array`, 0 зависимостей) генерирует согласованные тройки `albedo.png + _normal.png + _orm.png` (`R=HBAO, G=Roughness, B=Height`) с Flood Fill to Gradient, Slope Blur, 4-scale Curvature и 5-stop OKLab; `sxz` подгружает sibling-карты напрямую с прозрачным фолбеком на Auto-PBR.
- **Автономный анализ референсов и diff-компаратор (0 Python, чистый Node.js):** `scripts/crop-reference-sheet.mjs` (нарезка turnaround-листов + метрическая сетка), `scripts/analyze-reference.mjs` (Stage-0 метрология, углы крыш, ярусы, карта рельефа, палитра Lab K-Means++ и готовый Z-up `sculta_spec`) и `scripts/compare-views.mjs` (Silhouette IoU, Internal Edge Alignment, перцептивный CIE Lab ΔE по зонам крыши/стен/цоколя, `actionable_hints` и режим `--single-ref` для 3/4 концепт-арта).
- **38 процедурных 3D-генераторов:** цоколи (`masonry_base`), лестницы (`stone_stairs`), фасады (`facade_wall`), крыши (`pitched_roof`, `hip_roof`, `dormer`), башни (`round_tower`, `bartizan`), ворота (`gatehouse`), эркеры (`oriel_bay`), балконы (`balcony`), контрфорсы (`buttress`), своды (`glass_vault`), купола (`dome`), парящие острова (`floating_rock_island`), скалы (`layered_rock`), балки (`organic_timber`), `chamfer_block`, `profile_sweep`, `arch_detail`, `polygon_mesh`, `loft_mesh`, `curved_arcade_ring`, `ornate_crown`, процедурный фолиаж (`foliage_scatter`, `ivy_scatter`, `stylized_tree`, `stylized_bush`, `flower_bed`), `water_surface`, `tapered_curve`, `energy_vfx`, `light_glow`, `particle_vfx`, `prop`, `custom_extrude`, `custom_lathe` и модульный multi-LOD `glb_mesh`.
- **Стилизованный рендер v5 (OKLab + G-Buffer Illustration + Post-AgX Kuwahara):**
  - 3 независимых слоя материала (`colorLayer`, `pbrLayer`, `stylizedLayer`), перцептивное **OKLab**-освещение, многоотскоковый цветной AO (Jimenez), Specular Occlusion (Lagarde), 3-tier анизотропный рисованный блик, 4-gate силуэтный свет, Height-Lerp везеринг (мох/снег по швам, сырость цоколя, потёки дождя, макро-отмывка).
  - Post-AgX 3-подпроходный 8-секторный Anisotropic Kuwahara, G-Buffer рваный тушевой контур + солнечный гуашевый блик по рёбрам, Screen-Space Contact Shadows, Colored SSGI Bounce, воздушная перспектива и автоматические локальные огни окон/фонарей (`LocalLightsRig`).
- **Быстрое переключение сцен (до 102×):** LRU-кэш сцен, общий кэш распарсенных GLTF, серверный mtime/ETag-кэш, защита от гонок (`AbortController`) и асинхронный прогрев шейдеров — повторное переключение моделей за `~116–228 мс`.
- **Интерфейс для первого запуска:** компактная шапка `52px`, 4 логичные вкладки инспектора (**`Сцена`**, **`Материалы`**, **`Свет`**, **`Проект`**), встроенный генератор 512px Height-First PBR-текстур в панели материалов, интерактивный Diff-оверлей с выбором ракурса (`Фронт/Сзади/Слева/Справа/Сверху/Кадр`, `IoU / Рёбра / ΔE + hints`) в окне референса, поиск любого параметра по `Ctrl+K`, мультивыбор (`Ctrl+ЛКМ`), супер-группы (`Ctrl+G`), дублирование (`Ctrl+J` / `Ctrl+D`), GPU Space Warp силуэта, 24 FPS пауза/кадр для VFX и 4 вкладки экспорта (**1:1 PNG**, **Ракурсы: 4 изометрии N/E/S/W или 5 прямых орто-видов**, **24 FPS VFX-спрайтшит**, **3D `.glb`**).
- **8 витринных и гибридных зданий в комплекте:** 3 стартовые процедурные/полигональные модели (деревянная колокольня, орочий форт, фахверковая таверна) и 5 гибридных моделей на базе Sculta с модульными GLB+LOD и Height-First текстурами (таверна, гильдейские ворота, утёсная цитадель, магический санктум, ледяная цитадель).

## Принцип работы

- **Разделение данных:** декларативный `buildings/<slug>/blueprint.json` хранит структуру, геометрию и палитру; пользовательские правки пишутся отдельно в `studio-state.json` и объединяются на лету без потери исходника.
- **Локальный Bridge-сервер (`127.0.0.1:4174`):** Express + WebSocket (с проверкой localhost `Origin`) + Chokidar синхронизируют `blueprint.json`, `assets/*.glb` и `textures/*.png` в реальном времени с автоматической инвалидацией 3-слойного кэша.
- **Гибридный рендер:** при открытом браузере MCP-инструменты превью/экспорта работают через живую вкладку; если студия не запущена, автоматически поднимается headless Edge/Chrome с WebGL2.

## Краткая инструкция

### Из исходников (Dev)

```bash
npm install
npm run setup:sculta      # опционально: скачивает официальный бинарник Sculta v0.6.0 (MIT) в tools/sculta/
npm run dev
```

Команда поднимает:
- **Web UI:** `http://localhost:5173`
- **Bridge API & WebSocket:** `http://127.0.0.1:4174`

Полезные команды:

```bash
npm test                    # юнит-тесты (Vitest)
npm run build               # проверка типов TypeScript + сборка Vite
npm run build:portable      # сборка автономной портативной версии для Windows
npm run build:portable-html # сборка одиночного офлайн HTML-просмотрщика
npm run setup:sculta        # загрузка Sculta CLI v0.6.0 (MIT) под Windows/macOS/Linux
```

### Включённый CAD-движок Sculta (`0.6.0`, MIT) — Dev vs Portable

- **Портативная сборка Windows (`Start-Studio.bat`):** бинарник `tools/sculta/sculta.exe` (`0.6.0`, MIT, 0 GPU) и скрипты `app/glb-pipeline.cjs` + `app/generate-textures.cjs` уже вшиты в архив — ничего скачивать или устанавливать не нужно.
- **Режим разработки (`git clone`):** бинарники `.exe` не хранятся в истории Git (для компактности репозитория и кроссплатформенности). Выполните `npm run setup:sculta` (или скачайте релиз `>= 0.6.0` вручную с [github.com/wrong-nebula/sculta/releases](https://github.com/wrong-nebula/sculta/releases)), чтобы развернуть `tools/sculta/sculta(.exe)`.
- **Примечание по лицензии:** Sculta перелицензирована под **MIT** начиная с версии `0.6.0` — используйте и встраивайте только версии `>= 0.6.0`. Полный текст лицензии и копирайт приведены в [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

### Портативная версия (Windows x64, Zero-Install)

1. Скачайте архив `sxz-simple-builder-v0.8.3-win-x64-portable.zip` из GitHub Releases и распакуйте в удобную папку (например, `D:\sxz-simple-builder-portable\`).
2. Запустите **`Start-Studio.bat`** — поднимется встроенный сервер (`http://127.0.0.1:4174`) и откроется браузер. Установка Node.js, npm или других зависимостей не требуется.
3. Содержимое сборки:
   - `runtime/node.exe` — встроенный Node.js runtime;
   - `app/web/` — production-сборка интерфейса;
   - `app/studio-server.cjs` — автономный сервер (UI + Bridge API + WebSocket);
   - `app/mcp-server.cjs` — автономный MCP-сервер со всеми 21 инструментом и headless-рендером;
   - `app/glb-pipeline.cjs` — автономный Node.js постпроцессор GLB (модули, батчинг draw calls, QA, авто-LOD1/2);
   - `app/generate-textures.cjs` — автономный Node.js генератор 512px Height-First PBR-текстур (`albedo + _normal + _orm`);
   - `app/crop-reference-sheet.cjs`, `app/analyze-reference.cjs`, `app/compare-views.cjs` — автономные Node.js инструменты анализа референсов (`sculta_spec`) и визуального сравнения (IoU, Edge Alignment, Lab ΔE);
   - `tools/sculta/sculta.exe` — встроенный CAD-движок Sculta (`0.6.0`, MIT, без GPU);
   - `buildings/` — чертежи, текстуры, модульные GLB+LOD и референсы;
   - `exports/` — экспорты 1:1 PNG;
   - `docs/` — руководство по созданию зданий и скиллы `building-studio-architect` и `sculta`;
   - `Start-Studio.bat`, `Run-MCP.cmd`, `README-PORTABLE.txt`, `THIRD_PARTY_NOTICES.md`.

## Подключение AI-агентов (MCP)

### Dev-режим

Добавьте сервер в конфигурацию MCP (Antigravity, Cursor, Claude Desktop). При желании можно подключить и официальный MCP-сервер Sculta (`sculta-3d`):

```json
{
  "mcpServers": {
    "sxz-simple-builder": {
      "command": "npx",
      "args": ["tsx", "<path-to-repo>/mcp-server/index.ts"],
      "cwd": "<path-to-repo>"
    },
    "sculta": {
      "command": "npx",
      "args": ["-y", "-p", "sculta-3d", "sculta-mcp", "--root", "<path-to-repo>"]
    }
  }
}
```

### Портативная версия

В приложении откройте вкладку **«Проект»** — путь определится автоматически и появится готовый JSON-конфиг:

```json
{
  "mcpServers": {
    "sxz-simple-builder": {
      "command": "D:\\sxz-simple-builder-portable\\Run-MCP.cmd",
      "args": []
    }
  }
}
```

### Доступные MCP-инструменты (21)

1. `list_buildings` — список зданий в `buildings/`, их габариты и число элементов.
2. `get_building_schema` — схема, привязка осей камеры и список всех 38 генераторов.
3. `get_active_scene` — чтение активного `blueprint.json`, `studio-state.json` и объединённого состояния.
4. `create_or_update_building` — валидация и сохранение чертежа с мгновенным hot-reload.
5. `patch_elements` — добавление, обновление и удаление отдельных элементов по ID.
6. `build_polygon_mesh` — сборка произвольной полигональной сетки (`polygon_mesh`) из 2D-контура или явных вершин/граней.
7. `scatter_foliage` — добавление, обновление и запекание процедурного озеленения (`foliage_scatter`) вокруг здания.
8. `scatter_ivy` — процедурное размещение плюща (`ivy_scatter`) по стенам, крышам и скалам.
9. `set_material_layers` — независимая настройка слоёв `colorLayer`, `pbrLayer`, `stylizedLayer` и переназначение слотов.
10. `apply_texture` — копирование PNG/JPEG в `buildings/<slug>/textures/` и настройка PBR.
11. `set_studio_params` — настройка `detailLevel`, освещения, фона, сетки, `cameraPreset`, `buildingRotationY`, `vfxPaused`, `vfxFrame` и блокировки камеры.
12. `manage_groups` — создание, объединение, переименование, дублирование и трансформация групп элементов.
13. `bake_building_copy` — создание запечённой копии здания без изменения оригинала.
14. `delete_building` — безопасное удаление здания с диска (с защитой последнего оставшегося здания).
15. `capture_preview` — рендер 1:1 превью в фиксированном ракурсе (поддерживает `returnImage: true`).
16. `capture_views` — пакетный рендер ортографических ракурсов (`front`, `rear`, `left`, `right`, `top`, `trimetric_25_50`).
17. `export_png` — финальный экспорт 1:1 прозрачного PNG (`512` / `1024` / `2048`) в `exports/`.
18. `run_sculta_build` — автономный запуск `sculta` → `glb-pipeline` (`--spec`/`--auto-spec`, `--emit-blueprint`) с отчётом QA и LOD.
19. `analyze_reference` — Stage-0 нарезка и метрология референса (`analysis.json` + `sculta_spec` + `analysis_sheet.png`).
20. `compare_views` — Stage-4 сравнение рендеров с референсом (`IoU`, `Edge Alignment`, CIE Lab `ΔE`, `actionable_hints`, `returnImage: true`).
21. `generate_pbr_textures` — генерация 512px Height-First PBR-текстур с автопробросом палитры `analysis.json` (`--palette-json`).

Инструкция и пайплайн моделирования для агентов: [docs/BUILDING_AUTHORING_GUIDE.md](docs/BUILDING_AUTHORING_GUIDE.md), [.agents/skills/building-studio-architect/SKILL.md](.agents/skills/building-studio-architect/SKILL.md) и [.agents/skills/sculta/SKILL.md](.agents/skills/sculta/SKILL.md).

## Горячие клавиши

| Клавиша | Действие |
|---|---|
| `G` | Перемещение (`translate`) |
| `R` | Вращение (`rotate`) |
| `S` | Масштаб (`scale`) |
| `M` | Переключить сетку `Y = 0` |
| `Tab` | Переключить видоискатель 1:1 |
| `Q` / `Escape` | Режим выбора |
| `H` | Скрыть / показать выбранный элемент |
| `Delete` / `Backspace` | Удалить выбранный элемент |
| `Ctrl+K` | Быстрый поиск параметров |
| `Ctrl+G` | Объединить выбранные элементы/группы |
| `Ctrl+J` / `Ctrl+D` | Дублировать выбранный элемент/группу |
| `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y` | Отмена / повтор |

## Лицензия и Open-Source компоненты

Проект распространяется под лицензией **MIT** ([LICENSE](LICENSE)). Полные тексты лицензий и copyright-уведомления сторонних компонентов собраны в [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

- **CAD-движок:** [Sculta](https://github.com/wrong-nebula/sculta) (`0.6.0`, MIT — чистый Rust headless 3D-движок, встроен в портативную сборку Windows; также доступен как npm-пакет `sculta-3d`).
- **3D и рендер:** [three](https://github.com/mrdoob/three.js) (MIT), [postprocessing](https://github.com/pmndrs/postprocessing) (Zlib), [n8ao](https://github.com/N8python/n8ao) (CC0-1.0), [webgl-noise / Ashima 2D Simplex Noise](https://github.com/ashima/webgl-noise) (MIT).
- **Интерфейс и состояние:** [react / react-dom](https://github.com/react/react) (MIT), [zustand](https://github.com/pmndrs/zustand) (MIT), [tailwindcss](https://github.com/tailwindlabs/tailwindcss) (MIT), [lucide-react](https://github.com/lucide-icons/lucide) (ISC).
- **Сервер, MCP и валидация:** [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk) (MIT), [express](https://github.com/expressjs/express) (MIT), [ws](https://github.com/websockets/ws) (MIT), [cors](https://github.com/expressjs/cors) (MIT), [multer](https://github.com/expressjs/multer) (MIT), [chokidar](https://github.com/paulmillr/chokidar) (MIT), [zod](https://github.com/colinhacks/zod) (MIT).
- **Сборка, runtime и тестирование:** [vite](https://github.com/vitejs/vite) (MIT), [vite-plugin-singlefile](https://github.com/richardtallent/vite-plugin-singlefile) (MIT), [typescript](https://github.com/microsoft/TypeScript) (Apache-2.0), [tsx](https://github.com/privatenumber/tsx) (MIT), [vitest](https://github.com/vitest-dev/vitest) (MIT), [esbuild](https://github.com/evanw/esbuild) (MIT), [concurrently](https://github.com/open-cli-tools/concurrently) (MIT), [Node.js](https://github.com/nodejs/node) (MIT, встроен в портативную сборку).
