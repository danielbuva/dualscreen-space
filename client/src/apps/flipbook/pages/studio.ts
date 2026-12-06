import { duration, ease, prefersReducedMotion, Tween } from "../../../motion/tokens";
import { drawBold, drawTextScaled, fitLabel, panel } from "../../../os/ui/draw";
import { drawText, measure } from "../../../screens/font";
import { COMMUNITY } from "../api/community";
import { isAbort } from "../api/types";
import type { Control, Host, Page } from "../host";
import { readInterest, setInterest, StudioInterestError } from "../studioInterest";
import { color, drawLines, header, iconLink, paper, riffle, wrapLines } from "../theme";
import type { StudioInterestState } from "../../../../../shared/src/studioInterest";

type C = CanvasRenderingContext2D;

/** Three poses of a little sketched figure, riffled on the drafting pad. */
const POSES: readonly (readonly [number, number, number, number][])[] = [
  // [x0, y0, x1, y1] strokes relative to the figure's origin.
  [[6, 6, 6, 16], [6, 9, 1, 13], [6, 9, 11, 13], [6, 16, 2, 23], [6, 16, 10, 23]],
  [[6, 6, 6, 16], [6, 9, 2, 6], [6, 9, 11, 12], [6, 16, 3, 22], [6, 16, 11, 21]],
  [[6, 6, 6, 16], [6, 9, 1, 5], [6, 9, 11, 5], [6, 16, 1, 21], [6, 16, 12, 21]],
];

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
  readonly title = "Flipbook Studio";
  readonly defaultFocus = "interest";
  lastFocus?: string;
  #host!: Host;
  #state?: StudioInterestState;
  #error?: StudioInterestError;
  #busy = false;
  #controller = new AbortController();
  #shown = 0;
  #counting = -1;
  #flip = new Tween(duration.short, ease.out, 1);
  #previous?: number;

  enter(host: Host) {
    this.#host = host;
    void this.#run(readInterest);
  }

  leave() {
    this.#controller.abort();
  }

  async #run(request: (signal: AbortSignal) => Promise<StudioInterestState>) {
    if (this.#busy) return;
    this.#busy = true;
    this.#host.invalidate(true, true);
    try {
      const state = await request(AbortSignal.any([this.#controller.signal, this.#host.signal]));
      if (this.#state && state.count !== this.#state.count) {
        this.#previous = this.#state.count;
        this.#flip.retarget(0, this.#host.time, 0);
        this.#flip.retarget(1, this.#host.time);
      }
      this.#state = state;
      this.#error = undefined;
      this.#host.announce(this.#countSentence(state));
    } catch (error) {
      if (isAbort(error)) return;
      this.#error = error instanceof StudioInterestError ? error : new StudioInterestError("server");
      this.#host.sound("error");
    } finally {
      this.#busy = false;
      this.#host.invalidate(true, true);
    }
  }

  #countSentence(state: StudioInterestState) {
    const people = state.count === 1 ? "1 person wants" : `${state.count} people want`;
    return `${people} to make Flipbooks.${state.interested ? " You're one of them." : ""}`;
  }

  #vote(interested: boolean) {
    this.#host.sound(interested ? "send" : "back");
    void this.#run((signal) => setInterest(interested, signal)).then(() => {
      if (this.#state?.interested === interested) this.#host.focus(interested ? "withdraw" : "interest");
    });
  }

  controls(): Control[] {
    const host = this.#host;
    const out: Control[] = [];
    const state = this.#state;
    if (this.#error && !state) {
      out.push({ id: "retry", label: "Try again", kind: "primary", rect: { x: 64, y: 108, w: 128, h: 26 }, run: () => void this.#run(readInterest) });
    } else if (state?.interested) {
      out.push({ id: "withdraw", label: "Take back my interest", rect: { x: 40, y: 108, w: 176, h: 26 }, disabled: this.#busy, run: () => this.#vote(false) });
    } else {
      out.push({ id: "interest", label: "I'd like to make Flipbooks!", kind: "primary", rect: { x: 24, y: 108, w: 208, h: 28 }, disabled: this.#busy || !state, run: () => this.#vote(true) });
    }
    out.push(
      { id: "back", label: "Back", rect: { x: 8, y: 160, w: 64, h: 26 }, run: () => { host.sound("back"); host.pop(); } },
      { id: "publish", label: `Post flipbooks on ${COMMUNITY.name}`, short: COMMUNITY.name, icon: iconLink, rect: { x: 148, y: 160, w: 100, h: 26 }, run: () => host.openExternal(COMMUNITY.site) },
    );
    return out;
  }

  tick() {
    const riffling = !this.#flip.done(this.#host.time);
    // The sketch on the pad riffles slowly: one pose every 400 ms.
    const pose = prefersReducedMotion() ? 0 : Math.floor(this.#host.time / 400) % POSES.length;
    const changed = pose !== this.#shown;
    this.#shown = pose;
    // Waiting on a request draws nothing new, except the "Counting…" riffle
    // before the first count, which moves every 120 ms.
    const counting = !this.#state && !this.#error ? Math.floor(this.#host.time / 120) : -1;
    const step = counting !== this.#counting;
    this.#counting = counting;
    return { top: changed, bottom: riffling || step };
  }

  status() {
    if (this.#error) return this.#errorText();
    return this.#state ? this.#countSentence(this.#state) : "Counting";
  }

  #errorText() {
    switch (this.#error?.kind) {
      case "offline": return "You're offline. The count will load when you reconnect.";
      case "rate": return "Too many tries from this network today. Try again tomorrow.";
      default: return "The count couldn't load. Try again.";
    }
  }

  drawTop(c: C) {
    paper(c, true);
    header(c, "Studio", "Coming?");
    // A drafting pad with its own little binding.
    panel(c, 34, 30, 116, 96, 2, color.shade);
    panel(c, 32, 28, 116, 96, 2, color.card, color.edge);
    c.fillStyle = color.accent;
    for (let x = 40; x < 144; x += 12) c.fillRect(x, 25, 3, 7);
    // Ghosts of the previous poses, then the current one in ink.
    const current = this.#shown;
    for (let back = 2; back >= 0; back--) {
      const pose = POSES[(current - back + POSES.length * 2) % POSES.length];
      c.fillStyle = back === 0 ? color.ink : back === 1 ? color.edge : color.rule;
      const ox = 80 + (back === 0 ? 0 : -back * 3), oy = 62;
      c.fillRect(ox + 4, oy, 5, 5);
      for (const [x0, y0, x1, y1] of pose) stroke(c, ox + x0, oy + y0, ox + x1, oy + y1);
    }
    c.fillStyle = color.rule;
    c.fillRect(52, 88, 80, 1);
    // A pencil resting across the pad.
    c.fillStyle = "#f2b33d";
    for (let i = 0; i < 40; i++) c.fillRect(110 + i, 120 - Math.floor(i / 2), 3, 3);
    c.fillStyle = color.ink;
    c.fillRect(108, 121, 2, 2);
    c.fillStyle = color.heart;
    c.fillRect(149, 100, 3, 3);
    drawBold(c, "Flipbook Studio", 160, 32, color.ink);
    drawLines(c, wrapLines("Drawing your own flipbooks right here is something we're thinking about.", 86), 160, 50, color.ink, 6);
    drawLines(c, wrapLines("It isn't built yet. If you'd use it, say so on the touch screen. We count every browser once.", 212), 28, 136, color.muted, 3);
  }

  drawBottom(c: C) {
    paper(c);
    drawBold(c, "Would you make flipbooks?", 8, 6, color.ink);
    panel(c, 26, 30, 208, 70, 2, color.shade);
    panel(c, 24, 28, 208, 70, 2, color.card, color.edge);
    const state = this.#state;
    if (!state) {
      if (this.#error) drawLines(c, wrapLines(this.#errorText(), 188), 34, 40, color.ink, 4);
      else {
        riffle(c, 128, 54, this.#host.time);
        drawText(c, "Counting…", 128 - measure("Counting…") / 2, 74, color.muted);
      }
      return;
    }
    // The number flips like a page counter when it changes.
    const k = this.#flip.value(this.#host.time);
    const number = String(state.count);
    const width = measure(number) * 2;
    const x = Math.round(128 - width / 2);
    c.save();
    c.beginPath();
    c.rect(24, 30, 208, 32);
    c.clip();
    if (k < 1 && this.#previous !== undefined) {
      const old = String(this.#previous);
      drawTextScaled(c, old, Math.round(128 - measure(old)), Math.round(34 - k * 28), color.muted, 2);
      drawTextScaled(c, number, x, Math.round(34 + (1 - k) * 28), color.accentDark, 2);
    } else drawTextScaled(c, number, x, 34, color.accentDark, 2);
    c.restore();
    const line = state.count === 1 ? "person would like to make them" : "people would like to make them";
    drawText(c, line, 128 - measure(line) / 2, 62, color.ink);
    if (state.interested) drawText(c, "✓ You're counted. Thank you!", 128 - measure("✓ You're counted. Thank you!") / 2, 78, color.ok);
    else if (this.#error) drawText(c, fitLabel(this.#errorText(), 196), 30, 78, color.heart);
    drawText(c, "One per browser. No account needed.", 128 - measure("One per browser. No account needed.") / 2, 142, color.muted);
  }
}
