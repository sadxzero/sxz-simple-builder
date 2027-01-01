import React, { useState } from 'react';
import { ArrowUpFromLine, ChevronDown, ChevronRight, Plus } from 'lucide-react';
import {
  ARCH_DETAIL_VARIANTS,
  PROFILE_SWEEP_PRESETS,
  type ArchDetailParams,
  type ArchDetailVariant,
  type ChamferBlockParams,
  type MaterialSlotName,
  type PolygonMeshParams,
  type ProfileSweepParams,
  type Vec3,
} from '../../types/blueprint';
import { extrudePolygonTopFace } from '../../engine/geometry/polygonMesh';
import { useStudioStore } from '../../store/studioStore';
import { EditableNumber } from '../EditableNumber';
import { ParamResetButton, isParamModified } from '../ParamResetButton';
import {
  ARCH_DETAIL_VARIANT_LABELS,
  CHAMFER_BLOCK_SLIDERS,
  PROFILE_SWEEP_PRESET_LABELS,
  PROFILE_SWEEP_SLIDERS,
  formatNum,
  type ArchDetailSliderSpec,
  type OutlinerElementItem,
} from './elementSpecs';
import { ScatterParamsEditor } from './ScatterParamsEditor';
import { PlantParamsEditor } from './PlantParamsEditor';

export interface ElementParamsEditorProps {
  selectedElement: OutlinerElementItem;
  patchElementParams: (patch: Record<string, unknown>, opts?: { recordHistory?: boolean }) => void;
  resetElementParamKey: (key: string) => void;
  getArchDetailSliders: (variant: ArchDetailVariant) => ArchDetailSliderSpec[];
}

export const ElementParamsEditor: React.FC<ElementParamsEditorProps> = React.memo(
  ({ selectedElement, patchElementParams, resetElementParamKey, getArchDetailSliders }) => {
    const beginHistoryBatch = useStudioStore((s) => s.beginHistoryBatch);
    const endHistoryBatch = useStudioStore((s) => s.endHistoryBatch);
    const [vertsExpanded, setVertsExpanded] = useState(false);

    return (
      <>
        {/* Direct Sculpt Controls: chamfer_block */}
        {selectedElement.type === 'chamfer_block' &&
          (() => {
            const ep = selectedElement.effectiveParams as unknown as ChamferBlockParams;
            const bp = selectedElement.baseParams as unknown as ChamferBlockParams;
            return (
              <div className="pt-2.5 border-t border-white/[0.08] space-y-2">
                <div className="text-[13px] font-medium text-[#f3f5f8]">
                  Параметры блока со скосом
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1 text-[13px]">
                    <span className="text-[#9aa3b2]">Стиль фаски</span>
                    <select
                      value={ep.bevelStyle ?? 'chamfer'}
                      onChange={(e) => patchElementParams({ bevelStyle: e.target.value })}
                      className="w-full h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff]"
                    >
                      <option value="chamfer" className="bg-[#181b21]">
                        Гранёная (фаска)
                      </option>
                      <option value="smooth" className="bg-[#181b21]">
                        Плавная
                      </option>
                    </select>
                  </label>
                  <label className="space-y-1 text-[13px]">
                    <span className="text-[#9aa3b2]">Ось изгиба</span>
                    <select
                      value={ep.bendAxis ?? 'x'}
                      onChange={(e) => patchElementParams({ bendAxis: e.target.value })}
                      className="w-full h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff]"
                    >
                      <option value="x" className="bg-[#181b21]">
                        Ось X (арка)
                      </option>
                      <option value="y" className="bg-[#181b21]">
                        Ось Y (верт.)
                      </option>
                      <option value="z" className="bg-[#181b21]">
                        Ось Z (проф.)
                      </option>
                    </select>
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                  {CHAMFER_BLOCK_SLIDERS.map((s) => {
                    const val = (ep[s.key] as number | undefined) ?? s.defFallback;
                    const def = (bp[s.key] as number | undefined) ?? s.defFallback;
                    const mod = isParamModified(val, def, 0.002);
                    const pct = ((val - s.min) / (s.max - s.min)) * 100;
                    return (
                      <div key={s.key} className="space-y-1">
                        <div className="flex items-center justify-between text-[13px]">
                          <span className="text-[#9aa3b2] truncate">{s.label}</span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <EditableNumber
                              value={val}
                              min={s.min}
                              max={s.max}
                              step={s.step}
                              decimals={s.decimals}
                              displayScale={s.scale ?? 1}
                              suffix={s.suffix ?? ''}
                              onChange={(nv) => patchElementParams({ [s.key]: nv })}
                              ariaLabel={s.label}
                              widthClass="w-11"
                              textClassName="text-[13px] text-[#f3f5f8]"
                            />
                            <ParamResetButton
                              modified={mod}
                              onReset={() => patchElementParams({ [s.key]: def })}
                              label={s.label}
                              defaultLabel={formatNum(def * (s.scale ?? 1), s.decimals)}
                            />
                          </div>
                        </div>
                        <input
                          type="range"
                          min={s.min}
                          max={s.max}
                          step={s.step}
                          value={val}
                          style={
                            { '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties
                          }
                          onPointerDown={beginHistoryBatch}
                          onPointerUp={endHistoryBatch}
                          onBlur={endHistoryBatch}
                          onChange={(e) =>
                            patchElementParams({ [s.key]: parseFloat(e.target.value) })
                          }
                          className="studio-slider w-full"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

        {/* Direct Sculpt Controls: profile_sweep */}
        {selectedElement.type === 'profile_sweep' &&
          (() => {
            const ep = selectedElement.effectiveParams as unknown as ProfileSweepParams;
            const bp = selectedElement.baseParams as unknown as ProfileSweepParams;
            return (
              <div className="pt-2.5 border-t border-white/[0.08] space-y-2">
                <div className="text-[13px] font-medium text-[#f3f5f8]">Профиль по кривой</div>
                <label className="flex items-center justify-between gap-2 text-[13px]">
                  <span className="text-[#9aa3b2]">Сечение</span>
                  <select
                    value={ep.profilePreset ?? 'bevel_rect'}
                    onChange={(e) => patchElementParams({ profilePreset: e.target.value })}
                    className="h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff] max-w-[165px]"
                  >
                    {PROFILE_SWEEP_PRESETS.map((pr) => (
                      <option key={pr} value={pr} className="bg-[#181b21]">
                        {PROFILE_SWEEP_PRESET_LABELS[pr]}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                  {PROFILE_SWEEP_SLIDERS.map((s) => {
                    const val = (ep[s.key] as number | undefined) ?? s.defFallback;
                    const def = (bp[s.key] as number | undefined) ?? s.defFallback;
                    const mod = isParamModified(val, def, 0.002);
                    const pct = ((val - s.min) / (s.max - s.min)) * 100;
                    return (
                      <div key={s.key} className="space-y-1">
                        <div className="flex items-center justify-between text-[13px]">
                          <span className="text-[#9aa3b2] truncate">{s.label}</span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <EditableNumber
                              value={val}
                              min={s.min}
                              max={s.max}
                              step={s.step}
                              decimals={s.decimals}
                              displayScale={s.scale ?? 1}
                              suffix={s.suffix ?? ''}
                              onChange={(nv) =>
                                patchElementParams({
                                  [s.key]: s.key === 'tubularSegments' ? Math.round(nv) : nv,
                                })
                              }
                              ariaLabel={s.label}
                              widthClass="w-11"
                              textClassName="text-[13px] text-[#f3f5f8]"
                            />
                            <ParamResetButton
                              modified={mod}
                              onReset={() => patchElementParams({ [s.key]: def })}
                              label={s.label}
                              defaultLabel={formatNum(def * (s.scale ?? 1), s.decimals)}
                            />
                          </div>
                        </div>
                        <input
                          type="range"
                          min={s.min}
                          max={s.max}
                          step={s.step}
                          value={val}
                          style={
                            { '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties
                          }
                          onPointerDown={beginHistoryBatch}
                          onPointerUp={endHistoryBatch}
                          onBlur={endHistoryBatch}
                          onChange={(e) =>
                            patchElementParams({
                              [s.key]:
                                s.key === 'tubularSegments'
                                  ? Math.round(parseFloat(e.target.value))
                                  : parseFloat(e.target.value),
                            })
                          }
                          className="studio-slider w-full"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

        {/* Direct Sculpt Controls: arch_detail */}
        {selectedElement.type === 'arch_detail' &&
          (() => {
            const ep = selectedElement.effectiveParams as unknown as ArchDetailParams;
            const bp = selectedElement.baseParams as unknown as ArchDetailParams;
            const variant = (ep.variant ?? 'corbel') as ArchDetailVariant;
            const sliders = getArchDetailSliders(variant);
            return (
              <div className="pt-2.5 border-t border-white/[0.08] space-y-2">
                <div className="text-[13px] font-medium text-[#f3f5f8]">Архитектурная деталь</div>
                <label className="flex items-center justify-between gap-2 text-[13px]">
                  <span className="text-[#9aa3b2]">Вариант</span>
                  <select
                    value={variant}
                    onChange={(e) => patchElementParams({ variant: e.target.value })}
                    className="h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff] max-w-[165px]"
                  >
                    {ARCH_DETAIL_VARIANTS.map((v) => (
                      <option key={v} value={v} className="bg-[#181b21]">
                        {ARCH_DETAIL_VARIANT_LABELS[v]}
                      </option>
                    ))}
                  </select>
                </label>
                {variant === 'wall_lantern' && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ep.glowing !== false}
                    onClick={() => patchElementParams({ glowing: !(ep.glowing !== false) })}
                    className="w-full flex items-center justify-between h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] cursor-pointer"
                  >
                    <span>Свечение фонаря (Bloom)</span>
                    <span
                      className={`w-7 h-4 rounded-full p-0.5 transition-colors flex items-center ${
                        ep.glowing !== false
                          ? 'bg-[#4d88ff] justify-end'
                          : 'bg-[#2a2d36] justify-start'
                      }`}
                    >
                      <span className="w-3 h-3 rounded-full bg-white" />
                    </span>
                  </button>
                )}
                <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                  {sliders.map((s) => {
                    const val = (ep[s.key] as number | undefined) ?? s.defFallback;
                    const def = (bp[s.key] as number | undefined) ?? s.defFallback;
                    const mod = isParamModified(val, def, 0.002);
                    const pct = ((val - s.min) / (s.max - s.min)) * 100;
                    return (
                      <div key={s.key} className="space-y-1">
                        <div className="flex items-center justify-between text-[13px]">
                          <span className="text-[#9aa3b2] truncate">{s.label}</span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <EditableNumber
                              value={val}
                              min={s.min}
                              max={s.max}
                              step={s.step}
                              decimals={s.decimals}
                              onChange={(nv) =>
                                patchElementParams({
                                  [s.key]:
                                    s.key === 'count' || s.key === 'seed' ? Math.round(nv) : nv,
                                })
                              }
                              ariaLabel={s.label}
                              widthClass="w-11"
                              textClassName="text-[13px] text-[#f3f5f8]"
                            />
                            <ParamResetButton
                              modified={mod}
                              onReset={() => patchElementParams({ [s.key]: def })}
                              label={s.label}
                              defaultLabel={formatNum(def, s.decimals)}
                            />
                          </div>
                        </div>
                        <input
                          type="range"
                          min={s.min}
                          max={s.max}
                          step={s.step}
                          value={val}
                          style={
                            { '--slider-pct': `${Math.max(0, Math.min(100, pct))}%` } as React.CSSProperties
                          }
                          onPointerDown={beginHistoryBatch}
                          onPointerUp={endHistoryBatch}
                          onBlur={endHistoryBatch}
                          onChange={(e) =>
                            patchElementParams({
                              [s.key]:
                                s.key === 'count' || s.key === 'seed'
                                  ? Math.round(parseFloat(e.target.value))
                                  : parseFloat(e.target.value),
                            })
                          }
                          className="studio-slider w-full"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

        {/* Direct Polygon & Vertex Editing: polygon_mesh */}
        {selectedElement.type === 'polygon_mesh' &&
          (() => {
            const ep = selectedElement.effectiveParams as unknown as PolygonMeshParams;
            const bp = selectedElement.baseParams as unknown as PolygonMeshParams;
            const verts = Array.isArray(ep.vertices) ? ep.vertices : [];
            const faces = Array.isArray(ep.faces) ? ep.faces : [];
            const creaseVal = ep.creaseAngle ?? 35;
            const creaseDef = bp.creaseAngle ?? 35;
            const bevelVal = ep.edgeBevel ?? 0;
            const bevelDef = bp.edgeBevel ?? 0;

            const handleExtrudeTop = () => {
              const next = extrudePolygonTopFace(ep, 0.35, 0.92);
              patchElementParams({
                vertices: next.vertices,
                faces: next.faces,
                ...(next.faceSlots ? { faceSlots: next.faceSlots } : {}),
              });
            };

            const handleAddApexVertexAndFaces = () => {
              if (verts.length < 3 || faces.length < 1) return;
              let topIdx = 0;
              let maxAvgY = -Infinity;
              for (let f = 0; f < faces.length; f++) {
                const fl = faces[f];
                if (fl.length < 3) continue;
                const avgY = fl.reduce((s, vi) => s + (verts[vi]?.[1] ?? 0), 0) / fl.length;
                if (avgY > maxAvgY) {
                  maxAvgY = avgY;
                  topIdx = f;
                }
              }
              const topFace = faces[topIdx];
              const cx = topFace.reduce((s, vi) => s + (verts[vi]?.[0] ?? 0), 0) / topFace.length;
              const cz = topFace.reduce((s, vi) => s + (verts[vi]?.[2] ?? 0), 0) / topFace.length;
              const apexIdx = verts.length;
              const nextVerts: Vec3[] = [
                ...verts.map((v) => [v[0], v[1], v[2]] as Vec3),
                [
                  Number(cx.toFixed(4)),
                  Number((maxAvgY + 0.35).toFixed(4)),
                  Number(cz.toFixed(4)),
                ],
              ];
              const nextFaces = faces.filter((_, idx) => idx !== topIdx).map((f) => [...f]);
              let nextFaceSlots: MaterialSlotName[] | undefined;
              if (Array.isArray(ep.faceSlots)) {
                const apexSlot = ep.faceSlots[topIdx] ?? selectedElement.materialSlot ?? 'wall';
                nextFaceSlots = ep.faceSlots.filter((_, idx) => idx !== topIdx);
                for (let i = 0; i < topFace.length; i++) {
                  nextFaceSlots.push(apexSlot);
                }
              }
              for (let i = 0; i < topFace.length; i++) {
                const j = (i + 1) % topFace.length;
                nextFaces.push([topFace[i], topFace[j], apexIdx]);
              }
              patchElementParams({
                vertices: nextVerts,
                faces: nextFaces,
                ...(nextFaceSlots ? { faceSlots: nextFaceSlots } : {}),
              });
            };

            const updateVertexCoord = (vIdx: number, axis: 0 | 1 | 2, val: number) => {
              const nextVerts = verts.map((v, idx) => {
                if (idx !== vIdx) return [v[0], v[1], v[2]] as Vec3;
                const copy: Vec3 = [v[0], v[1], v[2]];
                copy[axis] = val;
                return copy;
              });
              patchElementParams({ vertices: nextVerts });
            };

            return (
              <div className="pt-2.5 border-t border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-[#f3f5f8]">Полигоны и вершины</span>
                  <span className="text-[13px] tabular-nums text-[#9aa3b2]">
                    {verts.length} верш. · {faces.length} гран.
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#9aa3b2] truncate">Сглаживание</span>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <EditableNumber
                          value={creaseVal}
                          min={0}
                          max={180}
                          step={5}
                          decimals={0}
                          suffix="°"
                          onChange={(nv) => patchElementParams({ creaseAngle: nv })}
                          ariaLabel="Угол сглаживания"
                          widthClass="w-11"
                          textClassName="text-[13px] text-[#f3f5f8]"
                        />
                        <ParamResetButton
                          modified={isParamModified(creaseVal, creaseDef, 0.5)}
                          onReset={() => patchElementParams({ creaseAngle: creaseDef })}
                          label="Угол сглаживания"
                          defaultLabel={`${creaseDef}°`}
                        />
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={180}
                      step={5}
                      value={creaseVal}
                      style={{ '--slider-pct': `${(creaseVal / 180) * 100}%` } as React.CSSProperties}
                      onPointerDown={beginHistoryBatch}
                      onPointerUp={endHistoryBatch}
                      onBlur={endHistoryBatch}
                      onChange={(e) =>
                        patchElementParams({ creaseAngle: parseFloat(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-[#9aa3b2] truncate">Фаска рёбер</span>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <EditableNumber
                          value={bevelVal}
                          min={0}
                          max={0.2}
                          step={0.01}
                          decimals={2}
                          onChange={(nv) => patchElementParams({ edgeBevel: nv })}
                          ariaLabel="Фаска рёбер"
                          widthClass="w-11"
                          textClassName="text-[13px] text-[#f3f5f8]"
                        />
                        <ParamResetButton
                          modified={isParamModified(bevelVal, bevelDef, 0.002)}
                          onReset={() => patchElementParams({ edgeBevel: bevelDef })}
                          label="Фаска рёбер"
                          defaultLabel={bevelDef.toFixed(2)}
                        />
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.2}
                      step={0.01}
                      value={bevelVal}
                      style={{ '--slider-pct': `${(bevelVal / 0.2) * 100}%` } as React.CSSProperties}
                      onPointerDown={beginHistoryBatch}
                      onPointerUp={endHistoryBatch}
                      onBlur={endHistoryBatch}
                      onChange={(e) =>
                        patchElementParams({ edgeBevel: parseFloat(e.target.value) })
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                </div>

                {/* Direct topology actions */}
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={handleExtrudeTop}
                    className="h-7 px-2 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] font-medium text-[#dce4f5] flex items-center justify-center gap-1 transition-colors cursor-pointer"
                    title="Выдавить верхнюю грань вверх"
                  >
                    <ArrowUpFromLine className="w-3 h-3 text-[#4d88ff] shrink-0" strokeWidth={1.6} />
                    <span className="truncate">Экструд верха</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleAddApexVertexAndFaces}
                    className="h-7 px-2 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] font-medium text-[#dce4f5] flex items-center justify-center gap-1 transition-colors cursor-pointer"
                    title="Добавить вершину-пик и грани над верхней гранью"
                  >
                    <Plus className="w-3 h-3 text-[#4d88ff] shrink-0" strokeWidth={1.8} />
                    <span className="truncate">Вершина / грань</span>
                  </button>
                </div>

                {/* Collapsible vertex coordinate table */}
                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => setVertsExpanded((v) => !v)}
                    className="w-full flex items-center justify-between text-[13px] text-[#9aa3b2] hover:text-[#f3f5f8] cursor-pointer"
                  >
                    <span className="flex items-center gap-1">
                      {vertsExpanded ? (
                        <ChevronDown className="w-3 h-3" strokeWidth={1.6} />
                      ) : (
                        <ChevronRight className="w-3 h-3" strokeWidth={1.6} />
                      )}
                      <span>Координаты вершин ({verts.length})</span>
                    </span>
                  </button>
                  {vertsExpanded && (
                    <div className="max-h-[150px] overflow-y-auto space-y-1 pr-0.5">
                      {verts.slice(0, 48).map((v, idx) => (
                        <div
                          key={idx}
                          className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#111317] border border-white/[0.06] text-[13px]"
                        >
                          <span className="w-6 tabular-nums text-[#9aa3b2] shrink-0">V{idx}</span>
                          <span className="text-[#c97078] tabular-nums">X</span>
                          <EditableNumber
                            value={v[0]}
                            min={-12}
                            max={12}
                            step={0.05}
                            decimals={2}
                            onChange={(nx) => updateVertexCoord(idx, 0, nx)}
                            ariaLabel={`Вершина ${idx} X`}
                            widthClass="w-11"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <span className="text-[#62a87c] tabular-nums">Y</span>
                          <EditableNumber
                            value={v[1]}
                            min={-12}
                            max={12}
                            step={0.05}
                            decimals={2}
                            onChange={(ny) => updateVertexCoord(idx, 1, ny)}
                            ariaLabel={`Вершина ${idx} Y`}
                            widthClass="w-11"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                          <span className="text-[#6694d4] tabular-nums">Z</span>
                          <EditableNumber
                            value={v[2]}
                            min={-12}
                            max={12}
                            step={0.05}
                            decimals={2}
                            onChange={(nz) => updateVertexCoord(idx, 2, nz)}
                            ariaLabel={`Вершина ${idx} Z`}
                            widthClass="w-11"
                            textClassName="text-[13px] text-[#f3f5f8]"
                          />
                        </div>
                      ))}
                      {verts.length > 48 && (
                        <div className="text-[13px] text-[#9aa3b2] text-center py-0.5">
                          Показаны первые 48 из {verts.length} вершин
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

        {/* Procedural scatter & organic plant parametric controls */}
        <ScatterParamsEditor
          selectedElement={selectedElement}
          patchElementParams={patchElementParams}
          resetElementParamKey={resetElementParamKey}
        />
        <PlantParamsEditor
          selectedElement={selectedElement}
          patchElementParams={patchElementParams}
          resetElementParamKey={resetElementParamKey}
        />
      </>
    );
  },
);
