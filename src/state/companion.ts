/* Altar Companion: paired phones, pairing invitations and the decoder service's state, kept
 * current from `companion:state` events. Control window only. */
import * as React from "react";
import { create } from "zustand";
import { api, type CompanionState, listen } from "@/lib/api";

interface Store {
  state: CompanionState | null;
  set: (s: CompanionState) => void;
}

export const useCompanionStore = create<Store>((set) => ({
  state: null,
  set: (state) => set({ state }),
}));

let started = false;

/** Start listening (and start the decoder service, which `companion_state` does on first use). */
export function startCompanion() {
  if (started) return;
  started = true;
  void listen<CompanionState>("companion:state", (s) => useCompanionStore.getState().set(s));
  void api
    .companionState()
    .then((s) => useCompanionStore.getState().set(s))
    .catch(() => {});
}

export function useCompanion(): CompanionState | null {
  React.useEffect(() => startCompanion(), []);
  return useCompanionStore((s) => s.state);
}
