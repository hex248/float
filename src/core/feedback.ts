import type {
  Anchor,
  Draft,
  Feedback,
  FeedbackComment,
  Outcome,
  Review,
  Round,
  Shape,
  Target,
} from "./schema.ts";
import { sameTarget, targetKey, verdictFor } from "./verdicts.ts";

type BuildOptions = {
  review: Review;
  round: Round;
  draft: Draft;
  firstComment: number;
  submittedAt: string;
  attachmentPath: (asset: string) => string;
  markedPath: (commentKey: string) => string | null;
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
            markedView: comment.anchor && options.markedPath(comment.key),
            attachments: comment.attachments.map(options.attachmentPath),
          }
        : [],
    );

  const outcome = (target: Target, childVerdicts: Outcome["verdict"][] = []): Outcome => {
    const [first] = childVerdicts;
    const derived = childVerdicts.every((verdict) => verdict === first) ? first : "mixed";
    return {
      verdict: verdictFor(draft, round.groups, target)?.decision ?? derived ?? "unreviewed",
      message: draft.verdicts[targetKey(target)]?.message ?? "",
      comments: commentsOn(target),
    };
  };

  const groups = round.groups.map((group) => {
    const items = group.items.map(({ id, title, source }) => ({
      id,
      title,
      source,
      ...outcome({ kind: "item", id }),
    }));
    const verdicts = items.map((item) => item.verdict);
    return { id: group.id, title: group.title, ...outcome({ kind: "group", id: group.id }, verdicts), items };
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

export function shapeBounds(shape: Shape): { x: number; y: number; width: number; height: number } {
  if (shape.type === "point") return { x: shape.x, y: shape.y, width: 0, height: 0 };
  if (shape.type === "rect") return shape;
  const xs = shape.points.map(([x]) => x);
  const ys = shape.points.map(([, y]) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

export function describeShape(shape: Shape): string {
  if (shape.type === "point") return `point at pixel (${shape.x}, ${shape.y})`;
  const { x, y, width, height } = shapeBounds(shape);
  const name = shape.type === "rect" ? "rect" : "lasso, bounds";
  return `${name} (${x}, ${y}) to (${x + width}, ${y + height})`;
}

function describeAnchor({ shape, image }: Anchor): string {
  return `${describeShape(shape)} of ${image.width}x${image.height}`;
}

function indent(text: string, spaces: number): string {
  return text.replaceAll("\n", `\n${" ".repeat(spaces)}`);
}

function commentLines(comments: FeedbackComment[]): string[] {
  return comments.flatMap((comment) => [
    `- ${comment.id}${comment.anchor ? ` [${describeAnchor(comment.anchor)}]` : ""}: ${indent(comment.text || "(no text, see attachments)", 2)}`,
    ...(comment.markedView ? [`  - marked view: ${comment.markedView}`] : []),
    ...comment.attachments.map((path) => `  - attachment: ${path}`),
  ]);
}

function outcomeLines({ verdict, message, comments }: Outcome): string[] {
  return [
    `Verdict: ${verdict}`,
    ...(message ? [`Message: ${indent(message, 2)}`] : []),
    ...commentLines(comments),
  ];
}

export function formatFeedback(feedback: Feedback): string {
  const lines = [
    `# ${feedback.title} (review ${feedback.review}, round ${feedback.round})`,
    "",
    ...outcomeLines(feedback),
  ];
  for (const group of feedback.groups) {
    lines.push("", `## Group ${group.id}: ${group.title}`, "", ...outcomeLines(group));
    for (const item of group.items) {
      lines.push(
        "",
        `### Item ${item.id}: ${item.title}`,
        "",
        `Source: ${item.source}`,
        ...outcomeLines(item),
      );
    }
  }
  return lines.join("\n");
}
