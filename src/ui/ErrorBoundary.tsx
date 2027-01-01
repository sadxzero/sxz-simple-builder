import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

export interface ErrorBoundaryProps {
  title?: string;
  children: React.ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  public static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      hasError: true,
      errorMessage,
    };
  }

  public componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error(`[ErrorBoundary: ${this.props.title ?? 'panel'}]`, error, info.componentStack);
  }

  private handleReload = (): void => {
    this.setState({ hasError: false, errorMessage: null });
    this.props.onReset?.();
  };

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const panelTitle = this.props.title ?? 'Панель интерфейса';

    return (
      <div className="flex-1 min-w-0 min-h-0 flex items-center justify-center p-6 bg-[#111317] text-[#f3f5f8]">
        <div className="w-full max-w-[380px] rounded-xl bg-[#181b21] border border-white/[0.10] p-5 space-y-3 shadow-xl shadow-black/50">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-[#e5a93c] shrink-0 mt-0.5" strokeWidth={1.6} />
            <div className="min-w-0 space-y-1">
              <h2 className="text-[15px] font-semibold text-[#f3f5f8]">
                Ошибка в разделе «{panelTitle}»
              </h2>
              <p className="text-[13px] text-[#9aa3b2] leading-snug break-words">
                {this.state.errorMessage || 'Произошла непредвиденная ошибка отрисовки.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={this.handleReload}
            className="w-full h-9 px-3 rounded-lg flex items-center justify-center gap-2 text-[14px] font-medium bg-[#4d88ff] hover:bg-[#3c78f2] text-white transition-colors duration-150 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" strokeWidth={1.7} />
            <span>Перезагрузить панель</span>
          </button>
        </div>
      </div>
    );
  }
}
