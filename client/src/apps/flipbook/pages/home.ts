import { SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel, mix, panel } from "../../../os/ui/draw";
import { drawFit } from "../images";
import type { Button } from "../../../os/types";
import { drawText, measure } from "../../../screens/font";
import type { BrowseOrder, Channel, FlipnoteSummary } from "../api/types";
import { Collection, failureSentence, needsSignIn } from "../collection";
import type { Control, Host, Page } from "../host";
import { color, compactNumber, riffle, drawLines, header, noteCard, paper, rifflePhase, wrapLines } from "../theme";
import { loadSearch, loadStudio, loadViewer } from "../pageLoaders";
import { ChannelPage } from "./channel";
import { backItem, barControls, pagedHint, iconSearch, drawCollectionState, drawFlipnotePreview, hint, recoveryControls, tabControls } from "./common";

type Tab = BrowseOrder | "channels";

const TABS: { id: Tab; label: string; section: string }[] = [
  { id: "new", label: "New", section: "New flipbooks" },
  { id: "popular", label: "Popular", section: "Popular" },
  { id: "hot", label: "Hot", section: "Hot right now" },
  { id: "channels", label: "Channels", section: "Channels" },
];

/** Who the flipbooks come from, and that Flipbook isn't theirs. */
export function unofficial(community: string) {
  return `Flipbooks from ${community}, shown by an unofficial client. DualScreen Space isn't affiliated with ${community}.`;
}

/** Browse: the front cover of Flipbook. */
export class HomePage implements Page {
  readonly title = "Flipbook";
  lastFocus?: string;
  #host!: Host;
  #tab: Tab = "new";
  #shelves = new Map<Tab, Collection<FlipnoteSummary> | Collection<Channel>>();
  #previewPose = -1;

  get defaultFocus() {
    return this.#shelf.cellId(this.#shelf.view);
  }

  enter(host: Host) {
    this.#host = host;
    this.#attachShelf();
  }

  leave() {
    this.#stopStill();
    for (const shelf of this.#shelves.values()) shelf.detach();
  }

  suspend() {
    this.#stopStill();
    this.#shelf.detach();
  }

  resume() {
    const shelf = this.#shelf;
    if (needsSignIn(shelf.error) && this.#host.source.signedIn) shelf.reload();
    else shelf.attach(this.#host);
  }

  #attachShelf() {
    const shelf = this.#shelf;
    if ((shelf.loadedAt !== undefined && performance.now() - shelf.loadedAt > 300_000)
      || (needsSignIn(shelf.error) ? this.#host.source.signedIn : shelf.error && shelf.loadedAt === undefined)) shelf.reload();
    else shelf.attach(this.#host);
  }

  get #shelf(): Collection<FlipnoteSummary> | Collection<Channel> {
    let shelf = this.#shelves.get(this.#tab);
    if (!shelf) {
      const tab = this.#tab;
      shelf = tab === "channels" ? new Collection<Channel>({
        id: "channel",
        layout: "rows",
        rows: { count: 5, x: 18, y: 22, w: 204, h: 22, gap: 4 },
        scrollbar: true,
        noun: "channels",
        load: (page, signal) => this.#host.source.channels(page, signal),
        key: (channel) => channel.id,
        label: (channel) => channel.title,
        open: (channel) => this.#host.push(new ChannelPage(channel)),
        drawRow: (c, channel, r, ink) => {
          channelGlyph(c, r.x + 4, r.y + 3, channel.title);
          const label = fitLabel(channel.title, r.w - 64);
          drawText(c, label, r.x + Math.round((r.w - measure(label)) / 2), r.y + 5, ink);
          if (channel.flipnotes !== undefined) {
            const count = compactNumber(channel.flipnotes);
            drawText(c, count, r.x + r.w - 6 - measure(count), r.y + 5, color.muted);
          }
        },
        empty: { title: "No channels yet", body: "Channels will appear here when creators make them." },
      }) : new Collection<FlipnoteSummary>({
        id: "flipnote",
        layout: "grid",
        noun: "flipbooks",
        load: (page, signal) => this.#host.source.browse(tab, page, signal),
        key: (item) => item.id,
        label: (item) => `${item.title || "Untitled"} by ${item.creator.name}`,
        warm: loadViewer.warm,
        open: (item) => this.#host.pushLazy(loadViewer, ({ FlipnotePage }) => new FlipnotePage(item), item.id),
        thumbnail: (item) => (signal) => this.#host.source.thumbnail(item.id, signal),
        empty: { title: "Nothing here yet", body: "No flipbooks to show in this list right now." },
      });
      this.#shelves.set(tab, shelf);
    }
    return shelf;
  }

  #setTab(tab: Tab) {
    if (tab === this.#tab) return;
    this.suspend();
    this.#host.images.cancelPending();
    this.#tab = tab;
    this.#attachShelf();
    this.#host.sound("cursor");
    this.#host.focus(this.defaultFocus);
  }

  controls(): Control[] {
    const host = this.#host;
    const shelf = this.#shelf;
    const tabs = tabControls([
      ...TABS.map((tab) => ({ id: `tab-${tab.id}`, label: tab.label, run: () => this.#setTab(tab.id) })),
      { id: "search", label: "Search", short: "", icon: iconSearch, warm: loadSearch.warm, run: () => host.pushLazy(loadSearch, ({ searchPage }) => searchPage()) },
    ], `tab-${this.#tab}`);
    const recover = recoveryControls(host, shelf.error, () => shelf.retry());
    const focused = this.#tab === "channels" ? undefined : (shelf as Collection<FlipnoteSummary>).focused;
    const channel = this.#tab === "channels" ? (shelf as Collection<Channel>).focused : undefined;
    const bar = barControls(this.#tab === "channels" ? [
      backItem(host),
      { id: "open-channel", label: channel ? `Open ${channel.title}` : "Open", short: "Open", disabled: !channel, run: () => channel && host.push(new ChannelPage(channel)) },
      { id: "studio", label: "Studio", warm: loadStudio.warm, run: () => host.pushLazy(loadStudio, ({ StudioPage }) => new StudioPage()) },
    ] : [
      backItem(host),
      {
        id: "details", label: focused ? `Details: ${focused.title || "Untitled"}` : "Details", short: "Details", disabled: !focused,
        warm: loadViewer.warm,
        run: () => focused && host.pushLazy(loadViewer, ({ FlipnotePage }) => new FlipnotePage(focused, { details: true }), `details:${focused.id}`),
      },
      { id: "studio", label: focused ? "Studio: would you remix this?" : "Studio", short: "Studio", warm: loadStudio.warm, run: () => host.pushLazy(loadStudio, ({ StudioPage }) => new StudioPage(focused), focused?.id) },
    ]);
    return [...tabs, ...(shelf.controls() as Control[]), ...recover, ...shelf.pagers(), ...bar];
  }

  focusChanged(id: string) {
    // The top screen and Details follow the chosen cell.
    const shelf = this.#shelf;
    const inShelf = shelf.focusChanged(id);
    if (inShelf) this.#host.invalidate(true, true);
    if (this.#tab !== "channels") return;
    const channel = inShelf ? shelf.focused?.id : undefined;
    if (channel === this.#stillFocus) return;
    this.#stopStill();
    this.#stillFocus = channel;
    if (channel) this.#stillAt = this.#host.time + 350;
  }

  #firstFrame = true;

  tick() {
    this.#loadStill();
    if (this.#firstFrame) {
      this.#firstFrame = false;
      if (!(globalThis.navigator as Navigator & { connection?: { saveData?: boolean } } | undefined)?.connection?.saveData) loadViewer.warm();
    }
    const shelf = this.#shelf;
    const focused = this.#tab === "channels" ? undefined : (shelf as Collection<FlipnoteSummary>).focused;
    const waiting = this.#tab !== "channels" && (!shelf.items.length ? shelf.loading
      : !!focused && this.#host.images.peek(`thumb:${focused.id}`)?.state === "loading");
    const time = this.#host.time;
    const top = waiting && rifflePhase(time) !== this.#previewPose;
    const bottom = shelf.animating(time);
    if (top || bottom) return { top, bottom };
  }

  button(b: Button, down: boolean) {
    if (!down || (b !== "L" && b !== "R")) return false;
    if (this.#shelf.turn(b === "L" ? -1 : 1)) this.#host.sound("scroll");
    return true;
  }

  status() {
    const shelf = this.#shelf;
    if (shelf.error) return failureSentence(shelf.error, this.#tab === "channels" ? "channels" : "flipbooks", this.#host.source.name);
    if (shelf.loading && !shelf.items.length) return `Loading. ${unofficial(this.#host.source.name)}`;
    return shelf.items.length ? `Page ${shelf.pageLabel}` : "";
  }

  drawTop(c: CanvasRenderingContext2D) {
    this.#previewPose = rifflePhase(this.#host.time);
    const section = TABS.find(({ id }) => id === this.#tab)!.section;
    if (this.#tab === "channels") {
      const channel = (this.#shelf as Collection<Channel>).focused;
      paper(c, true);
      header(c, section, this.#host.source.name);
      if (!channel) {
        noteCard(c, { x: 32, y: 52, w: 192, h: 96 }, {
          title: "Channels", body: "Creators gather flipbooks into channels by theme. Pick one below.",
        }, "empty");
        return;
      }
      channelGlyph(c, 28, 26, channel.title);
      drawBold(c, fitLabel(channel.title, 110), 50, 28, color.ink);
      let y = drawLines(c, wrapLines(channel.description || "No description.", 130), 28, 48, color.ink, 8);
      if (channel.flipnotes !== undefined) drawText(c, `${channel.flipnotes} flipbooks`, 28, y + 6, color.muted);
      hint(c, pagedHint("Open", this.#shelf.pageLabel));
      this.#channelStill(c, channel);
      return;
    }
    const shelf = this.#shelf as Collection<FlipnoteSummary>;
    if (!shelf.items.length && shelf.loading) {
      paper(c, true);
      header(c, section, this.#host.source.name);
      riffle(c, 128, 92, this.#host.time);
      drawText(c, "Riffling through pages…", 128 - measure("Riffling through pages…") / 2, 110, color.muted);
      return;
    }
    drawFlipnotePreview(c, this.#host, section, shelf.focused, {
      title: "Welcome to Flipbook", body: unofficial(this.#host.source.name),
    });
  }

  #newest = new Map<string, FlipnoteSummary | null>();
  #stillFocus?: string;
  #stillAt?: number;
  #stillController?: AbortController;

  #stopStill() {
    const item = this.#stillFocus && this.#newest.get(this.#stillFocus);
    if (item) this.#host.images.cancel(`thumb:${item.id}`);
    this.#stillController?.abort();
    this.#stillController = undefined;
    this.#stillFocus = this.#stillAt = undefined;
  }

  #loadStill() {
    const id = this.#stillFocus;
    if (!id || this.#stillAt === undefined || this.#host.time < this.#stillAt) return;
    if (this.#shelf.focused?.id !== id) return;
    this.#stillAt = undefined;
    const known = this.#newest.get(id);
    if (known !== undefined) {
      if (known) {
        const entry = this.#host.images.peek(`thumb:${known.id}`);
        if (!entry || (entry.retryAt !== undefined && performance.now() >= entry.retryAt)) this.#host.invalidate(true, false);
      }
      return;
    }
    const controller = this.#stillController = new AbortController();
    const signal = AbortSignal.any([controller.signal, this.#host.signal]);
    void this.#host.source.channelFlipnotes(id, 1, signal).then((page) => {
      if (signal.aborted) return;
      this.#newest.set(id, page.items[0] ?? null);
      this.#host.invalidate(true, false);
    }, () => {}).finally(() => {
      if (this.#stillController === controller) this.#stillController = undefined;
    });
  }

  /** Frame 1 of the channel's newest flipbook, framed at the right of the top screen. */
  #channelStill(c: CanvasRenderingContext2D, channel: Channel) {
    const x = 170, y = 28, w = 64, h = 48;
    panel(c, x + 2, y + 2, w + 4, h + 4, 2, color.shade);
    panel(c, x - 2, y - 2, w + 4, h + 4, 2, color.card, color.edge);
    c.fillStyle = "#ffffff";
    c.fillRect(x, y, w, h);
    const item = this.#newest.get(channel.id);
    if (!item) return;
    const key = `thumb:${item.id}`;
    const entry = channel.id === this.#stillFocus && this.#stillAt === undefined
      ? this.#host.images.get(key, (signal) => this.#host.source.thumbnail(item.id, signal), performance.now())
      : this.#host.images.peek(key);
    if (entry?.state === "ready" && entry.bitmap) drawFit(c, entry.bitmap, x, y, w, h);
    drawText(c, "Newest", x, y + h + 6, color.muted);
  }

  drawBottom(c: CanvasRenderingContext2D) {
    paper(c);
    drawCollectionState(c, this.#host, this.#shelf as Collection<unknown>, this.#tab === "channels" ? "channels" : "flipbooks");
  }
}

/**
 * A channel's badge: a small pad with a mark picked from its name, so each
 * channel keeps the same face from visit to visit. Original pixel art.
 */
export function channelGlyph(c: CanvasRenderingContext2D, x: number, y: number, name: string, k = 1) {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hues = [color.accent, color.accentDark, color.star, color.heart, mix(color.accent, color.star, 0.5), color.muted];
  const ink = hues[hash % hues.length];
  const px = (dx: number, dy: number, w = 1, h = 1) => c.fillRect(x + dx * k, y + dy * k, w * k, h * k);
  c.fillStyle = color.accentDark;
  px(0, 0, 16, 16);
  c.fillStyle = "#ffffff";
  px(1, 3, 14, 12);
  c.fillStyle = ink;
  px(1, 1, 14, 2);
  // Ring holes along the top, then one of four marks.
  c.fillStyle = "#ffffff";
  for (let i = 0; i < 3; i++) px(3 + i * 4, 1, 2, 1);
  c.fillStyle = ink;
  switch (hash >> 3 & 3) {
    case 0: px(6, 6, 4, 4); px(5, 7, 6, 2); px(7, 5, 2, 6); break;
    case 1: px(4, 12, 8, 1); px(7, 5, 2, 6); px(5, 7, 6, 1); break;
    case 2: for (let i = 0; i < 5; i++) px(4 + i * 2, 11 - (i % 2) * 4, 2, 2); break;
    default: px(5, 6, 6, 1); px(5, 9, 6, 1); px(5, 12, 4, 1); break;
  }
}
