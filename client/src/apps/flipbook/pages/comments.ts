import { SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel, panel } from "../../../os/ui/draw";
import type { Button } from "../../../os/types";
import { drawText, measure } from "../../../screens/font";
import { failureOf, type Comment, type CreatorRef, type FlipnoteSummary, type Page as CommentResults } from "../api/types";
import { Collection, failureNotice, failureSentence, needsSignIn } from "../collection";
import type { Control, Host, Page } from "../host";
import { drawFit } from "../images";
import { color, drawLines, header, noteCard, paper, wrapLines } from "../theme";
import { shortDate } from "./extras";
import { loadAccount, loadTextEntry } from "../pageLoaders";
import { backItem, barControls, pagedHint, drawCollectionState, hint, recoveryControls } from "./common";
import { CreatorPage } from "./creator";
import type { TextEntryOptions } from "./textEntry";

/** The provider documents text comments; this bound keeps them readable on two small screens. */
export const COMMENT_MAX = 200;
const drafts = new WeakMap<AbortSignal, Map<string, string[]>>();
let localId = 0;

/** Read a flipnote's comments on the top screen, pick them below, and write one. */
export class CommentsPage implements Page {
  lastFocus?: string;
  #host!: Host;
  #flipnote: FlipnoteSummary;
  #collection: Collection<Comment>;
  #covered = false;

  constructor(flipnote: FlipnoteSummary, private readonly enabled: () => boolean, first: Promise<CommentResults<Comment> | undefined>,
    refreshed: (page: CommentResults<Comment>) => void, private readonly posted: (delta: 1 | -1, comment?: Comment) => void) {
    this.#flipnote = flipnote;
    let shared: typeof first | undefined = first;
    const closed = { title: "Comments are off", body: "The creator turned comments off for this flipbook." };
    this.#collection = new Collection<Comment>({
      id: "comment",
      layout: "rows",
      rows: { count: 5, x: 17, y: 22, w: 222, h: 26, gap: 2 },
      noun: "comments",
      load: async (page, signal) => {
        if (page === 1 && shared) {
          try {
            const result = await shared;
            signal.throwIfAborted();
            if (result) return result;
            this.#collection.options.empty = closed;
          } finally {
            if (!signal.aborted) shared = undefined;
          }
        }
        const result = await this.#host.source.comments(flipnote.id, page, signal);
        if (page === 1 && !signal.aborted) refreshed(result);
        return result;
      },
      key: (comment) => comment.id,
      label: (comment) => `${comment.author.name}: ${comment.memo ? "a drawn comment" : comment.text}`,
      open: (comment) => {
        if (comment.author.id) this.#host.push(new CreatorPage(comment.author));
      },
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
      empty: enabled()
        ? { title: "No comments yet", body: "Be the first to say something nice." }
        : closed,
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
    this.#covered = true;
    this.#collection.detach();
  }

  resume() {
    this.#covered = false;
    if (needsSignIn(this.#collection.error)) this.#collection.reload();
    else this.#collection.attach(this.#host);
  }

  /** Comments posted from here that the provider hasn't confirmed yet. */
  #sending = new Set<string>();
  #me?: CreatorRef;
  /** The sign-in `#me` was read under, and its comments still waiting for that name. */
  #meSession?: AbortSignal;
  #unnamed: Comment[] = [];
  #controller = new AbortController();

  get #current() {
    return !this.#covered && !this.#controller.signal.aborted && !this.#host.signal.aborted;
  }

  #write() {
    const host = this.#host;
    const session = host.source.sessionSignal;
    if (!session) {
      host.pushLazy(loadAccount, ({ AccountPage }) => new AccountPage("Sign in to write a comment."), "write");
      return;
    }
    if (this.#meSession !== session) {
      this.#meSession = session;
      this.#me = undefined;
      const unnamed: Comment[] = this.#unnamed = [];
      const signal = AbortSignal.any([this.#controller.signal, host.signal]);
      void host.source.account(signal).then((me) => {
        if (signal.aborted || session.aborted || !me.id) return;
        this.#me = me;
        for (const row of unnamed) row.author = me;
        if (this.#current) host.invalidate(true, true);
      }, () => { if (this.#meSession === session) this.#meSession = undefined; });
    }
    const sessionDrafts = drafts.get(session);
    const queue = sessionDrafts?.get(this.#flipnote.id);
    const initial = queue?.[0];
    const options: TextEntryOptions = {
      title: "Write a comment",
      label: `Comment on ${this.#flipnote.title || "this flipbook"}`,
      hint: `Your comment appears under your ${host.source.name} name. Be kind.`,
      maxLength: COMMENT_MAX,
      confirm: "Post",
      multiline: true,
      submit: (text, _signal, host) => {
        if (host.source.sessionSignal !== session) {
          host.pop();
          return;
        }
        // Shown on the spot, first and focused, like a star; a refusal takes it back.
        if (queue) {
          queue.shift();
          if (!queue.length) sessionDrafts?.delete(this.#flipnote.id);
        }
        const local: Comment = { id: `local:${++localId}`, author: this.#me ?? { id: "", name: "You" }, text, memo: false, createdAt: Date.now() };
        if (!this.#me) this.#unnamed.push(local);
        this.#sending.add(local.id);
        this.#collection.prepend(local);
        this.posted(1);
        host.sound("send");
        host.pop();
        host.focus(this.#collection.cellId(0));
        void this.#post(local, session);
      },
    };
    host.pushLazy(loadTextEntry, ({ TextEntryPage }) => new TextEntryPage({
      ...options, initial: host.source.sessionSignal === session ? initial : undefined,
    }), initial);
  }

  async #post(local: Comment, session: AbortSignal) {
    const host = this.#host, id = this.#flipnote.id;
    try {
      await host.source.postComment(id, local.text, AbortSignal.timeout(30_000));
    } catch (error) {
      this.#collection.remove(local.id);
      this.posted(-1);
      if (host.source.sessionSignal !== session) {
        if (this.#current) host.invalidate(true, true);
        return;
      }
      let sessionDrafts = drafts.get(session);
      if (!sessionDrafts) {
        drafts.set(session, sessionDrafts = new Map());
        session.addEventListener("abort", () => drafts.delete(session), { once: true });
      }
      const failed = sessionDrafts.get(id) ?? [];
      failed.push(local.text);
      sessionDrafts.set(id, failed);
      if (!this.#current) return;
      host.sound("error");
      const failure = failureOf(error);
      host.announce(failure.kind === "invalid" ? `${host.source.name} didn't accept this comment.` : failureNotice(failure, "comments", host.source.name).body);
      this.#write();
      return;
    } finally {
      this.#sending.delete(local.id);
    }
    this.posted(-1, local);
    if (!this.#current) return;
    host.announce("Comment posted.");
    host.invalidate(true, true);
  }

  controls(): Control[] {
    const host = this.#host;
    const collection = this.#collection;
    const canWrite = this.enabled() && host.source.capabilities.comment;
    return [
      ...collection.controls(),
      ...recoveryControls(host, collection.error, () => collection.retry()),
      ...collection.pagers(),
      ...barControls([
        backItem(host),
        null,
        canWrite ? { id: "write", label: "Write a comment", short: "Write", warm: (host.source.signedIn ? loadTextEntry : loadAccount).warm, run: () => this.#write() } : null,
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
    return c.animating(this.#host.time) ? { top: true, bottom: true } : undefined;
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
    const entry = who.id ? this.#host.images.get(`avatar:${who.id}`, (signal) => this.#host.source.avatar(who.id, signal), performance.now()) : undefined;
    if (entry?.state === "ready" && entry.bitmap) drawFit(c, entry.bitmap, x + 1, y + 1, size - 2, size - 2);
    else drawText(c, (who.name[0] ?? "?").toUpperCase(), x + size / 2 - 3, y + size / 2 - 6, color.muted);
  }

  drawBottom(c: CanvasRenderingContext2D) {
    paper(c);
    drawCollectionState(c, this.#host, this.#collection, "comments");
  }
}
