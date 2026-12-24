import type { Item, Shader, Tuning, Uniform } from "./schema.ts";

export type Slider = Extract<Uniform, { value: number }> & { min: number; max: number };

export function asSlider(uniform: Uniform | undefined): Slider | null {
  return uniform && "min" in uniform && uniform.min !== undefined && uniform.max !== undefined
    ? { ...uniform, min: uniform.min, max: uniform.max }
    : null;
}

export function findSlider(item: Item | undefined, material: string, uniform: string): Slider | null {
  const shader = item?.shaders.find((entry) => entry.material === material);
  return asSlider(shader && Object.hasOwn(shader.uniforms, uniform) ? shader.uniforms[uniform] : undefined);
}

export function isSame(a: Omit<Tuning, "value">, b: Omit<Tuning, "value">): boolean {
  return a.item === b.item && a.material === b.material && a.uniform === b.uniform;
}

// the shaders as the user left them
export function applyTuning(item: Item, tuning: Tuning[]): Shader[] {
  return item.shaders.map((shader) => ({
    ...shader,
    uniforms: Object.fromEntries(
      Object.entries(shader.uniforms).map(([name, uniform]) => {
        const key = { item: item.id, material: shader.material, uniform: name };
        const tuned = tuning.find((entry) => isSame(entry, key));
        return [name, tuned && asSlider(uniform) ? { ...uniform, value: tuned.value } : uniform];
      }),
    ) as Shader["uniforms"],
  }));
}
