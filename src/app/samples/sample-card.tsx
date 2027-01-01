"use client";

import { useEffect, useRef, useState } from "react";
import type { CardStatus, CardWords } from "../../card/words.ts";
import { ApprovalCard } from "../card.tsx";

/** Stands in for the real approve and reject, which come with the database. */
export function SampleCard({ status, words }: { status: CardStatus; words: CardWords }) {
  const [answer, setAnswer] = useState<string | null>(null);
  const result = useRef<HTMLParagraphElement>(null);
  // The button that was pressed is gone, so keyboard users land on the result.
  useEffect(() => { if (answer !== null) result.current?.focus(); }, [answer]);

  if (answer !== null) {
    return (
      <div className="answered">
        <p role="status" tabIndex={-1} ref={result}>{answer} This is a sample, so nothing was changed.</p>
        <button type="button" className="secondary" onClick={() => { setAnswer(null); }}>Show the request again</button>
      </div>
    );
  }
  return (
    <ApprovalCard
      status={status}
      words={words}
      onApprove={() => { setAnswer(`You approved ${words.shortName}.`); }}
      onReject={() => { setAnswer(`You rejected ${words.shortName}.`); }}
    />
  );
}
