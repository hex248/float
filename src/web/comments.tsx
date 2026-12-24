import { Paperclip, Pencil, Trash2, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { summariseAnchor } from "../core/feedback.ts";
import type { Anchor, Comment, Group, Item, Reply, Span, Target } from "../core/schema.ts";
import { summariseSpan } from "../core/timing.ts";
import { sameTarget } from "../core/verdicts.ts";
import { fileUrl, uploadAttachment } from "./api.ts";
import { Button, IconButton } from "./ui.tsx";

export type Composer = {
  target: Target;
  anchor: Anchor | null;
  span: Span | null;
  // a picture of what was marked, which is only kept if the comment is
  capture: Promise<Blob> | null;
  text: string;
  attachments: string[];
};

export const emptyComposer = (target: Target): Composer => ({
  target,
  anchor: null,
  span: null,
  capture: null,
  text: "",
  attachments: [],
});

const summarisePlace = ({ anchor, span }: { anchor: Anchor | null; span: Span | null }) =>
  [anchor && summariseAnchor(anchor), span && summariseSpan(span)].filter(Boolean).join(", ");

export const hasContent = (composer: Composer) =>
  composer.anchor !== null ||
  composer.span !== null ||
  composer.text.trim() !== "" ||
  composer.attachments.length > 0;

type Location = { reviewId: string; round: number };

export function CommentComposer(
  props: Location & {
    composer: Composer;
    item: Item;
    group: Group;
    onChange: (change: (composer: Composer) => Composer) => void;
    onAdd: () => Promise<void>;
  },
) {
  const { composer, item, group, onChange } = props;
  const input = useRef<HTMLTextAreaElement>(null);
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (composer.anchor || composer.span) input.current?.focus();
  }, [composer.anchor, composer.span]);

  const options: { target: Target; label: string }[] = [
    { target: { kind: "item", id: item.id }, label: "This item" },
    { target: { kind: "group", id: group.id }, label: "Group" },
    { target: { kind: "batch" }, label: "Everything" },
  ];
  const [adding, setAdding] = useState(false);
  const canAdd =
    !adding && uploading === 0 && (composer.text.trim() !== "" || composer.attachments.length > 0);

  async function add() {
    setAdding(true);
    setError(null);
    try {
      await props.onAdd();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add the comment");
    } finally {
      setAdding(false);
    }
  }

  async function attach(files: Iterable<File>) {
    setError(null);
    for (const file of files) {
      setUploading((count) => count + 1);
      try {
        const { asset } = await uploadAttachment(props.reviewId, props.round, file);
        onChange((latest) => ({ ...latest, attachments: [...latest.attachments, asset] }));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not attach the image");
      } finally {
        setUploading((count) => count - 1);
      }
    }
  }

  return (
    <form
      className="border-b border-line p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (canAdd) add();
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        attach(event.dataTransfer.files);
      }}
    >
      {composer.anchor || composer.span ? (
        <div className="mb-2 flex items-center gap-2">
          <span className="min-w-0 flex-1 text-mark">
            On {composer.target.kind === "item" && composer.target.id}: {summarisePlace(composer)}
          </span>
          <IconButton
            label="Remove the mark"
            onClick={() => onChange((latest) => ({ ...latest, anchor: null, span: null, capture: null }))}
          >
            <X size={15} />
          </IconButton>
        </div>
      ) : (
        <fieldset className="mb-2 flex gap-1">
          <legend className="sr-only">Comment on</legend>
          {options.map(({ target, label }) => (
            <label
              key={target.kind}
              className={`cursor-pointer rounded px-2 py-1 has-focus-visible:outline-2 has-focus-visible:outline-mark ${composer.target.kind === target.kind ? "bg-raised text-text" : "text-muted hover:text-text"}`}
            >
              <input
                type="radio"
                name="target"
                className="sr-only"
                checked={composer.target.kind === target.kind}
                onChange={() => onChange((latest) => ({ ...latest, target }))}
              />
              {label}
            </label>
          ))}
        </fieldset>
      )}
      <textarea
        ref={input}
        aria-label="Comment"
        rows={3}
        maxLength={20_000}
        placeholder="Mark something, or just write a comment"
        value={composer.text}
        onChange={(event) => {
          const text = event.target.value;
          onChange((latest) => ({ ...latest, text }));
        }}
        onPaste={(event) => {
          if (event.clipboardData.files.length === 0) return;
          event.preventDefault();
          attach(event.clipboardData.files);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.currentTarget.form?.requestSubmit();
          }
        }}
        className="block w-full resize-y rounded border border-line bg-raised p-2 placeholder:text-muted"
      />
      <Attachments {...props} assets={composer.attachments}>
        {(asset) => (
          <IconButton
            label="Remove attachment"
            className="absolute top-0 right-0 size-6! bg-panel"
            onClick={() =>
              onChange((latest) => ({
                ...latest,
                attachments: latest.attachments.filter((other) => other !== asset),
              }))
            }
          >
            <X size={13} />
          </IconButton>
        )}
      </Attachments>
      {error && <p className="mt-2 text-deny">{error}</p>}
      <div className="mt-2 flex items-center justify-between">
        <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded px-2 text-muted hover:bg-raised hover:text-text has-focus-visible:outline-2 has-focus-visible:outline-mark">
          <Paperclip size={15} /> {uploading > 0 ? "Attaching..." : "Attach images"}
          <input
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            onChange={async (event) => {
              const element = event.currentTarget;
              await attach([...(element.files ?? [])]);
              element.value = "";
            }}
          />
        </label>
        <Button type="submit" tone="primary" disabled={!canAdd}>
          Add comment
        </Button>
      </div>
    </form>
  );
}

function Attachments(props: Location & { assets: string[]; children?: (asset: string) => ReactNode }) {
  if (props.assets.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-2">
      {props.assets.map((asset) => {
        const url = fileUrl(props.reviewId, props.round, "attachments", asset);
        return (
          <li key={asset} className="relative">
            <a href={url} target="_blank" rel="noreferrer">
              <img src={url} alt="Attachment" className="size-16 rounded border border-line object-cover" />
            </a>
            {props.children?.(asset)}
          </li>
        );
      })}
    </ul>
  );
}

export type NumberedComment = { comment: Comment; label: string };
export type CommentSection = { title: string; comments: NumberedComment[] };

export function groupComments(comments: NumberedComment[], item: Item, group: Group): CommentSection[] {
  const sections: { target: Target; title: string }[] = [
    { target: { kind: "item", id: item.id }, title: item.title },
    { target: { kind: "group", id: group.id }, title: `Group: ${group.title}` },
    { target: { kind: "batch" }, title: "Everything" },
  ];
  return sections
    .map(({ target, title }) => ({
      title,
      comments: comments.filter(({ comment }) => sameTarget(comment.target, target)),
    }))
    .filter((section) => section.comments.length > 0);
}

type CommentActions = {
  activeKey: string | null;
  onSelect: (key: string) => void;
  onEdit?: (key: string, text: string) => void;
  onDelete?: (key: string) => void;
  // given for comments from the previous round, by comment label
  replies?: Map<string, Reply>;
};

export function CommentList(props: Location & CommentActions & { sections: CommentSection[] }) {
  return props.sections.map((section) => (
    <section key={section.title} className="p-3">
      <h3 className="mb-1 truncate text-muted">{section.title}</h3>
      <ul>
        {section.comments.map((numbered) => (
          <CommentEntry key={numbered.comment.key} {...props} {...numbered} />
        ))}
      </ul>
    </section>
  ));
}

const REPLY_STATUS = {
  fixed: { label: "Fixed", className: "text-approve" },
  partial: { label: "Partly fixed", className: "text-mark" },
  declined: { label: "Not changed", className: "text-deny" },
};

function ReplyNote({ reply }: { reply: Reply | undefined }) {
  if (!reply) return <p className="mt-2 text-muted">Your agent did not reply to this.</p>;
  const { label, className } = REPLY_STATUS[reply.status];
  return (
    <p className="mt-2 border-l-2 border-line pl-2 break-words whitespace-pre-wrap">
      <span className={className}>{label}</span>
      {reply.note && `: ${reply.note}`}
    </p>
  );
}

function CommentEntry(props: Location & NumberedComment & CommentActions) {
  const { comment, label } = props;
  const [editing, setEditing] = useState<string | null>(null);
  const entry = useRef<HTMLLIElement>(null);
  const isActive = props.activeKey === comment.key;

  useEffect(() => {
    if (isActive) entry.current?.scrollIntoView({ block: "nearest" });
  }, [isActive]);

  function save() {
    const text = (editing ?? "").trim();
    if (text || comment.attachments.length > 0) props.onEdit?.(comment.key, text);
    setEditing(null);
  }

  return (
    <li ref={entry} className={`group rounded p-2 ${isActive ? "bg-raised" : ""}`}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          onClick={() => props.onSelect(comment.key)}
        >
          <span
            className={`rounded-full px-1.5 text-xs font-semibold ${comment.anchor || comment.span ? "bg-mark text-black" : "border border-line text-muted"}`}
          >
            {label}
          </span>
          <span className="truncate text-xs text-muted">{summarisePlace(comment)}</span>
        </button>
        {props.onEdit && editing === null && (
          <span className="flex opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100">
            <IconButton label={`Edit comment ${label}`} onClick={() => setEditing(comment.text)}>
              <Pencil size={14} />
            </IconButton>
            <IconButton label={`Delete comment ${label}`} onClick={() => props.onDelete?.(comment.key)}>
              <Trash2 size={14} />
            </IconButton>
          </span>
        )}
      </div>
      {editing === null ? (
        <p className="mt-1 break-words whitespace-pre-wrap">{comment.text}</p>
      ) : (
        <div className="mt-1">
          <textarea
            aria-label={`Edit comment ${label}`}
            // biome-ignore lint/a11y/noAutofocus: the user just asked to edit this text
            autoFocus
            rows={3}
            maxLength={20_000}
            value={editing}
            onChange={(event) => setEditing(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setEditing(null);
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) save();
            }}
            className="block w-full resize-y rounded border border-line bg-panel p-2"
          />
          <div className="mt-2 flex justify-end gap-2">
            <Button onClick={() => setEditing(null)}>Cancel</Button>
            <Button tone="primary" onClick={save}>
              Save
            </Button>
          </div>
        </div>
      )}
      <Attachments {...props} assets={comment.attachments} />
      {props.replies && <ReplyNote reply={props.replies.get(label)} />}
    </li>
  );
}
