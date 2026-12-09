import { saveZoomSpeed, useZoomSpeed, ZOOM_SPEEDS } from "../hardware/zoomSpeed";
import { setRoom, useRoom } from "../environments/preference";
import { useEffect, useRef, useState } from "react";
import { OPTIONS, PRESETS, PROFILES, type Graphics, type Preset } from "../graphics/policy";
import { saveGraphics, useGraphics } from "../graphics/store";
import "./graphics.css";
import { chunk } from "./chunk";
import { DelayedStatus } from "./DelayedStatus";

const labels: Record<keyof Graphics, string> = {
  detail: "Model detail", shadows: "Shadows", dpr: "Pixel ratio limit", reflections: "Reflection resolution",
  anisotropy: "Texture anisotropy limit", antialias: "Antialiasing", fps: "Frame rate limit", physics: "Accessory physics",
};
function title(value: string) { return value.charAt(0).toUpperCase() + value.slice(1); }
function optionLabel(key: keyof Graphics, value: Graphics[keyof Graphics]) {
  if (key === "reflections") return `${value} px`;
  if (key === "fps") return `${value} fps`;
  if (key === "dpr" || key === "anisotropy") return `${value}×`;
  if (key === "shadows") return { dynamic: "Cached dynamic", contact: "Contact only", off: "Off" }[String(value)];
  if (key === "antialias") return value ? "On" : "Off";
  return title(String(value));
}

const environmentControls = chunk(() => import("../environments/EnvironmentControls"), { menu: true });

export default function GraphicsSettings({ open, close }: { open: boolean; close(): void }) {
  const [Controls, setControls] = useState(() => environmentControls.loaded?.default);
  const dismiss = useRef<HTMLButtonElement>(null);
  const [roomError, setRoomError] = useState(false);
  async function openEnvironments() {
    try {
      const { default: Panel } = await environmentControls.load();
      setControls(() => Panel);
      setRoomError(false);
    } catch { setRoomError(true); }
  }
  const { prefs, automatic } = useGraphics();
  const evenLighting = useRoom(state => state.evenLighting);
  const zoomSpeed = useZoomSpeed(state => state.speed);
  const profile = PROFILES[prefs.preset === "auto" ? automatic : prefs.preset];
  // A chunk that finished after the first render still has to reach state.
  useEffect(() => { if (!Controls) void openEnvironments(); }, []);
  useEffect(() => { if (open) dismiss.current?.focus(); }, [open]);
  return <section className="graphics-dialog shell-section with-header" role="dialog" aria-labelledby="graphics-title"
    data-state={open ? "open" : "closed"} inert={!open}>
    <header><h2 id="graphics-title">Graphics</h2><button ref={dismiss} data-controller-back type="button" onClick={close} aria-label="Close graphics settings">Close</button></header>
    <div className="section-body">
      <label>Preset <select value={prefs.preset} onChange={(event) => saveGraphics({ preset: event.target.value as Preset, overrides: {} })}>
        {PRESETS.map((preset) => <option key={preset} value={preset}>{title(preset)}</option>)}
      </select></label>
      {prefs.preset === "auto" && <p role="status">Auto is using {title(automatic)}.</p>}
      <div className="graphics-group">
        {Controls ? <Controls /> : roomError ? <p role="alert">Environment settings could not load. <button onClick={() => void openEnvironments()}>Retry</button></p> : <DelayedStatus>Loading…</DelayedStatus>}
        <label>Even lighting <input type="checkbox" checked={evenLighting}
          onChange={(event) => setRoom({ evenLighting: event.target.checked })} /></label>
      </div>
      <div className="graphics-group">
        {(Object.keys(OPTIONS) as (keyof Graphics)[]).map((key) => {
          const values: readonly Graphics[keyof Graphics][] = OPTIONS[key];
          const override = prefs.overrides[key];
          return <label key={key}>{labels[key]}<select value={override === undefined ? "" : String(override)} onChange={(event) => {
            const overrides = { ...prefs.overrides };
            const value = values.find((item) => String(item) === event.target.value);
            if (value === undefined) delete overrides[key];
            else Object.assign(overrides, { [key]: value });
            saveGraphics({ ...prefs, overrides });
          }}>
            <option value="">Preset ({optionLabel(key, profile[key])})</option>
            {values.map((value) => <option value={String(value)} key={String(value)}>{optionLabel(key, value)}</option>)}
          </select></label>;
        })}
        <label>Zoom speed <select value={zoomSpeed} onChange={(event) => saveZoomSpeed(Number(event.target.value))}>
          {ZOOM_SPEEDS.map(speed => <option value={speed} key={speed}>{Math.round(speed * 100)}%</option>)}
        </select></label>
        <p>Antialiasing takes effect the next time you open 3D view.</p>
      </div>
    </div>
  </section>;
}
