import { SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel } from "../../../os/ui/draw";
import type { Button } from "../../../os/types";
import { drawText } from "../../../screens/font";
import type { BrowseOrder, Channel, FlipnoteSummary } from "../api/types";
import { Collection, failureSentence } from "../collection";
import type { Control, Host, Page } from "../host";
import { color, compactNumber, drawLines, header, noteCard, paper, wrapLines } from "../theme";
import { AccountPage } from "./account";
import { ChannelPage } from "./channel";
import { barControls, drawCollectionState, drawFlipnotePreview, hint, recoveryControls, tabControls } from "./common";
import { FlipnotePage } from "./flipnote";
import { searchPage } from "./search";
import { StudioPage } from "./studio";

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
  readonly defaultFocus = "tab-new";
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
        noun: "channels",
        load: (page, signal) => this.#host.source.channels(page, signal),
        key: (channel) => channel.id,
        label: (channel) => channel.title,
        open: (channel) => this.#host.push(new ChannelPage(channel)),
        drawRow: (c, channel, r, ink) => {
          drawText(c, fitLabel(channel.title, r.w - 60), r.x + 8, r.y + 7, ink);
          if (channel.flipnotes !== undefined) {
            const count = compactNumber(channel.flipnotes);
            drawText(c, count, r.x + r.w - 10 - count.length * 6, r.y + 7, color.muted);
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
    this.#host.focus(`tab-${tab}`);
  }

  controls(): Control[] {
    const host = this.#host;
    const shelf = this.#shelf;
    const tabs = tabControls(TABS.map((tab) => ({ id: `tab-${tab.id}`, label: tab.label, run: () => this.#setTab(tab.id) })), `tab-${this.#tab}`);
    const recover = recoveryControls(host, shelf.error, () => shelf.retry(), () => host.push(new AccountPage()));
    const bar = barControls([
      { id: "search", label: "Search", run: () => host.push(searchPage()) },
      { id: "studio", label: "Studio", run: () => host.push(new StudioPage()) },
      { id: "me", label: host.source.signedIn ? "Me" : "Sign in", run: () => host.push(new AccountPage()) },
    ]);
    return [...tabs, ...(shelf.controls() as Control[]), ...recover, ...shelf.pagers(), ...bar];
  }

  focusChanged(id: string) {
    this.#shelf.focusChanged(id);
  }

  tick() {
    const shelf = this.#shelf;
    const animating = shelf.loading || shelf.revealing();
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
      drawBold(c, fitLabel(channel.title, SCREEN_W - 40), 28, 28, color.ink);
      let y = drawLines(c, wrapLines(channel.description || "No description.", SCREEN_W - 44), 28, 48, color.ink, 8);
      if (channel.flipnotes !== undefined) drawText(c, `${channel.flipnotes} flipbooks`, 28, y + 6, color.muted);
      hint(c, "A Open channel   L/R Turn pages");
      return;
    }
    drawFlipnotePreview(c, this.#host, section, (this.#shelf as Collection<FlipnoteSummary>).focused, {
      title: "Welcome to Flipbook", body: unofficial(this.#host.source.name),
    });
  }

  drawBottom(c: CanvasRenderingContext2D) {
    paper(c);
    drawCollectionState(c, this.#host, this.#shelf as Collection<unknown>, this.#tab === "channels" ? "channels" : "flipbooks");
  }
}
