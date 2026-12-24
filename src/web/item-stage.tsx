import type { ReactNode } from "react";
import type { Anchor, Camera, Item, Lighting, Span, Tuning } from "../core/schema.ts";
import type { TuningKey } from "../core/tuning.ts";
import { createPlayback, type Playback } from "./clock.ts";
import { type ImageMark, ImageStage, type ImageView } from "./image-stage.tsx";
import type { FileUrl } from "./model/load.ts";
import { type ModelMark, ModelStage } from "./model-stage.tsx";
import { AudioStage, FrameStage, type Pointing } from "./timed-stage.tsx";

export type Mark = { key: string; label: string; anchor: Anchor | null; span: Span | null };

// how an item is being looked at. two stages that share this stay in step
export type Look = {
  image: ImageView | null;
  camera: Camera | null;
  lighting: Lighting | null;
  playback: Playback;
};
export const createLook = (kind: Item["kind"], lighting: Lighting | null = null): Look => ({
  image: null,
  camera: null,
  lighting,
  playback: createPlayback(kind),
});

type ItemStageProps = {
  item: Item;
  title: string;
  fileUrl: FileUrl;
  marks: Mark[];
  activeKey: string | null;
  look: Look;
  onLook: (change: (look: Look) => Look) => void;
  // an earlier version, shown beside the item under review
  isPrevious?: boolean;
  caption?: string;
  actions?: ReactNode;
  tuning: Tuning[];
  onTune?: (key: TuningKey, value: Tuning["value"] | null) => void;
  hideLighting?: boolean;
  // a shader that does not compile, which the agent has to fix
  onProblem?: (message: string) => void;
  isReported?: boolean;
  pending: Pointing<Anchor> | null;
  onPoint?: (pointing: Pointing<Anchor>) => void;
  onSelect: (key: string) => void;
};

type With<Kind extends Anchor["kind"]> = { anchor: Extract<Anchor, { kind: Kind }> };
const isImageMark = (mark: Mark): mark is Mark & ImageMark => mark.anchor?.kind === "image";
const isModelMark = (mark: Mark): mark is Mark & ModelMark => mark.anchor?.kind === "model";

function narrow<Kind extends Anchor["kind"]>(pending: Pointing<Anchor> | null, kind: Kind) {
  if (!pending) return null;
  const anchor = pending.anchor?.kind === kind ? (pending.anchor as With<Kind>["anchor"]) : null;
  return { anchor, span: pending.span, capture: pending.capture };
}

export function ItemStage(props: ItemStageProps) {
  const { item, title, fileUrl, marks, activeKey, look, onLook, caption, actions } = props;
  const { isPrevious = false, pending, onPoint, onSelect } = props;
  const src = fileUrl(item.asset);
  const shared = { activeKey, caption, actions, onSelect };
  const flat = {
    ...shared,
    ...{ src, title },
    view: look.image,
    onView: (image: ImageView | null) => onLook((latest) => ({ ...latest, image })),
  };
  const { playback } = look;
  const role = isPrevious ? "previous" : "current";
  const isHeard = playback.heard === role;
  const onPlayback = (change: (playback: Playback) => Playback) =>
    onLook((latest) => ({ ...latest, playback: change(latest.playback) }));
  const timed = {
    ...{ item, playback, onPlayback, isHeard },
    isLeader: !isPrevious,
    onHear: () => onPlayback((latest) => ({ ...latest, heard: isHeard ? "none" : role })),
    moments: marks.flatMap(({ span, ...mark }) => (span ? [{ ...mark, span }] : [])),
  };

  if (item.kind === "image") {
    return (
      <ImageStage
        {...flat}
        marks={marks.filter(isImageMark)}
        onMark={onPoint && ((anchor) => onPoint({ anchor, span: null, capture: null }))}
      >
        {({ onSize, onFail, ...picture }) => (
          <img
            src={src}
            alt={picture.title}
            draggable={false}
            onLoad={({ currentTarget }) =>
              onSize({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })
            }
            onError={onFail}
            className={picture.className}
            style={picture.style}
          />
        )}
      </ImageStage>
    );
  }
  if (item.kind === "audio") {
    return (
      <AudioStage {...flat} {...timed} pending={pending && { ...pending, anchor: null }} onPoint={onPoint} />
    );
  }
  if (item.kind === "video" || item.kind === "gif") {
    return (
      <FrameStage
        {...flat}
        {...timed}
        marks={marks.filter(isImageMark)}
        pending={narrow(pending, "image")}
        onPoint={onPoint}
      />
    );
  }
  const offered = item.lighting.find((lighting) => lighting === look.lighting);
  return (
    <ModelStage
      {...shared}
      {...timed}
      fileUrl={fileUrl}
      marks={marks.filter(isModelMark)}
      view={look.camera}
      onView={(camera) => onLook((latest) => ({ ...latest, camera }))}
      lighting={offered ?? item.lighting[0] ?? "studio"}
      onLighting={
        props.hideLighting ? undefined : (lighting) => onLook((latest) => ({ ...latest, lighting }))
      }
      tuning={props.tuning}
      onTune={props.onTune}
      showTuning={!isPrevious}
      onProblem={props.onProblem}
      isReported={props.isReported ?? false}
      pending={narrow(pending, "model")}
      onPoint={onPoint}
    />
  );
}
