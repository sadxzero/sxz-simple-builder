import React, { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_INSPECTOR_WIDTH,
  MAX_INSPECTOR_WIDTH,
  MIN_INSPECTOR_WIDTH,
  useStudioStore,
  type InspectorTab,
} from '../store/studioStore';
import { ElementsTab } from './ElementsTab';
import { MaterialsTab } from './MaterialsTab';
import { LightingTab } from './LightingTab';
import { BlueprintMcpTab } from './BlueprintMcpTab';
import { ParamSearchBar, ParamSearchResults } from './ParamSearchBar';

const TABS: Array<{ id: InspectorTab; label: string }> = [
  { id: 'elements', label: 'Элементы' },
  { id: 'materials', label: 'Материалы' },
  { id: 'lighting', label: 'Свет' },
  { id: 'blueprint', label: 'MCP' },
];

export const RightInspector: React.FC = React.memo(() => {
  const inspectorOpen = useStudioStore((s) => s.inspectorOpen);
  const inspectorWidth = useStudioStore((s) => s.inspectorWidth);
  const setInspectorWidth = useStudioStore((s) => s.setInspectorWidth);
  const activeTab = useStudioStore((s) => s.activeTab);
  const setActiveTab = useStudioStore((s) => s.setActiveTab);

  const [resizing, setResizing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const dragRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    if (!inspectorOpen) return;
    const onWindowResize = () => {
      const maxAllowed = Math.max(
        MIN_INSPECTOR_WIDTH,
        Math.min(MAX_INSPECTOR_WIDTH, window.innerWidth - 320),
      );
      if (useStudioStore.getState().inspectorWidth > maxAllowed) {
        setInspectorWidth(maxAllowed);
      }
    };
    window.addEventListener('resize', onWindowResize);
    return () => window.removeEventListener('resize', onWindowResize);
  }, [inspectorOpen, setInspectorWidth]);

  if (!inspectorOpen) return null;

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth: inspectorWidth,
    };
    setResizing(true);
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const maxAllowed = Math.max(
      MIN_INSPECTOR_WIDTH,
      Math.min(MAX_INSPECTOR_WIDTH, window.innerWidth - 320),
    );
    const nextWidth = Math.max(
      MIN_INSPECTOR_WIDTH,
      Math.min(maxAllowed, d.startWidth + (d.startX - e.clientX)),
    );
    setInspectorWidth(nextWidth);
  };

  const handleResizePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setResizing(false);
  };

  return (
    <aside
      style={{ width: inspectorWidth }}
      className="relative shrink-0 h-full bg-[#16171b] border-l border-white/[0.08] flex flex-col min-h-0 select-none z-20"
    >
      {/* Left-edge width resize sash (double-click resets to 320px) */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Изменить ширину боковой панели"
        aria-valuenow={inspectorWidth}
        aria-valuemin={MIN_INSPECTOR_WIDTH}
        aria-valuemax={MAX_INSPECTOR_WIDTH}
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerEnd}
        onPointerCancel={handleResizePointerEnd}
        onDoubleClick={() => setInspectorWidth(DEFAULT_INSPECTOR_WIDTH)}
        title="Потяните для изменения ширины панели · двойной клик — стандартная ширина"
        className="group absolute top-0 bottom-0 -left-1.5 w-3 cursor-col-resize z-30 flex items-center justify-center touch-none"
      >
        <span
          className={`w-[2px] h-full transition-colors ${
            resizing ? 'bg-[#5b8ef0]' : 'bg-transparent group-hover:bg-[#5b8ef0]/70'
          }`}
        />
      </div>

      {/* Global Parameter Search Bar */}
      <ParamSearchBar query={searchQuery} onQueryChange={setSearchQuery} />

      {/* Clean Underline Tabs */}
      <nav
        className="h-10 px-2 border-b border-white/[0.08] flex items-stretch shrink-0"
        aria-label="Разделы инспектора"
      >
        {TABS.map((tab) => {
          const active = !searchQuery.trim() && activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSearchQuery('');
                setActiveTab(tab.id);
              }}
              aria-current={active ? 'page' : undefined}
              className={`relative flex-1 flex items-center justify-center px-1 text-[12px] font-medium transition-colors cursor-pointer ${
                active ? 'text-[#f2f3f5]' : 'text-[#686c77] hover:text-[#9ea2ad]'
              }`}
            >
              <span>{tab.label}</span>
              {active && (
                <span className="absolute bottom-0 inset-x-2 h-[2px] rounded-full bg-[#5b8ef0]" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Tab Body or Live Parameter Search Results */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {searchQuery.trim() ? (
          <ParamSearchResults query={searchQuery} onClear={() => setSearchQuery('')} />
        ) : (
          <>
            {activeTab === 'elements' && <ElementsTab />}
            {activeTab === 'materials' && <MaterialsTab />}
            {activeTab === 'lighting' && <LightingTab />}
            {activeTab === 'blueprint' && <BlueprintMcpTab />}
          </>
        )}
      </div>
    </aside>
  );
});
