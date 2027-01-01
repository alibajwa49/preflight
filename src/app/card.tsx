import { useId, type ReactNode } from "react";
import type { CardStatus, CardWords, Line, ProductPrice } from "../card/words.ts";

/** Said in words, so the coloured band is never the only sign. */
const STATUS: Record<CardStatus, string> = {
  waiting: "Waiting for your answer. Nothing has changed yet.",
  again: "The numbers got worse after you last looked. Nothing has changed yet. Please check them again.",
  blocked: "Blocked by your limits. Nothing changed.",
  expired: "This request ran out of time after 15 minutes. Nothing changed. The agent can ask again.",
  changed: "Your store changed while this was waiting, so these numbers are out of date. Nothing changed. The agent can ask again.",
  done: "Done. This change ran.",
  rejected: "You rejected this. Nothing changed.",
  undone: "This ran, and you undid it.",
  failed: "Something went wrong. Nothing changed.",
};

/** A longer list starts closed, so it does not push the warnings off the screen. */
const OPEN_UP_TO = 10;

interface Props {
  readonly status: CardStatus;
  readonly words: CardWords;
  readonly onApprove?: () => void;
  readonly onReject?: () => void;
  /** Buttons stay in place but do nothing, so keyboard focus is not lost. */
  readonly locked?: boolean;
  /** Said next to the buttons, for example how long is left. */
  readonly note?: string;
  readonly paused?: boolean;
}

export function ApprovalCard({ status, words, onApprove, onReject, locked = false, note, paused = false }: Props) {
  const { today } = words;
  const heading = useId();
  const open = status === "waiting" || status === "again";
  return (
    <article className="card" aria-labelledby={heading} data-status={status}>
      <div className="status">
        <p>{STATUS[status]}</p>
        {open && note !== undefined && <p className="left">{note}</p>}
      </div>
      <div className="body">
        <h2 id={heading}><span className="asks">Agent {open ? "wants" : "asked"} to:</span> {words.change}</h2>

        <div className="money">
          {words.groups.map((group, i) => (
            <section key={group.title}>
              <h3>{group.title}</h3>
              {i === 0 && words.givenPercent !== null && <Split percent={words.givenPercent} />}
              <dl className="lines">{group.lines.map((line) => <Amount key={line.label} line={line} />)}</dl>
            </section>
          ))}
        </div>

        {words.warnings.length > 0 && (
          <section className="watch">
            <h3><Warning /> Watch out</h3>
            <ul>{words.warnings.map((text) => <li key={text}>{text}</li>)}</ul>
          </section>
        )}
        {words.safer !== null && (
          <section>
            <h3>Safer option we gave the agent</h3>
            <p>{words.safer}</p>
          </section>
        )}

        {words.products.length > 0 && <Products products={words.products} />}

        <dl className="facts">
          {today && (
            <Fact name={today.label}>
              <span className="amount">{today.before}</span> <span aria-hidden="true">→</span><span className="spoken"> to </span>{" "}
              <span className="amount">{today.after}</span> <span className="note">({today.note})</span>
            </Fact>
          )}
          {open && <Fact name="Can it be undone?">{words.undo}</Fact>}
          <Fact name="Not included">{words.notIncluded}</Fact>
        </dl>

        <blockquote>
          <p className="note">The agent says:</p>
          <p>{words.reason === "" ? "No reason given." : words.reason}</p>
        </blockquote>

      </div>
      {open && (
        <div className="actions">
          <button type="button" className="secondary" aria-disabled={locked} aria-describedby={heading} onClick={locked ? undefined : onReject}>Reject</button>
          <button type="button" className="primary" aria-disabled={locked || paused} onClick={locked || paused ? undefined : onApprove}>Approve {words.shortName}</button>
        </div>
      )}
    </article>
  );
}

function Products({ products }: { products: readonly ProductPrice[] }) {
  return (
    <details open={products.length <= OPEN_UP_TO}>
      <summary>{products.length === 1 ? "The product and its price" : `The ${products.length} products and their prices`}</summary>
      <table>
        <thead><tr><th scope="col">Product</th><th scope="col">Now</th><th scope="col">New price</th></tr></thead>
        <tbody>
          {products.map(({ id, name, before, after }) => (
            <tr key={id}><th scope="row">{name}</th><td className="amount">{before}</td><td className="amount">{after}</td></tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/** The two amounts under it, as lengths. The amounts say the same in words, so it is hidden from screen readers. */
function Split({ percent }: { percent: number }) {
  return (
    <svg className="split" aria-hidden="true" width="100%" height="14">
      <rect className="kept" width="100%" height="14" />
      <rect className="given" width={`${percent}%`} height="14" />
    </svg>
  );
}

function Warning() {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
      <path d="M10 2.5 18.5 17h-17z" /><path d="M10 8v4" /><path d="M10 14.6v.1" />
    </svg>
  );
}

function Amount({ line }: { line: Line }) {
  return (
    <div>
      <dt>{line.label}</dt>
      <dd className="amount">{line.value}</dd>
      {line.note !== null && <dd className="note">{line.note}</dd>}
    </div>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return <div><dt>{name}</dt><dd>{children}</dd></div>;
}
