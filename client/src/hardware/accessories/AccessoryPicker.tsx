import { useState } from "react";
import { chunk } from "../../ui/chunk";
import { MenuBranch } from "../../ui/MenuSurface";
import { DelayedStatus } from "../../ui/DelayedStatus";

const accessoryPanel = chunk(() => import("./AccessoryPanel"), { menu: true });

export function AccessoryPicker() {
  const [Panel, setPanel] = useState(() => accessoryPanel.loaded?.AccessoryPanel);
  const [loadError, setLoadError] = useState(false);

  function load() {
    if (Panel) return;
    const ready = accessoryPanel.loaded?.AccessoryPanel;
    if (ready) return setPanel(() => ready);
    setLoadError(false);
    void accessoryPanel.load().then(
      ({ AccessoryPanel }) => setPanel(() => AccessoryPanel),
      () => setLoadError(true),
    );
  }

  return <MenuBranch route="accessories" button={{ children: "Accessories" }} onEnter={load}>
    {(open) => open && (Panel ? <Panel /> : loadError
      ? <p role="alert">Couldn’t open Accessories. <button onClick={load}>Retry</button></p>
      : <DelayedStatus>Loading accessories…</DelayedStatus>)}
  </MenuBranch>;
}
