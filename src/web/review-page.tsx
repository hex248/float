import { AudioLines, Box, ChevronRight, Columns2, Film } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import type { Draft, Group, Item, ProblemReport, ReviewView, Round, Tuning } from "../core/schema.ts";
import { insideFrame } from "../core/timing.ts";
import { isSame, type TuningKey } from "../core/tuning.ts";
import { targetKey, verdictFor } from "../core/verdicts.ts";
import { itemFileUrl, uploadAttachment } from "./api.ts";
import { Celebration } from "./celebration.tsx";
import { ClayButton, Logo } from "./clay.tsx";
import { stopClock } from "./clock.ts";
import {
  CommentComposer,
  CommentList,
  type CommentSection,
  type Composer,
  emptyComposer,
  groupComments,
  hasContent,
  type NumberedComment,
} from "./comments.tsx";
import { revealPage } from "./cover.ts";
import { createLook, ItemStage, type Mark } from "./item-stage.tsx";
import { useIsNarrow } from "./narrow.ts";
import { SubmitDialog } from "./submit-dialog.tsx";
import { isTyping } from "./toolbar.tsx";
import { IconButton, ThemeToggle } from "./ui.tsx";
import { useReview } from "./use-review.ts";
import { createUuid } from "./uuid.ts";
import { VerdictControls } from "./verdict-controls.tsx";

type Placed = { item: Item; group: Group };

const placedItems = (round: Round): Placed[] =>
  round.groups.flatMap((group) => group.items.map((item) => ({ item, group })));

const findItem = (round: Round, itemId: string): Item | undefined =>
  placedItems(round).find(({ item }) => item.id === itemId)?.item;

const imageUrl = (reviewId: string, round: Round, item: Item) =>
  itemFileUrl(reviewId, round.number, item, item.asset);

function itemUrl(view: ReviewView, itemId: string): string {
  const item = findItem(view.round, itemId);
  if (!item) throw new Error(`There is no item called ${itemId}`);
  return imageUrl(view.id, view.round, item);
}

const numberComments = (draft: Draft, firstComment: number): NumberedComment[] =>
  draft.comments.map((comment, index) => ({ comment, label: `c${firstComment + index}` }));

const marksOn = (comments: NumberedComment[], itemId: string): Mark[] =>
  comments.flatMap(({ comment, label }) =>
    (comment.anchor || comment.span) && comment.target.kind === "item" && comment.target.id === itemId
      ? [{ key: comment.key, label, anchor: comment.anchor, span: comment.span }]
      : [],
  );

// earlier comments on something the agent has since left out would otherwise never be shown
function orphanedSection(comments: NumberedComment[], round: Round): CommentSection[] {
  const orphans = comments.filter(({ comment: { target } }) => {
    if (target.kind === "batch") return false;
    if (target.kind === "item") return !findItem(round, target.id);
    return !round.groups.some((group) => group.id === target.id);
  });
  return orphans.length > 0 ? [{ title: "No longer in this review", comments: orphans }] : [];
}

export function ReviewPage({ id }: { id: string }) {
  const { view, error, updateDraft, report, submit } = useReview(id, itemUrl);
  const hasPage = view !== null || error !== null;

  useEffect(() => {
    if (hasPage) revealPage();
  }, [hasPage]);

  useEffect(() => {
    if (view) document.title = `${view.round.title} - float`;
  }, [view]);

  if (!view) return error && <p className="p-6 text-deny">{error}</p>;
  return <Workspace key={view.round.number} {...{ view, error, updateDraft, report, submit }} />;
}

type WorkspaceProps = {
  view: ReviewView;
  error: string | null;
  updateDraft: (change: (draft: Draft) => Draft) => void;
  report: (problem: ProblemReport) => Promise<void>;
  submit: () => Promise<void>;
};

function Workspace({ view, error, updateDraft, report, submit }: WorkspaceProps) {
  const { draft, round, previous } = view;
  const { groups } = round;
  const items = placedItems(round);
  const readOnly = view.sentAt !== null;
  const [selectedId, setSelectedId] = useState(
    () => (items.find(({ item }) => !item.carried) ?? items[0])?.item.id,
  );
  const selected = items.find(({ item }) => item.id === selectedId) ?? items[0];
  const [composer, setComposer] = useState<Composer>(() =>
    emptyComposer({ kind: "item", id: selected?.item.id ?? "" }),
  );
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const isNarrow = useIsNarrow();
  const [celebrating, setCelebrating] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [look, setLook] = useState(() => createLook(selected?.item.kind ?? "image"));

  function selectItem(itemId: string) {
    setSelectedId(itemId);
    setActiveKey(null);
    // the chosen lighting stays, so items can be compared under the same light
    const kind = findItem(round, itemId)?.kind ?? "image";
    setLook((current) => createLook(kind, current.lighting));
    // a comment in progress stays with the item it was started on
    setComposer((current) => (hasContent(current) ? current : emptyComposer({ kind: "item", id: itemId })));
  }

  const previousItem = previous && selected && findItem(previous.round, selected.item.id);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTyping(event) || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "0") setLook((current) => ({ ...current, image: null, camera: null }));
      if (event.key === "c" && previousItem) setComparing(!comparing);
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

  const comments = numberComments(draft, view.firstComment);
  const marks = marksOn(comments, item.id);
  const sections = groupComments(comments, item, group);
  const pastComments = previous ? numberComments(previous.draft, previous.firstComment) : [];
  const pastSections = [...groupComments(pastComments, item, group), ...orphanedSection(pastComments, round)];
  const replies = new Map(round.replies.map((reply) => [reply.comment, reply]));
  const isPointing = composer.anchor !== null || composer.span !== null;
  const pending = isPointing && targetKey(composer.target) === targetKey(itemTarget) ? composer : null;
  if (pending) marks.push({ key: "composer", label: "New", anchor: pending.anchor, span: pending.span });

  async function addComment() {
    const key = createUuid();
    const { target, anchor, span, attachments } = composer;
    const text = composer.text.trim();
    const picture = await composer.capture;
    const capture = picture && (await uploadAttachment(view.id, round.number, picture)).asset;
    updateDraft((latest) => ({
      ...latest,
      comments: [...latest.comments, { key, target, anchor, span, text, attachments, capture }],
    }));
    setComposer(emptyComposer(itemTarget));
    setActiveKey(key);
  }

  // a mark can be on another moment or out of view, so this goes back to how it was seen
  function openComment(key: string, among: NumberedComment[]) {
    setActiveKey(key);
    const comment = among.find((entry) => entry.comment.key === key)?.comment;
    if (!comment || targetKey(comment.target) !== targetKey(itemTarget)) return;
    const { anchor, span } = comment;
    // a mark can be anywhere in the range it belongs to
    const time = (anchor?.kind === "model" ? anchor.time : null) ?? span?.start ?? null;
    setLook((current) => ({
      ...current,
      ...(anchor?.kind === "model" && { camera: anchor.camera, lighting: anchor.lighting }),
      playback: {
        ...current.playback,
        ...(span?.clip && { clip: span.clip }),
        ...(time !== null && {
          clock: stopClock(insideFrame(item.timing, time), current.playback.clock.speed),
        }),
      },
    }));
  }

  const tune = (key: TuningKey, value: Tuning["value"] | null) =>
    updateDraft((latest) => ({
      ...latest,
      tuning: [
        ...latest.tuning.filter((entry) => !isSame(entry, key)),
        ...(value === null ? [] : [{ ...key, value }]),
      ],
    }));

  const editComment = (key: string, text: string) =>
    updateDraft((latest) => ({
      ...latest,
      comments: latest.comments.map((comment) => (comment.key === key ? { ...comment, text } : comment)),
    }));
  const deleteComment = (key: string) =>
    updateDraft((latest) => ({
      ...latest,
      comments: latest.comments.filter((comment) => comment.key !== key),
    }));

  const verdictProps = { draft, groups, readOnly, onChange: updateDraft };
  const messages = [
    draft.verdicts[targetKey(itemTarget)],
    draft.verdicts[`group:${group.id}`],
    draft.verdicts.batch,
  ]
    .map((verdict) => verdict?.message)
    .filter(Boolean);

  // still approved from an earlier round, so there is nothing to do unless the user changes their mind
  const isSettled = (listed: Item) => listed.carried && !draft.verdicts[`item:${listed.id}`];

  const renderRow = (listed: Item) => (
    <li
      key={listed.id}
      className={`flex items-center gap-1 rounded-2xl pr-2 ${listed.id === item.id ? "bg-raised" : "hover:bg-raised/60"}`}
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
  );

  return (
    <div className="flex h-full flex-col max-lg:h-auto">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 pt-3 pb-1 max-sm:px-4">
        <Logo />
        <h1 className="min-w-0 truncate max-sm:flex-1 max-sm:basis-0 text-lg font-bold tracking-tight">
          {round.title}
        </h1>
        <span className="shrink-0 text-muted">Round {round.number}</span>
        {error && (
          <span role="alert" className="text-deny">
            {error}
          </span>
        )}
        {/* on a phone, this row holds what is above and the next one the verdict and submit */}
        <span className="order-2 basis-full sm:hidden" />
        <div className="flex min-w-0 items-center gap-2 max-sm:order-3 max-sm:flex-1 sm:ml-auto">
          {groups.length > 1 && (
            <>
              <span className="text-muted">Everything</span>
              <VerdictControls compact target={{ kind: "batch" }} name="everything" {...verdictProps} />
            </>
          )}
        </div>
        <span className="max-sm:order-1 max-sm:ml-auto">
          <ThemeToggle />
        </span>
        <div className={`max-sm:order-4 ${readOnly ? "max-sm:basis-full" : ""}`}>
          {readOnly ? (
            <span role="status">Submitted. The next round will appear here.</span>
          ) : (
            <ClayButton
              label={isNarrow ? "submit" : "submit review"}
              tone="submit"
              unit={isNarrow ? 38 : 42}
              onClick={() => setSubmitting(true)}
            >
              Submit review
            </ClayButton>
          )}
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-[18rem_minmax(0,1fr)_21rem] max-lg:grid-cols-1">
        <nav aria-label="Items" className="overflow-y-auto px-2 max-lg:max-h-60">
          {groups.map((entry) => (
            <section key={entry.id} className="px-1 pt-4 pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2">
                <h2 className="truncate font-bold">{entry.title}</h2>
                {entry.items.length > 1 && (
                  <VerdictControls
                    compact
                    target={{ kind: "group", id: entry.id }}
                    name={`group ${entry.title}`}
                    {...verdictProps}
                  />
                )}
              </div>
              <ul>{entry.items.filter((listed) => !isSettled(listed)).map(renderRow)}</ul>
              <SettledItems
                items={entry.items.filter(isSettled)}
                selectedId={item.id}
                renderRow={renderRow}
              />
            </section>
          ))}
        </nav>

        <main className="flex min-h-0 flex-col max-lg:h-[70vh]">
          <div className="flex min-h-0 flex-1 max-lg:flex-col">
            {comparing && previous && previousItem && (
              <div className="flex min-h-0 min-w-0 flex-1">
                <ItemStage
                  key={item.id}
                  isPrevious
                  item={previousItem}
                  fileUrl={(asset) => itemFileUrl(view.id, previous.round.number, previousItem, asset)}
                  title={`${previousItem.title}, round ${previous.round.number}`}
                  caption={`Round ${previous.round.number}`}
                  tuning={previous.draft.tuning}
                  marks={marksOn(pastComments, item.id)}
                  activeKey={activeKey}
                  look={look}
                  onLook={setLook}
                  pending={null}
                  onSelect={setActiveKey}
                />
              </div>
            )}
            <ItemStage
              key={`${item.id} ${item.revision}`}
              item={item}
              isReported={Object.hasOwn(view.problems, item.id)}
              onProblem={
                readOnly
                  ? undefined
                  : (message) =>
                      report({ item: item.id, revision: item.revision, message: message.slice(0, 2000) })
              }
              fileUrl={(asset) => itemFileUrl(view.id, round.number, item, asset)}
              title={item.title}
              caption={comparing && previousItem ? `Round ${round.number}` : undefined}
              tuning={draft.tuning}
              onTune={readOnly ? undefined : tune}
              marks={marks}
              activeKey={pending ? "composer" : activeKey}
              look={look}
              onLook={setLook}
              hideLighting={comparing && previousItem !== undefined && previousItem !== null}
              pending={pending}
              onPoint={
                readOnly
                  ? undefined
                  : (pointing) => setComposer((current) => ({ ...current, target: itemTarget, ...pointing }))
              }
              onSelect={setActiveKey}
              actions={
                previous &&
                previousItem && (
                  <IconButton
                    label={`Compare with round ${previous.round.number} (C)`}
                    aria-pressed={comparing}
                    className={comparing ? "bg-accent-soft text-accent!" : ""}
                    onClick={() => setComparing(!comparing)}
                  >
                    <Columns2 size={17} />
                  </IconButton>
                )
              }
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 pt-1 pb-3 max-sm:px-4">
            <span className="min-w-0 truncate font-bold">{item.title}</span>
            {messages.length > 0 && <span className="min-w-0 truncate text-muted">{messages[0]}</span>}
            <div className="ml-auto">
              <VerdictControls target={itemTarget} name={item.title} {...verdictProps} />
            </div>
          </div>
        </main>

        <aside aria-label="Comments" className="flex min-h-0 flex-col">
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
            {sections.length + pastSections.length === 0 && (
              <p className="px-5 py-4 text-muted">No comments here yet.</p>
            )}
            <CommentList
              reviewId={view.id}
              round={round.number}
              sections={sections}
              activeKey={activeKey}
              onSelect={(key) => openComment(key, comments)}
              {...(readOnly ? {} : { onEdit: editComment, onDelete: deleteComment })}
            />
            {previous && pastSections.length > 0 && (
              <section aria-label={`Comments from round ${previous.round.number}`}>
                <h2 className="mt-3 border-t border-line px-5 pt-4 font-bold first:mt-0 first:border-t-0">
                  From round {previous.round.number}
                </h2>
                <CommentList
                  reviewId={view.id}
                  round={previous.round.number}
                  sections={pastSections}
                  activeKey={activeKey}
                  replies={replies}
                  onSelect={(key) => {
                    openComment(key, pastComments);
                    if (previousItem) setComparing(true);
                  }}
                />
              </section>
            )}
          </div>
        </aside>
      </div>

      {submitting && (
        <SubmitDialog
          view={view}
          hasUnaddedComment={hasContent(composer)}
          onClose={() => setSubmitting(false)}
          onGoTo={(itemId) => {
            selectItem(itemId);
            setSubmitting(false);
          }}
          onSubmit={async () => {
            await submit();
            setCelebrating(true);
          }}
        />
      )}
      {celebrating && <Celebration onDone={() => setCelebrating(false)} />}
    </div>
  );
}

function SettledItems(props: { items: Item[]; selectedId: string; renderRow: (item: Item) => ReactNode }) {
  const [opened, setOpened] = useState(false);
  if (props.items.length === 0) return null;
  const isOpen = opened || props.items.some((item) => item.id === props.selectedId);
  return (
    <>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setOpened(!isOpen)}
        className="flex w-full items-center gap-1.5 rounded-xl p-1.5 text-left text-muted hover:text-text"
      >
        <ChevronRight size={15} className={isOpen ? "rotate-90" : ""} />
        {props.items.length} approved earlier
      </button>
      {isOpen && <ul>{props.items.map(props.renderRow)}</ul>}
    </>
  );
}

function ItemButton(props: { view: ReviewView; item: Item; selected: boolean; onSelect: () => void }) {
  const { view, item } = props;
  const KindIcon = item.kind === "video" ? Film : item.kind === "audio" ? AudioLines : Box;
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
      className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl p-1.5 text-left"
    >
      {item.kind === "image" || item.kind === "gif" ? (
        <img
          src={itemUrl(view, item.id)}
          alt=""
          loading="lazy"
          className="checkerboard size-11 shrink-0 rounded-xl object-contain"
        />
      ) : (
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-stage text-muted">
          <KindIcon size={20} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{item.title}</span>
        <span className="flex gap-2 text-xs text-muted">
          {readOnly && decision === "approved" && <span className="text-approve">Approved</span>}
          {readOnly && decision === "picked" && <span className="text-approve">Picked</span>}
          {readOnly && decision === "denied" && <span className="text-deny">Denied</span>}
          {count > 0 && (count === 1 ? "1 comment" : `${count} comments`)}
        </span>
      </span>
    </button>
  );
}
