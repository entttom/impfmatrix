import type { Barcode, Identity } from "./barcode.ts";
import type { ScanRequest, ScanResponse } from "./decoder.ts";

type WorkerRequest = ScanRequest extends infer Request
  ? Request extends ScanRequest
    ? Omit<Request, "id">
    : never
  : never;

export class Scanner {
  private worker?: Worker;
  private nextId = 0;

  private async request<T>(
    data: WorkerRequest,
    progress?: (value: number) => void,
  ): Promise<T> {
    const worker = (this.worker ??= new Worker(
      new URL("./scanner.worker.ts", import.meta.url),
      { type: "module" },
    ));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
      };
      const onError = () => {
        cleanup();
        if (this.worker === worker) {
          worker.terminate();
          this.worker = undefined;
        }
        reject(new Error("engine"));
      };
      const onMessage = (event: MessageEvent<ScanResponse>) => {
        const result = event.data;
        if (id !== result.id) return;
        if (result.kind === "progress") {
          progress?.(result.value);
          return;
        }
        cleanup();
        if (result.kind === "error") reject(new Error(result.code));
        else resolve(result.value as T);
      };
      const timer = window.setTimeout(onError, 120_000);
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
      const transfers =
        data.kind === "scan" && data.image instanceof ImageData
          ? [data.image.data.buffer as ArrayBuffer]
          : [];
      worker.postMessage({ ...data, id }, transfers);
    });
  }

  async scan(
    file: File,
    progress: (value: number) => void,
  ): Promise<Barcode[]> {
    try {
      return await this.request<Barcode[]>(
        { kind: "scan", image: file },
        progress,
      );
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "image") throw error;
      // Safari can display some camera formats through HTMLImageElement only.
      const url = URL.createObjectURL(file);
      const image = new Image();
      try {
        image.src = url;
        await image.decode();
        if (image.naturalWidth * image.naturalHeight > 52_000_000)
          throw new Error("size");
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("image");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
        canvas.width = canvas.height = 1;
        return await this.request<Barcode[]>(
          { kind: "scan", image: pixels },
          progress,
        );
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  }

  verify(image: Blob, original: Identity) {
    return this.request<boolean>({ kind: "verify", image, original });
  }
}
