import { Check, X } from "lucide-react";
import { useState } from "react";
import type { Draft, Group, Target, Verdict } from "../core/schema.ts";
import { canJudge, setVerdict, verdictFor } from "../core/verdicts.ts";
import { Button, Modal } from "./ui.tsx";

type VerdictControlsProps = {
  target: Target;
  name: string;
  draft: Draft;
  groups: Group[];
  readOnly: boolean;
  compact?: boolean;
  onChange: (change: (draft: Draft) => Draft) => void;
};

export function VerdictControls(props: VerdictControlsProps) {
  const { target, name, draft, groups, readOnly, compact = false, onChange } = props;
  const [denying, setDenying] = useState(false);
  const current = verdictFor(draft, groups, target);
  if (!canJudge(draft, groups, target)) return <VerdictTally target={target} draft={draft} groups={groups} />;
  if (readOnly) return <VerdictLabel verdict={current} />;

  const save = (verdict: Verdict | null) => onChange((latest) => setVerdict(latest, groups, target, verdict));
  const isApproved = current?.decision === "approved";
  const isDenied = current?.decision === "denied";
  const size = compact ? "size-8 px-0!" : "";

  return (
    <div className={`flex items-center ${compact ? "gap-1" : "gap-2"}`}>
      <Button
        className={size}
        title={compact ? "Approve" : undefined}
        tone={isApproved ? "approved" : "approve"}
        aria-pressed={isApproved}
        aria-label={`Approve ${name}`}
        onClick={() => save(isApproved ? null : { decision: "approved", message: "" })}
      >
        <Check size={15} /> {!compact && (isApproved ? "Approved" : "Approve")}
      </Button>
      <Button
        className={size}
        title={compact ? "Deny" : undefined}
        tone={isDenied ? "denied" : "deny"}
        aria-pressed={isDenied}
        aria-label={`Deny ${name}`}
        onClick={() => (isDenied ? save(null) : setDenying(true))}
      >
        <X size={15} /> {!compact && (isDenied ? "Denied" : "Deny")}
      </Button>
      {denying && (
        <DenyDialog
          name={name}
          onClose={() => setDenying(false)}
          onDeny={(message) => {
            save({ decision: "denied", message });
            setDenying(false);
          }}
        />
      )}
    </div>
  );
}

function DenyDialog(props: { name: string; onClose: () => void; onDeny: (message: string) => void }) {
  const [message, setMessage] = useState("");
  return (
    <Modal title={`Deny ${props.name}`} onClose={props.onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          props.onDeny(message.trim());
        }}
      >
        <label className="block text-muted">
          What needs to change? You can leave this blank.
          <textarea
            // biome-ignore lint/a11y/noAutofocus: the dialog exists to collect this message
            autoFocus
            rows={4}
            maxLength={20_000}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.currentTarget.form?.requestSubmit();
              }
            }}
            className="mt-2 w-full resize-y rounded border border-line bg-raised p-2 text-text"
          />
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={props.onClose}>Cancel</Button>
          <Button type="submit" tone="denied">
            Deny
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function VerdictLabel({ verdict }: { verdict: Verdict | undefined }) {
  if (!verdict) return <span className="text-muted">Not reviewed</span>;
  return verdict.decision === "approved" ? (
    <span className="text-approve">Approved</span>
  ) : (
    <span className="text-deny">Denied</span>
  );
}

export function countVerdicts(draft: Draft, groups: Group[], inside = groups) {
  const counts = { approved: 0, denied: 0, unreviewed: 0 };
  for (const { id } of inside.flatMap((group) => group.items)) {
    counts[verdictFor(draft, groups, { kind: "item", id })?.decision ?? "unreviewed"]++;
  }
  return counts;
}

function VerdictTally({ target, draft, groups }: { target: Target; draft: Draft; groups: Group[] }) {
  const inside = target.kind === "group" ? groups.filter((group) => group.id === target.id) : groups;
  const { approved, denied, unreviewed } = countVerdicts(draft, groups, inside);
  const parts = [
    approved && `${approved} approved`,
    denied && `${denied} denied`,
    unreviewed && `${unreviewed} left`,
  ].filter(Boolean);
  return <span className="text-muted">{parts.join(", ")}</span>;
}
