import { useEffect, useState } from "react";
import { useStore, type FlatLayout } from "../store/profile";
import { useThemeMode, type Appearance } from "./theme";
import { moveRadio } from "./moveRadio";
import "./panelMotion";
import { chunk } from "./chunk";
import { DelayedStatus } from "./DelayedStatus";

// Keybinds code stays out of the menu-wide warm-up: it loads when Keybinds is pointed at, focused or opened.
const controlsPanel = chunk(() => import("./Controls"));
export function warmControls() {
  void controlsPanel.load().catch(() => {});
}

export { ConsoleChoices } from "./ShellSwatches";

const FLAT_CHOICES: ReadonlyArray<readonly [FlatLayout, string]> = [
  ["auto", "Follow orientation"],
  ["stacked", "Stacked"],
  ["horizontal", "Side by side"],
  ["single", "Single screen"],
];
const APPEARANCES = [
  "system",
  "light",
  "dark",
] as const satisfies readonly Appearance[];

export function FlatLayoutMenu() {
  const flatLayout = useStore((s) => s.flatLayout);
  const setFlatLayout = useStore((s) => s.setFlatLayout);
  const flatSwap = useStore((s) => s.flatSwap);
  const setFlatSwap = useStore((s) => s.setFlatSwap);
  return (
    <div className="menu-section" role="group" aria-label="Flat screen layout">
      <div className="console-models layout-choices">
        {FLAT_CHOICES.map(([id, label]) => (
          <button
            type="button"
            key={id}
            data-layout={id}
            aria-pressed={flatLayout === id}
            onClick={() => setFlatLayout(id)}
          >
            <span className="layout-miniature" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>
      <button type="button" onClick={() => setFlatSwap(!flatSwap)}>
        {flatLayout === "single"
          ? flatSwap
            ? "Show touch screen"
            : "Show top screen"
          : "Swap screen positions"}
      </button>
    </div>
  );
}

export function ThemeMenu() {
  const appearance = useStore((s) => s.appearance);
  const setAppearance = useStore((s) => s.setAppearance);
  const oled = useStore((s) => s.oled);
  const setOled = useStore((s) => s.setOled);
  const themeMode = useThemeMode();
  return (
    <div className="menu-section menu-theme">
      <span
        className="appearance"
        role="radiogroup"
        aria-label="Appearance"
        onKeyDown={(e) => {
          const next = moveRadio(
            e,
            APPEARANCES.indexOf(appearance),
            APPEARANCES.length,
          );
          if (next !== undefined) setAppearance(APPEARANCES[next]);
        }}
      >
        {APPEARANCES.map((a) => (
          <button
            key={a}
            type="button"
            role="radio"
            aria-checked={appearance === a}
            tabIndex={appearance === a ? 0 : -1}
            className={appearance === a ? "on" : ""}
            onClick={() => setAppearance(a)}
            data-testid={`appearance-${a}`}
            title={
              a === "system"
                ? "Follow your device's light or dark setting"
                : `Always ${a}`
            }
          >
            {a === "system" ? "System" : a === "light" ? "Light" : "Dark"}
          </button>
        ))}
      </span>
      <button
        className={`oled${oled ? " on" : ""}`}
        aria-pressed={oled}
        onClick={() => setOled(!oled)}
        data-testid="appearance-oled"
        disabled={themeMode === "light"}
        title={
          themeMode === "light"
            ? "OLED applies in dark mode"
            : "True black around the console, so OLED pixels switch off"
        }
      >
        OLED
      </button>
    </div>
  );
}

export function ControlsMenu() {
  const [Controls, setControls] = useState(() => controlsPanel.loaded?.default);
  const [failed, setFailed] = useState(false);

  function load() {
    if (controlsPanel.loaded) return;
    setFailed(false);
    void controlsPanel.load().then(
      ({ default: Panel }) => setControls(() => Panel),
      () => setFailed(true),
    );
  }

  useEffect(load, []);
  return <section id="menu-controls" aria-label="Keybinds">
    {Controls ? <Controls /> : failed
      ? <p role="alert">Couldn’t open keybinds. <button onClick={load}>Retry</button></p>
      : <DelayedStatus>Loading keybinds…</DelayedStatus>}
  </section>;
}
