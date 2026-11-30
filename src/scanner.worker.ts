import {
  initDecoder,
  ScanError,
  scan,
  verify,
  type ScanRequest,
  type ScanResponse,
} from "./decoder.ts";

initDecoder();
const worker = self as unknown as {
  onmessage: ((event: MessageEvent<ScanRequest>) => void) | null;
  postMessage: (message: ScanResponse) => void;
};
worker.onmessage = async ({ data }) => {
  const { id } = data;
  try {
    const value =
      data.kind === "scan"
        ? await scan(data.image, (value) =>
            worker.postMessage({ id, kind: "progress", value }),
          )
        : await verify(data.image, data.original);
    worker.postMessage({ id, kind: "result", value });
  } catch (error) {
    worker.postMessage({
      id,
      kind: "error",
      code: error instanceof ScanError ? error.code : "engine",
    });
  }
};
