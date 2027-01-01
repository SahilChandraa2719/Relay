import React from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected interface error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Relay UI ErrorBoundary caught:', error);
  }

  handleReload = () => {
    this.setState({ hasError: false, message: '' });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      let friendly = 'Something interrupted this view. Your encrypted keys and saved data remain safe.';
      try {
        const parsed = JSON.parse(this.state.message) as { error?: string };
        if (parsed?.error) friendly = parsed.error;
      } catch {
        if (this.state.message.length < 220) friendly = this.state.message;
      }

      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F8F9FB] dark:bg-[#0B0D11] px-6 py-12 text-slate-900 dark:text-slate-100">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#12151B] p-8">
            <div className="flex items-center gap-3 text-red-600 dark:text-red-400">
              <ShieldAlert className="h-6 w-6 shrink-0" />
              <h1 className="text-lg font-semibold">View interrupted</h1>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              {friendly}
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap"
            >
              <RefreshCw className="h-4 w-4" />
              Restore session
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
