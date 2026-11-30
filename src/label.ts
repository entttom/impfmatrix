import type { Matrix } from "./barcode.ts";

export type PrintSettings = {
  width: number;
  dpi: 203 | 300;
  side: number;
  vertical: number;
  height: number | null;
  lot: boolean;
};

export const defaultPrint: PrintSettings = {
  width: 54,
  dpi: 203,
  side: 3,
  vertical: 2,
  height: null,
  lot: true,
};

export function mmToDots(mm: number, dpi: number) {
  return Math.round((mm * dpi) / 25.4);
}

export function labelLayout(
  matrix: Pick<Matrix, "width" | "height">,
  settings: PrintSettings,
  captions: number,
) {
  const { dpi } = settings;
  const width = mmToDots(settings.width, dpi);
  const side = mmToDots(settings.side, dpi);
  const vertical = mmToDots(settings.vertical, dpi);
  const heightLimit =
    settings.height === null ? Infinity : mmToDots(settings.height, dpi);
  const quiet = 2;
  const columns = matrix.width + quiet * 2;
  const rows = matrix.height + quiet * 2;
  const font = mmToDots(2.85, dpi);
  const line = mmToDots(3.65, dpi);
  const captionHeight = captions ? captions * line + mmToDots(0.8, dpi) : 0;
  const module = Math.floor(
    Math.min(
      (width - 2 * side) / columns,
      (heightLimit - 2 * vertical - captionHeight) / rows,
    ),
  );
  if (module < 2) throw new RangeError("Label size");
  const height = Number.isFinite(heightLimit)
    ? heightLimit
    : 2 * vertical + rows * module + captionHeight;
  const top =
    vertical +
    Math.floor((height - 2 * vertical - rows * module - captionHeight) / 2);
  const x = Math.floor((width - columns * module) / 2) + quiet * module;
  const y = top + quiet * module;
  const textY = top + rows * module + mmToDots(0.8, dpi) + line / 2;
  return {
    width,
    height,
    module,
    x,
    y,
    font,
    line,
    textY,
    textWidth: width - 2 * side,
  };
}

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function pngWithDpi(png: ArrayBuffer, dpi: number): Blob {
  const data = new Uint8Array(png);
  const view = new DataView(png);
  if (data.length < 33 || view.getUint32(12) !== 0x49484452)
    throw new Error("PNG header");
  const density = new Uint8Array(21);
  const chunk = new DataView(density.buffer);
  chunk.setUint32(0, 9);
  chunk.setUint32(4, 0x70485973); // pHYs
  chunk.setUint32(8, Math.round(dpi / 0.0254));
  chunk.setUint32(12, Math.round(dpi / 0.0254));
  density[16] = 1;
  chunk.setUint32(17, crc32(density.subarray(4, 17)));
  const pieces: BlobPart[] = [data.subarray(0, 33), density];
  let offset = 33;
  while (offset + 12 <= data.length) {
    const end = offset + view.getUint32(offset) + 12;
    if (end > data.length) throw new Error("PNG chunk");
    if (view.getUint32(offset + 4) !== 0x70485973)
      pieces.push(data.subarray(offset, end));
    offset = end;
  }
  if (offset !== data.length) throw new Error("PNG length");
  return new Blob(pieces, { type: "image/png" });
}
