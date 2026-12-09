import { SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel } from "../../../os/ui/draw";
import { drawText } from "../../../screens/font";
import { failureOf, isAbort, type Account, type FlipbookError } from "../api/types";
import { failureNotice, failureSentence } from "../collection";
import type { Control, Host, Page } from "../host";
import { color, drawLines, header, iconLink, noteCard, paper, riffle, wrapLines } from "../theme";
import { CreatorPage } from "./creator";
import { TextEntryPage } from "./textEntry";

const CONFIRM_MS = 3000;

/** Sign in with a one-time code from the provider, see the account, sign out. */
export class AccountPage implements Page {
  lastFocus?: string;
  #host!: Host;
  #reason?: string;
  #account?: Account;
  #error?: FlipbookError;
  #controller = new AbortController();
  #confirmUntil = -Infinity;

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

  async #load() {
    const signal = AbortSignal.any([this.#controller.signal, this.#host.signal]);
    try {
      this.#account = await this.#host.source.account(signal);
      this.#error = undefined;
    } catch (error) {
      if (!isAbort(error)) this.#error = failureOf(error);
    }
    this.#host.invalidate(true, true);
  }

  #enterCode() {
    const source = this.#host.source;
    this.#host.push(new TextEntryPage({
      title: "Login code",
      label: "One-time login code",
      hint: `Type the code from ${source.name} Settings, like RM-ABCD-EFGH-JKLM. It works once, for 10 minutes.`,
      maxLength: 17,
      upper: true,
      confirm: "Sign in",
      submit: async (value, signal, host) => {
        if (!host.source.normalizeSignInCode(value)) throw new Error("format");
        this.#account = await host.source.signIn(value, signal);
        this.#error = undefined;
        host.sound("join");
        host.announce(`Signed in as ${this.#account.name}.`);
        host.pop();
        // Back on the page that asked, which reloads what needed an account.
        host.pop();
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
      return;
    }
    host.source.signOut();
    this.#account = undefined;
    this.#confirmUntil = -Infinity;
    host.sound("leave");
    host.announce("Signed out.");
    host.focus("code");
  }

  controls(): Control[] {
    const host = this.#host;
    const source = host.source;
    const back: Control = { id: "back", label: "Back", rect: { x: 8, y: 160, w: 64, h: 26 }, run: () => { host.sound("back"); host.pop(); } };
    if (!this.#signedIn) {
      return [
        { id: "help", label: `Get a code on ${source.name}`, icon: iconLink, rect: { x: 24, y: 48, w: 208, h: 26 }, run: () => host.openExternal(source.signInHelpUrl) },
        { id: "code", label: "Enter login code", kind: "primary", rect: { x: 24, y: 106, w: 208, h: 26 }, run: () => this.#enterCode() },
        { id: "join", label: `New to ${source.name}?`, icon: iconLink, rect: { x: 120, y: 160, w: 128, h: 26 }, run: () => host.openExternal(new URL("/register", source.home).href) },
        back,
      ];
    }
    const account = this.#account;
    const me = account?.id ? { id: account.id, name: account.name } : undefined;
    const confirming = host.time <= this.#confirmUntil;
    return [
      { id: "mine", label: "My flipbooks and favourites", short: "My flipbooks", rect: { x: 24, y: 50, w: 208, h: 26 }, disabled: !me, run: () => me && host.push(new CreatorPage(me)) },
      { id: "site", label: `Open ${source.name}`, icon: iconLink, rect: { x: 24, y: 86, w: 208, h: 26 }, run: () => host.openExternal(source.home) },
      {
        id: "signout", label: confirming ? "Select again to sign out" : "Sign out", kind: confirming ? "primary" : undefined,
        rect: { x: 120, y: 160, w: 128, h: 26 }, run: () => this.#signOut(),
      },
      back,
    ];
  }

  tick() {
    const confirming = this.#host.time <= this.#confirmUntil + 20 && this.#host.time >= this.#confirmUntil - CONFIRM_MS;
    const loading = this.#signedIn && !this.#account && !this.#error;
    return confirming || loading ? { top: loading, bottom: true } : undefined;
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
      y = drawLines(c, wrapLines(
        `Flipbook uses your ${source.name} account. On ${source.name}, open Settings and make a one-time login code, then enter it here.`,
        212), 28, y, color.ink, 6) + 6;
      drawLines(c, wrapLines(
        `Your sign-in stays in this browser for up to 30 days and is used only for your own actions. Flipbook is unofficial and isn't affiliated with ${source.name}.`,
        212), 28, y, color.muted, 5);
      return;
    }
    const account = this.#account;
    if (this.#error && !account) {
      noteCard(c, { x: 28, y: 40, w: 200, h: 100 }, failureNotice(this.#error, "your account", source.name), "torn");
      return;
    }
    if (!account) {
      riffle(c, 128, 90, this.#host.time);
      return;
    }
    drawText(c, "Signed in as", 28, 26, color.muted);
    drawBold(c, fitLabel(account.name, SCREEN_W - 44), 28, 40, color.ink);
    let y = 64;
    const balances = Object.entries(account.stars);
    if (balances.length) {
      drawText(c, "Stars to give", 28, y, color.muted);
      y += 14;
      for (const [name, amount] of balances.slice(0, 4)) {
        drawText(c, `★ ${amount} ${name}`, 36, y, name === "yellow" ? color.ink : color.muted);
        y += 13;
      }
    }
    if (account.unread) drawText(c, `${account.unread} unread notification${account.unread === 1 ? "" : "s"} on ${source.name}`, 28, Math.max(y + 6, 130), color.ink);
  }

  drawBottom(c: CanvasRenderingContext2D) {
    paper(c);
    const source = this.#host.source;
    if (!this.#signedIn) {
      drawBold(c, `Sign in with ${source.name}`, 8, 6, color.ink);
      drawText(c, "1. Make a login code in Settings.", 24, 30, color.muted);
      drawText(c, "2. Enter it here within 10 minutes.", 24, 88, color.muted);
      return;
    }
    drawBold(c, this.#account?.name ?? "Your account", 8, 6, color.ink);
    drawText(c, "To post flipbooks, use the site.", 24, 124, color.muted);
  }
}
