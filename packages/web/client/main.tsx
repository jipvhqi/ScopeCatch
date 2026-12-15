import "@fontsource-variable/archivo/wdth.css";
import "./style.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ProjectItem, QueueItem, QueueResponse, Review, RunItem } from "../server/app.ts";
import { decide, getQueue, getReview, type Decision } from "./api.ts";
import { moment } from "./format.ts";
import { ProjectPage } from "./ProjectPage.tsx";
import { RUN_STATUS, RunPage } from "./RunPage.tsx";
import { ReviewSheet } from "./ReviewSheet.tsx";

const ROLES = { owner: "Owner", project_manager: "Project manager", field: "Field crew" };
export const STATUS: Record<QueueItem["status"], string> = {
  draft: "Needs review", approved: "Approved", sent: "Sent", accepted: "Accepted", declined: "Declined", void: "Rejected",
};

/** "#/co_maple_1" opens a change order, "#/runs/run_maple_1" a run, and "#/projects/proj_maple" a project. */
const route = () => decodeURIComponent(location.hash.slice(2)) || null;

function App() {
  const [queue, setQueue] = useState<QueueResponse | null>(null);
  const [id, setId] = useState(route);
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** True when the open change order was edited under the reader and they haven't looked at the new version. */
  const [unread, setUnread] = useState(false);
  const main = useRef<HTMLElement>(null);

  const fail = (e: unknown) => setError((e as Error).message);
  const loadQueue = useCallback(() => getQueue().then(setQueue, fail), []);
  useEffect(() => { void loadQueue(); }, [loadQueue]);
  useEffect(() => {
    const onHash = () => {
      setId(route());
      main.current?.scrollIntoView(); // on a phone the list sits above the page that was picked
    };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  const waiting = queue?.orders.filter((o) => o.status === "draft") ?? [];
  const decided = queue?.orders.filter((o) => o.status !== "draft") ?? [];
  const runId = id?.startsWith("runs/") ? id.slice("runs/".length) : null;
  const projectId = id?.startsWith("projects/") ? id.slice("projects/".length) : null;
  const openId = runId || projectId ? null : id ?? waiting[0]?.id ?? decided[0]?.id ?? null;

  useEffect(() => {
    let current = true; // ignore a slow reply after someone has moved on to another one
    setReview(null);
    setError(null);
    main.current?.scrollTo(0, 0);
    if (!openId) return;
    setUnread(false);
    getReview(openId).then((r) => current && setReview(r), (e) => current && fail(e));
    return () => { current = false; };
  }, [openId]);

  async function onDecide(decision: Decision, reason: string) {
    if (!review) return;
    setBusy(true);
    setError(null);
    // Keep it selected: once decided it leaves the top of the queue, and the sheet shouldn't jump.
    history.replaceState(null, "", `#/${review.id}`);
    setId(review.id);
    try {
      setReview(await decide(review.id, decision, review.revision, reason));
    } catch (e) {
      fail(e);
      // It may have changed since it was opened, so show what it says now.
      await getReview(review.id).then((latest) => {
        setUnread(latest.revision !== review.revision);
        setReview(latest);
      }, () => {});
    }
    await loadQueue();
    setBusy(false);
  }

  function onReadLatest() {
    setUnread(false);
    setError(null);
    main.current?.scrollTo(0, 0);
    main.current?.scrollIntoView(); // on a phone the whole page scrolls instead
  }

  return (
    <div className="app">
      <aside>
        <header>
          <h1>ScopeCatch</h1>
          {queue && <p>{queue.me.name}, {ROLES[queue.me.role].toLowerCase()}</p>}
        </header>
        {queue && (
          <nav aria-label="Main">
            <QueueSection title="Needs review" orders={waiting} openId={openId} empty="Nothing is waiting for you." />
            <ProjectSection projects={queue.projects} openId={projectId} />
            {decided.length > 0 && <QueueSection title="Decided" orders={decided} openId={openId} />}
            {queue.runs.length > 0 && <RunSection runs={queue.runs} openId={runId} />}
          </nav>
        )}
      </aside>
      <main ref={main}>
        {error && <p className="alert" role="alert">{error}</p>}
        {runId ? <RunPage id={runId} onEnd={loadQueue} />
          : projectId ? <ProjectPage key={projectId} id={projectId} onRunStart={loadQueue} />
          : review ? <ReviewSheet key={`${review.id}:${review.revision}:${review.status}`} review={review} busy={busy} unread={unread}
            onDecide={onDecide} onReadLatest={onReadLatest} />
          : queue && !openId ? <Empty />
          : !error && <p className="quiet">Loading…</p>}
      </main>
    </div>
  );
}

function QueueSection({ title, orders, openId, empty }: { title: string; orders: QueueItem[]; openId: string | null; empty?: string }) {
  return (
    <section>
      <h2>{title}{orders.length > 0 && ` (${orders.length})`}</h2>
      {orders.length === 0 && <p className="quiet">{empty}</p>}
      <ul>
        {orders.map((o) => (
          <li key={o.id}>
            <a href={`#/${o.id}`} aria-current={o.id === openId ? "page" : undefined}>
              <span className="queue-project">{o.project}</span>
              <span className="queue-title">{o.title}</span>
              <span className="queue-foot"><b>{o.total}</b><span className={`status ${o.status}`}>{STATUS[o.status]}</span></span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

const ProjectSection = ({ projects, openId }: { projects: ProjectItem[]; openId: string | null }) => (
  <section>
    <h2>Projects</h2>
    <ul className="compact">
      {projects.map((p) => (
        <li key={p.id}><a href={`#/projects/${p.id}`} aria-current={p.id === openId ? "page" : undefined}>{p.name}</a></li>
      ))}
    </ul>
  </section>
);

const RunSection = ({ runs, openId }: { runs: RunItem[]; openId: string | null }) => (
  <section>
    <h2>Agent runs</h2>
    <ul>
      {runs.map((r) => (
        <li key={r.id}>
          <a href={`#/runs/${r.id}`} aria-current={r.id === openId ? "page" : undefined}>
            <span className="queue-project">{r.project}</span>
            <span className="queue-foot">
              <b>{moment.format(new Date(r.startedAt))}</b>
              {r.status !== "succeeded" && <span className={`status ${r.status}`}>{RUN_STATUS[r.status]}</span>}
            </span>
          </a>
        </li>
      ))}
    </ul>
  </section>
);

const Empty = () => (
  <div className="empty">
    <h2>No change orders yet</h2>
    <p>Open a project and run the agent to check its site notes for unbilled work.</p>
  </div>
);

createRoot(document.getElementById("root")!).render(<App />);
