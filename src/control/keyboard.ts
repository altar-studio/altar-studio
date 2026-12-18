/* App-scoped keyboard map and focus precedence (FR21, spec "Keyboard shortcuts and focus rules").
 * Text composition, dialogs and ordinary text editing take precedence; shortcuts never capture keys
 * from other applications. The Enter gesture is processed once, here, in the control window (KEY05). */
import { isTextInput } from "@/lib/utils";
import { usePresent, syncLogo } from "@/state/present";
import { useService } from "@/state/service";
import { useUI } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";
import { toggleListening } from "./resources/Listening";
import { toggleAutopilotPause } from "./present/AutopilotPill";

export const SHORTCUTS: { keys: string; action: string; scope: string }[] = [
  { keys: "Tab / Shift+Tab", action: "Next / previous workspace section", scope: "Outside text editing" },
  { keys: "Ctrl+Tab / Ctrl+Shift+Tab", action: "Next / previous workspace section", scope: "Anywhere, including fields" },
  { keys: "Tab or Space", action: "Accept or advance reference part", scope: "Scripture reference field" },
  { keys: "Enter", action: "Send selected target to Preview", scope: "Main View, schedule, scripture entry" },
  { keys: "Enter Enter", action: "Send the same ready target Live", scope: "Within the double-tap interval" },
  { keys: "Click or Enter", action: "Send a slide Live in one step", scope: "Main View with Staging off; the live verse list beside Main View" },
  { keys: "Double-click", action: "Send Live in one step", scope: "Main View with Staging on; scripture search results and chapter verses" },
  { keys: "Ctrl/Cmd+Enter", action: "Go Live immediately", scope: "Valid ready target" },
  { keys: "Ctrl+L", action: "Show the held logo breaker", scope: "Anywhere, including scripture entry" },
  { keys: "PageDown / PageUp", action: "Next / previous live slide", scope: "Operator context" },
  { keys: "Arrow keys", action: "Move staged selection or tree focus", scope: "Main View, schedule, lists" },
  { keys: "B", action: "Black", scope: "Outside text fields" },
  { keys: "C", action: "Clear Text", scope: "Outside text fields" },
  { keys: "R", action: "Return to content", scope: "Outside text fields" },
  { keys: "Shift+Space", action: "Stop Media", scope: "Outside text fields" },
  { keys: "H", action: "Remove all lower thirds", scope: "Outside text fields" },
  { keys: "M", action: "Start or stop listening for scripture", scope: "Outside text fields" },
  { keys: "A", action: "Pause or resume Autopilot", scope: "Outside text fields, while Autopilot is on" },
  { keys: "Ctrl+Z / Ctrl+Y", action: "Undo / redo schedule edits", scope: "Outside text fields" },
  { keys: "Escape", action: "Cancel pending gesture / close popup", scope: "Control window" },
  { keys: "F1", action: "Shortcut help", scope: "Control window" },
];

function inDialog(el: EventTarget | null) {
  return el instanceof HTMLElement && !!el.closest('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]');
}

export function installKeyboard() {
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    const ui = useUI.getState();
    const present = usePresent.getState();
    const ws = useWorkspace.getState();
    const target = e.target;
    const typing = isTextInput(target);
    const dialog = inDialog(target) || !!document.querySelector('[role="dialog"][data-state="open"]');
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key;

    // F1 and Escape are always available.
    if (key === "F1") {
      e.preventDefault();
      ui.setShortcutsOpen(true);
      return;
    }
    if (key === "Escape") {
      present.cancelGesture("escape");
      if (!dialog && typing) (target as HTMLElement).blur();
      return;
    }
    if (ui.page !== "present") return;

    // Ctrl+L works even from scripture entry (it does not require leaving the field).
    if (ctrl && !e.shiftKey && key.toLowerCase() === "l" && !dialog) {
      e.preventDefault();
      present.cancelGesture("logo");
      void syncLogo().then(() => present.setMode("logo"));
      return;
    }
    if (ctrl && key === "Tab" && !dialog) {
      e.preventDefault();
      present.cancelGesture("section");
      ui.cycleSection(e.shiftKey ? -1 : 1, ws.settings.hiddenSections);
      return;
    }
    if (ctrl && key === "Enter" && !dialog) {
      e.preventDefault();
      void present.goLive();
      return;
    }
    if (dialog) return; // modal controls take precedence

    // Scripture reference field handles its own Enter (it flushes and validates first).
    const inRef = target instanceof HTMLElement && target.dataset.scriptureRef === "true";
    if (typing && !inRef) return;
    if (inRef) return;

    if (key === "Tab") {
      e.preventDefault();
      present.cancelGesture("section");
      ui.cycleSection(e.shiftKey ? -1 : 1, ws.settings.hiddenSections);
      return;
    }
    if (key === "Enter") {
      // Buttons keep their native Enter activation.
      if (target instanceof HTMLButtonElement && !target.dataset.enterGesture) return;
      e.preventDefault();
      const ctxEl = target instanceof HTMLElement ? target.closest("[data-gesture-context]") : null;
      const ctx = ctxEl?.getAttribute("data-gesture-context") || "main";
      // With the live item slides closed, one Enter in Main View goes Live straight away.
      if (ctxEl && ctx === "main" && !ui.liveDetailsOpen && !e.repeat) {
        void present.goLive();
        return;
      }
      void present.enterGesture(e, ctx);
      return;
    }
    if (key === "PageDown" || key === "PageUp") {
      e.preventDefault();
      void present.liveStep(key === "PageDown" ? 1 : -1);
      return;
    }
    if (key === " " && e.shiftKey) {
      e.preventDefault();
      void present.stopMedia();
      return;
    }
    if (ctrl && key.toLowerCase() === "z") {
      e.preventDefault();
      useService.getState().undo();
      return;
    }
    if (ctrl && (key.toLowerCase() === "y" || (e.shiftKey && key.toLowerCase() === "z"))) {
      e.preventDefault();
      useService.getState().redo();
      return;
    }
    if (ctrl || e.altKey) return;
    switch (key.toLowerCase()) {
      case "b":
        e.preventDefault();
        void present.setMode(present.live?.mode === "black" ? "content" : "black");
        return;
      case "c":
        e.preventDefault();
        void present.toggleClearText();
        return;
      case "r":
        e.preventDefault();
        void present.setMode("content");
        return;
      case "h":
        e.preventDefault();
        void import("@/lib/api").then(({ api }) => api.liveOverlay("hideAll"));
        return;
      case "m":
        e.preventDefault();
        void toggleListening();
        return;
      case "a":
        e.preventDefault();
        toggleAutopilotPause();
        return;
    }
    // Arrow keys in Main View move staged selection only.
    const inMain = target instanceof HTMLElement && !!target.closest("[data-mainview]");
    if (inMain && (key === "ArrowRight" || key === "ArrowLeft" || key === "ArrowDown" || key === "ArrowUp")) {
      e.preventDefault();
      const cols = Number((target as HTMLElement).closest("[data-mainview]")?.getAttribute("data-cols") ?? 4);
      const delta = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : key === "ArrowDown" ? cols : -cols;
      present.moveSelection(delta);
    }
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}
