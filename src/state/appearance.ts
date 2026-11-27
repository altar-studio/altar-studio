/* Interface colour scheme for the control window (dark by default). Kept in local storage so the
 * first paint already uses it; output windows are always black and never follow it. */
import { create } from "zustand";

export type ColorScheme = "dark" | "light";

const KEY = "altar.colorScheme";

function stored(): ColorScheme {
  try {
    return localStorage.getItem(KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function applyColorScheme(scheme: ColorScheme) {
  const root = document.documentElement;
  if (root.classList.contains("output")) return;
  root.classList.toggle("light", scheme === "light");
  root.classList.toggle("dark", scheme === "dark");
  root.style.colorScheme = scheme;
}

interface AppearanceStore {
  scheme: ColorScheme;
  setScheme: (s: ColorScheme) => void;
  toggle: () => void;
}

export const useAppearance = create<AppearanceStore>((set, get) => ({
  scheme: stored(),
  setScheme: (scheme) => {
    try {
      localStorage.setItem(KEY, scheme);
    } catch {
      /* private mode: the choice lasts for this session */
    }
    applyColorScheme(scheme);
    set({ scheme });
  },
  toggle: () => get().setScheme(get().scheme === "dark" ? "light" : "dark"),
}));
