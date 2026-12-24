import { describe, expect, test } from "bun:test";
import { type Draft, EMPTY_DRAFT, type Group, type Verdict } from "./schema.ts";
import { canJudge, setVerdict, verdictFor } from "./verdicts.ts";

const item = (id: string) => ({ id, title: id, source: `/${id}.png`, asset: `${id}.png` });
const groups: Group[] = [
  { id: "one", title: "One", items: [item("a"), item("b")] },
  { id: "two", title: "Two", items: [item("c")] },
];
const approved: Verdict = { decision: "approved", message: "" };
const denied: Verdict = { decision: "denied", message: "no" };
const a = { kind: "item", id: "a" } as const;
const b = { kind: "item", id: "b" } as const;
const c = { kind: "item", id: "c" } as const;
const one = { kind: "group", id: "one" } as const;
const batch = { kind: "batch" } as const;
const decision = (draft: Draft, target: typeof a | typeof b | typeof c | typeof one) =>
  verdictFor(draft, groups, target)?.decision;

describe("verdicts", () => {
  test("an item verdict removes the option to judge its group and the batch", () => {
    const draft = setVerdict(EMPTY_DRAFT, groups, a, approved);
    expect(canJudge(draft, groups, one)).toBe(false);
    expect(canJudge(draft, groups, batch)).toBe(false);
    expect(canJudge(draft, groups, { kind: "group", id: "two" })).toBe(true);
    expect(decision(draft, b)).toBeUndefined();
  });

  test("clearing the item verdict brings the group option back", () => {
    const draft = setVerdict(setVerdict(EMPTY_DRAFT, groups, a, approved), groups, a, null);
    expect(canJudge(draft, groups, one)).toBe(true);
    expect(draft.verdicts).toEqual({});
  });

  test("denying one item in an approved batch keeps everything else approved", () => {
    const draft = setVerdict(setVerdict(EMPTY_DRAFT, groups, batch, approved), groups, a, denied);
    expect(decision(draft, a)).toBe("denied");
    expect(decision(draft, b)).toBe("approved");
    expect(decision(draft, c)).toBe("approved");
    expect(draft.verdicts.batch).toBeUndefined();
  });

  test("clearing one item in an approved group leaves only that item unreviewed", () => {
    const draft = setVerdict(setVerdict(EMPTY_DRAFT, groups, one, approved), groups, a, null);
    expect(decision(draft, a)).toBeUndefined();
    expect(decision(draft, b)).toBe("approved");
  });
});
