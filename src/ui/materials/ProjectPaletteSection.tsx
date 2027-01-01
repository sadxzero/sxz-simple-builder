import React from 'react';
import { Check, Pencil, Sparkles, Sun, Waves } from 'lucide-react';
import {
  DEFAULT_PALETTE,
  type BuildingBlueprint,
  type MaterialSlotName,
  type StudioState,
} from '../../types/blueprint';
import { ParamResetButton } from '../ParamResetButton';
import type {
  MaterialEditScope,
  ProjectShaderPaletteItem,
} from './materialHelpers';

interface PaletteSlotRowProps {
  slot: MaterialSlotName;
  label: string;
  swatch: string;
  count: number;
  isModified: boolean;
  isActive: boolean;
  onSelect: (slot: MaterialSlotName) => void;
  onHover: (slot: MaterialSlotName | null) => void;
  onDoubleClick?: (slot: MaterialSlotName) => void;
}

const PaletteSlotRow: React.FC<PaletteSlotRowProps> = React.memo(
  ({ slot, label, swatch, count, isModified, isActive, onSelect, onHover, onDoubleClick }) => (
    <button
      type="button"
      onClick={() => onSelect(slot)}
      onMouseEnter={() => onHover(slot)}
      onMouseLeave={() => onHover(null)}
      onDoubleClick={() => onDoubleClick?.(slot)}
      className={`flex items-center justify-between gap-2 h-8 px-2.5 rounded-lg text-[13px] transition-colors duration-150 cursor-pointer ${
        isActive
          ? 'bg-[#272c36] text-[#f3f5f8] ring-1 ring-inset ring-[#4d88ff]/45'
          : 'text-[#9aa3b2] hover:bg-[#1f232b] hover:text-[#f3f5f8]'
      }`}
      title={`${label} (${slot}), ${count} эл., двойной клик для переименования`}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span
          className="w-3.5 h-3.5 rounded-[4px] ring-1 ring-inset ring-white/20 shrink-0"
          style={{ backgroundColor: swatch }}
        />
        <span className={`truncate ${isModified ? 'font-medium text-[#f3f5f8]' : ''}`}>{label}</span>
      </span>
      <span className="text-[13px] tabular-nums text-[#9aa3b2] min-w-[16px] text-right shrink-0">
        {count}
      </span>
    </button>
  ),
);

const PaletteShaderRow: React.FC<{
  item: ProjectShaderPaletteItem;
  isActive: boolean;
  onSelect: (elementId: string) => void;
  onHoverClearSlot: () => void;
}> = React.memo(({ item, isActive, onSelect, onHoverClearSlot }) => {
  const Icon =
    item.type === 'water_surface'
      ? Waves
      : item.type === 'light_glow'
        ? Sun
        : Sparkles;
  const iconColor =
    item.type === 'water_surface'
      ? 'text-[#52e1ff]'
      : item.type === 'light_glow'
        ? 'text-[#ffbe55]'
        : item.type === 'particle_vfx'
          ? 'text-[#ffd966]'
          : 'text-[#58c4ff]';

  return (
    <button
      type="button"
      onClick={() => onSelect(item.id)}
      onMouseEnter={onHoverClearSlot}
      className={`flex items-center justify-between gap-2 h-8 px-2.5 rounded-lg text-[13px] transition-colors duration-150 cursor-pointer ${
        isActive
          ? 'bg-[#272c36] text-[#f3f5f8] ring-1 ring-inset ring-[#4d88ff]/45'
          : 'text-[#9aa3b2] hover:bg-[#1f232b] hover:text-[#f3f5f8]'
      }`}
      title={`${item.name} · ${item.typeBadge}`}
    >
      <span className="flex items-center gap-1.5 min-w-0">
        <span
          className="w-3.5 h-3.5 rounded-full ring-1 ring-inset ring-white/25 shrink-0"
          style={{ backgroundColor: item.swatch }}
        />
        <Icon className={`w-3.5 h-3.5 shrink-0 ${iconColor}`} strokeWidth={1.7} />
        <span className={`truncate ${item.isModified ? 'font-medium text-[#f3f5f8]' : ''}`}>
          {item.name}
        </span>
      </span>
      <span className="text-[13px] text-[#9aa3b2] truncate max-w-[68px] shrink-0">
        {item.typeBadge}
      </span>
    </button>
  );
});

export interface ProjectPaletteSectionProps {
  effectiveScope: MaterialEditScope;
  sceneSlotCount: number;
  usedMaterialSlots: readonly MaterialSlotName[];
  materialSlotCounts: Partial<Record<MaterialSlotName, number>>;
  materialOverrides: StudioState['materialOverrides'];
  blueprintPalette: BuildingBlueprint['palette'];
  studioMaterialLabels: StudioState['materialLabels'] | undefined;
  activeSlot: MaterialSlotName;
  activeSlotLabel: string;
  activeSlotDefaultLabel: string;
  activeSlotRenamed: boolean;
  editingSlotLabel: boolean;
  slotLabelDraft: string;
  projectShaderItems: readonly ProjectShaderPaletteItem[];
  activeShaderElementId: string | null;
  getSlotLabel: (slot: MaterialSlotName) => string;
  onSelectSceneScope: () => void;
  onSelectSlot: (slot: MaterialSlotName) => void;
  onHoverSlot: (slot: MaterialSlotName | null) => void;
  onStartRenameSlot: (slot: MaterialSlotName) => void;
  onChangeSlotLabelDraft: (value: string) => void;
  onCommitSlotRename: () => void;
  onCancelSlotRename: () => void;
  onResetSlotLabel: (slot: MaterialSlotName) => void;
  onSelectShaderItem: (elementId: string) => void;
  onClearHoverSlot: () => void;
}

export const ProjectPaletteSection: React.FC<ProjectPaletteSectionProps> = React.memo(
  ({
    effectiveScope,
    sceneSlotCount,
    usedMaterialSlots,
    materialSlotCounts,
    materialOverrides,
    blueprintPalette,
    studioMaterialLabels,
    activeSlot,
    activeSlotLabel,
    activeSlotDefaultLabel,
    activeSlotRenamed,
    editingSlotLabel,
    slotLabelDraft,
    projectShaderItems,
    activeShaderElementId,
    getSlotLabel,
    onSelectSceneScope,
    onSelectSlot,
    onHoverSlot,
    onStartRenameSlot,
    onChangeSlotLabelDraft,
    onCommitSlotRename,
    onCancelSlotRename,
    onResetSlotLabel,
    onSelectShaderItem,
    onClearHoverSlot,
  }) => (
    <section className="p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-[#f3f5f8]">
          Палитра материалов
        </h2>
        <button
          type="button"
          onClick={onSelectSceneScope}
          className={`text-[13px] font-medium tabular-nums transition-colors duration-150 cursor-pointer ${
            effectiveScope === 'scene'
              ? 'text-[#4d88ff]'
              : 'text-[#9aa3b2] hover:text-[#f3f5f8]'
          }`}
          title="Редактировать все материалы сцены одновременно"
        >
          Выбрать всю сцену ({sceneSlotCount})
        </button>
      </div>

      {usedMaterialSlots.length === 0 && projectShaderItems.length === 0 ? (
        <div className="py-3 text-center text-[13px] text-[#9aa3b2]">
          На сцене нет видимых материалов
        </div>
      ) : (
        <>
          {usedMaterialSlots.length > 0 && (
            <div className="grid grid-cols-2 gap-1">
              {usedMaterialSlots.map((slot) => {
                const slotOv = materialOverrides[slot];
                const swatch =
                  slotOv?.colorLayer?.color ??
                  slotOv?.color ??
                  blueprintPalette[slot] ??
                  DEFAULT_PALETTE[slot];
                const isModified = Boolean(slotOv || studioMaterialLabels?.[slot]);
                return (
                  <PaletteSlotRow
                    key={slot}
                    slot={slot}
                    label={getSlotLabel(slot)}
                    swatch={swatch}
                    count={materialSlotCounts[slot] ?? 0}
                    isModified={isModified}
                    isActive={effectiveScope === 'slot' && slot === activeSlot}
                    onSelect={onSelectSlot}
                    onHover={onHoverSlot}
                    onDoubleClick={onStartRenameSlot}
                  />
                );
              })}
            </div>
          )}

          {projectShaderItems.length > 0 && (
            <div className="pt-2.5 border-t border-white/[0.08] space-y-2">
              <div className="flex items-center justify-between text-[13px] text-[#9aa3b2]">
                <span className="font-medium">Свет и вода</span>
                <span className="tabular-nums">{projectShaderItems.length}</span>
              </div>
              <div className="grid grid-cols-2 gap-1">
                {projectShaderItems.map((item) => (
                  <PaletteShaderRow
                    key={item.id}
                    item={item}
                    isActive={activeShaderElementId === item.id}
                    onSelect={onSelectShaderItem}
                    onHoverClearSlot={onClearHoverSlot}
                  />
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Per-building material slot display name editor */}
      {effectiveScope === 'slot' && usedMaterialSlots.length > 0 && (
        <div className="pt-2.5 border-t border-white/[0.08] flex items-center justify-between gap-2">
          {editingSlotLabel ? (
            <div className="flex-1 flex items-center gap-1.5 min-w-0">
              <input
                type="text"
                autoFocus
                value={slotLabelDraft}
                onChange={(e) => onChangeSlotLabelDraft(e.target.value)}
                onBlur={onCommitSlotRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onCommitSlotRename();
                  else if (e.key === 'Escape') onCancelSlotRename();
                }}
                placeholder={activeSlotDefaultLabel}
                aria-label="Название материала"
                className="flex-1 min-w-0 h-8 px-2.5 rounded-md bg-[#111317] border border-[#4d88ff] text-[13px] text-[#f3f5f8] outline-none"
              />
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onCommitSlotRename();
                }}
                className="h-8 w-8 rounded-md bg-[#272c36] flex items-center justify-center text-[#4d88ff] hover:text-[#8eb5ff] cursor-pointer"
                aria-label="Сохранить название материала"
              >
                <Check className="w-4 h-4" strokeWidth={1.8} />
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onStartRenameSlot(activeSlot)}
                className="flex-1 min-w-0 flex items-center gap-1.5 text-left group cursor-pointer"
                title="Переименовать этот слот материала для текущего здания"
              >
                <span className="text-[14px] font-medium text-[#f3f5f8] truncate group-hover:text-[#4d88ff] transition-colors duration-150">
                  {activeSlotLabel}
                </span>
                <Pencil
                  className="w-3.5 h-3.5 text-[#9aa3b2] group-hover:text-[#f3f5f8] shrink-0"
                  strokeWidth={1.6}
                />
              </button>
              <div className="flex items-center gap-1.5 shrink-0">
                <ParamResetButton
                  modified={activeSlotRenamed}
                  onReset={() => onResetSlotLabel(activeSlot)}
                  label="Название материала"
                  defaultLabel={activeSlotDefaultLabel}
                  paramId={`materialLabel.${activeSlot}`}
                />
                <span className="text-[13px] text-[#9aa3b2]">{activeSlot}</span>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  ),
);
