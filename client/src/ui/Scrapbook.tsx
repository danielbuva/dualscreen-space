import { useState } from "react";
import { PictureChatApp, type ScrapbookSelection } from "../apps/picturechat/PictureChatApp";
import { system } from "../os/System";
import { chunk } from "./chunk";
import { MenuBranch } from "./MenuSurface";
import { DelayedStatus } from "./DelayedStatus";

const scrapbookPanel = chunk(() => import("./ScrapbookPanel"), { menu: true });

export function Scrapbook() {
  const [Panel, setPanel] = useState(() => scrapbookPanel.loaded?.ScrapbookPanel);
  const [selection, setSelection] = useState<ScrapbookSelection>({});
  const [failed, setFailed] = useState(false);

  function show() {
    // Freeze the choices at entry, even if the transcript advances in the background.
    const app = system.activeApp;
    setSelection(system.awake && app instanceof PictureChatApp ? app.scrapbookSelection() : {});
    if (Panel) return;
    const ready = scrapbookPanel.loaded?.ScrapbookPanel;
    if (ready) return setPanel(() => ready);
    setFailed(false);
    void scrapbookPanel.load().then(
      ({ ScrapbookPanel }) => setPanel(() => ScrapbookPanel),
      () => setFailed(true),
    );
  }

  return <MenuBranch route="scrapbook" className="scrapbook" button={{ className: "scrapbook-chip", children: "Scrapbook" }} onEnter={show}>
    {(open, back) => open && (Panel ? <Panel selection={selection} open={open} onClose={back} /> : failed
      ? <p role="alert">Couldn’t open the scrapbook. <button onClick={show}>Retry</button></p>
      : <DelayedStatus>Loading scrapbook…</DelayedStatus>)}
  </MenuBranch>;
}
