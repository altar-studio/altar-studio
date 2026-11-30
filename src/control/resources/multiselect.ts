/* Batch selection for lists and grids: click selects one, Ctrl/Cmd+click toggles, Shift+click and
 * Shift+arrow keys select a range from the anchor, Ctrl+A selects everything, Escape keeps one. */
import * as React from "react";

type Mods = { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean };

export interface MultiSelect {
  /** Selected IDs in list order. */
  selected: string[];
  has: (id: string) => boolean;
  /** The item last clicked or reached with the keyboard. */
  cursor: string | null;
  /** Handle a click. Returns true for a plain click (the caller then opens or stages that item). */
  click: (id: string, e: Mods) => boolean;
  /** Right-click: keep the selection when it already holds the item, otherwise select just it.
   *  Returns the IDs the context menu acts on. */
  contextOn: (id: string) => string[];
  /** Arrow keys, Shift+arrows, Ctrl+A and Escape. Calls `onMove` when a plain arrow moves the cursor. */
  onKeyDown: (e: React.KeyboardEvent, onMove?: (id: string) => void) => void;
  set: (ids: string[], cursor?: string | null) => void;
  clear: () => void;
}

/**
 * @param ids  every item in display order
 * @param columns  for grids: how many items are in a row (Up/Down then move a whole row)
 */
export function useMultiSelect(ids: string[], columns?: () => number): MultiSelect {
  const [sel, setSel] = React.useState<Set<string>>(() => new Set());
  const [cursor, setCursor] = React.useState<string | null>(null);
  const anchor = React.useRef<string | null>(null);

  // Forget items that left the list (deleted, archived or filtered out).
  const key = ids.join("\u0000");
  React.useEffect(() => {
    const present = new Set(ids);
    setSel((s) => {
      const keep = [...s].filter((id) => present.has(id));
      return keep.length === s.size ? s : new Set(keep);
    });
    if (anchor.current && !present.has(anchor.current)) anchor.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const range = (a: string, b: string) => {
    const i = ids.indexOf(a);
    const j = ids.indexOf(b);
    if (i < 0 || j < 0) return [b];
    return ids.slice(Math.min(i, j), Math.max(i, j) + 1);
  };

  const set = (next: string[], c: string | null = next[next.length - 1] ?? null) => {
    setSel(new Set(next));
    setCursor(c);
  };

  const click = (id: string, e: Mods) => {
    if (e.shiftKey) {
      const from = anchor.current ?? cursor ?? id;
      anchor.current = from;
      const r = range(from, id);
      // Ctrl+Shift adds the range to what is already selected.
      if (e.ctrlKey || e.metaKey) setSel((s) => new Set([...s, ...r]));
      else setSel(new Set(r));
      setCursor(id);
      return false;
    }
    if (e.ctrlKey || e.metaKey) {
      setSel((s) => {
        const n = new Set(s);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        return n;
      });
      anchor.current = id;
      setCursor(id);
      return false;
    }
    anchor.current = id;
    set([id], id);
    return true;
  };

  const contextOn = (id: string) => {
    if (sel.has(id)) return ids.filter((x) => sel.has(x));
    anchor.current = id;
    set([id], id);
    return [id];
  };

  const onKeyDown = (e: React.KeyboardEvent, onMove?: (id: string) => void) => {
    if (!ids.length) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === "a") {
      e.preventDefault();
      anchor.current = ids[0];
      set(ids, ids[ids.length - 1]);
      return;
    }
    if (e.key === "Escape" && sel.size > 1) {
      e.preventDefault();
      e.stopPropagation();
      set(cursor ? [cursor] : [], cursor);
      return;
    }
    const cols = Math.max(1, columns?.() ?? 1);
    const step =
      e.key === "ArrowDown" ? cols : e.key === "ArrowUp" ? -cols : columns && e.key === "ArrowRight" ? 1 : columns && e.key === "ArrowLeft" ? -1 : 0;
    if (!step || e.altKey) return;
    e.preventDefault();
    const i = cursor ? ids.indexOf(cursor) : -1;
    const j = i < 0 ? (step > 0 ? 0 : ids.length - 1) : Math.max(0, Math.min(ids.length - 1, i + step));
    const next = ids[j];
    if (e.shiftKey) {
      const from = anchor.current ?? cursor ?? next;
      anchor.current = from;
      setSel(new Set(range(from, next)));
      setCursor(next);
    } else {
      anchor.current = next;
      set([next], next);
      onMove?.(next);
    }
  };

  return {
    selected: ids.filter((id) => sel.has(id)),
    has: (id) => sel.has(id),
    cursor,
    click,
    contextOn,
    onKeyDown,
    set,
    clear: () => set([], null),
  };
}

/** Column count of a CSS grid, for Up/Down in grid views. */
export function gridColumns(el: HTMLElement | null): number {
  if (!el) return 1;
  return getComputedStyle(el).gridTemplateColumns.split(" ").filter(Boolean).length || 1;
}
