import { SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel, panel } from "../../../os/ui/draw";
import type { Button } from "../../../os/types";
import { drawText, measure } from "../../../screens/font";
import { failureOf, type Comment, type FlipnoteSummary } from "../api/types";
import { Collection, failureNotice, failureSentence, needsSignIn } from "../collection";
import type { Control, Host, Page } from "../host";
import { drawFit } from "../images";
import { color, drawLines, header, noteCard, paper, shortDate, wrapLines } from "../theme";
import { AccountPage } from "./account";
import { barControls, drawCollectionState, hint, recoveryControls } from "./common";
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
      noun: "comments",
      load: (page, signal) => this.#host.source.comments(flipnote.id, page, signal),
      key: (comment) => comment.id,
      label: (comment) => `${comment.author.name}: ${comment.memo ? "a drawn comment" : comment.text}`,
      open: (comment) => this.#host.push(new CreatorPage(comment.author)),
      drawRow: (c, comment, r, ink) => {
        const name = fitLabel(comment.author.name, 70);
        drawBold(c, name, r.x + 6, r.y + 7, color.accentDark);
        const x = r.x + 14 + measure(name);
        drawText(c, fitLabel(comment.memo ? "✿ drawn comment" : comment.text.replace(/\s+/g, " "), r.x + r.w - x - 6), x, r.y + 7, comment.memo ? color.muted : ink);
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
    this.#collection.detach();
  }

  suspend() {
    this.#collection.detach();
  }

  resume() {
    if (needsSignIn(this.#collection.error)) this.#collection.reload();
    else this.#collection.attach(this.#host);
  }

  #write() {
    const host = this.#host;
    if (!host.source.signedIn) {
      host.push(new AccountPage("Sign in to write a comment."));
      return;
    }
    host.push(new TextEntryPage({
      title: "Write a comment",
      label: `Comment on ${this.#flipnote.title || "this flipbook"}`,
      hint: `Your comment appears under your ${host.source.name} name. Be kind.`,
      maxLength: COMMENT_MAX,
      confirm: "Post",
      multiline: true,
      submit: async (text, signal, host) => {
        await host.source.postComment(this.#flipnote.id, text, signal);
        host.sound("send");
        host.announce("Comment posted.");
        if (this.#flipnote.comments !== undefined) this.#flipnote.comments++;
        this.#collection.reload();
        host.pop();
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
        { id: "back", label: "Back", run: () => { host.sound("back"); host.pop(); } },
        ...(canWrite ? [{ id: "write", label: "Write a comment", short: "Write", kind: "primary" as const, run: () => this.#write() }] : []),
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
    return this.#collection.loading ? { top: true, bottom: true } : undefined;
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
    drawBold(c, fitLabel(comment.author.name, 160), 28, 22, color.accentDark);
    const when = shortDate(comment.createdAt);
    if (when) drawText(c, when, SCREEN_W - 12 - measure(when), 22, color.muted);
    if (comment.memo) {
      // Drawn comments are small flipnote frames; show them doubled on a card.
      panel(c, 62, 42, 132, 100, 2, color.card, color.edge);
      const entry = this.#host.images.get(`memo:${comment.id}`, (signal) => this.#host.source.commentThumbnail(comment.id, signal), performance.now());
      if (entry.state === "ready" && entry.bitmap) drawFit(c, entry.bitmap, 64, 44, 128, 96);
      else if (entry.state === "missing") drawText(c, "This drawing couldn't load.", 56, 148, color.muted);
    } else {
      drawLines(c, wrapLines(comment.text, 212), 28, 40, color.ink, 10);
    }
    hint(c, "A Open profile   L/R Turn pages   B Back");
  }

  drawBottom(c: CanvasRenderingContext2D) {
    paper(c);
    drawCollectionState(c, this.#host, this.#collection, "comments");
  }
}
