import { SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel, panel } from "../../../os/ui/draw";
import type { Button } from "../../../os/types";
import { drawText, measure } from "../../../screens/font";
import { failureOf, isAbort, type Comment, type FlipnoteSummary } from "../api/types";
import { Collection, failureNotice, failureSentence, needsSignIn } from "../collection";
import type { Control, Host, Page } from "../host";
import { drawFit } from "../images";
import { color, drawLines, header, noteCard, paper, shortDate, wrapLines } from "../theme";
import { AccountPage } from "./account";
import { backItem, barControls, pagedHint, drawCollectionState, hint, recoveryControls } from "./common";
import { CreatorPage } from "./creator";
import { TextEntryPage } from "./textEntry";

/** The provider documents text comments; this bound keeps them readable on two small screens. */
export const COMMENT_MAX = 200;

/** Read a flipnote's comments on the top screen, pick them below, and write one. */
export class CommentsPage implements Page {
  lastFocus?: string;
  #host!: Host;
  #flipnote: FlipnoteSummary;
  #enabled: boolean;
  #collection: Collection<Comment>;

  constructor(flipnote: FlipnoteSummary, enabled: boolean) {
    this.#flipnote = flipnote;
    this.#enabled = enabled;
    this.#collection = new Collection<Comment>({
      id: "comment",
      layout: "rows",
      rows: { count: 5, x: 17, y: 22, w: 222, h: 26, gap: 2 },
      noun: "comments",
      load: (page, signal) => this.#host.source.comments(flipnote.id, page, signal),
      key: (comment) => comment.id,
      label: (comment) => `${comment.author.name}: ${comment.memo ? "a drawn comment" : comment.text}`,
      open: (comment) => this.#host.push(new CreatorPage(comment.author)),
      drawRow: (c, comment, r, ink) => {
        this.#avatar(c, comment.author, r.x + 4, r.y + 5);
        const x = r.x + 26;
        drawBold(c, fitLabel(comment.author.name, r.w - 32), x, r.y + 1, color.accentDark);
        if (comment.memo) {
          // A drawn comment: its own little picture in the row.
          panel(c, x, r.y + 13, 18, 12, 1, "#ffffff", color.edge);
          const entry = this.#host.images.get(`memo:${comment.id}`, (signal) => this.#host.source.commentThumbnail(comment.id, signal), performance.now());
          if (entry.state === "ready" && entry.bitmap) drawFit(c, entry.bitmap, x + 1, r.y + 14, 16, 10);
          drawText(c, "drawn comment", x + 22, r.y + 13, color.muted);
        } else drawText(c, fitLabel(comment.text.replace(/\s+/g, " "), r.w - 32), x, r.y + 13, ink);
        if (this.#sending.has(comment.id)) {
          const tag = "Sending…";
          drawText(c, tag, r.x + r.w - 4 - measure(tag), r.y + 1, color.muted);
        }
      },
      empty: enabled
        ? { title: "No comments yet", body: "Be the first to say something nice." }
        : { title: "Comments are off", body: "The creator turned comments off for this flipbook." },
    });
  }

  get title() {
    return `Comments on ${this.#flipnote.title || "Untitled"}`;
  }

  get defaultFocus() {
    return this.#collection.cellId(0);
  }

  enter(host: Host) {
    this.#host = host;
    this.#collection.attach(host);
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

  /** Comments posted from here that the provider hasn't confirmed yet. */
  #sending = new Set<string>();
  #me?: { id: string; name: string };
  #controller = new AbortController();

  #write(initial = "") {
    const host = this.#host;
    if (!host.source.signedIn) {
      host.push(new AccountPage("Sign in to write a comment."));
      return;
    }
    // Who is writing, for the comment shown before the provider confirms it.
    if (!this.#me) void host.source.account(this.#controller.signal).then((me) => { this.#me = { id: me.id, name: me.name }; }, () => {});
    host.push(new TextEntryPage({
      initial,
      title: "Write a comment",
      label: `Comment on ${this.#flipnote.title || "this flipbook"}`,
      hint: `Your comment appears under your ${host.source.name} name. Be kind.`,
      maxLength: COMMENT_MAX,
      confirm: "Post",
      multiline: true,
      submit: (text, _signal, host) => {
        // Shown on the spot, first and focused, like a star; a refusal takes it back.
        const local: Comment = { id: `sending-${host.time}`, author: this.#me ?? { id: "", name: "You" }, text, memo: false, createdAt: Date.now() };
        this.#sending.add(local.id);
        this.#collection.prepend(local);
        if (this.#flipnote.comments !== undefined) this.#flipnote.comments++;
        host.sound("send");
        host.pop();
        host.focus(this.#collection.cellId(0));
        host.source.postComment(this.#flipnote.id, text, this.#controller.signal).then(() => {
          this.#sending.delete(local.id);
          host.announce("Comment posted.");
          host.invalidate(true, true);
        }, (error: unknown) => {
          if (isAbort(error)) return;
          this.#sending.delete(local.id);
          this.#collection.remove(local.id);
          if (this.#flipnote.comments !== undefined) this.#flipnote.comments--;
          host.sound("error");
          const failure = failureOf(error);
          host.announce(failure.kind === "invalid" ? `${host.source.name} didn't accept this comment.` : failureNotice(failure, "comments", host.source.name).body);
          // Back to the keyboard with the words still there.
          this.#write(text);
        });
      },
      explain: (error) => {
        const failure = failureOf(error);
        return failure.kind === "invalid"
          ? `${host.source.name} didn't accept this comment.${failure.message && failure.message !== "invalid" ? ` ${failure.message}` : ""}`
          : failureNotice(failure, "comments", host.source.name).body;
      },
    }));
  }

  controls(): Control[] {
    const host = this.#host;
    const collection = this.#collection;
    const canWrite = this.#enabled && host.source.capabilities.comment;
    return [
      ...collection.controls(),
      ...recoveryControls(host, collection.error, () => collection.retry(), () => host.push(new AccountPage())),
      ...collection.pagers(),
      ...barControls([
        backItem(host),
        null,
        canWrite ? { id: "write", label: "Write a comment", short: "Write", run: () => this.#write() } : null,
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
    const c = this.#collection;
    if (c.error) return failureSentence(c.error, "comments", this.#host.source.name);
    const focused = c.focused;
    return focused ? `${focused.author.name}: ${focused.memo ? "a drawn comment" : focused.text}` : "";
  }

  drawTop(c: CanvasRenderingContext2D) {
    paper(c, true);
    header(c, "Comments", this.#host.source.name);
    const comment = this.#collection.focused;
    if (!comment) {
      noteCard(c, { x: 32, y: 52, w: 192, h: 96 }, {
        title: this.#flipnote.title || "Untitled", body: `Comments on this flipbook by ${this.#flipnote.creator.name}.`,
      }, "empty");
      return;
    }
    const when = shortDate(comment.createdAt);
    if (comment.memo) {
      this.#avatar(c, comment.author, 28, 22, 2);
      drawBold(c, fitLabel(comment.author.name, 140), 66, 24, color.accentDark);
      if (when) drawText(c, when, 66, 38, color.muted);
      // Drawn comments are small frames; show them doubled on a card.
      panel(c, 62, 60, 132, 100, 2, color.card, color.edge);
      const entry = this.#host.images.get(`memo:${comment.id}`, (signal) => this.#host.source.commentThumbnail(comment.id, signal), performance.now());
      if (entry.state === "ready" && entry.bitmap) drawFit(c, entry.bitmap, 64, 62, 128, 96);
      else if (entry.state === "missing") drawText(c, "This drawing couldn't load.", 56, 164, color.muted);
    } else {
      // The chosen comment, big, on a white card pinned to the page; its author heads the card.
      panel(c, 18, 26, 224, 146, 2, color.shade);
      panel(c, 16, 24, 224, 146, 2, color.card, color.edge);
      c.fillStyle = "rgba(240, 214, 150, 0.85)";
      c.fillRect(114, 20, 28, 8);
      this.#avatar(c, comment.author, 24, 32, 2);
      drawBold(c, fitLabel(comment.author.name, 150), 62, 34, color.accentDark);
      if (when) drawText(c, when, 62, 48, color.muted);
      c.fillStyle = color.rule;
      c.fillRect(24, 70, 208, 1);
      drawLines(c, wrapLines(comment.text, 204), 26, 78, color.ink, 6, 15);
    }
    hint(c, pagedHint("Profile", this.#collection.pageLabel));
  }

  /** A creator's picture, or their initial on a blank square. */
  #avatar(c: CanvasRenderingContext2D, who: { id: string; name: string }, x: number, y: number, k = 1) {
    const size = 16 * k;
    panel(c, x, y, size, size, 2, color.paper, color.edge);
    const entry = this.#host.images.get(`avatar:${who.id}`, (signal) => this.#host.source.avatar(who.id, signal), performance.now());
    if (entry.state === "ready" && entry.bitmap) drawFit(c, entry.bitmap, x + 1, y + 1, size - 2, size - 2);
    else drawText(c, (who.name[0] ?? "?").toUpperCase(), x + size / 2 - 3, y + size / 2 - 6, color.muted);
  }

  drawBottom(c: CanvasRenderingContext2D) {
    paper(c);
    drawCollectionState(c, this.#host, this.#collection, "comments");
  }
}
