import { SCREEN_H, SCREEN_W } from "@dualscreen/shared";
import { drawBold, drawTextScaled, fitLabel, mix, panel, rrectFill } from "../../../os/ui/draw";
import type { Button } from "../../../os/types";
import type { Rect } from "../../../os/ui/nav";
import { drawText, measure } from "../../../screens/font";
import { failureOf, isAbort, type Comment, type FlipbookError, type FlipnoteDetail, type FlipnoteSummary } from "../api/types";
import { failureNotice, failureSentence, needsSignIn } from "../collection";
import type { Control, Host, Page } from "../host";
import { backItem, barControls, type BarItem } from "./common";
import { drawFit } from "../images";
import { FlipnotePlayer } from "../player";
import {
  bigTile, color, compactNumber, drawLines, iconHeart, iconLink, iconLoop, iconPause, iconPlay, iconStart, noteCard, paper, riffle, shortDate,
  wrapLines,
} from "../theme";
import { AccountPage } from "./account";
import { CommentsPage } from "./comments";
import { CreatorPage } from "./creator";
import { StudioPage } from "./studio";

type C = CanvasRenderingContext2D;

/** Touch-screen layout: creator row, frame bar, then the star and Play side by side. */
const CREATOR: Rect = { x: 8, y: 18, w: 208, h: 20 };
const HEART: Rect = { x: 222, y: 18, w: 26, h: 20 };
const SCRUB: Rect = { x: 8, y: 43, w: 240, h: 14 };
const STAR: Rect = { x: 8, y: 63, w: 104, h: 44 };
const PLAY: Rect = { x: 118, y: 63, w: 78, h: 44 };
const LOOP: Rect = { x: 202, y: 63, w: 46, h: 20 };
const FIRST: Rect = { x: 202, y: 87, w: 46, h: 20 };
const OPEN: Rect = { x: 234, y: 1, w: 16, h: 13 };
const TALK_AT = { x: 8, w: 240, h: 24 } as const;
/** Press and hold the star: after HOLD_MS, one more every STEP_MS, at most MAX_STARS a visit. */
const HOLD_MS = 300, STEP_MS = 150, MAX_STARS = 10;
const TOAST_MS = 2600;

interface Toast {
  text: string;
  until: number;
}

/** Watch one flipnote: the animation fills the top screen, the controls sit below. */
export class FlipnotePage implements Page {
  readonly defaultFocus = "play";
  lastFocus?: string;
  #host!: Host;
  #summary: FlipnoteSummary;
  #detail?: FlipnoteDetail;
  #detailError?: FlipbookError;
  #player?: FlipnotePlayer;
  #fileError?: FlipbookError | "format";
  #controller = new AbortController();
  #paused = false;
  #toast?: Toast;
  #starPop = -Infinity;
  #holdAt?: number;
  #held = 0;
  #given = 0;
  #burst?: { n: number; until: number };
  #latest?: Comment;
  #busy = new Set<string>();
  #wasPlaying = false;
  /** Another page covers this one; a load finishing now must not start sound. */
  #covered = false;

  /** `details` opens paused on the first frame, as Details in the shelf does. */
  constructor(summary: FlipnoteSummary, options: { details?: boolean } = {}) {
    this.#summary = summary;
    this.#paused = !!options.details;
  }

  get title() {
    return `${this.#summary.title || "Untitled"} by ${this.#summary.creator.name}`;
  }

  get #item(): FlipnoteSummary {
    return this.#detail ?? this.#summary;
  }

  enter(host: Host) {
    this.#host = host;
    void this.#load();
  }

  #signal() {
    return AbortSignal.any([this.#controller.signal, this.#host.signal]);
  }

  async #load() {
    const signal = this.#signal();
    const id = this.#summary.id;
    const detail = this.#host.source.flipnote(id, signal).then((detail) => {
      this.#detail = detail;
      this.#detailError = undefined;
    }, (error: unknown) => {
      if (!isAbort(error)) this.#detailError = failureOf(error);
    }).finally(() => this.#host.invalidate(true, true));
    const file = this.#host.source.file(id, signal).then(async (bytes) => {
      try {
        this.#player = await FlipnotePlayer.open(bytes);
      } catch {
        if (!signal.aborted) this.#fileError = "format";
        return;
      }
      if (signal.aborted) return this.#player?.dispose();
      this.#fileError = undefined;
      // Autoplay only on screen. If another page covers this one, wait paused on the first frame.
      if (this.#covered || this.#paused) return;
      this.#player.play();
      this.#host.announce("Playing");
    }, (error: unknown) => {
      if (!isAbort(error)) {
        this.#fileError = failureOf(error);
        this.#host.sound("error");
      }
    }).finally(() => this.#host.invalidate(true, true));
    const talk = this.#host.source.comments(id, 1, signal).then((page) => {
      this.#latest = page.items[0];
    }, () => {}).finally(() => this.#host.invalidate(false, true));
    await Promise.all([detail, file, talk]);
  }

  #retry() {
    this.#controller.abort();
    this.#controller = new AbortController();
    this.#fileError = this.#detailError = undefined;
    this.#player?.dispose();
    this.#player = undefined;
    void this.#load();
  }

  leave() {
    this.#controller.abort();
    this.#player?.dispose();
    this.#player = undefined;
  }

  suspend() {
    this.#covered = true;
    this.#wasPlaying = !!this.#player?.playing;
    this.#player?.pause();
  }

  resume() {
    this.#covered = false;
    // Coming back from a profile or comments: the player waits, paused, on the same frame.
    this.#player?.invalidate();
    if (needsSignIn(this.#detailError)) this.#retry();
    this.#wasPlaying = false;
  }

  // ---- actions ----------------------------------------------------------------

  #say(text: string) {
    this.#toast = { text, until: this.#host.time + TOAST_MS };
    this.#host.announce(text);
  }

  #needsAccount(action: string) {
    if (this.#host.source.signedIn) return false;
    this.#host.sound("tap");
    this.#host.push(new AccountPage(`Sign in to ${action}.`));
    return true;
  }

  async #act(key: string, action: (signal: AbortSignal) => Promise<void>, done: () => void, failed?: () => void) {
    if (this.#busy.has(key)) return;
    this.#busy.add(key);
    this.#host.invalidate(false, true);
    try {
      await action(this.#signal());
      done();
    } catch (error) {
      if (isAbort(error)) return;
      failed?.();
      const failure = failureOf(error);
      this.#host.sound("error");
      if (needsSignIn(failure)) {
        this.#say("Your sign-in ended. Sign in again.");
      } else {
        this.#say(failureNotice(failure, "this flipbook", this.#host.source.name).body);
      }
    } finally {
      this.#busy.delete(key);
      this.#host.invalidate(true, true);
    }
  }

  #star(quiet = false) {
    if (this.#needsAccount("give stars")) return;
    if (this.#given >= MAX_STARS) {
      this.#say(`That's ${MAX_STARS} stars from you this visit. Thank you!`);
      return;
    }
    this.#given++;
    // Counted on the spot, so the number keeps up with the hold; a refusal takes it back.
    const item = this.#detail ?? this.#summary;
    if (item.stars !== undefined) item.stars++;
    this.#starPop = this.#host.time;
    this.#host.sound("send");
    this.#host.invalidate(false, true);
    const color = this.#host.source.capabilities.starColors[0];
    void this.#act(`star-${this.#given}`, (signal) => this.#host.source.giveStar(this.#summary.id, color, signal), () => {
      if (!quiet) this.#say("You gave a star.");
    }, () => {
      this.#given--;
      const now = this.#detail ?? this.#summary;
      if (now.stars !== undefined) now.stars--;
    });
  }

  /** Holding the star adds more, one at a time, with a +1 each. */
  #starDrag(phase: "down" | "move" | "up") {
    if (phase === "down") {
      if (this.#needsAccount("give stars")) return;
      this.#holdAt = this.#host.time;
      this.#held = 0;
      return;
    }
    if (phase !== "up" || this.#holdAt === undefined) return;
    this.#holdAt = undefined;
    if (this.#held === 0) this.#star();
    else {
      this.#burst = { n: this.#held, until: this.#host.time + 600 };
      this.#host.announce(`You gave ${this.#held} stars.`);
    }
  }

  #favorite() {
    if (this.#needsAccount("save favourites")) return;
    const detail = this.#detail;
    if (!detail) return;
    const enabled = !detail.favorited;
    detail.favorited = enabled;
    void this.#act("favorite", (signal) => this.#host.source.setFavorite(detail.id, enabled, signal), () => {
      this.#host.sound(enabled ? "select" : "back");
      this.#say(enabled ? "Saved to your favourites." : "Removed from your favourites.");
    }, () => { detail.favorited = !enabled; });
  }

  #toggle() {
    const player = this.#player;
    if (!player) return;
    player.toggle();
    this.#host.sound(player.playing ? "select" : "tap");
    this.#host.announce(player.playing ? "Playing" : `Paused on frame ${player.frame + 1} of ${player.frameCount}`);
  }

  #step(delta: number) {
    const player = this.#player;
    if (!player) return;
    player.pause();
    player.seek(player.frame + delta);
    this.#host.sound("cursor");
  }

  #seekTo(x: number) {
    const player = this.#player;
    if (!player) return;
    const k = Math.max(0, Math.min(1, (x - SCRUB.x - 3) / (SCRUB.w - 6)));
    player.seek(k * (player.frameCount - 1));
  }

  controls(): Control[] {
    const host = this.#host;
    const player = this.#player;
    const detail = this.#detail;
    const caps = host.source.capabilities;
    const creator = this.#item.creator;
    const out: Control[] = [
      {
        id: "creator", label: `Creator: ${creator.name}`, rect: CREATOR,
        run: () => host.push(new CreatorPage(creator)),
        draw: (c, look) => this.#drawCreator(c, look.pressed, look.focused),
      },
      {
        id: "scrub", label: player ? `Frame ${player.frame + 1} of ${player.frameCount}` : "Frames", rect: SCRUB,
        disabled: !player,
        run: () => this.#toggle(),
        drag: (x, _y, phase) => {
          if (!player) return;
          if (phase === "down") {
            this.#wasPlaying = player.playing;
            player.pause();
          }
          if (x >= 0) this.#seekTo(x);
          if (phase === "up" && this.#wasPlaying) player.play();
        },
        draw: (c, look) => this.#drawScrub(c, look.focused),
      },
      {
        id: "play", label: player?.playing ? "Pause" : "Play", rect: PLAY, disabled: !player, run: () => this.#toggle(),
        draw: (c, look) => bigTile(c, PLAY, player?.playing ? "Pause" : "Play", { ...look, disabled: !player }, (c, x, y, ink) => (player?.playing ? iconPause : iconPlay)(c, x, y, ink)),
      },
      {
        id: "loop", label: player?.loop ? "Loop on" : "Loop off", short: "Loop", icon: iconLoop, current: !!player?.loop,
        rect: LOOP, disabled: !player,
        run: () => {
          if (!player) return;
          player.loop = !player.loop;
          host.sound(player.loop ? "select" : "back");
        },
      },
      { id: "start", label: "Back to the first frame", short: "First", icon: iconStart, rect: FIRST, disabled: !player, run: () => { player?.seek(0); host.sound("cursor"); } },
    ];
    if (caps.star) {
      const stars = this.#item.stars;
      out.push({
        id: "star", label: `Give a star${stars !== undefined ? ` (${stars})` : ""}`, rect: STAR, run: () => this.#star(),
        drag: (_x, _y, phase) => this.#starDrag(phase),
        draw: (c, look) => this.#drawStar(c, look.pressed || this.#holdAt !== undefined),
      });
    }
    if (caps.favorite) {
      const on = !!detail?.favorited;
      out.push({
        id: "favorite", label: on ? "Remove from favourites" : "Add to favourites", current: on, rect: HEART,
        disabled: this.#busy.has("favorite") || (host.source.signedIn && !detail), run: () => this.#favorite(),
        draw: (c, look) => {
          panel(c, HEART.x, HEART.y + (look.pressed ? 1 : 0), HEART.w, HEART.h, 3, on ? mix(color.heart, "#ffffff", 0.8) : color.card, look.focused ? color.accentDark : color.edge);
          iconHeart(c, HEART.x + 8, HEART.y + 6 + (look.pressed ? 1 : 0), color.ink, on);
        },
      });
    }
    out.push({
      id: "open", label: `Open on ${host.source.name}`, rect: OPEN,
      run: () => host.openExternal(detail?.webUrl ?? host.source.flipnoteUrl(this.#summary.id)),
      draw: (c, look) => {
        panel(c, OPEN.x, OPEN.y + (look.pressed ? 1 : 0), OPEN.w, OPEN.h, 2, look.pressed ? color.shade : color.card, color.edge);
        iconLink(c, OPEN.x + 4, OPEN.y + 3 + (look.pressed ? 1 : 0), color.muted);
      },
    });
    const TALK: Rect = { ...TALK_AT, y: this.#moreLine() ? 116 : 122 };
    if (detail?.commentsEnabled ?? true) {
      out.push({
        id: "talk", label: this.#latest ? `Latest comment, ${this.#latest.author.name}: ${this.#latest.memo ? "a drawn comment" : this.#latest.text}` : "Comments",
        rect: TALK, run: () => host.push(new CommentsPage(this.#item, detail?.commentsEnabled ?? true)),
        draw: (c, look) => this.#drawTalk(c, TALK, look.pressed, look.focused),
      });
    }
    const comments = this.#item.comments;
    let second: BarItem = {
      id: "comments", label: `Comments${comments !== undefined ? ` (${comments})` : ""}`, short: "Comments",
      run: () => host.push(new CommentsPage(this.#item, detail?.commentsEnabled ?? true)),
    };
    if (this.#fileError && this.#fileError !== "format" && !needsSignIn(this.#fileError) && this.#fileError.kind !== "missing") {
      second = { id: "retry", label: "Try again", run: () => this.#retry() };
    } else if (needsSignIn(this.#fileError === "format" ? undefined : this.#fileError)) {
      second = { id: "signin", label: "Sign in", run: () => host.push(new AccountPage()) };
    }
    out.push(...barControls([
      backItem(host),
      second,
      { id: "studio", label: "Studio: would you remix this?", short: "Studio", run: () => host.push(new StudioPage(this.#item)) },
    ]));
    return out;
  }

  button(b: Button, down: boolean) {
    if (!down) return false;
    if (b === "START") {
      this.#toggle();
      return true;
    }
    if (b === "L" || b === "R") {
      this.#step(b === "L" ? -1 : 1);
      return true;
    }
    return false;
  }

  tick() {
    if (this.#holdAt !== undefined) {
      const due = Math.floor((this.#host.time - this.#holdAt - HOLD_MS) / STEP_MS) + 1;
      while (this.#held < due && this.#given < MAX_STARS) {
        this.#held++;
        this.#star(true);
      }
    }
    const player = this.#player;
    const playing = !!player?.tick();
    const toast = !!this.#toast && this.#host.time < this.#toast.until + 50;
    if (this.#toast && this.#host.time > this.#toast.until) this.#toast = undefined;
    const pop = this.#host.time - this.#starPop < 520 || this.#holdAt !== undefined || (!!this.#burst && this.#host.time < this.#burst.until + 50);
    const loading = !player && !this.#fileError;
    return {
      top: playing || loading,
      bottom: playing || toast || pop || loading,
    };
  }

  status() {
    if (this.#toast) return this.#toast.text;
    if (this.#fileError) {
      if (this.#fileError === "format") return "This file can't be played.";
      const { title, body } = this.#fileNotice(this.#fileError);
      return `${title}. ${body}`;
    }
    if (!this.#player) return "Loading";
    return this.#player.playing ? "Playing" : `Paused, frame ${this.#player.frame + 1} of ${this.#player.frameCount}`;
  }

  /** A refused file is usually the creator's download setting, which Flipbook respects. */
  #fileNotice(error: FlipbookError) {
    const source = this.#host.source.name;
    return error.kind === "forbidden"
      ? { title: "Can't play here", body: `This flipbook can't be played outside ${source}, perhaps because of its creator's settings. Open it on ${source} to watch.` }
      : failureNotice(error, "this flipbook", source);
  }

  // ---- drawing ------------------------------------------------------------------------

  drawTop(c: C) {
    const player = this.#player;
    if (player) {
      player.draw(c);
      return;
    }
    // The creator's preview, scaled to fill the screen, holds the place while the file loads.
    c.fillStyle = color.paper;
    c.fillRect(0, 0, SCREEN_W, SCREEN_H);
    const entry = this.#host.images.get(`thumb:${this.#summary.id}`, (signal) => this.#host.source.thumbnail(this.#summary.id, signal), performance.now());
    if (entry.state === "ready" && entry.bitmap) drawFit(c, entry.bitmap, 0, 0, SCREEN_W, SCREEN_H);
    if (this.#fileError) {
      const notice = this.#fileError === "format"
        ? { title: "Can't play this file", body: "The animation file isn't in a format Flipbook can play." }
        : this.#fileNotice(this.#fileError);
      noteCard(c, { x: 24, y: 40, w: 208, h: 100 }, notice, this.#fileError !== "format" && needsSignIn(this.#fileError) ? "lock" : "torn");
      return;
    }
    panel(c, 96, 150, 64, 30, 4, color.card, color.edge);
    riffle(c, 128, 162, this.#host.time);
  }

  drawBottom(c: C) {
    paper(c);
    const player = this.#player;
    const item = this.#item;
    // Title, then its facts in grey; the frame count and the way out at the right.
    const count = player ? `${player.frame + 1}/${player.frameCount}` : "";
    const right = OPEN.x - 6 - measure(count);
    const title = fitLabel(item.title || "Untitled", Math.min(110, right - 12));
    drawBold(c, title, 8, 2, color.ink);
    const facts = [item.views !== undefined ? `${compactNumber(item.views)} views` : "", shortDate(item.createdAt)].filter(Boolean).join(" · ");
    const fx = 8 + measure(title) + 8;
    if (facts && fx < right - 20) drawText(c, fitLabel(facts, right - fx - 4), fx, 2, color.muted);
    if (count) drawText(c, count, right, 2, color.muted);
    const detail = this.#detail;
    const more = this.#moreLine();
    if (more) drawText(c, fitLabel(more, 240), 8, 148, color.muted);
    else if (this.#detailError && !detail) drawText(c, "More details couldn't load.", 8, 148, color.muted);
    if (detail && !detail.commentsEnabled) drawText(c, "Comments are off.", 8, 116, color.muted);
    if (this.#toast) {
      panel(c, 8, 148, 240, 16, 2, color.ink);
      drawText(c, fitLabel(this.#toast.text, 230), 12, 150, "#ffffff");
    }
  }

  /** The newest comment, cut to a line: tap for all of them. */
  /** The line under the controls: the channel, or the description. */
  #moreLine() {
    const detail = this.#detail;
    return detail?.channel ? `Channel: ${detail.channel.title}` : detail?.description ?? "";
  }

  #drawTalk(c: C, r: Rect, pressed: boolean, focused: boolean) {
    const y = r.y + (pressed ? 1 : 0);
    panel(c, r.x, y, r.w, r.h, 3, focused ? color.accentSoft : color.card, focused ? color.accentDark : color.edge);
    const latest = this.#latest;
    const n = this.#item.comments;
    const tail = `Talk${n !== undefined ? ` ${n}` : ""} ►`;
    drawText(c, tail, r.x + r.w - 6 - measure(tail), y + 6, color.accentDark);
    if (!latest) {
      drawText(c, n === 0 ? "No comments yet. Say something nice." : "Comments", r.x + 8, y + 6, color.muted);
      return;
    }
    panel(c, r.x + 4, y + 4, 16, 16, 1, color.paper, color.edge);
    const avatar = this.#host.images.get(`avatar:${latest.author.id}`, (signal) => this.#host.source.avatar(latest.author.id, signal), performance.now());
    if (avatar.state === "ready" && avatar.bitmap) drawFit(c, avatar.bitmap, r.x + 5, y + 5, 14, 14);
    else drawText(c, (latest.author.name[0] ?? "?").toUpperCase(), r.x + 9, y + 6, color.muted);
    const text = latest.memo ? "✿ drew a comment" : latest.text.replace(/\s+/g, " ");
    drawText(c, fitLabel(`${latest.author.name}: ${text}`, r.w - 40 - measure(tail)), r.x + 26, y + 6, color.ink);
  }

  #drawCreator(c: C, pressed: boolean, focused: boolean) {
    const r = CREATOR, y = r.y + (pressed ? 1 : 0);
    const creator = this.#item.creator;
    panel(c, r.x, y, r.w, r.h, 3, focused ? color.accentSoft : color.card, focused ? color.accentDark : color.edge);
    const avatar = this.#host.images.get(`avatar:${creator.id}`, (signal) => this.#host.source.avatar(creator.id, signal), performance.now());
    panel(c, r.x + 2, y + 2, 16, 16, 1, color.paper, color.edge);
    if (avatar.state === "ready" && avatar.bitmap) drawFit(c, avatar.bitmap, r.x + 3, y + 3, 14, 14);
    else drawText(c, (creator.name[0] ?? "?").toUpperCase(), r.x + 7, y + 4, color.muted);
    drawBold(c, fitLabel(creator.name, r.w - 40), r.x + 24, y + 4, color.accentDark);
    drawText(c, "►", r.x + r.w - 12, y + 4, color.muted);
  }

  /** The star: the page's main action, big, with the running count. */
  #drawStar(c: C, pressed: boolean) {
    const r = STAR, down = pressed ? 3 : 0;
    const edge = mix(color.star, "#000000", 0.35);
    if (!pressed) rrectFill(c, r.x, r.y + 3, r.w, r.h, 5, edge);
    panel(c, r.x, r.y + down, r.w, r.h, 5, color.star, edge);
    drawTextScaled(c, "★", r.x + 8, r.y + down + 9, "#ffffff", 2);
    const stars = this.#item.stars;
    const label = stars !== undefined ? compactNumber(stars) : "Star";
    drawTextScaled(c, label, r.x + 36, r.y + down + 9, "#ffffff", 2);
    const pop = (this.#host.time - this.#starPop) / 500;
    // Inside the star tile: each +1 rises from its foot, and a held run ends with a +n tag.
    const sink = this.#holdAt !== undefined ? 3 : 0;
    if (pop >= 0 && pop < 1) drawBold(c, "+1", STAR.x + STAR.w - 20, Math.round(STAR.y + sink + 30 - pop * 26), "#ffffff");
    if (this.#burst && this.#host.time < this.#burst.until) {
      const label = `+${this.#burst.n}`;
      const w = measure(label) + 8;
      panel(c, STAR.x + STAR.w - w - 3, STAR.y + 3, w, 13, 3, color.ink);
      drawBold(c, label, STAR.x + STAR.w - w + 1, STAR.y + 3, "#ffffff");
    }
  }

  #drawScrub(c: C, focused: boolean) {
    const r = SCRUB;
    const player = this.#player;
    panel(c, r.x, r.y + 2, r.w, r.h, 2, color.shade);
    panel(c, r.x, r.y, r.w, r.h, 2, color.card, focused ? color.accentDark : color.edge);
    const inner = { x: r.x + 3, y: r.y + 3, w: r.w - 6, h: r.h - 6 };
    c.fillStyle = color.paper;
    c.fillRect(inner.x, inner.y, inner.w, inner.h);
    if (!player) return;
    const frames = player.frameCount;
    // Page edges: one tick per frame when they fit, otherwise one per 10.
    const every = frames <= inner.w / 3 ? 1 : Math.ceil(frames / (inner.w / 3) / 10) * 10;
    c.fillStyle = color.rule;
    for (let f = 0; f < frames; f += every) c.fillRect(inner.x + Math.round(f / Math.max(1, frames - 1) * (inner.w - 1)), inner.y, 1, inner.h);
    const x = inner.x + Math.round(player.frame / Math.max(1, frames - 1) * (inner.w - 1));
    c.fillStyle = color.accentSoft;
    c.fillRect(inner.x, inner.y, x - inner.x, inner.h);
    c.fillStyle = color.accentDark;
    c.fillRect(x - 1, r.y + 1, 3, r.h - 2);
  }
}
