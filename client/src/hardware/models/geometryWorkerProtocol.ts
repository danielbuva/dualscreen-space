import type { ConsoleModel } from "../../store/profile";

export type GeometryWorkerRequest =
  | { kind: "baked"; url: string; size: number }
  | { kind: "preloaded-stream"; body: ReadableStream<Uint8Array>; size: number }
  | { kind: "preloaded-bytes"; bytes: ArrayBuffer }
  | { kind: "procedural"; model: ConsoleModel }
  | { kind: "extras"; model: ConsoleModel };

export type GeometryWorkerReply =
  | { kind: "progress"; received: number }
  | { kind: "ready"; shapes: Record<string, unknown>; duration: number }
  | { kind: "unavailable" };
