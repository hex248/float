import { clayWord } from "../../src/clay/button.ts";
import { FLOAT, SHADOW } from "../../src/clay/palette.ts";
import { Stage } from "../../src/clay/stage.ts";

const stage = new Stage();
function draw(text: string, width: number, height: number, scale: number, offset = 0): string {
  const canvas = Object.assign(document.createElement("canvas"), {
    width: width * scale,
    height: height * scale,
  });
  const mesh = clayWord(text, FLOAT, 5, 3);
  mesh.position.set(0, offset, 0);
  stage.draw(mesh, { width, height, tilt: -0.3, shadow: SHADOW }, canvas);
  return canvas.toDataURL("image/png").slice("data:image/png;base64,".length);
}
Object.assign(window, { logo: draw("float", 6, 2.7, 680, -0.3), icon: draw("f", 2.15, 2.15, 1024, -0.3) });
