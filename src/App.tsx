import * as React from "react";

const role = new URLSearchParams(location.search).get("role") ?? "control";

const ControlApp = React.lazy(() => import("@/control/ControlApp").then((m) => ({ default: m.ControlApp })));
const AudienceApp = React.lazy(() => import("@/output/AudienceApp").then((m) => ({ default: m.AudienceApp })));
const ConfidenceApp = React.lazy(() => import("@/output/ConfidenceApp").then((m) => ({ default: m.ConfidenceApp })));
const IdentifyApp = React.lazy(() => import("@/output/IdentifyApp").then((m) => ({ default: m.IdentifyApp })));

/** Each window loads a role-specific route; the audience route renders the presentation canvas only. */
export default function App() {
  const fallback = role === "control" ? <div className="h-full bg-workspace" /> : <div className="fixed inset-0 bg-black" />;
  return (
    <React.Suspense fallback={fallback}>
      {role === "audience" ? <AudienceApp /> : role === "confidence" ? <ConfidenceApp /> : role === "identify" ? <IdentifyApp /> : <ControlApp />}
    </React.Suspense>
  );
}
