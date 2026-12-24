import { z } from "zod";

export const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/;
export const ASSET_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}\.(png|jpg|webp)$/;

const idSchema = z.string().regex(ID_PATTERN, "use lowercase letters, numbers and hyphens");
const assetSchema = z.string().regex(ASSET_PATTERN);
const titleSchema = z.string().trim().min(1).max(200);

function findDuplicate(ids: string[]): string | undefined {
  return ids.find((id, index) => ids.indexOf(id) !== index);
}

const modeSchema = z.enum(["review", "pick-one"]);

const replySchema = z.strictObject({
  comment: z.string().regex(/^c[1-9]\d*$/, 'use a comment id such as "c4"'),
  status: z.enum(["fixed", "partial", "declined"]),
  note: z.string().trim().max(2000).default(""),
});
export type Reply = z.infer<typeof replySchema>;

export const manifestSchema = z
  .strictObject({
    title: titleSchema,
    groups: z
      .array(
        z.strictObject({
          id: idSchema,
          title: titleSchema.optional(),
          mode: modeSchema.default("review"),
          items: z
            .array(z.strictObject({ id: idSchema, title: titleSchema.optional(), file: z.string().min(1) }))
            .min(1),
        }),
      )
      .min(1),
    replies: z.array(replySchema).default([]),
  })
  .superRefine((manifest, context) => {
    const group = findDuplicate(manifest.groups.map((entry) => entry.id));
    if (group) context.addIssue({ code: "custom", message: `group id "${group}" is used twice` });
    const item = findDuplicate(manifest.groups.flatMap((entry) => entry.items.map(({ id }) => id)));
    if (item) context.addIssue({ code: "custom", message: `item id "${item}" is used twice` });
    const reply = findDuplicate(manifest.replies.map(({ comment }) => comment));
    if (reply) context.addIssue({ code: "custom", message: `comment "${reply}" has two replies` });
    for (const group of manifest.groups) {
      if (group.mode === "pick-one" && group.items.length < 2) {
        context.addIssue({
          code: "custom",
          message: `pick-one group "${group.id}" needs at least two items`,
        });
      }
    }
  });
export type Manifest = z.infer<typeof manifestSchema>;

export const reviewSchema = z.object({
  id: idSchema,
  title: z.string(),
  createdAt: z.string(),
});
export type Review = z.infer<typeof reviewSchema>;

const itemSchema = z.object({
  id: idSchema,
  title: z.string(),
  source: z.string(),
  asset: assetSchema,
  // approved in an earlier round, and the file has not changed since
  carried: z.boolean().default(false),
});
export type Item = z.infer<typeof itemSchema>;

const groupSchema = z.object({
  id: idSchema,
  title: z.string(),
  mode: modeSchema.default("review"),
  items: z.array(itemSchema),
});
export type Group = z.infer<typeof groupSchema>;

export const roundSchema = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  submittedAt: z.string(),
  groups: z.array(groupSchema),
  replies: z.array(replySchema).default([]),
});
export type Round = z.infer<typeof roundSchema>;

const pixel = z.number().int().nonnegative();
const pointSchema = z.tuple([pixel, pixel]);
export type Point = z.infer<typeof pointSchema>;

const shapeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("point"), x: pixel, y: pixel }),
  z.object({
    type: z.literal("rect"),
    x: pixel,
    y: pixel,
    width: pixel.positive(),
    height: pixel.positive(),
  }),
  z.object({ type: z.literal("lasso"), points: z.array(pointSchema).min(3).max(2000) }),
]);
export type Shape = z.infer<typeof shapeSchema>;

const anchorSchema = z.object({
  shape: shapeSchema,
  image: z.object({ width: pixel.positive(), height: pixel.positive() }),
});
export type Anchor = z.infer<typeof anchorSchema>;

const targetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("batch") }),
  z.object({ kind: z.literal("group"), id: idSchema }),
  z.object({ kind: z.literal("item"), id: idSchema }),
]);
export type Target = z.infer<typeof targetSchema>;

const commentSchema = z.object({
  key: z.uuid(),
  target: targetSchema,
  anchor: anchorSchema.nullable(),
  text: z.string().max(20_000),
  attachments: z.array(assetSchema).max(20),
});
export type Comment = z.infer<typeof commentSchema>;

const verdictSchema = z.object({
  decision: z.enum(["approved", "denied", "picked"]),
  message: z.string().max(20_000),
});
export type Verdict = z.infer<typeof verdictSchema>;

export const draftSchema = z.object({
  verdicts: z.record(z.string().max(100), verdictSchema),
  comments: z.array(commentSchema).max(1000),
});
export type Draft = z.infer<typeof draftSchema>;

export const EMPTY_DRAFT: Draft = { verdicts: {}, comments: [] };

const feedbackCommentSchema = z.object({
  id: z.string(),
  text: z.string(),
  anchor: anchorSchema.nullable(),
  markedView: z.string().nullable(),
  attachments: z.array(z.string()),
});
export type FeedbackComment = z.infer<typeof feedbackCommentSchema>;

const outcomeSchema = z.object({
  verdict: z.enum(["approved", "denied", "picked", "not picked", "mixed", "unreviewed"]),
  message: z.string(),
  comments: z.array(feedbackCommentSchema),
});
export type Outcome = z.infer<typeof outcomeSchema>;

export const feedbackSchema = outcomeSchema.extend({
  review: idSchema,
  title: z.string(),
  round: z.number(),
  submittedAt: z.string(),
  nextComment: z.number(),
  groups: z.array(
    outcomeSchema.extend({
      id: idSchema,
      title: z.string(),
      items: z.array(
        outcomeSchema.extend({
          id: idSchema,
          title: z.string(),
          source: z.string(),
          carried: z.boolean().default(false),
          // was approved in an earlier round, until the user changed their mind
          reversed: z.boolean().default(false),
        }),
      ),
    }),
  ),
});
export type Feedback = z.infer<typeof feedbackSchema>;

export type PastRound = { round: Round; draft: Draft; firstComment: number };

// what the browser loads for a review
export type ReviewView = {
  id: string;
  title: string;
  round: Round;
  draft: Draft;
  firstComment: number;
  sentAt: string | null;
  previous: PastRound | null;
};

export type ReviewSummary = {
  id: string;
  title: string;
  round: number;
  updatedAt: string;
  status: "awaiting review" | "reviewed";
};
