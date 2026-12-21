import { Component, type ReactNode } from "react";

/** Keeps one page's crash from blanking the whole app; moving to another page clears it. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-semibold">This page hit a problem</h1>
        <p className="mt-2 text-sm text-slate-500">Nothing in the archive was changed. Reloading usually fixes it.</p>
        <button onClick={() => window.location.reload()} className="btn-primary mt-4">
          Reload
        </button>
      </div>
    );
  }
}
