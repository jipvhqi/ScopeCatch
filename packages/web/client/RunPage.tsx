import { useEffect, useState } from "react";
import type { RunView, Step } from "../server/app.ts";
import { getRunView } from "./api.ts";
import { moment } from "./format.ts";

const DECISIONS = { billable: "Billable", not_billable: "Not billable", needs_information: "Needs information" };
const SPECIALISTS = { billing: "Billing specialist", schedule: "Schedule specialist" };
export const RUN_STATUS = { running: "Working", interrupted: "Not finished", succeeded: "Finished", failed: "Failed" };

const seconds = (ms: number) => (ms < 100 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

const POLL_MS = 1500;

/** `onEnd` is called when a run finishes while it is being watched. */
export function RunPage({ id, onEnd }: { id: string; onEnd: () => void }) {
  const [run, setRun] = useState<RunView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setRun(null);
    setError(null);
    let timer: ReturnType<typeof setTimeout>;
    const load = (watching: boolean) => getRunView(id).then((r) => {
      if (!current) return;
      setRun(r);
      if (r.status === "running") timer = setTimeout(load, POLL_MS, true);
      else if (watching) onEnd();
    }, (e: Error) => current && setError(e.message));
    void load(false);
    return () => { current = false; clearTimeout(timer); };
  }, [id, onEnd]);
  if (error) return <p className="alert" role="alert">{error}</p>;
  if (!run) return <p className="quiet">Loading…</p>;

  const { billing, schedule } = run.outcome;
  const questions = [...billing?.questions ?? [], ...schedule?.questions ?? []];
  const refusals = [...billing?.refusals ?? [], ...schedule?.refusals ?? []];
  return (
    <article>
      <header className="sheet-head">
        <p>{run.project}</p>
        <h2>Agent run, {moment.format(new Date(run.startedAt))}</h2>
        <p className="meta">
          <span className={`status ${run.status}`}>{RUN_STATUS[run.status]}</span>, started by {run.who}
        </p>
        {run.status === "running" && (
          <p className="reason" role="status">
            Reading the project and deciding what to bill. This usually takes under a minute, and you can leave this page.{" "}
            <Elapsed since={run.startedAt} />
          </p>
        )}
        {run.status === "interrupted" && <p className="reason">It was stopped partway, so no result was saved.</p>}
        {run.error && <p className="reason warn lines">{run.error}</p>}
        {run.changeOrderId ? <p className="reason">Drafted <a href={`#/${run.changeOrderId}`}>{run.changeOrderId}</a></p>
          : billing && <p className="reason">Nothing to bill, so no change order was drafted.</p>}
      </header>

      {run.modelCalls > 0 && (
        <dl className="figures">
          <div><dt>Time</dt><dd>{seconds(run.totalMs)}</dd></div>
          <div><dt>Model calls</dt><dd>{run.modelCalls}</dd></div>
          <div><dt>Tokens</dt><dd>{run.inputTokens.toLocaleString("en-US")} in, {run.outputTokens.toLocaleString("en-US")} out</dd></div>
          <div>
            <dt>Cost at API list prices</dt>
            <dd>
              {run.callsWithoutCost === run.modelCalls ? "Unknown" : run.cost}
              {run.callsWithoutCost > 0 && <small> ({run.callsWithoutCost} failed without reporting a cost)</small>}
            </dd>
          </div>
        </dl>
      )}

      {questions.length > 0 && <List title="Questions it asked" items={questions} />}
      {billing && billing.findings.length > 0 && (
        <section>
          <h3>What it decided</h3>
          <ul className="findings">
            {billing.findings.map((f, i) => (
              <li key={i}>
                <span className={`status ${f.decision}`}>{DECISIONS[f.decision]}</span>
                <div><b>{f.summary}</b><p>{f.explanation}</p></div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {schedule && schedule.delays.length > 0 && (
        <List title="Delays it proposed" items={schedule.delays.map((d) =>
          `${d.cause}, ${d.addedWorkDays} work ${d.addedWorkDays === 1 ? "day" : "days"}. Decide with: npm run review -- ${d.id}`)} />
      )}
      {refusals.length > 0 && <List title="Refused by the server" items={refusals} />}
      {run.steps.length > 0 && <Timeline steps={run.steps} totalMs={run.totalMs} />}
    </article>
  );
}

function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  // Hidden from screen readers, which would otherwise read it out every second.
  return <b aria-hidden="true">{Math.max(0, Math.round((now - Date.parse(since)) / 1000))} s so far</b>;
}

const List = ({ title, items }: { title: string; items: string[] }) => (
  <section><h3>{title}</h3><ul className="plain-list">{items.map((item, i) => <li key={i}>{item}</li>)}</ul></section>
);

/** Both specialists share one time scale, so it's clear what ran at the same time and what took longest. */
function Timeline({ steps, totalMs }: { steps: Step[]; totalMs: number }) {
  const span = Math.max(totalMs, 1);
  const tick = [100, 250, 500, 1000, 2000, 5000, 10_000, 20_000, 30_000, 60_000].find((ms) => span / ms <= 5) ?? 120_000;
  const ticks = Array.from({ length: Math.floor(span / tick) + 1 }, (_, i) => i * tick).filter((ms) => ms / span < 0.94);
  return (
    <section className="timeline">
      <h3>Every step</h3>
      <p className="quiet">Thick bars are model calls, thin bars are tool calls. Open a step to see what was sent and what came back.</p>
      <div className="step axis" aria-hidden="true">
        <span /><span className="track">{ticks.map((ms) => <i key={ms} style={{ left: `${(ms / span) * 100}%` }}>{ms / 1000} s</i>)}</span><span />
      </div>
      {(["billing", "schedule"] as const).map((who) => {
        const own = steps.filter((s) => s.specialist === who);
        return own.length > 0 && (
          <div key={who}>
            <h4>{SPECIALISTS[who]}</h4>
            {own.map((s, i) => (
              <details key={i}>
                <summary className={`step ${s.kind}`}>
                  <span className="step-name">{s.name}{s.error !== null && <b className="warn"> {s.kind === "tool" ? "refused" : "failed"}</b>}</span>
                  <span className="track">
                    <span className={s.error === null ? "bar" : "bar bad"} style={{ left: `${(s.startedMs / span) * 100}%`, width: `${(s.durationMs / span) * 100}%` }} />
                  </span>
                  <span className="step-time">{seconds(s.durationMs)}</span>
                </summary>
                <StepDetail step={s} />
              </details>
            ))}
          </div>
        );
      })}
    </section>
  );
}

function StepDetail({ step }: { step: Step }) {
  const { system, prompt, retriedAfter, photos, effort } = step.input as Record<string, string> & { photos?: string[] };
  return (
    <div className="step-detail">
      {step.error && <p className="warn">{step.error}</p>}
      {step.kind === "tool" ? <Block title="Arguments" text={JSON.stringify(step.input, null, 2)} /> : (
        <>
          <p className="quiet">
            {[`${effort} effort`, step.tokens, step.cost, photos && photos.length > 0 && `photos: ${photos.join(", ")}`].filter(Boolean).join(" · ")}
          </p>
          {retriedAfter && <p className="warn">Answered on the second try. The first failed: {retriedAfter}</p>}
          {step.output !== null && <Block title="Its answer" text={JSON.stringify(step.output, null, 2)} />}
          <Block title="Records it was shown" text={prompt ?? ""} />
          <Block title="Its instructions" text={system ?? ""} />
        </>
      )}
    </div>
  );
}

const Block = ({ title, text }: { title: string; text: string }) => (
  <div><h5>{title}</h5><pre tabIndex={0}>{text}</pre></div>
);
