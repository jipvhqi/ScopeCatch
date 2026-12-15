import { useEffect, useState, type FormEvent } from "react";
import type { NoteResponse, ProjectView } from "../server/app.ts";
import { addNote, getProject, runAgent } from "./api.ts";
import { day } from "./format.ts";

const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD in local time

export function ProjectPage({ id, onRunStart }: { id: string; onRunStart: () => void }) {
  const [project, setProject] = useState<ProjectView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  useEffect(() => {
    let current = true;
    getProject(id).then((p) => current && setProject(p), (e: Error) => current && setError(e.message));
    return () => { current = false; };
  }, [id]);

  async function start() {
    setStarting(true);
    setError(null);
    try {
      const { runId } = await runAgent(id);
      onRunStart();
      location.hash = `#/runs/${runId}`;
    } catch (e) {
      setError((e as Error).message);
      setStarting(false);
    }
  }

  if (!project) return error ? <p className="alert" role="alert">{error}</p> : <p className="quiet">Loading…</p>;
  const { asked, activeRunId, notes, otherPhotos, spending } = project;
  return (
    <>
      {error && <p className="alert" role="alert">{error}</p>}
      <article>
        <header className="sheet-head">
          <p>For {project.client}</p>
          <h2>{project.name}</h2>
        </header>

        {asked && asked.questions.length > 0 && (
          <section>
            <h3>The agent's last questions</h3>
            <ul className="plain-list">{asked.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
            <p className="quiet">
              {asked.newRecordsSince
                ? "Something was added since it asked. Run it again to see whether that answers them."
                : "Answer in a note below, then run it again."}
            </p>
          </section>
        )}

        {project.canAdd && <NoteForm projectId={id} onSaved={setProject} onUnsaved={setUnsaved} />}

        <section>
          <h3>Site notes</h3>
          <ul className="notes">
            {notes.map((n) => (
              <li key={n.id}>
                <blockquote><cite>{day.format(new Date(n.date))}, {n.author}</cite><p className="lines">{n.body}</p></blockquote>
                <Photos photos={n.photos} />
              </li>
            ))}
            {otherPhotos.length > 0 && <li><p className="quiet">Photos without a note</p><Photos photos={otherPhotos} /></li>}
          </ul>
        </section>

        <div className="decide">
          {unsaved ? <p className="warn">Save your note first, or the agent won't see it.</p> : <p className="quiet">
            Sends this project's notes, photos and contract to Claude. {spending.used} of the {spending.limit} daily limit is used.
          </p>}
          <div className="buttons">
            {activeRunId ? <a className="button" href={`#/runs/${activeRunId}`}>Agent is working. Watch it</a>
              : <button type="button" className="primary" onClick={start} disabled={starting || unsaved}>{starting ? "Starting…" : "Run the agent"}</button>}
          </div>
        </div>
      </article>
    </>
  );
}

function NoteForm({ projectId, onSaved, onUnsaved }: {
  projectId: string; onSaved: (project: ProjectView) => void; onUnsaved: (unsaved: boolean) => void;
}) {
  const [body, setBody] = useState("");
  const [notedOn, setNotedOn] = useState(today);
  const [photos, setPhotos] = useState<{ file: File; caption: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<NoteResponse["failedPhotos"] | null>(null);

  const unsaved = body.trim() !== "" || photos.length > 0;
  useEffect(() => onUnsaved(unsaved), [unsaved, onUnsaved]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setSaved(null);
    const form = new FormData();
    form.set("body", body);
    form.set("notedOn", notedOn);
    for (const { file, caption } of photos) {
      form.append("photo", file);
      form.append("caption", caption);
    }
    try {
      const { project, failedPhotos } = await addNote(projectId, form);
      onSaved(project);
      setSaved(failedPhotos);
      setBody("");
      setPhotos([]);
    } catch (e) {
      setError((e as Error).message); // what was typed stays in the form
    }
    setSaving(false);
  }

  return (
    <form className="note-form" onSubmit={save}>
      <h3>Add a site note</h3>
      <div className="field">
        <label htmlFor="note-body">What happened on site</label>
        <textarea id="note-body" rows={3} required maxLength={5000} aria-describedby="note-hint" value={body} onChange={(e) => setBody(e.target.value)} />
        <p id="note-hint" className="quiet">
          Include measurements and who asked for what. Notes can't be edited later, because charges quote them.
        </p>
      </div>
      <div className="field">
        <label htmlFor="note-date">Date</label>
        <input id="note-date" type="date" required max={today()} value={notedOn} onChange={(e) => setNotedOn(e.target.value)} />
      </div>
      <div className="field">
        <input id="note-photos" className="file-input" type="file" accept="image/jpeg,image/png,image/webp" multiple
          onChange={(e) => {
            setPhotos([...photos, ...[...e.target.files ?? []].map((file) => ({ file, caption: "" }))]);
            e.target.value = ""; // so the same file can be picked again after removing it
          }} />
        <label htmlFor="note-photos" className="button">Add photos…</label>
        {photos.length > 0 && (
          <ul className="picked">
            {photos.map(({ file, caption }, i) => (
              <li key={i}>
                <span>{file.name}</span>
                <input aria-label={`Caption for ${file.name}`} placeholder="Where is this?" maxLength={200} value={caption}
                  onChange={(e) => setPhotos(photos.map((p, at) => (at === i ? { ...p, caption: e.target.value } : p)))} />
                <button type="button" onClick={() => setPhotos(photos.filter((_, at) => at !== i))}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && <p className="alert" role="alert">{error}</p>}
      {saved && (
        <div role="status">
          <p>Note saved.</p>
          {saved.map((f) => <p key={f.name} className="warn">{f.name} wasn't added. {f.reason}</p>)}
        </div>
      )}
      <div><button type="submit" disabled={saving || !body.trim()}>{saving ? "Saving…" : "Save note"}</button></div>
    </form>
  );
}

const Photos = ({ photos }: { photos: { id: string; caption: string }[] }) => photos.length > 0 && (
  <ul className="photos">{photos.map((p) => <li key={p.id}><PhotoLink {...p} />{p.caption}</li>)}</ul>
);

export const PhotoLink = ({ id, caption }: { id: string; caption: string }) => (
  <a href={`/api/photos/${id}`} target="_blank" rel="noreferrer"><img src={`/api/photos/${id}`} alt={caption || "Site photo"} /></a>
);
