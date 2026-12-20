/**
 * React error boundary, copied from CommandMAPS (CivicMaps-preview civicmaps/commandmaps).
 *
 * Without this, an unhandled error anywhere in the render tree (most often
 * thrown asynchronously by `@vis.gl/react-google-maps` when the Google Maps
 * script fails to authenticate or hits a deprecated `places` API) unmounts
 * the entire app -- which the user experiences as "the dashboard crashed
 * and logged me out 3-5 seconds after sign-in".
 *
 * Catching the error here keeps the auth context, router, and chrome alive
 * so the user can recover with a single click (or auto-recover if the
 * underlying transient -- e.g. a Maps script load race -- has resolved).
 */
import { Component, type ReactNode } from "react";

interface ErrorBoundaryProps {
  /** Friendly fallback shown in place of the crashed subtree. */
  fallback?: (error: Error, reset: () => void) => ReactNode;
  /** Optional label included in console output to identify which boundary tripped. */
  label?: string;
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string }): void {
    const label = this.props.label ?? "app";
    console.error(`[ErrorBoundary:${label}]`, error, info.componentStack ?? "");
  }

  reset = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    if (this.props.fallback) return this.props.fallback(error, this.reset);

    return <DefaultFallback error={error} reset={this.reset} />;
  }
}

function DefaultFallback({
  error,
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <div
      role="alert"
      className="min-h-screen flex items-center justify-center bg-civic-primary px-4"
    >
      <div className="w-full max-w-md bg-civic-surface rounded-xl shadow-sm p-8 text-center">
        <h1 className="text-xl font-bold font-display mb-2">
          Something went wrong
        </h1>
        <p className="text-sm text-civic-neutral-500 mb-4">
          The console hit an unexpected error. You are still signed in -- try
          reloading the page or click below to retry.
        </p>
        <p className="text-xs text-civic-neutral-400 font-mono break-words mb-6">
          {error.message || "Unknown error"}
        </p>
        <div className="flex gap-2 justify-center">
          <button
            type="button"
            onClick={reset}
            className="px-4 py-2 rounded-lg bg-civic-primary text-white text-sm font-semibold hover:opacity-90"
          >
            Try again
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-lg border border-civic-neutral-200 text-sm font-semibold hover:bg-civic-neutral-50"
          >
            Reload
          </button>
        </div>
      </div>
    </div>
  );
}
