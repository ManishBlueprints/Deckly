import { Component, Suspense, type ReactNode } from "react";

interface RouteErrorBoundaryProps {
  children: ReactNode;
  loadingFallback: ReactNode;
  navigationKey: string;
}

interface RouteErrorBoundaryState {
  hasError: boolean;
  navigationKey: string;
}

export class RouteErrorBoundary extends Component<
  RouteErrorBoundaryProps,
  RouteErrorBoundaryState
> {
  state: RouteErrorBoundaryState = {
    hasError: false,
    navigationKey: this.props.navigationKey,
  };

  static getDerivedStateFromError(): Pick<RouteErrorBoundaryState, "hasError"> {
    return { hasError: true };
  }

  static getDerivedStateFromProps(
    props: RouteErrorBoundaryProps,
    state: RouteErrorBoundaryState,
  ): RouteErrorBoundaryState | null {
    if (props.navigationKey === state.navigationKey) return null;
    return { hasError: false, navigationKey: props.navigationKey };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-ui-canvas p-6 text-center text-ui-text">
          <div className="w-full max-w-md space-y-4 rounded-[var(--ui-radius-major)] border border-ui-border bg-ui-surface p-6 shadow-[var(--ui-shadow-surface)]">
            <div role="alert" className="space-y-2">
              <h1 className="text-lg font-bold">We couldn’t load this page</h1>
              <p className="text-sm text-ui-muted">Reload the page to try again.</p>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-[var(--ui-radius-control)] bg-ui-primary px-6 py-2.5 text-sm font-bold text-ui-primary-text transition-all hover:brightness-105"
            >
              Reload page
            </button>
          </div>
        </div>
      );
    }

    return (
      <Suspense fallback={this.props.loadingFallback}>
        {this.props.children}
      </Suspense>
    );
  }
}
