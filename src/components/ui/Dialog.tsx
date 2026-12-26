"use client";

import { useEffect, useRef } from "react";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  title?: string;
  /** False: no close button and Escape does nothing; the content has its own way out. */
  dismissible?: boolean;
}

export function Dialog({ open, onClose, children, title, dismissible = true }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // After every render, not only when `open` changes: the browser closes the element on Escape
    // by itself, and the owner may keep it open to ask about the next thing.
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  });

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        if (!dismissible) e.preventDefault();
      }}
      onClose={() => {
        // This event comes late: the dialog may already be open again.
        if (ref.current?.open) return;
        // Browsers let a second Escape through even when the first was refused: open it again.
        if (!dismissible && open) ref.current?.showModal();
        else onClose();
      }}
      className="m-auto backdrop:bg-black/60 bg-zinc-900 text-white rounded-xl p-0 max-w-lg w-full border border-zinc-700"
    >
      <div className="p-6">
        {title && (
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold">{title}</h2>
            {dismissible && (
              <button
                onClick={onClose}
                aria-label="Close"
                className="text-zinc-400 hover:text-white text-xl"
              >
                &times;
              </button>
            )}
          </div>
        )}
        {children}
      </div>
    </dialog>
  );
}
