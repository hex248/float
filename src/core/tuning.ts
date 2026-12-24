import type { Draft, Item, Round, Shader, Tuning, Uniform } from "./schema.ts";

export type Slider = Extract<Uniform, { value: number }> & { min: number; max: number };
type Control = Slider | { value: string };
export type TuningKey = Omit<Tuning, "value">;

// what the user can adjust: numbers with a range, and colours
export function asControl(uniform: Uniform | undefined): Control | null {
  if (!uniform || !("value" in uniform)) return null;
  if (typeof uniform.value === "string") return { value: uniform.value };
  return "min" in uniform && uniform.min !== undefined && uniform.max !== undefined
    ? { ...uniform, min: uniform.min, max: uniform.max }
    : null;
}

export function isSame(a: TuningKey, b: TuningKey): boolean {
  return a.item === b.item && a.material === b.material && a.uniform === b.uniform;
}

export function fitsControl(round: Round, { item, material, uniform, value }: Tuning): boolean {
  const shader = round.groups
    .flatMap(({ items }) => items)
    .find(({ id }) => id === item)
    ?.shaders.find((entry) => entry.material === material);
  const control = asControl(
    shader && Object.hasOwn(shader.uniforms, uniform) ? shader.uniforms[uniform] : undefined,
  );
  if (!control) return false;
  if (typeof value === "string") return typeof control.value === "string";
  return "min" in control && value >= control.min && value <= control.max;
}

// the shaders as the user left them
export function applyTuning(item: Item, tuning: Tuning[]): Shader[] {
  return item.shaders.map((shader) => ({
    ...shader,
    uniforms: Object.fromEntries(
      Object.entries(shader.uniforms).map(([name, uniform]) => {
        const key = { item: item.id, material: shader.material, uniform: name };
        const tuned = tuning.find((entry) => isSame(entry, key));
        return [name, tuned && asControl(uniform) ? { ...uniform, value: tuned.value } : uniform];
      }),
    ) as Shader["uniforms"],
  }));
}

export const revisionsOf = (round: Round): Map<string, number> =>
  new Map(round.groups.flatMap(({ items }) => items.map(({ id, revision }) => [id, revision] as const)));

// keeps what the user has done when broken items are replaced, except for verdicts on what they could not see
export function adaptDraft(draft: Draft, before: Round, after: Round): Draft {
  const [old, current] = [revisionsOf(before), revisionsOf(after)];
  return {
    ...draft,
    verdicts: Object.fromEntries(
      Object.entries(draft.verdicts).filter(([key]) => {
        const id = key.startsWith("item:") ? key.slice(5) : null;
        return id === null || old.get(id) === current.get(id);
      }),
    ),
    tuning: draft.tuning.filter((entry) => fitsControl(after, entry)),
  };
}
