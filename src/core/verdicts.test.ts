import { describe, expect, test } from "bun:test";
import { type Draft, EMPTY_DRAFT, type Group, type Item, type Verdict } from "./schema.ts";
import { canJudge, findPick, findUndecided, findUnexplained, setVerdict, verdictFor } from "./verdicts.ts";

const item = (id: string): Item => ({
  id,
  title: id,
  source: `/${id}.png`,
  asset: `${id}.png`,
  kind: "image",
  lighting: [],
  resources: {},
  shaders: [],
  timing: null,
  revision: 0,
  warnings: [],
  carried: false,
});
const groups: Group[] = [
  { id: "one", title: "One", mode: "review", items: [item("a"), item("b")] },
  { id: "two", title: "Two", mode: "review", items: [item("c")] },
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

describe("pick-one groups", () => {
  const options: Group[] = [
    { id: "logos", title: "Logos", mode: "pick-one", items: [item("a"), item("b")] },
    { id: "two", title: "Two", mode: "review", items: [item("c")] },
  ];
  const logos = { kind: "group", id: "logos" } as const;
  const picked: Verdict = { decision: "picked", message: "" };

  test("picking another item moves the pick and denies nothing", () => {
    const draft = setVerdict(setVerdict(EMPTY_DRAFT, options, a, picked), options, b, picked);
    expect(draft.verdicts).toEqual({ "item:b": picked });
    expect(options[0] && findPick(draft, options[0])?.id).toBe("b");
  });

  test("the group can be turned down, and a pick undoes that", () => {
    const turnedDown = setVerdict(setVerdict(EMPTY_DRAFT, options, a, picked), options, logos, denied);
    expect(turnedDown.verdicts).toEqual({ "group:logos": denied });
    expect(setVerdict(turnedDown, options, a, picked).verdicts).toEqual({ "item:a": picked });
  });

  test("the batch cannot be judged as a whole while something needs picking", () => {
    expect(canJudge(EMPTY_DRAFT, options, batch)).toBe(false);
    expect(canJudge(EMPTY_DRAFT, options, logos)).toBe(true);
  });

  test("count as one decision", () => {
    expect(findUndecided(EMPTY_DRAFT, options).map(({ itemId }) => itemId)).toEqual(["a", "c"]);
    const draft = setVerdict(EMPTY_DRAFT, options, b, picked);
    expect(findUndecided(draft, options).map(({ itemId }) => itemId)).toEqual(["c"]);
  });
});

describe("carried approval", () => {
  const carried: Group[] = [
    { id: "one", title: "One", mode: "review", items: [{ ...item("a"), carried: true }, item("b")] },
  ];

  test("counts as approved and does not block judging the group", () => {
    expect(verdictFor(EMPTY_DRAFT, carried, a)?.decision).toBe("approved");
    expect(canJudge(EMPTY_DRAFT, carried, one)).toBe(true);
    expect(findUndecided(EMPTY_DRAFT, carried).map(({ itemId }) => itemId)).toEqual(["b"]);
  });

  test("survives denying the group, but not denying the item", () => {
    const draft = setVerdict(EMPTY_DRAFT, carried, one, denied);
    expect(verdictFor(draft, carried, a)?.decision).toBe("approved");
    expect(verdictFor(draft, carried, b)?.decision).toBe("denied");
    expect(verdictFor(setVerdict(draft, carried, a, denied), carried, a)?.decision).toBe("denied");
  });
});

test("a denial needs a message, or a comment on it or something inside it", () => {
  const blank: Verdict = { decision: "denied", message: "" };
  const comment = (target: typeof a | typeof one) => [
    { key: crypto.randomUUID(), target, anchor: null, span: null, text: "x", attachments: [], capture: null },
  ];
  const titles = (draft: Draft) => findUnexplained(draft, groups).map(({ title }) => title);
  const item = setVerdict(EMPTY_DRAFT, groups, a, blank);
  const group = setVerdict(EMPTY_DRAFT, groups, one, blank);
  expect(titles(item)).toEqual(["a"]);
  expect(titles(setVerdict(EMPTY_DRAFT, groups, a, denied))).toEqual([]);
  expect(titles({ ...item, comments: comment(a) })).toEqual([]);
  expect(titles(group)).toEqual(["Group: One"]);
  expect(titles({ ...group, comments: comment(a) })).toEqual([]);
});
