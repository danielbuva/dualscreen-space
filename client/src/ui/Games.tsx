import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HOME_SCREEN_HINT_KEY } from "../device/keys";
import { useLibrary } from "../library/useLibrary";
import { chunk } from "./chunk";
import { MenuBranch } from "./MenuSurface";
import { DelayedStatus } from "./DelayedStatus";

const gameCards = chunk(() => import("./GameCards"), { menu: true });
const homebrew = chunk(() => import("./HomebrewCatalog"), { menu: true });
const LazyHomebrewCatalog = lazy(() => homebrew.load().catch(() => ({
  default: () => <p className="games-note" role="alert">Couldn’t load free homebrew. Reconnect and reload.</p>,
})));

/** Render the warmed catalog directly; React.lazy would suspend for one retry even when it is ready. */
function HomebrewCatalog() {
  const Loaded = homebrew.loaded?.default;
  return Loaded ? <Loaded /> : <LazyHomebrewCatalog />;
}

export interface InsertRequest {
  /** In 3D, play the physical insert animation; resolves through the shelf's onInsert. */
  insert(cartridgeId: string): boolean;
  eject(): boolean;
}

function canShowHomeScreenHint() {
  const { userAgent, maxTouchPoints, standalone } = navigator as Navigator & { standalone?: boolean };
  // iPad Safari can use the desktop macOS user agent on a multitouch device.
  return standalone === false && (/iPhone|iPad|iPod/.test(userAgent) ||
    (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) &&
    /Version\/[\d.]+(?: Mobile\/\w+)? Safari\/[\d.]+$/.test(userAgent) && !matchMedia("(display-mode: standalone)").matches;
}

export function Games({ physical }: { physical: React.RefObject<InsertRequest | null> }) {
  const lib = useLibrary();
  const [Cards, setCards] = useState(() => gameCards.loaded?.default);
  const [failed, setFailed] = useState(false);
  const [homeScreenHint, setHomeScreenHint] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!lib.loaded) void lib.refresh();
  }, [lib]);

  useEffect(() => {
    if (!canShowHomeScreenHint()) return;
    const timer = setTimeout(() => {
      if (document.hidden) return;
      try {
        if (localStorage.getItem(HOME_SCREEN_HINT_KEY)) return;
        localStorage.setItem(HOME_SCREEN_HINT_KEY, "1");
        setHomeScreenHint(true);
      } catch { /* When the one-time flag cannot be stored, avoid repeated tips. */ }
    }, 2_500);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!homeScreenHint) return;
    function dismissOutside(event: MouseEvent) {
      if (event.detail && event.target instanceof Element && !event.target.closest(".home-screen-tip, dialog"))
        setHomeScreenHint(false);
    }
    document.addEventListener("click", dismissOutside);
    return () => document.removeEventListener("click", dismissOutside);
  }, [homeScreenHint]);

  function dismissFlyout() {
    setHomeScreenHint(false);
    const button = trigger.current;
    if (button?.closest("[hidden], [inert]")) document.querySelector<HTMLButtonElement>(".menu-toggle")?.focus();
    else button?.focus();
  }

  const showCards = () => {
    setHomeScreenHint(false);
    const ready = gameCards.loaded?.default;
    if (!Cards && ready) setCards(() => ready);
    else if (!Cards) {
      setFailed(false);
      void gameCards.load().then(({ default: Panel }) => setCards(() => Panel), () => setFailed(true));
    }
  };

  return <>
    <MenuBranch route="games" className="games" onEnter={showCards} button={{
      ref: trigger, className: "games-chip", "data-testid": "games-chip", children: <>
        Games{lib.cartridges.length ? ` · ${lib.cartridges.length}` : ""}
        {lib.saveError && <span className="games-alert" aria-label="Save problem"> ⚠</span>}
      </>,
    }}>
      {(open) => Cards ? <Cards physical={physical} open={open}>
        <Suspense fallback={<DelayedStatus className="games-note">Loading free homebrew…</DelayedStatus>}>
          <HomebrewCatalog />
        </Suspense>
      </Cards> : open && (
        <div className="games-panel" role="dialog" aria-label="Your game cards">
          {failed ? <p role="alert">Couldn’t load your game cards. <button onClick={showCards}>Retry</button></p> :
            <DelayedStatus>Loading game cards…</DelayedStatus>}
        </div>
      )}
    </MenuBranch>
    {homeScreenHint && createPortal(<div className="games-panel home-screen-tip" role="dialog" aria-label="Home Screen tip"
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        dismissFlyout();
      }}>
      <p className="games-note">Add to Home Screen to keep your console saved</p>
      <p className="games-note">In Safari, open Share and choose Add to Home Screen.</p>
      <button type="button" onClick={dismissFlyout}>Dismiss tip</button>
    </div>, document.body)}
  </>;
}
