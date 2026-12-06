import { fitLabel, panel } from "../../os/ui/draw";
import type { Rect } from "../../os/ui/nav";
import { drawText, measure } from "../../screens/font";
import { failureOf, isAbort, type FlipbookError, type FlipnoteSummary, type Page as Paged } from "./api/types";
import type { Control, Host } from "./host";
import { drawFit } from "./images";
import { color, noteCard, riffle, type Notice } from "./theme";

type C = CanvasRenderingContext2D;

/** Bottom-screen layout shared by every grid page. */
export const GRID = {
  cols: 3,
  rows: 2,
  x: [8, 92, 176],
  y: [28, 87],
  w: 72,
  h: 56,
} as const;
export const ROWS = { count: 4, x: 8, y: 28, w: 240, h: 26, gap: 3 } as const;
export const STATE_RECT: Rect = { x: 12, y: 34, w: 232, h: 108 };
export const PREV: Rect = { x: 6, y: 160, w: 26, h: 26 };
export const NEXT: Rect = { x: 224, y: 160, w: 26, h: 26 };

const REVEAL_MS = 120;

export type Layout = "grid" | "rows";

export interface CollectionOptions<T> {
  id: string;
  layout: Layout;
  load(page: number, signal: AbortSignal): Promise<Paged<T>>;
  key(item: T): string;
  label(item: T): string;
  open(item: T): void;
  /** Rows: the text drawn in each row. Grid cells draw thumbnails. */
  drawRow?(c: C, item: T, r: Rect, ink: string): void;
  thumbnail?(item: T): ((signal: AbortSignal) => Promise<Blob | null>) | undefined;
  empty: Notice;
  /** What the failure states call the content ("flipnotes", "comments"). */
  noun: string;
}

/**
 * A paged shelf of flipnotes, creators, channels or comments. It fetches one
 * provider page at a time as the person pages forward, shows six cells or four
 * rows per screen, and keeps its own loading, empty and failure states.
 */
export class Collection<T> {
  items: T[] = [];
  error?: FlipbookError;
  loading = false;
  #pages = 0;
  #more = true;
  #view = 0;
  #controller?: AbortController;
  #host!: Host;
  #focusIndex = 0;

  constructor(readonly options: CollectionOptions<T>) {}

  get perView() {
    return this.options.layout === "grid" ? GRID.cols * GRID.rows : ROWS.count;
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
    this.#controller?.abort();
    this.#controller = undefined;
    if (this.loading) {
      this.loading = false;
      // Coming back resumes from where it stopped.
    }
  }

  reload() {
    this.detach();
    this.items = [];
    this.#pages = 0;
    this.#more = true;
    this.#view = 0;
    this.#focusIndex = 0;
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
      this.#pages = page.page;
      this.#more = page.hasMore && page.items.length > 0;
      this.error = undefined;
    } catch (error) {
      if (isAbort(error) || controller !== this.#controller) return;
      this.error = failureOf(error);
      this.#host.sound("error");
      this.#host.announce(this.error.message);
    } finally {
      if (controller === this.#controller) {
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
    if (delta < 0 && !this.canPrev) return false;
    if (delta > 0 && !this.canNext) return false;
    const next = this.#view + delta * this.perView;
    if (delta > 0 && next >= this.items.length) {
      // Fetch the next provider page, then show it.
      void this.#fetch().then(() => {
        if (next < this.items.length) {
          this.#view = next;
          this.#focusIndex = next;
          this.#host.focus(this.cellId(next));
        }
      });
      return true;
    }
    this.#view = Math.max(0, next);
    this.#focusIndex = Math.min(this.items.length - 1, this.#view);
    this.#host.focus(this.cellId(this.#focusIndex));
    // Prefetch the following provider page while the last screenful is viewed.
    if (this.#view + this.perView * 2 > this.items.length) void this.#fetch();
    return true;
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
        ? { x: GRID.x[i % GRID.cols], y: GRID.y[Math.floor(i / GRID.cols)], w: GRID.w, h: GRID.h }
        : { x: ROWS.x, y: ROWS.y + i * (ROWS.h + ROWS.gap), w: ROWS.w, h: ROWS.h };
      out.push({
        id: this.cellId(index),
        label: this.options.label(item),
        rect,
        kind: this.options.layout === "grid" ? "cell" : "row",
        group: this.options.noun,
        run: () => {
          this.#focusIndex = index;
          this.#host.sound("select");
          this.options.open(item);
        },
        draw: (c, look) => this.options.layout === "grid"
          ? this.#drawCell(c, item, rect, look.pressed, look.focused)
          : this.#drawRow(c, item, rect, look.pressed, look.focused),
      });
    });
    return out;
  }

  pagers(): Control[] {
    return [
      { id: `${this.options.id}-prev`, label: `Previous ${this.options.noun}`, short: "◄", rect: PREV, disabled: !this.canPrev, run: () => this.#page(-1) },
      { id: `${this.options.id}-next`, label: `More ${this.options.noun}`, short: "►", rect: NEXT, disabled: !this.canNext, run: () => this.#page(1) },
    ];
  }

  #page(delta: 1 | -1) {
    if (this.turn(delta)) this.#host.sound("scroll");
  }

  #drawCell(c: C, item: T, r: Rect, pressed: boolean, focused: boolean) {
    const y = r.y + (pressed ? 1 : 0);
    panel(c, r.x, r.y + 2, r.w, r.h, 2, color.shade);
    panel(c, r.x, y, r.w, r.h, 2, focused ? color.accentSoft : color.card, focused ? color.accentDark : color.edge);
    this.drawThumb(c, item, r.x + 4, y + 4, 64, 48);
  }

  drawThumb(c: C, item: T, x: number, y: number, w: number, h: number) {
    const loader = this.options.thumbnail?.(item);
    c.fillStyle = color.paper;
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
    } else {
      c.fillStyle = color.rule;
      c.fillRect(x + w / 2 - 8, y + h / 2, 16, 1);
    }
  }

  #drawRow(c: C, item: T, r: Rect, pressed: boolean, focused: boolean) {
    const y = r.y + (pressed ? 1 : 0);
    panel(c, r.x, r.y + 2, r.w, r.h, 2, color.shade);
    panel(c, r.x, y, r.w, r.h, 2, focused ? color.accentSoft : color.card, focused ? color.accentDark : color.edge);
    if (this.options.drawRow) this.options.drawRow(c, item, { ...r, y }, color.ink);
    else drawText(c, fitLabel(this.options.label(item), r.w - 16), r.x + 8, y + 7, color.ink);
  }

  /** Whether any visible thumbnail is still wiping in (keep repainting). */
  revealing() {
    if (this.options.layout !== "grid" || !this.options.thumbnail) return false;
    const now = performance.now();
    return this.items.slice(this.#view, this.#view + this.perView).some((item) => {
      const loader = this.options.thumbnail?.(item);
      if (!loader) return false;
      const entry = this.#host.images.get(`thumb:${this.options.key(item)}`, loader, now);
      return entry.state === "ready" && now - entry.readyAt < REVEAL_MS;
    });
  }

  /** The loading, empty or failure card in place of the shelf. Returns true if drawn. */
  drawState(c: C, notice: (error: FlipbookError) => Notice, time: number, rect = STATE_RECT) {
    if (this.items.length) {
      if (this.loading) riffle(c, 128, 148, time);
      else if (this.pageLabel) drawText(c, this.pageLabel, 128 - measure(this.pageLabel) / 2, 145, color.muted);
      return false;
    }
    if (this.error) {
      noteCard(c, rect, notice(this.error), this.error.kind === "signin" || this.error.kind === "expired" ? "lock" : "torn");
      return true;
    }
    if (this.loading || !this.#pages) {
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
      body: `${source} didn't answer this console. It may not accept connections from this console yet, or the connection dropped.`,
    };
    case "signin": return { title: "Sign in to continue", body: `${source} asks for a signed-in account to show ${noun}.` };
    case "expired": return { title: "Signed out", body: `Your ${source} sign-in expired or was revoked. Sign in again to continue.` };
    case "forbidden": return { title: "Not available", body: `${source} doesn't allow this account to see these ${noun}.` };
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
