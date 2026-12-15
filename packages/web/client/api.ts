import type { NoteResponse, ProjectView, QueueResponse, Review, RunView } from "../server/app.ts";

async function request<T>(path: string, body?: object | FormData): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, body && (body instanceof FormData
      ? { method: "POST", body }
      : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  } catch {
    throw new Error("Can't reach ScopeCatch. Check that npm run web is still running.");
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data as T;
}

export type Decision = "approve" | "reject" | "reopen";
const path = (id: string) => `change-orders/${encodeURIComponent(id)}`;

export const getQueue = () => request<QueueResponse>("change-orders");
export const getReview = (id: string) => request<Review>(path(id));
const project = (id: string) => `projects/${encodeURIComponent(id)}`;
export const getProject = (id: string) => request<ProjectView>(project(id));
export const addNote = (id: string, note: FormData) => request<NoteResponse>(`${project(id)}/notes`, note);
export const runAgent = (id: string) => request<{ runId: string }>(`${project(id)}/runs`, {});
export const getRunView = (id: string) => request<RunView>(`runs/${encodeURIComponent(id)}`);
export const decide = (id: string, decision: Decision, revision: number, reason: string) =>
  request<Review>(`${path(id)}/${decision}`, { revision, reason });
