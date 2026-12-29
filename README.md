# sxz simple builder (`v0.7`)

Интерактивный браузерный 3D-конструктор стилизованных игровых зданий с фиксированным ортографическим ракурсом (**25° / 50°** триметрия и **30° / 30°** изометрия), локальным MCP-сервером (15 инструментов) и автономной портативной сборкой для Windows (zero-install, без Blender и внешних DCC-пакетов).

![sxz simple builder](docs/assets/preview.jpg)

## Функционал

- **Фиксированная ортографическая камера:** триметрический ракурс `25° / 50°` (главный фасад влево-вверх под `25°`, правая стена вправо-вверх под `50°`, вертикали строго вертикальны) и переключатель на стандартную изометрию `30° / 30°`. Можно разблокировать для свободного облёта и вернуть одним кликом.
- **37 процедурных 3D-генераторов и полигональное моделирование:**
  - *Базовая архитектура:* `masonry_base`, `stone_stairs`, `facade_wall`, `pitched_roof`, `hip_roof`, `dormer`, `round_tower`, `bartizan`, `gatehouse`, `oriel_bay`, `balcony`, `buttress`, `glass_vault`, `dome`, `curved_arcade_ring`, `ornate_crown`.
  - *Kernelbay-детали, кривые и полигоны:* `chamfer_block` (фаски, сужения, уклоны, изгиб до `±π`), `profile_sweep` (протяжка профилей по 3D-сплайнам), `arch_detail` (`corbel`, `shutter`, `awning`, `wall_lantern`, `quoin_column`, `roof_crest`, `catenary_chain`, `ivy_vine`), `loft_mesh`, `polygon_mesh` (с интерактивным 2D/3D конструктором полигонов, `creaseAngle`, `edgeBevel`, погранными `faceSlots` и бесшовными `uvMode: 'explicit'`), `organic_timber`, `layered_rock`, `floating_rock_island`, `tapered_curve`, `custom_extrude`, `custom_lathe`, `prop`, `glb_mesh`.
  - *Процедурное окружение и VFX:* `foliage_scatter` (GPU-инстансированное озеленение вокруг здания за `<= 7` draw calls с овальной/круглой зоной отступа и рандомным сидом), `stylized_tree`, `stylized_bush`, `flower_bed`, `water_surface` (пруд, бассейн, ниспадающий водопад), `light_glow` (объёмные ореолы фонарей и источников света), `particle_vfx` (дым из трубы, светлячки, падающие листья, искры за 1 draw call), `energy_vfx`.
- **3 независимых слоя материалов:**
  1. **Цвет и градиент (`colorLayer`):** чистый матовый цвет, вертикальный или радиальный градиент, шероховатость и металличность.
  2. **Авто-PBR текстура (`pbrLayer`):** генерация `Normal`, `Roughness`, `AO`, `Height` в фоновом Web Worker, режимы `Умножение / Замена`, сила тонировки, блокировка файла текстуры при массовых правках всей сцены.
  3. **Стилизованный шейдер (`stylizedLayer`):** единый Hand-Paint (`Комбо / Мазки / Штрихи / Растр`), трипланарные 3D-поверхности без UV-швов, износ граней, мох/снег сверху, **диапазон тонов листвы (HSV)** и HDR-свечение для Selective Bloom.
- **Художественный свет, терминатор и 1:1 Bloom в экспорте:** тонкая настройка терминатора света (`резкость`, `сдвиг`, `теплота`, `цвет тени`), альфа-безопасный `SelectiveBloomPass` с точным совпадением качества вьюпорта и финального PNG-экспорта (`512`, `1024`, `2048` px, `N8AO` + `AgX` + мягкая тень).
- **Быстрый GPU-силуэт здания:** деформация всего здания (`taper`, `flare`, `bulge`, `sag`, `bend`, `lean`, `jitter`) работает напрямую в вершинном шейдере — мгновенный отклик даже на сложных моделях и при процедурном озеленении.
- **Удобный редактор и поиск параметров:** реактивная палитра только используемых материалов + SFX-шейдеров с тёплой золотой 3D-подсветкой и тултипом у курсора, выбор всей сцены кликом в пустое поле, панель поиска параметров по названию (`Ctrl+K`), мультивыбор во вьюпорте по `Ctrl+ЛКМ`, дублирование по `Ctrl+J` / `Ctrl+D`, мультивыбор групп и объединение в супер-группы (`Ctrl+G`).
- **3 демонстрационных здания в комплекте:** **`goldshire-inn-poly`** (стартовое — полигональный силуэт, изогнутая крыша с явными UV, дым, фонари и овальное озеленение), **`timber-belfry`**, **`orc-stronghold`**.

## Принцип работы

- **Разделение данных:** декларативный `buildings/<slug>/blueprint.json` хранит структуру, геометрию и палитру; пользовательские правки пишутся отдельно в `studio-state.json` и объединяются на лету без потери исходника.
- **Локальный Bridge-сервер (`127.0.0.1:4174`):** Express + WebSocket + Chokidar синхронизируют файловую систему, веб-интерфейс и MCP-сервер в реальном времени.
- **Гибридный рендер:** при открытом браузере MCP-инструменты превью/экспорта работают через живую вкладку; если студия не запущена, автоматически поднимается headless Edge/Chrome с WebGL2.

## Краткая инструкция

### Из исходников (Dev)

```bash
npm install
npm run dev
```

Команда поднимает:
- **Web UI:** `http://localhost:5173`
- **Bridge API & WebSocket:** `http://127.0.0.1:4174`

Полезные команды:

```bash
npm test                  # юнит-тесты (Vitest)
npm run build             # проверка типов TypeScript + сборка Vite
npm run build:portable    # сборка автономной портативной версии для Windows
npm run build:portable-html # сборка одиночного офлайн HTML-просмотрщика
```

### Портативная версия (Windows x64, Zero-Install)

1. Скачайте архив `sxz-simple-builder-v0.7-win-x64-portable.zip` из GitHub Releases и распакуйте в удобную папку (например, `D:\sxz-simple-builder-portable\`).
2. Запустите **`Start-Studio.bat`** — поднимется встроенный сервер (`http://127.0.0.1:4174`) и откроется браузер. Установка Node.js, npm или других зависимостей не требуется.
3. Содержимое сборки:
   - `runtime/node.exe` — встроенный Node.js runtime;
   - `app/web/` — production-сборка интерфейса;
   - `app/studio-server.cjs` — автономный сервер (UI + Bridge API + WebSocket);
   - `app/mcp-server.cjs` — автономный MCP-сервер со всеми 15 инструментами и headless-рендером;
   - `buildings/` — чертежи, текстуры и референсы (`goldshire-inn-poly`, `timber-belfry`, `orc-stronghold`);
   - `exports/` — экспорты 1:1 PNG;
   - `docs/` — руководство по созданию зданий и агентный скилл;
   - `Start-Studio.bat`, `Run-MCP.cmd`, `README-PORTABLE.txt`.

## Подключение AI-агентов (MCP)

### Dev-режим

Добавьте сервер в конфигурацию MCP (Antigravity, Cursor, Claude Desktop):

```json
{
  "mcpServers": {
    "sxz-simple-builder": {
      "command": "npx",
      "args": ["tsx", "<path-to-repo>/mcp-server/index.ts"],
      "cwd": "<path-to-repo>"
    }
  }
}
```

### Портативная версия

В приложении откройте вкладку **«Чертёж / MCP»** — путь определится автоматически и появится готовый JSON-конфиг:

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

### Доступные MCP-инструменты (15)

1. `list_buildings` — список зданий в `buildings/`, их габариты и число элементов.
2. `get_building_schema` — схема, привязка осей камеры, 3-слойные материалы, терминатор/bloom и все 37 генераторов.
3. `get_active_scene` — чтение активного `blueprint.json`, `studio-state.json`, групп и реактивных `usedMaterialSlots`.
4. `create_or_update_building` — валидация и сохранение чертежа с мгновенным hot-reload.
5. `patch_elements` — добавление, обновление и удаление отдельных элементов по ID.
6. `build_polygon_mesh` — сборка `polygon_mesh` из 2D-контура, явных 3D-вершин/граней/UV (`uvMode: 'explicit'`) или экструзия верха.
7. `scatter_foliage` — добавление, настройка (включая круг/овал отступа), смена сида и запекание `foliage_scatter`.
8. `set_material_layers` — независимое включение и настройка 3 слоёв материалов (`colorLayer`, `pbrLayer`, `stylizedLayer`) и переназначение слотов.
9. `apply_texture` — загрузка PNG/JPEG/WebP в `buildings/<slug>/textures/` и привязка к авто-PBR слою.
10. `set_studio_params` — настройка `detailLevel`, освещения (терминатор, bloom), фона, сетки, `cameraPreset`, `buildingRotationY`, `vfxPaused`, `vfxFrame` и камеры.
11. `manage_groups` — создание, переименование, трансформация, скрытие, дублирование и объединение групп в супер-группы.
12. `bake_building_copy` — создание запечённой копии здания без изменения оригинала.
13. `capture_preview` — рендер 1:1 превью в фиксированном ракурсе (через открытый UI или headless).
14. `capture_views` — пакетный рендер ортографических ракурсов (`front`, `rear`, `left`, `right`, `top`, `trimetric_25_50`).
15. `export_png` — финальный экспорт 1:1 прозрачного PNG (`512` / `1024` / `2048`) с альфа-безопасным bloom в `exports/`.

Инструкция и пайплайн моделирования для агентов: [docs/BUILDING_AUTHORING_GUIDE.md](docs/BUILDING_AUTHORING_GUIDE.md) и [.agents/skills/building-studio-architect/SKILL.md](.agents/skills/building-studio-architect/SKILL.md) (подхватывается агентами автоматически из корня проекта).

## Горячие клавиши

| Клавиша | Действие |
|---|---|
| `G` / `R` / `S` | Перемещение / вращение / масштаб |
| `Ctrl + ЛКМ` | Мультивыбор элементов во вьюпорте и в списке (плюс `Shift+ЛКМ` диапазон в списке) |
| `Ctrl + K` | Поиск любого параметра по названию |
| `Ctrl + J` / `Ctrl + D` | Дублировать выбранный элемент или группу |
| `Ctrl + G` / `Ctrl + Shift + G` | Объединить элементы или группы в группу/супер-группу / разгруппировать |
| `M` | Переключить сетку `Y = 0` |
| `Tab` | Переключить видоискатель 1:1 |
| `Q` / `Escape` | Режим выбора (клик в пустое поле — редактирование всей сцены) |
| `H` | Скрыть / показать выбранный элемент или группу |
| `Delete` / `Backspace` | Удалить выбранный элемент или группу |
| `Space` | Пауза / воспроизведение 24 FPS анимации VFX и воды |
| `Ctrl + Z` / `Ctrl + Shift + Z` / `Ctrl + Y` | Отмена / повтор |

## Используемые Open-Source библиотеки

Полные тексты лицензий и copyright-уведомления собраны в [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

- **3D и рендер:** [three](https://github.com/mrdoob/three.js) (MIT), [postprocessing](https://github.com/pmndrs/postprocessing) (Zlib), [n8ao](https://github.com/N8python/n8ao) (CC0-1.0), [webgl-noise / Ashima 2D Simplex Noise](https://github.com/ashima/webgl-noise) (MIT).
- **Интерфейс и состояние:** [react / react-dom](https://github.com/react/react) (MIT), [zustand](https://github.com/pmndrs/zustand) (MIT), [tailwindcss](https://github.com/tailwindlabs/tailwindcss) (MIT), [lucide-react](https://github.com/lucide-icons/lucide) (ISC).
- **Сервер, MCP и валидация:** [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk) (MIT), [express](https://github.com/expressjs/express) (MIT), [ws](https://github.com/websockets/ws) (MIT), [cors](https://github.com/expressjs/cors) (MIT), [multer](https://github.com/expressjs/multer) (MIT), [chokidar](https://github.com/paulmillr/chokidar) (MIT), [zod](https://github.com/colinhacks/zod) (MIT).
- **Сборка, runtime и тестирование:** [vite](https://github.com/vitejs/vite) (MIT), [vite-plugin-singlefile](https://github.com/richardtallent/vite-plugin-singlefile) (MIT), [typescript](https://github.com/microsoft/TypeScript) (Apache-2.0), [tsx](https://github.com/privatenumber/tsx) (MIT), [vitest](https://github.com/vitest-dev/vitest) (MIT), [esbuild](https://github.com/evanw/esbuild) (MIT), [concurrently](https://github.com/open-cli-tools/concurrently) (MIT), [Node.js](https://github.com/nodejs/node) (MIT, встроен в портативную сборку).
