/* Display arrangement map for the Displays and outputs dialog (FR23). */
import type { MonitorInfo } from "./types";

export interface MapBox {
  key: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DisplayMap {
  width: number;
  height: number;
  boxes: MapBox[];
}

/**
 * Scale the displays' desktop rectangles (`bounds`, where they tile without overlapping) into a
 * box of at most `maxWidth`×`maxHeight`, keeping their real arrangement and proportions.
 */
export function layoutDisplays(monitors: Pick<MonitorInfo, "key" | "bounds">[], maxWidth: number, maxHeight: number): DisplayMap {
  if (monitors.length === 0) return { width: 0, height: 0, boxes: [] };
  const minX = Math.min(...monitors.map((m) => m.bounds.x));
  const minY = Math.min(...monitors.map((m) => m.bounds.y));
  const maxX = Math.max(...monitors.map((m) => m.bounds.x + m.bounds.width));
  const maxY = Math.max(...monitors.map((m) => m.bounds.y + m.bounds.height));
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const scale = Math.min(maxWidth / spanX, maxHeight / spanY);
  return {
    width: spanX * scale,
    height: spanY * scale,
    boxes: monitors.map((m) => ({
      key: m.key,
      left: (m.bounds.x - minX) * scale,
      top: (m.bounds.y - minY) * scale,
      width: m.bounds.width * scale,
      height: m.bounds.height * scale,
    })),
  };
}
