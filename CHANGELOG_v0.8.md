# Changelog — sxz simple builder v0.8.0

Крупный релиз: интеграция автономного Rust CAD-движка **Sculta (0.6.0, MIT)** и нулезависимого Node.js GLB/PBR-пайплайна (полный отказ от Python), масштабный апгрейд стилизованного рендера (OKLab, Height-First PBR, 8-секторный post-AgX Kuwahara, G-Buffer тушевые контуры и автоматический свет окон), полный редизайн интерфейса для первого запуска, очистка от копирайтных названий и ускорение переключения моделей до **102×**.

---

## 1. Автономный CAD-пайплайн `Sculta → Node GLB Pipeline → sxz` (Zero Python)
- **Интеграция Sculta (`0.6.0`, MIT):** добавлен чистый Rust headless CAD-движок (`tools/sculta/sculta.exe`, скрипт установки `npm run setup:sculta`, скилл `.agents/skills/sculta/SKILL.md`, исходники `sculta/*.sculta`) для генерации 100% watertight 3D-архитектуры за `15–150 мс` без GPU.
- **Чистый Node.js постпроцессор GLB (`scripts/glb-pipeline.mjs`):** модульная нарезка с пивотами по центру основания, батчинг draw calls (`−60..80%`), пересчёт нормалей по `creaseAngle`, watertight/contact QA-отчёт и автоматическая генерация Garland-Heckbert QEM `LOD1/LOD2` с защитой 3D-декалей/текста (`protectLod`) — без Python и без внешних зависимостей.
- **Полный отказ от Python:** удалены legacy-скрипты `scripts/*.py` (`analyze-reference.py`, `compare-views.py`, `crop-reference-sheet.py`, `generate-goldshire-textures.py`, `generate-handpaint-textures.py`, `generate-orc-textures.py`).
- **38-й процедурный генератор `ivy_scatter` (`src/engine/geometry/ivyScatter.ts`):** процедурный плющ, плотно облегающий геометрию стен и крыш по surface-soup за `<= 3` draw calls с поддержкой `aLeafSeed` и совместимостью с `HandPaintAO` и экспортом.
- **Улучшенный `glb_mesh`:** поддержка нативных уровней детализации `params.lods`, `materialMap` и привязки слотов к 3-слойным материалам `sxz`.
- **Новые витринные Sculta-гибридные модели:** добавлены гибридные здания с модульными GLB+LOD и 3-слойной стилизацией (`goldshire-inn-sculta`, `cliffside-citadel`, `dalaran-sanctum`, `icecrown-citadel`) с полностью нейтрализованными отображаемыми названиями.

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
