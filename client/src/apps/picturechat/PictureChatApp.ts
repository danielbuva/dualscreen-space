import {
  COMPOSE_LINE_H,
  COMPOSE_W,
  FAVORITE_COLORS,
  INK_RAINBOW_FIRST,
  ROOM_CAPACITY,
  ROOM_COUNT,
  ROOM_NAMES,
  SCREEN_H,
  SCREEN_W,
  cloneBitmap,
  decodeBitmap,
  encodeBitmap,
  sanitizeDrawingDescription,
  trimToLines,
  type InkBitmap,
  type Member,
} from "@dualscreen/shared";
import { CHAT_NAME } from "../../brand";
import { Tween, duration, prefersReducedMotion, stagger } from "../../motion/tokens";
import { ScreenChange, type App, type AppContext, type Button, type StrokeSound, type TextModifiers, type TouchEvent } from "../../os/types";
import { FONT_HEIGHT, drawText, measure } from "../../screens/font";
import { useStore } from "../../store/profile";
import { Composer } from "./composer";
import type { DraggedKey, ReturningKey } from "./keyboard";
import {
  K_BACK,
  K_CAPS,
  K_DAKUTEN,
  K_ENTER,
  K_HANDAKUTEN,
  K_HIRAGANA,
  K_KATAKANA,
  K_SHIFT,
  K_SMALL,
  K_SPACE,
  KEYBOARD_MODES,
  SPECIAL_KEYS,
  type Key,
  type KeyboardMode,
} from "./keys";
import {
  BOX,
  HISTORY_RAIL,
  INK_AREA,
  KB,
  KB_PANEL,
  MEMBER_CHIPS,
  MEMBER_HEADER,
  MEMBER_MORE,
  PROFILE_CLOSE,
  ROOM_EXIT,
  ROOM_PAGE,
  SIDE_BTNS,
  TOOLS,
  TOOL_COLUMN,
  TOOL_DIVIDERS,
  roomRect,
  type Rect,
} from "./layout";
import { currentNet, getNet } from "./session";
import type { NetEvent } from "./net";
import {
  PAL,
  InkCanvas,
  button,
  drawMessage,
  frame,
  inkFor,
  label,
  nameTagWidth,
  paperBg,
  roomAccent,
  roomTile,
  rrect,
  signal,
  tint,
  type ButtonState,
} from "./ui";

export interface DrawingCard {
  from: Pick<Member, "nickname" | "color">;
  bmp: InkBitmap;
}

export interface ScrapbookSelection {
  draft?: DrawingCard;
  message?: DrawingCard;
}

const KB_ICON: Record<KeyboardMode, string> = { roman: "A", accent: "Á", kana: "あ", symbol: "&", emoji: "☺" };

// ---- top-screen layout ---------------------------------------------------------
const STRIP_W = 22; // left info strip: signal, room letter, scroll bar
const LOG_X = 24;
const LOG_TOP = 2;
const LOG_BOTTOM = SCREEN_H - 2;
const SCROLLBAR: Rect = { x: 6, y: 17, w: 10, h: 153 };
const THUMB_H = 7;
const MESSAGE_TICK_PITCH = 3;

type LogEntry =
  | { kind: "msg"; from: Member; bmp: InkBitmap; seq: number; description?: string }
  | { kind: "notice"; verb: "entering" | "leaving" | "birthday"; room: number; who: Member };

type LogRow = LogEntry & { bottom: number };
type ScrollButton = "up" | "down";
const SELECT_HOLD_MS = 500;
const FLIP_FRAME_MS = 150;
const LOG_LIMIT = 200;
const SCROLL_STEP_MS = duration.quick - stagger;
const KEY_DEPRESSION_MS = duration.instant + stagger;
const RAINBOW_CYCLE_MS = 6000;
const PEN_TOOL = TOOLS.find((tool) => tool.id === "pen")!.r;

type Keyboard = typeof import("./keyboard");
let loadedKeyboard: Keyboard | undefined;

function inside(x: number, y: number, r: Rect) {
  return x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
}

function entryHeight(e: LogEntry) {
  return e.kind === "msg" ? e.bmp.h + 2 : 13;
}

export class PictureChatApp implements App {
  readonly id = "picturechat";
  private ctx!: AppContext;
  private mode: "rooms" | "chat" = "rooms";
  private chatRoom: number | null = null;
  private composer = new Composer();
  private composerInk: InkCanvas | null = null;
  private keyboard = loadedKeyboard;
  private keyboardFailed = false;
  private kbMode: KeyboardMode = "roman";
  private shift = false;
  private caps = false;
  private physical: TextModifiers = { shift: false, caps: false };
  private katakana = false;
  private memberOffset = 0;
  private profileId: string | null = null;
  private log: LogRow[] = [];
  /** Entries hidden below the view (0 = pinned to newest). log[len-1-scroll] is the selected entry. */
  private scroll = 0;
  /** Virtual paper position measured from the first row's upper edge. */
  private logPosition = new Tween(duration.quick);
  private presentedLogPosition = 0;
  private scrollHold: { button: ScrollButton; next: number; interval: number } | null = null;
  private railGrab: { offset: number; y: number } | null = null;
  private roomSlide = new Tween(duration.short);
  private presentedRoomY = 0;
  private readonly keysDown = new Map<number, number>();
  private returningKey: ReturningKey | null = null;
  private toolPress: { id: string; until: number } | null = null;
  private rainbowHue: number | null = null;
  private drawing = false;
  /** The continuous drawing sound for the stroke in progress, and where the stylus last was. */
  private stroke: { sound: StrokeSound; x: number; y: number } | null = null;
  private pressed: string | null = null;
  /** Key being held / dragged out of the keyboard for drag-and-drop typing. */
  private drag: DraggedKey | null = null;
  /** +Control Pad key cursor (index into current page keys), null until the pad is used. */
  private kbCursor: number | null = null;
  private selectHoldUntil: number | null = null;
  private heldShoulders = new Set<Button>();
  private flipAt = 0;
  private roomCursor = 0;
  private dirty: ScreenChange = ScreenChange.Both;
  private off: (() => void) | null = null;
  private offColor: (() => void) | null = null;
  private notice: { text: string; until: number } | null = null;
  private now = 0;
  private blink = false;
  private dots = 0;

  start(ctx: AppContext) {
    this.ctx = ctx;
    if (!this.keyboard) {
      void import("./keyboard").then((keyboard) => {
        this.keyboard = loadedKeyboard = keyboard;
      }, () => {
        this.keyboardFailed = true;
      }).then(() => { this.dirty |= ScreenChange.Bottom; });
    }
    const net = getNet();
    this.off = net.on((e) => this.onNet(e));
    this.offColor = useStore.subscribe(({ profile }, previous) => {
      if (this.mode === "rooms" && profile.color !== previous.profile.color) this.dirty |= ScreenChange.Both;
    });
    this.mode = "rooms";
    if (net.room !== null) this.enterChat(net.room);
    this.composer.rainbow = false;
    this.dirty = ScreenChange.Both;
  }

  stop() {
    this.endStrokeSound();
    this.off?.();
    this.off = null;
    this.offColor?.();
    this.offColor = null;
    // A queued room choice belongs to this visit to the room list.
    if (this.mode === "rooms") currentNet()?.leave();
  }

  private get roomColors() {
    return roomAccent(useStore.getState().profile.color);
  }

  private get keys() {
    return this.keyboard?.KEYBOARDS[this.kbMode].keys(this.shifted) ?? [];
  }

  private get shiftable() {
    return this.kbMode === "roman" || this.kbMode === "accent";
  }

  private get net() {
    return getNet();
  }

  private get roomPageStart() {
    return this.roomCursor < 4 ? 0 : 4;
  }

  private me(): Member {
    const p = useStore.getState().profile;
    return this.net.me ?? { id: "local", nickname: p.nickname, color: p.color };
  }

  private get profileMember() {
    return this.profileId === null ? undefined : this.net.members.find((member) => member.id === this.profileId);
  }

  private closeProfile() {
    this.profileId = null;
    this.ctx.sound("back");
    this.dirty = ScreenChange.Both;
  }

  private memberBar() {
    const members = this.net.members;
    const start = Math.min(this.memberOffset, Math.max(0, members.length - 1));
    const chips: { member: Member; rect: Rect }[] = [];
    let x = MEMBER_CHIPS.x;
    let i = start;
    for (; i < members.length; i++) {
      const member = members[i];
      const w = measure(member.nickname) + 6;
      const end = start > 0 || i + 1 < members.length ? MEMBER_MORE.x - 2 : MEMBER_CHIPS.x + MEMBER_CHIPS.w;
      if (x + w > end) break;
      chips.push({ member, rect: { x, y: MEMBER_CHIPS.y, w, h: MEMBER_CHIPS.h } });
      x += w + 2;
    }
    const more = i < members.length ? i : start > 0 ? 0 : null;
    return { chips, more };
  }

  private enterChat(room: number, birthday?: boolean) {
    this.cancelTouch();
    this.cancelShortcuts();
    this.mode = "chat";
    this.chatRoom = room;
    this.log = [];
    this.scroll = 0;
    this.logPosition.retarget(0, performance.now(), 0);
    this.presentedLogPosition = 0;
    this.kbCursor = null;
    this.memberOffset = 0;
    this.profileId = null;
    this.push({ kind: "notice", verb: "entering", room, who: this.me() });
    if (birthday) this.push({ kind: "notice", verb: "birthday", room, who: this.me() });
    this.composer.setNameTag(nameTagWidth(this.me().nickname) + 1);
    this.composer.clear();
    this.slideRoom(9);
    this.dirty = ScreenChange.Both;
  }

  private leaveChat() {
    if (this.mode === "rooms") return;
    this.cancelTouch();
    this.cancelShortcuts();
    this.mode = "rooms";
    this.chatRoom = null;
    this.slideRoom(-9);
    this.dirty = ScreenChange.Both;
  }

  private slideRoom(offset: number) {
    const now = performance.now();
    const current = this.roomSlide.done(now) ? offset : this.roomSlide.value(now);
    this.roomSlide.retarget(current, now, 0);
    this.roomSlide.retarget(0, now, duration.short);
    this.presentedRoomY = Math.round(this.roomSlide.value(now));
    this.keysDown.clear();
    this.returningKey = null;
    this.toolPress = null;
    this.physical = { shift: false, caps: false };
  }

  private push(e: LogEntry) {
    const bottom = (this.log.at(-1)?.bottom ?? 0) + entryHeight(e) + 2;
    this.log.push({ ...e, bottom });
    if (this.log.length > LOG_LIMIT) this.log.shift();
    const now = performance.now();
    if (this.railGrab) {
      this.scrubRail(this.railGrab.y);
    } else if (this.scroll > 0) {
      this.scroll = Math.min(this.scroll + 1, this.log.length - 1);
      const oldest = this.log[0].bottom;
      if (this.logPosition.target < oldest) this.logPosition.retarget(oldest, now, duration.quick);
    } else {
      this.logPosition.retarget(bottom, now, duration.short);
    }
  }

  private onNet(e: NetEvent) {
    const room = this.net.room ?? 0;
    switch (e.t) {
      case "joined":
        if (this.mode !== "chat" || this.chatRoom !== e.room) {
          this.ctx.sound(e.birthday ? "birthday" : "enter");
          this.enterChat(e.room, e.birthday);
        } else {
          this.composer.setNameTag(nameTagWidth(this.me().nickname) + 1);
          if (e.birthday) {
            this.ctx.sound("birthday");
            this.push({ kind: "notice", verb: "birthday", room, who: this.me() });
          }
        }
        break;
      case "full":
        this.ctx.sound("error");
        this.flash("This chat room is full.");
        break;
      case "left":
        this.leaveChat();
        break;
      case "member_update":
        if (e.member.id === this.net.me?.id) this.composer.setNameTag(nameTagWidth(e.member.nickname) + 1);
        break;
      case "member_join":
        if (this.mode !== "chat") break;
        this.ctx.sound(e.birthday ? "birthday" : "join");
        this.push({ kind: "notice", verb: "entering", room, who: e.member });
        if (e.birthday) this.push({ kind: "notice", verb: "birthday", room, who: e.member });
        break;
      case "member_leave":
        if (this.mode !== "chat") break;
        if (this.profileId === e.member.id) this.profileId = null;
        this.memberOffset = 0;
        this.ctx.sound("leave");
        this.push({ kind: "notice", verb: "leaving", room, who: e.member });
        break;
      case "message": {
        if (this.mode !== "chat") break;
        const bmp = decodeBitmap(e.msg.data, e.msg.w, e.msg.h);
        if (!bmp) return;
        this.push({ kind: "msg", from: e.msg.from, bmp, seq: e.msg.seq, description: e.msg.description });
        if (e.msg.from.id !== this.net.me?.id) this.ctx.sound(hasRainbowInk(bmp) ? "receiveRainbow" : "receive");
        break;
      }
      case "error":
        if (e.code === "rate_limited") this.flash("Please wait a moment.");
        break;
    }
    // The log and signal live on top; member chips and connection status can change below.
    this.dirty = ScreenChange.Both;
  }

  private flash(text: string) {
    this.notice = { text, until: this.now + 2200 };
    this.dirty |= ScreenChange.Bottom;
  }

  // ---- input ---------------------------------------------------------------

  private cancelShortcuts() {
    this.selectHoldUntil = null;
    this.heldShoulders.clear();
  }

  cancelTouch() {
    this.composer.strokeEnd();
    this.endStrokeSound();
    this.drawing = false;
    this.releaseKey();
    this.finishRailGrab();
    this.scrollHold = null;
    this.pressed = null;
    this.dirty |= ScreenChange.Bottom;
  }

  private startStrokeSound(x: number, y: number, timeStamp?: number) {
    this.endStrokeSound();
    const tool = this.composer.tool;
    this.ctx.sound(tool === "eraser" ? "erase" : "pen");
    const sound = this.ctx.stroke?.(tool, timeStamp);
    if (sound) this.stroke = { sound, x, y };
  }

  private followStrokeSound(x: number, y: number, timeStamp?: number) {
    const s = this.stroke;
    if (!s) return;
    const distance = Math.hypot(x - s.x, y - s.y);
    if (distance === 0) return;
    s.x = x;
    s.y = y;
    s.sound.move(distance, timeStamp);
  }

  private endStrokeSound() {
    this.stroke?.sound.end();
    this.stroke = null;
  }

  private releaseKey(returnGlyph = true) {
    if (returnGlyph && this.drag?.out) this.returningKey = { ...this.drag, start: performance.now() };
    this.drag = null;
  }

  touch(e: TouchEvent) {
    if (e.phase === "cancel") return this.cancelTouch();
    const { x, y } = e;
    if (this.mode === "rooms") return this.touchRooms(e);
    if (this.profileMember) {
      const overClose = inside(x, y, PROFILE_CLOSE);
      if (e.phase === "down") this.pressed = overClose ? "profile:close" : null;
      if (e.phase === "up") {
        if (overClose && this.pressed === "profile:close") this.closeProfile();
        this.pressed = null;
      }
      this.dirty |= ScreenChange.Bottom;
      return;
    }

    if (this.railGrab) {
      this.scrubRail(y);
      if (e.phase === "up") this.finishRailGrab();
      return;
    }
    if (this.scrollHold) {
      const button = this.scrollHold.button;
      if (e.phase === "up" || this.hit(x, y) !== button) {
        this.scrollHold = null;
        this.pressed = null;
        this.dirty |= ScreenChange.Bottom;
      }
      return;
    }

    // Drag-and-drop typing in progress.
    if (this.drag) {
      const d = this.drag;
      d.x = x;
      d.y = y;
      const kx = x - KB.x;
      const ky = y - KB.y;
      if (!d.out && !(kx >= d.key.x && ky >= d.key.y && kx < d.key.x + d.key.w && ky < d.key.y + d.key.h)) {
        d.out = !SPECIAL_KEYS.has(d.key.key);
        if (d.out) this.ctx.sound("pickup");
        else {
          // special keys can't be dragged: cancel the press
          this.drag = null;
          this.pressed = null;
        }
      }
      if (e.phase === "up") {
        const placed = d.out && inside(x, y, BOX) && this.composer.drop(d.key.key, x - INK_AREA.x, y - INK_AREA.y);
        if (placed) {
          this.ctx.sound("drop");
          this.afterChar();
        } else if (!d.out && this.drag) this.pressKey(d.key.key, d.key);
        this.releaseKey(!placed);
        this.pressed = null;
      }
      this.dirty |= ScreenChange.Bottom;
      return;
    }

    // Drawing in the composition box.
    const bx = x - INK_AREA.x;
    const by = y - INK_AREA.y;
    if (e.phase === "down" && inside(x, y, BOX)) {
      this.drawing = true;
      this.composer.strokeStart(bx, by);
      this.startStrokeSound(x, y, e.timeStamp);
      this.dirty |= ScreenChange.Bottom;
      return;
    }
    if (this.drawing) {
      this.composer.strokeMove(bx, by);
      this.followStrokeSound(x, y, e.timeStamp);
      if (e.phase === "up") {
        this.composer.strokeEnd();
        this.endStrokeSound();
        this.drawing = false;
      }
      this.dirty |= ScreenChange.Bottom;
      return;
    }

    if (e.phase === "down") {
      if (inside(x, y, HISTORY_RAIL) && this.log.length > 1) {
        const thumb = this.railY(this.presentedLogPosition);
        this.railGrab = { offset: Math.abs(y - thumb) < THUMB_H / 2 ? y - thumb : 0, y };
        this.scrubRail(y);
        return;
      }
      const k = this.keyboard?.keyAt(this.kbMode, x - KB.x, y - KB.y, this.shifted);
      if (k) {
        this.drag = { key: k, x, y, out: false };
        this.returningKey = null;
        this.kbCursor = null;
        this.dirty |= ScreenChange.Bottom;
        return;
      }
      this.pressed = this.hit(x, y);
      if (this.pressed === "up" || this.pressed === "down") {
        const button = this.pressed;
        this.scrollHold = { button, next: performance.now() + duration.medium, interval: duration.quick };
        this.scrollBy(button === "up" ? 1 : -1);
      }
      if (this.pressed) this.dirty |= ScreenChange.Bottom;
      return;
    }
    if (e.phase === "up") {
      const target = this.pressed;
      this.pressed = null;
      this.dirty |= ScreenChange.Bottom;
      if (target && this.hit(x, y) === target) this.activate(target);
    }
  }

  private touchRooms(e: TouchEvent) {
    const hitId = () => {
      for (let i = 0; i < 4; i++) if (inside(e.x, e.y, roomRect(i))) return "room:" + (this.roomPageStart + i);
      if (inside(e.x, e.y, ROOM_PAGE)) return "page";
      return inside(e.x, e.y, ROOM_EXIT) ? "exit" : null;
    };
    if (e.phase === "down") {
      this.pressed = hitId();
      if (this.pressed?.startsWith("room:")) this.roomCursor = +this.pressed.slice(5);
      this.dirty |= ScreenChange.Bottom;
    } else if (e.phase === "up") {
      const t = this.pressed;
      this.pressed = null;
      this.dirty |= ScreenChange.Bottom;
      if (!t || hitId() !== t) return;
      if (t === "exit") this.quit();
      else if (t === "page") this.roomCursor = this.roomPageStart === 0 ? 4 : 0;
      else this.joinRoom(+t.slice(5));
    }
  }

  private get shifted() {
    if (this.kbMode === "kana") return this.katakana;
    return this.shiftable && ((this.shift || this.physical.shift) !== (this.caps || this.physical.caps));
  }

  private hit(x: number, y: number): string | null {
    if (inside(x, y, MEMBER_CHIPS)) {
      const { chips, more } = this.memberBar();
      if (more !== null && inside(x, y, MEMBER_MORE)) return "member:more";
      const chip = chips.find(({ rect }) => inside(x, y, rect));
      if (chip) return "member:" + chip.member.id;
    }
    for (const t of TOOLS) if (inside(x, y, t.r)) return t.id;
    for (const b of SIDE_BTNS) if (inside(x, y, b.r)) return b.id;
    return null;
  }

  private activate(id: string) {
    const c = this.composer;
    switch (id) {
      case "member:more":
        this.memberOffset = this.memberBar().more ?? 0;
        this.ctx.sound("tap");
        return;
      case "send":
        return this.send();
      case "copy":
        return this.copy();
      case "clear":
        this.ctx.sound("clear");
        c.clear();
        return;
      case "exit":
        return this.quit();
      case "pen":
        // Tapping the active pencil toggles rainbow; returning from the eraser keeps the last ink.
        if (c.tool === "pen") c.rainbow = !c.rainbow;
        c.tool = "pen";
        this.settleTool(id);
        this.ctx.sound(c.rainbow ? "toolRainbow" : "toolPen");
        return;
      case "eraser":
        c.tool = "eraser";
        this.settleTool(id);
        this.ctx.sound("toolEraser");
        return;
      case "thick":
      case "thin":
        c.size = id;
        this.settleTool(id);
        this.ctx.sound(id === "thick" ? "toolThick" : "toolThin");
        return;
    }
    if (id.startsWith("member:")) {
      this.cancelShortcuts();
      this.physical = { shift: false, caps: false };
      this.profileId = id.slice(7);
      this.ctx.sound("select");
      this.dirty = ScreenChange.Both;
      return;
    }
    if (id.startsWith("kb:")) {
      const m = id.slice(3) as KeyboardMode;
      if (m !== this.kbMode) {
        this.releaseKey();
        this.kbMode = m;
        this.shift = false;
        this.caps = false;
        this.kbCursor = null;
        this.keysDown.clear();
        this.returningKey = null;
      }
      this.settleTool(id);
      this.ctx.sound("toolKeyboard");
    }
  }

  private settleTool(id: string) {
    this.toolPress = { id, until: performance.now() + duration.instant };
  }

  private afterChar() {
    this.shift = false;
  }

  private pressKey(k: string, slot = this.keys.find((key) => key.key === k)) {
    if (slot) this.keysDown.set(slot.y * KB.w + slot.x, performance.now() + KEY_DEPRESSION_MS);
    const c = this.composer;
    let ok = true;
    if (k === K_HIRAGANA || k === K_KATAKANA) this.katakana = k === K_KATAKANA;
    else if (k === K_DAKUTEN || k === K_HANDAKUTEN || k === K_SMALL) ok = c.convertLastKana((ch) => this.keyboard?.convertKana(ch, k) ?? ch);
    else if (k === K_SHIFT) this.shift = !this.shift;
    else if (k === K_CAPS) {
      this.caps = !this.caps;
      this.shift = false;
    } else if (k === K_BACK) c.backspace();
    else if (k === K_ENTER) ok = c.newline();
    else if (k === K_SPACE) ok = c.type(" ");
    else {
      ok = c.type(k);
      this.afterChar();
    }
    this.ctx.sound(ok ? "key" : "error");
    this.dirty |= ScreenChange.Bottom;
  }

  private scrollBy(d: number, ms: number = SCROLL_STEP_MS, quiet = false) {
    const max = Math.max(0, this.log.length - 1);
    const next = Math.max(0, Math.min(max, this.scroll + d));
    if (next === this.scroll) {
      if (!quiet) this.ctx.sound("error");
      return;
    }
    this.ctx.sound("scroll");
    this.railGrab = null;
    this.scroll = next;
    this.logPosition.retarget(this.log[this.log.length - 1 - next].bottom, performance.now(), ms);
    this.dirty |= ScreenChange.Both;
  }

  private railY(position: number) {
    const first = this.log[0]?.bottom ?? 0;
    const last = this.log.at(-1)?.bottom ?? 0;
    const progress = last > first ? Math.max(0, Math.min(1, (position - first) / (last - first))) : 1;
    return HISTORY_RAIL.y + THUMB_H / 2 + progress * (HISTORY_RAIL.h - THUMB_H);
  }

  private scrubRail(y: number) {
    const grab = this.railGrab!;
    grab.y = y;
    const first = this.log[0].bottom;
    const last = this.log.at(-1)!.bottom;
    const progress = (y - grab.offset - HISTORY_RAIL.y - THUMB_H / 2) / (HISTORY_RAIL.h - THUMB_H);
    const position = first + Math.max(0, Math.min(1, progress)) * (last - first);
    const match = this.log.findIndex((row) => row.bottom >= position);
    let index = match < 0 ? this.log.length - 1 : match;
    if (index > 0 && position - this.log[index - 1].bottom < this.log[index].bottom - position) index--;
    this.scroll = this.log.length - 1 - index;
    this.logPosition.retarget(position, performance.now(), 0);
    this.dirty |= ScreenChange.Both;
  }

  private finishRailGrab() {
    if (!this.railGrab) return;
    this.railGrab = null;
    this.logPosition.retarget(this.log[this.log.length - 1 - this.scroll].bottom, performance.now(), duration.quick);
    this.dirty |= ScreenChange.Both;
  }

  private sendComposer(c: Composer, description?: string) {
    if (c.isEmpty()) {
      this.ctx.sound("error");
      return false;
    }
    const bmp = trimToLines(c.snapshot());
    const spoken = description ?? sanitizeDrawingDescription(c.typedDescription()) ?? undefined;
    if (!this.net.send(bmp.w, bmp.h, encodeBitmap(bmp), spoken || undefined)) {
      this.ctx.sound("error");
      return false;
    }
    this.ctx.sound("send");
    if (this.scroll !== 0 || this.railGrab) {
      this.railGrab = null;
      this.logPosition.retarget(this.log.at(-1)?.bottom ?? 0, performance.now(), duration.quick);
      this.dirty |= ScreenChange.Top;
    }
    this.scroll = 0;
    c.clear();
    this.dirty |= ScreenChange.Bottom;
    return true;
  }

  private send() {
    return this.sendComposer(this.composer);
  }

  sendTextMessage(message: string): "sent" | "full" | "unavailable" {
    const draft = new Composer();
    draft.setNameTag(nameTagWidth(this.me().nickname) + 1);
    for (const letter of message) if (!draft.type(letter)) return "full";
    return this.sendComposer(draft, message) ? "sent" : "unavailable";
  }

  sendDescribedDrawing(description: string): "sent" | "empty" | "unavailable" {
    if (this.composer.isEmpty()) return "empty";
    return this.sendComposer(this.composer, description || undefined) ? "sent" : "unavailable";
  }

  chatControls(action: "pen" | "eraser" | "thick" | "thin" | "copy" | "clear") {
    this.dirty |= ScreenChange.Bottom;
    if (action === "copy") return this.copy();
    this.activate(action);
    return true;
  }

  get activeRoom() {
    return this.chatRoom;
  }

  get drawingTool() {
    const { tool, size, rainbow } = this.composer;
    return { tool, size, rainbow };
  }

  *recentMessages() {
    for (const entry of this.log) if (entry.kind === "msg") yield entry;
  }

  /** COPY takes the lowest visible drawing. A room notice does not contain ink. */
  private copyTarget(): (LogEntry & { kind: "msg" }) | undefined {
    let y = LOG_BOTTOM;
    for (let i = this.log.length - 1 - this.scroll; i >= 0 && y > LOG_TOP; i--) {
      const e = this.log[i];
      if (e.kind === "msg") return e;
      y -= entryHeight(e) + 2;
    }
    return undefined;
  }

  /** Capture the draft and COPY target for the external scrapbook. */
  scrapbookSelection(): ScrapbookSelection {
    if (this.mode !== "chat") return {};
    const selection: ScrapbookSelection = {};
    if (!this.composer.isEmpty()) {
      const { nickname, color } = this.me();
      selection.draft = { from: { nickname, color }, bmp: trimToLines(this.composer.bitmap) };
    }
    const target = this.copyTarget();
    if (target) {
      const { nickname, color } = target.from;
      selection.message = { from: { nickname, color }, bmp: cloneBitmap(target.bmp) };
    }
    return selection;
  }

  private copy() {
    const target = this.copyTarget();
    if (!target) {
      this.ctx.sound("error");
      return false;
    }
    if (!this.composer.load(target.bmp)) {
      this.ctx.sound("error");
      this.flash("Copy needs more room.");
      return;
    }
    this.ctx.sound("copy");
    return true;
  }

  joinRoom(i: number) {
    const net = this.net;
    if (net.status === "online" && (net.counts[i] ?? 0) >= ROOM_CAPACITY) {
      this.ctx.sound("error");
      this.flash("This chat room is full.");
      return false;
    }
    this.ctx.sound("select");
    // ChatNet sends the latest room choice after the server welcomes us.
    net.join(i);
    return true;
  }

  quit() {
    this.ctx.sound("back");
    if (this.mode === "chat") {
      this.net.leave();
      this.leaveChat();
    } else {
      this.ctx.launch("menu");
    }
  }

  button(b: Button, down: boolean, cancelled = false) {
    if (!down) {
      if (b === "L" || b === "R") this.heldShoulders.delete(b);
      if (b === "SELECT" && this.selectHoldUntil !== null) {
        const held = performance.now() >= this.selectHoldUntil;
        this.selectHoldUntil = null;
        if (!cancelled) this.activate(held ? "clear" : "copy");
      }
      return;
    }
    this.dirty |= ScreenChange.Bottom;
    if (this.mode === "rooms") {
      if (b === "UP") this.roomCursor = (this.roomCursor + ROOM_COUNT - 1) % ROOM_COUNT;
      else if (b === "DOWN") this.roomCursor = (this.roomCursor + 1) % ROOM_COUNT;
      else if (b === "LEFT" || b === "RIGHT") this.roomCursor = (this.roomCursor + 4) % ROOM_COUNT;
      else if (b === "A") this.joinRoom(this.roomCursor);
      else if (b === "B") this.quit();
      if (b === "UP" || b === "DOWN") this.ctx.sound("tap");
      return;
    }
    if (this.profileMember) {
      if (b === "A" || b === "B") this.closeProfile();
      return;
    }
    // The D-pad and A/B operate the on-screen keyboard.
    const keys = this.keys;
    if (b === "UP" || b === "DOWN" || b === "LEFT" || b === "RIGHT") {
      if (!this.keyboard) return;
      this.kbCursor = this.kbCursor === null ? keys.findIndex((k) => k.key === (this.shifted ? "Q" : "q")) : this.keyboard.moveCursor(this.kbMode, this.shifted, this.kbCursor, b);
      if (this.kbCursor < 0) this.kbCursor = 0;
      this.ctx.sound("tap");
    } else if (b === "A") {
      if (this.kbCursor === null) this.kbCursor = 0;
      else {
        const k = keys[this.kbCursor];
        if (k) this.pressKey(k.key, k);
        this.kbCursor = Math.min(this.kbCursor, this.keys.length - 1);
      }
    } else if (b === "B") this.pressKey(K_BACK);
    else if (b === "X") {
      if (this.kbMode === "kana" && this.keyboard) this.ctx.sound(this.composer.convertLastKana(this.keyboard.convertKana) ? "key" : "error");
      else if (this.kbMode === "roman") this.pressKey(this.shift || this.caps ? K_CAPS : K_SHIFT);
    } else if (b === "Y") {
      const index = KEYBOARD_MODES.indexOf(this.kbMode);
      this.activate(`kb:${KEYBOARD_MODES[(index + 1) % KEYBOARD_MODES.length]}`);
    } else if (b === "L" || b === "R") {
      this.heldShoulders.add(b);
      if (this.heldShoulders.size === 2) this.flipAt = performance.now() + FLIP_FRAME_MS;
      else this.scrollBy(b === "R" ? 1 : -1);
    } else if (b === "START") this.send();
    else if (b === "SELECT") this.selectHoldUntil = performance.now() + SELECT_HOLD_MS;
  }

  wantsText() {
    return this.mode === "chat" && !this.profileMember;
  }

  text(ch: string, modifiers?: TextModifiers) {
    if (!this.wantsText()) return;
    if (modifiers && (modifiers.shift !== this.physical.shift || modifiers.caps !== this.physical.caps)) {
      this.physical = modifiers;
      if (this.shiftable) this.dirty |= ScreenChange.Bottom;
    }
    if (ch === "\x1b") return this.quit();
    if (ch === "Shift" || ch === "CapsLock") {
      const id = ch === "Shift" ? K_SHIFT : K_CAPS;
      const slot = this.keys.find((k) => k.key === id);
      if (slot) {
        this.keysDown.set(slot.y * KB.w + slot.x, performance.now() + KEY_DEPRESSION_MS);
        this.ctx.sound("key");
        this.dirty |= ScreenChange.Bottom;
      }
      return;
    }
    const slot = this.keyboard?.physicalKey(this.kbMode, this.shifted, ch);
    if (slot) this.pressKey(slot.key, slot);
  }

  // ---- rendering ------------------------------------------------------------

  frame(_dt: number, now: number) {
    this.now = now;
    // The flat and 3D frame clocks have different origins. Input and motion
    // share the browser's monotonic clock in both views.
    const inputNow = performance.now();
    const reducedMotion = prefersReducedMotion();
    if (reducedMotion) {
      this.roomSlide.retarget(0, inputNow, 0);
      this.logPosition.retarget(this.logPosition.target, inputNow, 0);
    }
    const flipping = this.heldShoulders.size === 2 && this.scroll > 0;
    if (this.selectHoldUntil !== null && inputNow >= this.selectHoldUntil) {
      this.selectHoldUntil = null;
      this.activate("clear");
    }
    if (flipping && inputNow >= this.flipAt) {
      this.flipAt = inputNow + FLIP_FRAME_MS;
      this.scrollBy(-1, 0);
    }
    if (this.scrollHold && inputNow >= this.scrollHold.next) {
      const hold = this.scrollHold;
      this.scrollBy(hold.button === "up" ? 1 : -1, Math.min(SCROLL_STEP_MS, hold.interval), true);
      hold.next = inputNow + hold.interval;
      hold.interval = Math.max(duration.instant, hold.interval - stagger);
    }
    if (this.notice && now > this.notice.until) {
      this.notice = null;
      this.dirty |= ScreenChange.Bottom;
    }
    if (this.composer.dirty) {
      this.composer.dirty = false;
      this.dirty |= ScreenChange.Bottom;
    }
    const blink = Math.floor(now / 500) % 2 === 0;
    if (blink !== this.blink && this.mode === "chat") {
      this.blink = blink;
      this.dirty |= ScreenChange.Bottom;
    }
    const dots = Math.floor(now / 400) % 4;
    if (dots !== this.dots && this.mode === "rooms" && this.net.status !== "online") {
      this.dots = dots;
      this.dirty = ScreenChange.Both;
    }
    for (const [slot, until] of this.keysDown) {
      if (inputNow < until) continue;
      this.keysDown.delete(slot);
      this.dirty |= ScreenChange.Bottom;
    }
    if (this.returningKey) {
      if (reducedMotion || inputNow - this.returningKey.start >= duration.quick) this.returningKey = null;
      this.dirty |= ScreenChange.Bottom;
    }
    if (this.toolPress && inputNow >= this.toolPress.until) {
      this.toolPress = null;
      this.dirty |= ScreenChange.Bottom;
    }
    const roomY = Math.round(this.roomSlide.value(inputNow));
    if (roomY !== this.presentedRoomY) {
      this.presentedRoomY = roomY;
      this.dirty |= ScreenChange.Top;
    }
    if (this.mode === "chat") {
      const position = this.logPosition.value(inputNow);
      if (Math.round(position) !== Math.round(this.presentedLogPosition)) this.dirty |= ScreenChange.Both;
      this.presentedLogPosition = position;
    }
    const dirty = this.dirty;
    this.dirty = ScreenChange.None;
    if (this.mode === "rooms") {
      if (dirty & ScreenChange.Top) this.renderRoomsTop();
      if (dirty & ScreenChange.Bottom) this.renderRoomsBottom();
    } else {
      if (dirty & ScreenChange.Top) this.renderLog();
      const hue = this.composer.rainbow
        ? reducedMotion ? 180 : Math.floor((inputNow % RAINBOW_CYCLE_MS) * 360 / RAINBOW_CYCLE_MS)
        : null;
      const hueChanged = hue !== this.rainbowHue;
      this.rainbowHue = hue;
      if (dirty & ScreenChange.Bottom || (hueChanged && this.drag?.out)) {
        this.renderComposer(inputNow);
      } else if (hueChanged) {
        this.renderTool(this.ctx.screens.bottom.ctx, "pen", PEN_TOOL);
      }
      if (hueChanged) return dirty | ScreenChange.Bottom;
    }
    return dirty;
  }

  // ---- room select -----------------------------------------------------------

  private renderRoomsTop() {
    const { top } = this.ctx.screens;
    const net = this.net;

    // Top: title card + instructions.
    const t = top.ctx;
    const colors = this.roomColors;
    const y = 58 + this.presentedRoomY;
    paperBg(t);
    frame(t, 0, 0, SCREEN_W, SCREEN_H, colors.dark);
    rrect(t, 48, y, 160, 44, colors.light, colors.dark);
    t.fillStyle = "#ffffff";
    t.fillRect(49, y + 1, 158, 1);
    drawTitle(t, 128, y + 12, colors);
    if (net.status !== "online") {
      const s = "Searching for Chat Rooms" + ".".repeat(this.dots);
      drawText(t, s, Math.floor((SCREEN_W - measure("Searching for Chat Rooms...")) / 2), 132, PAL.textSoft);
    }
    t.fillStyle = colors.light;
    t.fillRect(1, SCREEN_H - 17, SCREEN_W - 2, 16);
    drawText(t, `Session ${net.session}`, 6, SCREEN_H - 15, colors.dark);
  }

  private renderRoomsBottom() {
    const { bottom } = this.ctx.screens;
    const net = this.net;
    const online = net.status === "online";
    // Bottom: four room panels with member count and signal icon.
    const b = bottom.ctx;
    const colors = this.roomColors;
    paperBg(b);
    b.fillStyle = colors.light;
    b.fillRect(0, 0, SCREEN_W, 19);
    b.fillRect(0, 166, SCREEN_W, SCREEN_H - 166);
    b.fillStyle = colors.base;
    b.fillRect(1, 18, SCREEN_W - 2, 1);
    b.fillRect(1, 166, SCREEN_W - 2, 1);
    frame(b, 0, 0, SCREEN_W, SCREEN_H, colors.dark);
    label(b, "Choose a Chat Room", 0, 0, SCREEN_W, 18, "up", colors.dark);
    const exitState: ButtonState = this.pressed === "exit" ? "down" : "up";
    button(b, ROOM_EXIT.x, ROOM_EXIT.y, ROOM_EXIT.w, ROOM_EXIT.h, exitState === "down" ? "down" : "on", colors);
    label(b, "Go back", ROOM_EXIT.x, ROOM_EXIT.y, ROOM_EXIT.w, ROOM_EXIT.h, exitState);

    const pageState: ButtonState = this.pressed === "page" ? "down" : "up";
    button(b, ROOM_PAGE.x, ROOM_PAGE.y, ROOM_PAGE.w, ROOM_PAGE.h, pageState === "down" ? "down" : "on", colors);
    label(b, this.roomPageStart === 0 ? "E-H >" : "< A-D", ROOM_PAGE.x, ROOM_PAGE.y, ROOM_PAGE.w, ROOM_PAGE.h, pageState);

    for (let i = this.roomPageStart; i < this.roomPageStart + 4; i++) {
      const r = roomRect(i - this.roomPageStart);
      const count = online ? (net.counts[i] ?? 0) : 0;
      const full = count >= ROOM_CAPACITY;
      const state: ButtonState = this.pressed === "room:" + i ? "down" : "up";
      button(b, r.x, r.y, r.w, r.h, state, colors);
      if (i === this.roomCursor && state === "up") frame(b, r.x + 1, r.y + 1, r.w - 2, r.h - 2, colors.base);
      const dy = state === "down" ? 1 : 0;
      roomTile(b, r.x + 5, r.y + 4 + dy, ROOM_NAMES[i], 24, colors);
      drawText(b, `Chat Room ${ROOM_NAMES[i]}`, r.x + 32, r.y + 10 + dy, PAL.text);
      const cnt = `${count}/${ROOM_CAPACITY}`;
      const countX = r.x + r.w - 70;
      rrect(b, countX, r.y + 8 + dy, 46, 15, PAL.panel, PAL.panelEdge);
      label(b, cnt, countX, r.y + 8 + dy, 46, 15, "up", full ? PAL.red : PAL.text);
      signal(b, r.x + r.w - 18, r.y + 12 + dy, online ? (count > 0 ? 4 : 3) : this.dots, colors.dark);
    }
    if (this.notice) this.renderNotice(b);
  }

  private renderNotice(c: CanvasRenderingContext2D) {
    if (!this.notice) return;
    const w = measure(this.notice.text) + 20;
    const x = Math.round((SCREEN_W - w) / 2);
    const colors = this.mode === "rooms" ? this.roomColors : null;
    rrect(c, x, 78, w, 30, PAL.paper, colors?.dark ?? PAL.tealDark);
    frame(c, x + 2, 80, w - 4, 26, colors?.light ?? PAL.tealLight);
    drawText(c, this.notice.text, x + 10, 87, PAL.text);
  }

  // ---- top screen: chat log ------------------------------------------------------

  private renderLog() {
    const { top } = this.ctx.screens;
    const c = top.ctx;
    const net = this.net;
    paperBg(c);

    // Message display (clipped to the log viewport).
    c.save();
    c.beginPath();
    c.rect(LOG_X, LOG_TOP, SCREEN_W - LOG_X, LOG_BOTTOM - LOG_TOP);
    c.clip();
    const position = Math.round(this.presentedLogPosition);
    const selectedDrawing = this.scroll > 0 ? this.copyTarget() : undefined;
    for (let i = this.log.length - 1; i >= 0; i--) {
      const e = this.log[i];
      const h = entryHeight(e);
      const bottom = LOG_BOTTOM + e.bottom - position + this.presentedRoomY;
      if (bottom <= LOG_TOP) break;
      const y = bottom - h;
      if (y >= LOG_BOTTOM) continue;
      if (e.kind === "notice") drawNotice(c, LOG_X, y, e);
      else drawMessage(c, LOG_X, y, e.from, e.bmp);
      if (e === selectedDrawing) frame(c, LOG_X, y, COMPOSE_W + 2, h, PAL.tealDark);
    }
    c.restore();

    // Left strip: signal, room letter, scroll bar.
    c.fillStyle = PAL.panel;
    c.fillRect(0, 0, STRIP_W, SCREEN_H);
    c.fillStyle = PAL.panelEdge;
    c.fillRect(STRIP_W, 0, 1, SCREEN_H);
    signal(c, 5, 3, net.status === "online" ? 4 : net.status === "connecting" ? 1 : 0);
    roomTile(c, 3, SCREEN_H - 19, ROOM_NAMES[this.chatRoom ?? 0], 16);
    rrect(c, SCROLLBAR.x, SCROLLBAR.y, SCROLLBAR.w, SCROLLBAR.h, PAL.paper, PAL.keyEdge);
    const messages = this.log.filter((entry) => entry.kind === "msg");
    const lastIndex = Math.max(0, messages.length - 1);
    const bottom = SCROLLBAR.y + SCROLLBAR.h - THUMB_H / 2;
    const pitch = Math.min(MESSAGE_TICK_PITCH, (SCROLLBAR.h - THUMB_H) / Math.max(1, lastIndex));
    const tickY = (index: number) => Math.round(bottom - (lastIndex - index) * pitch);
    for (const [index, message] of messages.entries()) {
      const y = tickY(index);
      c.fillStyle = FAVORITE_COLORS[message.from.color];
      c.fillRect(SCROLLBAR.x + 2, y - 1, SCROLLBAR.w - 4, 2);
    }
    // Map the paper position to the packed message ticks, including during a drag or animation.
    const next = messages.findIndex((message) => message.bottom > position);
    let markerIndex = next < 0 ? lastIndex : 0;
    if (next > 0) {
      const previous = messages[next - 1].bottom;
      const progress = (position - previous) / (messages[next].bottom - previous);
      markerIndex = next - 1 + progress;
    }
    const markerY = tickY(markerIndex);
    c.fillStyle = PAL.tealDark;
    c.fillRect(SCROLLBAR.x - 4, markerY - 2, 2, 5);
    c.fillRect(SCROLLBAR.x - 2, markerY - 1, 1, 3);
    const member = this.profileMember;
    if (member) this.renderProfile(c, member);
  }

  private renderProfile(c: CanvasRenderingContext2D, member: Member) {
    const x = LOG_X;
    const y = 68;
    const w = COMPOSE_W + 2;
    const color = FAVORITE_COLORS[member.color];
    rrect(c, x, y, w, 54, PAL.paper, color);
    c.fillStyle = tint(color, 0.65);
    c.fillRect(x + 1, y + 1, w - 2, 15);
    drawText(c, member.nickname, x + 6, y + 2, inkFor(member.color));

    const message = this.net.isMuted(member.id) ? "" : member.message ?? "";
    let line = "";
    let lineY = y + 19;
    for (const ch of message) {
      if (measure(line + ch) > w - 12) {
        drawText(c, line.trimEnd(), x + 6, lineY, PAL.text);
        lineY += FONT_HEIGHT;
        line = "";
      }
      line += !line && ch === " " ? "" : ch;
    }
    drawText(c, line, x + 6, lineY, PAL.text);
  }

  private renderMemberBar(c: CanvasRenderingContext2D) {
    const { x, y, w, h } = MEMBER_HEADER;
    c.fillStyle = PAL.panel;
    c.fillRect(x, y, w, h);
    c.fillStyle = PAL.panelEdge;
    c.fillRect(x, y + h - 1, w, 1);
    const { chips, more } = this.memberBar();
    for (const { member, rect: { x, y, w, h } } of chips) {
      const color = FAVORITE_COLORS[member.color];
      const selected = this.profileId === member.id || this.pressed === "member:" + member.id;
      rrect(c, x, y, w, h, tint(color, selected ? 0.38 : 0.68), color);
      drawText(c, member.nickname, x + 3, y, inkFor(member.color));
    }
    if (more !== null) {
      const { x, y, w, h } = MEMBER_MORE;
      const state = this.pressed === "member:more" ? "down" : "up";
      button(c, x, y, w, h, state);
      label(c, more === 0 ? "←" : "→", x, y, w, h, state);
    }
  }

  // ---- bottom screen: composer ---------------------------------------------------

  private renderTool(c: CanvasRenderingContext2D, id: string, { x, y, w, h }: Rect) {
    const comp = this.composer;
    const on = id === comp.tool || id === comp.size || id === "kb:" + this.kbMode;
    const state: ButtonState = this.pressed === id || this.toolPress?.id === id ? "down" : on ? "on" : "up";
    const background = id === "pen" && this.rainbowHue !== null
      ? `hsl(${this.rainbowHue}, 70%, ${state === "down" ? 68 : 82}%)`
      : undefined;
    button(c, x, y, w, h, state, undefined, background);
    const cx = x + Math.floor(w / 2);
    const cy = y + Math.floor(h / 2) + (state === "down" ? 1 : 0);
    if (id.startsWith("kb:")) label(c, KB_ICON[id.slice(3) as KeyboardMode], x, y, w, h, state);
    else this.keyboard?.toolIcon(c, id, cx, cy);
  }

  private renderComposer(now: number) {
    const { bottom } = this.ctx.screens;
    const c = bottom.ctx;
    const comp = this.composer;
    paperBg(c);
    this.renderMemberBar(c);

    // Tool column.
    const column = TOOL_COLUMN;
    c.fillStyle = PAL.panel;
    c.fillRect(column.x, column.y, column.w, column.h);
    c.fillStyle = PAL.panelEdge;
    c.fillRect(column.x + column.w - 1, column.y, 1, column.h);
    for (const { x, y, w, h } of TOOL_DIVIDERS) c.fillRect(x, y, w, h);
    if (this.log.length > 1) {
      const rail = HISTORY_RAIL;
      const thumb = Math.round(this.railY(this.presentedLogPosition) - THUMB_H / 2);
      rrect(c, rail.x + 1, rail.y, rail.w - 3, rail.h, PAL.panel, PAL.keyEdge);
      rrect(c, rail.x, thumb, rail.w - 1, THUMB_H, this.railGrab ? PAL.tealPress : PAL.tealLight, PAL.tealDark);
      c.fillStyle = PAL.tealDark;
      c.fillRect(2, thumb + 3, 4, 1);
    }
    for (const { id, r } of TOOLS) this.renderTool(c, id, r);

    // Composition box.
    const me = this.me();
    this.composerInk ??= new InkCanvas(comp.bitmap.w, comp.bitmap.h);
    if (comp.inkDirty) {
      this.composerInk.update(comp.bitmap);
      comp.inkDirty = false;
    }
    drawMessage(c, BOX.x, BOX.y, me, comp.bitmap, this.composerInk.canvas);
    if (this.blink && !this.drawing && !this.drag?.out) {
      c.fillStyle = PAL.teal;
      c.fillRect(INK_AREA.x + comp.cursorX - 1, INK_AREA.y + comp.cursorLine * COMPOSE_LINE_H + 2, 1, 12);
    }

    // Keyboard.
    rrect(c, KB_PANEL.x, KB_PANEL.y, KB_PANEL.w, KB_PANEL.h, PAL.paper, PAL.panelEdge);
    if (this.keyboard) {
      this.keyboard.drawKeys(c, this.keys, {
        shift: this.shift || this.physical.shift,
        caps: this.caps || this.physical.caps,
        katakana: this.katakana,
        drag: this.drag,
        cursor: this.kbCursor,
        down: this.keysDown,
        returning: this.returningKey,
      });
    } else {
      label(c, this.keyboardFailed ? "Reload to use the keyboard." : "Loading keyboard…", KB.x, KB.y, KB.w, KB.h, "up");
    }

    // Exit / SEND / COPY / CLEAR.
    for (const { id, label: text, r: { x, y, w, h } } of SIDE_BTNS) {
      const state: ButtonState = this.pressed === id ? "down" : "up";
      button(c, x, y, w, h, state);
      if (id === "exit") label(c, "×", x, y, w, h, state);
      else {
        this.keyboard?.toolIcon(c, id, x + Math.floor(w / 2), y + 8 + (state === "down" ? 1 : 0));
        label(c, text, x, y + 11, w, h - 11, state);
      }
    }

    this.keyboard?.drawDraggedGlyph(c, this.drag, this.returningKey, now);
    if (this.notice) this.renderNotice(c);
    if (this.profileMember) {
      const { x, y, w, h } = PROFILE_CLOSE;
      const state = this.pressed === "profile:close" ? "down" : "up";
      button(c, x, y, w, h, state);
      label(c, "Close", x, y, w, h, state);
    }
  }
}

// ---- helpers -------------------------------------------------------------------

/** Room entry, exit and birthday system banners. */
function drawNotice(c: CanvasRenderingContext2D, x: number, y: number, e: LogEntry & { kind: "notice" }) {
  const col = FAVORITE_COLORS[e.who.color];
  const w = COMPOSE_W + 2;
  rrect(c, x, y, w, 13, tint(col, 0.9), col);
  if (e.verb === "birthday") {
    const cx = drawText(c, "Happy birthday, ", x + 4, y, PAL.text);
    drawText(c, e.who.nickname + "!", cx, y, inkFor(e.who.color));
    return;
  }
  let cx = drawText(c, e.verb === "entering" ? "Now entering" : "Now leaving", x + 4, y, PAL.text);
  roomTile(c, cx + 1, y + 1, ROOM_NAMES[e.room], 11, roomAccent(e.who.color));
  cx = drawText(c, ":", cx + 14, y, PAL.text);
  drawText(c, e.who.nickname, cx + 3, y, inkFor(e.who.color));
}

/** PictureChat title with an illustrated pencil underline. */
function drawTitle(c: CanvasRenderingContext2D, cx: number, y: number, colors: ReturnType<typeof roomAccent>) {
  const s = CHAT_NAME;
  // double-strike for a bold title
  const x = Math.floor(cx - (measure(s) + 1) / 2);
  drawText(c, s, x, y, colors.dark);
  drawText(c, s, x + 1, y, colors.dark);
  c.fillStyle = colors.base;
  for (let i = 0; i < measure(s) + 1; i++) c.fillRect(x + i, y + 14 + (Math.floor(i / 3) % 2), 1, 1);
}

/** True when a message contains rainbow-pen ink. */
export function hasRainbowInk(bmp: InkBitmap): boolean {
  for (let i = 0; i < bmp.px.length; i++) if (bmp.px[i] >= INK_RAINBOW_FIRST) return true;
  return false;
}
