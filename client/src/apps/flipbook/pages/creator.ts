import { SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel, panel } from "../../../os/ui/draw";
import type { Button } from "../../../os/types";
import { drawText, measure } from "../../../screens/font";
import { failureOf, isAbort, type Creator, type CreatorRef, type CreatorShelf, type FlipbookError, type FlipnoteSummary } from "../api/types";
import { Collection, failureNotice, failureSentence, needsSignIn } from "../collection";
import type { Control, Host, Page } from "../host";
import { drawFit } from "../images";
import { color, drawLines, header, iconLink, noteCard, paper, wrapLines } from "../theme";
import { loadAccount, loadViewer } from "../pageLoaders";
import { backItem, barControls, pagedHint, drawFlipnotePreview, drawCollectionState, hint, recoveryControls, tabControls } from "./common";

const PROFILE_MS = 1000;

/** A creator's profile on top, their flipnotes or favourites below. */
export class CreatorPage implements Page {
  // The first flipbook, previewed on top as soon as it loads, as browsing does.
  readonly defaultFocus = "flipnotes-0";
  lastFocus?: string;
  #host!: Host;
  #ref: CreatorRef;
  #creator?: Creator;
  #error?: FlipbookError;
  #shelf: CreatorShelf = "flipnotes";
  #shelves = new Map<CreatorShelf, Collection<FlipnoteSummary>>();
  #controller = new AbortController();
  #following = false;
  #covered = false;

  constructor(ref: CreatorRef) {
    this.#ref = ref;
  }

  get title() {
    return `${this.#ref.name}'s profile`;
  }

  #enteredAt = 0;
  #intro = true;

  get #current() {
    return !this.#covered && !this.#controller.signal.aborted && !this.#host.signal.aborted;
  }

  enter(host: Host) {
    this.#host = host;
    this.#enteredAt = host.time;
    void this.#load();
    this.#collection.attach(host);
  }

  async #load() {
    const signal = AbortSignal.any([this.#controller.signal, this.#host.signal]);
    try {
      const creator = await this.#host.source.creator(this.#ref.id, signal);
      if (signal.aborted) return;
      this.#creator = creator;
      this.#error = undefined;
    } catch (error) {
      if (!signal.aborted && !isAbort(error)) this.#error = failureOf(error);
    }
    if (this.#current) this.#host.invalidate(true, true);
  }

  leave() {
    this.#controller.abort();
    for (const shelf of this.#shelves.values()) shelf.detach();
  }

  suspend() {
    this.#covered = true;
    this.#collection.detach();
  }

  resume() {
    this.#covered = false;
    if (needsSignIn(this.#error)) void this.#load();
    const shelf = this.#collection;
    if (needsSignIn(shelf.error)) shelf.reload();
    else shelf.attach(this.#host);
  }

  get #collection() {
    let collection = this.#shelves.get(this.#shelf);
    if (!collection) {
      const shelf = this.#shelf;
      collection = new Collection<FlipnoteSummary>({
        id: `${shelf}`,
        layout: "grid",
        gridY: [40, 100],
        noun: shelf === "flipnotes" ? "flipbooks" : "favourites",
        load: (page, signal) => this.#host.source.creatorShelf(this.#ref.id, shelf, page, signal),
        key: (item) => item.id,
        label: (item) => `${item.title || "Untitled"} by ${item.creator.name}`,
        warm: loadViewer.warm,
        open: (item) => this.#host.pushLazy(loadViewer, ({ FlipnotePage }) => new FlipnotePage(item), item.id),
        thumbnail: (item) => (signal) => this.#host.source.thumbnail(item.id, signal),
        empty: shelf === "flipnotes"
          ? { title: "No flipbooks yet", body: `${this.#ref.name} hasn't posted a flipbook.` }
          : { title: "No favourites", body: `${this.#ref.name} hasn't saved any favourites.` },
      });
      this.#shelves.set(shelf, collection);
    }
    return collection;
  }

  #setShelf(shelf: CreatorShelf) {
    if (shelf === this.#shelf) return;
    this.#collection.detach();
    this.#host.images.cancelPending();
    this.#shelf = shelf;
    this.#collection.attach(this.#host);
    this.#host.sound("cursor");
  }

  #follow() {
    const host = this.#host;
    if (!host.source.signedIn) {
      host.pushLazy(loadAccount, ({ AccountPage }) => new AccountPage(`Sign in to follow ${this.#ref.name}.`));
      return;
    }
    const creator = this.#creator;
    if (!creator || this.#following) return;
    const enabled = !creator.followed;
    // Shown on the spot: the label, the follower count and the top screen change in the tap's frame.
    creator.followed = enabled;
    if (creator.followers !== undefined) creator.followers += enabled ? 1 : -1;
    this.#following = true;
    host.sound(enabled ? "join" : "leave");
    host.invalidate(true, true);
    host.source.setFollow(creator.id, enabled, AbortSignal.timeout(30_000)).then(() => {
      if (this.#current) host.announce(enabled ? `Following ${creator.name}` : `Stopped following ${creator.name}`);
    }, (error: unknown) => {
      creator.followed = !enabled;
      if (creator.followers !== undefined) creator.followers -= enabled ? 1 : -1;
      if (!this.#current) return;
      host.sound("error");
      host.announce(failureNotice(failureOf(error), "this profile", host.source.name).body);
    }).finally(() => {
      this.#following = false;
      if (this.#current) host.invalidate(true, true);
    });
  }

  controls(): Control[] {
    const host = this.#host;
    const collection = this.#collection;
    const tabs = tabControls([
      { id: "tab-flipnotes", label: "Flipbooks", run: () => this.#setShelf("flipnotes") },
      { id: "tab-favorites", label: "Favourites", run: () => this.#setShelf("favorites") },
    ], `tab-${this.#shelf}`, 22);
    const followed = this.#creator?.followed;
    const bar = barControls([
      backItem(host),
      host.source.capabilities.follow ? {
        id: "follow", label: followed ? `Unfollow ${this.#ref.name}` : `Follow ${this.#ref.name}`, short: followed ? "Following ✓" : "Follow",
        warm: host.source.signedIn ? undefined : loadAccount.warm, run: () => this.#follow(),
      } : null,
      { id: "open", label: `Open profile on ${host.source.name}`, short: "Open", icon: iconLink,
        run: () => host.openExternal(this.#creator?.webUrl ?? host.source.creatorUrl(this.#ref)) },
    ]);
    const recover = recoveryControls(host, collection.error, () => collection.retry());
    return [...tabs, ...collection.controls(), ...recover, ...collection.pagers(), ...bar];
  }

  /** Whether focus is in the grid: then the top screen shows that flipbook, as browsing does. */
  #inGrid = false;

  focusChanged(id: string) {
    this.#inGrid = this.#collection.focusChanged(id);
    this.#host.invalidate(true, false);
  }

  button(b: Button, down: boolean) {
    if (!down || (b !== "L" && b !== "R")) return false;
    if (this.#collection.turn(b === "L" ? -1 : 1)) this.#host.sound("scroll");
    return true;
  }

  tick() {
    const c = this.#collection;
    const introEnded = this.#intro && this.#host.time - this.#enteredAt > PROFILE_MS;
    if (introEnded) this.#intro = false;
    if (c.animating(this.#host.time)) return { top: true, bottom: true };
    if (introEnded) return { top: true };
  }

  status() {
    if (this.#error) return failureSentence(this.#error, "this profile", this.#host.source.name);
    return this.#creator ? this.#creator.bio : "Loading profile";
  }

  drawTop(c: CanvasRenderingContext2D) {
    // The profile first, for a moment, then the grid's chosen flipbook.
    const focused = this.#inGrid && !this.#intro ? this.#collection.focused : undefined;
    if (focused) return drawFlipnotePreview(c, this.#host, "Creator", focused, { title: "", body: "" });
    paper(c, true);
    header(c, "Creator", this.#host.source.name);
    panel(c, 30, 28, 68, 68, 2, color.shade);
    panel(c, 28, 26, 68, 68, 2, color.card, color.edge);
    const avatar = this.#host.images.get(`avatar:${this.#ref.id}`, (signal) => this.#host.source.avatar(this.#ref.id, signal), performance.now());
    if (avatar.state === "ready" && avatar.bitmap) drawFit(c, avatar.bitmap, 30, 28, 64, 64);
    else {
      // A blank sketch of a face when there is no picture.
      c.fillStyle = color.rule;
      c.fillRect(54, 44, 16, 16);
      c.fillRect(46, 66, 32, 18);
    }
    const creator = this.#creator;
    const name = creator?.name ?? this.#ref.name;
    drawBold(c, fitLabel(name, SCREEN_W - 116), 106, 28, color.ink);
    if (this.#error) {
      noteCard(c, { x: 28, y: 104, w: 208, h: 64 }, failureNotice(this.#error, "this profile", this.#host.source.name), needsSignIn(this.#error) ? "lock" : "torn");
      return;
    }
    if (!creator) {
      drawText(c, "Loading profile…", 106, 46, color.muted);
      return;
    }
    let y = 46;
    for (const [value, label] of [[creator.flipnotes, "flipbooks"], [creator.followers, "followers"], [creator.following, "following"]] as const) {
      if (value === undefined) continue;
      drawText(c, `${value} ${label}`, 106, y, color.ink);
      y += 13;
    }
    if (creator.followed) drawText(c, "✓ You follow them", 106, Math.max(y, 84), color.ok);
    drawLines(c, wrapLines(creator.bio || "No profile message.", 200), 28, 104, creator.bio ? color.ink : color.muted, 4);
    hint(c, pagedHint("Open", this.#collection.pageLabel));
  }

  drawBottom(c: CanvasRenderingContext2D) {
    paper(c);
    // Whose page this is, always in view above their shelves.
    const creator = this.#creator;
    panel(c, 4, 2, 16, 16, 1, color.paper, color.edge);
    const avatar = this.#host.images.get(`avatar:${this.#ref.id}`, (signal) => this.#host.source.avatar(this.#ref.id, signal), performance.now());
    if (avatar.state === "ready" && avatar.bitmap) drawFit(c, avatar.bitmap, 5, 3, 14, 14);
    else drawText(c, (this.#ref.name[0] ?? "?").toUpperCase(), 9, 4, color.muted);
    const name = fitLabel(creator?.name ?? this.#ref.name, 100);
    drawBold(c, name, 24, 4, color.ink);
    const stats = creator ? [
      creator.flipnotes !== undefined ? `${creator.flipnotes} flipbooks` : "",
      creator.followers !== undefined ? `${creator.followers} followers` : "",
    ].filter(Boolean).join(" · ") : "";
    const page = this.#collection.pageLabel;
    const right = 251 - measure(page);
    if (stats) drawText(c, fitLabel(stats, right - 32 - measure(name) - 8), 32 + measure(name), 4, color.muted);
    c.fillStyle = color.rule;
    c.fillRect(0, 20, SCREEN_W, 1);
    drawCollectionState(c, this.#host, this.#collection, this.#shelf === "flipnotes" ? "flipbooks" : "favourites");
  }
}
