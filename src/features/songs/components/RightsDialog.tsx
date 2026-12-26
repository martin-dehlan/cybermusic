"use client";

import { useId, useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { CONTRIBUTION_LICENCE, RIGHTS_CONFIRMATION, UPLOAD_LICENCE_SUMMARY } from "@/lib/licence";

/** Audio that waits for the rights confirmation before it leaves the browser. */
export interface PendingAudio {
  /** Tells two waiting files apart, also two tries with the same one. */
  id: number;
  trackId: number;
  instrument: string;
  file: File;
  /** Recorded here, so this is the only copy: closing the dialog throws it away. */
  isTake: boolean;
  /** Why the last try failed. */
  error?: string;
}

function saveCopy(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  // Later, not now: some browsers start reading the file after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

interface RightsDialogProps {
  /** Null = closed. */
  audio: PendingAudio | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Asked before every upload (M6.2). The API refuses a track upload without it. */
export function RightsDialog({ audio, onConfirm, onCancel }: RightsDialogProps) {
  return (
    <Dialog
      open={audio !== null}
      onClose={onCancel}
      title="Confirm your rights"
      dismissible={!audio?.isTake}
    >
      {/* Mounted per file, so the box always starts unchecked. */}
      {audio && <RightsForm key={audio.id} audio={audio} onConfirm={onConfirm} onCancel={onCancel} />}
    </Dialog>
  );
}

function RightsForm({ audio, onConfirm, onCancel }: RightsDialogProps & { audio: PendingAudio }) {
  const [confirmed, setConfirmed] = useState(false);
  const checkboxId = useId();

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (confirmed) onConfirm();
      }}
      className="space-y-4 select-text"
    >
      <p className="text-sm text-zinc-400 break-words">
        {audio.instrument}: {audio.isTake ? "your new recording" : audio.file.name}
      </p>
      {audio.error && (
        <p role="alert" className="text-sm text-red-400">
          {audio.error}
          {audio.isTake && <span className="block">Save a copy to keep your recording.</span>}
        </p>
      )}
      <p className="text-sm text-zinc-300">
        {UPLOAD_LICENCE_SUMMARY}{" "}
        <a
          href={CONTRIBUTION_LICENCE.url}
          target="_blank"
          rel="noreferrer"
          className="underline hover:text-white"
        >
          Read the {CONTRIBUTION_LICENCE.shortName} licence
        </a>
      </p>
      <div className="flex items-start gap-3 rounded-lg border border-zinc-700 bg-zinc-800 p-3">
        <input
          id={checkboxId}
          type="checkbox"
          required
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
          className="mt-0.5 h-6 w-6 shrink-0 accent-green-600"
        />
        <label htmlFor={checkboxId} className="text-sm">
          {RIGHTS_CONFIRMATION}
        </label>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {audio.isTake && (
          <button
            type="button"
            onClick={() => saveCopy(audio.file)}
            className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-sm transition"
          >
            Save a copy
          </button>
        )}
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-sm transition"
        >
          {audio.isTake ? "Discard recording" : "Cancel"}
        </button>
        <button
          type="submit"
          disabled={!confirmed}
          className="px-4 py-2 bg-green-700 hover:bg-green-600 disabled:opacity-50 disabled:pointer-events-none rounded-lg text-sm font-medium transition"
        >
          Upload
        </button>
      </div>
    </form>
  );
}
