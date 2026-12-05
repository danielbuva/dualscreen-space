import { Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { useGraphics } from "../graphics/store";
import { PROFILES, type Graphics } from "../graphics/policy";
import { useRoom } from "../environments/preference";
import type { AvailableModel, loadModel as requestModel, loadedModel as findModel } from "../hardware/loadModel";
import type { Stage as StageComponent } from "../hardware/Stage";
import { saveStartupPoster, startupPosterSpec } from "../hardware/startupPoster";
import type { Orientation } from "../orientation";
import { system } from "../os/System";
import { hasSavedProfileAtStartup, useStore, type Hardware } from "../store/profile";
import type { ThemeMode } from "./theme";

type StageProps = ComponentProps<typeof StageComponent>;
type Renderer = Promise<[typeof import("@react-three/fiber"), typeof import("../hardware/Stage"), typeof import("three")]>;

export async function prepareConsoleScene(imports: Renderer, { loadModel, loadedModel }: typeof import("../hardware/loadModel"),
  hardware: Hardware, returningStartup: boolean, speculation: AbortController | undefined, release: () => void) {
  const { prefs, effective } = useGraphics.getState();
  const returning = returningStartup && effective.detail === "final";
  const cancellable = speculation && effective.detail === "final" && prefs.preset === "auto" && prefs.overrides.detail !== "final";
  const initial = loadModel(hardware.model, effective.detail, imports, cancellable ? speculation.signal : undefined);
  if (cancellable) void initial.final.then(release, release);
  else release();
  // A returning Canvas can prepare its context while the cached shapes arrive.
  // TexturedStage subscribes to the same task, including any load failure.
  if (returning) void initial.first.catch(() => {});
  const [[{ Canvas }, { FOV, Stage }, three]] = await Promise.all([imports, returning ? undefined : initial.first]);
  const Scene = createConsoleScene({ Canvas, Stage, three, fov: FOV, hardware, detail: effective.detail, initial, returning, loadModel, loadedModel });
  return { Scene, captureConsolePoster };
}

/** Construct the renderer only after its modules have loaded alongside the first model. */
function createConsoleScene({ Canvas, Stage, three, fov, hardware, detail: initialDetail, initial, returning, loadModel, loadedModel }: {
  Canvas: typeof import("@react-three/fiber").Canvas;
  Stage: typeof StageComponent;
  three: typeof import("three");
  fov: number;
  hardware: Hardware;
  detail: Graphics["detail"];
  initial: ReturnType<typeof requestModel>;
  returning: boolean;
  loadModel: typeof requestModel;
  loadedModel: typeof findModel;
}) {
  type Textures = Pick<StageProps, "topTexture" | "bottomTexture">;
  type SceneProps = Omit<StageProps, keyof Textures | "model" | "hardware" | "preview" | "detail" | "presentWarmFrame">;
  let presentWarmFrame = returning;
  let mounted = false;

  function TexturedStage(props: SceneProps) {
    const requested = useStore((s) => s.hardware);
    const detail = useGraphics((s) => s.effective.detail);
    const last = useRef<AvailableModel & { hardware: Hardware; detail: Graphics["detail"] }>(null);
    const next = loadedModel(requested.model, detail);
    const displayed = next ? { hardware: requested, detail, ...next } : last.current;
    const [, update] = useState(0);
    const [failure, setFailure] = useState<{ model: typeof hardware.model; error: Error }>();
    useLayoutEffect(() => { last.current = displayed; });
    useEffect(() => {
      if (next && (detail === "low" || !next.preview)) return;
      let cancelled = false;
      const task = returning && requested.model === hardware.model && detail === initialDetail
        ? initial : loadModel(requested.model, detail);
      const refresh = () => { if (!cancelled) update((value) => value + 1); };
      void task.first.then(refresh, () => {});
      void task.final.then(refresh, (error: unknown) => {
        if (!cancelled && useStore.getState().hardware.model === requested.model) {
          setFailure({ model: requested.model, error: error instanceof Error ? error : new Error(String(error)) });
        }
      });
      return () => { cancelled = true; };
    }, [requested.model, detail, next]);
    const [textures, setTextures] = useState<Textures>();
    useLayoutEffect(() => {
      const top = system.screens.top.enableTexture(three);
      const bottom = system.screens.bottom.enableTexture(three);
      setTextures({ topTexture: top.texture, bottomTexture: bottom.texture });
      return () => {
        top.dispose();
        bottom.dispose();
      };
    }, []);
    if (failure && failure.model === requested.model) throw failure.error;
    return textures && displayed ? <Stage {...props} {...textures}
      hardware={displayed.hardware} model={displayed.definition} preview={displayed.preview} detail={displayed.detail}
      presentWarmFrame={presentWarmFrame && displayed.hardware.model === hardware.model && !displayed.preview}
      onFirstDraw={(canvas, shown, quality) => {
        presentWarmFrame = false;
        props.onFirstDraw(canvas, shown, quality);
      }} /> : null;
  }

  const initialCamera = { fov, position: [0, 30, 20] as [number, number, number], near: 0.5, far: 400 };
  return function ConsoleScene(props: SceneProps) {
    const graphics = useGraphics((s) => s.effective);
    const evenLighting = useRoom((s) => s.evenLighting);
    // Flat View opens the virtual lid. A fresh 3D console starts closed.
    // Sync the toolbar to the physical pose before the first draw.
    const [initialLidOpen] = useState(() => system.awake || ((mounted || hasSavedProfileAtStartup) && props.lidOpen));
    const pendingLid = useRef(true);
    const lidOpen = pendingLid.current ? initialLidOpen : props.lidOpen;
    useLayoutEffect(() => {
      if (!pendingLid.current) return;
      pendingLid.current = false;
      mounted = true;
      system.setLid(initialLidOpen);
      if (initialLidOpen !== props.lidOpen) props.onLidToggle();
    }, [initialLidOpen, props.lidOpen, props.onLidToggle]);
    // WebGL context attributes are immutable. Keep the current game and camera alive.
    const [antialias] = useState(graphics.antialias);
    return (
      <Canvas
        className="stage"
        frameloop="never"
        shadows={!evenLighting && graphics.shadows === "dynamic"}
        dpr={[1, graphics.dpr]}
        camera={initialCamera}
        gl={{ antialias, powerPreference: "high-performance" }}
      >
        <Suspense fallback={null}>
          <TexturedStage {...props} lidOpen={lidOpen} />
        </Suspense>
      </Canvas>
    );
  };
}

function captureConsolePoster(canvas: HTMLCanvasElement, hardware: Hardware, orientation: Orientation,
  theme: ThemeMode, lidOpen: boolean, storedKey: string | null) {
  const graphics = useGraphics.getState().effective;
  if (useRoom.getState().evenLighting || graphics.shadows !== PROFILES.high.shadows || graphics.reflections !== PROFILES.high.reflections ||
    graphics.anisotropy !== PROFILES.high.anisotropy || !canvas.getContext("webgl2")?.getContextAttributes()?.antialias) return;
  const current = startupPosterSpec(hardware, orientation, theme, lidOpen);
  if (storedKey === current.key) return;
  if (canvas.width === Math.floor(current.width * current.dpr) && canvas.height === Math.floor(current.height * current.dpr)) {
    saveStartupPoster(canvas, current.key);
  }
}
