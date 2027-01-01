import React, { useEffect, useRef, useState } from 'react';
import { Folder, Layers, Palette, RotateCcw, Ungroup } from 'lucide-react';
import {
  MATERIAL_SLOT_NAMES,
  type ElementGroup,
  type MaterialSlotName,
  type Vec3,
} from '../../types/blueprint';
import { isCategoryGroupId } from '../../engine/groupTransform';
import { useStudioStore } from '../../store/studioStore';
import { isParamModified } from '../ParamResetButton';
import { DEG_TO_RAD, RAD_TO_DEG, formatNum } from './elementSpecs';
import { Vec3Row } from './Vec3Row';

export interface GroupInspectorProps {
  group: ElementGroup;
  totalMemberCount: number;
  parentGroup?: ElementGroup | null;
  primaryMaterial: { slot: MaterialSlotName | null; label: string; swatch: string; mixed: boolean };
  getSlotLabel: (slot: MaterialSlotName) => string;
}

export const GroupInspector: React.FC<GroupInspectorProps> = React.memo(
  ({ group, totalMemberCount, parentGroup, primaryMaterial, getSlotLabel }) => {
    const renameGroup = useStudioStore((s) => s.renameGroup);
    const setGroupEffectiveTransform = useStudioStore((s) => s.setGroupEffectiveTransform);
    const resetGroupTransform = useStudioStore((s) => s.resetGroupTransform);
    const resetGroupTransformAxis = useStudioStore((s) => s.resetGroupTransformAxis);
    const setGroupMaterialSlot = useStudioStore((s) => s.setGroupMaterialSlot);
    const ungroup = useStudioStore((s) => s.ungroup);
    const setActiveTab = useStudioStore((s) => s.setActiveTab);
    const setSelectedGroup = useStudioStore((s) => s.setSelectedGroup);

    const isCategory = group.source === 'category' || isCategoryGroupId(group.id);
    const kindLabel = isCategory ? 'Категория' : group.parentGroupId ? 'Подгруппа' : 'Группа';

    const [nameDraft, setNameDraft] = useState(group.name);
    const nameCancelRef = useRef(false);
    useEffect(() => {
      setNameDraft(group.name);
    }, [group.id, group.name]);

    const posDelta = group.positionDelta ?? [0, 0, 0];
    const rotDelta = group.rotationDelta ?? [0, 0, 0];
    const sclMult = group.scaleMult ?? [1, 1, 1];
    const effPos: Vec3 = [
      group.pivot[0] + posDelta[0],
      group.pivot[1] + posDelta[1],
      group.pivot[2] + posDelta[2],
    ];

    const posModified: [boolean, boolean, boolean] = [
      isParamModified(posDelta[0], 0, 1e-3),
      isParamModified(posDelta[1], 0, 1e-3),
      isParamModified(posDelta[2], 0, 1e-3),
    ];
    const rotModified: [boolean, boolean, boolean] = [
      isParamModified(rotDelta[0], 0, 1e-3),
      isParamModified(rotDelta[1], 0, 1e-3),
      isParamModified(rotDelta[2], 0, 1e-3),
    ];
    const scaleModified: [boolean, boolean, boolean] = [
      isParamModified(sclMult[0], 1, 1e-3),
      isParamModified(sclMult[1], 1, 1e-3),
      isParamModified(sclMult[2], 1, 1e-3),
    ];
    const anyTransformModified =
      posModified.some(Boolean) || rotModified.some(Boolean) || scaleModified.some(Boolean);

    return (
      <div className="border-t border-white/[0.08] bg-[#181b21] p-3 space-y-3 shrink-0 max-h-[54%] overflow-y-auto">
        {parentGroup && (
          <button
            type="button"
            onClick={() => setSelectedGroup(parentGroup.id)}
            className="w-full flex items-center justify-between gap-2 h-6 px-2 rounded-md bg-[#4d88ff]/[0.10] hover:bg-[#4d88ff]/[0.16] border border-[#4d88ff]/25 text-[13px] text-[#a6c4fa] transition-colors cursor-pointer"
            title="Выбрать родительскую группу целиком"
          >
            <span className="flex items-center gap-1.5 truncate">
              <Folder className="w-3 h-3 shrink-0" strokeWidth={1.6} />
              <span className="truncate">Внутри «{parentGroup.name}»</span>
            </span>
            <span className="shrink-0 font-medium text-[#dce8ff]">Родитель</span>
          </button>
        )}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              {isCategory ? (
                <Folder className="w-3.5 h-3.5 text-[#4d88ff] shrink-0" strokeWidth={1.6} />
              ) : (
                <Layers className="w-3.5 h-3.5 text-[#4d88ff] shrink-0" strokeWidth={1.6} />
              )}
              <input
                type="text"
                value={nameDraft}
                onFocus={() => {
                  nameCancelRef.current = false;
                }}
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={() => {
                  if (nameCancelRef.current) {
                    nameCancelRef.current = false;
                    setNameDraft(group.name);
                    return;
                  }
                  if (nameDraft.trim()) renameGroup(group.id, nameDraft);
                  else setNameDraft(group.name);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (nameDraft.trim()) renameGroup(group.id, nameDraft);
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    nameCancelRef.current = true;
                    setNameDraft(group.name);
                    e.currentTarget.blur();
                  }
                }}
                aria-label="Название группы"
                className="w-full min-w-0 bg-transparent text-[13px] font-medium text-[#f3f5f8] border-b border-transparent focus:border-[#4d88ff] outline-none pb-0.5"
              />
            </div>
            <div className="flex items-center gap-1.5 mt-0.5 text-[13px] tabular-nums text-[#9aa3b2]">
              <span className="text-[#9aa3b2]">{kindLabel}</span>
              <span>·</span>
              <span>{totalMemberCount} эл.</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1 text-[#f3f5f8] font-sans truncate">
                <span
                  className="w-2 h-2 rounded-full ring-1 ring-inset ring-white/25 shrink-0"
                  style={{ backgroundColor: primaryMaterial.swatch }}
                />
                <span className="truncate">{primaryMaterial.label}</span>
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('materials')}
              className="flex items-center gap-1.5 h-7 px-2 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] text-[13px] font-medium text-[#f3f5f8] transition-colors cursor-pointer"
              title="Общий материал для всей группы"
            >
              <Palette className="w-3.5 h-3.5 text-[#9aa3b2]" strokeWidth={1.5} />
              <span>Материал</span>
            </button>
            {!isCategory && (
              <button
                type="button"
                onClick={() => ungroup(group.id)}
                className="h-7 w-7 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors cursor-pointer"
                title="Разгруппировать (Ctrl+Shift+G)"
                aria-label="Разгруппировать"
              >
                <Ungroup className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            )}
          </div>
        </div>

        {/* Group material slot badge + reassignment */}
        <label className="flex items-center justify-between gap-2 text-[13px]">
          <span className="flex items-center gap-1.5 text-[#9aa3b2] shrink-0">
            <span
              className="w-2.5 h-2.5 rounded-[3px] ring-1 ring-inset ring-white/25 shrink-0"
              style={{ backgroundColor: primaryMaterial.swatch }}
            />
            <span>Материал группы</span>
          </span>
          <select
            value={primaryMaterial.mixed ? '' : (primaryMaterial.slot ?? '')}
            onChange={(e) => {
              const next = e.target.value as MaterialSlotName;
              if (next) setGroupMaterialSlot(group.id, next);
            }}
            className="h-7 px-2 rounded-md bg-[#111317] border border-white/[0.08] text-[13px] text-[#f3f5f8] outline-none focus:border-[#4d88ff] max-w-[160px]"
            aria-label="Назначить материал группе"
          >
            {primaryMaterial.mixed && (
              <option value="" className="bg-[#181b21] text-[#9aa3b2]">
                Смешанные…
              </option>
            )}
            {MATERIAL_SLOT_NAMES.map((slot) => (
              <option key={slot} value={slot} className="bg-[#181b21] text-[#f3f5f8]">
                {getSlotLabel(slot)}
              </option>
            ))}
          </select>
        </label>

        <div className="space-y-2.5 pt-2.5 border-t border-white/[0.08]">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[#f3f5f8]">Трансформация группы</span>
            <button
              type="button"
              disabled={!anyTransformModified}
              onClick={() => resetGroupTransform(group.id)}
              className="flex items-center gap-1 text-[13px] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer"
              title="Сбросить смещение, поворот и масштаб группы"
            >
              <RotateCcw className="w-3 h-3" strokeWidth={1.6} />
              <span>Сбросить</span>
            </button>
          </div>

          <Vec3Row
            label="Позиция"
            unit="кл."
            values={effPos}
            nudgeStep={0.05}
            decimals={3}
            axisModified={posModified}
            axisDefaultLabels={[
              formatNum(group.pivot[0], 2),
              formatNum(group.pivot[1], 2),
              formatNum(group.pivot[2], 2),
            ]}
            paramPrefix="group.position"
            onChange={(position) => setGroupEffectiveTransform(group.id, { position })}
            onResetAxis={(axis) => resetGroupTransformAxis(group.id, 'positionDelta', axis)}
          />

          <Vec3Row
            label="Поворот"
            unit="°"
            values={[
              rotDelta[0] * RAD_TO_DEG,
              rotDelta[1] * RAD_TO_DEG,
              rotDelta[2] * RAD_TO_DEG,
            ]}
            nudgeStep={1}
            decimals={2}
            axisModified={rotModified}
            axisDefaultLabels={['0°', '0°', '0°']}
            paramPrefix="group.rotation"
            onChange={(deg) =>
              setGroupEffectiveTransform(group.id, {
                rotation: [deg[0] * DEG_TO_RAD, deg[1] * DEG_TO_RAD, deg[2] * DEG_TO_RAD],
              })
            }
            onResetAxis={(axis) => resetGroupTransformAxis(group.id, 'rotationDelta', axis)}
          />

          <Vec3Row
            label="Масштаб"
            unit="×"
            values={sclMult}
            nudgeStep={0.05}
            decimals={3}
            axisModified={scaleModified}
            axisDefaultLabels={['1', '1', '1']}
            paramPrefix="group.scale"
            onChange={(scale) => setGroupEffectiveTransform(group.id, { scale })}
            onResetAxis={(axis) => resetGroupTransformAxis(group.id, 'scaleMult', axis)}
          />
        </div>
      </div>
    );
  },
);
