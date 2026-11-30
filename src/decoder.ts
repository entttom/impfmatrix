import {
  prepareZXingModule,
  readBarcodes,
  type ReadResult,
  type ReaderOptions,
} from "zxing-wasm/reader";
import {
  canRender,
  identityKey,
  type Barcode,
  type Identity,
} from "./barcode.ts";

export type ScanImage = Blob | ImageData;
export type ScanRequest =
  | { id: number; kind: "scan"; image: ScanImage }
  | { id: number; kind: "verify"; image: Blob; original: Identity };
export type ScanResponse =
  | { id: number; kind: "progress"; value: number }
  | { id: number; kind: "result"; value: Barcode[] | boolean }
  | { id: number; kind: "error"; code: "image" | "size" | "engine" };

export class ScanError extends Error {
  constructor(readonly code: "image" | "size" | "engine") {
    super(code);
  }
}

export function initDecoder() {
  const script = new URL(import.meta.url);
  const base = new URL("../", script);
  const wasm = new URL("decoder/zxing_reader.wasm", base).href;
  prepareZXingModule({
    overrides: {
      locateFile: (name: string) =>
        name.endsWith(".wasm") ? wasm : new URL(name, base).href,
    },
  });
}

const options: ReaderOptions = {
  formats: ["DataMatrix"],
  maxNumberOfSymbols: 64,
  tryHarder: true,
  tryInvert: true,
  tryRotate: true,
  tryDownscale: false,
  textMode: "Escaped",
};

function barcode(result: ReadResult): Barcode {
  return {
    bytes: result.bytes,
    bytesECI: result.bytesECI,
    contentType: result.contentType,
    hasECI: result.hasECI,
    symbologyIdentifier: result.symbologyIdentifier,
    sequenceId: result.sequenceId,
    sequenceIndex: result.sequenceIndex,
    sequenceSize: result.sequenceSize,
    readerInit: result.readerInit,
    matrix: result.symbol,
    text: result.text,
  };
}

export async function verify(image: Blob, original: Identity) {
  // Decode the actual PNG bytes, including the label artwork.
  const results = await readBarcodes(image, options);
  return (
    results.length === 1 &&
    results[0].isValid &&
    identityKey(barcode(results[0])) === identityKey(original)
  );
}

type Surface = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
type Region = { x: number; y: number; width: number; height: number };

function surface(width: number, height: number): Surface {
  const canvas =
    typeof OffscreenCanvas === "function"
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement("canvas"), { width, height });
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new ScanError("engine");
  return ctx;
}

function regions(width: number, height: number): Region[] {
  const size = 1100;
  const step = 920;
  const axis = (length: number) =>
    Array.from(
      { length: Math.max(1, 1 + Math.ceil((length - size) / step)) },
      (_, i) => Math.max(0, Math.min(i * step, length - size)),
    );
  return axis(height).flatMap((y) =>
    axis(width).map((x) => ({
      x,
      y,
      width: Math.min(size, width),
      height: Math.min(size, height),
    })),
  );
}

function cropForeground(
  image: ImageData,
  threshold: number,
): ImageData | undefined {
  const { width, height, data } = image;
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      const light =
        (77 * data[offset] + 150 * data[offset + 1] + 29 * data[offset + 2]) >>
        8;
      if (light >= threshold) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }

  const cropWidth = right - left + 1;
  const cropHeight = bottom - top + 1;
  if (
    cropWidth < 8 ||
    cropHeight < 8 ||
    cropWidth * cropHeight >= width * height * 0.88
  )
    return;
  const pad = 24;
  const cropped = surface(cropWidth + pad * 2, cropHeight + pad * 2);
  cropped.fillStyle = "#fff";
  cropped.fillRect(0, 0, cropped.canvas.width, cropped.canvas.height);
  cropped.putImageData(
    image,
    pad - left,
    pad - top,
    left,
    top,
    cropWidth,
    cropHeight,
  );
  return cropped.getImageData(
    0,
    0,
    cropped.canvas.width,
    cropped.canvas.height,
  );
}

function localThreshold(luminance: Uint8Array, width: number, height: number) {
  const stride = width + 1;
  const integral = new Uint32Array(stride * (height + 1));
  for (let y = 1; y <= height; y++) {
    let row = 0;
    for (let x = 1; x <= width; x++) {
      row += luminance[(y - 1) * width + x - 1];
      integral[y * stride + x] = integral[(y - 1) * stride + x] + row;
    }
  }

  const binary = new Uint8Array(luminance.length);
  const radius = 14;
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - radius);
    const bottom = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - radius);
      const right = Math.min(width, x + radius + 1);
      const sum =
        integral[bottom * stride + right] -
        integral[top * stride + right] -
        integral[bottom * stride + left] +
        integral[top * stride + left];
      const average = sum / ((right - left) * (bottom - top));
      const index = y * width + x;
      binary[index] = luminance[index] < average - 5 ? 0 : 255;
    }
  }
  return binary;
}

function enhance(
  image: ImageData,
  mode: "contrast" | "global" | "adaptive" | "sharp",
) {
  const { data, width, height } = image;
  const luminance = new Uint8Array(width * height);
  const histogram = new Uint32Array(256);
  let sum = 0;
  for (let i = 0; i < luminance.length; i++) {
    const p = i * 4;
    const light = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8;
    luminance[i] = light;
    histogram[light]++;
    sum += light;
  }
  const clip = luminance.length * 0.02;
  let low = 0;
  let high = 255;
  let below = histogram[low];
  let above = histogram[high];
  while (low < 254 && below < clip) {
    below += histogram[++low];
  }
  while (high > 1 && above < clip) {
    above += histogram[--high];
  }

  let threshold = 127;
  if (mode === "global") {
    let lowerCount = 0;
    let lowerSum = 0;
    let bestSeparation = 0;
    for (let light = 0; light < 255; light++) {
      lowerCount += histogram[light];
      lowerSum += histogram[light] * light;
      const upperCount = luminance.length - lowerCount;
      if (!lowerCount || !upperCount) continue;
      const difference = lowerSum / lowerCount - (sum - lowerSum) / upperCount;
      const separation = lowerCount * upperCount * difference ** 2;
      if (separation > bestSeparation) {
        bestSeparation = separation;
        threshold = light;
      }
    }
  }

  const locallyBinarized =
    mode === "adaptive" ? localThreshold(luminance, width, height) : undefined;
  for (let i = 0; i < luminance.length; i++) {
    let light = luminance[i];
    if (locallyBinarized) {
      light = locallyBinarized[i];
    } else if (mode === "global") {
      light = light <= threshold ? 0 : 255;
    } else if (
      mode === "sharp" &&
      i >= width &&
      i < width * (height - 1) &&
      i % width > 0 &&
      i % width < width - 1
    ) {
      light =
        5 * light -
        luminance[i - 1] -
        luminance[i + 1] -
        luminance[i - width] -
        luminance[i + width];
    } else if (high > low) {
      light = ((light - low) * 255) / (high - low);
    }
    const pixel = i * 4;
    data[pixel] = data[pixel + 1] = data[pixel + 2] = light;
  }
  return image;
}

export async function scan(
  image: ScanImage,
  progress: (fraction: number) => void,
): Promise<Barcode[]> {
  let bitmap: ImageBitmap | undefined;
  let source: CanvasImageSource;
  if (image instanceof Blob) {
    try {
      bitmap = await createImageBitmap(image);
    } catch {
      throw new ScanError("image");
    }
    source = bitmap;
  } else {
    if (image.width * image.height > 52_000_000) throw new ScanError("size");
    const canvas = surface(image.width, image.height);
    canvas.putImageData(image, 0, 0);
    source = canvas.canvas;
  }

  const { width, height } = bitmap ?? (image as ImageData);
  try {
    if (!width || !height) throw new ScanError("image");
    if (width * height > 52_000_000) throw new ScanError("size");

    const hits = new Map<string, Barcode>();
    async function decode(
      pixels: ImageData,
      binarizer:
        "LocalAverage" | "GlobalHistogram" | "FixedThreshold" = "LocalAverage",
      isPure = false,
    ) {
      const matches = await readBarcodes(pixels, {
        ...options,
        binarizer,
        isPure,
        maxNumberOfSymbols: isPure ? 1 : options.maxNumberOfSymbols,
      });
      for (const result of matches) {
        if (!result.isValid) continue;
        const current = barcode(result);
        const key = identityKey(current);
        const previous = hits.get(key);
        if (!previous || (!canRender(previous) && canRender(current)))
          hits.set(key, current);
      }
    }

    const full = { x: 0, y: 0, width, height };
    const ctx = surface(1, 1);
    function raster(region: Region, factor: number, rotation = 0) {
      const width = region.width * factor;
      const height = region.height * factor;
      const cosine = Math.abs(Math.cos(rotation));
      const sine = Math.abs(Math.sin(rotation));
      const w = Math.max(1, Math.ceil(width * cosine + height * sine));
      const h = Math.max(1, Math.ceil(width * sine + height * cosine));
      if (ctx.canvas.width !== w || ctx.canvas.height !== h) {
        ctx.canvas.width = w;
        ctx.canvas.height = h;
      }
      ctx.resetTransform();
      ctx.imageSmoothingEnabled = factor < 1;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h);
      if (rotation) {
        ctx.translate(w / 2, h / 2);
        ctx.rotate(rotation);
      }
      ctx.drawImage(
        source,
        region.x,
        region.y,
        region.width,
        region.height,
        rotation ? -width / 2 : 0,
        rotation ? -height / 2 : 0,
        width,
        height,
      );
      return ctx.getImageData(0, 0, w, h);
    }

    progress(0.08);
    const scale = Math.min(1, 1550 / Math.max(width, height));
    await decode(raster(full, scale));
    const tiles = regions(width, height);
    for (const [index, tile] of tiles.entries()) {
      if (scale < 1 || tiles.length > 1) await decode(raster(tile, 1));
      progress(0.14 + (0.46 * (index + 1)) / tiles.length);
    }

    if (hits.size === 0) {
      await decode(enhance(raster(full, scale), "contrast"), "GlobalHistogram");
      for (const [index, tile] of tiles.entries()) {
        const fixed = raster(tile, 1);
        await decode(fixed, "FixedThreshold");
        const focused = cropForeground(fixed, 128);
        if (focused) {
          await decode(focused, "FixedThreshold");
          await decode(focused, "FixedThreshold", true);
        }
        await decode(enhance(raster(tile, 1), "contrast"));
        await decode(enhance(raster(tile, 1), "adaptive"), "FixedThreshold");
        await decode(enhance(raster(tile, 1), "global"), "FixedThreshold");
        await decode(enhance(raster(tile, 1.75), "sharp"));
        progress(0.64 + (0.23 * (index + 1)) / tiles.length);
      }
    }

    if (hits.size === 0) {
      for (const [index, tile] of tiles.entries()) {
        for (const angle of [
          -Math.PI / 4,
          Math.PI / 4,
          -Math.PI / 8,
          Math.PI / 8,
        ]) {
          const rotated = raster(tile, 1.4, angle);
          const focused = cropForeground(rotated, 128);
          await decode(focused ?? rotated, "FixedThreshold");
          if (focused && !hits.size)
            await decode(focused, "FixedThreshold", true);
          if (hits.size) break;
        }
        progress(0.89 + (0.1 * (index + 1)) / tiles.length);
      }
    }
    ctx.canvas.width = ctx.canvas.height = 1;
    // Release the larger fallback canvas once rasterization is finished.
    if (
      !bitmap &&
      (source instanceof OffscreenCanvas || source instanceof HTMLCanvasElement)
    ) {
      source.width = source.height = 1;
    }
    return [...hits.values()];
  } finally {
    bitmap?.close();
  }
}
