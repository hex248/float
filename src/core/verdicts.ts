import type { Draft, Group, Target, Verdict } from "./schema.ts";

export function targetKey(target: Target): string {
  return target.kind === "batch" ? "batch" : `${target.kind}:${target.id}`;
}

export function sameTarget(a: Target, b: Target): boolean {
  return targetKey(a) === targetKey(b);
}

function parentsOf(groups: Group[], target: Target): Target[] {
  if (target.kind === "batch") return [];
  if (target.kind === "group") return [{ kind: "batch" }];
  const group = groups.find((entry) => entry.items.some((item) => item.id === target.id));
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

export function verdictFor(draft: Draft, groups: Group[], target: Target): Verdict | undefined {
  const own = draft.verdicts[targetKey(target)];
  if (own) return own;
  return parentsOf(groups, target)
    .map((parent) => draft.verdicts[targetKey(parent)])
    .find((verdict) => verdict !== undefined);
}

// a group or batch can only be judged as a whole while nothing inside it has its own verdict
export function canJudge(draft: Draft, groups: Group[], target: Target): boolean {
  return descendantsOf(groups, target).every((child) => !draft.verdicts[targetKey(child)]);
}

export function setVerdict(draft: Draft, groups: Group[], target: Target, verdict: Verdict | null): Draft {
  const verdicts = { ...draft.verdicts };

  // a parent's verdict moves down to its children, so siblings of the target keep it
  for (const parent of parentsOf(groups, target)) {
    const inherited = verdicts[targetKey(parent)];
    if (!inherited) continue;
    delete verdicts[targetKey(parent)];
    for (const child of childrenOf(groups, parent)) verdicts[targetKey(child)] = inherited;
  }

  for (const child of descendantsOf(groups, target)) delete verdicts[targetKey(child)];
  if (verdict) verdicts[targetKey(target)] = verdict;
  else delete verdicts[targetKey(target)];
  return { ...draft, verdicts };
}
