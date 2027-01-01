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
  Sun,
  Sparkles,
  Wind,
  Box,
  Spline,
  Lamp,
  Fence,
  Crown,
  Link2,
  Leaf,
  Pentagon,
  Cylinder,
  Flower2,
  Zap,
  DoorOpen,
  Landmark,
  PanelTop,
} from 'lucide-react';
import type { BlueprintElementInput } from '../types/blueprint';
import { createExtrudedPolygonMeshData } from '../engine/geometry/polygonMesh';
import { useStudioStore } from '../store/studioStore';

type AddCategoryId = 'structure' | 'details' | 'polygons' | 'nature' | 'vfx';

interface CategoryTabDef {
  id: AddCategoryId;
  label: string;
}

const CATEGORY_TABS: CategoryTabDef[] = [
  { id: 'structure', label: 'Конструкция' },
  { id: 'details', label: 'Детали и скосы' },
  { id: 'polygons', label: 'Полигоны' },
  { id: 'nature', label: 'Природа и вода' },
  { id: 'vfx', label: 'Свет и частицы' },
];

interface PresetDefinition {
  id: string;
  tab: AddCategoryId;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  action?: 'open_polygon_builder' | 'upload_glb';
  create?: (baseY: number) => BlueprintElementInput;
}

const PRESETS: PresetDefinition[] = [
  // =========================================================================
  // 1. КОНСТРУКЦИЯ
  // =========================================================================
  {
    id: 'facade_wall',
    tab: 'structure',
    label: 'Корпус',
    hint: 'Стены с окнами',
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
    tab: 'structure',
    label: 'Крыша',
    hint: 'Двускатная черепица',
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
    id: 'hip_roof',
    tab: 'structure',
    label: 'Вальмовая крыша',
    hint: 'Четырёхскатная',
    icon: Home,
    create: (baseY) => ({
      id: 'hip-roof',
      name: 'Вальмовая крыша',
      type: 'hip_roof',
      category: 'structure',
      minDetail: 0,
      position: [0, baseY + 1.9, 0],
      params: { width: 2.4, depth: 1.8, height: 1.05, shingles: true, ridgeCap: true },
    }),
  },
  {
    id: 'round_tower',
    tab: 'structure',
    label: 'Башня',
    hint: 'Круглая со шпилем',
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
    id: 'stone_stairs',
    tab: 'structure',
    label: 'Лестница',
    hint: 'Каменные ступени',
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
    id: 'gatehouse',
    tab: 'structure',
    label: 'Ворота',
    hint: 'Арочный портал',
    icon: DoorOpen,
    create: (baseY) => ({
      id: 'gatehouse',
      name: 'Входные ворота',
      type: 'gatehouse',
      category: 'structure',
      minDetail: 0,
      position: [0, baseY, 1.1],
      params: { width: 1.3, height: 1.7, depth: 0.8, topStyle: 'stepped_gable', hasDoor: true },
    }),
  },
  {
    id: 'dome',
    tab: 'structure',
    label: 'Купол',
    hint: 'С фонарём и рёбрами',
    icon: Landmark,
    create: (baseY) => ({
      id: 'dome',
      name: 'Купол',
      type: 'dome',
      category: 'structure',
      minDetail: 0,
      position: [0, baseY + 1.9, 0],
      params: { radius: 0.9, height: 0.95, drumHeight: 0.3, ribs: 8, lantern: true, finial: true },
    }),
  },
  {
    id: 'glass_vault',
    tab: 'structure',
    label: 'Свод',
    hint: 'Стеклянный купол',
    icon: PanelTop,
    create: (baseY) => ({
      id: 'glass-vault',
      name: 'Стеклянный свод',
      type: 'glass_vault',
      category: 'structure',
      minDetail: 0,
      position: [0, baseY + 1.8, 0],
      params: { width: 2.2, height: 1.4, depth: 1.6, ribs: 5, baseWallHeight: 0.3 },
    }),
  },
  {
    id: 'curved_arcade_ring',
    tab: 'structure',
    label: 'Аркада',
    hint: 'Круговая галерея',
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
    id: 'organic_timber',
    tab: 'structure',
    label: 'Балки / ферма',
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
    id: 'floating_rock_island',
    tab: 'structure',
    label: 'Скала-остров',
    hint: 'Парящий фундамент',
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
    id: 'bartizan',
    tab: 'structure',
    label: 'Башенка-эркер',
    hint: 'Навесная угловая',
    icon: Castle,
    create: (baseY) => ({
      id: 'bartizan',
      name: 'Угловая башенка',
      type: 'bartizan',
      category: 'trim',
      minDetail: 50,
      position: [1.1, baseY + 1.3, 0.85],
      params: { radius: 0.26, height: 0.9, spireHeight: 0.65, corbelHeight: 0.34, windowCount: 3 },
    }),
  },

  // =========================================================================
  // 2. ДЕТАЛИ И СКОСЫ
  // =========================================================================
  {
    id: 'chamfer_block',
    tab: 'details',
    label: 'Блок со скосом',
    hint: 'Фаски, клин, дуга',
    icon: Box,
    create: (baseY) => ({
      id: 'chamfer-block',
      name: 'Блок со скосом',
      type: 'chamfer_block',
      category: 'structure',
      minDetail: 0,
      position: [0, baseY, 0.9],
      materialSlot: 'stone',
      params: {
        width: 1.0,
        height: 0.65,
        depth: 0.8,
        taperTopX: 0.88,
        taperTopZ: 0.92,
        slopeTopX: 0,
        slopeTopZ: 0.25,
        bevelSize: 0.06,
        bevelStyle: 'chamfer',
        bendAngle: 0,
        bendAxis: 'x',
        subdivisions: 6,
      },
    }),
  },
  {
    id: 'profile_sweep',
    tab: 'details',
    label: 'Профиль по кривой',
    hint: 'Карниз / арка / ребро',
    icon: Spline,
    create: (baseY) => ({
      id: 'profile-sweep',
      name: 'Карниз по кривой',
      type: 'profile_sweep',
      category: 'trim',
      minDetail: 30,
      position: [0, baseY + 1.0, 0.85],
      materialSlot: 'trim',
      params: {
        points: [
          [-0.9, 0, 0],
          [-0.45, 0.55, 0],
          [0, 0.72, 0],
          [0.45, 0.55, 0],
          [0.9, 0, 0],
        ],
        profilePreset: 'arch_rib',
        profileWidth: 0.16,
        profileHeight: 0.2,
        tubularSegments: 24,
        capStart: true,
        capEnd: true,
      },
    }),
  },
  {
    id: 'arch_corbel',
    tab: 'details',
    label: 'Кронштейн',
    hint: 'Резная опора',
    icon: Shield,
    create: (baseY) => ({
      id: 'corbel',
      name: 'Каменный кронштейн',
      type: 'arch_detail',
      category: 'support',
      minDetail: 45,
      position: [0.6, baseY + 1.1, 0.85],
      materialSlot: 'stone',
      params: { variant: 'corbel', width: 0.34, height: 0.5, depth: 0.36 },
    }),
  },
  {
    id: 'arch_shutter',
    tab: 'details',
    label: 'Ставни',
    hint: 'Деревянные с петлями',
    icon: Fence,
    create: (baseY) => ({
      id: 'shutter',
      name: 'Оконные ставни',
      type: 'arch_detail',
      category: 'trim',
      minDetail: 45,
      position: [0.35, baseY + 0.75, 0.92],
      materialSlot: 'wood',
      params: { variant: 'shutter', width: 0.38, height: 0.75, depth: 0.1, count: 6 },
    }),
  },
  {
    id: 'arch_awning',
    tab: 'details',
    label: 'Навес',
    hint: 'Полосатый тент',
    icon: PanelTop,
    create: (baseY) => ({
      id: 'awning',
      name: 'Тканевый навес',
      type: 'arch_detail',
      category: 'trim',
      minDetail: 40,
      position: [0, baseY + 1.15, 0.92],
      materialSlot: 'accent',
      params: { variant: 'awning', width: 1.25, height: 0.55, depth: 0.65, count: 6 },
    }),
  },
  {
    id: 'arch_lantern',
    tab: 'details',
    label: 'Фонарь',
    hint: 'Кованый со светом',
    icon: Lamp,
    create: (baseY) => ({
      id: 'wall-lantern',
      name: 'Настенный фонарь',
      type: 'arch_detail',
      category: 'prop',
      minDetail: 45,
      position: [0.65, baseY + 1.2, 0.9],
      materialSlot: 'stone',
      params: { variant: 'wall_lantern', width: 0.28, height: 0.58, depth: 0.42, glowing: true },
    }),
  },
  {
    id: 'arch_quoin',
    tab: 'details',
    label: 'Угловая кладка',
    hint: 'Колонна из камней',
    icon: Columns3,
    create: (baseY) => ({
      id: 'quoin-column',
      name: 'Угловая кладка',
      type: 'arch_detail',
      category: 'trim',
      minDetail: 40,
      position: [1.1, baseY, 0.8],
      materialSlot: 'stone',
      params: {
        variant: 'quoin_column',
        width: 0.36,
        height: 1.85,
        depth: 0.34,
        count: 7,
        seed: Math.floor(Math.random() * 99) + 1,
      },
    }),
  },
  {
    id: 'arch_roof_crest',
    tab: 'details',
    label: 'Конёк',
    hint: 'Ажурный гребень',
    icon: Crown,
    create: (baseY) => ({
      id: 'roof-crest',
      name: 'Коньковый гребень',
      type: 'arch_detail',
      category: 'trim',
      minDetail: 55,
      position: [0, baseY + 3.05, 0],
      materialSlot: 'trim',
      params: { variant: 'roof_crest', width: 1.9, height: 0.34, depth: 0.16, count: 7 },
    }),
  },
  {
    id: 'arch_catenary',
    tab: 'details',
    label: 'Цепь / гирлянда',
    hint: 'Провисание с флажками',
    icon: Link2,
    create: (baseY) => ({
      id: 'catenary-chain',
      name: 'Гирлянда / цепь',
      type: 'arch_detail',
      category: 'prop',
      minDetail: 50,
      position: [0, baseY + 0.5, 1.0],
      materialSlot: 'trim',
      params: { variant: 'catenary_chain', width: 1.7, height: 1.15, depth: 0.2, count: 7, sag: 0.3 },
    }),
  },
  {
    id: 'arch_ivy',
    tab: 'details',
    label: 'Плющ',
    hint: 'Вьющийся по стене',
    icon: Leaf,
    create: (baseY) => ({
      id: 'ivy-vine',
      name: 'Вьющийся плющ',
      type: 'arch_detail',
      category: 'foliage',
      minDetail: 30,
      position: [-0.45, baseY, 0.92],
      materialSlot: 'foliage',
      params: {
        variant: 'ivy_vine',
        width: 0.95,
        height: 1.55,
        depth: 0.18,
        count: 9,
        seed: Math.floor(Math.random() * 99) + 1,
      },
    }),
  },
  {
    id: 'oriel_bay',
    tab: 'details',
    label: 'Эркер',
    hint: 'Выступающий балкон',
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
    id: 'balcony',
    tab: 'details',
    label: 'Балкон',
    hint: 'С перилами и опорой',
    icon: Fence,
    create: (baseY) => ({
      id: 'balcony',
      name: 'Балкон',
      type: 'balcony',
      category: 'trim',
      minDetail: 50,
      position: [0, baseY + 1.1, 0.95],
      params: { width: 1.2, depth: 0.45, railingHeight: 0.34, pillars: 4, arched: true, corbels: true },
    }),
  },
  {
    id: 'dormer',
    tab: 'details',
    label: 'Слуховое окно',
    hint: 'Окно в крыше',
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
    id: 'buttress',
    tab: 'details',
    label: 'Контрфорс',
    hint: 'Ступенчатая опора',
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
    id: 'prop',
    tab: 'details',
    label: 'Дымоход',
    hint: 'Каменная труба',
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
  {
    id: 'ornate_crown',
    tab: 'details',
    label: 'Кристалл',
    hint: 'Гранёная корона',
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
    id: 'tapered_curve',
    tab: 'details',
    label: 'Изогнутая труба',
    hint: 'Плавный рог / арка',
    icon: Spline,
    create: (baseY) => ({
      id: 'tapered-curve',
      name: 'Изогнутая дуга',
      type: 'tapered_curve',
      category: 'trim',
      minDetail: 40,
      position: [0, baseY + 0.4, 0.85],
      materialSlot: 'trim',
      params: {
        points: [
          [0, 0, 0],
          [0.25, 0.55, 0.12],
          [0.05, 1.15, 0],
        ],
        radiusStart: 0.16,
        radiusEnd: 0.02,
        tubularSegments: 18,
      },
    }),
  },

  // =========================================================================
  // 3. ПОЛИГОНЫ
  // =========================================================================
  {
    id: 'polygon_builder',
    tab: 'polygons',
    label: 'Конструктор полигона',
    hint: '2D-контур → 3D меш',
    icon: Pentagon,
    action: 'open_polygon_builder',
  },
  {
    id: 'polygon_quick',
    tab: 'polygons',
    label: 'Быстрый полигон',
    hint: 'Призма с фаской',
    icon: Box,
    create: (baseY) => ({
      id: 'polygon-mesh',
      name: 'Полигональная призма',
      type: 'polygon_mesh',
      category: 'structure',
      minDetail: 0,
      position: [0, baseY, 0.8],
      materialSlot: 'wall',
      params: createExtrudedPolygonMeshData({
        points: [
          [-0.55, -0.45],
          [-0.55, 0.45],
          [0.55, 0.45],
          [0.55, -0.45],
        ],
        height: 0.9,
        taperTop: 0.85,
        edgeBevel: 0.04,
        creaseAngle: 35,
      }),
    }),
  },
  {
    id: 'loft_mesh',
    tab: 'polygons',
    label: 'Лофт-форма',
    hint: 'Сечения по высоте',
    icon: Layers,
    create: (baseY) => ({
      id: 'loft-mesh',
      name: 'Лофт-башня',
      type: 'loft_mesh',
      category: 'structure',
      minDetail: 0,
      position: [0, baseY, 0.8],
      materialSlot: 'stone',
      params: {
        sections: [
          {
            y: 0,
            points: [
              [-0.6, -0.6],
              [-0.6, 0.6],
              [0.6, 0.6],
              [0.6, -0.6],
            ],
            scale: 1.0,
          },
          {
            y: 0.7,
            points: Array.from({ length: 8 }, (_, i) => {
              const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
              return [Number((Math.cos(a) * 0.58).toFixed(3)), Number((-Math.sin(a) * 0.58).toFixed(3))] as [number, number];
            }),
            scale: 0.92,
          },
          {
            y: 1.4,
            points: Array.from({ length: 8 }, (_, i) => {
              const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
              return [Number((Math.cos(a) * 0.58).toFixed(3)), Number((-Math.sin(a) * 0.58).toFixed(3))] as [number, number];
            }),
            scale: 1.12,
          },
        ],
        capBottom: true,
        capTop: true,
      },
    }),
  },
  {
    id: 'custom_extrude',
    tab: 'polygons',
    label: 'Выдавливание',
    hint: '2D-фигура с фаской',
    icon: Pentagon,
    create: (baseY) => ({
      id: 'extrude',
      name: 'Выдавленная форма',
      type: 'custom_extrude',
      category: 'trim',
      minDetail: 0,
      position: [0, baseY + 0.5, 0.85],
      materialSlot: 'trim',
      params: {
        points: [
          [-0.45, 0],
          [0.45, 0],
          [0.55, 0.55],
          [0, 0.9],
          [-0.55, 0.55],
        ],
        depth: 0.3,
        bevelSize: 0.03,
        bevelThickness: 0.03,
      },
    }),
  },
  {
    id: 'custom_lathe',
    tab: 'polygons',
    label: 'Тело вращения',
    hint: 'Ваза / купол / шпиль',
    icon: Cylinder,
    create: (baseY) => ({
      id: 'lathe',
      name: 'Точёная форма',
      type: 'custom_lathe',
      category: 'trim',
      minDetail: 0,
      position: [0, baseY, 0.85],
      materialSlot: 'stone',
      params: {
        profile: [
          [0.01, 0],
          [0.36, 0.04],
          [0.24, 0.28],
          [0.38, 0.62],
          [0.22, 0.92],
          [0.01, 1.1],
        ],
        segments: 16,
      },
    }),
  },
  {
    id: 'upload_glb',
    tab: 'polygons',
    label: 'Загрузить .glb',
    hint: 'Внешняя 3D-модель',
    icon: Upload,
    action: 'upload_glb',
  },

  // =========================================================================
  // 4. ПРИРОДА И ВОДА
  // =========================================================================
  {
    id: 'foliage_scatter',
    tab: 'nature',
    label: 'Авто-озеленение',
    hint: 'Вокруг здания (инстансы)',
    icon: Trees,
    create: () => ({
      id: 'foliage-scatter',
      name: 'Авто-озеленение вокруг здания',
      type: 'foliage_scatter',
      category: 'foliage',
      minDetail: 20,
      position: [0, 0, 0],
      params: {
        seed: Math.floor(Math.random() * 9999) + 1,
        density: 1.0,
        grassDensity: 1.0,
        bushDensity: 0.8,
        treeDensity: 0.6,
        flowerDensity: 0.7,
        innerMargin: 0.12,
        outerRadius: 2.6,
        scaleMin: 0.7,
        scaleMax: 1.35,
        clustering: 0.55,
        treeShapes: ['round', 'layered', 'cypress'],
        hugWalls: true,
        groundY: 0,
      },
    }),
  },
  {
    id: 'ivy_scatter_walls',
    tab: 'nature',
    label: 'Плющ на стенах',
    hint: 'Ползёт по стенам и камню',
    icon: Leaf,
    create: () => ({
      id: 'ivy-walls',
      name: 'Плющ на стенах',
      type: 'ivy_scatter',
      category: 'foliage',
      groupId: 'ivy',
      minDetail: 20,
      position: [0, 0, 0],
      params: {
        seed: Math.floor(Math.random() * 9999) + 1,
        targetZones: ['walls', 'stone'],
        targetSides: ['front', 'rear', 'left', 'right', 'top'],
        growthDirection: 'up',
        strandCount: 24,
        climbLength: 2.4,
        branchiness: 0.5,
        droop: 0.35,
        leafDensity: 1.15,
        leafSize: 0.15,
        avoidGlass: true,
        flowerDensity: 0.14,
      },
    }),
  },
  {
    id: 'ivy_scatter_roof',
    tab: 'nature',
    label: 'Плющ на крыше',
    hint: 'Свисает со скатов и свесов',
    icon: Leaf,
    create: () => ({
      id: 'ivy-roof',
      name: 'Плющ на крыше',
      type: 'ivy_scatter',
      category: 'foliage',
      groupId: 'ivy',
      minDetail: 20,
      position: [0, 0, 0],
      params: {
        seed: Math.floor(Math.random() * 9999) + 1,
        targetZones: ['roof'],
        targetSides: ['front', 'rear', 'left', 'right', 'top'],
        growthDirection: 'down',
        strandCount: 20,
        climbLength: 2.0,
        branchiness: 0.45,
        droop: 0.65,
        leafDensity: 1.2,
        leafSize: 0.15,
        minHeightFrac: 0.45,
        maxHeightFrac: 1.0,
        avoidGlass: true,
        flowerDensity: 0.12,
      },
    }),
  },
  {
    id: 'stylized_tree',
    tab: 'nature',
    label: 'Дерево',
    hint: 'Пышная крона',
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
    tab: 'nature',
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
    id: 'stylized_bush',
    tab: 'nature',
    label: 'Куст',
    hint: 'Стилизованная зелень',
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
    id: 'flower_bed',
    tab: 'nature',
    label: 'Клумба',
    hint: 'Бордюр с цветами',
    icon: Flower2,
    create: (baseY) => ({
      id: 'flower-bed',
      name: 'Цветочная клумба',
      type: 'flower_bed',
      category: 'foliage',
      minDetail: 35,
      position: [0.6, baseY, 1.35],
      params: {
        width: 0.95,
        depth: 0.45,
        height: 0.22,
        borderMaterial: 'stone',
        density: 12,
        seed: Math.floor(Math.random() * 99) + 1,
      },
    }),
  },
  {
    id: 'layered_rock',
    tab: 'nature',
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
    id: 'water_pond',
    tab: 'nature',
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
    tab: 'nature',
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

  // =========================================================================
  // 5. СВЕТ И ЧАСТИЦЫ
  // =========================================================================
  {
    id: 'particle_fireflies',
    tab: 'vfx',
    label: 'Светлячки',
    hint: 'GPU-частицы',
    icon: Sparkles,
    create: (baseY) => ({
      id: 'particles-fireflies',
      name: 'Светлячки',
      type: 'particle_vfx',
      category: 'prop',
      minDetail: 0,
      position: [0, baseY + 0.35, 0.8],
      params: {
        style: 'fireflies',
        count: 28,
        areaRadius: 1.6,
        areaHeight: 1.8,
        size: 0.18,
        speed: 1.0,
        color: '#ffd966',
        secondaryColor: '#ff9f43',
        opacity: 0.85,
        windX: 0.15,
        windZ: 0.05,
        seed: Math.floor(Math.random() * 99) + 1,
      },
    }),
  },
  {
    id: 'particle_smoke',
    tab: 'vfx',
    label: 'Дым из трубы',
    hint: 'GPU-частицы',
    icon: Wind,
    create: (baseY) => ({
      id: 'particles-smoke',
      name: 'Дым из трубы',
      type: 'particle_vfx',
      category: 'prop',
      minDetail: 0,
      position: [0.5, baseY + 3.0, -0.3],
      params: {
        style: 'chimney_smoke',
        count: 24,
        areaRadius: 0.55,
        areaHeight: 2.2,
        size: 0.34,
        speed: 0.85,
        color: '#eef2f7',
        secondaryColor: '#b9c4d6',
        opacity: 0.68,
        windX: 0.32,
        windZ: -0.1,
        seed: Math.floor(Math.random() * 99) + 1,
      },
    }),
  },
  {
    id: 'particle_leaves',
    tab: 'vfx',
    label: 'Падающие листья',
    hint: 'GPU-частицы',
    icon: Leaf,
    create: (baseY) => ({
      id: 'particles-leaves',
      name: 'Падающие листья',
      type: 'particle_vfx',
      category: 'prop',
      minDetail: 0,
      position: [-0.8, baseY + 1.2, 0.9],
      params: {
        style: 'falling_leaves',
        count: 26,
        areaRadius: 1.8,
        areaHeight: 2.2,
        size: 0.2,
        speed: 0.9,
        color: '#f29e4c',
        secondaryColor: '#d9534f',
        opacity: 0.9,
        windX: 0.35,
        windZ: 0.12,
        seed: Math.floor(Math.random() * 99) + 1,
      },
    }),
  },
  {
    id: 'particle_embers',
    tab: 'vfx',
    label: 'Искры',
    hint: 'GPU-частицы',
    icon: Flame,
    create: (baseY) => ({
      id: 'particles-embers',
      name: 'Искры',
      type: 'particle_vfx',
      category: 'prop',
      minDetail: 0,
      position: [0.3, baseY + 0.6, 0.8],
      params: {
        style: 'embers',
        count: 32,
        areaRadius: 1.2,
        areaHeight: 2.0,
        size: 0.16,
        speed: 1.25,
        color: '#ff9234',
        secondaryColor: '#ffe066',
        opacity: 0.92,
        windX: 0.18,
        windZ: 0.08,
        seed: Math.floor(Math.random() * 99) + 1,
      },
    }),
  },
  {
    id: 'light_glow',
    tab: 'vfx',
    label: 'Свечение источника',
    hint: 'Ореол + свет',
    icon: Sun,
    create: (baseY) => ({
      id: 'light-glow',
      name: 'Тёплое свечение',
      type: 'light_glow',
      category: 'prop',
      minDetail: 0,
      position: [0, baseY + 1.35, 1.05],
      params: {
        style: 'lantern_halo',
        color: '#ffbe55',
        coreColor: '#fff6d6',
        radius: 0.45,
        intensity: 1.4,
        haloOpacity: 0.75,
        pulseSpeed: 1.2,
        pulseAmount: 0.14,
        castPointLight: true,
        lightIntensity: 2.2,
        lightDistance: 4.5,
      },
    }),
  },
  {
    id: 'energy_vfx',
    tab: 'vfx',
    label: 'Молнии',
    hint: 'Энергетический эффект',
    icon: Zap,
    create: (baseY) => ({
      id: 'energy-vfx',
      name: 'Кольцо молний',
      type: 'energy_vfx',
      category: 'trim',
      minDetail: 20,
      position: [0, baseY + 1.4, 0],
      params: {
        style: 'lightning_ring',
        radius: 0.85,
        height: 0.75,
        boltCount: 10,
        color: '#3dbbff',
        coreColor: '#eefcff',
      },
    }),
  },
];

export const QuickAddMenu: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<AddCategoryId>('details');
  const [uploading, setUploading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const blueprint = useStudioStore((s) => s.blueprint);
  const addUserElement = useStudioStore((s) => s.addUserElement);
  const uploadGlbAsset = useStudioStore((s) => s.uploadGlbAsset);
  const setTransformMode = useStudioStore((s) => s.setTransformMode);
  const setPolygonBuilderOpen = useStudioStore((s) => s.setPolygonBuilderOpen);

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

  const handlePresetClick = (preset: PresetDefinition) => {
    if (preset.action === 'open_polygon_builder') {
      setOpen(false);
      setPolygonBuilderOpen(true);
      return;
    }
    if (preset.action === 'upload_glb') {
      fileInputRef.current?.click();
      return;
    }
    if (preset.create) {
      addUserElement(preset.create(basePlinthHeight));
      setTransformMode(
        preset.id === 'foliage_scatter' || preset.id.startsWith('ivy_scatter')
          ? 'select'
          : 'translate',
      );
      setOpen(false);
    }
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

  const visiblePresets = PRESETS.filter((p) => p.tab === activeTab);

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={!blueprint}
        className={`flex items-center justify-center h-8 w-8 rounded-lg border transition-colors duration-150 disabled:opacity-35 cursor-pointer ${
          open
            ? 'bg-[#272c36] border-[#4d88ff]/45 text-[#f3f5f8]'
            : 'bg-[#1f232b] hover:bg-[#272c36] border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8]'
        }`}
        title="Добавить элемент, полигон или модель GLB"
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
        <div className="studio-popover absolute right-0 top-full mt-1.5 z-50 w-[320px] rounded-xl bg-[#181b21] border border-white/[0.10] shadow-xl shadow-black/60 overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-white/[0.08] flex items-center justify-between">
            <span className="text-[13px] font-medium text-[#f3f5f8]">
              Добавить на сцену
            </span>
            <span className="text-[13px] tabular-nums text-[#9aa3b2]">
              {visiblePresets.length}
            </span>
          </div>

          {/* Category segmented wrap */}
          <div className="px-2.5 py-2 border-b border-white/[0.08] flex flex-wrap gap-1 bg-[#111317]">
            {CATEGORY_TABS.map((tab) => {
              const isActive = tab.id === activeTab;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`h-7 px-2.5 rounded-md text-[13px] font-medium transition-colors duration-150 cursor-pointer ${
                    isActive
                      ? 'bg-[#4d88ff] text-white'
                      : 'bg-[#181b21] text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Preset grid */}
          <div className="p-2 grid grid-cols-2 gap-1 max-h-[300px] overflow-y-auto">
            {visiblePresets.map((preset) => {
              const Icon = preset.icon;
              const isSpecial =
                preset.action === 'open_polygon_builder' ||
                preset.id === 'foliage_scatter';
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={preset.action === 'upload_glb' && uploading}
                  onClick={() => handlePresetClick(preset)}
                  className={`flex items-center gap-2 px-2.5 py-2 rounded-lg text-left transition-colors duration-150 cursor-pointer disabled:opacity-45 ${
                    preset.id === 'foliage_scatter'
                      ? 'col-span-2 bg-[#3fb97f]/12 hover:bg-[#3fb97f]/20 border border-[#3fb97f]/35'
                      : isSpecial
                        ? 'bg-[#4d88ff]/12 hover:bg-[#4d88ff]/20 border border-[#4d88ff]/30'
                        : 'hover:bg-[#1f232b]'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      preset.id === 'foliage_scatter'
                        ? 'text-[#3fb97f]'
                        : isSpecial
                          ? 'text-[#4d88ff]'
                          : 'text-[#9aa3b2]'
                    }`}
                    strokeWidth={1.6}
                  />
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-[#f3f5f8] truncate leading-tight">
                      {preset.action === 'upload_glb' && uploading
                        ? 'Загрузка...'
                        : preset.label}
                    </div>
                    <div className="text-[13px] text-[#9aa3b2] truncate mt-0.5">
                      {preset.hint}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="p-2 border-t border-white/[0.08] flex gap-1.5">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setPolygonBuilderOpen(true);
              }}
              className="flex-1 flex items-center justify-center gap-1.5 h-8 rounded-lg text-[13px] font-medium bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#f3f5f8] transition-colors duration-150 cursor-pointer"
            >
              <Pentagon className="w-3.5 h-3.5 text-[#4d88ff]" strokeWidth={1.6} />
              <span>Полигон</span>
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 flex items-center justify-center gap-1.5 h-8 rounded-lg text-[13px] font-medium bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[#f3f5f8] transition-colors duration-150 cursor-pointer disabled:opacity-45"
            >
              <Upload className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.6} />
              <span>{uploading ? 'Загрузка...' : '.glb / .gltf'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
