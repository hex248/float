import { useState } from "react";
import type { ReviewView } from "../core/schema.ts";
import { Button, Modal } from "./ui.tsx";
import { countVerdicts } from "./verdict-controls.tsx";

type SubmitDialogProps = {
  view: ReviewView;
  hasUnaddedComment: boolean;
  onClose: () => void;
  onSubmit: () => Promise<void>;
};

export function SubmitDialog({ view, hasUnaddedComment, onClose, onSubmit }: SubmitDialogProps) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { groups } = view.round;
  const counts = countVerdicts(view.draft, groups);
  const rows = [
    ["Approved", counts.approved],
    ["Denied", counts.denied],
    ["Not reviewed", counts.unreviewed],
    ["Comments", view.draft.comments.length],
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
      {counts.unreviewed > 0 && (
        <p className="mt-3 text-muted">Your agent will be told which items you did not review.</p>
      )}
      {hasUnaddedComment && (
        <p className="mt-3 text-mark">You have a comment you have not added. It will not be sent.</p>
      )}
      {error && <p className="mt-3 text-deny">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose} disabled={sending}>
          Keep reviewing
        </Button>
        <Button tone="primary" onClick={send} disabled={sending}>
          {sending ? "Submitting..." : "Submit"}
        </Button>
      </div>
    </Modal>
  );
}
