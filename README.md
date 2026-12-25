# sxz simple builder (`v0.69`)

Интерактивный браузерный 3D-конструктор стилизованных игровых зданий с фиксированным ортографическим ракурсом (**25° / 50°** триметрия и **30° / 30°** изометрия), локальным MCP-сервером и автономной портативной сборкой для Windows (zero-install, без Blender и внешних DCC-пакетов).

![sxz simple builder](docs/assets/preview.jpg)

## Функционал

- **Фиксированная ортографическая камера:** триметрический ракурс `25° / 50°` (главный фасад влево-вверх под `25°`, правая стена вправо-вверх под `50°`, вертикали строго вертикальны) и переключатель на стандартную изометрию `30° / 30°`. Можно разблокировать для свободного облёта и вернуть одним кликом.
- **27 процедурных 3D-генераторов:** цоколи (`masonry_base`), лестницы (`stone_stairs`), фасады с реальными проёмами (`facade_wall`), крыши (`pitched_roof`, `hip_roof`, `dormer`), башни (`round_tower`, `bartizan`), ворота (`gatehouse`), эркеры (`oriel_bay`), балконы (`balcony`), контрфорсы (`buttress`), своды (`glass_vault`), купола (`dome`), парящие острова (`floating_rock_island`), арочные кольца (`curved_arcade_ring`), короны и кристаллы (`ornate_crown`), растительность с частицами листвы и травы (`stylized_tree`, `stylized_bush`, `flower_bed`), бесшовные изогнутые кривые (`tapered_curve`), процедурные молнии и плазма (`energy_vfx`), стилизованная вода и водопады (`water_surface`), пропсы (`prop`), `custom_extrude`, `custom_lathe` (`uvMode: 'lathe'`) и импорт `.glb` (`glb_mesh`).
- **Стилизованный силуэт и деформации:** переключатель «Стилизованный силуэт» и гибкий Space Warp по всему зданию (`taper`, `flare`, `bulge`, `sag`, `bend`, `lean`, `jitter`, закреплён у `Y = 0` без разрыва стыков), плюс локальные деформации отдельных элементов.
- **Hand-Paint шейдер v3 и авто-PBR:** рендер WebGL2 с `AgX`, `N8AO`, независимым геометрическим AO в стыках и общим процедурным атласом `512×512` (мазки, штриховка, растр — режимы `Комбо / Мазки / Штрихи / Растр`). Загрузка PNG/JPEG текстур с автоматической генерацией `Normal`, `Roughness`, `AO` и `Height` (с кэшированием по URL) и редактирование материалов как по слоту палитры, так и на отдельном элементе.
- **VFX и вода 24 FPS с паузой (`Space`) и выбором кадра:** анимация `energy_vfx` и `water_surface` работает на 24 FPS; доступна пауза/пуск по пробелу и выбор конкретного кадра (`0–47`) в инспекторе и окне экспорта, чтобы PNG фиксировал нужный момент.
- **Параметрическая детализация (`0–100%`):** плавное скрытие/добавление декора и проёмов, консолидация окон (`3 → 2 → 1`) и фоновый прогрев кэша.
- **Экспорт 1:1 PNG с прозрачностью (`512`, `1024`, `2048`):** straight-alpha экспорт с сохранением `N8AO` (плюс Ч/Б режим отладки AO), `AgX`, VFX/воды и мягкой падающей тени, а также переключаемый видоискатель по `Tab`.
- **Редактор и иерархия групп:** бесконечная GPU-сетка во вьюпорте, свободные непрерывные трансформации (`G` / `R` / `S`) без принудительного шага, мультивыбор (`Ctrl+ЛКМ` / `Shift+ЛКМ` диапазон в списке), авто-группы категорий и вложенные подгруппы (`Ctrl+G` / `Ctrl+Shift+G`), индивидуальное переименование материалов для каждого здания, поворот здания по `Y`, фильтр «Показать скрытые элементы», ручной ввод чисел и HEX-кодов, изменяемая ширина правой панели (`260–620 px`), перемещаемое/масштабируемое/закрепляемое окно референса и неразрушающее «Запечь копию».
- **2 демонстрационных здания в комплекте:** `timber-belfry`, `orc-stronghold`.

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

1. Скачайте архив `sxz-simple-builder-v0.69-win-x64-portable.zip` из GitHub Releases и распакуйте в удобную папку (например, `D:\sxz-simple-builder-portable\`).
2. Запустите **`Start-Studio.bat`** — поднимется встроенный сервер (`http://127.0.0.1:4174`) и откроется браузер. Установка Node.js, npm или других зависимостей не требуется.
3. Содержимое сборки:
   - `runtime/node.exe` — встроенный Node.js runtime;
   - `app/web/` — production-сборка интерфейса;
   - `app/studio-server.cjs` — автономный сервер (UI + Bridge API + WebSocket);
   - `app/mcp-server.cjs` — автономный MCP-сервер со всеми 11 инструментами и headless-рендером;
   - `buildings/` — чертежи, текстуры и референсы;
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

В приложении откройте вкладку **«MCP»** — путь определится автоматически и появится готовый JSON-конфиг:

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

### Доступные MCP-инструменты (11)

1. `list_buildings` — список зданий в `buildings/`, их габариты и число элементов.
2. `get_building_schema` — схема, привязка осей камеры и список всех 27 генераторов.
3. `get_active_scene` — чтение активного `blueprint.json`, `studio-state.json` и объединённого состояния.
4. `create_or_update_building` — валидация и сохранение чертежа с мгновенным hot-reload.
5. `patch_elements` — добавление, обновление и удаление отдельных элементов по ID.
6. `set_studio_params` — настройка `detailLevel`, освещения, фона, сетки, `cameraPreset`, `buildingRotationY`, `vfxPaused`, `vfxFrame` и блокировки камеры.
7. `bake_building_copy` — создание запечённой копии здания без изменения оригинала.
8. `apply_texture` — копирование PNG/JPEG в `buildings/<slug>/textures/` и настройка авто-PBR.
9. `capture_preview` — рендер 1:1 превью в фиксированном ракурсе (через открытый UI или headless).
10. `capture_views` — пакетный рендер ортографических ракурсов (`front`, `rear`, `left`, `right`, `top`, `trimetric_25_50`).
11. `export_png` — финальный экспорт 1:1 прозрачного PNG (`512` / `1024` / `2048`) в `exports/`.

Инструкция и пайплайн моделирования для агентов: [docs/BUILDING_AUTHORING_GUIDE.md](docs/BUILDING_AUTHORING_GUIDE.md) и [.agents/skills/building-studio-architect/SKILL.md](.agents/skills/building-studio-architect/SKILL.md) (подхватывается агентами автоматически из корня проекта).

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
| `Space` | Пауза / воспроизведение 24 FPS анимации VFX и воды |
| `Ctrl+G` / `Ctrl+Shift+G` | Объединить в группу/подгруппу / разгруппировать |
| `Ctrl+D` | Дублировать выбранный элемент или группу |
| `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y` | Отмена / повтор |

## Используемые Open-Source библиотеки

Полные тексты лицензий и copyright-уведомления собраны в [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

- **3D и рендер:** [three](https://github.com/mrdoob/three.js) (MIT), [postprocessing](https://github.com/pmndrs/postprocessing) (Zlib), [n8ao](https://github.com/N8python/n8ao) (CC0-1.0), [webgl-noise / Ashima 2D Simplex Noise](https://github.com/ashima/webgl-noise) (MIT).
- **Интерфейс и состояние:** [react / react-dom](https://github.com/react/react) (MIT), [zustand](https://github.com/pmndrs/zustand) (MIT), [tailwindcss](https://github.com/tailwindlabs/tailwindcss) (MIT), [lucide-react](https://github.com/lucide-icons/lucide) (ISC).
- **Сервер, MCP и валидация:** [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk) (MIT), [express](https://github.com/expressjs/express) (MIT), [ws](https://github.com/websockets/ws) (MIT), [cors](https://github.com/expressjs/cors) (MIT), [multer](https://github.com/expressjs/multer) (MIT), [chokidar](https://github.com/paulmillr/chokidar) (MIT), [zod](https://github.com/colinhacks/zod) (MIT).
- **Сборка, runtime и тестирование:** [vite](https://github.com/vitejs/vite) (MIT), [vite-plugin-singlefile](https://github.com/richardtallent/vite-plugin-singlefile) (MIT), [typescript](https://github.com/microsoft/TypeScript) (Apache-2.0), [tsx](https://github.com/privatenumber/tsx) (MIT), [vitest](https://github.com/vitest-dev/vitest) (MIT), [esbuild](https://github.com/evanw/esbuild) (MIT), [concurrently](https://github.com/open-cli-tools/concurrently) (MIT), [Node.js](https://github.com/nodejs/node) (MIT, встроен в портативную сборку).
