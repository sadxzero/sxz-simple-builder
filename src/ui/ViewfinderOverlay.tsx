import React, { useCallback, useEffect, useRef } from 'react';
import type { CameraPreset, ExportOptions } from '../types/blueprint';
import type { ViewfinderFrameRect } from '../engine/SceneManager';
import { useStudioStore } from '../store/studioStore';

export interface ViewfinderOverlayProps {
  getFrameRect: (options: ExportOptions) => ViewfinderFrameRect | null;
  registerSync: (syncFn: (() => void) | null) => void;
}

function buildCornerBracketsPath(x: number, y: number, size: number): string {
  const arm = Math.max(4, Math.min(14, size * 0.25));
  const x2 = x + size;
  const y2 = y + size;
  return [
    // Top-left
    `M${x},${y + arm} V${y} H${x + arm}`,
    // Top-right
    `M${x2 - arm},${y} H${x2} V${y + arm}`,
    // Bottom-right
    `M${x2},${y2 - arm} V${y2} H${x2 - arm}`,
    // Bottom-left
    `M${x + arm},${y2} H${x} V${y2 - arm}`,
  ].join(' ');
}

function buildCenterCrosshairPath(cx: number, cy: number): string {
  const outer = 7;
  const gap = 2;
  return [
    `M${cx - outer},${cy} H${cx - gap}`,
    `M${cx + gap},${cy} H${cx + outer}`,
    `M${cx},${cy - outer} V${cy - gap}`,
    `M${cx},${cy + gap} V${cy + outer}`,
  ].join(' ');
}

const ViewfinderOverlayCanvas: React.FC<ViewfinderOverlayProps> = React.memo(
  ({ getFrameRect, registerSync }) => {
    const rootRef = useRef<HTMLDivElement>(null);
    const svgRef = useRef<SVGSVGElement>(null);
    const maskPathRef = useRef<SVGPathElement>(null);
    const frameRectRef = useRef<SVGRectElement>(null);
    const bracketsPathRef = useRef<SVGPathElement>(null);
    const safeRectRef = useRef<SVGRectElement>(null);
    const crosshairPathRef = useRef<SVGPathElement>(null);
    const badgeWrapRef = useRef<HTMLDivElement>(null);
    const mismatchPillRef = useRef<HTMLSpanElement>(null);

    // Granular subscriptions only for label & re-sync triggers when export settings change
    const resolution = useStudioStore((s) => s.exportOptions.resolution);
    const framing = useStudioStore((s) => s.exportOptions.framing);
    const marginRatio = useStudioStore((s) => s.exportOptions.marginRatio);
    const includeGroundShadow = useStudioStore((s) => s.exportOptions.includeGroundShadow);
    const enforceLockedAngle = useStudioStore((s) => s.exportOptions.enforceLockedAngle);
    const cameraPreset: CameraPreset = useStudioStore(
      (s) => s.studioState?.camera.preset ?? 'trimetric_25_50',
    );
    const cameraLocked = useStudioStore((s) => s.studioState?.camera.locked ?? true);

    // Imperative 60fps SVG/DOM sync: zero React state updates during camera pan/zoom/orbit!
    const syncFrame = useCallback(() => {
      const root = rootRef.current;
      const svg = svgRef.current;
      const maskPath = maskPathRef.current;
      const frameRect = frameRectRef.current;
      const bracketsPath = bracketsPathRef.current;
      const safeRect = safeRectRef.current;
      const crosshairPath = crosshairPathRef.current;
      const badgeWrap = badgeWrapRef.current;
      const mismatchPill = mismatchPillRef.current;

      if (
        !root ||
        !svg ||
        !maskPath ||
        !frameRect ||
        !bracketsPath ||
        !safeRect ||
        !crosshairPath ||
        !badgeWrap ||
        !mismatchPill
      ) {
        return;
      }

      const st = useStudioStore.getState();
      const effectiveOptions: ExportOptions = {
        ...st.exportOptions,
        cameraPreset: st.studioState?.camera.preset ?? 'trimetric_25_50',
      };

      const rect = getFrameRect(effectiveOptions);
      if (!rect || rect.size <= 2 || rect.viewportWidth <= 0 || rect.viewportHeight <= 0) {
        root.style.opacity = '0';
        return;
      }

      root.style.opacity = '1';

      const w = rect.viewportWidth;
      const h = rect.viewportHeight;
      const x = Math.round(rect.x);
      const y = Math.round(rect.y);
      const size = Math.round(rect.size);

      svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

      // Outer matte dark letterbox mask (evenodd cutout around exact 1:1 square)
      maskPath.setAttribute(
        'd',
        `M0,0 H${w} V${h} H0 Z M${x},${y} H${x + size} V${y + size} H${x} Z`,
      );

      // Crisp 1px outer 1:1 frame border
      frameRect.setAttribute('x', String(x + 0.5));
      frameRect.setAttribute('y', String(y + 0.5));
      frameRect.setAttribute('width', String(Math.max(1, size - 1)));
      frameRect.setAttribute('height', String(Math.max(1, size - 1)));

      // 14px corner L-brackets
      bracketsPath.setAttribute('d', buildCornerBracketsPath(x, y, size));

      // Subtle inner dashed safe-margin hairline (e.g. 8% export margin)
      const inset = Math.round(rect.innerMarginPx);
      const safeSize = size - inset * 2;
      if (inset > 1 && safeSize > 12) {
        safeRect.style.display = '';
        safeRect.setAttribute('x', String(x + inset + 0.5));
        safeRect.setAttribute('y', String(y + inset + 0.5));
        safeRect.setAttribute('width', String(Math.max(1, safeSize - 1)));
        safeRect.setAttribute('height', String(Math.max(1, safeSize - 1)));
      } else {
        safeRect.style.display = 'none';
      }

      // Ultra-subtle center crosshair tick
      crosshairPath.setAttribute(
        'd',
        buildCenterCrosshairPath(x + size / 2, y + size / 2),
      );

      // Anchor matte badge cleanly to top-left corner of the 1:1 frame
      const badgeX = Math.max(10, Math.min(w - 220, x + 10));
      const badgeY = Math.max(10, Math.min(h - 38, y + 10));
      badgeWrap.style.transform = `translate3d(${badgeX}px, ${badgeY}px, 0)`;

      // Toggle quiet amber mismatch pill imperatively
      mismatchPill.style.display = rect.cameraMatchesExport ? 'none' : 'inline-flex';
    }, [getFrameRect]);

    useEffect(() => {
      registerSync(syncFrame);
      syncFrame();
      return () => {
        registerSync(null);
      };
    }, [registerSync, syncFrame]);

    useEffect(() => {
      syncFrame();
    }, [
      syncFrame,
      resolution,
      framing,
      marginRatio,
      includeGroundShadow,
      enforceLockedAngle,
      cameraPreset,
      cameraLocked,
    ]);

    const presetLabel = cameraPreset === 'isometric' ? '30°/30°' : '25°/50°';

    return (
      <div
        ref={rootRef}
        data-viewfinder-overlay="true"
        style={{ opacity: 0 }}
        className="pointer-events-none absolute inset-0 z-10 overflow-hidden select-none"
        aria-hidden="true"
      >
        <svg
          ref={svgRef}
          className="w-full h-full block"
          preserveAspectRatio="none"
        >
          {/* Matte dark outer letterbox mask */}
          <path
            ref={maskPathRef}
            fill="rgba(15, 16, 18, 0.54)"
            fillRule="evenodd"
          />

          {/* Crisp 1px 1:1 frame border */}
          <rect
            ref={frameRectRef}
            fill="none"
            stroke="rgba(242, 243, 245, 0.72)"
            strokeWidth={1}
          />

          {/* Subtle inner dashed safe-margin hairline */}
          <rect
            ref={safeRectRef}
            fill="none"
            stroke="rgba(242, 243, 245, 0.34)"
            strokeWidth={1}
            strokeDasharray="4 4"
          />

          {/* 14px corner L-brackets */}
          <path
            ref={bracketsPathRef}
            fill="none"
            stroke="#f2f3f5"
            strokeOpacity={0.95}
            strokeWidth={2}
            strokeLinecap="square"
            strokeLinejoin="miter"
          />

          {/* Ultra-subtle center crosshair tick */}
          <path
            ref={crosshairPathRef}
            fill="none"
            stroke="rgba(242, 243, 245, 0.36)"
            strokeWidth={1}
            strokeLinecap="square"
          />
        </svg>

        {/* Compact matte label anchored to top-left corner of the 1:1 frame */}
        <div
          ref={badgeWrapRef}
          className="absolute top-0 left-0 flex flex-wrap items-center gap-2 will-change-transform"
        >
          <div className="inline-flex items-center gap-2 h-7 px-2.5 rounded-lg bg-[#181b21]/[0.92] border border-white/[0.12] text-[13px] tabular-nums text-[#f3f5f8] shadow-lg shadow-black/40 whitespace-nowrap">
            <span>
              Кадр 1:1 · {resolution}×{resolution} · {presetLabel}
            </span>
            <kbd className="text-[#9aa3b2] font-normal">Tab</kbd>
          </div>

          <span
            ref={mismatchPillRef}
            style={{ display: 'none' }}
            className="items-center h-7 px-2.5 rounded-lg bg-[#181b21]/[0.94] border border-[#e5a93c]/45 text-[13px] font-medium text-[#e5a93c] shadow-lg shadow-black/35 whitespace-nowrap"
          >
            Экспорт вернёт ракурс
          </span>
        </div>
      </div>
    );
  },
);

export const ViewfinderOverlay: React.FC<ViewfinderOverlayProps> = React.memo(
  ({ getFrameRect, registerSync }) => {
    const showViewfinder = useStudioStore((s) => s.showViewfinder);
    if (!showViewfinder) return null;
    return (
      <ViewfinderOverlayCanvas
        getFrameRect={getFrameRect}
        registerSync={registerSync}
      />
    );
  },
);
