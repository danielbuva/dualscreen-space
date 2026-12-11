import { SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel, panel } from "../../../os/ui/draw";
import { Osk, OSK_H, OSK_W, type OskKey } from "../../../os/ui/keyboard";
import type { Button, TextModifiers, TouchEvent } from "../../../os/types";
import { drawText, measure } from "../../../screens/font";
import { failureOf, isAbort } from "../api/types";
import { failureSentence } from "../collection";
import type { Control, Host, Page } from "../host";
import { barControls } from "./common";
import { color, drawLines, header, paper, riffle, rifflePhase, wrapLines } from "../theme";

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
  /** One-line entry: sample queries shown under the field until there is history. */
  examples?: readonly string[];
  /** One-line entry: what can be found, drawn as small cards under the field. */
  finds?: readonly ("Flipbooks" | "Creators" | "Channels")[];
  /** Whether the value is complete enough to confirm; the confirm slot greys until it is. */
  ready?(value: string): boolean;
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
  #drawnPose?: boolean | number;

  constructor(readonly options: TextEntryOptions) {
    this.#value = options.initial ?? "";
    // Codes are capitals, so the keys say so.
    if (options.upper) this.#osk.caps = true;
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

  #typedAt = -Infinity;

  #type(ch: string) {
    if (this.#sending) return;
    this.#typedAt = this.#host.time;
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
      ...this.#chips(),
      ...barControls([
        { id: "cancel", label: "Cancel", disabled: this.#sending, run: () => { host.sound("back"); host.pop(); } },
        { id: "erase", label: "Erase a character", short: "Erase", disabled: this.#sending || !this.#value, run: () => this.#type("\b") },
        { id: "confirm", label: this.options.confirm, disabled: this.#sending || (this.options.ready ? !this.options.ready(this.#value) : false), run: () => void this.#submit() },
      ]),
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
    if (e.phase === "cancel") {
      if (this.#pressedKey) this.#host.invalidate(false, true);
      this.#pressedKey = null;
      return;
    }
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

  get #topPose() {
    const time = this.#host.time;
    if (this.#sending) return rifflePhase(time);
    const typing = this.options.multiline || time - this.#typedAt < 1500;
    return !typing || Math.floor(time / 500) % 2 === 0;
  }

  tick() {
    if (this.#topPose !== this.#drawnPose) return { top: true };
  }

  status() {
    return this.#error || (this.#sending ? "Sending…" : this.options.hint);
  }

  drawTop(c: CanvasRenderingContext2D) {
    this.#drawnPose = this.#topPose;
    paper(c, true);
    header(c, this.options.title, this.#host.source.name);
    drawLines(c, wrapLines(this.options.hint, 210), 28, 24, color.muted, 3);
    if (!this.options.multiline) return this.#drawLine(c);
    panel(c, 26, 66, 214, 82, 2, color.shade);
    panel(c, 24, 64, 214, 82, 2, color.card, color.accentDark);
    const lines = wrapLines(this.#value, 196);
    const shown = lines.slice(-6);
    shown.forEach((line, i) => drawText(c, line, 32, 70 + i * 12, color.ink));
    if (this.#drawnPose === true) {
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

  /** Sample queries as chips above the keyboard: a tap searches for one. */
  #chips(): Control[] {
    if (this.options.multiline || !this.options.examples?.length || this.#value) return [];
    const out: Control[] = [];
    let x = 8 + measure("Try") + 8, y = 8;
    for (const example of this.options.examples) {
      const w = measure(example) + 12;
      if (x + w > 248) {
        x = 8 + measure("Try") + 8;
        y += 20;
      }
      if (y > 28) break;
      const rect = { x, y, w, h: 15 };
      out.push({
        id: `try-${example}`, label: `Search for ${example}`, short: example, rect, group: "Examples",
        disabled: this.#sending,
        run: () => {
          this.#value = example;
          void this.#submit();
        },
      });
      x += w + 4;
    }
    return out;
  }

  /** One-line entry (search): a slim field with a blinking caret. */
  #drawLine(c: CanvasRenderingContext2D) {
    panel(c, 26, 66, 206, 20, 2, color.shade);
    panel(c, 24, 64, 206, 20, 2, color.card, color.accentDark);
    let text = this.#value;
    while (text && measure(text) > 190) text = text.slice(1);
    drawText(c, text, 31, 68, color.ink);
    if (this.#drawnPose === true) {
      c.fillStyle = color.accentDark;
      c.fillRect(31 + measure(text) + 1, 67, 2, 14);
    }
    if (this.#sending) riffle(c, 128, 110, this.#host.time);
    else if (this.#error) drawBold(c, fitLabel(this.#error, 216), 24, 96, color.heart);
    else if (this.options.finds?.length) {
      drawText(c, "You can find", 28, 98, color.muted);
      this.options.finds.slice(0, 3).forEach((find, i) => {
        const x = 28 + i * 70, y = 114;
        findGlyph(c, find, x + 22, y + 6);
        const label = fitLabel(find, 58);
        drawText(c, label, x + Math.round((60 - measure(label)) / 2), y + 30, color.ink);
      });
    }

  }

  drawBottom(c: CanvasRenderingContext2D) {
    paper(c);
    if (this.options.multiline || !this.options.examples?.length) drawBold(c, fitLabel(this.options.label, 240), 8, 4, color.ink);
    else if (!this.#value) drawText(c, "Try", 8, 9, color.muted);
    if (this.#error) drawText(c, fitLabel(this.#error, 240), 8, 40, color.heart);
    this.#osk.draw(c, color.accent, this.#pressedKey);
    if (this.#sending) {
      // The keyboard stays in view, greyed, while the words go.
      c.fillStyle = "rgba(253, 248, 238, 0.6)";
      c.fillRect(OSK_X - 3, OSK_Y - 3, OSK_W + 6, OSK_H + 6);
      drawBold(c, "Sending…", 128 - measure("Sending…") / 2, 22, color.muted);
    }
  }
}

/** Small original pictograms for what search finds. */
function findGlyph(c: CanvasRenderingContext2D, kind: string, x: number, y: number) {
  if (kind === "Flipbooks") {
    for (let i = 2; i >= 0; i--) panel(c, x + i * 3, y + 6 - i * 3, 14, 12, 1, i ? color.paper : "#ffffff", color.edge);
    c.fillStyle = color.accent;
    c.fillRect(x + 5, y + 12, 3, 3);
  } else if (kind === "Creators") {
    c.fillStyle = color.accentDark;
    c.fillRect(x + 6, y + 2, 6, 6);
    c.fillRect(x + 3, y + 10, 12, 8);
  } else {
    panel(c, x, y + 2, 18, 16, 1, "#ffffff", color.accentDark);
    c.fillStyle = color.accent;
    c.fillRect(x + 1, y + 3, 16, 3);
    c.fillStyle = color.ink;
    c.fillRect(x + 4, y + 9, 10, 1);
    c.fillRect(x + 4, y + 12, 7, 1);
  }
}
