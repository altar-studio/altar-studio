/*
 * Altar Studio mark: four slides whose gutters form a cross, with the bottom-right slide lit.
 * Masters, lockups and icon build live in branding/ (see branding/README.md).
 */

export const BRAND = {
  ink: "#191a22",
  paper: "#f5f7fa",
  blue: "#4778ff",
  mutedOnDark: "#9aa1b2",
} as const;

/** Slide paths (top-left, top-right, bottom-left, bottom-right) in a 100×100 box. */
export const MARK_PATHS = [
  "M8 0H44A1.5 1.5 0 0 1 45.5 1.5V28.53A1.5 1.5 0 0 1 44 30.03H1.5A1.5 1.5 0 0 1 0 28.53V8A8 8 0 0 1 8 0Z",
  "M56 0H92A8 8 0 0 1 100 8V28.53A1.5 1.5 0 0 1 98.5 30.03H56A1.5 1.5 0 0 1 54.5 28.53V1.5A1.5 1.5 0 0 1 56 0Z",
  "M1.5 39.03H44A1.5 1.5 0 0 1 45.5 40.53V98.5A1.5 1.5 0 0 1 44 100H8A8 8 0 0 1 0 92V40.53A1.5 1.5 0 0 1 1.5 39.03Z",
  "M56 39.03H98.5A1.5 1.5 0 0 1 100 40.53V92A8 8 0 0 1 92 100H56A1.5 1.5 0 0 1 54.5 98.5V40.53A1.5 1.5 0 0 1 56 39.03Z",
] as const;

/** The same mark snapped to a 16 px grid (2 px gutters) for icon-sized use. */
export const MARK_PATHS_COMPACT = [
  "M9.38 0H43.75V31.25H0V9.38A9.38 9.38 0 0 1 9.38 0Z",
  "M56.25 0H90.62A9.38 9.38 0 0 1 100 9.38V31.25H56.25V0Z",
  "M0 43.75H43.75V100H9.38A9.38 9.38 0 0 1 0 90.62V43.75Z",
  "M56.25 43.75H100V90.62A9.38 9.38 0 0 1 90.62 100H56.25V43.75Z",
] as const;

/** Index of the lit (live) slide in MARK_PATHS. */
export const MARK_LIT = 3;
