import type { Draft, Item, ProblemReport, ReviewSummary, ReviewView } from "../core/schema.ts";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init).catch(() => {
    throw new Error("Cannot reach float. It may have been stopped.");
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error ?? "Something went wrong");
  return body;
}

const roundPath = (id: string, round: number) => `/api/reviews/${id}/rounds/${round}`;

// the token arrives in the hash, which is never sent to the server or written to its logs
export async function signInFromLink(): Promise<void> {
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  if (!token) return;
  history.replaceState(null, "", location.pathname);
  // if this fails, loading the review reports it
  await request("/api/session", { method: "POST", body: JSON.stringify({ token }) }).catch(() => {});
}

export const loadReviews = () => request<ReviewSummary[]>("/api/reviews");

export const loadReview = (id: string) => request<ReviewView>(`/api/reviews/${id}`);

export const saveDraft = (id: string, round: number, draft: Draft, keepalive = false) =>
  request(`${roundPath(id, round)}/draft`, { method: "PUT", body: JSON.stringify(draft), keepalive });

export const reportProblem = (id: string, round: number, report: ProblemReport) =>
  request(`${roundPath(id, round)}/problems`, { method: "POST", body: JSON.stringify(report) });

export const uploadAttachment = (id: string, round: number, file: Blob) =>
  request<{ asset: string }>(`${roundPath(id, round)}/attachments`, { method: "POST", body: file });

export function submitReview(id: string, round: number, draft: Draft, marked: Map<string, Blob>) {
  const form = new FormData();
  form.set("draft", JSON.stringify(draft));
  for (const [key, blob] of marked) form.set(`marked:${key}`, blob, `${key}.png`);
  return request(`${roundPath(id, round)}/submit`, { method: "POST", body: form });
}

export const fileUrl = (id: string, round: number, folder: "files" | "attachments", asset: string) =>
  `/files/${id}/${round}/${folder}/${asset}`;

export const itemFileUrl = (id: string, round: number, { revision }: Item, asset: string) =>
  `/files/${id}/${round}.${revision}/files/${asset}`;
