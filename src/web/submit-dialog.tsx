import { useState } from "react";
import type { ReviewView } from "../core/schema.ts";
import { findUndecided, findUnexplained, type OpenPoint } from "../core/verdicts.ts";
import { Button, Modal } from "./ui.tsx";
import { countVerdicts } from "./verdict-controls.tsx";

type SubmitDialogProps = {
  view: ReviewView;
  hasUnaddedComment: boolean;
  onClose: () => void;
  onGoTo: (itemId: string) => void;
  onSubmit: () => Promise<void>;
};

export function SubmitDialog({ view, hasUnaddedComment, onClose, onGoTo, onSubmit }: SubmitDialogProps) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { groups } = view.round;
  const counts = countVerdicts(view.draft, groups);
  const undecided = findUndecided(view.draft, groups);
  const unexplained = findUnexplained(view.draft, groups);
  const hasOpenPoints = undecided.length + unexplained.length > 0;
  const rows = [
    ["Approved", counts.approved],
    ["Denied", counts.denied],
    ...(groups.some((group) => group.mode === "pick-one") ? [["Picked", counts.picked] as const] : []),
    ["Comments", view.draft.comments.length],
    ...(view.draft.tuning.length > 0 ? [["Adjusted values", view.draft.tuning.length] as const] : []),
  ] as const;

  async function send() {
    setSending(true);
    setError(null);
    try {
      await onSubmit();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong");
      setSending(false);
    }
  }

  return (
    <Modal title="Submit review" onClose={onClose}>
      <dl className="divide-y divide-line border-y border-line">
        {rows.map(([label, count]) => (
          <div key={label} className="flex justify-between py-2">
            <dt className="text-muted">{label}</dt>
            <dd className="tabular-nums">{count}</dd>
          </div>
        ))}
      </dl>
      <OpenPoints
        title={undecided.length === 1 ? "1 thing is undecided" : `${undecided.length} things are undecided`}
        points={undecided}
        onGoTo={onGoTo}
      />
      <OpenPoints title="Denied without a reason" points={unexplained} onGoTo={onGoTo} />
      {hasOpenPoints && <p className="mt-3 text-muted">You cannot reopen this round after submitting.</p>}
      {hasUnaddedComment && (
        <p className="mt-3 text-accent">You have a comment you have not added. It will not be sent.</p>
      )}
      {error && <p className="mt-3 text-deny">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose} disabled={sending}>
          Keep reviewing
        </Button>
        <Button tone="primary" onClick={send} disabled={sending}>
          {sending ? "Submitting..." : hasOpenPoints ? "Submit anyway" : "Submit"}
        </Button>
      </div>
    </Modal>
  );
}

function OpenPoints(props: { title: string; points: OpenPoint[]; onGoTo: (itemId: string) => void }) {
  if (props.points.length === 0) return null;
  return (
    <section className="mt-4">
      <h3 className="text-accent">{props.title}</h3>
      <ul className="mt-1 max-h-40 overflow-y-auto">
        {props.points.map(({ itemId, title }) => (
          <li key={title + itemId}>
            <button
              type="button"
              className="w-full truncate rounded-xl px-2 py-1 text-left underline underline-offset-2 hover:bg-raised"
              onClick={() => props.onGoTo(itemId)}
            >
              {title}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
