/* Runs the measuring tool (autopilot/scripts/measure-cli.ts) through Vite, so the follower and Altar
 * Studio's "@/" imports resolve exactly as they do in the app:
 *
 *   npm run autopilot:measure -- <recording folder>... [options]   (options: see measure-cli.ts) */
import path from "node:path";
import { createServer } from "vite";

const root = path.resolve(import.meta.dirname, "../..");
const server = await createServer({
  root,
  configFile: false,
  logLevel: "error",
  appType: "custom",
  resolve: { alias: { "@": path.join(root, "src") } },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
try {
  const { main } = await server.ssrLoadModule("/autopilot/scripts/measure-cli.ts");
  process.exitCode = await main(process.argv.slice(2));
} finally {
  await server.close();
}
