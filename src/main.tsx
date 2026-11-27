import React from "react";
import ReactDOM from "react-dom/client";
import "@/styles/globals.css";
import App from "@/App";
import { isOutputWindow } from "@/lib/role";
import { applyColorScheme, useAppearance } from "@/state/appearance";

// Output windows are black with no cursor from the first paint.
if (isOutputWindow) document.documentElement.classList.add("output");
else applyColorScheme(useAppearance.getState().scheme);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
