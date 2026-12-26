import React, { useEffect, useState } from 'react';
import {
  Copy,
  Check,
  RotateCcw,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import { countManualEdits, useStudioStore } from '../store/studioStore';

const MCP_SNIPPET = JSON.stringify(
  {
    mcpServers: {
      'sxz-simple-builder': {
        command: 'npx',
        args: ['tsx', 'mcp-server/index.ts'],
        cwd: '<path-to-repo>',
      },
    },
  },
  null,
  2,
);

export const BlueprintMcpTab: React.FC = React.memo(() => {
  const blueprint = useStudioStore((s) => s.blueprint);
  const editCount = useStudioStore((s) => countManualEdits(s.blueprint, s.studioState));
  const portableMode = useStudioStore((s) => s.portableMode);
  const bridgeStatus = useStudioStore((s) => s.bridgeStatus);
  const resetManualEdits = useStudioStore((s) => s.resetManualEdits);
  const applyBlueprintJson = useStudioStore((s) => s.applyBlueprintJson);
  const initBridge = useStudioStore((s) => s.initBridge);

  const [jsonText, setJsonText] = useState('');
  const [jsonDirty, setJsonDirty] = useState(false);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);

  useEffect(() => {
    if (!blueprint || jsonDirty) return;
    setJsonText(JSON.stringify(blueprint, null, 2));
    setJsonError(null);
  }, [blueprint, jsonDirty]);

  const copyText = async (text: string, setter: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(text);
      setter(true);
      window.setTimeout(() => setter(false), 1800);
    } catch {
      useStudioStore.getState().pushToast('warning', 'Не удалось скопировать в буфер обмена');
    }
  };

  const handleApplyJson = async () => {
    setApplying(true);
    setJsonError(null);
    try {
      const res = await applyBlueprintJson(jsonText);
      if (res.ok) {
        setJsonDirty(false);
      } else {
        setJsonError(res.error ?? 'Ошибка валидации JSON');
      }
    } finally {
      setApplying(false);
    }
  };

  const isPortableAppWithMcp = Boolean(
    !portableMode && bridgeStatus.isPortableApp && bridgeStatus.mcpConfigSnippet,
  );
  const activeMcpSnippet = bridgeStatus.mcpConfigSnippet?.trim() || MCP_SNIPPET;

  return (
    <div className="divide-y divide-white/[0.08]">
      {/* Mode & Sync Status */}
      <section className="p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-medium text-[#f2f3f5]">
            {portableMode ? 'Портативный режим (офлайн)' : 'Статус Bridge и MCP'}
          </span>

          {portableMode ? (
            <button
              type="button"
              onClick={() => void initBridge()}
              className="flex items-center gap-1 text-[11px] text-[#686c77] hover:text-[#f2f3f5] transition-colors cursor-pointer"
              title="Проверить подключение к локальному Bridge API"
            >
              <RefreshCw className="w-3 h-3" strokeWidth={1.6} />
              <span>Проверить</span>
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[11px] text-[#9ea2ad]">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  bridgeStatus.wsConnected
                    ? 'bg-[#3fb984]'
                    : bridgeStatus.connected
                      ? 'bg-[#d89b44]'
                      : 'bg-[#686c77]'
                }`}
              />
              <span>
                {bridgeStatus.wsConnected
                  ? 'WS активен'
                  : bridgeStatus.connected
                    ? 'HTTP активен'
                    : 'Нет связи'}
              </span>
            </span>
          )}
        </div>

        {isPortableAppWithMcp && (
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#3fb984]/[0.10] border border-[#3fb984]/30 text-[11px] text-[#8be0b8]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#3fb984] shrink-0" />
            <span className="font-medium">Портативное приложение (MCP активен)</span>
          </div>
        )}

        {/* Telemetry Row */}
        <div className="grid grid-cols-2 gap-3 text-[12px]">
          <div>
            <div className="text-[11px] text-[#686c77]">Сетка (W × D)</div>
            <div className="font-mono tabular-nums text-[#f2f3f5] mt-0.5">
              {blueprint ? `${blueprint.footprint.width} × ${blueprint.footprint.depth}` : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#686c77]">
              {portableMode ? 'Активных правок' : 'Клиенты · Правки'}
            </div>
            <div className="font-mono tabular-nums text-[#f2f3f5] mt-0.5">
              {portableMode ? editCount : `${bridgeStatus.connectedClients} · ${editCount}`}
            </div>
          </div>
        </div>

        {portableMode && (
          <p className="text-[11px] text-[#686c77] leading-relaxed">
            Чертежи, запечённые копии и референсы сохраняются локально в браузере. Используйте
            экспорт JSON для обмена файлами.
          </p>
        )}

        {/* Reset Manual Edits (Bake Copy and JSON Import/Export live in TopBar) */}
        <button
          type="button"
          disabled={!blueprint || editCount === 0}
          onClick={resetManualEdits}
          className="w-full flex items-center justify-center gap-1.5 h-8 px-2 rounded-lg text-[12px] font-medium bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors disabled:opacity-35 cursor-pointer"
          title="Сбросить ручные правки конструктора"
        >
          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span>Сбросить правки</span>
        </button>
      </section>

      {/* Server-Mode MCP Config Snippet (auto-detected for Portable App or workspace) */}
      {!portableMode && (
        <section className="p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[#f2f3f5]">Конфиг MCP</span>
            <button
              type="button"
              onClick={() => void copyText(activeMcpSnippet, setCopiedMcp)}
              className="flex items-center gap-1 h-6 px-2 rounded-md bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[11px] text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors cursor-pointer"
            >
              {copiedMcp ? (
                <>
                  <Check className="w-3 h-3 text-[#3fb984]" strokeWidth={1.8} />
                  <span>Скопировано</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" strokeWidth={1.5} />
                  <span>Копировать</span>
                </>
              )}
            </button>
          </div>
          {isPortableAppWithMcp && (
            <p className="text-[11px] text-[#686c77] leading-snug">
              Путь к <span className="font-mono text-[#9ea2ad]">Run-MCP.cmd</span> определён
              автоматически — скопируйте в настройки вашего AI-клиента.
            </p>
          )}
          <pre className="p-2.5 rounded-lg bg-[#111215] border border-white/[0.08] text-[10px] font-mono text-[#9ea2ad] overflow-x-auto leading-relaxed select-all">
            {activeMcpSnippet}
          </pre>
        </section>
      )}

      {/* Editable Blueprint JSON Inspector */}
      <section className="p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-mono text-[#f2f3f5]">blueprint.json</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void copyText(jsonText, setCopiedJson)}
              className="flex items-center gap-1 h-6 px-2 rounded-md bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[11px] text-[#9ea2ad] hover:text-[#f2f3f5] transition-colors cursor-pointer"
            >
              {copiedJson ? (
                <Check className="w-3 h-3 text-[#3fb984]" strokeWidth={1.8} />
              ) : (
                <Copy className="w-3 h-3" strokeWidth={1.5} />
              )}
              <span>Копировать</span>
            </button>
            {jsonDirty && blueprint && (
              <button
                type="button"
                onClick={() => {
                  setJsonText(JSON.stringify(blueprint, null, 2));
                  setJsonDirty(false);
                  setJsonError(null);
                }}
                className="h-6 px-2 rounded-md bg-[#1d1f25] hover:bg-[#262932] border border-white/[0.08] text-[11px] text-[#9ea2ad] cursor-pointer"
              >
                Отмена
              </button>
            )}
          </div>
        </div>

        <textarea
          value={jsonText}
          onChange={(e) => {
            setJsonText(e.target.value);
            setJsonDirty(true);
          }}
          spellCheck={false}
          rows={12}
          className="w-full p-2.5 rounded-lg bg-[#111215] border border-white/[0.08] focus:border-[#5b8ef0] text-[11px] font-mono text-[#f2f3f5] outline-none resize-y leading-snug"
        />

        {jsonError && (
          <div className="flex items-start gap-2 text-[11px] text-[#e06c75]">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.6} />
            <span className="break-words">{jsonError}</span>
          </div>
        )}

        <button
          type="button"
          disabled={!jsonText.trim() || applying}
          onClick={handleApplyJson}
          className="w-full h-8 rounded-lg text-[12px] font-medium bg-[#f2f3f5] hover:bg-white text-[#111214] transition-colors disabled:opacity-35 cursor-pointer"
        >
          {applying ? 'Применение...' : 'Применить JSON'}
        </button>
      </section>
    </div>
  );
});
