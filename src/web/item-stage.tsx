import type { ReactNode } from "react";
import type { Anchor, Camera, Item, Lighting, Tuning } from "../core/schema.ts";
import { type Clock, startClock, stopClock } from "./clock.ts";
import { type ImageMark, ImageStage, type ImageView } from "./image-stage.tsx";
import type { FileUrl } from "./model/load.ts";
import { type ModelMark, ModelStage } from "./model-stage.tsx";

export type Mark = { key: string; label: string; anchor: Anchor };

// how an item is being looked at. two stages that share this stay in step
export type Look = {
  image: ImageView | null;
  camera: Camera | null;
  lighting: Lighting | null;
  clock: Clock;
};
export const createLook = (lighting: Lighting | null = null): Look => ({
  image: null,
  camera: null,
  lighting,
  clock: startClock(),
});

type ItemStageProps = {
  item: Item;
  title: string;
  fileUrl: FileUrl;
  marks: Mark[];
  activeKey: string | null;
  look: Look;
  onLook: (change: (look: Look) => Look) => void;
  caption?: string;
  actions?: ReactNode;
  tuning: Tuning[];
  onTune?: (key: Omit<Tuning, "value">, value: number | null) => void;
  showTuning?: boolean;
  hideLighting?: boolean;
  pending?: Anchor | null;
  onMark?: (anchor: Anchor, capture: Promise<Blob> | null) => void;
  onSelect: (key: string) => void;
};

const isImageMark = (mark: Mark): mark is ImageMark => mark.anchor.kind === "image";
const isModelMark = (mark: Mark): mark is ModelMark => mark.anchor.kind === "model";

export function ItemStage(props: ItemStageProps) {
  const { item, title, fileUrl, marks, activeKey, look, onLook, caption, actions, onMark, onSelect } = props;
  const shared = { activeKey, caption, actions, onSelect };
  if (item.kind === "image") {
    return (
      <ImageStage
        {...shared}
        src={fileUrl(item.asset)}
        title={title}
        marks={marks.filter(isImageMark)}
        view={look.image}
        onView={(image) => onLook((latest) => ({ ...latest, image }))}
        onMark={onMark && ((anchor) => onMark(anchor, null))}
      />
    );
  }
  const offered = item.lighting.find((lighting) => lighting === look.lighting);
  return (
    <ModelStage
      {...shared}
      item={item}
      fileUrl={fileUrl}
      marks={marks.filter(isModelMark)}
      view={look.camera}
      onView={(camera) => onLook((latest) => ({ ...latest, camera }))}
      lighting={offered ?? item.lighting[0] ?? "studio"}
      onLighting={
        props.hideLighting ? undefined : (lighting) => onLook((latest) => ({ ...latest, lighting }))
      }
      pending={props.pending?.kind === "model" ? props.pending : null}
      clock={look.clock}
      onClock={(clock) => onLook((latest) => ({ ...latest, clock }))}
      tuning={props.tuning}
      onTune={props.onTune}
      showTuning={props.showTuning ?? false}
      onMark={
        onMark &&
        ((anchor, capture) => {
          // stays on the moment that was marked while the comment is written
          const { time } = anchor;
          if (time !== null) onLook((latest) => ({ ...latest, clock: stopClock(time) }));
          onMark(anchor, capture);
        })
      }
    />
  );
}
