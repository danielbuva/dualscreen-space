import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { exportGameSave } from "../apps/game";
import { getLibrary } from "../library";
import { useLibrary } from "../library/useLibrary";
import { seatedGameId, whenGameIdle } from "../library/seated";
import { pendingShutdowns } from "../apps/game/shutdowns";

import type { InsertRequest } from "./Games";
import { DelayedStatus } from "./DelayedStatus";

function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The cartridge collection, outside the console. It is also the accessible
 * path: one tap inserts a card (the 3D view still animates it into the slot).
 */
export default function GameCards({ physical, open, children }: {
  physical: React.RefObject<InsertRequest | null>;
  open: boolean;
  children?: ReactNode;
}) {
  const lib = useLibrary();
  const [showControls, setShowControls] = useState(false);
  const [ControlsPanel, setControlsPanel] = useState<typeof import("./Controls").default>();
  const [controlsError, setControlsError] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  const [DataPanel, setDataPanel] = useState<typeof import("./DeviceData").default>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [persistenceDenied, setPersistenceDenied] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLInputElement>(null);
  const saveTarget = useRef<string | null>(null);
  const dataTrigger = useRef<HTMLButtonElement>(null);
  const backupReminder = useRef<HTMLParagraphElement>(null);
  const controlsTrigger = useRef<HTMLButtonElement>(null);
  const controlsDialog = useRef<HTMLDialogElement>(null);
  const controlsHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!open) {
      setShowControls(false);
      setDataOpen(false);
    }
  }, [open]);

  useLayoutEffect(() => {
    if (showControls && ControlsPanel) {
      controlsDialog.current?.showModal();
      controlsHeading.current?.focus();
    }
  }, [showControls, ControlsPanel]);

  useLayoutEffect(() => {
    if (persistenceDenied) backupReminder.current?.scrollIntoView({ block: "nearest" });
  }, [persistenceDenied]);

  const openControls = () => {
    setShowControls(true);
    if (ControlsPanel) return;
    setControlsError(false);
    void import("./Controls").then(
      ({ default: Panel }) => setControlsPanel(() => Panel),
      () => { setShowControls(false); setControlsError(true); },
    );
  };

  const openData = (trigger: HTMLButtonElement) => {
    dataTrigger.current = trigger;
    setDataOpen(true);
    if (DataPanel) return;
    void import("./DeviceData").then(
      ({ default: Panel }) => setDataPanel(() => Panel),
      () => { setDataOpen(false); setNotice("Couldn’t load device data. Reconnect and reload to try again."); },
    );
  };

  const returnToCards = () => {
    controlsDialog.current?.close();
    setShowControls(false);
    controlsTrigger.current?.focus();
  };

  const importFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    const { imported, failed } = await lib.importFiles(Array.from(files));
    setBusy(false);
    setNotice(failed.length ? `Imported ${imported}. Couldn't import: ${failed.join("; ")}` : `Imported ${imported} game${imported === 1 ? "" : "s"}.`);
  };

  // With the 3D shelf up, it owns the slot: it ejects any seated card (reporting the
  // eject) and seats the new one when its animation completes. Changing the slot here as
  // well would let the menu run a card the console isn't showing.
  const BUSY = "Wait for the card that's moving to settle.";
  const insert = (id: string) => {
    if (lib.insertedId === id) return;
    const shelf = physical.current;
    if (shelf) {
      if (!shelf.insert(id)) setNotice(BUSY);
      return;
    }
    if (lib.insertedId) void lib.unseat().then(() => lib.seat(id));
    else lib.seat(id);
  };

  const eject = () => {
    const shelf = physical.current;
    if (shelf) {
      if (!shelf.eject()) setNotice(BUSY);
      return;
    }
    void lib.unseat();
  };

  const exportSave = async (gameId: string, label: string) => {
    try {
      const blob = await exportGameSave(gameId);
      if (!blob) return setNotice("This game has no save yet.");
      download(blob, `${label.replace(/[^\w\- ]+/g, "").trim() || "save"}.sav`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Couldn't export that save.");
    }
  };

  const importSave = async (file: File | undefined) => {
    const gameId = saveTarget.current;
    if (!file || !gameId) return;
    try {
      // A seated card's game keeps its save in memory and would write it back over the import;
      // a just-ejected one may still be writing its final save.
      const imported = await whenGameIdle(gameId, () => seatedGameId(useLibrary.getState()),
        () => pendingShutdowns.get(gameId), () => getLibrary().importSave(gameId, file));
      setNotice(imported.ok ? "Save imported." : "Take the card out before importing its save.");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Couldn't import that save.");
    }
  };

  const persist = async () => {
    const ok = await getLibrary().requestPersistence();
    setPersistenceDenied(!ok);
    if (ok) setNotice("Your library is now kept even when the browser needs space.");
    void lib.refresh();
  };
  const usage = lib.usage;
  const backupNeeded = usage && !usage.persisted && (!usage.canRequestPersistence || persistenceDenied);

  return (
    <>
      {open && showControls && ControlsPanel && (
        <dialog ref={controlsDialog} className="games-panel controls-panel" aria-labelledby="controls-title"
          onKeyDown={e => { if (e.key === "Escape") e.stopPropagation(); }}
          onCancel={e => { e.preventDefault(); returnToCards(); }}>
          <div className="games-head">
            <h2 id="controls-title" ref={controlsHeading} tabIndex={-1}>Keybinds</h2>
            <button type="button" onClick={returnToCards}>Back to game cards</button>
          </div>
          <ControlsPanel />
        </dialog>
      )}
      {open && (
        <div className="games-panel" role="dialog" aria-label="Your game cards">
          <div className="games-head">
            <strong>Your game cards</strong>
            <button onClick={() => fileRef.current?.click()} disabled={busy} data-testid="games-import">
              {busy ? "Importing…" : "Import game…"}
            </button>
            <input ref={fileRef} type="file" accept=".nds,.gba,application/octet-stream" multiple hidden data-testid="games-file"
              onChange={(e) => { void importFiles(e.target.files); e.target.value = ""; }} />
            <input ref={saveRef} type="file" accept=".sav,.dsv,application/octet-stream" hidden data-testid="games-save-file"
              onChange={(e) => { void importSave(e.target.files?.[0]); e.target.value = ""; }} />
          </div>
          <p className="games-note">Import only game files (.nds or .gba) you have permission to use. Games and saves stay in this browser.</p>
          <button type="button" ref={controlsTrigger} onClick={openControls} aria-haspopup="dialog">Keybinds</button>{" "}
          <button type="button" onClick={(event) => openData(event.currentTarget)} aria-haspopup="dialog" disabled={dataOpen && !DataPanel}>Device data</button>
          {showControls && !ControlsPanel && <DelayedStatus>Loading keybinds…</DelayedStatus>}
          {controlsError && <p role="alert">Couldn’t load keybinds. Reconnect and reload to try again.</p>}
          {dataOpen && !DataPanel && <DelayedStatus className="games-notice">Loading device data…</DelayedStatus>}
          {dataOpen && DataPanel && <DataPanel close={() => { setDataOpen(false); dataTrigger.current?.focus(); }} />}
          {lib.error && <p className="games-error">{lib.error}</p>}
          {lib.saveError && (
            <p className="games-error" role="alert" data-testid="games-save-error">
              Your game couldn't be saved: {lib.saveError} Keep the console on, free up space, then the game saves again on its own. Export the save as a backup.
            </p>
          )}
          {notice && <p className="games-notice" role="status">{notice}</p>}
          {lib.cartridges.length === 0 && lib.loaded && (
            <p className="games-empty">No cards yet.</p>
          )}
          <ul>
            {lib.cartridges.map((c) => {
              const inserted = lib.insertedId === c.id;
              return (
                <li key={c.id} data-testid="games-card" className={inserted ? "inserted" : ""}>
                  <span className="games-swatch" style={{ background: c.labelColor }} />
                  {editing === c.id ? (
                    <input className="games-label-input" aria-label={`New name for ${c.label}`} defaultValue={c.label} autoFocus maxLength={40}
                      onBlur={(e) => { setEditing(null); void lib.rename(c.id, e.target.value); }}
                      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); e.stopPropagation(); }} />
                  ) : (
                    <button className="games-label" title="Rename" onClick={() => setEditing(c.id)}>{c.label}</button>
                  )}
                  {inserted ? (
                    <button onClick={eject} data-testid="games-eject">Eject</button>
                  ) : (
                    <button onClick={() => insert(c.id)} data-testid="games-insert">Insert</button>
                  )}
                  <details className="games-more" onBlur={({ currentTarget, relatedTarget }) => {
                    // A pointer action or native file picker may blur without moving focus to another control.
                    if (relatedTarget && !currentTarget.contains(relatedTarget)) currentTarget.open = false;
                  }}>
                    <summary aria-label="More">⋯</summary>
                    <div>
                      <button onClick={() => void exportSave(c.gameId, c.label)}>Export save</button>
                      <button onClick={() => { saveTarget.current = c.gameId; saveRef.current?.click(); }}>Import save…</button>
                      <button onClick={() => { if (confirm(`Remove "${c.label}"? Its save stays on this device unless you remove every card for this game.`)) void lib.remove(c.id); }}>Remove card</button>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
          {usage && (usage.quotaBytes !== null || usage.usedBytes > 0 || usage.persisted || usage.canRequestPersistence) && (
            <p className="games-usage">
              {(usage.quotaBytes !== null || usage.usedBytes > 0) &&
                <>Using {fmtBytes(usage.usedBytes)}{usage.quotaBytes ? ` of ${fmtBytes(usage.quotaBytes)}` : ""}.{" "}</>}
              {usage.persisted ? "Kept by the browser." : usage.canRequestPersistence && (
                <>{!backupNeeded && "The browser may clear this when it needs space. "}
                  <button className="games-link" onClick={() => void persist()}>Keep my library</button></>
              )}
            </p>
          )}
          {backupNeeded && <p className="games-note" ref={backupReminder}>
            <span role="status">Your browser can clear console data. Keep a backup to restore it.</span>{" "}
            <button type="button" onClick={(event) => openData(event.currentTarget)} aria-haspopup="dialog"
              disabled={dataOpen && !DataPanel}>Back up device data</button>
          </p>}
          {children}
        </div>
      )}
    </>
  );
}
