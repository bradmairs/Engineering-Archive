import { Worker } from "node:worker_threads";
import { createRequire } from "node:module";

const DECODE_TIMEOUT_MS = 60_000;

// sharp's bundled libheif can't decode HEVC (the codec iPhones use), so HEIC
// goes through libheif's WebAssembly build. Decoding a 12-megapixel photo is
// a second or two of solid CPU, hence a worker thread: on the main thread it
// would freeze every other request meanwhile.
const WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
require(workerData.module)({ buffer: fs.readFileSync(workerData.path) }).then(
  ({ width, height, data }) => {
    const pixels = new Uint8Array(data);
    parentPort.postMessage({ width, height, pixels }, [pixels.buffer]);
  },
  (err) => { throw err; },
);`;

export interface DecodedImage {
  width: number;
  height: number;
  pixels: Uint8Array;
}

/** Decodes a HEIC/HEIF photo to upright RGBA pixels (rotation is already applied). Rejects if it can't be read. */
export function decodeHeic(path: string): Promise<DecodedImage> {
  const module = createRequire(import.meta.url).resolve("heic-decode");
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER, { eval: true, workerData: { module, path } });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error("Decoding the HEIC took too long"));
    }, DECODE_TIMEOUT_MS);
    worker.once("message", (image: DecodedImage) => {
      clearTimeout(timer);
      resolve(image);
    });
    worker.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    worker.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`HEIC decoder stopped (${code})`)); // no-op after resolve
    });
  });
}
