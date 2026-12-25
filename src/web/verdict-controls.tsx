import { Check, X } from "lucide-react";
import { useState } from "react";
import type { Draft, Group, Item, Target, Verdict } from "../core/schema.ts";
import { canJudge, findPick, findUndecided, setVerdict, verdictFor } from "../core/verdicts.ts";
import { ClayButton } from "./clay.tsx";
import { useIsNarrow } from "./narrow.ts";
import { Button, Modal, sendOnEnter } from "./ui.tsx";

// how tall the clay is
const WIDE = { small: 28, large: 42 };
const NARROW = { small: 32, large: 36 };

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
  const isNarrow = useIsNarrow();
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
  const deny = () => (isDenied ? save(null) : setDenying(true));
  const unit = (isNarrow ? NARROW : WIDE)[compact ? "small" : "large"];
  // there is only room for the words side by side on a phone
  const tick = (sign: string, word: string) => (isNarrow ? word : `${sign} ${word}`);

  if (pickGroup && target.kind === "item") {
    const isPicked = current?.decision === "picked";
    return (
      <ClayButton
        unit={unit}
        {...(compact
          ? { label: isPicked ? "✓" : " ", others: ["✓", " "] }
          : {
              label: isPicked ? tick("✓", "picked") : "pick this one",
              others: [tick("✓", "picked"), "pick this one"],
            })}
        title={compact ? "Pick" : undefined}
        tone={isPicked ? "approved" : "approve"}
        aria-pressed={isPicked}
        aria-label={`Pick ${name}`}
        onClick={() => save(isPicked ? null : { decision: "picked", message: "" })}
      >
        {compact ? isPicked && <Check size={15} /> : isPicked ? "Picked" : "Pick this one"}
      </ClayButton>
    );
  }

  const approve = pickGroup ? null : <ApproveButton {...{ current, name, compact, unit, tick, save }} />;
  return (
    <div className={`flex items-center ${compact ? "gap-1" : "gap-2"}`}>
      {approve}
      {pickGroup ? (
        <Button
          tone={isDenied ? "denied" : "deny"}
          aria-pressed={isDenied}
          aria-label={`None of ${pickGroup.title}`}
          onClick={deny}
        >
          None of these
        </Button>
      ) : (
        <ClayButton
          unit={unit}
          {...(compact
            ? { label: "✗" }
            : { label: tick("✗", isDenied ? "denied" : "deny"), others: [tick("✗", "denied")] })}
          title={compact ? "Deny" : undefined}
          tone={isDenied ? "denied" : "deny"}
          aria-pressed={isDenied}
          aria-label={`Deny ${name}`}
          onClick={deny}
        >
          {compact ? <X size={15} /> : isDenied ? "Denied" : "Deny"}
        </ClayButton>
      )}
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
  unit: number;
  tick: (sign: string, word: string) => string;
  save: (verdict: Verdict | null) => void;
}) {
  const isApproved = props.current?.decision === "approved";
  return (
    <ClayButton
      unit={props.unit}
      {...(props.compact
        ? { label: "✓" }
        : {
            label: props.tick("✓", isApproved ? "approved" : "approve"),
            others: [props.tick("✓", "approved")],
          })}
      title={props.compact ? "Approve" : undefined}
      tone={isApproved ? "approved" : "approve"}
      aria-pressed={isApproved}
      aria-label={`Approve ${props.name}`}
      onClick={() => props.save(isApproved ? null : { decision: "approved", message: "" })}
    >
      {props.compact ? <Check size={15} /> : isApproved ? "Approved" : "Approve"}
    </ClayButton>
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
            onKeyDown={(event) => sendOnEnter(event, () => event.currentTarget.form?.requestSubmit())}
            className="mt-2 w-full resize-y rounded-2xl border-2 border-line bg-panel px-3 py-2 text-text outline-none focus:border-accent"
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
