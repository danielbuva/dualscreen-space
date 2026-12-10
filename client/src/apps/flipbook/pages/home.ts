import { SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel, mix, panel } from "../../../os/ui/draw";
import { drawFit } from "../images";
import type { Button } from "../../../os/types";
import { drawText, measure } from "../../../screens/font";
import type { BrowseOrder, Channel, FlipnoteSummary } from "../api/types";
import { Collection, failureSentence } from "../collection";
import type { Control, Host, Page } from "../host";
import { color, compactNumber, riffle, drawLines, header, noteCard, paper, wrapLines } from "../theme";
import { AccountPage } from "./account";
import { ChannelPage } from "./channel";
import { StudioPage } from "./studio";
import { backItem, barControls, pagedHint, iconSearch, drawCollectionState, drawFlipnotePreview, hint, recoveryControls, tabControls } from "./common";
import { FlipnotePage } from "./flipnote";
import { searchPage } from "./search";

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
  // The first page of the shelf, as soon as it loads.
  readonly defaultFocus = "flipnote-0";
  lastFocus?: string;
  #host!: Host;
  #tab: Tab = "new";
  #shelves = new Map<Tab, Collection<FlipnoteSummary> | Collection<Channel>>();

  enter(host: Host) {
    this.#host = host;
    this.#shelf.attach(host);
  }

  leave() {
    for (const shelf of this.#shelves.values()) shelf.detach();
  }

  suspend() {
    this.#shelf.detach();
  }

  resume() {
    // A sign-in or sign-out elsewhere changes what the provider shows.
    const shelf = this.#shelf;
    if (shelf.error?.kind === "signin" || shelf.error?.kind === "expired") shelf.reload();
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
        open: (item) => this.#host.push(new FlipnotePage(item)),
        thumbnail: (item) => (signal) => this.#host.source.thumbnail(item.id, signal),
        empty: { title: "Nothing here yet", body: "No flipbooks to show in this list right now." },
      });
      this.#shelves.set(tab, shelf);
    }
    return shelf;
  }

  #setTab(tab: Tab) {
    if (tab === this.#tab) return;
    this.#shelf.detach();
    this.#host.images.cancelPending();
    this.#tab = tab;
    this.#shelf.attach(this.#host);
    this.#host.sound("cursor");
    // The first cell takes focus as soon as the shelf has one, as on arrival.
    this.#host.focus(this.#shelf.cellId(0));
  }

  controls(): Control[] {
    const host = this.#host;
    const shelf = this.#shelf;
    const tabs = tabControls([
      ...TABS.map((tab) => ({ id: `tab-${tab.id}`, label: tab.label, run: () => this.#setTab(tab.id) })),
      { id: "search", label: "Search", short: "", icon: iconSearch, run: () => host.push(searchPage()) },
    ], `tab-${this.#tab}`);
    const recover = recoveryControls(host, shelf.error, () => shelf.retry(), () => host.push(new AccountPage()));
    const focused = this.#tab === "channels" ? undefined : (shelf as Collection<FlipnoteSummary>).focused;
    const channel = this.#tab === "channels" ? (shelf as Collection<Channel>).focused : undefined;
    const bar = barControls(this.#tab === "channels" ? [
      backItem(host),
      { id: "open-channel", label: channel ? `Open ${channel.title}` : "Open", short: "Open", disabled: !channel, run: () => channel && host.push(new ChannelPage(channel)) },
      { id: "studio", label: "Studio", run: () => host.push(new StudioPage()) },
    ] : [
      backItem(host),
      {
        id: "details", label: focused ? `Details: ${focused.title || "Untitled"}` : "Details", short: "Details", disabled: !focused,
        run: () => focused && host.push(new FlipnotePage(focused, { details: true })),
      },
      { id: "studio", label: focused ? "Studio: would you remix this?" : "Studio", short: "Studio", run: () => host.push(new StudioPage(focused)) },
    ]);
    return [...tabs, ...(shelf.controls() as Control[]), ...recover, ...shelf.pagers(), ...bar];
  }

  focusChanged(id: string) {
    // The top screen and Details follow the chosen cell.
    if (this.#shelf.focusChanged(id)) this.#host.invalidate(true, true);
  }

  tick() {
    const shelf = this.#shelf;
    const focused = this.#tab === "channels" ? undefined : (shelf as Collection<FlipnoteSummary>).focused;
    const waiting = !!focused && this.#host.images.get(`thumb:${focused.id}`, (signal) => this.#host.source.thumbnail(focused.id, signal), performance.now()).state === "loading";
    const animating = shelf.loading || shelf.revealing() || waiting;
    return animating ? { top: true, bottom: true } : undefined;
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

  /** Frame 1 of the channel's newest flipbook, framed at the right of the top screen. */
  #channelStill(c: CanvasRenderingContext2D, channel: Channel) {
    const x = 170, y = 28, w = 64, h = 48;
    panel(c, x + 2, y + 2, w + 4, h + 4, 2, color.shade);
    panel(c, x - 2, y - 2, w + 4, h + 4, 2, color.card, color.edge);
    c.fillStyle = "#ffffff";
    c.fillRect(x, y, w, h);
    if (!this.#newest.has(channel.id)) {
      this.#newest.set(channel.id, null);
      this.#host.source.channelFlipnotes(channel.id, 1, this.#host.signal).then((page) => {
        this.#newest.set(channel.id, page.items[0] ?? null);
        this.#host.invalidate(true, false);
      }, () => {});
    }
    const item = this.#newest.get(channel.id);
    if (!item) return;
    const entry = this.#host.images.get(`thumb:${item.id}`, (signal) => this.#host.source.thumbnail(item.id, signal), performance.now());
    if (entry.state === "ready" && entry.bitmap) drawFit(c, entry.bitmap, x, y, w, h);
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
