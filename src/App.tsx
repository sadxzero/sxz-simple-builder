import React, { useEffect } from 'react';
import { X, CheckCircle2, Info, AlertTriangle, AlertCircle } from 'lucide-react';
import { useStudioStore } from './store/studioStore';
import { TopBar } from './ui/TopBar';
import { ViewportCanvas } from './ui/ViewportCanvas';
import { RightInspector } from './ui/RightInspector';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export const App: React.FC = () => {
  const initBridge = useStudioStore((s) => s.initBridge);
  const disposeBridge = useStudioStore((s) => s.disposeBridge);
  const toasts = useStudioStore((s) => s.toasts);
  const dismissToast = useStudioStore((s) => s.dismissToast);
  const inspectorOpen = useStudioStore((s) => s.inspectorOpen);
  const inspectorWidth = useStudioStore((s) => s.inspectorWidth);

  useEffect(() => {
    void initBridge();
    return () => {
      disposeBridge();
    };
  }, [initBridge, disposeBridge]);

  // Global Blender-style keyboard shortcuts (layout-independent via event.code)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;

      const state = useStudioStore.getState();
      const mod = e.ctrlKey || e.metaKey;

      // Undo / Redo
      if (mod && e.code === 'KeyZ') {
        e.preventDefault();
        if (e.shiftKey) {
          state.redo();
        } else {
          state.undo();
        }
        return;
      }
      if (mod && e.code === 'KeyY') {
        e.preventDefault();
        state.redo();
        return;
      }

      // Duplicate (Ctrl+D)
      if (mod && e.code === 'KeyD') {
        if (state.selectedElementId) {
          e.preventDefault();
          state.duplicateElement(state.selectedElementId);
        }
        return;
      }

      // Ignore remaining shortcuts when modifier keys are held
      if (mod || e.altKey) return;

      switch (e.code) {
        case 'Tab':
          e.preventDefault();
          state.toggleViewfinder();
          break;
        case 'KeyQ':
          state.setTransformMode('select');
          break;
        case 'KeyG':
          state.setTransformMode('translate');
          break;
        case 'KeyR':
          state.setTransformMode('rotate');
          break;
        case 'KeyS':
          state.setTransformMode('scale');
          break;
        case 'KeyM':
          if (state.studioState) {
            state.setGridVisible(!state.studioState.showGrid);
          }
          break;
        case 'KeyH':
          if (state.selectedElementId) {
            state.toggleElementVisibility(state.selectedElementId);
          }
          break;
        case 'Delete':
        case 'Backspace':
          if (state.selectedElementId) {
            e.preventDefault();
            state.deleteElement(state.selectedElementId);
          }
          break;
        case 'Escape':
          if (state.exportPopoverOpen) {
            state.setExportPopoverOpen(false);
          } else if (state.selectedElementId) {
            state.setSelectedElement(null);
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
    <div className="h-screen w-screen flex flex-col bg-[#0f1012] text-[#f2f3f5] overflow-hidden">
      <TopBar />

      <main className="flex-1 flex min-h-0 relative">
        <ViewportCanvas />
        <RightInspector />

        {/* Quiet Matte Toast Notifications (top-right below telemetry chip, clears ToolDock popovers) */}
        {toasts.length > 0 && (
          <div
            className="fixed top-[96px] z-50 flex flex-col gap-2 pointer-events-none"
            style={{ right: inspectorOpen ? `${inspectorWidth + 12}px` : '12px' }}
          >
            {toasts.map((toast) => {
              const iconColor =
                toast.kind === 'success'
                  ? 'text-[#3fb984]'
                  : toast.kind === 'error'
                    ? 'text-[#e06c75]'
                    : toast.kind === 'warning'
                      ? 'text-[#d89b44]'
                      : 'text-[#5b8ef0]';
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
                  className="studio-popover pointer-events-auto flex items-center gap-2.5 px-3 py-2 rounded-lg bg-[#16171b] border border-white/[0.10] text-[12px] text-[#f2f3f5] shadow-lg shadow-black/50 max-w-[360px]"
                >
                  <Icon className={`w-4 h-4 shrink-0 ${iconColor}`} strokeWidth={1.6} />
                  <span className="flex-1 leading-snug">{toast.message}</span>
                  <button
                    type="button"
                    onClick={() => dismissToast(toast.id)}
                    className="p-0.5 rounded text-[#686c77] hover:text-[#f2f3f5] transition-colors cursor-pointer"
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
