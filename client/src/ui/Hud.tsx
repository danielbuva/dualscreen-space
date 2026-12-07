import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { PRODUCT_NAME } from "../brand";
import { useCameraLock } from "../hardware/cameraLock";
import { Feedback } from "../feedback/Feedback";
import { noteFeedbackError } from "../feedback/recentErrors";
import { system } from "../os/System";
import { useStore } from "../store/profile";
import { InviteControls } from "./InviteControls";
import { ChatControls } from "./ChatControls";
import { AccessoryPicker } from "../hardware/accessories/AccessoryPicker";
import type { Orientation } from "../orientation";
import { PublicGuestDataEntry } from "../publicRooms/PublicGuestDataEntry";
import { SetupEntry } from "./SetupEntry";
import { moveRadio } from "./moveRadio";
import { MenuBranch, MenuSurface } from "./MenuSurface";
import { chunk, warmMenuChunks } from "./chunk";
import "./hud.css";
import { DelayedStatus } from "./DelayedStatus";

type Preferences = typeof import("./MenuPreferences");
const preferenceChunk = chunk(() => import("./MenuPreferences"));
const preferences = () => preferenceChunk.load();
const graphicsSettings = chunk(() => import("./GraphicsSettings"), { menu: true });

/** A lazy menu section that renders synchronously once its chunk has been warmed. */
function preference<K extends "ThemeMenu" | "FlatLayoutMenu" | "ConsoleChoices" | "ControlsMenu">(key: K): Preferences[K] {
  const Lazy = lazy(() => preferences().then((module) => ({ default: module[key] as ComponentType<object> })));
  function Preference(props: object) {
    const Loaded = preferenceChunk.loaded?.[key] as ComponentType<object> | undefined;
    return Loaded ? <Loaded {...props} /> : <Lazy {...props} />;
  }
  return Preference as unknown as Preferences[K];
}
const ThemeMenu = preference("ThemeMenu");
const FlatLayoutMenu = preference("FlatLayoutMenu");
const ConsoleChoices = preference("ConsoleChoices");
const ControlsMenu = preference("ControlsMenu");
const PublicRoomsEntry = import.meta.env.VITE_PUBLIC_ROOMS === "true"
  ? lazy(() => import("../publicRooms/PublicRoomsEntry").then(({ PublicRoomsEntry }) => ({ default: PublicRoomsEntry })))
  : undefined;
const icons = { focus: "⊙", lock: "▣", normal: "▤", "book-right": "▥", "book-left": "◫", menu: "☰", lid: "⌃" };

function ToolbarLabel({ icon, children }: { icon: keyof typeof icons; children: ReactNode }) {
  return <><span className="toolbar-icon" aria-hidden="true">{icons[icon]}</span><span className="toolbar-label">{children}</span></>;
}

const ORIENTATIONS = [
  { id: "normal", text: "Normal", label: "Normal orientation" },
  { id: "book-right", text: "Book R", label: "Book R, touch screen on the right" },
  { id: "book-left", text: "Book L", label: "Book L, touch screen on the left" },
] as const satisfies readonly { id: Orientation; text: string; label: string }[];
export function Hud({
  focusCamera,
  lidOpen,
  setLidOpen,
  webgl,
  children,
}: {
  focusCamera(): void;
  lidOpen: boolean;
  setLidOpen(o: boolean): void;
  webgl: boolean;
  children: ReactNode;
}) {
  const { locked: cameraLocked, toggle: toggleCameraLock } = useCameraLock();
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const orientation = useStore((s) => s.orientation);
  const setOrientation = useStore((s) => s.setOrientation);
  const hw = useStore((s) => s.hardware);
  const menuButton = useRef<HTMLButtonElement>(null);
  useWarmMenu(menuButton);
  const modelPicker = useRef<HTMLButtonElement>(null);
  const power = useSyncExternalStore(
    (cb) => system.subscribe(cb),
    () => system.power,
  );
  const [GraphicsSettings, setGraphicsSettings] = useState(() => graphicsSettings.loaded?.default);
  const [graphicsError, setGraphicsError] = useState(false);
  const [AboutPanel, setAboutPanel] = useState<typeof import("./AboutPanel").default>();
  const [aboutLoading, setAboutLoading] = useState(false);
  const [aboutError, setAboutError] = useState(false);
  const aboutButton = useRef<HTMLButtonElement>(null);

  async function openAbout() {
    setAboutLoading(true);
    setAboutError(false);
    try {
      const { default: About } = await import("./AboutPanel");
      setAboutPanel(() => About);
    } catch {
      setAboutError(true);
    } finally {
      setAboutLoading(false);
    }
  }
  async function openGraphics() {
    if (GraphicsSettings) return;
    const ready = graphicsSettings.loaded?.default;
    if (ready) return setGraphicsSettings(() => ready);
    setGraphicsError(false);
    try {
      const { default: Settings } = await graphicsSettings.load();
      setGraphicsSettings(() => Settings);
      setGraphicsError(false);
    } catch {
      noteFeedbackError("graphics");
      setGraphicsError(true);
    }
  }

  return (
    <div className="hud" data-console={hw.model}>
      {view === "3d" && (
        <>
          <button type="button" onClick={focusCamera} title="Return the camera to the screens"><ToolbarLabel icon="focus">Focus</ToolbarLabel></button>
          <button type="button" className={cameraLocked ? "on" : ""} aria-pressed={cameraLocked} onClick={toggleCameraLock}><ToolbarLabel icon="lock">Lock camera</ToolbarLabel></button>
          <button onClick={() => setLidOpen(!lidOpen)} title="Open or close the lid">
            <ToolbarLabel icon="lid">{lidOpen ? "Close lid" : "Open lid"}</ToolbarLabel>
          </button>
        </>
      )}
      <span className="orientation" role="radiogroup" aria-label="Console orientation" data-testid="orientation"
        onKeyDown={(e) => {
          const next = moveRadio(e, ORIENTATIONS.findIndex(({ id }) => id === orientation), ORIENTATIONS.length);
          if (next !== undefined) setOrientation(ORIENTATIONS[next].id);
        }}>
        {ORIENTATIONS.map(({ id, text, label }) => (
          <button key={id} type="button" role="radio" aria-label={label} title={label}
            aria-checked={orientation === id} tabIndex={orientation === id ? 0 : -1} className={orientation === id ? "on" : ""}
            onClick={(e) => {
              setOrientation(id);
              if (e.detail > 0) e.currentTarget.blur();
            }} data-testid={`orientation-${id}`}>
            <ToolbarLabel icon={id}>{text}</ToolbarLabel>
          </button>
        ))}
      </span>
      <MenuSurface trigger={menuButton} label={<ToolbarLabel icon="menu">Menu</ToolbarLabel>}>
        {(closeMenu, visited) => <>
          <div className="menu-root menu-model-tray" hidden={!visited}>
            <Suspense fallback={<DelayedStatus>Loading console models…</DelayedStatus>}>
              {visited && <ConsoleChoices modelPicker={modelPicker} />}
            </Suspense>
          </div>
          {power === "off" && <button className="menu-root menu-power" type="button" data-testid="power-on" data-menu-entry="" onClick={() => {
            system.powerOn();
            closeMenu();
          }}>Power on</button>}
          {webgl && (
            <button className="menu-root" onClick={() => setView(view === "3d" ? "flat" : "3d")}
              title="Switch between 3D and a flat, enlarged view" data-testid="toggle-view">
              {view === "3d" ? "Flat view" : "3D view"}
            </button>
          )}
          <div className="menu-root menu-slot"><SetupEntry fallback={modelPicker} /></div>
          {view === "flat" && <MenuBranch route="layout" button={{ children: "Screen layout" }}>
            {(open) => open && <Suspense fallback={<DelayedStatus>Loading screen layouts…</DelayedStatus>}><FlatLayoutMenu /></Suspense>}
          </MenuBranch>}
          {view === "3d" && webgl && <AccessoryPicker />}
          <MenuBranch route="theme" button={{ children: "Theme" }}>
            {(open) => open && <Suspense fallback={<DelayedStatus>Loading theme…</DelayedStatus>}><ThemeMenu /></Suspense>}
          </MenuBranch>
          <MenuBranch route="controls" button={{ children: "Keybinds", onPointerEnter: warmKeybinds, onFocus: warmKeybinds }}>
            {(open) => open && <Suspense fallback={<DelayedStatus>Loading keybinds…</DelayedStatus>}><ControlsMenu /></Suspense>}
          </MenuBranch>
          {view === "3d" && webgl && <MenuBranch route="graphics" button={{ children: "Graphics" }}
            onEnter={() => void openGraphics()}>
            {(open, back) => open && (GraphicsSettings ? <GraphicsSettings open={open} close={back} /> :
              graphicsError ? <p role="alert">Graphics settings could not load. <button onClick={() => void openGraphics()}>Retry</button></p> :
                <DelayedStatus>Loading graphics settings…</DelayedStatus>)}
          </MenuBranch>}
          {children}
          <div className="menu-root menu-slot">
            {PublicRoomsEntry ? visited && <Suspense><PublicRoomsEntry /></Suspense> : <PublicGuestDataEntry />}
          </div>
          <div className="menu-root menu-slot"><ChatControls /></div>
          <div className="menu-root menu-session">
            <InviteControls menuButton={menuButton} openLid={() => {
              if (view === "flat") system.setLid(true);
              setLidOpen(true);
            }} />
          </div>
          <footer className="menu-root disclaimer">
            <div>
              <button ref={aboutButton} type="button" className="menu-about-link" aria-haspopup="dialog"
                aria-label={`About ${PRODUCT_NAME}`} aria-disabled={aboutLoading} onClick={() => {
                  if (!aboutLoading) void openAbout();
                }}>{PRODUCT_NAME}</button>
              {aboutError && <p role="alert">Couldn’t open About. Try again.</p>}
            </div>
            <Feedback />
          </footer>
        </>}
      </MenuSurface>
      {AboutPanel && <AboutPanel close={() => {
        setAboutPanel(undefined);
        (menuButton.current?.getAttribute("aria-expanded") === "true" ? aboutButton : menuButton).current?.focus();
      }} />}
    </div>
  );
}

/**
 * The menu's model and colour pickers live in a small lazy chunk. Fetch it
 * while the page is idle, or as soon as the pointer or focus reaches the Menu
 * button, so the first open shows its full contents instead of a loading line.
 * Opening the menu signals navigation, so its destinations follow when idle.
 */
function warmKeybinds() {
  void preferences().then(({ warmControls }) => warmControls(), () => {});
}

function useWarmMenu(trigger: { current: HTMLButtonElement | null }) {
  useEffect(() => {
    const button = trigger.current;
    let warmed = false;
    const warm = () => {
      if (warmed) return;
      warmed = true;
      void preferences().catch(() => { warmed = false; });
    };
    let destinations = false;
    const warmDestinations = () => {
      if (destinations) return;
      destinations = true;
      // The keybind panel registers once the preferences chunk has evaluated.
      const all = () => void preferences().then(warmMenuChunks, () => { destinations = false; });
      if (typeof requestIdleCallback === "function") requestIdleCallback(all, { timeout: 1000 });
      else setTimeout(all, 300);
    };
    const controller = new AbortController();
    for (const type of ["pointerenter", "pointerdown", "focus"]) button?.addEventListener(type, warm, { passive: true, signal: controller.signal });
    button?.addEventListener("click", warmDestinations, { signal: controller.signal });
    const idle = typeof requestIdleCallback === "function" ? requestIdleCallback(warm, { timeout: 3000 }) : setTimeout(warm, 1500);
    return () => {
      controller.abort();
      if (typeof cancelIdleCallback === "function") cancelIdleCallback(idle as number);
      else clearTimeout(idle);
    };
  }, [trigger]);
}
