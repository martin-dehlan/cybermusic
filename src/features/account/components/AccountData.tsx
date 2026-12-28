"use client";

import { useEffect, useId, useRef, useState } from "react";
import { IPFS_DELETE_NOTE } from "@/features/storage/schemas";
import { DELETE_CONFIRM_WORD } from "../schemas";
import { useDeleteAccount } from "../hooks/useDeleteAccount";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black";

/** Your data: download it as JSON, or delete the account (#12). Own profile only. */
export function AccountData() {
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const { state, remove, signInAgain } = useDeleteAccount();
  const inputId = useId();
  const hintId = useId();
  const deleting = state.kind === "deleting";
  const deleteButton = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  // Cancel unmounts the form: put focus back on the button that opened it.
  useEffect(() => {
    if (wasConfirming.current && !confirming) deleteButton.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  return (
    <div className="space-y-4">
      <div>
        <a
          href="/api/users/me/export"
          download
          className={`inline-block px-3 py-1.5 border border-zinc-700 rounded-lg text-sm hover:bg-zinc-800 transition ${FOCUS}`}
        >
          Download your data
        </a>
        <p className="text-xs text-zinc-400 mt-1">Your profile, songs, tracks, comments, uploads, reports and decisions about your content as a JSON file.</p>
      </div>
      <p>
        <a href="/statements" className={`inline-block text-sm underline underline-offset-4 ${FOCUS}`}>
          Decisions about your content
        </a>
      </p>

      {!confirming ? (
        <button
          ref={deleteButton}
          type="button"
          onClick={() => setConfirming(true)}
          className={`px-3 py-1.5 border border-red-900 text-red-400 rounded-lg text-sm hover:bg-red-950 transition ${FOCUS}`}
        >
          Delete account
        </button>
      ) : (
        <form
          className="space-y-3 p-3 rounded-lg border border-red-900"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim().toLowerCase() === DELETE_CONFIRM_WORD) remove();
          }}
        >
          <p id={hintId} className="text-sm text-zinc-300">
            This deletes your profile, your comments and the songs only you worked on. Songs others
            contributed to, and minted songs, stay without your name. Reports you sent stay without your name and text. {IPFS_DELETE_NOTE} You can&apos;t
            undo this.
          </p>
          <div>
            <label htmlFor={inputId} className="block text-xs text-zinc-400 mb-1">
              Type &quot;{DELETE_CONFIRM_WORD}&quot; to confirm
            </label>
            <input
              id={inputId}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              aria-describedby={hintId}
              autoComplete="off"
              autoFocus
              className={`w-full max-w-xs px-3 py-1.5 bg-zinc-900 border border-zinc-700 rounded-lg text-sm ${FOCUS}`}
            />
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={deleting || typed.trim().toLowerCase() !== DELETE_CONFIRM_WORD}
              className={`px-3 py-1.5 bg-red-700 text-white rounded-lg text-sm hover:bg-red-600 disabled:opacity-50 transition ${FOCUS}`}
            >
              {deleting ? "Deleting…" : "Delete my account"}
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => {
                setConfirming(false);
                setTyped("");
              }}
              className={`px-3 py-1.5 border border-zinc-700 rounded-lg text-sm hover:bg-zinc-800 transition ${FOCUS}`}
            >
              Cancel
            </button>
          </div>
          {state.kind === "error" && (
            <p role="alert" className="text-sm text-red-400">
              Your account could not be deleted. Try again.
            </p>
          )}
          {state.kind === "reauth" && (
            <div role="alert" className="space-y-2">
              <p className="text-sm text-zinc-300">
                Deleting your account needs a recent sign-in. Sign in again, then delete it from your profile.
              </p>
              <button
                type="button"
                onClick={signInAgain}
                className={`px-3 py-1.5 border border-zinc-700 rounded-lg text-sm hover:bg-zinc-800 transition ${FOCUS}`}
              >
                Sign in again
              </button>
            </div>
          )}
          {state.kind === "signedOut" && (
            <p role="alert" className="text-sm text-red-400">
              You are signed out. <a href="/login" className="underline">Sign in again</a>, then retry.
            </p>
          )}
        </form>
      )}
    </div>
  );
}
