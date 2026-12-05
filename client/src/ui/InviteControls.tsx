import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ROOM_NAMES } from "@dualscreen/shared";
import { currentNet, currentSessionCode, readRoomInvitation, setSessionCode } from "../apps/picturechat/session";
import { system } from "../os/System";

type InvitePanel = typeof import("./InvitePanel").default;
const subscribeToConsole = (listener: () => void) => system.subscribe(listener);

export function InviteControls({ openLid, menuButton }: { openLid(): void; menuButton: RefObject<HTMLButtonElement | null> }) {
  // Read a complete invitation before assigning a new private session to a bare URL.
  const [incoming, setIncoming] = useState(readRoomInvitation);
  const [code, setCode] = useState(currentSessionCode);
  const [revealCode, setRevealCode] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [Panel, setPanel] = useState<InvitePanel>();
  const [open, setOpen] = useState(incoming !== null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const net = useSyncExternalStore(subscribeToConsole, currentNet);
  const subscribeToRoom = useCallback((listener: () => void) => net?.on(listener) ?? (() => {}), [net]);
  const soloRoom = useSyncExternalStore(subscribeToRoom, () =>
    net?.status === "online" && net.room !== null && net.members.length === 1 && net.members[0].id === net.me?.id
      ? ROOM_NAMES[net.room] : null);

  const loadPanel = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const { default: Loaded } = await import("./InvitePanel");
      setPanel(() => Loaded);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (incoming) void loadPanel(); }, [incoming, loadPanel]);

  function close() {
    if (incoming) setSessionCode(code);
    setIncoming(null);
    setOpen(false);
    requestAnimationFrame(() => (menuButton.current?.getAttribute("aria-expanded") === "true" ? trigger : menuButton).current?.focus());
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyStatus("Code copied.");
    } catch {
      setCopyStatus("Couldn’t copy the code.");
    }
  }

  return (
    <>
      <div className="session" data-solo={soloRoom !== null || undefined}>
        <p className="session-code" title="Private session — only people with the link or code can join">
          <span aria-hidden="true">🔒</span><span className="session-label">Private session</span>
          {revealCode && <b data-testid="session-code">{code}</b>}
          <span className="session-copy-status" role="status">{copyStatus}</span>
        </p>
        <div className="session-actions">
          <button type="button" onClick={() => void copyCode()}>Copy session code</button>
          <button type="button" aria-label="Show private session code" aria-pressed={revealCode}
            onClick={() => setRevealCode(visible => !visible)}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor">
              <path d="M1 8s2.5-4 7-4 7 4 7 4-2.5 4-7 4-7-4-7-4Z" />
              <circle cx="8" cy="8" r="1.5" />
              {revealCode && <path d="M2 2l12 12" />}
            </svg>
          </button>
        </div>
        <button ref={trigger} type="button" aria-haspopup="dialog" aria-disabled={loading} onClick={(event) => {
          if (loading) return;
          event.currentTarget.focus({ preventScroll: true });
          setOpen(true);
          if (!Panel) void loadPanel();
        }}>{loading ? "Opening…" : soloRoom ? `Invite to Room ${soloRoom}` : "Invite a friend"}</button>
        {failed && <span role="alert">Invitations unavailable. Try again.</span>}
      </div>
      {open && Panel && createPortal(<Panel code={code} incoming={incoming} onSession={(next) => {
        setCode(next);
        setRevealCode(false);
        setCopyStatus("");
      }} onClose={close} openLid={openLid} />, document.body)}
    </>
  );
}
