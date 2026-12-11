import { SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel } from "../../../os/ui/draw";
import type { Button } from "../../../os/types";
import { drawText } from "../../../screens/font";
import { FlipbookError, type ChannelRef, type CreatorRef, type FlipnoteSummary, type SearchResults } from "../api/types";
import { Collection, failureSentence, needsSignIn } from "../collection";
import type { Control, Host, Page } from "../host";
import { color, header, noteCard, paper } from "../theme";
import { loadViewer } from "../pageLoaders";
import { ChannelPage } from "./channel";
import { backItem, barControls, drawCollectionState, drawFlipnotePreview, hint, recoveryControls, tabControls } from "./common";
import { CreatorPage } from "./creator";
import { TextEntryPage } from "./textEntry";

export { TextEntryPage };

type Tab = "flipnotes" | "creators" | "channels";

export const SEARCH_MAX = 60;
const SEARCH_ROWS = { count: 4, x: 17, y: 36, w: 222, h: 26, gap: 4 };

/** Search results in three shelves. The provider searches all three at once. */
export class SearchPage implements Page {
  lastFocus?: string;
  readonly defaultFocus = "flipnote-0";
  #host!: Host;
  #query: string;
  #tab: Tab = "flipnotes";
  #results?: Promise<SearchResults>;
  #controller = new AbortController();
  #flipnotes: Collection<FlipnoteSummary>;
  #creators: Collection<CreatorRef>;
  #channels: Collection<ChannelRef>;

  constructor(query: string) {
    this.#query = query;
    const once = <T>(pick: (results: SearchResults) => T[]) => async (_page: number, signal: AbortSignal) => {
      // One request feeds all three shelves; a shelf's own abort only stops it waiting.
      this.#results ??= this.#host.source.search(this.#query, AbortSignal.any([this.#controller.signal, this.#host.signal]));
      const results = this.#results.catch((error: unknown) => {
        if (error instanceof FlipbookError) this.#results = undefined;
        throw error;
      });
      const items = await Promise.race([results.then(pick), new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      })]);
      return { items, page: 1, hasMore: false };
    };
    this.#flipnotes = new Collection<FlipnoteSummary>({
      id: "flipnote", layout: "grid", noun: "flipbooks", gridY: [34, 96],
      load: once((results) => results.flipnotes),
      key: (item) => item.id,
      label: (item) => `${item.title || "Untitled"} by ${item.creator.name}`,
      warm: loadViewer.warm,
      open: (item) => this.#host.pushLazy(loadViewer, ({ FlipnotePage }) => new FlipnotePage(item), item.id),
      thumbnail: (item) => (signal) => this.#host.source.thumbnail(item.id, signal),
      empty: { title: "No flipbooks found", body: `Nothing matched "${query}". Try other words.` },
    });
    this.#creators = new Collection<CreatorRef>({
      id: "creator", layout: "rows", noun: "creators", rows: SEARCH_ROWS,
      load: once((results) => results.creators),
      key: (creator) => creator.id,
      label: (creator) => creator.name,
      open: (creator) => this.#host.push(new CreatorPage(creator)),
      empty: { title: "No creators found", body: `No creator names matched "${query}".` },
    });
    this.#channels = new Collection<ChannelRef>({
      id: "channel", layout: "rows", noun: "channels", rows: SEARCH_ROWS,
      load: once((results) => results.channels),
      key: (channel) => channel.id,
      label: (channel) => channel.title,
      open: (channel) => this.#host.push(new ChannelPage(channel)),
      empty: { title: "No channels found", body: `No channel names matched "${query}".` },
    });
  }

  get title() {
    return `Search: ${this.#query}`;
  }

  get #collection(): Collection<FlipnoteSummary> | Collection<CreatorRef> | Collection<ChannelRef> {
    return this.#tab === "flipnotes" ? this.#flipnotes : this.#tab === "creators" ? this.#creators : this.#channels;
  }

  enter(host: Host) {
    this.#host = host;
    this.#flipnotes.attach(host);
    this.#creators.attach(host);
    this.#channels.attach(host);
  }

  leave() {
    this.#controller.abort();
    this.#flipnotes.detach();
    this.#creators.detach();
    this.#channels.detach();
  }

  suspend() {
    this.#host.images.cancelPending();
  }

  resume() {
    if (needsSignIn(this.#collection.error)) this.#retry();
  }

  #retry() {
    this.#results = undefined;
    this.#flipnotes.reload();
    this.#creators.reload();
    this.#channels.reload();
  }

  #count(collection: Collection<unknown>) {
    return collection.loading || collection.error ? "" : ` ${collection.items.length}`;
  }

  controls(): Control[] {
    const host = this.#host;
    const collection = this.#collection as Collection<unknown>;
    const tabs = tabControls([
      { id: "tab-flipnotes", label: `Flipbooks${this.#count(this.#flipnotes as Collection<unknown>)}`, disabled: this.#none(this.#flipnotes as Collection<unknown>), run: () => this.#setTab("flipnotes") },
      { id: "tab-creators", label: `Creators${this.#count(this.#creators as Collection<unknown>)}`, disabled: this.#none(this.#creators as Collection<unknown>), run: () => this.#setTab("creators") },
      { id: "tab-channels", label: `Channels${this.#count(this.#channels as Collection<unknown>)}`, disabled: this.#none(this.#channels as Collection<unknown>), run: () => this.#setTab("channels") },
    ], `tab-${this.#tab}`, 16);
    const focused = this.#tab === "flipnotes" ? this.#flipnotes.focused : undefined;
    return [
      ...tabs,
      ...collection.controls(),
      ...recoveryControls(host, collection.error, () => this.#retry()),
      ...collection.pagers(),
      ...barControls([
        backItem(host),
        this.#tab === "flipnotes" ? {
          id: "details", label: focused ? `Details: ${focused.title || "Untitled"}` : "Details", short: "Details", disabled: !focused,
          warm: loadViewer.warm,
          run: () => focused && host.pushLazy(loadViewer, ({ FlipnotePage }) => new FlipnotePage(focused, { details: true }), `details:${focused.id}`),
        } : null,
        { id: "again", label: "New search", run: () => host.replace(searchPage(this.#query)) },
      ]),
    ];
  }

  #setTab(tab: Tab) {
    if (tab === this.#tab) return;
    this.#tab = tab;
    this.#host.sound("cursor");
    this.#host.focus(this.#collection.cellId(0));
  }

  /** A shelf that came back empty: its tab greys out and focus passes over it. */
  #none(collection: Collection<unknown>) {
    return !collection.loading && !collection.error && collection.items.length === 0;
  }

  focusChanged(id: string) {
    this.#collection.focusChanged(id);
  }

  button(b: Button, down: boolean) {
    if (!down || (b !== "L" && b !== "R")) return false;
    if (this.#collection.turn(b === "L" ? -1 : 1)) this.#host.sound("scroll");
    return true;
  }

  tick() {
    const c = this.#collection as Collection<unknown>;
    if (c.animating(this.#host.time)) return { top: true, bottom: true };
  }

  #noun() {
    return this.#tab === "flipnotes" ? "flipbooks" : this.#tab;
  }

  status() {
    const c = this.#collection as Collection<unknown>;
    if (c.error) return failureSentence(c.error, this.#noun(), this.#host.source.name);
    return c.loading ? "Searching" : `${c.items.length} results`;
  }

  drawTop(c: CanvasRenderingContext2D) {
    const section = `"${fitLabel(this.#query, 120)}"`;
    if (this.#tab === "flipnotes") {
      drawFlipnotePreview(c, this.#host, section, this.#flipnotes.focused, {
        title: "Search", body: `Results for "${this.#query}" appear on the touch screen.`,
      });
      return;
    }
    paper(c, true);
    header(c, section, this.#host.source.name);
    const focused = this.#tab === "creators" ? this.#creators.focused?.name : this.#channels.focused?.title;
    if (!focused) {
      noteCard(c, { x: 32, y: 52, w: 192, h: 96 }, { title: "Search", body: `Results for "${this.#query}".` }, "empty");
      return;
    }
    drawText(c, this.#tab === "creators" ? "Creator" : "Channel", 28, 30, color.muted);
    drawBold(c, fitLabel(focused, SCREEN_W - 44), 28, 46, color.ink);
    hint(c, "A Open · B Back");
  }

  drawBottom(c: CanvasRenderingContext2D) {
    paper(c);
    const shelf = this.#collection as Collection<unknown>;
    const total = this.#flipnotes.items.length + this.#creators.items.length + this.#channels.items.length;
    const head = `"${fitLabel(this.#query, 110)}"${shelf.loading ? "" : ` · ${total} result${total === 1 ? "" : "s"}`}`;
    drawBold(c, head, 6, 1, color.ink);
    drawCollectionState(c, this.#host, shelf, this.#noun());
  }
}

/** The search keyboard; its answer replaces it with the results. */
export function searchPage(initial = ""): TextEntryPage {
  return new TextEntryPage({
    title: "Search",
    label: "Search flipbooks, creators and channels",
    hint: "Find flipbooks, creators and channels by name.",
    initial,
    maxLength: SEARCH_MAX,
    confirm: "Search",
    examples: ["bounce", "rain", "stick figure", "walk cycle"],
    finds: ["Flipbooks", "Creators", "Channels"],
    submit: (value, _signal, host) => {
      host.sound("select");
      host.replace(new SearchPage(value));
    },
  });
}
