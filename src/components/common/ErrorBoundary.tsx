import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'An unexpected UI error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('StartPlan ErrorBoundary caught:', error, info);
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="h-full flex items-center justify-center bg-app-canvas p-6">
        <div className="max-w-md w-full rounded-xl border border-critical/30 bg-app-surface p-6 text-center space-y-4 shadow-lg">
          <div className="mx-auto h-12 w-12 rounded-full bg-critical-soft text-critical flex items-center justify-center">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-bold text-text-primary">Something went wrong</h1>
          <p className="text-xs font-mono text-text-muted break-words bg-app-surface-alt p-3 rounded border border-app-border">
            {this.state.message}
          </p>
          <p className="text-xs text-text-secondary">
            Your project data remains safely stored in local IndexedDB.
          </p>
          <button
            type="button"
            onClick={this.handleReload}
            className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-brand hover:bg-brand-hover text-white text-sm font-semibold cursor-pointer"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Reload Application</span>
          </button>
        </div>
      </div>
    );
  }
}
