import { buttonWidth, clayButton } from "../../src/clay/button.ts";
import { clayFrame, FRAME } from "../../src/clay/frame.ts";
import { CLAY, SHADOW } from "../../src/clay/palette.ts";
import { Stage } from "../../src/clay/stage.ts";

// the agent's terminal, and the clay captions
const UNIT = 40;
const ROLL = 0.2;
const MARGIN = 1.6;
const SHARP = 2;

const stage = new Stage();
const terminal = document.querySelector("#terminal") as HTMLElement;
const text = terminal.querySelector("pre") as HTMLElement;

const [width, height] = [terminal.clientWidth / UNIT, terminal.clientHeight / UNIT];
const view = { width: width + MARGIN, height: height + MARGIN, tilt: 0, shadow: SHADOW };
const canvas = Object.assign(document.createElement("canvas"), {
  width: Math.round(view.width * UNIT * SHARP),
  height: Math.round(view.height * UNIT * SHARP),
});
canvas.style.width = `${view.width * UNIT}px`;
stage.draw(clayFrame(width - ROLL * 2, height - ROLL * 2, ROLL, FRAME), view, canvas);
terminal.append(canvas);

function line(content: string, tag?: string): HTMLElement {
  const element = document.createElement(tag ?? "span");
  element.textContent = content;
  text.append(element);
  return element;
}

async function type(command: string, ms: number): Promise<void> {
  line("$ ", "i");
  const typed = line("", "b");
  const start = performance.now();
  for (let part = 0; part < 1; ) {
    await new Promise(requestAnimationFrame);
    part = Math.min((performance.now() - start) / ms, 1);
    typed.textContent = command.slice(0, Math.round(part * command.length));
  }
  line("\n");
}

function print(output: string): void {
  for (const row of output.trimEnd().split("\n")) {
    const [, label, rest] = /^(Verdict:|- c\d+)(.*)$/.exec(row) ?? [];
    if (label) line(label, "i");
    line(`${rest ?? row}\n`);
  }
}

// pops up from nothing, one pose after another
const POP = [0.35, 0.85, 1.12, 0.96, 1];
function caption(label: string, unit: number): { width: number; height: number; poses: string[] } {
  const mesh = clayButton(label, { color: CLAY.yellow, ink: CLAY.ink, seed: label.length });
  const size = { width: (buttonWidth(label, {}) + 1) * 1.1, height: 2 };
  const target = Object.assign(document.createElement("canvas"), {
    width: Math.round((size.width * unit) / 2) * 2,
    height: Math.round((size.height * unit) / 2) * 2,
  });
  const poses = POP.map((scale) => {
    mesh.scale.setScalar(scale);
    stage.draw(mesh, { ...size, tilt: -0.3, shadow: SHADOW }, target);
    return target.toDataURL("image/png").slice("data:image/png;base64,".length);
  });
  return { width: target.width, height: target.height, poses };
}

const film = { type, print, clear: () => text.replaceChildren(), caption };
export type Film = typeof film;
Object.assign(window, { film });
