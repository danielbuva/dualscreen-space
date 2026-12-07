import type { ConsoleModel } from "../../store/profile";
import { packGeometryAsset, unpackGeometryAsset } from "./geometryAsset";
import { bakedGeometry } from "./geometryStorage";
import { prepareGeometry } from "./geometryWorkerClient";
import type { GeometryWorkerRequest } from "./geometryWorkerProtocol";

/** Only imported by the explicit production scene instrumentation. */
export async function checkGeometryWorker(model: ConsoleModel, source: "baked" | "procedural") {
  const asset = bakedGeometry(model);
  if (!asset) throw new Error(`No asset for ${model}`);
  const url = new URL(`${import.meta.env.BASE_URL}assets/console-${model}-${asset.digest}.meshbin`, document.baseURI).href;
  const request: GeometryWorkerRequest = source === "baked" ? { kind: "baked", url, size: asset.size } : { kind: "procedural", model };
  const tasks: PerformanceEntry[] = [];
  const observer = PerformanceObserver.supportedEntryTypes.includes("longtask")
    ? new PerformanceObserver((list) => tasks.push(...list.getEntries())) : undefined;
  observer?.observe({ type: "longtask" });
  let frame = 0;
  let previous: number | undefined;
  const intervals: number[] = [];
  const tick = (now: number) => {
    if (previous !== undefined) intervals.push(now - previous);
    previous = now;
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  const start = performance.now();
  const result = await prepareGeometry(request, AbortSignal.timeout(20_000));
  const end = performance.now();
  cancelAnimationFrame(frame);
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  observer?.disconnect();
  if (!result) throw new Error(`${source} worker failed for ${model}`);
  const expected = source === "baked" ? unpackGeometryAsset(await fetch(url).then((reply) => reply.arrayBuffer()))
    : await (await import("./modelGeometryParts")).makeModelShapes(model);
  const actualBytes = packGeometryAsset(result.shapes);
  const expectedBytes = packGeometryAsset(expected);
  if (actualBytes.length !== expectedBytes.length || !actualBytes.every((byte, i) => byte === expectedBytes[i])) {
    throw new Error(`${source} worker differs from the main thread for ${model}`);
  }
  // Baked files store predicted attributes and float tables. Decoding must restore the procedural bytes.
  if (source === "baked") {
    const proceduralBytes = packGeometryAsset(await (await import("./modelGeometryParts")).makeModelShapes(model));
    if (proceduralBytes.length !== actualBytes.length || !proceduralBytes.every((byte, i) => byte === actualBytes[i])) {
      throw new Error(`baked worker differs from procedural geometry for ${model}`);
    }
  }
  return {
    model, source, bytesCompared: actualBytes.length, preparationMs: Math.round(end - start),
    workerMs: Math.round(result.duration), frames: intervals.length,
    maxFrameGapMs: intervals.length ? Math.round(Math.max(...intervals)) : null,
    longTasks: observer ? tasks.filter(({ startTime }) => startTime >= start && startTime < end).length : null,
  };
}
