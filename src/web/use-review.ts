import { useCallback, useEffect, useRef, useState } from "react";
import type { Draft, ProblemReport, ReviewView } from "../core/schema.ts";
import { adaptDraft, revisionsOf } from "../core/tuning.ts";
import { loadReview, reportProblem, saveDraft, submitReview } from "./api.ts";
import { renderMarkedView } from "./marked-view.ts";

const SAVE_DELAY_MS = 300;
const POLL_MS = 2000;
const MAX_KEEPALIVE = 30_000;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong");

export function useReview(id: string, imageUrl: (view: ReviewView, itemId: string) => string) {
  const [view, setView] = useState<ReviewView | null>(null);
  const latest = useRef(view);
  latest.current = view;
  const [error, setError] = useState<string | null>(null);
  const unsaved = useRef<{ round: number; draft: Draft } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const saving = useRef<Promise<void>>(Promise.resolve());

  // saves run one at a time, so an older draft can never land after a newer one
  const flush = useCallback(
    (keepalive = false) => {
      clearTimeout(timer.current);
      saving.current = saving.current.then(async () => {
        const next = unsaved.current;
        if (!next) return;
        unsaved.current = null;
        try {
          await saveDraft(id, next.round, next.draft, keepalive);
          setError(null);
        } catch (cause) {
          unsaved.current ??= next;
          setError(`Your changes are not saved. ${messageOf(cause)}`);
        }
      });
      return saving.current;
    },
    [id],
  );

  const load = useCallback(async () => {
    try {
      const next = await loadReview(id);
      setError(null);
      const current = latest.current;
      if (current?.round.number !== next.round.number || next.sentAt) {
        // keeps the same object while nothing changed, so polling does not redraw the page
        if (current?.round.number !== next.round.number || current.sentAt !== next.sentAt) setView(next);
        return;
      }
      if (String([...revisionsOf(current.round)]) === String([...revisionsOf(next.round)])) return;
      // the page can be ahead of what is saved
      const draft = adaptDraft(current.draft, current.round, next.round);
      setView({ ...next, draft });
      unsaved.current = { round: next.round.number, draft };
      await flush();
    } catch (cause) {
      setError(messageOf(cause));
    }
  }, [id, flush]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const save = () => flush(true);
    // browsers drop large requests from a closing page, so those need the page to stay a moment longer
    const hold = (event: BeforeUnloadEvent) => {
      if (!unsaved.current || JSON.stringify(unsaved.current.draft).length < MAX_KEEPALIVE) return;
      event.preventDefault();
      flush();
    };
    addEventListener("pagehide", save);
    addEventListener("beforeunload", hold);
    return () => {
      removeEventListener("pagehide", save);
      removeEventListener("beforeunload", hold);
    };
  }, [flush]);

  // for the next round, or a fixed version of something broken
  const isExpecting = view !== null && (view.sentAt !== null || Object.keys(view.problems).length > 0);
  useEffect(() => {
    if (!isExpecting) return;
    const interval = setInterval(load, POLL_MS);
    return () => clearInterval(interval);
  }, [isExpecting, load]);

  function updateDraft(change: (draft: Draft) => Draft): void {
    if (!view || view.sentAt) return;
    const draft = change(view.draft);
    setView({ ...view, draft });
    unsaved.current = { round: view.round.number, draft };
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_DELAY_MS);
  }

  // so the agent can fix it straight away, as only a browser can find these
  async function report(problem: ProblemReport): Promise<void> {
    if (!view || view.sentAt) return;
    try {
      await reportProblem(id, view.round.number, problem);
      setView(
        (current) =>
          current && { ...current, problems: { ...current.problems, [problem.item]: problem.message } },
      );
    } catch (cause) {
      setError(messageOf(cause));
    }
  }

  async function submit(): Promise<void> {
    if (!view) return;
    const marked = new Map<string, Blob>();
    for (const { key, anchor, target, capture } of view.draft.comments) {
      if (!capture && anchor?.kind === "image" && target.kind === "item") {
        marked.set(key, await renderMarkedView(imageUrl(view, target.id), anchor));
      }
    }
    await flush();
    await submitReview(id, view.round.number, view.draft, marked);
    unsaved.current = null;
    await load();
  }

  return { view, error, updateDraft, report, submit };
}
