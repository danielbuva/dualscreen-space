import { prefersReducedMotion } from "../../../motion/tokens";
import { drawBold, fitLabel, panel } from "../../../os/ui/draw";
import { drawText, measure } from "../../../screens/font";
import { COMMUNITY } from "../api/community";
import type { Button } from "../../../os/types";
import type { Control, Host, Page } from "../host";
import { color, drawLines, header, paper, wrapLines } from "../theme";
import { backItem, barControls } from "./common";

type C = CanvasRenderingContext2D;

interface Topic {
  id: string;
  title: string;
  /** Short pages, turned with L and R like a manual. */
  pages: readonly string[];
}

const TOPICS: readonly Topic[] = [
  { id: "watch", title: "Watching", pages: [
    "Pick a page in the shelf to see it on the top screen. A opens it in the player.",
    "L and R, or the tabs at the shelf's edges, turn the shelf's pages. The tabs along the top change shelf.",
  ] },
  { id: "player", title: "The player", pages: [
    "A or START plays and pauses. Loop plays it round and round.",
    "While paused, L and R step one frame. Drag the frame bar to scrub.",
  ] },
  { id: "stars", title: "Stars", pages: [
    "Give a flipbook a star to say you liked it. Hold the star to give several.",
    "Stars and comments need a signed-in account. Sign in from the badge at the top of the title page.",
  ] },
  { id: "studio", title: "Studio", pages: [
    "Drawing flipbooks here isn't built yet.",
    "Tell us in Studio if you'd use it. We count every browser once.",
  ] },
  { id: "community", title: COMMUNITY.name, pages: [
    `Flipbooks come from the ${COMMUNITY.name} community.`,
    "Its own site opens in a new tab, where you can post your own.",
  ] },
];

const ROW = { x: 28, y: 22, w: 200, h: 22, gap: 4 };

/** Help: a list of topics below, the chosen one explained on the top screen. */
export class HelpPage implements Page {
  readonly title = "Help";
  readonly defaultFocus = "help-watch";
  lastFocus?: string;
  #host!: Host;
  #topic: Topic = TOPICS[0];
  #page = 0;

  enter(host: Host) {
    this.#host = host;
  }

  leave() {}

  controls(): Control[] {
    const rows: Control[] = TOPICS.map((topic, i) => {
      const rect = { x: ROW.x, y: ROW.y + i * (ROW.h + ROW.gap), w: ROW.w, h: ROW.h };
      return {
        id: `help-${topic.id}`, label: topic.title, kind: "row", rect, run: () => this.#pick(topic),
        draw: (c, look) => {
          const on = topic === this.#topic;
          c.fillStyle = color.shade;
          c.fillRect(rect.x, rect.y + 2, rect.w, rect.h);
          c.fillStyle = look.focused || on ? color.accentDark : color.edge;
          c.fillRect(rect.x, rect.y + (look.pressed ? 1 : 0), rect.w, rect.h);
          c.fillStyle = on ? color.accentSoft : color.card;
          c.fillRect(rect.x + 1, rect.y + 1 + (look.pressed ? 1 : 0), rect.w - 2, rect.h - 2);
          drawText(c, "?", rect.x + 8, rect.y + 5, color.accent);
          const label = fitLabel(topic.title, rect.w - 40);
          drawText(c, label, rect.x + Math.round((rect.w - measure(label)) / 2), rect.y + 5 + (look.pressed ? 1 : 0), color.ink);
        },
      };
    });
    const pages = this.#topic.pages.length;
    return [...rows, ...barControls([
      backItem(this.#host),
      this.#page > 0 ? { id: "page-back", label: "Back a page", short: "◄ Page", run: () => this.button("L", true) } : null,
      this.#page < pages - 1 ? { id: "page-next", label: "Next page", short: "Page ►", run: () => this.button("R", true) } : null,
    ])];
  }

  #pick(topic: Topic) {
    this.#topic = topic;
    this.#page = 0;
    this.#host.sound("select");
    this.#host.invalidate(true, true);
  }

  focusChanged(id: string) {
    const topic = TOPICS.find((t) => `help-${t.id}` === id);
    if (topic && topic !== this.#topic) {
      this.#topic = topic;
      this.#page = 0;
      this.#host.invalidate(true, true);
    }
  }

  button(b: Button, down: boolean) {
    if (!down || (b !== "L" && b !== "R")) return false;
    const next = this.#page + (b === "L" ? -1 : 1);
    if (next < 0 || next >= this.#topic.pages.length) return true;
    this.#page = next;
    this.#host.sound("scroll");
    this.#host.invalidate(true, true);
    if (next === this.#topic.pages.length - 1) this.#host.focus(next > 0 ? "page-back" : `help-${this.#topic.id}`);
    else this.#host.focus("page-next");
    return true;
  }

  /** The diagram's highlight pulses twice a second. */
  #pulse = 0;
  tick() {
    const pulse = prefersReducedMotion() ? 0 : Math.floor(this.#host.time / 250) % 2;
    if (pulse === this.#pulse) return undefined;
    this.#pulse = pulse;
    return { top: true, bottom: false };
  }

  status() {
    return `${this.#topic.title}, page ${this.#page + 1} of ${this.#topic.pages.length}. ${this.#topic.pages[this.#page]}`;
  }

  drawTop(c: C) {
    paper(c, true);
    const pages = this.#topic.pages;
    header(c, "Help", `${this.#page + 1}/${pages.length}`);
    drawBold(c, this.#topic.title, 28, 28, color.accentDark);
    drawLines(c, wrapLines(pages[this.#page], 112), 28, 48, color.ink, 8, 15);
    this.#diagram(c, 146, 26);
    const more = pages.length > 1 ? "L/R Pages" : "";
    if (more) drawText(c, more, 28, 172, color.muted);
  }

  /** A tiny sketch of the two screens with the part this topic is about picked out in orange. */
  #diagram(c: C, x: number, y: number) {
    const w = 96, h = 36;
    const top = { x, y, w, h }, bottom = { x, y: y + h + 6, w, h };
    for (const r of [top, bottom]) {
      panel(c, r.x + 2, r.y + 2, r.w, r.h, 2, color.shade);
      panel(c, r.x, r.y, r.w, r.h, 2, "#ffffff", color.ink);
    }
    c.fillStyle = color.ink;
    c.fillRect(x + 44, y + h + 1, 8, 4);
    const hi = (rx: number, ry: number, rw: number, rh: number, on: boolean) => {
      c.fillStyle = on ? (this.#pulse === 1 ? color.accentDark : color.accent) : color.rule;
      c.fillRect(rx, ry, rw, rh);
    };
    const id = this.#topic.id;
    const by = bottom.y;
    // The bottom bar, and its Studio slot.
    hi(x + 1, by + h - 6, w - 2, 5, false);
    hi(x + 64, by + h - 6, 31, 5, id === "studio");
    if (id === "community") {
      hi(x + 16, by + 6, 28, 16, false);
      hi(x + 52, by + 6, 28, 16, false);
      hi(x + 28, by + 25, 40, 4, true);
      hi(x + 20, y + 8, 56, 8, false);
      return;
    }
    // The shelf of pages, or the player's controls.
    if (id === "watch") {
      for (let i = 0; i < 6; i++) hi(x + 8 + (i % 3) * 28, by + 4 + Math.floor(i / 3) * 12, 24, 10, i === 0);
      hi(x + 4, y + 4, w - 8, h - 8, true);
      return;
    }
    hi(x + 4, y + 4, w - 8, h - 8, id === "player");
    hi(x + 4, by + 4, w - 8, 3, id === "player");
    hi(x + 4, by + 10, 36, 14, id === "stars");
    hi(x + 44, by + 10, 28, 14, id === "player");
  }

  drawBottom(c: C) {
    paper(c);
  }
}
