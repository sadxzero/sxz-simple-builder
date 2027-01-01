import {
  DEFAULT_DEFORM,
  FoliageScatterParamsSchema,
  IvyScatterParamsSchema,
  LightGlowParamsSchema,
  ParticleVfxParamsSchema,
  StylizedBushParamsSchema,
  StylizedTreeParamsSchema,
  type BuildingBlueprint,
  type ChamferBlockParams,
  type DeformConfig,
  type ElementOverride,
  type StudioState,
} from '../../types/blueprint';
import { normalizeAngleDeg } from '../../store/studioStore';
import type { LiveParamEntry, SelectedElementSearchInfo } from './searchTypes';

const RAD_TO_DEG = 180 / Math.PI;

export interface BuildSceneSearchEntriesInput {
  blueprint: BuildingBlueprint;
  studioState: StudioState;
  setDetailLevel: (level: number) => void;
  setBuildingRotationY: (deg: number) => void;
}

export function buildSceneSearchEntries(
  input: BuildSceneSearchEntriesInput,
): LiveParamEntry[] {
  const { blueprint, studioState, setDetailLevel, setBuildingRotationY } = input;
  return [
    {
      id: 'scene.detailLevel',
      label: 'Детализация',
      aliases: ['detail', 'детали', 'лод', 'lod'],
      group: 'Сцена',
      control: {
        kind: 'slider',
        value: studioState.detailLevel,
        defaultValue: blueprint.defaultDetailLevel,
        min: 0,
        max: 100,
        step: 5,
        decimals: 0,
        suffix: '%',
        roundInt: true,
        epsilon: 0.5,
        onChange: (v) => setDetailLevel(Math.round(v)),
        onReset: () => setDetailLevel(blueprint.defaultDetailLevel),
      },
    },
    {
      id: 'scene.buildingRotationY',
      label: 'Поворот здания',
      aliases: ['rotation', 'угол', 'вращение'],
      group: 'Сцена',
      control: {
        kind: 'slider',
        value: normalizeAngleDeg(studioState.buildingRotationY ?? 0),
        defaultValue: 0,
        min: 0,
        max: 359,
        step: 1,
        decimals: 0,
        suffix: '°',
        roundInt: true,
        epsilon: 0.5,
        onChange: (v) => setBuildingRotationY(Math.round(v)),
        onReset: () => setBuildingRotationY(0),
      },
    },
  ];
}

export interface BuildBuildingDeformSearchEntriesInput {
  defaultDeform?: Partial<DeformConfig>;
  buildingDeform?: Partial<DeformConfig>;
  updateBuildingDeform: (patch: Partial<DeformConfig>) => void;
  resetBuildingDeformParam: (key: keyof DeformConfig) => void;
}

export function buildBuildingDeformSearchEntries(
  input: BuildBuildingDeformSearchEntriesInput,
): LiveParamEntry[] {
  const { defaultDeform, buildingDeform, updateBuildingDeform, resetBuildingDeformParam } = input;
  const baseDeform: DeformConfig = {
    ...DEFAULT_DEFORM,
    ...(defaultDeform ?? {}),
  };
  const curDeform: DeformConfig = {
    ...baseDeform,
    ...(buildingDeform ?? {}),
  };

  return [
    {
      id: 'buildingDeform.taper',
      label: 'Сужение',
      aliases: ['расширение верха', 'силуэт', 'taper'],
      group: 'Силуэт',
      control: {
        kind: 'slider',
        value: curDeform.taper,
        defaultValue: baseDeform.taper,
        min: -0.4,
        max: 0.5,
        step: 0.02,
        decimals: 2,
        epsilon: 0.002,
        onChange: (taper) => updateBuildingDeform({ taper }),
        onReset: () => resetBuildingDeformParam('taper'),
      },
    },
    {
      id: 'buildingDeform.flare',
      label: 'Расширение',
      aliases: ['расклешение скатов', 'силуэт', 'flare'],
      group: 'Силуэт',
      control: {
        kind: 'slider',
        value: curDeform.flare,
        defaultValue: baseDeform.flare,
        min: -0.35,
        max: 0.45,
        step: 0.02,
        decimals: 2,
        epsilon: 0.002,
        onChange: (flare) => updateBuildingDeform({ flare }),
        onReset: () => resetBuildingDeformParam('flare'),
      },
    },
    {
      id: 'buildingDeform.bulge',
      label: 'Вздутие',
      aliases: ['выпуклость талия', 'силуэт', 'bulge'],
      group: 'Силуэт',
      control: {
        kind: 'slider',
        value: curDeform.bulge,
        defaultValue: baseDeform.bulge,
        min: -0.35,
        max: 0.4,
        step: 0.02,
        decimals: 2,
        epsilon: 0.002,
        onChange: (bulge) => updateBuildingDeform({ bulge }),
        onReset: () => resetBuildingDeformParam('bulge'),
      },
    },
    {
      id: 'buildingDeform.sag',
      label: 'Прогиб',
      aliases: ['прогиб коньков', 'силуэт', 'sag'],
      group: 'Силуэт',
      control: {
        kind: 'slider',
        value: curDeform.sag,
        defaultValue: baseDeform.sag,
        min: -0.3,
        max: 0.4,
        step: 0.02,
        decimals: 2,
        epsilon: 0.002,
        onChange: (sag) => updateBuildingDeform({ sag }),
        onReset: () => resetBuildingDeformParam('sag'),
      },
    },
    {
      id: 'buildingDeform.bendX',
      label: 'Изгиб X',
      aliases: ['силуэт изгиб', 'bend x'],
      group: 'Силуэт',
      control: {
        kind: 'slider',
        value: curDeform.bendX,
        defaultValue: baseDeform.bendX,
        min: -0.35,
        max: 0.35,
        step: 0.02,
        decimals: 2,
        epsilon: 0.002,
        onChange: (bendX) => updateBuildingDeform({ bendX }),
        onReset: () => resetBuildingDeformParam('bendX'),
      },
    },
    {
      id: 'buildingDeform.bendZ',
      label: 'Изгиб Z',
      aliases: ['силуэт изгиб', 'bend z'],
      group: 'Силуэт',
      control: {
        kind: 'slider',
        value: curDeform.bendZ,
        defaultValue: baseDeform.bendZ,
        min: -0.35,
        max: 0.35,
        step: 0.02,
        decimals: 2,
        epsilon: 0.002,
        onChange: (bendZ) => updateBuildingDeform({ bendZ }),
        onReset: () => resetBuildingDeformParam('bendZ'),
      },
    },
    {
      id: 'buildingDeform.leanX',
      label: 'Наклон X',
      aliases: ['силуэт наклон', 'lean x'],
      group: 'Силуэт',
      control: {
        kind: 'slider',
        value: curDeform.leanX,
        defaultValue: baseDeform.leanX,
        min: -0.25,
        max: 0.25,
        step: 0.01,
        decimals: 2,
        epsilon: 0.002,
        onChange: (leanX) => updateBuildingDeform({ leanX }),
        onReset: () => resetBuildingDeformParam('leanX'),
      },
    },
    {
      id: 'buildingDeform.leanZ',
      label: 'Наклон Z',
      aliases: ['силуэт наклон', 'lean z'],
      group: 'Силуэт',
      control: {
        kind: 'slider',
        value: curDeform.leanZ,
        defaultValue: baseDeform.leanZ,
        min: -0.25,
        max: 0.25,
        step: 0.01,
        decimals: 2,
        epsilon: 0.002,
        onChange: (leanZ) => updateBuildingDeform({ leanZ }),
        onReset: () => resetBuildingDeformParam('leanZ'),
      },
    },
    {
      id: 'buildingDeform.twist',
      label: 'Скручивание',
      aliases: ['силуэт твист', 'twist'],
      group: 'Силуэт',
      control: {
        kind: 'slider',
        value: curDeform.twist,
        defaultValue: baseDeform.twist,
        min: -1.5,
        max: 1.5,
        step: 0.05,
        decimals: 2,
        epsilon: 0.002,
        onChange: (twist) => updateBuildingDeform({ twist }),
        onReset: () => resetBuildingDeformParam('twist'),
      },
    },
    {
      id: 'buildingDeform.jitter',
      label: 'Дрожание',
      aliases: ['ручная неровность', 'живость', 'jitter'],
      group: 'Силуэт',
      control: {
        kind: 'slider',
        value: curDeform.jitter,
        defaultValue: baseDeform.jitter,
        min: 0,
        max: 0.08,
        step: 0.005,
        decimals: 3,
        epsilon: 0.001,
        onChange: (jitter) => updateBuildingDeform({ jitter }),
        onReset: () => resetBuildingDeformParam('jitter'),
      },
    },
  ];
}

export interface BuildSelectedElementSearchEntriesInput {
  blueprint: BuildingBlueprint;
  selectedElement: SelectedElementSearchInfo | null;
  applyElementOverride: (elementId: string, patch: Partial<ElementOverride>) => void;
}

export function buildSelectedElementSearchEntries(
  input: BuildSelectedElementSearchEntriesInput,
): LiveParamEntry[] {
  const { blueprint, selectedElement, applyElementOverride } = input;
  if (!selectedElement) return [];

  const entries: LiveParamEntry[] = [];
  const patchEl = (patch: Record<string, unknown>) =>
    applyElementOverride(selectedElement.id, {
      paramsPatch: { ...(selectedElement.paramsPatch ?? {}), ...patch },
    });
  const resetElKey = (key: string) => {
    const next = { ...(selectedElement.paramsPatch ?? {}) };
    delete next[key];
    applyElementOverride(selectedElement.id, {
      paramsPatch: Object.keys(next).length > 0 ? next : undefined,
    });
  };

  if (selectedElement.type === 'foliage_scatter') {
    const baseF = FoliageScatterParamsSchema.parse(selectedElement.baseParams ?? {});
    const ep = { ...baseF, ...(selectedElement.paramsPatch ?? {}) };
    const foliageEntries: Array<{
      key: keyof typeof baseF;
      label: string;
      aliases?: string[];
      min: number;
      max: number;
      step: number;
      decimals: number;
      displayScale?: number;
      suffix?: string;
      roundInt?: boolean;
    }> = [
      { key: 'density', label: 'Общая плотность', aliases: ['озеленение', 'растения'], min: 0, max: 2, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
      { key: 'grassDensity', label: 'Трава (плотность)', aliases: ['плотность травы'], min: 0, max: 2, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
      { key: 'bushDensity', label: 'Кусты (плотность)', aliases: ['плотность кустов'], min: 0, max: 2, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
      { key: 'treeDensity', label: 'Деревья (плотность)', aliases: ['плотность деревьев'], min: 0, max: 2, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
      { key: 'flowerDensity', label: 'Цветы (плотность)', aliases: ['плотность цветов'], min: 0, max: 2, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
      { key: 'innerRadius', label: 'Радиус выреза (растительность)', aliases: ['радиус отступа', 'круг', 'вырез'], min: 0, max: 10, step: 0.1, decimals: 2 },
      { key: 'innerMargin', label: 'Отступ от края (растительность)', aliases: ['отступ от стен', 'margin'], min: -2.0, max: 3.0, step: 0.05, decimals: 2 },
      { key: 'outerRadius', label: 'Радиус поляны', min: 0.4, max: 12, step: 0.1, decimals: 1 },
      { key: 'clustering', label: 'Кучкование', min: 0, max: 1, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
      { key: 'seed', label: 'Сид раскладки', aliases: ['seed', 'сид'], min: 1, max: 999999, step: 1, decimals: 0, roundInt: true },
    ];
    for (const f of foliageEntries) {
      const autoFallback =
        f.key === 'innerRadius'
          ? Math.max(
              0.5,
              Math.max(
                ep.footprintWidth ?? blueprint.footprint.width ?? 4,
                ep.footprintDepth ?? blueprint.footprint.depth ?? 4,
              ) * 0.5,
            )
          : Number(baseF[f.key]);
      const curVal = Number(ep[f.key] ?? autoFallback);
      const defVal = Number(baseF[f.key] ?? autoFallback);
      entries.push({
        id: `element.foliage_scatter.${String(f.key)}`,
        label: f.label,
        aliases: f.aliases,
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: curVal,
          defaultValue: defVal,
          min: f.min,
          max: f.max,
          step: f.step,
          decimals: f.decimals,
          displayScale: f.displayScale,
          suffix: f.suffix,
          roundInt: f.roundInt,
          epsilon: f.roundInt ? 0.5 : 0.005,
          onChange: (v) => patchEl({ [f.key]: f.roundInt ? Math.round(v) : v }),
          onReset: () => resetElKey(String(f.key)),
        },
      });
    }
  } else if (selectedElement.type === 'ivy_scatter') {
    const baseI = IvyScatterParamsSchema.parse(selectedElement.baseParams ?? {});
    const ep = { ...baseI, ...(selectedElement.paramsPatch ?? {}) };
    const ivyEntries: Array<{
      key: keyof typeof baseI;
      label: string;
      aliases?: string[];
      min: number;
      max: number;
      step: number;
      decimals: number;
      displayScale?: number;
      suffix?: string;
      roundInt?: boolean;
    }> = [
      { key: 'strandCount', label: 'Плющ: побеги', aliases: ['плющ', 'ivy', 'strands'], min: 2, max: 80, step: 1, decimals: 0, roundInt: true },
      { key: 'climbLength', label: 'Плющ: длина роста', aliases: ['длина плюща', 'climb'], min: 0.3, max: 6.5, step: 0.1, decimals: 1 },
      { key: 'branchiness', label: 'Плющ: ветвистость', aliases: ['ветки плюща'], min: 0, max: 1, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
      { key: 'droop', label: 'Плющ: свисание плетей', aliases: ['свисание', 'droop'], min: 0, max: 1.5, step: 0.05, decimals: 2 },
      { key: 'leafDensity', label: 'Плющ: густота листвы', aliases: ['листья плюща'], min: 0.2, max: 2.5, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
      { key: 'leafSize', label: 'Плющ: размер листьев', aliases: ['leaf size'], min: 0.05, max: 0.32, step: 0.01, decimals: 2 },
      { key: 'flowerDensity', label: 'Плющ: цветки', aliases: ['цветы плюща'], min: 0, max: 1, step: 0.05, decimals: 0, displayScale: 100, suffix: '%' },
      { key: 'seed', label: 'Плющ: сид', aliases: ['ivy seed'], min: 1, max: 999999, step: 1, decimals: 0, roundInt: true },
    ];
    for (const f of ivyEntries) {
      const curVal = Number(ep[f.key] ?? baseI[f.key]);
      const defVal = Number(baseI[f.key]);
      entries.push({
        id: `element.ivy_scatter.${String(f.key)}`,
        label: f.label,
        aliases: f.aliases,
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: curVal,
          defaultValue: defVal,
          min: f.min,
          max: f.max,
          step: f.step,
          decimals: f.decimals,
          displayScale: f.displayScale,
          suffix: f.suffix,
          roundInt: f.roundInt,
          epsilon: f.roundInt ? 0.5 : 0.005,
          onChange: (v) => patchEl({ [f.key]: f.roundInt ? Math.round(v) : v }),
          onReset: () => resetElKey(String(f.key)),
        },
      });
    }
  } else if (selectedElement.type === 'light_glow') {
    const baseG = LightGlowParamsSchema.parse(selectedElement.baseParams ?? {});
    const ep = { ...baseG, ...(selectedElement.paramsPatch ?? {}) };
    entries.push(
      {
        id: 'element.light_glow.radius',
        label: 'Радиус свечения (элемент)',
        aliases: ['радиус ореола', 'light glow'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: Number(ep.radius),
          defaultValue: baseG.radius,
          min: 0.1,
          max: 3,
          step: 0.05,
          decimals: 2,
          onChange: (radius) => patchEl({ radius }),
          onReset: () => resetElKey('radius'),
        },
      },
      {
        id: 'element.light_glow.intensity',
        label: 'Яркость свечения (HDR)',
        aliases: ['яркость ореола', 'light glow'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: Number(ep.intensity),
          defaultValue: baseG.intensity,
          min: 0.1,
          max: 5,
          step: 0.1,
          decimals: 1,
          onChange: (intensity) => patchEl({ intensity }),
          onReset: () => resetElKey('intensity'),
        },
      },
      {
        id: 'element.light_glow.haloOpacity',
        label: 'Ореол (плотность)',
        aliases: ['плотность ореола', 'halo'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: Number(ep.haloOpacity),
          defaultValue: baseG.haloOpacity,
          min: 0.05,
          max: 1,
          step: 0.05,
          decimals: 0,
          displayScale: 100,
          suffix: '%',
          onChange: (haloOpacity) => patchEl({ haloOpacity }),
          onReset: () => resetElKey('haloOpacity'),
        },
      },
    );
  } else if (selectedElement.type === 'particle_vfx') {
    const baseP = ParticleVfxParamsSchema.parse(selectedElement.baseParams ?? {});
    const ep = { ...baseP, ...(selectedElement.paramsPatch ?? {}) };
    entries.push(
      {
        id: 'element.particle_vfx.count',
        label: 'Количество частиц',
        aliases: ['частицы', 'count'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: Number(ep.count),
          defaultValue: baseP.count,
          min: 4,
          max: 200,
          step: 2,
          decimals: 0,
          roundInt: true,
          epsilon: 0.5,
          onChange: (v) => patchEl({ count: Math.round(v) }),
          onReset: () => resetElKey('count'),
        },
      },
      {
        id: 'element.particle_vfx.size',
        label: 'Размер частиц',
        aliases: ['частицы', 'size'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: Number(ep.size),
          defaultValue: baseP.size,
          min: 0.04,
          max: 0.8,
          step: 0.02,
          decimals: 2,
          onChange: (size) => patchEl({ size }),
          onReset: () => resetElKey('size'),
        },
      },
      {
        id: 'element.particle_vfx.speed',
        label: 'Скорость частиц',
        aliases: ['частицы', 'speed'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: Number(ep.speed),
          defaultValue: baseP.speed,
          min: 0.1,
          max: 4,
          step: 0.1,
          decimals: 1,
          onChange: (speed) => patchEl({ speed }),
          onReset: () => resetElKey('speed'),
        },
      },
      {
        id: 'element.particle_vfx.windX',
        label: 'Ветер X',
        aliases: ['частицы ветер', 'wind x'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: Number(ep.windX),
          defaultValue: baseP.windX,
          min: -2,
          max: 2,
          step: 0.05,
          decimals: 2,
          onChange: (windX) => patchEl({ windX }),
          onReset: () => resetElKey('windX'),
        },
      },
      {
        id: 'element.particle_vfx.windZ',
        label: 'Ветер Z',
        aliases: ['частицы ветер', 'wind z'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: Number(ep.windZ),
          defaultValue: baseP.windZ,
          min: -2,
          max: 2,
          step: 0.05,
          decimals: 2,
          onChange: (windZ) => patchEl({ windZ }),
          onReset: () => resetElKey('windZ'),
        },
      },
    );
  } else if (selectedElement.type === 'chamfer_block') {
    const bp = selectedElement.baseParams as Partial<ChamferBlockParams>;
    const ep = {
      ...bp,
      ...(selectedElement.paramsPatch ?? {}),
    } as Partial<ChamferBlockParams>;
    const chamferSpecs: Array<{
      key: keyof ChamferBlockParams;
      label: string;
      min: number;
      max: number;
      step: number;
      decimals: number;
      displayScale?: number;
      suffix?: string;
      defFallback: number;
    }> = [
      { key: 'width', label: 'Ширина блока', min: 0.1, max: 4.0, step: 0.05, decimals: 2, defFallback: 1.0 },
      { key: 'height', label: 'Высота блока', min: 0.1, max: 4.0, step: 0.05, decimals: 2, defFallback: 0.6 },
      { key: 'depth', label: 'Глубина блока', min: 0.1, max: 4.0, step: 0.05, decimals: 2, defFallback: 0.8 },
      { key: 'bevelSize', label: 'Фаска блока', min: 0, max: 0.35, step: 0.01, decimals: 2, defFallback: 0.06 },
      { key: 'taperTopX', label: 'Сужение блока X', min: 0.1, max: 2.0, step: 0.05, decimals: 2, suffix: '×', defFallback: 1.0 },
      { key: 'taperTopZ', label: 'Сужение блока Z', min: 0.1, max: 2.0, step: 0.05, decimals: 2, suffix: '×', defFallback: 1.0 },
      { key: 'slopeTopX', label: 'Наклон блока X', min: -1, max: 1, step: 0.05, decimals: 2, defFallback: 0 },
      { key: 'slopeTopZ', label: 'Наклон блока Z', min: -1, max: 1, step: 0.05, decimals: 2, defFallback: 0 },
      { key: 'bendAngle', label: 'Угол изгиба блока', min: -Math.PI, max: Math.PI, step: 0.05, decimals: 0, displayScale: RAD_TO_DEG, suffix: '°', defFallback: 0 },
    ];
    for (const cs of chamferSpecs) {
      const curVal = Number(ep[cs.key] ?? cs.defFallback);
      const defVal = Number(bp[cs.key] ?? cs.defFallback);
      entries.push({
        id: `element.chamfer_block.${String(cs.key)}`,
        label: cs.label,
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: curVal,
          defaultValue: defVal,
          min: cs.min,
          max: cs.max,
          step: cs.step,
          decimals: cs.decimals,
          displayScale: cs.displayScale,
          suffix: cs.suffix,
          epsilon: 0.002,
          onChange: (v) => patchEl({ [cs.key]: v }),
          onReset: () => resetElKey(String(cs.key)),
        },
      });
    }
  } else if (selectedElement.type === 'stylized_tree') {
    const baseT = StylizedTreeParamsSchema.parse(selectedElement.baseParams ?? {});
    const ep = { ...baseT, ...(selectedElement.paramsPatch ?? {}) };
    const autoCanopyR = (h: number, sh: typeof baseT.shape) =>
      Number(
        (
          sh === 'cypress'
            ? h * 0.22
            : sh === 'branching'
              ? h * 0.42
              : sh === 'layered'
                ? h * 0.36
                : h * 0.34
        ).toFixed(2),
      );
    const curCanopyR = Number(ep.canopyRadius ?? autoCanopyR(Number(ep.height), ep.shape));
    const defCanopyR = Number(baseT.canopyRadius ?? autoCanopyR(baseT.height, baseT.shape));
    entries.push(
      {
        id: 'element.stylized_tree.height',
        label: 'Высота дерева',
        aliases: ['дерево', 'height'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: Number(ep.height),
          defaultValue: baseT.height,
          min: 0.5,
          max: 6,
          step: 0.05,
          decimals: 2,
          onChange: (height) => patchEl({ height }),
          onReset: () => resetElKey('height'),
        },
      },
      {
        id: 'element.stylized_tree.canopyRadius',
        label: 'Радиус кроны',
        aliases: ['крона', 'дерево', 'canopy radius'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: curCanopyR,
          defaultValue: defCanopyR,
          min: 0.15,
          max: 3,
          step: 0.02,
          decimals: 2,
          onChange: (canopyRadius) => patchEl({ canopyRadius }),
          onReset: () => resetElKey('canopyRadius'),
        },
      },
      {
        id: 'element.stylized_tree.lobes',
        label: 'Лопасти кроны',
        aliases: ['лопасти', 'дерево', 'lobes'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: Number(ep.lobes),
          defaultValue: baseT.lobes,
          min: 3,
          max: 14,
          step: 1,
          decimals: 0,
          roundInt: true,
          epsilon: 0.5,
          onChange: (v) => patchEl({ lobes: Math.round(v) }),
          onReset: () => resetElKey('lobes'),
        },
      },
      {
        id: 'element.stylized_tree.leafDensity',
        label: 'Плотность листвы',
        aliases: ['листья', 'листва', 'дерево', 'leaf density'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: Number(ep.leafDensity ?? 1.0),
          defaultValue: baseT.leafDensity ?? 1.0,
          min: 0.2,
          max: 2.5,
          step: 0.05,
          decimals: 2,
          onChange: (leafDensity) => patchEl({ leafDensity }),
          onReset: () => resetElKey('leafDensity'),
        },
      },
      {
        id: 'element.stylized_tree.seed',
        label: 'Сид дерева',
        aliases: ['seed', 'сид', 'дерево'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: Number(ep.seed),
          defaultValue: baseT.seed,
          min: 1,
          max: 999999,
          step: 1,
          decimals: 0,
          roundInt: true,
          epsilon: 0.5,
          onChange: (v) => patchEl({ seed: Math.round(v) }),
          onReset: () => resetElKey('seed'),
        },
      },
    );
  } else if (selectedElement.type === 'stylized_bush') {
    const baseB = StylizedBushParamsSchema.parse(selectedElement.baseParams ?? {});
    const ep = { ...baseB, ...(selectedElement.paramsPatch ?? {}) };
    entries.push(
      {
        id: 'element.stylized_bush.radius',
        label: 'Радиус куста',
        aliases: ['куст', 'radius'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: Number(ep.radius),
          defaultValue: baseB.radius,
          min: 0.12,
          max: 1.8,
          step: 0.02,
          decimals: 2,
          onChange: (radius) => patchEl({ radius }),
          onReset: () => resetElKey('radius'),
        },
      },
      {
        id: 'element.stylized_bush.leafDensity',
        label: 'Плотность листвы куста',
        aliases: ['листья куста', 'листва', 'куст', 'leaf density'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: Number(ep.leafDensity ?? 1.0),
          defaultValue: baseB.leafDensity ?? 1.0,
          min: 0.2,
          max: 2.5,
          step: 0.05,
          decimals: 2,
          onChange: (leafDensity) => patchEl({ leafDensity }),
          onReset: () => resetElKey('leafDensity'),
        },
      },
      {
        id: 'element.stylized_bush.seed',
        label: 'Сид куста',
        aliases: ['seed', 'сид', 'куст'],
        group: 'Элемент',
        control: {
          kind: 'slider',
          value: Number(ep.seed),
          defaultValue: baseB.seed,
          min: 1,
          max: 999999,
          step: 1,
          decimals: 0,
          roundInt: true,
          epsilon: 0.5,
          onChange: (v) => patchEl({ seed: Math.round(v) }),
          onReset: () => resetElKey('seed'),
        },
      },
    );
  }

  return entries;
}
