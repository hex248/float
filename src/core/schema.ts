import { z } from "zod";
import { MAX_SAMPLES } from "./surface.ts";

export const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/;
// ".r0" and so on mark files that a model needs, so they cannot clash with another item's file
export const ASSET_PATTERN =
  /^[a-z0-9][a-z0-9-]{0,79}(\.r\d+)?\.(png|jpg|webp|glb|gltf|obj|fbx|stl|ply|bin|mtl|glsl|gif|mp4|webm|wav|mp3|ogg|flac)$/;

export const LIGHTING = ["studio", "daylight", "sunset", "night", "flat"] as const;
const lightingSchema = z.enum(LIGHTING);
export type Lighting = z.infer<typeof lightingSchema>;

const idSchema = z.string().regex(ID_PATTERN, "use lowercase letters, numbers and hyphens");
const assetSchema = z.string().regex(ASSET_PATTERN);
const titleSchema = z.string().trim().min(1).max(200);

const finite = z.number().finite();
const vec2 = z.tuple([finite, finite]);
const vec3 = z.tuple([finite, finite, finite]);
export type Vec2 = z.infer<typeof vec2>;
export type Vec3 = z.infer<typeof vec3>;

// lowercase, as that is what colour pickers give back
const colorSchema = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i, 'write colours as "#rrggbb"')
  .transform((color) => color.toLowerCase());

// values that float keeps up to date itself
export const AUTOMATIC = ["time", "resolution", "sunDirection", "sunColor", "ambientColor"] as const;
export type Automatic = (typeof AUTOMATIC)[number];

const uniformSchema = z.union([
  z
    .strictObject({
      value: finite,
      min: finite.optional(),
      max: finite.optional(),
      step: finite.positive().optional(),
    })
    .refine(({ min, max }) => (min === undefined) === (max === undefined), "a slider needs both min and max")
    .refine(
      ({ value, min = value, max = value }) => min <= value && value <= max,
      "value must be between min and max",
    ),
  z.strictObject({
    value: z.union([z.boolean(), colorSchema, z.array(finite).min(2).max(4)]),
  }),
  z.strictObject({ texture: z.string().min(1), srgb: z.boolean().default(false) }),
  z.strictObject({ auto: z.enum(AUTOMATIC) }),
]);
export type Uniform = z.infer<typeof uniformSchema>;

const uniformsSchema = z.record(
  z.string().regex(/^(?!gl_|__)[A-Za-z_]\w{0,99}$/, "not a valid uniform name"),
  uniformSchema,
);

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
            .array(
              z.strictObject({
                id: idSchema,
                title: titleSchema.optional(),
                file: z.string().min(1),
                lighting: z.array(lightingSchema).min(1).optional(),
                // by material name, or "*" for every material without its own
                shaders: z
                  .record(
                    z.string().min(1).max(300),
                    z.strictObject({
                      fragment: z.string().min(1),
                      vertex: z.string().min(1).optional(),
                      uniforms: uniformsSchema.default({}),
                    }),
                  )
                  .optional(),
              }),
            )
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

// like in the manifest, but files are the names of float's own copies
const shaderSchema = z.object({
  material: z.string(),
  fragment: assetSchema,
  vertex: assetSchema.nullable(),
  uniforms: uniformsSchema,
});
export type Shader = z.infer<typeof shaderSchema>;

// how to turn a time into a frame number. gifs list when each frame starts, as they can differ in length
const timingSchema = z.object({
  fps: finite.positive().nullable(),
  starts: z.array(finite.nonnegative()).nullable(),
});
export type Timing = z.infer<typeof timingSchema>;

const itemSchema = z.object({
  id: idSchema,
  title: z.string(),
  source: z.string(),
  asset: assetSchema,
  kind: z.enum(["image", "model", "gif", "video", "audio"]).default("image"),
  // the setups offered for a model, starting with the one shown first
  lighting: z.array(lightingSchema).default([]),
  // files a model needs, by the name the model uses for them
  resources: z.record(z.string(), assetSchema).default({}),
  shaders: z.array(shaderSchema).default([]),
  timing: timingSchema.nullable().default(null),
  warnings: z.array(z.string()).default([]),
  // approved in an earlier round, and the file has not changed since
  carried: z.boolean().default(false),
  // goes up when the agent replaces an item that could not be shown
  revision: z.number().int().nonnegative().default(0),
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

const imageAnchorSchema = z.object({
  kind: z.literal("image").default("image"),
  shape: shapeSchema,
  image: z.object({ width: pixel.positive(), height: pixel.positive() }),
});
export type ImageAnchor = z.infer<typeof imageAnchorSchema>;

// one spot on the surface, in the coordinates of the model file
const sampleSchema = z.object({
  surface: z.number().int().nonnegative(),
  triangle: z.number().int().nonnegative(),
  position: vec3,
  normal: vec3,
  uv: vec2.nullable(),
  // where it was seen, if a shader had moved it away from its position
  shown: vec3.nullable().default(null),
  // how far it reaches around itself, as seen from its eye
  size: finite.positive(),
  eye: z.number().int().nonnegative(),
});
export type SurfaceSample = z.infer<typeof sampleSchema>;

const cameraSchema = z.object({ position: vec3, target: vec3 });
export type Camera = z.infer<typeof cameraSchema>;

const modelAnchorSchema = z.object({
  kind: z.literal("model"),
  tool: z.enum(["point", "rect", "lasso", "brush"]),
  surfaces: z
    .array(
      z.object({
        node: z.number().int().nonnegative(),
        mesh: z.string().max(300),
        material: z.string().max(300).nullable(),
      }),
    )
    .min(1)
    .max(MAX_SAMPLES),
  // an area is stored as spots spread evenly over it, which works however the camera moved while marking it
  samples: z.array(sampleSchema).min(1).max(MAX_SAMPLES),
  // where the camera was for each stroke
  eyes: z.array(vec3).min(1).max(MAX_SAMPLES),
  // the bone that moves the middle of the mark the most
  bone: z.string().max(300).nullable().default(null),
  camera: cameraSchema,
  lighting: lightingSchema,
  // in seconds, for shaders that move
  time: finite.nullable().default(null),
});
export type ModelAnchor = z.infer<typeof modelAnchorSchema>;

const anchorSchema = z.union([modelAnchorSchema, imageAnchorSchema]);
export type Anchor = z.infer<typeof anchorSchema>;

// a moment, or a range if it has an end. in seconds
const spanSchema = z
  .object({
    start: finite.nonnegative(),
    end: finite.positive().nullable(),
    // the animation of a model that was playing
    clip: z.string().max(300).nullable(),
  })
  .refine(({ start, end }) => end === null || end > start, "a range has to end after it starts");
export type Span = z.infer<typeof spanSchema>;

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
  span: spanSchema.nullable().default(null),
  text: z.string().max(20_000),
  attachments: z.array(assetSchema).max(20),
  // a picture of what was marked, taken at the time. still images are drawn when submitting instead
  capture: assetSchema.nullable().default(null),
});
export type Comment = z.infer<typeof commentSchema>;

const verdictSchema = z.object({
  decision: z.enum(["approved", "denied", "picked"]),
  message: z.string().max(20_000),
});
export type Verdict = z.infer<typeof verdictSchema>;

const tunedValueSchema = z.union([finite, colorSchema]);

const tuningSchema = z.object({
  item: idSchema,
  material: z.string().max(300),
  uniform: z.string().max(100),
  value: tunedValueSchema,
});
export type Tuning = z.infer<typeof tuningSchema>;

export const draftSchema = z.object({
  verdicts: z.record(z.string().max(100), verdictSchema),
  comments: z.array(commentSchema).max(1000),
  // shader values the user changed with a slider or colour picker
  tuning: z.array(tuningSchema).max(1000).default([]),
});
export type Draft = z.infer<typeof draftSchema>;

export const EMPTY_DRAFT: Draft = { verdicts: {}, comments: [], tuning: [] };

const feedbackCommentSchema = z.object({
  id: z.string(),
  text: z.string(),
  anchor: anchorSchema.nullable(),
  span: spanSchema.nullable().default(null),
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
          timing: timingSchema.nullable().default(null),
          carried: z.boolean().default(false),
          // was approved in an earlier round, until the user changed their mind
          reversed: z.boolean().default(false),
          tuned: z
            .array(
              z.object({
                material: z.string(),
                uniform: z.string(),
                from: tunedValueSchema,
                to: tunedValueSchema,
              }),
            )
            .default([]),
          // why the user could not see it
          problem: z.string().nullable().default(null),
        }),
      ),
    }),
  ),
});
export type Feedback = z.infer<typeof feedbackSchema>;

// shaders that did not compile in the user's browser, by item
export const problemsSchema = z.record(idSchema, z.string());
export type Problems = z.infer<typeof problemsSchema>;

export const problemReportSchema = z.object({
  item: idSchema,
  revision: z.number().int().nonnegative(),
  message: z.string().trim().min(1).max(2000),
});
export type ProblemReport = z.infer<typeof problemReportSchema>;

export type PastRound = { round: Round; draft: Draft; firstComment: number };

// what the browser loads for a review
export type ReviewView = {
  id: string;
  title: string;
  round: Round;
  draft: Draft;
  firstComment: number;
  sentAt: string | null;
  problems: Problems;
  previous: PastRound | null;
};

export type ReviewSummary = {
  id: string;
  title: string;
  round: number;
  updatedAt: string;
  status: "awaiting review" | "reviewed";
};
