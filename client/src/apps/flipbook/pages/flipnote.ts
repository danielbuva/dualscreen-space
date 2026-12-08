import { SCREEN_H, SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel, panel } from "../../../os/ui/draw";
import type { Button } from "../../../os/types";
import type { Rect } from "../../../os/ui/nav";
import { drawText, measure } from "../../../screens/font";
import { failureOf, isAbort, type FlipbookError, type FlipnoteDetail, type FlipnoteSummary } from "../api/types";
import { failureNotice, needsSignIn } from "../collection";
import type { Control, Host, Page } from "../host";
import { drawFit } from "../images";
import { FlipnotePlayer } from "../player";
import {
  color, drawLines, header, iconHeart, iconLink, iconLoop, iconPause, iconPlay, iconStar, iconStart, noteCard, paper, riffle, shortDate,
  wrapLines,
} from "../theme";
import { AccountPage } from "./account";
import { CommentsPage } from "./comments";
import { CreatorPage } from "./creator";

type C = CanvasRenderingContext2D;

const SCRUB: Rect = { x: 8, y: 44, w: 240, h: 22 };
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
  #info = false;
  #toast?: Toast;
  #starPop = -Infinity;
  #busy = new Set<string>();
  #wasPlaying = false;
  /** Another page covers this one; a load finishing now must not start sound. */
  #covered = false;

  constructor(summary: FlipnoteSummary) {
    this.#summary = summary;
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
      if (this.#covered) return;
      this.#player.play();
      this.#host.announce("Playing");
    }, (error: unknown) => {
      if (!isAbort(error)) {
        this.#fileError = failureOf(error);
        this.#host.sound("error");
      }
    }).finally(() => this.#host.invalidate(true, true));
    await Promise.all([detail, file]);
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

  #star() {
    if (this.#needsAccount("give stars")) return;
    const color = this.#host.source.capabilities.starColors[0];
    void this.#act("star", (signal) => this.#host.source.giveStar(this.#summary.id, color, signal), () => {
      const item = this.#detail ?? this.#summary;
      if (item.stars !== undefined) item.stars++;
      this.#starPop = this.#host.time;
      this.#host.sound("send");
      this.#say("You gave a star.");
    });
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
    const k = Math.max(0, Math.min(1, (x - SCRUB.x - 4) / (SCRUB.w - 8)));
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
        id: "creator", label: `Creator: ${creator.name}`, rect: { x: 8, y: 18, w: 240, h: 20 },
        run: () => host.push(new CreatorPage(creator)),
        draw: (c, look) => {
          const y = 18 + (look.pressed ? 1 : 0);
          panel(c, 8, 18, 240, 20, 2, look.focused ? color.accentSoft : color.paper, look.focused ? color.accentDark : color.paper);
          drawText(c, "by", 12, y + 4, color.muted);
          drawBold(c, fitLabel(creator.name, 196), 12 + measure("by "), y + 4, color.accentDark);
          drawText(c, "►", 236, y + 4, color.muted);
        },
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
      { id: "start", label: "Back to the first frame", short: "", icon: iconStart, rect: { x: 8, y: 74, w: 40, h: 26 }, disabled: !player, run: () => { player?.seek(0); host.sound("cursor"); } },
      {
        id: "play", label: player?.playing ? "Pause" : "Play", icon: player?.playing ? iconPause : iconPlay, kind: "primary",
        rect: { x: 54, y: 74, w: 96, h: 26 }, disabled: !player, run: () => this.#toggle(),
      },
      {
        id: "loop", label: player?.loop ? "Loop on" : "Loop off", short: "Loop", icon: iconLoop, current: !!player?.loop,
        rect: { x: 156, y: 74, w: 52, h: 26 }, disabled: !player,
        run: () => {
          if (!player) return;
          player.loop = !player.loop;
          host.sound(player.loop ? "select" : "back");
        },
      },
      { id: "info", label: this.#info ? "Show animation" : "Show details", short: "Info", current: this.#info, rect: { x: 214, y: 74, w: 34, h: 26 }, run: () => this.#toggleInfo() },
    ];
    if (caps.star) {
      out.push({
        id: "star", label: `Give a star${this.#item.stars !== undefined ? ` (${this.#item.stars})` : ""}`,
        short: this.#item.stars !== undefined ? String(this.#item.stars) : "Star", icon: iconStar,
        rect: { x: 8, y: 110, w: 76, h: 26 }, disabled: this.#busy.has("star"), run: () => this.#star(),
      });
    }
    if (caps.favorite) {
      const on = !!detail?.favorited;
      out.push({
        id: "favorite", label: on ? "Remove from favourites" : "Add to favourites", short: on ? "Saved" : "Save",
        icon: (c, x, y, ink) => iconHeart(c, x, y, ink, on), current: on,
        rect: { x: 90, y: 110, w: 76, h: 26 }, disabled: this.#busy.has("favorite") || (host.source.signedIn && !detail), run: () => this.#favorite(),
      });
    }
    const comments = this.#item.comments;
    out.push({
      id: "comments", label: `Comments${comments !== undefined ? ` (${comments})` : ""}`, short: comments !== undefined ? `Talk ${comments}` : "Comments",
      rect: { x: 172, y: 110, w: 76, h: 26 },
      run: () => host.push(new CommentsPage(this.#item, detail?.commentsEnabled ?? true)),
    });
    if (this.#fileError && this.#fileError !== "format" && !needsSignIn(this.#fileError) && this.#fileError.kind !== "missing") {
      out.push({ id: "retry", label: "Try again", kind: "primary", rect: { x: 8, y: 160, w: 76, h: 26 }, run: () => this.#retry() });
    } else if (needsSignIn(this.#fileError === "format" ? undefined : this.#fileError)) {
      out.push({ id: "signin", label: "Sign in", kind: "primary", rect: { x: 8, y: 160, w: 76, h: 26 }, run: () => host.push(new AccountPage()) });
    } else {
      out.push({ id: "back", label: "Back", rect: { x: 8, y: 160, w: 56, h: 26 }, run: () => { host.sound("back"); host.pop(); } });
    }
    out.push({
      id: "open", label: `Open on ${host.source.name}`, icon: iconLink, rect: { x: 124, y: 160, w: 124, h: 26 },
      run: () => host.openExternal(detail?.webUrl ?? host.source.flipnoteUrl(this.#summary.id)),
    });
    return out;
  }

  #toggleInfo() {
    this.#info = !this.#info;
    this.#player?.invalidate();
    this.#host.sound(this.#info ? "open" : "close");
  }

  button(b: Button, down: boolean) {
    if (!down) return false;
    if (b === "START") {
      this.#toggle();
      return true;
    }
    if (b === "X") {
      this.#toggleInfo();
      return true;
    }
    if (b === "L" || b === "R") {
      this.#step(b === "L" ? -1 : 1);
      return true;
    }
    return false;
  }

  tick() {
    const player = this.#player;
    const playing = !!player?.tick();
    const toast = !!this.#toast && this.#host.time < this.#toast.until + 50;
    if (this.#toast && this.#host.time > this.#toast.until) this.#toast = undefined;
    const pop = this.#host.time - this.#starPop < 700;
    const loading = !player && !this.#fileError;
    return {
      top: (playing && !this.#info) || loading,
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
    if (this.#info) return this.#drawInfo(c);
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

  #drawInfo(c: C) {
    const item = this.#item;
    paper(c, true);
    header(c, "Details", this.#host.source.name);
    let y = drawLines(c, wrapLines(item.title || "Untitled", 220), 28, 22, color.ink, 2);
    drawText(c, "by", 28, y, color.muted);
    drawBold(c, fitLabel(item.creator.name, 180), 28 + measure("by "), y, color.accentDark);
    y += 16;
    const detail = this.#detail;
    if (detail?.description) y = drawLines(c, wrapLines(detail.description, 220), 28, y, color.ink, 5) + 4;
    const facts = [
      item.stars !== undefined ? `★ ${item.stars}` : "",
      item.views !== undefined ? `${item.views} views` : "",
      detail?.downloads !== undefined ? `${detail.downloads} downloads` : "",
    ].filter(Boolean).join("   ");
    if (facts) {
      drawText(c, facts, 28, y, color.ink);
      y += 14;
    }
    const when = shortDate(item.createdAt);
    if (when) {
      drawText(c, `Posted ${when}`, 28, y, color.muted);
      y += 14;
    }
    if (detail?.channel) drawText(c, fitLabel(`Channel: ${detail.channel.title}`, 220), 28, y, color.muted);
    if (detail && !detail.commentsEnabled) drawText(c, "Comments are off.", 28, Math.min(y + 14, 160), color.muted);
    if (this.#detailError && !detail) drawText(c, "More details couldn't load.", 28, 160, color.muted);
    // Attribution and the way back to the original.
    c.fillStyle = color.rule;
    c.fillRect(0, 174, SCREEN_W, 1);
    const url = (detail?.webUrl ?? this.#host.source.flipnoteUrl(item.id)).replace(/^https:\/\//, "");
    drawText(c, fitLabel(url, SCREEN_W - 16), 8, 177, color.muted);
  }

  drawBottom(c: C) {
    paper(c);
    drawBold(c, fitLabel(this.#item.title || "Untitled", 240), 8, 3, color.ink);
    if (this.#toast) {
      panel(c, 8, 140, 240, 16, 2, color.ink);
      drawText(c, fitLabel(this.#toast.text, 230), 12, 142, "#ffffff");
    }
    const pop = (this.#host.time - this.#starPop) / 700;
    if (pop >= 0 && pop < 1) {
      // The star floats up from the button.
      const y = Math.round(106 - pop * 22);
      drawText(c, "★", 40, y, color.star);
    }
  }

  #drawScrub(c: C, focused: boolean) {
    const r = SCRUB;
    const player = this.#player;
    panel(c, r.x, r.y + 2, r.w, r.h, 2, color.shade);
    panel(c, r.x, r.y, r.w, r.h, 2, color.card, focused ? color.accentDark : color.edge);
    const inner = { x: r.x + 4, y: r.y + 4, w: r.w - 8, h: r.h - 8 };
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
    const label = `${player.frame + 1}/${frames}`;
    const lx = x + 6 + measure(label) < r.x + r.w - 4 ? x + 6 : x - 6 - measure(label);
    c.fillStyle = color.card;
    c.fillRect(lx - 1, inner.y, measure(label) + 2, inner.h);
    drawText(c, label, lx, r.y + 5, color.ink);
  }
}
