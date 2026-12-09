import { isDSiModel, ScreenChange, type App, type AppContext, type Button, type TouchEvent } from "../types";
import { drawText, measure } from "../../screens/font";
import { FAVORITE_COLORS, SCREEN_H, SCREEN_W } from "@dualscreen/shared";
import { CHAT_NAME } from "../../brand";
import { useStore, type ConsoleModel } from "../../store/profile";
import { system } from "../System";
import { prepareDownloadedLaunch, registerShopRoutes } from "../../apps/shop/routes";
import { warmGameLaunch } from "../../apps/game";
import { shopIcon, SHOP_COLOR } from "../../apps/shop/icon";
import { flipbookIcon, FLIPBOOK_COLOR, FLIPBOOK_NAME } from "../../apps/flipbook/icon";
import { registerFlipbookRoute } from "../../apps/flipbook/route";
import { duration, Tween } from "../../motion/tokens";
import { DSiMenuApp } from "./DSiMenuApp";
import { pad2 } from "../time";
import { MenuAlarm } from "../ui/menuAlarm";
import { inRect, spatialNext, type Dir, type Rect } from "../ui/nav";
import { currentFirmwareDraw, firmwareDraw } from "../ui/loadFirmwareDraw";
import {
  fitLabel,
  focusRing,
  gridBg,
  iconAlarm,
  iconBattery,
  iconBrightness,
  iconCard,
  iconChat,
  iconPak,
  iconSettings,
  iconWaves,
  mix,
  onColor,
  panel,
  rrectFill,
  textCenter,
} from "../ui/draw";

/**
 * DS / DS Lite system menu.
 *
 * Top screen: top bar (nickname · time · date · battery), analog clock and
 * month calendar. Bottom screen: the firmware's button layout — DS Card slot,
 * PictureChat, wireless search, legacy cartridge slot, and the small brightness /
 * settings / alarm buttons. Empty slots show the firmware's "no card" state;
 * nothing pretends to be software we do not have.
 */

type ItemId = "card" | "picturechat" | "download" | "gba" | "brightness" | "settings" | "alarm" | "shop" | "flipbook";

interface Item {
  id: ItemId;
  rect: Rect;
}

const ITEMS: Item[] = [
  { id: "card", rect: { x: 20, y: 8, w: 216, h: 44 } },
  { id: "picturechat", rect: { x: 20, y: 58, w: 104, h: 60 } },
  { id: "download", rect: { x: 132, y: 58, w: 104, h: 60 } },
  { id: "gba", rect: { x: 20, y: 124, w: 216, h: 38 } },
  { id: "brightness", rect: { x: 8, y: 167, w: 22, h: 22 } },
  { id: "settings", rect: { x: 117, y: 167, w: 22, h: 22 } },
  { id: "alarm", rect: { x: 226, y: 167, w: 22, h: 22 } },
  { id: "shop", rect: { x: 154, y: 167, w: 58, h: 22 } },
  { id: "flipbook", rect: { x: 36, y: 167, w: 75, h: 22 } },
];
const ITEM_RECTS = ITEMS.map((item) => item.rect);

const LAUNCH: Partial<Record<ItemId, string>> = {
  picturechat: "picturechat",
  download: "download",
  settings: "settings",
  alarm: "alarm",
  shop: "shop",
  flipbook: "flipbook",
};

/** Selection persists across visits, like the firmware remembering the cursor. */
let lastSel = 1;

const INK = "#303030";
const GREY_TEXT = "#9a9a9a";
const BORDER = "#a8a8a8";

export class MenuApp implements App {
  readonly menuStyle = "ds";
  readonly id = "menu";
  #ctx!: AppContext;
  #sel = lastSel;
  #pressed: number | null = null;
  #lastSecond = -1;
  #bottomDirty = true;
  #drawnNickname?: string;
  #drawnAccent?: string;
  #drawnCard?: typeof system.cartridge;
  #drawnLight?: number;
  #drawnAlarm?: ReturnType<typeof useStore.getState>["settings"]["alarm"];
  #time = 0;
  #cursor = new Tween(duration.quick);
  #cursorFrom = ITEMS[this.#sel].rect;
  #drawnCursor?: Rect;
  #alarm = new MenuAlarm();
  #drawnRing = 0;

  start(ctx: AppContext) {
    this.#ctx = ctx;
    firmwareDraw(() => { this.#lastSecond = -1; });

  }
  stop() {
    lastSel = this.#sel;
  }

  menuSelection() {
    const id = ITEMS[this.#sel]?.id;
    return id === "card" && system.cartridge ? "game" : id;
  }

  restoreMenuSelection(id: string | undefined) {
    const index = ITEMS.findIndex((item) => item.id === (id === "game" ? "card" : id));
    if (index >= 0) {
      this.#sel = index;
      this.#cursorFrom = ITEMS[index].rect;
    }
  }

  frame(dt: number) {
    this.#time += dt * 1000;
    const now = system.now();
    const { profile, settings } = useStore.getState();
    const second = Math.floor(now.getTime() / 1000);
    const clockChanged = second !== this.#lastSecond;
    this.#lastSecond = second;
    const wasRinging = this.#alarm.ringing;
    if (this.#alarm.frame(settings.alarm, now, dt, system.awake)) this.#ctx.sound("alarm");
    if (!wasRinging && this.#alarm.ringing) this.cancelTouch();
    const accent = FAVORITE_COLORS[profile.color] ?? FAVORITE_COLORS[0];
    const themeChanged = this.#drawnAccent !== accent;
    let changed = ScreenChange.None;
    if (clockChanged || themeChanged || this.#drawnNickname !== profile.nickname) {
      this.#renderTop(now, accent);
      this.#drawnNickname = profile.nickname;
      changed |= ScreenChange.Top;
    }
    const focus = this.#cursorRect();
    const prev = this.#drawnCursor;
    const ring = this.#alarm.ringing ? 1 + Number(this.#alarm.pulse) : 0;
    const light = system.displayedModel === "phat" ? (system.brightness ? 3 : -1) : system.brightness;
    if (this.#bottomDirty || themeChanged || this.#drawnCard !== system.cartridge || this.#drawnLight !== light ||
      this.#drawnAlarm !== settings.alarm || this.#drawnRing !== ring || !prev ||
      focus.x !== prev.x || focus.y !== prev.y || focus.w !== prev.w || focus.h !== prev.h) {
      this.#renderBottom(accent, focus, light, ring);
      this.#bottomDirty = false;
      this.#drawnCard = system.cartridge;
      this.#drawnLight = light;
      this.#drawnAlarm = settings.alarm;
      this.#drawnRing = ring;
      this.#drawnCursor = focus;
      changed |= ScreenChange.Bottom;
    }
    this.#drawnAccent = accent;
    return changed;
  }

  // ---- top screen ---------------------------------------------------------

  #renderTop(now: Date, accent: string) {
    const top = this.#ctx.screens.top;
    const t = top.ctx;
    const p = useStore.getState().profile;
    gridBg(t, SCREEN_W, SCREEN_H);

    // Top bar in the favourite colour.
    const fg = onColor(accent);
    t.fillStyle = accent;
    t.fillRect(0, 0, SCREEN_W, 15);
    t.fillStyle = mix(accent, "#000000", 0.25);
    t.fillRect(0, 15, SCREEN_W, 1);
    drawText(t, p.nickname, 4, 2, fg);
    const colon = now.getSeconds() % 2 === 0 ? ":" : " ";
    const date = `${pad2(now.getMonth() + 1)}/${pad2(now.getDate())}`;
    // Fixed columns so the blinking colon never shifts the text.
    drawText(t, pad2(now.getHours()), 150, 2, fg);
    drawText(t, colon, 150 + measure("00") + 1, 2, fg);
    drawText(t, pad2(now.getMinutes()), 150 + measure("00") + 5, 2, fg);
    drawText(t, date, 190, 2, fg);
    iconBattery(t, 234, 4, fg, 1);

    currentFirmwareDraw()?.drawMenuInfo(t, now, accent);
  }

  // ---- bottom screen ------------------------------------------------------

  #cursorRect(): Rect {
    const to = ITEMS[this.#sel].rect;
    if (this.#cursor.done(this.#time)) return to;
    const k = this.#cursor.value(this.#time);
    const from = this.#cursorFrom;
    return {
      x: Math.round(from.x + (to.x - from.x) * k),
      y: Math.round(from.y + (to.y - from.y) * k),
      w: Math.round(from.w + (to.w - from.w) * k),
      h: Math.round(from.h + (to.h - from.h) * k),
    };
  }

  #renderBottom(accent: string, focus: Rect, light: number, ring: number) {
    const b = this.#ctx.screens.bottom.ctx;
    gridBg(b, SCREEN_W, SCREEN_H);

    ITEMS.forEach((it, i) => {
      const r = it.rect;
      const down = this.#pressed === i;
      const small = r.w < 30;
      const fill = down ? mix(accent, "#ffffff", 0.75) : "#fdfdfd";
      // Soft drop shadow, then the rounded button.
      rrectFill(b, r.x + 1, r.y + 2, r.w, r.h, small ? 4 : 6, "#dedede");
      if (down) {
        b.save();
        b.translate(0, 1);
      }
      panel(b, r.x, r.y, r.w, r.h, small ? 4 : 6, fill, BORDER);
      this.#drawItem(b, it, accent, light);
      if (down) b.restore();
    });

    focusRing(b, focus.x - 1, focus.y - 1, focus.w + 2, focus.h + 2, mix(accent, "#303030", 0.2));
    if (ring) this.#drawAlarmBanner(b, accent, ring - 1);
  }

  #drawItem(b: CanvasRenderingContext2D, it: Item, accent: string, light: number) {
    const r = it.rect;
    const cx = r.x + r.w / 2;
    switch (it.id) {
      case "card": {
        const card = system.cartridge;
        if (card) {
          iconCard(b, r.x + 12, r.y + 14, accent);
          textCenter(b, fitLabel(card.label, r.w - 48), cx + 10, r.y + 16, INK);
        } else {
          iconCard(b, r.x + 12, r.y + 14, "#b0b0b0");
          textCenter(b, "No game card inserted.", cx + 10, r.y + 16, GREY_TEXT);
        }
        break;
      }
      case "gba":
        iconPak(b, r.x + 10, r.y + 10, "#b0b0b0");
        textCenter(b, "No legacy cartridge inserted.", cx + 10, r.y + 13, GREY_TEXT);
        break;
      case "picturechat":
        iconChat(b, cx - 9, r.y + 9, accent);
        textCenter(b, CHAT_NAME, cx, r.y + 38, INK);
        break;
      case "download":
        iconWaves(b, cx - 9, r.y + 9, accent);
        textCenter(b, "Wireless Search", cx, r.y + 38, INK);
        break;
      case "brightness":
        iconBrightness(b, r.x + 3, r.y + 3, "#e0a000", light);
        break;
      case "settings":
        iconSettings(b, r.x + 3, r.y + 2, "#707070");
        break;
      case "alarm":
        iconAlarm(b, r.x + 3, r.y + 2, "#707070", useStore.getState().settings.alarm.enabled);
        break;
      case "shop":
        shopIcon(b, r.x + 5, r.y + 2, SHOP_COLOR);
        drawText(b, "Shop", r.x + 29, r.y + 5, INK);
        break;
      case "flipbook":
        flipbookIcon(b, r.x + 4, r.y + 2, FLIPBOOK_COLOR);
        drawText(b, FLIPBOOK_NAME, r.x + 26, r.y + 5, INK);
        break;
    }
  }

  #drawAlarmBanner(b: CanvasRenderingContext2D, accent: string, shake: number) {
    panel(b, 48, 60, 160, 64, 6, "#ffffff", accent, 2);
    iconAlarm(b, 120 + shake, 68, accent, true);
    const a = useStore.getState().settings.alarm;
    textCenter(b, `Alarm  ${pad2(a.hour)}:${pad2(a.minute)}`, 128, 88, INK);
    textCenter(b, "Touch the screen to stop.", 128, 104, GREY_TEXT);
  }

  // ---- input --------------------------------------------------------------

  #stopAlarm() {
    if (!this.#alarm.dismiss()) return false;
    this.#ctx.sound("close");
    return true;
  }

  touch(e: TouchEvent) {
    if (e.phase === "cancel") return this.cancelTouch();
    if (e.phase === "down" && this.#stopAlarm()) return;
    if (this.#alarm.ringing) return;
    const idx = ITEMS.findIndex((it) => inRect(it.rect, e.x, e.y));
    if (e.phase === "down") {
      this.#pressed = idx >= 0 ? idx : null;
      if (idx >= 0) {
        this.#bottomDirty = true;
        if (this.#sel === idx) this.#ctx.sound("tap");
        else this.#select(idx);
      }
    } else if (e.phase === "move") {
      if (this.#pressed !== null && idx !== this.#pressed) this.cancelTouch();
    } else {
      const activate = this.#pressed !== null && idx === this.#pressed;
      this.cancelTouch();
      if (activate) this.#activate(idx);
    }
  }

  cancelTouch() {
    if (this.#pressed === null) return;
    this.#pressed = null;
    this.#bottomDirty = true;
  }

  #select(index: number) {
    if (index === this.#sel) return;
    this.#cursorFrom = this.#cursorRect();
    const next = ITEMS[index].rect;
    const sameRow = ITEMS[this.#sel].rect.y === next.y;
    this.#sel = index;
    this.#cursor.retarget(0, this.#time, 0);
    // Jump between rows of different shapes. Only neighboring tiles share a rail.
    this.#cursor.retarget(1, this.#time, sameRow && next.w > 30 ? duration.quick : 0);
    this.#ctx.sound("cursor");
  }

  button(b: Button, down: boolean) {
    if (!down) return;
    if (this.#stopAlarm()) return;
    if (b === "UP" || b === "DOWN" || b === "LEFT" || b === "RIGHT") {
      this.#select(spatialNext(ITEM_RECTS, this.#sel, b as Dir));
    } else if (b === "A") this.#activate(this.#sel);
  }

  #activate(i: number) {
    const it = ITEMS[i];
    if (it.id === "brightness") {
      system.cycleBrightness();
      this.#ctx.sound("brightness");
      return;
    }
    const target = it.id === "card" ? (system.cartridge && system.hasApp("game") ? "game" : undefined) : LAUNCH[it.id];
    if (!target) return; // empty slot: the firmware simply does nothing
    if (target === "game") {
      prepareDownloadedLaunch(this);
      warmGameLaunch();
    }
    lastSel = i;
    this.#ctx.sound("open");
    this.#ctx.transition(target);
  }
}

/** Resolve the current model on each launch of the shared menu route. */
export function createSystemMenu(model: ConsoleModel = useStore.getState().hardware.model): App {
  registerShopRoutes();
  registerFlipbookRoute();
  return isDSiModel(model) ? new DSiMenuApp() : new MenuApp();
}
