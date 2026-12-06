import { SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel, panel } from "../../../os/ui/draw";
import { Osk, OSK_H, OSK_W, type OskKey } from "../../../os/ui/keyboard";
import type { Button, TextModifiers, TouchEvent } from "../../../os/types";
import { drawText, measure } from "../../../screens/font";
import { failureOf, isAbort } from "../api/types";
import { failureSentence } from "../collection";
import type { Control, Host, Page } from "../host";
import { color, drawLines, header, paper, riffle, wrapLines } from "../theme";

export interface TextEntryOptions {
  title: string;
  /** Accessible name of the field. */
  label: string;
  hint: string;
  initial?: string;
  maxLength: number;
  /** Shown on the confirm button. */
  confirm: string;
  /** Uppercase as typed (login codes). */
  upper?: boolean;
  multiline?: boolean;
  /** Resolve to leave the page; reject with a message to stay and show it. */
  submit(value: string, signal: AbortSignal, host: Host): Promise<void> | void;
  /** Explain a failure in the app's voice. */
  explain?(error: unknown): string;
}

const OSK_X = Math.round((SCREEN_W - OSK_W) / 2);
const OSK_Y = 58;

/**
 * Text entry with the system's on-screen keyboard: the text appears large on
 * the top screen as it is written. A physical keyboard types into it too.
 */
export class TextEntryPage implements Page {
  readonly defaultFocus = "confirm";
  #host!: Host;
  #osk = new Osk(OSK_X, OSK_Y);
  #pressedKey: OskKey | null = null;
  #value: string;
  #error = "";
  #sending = false;
  #controller = new AbortController();

  constructor(readonly options: TextEntryOptions) {
    this.#value = options.initial ?? "";
  }

  get title() {
    return this.options.title;
  }

  enter(host: Host) {
    this.#host = host;
  }

  leave() {
    this.#controller.abort();
  }

  wantsText() {
    return !this.#sending;
  }

  textField() {
    return { label: this.options.label, value: this.#value };
  }

  submitText(value: string) {
    this.#value = this.#clean(value);
    void this.#submit();
  }

  #clean(value: string) {
    let text = this.options.multiline ? value.replace(/\r\n?/g, "\n") : value.replace(/[\r\n]+/g, " ");
    if (this.options.upper) text = text.toUpperCase();
    return Array.from(text).slice(0, this.options.maxLength).join("");
  }

  #type(ch: string) {
    if (this.#sending) return;
    this.#error = "";
    if (ch === "\b") {
      const chars = Array.from(this.#value);
      chars.pop();
      this.#value = chars.join("");
      this.#host.sound("key");
    } else if (ch === "\n") {
      if (this.options.multiline && Array.from(this.#value).length < this.options.maxLength) {
        this.#value += "\n";
        this.#host.sound("key");
      } else void this.#submit();
    } else {
      const next = this.#clean(this.#value + ch);
      if (next === this.#value) {
        this.#host.sound("error");
        return;
      }
      this.#value = next;
      this.#host.sound("key");
    }
    this.#host.invalidate(true, true);
  }

  text(ch: string, _modifiers?: TextModifiers) {
    this.#type(ch === "Backspace" ? "\b" : ch === "Enter" ? "\n" : ch);
  }

  async #submit() {
    if (this.#sending) return;
    const value = this.#value.trim();
    if (!value) {
      this.#error = "Write something first.";
      this.#host.sound("error");
      this.#host.invalidate(true, true);
      return;
    }
    this.#sending = true;
    this.#error = "";
    this.#host.invalidate(true, true);
    try {
      await this.options.submit(value, AbortSignal.any([this.#controller.signal, this.#host.signal]), this.#host);
    } catch (error) {
      if (isAbort(error)) return;
      this.#error = this.options.explain?.(error) ?? failureSentence(failureOf(error), undefined, this.#host.source.name);
      this.#host.sound("error");
      this.#host.announce(this.#error);
    } finally {
      this.#sending = false;
      this.#host.invalidate(true, true);
    }
  }

  controls(): Control[] {
    const host = this.#host;
    return [
      { id: "cancel", label: "Cancel", rect: { x: 8, y: 160, w: 72, h: 26 }, disabled: this.#sending, run: () => { host.sound("back"); host.pop(); } },
      { id: "erase", label: "Erase a character", short: "←", rect: { x: 92, y: 160, w: 40, h: 26 }, disabled: this.#sending || !this.#value, run: () => this.#type("\b") },
      { id: "confirm", label: this.options.confirm, kind: "primary", rect: { x: 144, y: 160, w: 104, h: 26 }, disabled: this.#sending, run: () => void this.#submit() },
    ];
  }

  button(b: Button, down: boolean) {
    if (!down) return false;
    if (b === "Y") {
      this.#type("\b");
      return true;
    }
    if (b === "START") {
      void this.#submit();
      return true;
    }
    return false;
  }

  touch(e: TouchEvent) {
    if (this.#sending) return;
    const key = this.#osk.hit(e.x, e.y);
    if (e.phase === "down") {
      this.#pressedKey = key;
      this.#host.invalidate(false, true);
    } else if (e.phase === "move") {
      if (key !== this.#pressedKey) {
        this.#pressedKey = null;
        this.#host.invalidate(false, true);
      }
    } else if (e.phase === "up") {
      const pressed = this.#pressedKey;
      this.#pressedKey = null;
      if (pressed && key === pressed) {
        const ch = this.#osk.press(pressed);
        if (ch !== null) this.#type(ch);
        else this.#host.sound("tap");
      }
      this.#host.invalidate(false, true);
    }
  }

  tick() {
    return this.#sending ? { top: true } : { top: Math.floor(this.#host.time / 500) % 2 !== Math.floor((this.#host.time - 17) / 500) % 2 };
  }

  status() {
    return this.#error || (this.#sending ? "Sending…" : this.options.hint);
  }

  drawTop(c: CanvasRenderingContext2D) {
    paper(c, true);
    header(c, this.options.title, this.#host.source.name);
    drawLines(c, wrapLines(this.options.hint, 210), 28, 24, color.muted, 3);
    panel(c, 26, 66, 214, 82, 2, color.shade);
    panel(c, 24, 64, 214, 82, 2, color.card, color.accentDark);
    const lines = wrapLines(this.#value, 196);
    const shown = lines.slice(-6);
    shown.forEach((line, i) => drawText(c, line, 32, 70 + i * 12, color.ink));
    if (!this.#sending && Math.floor(this.#host.time / 500) % 2 === 0) {
      const last = shown[shown.length - 1] ?? "";
      const caretX = 32 + measure(last) + 1;
      c.fillStyle = color.accentDark;
      c.fillRect(caretX, 70 + Math.max(0, shown.length - 1) * 12, 1, 11);
    }
    const count = `${Array.from(this.#value).length}/${this.options.maxLength}`;
    drawText(c, count, 236 - measure(count), 150, color.muted);
    if (this.#sending) riffle(c, 128, 164, this.#host.time);
    else if (this.#error) drawBold(c, fitLabel(this.#error, 216), 24, 166, color.heart);
  }

  drawBottom(c: CanvasRenderingContext2D) {
    paper(c);
    drawBold(c, fitLabel(this.options.label, 240), 8, 4, color.ink);
    if (this.#error) drawText(c, fitLabel(this.#error, 240), 8, 22, color.heart);
    else drawText(c, "Y erases.  START sends.", 8, 22, color.muted);
    if (this.#sending) {
      panel(c, OSK_X - 3, OSK_Y - 3, OSK_W + 6, OSK_H + 6, 3, color.paper, color.edge);
      drawText(c, "Sending…", 104, OSK_Y + 38, color.muted);
      return;
    }
    this.#osk.draw(c, color.accent, this.#pressedKey);
  }
}
