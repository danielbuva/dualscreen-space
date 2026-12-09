import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join, normalize, resolve } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants as zlib, gzip } from "node:zlib";
import { defineConfig, minifySync, normalizePath, runnerImport, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { REVISION } from "three";
import { GEOMETRY_SERIALIZER_VERSION } from "./src/hardware/models/geometryAsset.ts";
import { cloudflareAssets } from "./build/cloudflareAssets.ts";
import { buildOfflineWorker } from "./build/offlineApp.ts";
import { packScreenFont } from "./build/fontPacking.ts";
import { sceneRuntimeChunks, validateSceneImportBoundary } from "./build/scenePreloads.ts";
// Plain ESM helper shared with CI (scripts/check-dist.mjs).
import { checkDist } from "../scripts/check-dist.mjs";

const brotli = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

async function compressGzip(source: Buffer) {
  const normal = await gzipAsync(source, { level: 9 });
  // Larger scripts can compress better when zlib starts blocks more often.
  if (source.length < 16 * 1024) return normal;
  const smallerBlocks = await gzipAsync(source, { level: 9, memLevel: 6 });
  return smallerBlocks.length < normal.length ? smallerBlocks : normal;
}

function precompress(): Plugin {
  return {
    name: "precompress-assets",
    apply: "build",
    async writeBundle({ dir }, bundle) {
      if (!dir) return;
      const entries = Object.keys(bundle).filter((name) => /\.(?:html|m?js|css|json|svg|webmanifest|meshbin)$/.test(name));
      const manifest = "app.webmanifest";
      // Vite copies the public manifest directly to the output folder.
      if (!bundle[manifest] && existsSync(join(dir, manifest))) entries.push(manifest);
      await Promise.all(entries.map(async (name) => {
        const file = join(dir, name);
        const source = await readFile(file);
        const binary = name.endsWith(".meshbin");
        // Shapes dominate cold transfers, so they get stronger compression once at build time.
        // Previews are small enough for the maximum quality. Quality 11 saves under 2% on the final shapes for twice the build time.
        const meshQuality = name.includes("console-preview-") ? 11 : 10;
        const [br, gz] = await Promise.all([
          binary ? brotli(source, { params: { [zlib.BROTLI_PARAM_QUALITY]: meshQuality } }) : brotli(source),
          compressGzip(source),
        ]);
        await Promise.all([writeFile(`${file}.br`, br), writeFile(`${file}.gz`, gz)]);
      }));
    },
    // Public files (emulator cores) are copied outside the bundle: compress them too.
    async closeBundle() {
      const cores = join(here, "dist", "cores");
      if (!existsSync(cores)) return;
      const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
      await Promise.all(walk(cores).filter((f) => /\.(?:wasm|m?js)$/.test(f)).map(async (file) => {
        const source = await readFile(file);
        const [br, gz] = await Promise.all([brotli(source), gzipAsync(source, { level: 9 })]);
        await Promise.all([writeFile(`${file}.br`, br), writeFile(`${file}.gz`, gz)]);
      }));
    },
  };
}

const here = fileURLToPath(new URL(".", import.meta.url));
const repo = resolve(here, "..");

function geometrySourceVersion() {
  const root = join(here, "src/hardware");
  const sources = ["dims.ts", "geometry.ts", ...readdirSync(join(root, "models"), { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name)).map(({ name }) => `models/${name}`)];
  const hash = createHash("sha256").update(`format:${GEOMETRY_SERIALIZER_VERSION};three:${REVISION}\0`);
  hash.update(readFileSync(join(here, "build/modelGeometry.ts"))).update("\0");
  for (const name of sources.sort()) hash.update(name).update("\0").update(readFileSync(join(root, name))).update("\0");
  return hash.digest("hex").slice(0, 20);
}

const geometrySource = geometrySourceVersion();

function bakeConsoleGeometry(): Plugin {
  let assets: { model: string; bytes: Uint8Array; parts: string[]; digest: string; preview: boolean }[];
  let base: string;
  return {
    name: "bake-console-geometry",
    apply: "build",
    async config() {
      const { module: { modelGeometryAssets } } = await runnerImport<typeof import("./build/modelGeometry")>(
        join(here, "build/modelGeometry.ts"), { root: here },
      );
      assets = modelGeometryAssets.map((asset) => ({ ...asset, digest: createHash("sha256").update(asset.bytes).digest("hex") }));
      // Fetch decodes Brotli or gzip before yielding chunks, so use the raw byte counts.
      const metadata = Object.fromEntries(assets.filter((asset) => !asset.preview).map(({ model, bytes, parts, digest }) =>
        [model, { size: bytes.byteLength, parts, digest }]));
      const previews = Object.fromEntries(assets.filter((asset) => asset.preview).map(({ model, digest }) => [model, digest]));
      return { define: { __BAKED_GEOMETRY__: JSON.stringify(metadata), __PREVIEW_GEOMETRY__: JSON.stringify(previews) } };
    },
    configResolved(config) { base = config.base; },
    buildStart() {
      for (const { model, bytes, digest, preview } of assets) {
        this.emitFile({ type: "asset", fileName: `assets/console-${preview ? "preview-" : ""}${model}-${digest}.meshbin`, source: bytes });
      }
    },
    generateBundle: {
      order: "post",
      handler({ format }, bundle) {
        if (format !== "es") return;
        const html = bundle["index.html"];
        if (html?.type !== "asset" || typeof html.source !== "string") return;
        const stage = Object.values(bundle).find((output) => output.type === "chunk" && output.facadeModuleId?.endsWith("/hardware/Stage.tsx"));
        if (!stage || stage.type !== "chunk") throw new Error("Missing 3D Stage chunk");
        const collect = (entry: string) => {
          const imports = new Set<string>();
          const visit = (fileName: string) => {
            if (imports.has(fileName)) return;
            const chunk = bundle[fileName];
            if (!chunk || chunk.type !== "chunk") throw new Error(`Missing console dependency ${fileName}`);
            if (chunk.isEntry) return;
            imports.add(fileName);
            for (const dependency of chunk.imports) visit(dependency);
          };
          visit(entry);
          return imports;
        };
        const common = collect(stage.fileName);
        const appId = normalizePath(join(here, "src/App.tsx"));
        const loaderId = normalizePath(join(here, "src/hardware/sceneImports.ts"));
        const loader = this.getModuleInfo(loaderId);
        if (!loader?.importers.includes(appId)) throw new Error("Missing the App scene import module.");
        validateSceneImportBoundary(readFileSync(appId, "utf8"), readFileSync(loaderId, "utf8"), loader.dynamicallyImportedIds);
        const scene = sceneRuntimeChunks(bundle, loaderId, loader.dynamicallyImportedIds);
        const warm = [...new Set(scene.flatMap((file) => [...collect(file)]))].filter((file) => !common.has(file));
        const modelFiles = { lite: "DSLite.tsx", phat: "OriginalDS.ts", dsi: "DSi.ts", dsixl: "DSiXL.ts" };
        const manifests = Object.fromEntries(assets.filter((asset) => !asset.preview).map(({ model, digest }) => {
          const entry = Object.values(bundle).find((output) => output.type === "chunk" &&
            output.facadeModuleId?.endsWith(`/models/${modelFiles[model as keyof typeof modelFiles]}`));
          if (!entry || entry.type !== "chunk") throw new Error(`Missing console model chunk for ${model}`);
          const imports = [...collect(entry.fileName)].filter((fileName) => !common.has(fileName));
          const preview = assets.find((asset) => asset.preview && asset.model === model)!;
          return [model, { imports, digest, low: `assets/console-preview-${model}-${preview.digest}.meshbin`, geometry: `assets/console-${model}-${digest}.meshbin` }];
        }));
        const source = savedConsolePreloads(base, [...common], warm, manifests);
        const preload = minifySync("console-preload.js", source, { compress: true, mangle: true });
        if (preload.errors.length) throw new Error(`Could not minify the console preload: ${preload.errors[0].message}`);
        const script = `<script data-console-preload>${preload.code.replace(/<\/script/gi, "<\\/script")}</script>`;
        html.source = html.source.replace(/<script\b[^>]*type="module"/, (entry) => `${script}\n    ${entry}`);
        this.emitFile({ type: "asset", fileName: "service-worker.js", source: buildOfflineWorker(here, bundle, [...common, ...warm], manifests) });
      },
    },
  };
}

/** The local settings can be read before the entry bundle is downloaded. */
function savedConsolePreloads(base: string, stage: string[], warm: string[], models: Record<string, { imports: string[]; digest: string; geometry: string }>) {
  const preloadModels = Object.fromEntries(Object.entries(models).map(([id, { imports, digest, geometry }]) => [id, { imports, digest, geometry }]));
  const data = JSON.stringify({ base, stage, warm, models: preloadModels }).replaceAll("<", "\\u003c");
  return `(()=>{try{
    if(navigator.locks){
      const opening=new Promise((resolve,reject)=>{
        const finished=navigator.locks.request("dualscreen-device-session",{mode:"shared"},()=>new Promise(release=>resolve({release,finished})));
        finished.catch(reject);
      });
      opening.catch(()=>{});
      window.__dualscreenDeviceLease=opening;
    }
    const read=(key)=>{try{return localStorage.getItem(key)}catch{return null}};
    let state;
    try{state=JSON.parse(read("dualscreen:v1"))?.state}catch{}
    if(state?.view==="flat")return;
    const {base,stage,warm,models}=${data};
    const id=state?.hardware?.model;
    const model=Object.hasOwn(models,id)?models[id]:models.lite;
    const stored=(read("dualscreen:stored-shapes")||"").split("|").includes(model.digest);
    const files=stored?new Set([...warm,...stage,...model.imports]):[...stage,...model.imports];
    for(const file of files){
      const link=document.createElement("link");
      link.rel="modulepreload";link.href=base+file;link.crossOrigin="anonymous";link.dataset.consoleChunk="";document.head.append(link);
    }
    let graphics;
    try{graphics=JSON.parse(read("dualscreen:graphics"))}catch{}
    const detail=graphics?.overrides?.detail,preset=graphics?.preset;
    const auto=!["high","medium","low"].includes(preset);
    if(detail==="low"||(detail!=="final"&&(preset==="low"||(auto&&(navigator.connection?.saveData||navigator.deviceMemory<=2)))))return;
    if(stored)return;
    const url=new URL(base+model.geometry,document.baseURI).href;
    const controller=new AbortController();
    const response=fetch(url,{credentials:"same-origin",priority:"low",signal:controller.signal}).catch(()=>undefined);
    window.__dualscreenGeometryPreload={url,controller,response};
  }catch{}})()`;
}

/**
 * DEV ONLY routes for the emulator lab and benchmark harness:
 *   /__fixtures/roms/<name>.nds  our homebrew test ROMs (tests/fixtures/roms/dist)
 *   /__bench-cores/<id>/<file>   benchmark-only cores (scripts/emu-bench/.cores)
 * `apply: "serve"` keeps them out of production builds entirely.
 */
function emuDevRoutes(): Plugin {
  const roots: Record<string, string> = {
    "/__fixtures/roms/": join(repo, "tests/fixtures/roms/dist"),
    "/__bench-cores/": join(repo, "scripts/emu-bench/.cores"),
  };
  const types: Record<string, string> = { ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm" };
  return {
    name: "emu-dev-routes",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? "").split("?")[0];
        const prefix = Object.keys(roots).find((p) => url.startsWith(p));
        if (!prefix) return next();
        const root = roots[prefix];
        const file = normalize(join(root, decodeURIComponent(url.slice(prefix.length))));
        if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          return res.end("not found");
        }
        const ext = file.slice(file.lastIndexOf("."));
        res.setHeader("Content-Type", types[ext] ?? "application/octet-stream");
        res.setHeader("Cache-Control", "no-store");
        createReadStream(file).pipe(res);
      });
    },
  };
}

/** Verify the production payload after precompression. */
function checkProductionDistribution(): Plugin {
  return {
    name: "check-production-distribution",
    apply: "build",
    closeBundle() {
      const dist = resolve(here, "dist");
      const problems: string[] = checkDist(dist);
      if (problems.length) throw new Error(`Distribution check failed in client/dist:\n  ${problems.join("\n  ")}`);
    },
  };
}

export default defineConfig({
  plugins: [packScreenFont(), react(), bakeConsoleGeometry(), cloudflareAssets(), precompress(), emuDevRoutes(), checkProductionDistribution()],
  server: {
    port: 5173,
    proxy: { "/ws": { target: "ws://localhost:8787", ws: true }, "/health": "http://localhost:8787", "/api/feedback": "http://localhost:8787", "/api/studio-interest": "http://localhost:8787", "/api/community": "http://localhost:8787" },
  },
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
  // Versions procedural shapes in IndexedDB. Baked shapes use their asset digest.
  define: { __GEOMETRY_SOURCE__: JSON.stringify(geometrySource) },
});
