"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeResponse } from "../web/route.ts";
import type { CardStatus } from "../card/words.ts";
import type { Activity, View } from "../web/view.ts";
import { ApprovalCard } from "./card.tsx";

const REFRESH_MS = 2000;
/**
 * Buttons stay locked for a moment after each result. Without this, the second
 * click of a double-click could land on a different card that just moved up.
 */
const SETTLE_MS = 800;

type Change = (path: string, body: object) => void;

export function Dashboard({ initial }: { initial: View }) {
  const [view, setView] = useState(initial);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const result = useRef<HTMLParagraphElement>(null);

  const refresh = useCallback(async () => {
    if (working.current) return;
    try {
      const response = await fetch("/api/state", { cache: "no-store" });
      const body = (await response.json()) as View & { message?: string };
      // A change may have started while this was loading, and its answer is newer.
      if (working.current) return;
      if (response.ok) setView(body);
      setProblem(response.ok ? null : (body.message ?? "Something went wrong."));
    } catch {
      setProblem("Preflight is not answering. What you see may be out of date.");
    }
  }, []);

  useEffect(() => {
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => { clearInterval(timer); };
  }, [refresh]);

  const send = async (path: string, body: object) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const answer = (await response.json()) as Partial<ChangeResponse>;
      if (answer.view) setView(answer.view);
      setMessage(answer.message ?? "Something went wrong.");
    } catch {
      setMessage("Preflight did not answer. Check recent activity before trying again.");
    }
    // The button that was pressed may be gone, so keyboard users land on the result.
    result.current?.focus();
    setTimeout(() => {
      working.current = false;
      setBusy(false);
    }, SETTLE_MS);
  };
  const change: Change = (path, body) => void send(path, body);
  const locked = busy || problem !== null;

  return (
    <>
      <header className="bar">
        <h1>Preflight</h1>
        <PauseSwitch paused={view.paused} locked={locked} change={change} />
      </header>
      <main className="board">
        {problem !== null && <p className="problem" role="alert">{problem}</p>}
        <p className="result" role="status" tabIndex={-1} ref={result}>{message}</p>
        <section aria-labelledby="waiting" className="waiting">
          <h2 id="waiting">Waiting for you{view.waiting.length > 0 && ` (${view.waiting.length})`}</h2>
          {view.waiting.length === 0 && (
            <div className="empty">
              <p>Nothing needs your approval.</p>
              <p className="note">New requests appear here on their own. Small, safe changes run without asking and are listed under recent activity.</p>
            </div>
          )}
          {view.waiting.map((card) => (
            <ApprovalCard
              key={card.approvalId}
              status={card.status}
              words={card.words}
              locked={locked}
              paused={view.paused}
              note={view.paused ? "Resume the agent to approve" : `${card.minutesLeft} ${card.minutesLeft === 1 ? "minute" : "minutes"} left to answer`}
              onApprove={() => { change("/api/approve", { approvalId: card.approvalId }); }}
              onReject={() => { change("/api/reject", { actionId: card.actionId }); }}
            />
          ))}
        </section>
        <section aria-labelledby="recent" className="recent">
          {view.earlier.length > 0 && (
            <div className="earlier">
              <h2 id="earlier">Earlier changes</h2>
              <ul aria-labelledby="earlier">
                {view.earlier.map((item) => (
                  <ActivityRow key={item.actionId} item={item} locked={locked} change={change} />
                ))}
              </ul>
            </div>
          )}
          <h2 id="recent">Recent activity</h2>
          {view.recent.length === 0 && <p className="quiet">The agent has not asked for anything yet.</p>}
          <ul>
            {view.recent.map((item) => (
              <ActivityRow key={item.actionId} item={item} locked={locked} change={change} />
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}

function PauseSwitch({ paused, locked, change }: { paused: boolean; locked: boolean; change: Change }) {
  return (
    <div className="pause" data-paused={paused}>
      <p>{paused ? "Agent is paused. Nothing it asks for can run." : "Agent is on. Safe changes run without asking you."}</p>
      <button type="button" className="secondary" aria-disabled={locked} onClick={() => { if (!locked) change("/api/pause", { paused: !paused }); }}>
        {paused ? "Resume agent" : "Pause agent"}
      </button>
    </div>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The coloured band says more. This is the short form for the list. */
const LABEL: Record<CardStatus, string> = {
  waiting: "Waiting",
  again: "Waiting",
  done: "Done",
  blocked: "Blocked",
  rejected: "Rejected",
  expired: "Ran out of time",
  changed: "Store changed",
  undone: "Undone",
  failed: "Failed",
};

function ActivityRow({ item, locked, change }: { item: Activity; locked: boolean; change: Change }) {
  // The full request below lists every reason.
  const why = item.words ? item.why.slice(0, 2) : item.why;
  return (
    <li className="activity">
      <p className="what">{capital(item.change)}</p>
      <p><strong className="mark" data-status={item.status}>{LABEL[item.status]}</strong></p>
      <p className="when note">{ago(item.minutesAgo)}</p>
      {why.length > 0 && <ul className="why">{why.map((text) => <li key={text}>{text}</li>)}</ul>}
      {item.undoButton !== null && (
        <button type="button" className="secondary" aria-disabled={locked} aria-label={`${item.undoButton}. Agent asked to: ${item.change}`}
          onClick={() => { if (!locked) change("/api/undo", { actionId: item.actionId }); }}>
          {item.undoButton}
        </button>
      )}
      {item.words && (
        <details>
          <summary>Full request</summary>
          <ApprovalCard status={item.status} words={item.words} />
        </details>
      )}
    </li>
  );
}

function ago(minutes: number): string {
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}
