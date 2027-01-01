import React from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  Layers,
  Pencil,
  Pentagon,
  Search,
  Trash2,
  Trees,
  Ungroup,
  X,
} from 'lucide-react';
import type { ElementCategory, ElementGroup } from '../../types/blueprint';
import { isElementVisibleAtDetail } from '../../engine/DetailResolver';
import { QuickAddMenu } from '../QuickAddMenu';
import { PolygonEditorPanel } from '../PolygonEditorPanel';
import {
  CATEGORY_META,
  type GroupTreeNode,
  type OutlinerElementItem,
} from './elementSpecs';

interface OutlinerRowProps {
  id: string;
  name: string;
  category: ElementCategory;
  materialLabel: string;
  materialSwatch: string;
  minDetail: number;
  isSelected: boolean;
  isGroupHighlighted?: boolean;
  isHovered: boolean;
  isHidden: boolean;
  visibleByDetail: boolean;
  indented?: boolean;
  onSelect: (id: string, modifiers: { shiftKey: boolean; ctrlKey: boolean }) => void;
  onHover: (id: string | null) => void;
  onToggleVisibility: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
}

const OutlinerRow: React.FC<OutlinerRowProps> = React.memo(
  ({
    id,
    name,
    category,
    materialLabel,
    materialSwatch,
    minDetail,
    isSelected,
    isGroupHighlighted = false,
    isHovered,
    isHidden,
    visibleByDetail,
    indented = false,
    onSelect,
    onHover,
    onToggleVisibility,
    onDuplicate,
    onDelete,
  }) => {
    const catMeta = CATEGORY_META[category];
    const showActions = isSelected || isHovered || isHidden;

    return (
      <div
        onClick={(e) => {
          const ctrlKey = e.ctrlKey || e.metaKey;
          if (e.shiftKey || ctrlKey) e.preventDefault();
          onSelect(id, { shiftKey: e.shiftKey, ctrlKey });
        }}
        onMouseEnter={() => onHover(id)}
        onMouseLeave={() => onHover(null)}
        className={`flex items-center gap-2 h-8 ${indented ? 'pl-4 pr-2' : 'px-2'} rounded-lg text-[13px] cursor-pointer select-none transition-colors ${
          isSelected
            ? 'bg-[#272c36] text-[#f3f5f8] ring-1 ring-inset ring-[#4d88ff]/40'
            : isGroupHighlighted
              ? 'bg-[#4d88ff]/[0.09] text-[#dce4f5]'
              : isHovered
                ? 'bg-white/[0.04] text-[#f3f5f8]'
                : 'text-[#9aa3b2] hover:bg-white/[0.03] hover:text-[#f3f5f8]'
        } ${isHidden || !visibleByDetail ? 'opacity-50' : ''}`}
      >
        <span
          className="w-2.5 h-2.5 rounded-[3px] ring-1 ring-inset ring-white/20 shrink-0"
          style={{ backgroundColor: materialSwatch }}
          title={`Материал: ${materialLabel} · ${catMeta.full}`}
        />

        <span className="flex-1 truncate leading-none">{name}</span>

        {minDetail > 0 && (
          <span
            className="text-[13px] tabular-nums text-[#9aa3b2] shrink-0"
            title={`Появляется при детализации ≥ ${minDetail}%`}
          >
            ≥{minDetail}%
          </span>
        )}

        {/* Mount Lucide SVG icons only when active/hovered/hidden: 0 SVG overhead on idle rows */}
        {showActions && (
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleVisibility(id);
              }}
              className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-white/[0.06] cursor-pointer"
              title={isHidden ? 'Показать (H)' : 'Скрыть (H)'}
              aria-label={isHidden ? 'Показать элемент' : 'Скрыть элемент'}
            >
              {isHidden ? (
                <EyeOff className="w-3.5 h-3.5 text-[#e5a93c]" strokeWidth={1.5} />
              ) : (
                <Eye className="w-3.5 h-3.5" strokeWidth={1.5} />
              )}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDuplicate(id);
              }}
              className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-white/[0.06] cursor-pointer"
              title="Дублировать (Ctrl+J / Ctrl+D)"
              aria-label="Дублировать элемент"
            >
              <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(id);
              }}
              className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#e05d5d] hover:bg-white/[0.06] cursor-pointer"
              title="Удалить (Del)"
              aria-label="Удалить элемент"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </div>
        )}
      </div>
    );
  },
);

export interface OutlinerTreeProps {
  hasBlueprint: boolean;
  totalCount: number;
  hiddenCount: number;
  query: string;
  onQueryChange: (next: string) => void;
  showHiddenOnly: boolean;
  onToggleShowHiddenOnly: () => void;
  onQuickAddFoliageScatter: () => void;
  onOpenPolygonBuilder: () => void;
  rootGroupNodes: GroupTreeNode[];
  orphanElements: OutlinerElementItem[];
  collapsedGroups: Record<string, boolean>;
  onToggleGroupCollapse: (groupId: string) => void;
  renamingGroupId: string | null;
  renameGroupDraft: string;
  onStartRenameGroup: (groupId: string, currentName: string) => void;
  onRenameGroupDraftChange: (next: string) => void;
  onCommitInlineGroupRename: () => void;
  onCancelInlineGroupRename: () => void;
  selectedGroupIdSet: Set<string>;
  selectedGroupIds: string[];
  selectedGroup: ElementGroup | null;
  selectedElementIds: string[];
  selectedIdSet: Set<string>;
  hoveredElementId: string | null;
  detailLevel: number;
  multiSelectLcaGroup: ElementGroup | null;
  onSelectGroup: (groupId: string, modifiers: { shiftKey: boolean; ctrlKey: boolean }) => void;
  onToggleGroupVisibility: (groupId: string) => void;
  onDuplicateGroup: (groupId: string) => void;
  onUngroup: (groupId: string) => void;
  onDeleteGroup: (groupId: string) => void;
  onSelectRow: (id: string, modifiers: { shiftKey: boolean; ctrlKey: boolean }) => void;
  onHover: (id: string | null) => void;
  onToggleElementVisibility: (id: string) => void;
  onDuplicateElement: (id: string) => void;
  onDeleteElement: (id: string) => void;
  onCreateGroupFromSelection: () => void;
  onToggleSelectionVisibility: () => void;
  onDuplicateSelection: () => void;
  onDeleteSelection: () => void;
}

export const OutlinerTree: React.FC<OutlinerTreeProps> = React.memo(
  ({
    hasBlueprint,
    totalCount,
    hiddenCount,
    query,
    onQueryChange,
    showHiddenOnly,
    onToggleShowHiddenOnly,
    onQuickAddFoliageScatter,
    onOpenPolygonBuilder,
    rootGroupNodes,
    orphanElements,
    collapsedGroups,
    onToggleGroupCollapse,
    renamingGroupId,
    renameGroupDraft,
    onStartRenameGroup,
    onRenameGroupDraftChange,
    onCommitInlineGroupRename,
    onCancelInlineGroupRename,
    selectedGroupIdSet,
    selectedGroupIds,
    selectedGroup,
    selectedElementIds,
    selectedIdSet,
    hoveredElementId,
    detailLevel,
    multiSelectLcaGroup,
    onSelectGroup,
    onToggleGroupVisibility,
    onDuplicateGroup,
    onUngroup,
    onDeleteGroup,
    onSelectRow,
    onHover,
    onToggleElementVisibility,
    onDuplicateElement,
    onDeleteElement,
    onCreateGroupFromSelection,
    onToggleSelectionVisibility,
    onDuplicateSelection,
    onDeleteSelection,
  }) => {
    const renderGroupNode = (
      node: GroupTreeNode,
      depth: number,
      ancestorSelected: boolean,
    ): React.ReactNode => {
      const {
        group,
        isCategory,
        children,
        directItems,
        totalMatchingElements,
        effectivelyHidden,
      } = node;
      const isCollapsed = Boolean(collapsedGroups[group.id]);
      const isGroupSelected = selectedGroupIdSet.has(group.id);
      const highlightChildren = ancestorSelected || isGroupSelected;
      const isRenaming = renamingGroupId === group.id;
      const isNested = depth > 0;

      return (
        <div
          key={group.id}
          className={`rounded-lg border transition-colors ${
            isGroupSelected
              ? 'border-[#4d88ff]/45 bg-[#4d88ff]/[0.06]'
              : isNested
                ? 'border-[#4d88ff]/15 bg-[#151822]/70'
                : isCategory
                  ? 'border-white/[0.05] bg-white/[0.01]'
                  : 'border-[#4d88ff]/20 bg-[#4d88ff]/[0.025]'
          }`}
        >
          <div
            onClick={(e) => {
              const ctrlKey = e.ctrlKey || e.metaKey;
              if (e.shiftKey || ctrlKey) e.preventDefault();
              onSelectGroup(group.id, { shiftKey: e.shiftKey, ctrlKey });
            }}
            className={`group/hdr flex items-center gap-1.5 h-8 px-1.5 rounded-lg text-[13px] cursor-pointer select-none transition-colors ${
              isGroupSelected
                ? 'bg-[#272c36] text-[#f3f5f8]'
                : ancestorSelected
                  ? 'bg-[#4d88ff]/[0.09] text-[#dce4f5]'
                  : 'text-[#f3f5f8] hover:bg-white/[0.04]'
            } ${effectivelyHidden ? 'opacity-55' : ''}`}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleGroupCollapse(group.id);
              }}
              className="h-5 w-5 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] shrink-0 cursor-pointer"
              aria-label={isCollapsed ? 'Развернуть группу' : 'Свернуть группу'}
            >
              {isCollapsed ? (
                <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.6} />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.6} />
              )}
            </button>

            {!isCategory ? (
              <Layers
                className={`w-3.5 h-3.5 shrink-0 ${
                  isGroupSelected ? 'text-[#4d88ff]' : 'text-[#7ba4ee]'
                }`}
                strokeWidth={1.6}
              />
            ) : isCollapsed ? (
              <Folder
                className={`w-3.5 h-3.5 shrink-0 ${
                  isGroupSelected ? 'text-[#4d88ff]' : 'text-[#8997b3]'
                }`}
                strokeWidth={1.6}
              />
            ) : (
              <FolderOpen
                className={`w-3.5 h-3.5 shrink-0 ${
                  isGroupSelected ? 'text-[#4d88ff]' : 'text-[#8997b3]'
                }`}
                strokeWidth={1.6}
              />
            )}

            {isRenaming ? (
              <div
                className="flex-1 flex items-center gap-1 min-w-0"
                onClick={(e) => e.stopPropagation()}
              >
                <input
                  type="text"
                  autoFocus
                  value={renameGroupDraft}
                  onChange={(e) => onRenameGroupDraftChange(e.target.value)}
                  onBlur={onCommitInlineGroupRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onCommitInlineGroupRename();
                    else if (e.key === 'Escape') onCancelInlineGroupRename();
                  }}
                  className="w-full min-w-0 h-6 px-1.5 rounded bg-[#111317] border border-[#4d88ff] text-[13px] text-[#f3f5f8] outline-none"
                />
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onCommitInlineGroupRename();
                  }}
                  className="h-5 w-5 rounded flex items-center justify-center text-[#4d88ff] hover:bg-white/[0.06] cursor-pointer"
                  aria-label="Сохранить название группы"
                >
                  <Check className="w-3 h-3" strokeWidth={1.8} />
                </button>
              </div>
            ) : (
              <span
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onStartRenameGroup(group.id, group.name);
                }}
                className="flex-1 truncate font-medium leading-none"
                title={
                  isCategory
                    ? 'Клик: выбрать категорию как группу · двойной клик: переименовать'
                    : 'Клик: выбрать группу · двойной клик: переименовать'
                }
              >
                {group.name}
              </span>
            )}

            <span className="text-[13px] tabular-nums text-[#9aa3b2] shrink-0">
              {totalMatchingElements}
            </span>

            <div
              className={`flex items-center gap-0.5 shrink-0 transition-opacity ${
                isGroupSelected || group.hidden || !isCategory
                  ? 'opacity-100'
                  : 'opacity-0 group-hover/hdr:opacity-100'
              }`}
            >
              {!isRenaming && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onStartRenameGroup(group.id, group.name);
                  }}
                  className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-white/[0.06] cursor-pointer"
                  title="Переименовать"
                  aria-label="Переименовать группу"
                >
                  <Pencil className="w-3 h-3" strokeWidth={1.5} />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleGroupVisibility(group.id);
                }}
                className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-white/[0.06] cursor-pointer"
                title={group.hidden ? 'Показать группу (H)' : 'Скрыть группу (H)'}
                aria-label={group.hidden ? 'Показать группу' : 'Скрыть группу'}
              >
                {group.hidden ? (
                  <EyeOff className="w-3.5 h-3.5 text-[#e5a93c]" strokeWidth={1.5} />
                ) : (
                  <Eye className="w-3.5 h-3.5" strokeWidth={1.5} />
                )}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDuplicateGroup(group.id);
                }}
                className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-white/[0.06] cursor-pointer"
                title="Дублировать группу (Ctrl+J / Ctrl+D)"
                aria-label="Дублировать группу"
              >
                <Copy className="w-3 h-3" strokeWidth={1.5} />
              </button>
              {!isCategory && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUngroup(group.id);
                  }}
                  className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-white/[0.06] cursor-pointer"
                  title="Разгруппировать (Ctrl+Shift+G)"
                  aria-label="Разгруппировать"
                >
                  <Ungroup className="w-3.5 h-3.5" strokeWidth={1.5} />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteGroup(group.id);
                }}
                className="h-6 w-6 rounded flex items-center justify-center text-[#9aa3b2] hover:text-[#e05d5d] hover:bg-white/[0.06] cursor-pointer"
                title="Удалить группу и её элементы (Del)"
                aria-label="Удалить группу"
              >
                <Trash2 className="w-3 h-3" strokeWidth={1.5} />
              </button>
            </div>
          </div>

          {!isCollapsed && (children.length > 0 || directItems.length > 0) && (
            <div className="px-1.5 pb-1.5 pt-1 space-y-1">
              {children.map((child) => renderGroupNode(child, depth + 1, highlightChildren))}
              {directItems.length > 0 && (
                <div className="space-y-0.5">
                  {directItems.map((el) => (
                    <OutlinerRow
                      key={el.id}
                      id={el.id}
                      name={el.name}
                      category={el.category}
                      materialLabel={el.materialLabel}
                      materialSwatch={el.materialSwatch}
                      minDetail={el.minDetail}
                      isSelected={selectedGroupIdSet.size === 0 && selectedIdSet.has(el.id)}
                      isGroupHighlighted={highlightChildren}
                      isHovered={el.id === hoveredElementId}
                      isHidden={el.isHidden}
                      visibleByDetail={isElementVisibleAtDetail(el, detailLevel)}
                      indented
                      onSelect={onSelectRow}
                      onHover={onHover}
                      onToggleVisibility={onToggleElementVisibility}
                      onDuplicate={onDuplicateElement}
                      onDelete={onDeleteElement}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      );
    };

    return (
      <>
        {/* Search + Quick Add Header */}
        <div className="px-3 py-2.5 border-b border-white/[0.08] flex items-center gap-2 shrink-0">
          <div className="flex-1 flex items-center gap-2 h-8 px-2.5 rounded-lg bg-[#111317] border border-white/[0.08] focus-within:border-[#4d88ff] transition-colors">
            <Search className="w-3.5 h-3.5 text-[#9aa3b2] shrink-0" strokeWidth={1.6} />
            <input
              type="text"
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder={`Поиск (${totalCount})`}
              className="w-full min-w-0 bg-transparent text-[13px] text-[#f3f5f8] placeholder:text-[#9aa3b2] outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => onQueryChange('')}
                className="text-[#9aa3b2] hover:text-[#f3f5f8] cursor-pointer"
                aria-label="Очистить поиск"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.6} />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onQuickAddFoliageScatter}
            disabled={!hasBlueprint}
            className="flex items-center justify-center h-8 w-8 rounded-lg border bg-[#1f232b] hover:bg-[#272c36] border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer shrink-0"
            title="Авто-озеленение вокруг здания (трава, цветы, кусты и деревья)"
            aria-label="Авто-озеленение вокруг здания"
          >
            <Trees className="w-4 h-4 text-[#74c69d]" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={onOpenPolygonBuilder}
            disabled={!hasBlueprint}
            className="flex items-center justify-center h-8 w-8 rounded-lg border bg-[#1f232b] hover:bg-[#272c36] border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors disabled:opacity-35 cursor-pointer shrink-0"
            title="Сборка полигона (2D-контур → 3D меш)"
            aria-label="Сборка полигона"
          >
            <Pentagon className="w-4 h-4 text-[#4d88ff]" strokeWidth={1.6} />
          </button>
          <QuickAddMenu />
        </div>
        <PolygonEditorPanel />

        {/* Filter toggle: show ONLY hidden elements */}
        <div className="px-3 py-1.5 border-b border-white/[0.08] shrink-0">
          <button
            type="button"
            role="switch"
            aria-checked={showHiddenOnly}
            onClick={onToggleShowHiddenOnly}
            className={`w-full flex items-center justify-between gap-2 h-7 px-2 rounded-lg border text-[13px] transition-colors cursor-pointer ${
              showHiddenOnly
                ? 'bg-[#272c36] border-[#e5a93c]/45 text-[#f3f5f8]'
                : 'bg-[#111317] border-white/[0.08] text-[#9aa3b2] hover:text-[#f3f5f8] hover:border-white/[0.14]'
            }`}
            title="Показать в списке только скрытые элементы"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <EyeOff
                className={`w-3.5 h-3.5 shrink-0 ${
                  showHiddenOnly || hiddenCount > 0 ? 'text-[#e5a93c]' : 'text-[#9aa3b2]'
                }`}
                strokeWidth={1.6}
              />
              <span className="truncate font-medium">Показать скрытые элементы</span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <span
                className={`text-[13px] tabular-nums ${
                  hiddenCount > 0 ? 'text-[#e5a93c]' : 'text-[#9aa3b2]'
                }`}
              >
                {hiddenCount}
              </span>
              <span
                className={`w-7 h-4 rounded-full p-0.5 transition-colors duration-150 flex items-center ${
                  showHiddenOnly ? 'bg-[#e5a93c] justify-end' : 'bg-[#2a2d36] justify-start'
                }`}
              >
                <span className="w-3 h-3 rounded-full bg-white shadow-sm" />
              </span>
            </span>
          </button>
        </div>

        {/* Outliner List */}
        <div className="flex-1 min-h-[160px] overflow-y-auto px-2 py-2 space-y-2">
          {rootGroupNodes.length === 0 && orphanElements.length === 0 ? (
            <div className="py-10 px-3 text-center text-[13px] text-[#9aa3b2]">
              {showHiddenOnly
                ? query
                  ? 'Скрытых элементов по запросу не найдено'
                  : 'Скрытых элементов нет'
                : query
                  ? 'Ничего не найдено'
                  : 'В чертеже нет элементов'}
            </div>
          ) : (
            <>
              {rootGroupNodes.map((node) => renderGroupNode(node, 0, false))}

              {orphanElements.length > 0 && (
                <div className="space-y-0.5">
                  {orphanElements.map((el) => (
                    <OutlinerRow
                      key={el.id}
                      id={el.id}
                      name={el.name}
                      category={el.category}
                      materialLabel={el.materialLabel}
                      materialSwatch={el.materialSwatch}
                      minDetail={el.minDetail}
                      isSelected={selectedGroupIdSet.size === 0 && selectedIdSet.has(el.id)}
                      isHovered={el.id === hoveredElementId}
                      isHidden={el.isHidden}
                      visibleByDetail={isElementVisibleAtDetail(el, detailLevel)}
                      onSelect={onSelectRow}
                      onHover={onHover}
                      onToggleVisibility={onToggleElementVisibility}
                      onDuplicate={onDuplicateElement}
                      onDelete={onDeleteElement}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Multi-Group Batch Action Bar */}
        {selectedGroupIds.length >= 2 && (
          <div className="px-3 py-2 border-t border-white/[0.08] bg-[#181b21] flex items-center justify-between gap-2 shrink-0">
            <span className="text-[13px] font-medium text-[#dce4f5] shrink-0">
              Выбрано групп: <span className="tabular-nums">{selectedGroupIds.length}</span>
            </span>
            <div className="flex items-center gap-1 min-w-0">
              <button
                type="button"
                onClick={onCreateGroupFromSelection}
                className="h-7 px-2.5 rounded-md bg-[#4d88ff] hover:bg-[#3c78f2] text-white text-[13px] font-medium flex items-center gap-1.5 transition-colors duration-150 cursor-pointer truncate"
                title="Объединить выбранные группы в супер-группу (Ctrl+G)"
              >
                <Layers className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                <span className="truncate">Объединить в группу</span>
              </button>
              <button
                type="button"
                onClick={onToggleSelectionVisibility}
                className="h-7 w-7 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] cursor-pointer shrink-0"
                title="Скрыть / показать выбранные группы (H)"
              >
                <EyeOff className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
              <button
                type="button"
                onClick={onDuplicateSelection}
                className="h-7 w-7 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] cursor-pointer shrink-0"
                title="Дублировать выбранные группы (Ctrl+J / Ctrl+D)"
              >
                <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
              <button
                type="button"
                onClick={onDeleteSelection}
                className="h-7 w-7 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] flex items-center justify-center text-[#9aa3b2] hover:text-[#e05d5d] cursor-pointer shrink-0"
                title="Удалить выбранные группы (Del)"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}

        {/* Multi-Select Element Batch Action Bar */}
        {selectedGroupIds.length === 0 && !selectedGroup && selectedElementIds.length >= 2 && (
          <div className="px-3 py-2 border-t border-white/[0.08] bg-[#181b21] flex items-center justify-between gap-2 shrink-0">
            <span className="text-[13px] font-medium text-[#dce4f5]">
              Выбрано: <span className="tabular-nums">{selectedElementIds.length}</span>
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onCreateGroupFromSelection}
                className="h-7 px-2.5 rounded-md bg-[#4d88ff] hover:bg-[#3c78f2] text-white text-[13px] font-medium flex items-center gap-1.5 transition-colors duration-150 cursor-pointer"
                title={
                  multiSelectLcaGroup
                    ? `Создать кастомную подгруппу внутри «${multiSelectLcaGroup.name}» (Ctrl+G)`
                    : 'Объединить выбранные элементы в группу (Ctrl+G)'
                }
              >
                <Layers className="w-3.5 h-3.5" strokeWidth={2} />
                <span>{multiSelectLcaGroup ? 'Подгруппа' : 'Группа'}</span>
              </button>
              <button
                type="button"
                onClick={onToggleSelectionVisibility}
                className="h-7 w-7 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] cursor-pointer"
                title="Скрыть / показать выбранные (H)"
              >
                <EyeOff className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
              <button
                type="button"
                onClick={onDuplicateSelection}
                className="h-7 w-7 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] cursor-pointer"
                title="Дублировать выбранные (Ctrl+J / Ctrl+D)"
              >
                <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
              <button
                type="button"
                onClick={onDeleteSelection}
                className="h-7 w-7 rounded-md bg-[#1f232b] hover:bg-[#272c36] border border-white/[0.08] flex items-center justify-center text-[#9aa3b2] hover:text-[#e05d5d] cursor-pointer"
                title="Удалить выбранные (Del)"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}
      </>
    );
  },
);
