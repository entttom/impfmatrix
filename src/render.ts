import { canRender, type Barcode } from "./barcode.ts";
import { labelLayout, pngWithDpi, type PrintSettings } from "./label.ts";
import type { Scanner } from "./scanner.ts";

export type Caption = { name: string; lot?: string };
export type Label = { png: Blob; width: number; height: number };

export async function renderLabel(
  code: Barcode,
  caption: Caption,
  settings: PrintSettings,
  scanner: Scanner,
): Promise<Label> {
  if (!canRender(code)) throw new Error("unsafe");
  const lines = [caption.name.trim(), settings.lot ? caption.lot : ""].filter(
    (text): text is string => Boolean(text),
  );
  const layout = labelLayout(code.matrix, settings, lines.length);
  const canvas = document.createElement("canvas");
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("canvas");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#000";
  const { width, height, data } = code.matrix;
  const { module } = layout;
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      if (data[row * width + column] === 0) {
        ctx.fillRect(
          layout.x + module * column,
          layout.y + module * row,
          module,
          module,
        );
      }
    }
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "600 " + layout.font + "px system-ui, sans-serif";
  lines.forEach((line, index) => {
    let text = line;
    if (ctx.measureText(text).width > layout.textWidth) {
      const characters = Array.from(text);
      while (
        characters.length &&
        ctx.measureText(characters.join("") + "…").width > layout.textWidth
      )
        characters.pop();
      text = characters.join("") + "…";
    }
    ctx.fillText(
      text,
      Math.round(canvas.width / 2),
      layout.textY + index * layout.line,
    );
  });
  const raw = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("canvas"))),
      "image/png",
    );
  });
  canvas.width = canvas.height = 1;
  const png = pngWithDpi(await raw.arrayBuffer(), settings.dpi);
  if (!(await scanner.verify(png, code))) throw new Error("unsafe");
  return { png, width: layout.width, height: layout.height };
}
