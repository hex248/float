import { RotateCcw } from "lucide-react";
import type { Item, Tuning } from "../core/schema.ts";
import { asSlider, isSame } from "../core/tuning.ts";
import { IconButton } from "./ui.tsx";

const STEPS = 200;

const shorten = (value: number) => Number(value.toPrecision(4));

type TuningPanelProps = {
  item: Item;
  tuning: Tuning[];
  // null goes back to the agent's value. without this, the values can only be looked at
  onTune?: (key: Omit<Tuning, "value">, value: number | null) => void;
};

export function TuningPanel({ item, tuning, onTune }: TuningPanelProps) {
  const sections = item.shaders.flatMap(({ material, uniforms }) => {
    const sliders = Object.entries(uniforms).flatMap(([uniform, definition]) => {
      const slider = asSlider(definition);
      return slider ? [{ key: { item: item.id, material, uniform }, slider }] : [];
    });
    return sliders.length > 0 ? [{ material, sliders }] : [];
  });
  if (sections.length === 0) return null;
  return (
    <details
      open
      className="absolute top-3 right-3 max-h-[calc(100%-1.5rem)] w-60 cursor-default overflow-y-auto rounded bg-panel/85 px-3 py-2"
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <summary className="cursor-pointer font-medium">Adjust</summary>
      {sections.map(({ material, sliders }) => (
        <section key={material} className="mt-2">
          {(sections.length > 1 || material !== "*") && (
            <h3 className="truncate text-xs text-muted">{material === "*" ? "Other materials" : material}</h3>
          )}
          {sliders.map(({ key, slider }) => {
            const tuned = tuning.find((entry) => isSame(entry, key));
            const value = tuned?.value ?? slider.value;
            return (
              <div key={key.uniform} className="flex min-h-8 flex-wrap items-center gap-x-2 pt-1">
                <span className="min-w-0 flex-1 truncate">{key.uniform}</span>
                <span className={`tabular-nums ${tuned ? "text-mark" : "text-muted"}`}>{shorten(value)}</span>
                {tuned && onTune && (
                  <IconButton
                    label={`Reset ${key.uniform} to ${shorten(slider.value)}`}
                    className="-my-1"
                    onClick={() => onTune(key, null)}
                  >
                    <RotateCcw size={14} />
                  </IconButton>
                )}
                <input
                  type="range"
                  aria-label={`${key.uniform} of ${material}`}
                  min={slider.min}
                  max={slider.max}
                  step={slider.step ?? "any"}
                  value={value}
                  disabled={!onTune}
                  onKeyDown={(event) => {
                    // without a step, the browser would jump by far too much for each press
                    const direction = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
                    if (!direction || slider.step) return;
                    event.preventDefault();
                    const next = value + (direction * (slider.max - slider.min)) / STEPS;
                    onTune?.(key, shorten(Math.min(Math.max(next, slider.min), slider.max)));
                  }}
                  onChange={(event) => {
                    const next = Math.min(
                      Math.max(shorten(Number(event.target.value)), slider.min),
                      slider.max,
                    );
                    onTune?.(key, next);
                  }}
                  className="w-full accent-mark"
                />
              </div>
            );
          })}
        </section>
      ))}
    </details>
  );
}
