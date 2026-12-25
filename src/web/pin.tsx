import type { CSSProperties, Ref } from "react";
import { Clay } from "./clay.tsx";

// comments are c1, c2 and so on for the agent, and the one being written is not numbered yet
export const shortLabel = (label: string) => label.replace(/^c/, "");

export const PinFace = ({ label, unit }: { label: string; unit: number }) => (
  <Clay label={shortLabel(label).toLowerCase()} tone="pin" unit={unit}>
    {label}
  </Clay>
);

type PinProps = {
  label: string;
  isActive: boolean;
  onSelect: () => void;
  style?: CSSProperties;
  ref?: Ref<HTMLButtonElement>;
};

export const PIN_HEIGHT = 28;

// the small dot is the exact spot, and the clay sits beside it so the work stays visible
export function Pin({ label, isActive, onSelect, style, ref }: PinProps) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={`Comment ${label}`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onSelect}
      className={`absolute top-0 left-0 flex rounded-full pb-1 pl-1 ${isActive ? "z-10" : ""}`}
      style={style}
    >
      <span
        className={`absolute bottom-0 left-0 -translate-x-1/2 translate-y-1/2 rounded-full border border-black bg-mark ${isActive ? "size-3 ring-2 ring-white" : "size-2"}`}
      />
      <PinFace label={label} unit={PIN_HEIGHT - 4} />
    </button>
  );
}
