import React from "react";
import ReactDOM from "react-dom/client";
import "./styles.css";
import { App } from "./App";
import { startFollowing } from "./follow/driver";

// Following starts with the window and runs whether or not it is shown.
startFollowing();

/** Shows what went wrong instead of an empty window. */
class ErrorScreen extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-workspace p-8 text-center text-foreground">
        <div className="font-display text-lg font-semibold">Autopilot's window hit a problem</div>
        <pre className="max-w-full overflow-auto rounded-lg bg-panel p-3 text-left text-[12px] whitespace-pre-wrap text-warning">{String(this.state.error?.stack ?? this.state.error)}</pre>
        <button className="rounded-md bg-primary px-3 py-1.5 text-[13px] text-white" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorScreen>
      <App />
    </ErrorScreen>
  </React.StrictMode>,
);
