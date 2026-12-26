# Changelog — sxz simple builder v0.69

> **Статус:** локальный релиз по итогам всех 19 пунктов пользовательского фидбека (Фазы 1–7); проверено `tsc`, полным набором `vitest`, production/portable сборками и замерами производительности.

---

## Фаза 1 — Архитектура производительности и исправление водопада

1. **Глубокая оптимизация геометрии, рендера, шейдеров и бэкенда:**
   - **Индексированная геометрия (`src/engine/geometry/bevelUtils.ts`):** `mergeGeometriesSafe` сохраняет индексные буферы (`Uint16Array` / `Uint32Array`) без раздувания через `toNonIndexed()`, кратно сокращая число вершин и нагрузку на vertex-шейдер и `HandPaintAO`.
   - **Быстрая смена материалов без пересборки (`SceneManager.ts`, `stateMerge.ts`, `geometry/index.ts`):** `didElementStructureChange` отделяет правки материалов от структурных изменений; участники группы делят один экземпляр `MeshStandardMaterial` (`materialOwnerKey`), а первичные материалы обновляются на месте (`swapElementPrimaryMaterialsInPlace`).
   - **Двухфазный hover-raycast и GPU-экономия (`SceneManager.ts`, `LightingRig.ts`):** `pointermove` сглажен через RAF и использует двухфазный AABB-отсев с ранним выходом (`pickHoveredElementTwoPhase`), отключён во время вращения камеры/гизмо/солнца. Тени переведены на `shadowMap.autoUpdate = false` (перерисовка только при изменении геометрии/света), отключены избыточный MSAA дефолтного буфера и `preserveDrawingBuffer`, `N8AOPass` переходит в half-res во время интеракции с восстановлением через 140 мс.
   - **Шейдерные LUT и пошаговый Kuwahara (`StylizedMaterials.ts`, `PainterlyPostPass.ts`):** добавлен кэшированный `128×128` RGBA Noise/Voronoi LUT (`getSharedNoiseLUT`), атлас Hand-Paint и процедурные пары уменьшены до `256×256` с модульным кэшированием, окно Kuwahara переведено на half-res шаг `-3..3` (до 3.45× меньше выборок).
   - **Инкрементальный `HandPaintAO` (`HandPaintAO.ts`):** поддержка `dirtyElementIds` пересчитывает только изменённые элементы и их соседей в радиусе `HAND_PAINT_JOINT_RADIUS` (0.34) без лишнего клонирования уникальных геометрий.
   - **Фоновый Auto-PBR Web Worker (`src/engine/workers/pbrWorker.ts`, `TexturePBRGenerator.ts`):** генерация карт Normal/Roughness/AO/Height вынесена в Web Worker с zero-copy transferable буферами и прозрачным fallback в Node/singlefile.
   - **Кэш каталога зданий и единый bootstrap (`server/storage.ts`, `server/index.ts`, `studioStore.ts`):** `BuildingStorage.summaryCache` по `mtimeMs` ускоряет `listBuildings()` без повторного Zod-парсинга; `GET /api/bootstrap` отдаёт статус, список зданий и активное здание за один запрос.
2. **Исправление направления течения водопада (`WaterShader.ts`, `waterSurface.ts`):**
   - Все 5 выражений прокрутки водопада переведены на `+ t *` (вода течёт сверху вниз `vUv.y = 1 → 0`), а брызги у подножия объединены в единый `THREE.InstancedMesh` (`1` draw call, `frustumCulled = false`).

---

## Фаза 2 — Независимая 3-слойная архитектура материалов, единый Hand-Paint и реактивная палитра

3. **3 независимых отключаемых слоя материала (`blueprint.ts`, `groupTransform.ts`, `StylizedMaterials.ts`):**
   - **Слой 1 — Цвет и градиент (`colorLayer`):** режимы `solid` / `vertical_gradient` / `radial_gradient`, верхний/нижний цвет, смещение, контраст, `roughness`, `metalness`; без текстуры материал абсолютно чистый матовый (убран навязанный Canvas2D шум).
   - **Слой 2 — Авто-PBR текстура (`pbrLayer`):** режимы `replace` (чистая текстура) и `multiply` (тонирование цветом Слоя 1 с силой `tintStrength`), прямое использование карты шероховатости без искажения делением, сохранение кэша при выключении слоя.
   - **Слой 3 — Стилизованный шейдер (`stylizedLayer`):** полностью изолирован флагом `uStylizedEnabled` (выключение обнуляет все эффекты слоя без влияния на Слои 1–2); 100% обратная совместимость со старыми JSON через `migrateLegacyMaterialOverride` / `resolveEffectiveMaterialLayers`.
4. **Единый источник Hand-Paint (`LightingTab.tsx`, `TexturePBRPanel.tsx`, `StylizedMaterials.ts`):**
   - Удалены дублирующие ползунки Hand-Paint и просвечивания листвы из вкладки `Свет`, убран мёртвый оттенок из `TexturePBRPanel`, исключено двойное перемножение `global × material` в шейдере.
5. **Реактивная палитра используемых материалов + 3D-подсветка слота (`SceneManager.ts`, `studioStore.ts`, `MaterialsTab.tsx`):**
   - Глобальная палитра отображает только материалы, реально присутствующие на видимых элементах здания, с счётчиком объектов; наведение на свотч подсвечивает все объекты этого слота во вьюпорте через `uHoverHighlight` (автоматически скрывается при PNG-экспорте).
6. **Аккуратный 3-слойный аккордеон (`MaterialsTab.tsx`):**
   - Три независимые карточки с чекбоксами («Цвет и градиент», «Авто-PBR текстура», «Стилизованный шейдер») с сохранением настроек при сворачивании/выключении.

---

## Фаза 3 — Единый UX материалов, мультивыбор `Ctrl+ЛКМ`, супер-группы, `Ctrl+J` и 3D-подсветка наведения

7. **Единое редактирование и переназначение слота материала (`ElementsTab.tsx`, `MaterialsTab.tsx`, `studioStore.ts`):**
   - Поддержка переопределения `materialSlot` на элементах и группах; цветовые бейджи материалов прямо в дереве элементов; в `MaterialsTab` — контекстный баннер выбора с переназначением слота и явным переключением «Общий материал» / «Уникальный для выбранного», плюс атомарное пакетное редактирование для мультивыбора без перезаписи уникальных свойств соседей.
8. **Упрощение UI без дублей (`BlueprintMcpTab.tsx`, `ExportPopover.tsx`):**
   - Убраны дублирующиеся кнопки «Запечь копию» и импорт/экспорт JSON из вкладки `Чертёж` (оставлены в `TopBar`); экспорт VFX автоматически распознаёт `energy_vfx`, `water_surface`, `light_glow` и `particle_vfx`.
9. **Мультивыбор во вьюпорте переведён на `Ctrl + ЛКМ` (`SceneManager.ts`, `ViewportCanvas.tsx`):**
   - Единая логика со списком элементов: `Ctrl + ЛКМ` (`Cmd + ЛКМ`) добавляет/снимает объекты в 3D-вьюпорте; `Shift` больше не переключает выбор во вьюпорте.
10. **Мультивыбор групп и супер-группы (`groupTransform.ts`, `studioStore.ts`, `ElementsTab.tsx`, `SceneManager.ts`):**
    - `Ctrl+Click` / `Shift+Click` по заголовкам групп в дереве; `Ctrl+G` объединяет 2+ выбранные группы (включая авто-категории) в супер-группу без смещения пивотов и трансформаций; разгруппировка и дублирование сохраняют вложенные подгруппы без сплющивания.
11. **Дублирование по `Ctrl + J` (`shortcuts.ts`, `App.tsx`):**
    - Раскладко-независимый `Ctrl + J` (наряду с `Ctrl + D`) с перехватом браузерного окна «Загрузки» (`preventDefault`), сохраняющий вложенную иерархию при дублировании групп.
12. **Явная 3D-подсветка при наведении и плавающий тултип у курсора (`SceneManager.ts`, `ViewportCanvas.tsx`):**
    - Лёгкий Fresnel rim-оверлей (`ShaderMaterial` поверх исходной геометрии `Mesh` и `InstancedMesh`, без мутации общих материалов) + контрастный `BoxHelper` и zero-rerender DOM-тултип у курсора (имя элемента, родительская группа, свотч материала, бейдж `+ мультивыбор` при зажатом `Ctrl`), автоматически скрывающийся при перетаскивании и экспорте.

---

## Фаза 4 — Визуальный скачок (терминатор света, диапазон тонов листвы, свечение/Bloom и GPU-частицы)

13. **Выразительный художественный терминатор света (`LightingRig.ts`, `StylizedMaterials.ts`, `LightingTab.tsx`):**
    - Параметры `terminatorSharpness`, `terminatorShift`, `terminatorWarmth`, `terminatorColor`, `rimIntensity` + обогащённый студийный PMREM и обновлённые пресеты «Золотой час», «Ясный день», «Сумерки», «Живопись».
14. **Диапазон тонов листвы в шейдере (`foliage.ts`, `StylizedMaterials.ts`, `MaterialsTab.tsx`):**
    - Детерминированный атрибут `aLeafSeed` (лист, кластер, высота кроны) + HSV-сдвиг и вертикальный градиент кроны в Слое 3 (`foliageHueRange`, `foliageSatRange`, `foliageValRange`, `foliageCrownGradient`), полностью изолированные в стилизованном слое.
15. **Источники свечения (`light_glow`) и альфа-безопасный `SelectiveBloomPass` (`SelectiveBloomPass.ts`, `AlphaExporter.ts`, `lightGlow.ts`):**
    - Полуразмерный 4-tap depth-masked Dual Kawase Bloom (`bloomEnabled`, `bloomThreshold`, `bloomStrength`, `bloomRadius`) без ореолов на светлом фоне и с чистым straight-alpha композитингом в PNG-экспорт (`alpha === 0` на небе).
    - Эмиссивное свечение в Слое 3 (`emissiveGlowIntensity`, `emissiveGlowColor`) и генератор `light_glow` (`orb`, `lantern_halo`, `window_beam`, `crystal_aura`) с объёмным Fresnel-затуханием и опциональным `PointLight`.
16. **GPU-частицы за 1 draw call (`particleVfx.ts`):**
    - Генератор `particle_vfx` (`InstancedBufferGeometry`, 6 пресетов: `fireflies`, `chimney_smoke`, `falling_leaves`, `embers`, `magic_dust`, `sparkles`) с процедурными SDF-формами, ветром и синхронизацией с 24 FPS паузой/кадрами.

---

## Фаза 5 — Генераторы мелких деталей, фасок, кривых и полигональное моделирование

17. **Новые параметрические генераторы деталей и кривых (`chamferBlock.ts`, `profileSweep.ts`, `archDetail.ts`, `loftMesh.ts`, `QuickAddMenu.tsx`):**
    - `chamfer_block` (фаски/скругления, сужение, уклоны верха, безопасный изгиб до `±π` по X/Y/Z).
    - `profile_sweep` (протяжка 5 архитектурных профилей или кастомного контура по открытым/замкнутым 3D-сплайнам с parallel-transport без скручивания).
    - `arch_detail` (8 вариантов: `corbel`, `shutter`, `awning`, `wall_lantern`, `quoin_column`, `roof_crest`, `catenary_chain`, `ivy_vine`).
    - `loft_mesh` (плавный лофт между произвольными 2D-сечениями с выравниванием без перекручивания).
    - Меню `+` (`QuickAddMenu`) реорганизовано в 5 вкладок с доступом ко всем **37 генераторам**.
18. **Полигональное моделирование (`polygonMesh.ts`, `PolygonEditorPanel.tsx`, `ElementsTab.tsx`, `studioStore.ts`):**
    - Генератор `polygon_mesh` с триангуляцией N-угольников, разбиением нормалей по `creaseAngle`, фаской граней (`edgeBevel`) и погранными `faceSlots`.
    - Интерактивный 2D SVG-редактор контуров «Сборка полигона» (6 пресетов, привязка к сетке, экструзия/уклон/фаска), инспектор вершин/экструзии верха и конвертация существующих элементов в редактируемый `polygon_mesh` (`convertElementToPolygonMesh`).

---

## Фаза 6 — Процедурное GPU-инстансированное озеленение вокруг здания

19. **Авто-озеленение вокруг здания (`foliageScatter.ts`, `SceneManager.ts`, `ElementsTab.tsx`, `studioStore.ts`):**
    - 37-й генератор `foliage_scatter`: Poisson-disc расстановка + кластерные рощи + облегание стен (`hugWalls`) для травы, цветов, кустов и деревьев за **`<= 7` draw calls (`InstancedMesh`)**.
    - Автоматический двухпроходный расчёт 2D зон исключения по фундаменту/лестницам/крыльям в локальном пространстве элемента (0 пересечений со зданием), per-instance HSV-вариация листвы в шейдере, корректная совместимость с `HandPaintAO`, `AlphaExporter` и `deformers`.
    - Кнопка **«Авто-озеленение вокруг здания»** в шапке `ElementsTab`, кнопка «🎲 Новый сид» и 1-клик **«Запечь в отдельные элементы»** (`bakeFoliageScatterToElements` с сохранением трансформаций цепочки групп и единым Undo).

---

## Фаза 7 — MCP-схема, документация, бенчмарк и полная верификация

- Синхронизированы все **37 генераторов** в `mcp-server/tools.ts` (`GENERATOR_PARAM_GUIDE`) и расширен ответ `get_building_schema()` секциями `materialLayers`, `lightingTerminatorAndBloom` и `foliageScatter` (покрыто тестом в `tests/mcpTools.test.ts`).
- Версия в `package.json` обновлена до **`0.69.0`**.
- Обновлены `docs/BUILDING_AUTHORING_GUIDE.md` и `.agents/skills/building-studio-architect/SKILL.md`.
- Добавлен воспроизводимый скрипт замеров `scripts/benchmark-performance.ts` (`npx tsx scripts/benchmark-performance.ts`).
