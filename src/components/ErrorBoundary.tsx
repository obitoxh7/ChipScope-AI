import React from "react";

export class ErrorBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <main role="alert" className="p-8 text-slate-100 bg-slate-950 min-h-screen"><h1 className="text-xl">This view could not be displayed</h1><p className="my-4">Your report was not validated. Reload to return to a fresh session.</p><button className="p-3 border rounded" onClick={() => window.location.reload()}>Reload application</button></main>;
    return this.props.children;
  }
}
