import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { OutputBundle } from "rolldown";
import { minifySync } from "rolldown/utils";

type ModelFiles = Record<string, { imports: string[]; geometry: string; low: string }>;

export function buildOfflineWorker(root: string, bundle: OutputBundle, stage: string[], models: ModelFiles) {
  const outputs = Object.values(bundle);
  const entry = outputs.find((file) => file.type === "chunk" && file.isEntry && file.facadeModuleId?.endsWith("/index.html"));
  const html = bundle["index.html"];
  if (!entry || html?.type !== "asset") throw new Error("The service worker needs the app entry and index.html");

  const chunks = (paths: string[]) => {
    const files = new Set<string>();
    const visit = (path: string) => {
      if (files.has(path)) return;
      const file = bundle[path];
      if (!file) throw new Error(`Missing offline asset ${path}`);
      files.add(path);
      if (file.type !== "chunk") return;
      file.imports.forEach(visit);
      file.viteMetadata?.importedCss.forEach(visit);
      file.viteMetadata?.importedAssets.forEach((asset) => {
        // Vite also lists deferrable worker URLs here. Warm them with the feature.
        if (!file.isEntry || !/\.(?:m?js|wasm|meshbin)$/.test(asset)) visit(asset);
      });
    };
    paths.forEach(visit);
    return [...files].sort();
  };
  const chunk = (module: string) => {
    const output = outputs.find((file) => file.type === "chunk" && file.facadeModuleId?.endsWith(`/${module}`));
    if (!output) throw new Error(`Missing offline module ${module}`);
    return output.fileName;
  };
  const manifest = ["app.webmanifest", "icons/app-192.png", "icons/app-512.png"];
  const shell = ["index.html", ...chunks([
    entry.fileName, chunk("ui/FlatSystemControls.tsx"), chunk("ui/GameCards.tsx"), chunk("ui/SetupPanel.tsx"),
    chunk("os/ui/firmwareDraw.ts"), chunk("feedback/FeedbackPanel.tsx"), chunk("ui/ChatControlsPanel.tsx"), chunk("ui/MenuPreferences.tsx"), chunk("ui/Controls.tsx"),
  ]), ...manifest];
  const geometryWorker = Object.keys(bundle).find((name) => /^assets\/geometry\.worker-[\w-]+\.js$/.test(name));
  if (!geometryWorker) throw new Error("Missing the console geometry worker");
  const scene = [...stage, geometryWorker];
  const scenes = Object.fromEntries(Object.entries(models).map(([id, model]) => [
    id, { shared: chunks([...scene, ...model.imports, chunk("ui/GraphicsSettings.tsx"), chunk("environments/EnvironmentControls.tsx")]), final: model.geometry, low: model.low },
  ]));
  const controller = chunks([chunk("input/controllerPage.ts")]);
  const emulator = chunks([chunk("emu/GameHost.ts"), chunk("emu/melonds/index.ts")]);
  const cores = Object.fromEntries(["standard", "simd"].map((variant) => {
    const stem = variant === "simd" ? "melonds-simd" : "melonds";
    return [variant, ["mjs", "wasm"].map((ext) => `cores/melonds/${stem}.${ext}`)];
  }));
  const publicAssets = [
    ...manifest,
    ...Object.values(cores).flat(),
    // Cache the Advance core on its normal launch request without warming it in the background.
    "cores/mgba/mgba.mjs", "cores/mgba/mgba.wasm",
    ...readdirSync(join(root, "public/console-posters")).filter((name) => name.endsWith(".webp"))
      .map((name) => `console-posters/${name}`),
  ];

  // Hashed outputs already have immutable URL identities. Mutable public files
  // and the document must also match the exact bytes of this app release.
  const integrity = (bytes: Uint8Array | string) => `sha256-${createHash("sha256").update(bytes).digest("base64")}`;
  const files = Object.fromEntries(Object.keys(bundle).sort().filter((name) => name.startsWith("assets/")).map((name) => [name, ""]));
  for (const name of publicAssets.sort()) files[name] = integrity(readFileSync(join(root, "public", name)));
  for (const name of shell) {
    const file = bundle[name];
    if (file) files[name] = integrity(file.type === "chunk" ? file.code : file.source);
  }

  const { code: source, errors } = minifySync("service-worker.js", readFileSync(join(root, "build/service-worker.js"), "utf8"), { module: false });
  if (errors.length) throw new Error("Unable to minify the offline worker", { cause: errors });
  const data = JSON.stringify({ shell, scenes, controller, emulator, cores, files });
  const version = createHash("sha256").update(source).update(data).digest("hex").slice(0, 24);
  return `const VERSION = ${JSON.stringify(version)};\nconst RELEASE = ${data};\n${source}`;
}
