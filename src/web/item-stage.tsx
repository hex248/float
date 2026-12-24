import type { ReactNode } from "react";
import type { Anchor, Camera, Item, Lighting } from "../core/schema.ts";
import { type ImageMark, ImageStage, type ImageView } from "./image-stage.tsx";
import type { FileUrl } from "./model/load.ts";
import { type ModelMark, ModelStage } from "./model-stage.tsx";

export type Mark = { key: string; label: string; anchor: Anchor };

// how an item is being looked at. two stages that share this stay in step
export type Look = { image: ImageView | null; camera: Camera | null; lighting: Lighting | null };
export const INITIAL_LOOK: Look = { image: null, camera: null, lighting: null };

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
      onMark={onMark}
    />
  );
}
