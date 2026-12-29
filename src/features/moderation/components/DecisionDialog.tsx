"use client";

import { useId, useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toast";
import { IPFS_DELETE_NOTE } from "@/features/storage/schemas";
import { sendDecision } from "../hooks/useModeration";
import {
  BASIS_MAX,
  FACTS_MAX,
  GROUNDS,
  MODERATION_NOTE_MAX,
  REPORT_REASONS,
  SOURCES,
  type Ground,
  type ModerateInput,
  type ModerateResult,
  type ModerationAction,
  type ModerationTarget,
  type ReportReason,
  type Source,
} from "../schemas";
import { FOCUS_IN_DIALOG as FOCUS, targetTitle } from "./common";

export interface Decision {
  action: ModerationAction;
  target: ModerationTarget;
  /** Takedown: what the reports say, preselected. */
  reason?: ReportReason;
  /** Takedown because of a legal notice: preselected. */
  ground?: Ground;
  /** Takedown: preselected when someone else reported it. */
  source?: Source;
  /** Dismiss: the newest report on screen. */
  lastReportId?: number;
}

const COPY: Record<ModerationAction, { title: string; button: string; busy: string; done: string }> = {
  takedown: { title: "Take down", button: "Take down", busy: "Taking down…", done: "Taken down" },
  delete_files: { title: "Delete files", button: "Delete files", busy: "Deleting…", done: "Files deleted" },
  restore: { title: "Restore", button: "Restore", busy: "Restoring…", done: "Restored" },
  dismiss: { title: "Dismiss reports", button: "Dismiss reports", busy: "Dismissing…", done: "Reports dismissed" },
};

const ERRORS: Record<number, string> = {
  401: "You are signed out. Sign in again, then retry.",
  403: "Your account is not an admin any more.",
  404: "Its owner deleted it in the meantime. Close this and reload the page.",
  409: "This changed in the meantime. Close this and look again.",
  429: "Too many decisions at once. Wait a minute, then retry.",
};

interface DecisionDialogProps {
  /** Null = closed. */
  decision: Decision | null;
  onClose: () => void;
  /** After a decision went through. */
  onDone: () => void;
}

/** Confirm a decision, with a note for the log. */
export function DecisionDialog({ decision, onClose, onDone }: DecisionDialogProps) {
  return (
    <Dialog open={decision !== null} onClose={onClose} title={decision ? COPY[decision.action].title : undefined}>
      {decision && (
        <DecisionForm
          key={`${decision.action}-${decision.target.type}-${decision.target.id}`}
          decision={decision}
          onClose={onClose}
          onDone={onDone}
        />
      )}
    </Dialog>
  );
}

function DecisionForm({ decision, onClose, onDone }: { decision: Decision; onClose: () => void; onDone: () => void }) {
  const { action, target } = decision;
  const { toast } = useToast();
  const [reason, setReason] = useState<ReportReason>(decision.reason ?? "copyright");
  const [ground, setGround] = useState<Ground | null>(decision.ground ?? null);
  const [source, setSource] = useState<Source | null>(decision.source ?? null);
  const [basis, setBasis] = useState("");
  const [facts, setFacts] = useState("");
  const [note, setNote] = useState("");
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const copy = COPY[action];
  const incomplete = action === "takedown" && (!ground || !source || !basis.trim() || !facts.trim());
  const destructive = action === "takedown" || action === "delete_files";

  const send = async () => {
    if (incomplete) return;
    setSending(true);
    setError(null);
    const at = { targetType: target.type, targetId: target.id, note };
    const input: ModerateInput =
      action === "takedown"
        ? { action, ...at, reason, ground: ground!, source: source!, basis, facts, deleteFiles, files: target.files }
        : action === "dismiss"
          ? { action, ...at, lastReportId: decision.lastReportId ?? 0 }
          : action === "delete_files"
            ? { action, ...at, files: target.files }
            : { action, ...at };
    const result = await sendDecision(input);
    setSending(false);
    if ("status" in result) {
      setError(ERRORS[result.status] ?? "That did not work. Try again.");
      return;
    }
    const problem = fileProblem(result);
    toast(problem ? `${action === "takedown" ? "Taken down. " : ""}${problem}` : copy.done, problem ? "error" : "success");
    onDone();
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!sending) void send();
      }}
      className="space-y-4"
    >
      <p className="line-clamp-3 text-sm font-medium break-words">{targetTitle(target)}</p>
      <p className="text-sm text-zinc-300">{explain(action, target)}</p>

      {action === "takedown" && (
        <fieldset>
          <legend className="mb-1 text-sm text-zinc-300">Reason the uploader is told</legend>
          {(Object.entries(REPORT_REASONS) as [ReportReason, string][]).map(([value, text]) => (
            <label key={value} className="flex items-center gap-3 py-1.5 text-sm cursor-pointer">
              <input
                type="radio"
                name={`${id}-reason`}
                value={value}
                checked={reason === value}
                onChange={() => setReason(value)}
                className="h-5 w-5 shrink-0 accent-green-600"
              />
              {text}
            </label>
          ))}
        </fieldset>
      )}

      {action === "takedown" && (
        <>
          <fieldset>
            <legend className="mb-1 text-sm text-zinc-300">What the decision rests on</legend>
            {(Object.entries(GROUNDS) as [Ground, string][]).map(([value, text]) => (
              <label key={value} className="flex items-center gap-3 py-1.5 text-sm cursor-pointer">
                <input
                  type="radio"
                  name={`${id}-ground`}
                  required
                  checked={ground === value}
                  onChange={() => setGround(value)}
                  className="h-5 w-5 shrink-0 accent-green-600"
                />
                {text}
              </label>
            ))}
          </fieldset>
          <div>
            <label htmlFor={`${id}-basis`} className="mb-1 block text-sm text-zinc-300">
              Which law or rule
            </label>
            <input
              id={`${id}-basis`}
              value={basis}
              onChange={(e) => setBasis(e.target.value)}
              required
              maxLength={BASIS_MAX}
              className={`w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm ${FOCUS}`}
            />
          </div>
          <div>
            <label htmlFor={`${id}-facts`} className="mb-1 block text-sm text-zinc-300">
              Why (the uploader reads this)
            </label>
            <textarea
              id={`${id}-facts`}
              value={facts}
              onChange={(e) => setFacts(e.target.value)}
              rows={3}
              required
              maxLength={FACTS_MAX}
              aria-describedby={`${id}-facts-hint`}
              className={`w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm ${FOCUS}`}
            />
            <p id={`${id}-facts-hint`} className="mt-1 text-xs text-zinc-400">
              Say what you found and why it breaks the law or rule. Don&apos;t name who reported it.
            </p>
          </div>
          <fieldset>
            <legend className="mb-1 text-sm text-zinc-300">How we came to it (a mail counts as a report)</legend>
            {(Object.entries(SOURCES) as [Source, string][]).map(([value, text]) => (
              <label key={value} className="flex items-center gap-3 py-1.5 text-sm cursor-pointer">
                <input
                  type="radio"
                  name={`${id}-source`}
                  required
                  checked={source === value}
                  onChange={() => setSource(value)}
                  className="h-5 w-5 shrink-0 accent-green-600"
                />
                {text}
              </label>
            ))}
          </fieldset>
        </>
      )}

      {action === "takedown" && target.type !== "comment" && (
        <div>
          <label className={`flex items-start gap-3 text-sm ${target.filesLocked ? "text-zinc-400" : "cursor-pointer"}`}>
            <input
              type="checkbox"
              checked={deleteFiles}
              disabled={target.filesLocked}
              onChange={(e) => setDeleteFiles(e.target.checked)}
              aria-describedby={`${id}-files`}
              className="h-5 w-5 shrink-0 accent-green-600"
            />
            Also delete the {target.type === "song" ? "files, every track's audio included" : "audio"}
          </label>
          <p id={`${id}-files`} className="mt-1 pl-8 text-xs text-zinc-400">
            {target.filesLocked
              ? "Not possible: the song may be minted, and the token points at its files."
              : `You can't undo this. ${IPFS_DELETE_NOTE}`}
          </p>
        </div>
      )}

      <div>
        <label htmlFor={`${id}-note`} className="mb-1 block text-sm text-zinc-300">
          Note for the log (optional)
        </label>
        <textarea
          id={`${id}-note`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          maxLength={MODERATION_NOTE_MAX}
          className={`w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm ${FOCUS}`}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className={`px-4 py-2 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-sm transition ${FOCUS}`}
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={sending || incomplete}
          className={`px-4 py-2 ${destructive ? "bg-red-700 hover:bg-red-600" : "bg-green-700 hover:bg-green-600"} disabled:opacity-50 disabled:pointer-events-none rounded-lg text-sm font-medium transition ${FOCUS}`}
        >
          {sending ? copy.busy : copy.button}
        </button>
      </div>
    </form>
  );
}

function explain(action: ModerationAction, target: ModerationTarget): string {
  if (action === "dismiss") return "The reports are closed and nothing else changes. Nobody is told.";
  if (action === "delete_files") return `Its files are removed from our storage. You can't undo this. ${IPFS_DELETE_NOTE}`;
  if (action === "restore" && target.songIsDown && target.type !== "song")
    return `The takedown of this ${target.type} ends, but its song is still down, so it stays hidden. The uploader is told.`;
  if (action === "restore")
    return `Everyone can see this ${target.type} again, and the uploader is told. Files that were deleted do not come back.`;
  const mix = target.mayBeInMix ? " The song's mix may still contain it: listen to it too." : "";
  return `This ${target.type} is hidden from everyone, its uploader included. They get a notification that leads to the reasons below. You can restore it later.${mix}`;
}

function fileProblem({ files }: ModerateResult): string | null {
  if (!files) return null;
  if (files.failed > 0) return "Some files could not be deleted. Try again under Taken down.";
  if (files.keptInUse > 0) return "Some files stay, because other songs use them too.";
  return null;
}
