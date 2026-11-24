import { Component } from "react";

// A page that fails to draw says so and offers a way out, instead of leaving a white screen.
class PageErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previous) {
    if (this.state.failed && previous.path !== this.props.path) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-100 p-6">
        <div role="alert" className="max-w-md rounded-2xl bg-white p-8 text-center shadow-sm ring-1 ring-slate-200/70">
          <h1 className="text-2xl font-bold text-slate-800">This page could not be shown</h1>
          <p className="mt-2 text-sm text-slate-600">Something went wrong while drawing it. Reload to try again, or go back to the dashboard.</p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button type="button" className="action-btn" onClick={() => window.location.reload()}>Reload</button>
            <a className="action-btn" href="/dashboard">Dashboard</a>
          </div>
        </div>
      </main>
    );
  }
}

export default PageErrorBoundary;
