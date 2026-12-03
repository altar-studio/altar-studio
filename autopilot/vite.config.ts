/* Autopilot's window. It has no packages of its own: everything resolves from Altar Studio's
 * node_modules in the folder above, and "@" points at Altar Studio's src so the two apps share
 * the interface styles and components. */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

export default defineConfig(() => ({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "../src"),
    },
  },
  clearScreen: false,
  server: {
    port: 1430,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
    fs: { allow: [path.resolve(import.meta.dirname, "..")] },
  },
  build: { target: "es2022" },
}));
