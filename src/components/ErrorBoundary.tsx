import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Beklenmeyen bir arayüz hatası oluştu.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('SismikGoz UI error boundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#080B12] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full p-6 rounded-lg bg-[#0F141F] border border-slate-800 space-y-4">
            <h1 className="text-base font-semibold text-rose-400">
              ✖ Görüntüleme Hatası Algılandı
            </h1>
            <p className="text-xs text-slate-300 leading-relaxed">
              Veri görselleştirme sırasında beklenmeyen bir durum oluştu ({this.state.errorMessage}). Aşağıdaki düğme ile ekranı güvenle yenileyebilirsiniz.
            </p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white transition-colors cursor-pointer"
            >
              Görünümü Kurtar
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
