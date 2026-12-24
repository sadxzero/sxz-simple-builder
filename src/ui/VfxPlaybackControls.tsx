import React from 'react';
import { Pause, Play, ChevronLeft, ChevronRight } from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { ParamResetButton, isParamModified } from './ParamResetButton';
import { EditableNumber } from './EditableNumber';

export const VFX_FPS = 24;
export const VFX_MAX_FRAME = 47;

export const VfxPlaybackControls: React.FC<{ compact?: boolean }> = React.memo(
  ({ compact = false }) => {
    const vfxPaused = useStudioStore((s) => s.studioState?.vfxPaused ?? false);
    const vfxFrame = useStudioStore((s) => s.studioState?.vfxFrame ?? 0);
    const setVfxPaused = useStudioStore((s) => s.setVfxPaused);
    const setVfxFrame = useStudioStore((s) => s.setVfxFrame);

    const timeLabel = `${(vfxFrame / VFX_FPS).toFixed(2)}с`;
    const frameModified = isParamModified(vfxFrame, 0, 0.5);
    const pct = (vfxFrame / VFX_MAX_FRAME) * 100;

    return (
      <div className={compact ? 'space-y-2' : 'space-y-2.5'}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[11px] font-medium text-[#c5c9d4] truncate">
              Анимация VFX
            </span>
            <span className="px-1.5 py-0.5 rounded bg-[#111215] border border-white/[0.08] text-[9.5px] font-mono text-[#7c8496]">
              24 FPS
            </span>
          </div>

          <button
            type="button"
            onClick={() => setVfxPaused(!vfxPaused)}
            className={`h-6 px-2 rounded-md border flex items-center gap-1 text-[11px] font-medium transition-colors cursor-pointer ${
              vfxPaused
                ? 'bg-[#262932] border-[#5b8ef0]/40 text-[#f2f3f5]'
                : 'bg-[#1d1f25] border-white/[0.08] text-[#9ea2ad] hover:text-[#f2f3f5]'
            }`}
            title={
              vfxPaused
                ? 'Возобновить анимацию 24 FPS (Space)'
                : 'Поставить анимацию на паузу (Space)'
            }
          >
            {vfxPaused ? (
              <>
                <Play className="w-3 h-3 text-[#5b8ef0]" strokeWidth={1.8} />
                <span>Старт</span>
              </>
            ) : (
              <>
                <Pause className="w-3 h-3" strokeWidth={1.8} />
                <span>Пауза</span>
              </>
            )}
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#9ea2ad]">Кадр для рендера</span>
            <div className="flex items-center gap-1">
              <EditableNumber
                value={vfxFrame}
                min={0}
                max={VFX_MAX_FRAME}
                step={1}
                decimals={0}
                prefix="#"
                onChange={(v) => setVfxFrame(Math.round(v))}
                ariaLabel="Кадр для рендера"
                widthClass="w-10"
              />
              <span className="font-mono tabular-nums text-[#686c77] text-[10.5px]">
                {timeLabel}
              </span>
              <ParamResetButton
                modified={frameModified}
                onReset={() => setVfxFrame(0, { pause: vfxPaused })}
                label="Кадр для рендера"
                defaultLabel="#0"
                paramId="vfx.frame"
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setVfxFrame((vfxFrame + VFX_MAX_FRAME) % (VFX_MAX_FRAME + 1))}
              className="h-6 w-6 rounded-md bg-[#111215] border border-white/[0.08] hover:border-white/[0.16] flex items-center justify-center text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors cursor-pointer shrink-0"
              title="Предыдущий кадр"
              aria-label="Предыдущий кадр VFX"
            >
              <ChevronLeft className="w-3.5 h-3.5" strokeWidth={1.6} />
            </button>

            <input
              type="range"
              min={0}
              max={VFX_MAX_FRAME}
              step={1}
              value={vfxFrame}
              style={{ '--slider-pct': `${pct}%` } as React.CSSProperties}
              onChange={(e) => setVfxFrame(parseInt(e.target.value, 10))}
              className="studio-slider flex-1"
              aria-label="Кадр анимации VFX для рендера"
            />

            <button
              type="button"
              onClick={() => setVfxFrame((vfxFrame + 1) % (VFX_MAX_FRAME + 1))}
              className="h-6 w-6 rounded-md bg-[#111215] border border-white/[0.08] hover:border-white/[0.16] flex items-center justify-center text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors cursor-pointer shrink-0"
              title="Следующий кадр"
              aria-label="Следующий кадр VFX"
            >
              <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.6} />
            </button>
          </div>
        </div>
      </div>
    );
  },
);
