import React, { useEffect, useState } from 'react';
import { X, CheckCircle2, Info, AlertTriangle, AlertCircle } from 'lucide-react';
import { useStudioStore } from './store/studioStore';
import { TopBar } from './ui/TopBar';
import { ViewportCanvas } from './ui/ViewportCanvas';
import { RightInspector } from './ui/RightInspector';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { isEditableEventTarget, resolveStudioShortcut } from './ui/shortcuts';

export const App: React.FC = () => {
  const initBridge = useStudioStore((s) => s.initBridge);
  const disposeBridge = useStudioStore((s) => s.disposeBridge);
  const toasts = useStudioStore((s) => s.toasts);
  const dismissToast = useStudioStore((s) => s.dismissToast);
  const inspectorOpen = useStudioStore((s) => s.inspectorOpen);
  const inspectorWidth = useStudioStore((s) => s.inspectorWidth);
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      setIsDesktopViewport(window.innerWidth >= 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      useStudioStore.getState().setInspectorOpen(false);
    }
    void initBridge();
    return () => {
      disposeBridge();
    };
  }, [initBridge, disposeBridge]);

  // Global Blender-style keyboard shortcuts (layout-independent via event.code)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableEventTarget(e.target)) return;

      const state = useStudioStore.getState();
      const action = resolveStudioShortcut(e, {
        hasStudioState: Boolean(state.studioState),
        selectedGroupId: state.selectedGroupId,
        selectedGroupIds: state.selectedGroupIds,
        selectedElementIds: state.selectedElementIds,
        exportPopoverOpen: state.exportPopoverOpen,
      });

      if (!action) {
        // Prevent browser hijacking on Ctrl+G (Find/dialog) and Ctrl+J (Downloads) even when selection is empty
        if ((e.ctrlKey || e.metaKey) && e.code === 'KeyG') {
          e.preventDefault();
          if (
            !e.shiftKey &&
            (state.selectedGroupIds.length >= 2 || state.selectedGroupIds.length === 0)
          ) {
            state.createGroupFromSelection();
          }
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyJ') {
          e.preventDefault();
        }
        return;
      }

      switch (action.type) {
        case 'undo':
          e.preventDefault();
          state.undo();
          break;
        case 'redo':
          e.preventDefault();
          state.redo();
          break;
        case 'duplicate_selection':
          e.preventDefault();
          state.duplicateSelection();
          break;
        case 'group_selection':
          e.preventDefault();
          state.createGroupFromSelection();
          break;
        case 'ungroup_selection':
          e.preventDefault();
          if (state.selectedGroupId) {
            state.ungroup(state.selectedGroupId);
          }
          break;
        case 'toggle_vfx_pause':
          e.preventDefault();
          if (!e.repeat && state.studioState) {
            state.setVfxPaused(!state.studioState.vfxPaused);
          }
          break;
        case 'toggle_viewfinder':
          e.preventDefault();
          if (!e.repeat) state.toggleViewfinder();
          break;
        case 'transform_mode':
          state.setTransformMode(action.mode);
          break;
        case 'toggle_grid':
          if (!e.repeat && state.studioState) {
            state.setGridVisible(!state.studioState.showGrid);
          }
          break;
        case 'toggle_visibility':
          if (!e.repeat) state.toggleSelectionVisibility();
          break;
        case 'delete_selection':
          e.preventDefault();
          state.deleteSelection();
          break;
        case 'escape':
          if (state.exportPopoverOpen) {
            state.setExportPopoverOpen(false);
          } else if (
            state.selectedGroupId ||
            state.selectedGroupIds.length > 0 ||
            state.selectedElementIds.length > 0
          ) {
            state.clearSelection();
          } else {
            state.setTransformMode('select');
          }
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="h-[100dvh] w-screen flex flex-col bg-[#111317] text-[#f3f5f8] overflow-hidden">
      <TopBar />

      <main className="flex-1 flex min-h-0 relative">
        <ErrorBoundary title="3D-вьюпорт">
          <ViewportCanvas />
        </ErrorBoundary>
        <ErrorBoundary title="Панель инспектора">
          <RightInspector />
        </ErrorBoundary>

        {/* Quiet Matte Toast Notifications (top-right below telemetry chip, clears ToolDock popovers) */}
        {toasts.length > 0 && (
          <div
            className="fixed top-[96px] z-50 flex flex-col gap-2 pointer-events-none max-w-[calc(100vw-24px)]"
            style={{
              right: inspectorOpen && isDesktopViewport ? `${inspectorWidth + 12}px` : '12px',
            }}
          >
            {toasts.map((toast) => {
              const iconColor =
                toast.kind === 'success'
                  ? 'text-[#3fb97f]'
                  : toast.kind === 'error'
                    ? 'text-[#e05d5d]'
                    : toast.kind === 'warning'
                      ? 'text-[#e5a93c]'
                      : 'text-[#4d88ff]';
              const Icon =
                toast.kind === 'success'
                  ? CheckCircle2
                  : toast.kind === 'error'
                    ? AlertCircle
                    : toast.kind === 'warning'
                      ? AlertTriangle
                      : Info;

              return (
                <div
                  key={toast.id}
                  className="studio-popover pointer-events-auto flex items-center gap-2.5 px-3 py-2 rounded-lg bg-[#181b21] border border-white/[0.10] text-[13px] text-[#f3f5f8] shadow-lg shadow-black/50 max-w-[360px]"
                >
                  <Icon className={`w-4 h-4 shrink-0 ${iconColor}`} strokeWidth={1.6} />
                  <span className="flex-1 leading-snug">{toast.message}</span>
                  <button
                    type="button"
                    onClick={() => dismissToast(toast.id)}
                    className="p-0.5 rounded text-[#9aa3b2] hover:text-[#f3f5f8] transition-colors duration-150 cursor-pointer"
                    aria-label="Скрыть уведомление"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.6} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};

export default App;
