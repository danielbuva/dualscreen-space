/**
 * Web Worker host: the core and its pacing loop live here, so emulation never
 * blocks the main thread (3D scene, PictureChat networking, input). Frames are
 * transferred (zero-copy) from a small buffer pool; audio goes straight to the
 * AudioWorklet through a MessagePort without touching the main thread.
 */
import { loadModule, PcCore } from "./abi";
import { CoreRunner, FRAME_BYTES } from "./runner";
import type { FromWorker, ToWorker } from "./protocol";

// Typed loosely: the client tsconfig uses the DOM lib, not "webworker".
const scope = self as unknown as {
  postMessage(m: unknown, transfer: Transferable[]): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  close(): void;
};

let core: PcCore | null = null;
let runner: CoreRunner | null = null;
let audioPort: MessagePort | null = null;
const pool: ArrayBuffer[] = [];
const POOL = 3;

const post = (m: FromWorker, transfer: Transferable[] = []) => scope.postMessage(m, transfer);

scope.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  try {
    switch (m.t) {
      case "init": {
        const { module, initMs } = await loadModule(m.url, m.wasmUrl);
        core = new PcCore(module, m.sampleRate);
        for (const [k, v] of Object.entries(m.options ?? {})) core.setOption(k, v);
        if (m.bios) core.setBios(m.bios);
        audioPort = m.audio ?? null;
        for (let i = 0; i < POOL; i++) pool.push(new ArrayBuffer(FRAME_BYTES));
        runner = new CoreRunner(core, {
          acquire: () => {
            const b = pool.pop();
            return b ? new Uint8ClampedArray(b) : null;
          },
          frame: (buf, meta) => post({ t: "frame", buf: buf.buffer as ArrayBuffer, ...meta }, [buf.buffer as ArrayBuffer]),
          audio: (samples, rate) => {
            if (audioPort) audioPort.postMessage({ samples, rate }, [samples.buffer]);
            else post({ t: "audio", samples, rate }, [samples.buffer]);
          },
        }, m.frameRate);
        post({ t: "ready", initMs, sampleRate: core.sampleRate });
        break;
      }
      case "load": {
        const t0 = performance.now();
        core!.load(m.rom, m.save);
        runner!.resetStats();
        post({ t: "loaded", ms: performance.now() - t0, sampleRate: core!.outputRate });
        break;
      }
      case "start":
        runner!.start();
        break;
      case "pause":
        runner!.stop();
        break;
      case "input":
        runner?.setInput(m.input, m.seq, m.lid);
        break;
      case "speed":
        runner?.setSpeed(m.speed);
        break;
      case "release":
        if (m.buf.byteLength === FRAME_BYTES && pool.length < POOL) pool.push(m.buf);
        break;
      case "readSave": {
        const dirty = core!.takeSaveDirty();
        const data = core!.readSave();
        post({ t: "save", id: m.id, data, dirty }, data ? [data.buffer as ArrayBuffer] : []);
        break;
      }
      case "stats": {
        const stats = runner!.getStats();
        if (m.reset) runner!.resetStats();
        post({ t: "stats", id: m.id, stats });
        break;
      }
      case "step":
        runner!.step(m.frames);
        post({ t: "stepped", id: m.id });
        break;
      case "destroy":
        runner?.stop();
        core?.unload();
        scope.close();
        break;
    }
  } catch (err) {
    post({ t: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
