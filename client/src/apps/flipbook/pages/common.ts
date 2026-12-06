import { SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel, panel } from "../../../os/ui/draw";
import type { Rect } from "../../../os/ui/nav";
import { drawText, measure } from "../../../screens/font";
import type { FlipbookError, FlipnoteSummary } from "../api/types";
import { failureNotice, needsSignIn, type Collection } from "../collection";
import type { Control, Host, Page } from "../host";
import { drawFit } from "../images";
import { color, drawLines, header, iconLink, noteCard, paper, shortDate, stat, wrapLines, type Notice } from "../theme";

type C = CanvasRenderingContext2D;

/** Error card with its actions, sized so the buttons sit below the text. */
export const CARD: Rect = { x: 12, y: 32, w: 232, h: 82 };
const ACTION_Y = 122;

/** Buttons that resolve a failure: sign in, retry, or open the provider. */
export function recoveryControls(host: Host, error: FlipbookError | undefined, retry: () => void, signIn: () => void): Control[] {
  if (!error) return [];
  if (needsSignIn(error)) {
    return [{ id: "recover-signin", label: "Sign in", kind: "primary", rect: { x: 72, y: ACTION_Y, w: 112, h: 24 }, run: signIn }];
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

/** The top screen for a focused flipnote: a 2× preview and its credits. */
export function drawFlipnotePreview(c: C, host: Host, section: string, item: FlipnoteSummary | undefined, empty: Notice) {
  paper(c, true);
  header(c, section, host.source.name);
  if (!item) {
    noteCard(c, { x: 32, y: 52, w: 192, h: 96 }, empty, "empty");
    return;
  }
  panel(c, 26, 28, 136, 104, 2, color.shade);
  panel(c, 24, 26, 136, 104, 2, color.card, color.edge);
  c.fillStyle = color.paper;
  c.fillRect(28, 30, 128, 96);
  const entry = host.images.get(`thumb:${item.id}`, (signal) => host.source.thumbnail(item.id, signal), performance.now());
  if (entry.state === "ready" && entry.bitmap) drawFit(c, entry.bitmap, 28, 30, 128, 96);
  else if (entry.state === "missing") drawText(c, "No preview", 62, 72, color.muted);
  const x = 168;
  const title = item.title || "Untitled";
  const lines = wrapLines(title, SCREEN_W - x - 6);
  let y = drawLines(c, lines, x, 28, color.ink, 3);
  y += 2;
  drawText(c, "by", x, y, color.muted);
  drawBold(c, fitLabel(item.creator.name, SCREEN_W - x - 20), x + measure("by "), y, color.accentDark);
  y += 16;
  let sx = stat(c, x, y, "★", item.stars, color.ink);
  if (sx === x) sx = stat(c, x, y, "", item.views, color.ink);
  y += item.stars !== undefined || item.views !== undefined ? 14 : 0;
  if (item.comments !== undefined) {
    drawText(c, `${item.comments} comment${item.comments === 1 ? "" : "s"}`, x, y, color.muted);
    y += 14;
  }
  const date = shortDate(item.createdAt);
  if (date) drawText(c, date, x, y, color.muted);
  hint(c, "A Play   L/R Turn pages   B Back");
}

/** Muted control hints along the bottom of the top screen. */
export function hint(c: C, text: string) {
  c.fillStyle = color.paper;
  c.fillRect(0, 174, SCREEN_W, 18);
  c.fillStyle = color.rule;
  c.fillRect(0, 174, SCREEN_W, 1);
  drawText(c, fitLabel(text, SCREEN_W - 16), 8, 177, color.muted);
}

/** The three-to-four item bottom bar most pages share. */
export function barControls(items: { id: string; label: string; run(): void; short?: string; icon?: Control["icon"]; kind?: Control["kind"] }[]): Control[] {
  // Between the two page arrows (6..32 and 224..250).
  const left = 38, right = 218, gap = 4;
  const width = Math.floor((right - left - gap * (items.length - 1)) / items.length);
  return items.map((item, i) => ({ ...item, rect: { x: left + i * (width + gap), y: 160, w: width, h: 26 } }));
}

export function tabControls(tabs: { id: string; label: string; run(): void }[], current: string): Control[] {
  const widths = tabs.map(({ label }) => measure(label) + 16);
  const total = widths.reduce((a, b) => a + b, 0) + 4 * (tabs.length - 1);
  const scale = Math.min(1, 244 / total);
  let x = 6;
  return tabs.map((tab, i) => {
    const w = Math.floor(widths[i] * scale);
    const control: Control = { ...tab, kind: "tab", group: "Sections", current: tab.id === current, rect: { x, y: 4, w, h: 20 } };
    x += w + 4;
    return control;
  });
}


export type { Page };
