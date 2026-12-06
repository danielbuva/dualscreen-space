import { SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel, panel } from "../../../os/ui/draw";
import type { Button } from "../../../os/types";
import { drawText } from "../../../screens/font";
import { failureOf, isAbort, type Creator, type CreatorRef, type CreatorShelf, type FlipbookError, type FlipnoteSummary } from "../api/types";
import { Collection, failureNotice, failureSentence, needsSignIn } from "../collection";
import type { Control, Host, Page } from "../host";
import { drawFit } from "../images";
import { color, drawLines, header, iconLink, noteCard, paper, wrapLines } from "../theme";
import { AccountPage } from "./account";
import { barControls, drawCollectionState, hint, recoveryControls, tabControls } from "./common";
import { FlipnotePage } from "./flipnote";

/** A creator's profile on top, their flipnotes or favourites below. */
export class CreatorPage implements Page {
  readonly defaultFocus = "tab-flipnotes";
  lastFocus?: string;
  #host!: Host;
  #ref: CreatorRef;
  #creator?: Creator;
  #error?: FlipbookError;
  #shelf: CreatorShelf = "flipnotes";
  #shelves = new Map<CreatorShelf, Collection<FlipnoteSummary>>();
  #controller = new AbortController();
  #following = false;

  constructor(ref: CreatorRef) {
    this.#ref = ref;
  }

  get title() {
    return `${this.#ref.name}'s profile`;
  }

  enter(host: Host) {
    this.#host = host;
    void this.#load();
    this.#collection.attach(host);
  }

  async #load() {
    const signal = AbortSignal.any([this.#controller.signal, this.#host.signal]);
    try {
      this.#creator = await this.#host.source.creator(this.#ref.id, signal);
      this.#error = undefined;
    } catch (error) {
      if (!isAbort(error)) this.#error = failureOf(error);
    }
    this.#host.invalidate(true, true);
  }

  leave() {
    this.#controller.abort();
    for (const shelf of this.#shelves.values()) shelf.detach();
  }

  suspend() {
    this.#collection.detach();
  }

  resume() {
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
        noun: shelf === "flipnotes" ? "flipbooks" : "favourites",
        load: (page, signal) => this.#host.source.creatorShelf(this.#ref.id, shelf, page, signal),
        key: (item) => item.id,
        label: (item) => `${item.title || "Untitled"} by ${item.creator.name}`,
        open: (item) => this.#host.push(new FlipnotePage(item)),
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
      host.push(new AccountPage(`Sign in to follow ${this.#ref.name}.`));
      return;
    }
    const creator = this.#creator;
    if (!creator || this.#following) return;
    const enabled = !creator.followed;
    creator.followed = enabled;
    this.#following = true;
    const signal = AbortSignal.any([this.#controller.signal, host.signal]);
    host.source.setFollow(creator.id, enabled, signal).then(() => {
      host.sound(enabled ? "join" : "leave");
      host.announce(enabled ? `Following ${creator.name}` : `Stopped following ${creator.name}`);
      if (creator.followers !== undefined) creator.followers += enabled ? 1 : -1;
    }, (error: unknown) => {
      if (isAbort(error)) return;
      creator.followed = !enabled;
      host.sound("error");
      host.announce(failureNotice(failureOf(error), "this profile", host.source.name).body);
    }).finally(() => {
      this.#following = false;
      host.invalidate(true, true);
    });
  }

  controls(): Control[] {
    const host = this.#host;
    const collection = this.#collection;
    const tabs = tabControls([
      { id: "tab-flipnotes", label: "Flipbooks", run: () => this.#setShelf("flipnotes") },
      { id: "tab-favorites", label: "Favourites", run: () => this.#setShelf("favorites") },
    ], `tab-${this.#shelf}`);
    const followed = this.#creator?.followed;
    const bar = barControls([
      ...(host.source.capabilities.follow ? [{
        id: "follow", label: followed ? `Unfollow ${this.#ref.name}` : `Follow ${this.#ref.name}`, short: followed ? "Following" : "Follow",
        kind: followed ? undefined : "primary" as const, run: () => this.#follow(),
      }] : []),
      { id: "open", label: `Open profile on ${host.source.name}`, short: host.source.name, icon: iconLink,
        run: () => host.openExternal(this.#creator?.webUrl ?? host.source.creatorUrl(this.#ref)) },
    ]);
    if (this.#following) bar[0].disabled = true;
    const recover = recoveryControls(host, collection.error, () => collection.retry(), () => host.push(new AccountPage()));
    return [...tabs, ...collection.controls(), ...recover, ...collection.pagers(), ...bar];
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
    return c.loading || c.revealing() || (!this.#creator && !this.#error) ? { top: true, bottom: true } : undefined;
  }

  status() {
    if (this.#error) return failureSentence(this.#error, "this profile", this.#host.source.name);
    return this.#creator ? this.#creator.bio : "Loading profile";
  }

  drawTop(c: CanvasRenderingContext2D) {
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
    const focused = this.#collection.focused;
    if (focused) {
      panel(c, 24, 154, 216, 16, 2, color.accentSoft, color.edge);
      drawText(c, fitLabel(`► ${focused.title || "Untitled"}`, 204), 30, 156, color.ink);
    }
    hint(c, "A Play   L/R Turn pages   B Back");
  }

  drawBottom(c: CanvasRenderingContext2D) {
    paper(c);
    drawCollectionState(c, this.#host, this.#collection, this.#shelf === "flipnotes" ? "flipbooks" : "favourites");
  }
}
