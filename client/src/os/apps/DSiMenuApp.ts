import { FAVORITE_COLORS, SCREEN_H, SCREEN_W } from "@dualscreen/shared";
import { CHAT_NAME } from "../../brand";
import { drawText } from "../../screens/font";
import { useStore, type SystemSettings } from "../../store/profile";
import { useLibrary } from "../../library/useLibrary";
import type { DownloadedTitle } from "../../library/types";
import { downloadedIcon, shopIcon, SHOP_COLOR } from "../../apps/shop/icon";
import { flipbookIcon, FLIPBOOK_COLOR, FLIPBOOK_NAME } from "../../apps/flipbook/icon";
import { cancelDownloadedLaunch, prepareDownloadedLaunch } from "../../apps/shop/routes";
import { warmGameLaunch } from "../../apps/game";
import { system } from "../System";
import { pad2 } from "../time";
import { MenuAlarm } from "../ui/menuAlarm";
import { ScreenChange, type App, type AppContext, type Button, type TouchEvent } from "../types";
import { duration, ease, prefersReducedMotion, Tween } from "../../motion/tokens";
import {
  ICON_SIZE, ROW, SLOT_COUNT, SLOT_STEP, slotRect, STRIP,
} from "../ui/dsiCarousel";
import { DSI_INK, dsiSilver } from "../ui/dsiDraw";
import { currentFirmwareDraw, firmwareDraw } from "../ui/loadFirmwareDraw";
import {
  arrowDown, fitLabel, gridBg, iconAlarm, iconBattery, iconCard, iconChat, iconSettings, mix, onColor, panel, textCenter,
} from "../ui/draw";
import { inRect } from "../ui/nav";

interface Entry {
  id: string;
  title: string;
  icon: (c: CanvasRenderingContext2D, x: number, y: number, color: string) => void;
  color: string;
  downloaded?: DownloadedTitle;
}

const BUILT_IN: readonly Entry[] = [
  { id: "picturechat", title: CHAT_NAME, icon: iconChat, color: "#486ab5" },
  { id: "settings", title: "System Settings", icon: iconSettings, color: "#435973" },
  { id: "shop", title: "Shop", icon: shopIcon, color: SHOP_COLOR },
  { id: "flipbook", title: FLIPBOOK_NAME, icon: flipbookIcon, color: FLIPBOOK_COLOR },
];

function appList(titles: readonly DownloadedTitle[]): readonly Entry[] {
  const card = system.cartridge;
  const entries = [...BUILT_IN, ...titles.map((title): Entry => ({
    id: `downloaded:${title.gameId}`, title: title.label, icon: downloadedIcon, color: "#685499", downloaded: title,
  }))];
  if (card && system.hasApp("game")) entries.unshift({ id: "game", title: card.label, icon: iconCard, color: "#5a6b7a" });
  return entries;
}

const START = { x: 96, y: 148, w: 64, h: 22 };
let lastSelection = 0;

interface Gesture {
  area: "row" | "strip" | "start";
  x: number;
  y: number;
  offset: number;
  hit: number | null;
  moved: boolean;
  inside: boolean;
  lastX: number;
  lastTime: number;
  velocity: number;
}

export class DSiMenuApp implements App {
  readonly menuStyle = "dsi";
  readonly id = "menu";
  #ctx!: AppContext;
  #selection = lastSelection;
  private offset = this.#selection * SLOT_STEP;
  #scroll = new Tween(duration.short, ease.out, this.offset);
  #gesture: Gesture | null = null;
  #time = 0;
  #zoom = 0;
  #alarm = new MenuAlarm();
  #alarmMinute = -1;
  #drawnNickname?: string;
  #drawnAccent?: string;
  #drawnAlarm?: SystemSettings["alarm"];
  #dirty = true;
  #drawnOffset = -1;
  #card = system.cartridge;
  #titles = useLibrary.getState().downloadedTitles;
  #entries = appList(this.#titles);

  get #slotCount() {
    return Math.max(SLOT_COUNT, this.#entries.length);
  }

  #clampOffset(offset: number) {
    return Math.max(0, Math.min((this.#slotCount - 1) * SLOT_STEP, offset));
  }

  #selectedSlot(offset: number) {
    return Math.round(this.#clampOffset(offset) / SLOT_STEP);
  }

  #hitSlot(x: number, y: number) {
    const index = this.#selectedSlot(this.offset + x - SCREEN_W / 2);
    return inRect(slotRect(index, this.offset), x, y) ? index : null;
  }

  start(ctx: AppContext) {
    this.#ctx = ctx;
    if (this.#selection >= this.#slotCount) this.restoreMenuSelection("shop");
    firmwareDraw(() => { this.#dirty = true; });
  }

  stop() {
    lastSelection = this.#selection;
  }

  menuSelection() {
    return this.#entries[this.#selection]?.id;
  }

  restoreMenuSelection(id: string | undefined) {
    const index = this.#entries.findIndex((item) => item.id === id);
    if (index >= 0) {
      this.#selection = index;
      this.offset = index * SLOT_STEP;
      this.#scroll.retarget(this.offset, this.#time, 0);
    }
  }

  transitionProgress(progress: number) {
    const zoom = prefersReducedMotion() ? 0 : Math.sqrt(progress);
    if (zoom === this.#zoom) return;
    this.#zoom = zoom;
    this.#dirty = true;
  }

  transitionCancelled() {
    cancelDownloadedLaunch(this);
  }

  frame(dt: number) {
    this.#time += dt * 1000;
    const cardChanged = this.#card !== system.cartridge;
    const titles = useLibrary.getState().downloadedTitles;
    const listChanged = cardChanged || titles !== this.#titles;
    if (listChanged) {
      const cardSwapped = this.#card?.cartridgeId !== system.cartridge?.cartridgeId;
      const selected = this.menuSelection();
      this.#card = system.cartridge;
      this.#titles = titles;
      this.#entries = appList(titles);
      if (cardSwapped) {
        this.#gesture = null;
        this.#selection = 0;
        this.#scroll.retarget(0, this.#time, 0);
      } else if (selected && this.#entries[this.#selection]?.id !== selected) {
        this.#gesture = null;
        this.restoreMenuSelection(this.#entries.some(({ id }) => id === selected) ? selected : "shop");
      }
    }
    if (!this.#gesture) this.offset = this.#scroll.value(this.#time);
    const now = system.now();
    const { profile, settings } = useStore.getState();
    const minute = Math.floor(now.getTime() / 60000);
    const minuteChanged = minute !== this.#alarmMinute;
    this.#alarmMinute = minute;
    const wasRinging = this.#alarm.ringing;
    if (this.#alarm.frame(settings.alarm, now, dt, system.awake)) this.#ctx.sound("alarm");
    if (!wasRinging && this.#alarm.ringing) this.cancelTouch();
    const accent = FAVORITE_COLORS[profile.color] ?? FAVORITE_COLORS[0];
    const alarm = this.#alarm.ringing ? settings.alarm : undefined;
    const pixel = Math.round(this.offset);
    const moved = pixel !== this.#drawnOffset;
    let changed = ScreenChange.None;
    if (listChanged || moved || minuteChanged || this.#drawnNickname !== profile.nickname) {
      this.#drawnNickname = profile.nickname;
      this.#drawTop(now, profile.nickname);
      changed |= ScreenChange.Top;
    }
    if (listChanged || moved || this.#dirty || this.#drawnAlarm !== alarm || this.#drawnAccent !== accent) {
      this.#dirty = false;
      this.#drawnAccent = accent;
      this.#drawnAlarm = alarm;
      this.#drawBottom(accent, alarm);
      changed |= ScreenChange.Bottom;
    }
    this.#drawnOffset = pixel;
    return changed || false;
  }

  #drawTop(now: Date, nickname: string) {
    const c = this.#ctx.screens.top.ctx;
    // A neutral field for the title, in place of a camera photo.
    gridBg(c, SCREEN_W, SCREEN_H, "#eff3f6", "#e8edf2", 8, 20);
    dsiSilver(c, 0, 0, SCREEN_W, 20);
    c.fillStyle = "#a9b5c0";
    c.fillRect(0, 19, SCREEN_W, 1);
    drawText(c, nickname, 8, 4, DSI_INK);
    textCenter(c, `${pad2(now.getMonth() + 1)}/${pad2(now.getDate())}`, 163, 4, DSI_INK);
    textCenter(c, `${pad2(now.getHours())}:${pad2(now.getMinutes())}`, 202, 4, DSI_INK);
    iconBattery(c, 232, 6, DSI_INK, 1);

    panel(c, 21, 114, 214, 48, 8, "#e0e7ee");
    panel(c, 21, 112, 214, 48, 8, "#ffffff", "#bac7d2");
    const position = this.offset / SLOT_STEP;
    const left = Math.floor(position);
    const blend = position - left;
    const current = this.#entries[left];
    const next = this.#entries[left + 1];
    if (current || next) {
      this.#drawTitle(c, current, 1 - blend, -Math.round(blend * 14));
      if (blend) this.#drawTitle(c, next, blend, Math.round((1 - blend) * 14));
    } else {
      this.#drawTitle(c, undefined, 1, 0);
    }
  }

  #drawTitle(c: CanvasRenderingContext2D, app: Entry | undefined, alpha: number, y: number) {
    c.save();
    c.globalAlpha = alpha;
    if (app) {
      app.icon(c, 37, 127 + y, app.color);
      drawText(c, fitLabel(app.title, 152), 68, 129 + y, DSI_INK);
    } else {
      textCenter(c, "Empty slot", SCREEN_W / 2, 129 + y, "#657584");
    }
    c.restore();
  }

  #drawBottom(accent: string, alarm?: SystemSettings["alarm"]) {
    const c = this.#ctx.screens.bottom.ctx;
    const focus = mix(accent, "#303948", 0.24);
    dsiSilver(c, 0, 0, SCREEN_W, SCREEN_H);
    panel(c, STRIP.x - 4, STRIP.y - 2, STRIP.w + 8, STRIP.h + 4, 8, "#f2f5f8", "#b1bdc8");
    const cell = STRIP.w / SLOT_COUNT;
    for (let i = 0; i < SLOT_COUNT; i++) {
      const x = Math.round(STRIP.x + i * cell);
      const slot = Math.round(i * (this.#slotCount - 1) / (SLOT_COUNT - 1));
      panel(c, x + 1, STRIP.y + 7, cell - 2, 10, 2, this.#entries[slot] ? "#9faebd" : "#dbe2e9");
    }
    const thumbX = STRIP.x + this.offset / SLOT_STEP * cell * (SLOT_COUNT - 1) / (this.#slotCount - 1);
    panel(c, thumbX, STRIP.y + 4, cell, 16, 3, mix(accent, "#ffffff", 0.32), focus);

    gridBg(c, SCREEN_W, ROW.y + ROW.h, "#eaf0f4", "#e3ebf1", 8, ROW.y);
    c.fillStyle = "#b8c5d0";
    c.fillRect(0, ROW.y, SCREEN_W, 1);
    c.fillRect(0, ROW.y + ROW.h - 1, SCREEN_W, 1);

    arrowDown(c, 128, 75, focus, 5);
    const visible = this.#selectedSlot(this.offset);
    const centered = this.#zoom ? this.#selection : visible;
    for (let i = Math.max(0, visible - 3); i <= Math.min(this.#slotCount - 1, visible + 3); i++) {
      if (i !== centered) this.#drawSlot(c, i, accent, focus, false);
    }
    this.#drawSlot(c, centered, accent, focus, true);
    if (this.#entries[centered] && this.#gesture?.area !== "strip" && this.#zoom === 0) {
      const pressed = this.#gesture?.area === "start" && this.#gesture.inside;
      const fill = pressed ? focus : accent;
      const y = START.y + (pressed ? 1 : 0);
      panel(c, START.x, y, START.w, START.h, 6, fill, focus);
      textCenter(c, "START", 128, y + 5, onColor(fill));
    }

    if (alarm) {
      panel(c, 48, 60, 160, 64, 6, "#ffffff", focus, 2);
      iconAlarm(c, 120, 68, focus, true);
      const { hour, minute } = alarm;
      textCenter(c, `Alarm  ${pad2(hour)}:${pad2(minute)}`, 128, 89, DSI_INK);
      textCenter(c, "Touch the screen to stop.", 128, 105, DSI_INK);
    }
  }

  #drawSlot(c: CanvasRenderingContext2D, i: number, accent: string, focus: string, centered: boolean) {
    const rect = slotRect(i, this.offset);
    if (rect.x >= SCREEN_W || rect.x + rect.w <= 0) return;
    const entry = this.#entries[i];
    const zoom = centered ? this.#zoom : 0;
    const proximity = Math.max(0, 1 - Math.abs(i - this.offset / SLOT_STEP));
    const lift = prefersReducedMotion() ? 0 : proximity;
    const pressed = this.#gesture?.area === "row" && !this.#gesture.moved &&
      this.#gesture.hit === i && this.#gesture.inside;
    const y = rect.y - Math.round(lift * 2 + zoom * 10) + (pressed ? 1 : 0);
    const x = rect.x;
    const size = 1 + lift * 0.08 + zoom * 0.65;
    if (size !== 1) {
      c.save();
      c.translate(x + ICON_SIZE / 2, y + ICON_SIZE / 2);
      c.scale(size, size);
      c.translate(-x - ICON_SIZE / 2, -y - ICON_SIZE / 2);
    }
    if (centered) panel(c, x - 3, y - 3, ICON_SIZE + 6, ICON_SIZE + 6, 8, accent, focus);
    panel(c, x, y + 2, ICON_SIZE, ICON_SIZE, 6, "#b8c6d2");
    panel(c, x, y, ICON_SIZE, ICON_SIZE, 6, pressed ? "#dcebf6" : entry ? "#ffffff" : "#dbe4eb", "#a4b4c1");
    if (entry) {
      entry.icon(c, x + 13, y + 13, entry.color);
    } else currentFirmwareDraw()?.drawEmptySlot(c, x + 13, y + 15);
    if (size !== 1) c.restore();
  }

  #select(index: number) {
    if (index === this.#selection) return;
    this.#selection = index;
    this.#dirty = true;
    this.#ctx.sound("cursor");
  }

  #settle(index: number, ms: number = duration.short) {
    this.#select(index);
    this.#scroll.retarget(this.offset, this.#time, 0);
    this.#scroll.retarget(index * SLOT_STEP, this.#time, ms);
    this.#dirty = true;
  }

  #open() {
    const entry = this.#entries[this.#selection];
    if (!entry) return;
    prepareDownloadedLaunch(this, entry.downloaded);
    if (entry.downloaded) warmGameLaunch("nds");
    else if (entry.id === "game") warmGameLaunch();
    this.#ctx.sound("open");
    this.#ctx.transition(entry.downloaded ? "game" : entry.id);
  }

  #stopAlarm() {
    if (!this.#alarm.dismiss()) return false;
    this.#dirty = true;
    this.#ctx.sound("close");
    return true;
  }

  cancelTouch() {
    if (!this.#gesture) return;
    this.#gesture = null;
    this.#settle(this.#selectedSlot(this.offset));
  }

  touch(e: TouchEvent) {
    if (e.phase === "cancel") return this.cancelTouch();
    const time = e.timeStamp ?? performance.now();
    if (e.phase === "down") {
      if (this.#stopAlarm()) return;
      const area = inRect(STRIP, e.x, e.y) ? "strip"
        : this.#entries[this.#selectedSlot(this.offset)] && inRect(START, e.x, e.y) ? "start"
        : inRect(ROW, e.x, e.y) ? "row" : null;
      if (!area) return;
      this.#gesture = {
        area, x: e.x, y: e.y, offset: this.offset, hit: this.#hitSlot(e.x, e.y),
        moved: false, inside: true, lastX: e.x, lastTime: time, velocity: 0,
      };
    }

    const g = this.#gesture;
    if (!g) return;
    this.#dirty = true;
    g.inside = g.area === "start" ? inRect(START, e.x, e.y) : g.hit === this.#hitSlot(e.x, e.y);
    if (g.area === "strip") {
      const cell = STRIP.w / SLOT_COUNT;
      const position = ((e.x - STRIP.x) / cell - 0.5) / (SLOT_COUNT - 1);
      this.offset = this.#clampOffset(position * (this.#slotCount - 1) * SLOT_STEP);
      this.#select(this.#selectedSlot(this.offset));
    } else if (g.area === "row") {
      g.moved ||= Math.abs(e.x - g.x) >= 5 || Math.abs(e.y - g.y) >= 5;
      if (g.moved) {
        this.offset = this.#clampOffset(g.offset + g.x - e.x);
        this.#select(this.#selectedSlot(this.offset));
      }
      if (e.phase === "move" && e.x !== g.lastX) {
        g.velocity = (g.lastX - e.x) * 1000 / Math.max(8, time - g.lastTime);
        g.lastTime = time;
        g.lastX = e.x;
      }
    }

    if (e.phase !== "up") return;
    this.#gesture = null;
    let index = this.#selectedSlot(this.offset);
    let ms: number = duration.short;
    const activate = (g.area === "start" && g.inside) ||
      (g.area === "row" && !g.moved && g.hit !== null && g.inside && g.hit === index);
    if (g.area === "row" && g.moved) {
      const velocity = time - g.lastTime < 90 ? g.velocity : 0;
      const projection = Math.max(-2 * SLOT_STEP, Math.min(2 * SLOT_STEP, velocity * 0.11));
      index = this.#selectedSlot(this.offset + projection);
      if (Math.abs(index * SLOT_STEP - this.offset) > SLOT_STEP) ms = duration.medium;
    } else if (g.area === "row" && g.hit !== null && g.inside) {
      index = g.hit;
    }
    this.#settle(index, ms);
    if (activate) this.#open();
  }

  button(b: Button, down: boolean) {
    if (!down || this.#stopAlarm() || this.#gesture) return;
    if (b === "LEFT" || b === "RIGHT") {
      const index = this.#selectedSlot((this.#selection + (b === "RIGHT" ? 1 : -1)) * SLOT_STEP);
      if (index !== this.#selection) this.#settle(index);
    } else if (b === "A" || b === "START") {
      this.#open();
    }
  }
}
