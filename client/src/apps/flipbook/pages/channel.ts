import type { Button } from "../../../os/types";
import { type Channel, type ChannelRef, type FlipnoteSummary } from "../api/types";
import { Collection, failureSentence, needsSignIn } from "../collection";
import type { Control, Host, Page } from "../host";
import { iconLink, paper } from "../theme";
import { AccountPage } from "./account";
import { barControls, drawCollectionState, drawFlipnotePreview, recoveryControls } from "./common";
import { FlipnotePage } from "./flipnote";

/** One channel's flipnotes, newest first. */
export class ChannelPage implements Page {
  lastFocus?: string;
  #host!: Host;
  #ref: ChannelRef;
  #channel?: Channel;
  #controller = new AbortController();
  #collection: Collection<FlipnoteSummary>;

  constructor(ref: ChannelRef) {
    this.#ref = ref;
    this.#collection = new Collection<FlipnoteSummary>({
      id: "flipnote",
      layout: "grid",
      noun: "flipnotes",
      load: (page, signal) => this.#host.source.channelFlipnotes(ref.id, page, signal),
      key: (item) => item.id,
      label: (item) => `${item.title || "Untitled"} by ${item.creator.name}`,
      open: (item) => this.#host.push(new FlipnotePage(item)),
      thumbnail: (item) => (signal) => this.#host.source.thumbnail(item.id, signal),
      empty: { title: "An empty channel", body: "Nobody has posted to this channel yet." },
    });
  }

  get title() {
    return `Channel: ${this.#ref.title}`;
  }

  get defaultFocus() {
    return this.#collection.cellId(0);
  }

  enter(host: Host) {
    this.#host = host;
    this.#collection.attach(host);
    const signal = AbortSignal.any([this.#controller.signal, host.signal]);
    // The description is a nicety; the flipnotes are what the page is for.
    host.source.channel(this.#ref.id, signal).then((channel) => {
      this.#channel = channel;
      host.invalidate(true, false);
    }, () => { /* The header falls back to the name from the list. */ });
  }

  leave() {
    this.#controller.abort();
    this.#collection.detach();
  }

  suspend() {
    this.#collection.detach();
  }

  resume() {
    if (needsSignIn(this.#collection.error)) this.#collection.reload();
    else this.#collection.attach(this.#host);
  }

  controls(): Control[] {
    const host = this.#host;
    const collection = this.#collection;
    return [
      ...collection.controls(),
      ...recoveryControls(host, collection.error, () => collection.retry(), () => host.push(new AccountPage())),
      ...collection.pagers(),
      ...barControls([
        { id: "back", label: "Back", run: () => { host.sound("back"); host.pop(); } },
        { id: "open", label: `Open ${host.source.name}`, short: host.source.name, icon: iconLink, run: () => host.openExternal(host.source.home) },
      ]),
    ];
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
    const c = this.#collection;
    return c.loading || c.revealing() ? { top: true, bottom: true } : undefined;
  }

  status() {
    return (this.#collection.error && failureSentence(this.#collection.error, "flipnotes", this.#host.source.name)) ?? this.#channel?.description ?? "";
  }

  drawTop(c: CanvasRenderingContext2D) {
    drawFlipnotePreview(c, this.#host, (this.#channel ?? this.#ref).title, this.#collection.focused, {
      title: this.#ref.title, body: this.#channel?.description || "Flipnotes in this channel appear below.",
    });
  }

  drawBottom(c: CanvasRenderingContext2D) {
    paper(c);
    drawCollectionState(c, this.#host, this.#collection, "flipnotes");
  }
}
