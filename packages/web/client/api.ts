import type { QueueResponse, Review, RunView } from "../server/app.ts";

async function request<T>(path: string, body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, body && {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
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
export const getRunView = (id: string) => request<RunView>(`runs/${encodeURIComponent(id)}`);
export const decide = (id: string, decision: Decision, revision: number, reason: string) =>
  request<Review>(`${path(id)}/${decision}`, { revision, reason });
