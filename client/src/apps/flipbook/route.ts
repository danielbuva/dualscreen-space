import { system } from "../../os/System";
import { ScreenChange, type App } from "../../os/types";
import { drawText } from "../../screens/font";
import { panel } from "../../os/ui/draw";
import { inRect } from "../../os/ui/nav";
import { FLIPBOOK_COLOR } from "./icon";

const BACK = { x: 12, y: 158, w: 56, h: 24 };

/**
 * The menu route for Flipbook. Only this shim ships in the startup bundle:
 * the app, its API adapter and the player load when the icon is opened, and
 * nothing is fetched from the community service before then.
 */
export function registerFlipbookRoute() {
  if (system.hasApp("flipbook")) return;
  system.register("flipbook", (model) => {
    let app: App | undefined;
    let stopped = false;
    let failed = false;
    let dirty = true;
    let pressed = false;
    return {
      id: "flipbook",
      start(ctx) {
        void Promise.all([import("./FlipbookApp"), devSource()]).then(([{ FlipbookApp }, source]) => {
          if (stopped) return;
          app = new FlipbookApp(model, { source });
          app.start(ctx);
        }, () => { failed = true; dirty = true; });
      },
      stop() { stopped = true; app?.stop(); },
      setModel(next) { model = next; app?.setModel?.(next); },
      frame(dt, now) {
        if (app) return app.frame(dt, now);
        if (!dirty) return false;
        dirty = false;
        drawLoading(failed);
        return ScreenChange.Both;
      },
      touch(e) {
        if (app) return app.touch(e);
        const inside = inRect(BACK, e.x, e.y);
        if (e.phase === "down") pressed = inside;
        else if (e.phase === "up" && pressed && inside) system.transition("menu");
        else if (e.phase === "cancel" || !inside) pressed = false;
      },
      cancelTouch() { pressed = false; app?.cancelTouch?.(); },
      button(b, down, cancelled) {
        if (app) app.button(b, down, cancelled);
        else if (down && b === "B") system.transition("menu");
      },
      text(ch, modifiers) { app?.text?.(ch, modifiers); },
      wantsText() { return !!app?.wantsText?.(); },
    };
  });
}

/** In development only, `?flipbook=fixture` swaps the network for the local test fixture. */
async function devSource() {
  if (!import.meta.env.DEV) return undefined;
  const mode = new URLSearchParams(location.search).get("flipbook");
  if (mode !== "fixture" && mode !== "fixture-auth") return undefined;
  return (await import("./devFixture")).fixtureSource(mode);
}

function drawLoading(failed: boolean) {
  const { top, bottom } = system.screens;
  top.clear("#fffaf0");
  bottom.clear("#fffaf0");
  top.ctx.fillStyle = FLIPBOOK_COLOR;
  top.ctx.fillRect(0, 0, 256, 16);
  drawText(top.ctx, "Flipbook", 8, 2, "#ffffff");
  drawText(bottom.ctx, failed ? "Flipbook couldn't load. Try again." : "Opening Flipbook…", 16, 84, "#40302a");
  panel(bottom.ctx, BACK.x, BACK.y, BACK.w, BACK.h, 4, "#ffffff", "#c9a982");
  drawText(bottom.ctx, "Back", BACK.x + 16, BACK.y + 5, "#40302a");
}
