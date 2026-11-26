/* Window role for this webview. Output windows receive it from a Rust initialization script;
 * the query string is a fallback for the browser-only UI preview. */
interface Injected {
  role?: string;
  session?: string;
  n?: number;
  name?: string;
  w?: number;
  h?: number;
}

const injected: Injected = (window as unknown as { __ALTAR__?: Injected }).__ALTAR__ ?? {};
const query = new URLSearchParams(location.search);

export const windowRole: string = injected.role ?? query.get("role") ?? "control";
export const windowSession: string = injected.session ?? query.get("session") ?? "";
export const identifyInfo = {
  n: String(injected.n ?? query.get("n") ?? "?"),
  name: injected.name ?? query.get("name") ?? "",
  w: injected.w ?? query.get("w"),
  h: injected.h ?? query.get("h"),
};
export const isOutputWindow = windowRole !== "control";
