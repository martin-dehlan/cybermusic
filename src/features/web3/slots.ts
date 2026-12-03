"use client";

/**
 * Registry of wallet "slots": places in the page where wallet UI should appear. It imports no
 * wallet code, so pages and the server bundle stay free of wagmi/RainbowKit. The single
 * WalletRoot (loaded in the browser only) reads this registry and renders each slot's UI into
 * its element through a portal, all under ONE provider tree. Two provider trees on one page
 * listed every wallet twice in the RainbowKit modal.
 */
export type SlotKind = "button" | "sign-in" | "link-wallet" | "mint";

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
    const prev = slots.find((s) => s.id === slot.id);
    // Parents pass a fresh props object on every render: skip the emit when nothing changed.
    if (prev && prev.kind === slot.kind && prev.el === slot.el && shallowEqual(prev.props, slot.props)) return;
    slots = prev ? slots.map((s) => (s.id === slot.id ? slot : s)) : [...slots, slot];
    emit();
  },
  remove(id: string) {
    slots = slots.filter((s) => s.id !== id);
    emit();
  },
};

function shallowEqual(a: object, b: object): boolean {
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
