import React from "react";
import ReactDOM from "react-dom/client";
import "@/styles/globals.css";
import App from "@/App";
import { isOutputWindow } from "@/lib/role";
import { installSplash, removeSplash } from "@/lib/splash";
import { installVideoRecovery } from "@/render/videoRecovery";
import { applyColorScheme, applyInterface, useAppearance } from "@/state/appearance";

installVideoRecovery();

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

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
