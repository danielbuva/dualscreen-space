import { prefersReducedMotion } from "../../motion/tokens";
import { fitLabel, panel } from "../../os/ui/draw";
import type { Rect } from "../../os/ui/nav";
import { drawText, measure } from "../../screens/font";
import { failureOf, isAbort, type FlipbookError, type FlipnoteSummary, type Page as Paged } from "./api/types";
import type { Control, Host } from "./host";
import { drawFit } from "./images";
import { color, edgeTab, noteCard, riffle, rifflePhase, type Notice } from "./theme";

type C = CanvasRenderingContext2D;

/** Bottom-screen layout shared by every grid page. */
export const GRID = {
  cols: 3,
  rows: 2,
  x: [17, 92, 167],
  y: [22, 84],
  w: 72,
  h: 56,
} as const;
export interface RowMetrics { count: number; x: number; y: number; w: number; h: number; gap: number }
export const ROWS: RowMetrics = { count: 4, x: 17, y: 22, w: 222, h: 28, gap: 4 };
export const STATE_RECT: Rect = { x: 12, y: 34, w: 232, h: 108 };
/** Page tabs on the screen edges, beside the shelf (the shelf spans 28..144). */
export const PREV: Rect = { x: 0, y: 58, w: 13, h: 56 };
export const NEXT: Rect = { x: 243, y: 58, w: 13, h: 56 };

const REVEAL_MS = 120;

export type Layout = "grid" | "rows";

export interface CollectionOptions<T> {
  id: string;
  layout: Layout;
  load(page: number, signal: AbortSignal): Promise<Paged<T>>;
  key(item: T): string;
  label(item: T): string;
  open(item: T): void;
  warm?: Control["warm"];
  /** Rows: the text drawn in each row. Grid cells draw thumbnails. */
  drawRow?(c: C, item: T, r: Rect, ink: string): void;
  thumbnail?(item: T): ((signal: AbortSignal) => Promise<Blob | null>) | undefined;
  empty: Notice;
  /** What the failure states call the content ("flipnotes", "comments"). */
  noun: string;
  /** Rows: their size and how many fit, when not the default. */
  rows?: RowMetrics;
  /** Rows: a scrollbar on the right showing where this screenful sits in the list. */
  scrollbar?: boolean;
  /** Grid: the two rows' tops, when the page keeps a header above the grid. */
  gridY?: readonly [number, number];
}

const SLIDE_MS = 120;

/**
 * A paged shelf of flipnotes, creators, channels or comments. It fetches one
 * provider page at a time as the person pages forward, shows six cells or four
 * rows per screen, and keeps its own loading, empty and failure states.
 */
export class Collection<T> {
  items: T[] = [];
  error?: FlipbookError;
  loading = false;
  loadedAt?: number;
  #pages = 0;
  #more = true;
  #view = 0;
  #controller?: AbortController;
  #host!: Host;
  #focusIndex = 0;
  #pendingTurn?: number;
  #paintedAt = -Infinity;
  #rifflePose = -1;
  /** The last page turn, so the new page slides in from the arrow's side. */
  #slide = { at: -Infinity, dir: 1 };

  constructor(readonly options: CollectionOptions<T>) {}

  get #rows() {
    return this.options.rows ?? ROWS;
  }

  get perView() {
    return this.options.layout === "grid" ? GRID.cols * GRID.rows : this.#rows.count;
  }

  get view() {
    return this.#view;
  }

  get focused(): T | undefined {
    return this.items[this.#focusIndex];
  }

  attach(host: Host) {
    this.#host = host;
    if (!this.#pages && !this.loading && !this.error) void this.#fetch();
  }

  /** Stop any request in flight. Loaded items stay for coming back. */
  detach() {
    this.#pendingTurn = undefined;
    this.#controller?.abort();
    this.#controller = undefined;
    if (this.loading) {
      this.loading = false;
      // Coming back resumes from where it stopped.
    }
  }

  /** Put an item first and show the first screenful, for something just made here. */
  prepend(item: T) {
    this.items.unshift(item);
    this.#view = 0;
    this.#focusIndex = 0;
  }

  /** Take an item out again, by key. */
  remove(key: string) {
    const at = this.items.findIndex((item) => this.options.key(item) === key);
    if (at >= 0) this.items.splice(at, 1);
  }

  reload() {
    this.detach();
    this.items = [];
    this.loadedAt = undefined;
    this.#pages = 0;
    this.#more = true;
    this.#view = 0;
    this.#focusIndex = 0;
    this.#turned = false;
    this.#slide.at = -Infinity;
    this.error = undefined;
    void this.#fetch();
  }

  retry() {
    this.error = undefined;
    void this.#fetch();
  }

  async #fetch() {
    if (this.loading || !this.#more || !this.#host) return;
    const controller = new AbortController();
    this.#controller = controller;
    const signal = AbortSignal.any([controller.signal, this.#host.signal]);
    this.loading = true;
    this.#host.invalidate(true, true);
    try {
      const page = await this.options.load(this.#pages + 1, signal);
      if (controller !== this.#controller) return;
      const seen = new Set(this.items.map(this.options.key));
      this.items.push(...page.items.filter((item) => !seen.has(this.options.key(item))));
      this.loadedAt ??= performance.now();
      this.#pages = page.page;
      this.#more = page.hasMore && page.items.length > 0;
      this.error = undefined;
      const next = this.#pendingTurn;
      if (next !== undefined && next < this.items.length) this.#show(next, 1);
      if (this.#turned) this.#prefetch();
    } catch (error) {
      if (isAbort(error) || controller !== this.#controller) return;
      this.error = failureOf(error);
      this.#host.sound("error");
      this.#host.announce(this.error.message);
    } finally {
      if (controller === this.#controller) {
        this.#pendingTurn = undefined;
        this.loading = false;
        this.#controller = undefined;
        this.#host.invalidate(true, true);
      }
    }
  }

  get canPrev() {
    return this.#view > 0;
  }

  get canNext() {
    return this.#view + this.perView < this.items.length || (this.#more && !this.error && this.items.length > 0);
  }

  turn(delta: 1 | -1) {
    if (delta < 0) this.#pendingTurn = undefined;
    if (delta < 0 && !this.canPrev) return false;
    if (delta > 0 && !this.canNext) return false;
    const next = this.#view + delta * this.perView;
    if (delta > 0 && next >= this.items.length) {
      // The provider page may already be loading.
      this.#pendingTurn = next;
      void this.#fetch();
      return true;
    }
    this.#show(next, delta);
    this.#prefetch();
    // Prefetch the following provider page while the last screenful is viewed.
    if (this.#view + this.perView * 2 > this.items.length) void this.#fetch();
    return true;
  }

  #turned = false;

  #show(view: number, dir: 1 | -1) {
    this.#view = this.#focusIndex = view;
    this.#slide = { at: prefersReducedMotion() ? -Infinity : performance.now(), dir };
    this.#turned = true;
    this.#host.focus(this.cellId(view));
  }

  /** Load the visible thumbnails first, then warm the next screenful within budget. */
  #prefetch() {
    const loader = this.options.thumbnail;
    if (!loader) return;
    const now = performance.now();
    const images = this.#host.images;
    const next = this.#view + this.perView;
    const end = Math.min(next + this.perView, this.items.length);
    for (let i = this.#view; i < end; i++) {
      const prefetch = i >= next;
      if (prefetch && !images.canPrefetch(now)) break;
      const item = this.items[i];
      const key = `thumb:${this.options.key(item)}`;
      if (prefetch && images.peek(key)) continue;
      const load = loader(item);
      if (load) images.get(key, load, now);
    }
  }

  cellId(index: number) {
    return `${this.options.id}-${index}`;
  }

  focusChanged(id: string) {
    const prefix = `${this.options.id}-`;
    if (!id.startsWith(prefix)) return false;
    const index = Number(id.slice(prefix.length));
    if (!Number.isInteger(index)) return false;
    this.#focusIndex = index;
    return true;
  }

  get pageLabel() {
    if (!this.items.length) return "";
    const page = Math.floor(this.#view / this.perView) + 1;
    const known = Math.ceil(this.items.length / this.perView);
    return `${page}/${known}${this.#more ? "+" : ""}`;
  }

  /** Cells or rows for the current screenful, plus paging buttons. */
  controls(): Control[] {
    const out: Control[] = [];
    const visible = this.items.slice(this.#view, this.#view + this.perView);
    visible.forEach((item, i) => {
      const index = this.#view + i;
      const rect = this.options.layout === "grid"
        ? { x: GRID.x[i % GRID.cols], y: (this.options.gridY ?? GRID.y)[Math.floor(i / GRID.cols)], w: GRID.w, h: GRID.h }
        : { x: this.#rows.x, y: this.#rows.y + i * (this.#rows.h + this.#rows.gap), w: this.#rows.w, h: this.#rows.h };
      out.push({
        id: this.cellId(index),
        label: this.options.label(item),
        rect,
        kind: this.options.layout === "grid" ? "cell" : "row",
        group: this.options.noun,
        warm: this.options.warm,
        run: () => {
          this.#focusIndex = index;
          this.#host.sound("select");
          this.options.open(item);
        },
        draw: (c, look) => {
          // A fresh page slides in from the side of the arrow that turned it.
          const k = Math.min(1, (performance.now() - this.#slide.at) / SLIDE_MS);
          const dx = Math.round((1 - k) * (1 - k) * 48 * this.#slide.dir);
          if (dx) {
            c.save();
            c.translate(dx, 0);
          }
          if (this.options.layout === "grid") this.#drawCell(c, item, rect, index, look.pressed, look.focused);
          else this.#drawRow(c, item, rect, look.pressed, look.focused);
          if (dx) c.restore();
        },
      });
    });
    return out;
  }

  pagers(): Control[] {
    const prev = !this.canPrev, next = !this.canNext;
    return [
      {
        id: `${this.options.id}-prev`, label: `Previous ${this.options.noun}`, short: "◄", kind: "edge", rect: PREV, disabled: prev,
        run: () => this.#page(-1), draw: (c, look) => edgeTab(c, PREV, -1, { ...look, disabled: prev }),
      },
      {
        id: `${this.options.id}-next`, label: `More ${this.options.noun}`, short: "►", kind: "edge", rect: NEXT, disabled: next,
        run: () => this.#page(1), draw: (c, look) => edgeTab(c, NEXT, 1, { ...look, disabled: next }),
      },
    ];
  }

  #page(delta: 1 | -1) {
    if (this.turn(delta)) this.#host.sound("scroll");
  }

  /** A numbered page in the shelf. The chosen one wears a thick frame, like a page pulled forward. */
  #drawCell(c: C, item: T, r: Rect, index: number, pressed: boolean, focused: boolean) {
    const y = r.y + (pressed ? 1 : 0);
    panel(c, r.x, r.y + 2, r.w, r.h, 2, color.shade);
    if (focused) panel(c, r.x - 2, y - 2, r.w + 4, r.h + 4, 3, color.accent, color.accentDark);
    panel(c, r.x, y, r.w, r.h, 2, color.card, focused ? color.accentDark : color.edge);
    this.drawThumb(c, item, r.x + 4, y + 4, 64, 48);
    // Its number in the shelf, tucked into the top-right corner.
    const n = String(index + 1);
    const w = measure(n, true) + 3;
    c.fillStyle = focused ? color.accent : color.card;
    c.fillRect(r.x + r.w - 4 - w, y + 4, w, 9);
    drawText(c, n, r.x + r.w - 3 - w + 1, y + 3, focused ? "#ffffff" : color.ink, true);
  }

  drawThumb(c: C, item: T, x: number, y: number, w: number, h: number) {
    const loader = this.options.thumbnail?.(item);
    c.fillStyle = "#ffffff";
    c.fillRect(x, y, w, h);
    if (!loader) return;
    const entry = this.#host.images.get(`thumb:${this.options.key(item)}`, loader, performance.now());
    if (entry.state === "ready" && entry.bitmap) {
      const k = Math.min(1, (performance.now() - entry.readyAt) / REVEAL_MS);
      if (k < 1) {
        // A quick top-down wipe, like a page dropping into place.
        c.save();
        c.beginPath();
        c.rect(x, y, w, Math.max(1, Math.round(h * k)));
        c.clip();
        drawFit(c, entry.bitmap, x, y, w, h);
        c.restore();
      } else drawFit(c, entry.bitmap, x, y, w, h);
    } else if (entry.state === "missing") {
      c.fillStyle = color.rule;
      for (let i = 0; i < h; i += 8) c.fillRect(x, y + i, w, 1);
      drawText(c, "?", x + w / 2 - 3, y + h / 2 - 6, color.muted);
    }
  }

  #drawRow(c: C, item: T, r: Rect, pressed: boolean, focused: boolean) {
    const y = r.y + (pressed ? 1 : 0);
    panel(c, r.x, r.y + 2, r.w, r.h, 2, color.shade);
    panel(c, r.x, y, r.w, r.h, 2, focused ? color.accentSoft : color.card, focused ? color.accentDark : color.edge);
    if (this.options.drawRow) this.options.drawRow(c, item, { ...r, y }, color.ink);
    else drawText(c, fitLabel(this.options.label(item), r.w - 16), r.x + 8, y + 7, color.ink);
  }

  /** A thin track on the right with a thumb for this screenful. */
  #drawScrollbar(c: C) {
    const m = this.#rows;
    const x = m.x + m.w + 8, top = m.y, bottom = m.y + m.count * (m.h + m.gap) - m.gap, w = 7;
    // Arrow caps, then a cream track with a tan edge.
    for (const [cy, up] of [[top, true], [bottom - 7, false]] as const) {
      panel(c, x, cy, w, 7, 1, color.accent, color.accentDark);
      c.fillStyle = "#ffffff";
      for (let i = 0; i < 3; i++) c.fillRect(x + 3 - i, cy + (up ? 2 + i : 4 - i), 1 + i * 2, 1);
    }
    const y = top + 8, h = bottom - top - 16;
    panel(c, x, y, w, h, 1, color.paper, color.edge);
    const total = Math.max(this.items.length, this.#view + this.perView);
    const thumbH = Math.max(8, Math.round((h - 2) * Math.min(1, this.perView / total)));
    const thumbY = y + 1 + Math.round((h - 2 - thumbH) * (total > this.perView ? this.#view / (total - this.perView) : 0));
    panel(c, x + 1, thumbY, w - 2, thumbH, 1, color.accent, color.accentDark);
  }

  /** Keep repainting until the slide and visible wipes have drawn their last frame. */
  revealing() {
    if (this.#paintedAt < this.#slide.at + SLIDE_MS) return true;
    if (this.options.layout !== "grid" || !this.options.thumbnail) return false;
    return this.items.slice(this.#view, this.#view + this.perView).some((item) => {
      const entry = this.#host.images.peek(`thumb:${this.options.key(item)}`);
      return entry?.state === "ready" && this.#paintedAt < entry.readyAt + REVEAL_MS;
    });
  }

  animating(time: number) {
    return (this.loading && rifflePhase(time) !== this.#rifflePose) || this.revealing();
  }

  /** The loading, empty or failure card in place of the shelf. Returns true if drawn. */
  drawState(c: C, notice: (error: FlipbookError) => Notice, time: number, rect = STATE_RECT) {
    this.#paintedAt = performance.now();
    this.#rifflePose = rifflePhase(time);
    if (this.items.length) {
      if (this.loading) riffle(c, 128, 154, time);
      if (this.options.scrollbar) this.#drawScrollbar(c);
      else if (this.pageLabel) drawText(c, this.pageLabel, 251 - measure(this.pageLabel), 3, color.ink);
      // A short last page says so, rather than leaving the rest of the sheet blank.
      const shown = this.items.length - this.#view;
      if (this.options.layout === "rows" && !this.#more && shown < this.perView) {
        const m = this.#rows;
        const label = "That's everything";
        drawText(c, label, m.x + (m.w - measure(label)) / 2, m.y + shown * (m.h + m.gap) + 4, color.edge);
      } else if (this.options.layout === "grid" && !this.#more && shown <= GRID.cols) {
        const label = "That's everything";
        const y = (this.options.gridY ?? GRID.y)[1] + 8;
        if (y + 12 < 166) drawText(c, label, 128 - measure(label) / 2, y, color.edge);
      }
      return false;
    }
    if (this.error) {
      noteCard(c, rect, notice(this.error), this.error.kind === "signin" || this.error.kind === "expired" ? "lock" : "torn");
      return true;
    }
    if (this.loading || !this.#pages) {
      if (this.options.layout === "grid") {
        // The shelf's empty, numbered pages first; each fills as it arrives.
        for (let i = 0; i < this.perView; i++) {
          const x = GRID.x[i % GRID.cols], y = (this.options.gridY ?? GRID.y)[Math.floor(i / GRID.cols)];
          panel(c, x, y + 2, GRID.w, GRID.h, 2, color.shade);
          panel(c, x, y, GRID.w, GRID.h, 2, "#ffffff", color.edge);
          drawText(c, String(i + 1), x + GRID.w - 4 - measure(String(i + 1), true), y + 3, color.edge, true);
        }
        riffle(c, 128, 154, time);
        return true;
      }
      riffle(c, rect.x + rect.w / 2, rect.y + rect.h / 2 - 6, time);
      drawText(c, "Riffling through pages…", rect.x + rect.w / 2 - 58, rect.y + rect.h / 2 + 14, color.muted);
      return true;
    }
    noteCard(c, rect, this.options.empty, "empty");
    return true;
  }
}

/** Shared copy for failure states, in the app's own voice. */
export function failureNotice(error: FlipbookError, noun = "flipbooks", source = "RexiMemo"): Notice {
  switch (error.kind) {
    case "offline": return { title: "You're offline", body: `Reconnect to the internet to see ${noun}.` };
    case "unreachable": return {
      title: `Can't reach ${source}`,
      body: `Flipbook couldn't reach ${source} just now. The connection may have dropped. Try again soon.`,
    };
    case "signin": return { title: "Sign in to continue", body: `${source} asks for a signed-in account to show ${noun}.` };
    case "expired": return { title: "Signed out", body: `Your ${source} sign-in expired or was revoked. Sign in again to continue.` };
    case "forbidden": return { title: "Not available", body: `${source} doesn't make ${noun} available here.` };
    case "missing": return { title: "Not found", body: `These ${noun} were removed or never existed.` };
    case "rate": return {
      title: "Taking a short break",
      body: `${source} asked Flipbook to slow down.${error.retryAfter ? ` Try again in ${error.retryAfter} s.` : " Try again in a moment."}`,
    };
    case "invalid": return { title: "Not accepted", body: `${source} didn't accept that request.` };
    default: return { title: "Something went wrong", body: `${source} had a problem loading ${noun}. Try again.` };
  }
}

/** The same notice as one sentence, for the controls' status line and screen readers. */
export function failureSentence(error: FlipbookError, noun?: string, source?: string) {
  const { title, body } = failureNotice(error, noun, source);
  return `${title}. ${body}`;
}

export function needsSignIn(error: FlipbookError | undefined) {
  return error?.kind === "signin" || error?.kind === "expired";
}

export type { FlipnoteSummary };
