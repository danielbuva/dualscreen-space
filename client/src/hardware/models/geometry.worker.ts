import { unpackGeometryAsset } from "./geometryAsset";
import type { GeometryWorkerReply, GeometryWorkerRequest } from "./geometryWorkerProtocol";

const scope = self as unknown as {
  location: Location;
  onmessage: (event: MessageEvent<GeometryWorkerRequest>) => void;
  postMessage(message: GeometryWorkerReply, transfer?: Transferable[]): void;
};

scope.onmessage = async ({ data }) => {
  const started = performance.now();
  try {
    let shapes: Record<string, unknown> | undefined;
    switch (data.kind) {
      case "baked": shapes = await download(data.url, data.size); break;
      case "preloaded-stream": shapes = await readStream(data.body, data.size); break;
      case "preloaded-bytes": shapes = unpackGeometryAsset(data.bytes); break;
      case "procedural": shapes = await (await import("./modelGeometryParts")).makeModelShapes(data.model); break;
      case "extras": shapes = await (await import("./modelGeometryParts")).makeExtraShapes(data.model); break;
    }
    if (!shapes) return scope.postMessage({ kind: "unavailable" });
    const buffers = new Set<ArrayBuffer>();
    function collect(value: unknown) {
      if (ArrayBuffer.isView(value) && value.buffer instanceof ArrayBuffer) buffers.add(value.buffer);
      else if (value && typeof value === "object") Object.values(value).forEach(collect);
    }
    collect(shapes);
    scope.postMessage({ kind: "ready", shapes, duration: performance.now() - started }, [...buffers]);
  } catch {
    scope.postMessage({ kind: "unavailable" });
  }
};

async function download(url: string, size: number) {
  const response = await fetch(new URL(url, scope.location.origin), { credentials: "same-origin", priority: "low" });
  if (!response.ok) return;
  if (!size || !response.body) return unpackGeometryAsset(await response.arrayBuffer());
  return readStream(response.body, size);
}

async function readStream(body: ReadableStream<Uint8Array>, size: number) {
  const asset = new ArrayBuffer(size);
  const bytes = new Uint8Array(asset);
  const reader = body.getReader();
  let received = 0;
  let notified = -Infinity;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return received === size ? unpackGeometryAsset(asset) : undefined;
      if (received + value.length > size) return;
      bytes.set(value, received);
      received += value.length;
      const now = performance.now();
      if (received === size || now - notified >= 16) {
        notified = now;
        scope.postMessage({ kind: "progress", received });
      }
    }
  } finally {
    reader.releaseLock();
  }
}
