import type {
  Anchor,
  Comment,
  Draft,
  Feedback,
  FeedbackComment,
  Item,
  Outcome,
  Problems,
  Review,
  Round,
  Shape,
  Target,
  Timing,
} from "./schema.ts";
import { describeSurface, summariseSurface, surfaceDetails } from "./surface.ts";
import { describeSpan } from "./timing.ts";
import { applyTuning, asControl } from "./tuning.ts";
import { findPick, sameTarget, targetKey, verdictFor } from "./verdicts.ts";

type BuildOptions = {
  review: Review;
  round: Round;
  draft: Draft;
  firstComment: number;
  problems: Problems;
  submittedAt: string;
  attachmentPath: (asset: string) => string;
  markedPath: (comment: Comment) => string | null;
};

export function buildFeedback(options: BuildOptions): Feedback {
  const { review, round, draft, firstComment } = options;

  const commentsOn = (target: Target): FeedbackComment[] =>
    draft.comments.flatMap((comment, index) =>
      sameTarget(comment.target, target)
        ? {
            id: `c${firstComment + index}`,
            text: comment.text,
            anchor: comment.anchor,
            span: comment.span,
            markedView: options.markedPath(comment),
            attachments: comment.attachments.map(options.attachmentPath),
          }
        : [],
    );

  const outcome = (target: Target, childVerdicts: Outcome["verdict"][] = []): Outcome => {
    // a pick settles its group, so it does not make an otherwise approved batch mixed
    const settled = childVerdicts.map((verdict) => (verdict === "picked" ? "approved" : verdict));
    const [first] = settled;
    const derived = settled.every((verdict) => verdict === first) ? first : "mixed";
    return {
      verdict: verdictFor(draft, round.groups, target)?.decision ?? derived ?? "unreviewed",
      message: draft.verdicts[targetKey(target)]?.message ?? "",
      comments: commentsOn(target),
    };
  };

  const groups = round.groups.map((group) => {
    const pick = group.mode === "pick-one" ? findPick(draft, group) : undefined;
    const items = group.items.map((item) => {
      const { id, title, source, timing, carried } = item;
      const result = outcome({ kind: "item", id });
      if (pick && pick.id !== id) result.verdict = "not picked";
      const own = draft.verdicts[`item:${id}`];
      return {
        id,
        title,
        source,
        timing,
        carried: carried && !own,
        reversed: carried && own?.decision === "denied",
        tuned: findTuned(item, draft),
        problem: options.problems[id] ?? null,
        ...result,
      };
    });
    const result = outcome(
      { kind: "group", id: group.id },
      items.map((item) => item.verdict),
    );
    if (pick) result.verdict = "picked";
    return { id: group.id, title: group.title, ...result, items };
  });

  return {
    review: review.id,
    title: round.title,
    round: round.number,
    submittedAt: options.submittedAt,
    nextComment: firstComment + draft.comments.length,
    ...outcome(
      { kind: "batch" },
      groups.map((group) => group.verdict),
    ),
    groups,
  };
}

function findTuned(item: Item, draft: Draft): Feedback["groups"][number]["items"][number]["tuned"] {
  const tuned = applyTuning(item, draft.tuning);
  return item.shaders.flatMap(({ material, uniforms }, index) =>
    Object.entries(uniforms).flatMap(([uniform, before]) => {
      const from = asControl(before)?.value;
      const to = asControl(tuned[index]?.uniforms[uniform])?.value;
      return from === undefined || to === undefined || from === to ? [] : [{ material, uniform, from, to }];
    }),
  );
}

export function shapeBounds(shape: Shape): { x: number; y: number; width: number; height: number } {
  if (shape.type === "point") return { x: shape.x, y: shape.y, width: 0, height: 0 };
  if (shape.type === "rect") return shape;
  const xs = shape.points.map(([x]) => x);
  const ys = shape.points.map(([, y]) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function describeShape(shape: Shape): string {
  if (shape.type === "point") return `point at pixel (${shape.x}, ${shape.y})`;
  const { x, y, width, height } = shapeBounds(shape);
  const name = shape.type === "rect" ? "rect" : "lasso, bounds";
  return `${name} (${x}, ${y}) to (${x + width}, ${y + height})`;
}

export function summariseAnchor(anchor: Anchor): string {
  return anchor.kind === "model" ? summariseSurface(anchor) : describeShape(anchor.shape);
}

function describeAnchor(anchor: Anchor): string {
  if (anchor.kind === "model") return describeSurface(anchor);
  return `${describeShape(anchor.shape)} of ${anchor.image.width}x${anchor.image.height}`;
}

function indent(text: string, spaces: number): string {
  return text.replaceAll("\n", `\n${" ".repeat(spaces)}`);
}

function describePlace({ anchor, span }: FeedbackComment, timing: Timing | null): string {
  const parts = [anchor && describeAnchor(anchor), span && describeSpan(span, timing)].filter(Boolean);
  return parts.length > 0 ? ` [${parts.join(", ")}]` : "";
}

function commentLines(comments: FeedbackComment[], timing: Timing | null): string[] {
  return comments.flatMap((comment) => [
    `- ${comment.id}${describePlace(comment, timing)}: ${indent(comment.text || "(no text, see attachments)", 2)}`,
    ...(comment.anchor?.kind === "model" ? surfaceDetails(comment.anchor).map((line) => `  - ${line}`) : []),
    ...(comment.markedView ? [`  - ${comment.anchor ? "marked view" : "frame"}: ${comment.markedView}`] : []),
    ...comment.attachments.map((path) => `  - attachment: ${path}`),
  ]);
}

function outcomeLines(
  { verdict, message, comments }: Outcome,
  note = "",
  timing: Timing | null = null,
): string[] {
  return [
    `Verdict: ${verdict}${note}`,
    ...(message ? [`Message: ${indent(message, 2)}`] : []),
    ...commentLines(comments, timing),
  ];
}

function historyNote(item: Feedback["groups"][number]["items"][number]): string {
  if (item.carried) return " (in an earlier round, file unchanged)";
  return item.reversed ? " (approved in an earlier round, file unchanged)" : "";
}

export function formatFeedback(feedback: Feedback): string {
  const lines = [
    `# ${feedback.title} (review ${feedback.review}, round ${feedback.round})`,
    "",
    ...outcomeLines(feedback),
  ];
  for (const group of feedback.groups) {
    const pick = group.items.find((item) => item.verdict === "picked");
    lines.push("", `## Group ${group.id}: ${group.title}`, "");
    lines.push(...outcomeLines(group, pick ? ` ${pick.id}` : ""));
    for (const item of group.items) {
      lines.push(
        "",
        `### Item ${item.id}: ${item.title}`,
        "",
        `Source: ${item.source}`,
        ...(item.problem ? [`Could not be shown: ${indent(item.problem, 2)}`] : []),
        ...item.tuned.map(
          ({ material, uniform, from, to }) =>
            `Tuned: ${uniform} of ${JSON.stringify(material)} from ${from} to ${to}`,
        ),
        ...outcomeLines(item, historyNote(item), item.timing),
      );
    }
  }
  return lines.join("\n");
}
