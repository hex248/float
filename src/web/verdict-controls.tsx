import { Check, Circle, CircleCheck, X } from "lucide-react";
import { useState } from "react";
import type { Draft, Group, Item, Target, Verdict } from "../core/schema.ts";
import { canJudge, findPick, findUndecided, setVerdict, verdictFor } from "../core/verdicts.ts";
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
  if (!canJudge(draft, groups, target)) return <VerdictTally target={target} draft={draft} groups={groups} />;

  const pickGroup = groups.find(
    (group) =>
      group.mode === "pick-one" &&
      (target.kind === "group" ? group.id === target.id : group.items.some(({ id }) => isItem(target, id))),
  );
  const pick = pickGroup && findPick(draft, pickGroup);
  const current = verdictFor(draft, groups, target);
  if (readOnly) return <VerdictLabel verdict={current} pick={pick} />;

  const save = (verdict: Verdict | null) => onChange((latest) => setVerdict(latest, groups, target, verdict));
  const isDenied = current?.decision === "denied";
  const size = compact ? "size-8 px-0!" : "";

  if (pickGroup && target.kind === "item") {
    const isPicked = current?.decision === "picked";
    return (
      <Button
        className={size}
        title={compact ? "Pick" : undefined}
        tone={isPicked ? "approved" : "approve"}
        aria-pressed={isPicked}
        aria-label={`Pick ${name}`}
        onClick={() => save(isPicked ? null : { decision: "picked", message: "" })}
      >
        {isPicked ? <CircleCheck size={15} /> : <Circle size={15} />}
        {!compact && (isPicked ? "Picked" : "Pick this one")}
      </Button>
    );
  }

  const approve = pickGroup ? null : <ApproveButton {...{ current, name, compact, size, save }} />;
  return (
    <div className={`flex items-center ${compact ? "gap-1" : "gap-2"}`}>
      {approve}
      <Button
        className={size}
        title={compact ? "Deny" : undefined}
        tone={isDenied ? "denied" : "deny"}
        aria-pressed={isDenied}
        aria-label={pickGroup ? `None of ${pickGroup.title}` : `Deny ${name}`}
        onClick={() => (isDenied ? save(null) : setDenying(true))}
      >
        <X size={15} /> {!compact && (pickGroup ? "None of these" : isDenied ? "Denied" : "Deny")}
      </Button>
      {denying && (
        <DenyDialog
          title={pickGroup ? `None of ${pickGroup.title}` : `Deny ${name}`}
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

const isItem = (target: Target, id: string) => target.kind === "item" && target.id === id;

function ApproveButton(props: {
  current: Verdict | undefined;
  name: string;
  compact: boolean;
  size: string;
  save: (verdict: Verdict | null) => void;
}) {
  const isApproved = props.current?.decision === "approved";
  return (
    <Button
      className={props.size}
      title={props.compact ? "Approve" : undefined}
      tone={isApproved ? "approved" : "approve"}
      aria-pressed={isApproved}
      aria-label={`Approve ${props.name}`}
      onClick={() => props.save(isApproved ? null : { decision: "approved", message: "" })}
    >
      <Check size={15} /> {!props.compact && (isApproved ? "Approved" : "Approve")}
    </Button>
  );
}

function DenyDialog(props: { title: string; onClose: () => void; onDeny: (message: string) => void }) {
  const [message, setMessage] = useState("");
  return (
    <Modal title={props.title} onClose={props.onClose}>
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

function VerdictLabel({ verdict, pick }: { verdict: Verdict | undefined; pick: Item | undefined }) {
  if (verdict?.decision === "picked") return <span className="text-approve">Picked</span>;
  if (pick) return <span className="text-muted">Picked {pick.title}</span>;
  if (!verdict) return <span className="text-muted">Not reviewed</span>;
  return verdict.decision === "approved" ? (
    <span className="text-approve">Approved</span>
  ) : (
    <span className="text-deny">Denied</span>
  );
}

// a pick-one group is a single decision, however many alternatives it has
export function countVerdicts(draft: Draft, groups: Group[]) {
  const decisions = groups.flatMap((group) => {
    if (group.mode === "pick-one") {
      return findPick(draft, group) ? "picked" : (draft.verdicts[`group:${group.id}`]?.decision ?? []);
    }
    return group.items.map(({ id }) => verdictFor(draft, groups, { kind: "item", id })?.decision);
  });
  const count = (wanted: Verdict["decision"]) => decisions.filter((decision) => decision === wanted).length;
  return { approved: count("approved"), denied: count("denied"), picked: count("picked") };
}

function VerdictTally({ target, draft, groups }: { target: Target; draft: Draft; groups: Group[] }) {
  const inside = target.kind === "group" ? groups.filter((group) => group.id === target.id) : groups;
  const { approved, denied, picked } = countVerdicts(draft, inside);
  const left = findUndecided(draft, inside).length;
  const parts = [
    approved && `${approved} approved`,
    denied && `${denied} denied`,
    picked && `${picked} picked`,
    left && `${left} left`,
  ].filter(Boolean);
  return <span className="text-muted">{parts.join(", ")}</span>;
}
