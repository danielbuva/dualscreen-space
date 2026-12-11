import { SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel, panel } from "../../../os/ui/draw";
import { drawText, measure } from "../../../screens/font";
import { failureOf, isAbort, type Account, type Creator, type FlipbookError } from "../api/types";
import { failureNotice, failureSentence } from "../collection";
import type { Control, Host, Page } from "../host";
import { backItem, barControls } from "./common";
import { color, drawLines, header, iconLink, noteCard, paper, riffle, rifflePhase, wrapLines } from "../theme";
import { bigTile } from "./extras";
import { CreatorPage } from "./creator";
import { loadTextEntry } from "../pageLoaders";
import { drawFit } from "../images";

const CONFIRM_MS = 3000;
const MINE = { x: 48, y: 44, w: 160, h: 48 };

/** Sign in with a one-time code from the provider, see the account, sign out. */
export class AccountPage implements Page {
  lastFocus?: string;
  #host!: Host;
  #reason?: string;
  #account?: Account;
  #error?: FlipbookError;
  #controller = new AbortController();
  #confirmUntil = -Infinity;
  #rifflePose = -1;

  constructor(reason?: string) {
    this.#reason = reason;
  }

  get title() {
    return this.#signedIn ? "Your account" : "Sign in";
  }

  get defaultFocus() {
    return this.#signedIn ? "mine" : "code";
  }

  get #signedIn() {
    return this.#host?.source.signedIn ?? false;
  }

  enter(host: Host) {
    this.#host = host;
    if (host.source.signedIn) void this.#load();
  }

  resume() {
    if (this.#host.source.signedIn && !this.#account) void this.#load();
  }

  leave() {
    this.#controller.abort();
  }

  #profile?: Creator;

  async #load() {
    const signal = AbortSignal.any([this.#controller.signal, this.#host.signal]);
    try {
      this.#account = await this.#host.source.account(signal);
      this.#error = undefined;
    } catch (error) {
      if (!isAbort(error)) this.#error = failureOf(error);
    }
    this.#host.invalidate(true, true);
    // Your own profile numbers, as on any creator's card; the card waits without them.
    const id = this.#account?.id;
    if (id) {
      this.#profile = await this.#host.source.creator(id, signal).catch(() => undefined);
      this.#host.invalidate(true, false);
    }
  }

  #enterCode() {
    const source = this.#host.source;
    this.#host.pushLazy(loadTextEntry, ({ TextEntryPage }) => new TextEntryPage({
      title: "Login code",
      label: "One-time login code",
      hint: `Type the code from ${source.name} Settings, like RM-ABCD-EFGH-JKLM. It works once, for 10 minutes.`,
      maxLength: 17,
      upper: true,
      confirm: "Sign in",
      ready: (value) => Boolean(this.#host.source.normalizeSignInCode(value)),
      submit: async (value, signal, host) => {
        if (!host.source.normalizeSignInCode(value)) throw new Error("format");
        this.#account = await host.source.signIn(value, signal);
        this.#error = undefined;
        host.sound("join");
        host.pop();
        // Back on the page that asked, which reloads what needed an account.
        host.pop();
        host.notice(`Signed in as ${this.#account.name}`);
      },
      explain: (error) => {
        if (error instanceof Error && error.message === "format") return `That doesn't look like a login code. ${this.#host.source.signInCodeHint}`;
        const failure = failureOf(error);
        if (failure.kind === "expired" || failure.kind === "signin" || failure.kind === "invalid") {
          return "That code didn't work. Codes work once and expire after 10 minutes. Make a new one and try again.";
        }
        return failureNotice(failure, "your account", source.name).body;
      },
    }));
  }

  #signOut() {
    const host = this.#host;
    if (host.time > this.#confirmUntil) {
      this.#confirmUntil = host.time + CONFIRM_MS;
      host.sound("tap");
      host.announce("Select Sign out again to confirm.");
      host.invalidate(false, true);
      return;
    }
    host.source.signOut();
    this.#account = undefined;
    this.#confirmUntil = -Infinity;
    host.sound("leave");
    // Back where you came from, signed out, with a word to say so.
    host.pop();
    host.notice("Signed out");
    host.focus("watch");
  }

  controls(): Control[] {
    const host = this.#host;
    const source = host.source;
    const back = backItem(host);
    if (!this.#signedIn) {
      const code = { x: 48, y: 52, w: 160, h: 44 };
      const join = { x: 64, y: 108, w: 128, h: 18 };
      return [
        { id: "code", label: "Enter login code", rect: code, warm: loadTextEntry.warm, run: () => this.#enterCode(), draw: (c, look) => bigTile(c, code, "Enter login code", look, undefined, "From your Settings") },
        { id: "join", label: `New to ${source.name}? Join`, short: "New? Join", icon: iconLink, rect: join, run: () => host.openExternal(new URL("/register", source.home).href) },
        ...barControls([back, null, { id: "help", label: `Get a code on ${source.name}`, short: "Get code", icon: iconLink, run: () => host.openExternal(source.signInHelpUrl) }]),
      ];
    }
    const account = this.#account;
    const me = account?.id ? { id: account.id, name: account.name } : undefined;
    const confirming = host.time <= this.#confirmUntil;
    const controls: (Control | undefined)[] = [
      {
        id: "mine", label: "My flipbooks and favourites", short: "My flipbooks", rect: MINE, disabled: !me, run: () => me && host.push(new CreatorPage(me)),
        draw: (c, look) => bigTile(c, MINE, "My flipbooks", { ...look, disabled: !me }, undefined, "and favourites"),
      },
      account?.unread
        ? { id: "notifications", label: `${account.unread} notification${account.unread === 1 ? "" : "s"} on ${source.name}`, short: `${account.unread} notification${account.unread === 1 ? "" : "s"}`, icon: iconLink, rect: { x: 64, y: 110, w: 128, h: 20 }, run: () => host.openExternal(source.home) }
        : undefined,
      ...barControls([
        back,
        { id: "signout", label: confirming ? "Select again to sign out" : "Sign out", short: confirming ? "Sure?" : "Sign out", run: () => this.#signOut() },
        { id: "site", label: `Open ${source.name}`, short: source.name, icon: iconLink, run: () => host.openExternal(source.home) },
      ]),
    ];
    return controls.filter((control): control is Control => control !== undefined);
  }

  tick() {
    const time = this.#host.time;
    const expired = this.#confirmUntil !== -Infinity && time > this.#confirmUntil;
    if (expired) this.#confirmUntil = -Infinity;
    const loading = this.#signedIn && !this.#account && !this.#error;
    const top = loading && rifflePhase(time) !== this.#rifflePose;
    if (top || expired) return { top, bottom: expired };
  }

  status() {
    if (this.#error) return failureSentence(this.#error, "your account", this.#host.source.name);
    return this.#signedIn ? `Signed in${this.#account ? ` as ${this.#account.name}` : ""}` : this.#reason ?? "Signed out";
  }

  drawTop(c: CanvasRenderingContext2D) {
    paper(c, true);
    const source = this.#host.source;
    header(c, this.#signedIn ? "Your account" : "Sign in", source.name);
    if (!this.#signedIn) {
      let y = 24;
      if (this.#reason) {
        drawBold(c, fitLabel(this.#reason, SCREEN_W - 40), 28, y, color.accentDark);
        y += 18;
      }
      for (const [n, line] of [["1", `Open Settings on ${source.name}.`], ["2", "Make a login code."], ["3", "Enter it below."]] as const) {
        panel(c, 28, y + 4, 16, 16, 8, color.accent);
        drawBold(c, n, 33, y + 6, "#ffffff");
        drawText(c, fitLabel(line, 180), 52, y + 6, color.ink);
        y += 26;
      }
      drawLines(c, wrapLines(`Codes work for 10 minutes. Your sign-in stays in this browser for up to 30 days and is used only for your own actions. Flipbook is unofficial and isn't affiliated with ${source.name}.`, 212), 28, y + 6, color.muted, 5);
      return;
    }
    const account = this.#account;
    if (this.#error && !account) {
      noteCard(c, { x: 28, y: 40, w: 200, h: 100 }, failureNotice(this.#error, "your account", source.name), "torn");
      return;
    }
    if (!account) {
      this.#rifflePose = rifflePhase(this.#host.time);
      riffle(c, 128, 90, this.#host.time);
      return;
    }
    // The same profile card as a creator's page, because it is yours.
    panel(c, 30, 28, 68, 68, 2, color.shade);
    panel(c, 28, 26, 68, 68, 2, color.card, color.edge);
    const avatar = account.id ? this.#host.images.get(`avatar:${account.id}`, (signal) => source.avatar(account.id, signal), performance.now()) : undefined;
    if (avatar?.state === "ready" && avatar.bitmap) drawFit(c, avatar.bitmap, 30, 28, 64, 64);
    else {
      c.fillStyle = color.rule;
      c.fillRect(54, 44, 16, 16);
      c.fillRect(46, 66, 32, 18);
    }
    drawBold(c, fitLabel(account.name, SCREEN_W - 116), 106, 28, color.ink);
    drawText(c, "That's you", 106, 42, color.muted);
    let y = 58;
    const profile = this.#profile;
    for (const [value, label] of [[profile?.flipnotes, "flipbooks"], [profile?.followers, "followers"], [profile?.following, "following"]] as const) {
      if (value === undefined) continue;
      drawText(c, `${value} ${label}`, 106, y, color.ink);
      y += 13;
    }
    const stars = Object.values(account.stars).reduce((a, b) => a + b, 0);
    drawText(c, `★ ${stars} star${stars === 1 ? "" : "s"} to give`, 106, Math.max(y + 2, 72), color.accentDark);
    drawLines(c, wrapLines(`Signed in on ${source.name}. Your flipbooks and favourites are on the touch screen.`, 200), 28, 122, color.muted, 3);
  }

  drawBottom(c: CanvasRenderingContext2D) {
    paper(c);
    const source = this.#host.source;
    if (!this.#signedIn) {
      drawBold(c, `Sign in with ${source.name}`, 8, 4, color.ink);
      return;
    }
    drawBold(c, "Your shelf", 8, 4, color.ink);
    drawText(c, "To post flipbooks, use the site.", 128 - measure("To post flipbooks, use the site.") / 2, 140, color.muted);
  }
}
