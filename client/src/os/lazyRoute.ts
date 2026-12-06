import { system } from "./System";
import { ScreenChange, type App } from "./types";
import type { ConsoleModel } from "../store/profile";
import { drawText } from "../screens/font";
import { panel } from "./ui/draw";
import { inRect } from "./ui/nav";

const BACK = { x: 12, y: 158, w: 56, h: 24 };

export interface LoadingLook {
  name: string;
  /** Top-screen heading, when it differs from the name. */
  title?: string;
  /** Colours; a warm paper card when left out. */
  top?: string;
  bottom?: string;
  ink?: string;
  edge?: string;
}

/**
 * Register a menu destination whose app loads on first open. Only this shim
 * is in the startup bundle; it shows a short loading card with a Back button
 * until the app's chunk arrives, then hands every call to the app.
 */
export function registerLazyRoute(id: string, load: (model: ConsoleModel) => Promise<App>, {
  name, title = name, top: topColor = "#fffaf0", bottom: bottomColor = topColor, ink = "#40302a", edge = "#c9a982",
}: LoadingLook) {
  if (system.hasApp(id)) return;
  system.register(id, (model) => {
    let app: App | undefined;
    let stopped = false;
    let failed = false;
    let dirty = true;
    let pressed = false;
    return {
      id,
      start(ctx) {
        void load(model).then((loaded) => {
          if (stopped) return;
          app = loaded;
          app.start(ctx);
        }, () => { failed = true; dirty = true; });
      },
      stop() { stopped = true; app?.stop(); },
      setModel(next) { model = next; app?.setModel?.(next); },
      frame(dt, now) {
        if (app) return app.frame(dt, now);
        if (!dirty) return false;
        dirty = false;
        const { top, bottom } = system.screens;
        top.clear(topColor);
        bottom.clear(bottomColor);
        drawText(top.ctx, title, 16, 18, ink);
        drawText(bottom.ctx, failed ? `${name} couldn't load. Try again.` : `Opening ${name}…`, 16, 84, ink);
        panel(bottom.ctx, BACK.x, BACK.y, BACK.w, BACK.h, 6, "#ffffff", edge);
        drawText(bottom.ctx, "Back", BACK.x + 16, BACK.y + 5, ink);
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
