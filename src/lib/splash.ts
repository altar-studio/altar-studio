/* In-window splash screen (#splash in index.html). The control window opens after the small launch
 * window (splash.html) and shows this from its first paint; it stays up for at least SPLASH_MIN_MS
 * and until the workspace has loaded, then fades out. */

const SPLASH_MIN_MS = 1000;
/** Whatever happens during startup, never leave the operator stuck behind the splash. */
const SPLASH_MAX_MS = 15000;
const FADE_MS = 450;

let leaving = false;

/** Shortcuts must not act on the workspace while it is still hidden. */
function swallowKeys(e: KeyboardEvent) {
  if (!leaving) e.stopImmediatePropagation();
}

/** Call once, before anything else installs key handlers. */
export function installSplash() {
  if (!document.getElementById("splash")) return;
  window.addEventListener("keydown", swallowKeys, true);
  setTimeout(hideSplash, Math.max(0, SPLASH_MAX_MS - performance.now()));
}

/** Fades the splash out once it has been up for SPLASH_MIN_MS (counted from page load). Safe to call repeatedly. */
export function hideSplash() {
  const splash = document.getElementById("splash");
  if (leaving || !splash) return;
  leaving = true;
  setTimeout(() => {
    window.removeEventListener("keydown", swallowKeys, true);
    splash.classList.add("splash-out");
    setTimeout(() => {
      splash.remove();
      document.documentElement.classList.remove("booting");
    }, FADE_MS + 50);
  }, Math.max(0, SPLASH_MIN_MS - performance.now()));
}

/** Output windows never show it. */
export function removeSplash() {
  document.getElementById("splash")?.remove();
}
