import React, { Component, ErrorInfo, ReactNode } from 'react';
import { RefreshCw, AlertTriangle, WifiOff } from 'lucide-react';

export const BD_CHUNK_RELOAD_KEY = 'bd_chunk_load_failed_reload';

export function isDynamicImportError(error?: Error | { message?: string } | null): boolean {
  const msg = error?.message || '';
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('ChunkLoadError')
  );
}

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorText: string;
  isOffline: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      errorText: '',
      isOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
    };
  }

  public static getDerivedStateFromError(error: Error): State {
    const isOffline = typeof navigator !== 'undefined' ? !navigator.onLine : false;
    return {
      hasError: true,
      errorText: error.message || 'Unknown error',
      isOffline,
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught Error in BD ESPORTS MS:', error, errorInfo);

    const isOffline = typeof navigator !== 'undefined' ? !navigator.onLine : false;
    if (isOffline) {
      // Never force reload while offline: keep the UI stable and show offline notice
      this.setState({ isOffline: true });
      return;
    }

    // Only attempt automated recovery for dynamic chunk / module loading failures
    if (isDynamicImportError(error)) {
      try {
        const hasReloaded = typeof window !== 'undefined' && window.sessionStorage?.getItem(BD_CHUNK_RELOAD_KEY);
        if (!hasReloaded) {
          // Record single reload attempt for this session; will only be cleared after successful app boot
          window.sessionStorage?.setItem(BD_CHUNK_RELOAD_KEY, '1');
          this.handleReload();
        }
      } catch {}
    }
  }

  private handleReload = () => {
    try {
      localStorage.removeItem('bd_temp_cache');
      if ('caches' in window) {
        caches.keys().then((names) => {
          names.forEach((name) => caches.delete(name));
        });
      }
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistrations().then((registrations) => {
          registrations.forEach((registration) => registration.update());
        });
      }
    } catch {}
    window.location.reload();
  };

  private handleRetry = () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.setState({ isOffline: true });
      return;
    }
    this.handleReload();
  };

  public render() {
    if (this.state.hasError) {
      if (this.state.isOffline) {
        return (
          <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6 text-center select-none font-sans">
            <div className="w-16 h-16 rounded-3xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center mb-4 shadow-lg shadow-amber-950/50">
              <WifiOff className="w-8 h-8 text-amber-400" />
            </div>
            <h2 className="text-xl font-bold text-slate-100 mb-2">ইন্টারনেট সংযোগ নেই</h2>
            <p className="text-sm text-slate-400 max-w-xs mb-6 leading-relaxed">
              আপনার ডিভাইসে ইন্টারনেট সংযোগ পরীক্ষা করে পুনরায় চেষ্টা করুন।
            </p>
            <button
              onClick={this.handleRetry}
              className="flex items-center gap-2 px-6 py-3 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 active:scale-95 text-slate-950 font-bold rounded-2xl shadow-lg transition"
            >
              <RefreshCw className="w-4 h-4" />
              পুনরায় চেষ্টা করুন (Retry)
            </button>
          </div>
        );
      }

      return (
        <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6 text-center select-none font-sans">
          <div className="w-16 h-16 rounded-3xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center mb-4 shadow-lg shadow-rose-950/50">
            <AlertTriangle className="w-8 h-8 text-rose-400" />
          </div>
          <h2 className="text-xl font-bold text-slate-100 mb-2">সাময়িক সমস্যা হয়েছে</h2>
          <p className="text-sm text-slate-400 max-w-xs mb-6 leading-relaxed">
            অ্যাপটি স্বয়ংক্রিয়ভাবে রিস্টার্ট করতে নিচের বাটনে চাপ দিন।
          </p>
          <button
            onClick={this.handleReload}
            className="flex items-center gap-2 px-6 py-3 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 active:scale-95 text-slate-950 font-bold rounded-2xl shadow-lg transition"
          >
            <RefreshCw className="w-4 h-4" />
            রিলোড করুন (Reload App)
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
