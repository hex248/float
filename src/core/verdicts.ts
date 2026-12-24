import type { Draft, Group, Item, Target, Verdict } from "./schema.ts";

export function targetKey(target: Target): string {
  return target.kind === "batch" ? "batch" : `${target.kind}:${target.id}`;
}

export function sameTarget(a: Target, b: Target): boolean {
  return targetKey(a) === targetKey(b);
}

function parentsOf(groups: Group[], target: Target): Target[] {
  if (target.kind === "batch") return [];
  if (target.kind === "group") return [{ kind: "batch" }];
  const group = groupOf(groups, target.id);
  return group ? [{ kind: "batch" }, { kind: "group", id: group.id }] : [{ kind: "batch" }];
}

function childrenOf(groups: Group[], target: Target): Target[] {
  if (target.kind === "item") return [];
  if (target.kind === "batch") return groups.map(({ id }) => ({ kind: "group", id }));
  const group = groups.find((entry) => entry.id === target.id);
  return (group?.items ?? []).map(({ id }) => ({ kind: "item", id }));
}

function descendantsOf(groups: Group[], target: Target): Target[] {
  return childrenOf(groups, target).flatMap((child) => [child, ...descendantsOf(groups, child)]);
}

function groupOf(groups: Group[], itemId: string): Group | undefined {
  return groups.find((group) => group.items.some((item) => item.id === itemId));
}

function isCarried(groups: Group[], target: Target): boolean {
  const items =
    target.kind === "item"
      ? groups.flatMap((group) => group.items).filter((item) => item.id === target.id)
      : groups
          .filter((group) => target.kind === "batch" || group.id === target.id)
          .flatMap(({ items }) => items);
  return items.length > 0 && items.every((item) => item.carried);
}

const CARRIED: Verdict = { decision: "approved", message: "" };

export function verdictFor(draft: Draft, groups: Group[], target: Target): Verdict | undefined {
  const own = draft.verdicts[targetKey(target)];
  if (own) return own;
  // approval from an earlier round holds until the user judges that very item again
  if (isCarried(groups, target)) return target.kind === "item" ? CARRIED : undefined;
  return parentsOf(groups, target)
    .map((parent) => draft.verdicts[targetKey(parent)])
    .find((verdict) => verdict !== undefined);
}

// a group or batch can only be judged as a whole while nothing inside it has its own verdict
export function canJudge(draft: Draft, groups: Group[], target: Target): boolean {
  if (target.kind === "item") return true;
  const inside = groups.filter((group) => target.kind === "batch" || group.id === target.id);
  // turning down a whole pick-one group is always possible, but approving one means nothing without a pick
  if (inside.some((group) => group.mode === "pick-one")) return target.kind === "group";
  if (isCarried(groups, target)) return false;
  return descendantsOf(groups, target).every((child) => !draft.verdicts[targetKey(child)]);
}

export function setVerdict(draft: Draft, groups: Group[], target: Target, verdict: Verdict | null): Draft {
  const verdicts = { ...draft.verdicts };
  const group = target.kind === "item" ? groupOf(groups, target.id) : undefined;

  if (group?.mode === "pick-one") {
    delete verdicts[`group:${group.id}`];
    for (const { id } of group.items) delete verdicts[`item:${id}`];
    if (verdict) verdicts[targetKey(target)] = verdict;
    return { ...draft, verdicts };
  }

  // a parent's verdict moves down to its children, so siblings of the target keep it
  for (const parent of parentsOf(groups, target)) {
    const inherited = verdicts[targetKey(parent)];
    if (!inherited) continue;
    delete verdicts[targetKey(parent)];
    for (const child of childrenOf(groups, parent)) {
      if (!isCarried(groups, child)) verdicts[targetKey(child)] = inherited;
    }
  }

  for (const child of descendantsOf(groups, target)) delete verdicts[targetKey(child)];
  if (verdict) verdicts[targetKey(target)] = verdict;
  else delete verdicts[targetKey(target)];
  return { ...draft, verdicts };
}

export function findPick(draft: Draft, group: Group): Item | undefined {
  return group.items.find((item) => draft.verdicts[`item:${item.id}`]?.decision === "picked");
}

export type OpenPoint = { itemId: string; title: string };

// what the user would leave open by submitting now. a pick-one group counts once, as a single decision
export function findUndecided(draft: Draft, groups: Group[]): OpenPoint[] {
  return groups.flatMap((group) => {
    if (group.mode === "pick-one") {
      const [first] = group.items;
      const decided = findPick(draft, group) || draft.verdicts[`group:${group.id}`];
      return decided || !first ? [] : [{ itemId: first.id, title: `${group.title} (nothing picked)` }];
    }
    return group.items
      .filter(({ id }) => !verdictFor(draft, groups, { kind: "item", id }))
      .map(({ id, title }) => ({ itemId: id, title }));
  });
}

// denials that leave the agent guessing: no message, and no comment on the thing or anything inside it
export function findUnexplained(draft: Draft, groups: Group[]): OpenPoint[] {
  const isUnexplained = (target: Target) => {
    const verdict = draft.verdicts[targetKey(target)];
    if (verdict?.decision !== "denied" || verdict.message) return false;
    const covered = [target, ...descendantsOf(groups, target)];
    // moving a slider says what to change
    const tuned = draft.tuning.map(({ item }): Target => ({ kind: "item", id: item }));
    if (tuned.some((item) => covered.some((entry) => sameTarget(entry, item)))) return false;
    return !draft.comments.some((comment) => covered.some((entry) => sameTarget(entry, comment.target)));
  };
  const first = groups[0]?.items[0];
  const batch = first && isUnexplained({ kind: "batch" }) ? [{ itemId: first.id, title: "Everything" }] : [];
  return [
    ...batch,
    ...groups.flatMap((group) => {
      const [item] = group.items;
      const whole = item && isUnexplained({ kind: "group", id: group.id });
      return [
        ...(whole ? [{ itemId: item.id, title: `Group: ${group.title}` }] : []),
        ...group.items
          .filter(({ id }) => isUnexplained({ kind: "item", id }))
          .map(({ id, title }) => ({ itemId: id, title })),
      ];
    }),
  ];
}
