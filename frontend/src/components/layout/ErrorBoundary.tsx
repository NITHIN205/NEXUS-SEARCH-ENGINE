import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** Changing this key clears the error (e.g. when the user navigates elsewhere). */
  resetKey?: string;
}

interface State {
  error: Error | null;
}

/** Catches render errors so a failure never leaves a blank screen. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('NEXUS UI error', error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="relative z-10 mx-auto flex min-h-[70vh] max-w-2xl flex-col justify-center px-6">
        <p className="label !text-signal">System fault // interface</p>
        <h1 className="mt-4 font-display text-3xl font-light tracking-tight text-ink md:text-4xl">
          This view failed to render.
        </h1>
        <p className="mt-4 text-ink-2">
          The rest of NEXUS is still running. The error was logged to the browser console.
        </p>
        <pre className="panel mt-6 overflow-x-auto p-4 font-mono text-xs text-[#ff8aa0]">{this.state.error.message}</pre>
        <div className="mt-8 flex gap-3">
          <button className="btn btn-primary" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
          <button
            className="btn"
            onClick={() => {
              window.location.hash = '#/';
              window.location.reload();
            }}
          >
            Reload NEXUS
          </button>
        </div>
      </div>
    );
  }
}
