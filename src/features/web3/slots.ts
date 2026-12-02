"use client";

/**
 * Registry of wallet "slots": places in the page where wallet UI should appear. It imports no
 * wallet code, so pages and the server bundle stay free of wagmi/RainbowKit. The single
 * WalletRoot (loaded in the browser only) reads this registry and renders each slot's UI into
 * its element through a portal, all under ONE provider tree. Two provider trees on one page
 * listed every wallet twice in the RainbowKit modal.
 */
export type SlotKind = "button" | "sign-in" | "mint";

export interface Slot {
  id: string;
  kind: SlotKind;
  el: HTMLElement;
  props: object;
}

let slots: readonly Slot[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const slotStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot: () => slots,
  getServerSnapshot: (): readonly Slot[] => [],
  set(slot: Slot) {
    slots = [...slots.filter((s) => s.id !== slot.id), slot];
    emit();
  },
  remove(id: string) {
    slots = slots.filter((s) => s.id !== id);
    emit();
  },
};
