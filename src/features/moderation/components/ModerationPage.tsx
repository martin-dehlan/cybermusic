"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { attachGatewayFallback } from "@/features/storage/gateway";
import { useModerationList, type ListState } from "../hooks/useModeration";
import {
  NOTICE_CATEGORIES,
  type ActionEntry,
  type ModerationListName,
  type ModerationTarget,
  type NoticeCategory,
  type NoticeItem,
  type QueueItem,
  type ReportEntry,
  type ReportReason,
  type TakedownItem,
} from "../schemas";
import { dateTime, downThenDeleted, FOCUS, OUTCOMES, reasonText, targetTitle } from "./common";
import { CloseNoticeDialog } from "./CloseNoticeDialog";
import { DecisionDialog, type Decision } from "./DecisionDialog";

const TABS: Record<ModerationListName, string> = {
  reports: "Open reports",
  notices: "Legal notices",
  takedowns: "Taken down",
  log: "Log",
  closed_notices: "Closed notices",
};
const BUTTON = `px-3 py-1.5 border border-zinc-700 rounded-lg text-sm hover:bg-zinc-800 transition ${FOCUS}`;
const DANGER = `px-3 py-1.5 border border-red-900 text-red-400 rounded-lg text-sm hover:bg-red-950 transition ${FOCUS}`;

/** The admin's page (M6.4): legal notices (M6.5), open reports, what is down, and the log of decisions. */
export function ModerationPage({ notFound }: { /** Shown to everyone who is not an admin. */ notFound: ReactNode }) {
  // The open list is in the address, so the notification about a legal notice can link to it.
  const params = useSearchParams();
  const linked = params.get("list");
  const tab = linked && Object.hasOwn(TABS, linked) ? (linked as ModerationListName) : "reports";
  const [access, setAccess] = useState<"unknown" | "signedOut" | "denied" | "ok">("unknown");
  const heading = useRef<HTMLHeadingElement>(null);
  const shared = {
    onAccess: setAccess,
    // The entry that was decided is gone: keyboard focus goes to the top of the page.
    onDecided: () => heading.current?.focus(),
  };

  if (access === "denied") return notFound;
  if (access === "signedOut") {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-3">
        <p className="text-sm text-zinc-400">Sign in to open this page.</p>
        <Link href="/login" className={`inline-block px-4 py-2 bg-white text-black rounded-lg text-sm font-medium ${FOCUS}`}>
          Sign in
        </Link>
      </div>
    );
  }
  return (
    <div className="w-full max-w-4xl mx-auto px-4 py-8">
      {/* Shown once the API has said "admin"; until then only placeholders. */}
      {access === "ok" && (
        <>
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold mb-6 focus:outline-none">
            Moderation
          </h1>
          <div className="flex flex-wrap gap-2 mb-6">
            {(Object.entries(TABS) as [ModerationListName, string][]).map(([name, label]) => (
              <button
                key={name}
                type="button"
                onClick={() => window.history.replaceState(null, "", `?list=${name}`)}
                aria-pressed={tab === name}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition ${FOCUS} ${tab === name ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-white"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </>
      )}
      {tab === "reports" && <Queue {...shared} />}
      {tab === "takedowns" && <Takedowns {...shared} />}
      {tab === "log" && <Log {...shared} />}
      {/* Another notification: read the list again. */}
      {tab === "notices" && <Notices key={params.get("new")} {...shared} />}
      {tab === "closed_notices" && <ClosedNotices {...shared} />}
    </div>
  );
}

function Placeholders() {
  return (
    <div aria-busy="true" aria-label="Loading" className="space-y-4">
      <Skeleton className="h-40" />
      <Skeleton className="h-40" />
    </div>
  );
}

/** What the static page shows until the browser has read the address. */
export function ModerationPlaceholder() {
  return (
    <div className="w-full max-w-4xl mx-auto px-4 py-8">
      <Placeholders />
    </div>
  );
}

interface ListProps {
  onAccess: (access: "signedOut" | "denied" | "ok") => void;
  onDecided: () => void;
}

function Queue({ onAccess, onDecided }: ListProps) {
  const { state, reload, retry } = useList<QueueItem>("reports", onAccess);
  const [decision, setDecision] = useState<Decision | null>(null);
  return (
    <>
      <List
        state={state}
        retry={retry}
        empty="No open reports."
        keyOf={(i) => `${i.target.type}-${i.target.id}`}
        render={({ target, reports, reportCount, reportedByOthers, lastReportId }) => (
          <>
            <Heading target={target} />
            <Content target={target} />
            <Reports reports={reports} count={reportCount} />
            <div className="flex flex-wrap gap-2">
              {target.exists && !target.isDown && (
                <button
                  type="button"
                  onClick={() => setDecision({ action: "takedown", target, reason: commonReason(reports), source: reportedByOthers ? "notice" : undefined })}
                  className={DANGER}
                >
                  Take down
                </button>
              )}
              <button type="button" onClick={() => setDecision({ action: "dismiss", target, lastReportId })} className={BUTTON}>
                Dismiss
              </button>
            </div>
          </>
        )}
        footer={state.kind === "ready" && state.more ? <p className="text-sm text-zinc-400">More reports follow once these are handled.</p> : null}
      />
      <Decide decision={decision} close={() => setDecision(null)} reload={reload} onDecided={onDecided} />
    </>
  );
}

/** The nearest takedown reason, as a preset. */
const REASON_OF: Record<NoticeCategory, ReportReason> = {
  copyright: "copyright",
  privacy: "other",
  hate: "abuse",
  child: "sexual",
  fraud: "spam",
  other: "other",
};

function Notices({ onAccess, onDecided }: ListProps) {
  const { state, reload, retry, more } = useList<NoticeItem>("notices", onAccess, "Show more");
  const [decision, setDecision] = useState<Decision | null>(null);
  const [closing, setClosing] = useState<NoticeItem | null>(null);
  const closed = useRef(false);
  return (
    <>
      <List
        state={state}
        retry={retry}
        empty="No open notices."
        keyOf={(n) => n.id}
        render={(notice) => {
          const { target } = notice;
          return (
            <>
              <Notice notice={notice} />
              {target?.exists && !target.isDown && target.type === "song" && (
                <p className="text-sm text-zinc-400">To take down only a track or a comment, open the song and report it there.</p>
              )}
              <div className="flex flex-wrap gap-2">
                {target?.exists && !target.isDown && (
                  <button
                    type="button"
                    onClick={() => setDecision({ action: "takedown", target, reason: REASON_OF[notice.category as NoticeCategory], ground: "law", source: "notice" })}
                    className={DANGER}
                  >
                    Take down
                  </button>
                )}
                <button type="button" onClick={() => setClosing(notice)} className={BUTTON}>
                  Answer and close
                </button>
              </div>
            </>
          );
        }}
        footer={more}
      />
      <Decide decision={decision} close={() => setDecision(null)} reload={reload} onDecided={onDecided} />
      <CloseNoticeDialog
        notice={closing}
        onDone={() => {
          closed.current = true;
          setClosing(null);
          reload();
        }}
        // Runs once more after the dialog has closed, like in Decide.
        onClose={() => {
          setClosing(null);
          if (closed.current) onDecided();
          closed.current = false;
        }}
      />
    </>
  );
}

function ClosedNotices({ onAccess }: ListProps) {
  const { state, retry, more } = useList<NoticeItem>("closed_notices", onAccess);
  return (
    <List
      state={state}
      retry={retry}
      empty="No closed notices."
      keyOf={(n) => n.id}
      render={(notice) => (
        <>
          <Notice notice={notice} />
          {notice.closed && (
            <div className="text-sm text-zinc-400 space-y-1">
              <p>
                Closed by {notice.closed.adminName ?? "an admin"}, {dateTime(notice.closed.at)}. {OUTCOMES[notice.closed.outcome]}
              </p>
              {notice.closed.answer && <p className="whitespace-pre-line break-words">Answer: {notice.closed.answer}</p>}
            </div>
          )}
        </>
      )}
      footer={more}
    />
  );
}

/** What came in, as plain text: the link the sender gave is never made clickable. */
function Notice({ notice }: { notice: NoticeItem }) {
  const { target } = notice;
  return (
    <>
      <div className="text-sm">
        <p className="font-medium">
          {NOTICE_CATEGORIES[notice.category as NoticeCategory] ?? notice.category}{" "}
          <span className="font-normal text-zinc-400">
            <span className="font-mono">{notice.reference}</span>, {dateTime(notice.createdAt)}
          </span>
        </p>
        <p className="text-zinc-400 break-words">From {[notice.name, notice.email].filter(Boolean).join(", ") || "someone who gave no name"}</p>
        <p className="text-zinc-400 break-all">Link given: {notice.location}</p>
      </div>
      <p className="text-sm text-zinc-300 whitespace-pre-line break-words">{notice.explanation}</p>
      {target ? (
        <>
          <Heading target={target} />
          <Content target={target} />
          {target.exists && target.isDown && <p className="text-sm text-zinc-400">This is taken down now.</p>}
        </>
      ) : (
        <p className="text-sm text-zinc-400">The link is not a song, track or comment here. Look for it by hand before you open the link.</p>
      )}
    </>
  );
}

function Takedowns({ onAccess, onDecided }: ListProps) {
  const { state, reload, retry, more } = useList<TakedownItem>("takedowns", onAccess);
  const [decision, setDecision] = useState<Decision | null>(null);
  return (
    <>
      <List
        state={state}
        retry={retry}
        empty="Nothing is taken down."
        keyOf={(i) => i.id}
        render={(item) => (
          <>
            <Heading target={item.target} />
            <Content target={item.target} />
            <Facts entry={item} verb="Taken down" />
            {item.target.exists && item.target.type !== "comment" && <p className="text-sm text-zinc-400">{filesText(item)}</p>}
            {item.target.exists && (
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => setDecision({ action: "restore", target: item.target })} className={BUTTON}>
                  Restore
                </button>
                {item.filesLeft > 0 && !item.target.filesLocked && (
                  <button type="button" onClick={() => setDecision({ action: "delete_files", target: item.target })} className={DANGER}>
                    Delete files
                  </button>
                )}
              </div>
            )}
          </>
        )}
        footer={more}
      />
      <Decide decision={decision} close={() => setDecision(null)} reload={reload} onDecided={onDecided} />
    </>
  );
}

const VERBS = { takedown: "Taken down", delete_files: "Files deleted", restore: "Restored", dismiss: "Reports dismissed" } as const;

function Log({ onAccess }: ListProps) {
  const { state, retry, more } = useList<ActionEntry>("log", onAccess);
  return (
    <List
      state={state}
      retry={retry}
      empty="No decisions yet."
      keyOf={(i) => i.id}
      render={(entry) => (
        <>
          <p className="font-medium break-words">{targetTitle(entry.target)}</p>
          <Facts entry={entry} verb={VERBS[entry.action]} />
        </>
      )}
      footer={more}
    />
  );
}

/** A list, its button for the next page, and what its answer says about access. */
function useList<T>(name: ModerationListName, onAccess: ListProps["onAccess"], moreLabel = "Show older") {
  const { state, reload, retry, loadMore } = useModerationList<T>(name, onAccess);
  const { toast } = useToast();
  const last = state.kind === "ready" ? (state.items.at(-1) as { id?: number } | undefined)?.id : undefined;
  const more =
    state.kind === "ready" && state.more && last ? (
      <button
        type="button"
        disabled={state.loadingMore}
        onClick={async () => {
          if (!(await loadMore(last))) toast("More entries could not be loaded. Try again.", "error");
        }}
        className={`${BUTTON} disabled:opacity-50`}
      >
        {state.loadingMore ? "Loading…" : moreLabel}
      </button>
    ) : null;
  return { state, reload, retry, more };
}

function Decide(props: { decision: Decision | null; close: () => void; reload: () => void; onDecided: () => void }) {
  const decided = useRef(false);
  return (
    <DecisionDialog
      decision={props.decision}
      onDone={() => {
        decided.current = true;
        props.close();
        props.reload();
      }}
      // Runs once more after the dialog has closed and the browser has put the focus back on the
      // button that opened it, which is about to go.
      onClose={() => {
        props.close();
        if (decided.current) props.onDecided();
        decided.current = false;
      }}
    />
  );
}

interface ListViewProps<T> {
  state: ListState<T>;
  retry: () => void;
  empty: string;
  keyOf: (item: T) => string | number;
  render: (item: T) => ReactNode;
  footer?: ReactNode;
}

function List<T>({ state, retry, empty, keyOf, render, footer }: ListViewProps<T>) {
  if (state.kind === "error") {
    return (
      <div className="text-center py-12 space-y-3">
        <p className="text-sm text-zinc-400">This list could not be loaded.</p>
        <button type="button" onClick={retry} className={BUTTON}>
          Try again
        </button>
      </div>
    );
  }
  if (state.kind !== "ready") {
    return <Placeholders />;
  }
  if (state.items.length === 0) return <p className="text-zinc-400 text-center py-12">{empty}</p>;
  return (
    <div className="space-y-4">
      <ul className="space-y-4">
        {state.items.map((item) => (
          <li key={keyOf(item)} className="rounded-xl border border-zinc-800 p-4 space-y-3">
            {render(item)}
          </li>
        ))}
      </ul>
      {footer}
    </div>
  );
}

function Heading({ target }: { target: ModerationTarget }) {
  const canOpen = target.exists && !target.songIsDown;
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <h2 className="font-medium break-words">{targetTitle(target)}</h2>
        {target.exists && <p className="text-sm text-zinc-400 break-words">by {target.uploaderName ?? "someone without a name"}</p>}
      </div>
      {canOpen && (
        <a
          href={`/song/${target.songId}`}
          target="_blank"
          rel="noopener noreferrer"
          className={`py-1 text-sm underline underline-offset-4 ${FOCUS}`}
        >
          Open song<span className="sr-only"> in a new tab</span>
        </a>
      )}
    </div>
  );
}

/** What the admin judges: the comment, or the audio. */
function Content({ target }: { target: ModerationTarget }) {
  if (!target.exists)
    return (
      <p className="text-sm text-zinc-400">
        {downThenDeleted(target) ? "We had taken it down, then it was deleted." : "Its owner deleted it, so there is nothing left to take down."}
      </p>
    );
  return (
    <>
      {target.type === "comment" && (
        <blockquote className="border-l-2 border-zinc-700 pl-3 text-sm whitespace-pre-line break-words">{target.label}</blockquote>
      )}
      {target.audioUrl && <Player url={target.audioUrl} label={targetTitle(target)} />}
      {target.songIsDown && target.type !== "song" && <p className="text-sm text-zinc-400">Its song is taken down, so nobody sees this either.</p>}
    </>
  );
}

function Player({ url, label }: { url: string; label: string }) {
  const [failed, setFailed] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (audio.current) return attachGatewayFallback(audio.current, url, { onExhausted: () => setFailed(true) });
  }, [url]);
  if (failed) return <p className="text-sm text-zinc-400">The audio could not be loaded.</p>;
  return <audio ref={audio} controls preload="metadata" aria-label={`Audio: ${label}`} className="w-full max-w-md" />;
}

function Reports({ reports, count }: { reports: ReportEntry[]; count: number }) {
  return (
    <div>
      <h3 className="text-sm text-zinc-400 mb-1">
        {count} {count === 1 ? "report" : "reports"}
        {count > reports.length && `, the newest ${reports.length} shown`}
      </h3>
      <ul className="space-y-2">
        {reports.map((r) => (
          <li key={r.id} className="text-sm">
            <p>
              {reasonText(r.reason)} <span className="text-zinc-400">{dateTime(r.createdAt)}</span>
            </p>
            {r.details && <p className="text-zinc-300 whitespace-pre-line break-words">{r.details}</p>}
            {r.audioReplaced && <p className="text-amber-400">The audio was changed after this report.</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Facts({ entry, verb }: { entry: ActionEntry; verb: string }) {
  return (
    <div className="text-sm text-zinc-400 space-y-1">
      <p>
        {entry.action === "takedown" && `No. ${entry.id}: `}
        {verb} by {entry.adminName ?? "an admin"}, {dateTime(entry.createdAt)}
      </p>
      {entry.reason && <p>Reason: {reasonText(entry.reason)}</p>}
      {entry.note && <p className="whitespace-pre-line break-words">Note: {entry.note}</p>}
    </div>
  );
}

function filesText({ target, filesLeft }: TakedownItem): string {
  if (target.filesLocked) return "Its files stay: the song may be minted.";
  if (filesLeft === 0) return "We host none of its files.";
  return filesLeft === 1 ? "1 of its files is still in our storage." : `${filesLeft} of its files are still in our storage.`;
}

function commonReason(reports: ReportEntry[]): ReportReason | undefined {
  const n = new Map<string, number>();
  for (const r of reports) n.set(r.reason, (n.get(r.reason) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] as ReportReason | undefined;
}
