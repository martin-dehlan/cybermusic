"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { Dialog } from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toast";
import { REPORT_DETAILS_MAX, REPORT_REASONS, type ReportReason, type ReportTargetType } from "../schemas";

export interface ReportTarget {
  type: ReportTargetType;
  id: number;
  /** What the user sees it as: the song's name, the track's instrument, the comment's author. */
  label: string;
}

const FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-900";

const ERRORS: Record<number, string> = {
  401: "You are signed out. Sign in again, then report it.",
  404: "This is no longer here, so there is nothing to report.",
  429: "You sent several reports in a short time. Try again later.",
};

interface ReportDialogProps {
  /** Null = closed. */
  target: ReportTarget | null;
  onClose: () => void;
}

/** Report a song, track or comment (M6.3). One per page; the report buttons set its target. */
export function ReportDialog({ target, onClose }: ReportDialogProps) {
  const { isLoggedIn } = useAuth();
  return (
    <Dialog open={target !== null} onClose={onClose} title={target ? `Report ${target.type}` : undefined}>
      {/* Mounted per target, so every report starts empty. */}
      {target &&
        (isLoggedIn ? (
          <ReportForm key={`${target.type}-${target.id}`} target={target} onClose={onClose} />
        ) : (
          <p className="text-sm text-zinc-300">
            You need an account to send a report.{" "}
            <a href="/login" className={`underline hover:text-white ${FOCUS}`}>
              Sign in
            </a>
          </p>
        ))}
      {target && (
        <p className="mt-4 border-t border-zinc-800 pt-4 text-sm text-zinc-400">
          Is it illegal?{" "}
          <a href={noticeLink(target)} className={`underline hover:text-white ${FOCUS}`}>
            Send a legal notice
          </a>
          , with or without an account.
        </p>
      )}
    </Dialog>
  );
}

/** The notice form (M6.5) with the exact place filled in. The dialog only opens on a song's page. */
function noticeLink({ type, id }: ReportTarget): string {
  const at = new URL(window.location.pathname, window.location.origin);
  if (type !== "song") at.searchParams.set(type, String(id));
  return `/notice?about=${encodeURIComponent(at.href)}`;
}

function ReportForm({ target, onClose }: { target: ReportTarget; onClose: () => void }) {
  const { toast } = useToast();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const needsDetails = reason === "other";
  // Closing does not stop a report on its way: its answer then comes as a toast, and must not
  // close a report opened meanwhile.
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const fail = (message: string) => (open.current ? setError(message) : toast(message, "error"));

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetType: target.type, targetId: target.id, reason, details }),
      });
      if (!res.ok) {
        fail(ERRORS[res.status] ?? "The report could not be sent. Try again.");
        return;
      }
      const { alreadyReported } = (await res.json()) as { alreadyReported: boolean };
      toast(alreadyReported ? `You already reported this ${target.type}` : "Report sent", alreadyReported ? "info" : "success");
      if (open.current) onClose();
    } catch {
      fail("The report could not be sent. Try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!sending && reason) void send();
      }}
      className="space-y-4"
    >
      <p className="line-clamp-3 text-sm text-zinc-400 break-words">{target.label}</p>
      <fieldset>
        <legend className="mb-1 text-sm text-zinc-300">What is wrong with it?</legend>
        {(Object.entries(REPORT_REASONS) as [ReportReason, string][]).map(([value, text]) => (
          <label key={value} className="flex items-center gap-3 py-1.5 text-sm cursor-pointer">
            <input
              type="radio"
              name={`${id}-reason`}
              value={value}
              required
              checked={reason === value}
              onChange={() => setReason(value)}
              className="h-5 w-5 shrink-0 accent-green-600"
            />
            {text}
          </label>
        ))}
      </fieldset>
      <div>
        <label htmlFor={`${id}-details`} className="mb-1 block text-sm text-zinc-300">
          Details {needsDetails ? "(required)" : "(optional)"}
        </label>
        <textarea
          id={`${id}-details`}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          rows={3}
          maxLength={REPORT_DETAILS_MAX}
          required={needsDetails}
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
          disabled={sending || !reason || (needsDetails && !details.trim())}
          className={`px-4 py-2 bg-green-700 hover:bg-green-600 disabled:opacity-50 disabled:pointer-events-none rounded-lg text-sm font-medium transition ${FOCUS}`}
        >
          {sending ? "Sending..." : "Send report"}
        </button>
      </div>
    </form>
  );
}
