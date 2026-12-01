import * as React from "react";
import { windowRole as role } from "@/lib/role";
import { hideSplash } from "@/lib/splash";

const ControlApp = React.lazy(() => import("@/control/ControlApp").then((m) => ({ default: m.ControlApp })));
const AudienceApp = React.lazy(() => import("@/output/AudienceApp").then((m) => ({ default: m.AudienceApp })));
const ConfidenceApp = React.lazy(() => import("@/output/ConfidenceApp").then((m) => ({ default: m.ConfidenceApp })));
const IdentifyApp = React.lazy(() => import("@/output/IdentifyApp").then((m) => ({ default: m.IdentifyApp })));

/** Output windows fail to black, never to an error page; control shows a recoverable message. */
class Boundary extends React.Component<{ output: boolean; children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error(error);
    if (this.props.output) setTimeout(() => this.setState({ error: null }), 1500);
    else hideSplash();
  }
  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.output) return <div className="fixed inset-0 bg-black" />;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="font-display text-lg font-semibold">Something went wrong in this view</div>
        <div className="max-w-lg font-mono text-xs text-muted-foreground">{this.state.error.message}</div>
        <div className="text-xs text-muted-foreground">Your work is saved. The audience output is not affected.</div>
        <button className="mt-2 rounded-md bg-primary px-3 py-1.5 text-sm text-white" onClick={() => this.setState({ error: null })}>
          Try again
        </button>
      </div>
    );
  }
}

/** Each window loads a role-specific route; the audience route renders the presentation canvas only. */
export default function App() {
  const output = role !== "control";
  const fallback = output ? <div className="fixed inset-0 bg-black" /> : <div className="h-full bg-workspace" />;
  return (
    <Boundary output={output}>
      <React.Suspense fallback={fallback}>
        {role === "audience" ? <AudienceApp /> : role === "confidence" ? <ConfidenceApp /> : role === "identify" ? <IdentifyApp /> : <ControlApp />}
      </React.Suspense>
    </Boundary>
  );
}
