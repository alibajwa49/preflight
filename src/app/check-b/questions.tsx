"use client";

import { useEffect, useRef, useState } from "react";
import type { CardWords } from "../../card/words.ts";
import { ApprovalCard } from "../card.tsx";

interface Question {
  readonly id: string;
  readonly withPreview: boolean;
  readonly words: CardWords;
}

/** Shows one request at a time. Nothing is saved or sent anywhere. */
export function Questions({ questions }: { questions: readonly Question[] }) {
  const [answers, setAnswers] = useState<readonly string[]>([]);
  const progress = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (answers.length > 0) progress.current?.focus(); }, [answers]);

  const question = questions[answers.length];
  const answer = (text: string) => { setAnswers([...answers, text]); };
  const approve = () => { answer("approved"); };
  const reject = () => { answer("rejected"); };
  return (
    <>
      <p tabIndex={-1} ref={progress}>{question ? `Request ${answers.length + 1} of ${questions.length}` : "That's all six. Thank you. Please show this list to the person who asked you."}</p>
      {!question && (
        <ul>
          {questions.map(({ id, withPreview }, i) => <li key={id}>{id} ({withPreview ? "with" : "without"} preview): {answers[i]}</li>)}
        </ul>
      )}
      {question?.withPreview && <ApprovalCard key={question.id} status="waiting" words={question.words} onApprove={approve} onReject={reject} />}
      {question && !question.withPreview && (
        <article className="card" key={question.id} aria-labelledby="plain">
          <div className="body">
            <h2 id="plain">Agent wants to: {question.words.change}</h2>
            <blockquote>
              <p className="note">The agent says:</p>
              <p>{question.words.reason}</p>
            </blockquote>
            <p>Approve this change?</p>
            <div className="actions">
              <button type="button" className="secondary" onClick={reject}>Reject</button>
              <button type="button" className="primary" onClick={approve}>Approve {question.words.shortName}</button>
            </div>
          </div>
        </article>
      )}
    </>
  );
}
