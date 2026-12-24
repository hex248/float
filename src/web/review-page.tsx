import { useEffect, useState } from "react";
import type { Anchor, Draft, Group, Item, ReviewView } from "../core/schema.ts";
import { targetKey, verdictFor } from "../core/verdicts.ts";
import { fileUrl } from "./api.ts";
import {
  CommentComposer,
  CommentList,
  type Composer,
  emptyComposer,
  hasContent,
  type NumberedComment,
} from "./comments.tsx";
import { isTyping, Stage } from "./stage.tsx";
import { SubmitDialog } from "./submit-dialog.tsx";
import { Button } from "./ui.tsx";
import { useReview } from "./use-review.ts";
import { createUuid } from "./uuid.ts";
import { VerdictControls } from "./verdict-controls.tsx";

type Placed = { item: Item; group: Group };

const placedItems = (view: ReviewView): Placed[] =>
  view.round.groups.flatMap((group) => group.items.map((item) => ({ item, group })));

function itemUrl(view: ReviewView, itemId: string): string {
  const placed = placedItems(view).find(({ item }) => item.id === itemId);
  if (!placed) throw new Error(`There is no item called ${itemId}`);
  return fileUrl(view.id, view.round.number, "files", placed.item.asset);
}

export function ReviewPage({ id }: { id: string }) {
  const { view, error, updateDraft, submit } = useReview(id, itemUrl);

  useEffect(() => {
    if (view) document.title = `${view.round.title} - float`;
  }, [view]);

  if (!view) return <p className="p-6 text-muted">{error ?? "Loading..."}</p>;
  return (
    <Workspace key={view.round.number} view={view} error={error} updateDraft={updateDraft} submit={submit} />
  );
}

type WorkspaceProps = {
  view: ReviewView;
  error: string | null;
  updateDraft: (change: (draft: Draft) => Draft) => void;
  submit: () => Promise<void>;
};

function Workspace({ view, error, updateDraft, submit }: WorkspaceProps) {
  const { draft, round } = view;
  const { groups } = round;
  const items = placedItems(view);
  const readOnly = view.sentAt !== null;
  const [selectedId, setSelectedId] = useState(items[0]?.item.id);
  const selected = items.find(({ item }) => item.id === selectedId) ?? items[0];
  const [composer, setComposer] = useState<Composer>(() =>
    emptyComposer({ kind: "item", id: selected?.item.id ?? "" }),
  );
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function selectItem(itemId: string) {
    setSelectedId(itemId);
    setActiveKey(null);
    // a comment in progress stays with the item it was started on
    setComposer((current) => (hasContent(current) ? current : emptyComposer({ kind: "item", id: itemId })));
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTyping(event) || event.ctrlKey || event.metaKey || event.altKey) return;
      const step = event.key === "j" ? 1 : event.key === "k" ? -1 : 0;
      const next = items[items.findIndex(({ item }) => item.id === selected?.item.id) + step];
      if (step !== 0 && next) selectItem(next.item.id);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  if (!selected) return null;
  const { item, group } = selected;
  const itemTarget = { kind: "item", id: item.id } as const;

  const comments: NumberedComment[] = draft.comments.map((comment, index) => ({
    comment,
    label: `c${view.firstComment + index}`,
  }));
  const marks = comments.flatMap(({ comment, label }) =>
    comment.anchor && targetKey(comment.target) === targetKey(itemTarget)
      ? [{ key: comment.key, label, anchor: comment.anchor }]
      : [],
  );
  if (composer.anchor && targetKey(composer.target) === targetKey(itemTarget)) {
    marks.push({ key: "composer", label: "New", anchor: composer.anchor });
  }

  function addComment() {
    const key = createUuid();
    const { target, anchor, attachments } = composer;
    const text = composer.text.trim();
    updateDraft((latest) => ({
      ...latest,
      comments: [...latest.comments, { key, target, anchor, text, attachments }],
    }));
    setComposer(emptyComposer(itemTarget));
    setActiveKey(key);
  }

  const verdictProps = { draft, groups, readOnly, onChange: updateDraft };
  const messages = [
    draft.verdicts[targetKey(itemTarget)],
    draft.verdicts[`group:${group.id}`],
    draft.verdicts.batch,
  ]
    .map((verdict) => verdict?.message)
    .filter(Boolean);

  return (
    <div className="flex h-full flex-col max-lg:h-auto">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-2">
        <h1 className="min-w-0 truncate text-base font-semibold">{round.title}</h1>
        <span className="text-muted">Round {round.number}</span>
        {error && (
          <span role="alert" className="text-deny">
            {error}
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
          {groups.length > 1 && (
            <div className="flex items-center gap-2">
              <span className="text-muted">Everything</span>
              <VerdictControls target={{ kind: "batch" }} name="everything" {...verdictProps} />
            </div>
          )}
          {readOnly ? (
            <span role="status">Submitted. The next round will appear here.</span>
          ) : (
            <Button tone="primary" onClick={() => setSubmitting(true)}>
              Submit review
            </Button>
          )}
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-[16rem_minmax(0,1fr)_21rem] max-lg:grid-cols-1">
        <nav aria-label="Items" className="overflow-y-auto border-r border-line max-lg:max-h-60">
          {groups.map((entry) => (
            <section key={entry.id} className="border-b border-line p-2">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2">
                <h2 className="truncate font-medium">{entry.title}</h2>
                {entry.items.length > 1 && (
                  <VerdictControls
                    target={{ kind: "group", id: entry.id }}
                    name={`group ${entry.title}`}
                    {...verdictProps}
                  />
                )}
              </div>
              <ul>
                {entry.items.map((listed) => (
                  <li
                    key={listed.id}
                    className={`flex items-center gap-1 rounded pr-1.5 ${listed.id === item.id ? "bg-raised" : "hover:bg-raised/60"}`}
                  >
                    <ItemButton
                      view={view}
                      item={listed}
                      selected={listed.id === item.id}
                      onSelect={() => selectItem(listed.id)}
                    />
                    {!readOnly && (
                      <VerdictControls
                        compact
                        target={{ kind: "item", id: listed.id }}
                        name={listed.title}
                        {...verdictProps}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </nav>

        <main className="flex min-h-0 flex-col max-lg:h-[70vh]">
          <Stage
            key={item.id}
            src={itemUrl(view, item.id)}
            title={item.title}
            marks={marks}
            activeKey={composer.anchor ? "composer" : activeKey}
            readOnly={readOnly}
            onMark={(anchor: Anchor) =>
              setComposer((current) => ({ ...current, target: itemTarget, anchor }))
            }
            onSelect={setActiveKey}
          />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-4 py-2">
            <span className="min-w-0 truncate font-medium">{item.title}</span>
            {messages.length > 0 && <span className="min-w-0 truncate text-muted">{messages[0]}</span>}
            <div className="ml-auto">
              <VerdictControls target={itemTarget} name={item.title} {...verdictProps} />
            </div>
          </div>
        </main>

        <aside
          aria-label="Comments"
          className="flex min-h-0 flex-col border-l border-line max-lg:border-t max-lg:border-l-0"
        >
          {!readOnly && (
            <CommentComposer
              reviewId={view.id}
              round={round.number}
              composer={composer}
              item={item}
              group={group}
              onChange={setComposer}
              onAdd={addComment}
            />
          )}
          <div className="min-h-0 flex-1 overflow-y-auto">
            <CommentList
              reviewId={view.id}
              round={round.number}
              comments={comments}
              item={item}
              group={group}
              activeKey={activeKey}
              readOnly={readOnly}
              onSelect={setActiveKey}
              onEdit={(key, text) =>
                updateDraft((latest) => ({
                  ...latest,
                  comments: latest.comments.map((comment) =>
                    comment.key === key ? { ...comment, text } : comment,
                  ),
                }))
              }
              onDelete={(key) =>
                updateDraft((latest) => ({
                  ...latest,
                  comments: latest.comments.filter((comment) => comment.key !== key),
                }))
              }
            />
          </div>
        </aside>
      </div>

      {submitting && (
        <SubmitDialog
          view={view}
          hasUnaddedComment={hasContent(composer)}
          onClose={() => setSubmitting(false)}
          onSubmit={submit}
        />
      )}
    </div>
  );
}

function ItemButton(props: { view: ReviewView; item: Item; selected: boolean; onSelect: () => void }) {
  const { view, item } = props;
  // while reviewing, the buttons beside this already show the verdict
  const readOnly = view.sentAt !== null;
  const target = { kind: "item", id: item.id } as const;
  const decision = verdictFor(view.draft, view.round.groups, target)?.decision;
  const count = view.draft.comments.filter(
    (comment) => targetKey(comment.target) === targetKey(target),
  ).length;
  return (
    <button
      type="button"
      aria-current={props.selected}
      onClick={props.onSelect}
      className="flex min-w-0 flex-1 items-center gap-3 rounded p-1.5 text-left"
    >
      <img
        src={itemUrl(view, item.id)}
        alt=""
        loading="lazy"
        className="checkerboard size-11 shrink-0 rounded-sm object-contain"
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{item.title}</span>
        <span className="flex gap-2 text-xs text-muted">
          {readOnly && decision === "approved" && <span className="text-approve">Approved</span>}
          {readOnly && decision === "denied" && <span className="text-deny">Denied</span>}
          {count > 0 && (count === 1 ? "1 comment" : `${count} comments`)}
        </span>
      </span>
    </button>
  );
}
