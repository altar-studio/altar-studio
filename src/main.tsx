import React from "react";
import ReactDOM from "react-dom/client";
import "@/styles/globals.css";
import App from "@/App";
import { checkMediaHost } from "@/lib/api";
import { isOutputWindow } from "@/lib/role";
import { installSplash, removeSplash } from "@/lib/splash";
import { applyColorScheme, applyInterface, useAppearance } from "@/state/appearance";

// Output windows are black with no cursor from the first paint, and never follow interface settings.
if (isOutputWindow) {
  document.documentElement.classList.add("output");
  removeSplash();
} else {
  installSplash();
  const { scheme, ui } = useAppearance.getState();
  applyColorScheme(scheme);
  applyInterface(ui);
}

void checkMediaHost().then(() =>
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  ),
);
