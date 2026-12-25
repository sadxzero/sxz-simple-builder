import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Trees,
  Shrub,
  Castle,
  Square,
  Triangle,
  Home,
  ArrowUpRight,
  Columns3,
  Shield,
  Flame,
  Gem,
  Mountain,
  CircleDot,
  Waves,
  Droplets,
  Upload,
  GitBranch,
  Layers,
} from 'lucide-react';
import type { BlueprintElementInput } from '../types/blueprint';
import { useStudioStore } from '../store/studioStore';

interface PresetDefinition {
  id: string;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  create: (baseY: number) => BlueprintElementInput;
}

const PRESETS: PresetDefinition[] = [
  {
    id: 'stylized_tree',
    label: 'Дерево',
    hint: 'Растительность',
    icon: Trees,
    create: (baseY) => ({
      id: 'tree',
      name: 'Стилизованное дерево',
      type: 'stylized_tree',
      category: 'foliage',
      minDetail: 30,
      position: [-1.2, baseY, 1.2],
      params: {
        height: 1.5,
        canopyColor: '#e64539',
        lobes: 7,
        shape: 'round',
        seed: Math.floor(Math.random() * 99) + 1,
      },
    }),
  },
  {
    id: 'branching_tree',
    label: 'Ветвистое дерево',
    hint: 'Скелет + корни',
    icon: GitBranch,
    create: (baseY) => ({
      id: 'branching-tree',
      name: 'Ветвистое дерево',
      type: 'stylized_tree',
      category: 'foliage',
      minDetail: 25,
      position: [-1.4, baseY, 1.0],
      params: {
        height: 2.3,
        canopyColor: '#58a832',
        shape: 'branching',
        branchCount: 5,
        branchSpread: 0.78,
        rootCount: 5,
        leafParticles: true,
        grassTufts: true,
        seed: Math.floor(Math.random() * 99) + 1,
      },
    }),
  },
  {
    id: 'organic_timber',
    label: 'Балки / настил',
    hint: 'Тёсаное дерево',
    icon: Layers,
    create: (baseY) => ({
      id: 'organic-timber',
      name: 'Деревянная ферма',
      type: 'organic_timber',
      category: 'structure',
      minDetail: 0,
      position: [0, baseY, 0],
      materialSlot: 'wood',
      params: {
        variant: 'truss',
        width: 2.6,
        height: 1.3,
        thickness: 0.14,
        archHeight: 0.1,
        warp: 0.08,
        seed: Math.floor(Math.random() * 99) + 1,
      },
    }),
  },
  {
    id: 'layered_rock',
    label: 'Слоистая скала',
    hint: 'Валуны + мох',
    icon: Mountain,
    create: (baseY) => ({
      id: 'layered-rock',
      name: 'Слоистая скала',
      type: 'layered_rock',
      category: 'prop',
      minDetail: 20,
      position: [1.3, baseY, 0.9],
      materialSlot: 'stone',
      params: {
        variant: 'cluster',
        width: 2.0,
        depth: 1.6,
        height: 1.15,
        layers: 4,
        rockCount: 5,
        cragginess: 0.34,
        mossCap: true,
        grassTufts: true,
        seed: Math.floor(Math.random() * 99) + 1,
      },
    }),
  },
  {
    id: 'stylized_bush',
    label: 'Куст',
    hint: 'Растительность',
    icon: Shrub,
    create: (baseY) => ({
      id: 'bush',
      name: 'Куст',
      type: 'stylized_bush',
      category: 'foliage',
      minDetail: 40,
      position: [0.8, baseY, 1.3],
      params: {
        radius: 0.36,
        heightScale: 0.75,
        color: '#8ac926',
        lobes: 5,
        seed: Math.floor(Math.random() * 99) + 1,
      },
    }),
  },
  {
    id: 'round_tower',
    label: 'Башня',
    hint: 'Конструкция',
    icon: Castle,
    create: (baseY) => ({
      id: 'tower',
      name: 'Круглая башня',
      type: 'round_tower',
      category: 'structure',
      minDetail: 0,
      position: [1.4, baseY, -0.8],
      params: {
        radius: 0.55,
        height: 2.5,
        spireHeight: 1.25,
        crenellations: true,
        corbelRing: true,
        finial: true,
      },
    }),
  },
  {
    id: 'facade_wall',
    label: 'Корпус',
    hint: 'Конструкция',
    icon: Square,
    create: (baseY) => ({
      id: 'wall',
      name: 'Фасадный корпус',
      type: 'facade_wall',
      category: 'structure',
      minDetail: 0,
      position: [0, baseY, 0],
      params: {
        width: 2.2,
        height: 1.9,
        depth: 1.6,
        openings: {
          front: [{ rowY: 0.65, count: 3, width: 0.32, height: 0.52, style: 'arched' }],
        },
      },
    }),
  },
  {
    id: 'pitched_roof',
    label: 'Крыша',
    hint: 'Конструкция',
    icon: Triangle,
    create: (baseY) => ({
      id: 'roof',
      name: 'Черепичная крыша',
      type: 'pitched_roof',
      category: 'structure',
      minDetail: 0,
      position: [0, baseY + 1.9, 0],
      params: { width: 2.3, depth: 1.7, height: 1.15, shingles: true, ridgeCap: true },
    }),
  },
  {
    id: 'dormer',
    label: 'Слуховое окно',
    hint: 'Декор',
    icon: Home,
    create: (baseY) => ({
      id: 'dormer',
      name: 'Слуховое окно',
      type: 'dormer',
      category: 'trim',
      minDetail: 55,
      position: [0, baseY + 2.3, 0.55],
      params: { width: 0.55, height: 0.65, depth: 0.55, windowStyle: 'arched', glowing: true },
    }),
  },
  {
    id: 'stone_stairs',
    label: 'Лестница',
    hint: 'Конструкция',
    icon: ArrowUpRight,
    create: () => ({
      id: 'stairs',
      name: 'Каменная лестница',
      type: 'stone_stairs',
      category: 'structure',
      minDetail: 0,
      position: [0.5, 0, 1.8],
      params: { width: 1.0, height: 0.45, depth: 0.7, steps: 4, cheekWalls: true },
    }),
  },
  {
    id: 'oriel_bay',
    label: 'Эркер',
    hint: 'Декор',
    icon: Columns3,
    create: (baseY) => ({
      id: 'oriel',
      name: 'Выступающий эркер',
      type: 'oriel_bay',
      category: 'trim',
      minDetail: 55,
      position: [0, baseY + 1.0, 0.9],
      params: { width: 0.7, height: 0.75, depth: 0.42, roofHeight: 0.36, corbels: true, windowCount: 3 },
    }),
  },
  {
    id: 'buttress',
    label: 'Контрфорс',
    hint: 'Опора',
    icon: Shield,
    create: (baseY) => ({
      id: 'buttress',
      name: 'Контрфорс',
      type: 'buttress',
      category: 'support',
      minDetail: 45,
      position: [1.1, baseY, 0.5],
      params: { width: 0.26, height: 1.35, depth: 0.36, tiers: 2, style: 'sloped' },
    }),
  },
  {
    id: 'floating_rock_island',
    label: 'Скала-остров',
    hint: 'Фундамент',
    icon: Mountain,
    create: () => ({
      id: 'rock-island',
      name: 'Парящий остров',
      type: 'floating_rock_island',
      category: 'structure',
      minDetail: 0,
      position: [0, 0.2, 0],
      materialSlot: 'stone',
      params: { radius: 2.2, height: 1.25, cragCount: 8, grassCap: true, grassTufts: true },
    }),
  },
  {
    id: 'curved_arcade_ring',
    label: 'Аркада',
    hint: 'Конструкция',
    icon: CircleDot,
    create: (baseY) => ({
      id: 'arcade-ring',
      name: 'Круговая аркада',
      type: 'curved_arcade_ring',
      category: 'structure',
      minDetail: 0,
      position: [0, baseY, 0],
      materialSlot: 'wall',
      params: { radius: 1.8, height: 0.5, thickness: 0.2, archCount: 16, archStyle: 'arched' },
    }),
  },
  {
    id: 'ornate_crown',
    label: 'Кристалл',
    hint: 'Декор',
    icon: Gem,
    create: (baseY) => ({
      id: 'crystal',
      name: 'Гранёный кристалл',
      type: 'ornate_crown',
      category: 'trim',
      minDetail: 20,
      position: [0, baseY + 1.8, 0],
      materialSlot: 'crystal',
      colorOverride: '#f464e8',
      params: { style: 'faceted_crystal', crystalShape: 'diamond_crown', radius: 0.3, height: 0.55, hasProngs: true },
    }),
  },
  {
    id: 'water_pond',
    label: 'Водоём',
    hint: 'Вода (шейдер)',
    icon: Waves,
    create: (baseY) => ({
      id: 'water-pond',
      name: 'Стилизованный водоём',
      type: 'water_surface',
      category: 'prop',
      minDetail: 0,
      position: [0.9, baseY + 0.08, 0.9],
      params: {
        shape: 'pond',
        width: 1.8,
        depth: 1.4,
        shallowColor: '#72f2ff',
        deepColor: '#1aa7ec',
        foamColor: '#f4feff',
        opacity: 0.88,
        foamWidth: 0.2,
        waveScale: 1.8,
        waveSpeed: 1.0,
        causticsStrength: 0.45,
        sparkleStrength: 0.55,
      },
    }),
  },
  {
    id: 'water_waterfall',
    label: 'Водопад',
    hint: 'Вода (шейдер)',
    icon: Droplets,
    create: (baseY) => ({
      id: 'water-waterfall',
      name: 'Стилизованный водопад',
      type: 'water_surface',
      category: 'prop',
      minDetail: 0,
      position: [1.1, baseY + 0.05, 0.2],
      params: {
        shape: 'waterfall',
        width: 0.85,
        height: 1.45,
        depth: 0.95,
        shallowColor: '#72f2ff',
        deepColor: '#1aa7ec',
        foamColor: '#f4feff',
        opacity: 0.9,
        foamWidth: 0.22,
        waveScale: 1.6,
        waveSpeed: 1.15,
        causticsStrength: 0.45,
        sparkleStrength: 0.6,
      },
    }),
  },
  {
    id: 'prop',
    label: 'Дымоход',
    hint: 'Пропсы',
    icon: Flame,
    create: (baseY) => ({
      id: 'prop-chimney',
      name: 'Каменный дымоход',
      type: 'prop',
      category: 'prop',
      minDetail: 65,
      position: [0.5, baseY + 2.5, -0.3],
      params: { variant: 'chimney', scale: 1 },
    }),
  },
];

export const QuickAddMenu: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const blueprint = useStudioStore((s) => s.blueprint);
  const addUserElement = useStudioStore((s) => s.addUserElement);
  const uploadGlbAsset = useStudioStore((s) => s.uploadGlbAsset);
  const setTransformMode = useStudioStore((s) => s.setTransformMode);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const basePlinthHeight = (() => {
    if (!blueprint) return 0;
    const base = blueprint.elements.find((e) => e.type === 'masonry_base');
    if (base && base.type === 'masonry_base') {
      return base.position[1] + base.params.height;
    }
    return 0;
  })();

  const handleInsert = (preset: PresetDefinition) => {
    addUserElement(preset.create(basePlinthHeight));
    setTransformMode('translate');
    setOpen(false);
  };

  const handleGlbChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      await uploadGlbAsset(file);
      setTransformMode('translate');
      setOpen(false);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={!blueprint}
        className={`flex items-center justify-center h-8 w-8 rounded-lg border transition-colors disabled:opacity-35 cursor-pointer ${
          open
            ? 'bg-[#262932] border-[#5b8ef0]/45 text-[#f2f3f5]'
            : 'bg-[#1d1f25] hover:bg-[#262932] border-white/[0.08] text-[#9ea2ad] hover:text-[#f2f3f5]'
        }`}
        title="Добавить элемент или модель GLB"
        aria-label="Добавить элемент"
      >
        <Plus className="w-4 h-4" strokeWidth={1.6} />
      </button>

      <input
        ref={fileInputRef}
        type="file"
        accept=".glb,.gltf"
        className="hidden"
        onChange={handleGlbChange}
      />

      {open && (
        <div className="studio-popover absolute right-0 top-full mt-1.5 z-50 w-[280px] rounded-xl bg-[#16171b] border border-white/[0.10] shadow-xl shadow-black/60 overflow-hidden">
          <div className="px-3 py-2 border-b border-white/[0.08] text-[11px] font-medium text-[#9ea2ad]">
            Добавить на сцену
          </div>

          <div className="p-1.5 grid grid-cols-2 gap-1 max-h-[280px] overflow-y-auto">
            {PRESETS.map((preset) => {
              const Icon = preset.icon;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleInsert(preset)}
                  className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-left hover:bg-[#262932] transition-colors cursor-pointer"
                >
                  <Icon className="w-4 h-4 text-[#9ea2ad] shrink-0" strokeWidth={1.5} />
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-[#f2f3f5] truncate leading-tight">
                      {preset.label}
                    </div>
                    <div className="text-[10px] text-[#686c77] truncate mt-0.5">
                      {preset.hint}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="p-1.5 border-t border-white/[0.08]">
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="w-full flex items-center justify-center gap-2 h-8 rounded-lg text-[12px] font-medium bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[#f2f3f5] transition-colors cursor-pointer disabled:opacity-45"
            >
              <Upload className="w-3.5 h-3.5 text-[#9ea2ad]" strokeWidth={1.5} />
              <span>{uploading ? 'Загрузка GLB...' : 'Загрузить .glb / .gltf'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
