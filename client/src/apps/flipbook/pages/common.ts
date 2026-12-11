import { SCREEN_H, SCREEN_W } from "@dualscreen/shared";
import { fitLabel } from "../../../os/ui/draw";
import type { Rect } from "../../../os/ui/nav";
import { drawText, measure } from "../../../screens/font";
import type { FlipbookError, FlipnoteSummary } from "../api/types";
import { failureNotice, needsSignIn, type Collection } from "../collection";
import type { Control, Host, Page } from "../host";
import { drawFit } from "../images";
import { loadAccount } from "../pageLoaders";
import { BAR, color, header, iconLink, noteCard, paper, riffle, type Notice } from "../theme";

type C = CanvasRenderingContext2D;

/** Error card with its actions, sized so the buttons sit below the text. */
export const CARD: Rect = { x: 12, y: 32, w: 232, h: 82 };
const ACTION_Y = 122;

/** Buttons that resolve a failure: sign in, retry, or open the provider. */
export function recoveryControls(host: Host, error: FlipbookError | undefined, retry: () => void): Control[] {
  if (!error) return [];
  if (needsSignIn(error)) {
    return [{ id: "recover-signin", label: "Sign in", kind: "primary", rect: { x: 72, y: ACTION_Y, w: 112, h: 24 }, warm: loadAccount.warm,
      run: () => host.pushLazy(loadAccount, ({ AccountPage }) => new AccountPage()) }];
  }
  const out: Control[] = [];
  if (error.kind !== "missing" && error.kind !== "forbidden") {
    out.push({ id: "recover-retry", label: "Try again", kind: "primary", rect: { x: 20, y: ACTION_Y, w: 100, h: 24 }, run: retry });
  }
  out.push({
    id: "recover-open", label: `Open ${host.source.name}`, icon: iconLink, rect: { x: out.length ? 136 : 72, y: ACTION_Y, w: out.length ? 100 : 112, h: 24 },
    run: () => host.openExternal(host.source.home),
  });
  return out;
}

/** Draw a collection's state card, using the smaller card when actions are shown. */
export function drawCollectionState<T>(c: C, host: Host, collection: Collection<T>, noun: string) {
  const notice = (error: FlipbookError) => failureNotice(error, noun, host.source.name);
  return collection.drawState(c, notice, host.time, collection.error ? CARD : undefined);
}

export function drawErrorCard(c: C, host: Host, error: FlipbookError, noun: string) {
  noteCard(c, CARD, failureNotice(error, noun, host.source.name), needsSignIn(error) ? "lock" : "torn");
}

/**
 * The top screen for a focused flipnote: its first page fills the screen,
 * as if the pad were open at it. Title and credits are one tap away in Details.
 */
export function drawFlipnotePreview(c: C, host: Host, section: string, item: FlipnoteSummary | undefined, empty: Notice) {
  if (!item) {
    paper(c, true);
    header(c, section, host.source.name);
    noteCard(c, { x: 32, y: 52, w: 192, h: 96 }, empty, "empty");
    return;
  }
  const entry = host.images.get(`thumb:${item.id}`, (signal) => host.source.thumbnail(item.id, signal), performance.now());
  if (entry.state !== "ready" || !entry.bitmap) {
    // Not ready yet: the pad, riffling, rather than a blank white page.
    paper(c, true);
    header(c, section, host.source.name);
    if (entry.state === "missing") noteCard(c, { x: 32, y: 52, w: 192, h: 96 }, { title: item.title || "Untitled", body: "This flipbook has no preview picture." }, "empty");
    else {
      riffle(c, 128, 92, host.time);
      drawText(c, "Riffling through pages…", 128 - measure("Riffling through pages…") / 2, 110, color.muted);
    }
    return;
  }
  c.fillStyle = "#ffffff";
  c.fillRect(0, 0, SCREEN_W, SCREEN_H);
  drawFit(c, entry.bitmap, 0, 0, SCREEN_W, SCREEN_H);
}

/** "A … · L/R Pages · B Back", naming L/R only when there is another page to turn to. */
export function pagedHint(verb: string, pageLabel: string) {
  const more = pageLabel !== "" && pageLabel !== "1/1";
  return `A ${verb}${more ? " · L/R Pages" : ""} · B Back`;
}

/** Muted control hints along the bottom of the top screen. */
export function hint(c: C, text: string) {
  c.fillStyle = color.paper;
  c.fillRect(0, 174, SCREEN_W, 18);
  c.fillStyle = color.rule;
  c.fillRect(0, 174, SCREEN_W, 1);
  drawText(c, fitLabel(text, SCREEN_W - 16), 8, 177, color.muted);
}

export interface BarItem {
  id: string;
  label: string;
  run(): void;
  warm?: Control["warm"];
  short?: string;
  icon?: Control["icon"];
  disabled?: boolean;
}

/**
 * The tab strip along the bottom of the touch screen, always three equal
 * slots: Back (or Cancel), a secondary action, and the page's main action on
 * the right. An empty slot (`null`) stays a blank piece of the strip, so
 * every action keeps its place from page to page.
 */
export const BAR_SLOTS = [{ x: 0, w: 85 }, { x: 85, w: 86 }, { x: 171, w: 85 }] as const;
export function barControls(items: readonly (BarItem | null | undefined)[]): Control[] {
  const out: Control[] = [];
  items.slice(0, 3).forEach((item, i) => {
    if (!item) return;
    const slot = BAR_SLOTS[i];
    out.push({ ...item, kind: "bar", rect: { x: BAR.x + slot.x, y: BAR.y, w: slot.w, h: BAR.h } });
  });
  return out;
}

/** The strip's Back tab: leaves the page, or the app from its front page. */
export function backItem(host: Host, label = "Back"): BarItem {
  return { id: "back", label, run: () => { host.sound("back"); host.pop(); } };
}

/** Slim index tabs along the top of the touch screen, like tabs on a pad's pages. */
export const TAB_Y = 2, TAB_H = 15;
export function tabControls(tabs: BarItem[], current: string, y = TAB_Y): Control[] {
  const widths = tabs.map(({ label, short, icon }) => (short === "" && icon ? 14 : measure(short ?? label) + 10));
  const total = widths.reduce((a, b) => a + b, 0) + 3 * (tabs.length - 1);
  // Leave the top-right corner for the page counter.
  const scale = Math.min(1, 210 / total);
  let x = 4;
  return tabs.map((tab, i) => {
    const w = Math.floor(widths[i] * scale);
    const on = tab.id === current;
    const rect = { x, y, w, h: TAB_H };
    const control: Control = {
      ...tab, kind: "tab", group: "Sections", current: on, rect,
      draw: (c, look) => indexTab(c, rect, tab.short ?? tab.label, on, look.pressed, look.focused, tab.icon, tab.disabled),
    };
    x += w + 3;
    return control;
  });
}

/** One index tab: the current one is joined to the page below it. */
function indexTab(c: C, r: { x: number; y: number; w: number; h: number }, label: string, on: boolean, pressed: boolean, focused: boolean, icon?: Control["icon"], disabled = false) {
  // Pressed reads as chosen at once, before the release switches the shelf.
  const chosen = on || pressed;
  const fill = chosen ? color.accentSoft : color.card;
  const ink = disabled ? color.edge : chosen ? color.accentDark : color.ink;
  c.fillStyle = chosen || focused ? color.accentDark : color.edge;
  c.fillRect(r.x, r.y, r.w, r.h);
  c.fillStyle = fill;
  c.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - (on ? 1 : 2));
  if (focused) {
    c.fillStyle = color.accentDark;
    c.fillRect(r.x, r.y + r.h, r.w, 2);
  }
  if (icon && !label) {
    icon(c, r.x + Math.floor((r.w - 9) / 2), r.y + 3, ink);
    return;
  }
  const text = fitLabel(label, r.w - 4);
  drawText(c, text, r.x + Math.round((r.w - measure(text)) / 2), r.y + 1, ink);
}

/** A magnifier for the Search tab. */
export function iconSearch(c: C, x: number, y: number, ink: string) {
  c.fillStyle = ink;
  c.fillRect(x + 1, y, 4, 1);
  c.fillRect(x + 1, y + 5, 4, 1);
  c.fillRect(x, y + 1, 1, 4);
  c.fillRect(x + 5, y + 1, 1, 4);
  for (let i = 0; i < 3; i++) c.fillRect(x + 5 + i, y + 5 + i, 2, 1);
  return x + 11;
}


export type { Page };
