import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  Upload,
  Trash2,
  X,
  ImagePlus,
  Pin,
  PinOff,
  GripHorizontal,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { ParamResetButton, isParamModified } from './ParamResetButton';
import { EditableNumber } from './EditableNumber';

interface RefWindowLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  pinned: boolean;
}

const STORAGE_KEY = 'sxz_ref_window_v1';
const MIN_WIDTH = 180;
const MAX_WIDTH = 760;
const MIN_HEIGHT = 170;
const MAX_HEIGHT = 720;
const DEFAULT_LAYOUT: RefWindowLayout = {
  x: 12,
  y: 12,
  width: 248,
  height: 260,
  pinned: false,
};

function loadInitialLayout(): RefWindowLayout {
  if (typeof window === 'undefined') return DEFAULT_LAYOUT;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_LAYOUT;
    const parsed = JSON.parse(raw) as Partial<RefWindowLayout>;
    return {
      x: typeof parsed.x === 'number' && Number.isFinite(parsed.x) ? parsed.x : DEFAULT_LAYOUT.x,
      y: typeof parsed.y === 'number' && Number.isFinite(parsed.y) ? parsed.y : DEFAULT_LAYOUT.y,
      width:
        typeof parsed.width === 'number' && Number.isFinite(parsed.width)
          ? Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, parsed.width))
          : DEFAULT_LAYOUT.width,
      height:
        typeof parsed.height === 'number' && Number.isFinite(parsed.height)
          ? Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, parsed.height))
          : DEFAULT_LAYOUT.height,
      pinned: typeof parsed.pinned === 'boolean' ? parsed.pinned : DEFAULT_LAYOUT.pinned,
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export const ReferencePreview: React.FC = React.memo(() => {
  const [layout, setLayout] = useState<RefWindowLayout>(loadInitialLayout);
  const [opacity, setOpacity] = useState(100);
  const [draggingFile, setDraggingFile] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [activeDrag, setActiveDrag] = useState<'move' | 'resize' | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<{
    kind: 'move' | 'resize-se' | 'resize-e' | 'resize-s';
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    startW: number;
    startH: number;
    parentW: number;
    parentH: number;
  } | null>(null);

  const open = useStudioStore((s) => s.referencePreviewOpen);
  const referenceUrl = useStudioStore((s) => s.referenceUrl);
  const setOpen = useStudioStore((s) => s.setReferencePreviewOpen);
  const uploadReferenceImage = useStudioStore((s) => s.uploadReferenceImage);
  const clearReferenceImage = useStudioStore((s) => s.clearReferenceImage);

  // Persist layout across reloads
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
    } catch {
      // Ignore storage quota errors
    }
  }, [layout]);

  const clampToParent = useCallback((next: RefWindowLayout): RefWindowLayout => {
    const parent = cardRef.current?.offsetParent as HTMLElement | null;
    const parentW = parent?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1200);
    const parentH = parent?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 800);
    const maxW = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, parentW - 16));
    const maxH = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, parentH - 16));
    const width = Math.max(MIN_WIDTH, Math.min(maxW, Math.round(next.width)));
    const height = Math.max(MIN_HEIGHT, Math.min(maxH, Math.round(next.height)));
    const x = Math.max(8, Math.min(Math.max(8, parentW - width - 8), Math.round(next.x)));
    const y = Math.max(8, Math.min(Math.max(8, parentH - height - 8), Math.round(next.y)));
    return { ...next, x, y, width, height };
  }, []);

  // Re-clamp on viewport resize or when opened
  useEffect(() => {
    if (!open) return;
    const syncBounds = () => {
      setLayout((prev) => clampToParent(prev));
    };
    syncBounds();
    window.addEventListener('resize', syncBounds);
    return () => window.removeEventListener('resize', syncBounds);
  }, [open, clampToParent]);

  const startGesture = (
    kind: 'move' | 'resize-se' | 'resize-e' | 'resize-s',
    e: React.PointerEvent<HTMLElement>,
  ) => {
    if (layout.pinned || e.button !== 0) return;
    // Do not start header drag when clicking header buttons
    if (kind === 'move' && (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const parent = cardRef.current?.offsetParent as HTMLElement | null;
    gestureRef.current = {
      kind,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: layout.x,
      startY: layout.y,
      startW: layout.width,
      startH: layout.height,
      parentW: parent?.clientWidth || window.innerWidth,
      parentH: parent?.clientHeight || window.innerHeight,
    };
    setActiveDrag(kind === 'move' ? 'move' : 'resize');
  };

  const handleGestureMove = (e: React.PointerEvent<HTMLElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const dx = e.clientX - g.startClientX;
    const dy = e.clientY - g.startClientY;

    if (g.kind === 'move') {
      const maxX = Math.max(8, g.parentW - g.startW - 8);
      const maxY = Math.max(8, g.parentH - g.startH - 8);
      const nextX = Math.max(8, Math.min(maxX, Math.round(g.startX + dx)));
      const nextY = Math.max(8, Math.min(maxY, Math.round(g.startY + dy)));
      setLayout((prev) => (prev.x === nextX && prev.y === nextY ? prev : { ...prev, x: nextX, y: nextY }));
      return;
    }

    const maxW = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, g.parentW - g.startX - 8));
    const maxH = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, g.parentH - g.startY - 8));
    const nextW =
      g.kind === 'resize-s'
        ? g.startW
        : Math.max(MIN_WIDTH, Math.min(maxW, Math.round(g.startW + dx)));
    const nextH =
      g.kind === 'resize-e'
        ? g.startH
        : Math.max(MIN_HEIGHT, Math.min(maxH, Math.round(g.startH + dy)));
    setLayout((prev) =>
      prev.width === nextW && prev.height === nextH
        ? prev
        : { ...prev, width: nextW, height: nextH },
    );
  };

  const endGesture = (e: React.PointerEvent<HTMLElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gestureRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setActiveDrag(null);
  };

  if (!open) return null;

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      await uploadReferenceImage(file);
    } finally {
      setUploading(false);
    }
  };

  const isExpanded = layout.width >= 340;
  const toggleQuickSize = () => {
    setLayout((prev) =>
      clampToParent({
        ...prev,
        width: isExpanded ? 248 : 420,
        height: isExpanded ? 260 : 400,
      }),
    );
  };

  const opacityPct = ((opacity - 30) / 70) * 100;
  const opacityModified = isParamModified(opacity, 100, 0.5);

  return (
    <div
      ref={cardRef}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDraggingFile(true);
        }
      }}
      onDragLeave={() => setDraggingFile(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDraggingFile(false);
        void handleFile(e.dataTransfer.files?.[0]);
      }}
      style={{
        left: layout.x,
        top: layout.y,
        width: layout.width,
        height: referenceUrl ? layout.height : 'auto',
      }}
      className={`studio-popover absolute z-20 flex flex-col rounded-xl bg-[#181b21]/[0.96] border shadow-xl shadow-black/45 overflow-hidden select-none transition-colors duration-150 ${
        draggingFile || activeDrag
          ? 'border-[#4d88ff]'
          : layout.pinned
            ? 'border-white/[0.12]'
            : 'border-white/[0.10]'
      }`}
    >
      {/* Draggable Header */}
      <div
        onPointerDown={(e) => startGesture('move', e)}
        onPointerMove={handleGestureMove}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
        onDoubleClick={(e) => {
          if (layout.pinned || (e.target as HTMLElement).closest('button')) return;
          setLayout((prev) => clampToParent({ ...prev, x: 12, y: 12 }));
        }}
        title={
          layout.pinned
            ? 'Окно закреплено. Нажмите значок булавки, чтобы перемещать'
            : 'Перетащите за заголовок для перемещения, двойной клик для возврата в угол'
        }
        className={`h-9 px-3 border-b border-white/[0.08] flex items-center justify-between gap-1 shrink-0 touch-none ${
          layout.pinned
            ? 'cursor-default'
            : activeDrag === 'move'
              ? 'cursor-grabbing'
              : 'cursor-grab'
        }`}
      >
        <span className="flex items-center gap-1.5 min-w-0">
          {!layout.pinned && (
            <GripHorizontal className="w-3.5 h-3.5 text-[#9aa3b2] shrink-0" strokeWidth={1.6} />
          )}
          <span className="text-[13px] font-medium text-[#f3f5f8] truncate">Референс</span>
        </span>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            aria-pressed={layout.pinned}
            onClick={() => setLayout((prev) => ({ ...prev, pinned: !prev.pinned }))}
            className={`h-6 w-6 rounded-md flex items-center justify-center transition-colors duration-150 cursor-pointer ${
              layout.pinned
                ? 'bg-[#272c36] text-[#4d88ff] hover:text-[#8eb5ff]'
                : 'text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b]'
            }`}
            title={
              layout.pinned
                ? 'Открепить окно (разрешить перемещение и изменение размера)'
                : 'Закрепить окно (заблокировать позицию и размер)'
            }
            aria-label={layout.pinned ? 'Открепить референс' : 'Закрепить референс'}
          >
            {layout.pinned ? (
              <Pin className="w-3.5 h-3.5" strokeWidth={1.7} />
            ) : (
              <PinOff className="w-3.5 h-3.5" strokeWidth={1.5} />
            )}
          </button>

          {!layout.pinned && (
            <button
              type="button"
              onClick={toggleQuickSize}
              className="h-6 w-6 rounded-md flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 cursor-pointer"
              title={isExpanded ? 'Компактный размер' : 'Увеличить окно референса'}
              aria-label={isExpanded ? 'Уменьшить референс' : 'Увеличить референс'}
            >
              {isExpanded ? (
                <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              )}
            </button>
          )}

          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="h-6 w-6 rounded-md flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 disabled:opacity-40 cursor-pointer"
            title="Загрузить или заменить изображение (PNG, JPEG, WEBP)"
            aria-label="Загрузить референс"
          >
            <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>

          {referenceUrl && (
            <button
              type="button"
              onClick={() => void clearReferenceImage()}
              className="h-6 w-6 rounded-md flex items-center justify-center text-[#9aa3b2] hover:text-[#e05d5d] hover:bg-[#1f232b] transition-colors duration-150 cursor-pointer"
              title="Удалить референс"
              aria-label="Удалить референс"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          )}

          <button
            type="button"
            onClick={() => setOpen(false)}
            className="h-6 w-6 rounded-md flex items-center justify-center text-[#9aa3b2] hover:text-[#f3f5f8] hover:bg-[#1f232b] transition-colors duration-150 cursor-pointer"
            title="Скрыть карточку референса"
            aria-label="Скрыть референс"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          void handleFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Image Body or Upload Dropzone */}
      {referenceUrl ? (
        <>
          <div className="flex-1 min-h-0 bg-[#111317] flex items-center justify-center overflow-hidden p-1">
            <img
              src={referenceUrl}
              alt="Референс здания"
              draggable={false}
              style={{ opacity: opacity / 100 }}
              className="w-full h-full object-contain block"
            />
          </div>

          <div className="px-3 py-2 border-t border-white/[0.08] flex items-center gap-2 shrink-0 pr-5">
            <span className="text-[13px] text-[#9aa3b2] shrink-0">Прозрачность</span>
            <input
              type="range"
              min={30}
              max={100}
              step={5}
              value={opacity}
              style={{ '--slider-pct': `${opacityPct}%` } as React.CSSProperties}
              onChange={(e) => setOpacity(Number(e.target.value))}
              className="studio-slider flex-1 min-w-0"
              aria-label="Непрозрачность референса"
            />
            <div className="flex items-center gap-0.5 shrink-0">
              <EditableNumber
                value={opacity}
                min={30}
                max={100}
                step={5}
                decimals={0}
                suffix="%"
                onChange={(v) => setOpacity(Math.round(v))}
                ariaLabel="Прозрачность референса"
                widthClass="w-12"
                textClassName="text-[13px] text-[#f3f5f8]"
              />
              <ParamResetButton
                modified={opacityModified}
                onReset={() => setOpacity(100)}
                label="Прозрачность"
                defaultLabel="100%"
                paramId="reference.opacity"
                reserveSpace
              />
            </div>
          </div>
        </>
      ) : (
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="w-full p-5 flex flex-col items-center justify-center gap-2 text-center hover:bg-[#1f232b]/50 transition-colors duration-150 cursor-pointer"
        >
          <ImagePlus className="w-5 h-5 text-[#9aa3b2]" strokeWidth={1.5} />
          <div className="space-y-0.5">
            <div className="text-[13px] font-medium text-[#f3f5f8]">
              {uploading ? 'Загрузка...' : 'Загрузить референс'}
            </div>
            <div className="text-[13px] text-[#9aa3b2]">
              Перетащите PNG, JPEG или WEBP
            </div>
          </div>
        </button>
      )}

      {/* Resize Handles (active only when unpinned) */}
      {!layout.pinned && (
        <>
          <div
            onPointerDown={(e) => startGesture('resize-e', e)}
            onPointerMove={handleGestureMove}
            onPointerUp={endGesture}
            onPointerCancel={endGesture}
            className="absolute top-8 right-0 bottom-4 w-1.5 cursor-ew-resize touch-none"
            aria-hidden="true"
          />
          {referenceUrl && (
            <div
              onPointerDown={(e) => startGesture('resize-s', e)}
              onPointerMove={handleGestureMove}
              onPointerUp={endGesture}
              onPointerCancel={endGesture}
              className="absolute left-3 right-4 bottom-0 h-1.5 cursor-ns-resize touch-none"
              aria-hidden="true"
            />
          )}
          <div
            onPointerDown={(e) => startGesture('resize-se', e)}
            onPointerMove={handleGestureMove}
            onPointerUp={endGesture}
            onPointerCancel={endGesture}
            title="Потяните для изменения размера"
            aria-label="Изменить размер окна референса"
            className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize flex items-end justify-end p-1 text-[#686c77] hover:text-[#f2f3f5] transition-colors touch-none"
          >
            <svg width="9" height="9" viewBox="0 0 9 9" fill="none" aria-hidden="true">
              <path
                d="M8 2L2 8M8 5.5L5.5 8"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </>
      )}
    </div>
  );
});
