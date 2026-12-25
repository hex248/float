import { RotateCcw } from "lucide-react";
import { useState } from "react";
import type { Item, Tuning } from "../core/schema.ts";
import { asControl, isSame, type Slider, type TuningKey } from "../core/tuning.ts";
import { IconButton } from "./ui.tsx";

const STEPS = 200;

const shorten = (value: number) => Number(value.toPrecision(4));
const display = (value: Tuning["value"]) => (typeof value === "string" ? value : shorten(value));

type TuningPanelProps = {
  item: Item;
  tuning: Tuning[];
  // null goes back to the agent's value. without this, the values can only be looked at
  onTune?: (key: TuningKey, value: Tuning["value"] | null) => void;
};

export function TuningPanel({ item, tuning, onTune }: TuningPanelProps) {
  // on a phone it would cover most of the model
  const [isOpen, setOpen] = useState(() => !matchMedia("(width < 40rem)").matches);
  const sections = item.shaders.flatMap(({ material, uniforms }) => {
    const controls = Object.entries(uniforms).flatMap(([uniform, definition]) => {
      const control = asControl(definition);
      return control ? [{ key: { item: item.id, material, uniform }, control }] : [];
    });
    return controls.length > 0 ? [{ material, controls }] : [];
  });
  if (sections.length === 0) return null;
  return (
    <details
      open={isOpen}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="card absolute top-16 right-3 max-h-[calc(100%-4.75rem)] open:w-60 cursor-default overflow-y-auto px-4 py-3"
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <summary className="cursor-pointer font-bold">Adjust</summary>
      {sections.map(({ material, controls }) => (
        <section key={material} className="mt-2">
          {(sections.length > 1 || material !== "*") && (
            <h3 className="truncate text-xs text-muted">{material === "*" ? "Other materials" : material}</h3>
          )}
          {controls.map(({ key, control }) => {
            const tuned = tuning.find((entry) => isSame(entry, key));
            const value = tuned?.value ?? control.value;
            const label = `${key.uniform} of ${material}`;
            return (
              <div key={key.uniform} className="flex min-h-8 flex-wrap items-center gap-x-2 pt-1">
                <span className="min-w-0 flex-1 truncate">{key.uniform}</span>
                <span className={`tabular-nums ${tuned ? "text-accent" : "text-muted"}`}>
                  {display(value)}
                </span>
                {tuned && onTune && (
                  <IconButton
                    label={`Reset ${key.uniform} to ${display(control.value)}`}
                    className="-my-1"
                    onClick={() => onTune(key, null)}
                  >
                    <RotateCcw size={14} />
                  </IconButton>
                )}
                {typeof value === "string" ? (
                  <input
                    type="color"
                    aria-label={label}
                    value={value}
                    disabled={!onTune}
                    onChange={(event) => onTune?.(key, event.target.value)}
                    className="h-6 w-9 cursor-pointer rounded-lg bg-raised p-0.5"
                  />
                ) : (
                  "min" in control && (
                    <SliderInput
                      label={label}
                      slider={control}
                      value={value}
                      onChange={onTune && ((next) => onTune(key, next))}
                    />
                  )
                )}
              </div>
            );
          })}
        </section>
      ))}
    </details>
  );
}

type SliderInputProps = { label: string; slider: Slider; value: number; onChange?: (value: number) => void };

function SliderInput({ label, slider, value, onChange }: SliderInputProps) {
  const { min, max, step } = slider;
  const change = (next: number) => onChange?.(Math.min(Math.max(shorten(next), min), max));
  return (
    <input
      type="range"
      aria-label={label}
      min={min}
      max={max}
      step={step ?? "any"}
      value={value}
      disabled={!onChange}
      onKeyDown={(event) => {
        // without a step, the browser would jump by far too much for each press
        const direction = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
        if (!direction || step) return;
        event.preventDefault();
        change(value + (direction * (max - min)) / STEPS);
      }}
      onChange={(event) => change(Number(event.target.value))}
      className="w-full accent-accent"
    />
  );
}
