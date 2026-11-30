export async function readNames(image: File): Promise<string[]> {
  const { createWorker, OEM, PSM } = await import("tesseract.js");
  const assets = new URL("ocr/", document.baseURI).href;
  const worker = await createWorker(["deu", "eng"], OEM.LSTM_ONLY, {
    workerPath: assets + "worker.min.js",
    corePath: assets.slice(0, -1),
    langPath: assets.slice(0, -1),
    workerBlobURL: false,
    cacheMethod: "none",
  });
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(image);
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const { data } = await worker.recognize(canvas);
    return [
      ...new Set(
        data.text
          .split("\n")
          .map((line) => line.trim().replace(/\s+/g, " "))
          .filter(
            (line) =>
              line.length >= 3 &&
              line.length <= 90 &&
              /\p{L}{3}/u.test(line) &&
              !/^(?:lot|exp|charge|ch\.-b\.|gtin|sn)[\s.:]/i.test(line),
          ),
      ),
    ].slice(0, 10);
  } finally {
    bitmap?.close();
    await worker.terminate();
  }
}
