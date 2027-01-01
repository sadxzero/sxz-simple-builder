# Changelog — sxz simple builder v0.8.x

---

## v0.8.3 — Модульная декомпозиция ядра и групповое редактирование процедурных шейдеров

### 1. Групповое и пакетное редактирование процедурных шейдеров (VFX / Вода / Свечение / Частицы)
- **Единые ползунки для одинаковых шейдеров в группе и мультивыборе:** при выборе группы или нескольких элементов (`Ctrl+ЛКМ`) одного типа (`water_surface`, `particle_vfx`, `light_glow`, `energy_vfx`) вкладка **«Материалы»** сразу открывает общий редактор (`Общие настройки · N шт.`), применяющий изменения и сбросы синхронно ко всем выбранным инстансам.
- **Раздельное редактирование разных типов шейдеров внутри группы:** если в группе собраны разные шейдеры (например, вода + частицы + свечение) или шейдеры смешаны с обычными материалами, вверху панели появляются вкладки по типам (`Материалы (N)` | `Вода (M)` | `Частицы (K)` | `Свечение (L)`) — типы не смешиваются, каждый настраивается своими профильными ползунками.
- **Атомарный `patchElementsParams` (`src/store/slices/elementsSlice.ts`):** пакетное изменение, сброс отдельного параметра и полный сброс всех элементов группы пишутся в историю Undo/Redo за один шаг и вызывают одно обновление сцены.

### 2. Декомпозиция 6 монолитов на 43 чистых модуля (Спринт C.3)
- `src/store/studioStore.ts` (**6 647 → 298 строк**, −95.5%): вынесены `types.ts`, `storeHelpers.ts` и 5 Zustand-слайсов (`bridgeSlice`, `elementsSlice`, `groupsSlice`, `materialsSlice`, `lightingUiSlice`) с полной per-instance изоляцией рантайма.
- `src/ui/ElementsTab.tsx` (**4 666 → 537 строк**, −88.5%): 10 модулей в `src/ui/elements/` (`OutlinerTree`, `GroupInspector`, `ElementTransformPanel`, `ElementParamsEditor`, `ScatterParamsEditor`, `PlantParamsEditor`, `SelectedElementPanel`, `BuildingDeformPanel`, `Vec3Row`, `elementSpecs`).
- `src/ui/ParamSearchBar.tsx` (**2 695 → 518 строк**, −80.8%): 6 модулей в `src/ui/search/` (`searchTypes`, `materialSearchContext`, `materialSearchEntries`, `lightingSearchEntries`, `sceneElementSearchEntries`, `ParamSearchResultRow`).
- `src/ui/MaterialsTab.tsx` (**4 423 → 1 088 строк**, −75.4%): 8 модулей в `src/ui/materials/` (`materialHelpers`, `materialLayerResolution`, `ProjectPaletteSection`, `SelectionContextBanner`, `ColorLayerCard`, `PbrLayerCard`, `StylizedLayerCard`, `ProceduralShaderEditors`).
- `src/engine/StylizedMaterials.ts` (**3 978 → 1 148 строк**, −71.1%): 5 модулей в `src/engine/shaders/` (`stylizedTypes`, `stylizedGlslCore`, `stylizedGlslWeathering`, `stylizedGlslHooks`, `proceduralCanvasTextures`).
- `src/engine/SceneManager.ts` (**4 893 → 1 782 строк**, −63.6%): 7 модулей в `src/engine/scene/` (`sceneHelpers`, `sceneCache`, `sceneVfxClock`, `sceneLightingSync`, `sceneSelection`, `sceneReconciler`, `sceneExport`).
- **100% обратная совместимость** всех публичных экспортов, строго ациклический граф импортов, **38/38** тестовых файлов (**318/318** тестов) и побитово идентичный WebGL2-рендер.

---

## v0.8.2 — Промышленный экспорт, 21 MCP-инструмент, встроенный PBR/Diff UI и стабилизация рендера

### 1. Экспорт ассетов (4 вкладки в `ExportPopover` + `SceneExporter.ts`)
- **5 прямых ортографических видов (`Прямые орто (5)`):** во вкладке **`Ракурсы`** добавлен экспорт строго перпендикулярных орто-проекций — **спереди (`front`), сзади (`rear`), слева (`left`), справа (`right`) и строго сверху (`top`)** без изометрического наклона, в формате **Атлас 3×2 + JSON** (`type: "ortho_turnaround"`) или **5 отдельных PNG** (с поддержкой сохранения в `exports/`).
- **4 изометрических ракурса (`N/E/S/W`):** атлас 2×2 + JSON-метаданные (TexturePacker / Unity / Godot).
- **24 FPS VFX-спрайтшит:** выбор числа кадров (`8 / 12 / 16 / 24`) и размера тайла (`256 / 512`), упаковка в сетку + JSON-метаданные.
- **3D `.glb` экспорт:** бинарный glTF 2.0 с запечёнными трансформациями групп, вершинными цветами, инстансированной листвой и базовыми PBR-свойствами (с автоматическим исключением скрытых мешей, сетки, гизмо и shadow-catcher).
- **Серверная поддержка `/api/exports`:** добавлена безопасная запись `.png`, `.glb` и `.json` на диск.

### 2. Стилизованный рендер, тушевой контур и альфа-экспорт
- **World-anchored 3×3 Sobel тушевые контуры (`StylizedIllustrationPass.ts`):** добавлена матрица `uInvViewProj` для привязки шума сухой кисти и фактуры акварельной бумаги (`illNoise3`) к 3D-геометрии здания (убрано «плавание» при вращении камеры); бинарная 4-точечная проверка заменена на сглаженный 8-соседний контур, изотропный 3×3 Sobel по нормалям и 4-осевой Лапласиан глубины с grazing-компенсацией — устранена пиксельная «лесенка» даже на высоких значениях контура.
- **Точный альфа-канал при экспорте (`AlphaExporter.ts` + `StylizedIllustrationPass.ts`):** режим `setAlphaMatteMode` отключает нелинейные эффекты (контур, SSGI, дымку, бумагу) на проходах разностного маттинга — чистый альфа-силуэт без артефактов даже при `inkOutlineStrength = 1.0`.
- **Устойчивость WebGL2 (`SceneManager.ts`, `ErrorBoundary.tsx`):** корректная пауза/восстановление VFX при `visibilitychange`, обработка `webglcontextlost`/`webglcontextrestored` и React `ErrorBoundary` вокруг 3D-вьюпорта.

### 3. Встроенный UI генерации PBR и умное сравнение с референсом
- **Diff-оверлей по ракурсам (`ReferencePreview.tsx`, `server/index.ts`):** добавлен селектор ракурса (`Фронт`, `Сзади`, `Слева`, `Справа`, `Сверху`, `Кадр`) с автоопределением turnaround-листов, точным орто-захватом нужного вида, автонарезкой `reference-views/*.png` на лету через `crop-reference-sheet`, цветной легендой (`не хватает` / `лишний объём`), метриками `IoU / Рёбра / ΔE` и подсказками `actionable_hints`.
- **Генератор 512px Height-First PBR прямо в студии (`TexturePBRPanel.tsx`, `POST /api/buildings/:slug/generate-textures`):** выбор пресета (`medieval_tavern`, `violet_citadel`, `cliffside`, `medieval`), сида, автоподхват палитры из `analysis.json` и мгновенная привязка текстур к слоту материала.
- **Удаление зданий и живой hot-reload ассетов:** `DELETE /api/buildings/:slug` (в UI и MCP), наблюдение Chokidar за `assets/*.glb` и `textures/*.png` с 3-слойной инвалидацией кэшей (`primitives`, `StylizedMaterials`, `TexturePBRGenerator`), toast при ошибке автосохранения и `beforeunload` `keepalive`.

### 4. MCP-сервер (21 инструмент), CLI-пайплайн и безопасность
- **4 новых zero-Python MCP-инструмента (`mcp-server/tools.ts`):** `run_sculta_build`, `analyze_reference`, `compare_views`, `generate_pbr_textures`, а также `delete_building` и inline-возврат изображений (`returnImage: true`) в `capture_preview` и `compare_views`.
- **Улучшения CLI (`scripts/`):** `glb-pipeline.mjs` — surface-to-surface QA (`sampleVerts`), `--auto-spec` и `--emit-blueprint`; `generate-textures.mjs` — lossless PNG Paeth Filter 4, `--seed`, `--palette-json`; `compare-views.mjs` — `--render-prefix` и exit code 1 при 0 совпадениях; `ref-image-core.mjs` — надёжная передача путей с кириллицей через env-переменные; `setup-sculta.mjs` — поддержка `.zip` под macOS/Linux.
- **Безопасность и стабильность сервера (`server/index.ts`, `headlessRenderer.ts`):** localhost-only CORS и проверка `Origin` на WebSocket `/ws`, fallback свободного порта и открытие браузера только после `listen()`, корректное завершение дерева процессов Windows (`taskkill /T /F`).

### 5. Оптимизация ассетов и портативной сборки
- **80 нативных QEM `LOD1/LOD2`** сгенерированы для многомодульных сцен (магический санктум и ледяная цитадель); **89 PNG-текстур** пережаты без потерь (Paeth Filter 4: `29.17 МБ → 15.02 МБ`).
- **Компактная сборка:** `bundledData` вынесен tree-shaking'ом из веб-бандла (`app/web/` уменьшена до `2.44 МБ`), в `portable/index.html` исключена утечка внешнего `pbrWorker-*.js` (`__PORTABLE_BUILD__`), а в `build-portable-app.mjs` добавлена синхронизация `reference-views/` и `reference_hero.*`.
- **Тесты:** `38` файлов, **`317/317`** тестов проходят успешно.

---

## v0.8.1 — Чистый Node.js анализ/сравнение референсов и витрина `guildhall-gatehouse`
- Портированы на чистый Node.js (0 Python, 0 внешних зависимостей) `scripts/crop-reference-sheet.mjs`, `scripts/analyze-reference.mjs`, `scripts/compare-views.mjs` и общий модуль `scripts/lib/ref-image-core.mjs` (Lab K-Means++, карта рельефа, `sculta_spec`, Silhouette IoU, Internal Edge Alignment, CIE Lab ΔE по зонам, `actionable_hints`, `--single-ref`).
- Добавлена витринная гибридная модель гильдейских ворот (`guildhall-gatehouse`, Sculta + модульные GLB+LOD + Height-First PBR).

---

## v0.8.0 — Интеграция Sculta, Height-First PBR, рендер v5 и редизайн `demolab`

Крупный релиз: интеграция автономного Rust CAD-движка **Sculta (0.6.0, MIT)** и нулезависимого Node.js GLB/PBR-пайплайна (полный отказ от Python), масштабный апгрейд стилизованного рендера (OKLab, Height-First PBR, 8-секторный post-AgX Kuwahara, G-Buffer тушевые контуры и автоматический свет окон), полный редизайн интерфейса для первого запуска, очистка от копирайтных названий и ускорение переключения моделей до **102×**.

---

## 1. Автономный CAD-пайплайн `Sculta → Node GLB Pipeline → sxz` (Zero Python)
- **Интеграция Sculta (`0.6.0`, MIT):** добавлен чистый Rust headless CAD-движок (`tools/sculta/sculta.exe`, скрипт установки `npm run setup:sculta`, скилл `.agents/skills/sculta/SKILL.md`, исходники `sculta/*.sculta`) для генерации 100% watertight 3D-архитектуры за `15–150 мс` без GPU.
- **Чистый Node.js постпроцессор GLB (`scripts/glb-pipeline.mjs`):** модульная нарезка с пивотами по центру основания, батчинг draw calls (`−60..80%`), пересчёт нормалей по `creaseAngle`, watertight/contact QA-отчёт и автоматическая генерация Garland-Heckbert QEM `LOD1/LOD2` с защитой 3D-декалей/текста (`protectLod`) — без Python и без внешних зависимостей.
- **Полный отказ от Python:** удалены legacy-скрипты `scripts/*.py` (`analyze-reference.py`, `compare-views.py`, `crop-reference-sheet.py`, `generate-goldshire-textures.py`, `generate-handpaint-textures.py`, `generate-orc-textures.py`).
- **38-й процедурный генератор `ivy_scatter` (`src/engine/geometry/ivyScatter.ts`):** процедурный плющ, плотно облегающий геометрию стен и крыш по surface-soup за `<= 3` draw calls с поддержкой `aLeafSeed` и совместимостью с `HandPaintAO` и экспортом.
- **Улучшенный `glb_mesh`:** поддержка нативных уровней детализации `params.lods`, `materialMap` и привязки слотов к 3-слойным материалам `sxz`.
- **Новые витринные Sculta-гибридные модели:** добавлены 4 гибридных здания с модульными GLB+LOD и 3-слойной стилизацией (фахверковая таверна, утёсная цитадель, магический санктум и ледяная цитадель) с полностью нейтрализованными отображаемыми названиями.

## 2. Height-First процедурный движок PBR-текстур (`scripts/generate-textures.mjs`)
- Переписан на чистый `Float32Array` граф (0 внешних зависимостей, `node:zlib`):
  - **Flood Fill to Gradient** (3D-наклон каждой плитки камня/черепицы/доски),
  - **Slope Blur** (`min` / `max` / `blur` для сколов кромок и сглаживания раствора),
  - **Directional Warp** (древесные волокна, сучки, слоистость камня),
  - **4-scale Curvature Smooth** (`r = 1, 3, 7, 15`) и **2D HBAO** (8 направлений × 6 шагов),
  - **5-stop OKLab Gradient Map** с визуальной дисциплиной 70/20/10.
- Синхронный экспорт PBR-троек (`<stem>.png` Albedo + `<stem>_normal.png` OpenGL `+Y` + `<stem>_orm.png` R=AO, G=Roughness, B=Height) за `1.7–2.9 с` на пресет 512px.
- **Прямая загрузка sibling PBR-карт (`TexturePBRGenerator.ts`, `StylizedMaterials.ts`):** при наличии `<stem>_normal.png` и `<stem>_orm.png` движок использует точные скульптурные нормали, AO и карту высот напрямую (с сохранением живой регулировки `roughnessLevel`/`roughnessContrast` и прозрачным фолбеком на Auto-PBR).

## 3. Художественный рендер и шейдеры (AAA Stylized Stack)
- **Перцептивный OKLab (`StylizedMaterials.ts` v5):** цветовые сдвиги теней и светов, локальный chroma-pop вдоль терминатора и мягкий highlight rolloff без грязно-серых провалов.
- **Jimenez Multi-Bounce Colored AO + Lagarde Specular Occlusion:** насыщенные цветные стыки и устранение пластикового блеска в окклюдированных щелях; добавлен 3-зонный Hemisphere + Opposite-Sun Warm Radiosity Bounce.
- **Dual-Normal роутинг и 3-tier анизотропный `uPaintedSpecular`:** матовые крыши и штукатурка больше не выбеливаются, тогда как металл и глазурь ловят выразительные живописные блики-мазки вдоль касательной; исправлен 4-gate силуэтный `uBacklightHalo` без молочной дымки на плоских стенах.
- **Height-Lerp архитектурный везеринг (Слой 3):** `topCover` (мох/снег) заполняет швы раствора в первую очередь; добавлены **Сырость цоколя** (`groundDampness` с мокрым падением шероховатости), **Потёки дождя** (`grimeDrips`) и **Макро-отмывка** (`macroWash`, убирающая UV-тайлинг), а также 5-ступенчатая масляная рампа (`oilRampStrength`), цветные всплески (`chromaticSplash`), лепная глина (`chiselSculpt`) и сколы краски (`chippedPaint`).
- **Post-AgX 3-подпроходный 8-секторный Anisotropic Kuwahara (`PainterlyPostPass.ts`):** перенесён после `OutputPass` в LDR-пространство; half-res Scharr RGB Di Zenzo tensor → separable Gaussian blur ($\sigma = 2.2$) → 8-секторный полиномиальный фильтр с depth-bilateral защитой, автоматическим `UnsignedByteType` фолбеком и сохранением точности прозрачного PNG-экспорта.
- **G-Buffer + Иллюстративный Post-Pass (`StylizedIllustrationPass.ts`):** View-Normal + Part-ID G-Buffer (пропускает карточки листвы и VFX), рваный тушевой контур (`inkOutlineStrength`), солнечный гуашевый блик по выпуклым рёбрам, 6-шаговые Screen-Space Contact Shadows, четверть-резолюционный depth-masked Colored SSGI Bounce (`ssgiBounceStrength`), воздушная перспектива (`atmosphereStrength`) и фактура акварельной бумаги.
- **Автоматические локальные огни окон и фонарей (`LocalLightsRig.ts`):** O(V) пространственная кластеризация светящихся окон (`glass`, включая объединённые GLB-меши) и `light_glow` в локальных координатах здания (до 5 `PointLight`, вынесенных наружу по нормали фасада), с управлением через `localLightIntensity`.

## 4. Редизайн интерфейса (`demolab`), очистка названий и удаление мёртвых контролов
- **Редизайн по дизайн-системе `demolab`:** 2-шрифтовая типографика (sans + `tabular-nums`, моноширинный только в JSON/MCP), строгая шкала `13/14/15px`, компактная верхняя панель `52px`, поддержка `prefers-reduced-motion`, 0 ошибок консоли на `1440×900` и `390×844`.
- **Понятная структура вкладок для первого запуска:** инспектор перестроен вокруг 4 логичных вкладок — **`Сцена`**, **`Материалы`**, **`Свет`** и **`Проект`**.
- **Нейтральные названия:** удалены все копирайтные названия игр, франшиз и локаций из пресетов освещения, подписей шейдеров, карточек зданий, документации и комментариев.
- **Удалены нерабочие и контекстно-неактивные ползунки:** убран нерабочий `Рельеф Bump` (`bumpScale`) и мёртвый `foliageSSS`; скрыты неприменимые контролы (`Форма элемента` для `glb_mesh`/`foliage_scatter`/`ivy_scatter`, неиспользуемые поля `arch_detail`, `colorLayer.roughness` при активной текстуре, зависимые параметры живописного света при `0%`), синхронизирован поиск (`Ctrl+K`).

## 5. Ускорение загрузки и переключения моделей (до 102×)
- **LRU-кэш сцен (`MAX_CACHED_BUILDINGS = 12` в `SceneManager.ts`)**, общий кэш распарсенных GLTF (`parsedGltfCache`) и геометрий `chamferBlock`.
- **Серверный и клиентский кэш:** mtime-кэш в `BuildingStorage`, `ETag`/`Cache-Control` в `server/index.ts`, защита от гонок при быстром клике (`loadBuildingSeq` + `AbortController` в `studioStore.ts`).
- **Устранение узких мест GPU/IO:** исключены холостые 404-запросы `_normal.png`/`_orm.png`, отложен синхронный `canvas.toDataURL` до открытия `TexturePBRPanel`, стабилизирован пул `PointLight` (исключены повторные перекомпиляции шейдеров при загрузке multi-GLB сцен) и добавлен асинхронный прогрев шейдеров (`compileAsync`).
- **Замеры (headless Chrome, `dist/`):** тёплое переключение сцен — **`116–228 мс`** (до **`102.07×`** быстрее), холодная загрузка без 404-штормов, тёплый `/api/render/capture` — в **`4.03×`** быстрее.

## 6. Портативная сборка и тесты
- **Портативный пакет Windows (`npm run build:portable`):** автономный bundle со встроенными `runtime/node.exe`, `app/studio-server.cjs`, `app/mcp-server.cjs`, `app/glb-pipeline.cjs`, `app/generate-textures.cjs`, `tools/sculta/sculta.exe`, скиллами (`SKILL.md`, `SCULTA_SKILL.md`) и `THIRD_PARTY_NOTICES.md`.
- **Тестовое покрытие:** `36` тестовых файлов, `289` юнит-тестов.
