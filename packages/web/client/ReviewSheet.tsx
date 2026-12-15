import { useState } from "react";
import type { Evidence, Piece, Review } from "../server/app.ts";
import type { Decision } from "./api.ts";
import { day, moment } from "./format.ts";
import { PhotoLink } from "./ProjectPage.tsx";

const VERBS: Record<string, string> = {
  draft: "Drafted", revise: "Revised", approve: "Approved", reject: "Rejected", reopen: "Reopened", send: "Sent",
};

interface Props {
  review: Review;
  busy: boolean;
  unread: boolean;
  onDecide: (decision: Decision, reason: string) => void;
  onReadLatest: () => void;
}

export function ReviewSheet(props: Props) {
  const { review } = props;
  const { groups, internal, run, scheduleImpactDays: days } = review;
  return (
    <article>
      <header className="sheet-head">
        <p>{review.project} for {review.client}</p>
        <h2>{review.title}</h2>
        <p className="meta">
          Change order {review.number}, revision {review.revision}
          {run && <>, drafted by <a href={`#/runs/${run.id}`}>this agent run</a></>}
        </p>
        <p className="reason">{review.reason}</p>
      </header>

      {run && run.questions.length > 0 && (
        <section className="questions">
          <h3>Questions from the agent</h3>
          {run.askedBy !== run.id && <p className="quiet">From <a href={`#/runs/${run.askedBy}`}>a later run</a>, which read everything added since this was drafted.</p>}
          {run.revisedSince && <p className="quiet">Asked about revision 1. Later changes may have answered them.</p>}
          <ul className="plain-list">{run.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
          <p><a href={`#/projects/${review.projectId}`}>Answer in a site note</a></p>
        </section>
      )}

      <div className="columns" aria-hidden="true"><span>Charge</span><span>What the agent based it on</span></div>
      {groups.map(({ charges, evidence }) => (
        <section className="group" key={charges[0]!.id}>
          <ul className="charges">
            {charges.map((c) => (
              <li key={c.id}>
                <span className="what">{c.description}<small>{c.quantity}{c.area && `, ${c.area}`}</small></span>
                <span className={c.isCredit ? "price credit" : "price"}>{c.price}</span>
              </li>
            ))}
          </ul>
          <div className="evidence">{evidence.map((e) => <Source key={e.id} evidence={e} />)}</div>
        </section>
      ))}

      <section className="totals">
        <dl>
          <div><dt>Subtotal</dt><dd>{review.subtotal}</dd></div>
          <div><dt>Tax</dt><dd>{review.tax}</dd></div>
          <div className="total"><dt>Client pays</dt><dd>{review.total}</dd></div>
        </dl>
        <dl>
          <div>
            <dt>Added to schedule</dt>
            <dd className={days === null ? "warn" : undefined}>
              {days === null ? "Not estimated" : `${days} work ${days === 1 ? "day" : "days"}`}
            </dd>
          </div>
          {internal && <div><dt>Your cost</dt><dd>{internal.cost}</dd></div>}
          {internal && <div><dt>Your markup</dt><dd>{internal.markup}</dd></div>}
          {internal && <p className="quiet">The client never sees cost or markup.</p>}
        </dl>
      </section>

      <section className="history">
        <h3>History</h3>
        <ol>
          {review.history.map((h, i) => (
            <li key={i}>
              <time dateTime={h.at}>{moment.format(new Date(h.at))}</time>
              <span>
                {describe(h)}
                {h.reason && <q>{h.reason}</q>}
              </span>
            </li>
          ))}
        </ol>
      </section>

      <Decide {...props} />
    </article>
  );
}

function describe({ who, byAgent, action, refused }: Review["history"][number]): string {
  const actor = byAgent ? `the agent for ${who}` : who;
  if (refused) return `Refused: ${actor} tried to ${action}`;
  return `${VERBS[action] ?? action} by ${actor}`;
}

function Source({ evidence: e }: { evidence: Evidence }) {
  switch (e.kind) {
    case "note":
      return <Record label={`Site note, ${day.format(new Date(e.date))}, ${e.author}`}><Marked pieces={e.body} /></Record>;
    case "clause":
      return <Record label={<>Contract {e.section}, <Marked pieces={e.title} /></>}><Marked pieces={e.body} /></Record>;
    case "estimate":
      return <Record label="Signed estimate"><Marked pieces={e.description} />, {e.quantity} for {e.price}</Record>;
    case "photo":
      return (
        <figure>
          <PhotoLink id={e.id} caption={e.caption} />
          <figcaption>
            <b>Photo, {day.format(new Date(e.date))}{e.caption && `, ${e.caption}`}</b>
            <span className="warn">The AI says it shows this. Check it yourself:</span> {e.aiDescriptions.join(" ")}
          </figcaption>
        </figure>
      );
    case "missing":
      return <Record label={<span className="warn">Record {e.id} no longer exists</span>}>It was quoted as: {e.quote}</Record>;
  }
}

const Record = ({ label, children }: { label: React.ReactNode; children: React.ReactNode }) => (
  <blockquote><cite>{label}</cite><p>{children}</p></blockquote>
);

const Marked = ({ pieces }: { pieces: Piece[] }) =>
  pieces.map((p, i) => (p.marked ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>));

const REASONS = {
  reject: { label: "Why are you rejecting it?", hint: "The agent sees this reason when a similar job comes up.", button: "Reject change order", required: false },
  reopen: { label: "What needs to change?", hint: "It goes back to a draft and needs approval again.", button: "Reopen change order", required: true },
};

function Decide({ review, busy, unread, onDecide, onReadLatest }: Props) {
  const [asking, setAsking] = useState<"reject" | "reopen" | null>(null);
  const [reason, setReason] = useState("");
  const { approve, reject, reopen } = review.actions;
  if (approve === undefined && reopen === undefined) return null;

  // Without this, a second click on Approve would approve a version nobody has read.
  if (unread) {
    return (
      <div className="decide">
        <p className="warn">This changed while you were reading it, so nothing was decided.</p>
        <div className="buttons"><button type="button" onClick={onReadLatest}>Read revision {review.revision}</button></div>
      </div>
    );
  }
  if (asking) {
    const { label, hint, button, required } = REASONS[asking];
    return (
      <form className="decide asking" onSubmit={(e) => { e.preventDefault(); onDecide(asking, reason); }}>
        <label htmlFor="reason">{label}{!required && " (optional)"}</label>
        <textarea id="reason" aria-describedby="reason-hint" rows={2} maxLength={1000} autoFocus required={required}
          value={reason} onChange={(e) => setReason(e.target.value)} />
        <p id="reason-hint" className="quiet">{hint}</p>
        <div className="buttons">
          <button type="button" onClick={() => setAsking(null)} disabled={busy}>Cancel</button>
          <button type="submit" className="danger" disabled={busy || (required && !reason.trim())}>{button}</button>
        </div>
      </form>
    );
  }
  const blocked = approve ?? reopen;
  const asked = review.run?.questions.length ?? 0;
  const missingDays = approve === null && review.scheduleImpactDays === null;
  return (
    <div className="decide">
      <p className={blocked ? "warn" : "quiet"}>
        {missingDays && <span className="warn">Nobody has estimated the added work days. </span>}
        {approve === null && asked > 0 && !review.run!.revisedSince && (
          <span className="warn">The agent asked {asked === 1 ? "a question" : `${asked} questions`} above. </span>
        )}
        {blocked ?? (approve === null ? "Approving doesn't send it to the client." : "Approved and locked. It hasn't been sent.")}
      </p>
      <div className="buttons">
        {reject === null && <button type="button" onClick={() => setAsking("reject")} disabled={busy}>Reject…</button>}
        {reopen === null && <button type="button" onClick={() => setAsking("reopen")} disabled={busy}>Reopen…</button>}
        {approve !== undefined && (
          <button type="button" className="primary" disabled={busy || approve !== null} onClick={() => onDecide("approve", "")}>
            Approve {review.total}
          </button>
        )}
      </div>
    </div>
  );
}
