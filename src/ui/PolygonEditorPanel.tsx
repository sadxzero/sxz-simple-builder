import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Check,
  Eraser,
  Grid,
  Pentagon,
  Plus,
  RotateCcw,
  Shuffle,
  Trash2,
  X,
} from 'lucide-react';
import type { MaterialSlotName, PolygonMeshParams, Vec2 } from '../types/blueprint';
import {
  createExtrudedPolygonMeshData,
  createPolyhedronPolygonMeshData,
  insertVertexOnNearestEdge,
  type PolyhedronPreset,
} from '../engine/geometry/polygonMesh';
import { useStudioStore } from '../store/studioStore';
import { EditableNumber } from './EditableNumber';
import { ParamResetButton, isParamModified } from './ParamResetButton';

type BuilderMode = 'contour' | 'polyhedron';

interface PolygonPreset {
  id: string;
  label: string;
  points: Vec2[];
}

const POLYGON_PRESETS: PolygonPreset[] = [
  {
    id: 'square',
    label: 'Квадрат',
    points: [
      [-0.6, -0.6],
      [-0.6, 0.6],
      [0.6, 0.6],
      [0.6, -0.6],
    ],
  },
  {
    id: 'l_shape',
    label: 'Г-форма',
    points: [
      [-0.8, -0.7],
      [-0.8, 0.7],
      [0.8, 0.7],
      [0.8, 0.1],
      [-0.1, 0.1],
      [-0.1, -0.7],
    ],
  },
  {
    id: 'octagon',
    label: 'Восьмиугольник',
    points: Array.from({ length: 8 }, (_, i) => {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      return [
        Number((Math.cos(a) * 0.75).toFixed(2)),
        Number((-Math.sin(a) * 0.75).toFixed(2)),
      ] as Vec2;
    }),
  },
  {
    id: 'wedge',
    label: 'Клин',
    points: [
      [-0.75, -0.6],
      [-0.75, 0.6],
      [0.85, 0.15],
      [0.85, -0.15],
    ],
  },
  {
    id: 'arch',
    label: 'Арка',
    points: [
      [-0.65, 0.65],
      [0.65, 0.65],
      [0.65, -0.05],
      [0.45, -0.5],
      [0, -0.72],
      [-0.45, -0.5],
      [-0.65, -0.05],
    ],
  },
  {
    id: 'star',
    label: 'Звезда',
    points: Array.from({ length: 10 }, (_, i) => {
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const r = i % 2 === 0 ? 0.82 : 0.36;
      return [
        Number((Math.cos(a) * r).toFixed(2)),
        Number((Math.sin(a) * r).toFixed(2)),
      ] as Vec2;
    }),
  },
];

interface PolyhedronPresetDef {
  id: PolyhedronPreset;
  label: string;
  materialSlot: MaterialSlotName;
  defaults: {
    subdivisions: number;
    cragginess: number;
    seed: number;
    scaleX: number;
    scaleY: number;
    scaleZ: number;
    flatBase: boolean;
    edgeBevel: number;
    creaseAngle: number;
  };
  previewBaseRgb: [number, number, number];
}

const POLYHEDRON_PRESETS: PolyhedronPresetDef[] = [
  {
    id: 'rock',
    label: 'Камень',
    materialSlot: 'stone',
    defaults: {
      subdivisions: 1,
      cragginess: 0.26,
      seed: 42,
      scaleX: 1.1,
      scaleY: 0.85,
      scaleZ: 1.0,
      flatBase: true,
      edgeBevel: 0.02,
      creaseAngle: 18,
    },
    previewBaseRgb: [188, 178, 164],
  },
  {
    id: 'crystal',
    label: 'Кристалл',
    materialSlot: 'crystal',
    defaults: {
      subdivisions: 0,
      cragginess: 0.05,
      seed: 42,
      scaleX: 0.72,
      scaleY: 1.35,
      scaleZ: 0.72,
      flatBase: true,
      edgeBevel: 0.02,
      creaseAngle: 16,
    },
    previewBaseRgb: [204, 126, 232],
  },
  {
    id: 'pyramid',
    label: 'Пирамида',
    materialSlot: 'wall',
    defaults: {
      subdivisions: 0,
      cragginess: 0,
      seed: 42,
      scaleX: 1.05,
      scaleY: 1.05,
      scaleZ: 1.05,
      flatBase: true,
      edgeBevel: 0.02,
      creaseAngle: 18,
    },
    previewBaseRgb: [222, 202, 174],
  },
  {
    id: 'icosahedron',
    label: 'Икосаэдр',
    materialSlot: 'wall',
    defaults: {
      subdivisions: 0,
      cragginess: 0,
      seed: 42,
      scaleX: 1.0,
      scaleY: 1.0,
      scaleZ: 1.0,
      flatBase: false,
      edgeBevel: 0.02,
      creaseAngle: 18,
    },
    previewBaseRgb: [162, 192, 235],
  },
  {
    id: 'octahedron',
    label: 'Октаэдр',
    materialSlot: 'wall',
    defaults: {
      subdivisions: 0,
      cragginess: 0,
      seed: 42,
      scaleX: 0.95,
      scaleY: 1.15,
      scaleZ: 0.95,
      flatBase: false,
      edgeBevel: 0.02,
      creaseAngle: 18,
    },
    previewBaseRgb: [162, 192, 235],
  },
  {
    id: 'chamfer_cube',
    label: 'Срезанный куб',
    materialSlot: 'stone',
    defaults: {
      subdivisions: 0,
      cragginess: 0,
      seed: 42,
      scaleX: 1.0,
      scaleY: 1.0,
      scaleZ: 1.0,
      flatBase: true,
      edgeBevel: 0.01,
      creaseAngle: 20,
    },
    previewBaseRgb: [194, 184, 170],
  },
];

const POLYHEDRON_PRESET_MAP: Record<PolyhedronPreset, PolyhedronPresetDef> = {
  rock: POLYHEDRON_PRESETS[0],
  crystal: POLYHEDRON_PRESETS[1],
  pyramid: POLYHEDRON_PRESETS[2],
  icosahedron: POLYHEDRON_PRESETS[3],
  octahedron: POLYHEDRON_PRESETS[4],
  chamfer_cube: POLYHEDRON_PRESETS[5],
};

const CANVAS_SIZE = 240;
const WORLD_HALF = 1.4;
const PREVIEW_W = 264;
const PREVIEW_H = 196;

function worldToSvg(x: number, z: number): [number, number] {
  const sx = ((x + WORLD_HALF) / (WORLD_HALF * 2)) * CANVAS_SIZE;
  const sy = ((z + WORLD_HALF) / (WORLD_HALF * 2)) * CANVAS_SIZE;
  return [sx, sy];
}

function svgToWorld(sx: number, sy: number, snap: boolean): Vec2 {
  const rawX = (sx / CANVAS_SIZE) * (WORLD_HALF * 2) - WORLD_HALF;
  const rawZ = (sy / CANVAS_SIZE) * (WORLD_HALF * 2) - WORLD_HALF;
  const clamp = (v: number) => Math.max(-WORLD_HALF, Math.min(WORLD_HALF, v));
  const step = snap ? 0.1 : 0.01;
  const round = (v: number) => Number((Math.round(clamp(v) / step) * step).toFixed(2));
  return [round(rawX), round(rawZ)];
}

interface ProjectedFace {
  key: number;
  pointsAttr: string;
  depth: number;
  fill: string;
}

function projectPolyhedronToSvgFaces(
  mesh: PolygonMeshParams,
  yaw: number,
  pitch: number,
  baseRgb: [number, number, number],
): ProjectedFace[] {
  const verts = mesh.vertices;
  const faces = mesh.faces;
  if (verts.length === 0 || faces.length === 0) return [];

  // Compute bounding box center & max radius for clean orthographic framing
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < verts.length; i++) {
    const [x, y, z] = verts[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);

  const rotated: Array<[number, number, number]> = new Array(verts.length);
  let maxExtent = 0.001;
  for (let i = 0; i < verts.length; i++) {
    const dx = verts[i][0] - cx;
    const dy = verts[i][1] - cy;
    const dz = verts[i][2] - cz;

    // Yaw around Y
    const x1 = dx * cosY - dz * sinY;
    const z1 = dx * sinY + dz * cosY;
    // Pitch around X
    const y2 = dy * cosP - z1 * sinP;
    const z2 = dy * sinP + z1 * cosP;

    rotated[i] = [x1, y2, z2];
    const ext = Math.max(Math.abs(x1), Math.abs(y2));
    if (ext > maxExtent) maxExtent = ext;
  }

  const scale = (Math.min(PREVIEW_W, PREVIEW_H) * 0.4) / maxExtent;
  const midX = PREVIEW_W * 0.5;
  const midY = PREVIEW_H * 0.52;

  // Studio directional key light in view space (top-left-front)
  const lx = -0.45;
  const ly = 0.68;
  const lz = 0.58;
  const lLen = Math.hypot(lx, ly, lz);
  const nLx = lx / lLen;
  const nLy = ly / lLen;
  const nLz = lz / lLen;

  const projected: ProjectedFace[] = [];
  for (let f = 0; f < faces.length; f++) {
    const loop = faces[f];
    if (loop.length < 3) continue;

    // Newell normal in view space (+Z points toward viewer)
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let avgZ = 0;
    for (let i = 0; i < loop.length; i++) {
      const curr = rotated[loop[i]];
      const next = rotated[loop[(i + 1) % loop.length]];
      if (!curr || !next) continue;
      nx += (curr[1] - next[1]) * (curr[2] + next[2]);
      ny += (curr[2] - next[2]) * (curr[0] + next[0]);
      nz += (curr[0] - next[0]) * (curr[1] + next[1]);
      avgZ += curr[2];
    }
    avgZ /= loop.length;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-8) continue;
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;

    // Back-face cull for clean solid facet look
    if (nz < -0.02) continue;

    const ndl = Math.max(0, nx * nLx + ny * nLy + nz * nLz);
    const rim = Math.pow(Math.max(0, 1 - Math.abs(nz)), 2.2) * 0.16;
    const shade = Math.min(1.18, 0.34 + ndl * 0.72 + rim);

    const r = Math.min(255, Math.round(baseRgb[0] * shade));
    const g = Math.min(255, Math.round(baseRgb[1] * shade));
    const b = Math.min(255, Math.round(baseRgb[2] * shade));

    const ptsStr = loop
      .map((idx) => {
        const v = rotated[idx];
        const sx = midX + v[0] * scale;
        const sy = midY - v[1] * scale;
        return `${sx.toFixed(1)},${sy.toFixed(1)}`;
      })
      .join(' ');

    projected.push({
      key: f,
      pointsAttr: ptsStr,
      depth: avgZ,
      fill: `rgb(${r},${g},${b})`,
    });
  }

  // Painter's algorithm: back-to-front by average view-space Z
  projected.sort((a, b) => a.depth - b.depth);
  return projected;
}

export const PolygonEditorPanel: React.FC = () => {
  const open = useStudioStore((s) => s.polygonBuilderOpen);
  const setOpen = useStudioStore((s) => s.setPolygonBuilderOpen);
  const blueprint = useStudioStore((s) => s.blueprint);
  const addUserElement = useStudioStore((s) => s.addUserElement);
  const setTransformMode = useStudioStore((s) => s.setTransformMode);

  const [mode, setMode] = useState<BuilderMode>('contour');

  // --- 2D Contour State ---
  const [points, setPoints] = useState<Vec2[]>(() =>
    POLYGON_PRESETS[0].points.map(([x, z]) => [x, z]),
  );
  const [drawingFromScratch, setDrawingFromScratch] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [hoverPt, setHoverPt] = useState<Vec2 | null>(null);
  const [hoveredVertexIdx, setHoveredVertexIdx] = useState<number | null>(null);
  const [snapGrid, setSnapGrid] = useState(true);
  const [height, setHeight] = useState(1.0);
  const [taperTop, setTaperTop] = useState(1.0);
  const [slopeTopX, setSlopeTopX] = useState(0);
  const [slopeTopZ, setSlopeTopZ] = useState(0);
  const [edgeBevel, setEdgeBevel] = useState(0.03);
  const [creaseAngle, setCreaseAngle] = useState(35);

  // --- 3D Polyhedron State ---
  const [polyPreset, setPolyPreset] = useState<PolyhedronPreset>('rock');
  const [polySubdivisions, setPolySubdivisions] = useState(1);
  const [polyCragginess, setPolyCragginess] = useState(0.26);
  const [polySeed, setPolySeed] = useState(42);
  const [polyScaleX, setPolyScaleX] = useState(1.1);
  const [polyScaleY, setPolyScaleY] = useState(0.85);
  const [polyScaleZ, setPolyScaleZ] = useState(1.0);
  const [polyFlatBase, setPolyFlatBase] = useState(true);
  const [polyEdgeBevel, setPolyEdgeBevel] = useState(0.02);
  const [polyCreaseAngle, setPolyCreaseAngle] = useState(18);
  const [previewYaw, setPreviewYaw] = useState(0.62);
  const [previewPitch, setPreviewPitch] = useState(0.38);
  const orbitDragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);

  const svgRef = useRef<SVGSVGElement>(null);

  // Close modal on Escape key
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, setOpen]);

  const basePlinthHeight = useMemo(() => {
    if (!blueprint) return 0;
    const base = blueprint.elements.find((e) => e.type === 'masonry_base');
    if (base && base.type === 'masonry_base') {
      return base.position[1] + base.params.height;
    }
    return 0;
  }, [blueprint]);

  const activePolyPresetDef = POLYHEDRON_PRESET_MAP[polyPreset];

  const polyPreviewMesh = useMemo(() => {
    if (!open || mode !== 'polyhedron') return null;
    return createPolyhedronPolygonMeshData({
      preset: polyPreset,
      subdivisions: polySubdivisions,
      cragginess: polyCragginess,
      seed: polySeed,
      scaleX: polyScaleX,
      scaleY: polyScaleY,
      scaleZ: polyScaleZ,
      flatBase: polyFlatBase,
      edgeBevel: polyEdgeBevel,
      creaseAngle: polyCreaseAngle,
    });
  }, [
    open,
    mode,
    polyPreset,
    polySubdivisions,
    polyCragginess,
    polySeed,
    polyScaleX,
    polyScaleY,
    polyScaleZ,
    polyFlatBase,
    polyEdgeBevel,
    polyCreaseAngle,
  ]);

  const projectedPolyFaces = useMemo(() => {
    if (!polyPreviewMesh) return [];
    return projectPolyhedronToSvgFaces(
      polyPreviewMesh,
      previewYaw,
      previewPitch,
      activePolyPresetDef.previewBaseRgb,
    );
  }, [polyPreviewMesh, previewYaw, previewPitch, activePolyPresetDef]);

  const hoverInsertionPreview = useMemo(() => {
    if (
      mode !== 'contour' ||
      drawingFromScratch ||
      draggingIdx !== null ||
      hoveredVertexIdx !== null ||
      !hoverPt ||
      points.length < 3
    ) {
      return null;
    }
    const { edgeIndex } = insertVertexOnNearestEdge(points, hoverPt);
    const vA = points[edgeIndex];
    const vB = points[(edgeIndex + 1) % points.length];
    if (!vA || !vB) return null;
    return {
      edgeIndex,
      vA,
      vB,
      pt: hoverPt,
    };
  }, [mode, drawingFromScratch, draggingIdx, hoveredVertexIdx, hoverPt, points]);

  const isHoveringCloseFirstPoint = useMemo(() => {
    if (!drawingFromScratch || points.length < 3 || !hoverPt) return false;
    const [sx0, sy0] = worldToSvg(points[0][0], points[0][1]);
    const [shx, shy] = worldToSvg(hoverPt[0], hoverPt[1]);
    return Math.hypot(shx - sx0, shy - sy0) <= 14;
  }, [drawingFromScratch, points, hoverPt]);

  if (!open) return null;

  const applyPolyPreset = (presetId: PolyhedronPreset) => {
    const def = POLYHEDRON_PRESET_MAP[presetId];
    setPolyPreset(presetId);
    setPolySubdivisions(def.defaults.subdivisions);
    setPolyCragginess(def.defaults.cragginess);
    setPolySeed(def.defaults.seed);
    setPolyScaleX(def.defaults.scaleX);
    setPolyScaleY(def.defaults.scaleY);
    setPolyScaleZ(def.defaults.scaleZ);
    setPolyFlatBase(def.defaults.flatBase);
    setPolyEdgeBevel(def.defaults.edgeBevel);
    setPolyCreaseAngle(def.defaults.creaseAngle);
  };

  const getPointerCoords = (
    e: React.PointerEvent<SVGSVGElement | SVGCircleElement>,
  ): { world: Vec2; svgX: number; svgY: number } => {
    const svg = svgRef.current;
    if (!svg) return { world: [0, 0], svgX: 0, svgY: 0 };
    const rect = svg.getBoundingClientRect();
    const svgX = ((e.clientX - rect.left) / rect.width) * CANVAS_SIZE;
    const svgY = ((e.clientY - rect.top) / rect.height) * CANVAS_SIZE;
    return { world: svgToWorld(svgX, svgY, snapGrid), svgX, svgY };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const targetTag = (e.target as Element).tagName.toLowerCase();
    if (targetTag === 'circle') return;
    const { world: pt, svgX, svgY } = getPointerCoords(e);

    if (drawingFromScratch) {
      if (points.length >= 3) {
        const [sx0, sy0] = worldToSvg(points[0][0], points[0][1]);
        if (Math.hypot(svgX - sx0, svgY - sy0) <= 14) {
          setDrawingFromScratch(false);
          setSelectedIdx(0);
          return;
        }
      }
      setPoints((prev) => [...prev, pt]);
      setSelectedIdx(points.length);
      return;
    }

    const res = insertVertexOnNearestEdge(points, pt);
    setPoints(res.points);
    setSelectedIdx(res.insertedIndex);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const { world: pt } = getPointerCoords(e);
    if (draggingIdx !== null) {
      setHoverPt(null);
      setPoints((prev) => prev.map((p, idx) => (idx === draggingIdx ? pt : p)));
      return;
    }
    setHoverPt(pt);
  };

  const handleCanvasPointerUp = () => {
    setDraggingIdx(null);
  };

  const handleCanvasPointerLeave = () => {
    setDraggingIdx(null);
    setHoverPt(null);
    setHoveredVertexIdx(null);
  };

  const removeVertex = (idx: number) => {
    if (!drawingFromScratch && points.length <= 3) return;
    setPoints((prev) => prev.filter((_, i) => i !== idx));
    setSelectedIdx((cur) => (cur === idx ? null : cur !== null && cur > idx ? cur - 1 : cur));
  };

  const handleStartFromScratch = () => {
    setPoints([]);
    setDrawingFromScratch(true);
    setSelectedIdx(null);
    setDraggingIdx(null);
    setHoverPt(null);
  };

  const handleCreate = () => {
    if (mode === 'polyhedron') {
      const polyParams = createPolyhedronPolygonMeshData({
        preset: polyPreset,
        subdivisions: polySubdivisions,
        cragginess: polyCragginess,
        seed: polySeed,
        scaleX: polyScaleX,
        scaleY: polyScaleY,
        scaleZ: polyScaleZ,
        flatBase: polyFlatBase,
        edgeBevel: polyEdgeBevel,
        creaseAngle: polyCreaseAngle,
      });
      addUserElement({
        id: `poly_${polyPreset}`,
        name: activePolyPresetDef.label,
        type: 'polygon_mesh',
        category: 'structure',
        minDetail: 0,
        position: [0, basePlinthHeight, 0],
        materialSlot: activePolyPresetDef.materialSlot,
        params: polyParams,
      });
      setTransformMode('translate');
      setOpen(false);
      return;
    }

    if (points.length < 3) return;
    const polyParams = createExtrudedPolygonMeshData({
      points,
      height,
      taperTop,
      slopeTopX,
      slopeTopZ,
      edgeBevel,
      creaseAngle,
    });
    addUserElement({
      id: 'polygon',
      name: 'Полигональный объект',
      type: 'polygon_mesh',
      category: 'structure',
      minDetail: 0,
      position: [0, basePlinthHeight, 0],
      materialSlot: 'wall',
      params: polyParams,
    });
    setTransformMode('translate');
    setOpen(false);
  };

  const svgPointsAttr = points
    .map(([x, z]) => {
      const [sx, sy] = worldToSvg(x, z);
      return `${sx.toFixed(1)},${sy.toFixed(1)}`;
    })
    .join(' ');

  const gridLines: number[] = [];
  for (let g = -1.2; g <= 1.21; g += 0.4) {
    gridLines.push(Number(g.toFixed(1)));
  }

  const canCreate = mode === 'polyhedron' || points.length >= 3;

  return (
    <div
      data-studio-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
    >
      <div className="w-[388px] max-h-[92vh] overflow-y-auto rounded-xl bg-[#181b21] border border-white/[0.12] shadow-2xl shadow-black/70 text-[#f3f5f8]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-2">
            {mode === 'polyhedron' ? (
              <Box className="w-4 h-4 text-[#e5a93c]" strokeWidth={1.6} />
            ) : (
              <Pentagon className="w-4 h-4 text-[#4d88ff]" strokeWidth={1.6} />
            )}
            <span className="text-[15px] font-semibold">Сборка полигона</span>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="h-7 w-7 rounded-md flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] cursor-pointer"
            aria-label="Закрыть конструктор полигона"
          >
            <X className="w-4 h-4" strokeWidth={1.6} />
          </button>
        </div>

        <div className="p-4 space-y-3.5">
          {/* 2-Tab Mode Switcher */}
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setMode('contour')}
              className={`h-8 rounded-md text-[13px] font-medium flex items-center justify-center gap-1.5 transition-colors duration-150 cursor-pointer ${
                mode === 'contour'
                  ? 'bg-[#272c36] text-[#f3f5f8]'
                  : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
              }`}
            >
              <Pentagon className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span>2D-контур</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('polyhedron')}
              className={`h-8 rounded-md text-[13px] font-medium flex items-center justify-center gap-1.5 transition-colors duration-150 cursor-pointer ${
                mode === 'polyhedron'
                  ? 'bg-[#272c36] text-[#f3f5f8]'
                  : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
              }`}
            >
              <Box className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span>3D многогранник</span>
            </button>
          </div>

          {mode === 'contour' ? (
            <>
              {/* Preset shapes & tools */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[13px] text-[#9aa3b2]">
                  <span>Заготовки контура</span>
                  <div className="flex items-center gap-1">
                    {drawingFromScratch && points.length >= 3 && (
                      <button
                        type="button"
                        onClick={() => setDrawingFromScratch(false)}
                        className="flex items-center gap-1 h-6 px-2 rounded text-[13px] border bg-[#e5a93c]/15 border-[#e5a93c]/45 text-[#f6d98e] hover:bg-[#e5a93c]/25 transition-colors duration-150 cursor-pointer"
                        title="Замкнуть контур и перейти к вставке на рёбра"
                      >
                        <Check className="w-3.5 h-3.5" strokeWidth={1.8} />
                        <span>Замкнуть</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleStartFromScratch}
                      className={`flex items-center gap-1 h-6 px-2 rounded text-[13px] border transition-colors duration-150 cursor-pointer ${
                        drawingFromScratch
                          ? 'bg-[#4d88ff]/15 border-[#4d88ff]/40 text-[#9fc1ff]'
                          : 'bg-[#111317] border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b]'
                      }`}
                      title="Очистить и нарисовать контур по точкам с нуля"
                    >
                      <Eraser className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span>С нуля</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSnapGrid((v) => !v)}
                      className={`flex items-center gap-1 h-6 px-2 rounded text-[13px] border transition-colors duration-150 cursor-pointer ${
                        snapGrid
                          ? 'bg-[#4d88ff]/15 border-[#4d88ff]/40 text-[#9fc1ff]'
                          : 'bg-[#111317] border-white/[0.08] text-[#9aa3b2]'
                      }`}
                      title="Привязка вершин к сетке 0.1"
                    >
                      <Grid className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span>Сетка</span>
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                  {POLYGON_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setPoints(preset.points.map(([x, z]) => [x, z]));
                        setDrawingFromScratch(false);
                        setSelectedIdx(null);
                      }}
                      className="h-7 px-2 rounded-md hover:bg-[#272c36] text-[13px] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors duration-150 truncate cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Interactive 2D SVG Canvas */}
              <div className="flex flex-col items-center gap-1.5">
                <svg
                  ref={svgRef}
                  width={CANVAS_SIZE}
                  height={CANVAS_SIZE}
                  viewBox={`0 0 ${CANVAS_SIZE} ${CANVAS_SIZE}`}
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={handleCanvasPointerUp}
                  onPointerLeave={handleCanvasPointerLeave}
                  className="rounded-lg bg-[#101114] border border-white/[0.10] select-none touch-none cursor-crosshair"
                >
                  {/* Grid lines */}
                  {gridLines.map((v) => {
                    const [gx, gy] = worldToSvg(v, v);
                    const isAxis = Math.abs(v) < 1e-4;
                    return (
                      <React.Fragment key={v}>
                        <line
                          x1={gx}
                          y1={0}
                          x2={gx}
                          y2={CANVAS_SIZE}
                          stroke={isAxis ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)'}
                          strokeWidth={isAxis ? 1 : 0.75}
                        />
                        <line
                          x1={0}
                          y1={gy}
                          x2={CANVAS_SIZE}
                          y2={gy}
                          stroke={isAxis ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)'}
                          strokeWidth={isAxis ? 1 : 0.75}
                        />
                      </React.Fragment>
                    );
                  })}

                  {/* Polygon fill & edges */}
                  {drawingFromScratch ? (
                    <>
                      {points.length >= 3 && (
                        <polygon
                          points={svgPointsAttr}
                          fill="rgba(91, 142, 240, 0.14)"
                          stroke="none"
                        />
                      )}
                      {points.length >= 2 && (
                        <polyline
                          points={svgPointsAttr}
                          fill="none"
                          stroke="#5b8ef0"
                          strokeWidth={1.75}
                          strokeLinejoin="round"
                        />
                      )}
                      {hoverPt && points.length >= 1 && (
                        (() => {
                          const last = points[points.length - 1];
                          const [lx, ly] = worldToSvg(last[0], last[1]);
                          const [tx, ty] = isHoveringCloseFirstPoint
                            ? worldToSvg(points[0][0], points[0][1])
                            : worldToSvg(hoverPt[0], hoverPt[1]);
                          return (
                            <g className="pointer-events-none">
                              <line
                                x1={lx}
                                y1={ly}
                                x2={tx}
                                y2={ty}
                                stroke="#fbbf24"
                                strokeWidth={1.4}
                                strokeDasharray="4 3"
                              />
                              {isHoveringCloseFirstPoint ? (
                                <circle
                                  cx={tx}
                                  cy={ty}
                                  r={9.5}
                                  fill="rgba(251, 191, 36, 0.22)"
                                  stroke="#fbbf24"
                                  strokeWidth={1.5}
                                />
                              ) : (
                                <circle
                                  cx={tx}
                                  cy={ty}
                                  r={4}
                                  fill="#fbbf24"
                                  fillOpacity={0.75}
                                  stroke="#101114"
                                  strokeWidth={1}
                                />
                              )}
                            </g>
                          );
                        })()
                      )}
                      {hoverPt && points.length === 0 && (
                        (() => {
                          const [hx, hy] = worldToSvg(hoverPt[0], hoverPt[1]);
                          return (
                            <circle
                              cx={hx}
                              cy={hy}
                              r={4}
                              fill="#fbbf24"
                              fillOpacity={0.75}
                              stroke="#101114"
                              strokeWidth={1}
                              className="pointer-events-none"
                            />
                          );
                        })()
                      )}
                    </>
                  ) : (
                    <>
                      {points.length >= 3 && (
                        <polygon
                          points={svgPointsAttr}
                          fill="rgba(91, 142, 240, 0.22)"
                          stroke="#5b8ef0"
                          strokeWidth={1.75}
                          strokeLinejoin="round"
                        />
                      )}

                      {/* Live nearest-edge insertion preview */}
                      {hoverInsertionPreview &&
                        (() => {
                          const [ax, ay] = worldToSvg(
                            hoverInsertionPreview.vA[0],
                            hoverInsertionPreview.vA[1],
                          );
                          const [bx, by] = worldToSvg(
                            hoverInsertionPreview.vB[0],
                            hoverInsertionPreview.vB[1],
                          );
                          const [hx, hy] = worldToSvg(
                            hoverInsertionPreview.pt[0],
                            hoverInsertionPreview.pt[1],
                          );
                          return (
                            <g className="pointer-events-none">
                              <polygon
                                points={`${ax.toFixed(1)},${ay.toFixed(1)} ${hx.toFixed(1)},${hy.toFixed(1)} ${bx.toFixed(1)},${by.toFixed(1)}`}
                                fill="rgba(251, 191, 36, 0.14)"
                                stroke="none"
                              />
                              <line
                                x1={ax}
                                y1={ay}
                                x2={bx}
                                y2={by}
                                stroke="#fbbf24"
                                strokeWidth={2.5}
                                strokeLinecap="round"
                              />
                              <polyline
                                points={`${ax.toFixed(1)},${ay.toFixed(1)} ${hx.toFixed(1)},${hy.toFixed(1)} ${bx.toFixed(1)},${by.toFixed(1)}`}
                                fill="none"
                                stroke="#fbbf24"
                                strokeWidth={1.35}
                                strokeDasharray="4 3"
                                strokeLinejoin="round"
                              />
                              <circle
                                cx={hx}
                                cy={hy}
                                r={4.2}
                                fill="#fbbf24"
                                fillOpacity={0.8}
                                stroke="#101114"
                                strokeWidth={1.2}
                              />
                            </g>
                          );
                        })()}
                    </>
                  )}

                  {/* Vertex handles */}
                  {points.map(([x, z], idx) => {
                    const [sx, sy] = worldToSvg(x, z);
                    const isSel = selectedIdx === idx || draggingIdx === idx;
                    const isFirstCloseTarget =
                      drawingFromScratch && points.length >= 3 && idx === 0;
                    return (
                      <g key={idx}>
                        <circle
                          cx={sx}
                          cy={sy}
                          r={isSel ? 6.5 : 5}
                          fill={
                            isFirstCloseTarget && isHoveringCloseFirstPoint
                              ? '#fbbf24'
                              : isSel
                                ? '#ffffff'
                                : '#5b8ef0'
                          }
                          stroke="#101114"
                          strokeWidth={1.5}
                          className="cursor-grab active:cursor-grabbing"
                          onPointerEnter={() => setHoveredVertexIdx(idx)}
                          onPointerLeave={() =>
                            setHoveredVertexIdx((cur) => (cur === idx ? null : cur))
                          }
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            if (isFirstCloseTarget && e.button === 0 && !e.shiftKey) {
                              setDrawingFromScratch(false);
                              setSelectedIdx(0);
                              return;
                            }
                            if (e.button === 2 || e.shiftKey) {
                              removeVertex(idx);
                              return;
                            }
                            setSelectedIdx(idx);
                            setDraggingIdx(idx);
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            removeVertex(idx);
                          }}
                        />
                        <text
                          x={sx + 7}
                          y={sy - 6}
                          fontSize={11}
                          fill="rgba(220,228,245,0.75)"
                          className="pointer-events-none select-none tabular-nums"
                        >
                          {idx + 1}
                        </text>
                      </g>
                    );
                  })}
                </svg>
                <div className="w-full flex items-center justify-between text-[13px] text-[#9aa3b2]">
                  <span>
                    {drawingFromScratch
                      ? points.length < 3
                        ? 'Кликайте по холсту: минимум 3 точки'
                        : 'Клик по V1 или «Замкнуть» завершит контур'
                      : 'Клик на ребро вставит точку, ПКМ удалит'}
                  </span>
                  <span className="tabular-nums text-[#f3f5f8] shrink-0 ml-2">
                    {points.length} верш.
                  </span>
                </div>

                {selectedIdx !== null && points[selectedIdx] && (
                  <div className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-[#111317] border border-white/[0.08] text-[13px]">
                    <span className="text-[#9aa3b2] tabular-nums">V{selectedIdx + 1}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-[#e05d5d]">X</span>
                      <EditableNumber
                        value={points[selectedIdx][0]}
                        min={-WORLD_HALF}
                        max={WORLD_HALF}
                        step={0.05}
                        decimals={2}
                        onChange={(nx) =>
                          setPoints((prev) =>
                            prev.map((p, i) => (i === selectedIdx ? [nx, p[1]] : p)),
                          )
                        }
                        ariaLabel="Координата вершины X"
                        widthClass="w-12"
                      />
                      <span className="text-[#4d88ff]">Z</span>
                      <EditableNumber
                        value={points[selectedIdx][1]}
                        min={-WORLD_HALF}
                        max={WORLD_HALF}
                        step={0.05}
                        decimals={2}
                        onChange={(nz) =>
                          setPoints((prev) =>
                            prev.map((p, i) => (i === selectedIdx ? [p[0], nz] : p)),
                          )
                        }
                        ariaLabel="Координата вершины Z"
                        widthClass="w-12"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={!drawingFromScratch && points.length <= 3}
                      onClick={() => removeVertex(selectedIdx)}
                      className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#e05d5d] disabled:opacity-30 cursor-pointer"
                      title="Удалить вершину"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                )}
              </div>

              {/* Extrusion, taper, slope, bevel, crease controls */}
              <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 pt-2.5 border-t border-white/[0.08]">
                {[
                  {
                    label: 'Высота',
                    value: height,
                    def: 1.0,
                    min: 0.1,
                    max: 4.0,
                    step: 0.05,
                    decimals: 2,
                    suffix: '',
                    set: setHeight,
                  },
                  {
                    label: 'Сужение верха',
                    value: taperTop,
                    def: 1.0,
                    min: 0.1,
                    max: 2.0,
                    step: 0.05,
                    decimals: 2,
                    suffix: '×',
                    set: setTaperTop,
                  },
                  {
                    label: 'Наклон X',
                    value: slopeTopX,
                    def: 0,
                    min: -1,
                    max: 1,
                    step: 0.05,
                    decimals: 2,
                    suffix: '',
                    set: setSlopeTopX,
                  },
                  {
                    label: 'Наклон Z',
                    value: slopeTopZ,
                    def: 0,
                    min: -1,
                    max: 1,
                    step: 0.05,
                    decimals: 2,
                    suffix: '',
                    set: setSlopeTopZ,
                  },
                  {
                    label: 'Фаска',
                    value: edgeBevel,
                    def: 0.03,
                    min: 0,
                    max: 0.2,
                    step: 0.01,
                    decimals: 2,
                    suffix: '',
                    set: setEdgeBevel,
                  },
                  {
                    label: 'Сглаживание',
                    value: creaseAngle,
                    def: 35,
                    min: 0,
                    max: 180,
                    step: 5,
                    decimals: 0,
                    suffix: '°',
                    set: setCreaseAngle,
                  },
                ].map((ctrl) => {
                  const mod = isParamModified(ctrl.value, ctrl.def, 0.005);
                  const pct = ((ctrl.value - ctrl.min) / (ctrl.max - ctrl.min)) * 100;
                  return (
                    <div key={ctrl.label} className="space-y-1">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="text-[#9aa3b2] truncate">{ctrl.label}</span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <EditableNumber
                            value={ctrl.value}
                            min={ctrl.min}
                            max={ctrl.max}
                            step={ctrl.step}
                            decimals={ctrl.decimals}
                            suffix={ctrl.suffix}
                            onChange={ctrl.set}
                            ariaLabel={ctrl.label}
                            widthClass="w-12"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <ParamResetButton
                            modified={mod}
                            onReset={() => ctrl.set(ctrl.def)}
                            label={ctrl.label}
                            defaultLabel={`${ctrl.def}${ctrl.suffix}`}
                          />
                        </div>
                      </div>
                      <input
                        type="range"
                        min={ctrl.min}
                        max={ctrl.max}
                        step={ctrl.step}
                        value={ctrl.value}
                        style={
                          {
                            '--slider-pct': `${Math.max(0, Math.min(100, pct))}%`,
                          } as React.CSSProperties
                        }
                        onChange={(e) => ctrl.set(parseFloat(e.target.value))}
                        className="studio-slider w-full"
                      />
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              {/* 3D Polyhedron Presets */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[13px] text-[#9aa3b2]">
                  <span>Форма многогранника</span>
                  <span className="tabular-nums text-[#9aa3b2]">
                    {polyPreviewMesh
                      ? `${polyPreviewMesh.vertices.length} верш. · ${polyPreviewMesh.faces.length} гран.`
                      : ''}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#111317] border border-white/[0.08]">
                  {POLYHEDRON_PRESETS.map((preset) => {
                    const active = polyPreset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPolyPreset(preset.id)}
                        className={`h-7 px-2 rounded-md text-[13px] transition-colors duration-150 truncate cursor-pointer ${
                          active
                            ? 'bg-[#272c36] text-[#f3f5f8]'
                            : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Interactive 3D Orthographic Shaded SVG Preview */}
              <div className="flex flex-col items-center gap-1.5">
                <svg
                  width={PREVIEW_W}
                  height={PREVIEW_H}
                  viewBox={`0 0 ${PREVIEW_W} ${PREVIEW_H}`}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
                    orbitDragRef.current = {
                      x: e.clientX,
                      y: e.clientY,
                      yaw: previewYaw,
                      pitch: previewPitch,
                    };
                  }}
                  onPointerMove={(e) => {
                    const drag = orbitDragRef.current;
                    if (!drag) return;
                    const dx = e.clientX - drag.x;
                    const dy = e.clientY - drag.y;
                    setPreviewYaw(drag.yaw + dx * 0.012);
                    setPreviewPitch(Math.max(-1.25, Math.min(1.25, drag.pitch + dy * 0.012)));
                  }}
                  onPointerUp={() => {
                    orbitDragRef.current = null;
                  }}
                  onPointerCancel={() => {
                    orbitDragRef.current = null;
                  }}
                  className="w-full rounded-lg bg-[#111317] border border-white/[0.10] select-none touch-none cursor-grab active:cursor-grabbing"
                >
                  <ellipse
                    cx={PREVIEW_W * 0.5}
                    cy={PREVIEW_H * 0.84}
                    rx={72}
                    ry={16}
                    fill="rgba(0,0,0,0.42)"
                  />
                  {projectedPolyFaces.map((face) => (
                    <polygon
                      key={face.key}
                      points={face.pointsAttr}
                      fill={face.fill}
                      stroke="rgba(16, 17, 20, 0.42)"
                      strokeWidth={0.85}
                      strokeLinejoin="round"
                    />
                  ))}
                </svg>
                <div className="w-full flex items-center justify-between text-[13px] text-[#9aa3b2]">
                  <span>Тяните превью для вращения</span>
                  <button
                    type="button"
                    onClick={() => setPolyFlatBase((v) => !v)}
                    className={`h-6 px-2.5 rounded text-[13px] border transition-colors duration-150 cursor-pointer ${
                      polyFlatBase
                        ? 'bg-[#272c36] border-[#4d88ff]/45 text-[#f3f5f8]'
                        : 'bg-[#111317] border-white/[0.08] text-[#9aa3b2]'
                    }`}
                  >
                    Плоское дно: {polyFlatBase ? 'Вкл' : 'Выкл'}
                  </button>
                </div>
              </div>

              {/* 3D Polyhedron Controls */}
              <div className="space-y-2.5 pt-2.5 border-t border-white/[0.08]">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#9aa3b2]">Сид</span>
                  <div className="flex items-center gap-1">
                    <EditableNumber
                      value={polySeed}
                      min={1}
                      max={9999}
                      step={1}
                      decimals={0}
                      onChange={(v) => setPolySeed(Math.max(1, Math.round(v)))}
                      ariaLabel="Сид"
                      widthClass="w-14"
                      textClassName="text-[13px] text-[#f3f5f8]"
                    />
                    <button
                      type="button"
                      onClick={() => setPolySeed(1 + Math.floor(Math.random() * 9998))}
                      className="h-6 w-7 rounded bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.10] flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors duration-150 cursor-pointer"
                      title="Случайный сид"
                      aria-label="Случайный сид"
                    >
                      <Shuffle className="w-3.5 h-3.5" strokeWidth={1.6} />
                    </button>
                    <ParamResetButton
                      modified={isParamModified(polySeed, activePolyPresetDef.defaults.seed, 0.5)}
                      onReset={() => setPolySeed(activePolyPresetDef.defaults.seed)}
                      label="Сид"
                      defaultLabel={`${activePolyPresetDef.defaults.seed}`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
                  {[
                    {
                      label: 'Неровность граней',
                      value: polyCragginess,
                      def: activePolyPresetDef.defaults.cragginess,
                      min: 0,
                      max: 0.65,
                      step: 0.01,
                      decimals: 2,
                      suffix: '',
                      set: setPolyCragginess,
                    },
                    {
                      label: 'Детализация',
                      value: polySubdivisions,
                      def: activePolyPresetDef.defaults.subdivisions,
                      min: 0,
                      max: 2,
                      step: 1,
                      decimals: 0,
                      suffix: '',
                      set: (v: number) => setPolySubdivisions(Math.round(v)),
                    },
                    {
                      label: 'Ширина X',
                      value: polyScaleX,
                      def: activePolyPresetDef.defaults.scaleX,
                      min: 0.2,
                      max: 3.0,
                      step: 0.05,
                      decimals: 2,
                      suffix: '',
                      set: setPolyScaleX,
                    },
                    {
                      label: 'Высота Y',
                      value: polyScaleY,
                      def: activePolyPresetDef.defaults.scaleY,
                      min: 0.2,
                      max: 3.0,
                      step: 0.05,
                      decimals: 2,
                      suffix: '',
                      set: setPolyScaleY,
                    },
                    {
                      label: 'Глубина Z',
                      value: polyScaleZ,
                      def: activePolyPresetDef.defaults.scaleZ,
                      min: 0.2,
                      max: 3.0,
                      step: 0.05,
                      decimals: 2,
                      suffix: '',
                      set: setPolyScaleZ,
                    },
                    {
                      label: 'Фаска',
                      value: polyEdgeBevel,
                      def: activePolyPresetDef.defaults.edgeBevel,
                      min: 0,
                      max: 0.15,
                      step: 0.01,
                      decimals: 2,
                      suffix: '',
                      set: setPolyEdgeBevel,
                    },
                    {
                      label: 'Сглаживание',
                      value: polyCreaseAngle,
                      def: activePolyPresetDef.defaults.creaseAngle,
                      min: 0,
                      max: 180,
                      step: 5,
                      decimals: 0,
                      suffix: '°',
                      set: setPolyCreaseAngle,
                    },
                  ].map((ctrl) => {
                    const mod = isParamModified(ctrl.value, ctrl.def, 0.005);
                    const pct = ((ctrl.value - ctrl.min) / (ctrl.max - ctrl.min)) * 100;
                    return (
                      <div key={ctrl.label} className="space-y-1">
                        <div className="flex items-center justify-between text-[13px]">
                          <span className="text-[#9aa3b2] truncate">{ctrl.label}</span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <EditableNumber
                              value={ctrl.value}
                              min={ctrl.min}
                              max={ctrl.max}
                              step={ctrl.step}
                              decimals={ctrl.decimals}
                              suffix={ctrl.suffix}
                              onChange={ctrl.set}
                              ariaLabel={ctrl.label}
                              widthClass="w-12"
                              textClassName="text-[13px] text-[#f3f5f8]"
                            />
                            <ParamResetButton
                              modified={mod}
                              onReset={() => ctrl.set(ctrl.def)}
                              label={ctrl.label}
                              defaultLabel={`${ctrl.def}${ctrl.suffix}`}
                            />
                          </div>
                        </div>
                        <input
                          type="range"
                          min={ctrl.min}
                          max={ctrl.max}
                          step={ctrl.step}
                          value={ctrl.value}
                          style={
                            {
                              '--slider-pct': `${Math.max(0, Math.min(100, pct))}%`,
                            } as React.CSSProperties
                          }
                          onChange={(e) => ctrl.set(parseFloat(e.target.value))}
                          className="studio-slider w-full"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {/* Actions */}
          <div className="flex items-center gap-2 pt-2.5 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() => {
                if (mode === 'polyhedron') {
                  applyPolyPreset(polyPreset);
                  setPreviewYaw(0.62);
                  setPreviewPitch(0.38);
                } else {
                  setPoints(POLYGON_PRESETS[0].points.map(([x, z]) => [x, z]));
                  setDrawingFromScratch(false);
                  setHeight(1.0);
                  setTaperTop(1.0);
                  setSlopeTopX(0);
                  setSlopeTopZ(0);
                  setEdgeBevel(0.03);
                  setCreaseAngle(35);
                  setSelectedIdx(null);
                }
              }}
              className="h-9 px-3 rounded-lg bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] text-[#9aa3b2] hover:text-[#f3f5f8] flex items-center gap-1.5 transition-colors duration-150 cursor-pointer"
              title="Сбросить параметры"
            >
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span>Сброс</span>
            </button>
            <button
              type="button"
              disabled={!canCreate}
              onClick={handleCreate}
              className="flex-1 h-9 rounded-lg bg-[#4d88ff] hover:bg-[#3c78f2] disabled:opacity-40 disabled:cursor-not-allowed text-white text-[14px] font-medium flex items-center justify-center gap-1.5 transition-colors duration-150 cursor-pointer"
            >
              <Plus className="w-4 h-4" strokeWidth={2} />
              <span>Создать объект</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
