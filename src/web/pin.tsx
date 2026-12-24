import type { CSSProperties, Ref } from "react";

type PinProps = {
  label: string;
  isActive: boolean;
  onSelect: () => void;
  style?: CSSProperties;
  ref?: Ref<HTMLButtonElement>;
};

export function Pin({ label, isActive, onSelect, style, ref }: PinProps) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={`Comment ${label}`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onSelect}
      className={`absolute top-0 left-0 flex h-6 min-w-6 items-center justify-center rounded-full rounded-bl-none border border-black bg-mark px-1.5 text-xs font-semibold text-black ${isActive ? "z-10 ring-2 ring-white" : ""}`}
      style={style}
    >
      {label}
    </button>
  );
}
