import { duration, ease, prefersReducedMotion, Tween } from "../../../motion/tokens";
import { drawBold, drawTextScaled, fitLabel, panel } from "../../../os/ui/draw";
import { drawText, measure } from "../../../screens/font";
import { COMMUNITY } from "../api/community";
import type { Control, Host, Page } from "../host";
import { backItem, barControls } from "./common";
import { readInterest, setInterest, StudioInterestError } from "../studioInterest";
import { color, drawLines, header, iconLink, paper, riffle, rifflePhase, wrapLines } from "../theme";
import { bigTile } from "./extras";
import { drawFit } from "../images";
import type { FlipnoteSummary } from "../api/types";
import { SCREEN_W } from "@dualscreen/shared";
import type { StudioInterestState } from "../../../../../shared/src/studioInterest";

type C = CanvasRenderingContext2D;

const TILE = { x: 48, y: 18, w: 160, h: 38 };

/** Three poses of a little sketched figure, riffled on the drafting pad. */
const POSES: readonly (readonly [number, number, number, number][])[] = [
  // [x0, y0, x1, y1] strokes relative to the figure's origin.
  [[6, 6, 6, 16], [6, 9, 1, 13], [6, 9, 11, 13], [6, 16, 2, 23], [6, 16, 10, 23]],
  [[6, 6, 6, 16], [6, 9, 2, 6], [6, 9, 11, 12], [6, 16, 3, 22], [6, 16, 11, 21]],
  [[6, 6, 6, 16], [6, 9, 1, 5], [6, 9, 11, 5], [6, 16, 1, 21], [6, 16, 12, 21]],
];
const POSE_STEPS = POSES[0].length + 3;

function figureStep(step: number) {
  const drawn = step % POSE_STEPS;
  // The last two steps hold the same finished pose.
  return step % (POSE_STEPS * POSES.length) - Math.max(0, drawn - POSE_STEPS + 2);
}

function stroke(c: C, x0: number, y0: number, x1: number, y1: number) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 0; i <= steps; i++) {
    c.fillRect(Math.round(x0 + (x1 - x0) * i / steps), Math.round(y0 + (y1 - y0) * i / steps), 1, 1);
  }
}

/**
 * Studio: making flipbooks here isn't built. This page asks, honestly,
 * whether people want it, and keeps a real count.
 */
export class StudioPage implements Page {
  readonly title = "Studio";
  get defaultFocus() {
    return this.#error && !this.#state ? "retry" : this.#state?.interested ? "withdraw" : "interest";
  }
  lastFocus?: string;
  #host!: Host;
  #state?: StudioInterestState;
  #error?: StudioInterestError;
  #busy = false;
  #covered = false;
  #controller = new AbortController();
  #shown = 0;
  #reduced = prefersReducedMotion();
  #counting = -1;
  #flip = new Tween(duration.short, ease.out, 1);
  #previous?: number;
  /** The flipbook this was opened from, shown on the pad: "would you remix this?" */
  #from?: FlipnoteSummary;

  constructor(from?: FlipnoteSummary) {
    this.#from = from;
  }

  enter(host: Host) {
    this.#host = host;
    void this.#run(readInterest);
  }

  leave() {
    this.#controller.abort();
  }

  suspend() {
    this.#covered = true;
  }

  resume() {
    this.#covered = false;
  }

  get #current() {
    return !this.#covered && !this.#controller.signal.aborted && !this.#host.signal.aborted;
  }

  #flipFrom(count: number) {
    this.#previous = count;
    this.#flip.retarget(0, this.#host.time, 0);
    this.#flip.retarget(1, this.#host.time, duration.short);
  }

  async #run(request: (signal: AbortSignal) => Promise<StudioInterestState>, before?: StudioInterestState) {
    if (this.#busy) return;
    this.#busy = true;
    if (before) this.#error = undefined;
    this.#host.invalidate(true, true);
    const signal = AbortSignal.any([this.#controller.signal, this.#host.signal]);
    try {
      const state = await request(signal);
      signal.throwIfAborted();
      if (this.#state && state.count !== this.#state.count) this.#flipFrom(this.#state.count);
      this.#state = state;
      this.#error = undefined;
      if (this.#current) this.#host.announce(this.#countSentence(state));
    } catch (error) {
      if (before) {
        this.#state = before;
        this.#votePop = -Infinity;
        this.#previous = undefined;
        this.#flip.retarget(1, this.#host.time, 0);
      }
      if (signal.aborted) return;
      this.#error = error instanceof StudioInterestError ? error : new StudioInterestError("server");
      if (this.#current) {
        this.#host.sound("error");
        this.#host.announce(this.#errorText());
      }
    } finally {
      this.#busy = false;
      if (this.#current) {
        this.#host.focus(this.defaultFocus);
        this.#host.invalidate(true, true);
      }
    }
  }

  #countSentence(state: StudioInterestState) {
    const people = state.count === 1 ? "1 person wants" : `${state.count} people want`;
    return `${people} to make Flipbooks.${state.interested ? " You're one of them." : ""}`;
  }

  /** When the last vote landed on the tile, for its rising +1 / −1. */
  #votePop = -Infinity;
  #voteDelta = 0;

  #vote(interested: boolean) {
    const before = this.#state;
    if (!before || this.#busy || !this.#current) return;
    // Counted on the spot, like a star; the server's answer then settles it, and a failure undoes it.
    this.#host.sound(interested ? "send" : "back");
    this.#voteDelta = interested ? 1 : -1;
    this.#votePop = this.#host.time;
    this.#flipFrom(before.count);
    this.#state = { count: Math.max(0, before.count + this.#voteDelta), interested };
    this.#host.focus(this.defaultFocus);
    void this.#run((signal) => setInterest(interested, signal), before);
  }

  controls(): Control[] {
    const host = this.#host;
    const out: Control[] = [];
    const state = this.#state;
    if (this.#error && !state) {
      // The vote stays in view, waiting, with the error and a retry under it.
      out.push({
        id: "interest", label: "I'd like to make Flipbooks!", short: "I'd make flipbooks", rect: TILE, disabled: true, run: () => {},
        draw: (c, look) => bigTile(c, TILE, "I'd make flipbooks", { ...look, disabled: true }, undefined, "Count me in"),
      });
      out.push({ id: "retry", label: "Try again", rect: { x: 96, y: 76, w: 64, h: 14 }, run: () => void this.#run(readInterest) });
    } else if (state?.interested) {
      out.push({
        id: "withdraw", label: "Take back my interest", short: "You're counted", rect: TILE, run: () => this.#busy || this.#vote(false),
        draw: (c, look) => bigTile(c, TILE, "You're counted ✓", look, undefined, "Tap to take it back"),
      });
    } else {
      out.push({
        // Stays focusable while a vote is in flight, so focus doesn't jump away; presses then do nothing.
        id: "interest", label: "I'd like to make Flipbooks!", short: "I'd make flipbooks", rect: TILE, disabled: !state, run: () => this.#busy || this.#vote(true),
        draw: (c, look) => bigTile(c, TILE, "I'd make flipbooks", { ...look, disabled: !state }, undefined, "Count me in"),
      });
    }
    out.push(...barControls([
      backItem(host),
      null,
      { id: "publish", label: `Post flipbooks on ${COMMUNITY.name}`, short: COMMUNITY.name, icon: iconLink, run: () => host.openExternal(COMMUNITY.site) },
    ]));
    return out;
  }

  tick() {
    const flipping = this.#previous !== undefined;
    if (flipping && this.#flip.done(this.#host.time)) this.#previous = undefined;
    // The sketch on the pad draws itself stroke by stroke at 8 fps, then moves to the next pose.
    const reduced = prefersReducedMotion();
    const motionChanged = reduced !== this.#reduced;
    this.#reduced = reduced;
    const pose = reduced ? 0 : Math.floor(this.#host.time / 125);
    const stops = this.#trace?.length;
    const changed = stops === undefined ? figureStep(pose) !== figureStep(this.#shown)
      : stops > 1 && pose % stops !== this.#shown % stops;
    this.#shown = pose;
    // Waiting on a request draws nothing new, except the "Counting…" riffle
    // before the first count, which moves every 120 ms.
    const counting = !this.#state && !this.#error ? rifflePhase(this.#host.time) : -1;
    const step = counting !== this.#counting;
    this.#counting = counting;
    return { top: changed || motionChanged, bottom: flipping || this.#host.time - this.#votePop < 650 || step };
  }

  status() {
    if (this.#error) return this.#state ? `${this.#countSentence(this.#state)} ${this.#errorText()}` : this.#errorText();
    return this.#state ? this.#countSentence(this.#state) : "Counting";
  }

  #errorText() {
    switch (this.#error?.kind) {
      case "offline": return "You're offline. The count will load when you reconnect.";
      case "rate": return "Too many tries from this network today. Try again tomorrow.";
      default: return "Couldn't load the count.";
    }
  }

  drawTop(c: C) {
    paper(c, true);
    header(c, "Studio", "Not built yet");
    const from = this.#from;
    const thumb = from
      ? this.#host.images.get(`thumb:${from.id}`, (signal) => this.#host.source.thumbnail(from.id, signal), performance.now())
      : undefined;
    if (from && thumb?.state === "ready" && thumb.bitmap) return this.#drawRemix(c, from, thumb.bitmap);
    // A drafting pad with its own little binding.
    panel(c, 34, 30, 116, 96, 2, color.shade);
    panel(c, 32, 28, 116, 96, 2, color.card, color.edge);
    c.fillStyle = color.accent;
    for (let x = 40; x < 144; x += 12) c.fillRect(x, 25, 3, 7);
    this.#drawFigure(c);
    // A pencil resting across the pad.
    c.fillStyle = "#f2b33d";
    for (let i = 0; i < 40; i++) c.fillRect(110 + i, 120 - Math.floor(i / 2), 3, 3);
    c.fillStyle = color.ink;
    c.fillRect(108, 121, 2, 2);
    c.fillStyle = color.heart;
    c.fillRect(149, 100, 3, 3);
    drawBold(c, from ? "Remix it?" : "Studio", 160, 32, color.ink);
    drawLines(c, wrapLines("Drawing your own flipbooks right here is something we're thinking about.", 86), 160, 50, color.ink, 7);
    drawLines(c, wrapLines("It isn't built yet. If you'd use it, say so on the touch screen. We count every browser once.", 212), 28, 136, color.muted, 3);
  }

  /** Where the pencil has traced on the remix pad, sampled from the frame's dark pixels. */
  #trace?: readonly (readonly [number, number])[];

  /** The chosen flipbook's first page on a big pad, with a pencil tracing its lines. */
  #drawRemix(c: C, from: FlipnoteSummary, bitmap: CanvasImageSource & { width: number; height: number }) {
    const px = 20, py = 30, pw = 128, ph = 96;
    panel(c, px - 2, py - 2, pw + 8, ph + 8, 2, color.shade);
    panel(c, px - 4, py - 4, pw + 8, ph + 8, 2, color.card, color.edge);
    c.fillStyle = color.accent;
    for (let x = px + 4; x < px + pw; x += 12) c.fillRect(x, py - 7, 3, 7);
    drawFit(c, bitmap, px, py, pw, ph);
    const path = prefersReducedMotion() ? undefined : this.#trace ??= tracePath(bitmap, px, py, pw, ph);
    if (path?.length) {
      const [tx, ty] = path[this.#shown % path.length];
      c.fillStyle = "#f2b33d";
      for (let i = 0; i < 12; i++) c.fillRect(tx + 1 + i, ty - 2 - i, 3, 3);
      c.fillStyle = color.ink;
      c.fillRect(tx, ty - 1, 2, 2);
    }
    drawText(c, fitLabel(`${from.title || "Untitled"} · ${from.creator.name}`, pw), px, py + ph + 8, color.accentDark);
    drawBold(c, "Remix it?", 160, 32, color.ink);
    drawLines(c, wrapLines("Your own take, drawn right here. Not built yet.", 88), 160, 50, color.ink, 6);
  }

  #drawFigure(c: C) {
    // Ghosts of the previous poses, then the current one drawn stroke by stroke.
    const step = this.#shown;
    const current = Math.floor(step / POSE_STEPS) % POSES.length;
    const drawn = step % POSE_STEPS;
    for (let back = 2; back >= 0; back--) {
      const pose = POSES[(current - back + POSES.length * 2) % POSES.length];
      c.fillStyle = back === 0 ? color.ink : back === 1 ? color.edge : color.rule;
      const ox = 80 + (back === 0 ? 0 : -back * 3), oy = 62;
      if (back > 0) {
        c.fillRect(ox + 4, oy, 5, 5);
        for (const [x0, y0, x1, y1] of pose) stroke(c, ox + x0, oy + y0, ox + x1, oy + y1);
        continue;
      }
      // The head first, then one stroke per frame, with the pencil tip at the newest line's end.
      let tip: readonly [number, number] = [ox + 6, oy];
      if (drawn >= 1) c.fillRect(ox + 4, oy, 5, 5);
      pose.slice(0, Math.max(0, drawn - 1)).forEach(([x0, y0, x1, y1]) => {
        stroke(c, ox + x0, oy + y0, ox + x1, oy + y1);
        tip = [ox + x1, oy + y1];
      });
      c.fillStyle = "#f2b33d";
      for (let i = 0; i < 9; i++) c.fillRect(tip[0] + 1 + i, tip[1] - 2 - i, 2, 2);
      c.fillStyle = color.ink;
      c.fillRect(tip[0], tip[1] - 1, 2, 2);
    }
    c.fillStyle = color.rule;
    c.fillRect(52, 88, 80, 1);
  }

  drawBottom(c: C) {
    paper(c);
    drawBold(c, "Would you make flipbooks?", 8, 2, color.ink);
    const state = this.#state;
    if (!state) {
      if (this.#error) drawText(c, fitLabel(this.#errorText(), 240), 128 - Math.min(240, measure(this.#errorText())) / 2, 58, color.heart);
      else {
        riffle(c, 128, 66, this.#host.time);
        drawText(c, "Counting…", 128 - measure("Counting…") / 2, 76, color.muted);
      }
      this.#drawWishes(c);
      return;
    }
    // The number flips like a page counter when it changes.
    const k = this.#flip.value(this.#host.time);
    const number = String(state.count);
    const width = measure(number) * 2;
    const x = Math.round(128 - width / 2);
    c.save();
    c.beginPath();
    c.rect(0, 58, SCREEN_W, 26);
    c.clip();
    if (k < 1 && this.#previous !== undefined) {
      const old = String(this.#previous);
      drawTextScaled(c, old, Math.round(128 - measure(old) - 70), Math.round(60 - k * 26), color.muted, 2);
      drawTextScaled(c, number, x - 70, Math.round(60 + (1 - k) * 26), color.accentDark, 2);
    } else drawTextScaled(c, number, x - 70, 60, color.accentDark, 2);
    c.restore();
    const line = state.count === 1 ? "person would make them" : "people would make them";
    drawText(c, line, x - 70 + width + 8, 66, color.ink);
    if (this.#error) {
      const text = fitLabel(this.#errorText(), 240);
      drawText(c, text, 128 - measure(text) / 2, 82, color.heart);
    }
    const pop = (this.#host.time - this.#votePop) / 600;
    if (pop >= 0 && pop < 1) {
      const sign = this.#voteDelta > 0 ? "+1" : "−1";
      drawBold(c, sign, x - 70 + width + 12 + measure(line), Math.round(66 - pop * 5), this.#voteDelta > 0 ? color.accentDark : color.muted);
    }
    this.#drawWishes(c);
  }

  /** What Studio would have: three small cards, a preview and not an editor. */
  #drawWishes(c: C) {
    const cards = [
      { label: "Pages", draw: (x: number, y: number) => {
        for (let i = 2; i >= 0; i--) panel(c, x + i * 3, y + 6 - i * 3, 16, 12, 1, i ? color.paper : "#ffffff", color.edge);
        c.fillStyle = color.accent;
        c.fillRect(x + 6, y + 12, 3, 3);
      } },
      { label: "Ghosts", draw: (x: number, y: number) => {
        c.fillStyle = color.rule;
        stroke(c, x + 4, y + 2, x + 4, y + 14);
        c.fillRect(x + 2, y, 4, 4);
        c.fillStyle = color.ink;
        stroke(c, x + 12, y + 2, x + 12, y + 14);
        c.fillRect(x + 10, y, 4, 4);
        stroke(c, x + 12, y + 6, x + 17, y + 3);
      } },
      { label: "Sound", draw: (x: number, y: number) => {
        c.fillStyle = color.accentDark;
        c.fillRect(x + 4, y + 10, 5, 4);
        c.fillRect(x + 8, y, 2, 12);
        c.fillRect(x + 8, y, 7, 2);
        c.fillRect(x + 13, y, 2, 10);
        c.fillRect(x + 10, y + 8, 5, 4);
      } },
    ];
    drawText(c, "Studio would have", 128 - measure("Studio would have") / 2, 94, color.muted);
    cards.forEach((card, i) => {
      const x = 28 + i * 68, y = 108;
      panel(c, x + 1, y + 2, 64, 42, 2, color.shade);
      panel(c, x, y, 64, 42, 2, "#ffffff", color.edge);
      card.draw(x + 24, y + 5);
      const label = fitLabel(card.label, 62);
      drawText(c, label, x + Math.round((64 - measure(label)) / 2), y + 26, color.ink);
    });
  }
}

/**
 * A walk along a picture's dark pixels, sampled on a 2px grid and ordered by
 * nearest neighbour, for the pencil to trace. Empty if pixels can't be read.
 */
function tracePath(bitmap: CanvasImageSource & { width: number; height: number }, x: number, y: number, w: number, h: number): [number, number][] {
  let data: Uint8ClampedArray;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const c = canvas.getContext("2d", { willReadFrequently: true });
    if (!c) return [];
    c.fillStyle = color.card;
    c.fillRect(0, 0, w, h);
    drawFit(c, bitmap, 0, 0, w, h);
    data = c.getImageData(0, 0, w, h).data;
  } catch {
    return [];
  }
  const points: [number, number][] = [];
  for (let j = 0; j < h; j += 2) {
    const row: [number, number][] = [];
    for (let i = 0; i < w; i += 2) {
      const k = (j * w + i) * 4;
      if (data[k] + data[k + 1] + data[k + 2] < 200) row.push([x + i, y + j]);
    }
    // Skip ground lines and borders: the pencil should go round the figure.
    if (row.length < (w / 2) * 0.4) points.push(...row);
  }
  const path: [number, number][] = [];
  let at = points.shift();
  while (at && path.length < 400) {
    path.push(at);
    let best = -1, dist = Infinity;
    points.forEach(([px, py], n) => {
      const d = (px - at![0]) ** 2 + (py - at![1]) ** 2;
      if (d < dist) { dist = d; best = n; }
    });
    at = best >= 0 ? points.splice(best, 1)[0] : undefined;
  }
  // About twenty stops, so a whole lap takes 2.5 s at 8 fps.
  const step = Math.max(1, Math.floor(path.length / 20));
  return path.filter((_, i) => i % step === 0);
}
