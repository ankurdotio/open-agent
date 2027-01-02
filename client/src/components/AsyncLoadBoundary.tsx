import { Component } from 'react';
import type { ReactNode } from 'react';

type Props = {
  children: ReactNode;
  label: string;
};

type State = { failed: boolean };

/** Provides a reload recovery path when a lazy chunk or its page fails to render. */
export class AsyncLoadBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <main className="grid min-h-screen place-items-center bg-background p-6 text-center">
          <div className="max-w-md space-y-4">
            <h1 role="alert" className="font-display text-2xl">Unable to load {this.props.label}</h1>
            <p className="text-sm text-muted">Reload the application to try again.</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-accent-text hover:bg-accent-hover"
            >
              Reload application
            </button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
