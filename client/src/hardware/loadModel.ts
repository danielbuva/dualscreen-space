import { useGraphics } from "../graphics/store";
import type { Graphics } from "../graphics/policy";
import { prepareGeometry, downloadGeometryInWorker } from "./models/geometryWorkerClient";
import { useStore, type ConsoleModel } from "../store/profile";
import type { ConsoleModelDefinition } from "./types";
import { bakedGeometry, storedDigests } from "./models/geometryMetadata";
import type { DownloadGeometry } from "./models/geometryStorage";

const loadStorage = () => import("./models/geometryStorage");

const loaders = {
  lite: () => import("./models/DSLite").then(({ DSLite, LITE_STRAP_ATTACHMENT, LITE_CARTRIDGE_SLOTS }) => ({
    View: DSLite, strapAttachment: LITE_STRAP_ATTACHMENT, cartridgeSlots: LITE_CARTRIDGE_SLOTS,
  })),
  phat: () => import("./models/OriginalDS").then(({ definition }) => definition),
  dsi: () => import("./models/DSi").then(({ definition }) => definition),
  dsixl: () => import("./models/DSiXL").then(({ definition }) => definition),
} satisfies Record<ConsoleModel, () => Promise<ConsoleModelDefinition>>;

declare const __PREVIEW_GEOMETRY__: Partial<Record<ConsoleModel, string>>;
const previewAssets = typeof __PREVIEW_GEOMETRY__ === "object" ? __PREVIEW_GEOMETRY__ : {};
export interface AvailableModel {
  definition: ConsoleModelDefinition;
  preview?: Readonly<Record<string, unknown>>;
}
const loading = new Map<ConsoleModel, { first: Promise<void>; final: Promise<void> }>();
const available = new Map<ConsoleModel, AvailableModel>();
const stored = new Set<ConsoleModel>();
const codes = new Map<ConsoleModel, Promise<ConsoleModelDefinition>>();
const models = Object.keys(loaders) as ConsoleModel[];

function loadCode(model: ConsoleModel) {
  let code = codes.get(model);
  if (!code) {
    code = loaders[model]().catch((error: unknown) => { codes.delete(model); throw error; });
    codes.set(model, code);
  }
  return code;
}

function connection() {
  return (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
}

export function prefetchModelCode(current: ConsoleModel) {
  const network = connection();
  if (!network || network.saveData || (network.effectiveType && network.effectiveType !== "4g")) return;
  const load = () => {
    for (const model of models) if (model !== current) void loadCode(model).catch(() => {});
  };
  if (typeof requestIdleCallback === "function") requestIdleCallback(load);
  else load();
}

interface PickerIntent {
  model: ConsoleModel;
  controller: AbortController;
  download: ReturnType<NonNullable<typeof downloadGeometryInWorker>>;
  report?: (received: number) => void;
}
let intent: PickerIntent | undefined;

export function clearPickerIntent() {
  intent?.controller.abort();
  intent = undefined;
}

/** Start warming the model the user points to or focuses. */
export function warmModelPicker(current: ConsoleModel, target: ConsoleModel) {
  if (useGraphics.getState().effective.detail === "low") { clearPickerIntent(); return; }
  if (intent?.model === target || loading.has(target) || available.has(target)) return;
  clearPickerIntent();
  const code = loadCode(target);
  for (const other of models) if (other !== current && other !== target) void loadCode(other).catch(() => {});
  const asset = bakedGeometry(target);
  if (!asset || !downloadGeometryInWorker || storedDigests().has(asset.digest) || connection()?.saveData) {
    void code.catch(() => {});
    return;
  }
  const controller = new AbortController();
  const url = new URL(`${import.meta.env.BASE_URL}assets/console-${target}-${asset.digest}.meshbin`, document.baseURI).href;
  const entry: PickerIntent = { model: target, controller,
    download: downloadGeometryInWorker(url, asset.size, controller.signal, (count) => entry.report?.(count)) };
  intent = entry;
  const memo = import("./models/persistentMemo");
  const extras = buildExtrasInWorker(target, memo);
  void Promise.all([code, entry.download, memo, extras]).then(([definition, shapes, { installModelGeometry }]) => {
    if (intent !== entry || loading.has(target)) return;
    intent = undefined;
    if (!shapes) return;
    installModelGeometry({ asset: { digest: asset.digest, shapes } });
    available.set(target, { definition });
    const ready = Promise.resolve();
    loading.set(target, { first: ready, final: ready });
  }).catch(() => { if (intent === entry) clearPickerIntent(); });
}

function adoptIntent(model: ConsoleModel): DownloadGeometry | undefined {
  if (!intent || intent.model !== model) {
    clearPickerIntent();
    return downloadGeometryInWorker;
  }
  const entry = intent;
  intent = undefined;
  return (_url, _size, signal, progress) => {
    if (signal.aborted) entry.controller.abort();
    signal.addEventListener("abort", () => entry.controller.abort(), { once: true });
    entry.report = progress;
    return entry.download;
  };
}

/** Models with parts that are built rather than downloaded (see makeExtraShapes). */
const EXTRA_SHAPES = new Set<ConsoleModel>(["lite", "phat", "dsixl"]);

/** Build those parts in a worker; the main thread builds anything that does not arrive. */
function buildExtrasInWorker(model: ConsoleModel, memo: Promise<typeof import("./models/persistentMemo")>) {
  if (!EXTRA_SHAPES.has(model)) return Promise.resolve();
  return prepareGeometry({ kind: "extras", model }, AbortSignal.timeout(3000))
    .then(async (result) => {
      if (result) (await memo).installModelGeometry({ procedural: result.shapes });
    }, () => {});
}

const lowAvailable = new Map<ConsoleModel, AvailableModel>();
const lowLoading = new Map<ConsoleModel, Promise<void>>();

function loadLow(model: ConsoleModel) {
  clearPickerIntent();
  let ready = lowLoading.get(model);
  if (!ready) {
    ready = Promise.all([loadCode(model), import("./models/persistentMemo"), readLowShapes(model)])
      .then(([definition, { decodeBodyPreview }, shapes]) => {
        lowAvailable.set(model, { definition, preview: decodeBodyPreview(shapes) });
      }).catch((error: unknown) => { lowLoading.delete(model); throw error; });
    lowLoading.set(model, ready);
  }
  return { first: ready, final: ready };
}

async function readLowShapes(model: ConsoleModel) {
  const digest = previewAssets[model];
  if (digest) {
    const url = new URL(`${import.meta.env.BASE_URL}assets/console-preview-${model}-${digest}.meshbin`, document.baseURI).href;
    const prepared = await prepareGeometry({ kind: "baked", url, size: 0 });
    if (prepared) return prepared.shapes;
    // Browsers without workers still use the small asset.
    const response = await fetch(url);
    if (!response.ok) throw new Error("Could not load the low-detail console.");
    const { unpackGeometryAsset } = await import("./models/geometryAsset");
    return unpackGeometryAsset(await response.arrayBuffer());
  }
  // The dev server doesn't bake mesh files.
  if (import.meta.env.DEV) {
    const { makeModelShapes } = await import("./models/modelGeometryParts");
    return makeModelShapes(model, true);
  }
  throw new Error("Missing low-detail console asset");
}

export function loadedModel(model: ConsoleModel, detail: Graphics["detail"]) {
  return (detail === "low" ? lowAvailable : available).get(model);
}

function retainLowPreview(model: ConsoleModel, preview: AvailableModel) {
  if (!lowLoading.has(model) && useStore.getState().hardware.model === model &&
      useGraphics.getState().effective.detail === "low") {
    lowAvailable.set(model, preview);
    lowLoading.set(model, Promise.resolve());
  }
}

export function loadModel(model: ConsoleModel, detail: Graphics["detail"], stageImports?: Promise<unknown>, startupCancel?: AbortSignal) {
  if (detail === "low") return loadLow(model);
  const existing = loading.get(model);
  if (existing) {
    clearPickerIntent();
    return existing;
  }
  const code = loadCode(model);
  const download = stageImports ? downloadGeometryInWorker : adoptIntent(model);
  const importsReady = stageImports ? Promise.all([code, stageImports]).then(([definition]) => definition) : code;
  const memo = import("./models/persistentMemo");
  const controller = new AbortController();
  const digest = previewAssets[model];
  let onCacheMiss: (() => void) | undefined;
  let extras: Promise<void> | undefined;
  const previewReady = new Promise<void>((resolve) => {
    if (!digest) return;
    onCacheMiss = async () => {
      // Nothing is stored locally, so build the unbaked parts while the preview downloads.
      extras ??= buildExtrasInWorker(model, memo);
      try {
        const url = new URL(`${import.meta.env.BASE_URL}assets/console-preview-${model}-${digest}.meshbin`, document.baseURI).href;
        const result = await prepareGeometry({ kind: "baked", url, size: 0 }, controller.signal);
        if (!result) return;
        const [definition, { decodeBodyPreview }] = await Promise.all([importsReady, memo, extras]);
        if (controller.signal.aborted) return;
        const preview = { definition, preview: decodeBodyPreview(result.shapes) };
        available.set(model, preview);
        // Auto can select Low while the initial High model is still preparing.
        if (stageImports) retainLowPreview(model, preview);
        resolve();
      } catch {
        // A preview is optional. The original loading path keeps preparing the model.
      }
    };
  });
  // The fixed-camera tooling can hold this temporary view for a comparison still.
  const holdPreview = import.meta.env.VITE_SCENE_HOOK && digest && new URLSearchParams(location.search).has("holdPreview");
  if (holdPreview) onCacheMiss?.();
  const geometry = holdPreview ? new Promise<undefined>(() => {}) : stored.has(model) ? undefined
    : loadStorage().then(({ readStartupGeometry, readSwitchGeometry }) => stageImports
      ? readStartupGeometry(model, importsReady, onCacheMiss, download, startupCancel)
      : readSwitchGeometry(model, onCacheMiss, download, (signal) => buildInWorker(model, signal)));
  const final: Promise<void> = Promise.all([importsReady, geometry, memo]).then(async ([definition, result, { installModelGeometry }]) => {
    await extras;
    if (startupCancel?.aborted) return;
    const fallback = !stored.has(model) && !result?.asset && !result?.procedural && !result?.cache?.hasModelGeometry;
    const procedural = fallback ? await buildInWorker(model, startupCancel) : undefined;
    if (startupCancel?.aborted) return;
    controller.abort();
    installModelGeometry(procedural ? { ...result, procedural } : result);
    available.set(model, { definition });
  }).catch((error: unknown) => {
    controller.abort();
    if (loading.get(model) === task) loading.delete(model);
    if (!startupCancel?.aborted) throw error;
  });
  const task = { first: Promise.race([previewReady, final]), final };
  loading.set(model, task);
  if (startupCancel) {
    const cancel = () => {
      controller.abort();
      if (loading.get(model) !== task) return;
      loading.delete(model);
      const ready = available.get(model);
      if (ready?.preview) retainLowPreview(model, ready);
    };
    startupCancel.addEventListener("abort", cancel, { once: true });
    const finished = () => startupCancel.removeEventListener("abort", cancel);
    void final.then(finished, finished);
  }
  return task;
}

async function buildInWorker(model: ConsoleModel, cancel?: AbortSignal) {
  const deadline = AbortSignal.timeout(8000);
  const signal = cancel ? AbortSignal.any([cancel, deadline]) : deadline;
  return (await prepareGeometry({ kind: "procedural", model }, signal))?.shapes;
}

/** Read saved shapes off the critical path. Missing models are fetched on selection. */
export async function prefetchStoredModels() {
  if (useGraphics.getState().effective.detail === "low") return;
  const { HAS_STORAGE, readCachedGeometry } = await loadStorage();
  if (!HAS_STORAGE) return;
  const { installModelGeometry } = await import("./models/persistentMemo");
  for (const model of Object.keys(loaders) as ConsoleModel[]) {
    if (loading.has(model) || stored.has(model)) continue;
    await new Promise<void>((resolve) => {
      if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: 3000 });
      else setTimeout(resolve, 200);
    });
    if (loading.has(model)) continue;
    const cache = await readCachedGeometry(model, AbortSignal.timeout(1500));
    if (cache?.hasModelGeometry && !loading.has(model) && installModelGeometry({ cache })) {
      stored.add(model);
    }
  }
}
