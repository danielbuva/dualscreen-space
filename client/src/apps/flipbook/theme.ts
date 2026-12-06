import { SCREEN_H, SCREEN_W } from "@dualscreen/shared";
import { drawBold, fitLabel, mix, panel, rrectFill, textCenter } from "../../os/ui/draw";
import type { Rect } from "../../os/ui/nav";
import { drawText, measure } from "../../screens/font";
import { FLIPBOOK_COLOR } from "./icon";

type C = CanvasRenderingContext2D;

/**
 * Flipbook's look: a spiral-bound sketch pad. Cream paper with faint rules,
 * an orange cover strip with binding rings, crisp 1px ink, square-ish
 * buttons with a pressed offset. No gradients, glass or soft shadows.
 */
export const color = {
  paper: "#fffaf0",
  rule: "#f3e6cc",
  margin: "#f4c2ae",
  ink: "#40302a",
  muted: "#8f7b66",
  edge: "#c9a982",
  shade: "#ecdcbd",
  card: "#ffffff",
  accent: FLIPBOOK_COLOR,
  accentDark: mix(FLIPBOOK_COLOR, "#40302a", 0.35),
  accentSoft: mix(FLIPBOOK_COLOR, "#ffffff", 0.78),
  star: "#e8a400",
  heart: "#d8404c",
  ok: "#3f8a4e",
} as const;

export const HEADER_H = 16;

/** Ruled paper. `margin` adds the red margin line used on the top screen. */
export function paper(c: C, margin = false, y0 = 0) {
  c.fillStyle = color.paper;
  c.fillRect(0, y0, SCREEN_W, SCREEN_H - y0);
  c.fillStyle = color.rule;
  for (let y = y0 + 15; y < SCREEN_H; y += 16) c.fillRect(0, y, SCREEN_W, 1);
  if (margin) {
    c.fillStyle = color.margin;
    c.fillRect(20, y0, 1, SCREEN_H - y0);
  }
}

/** The cover strip with binding rings, the app name and a section title. */
export function header(c: C, title: string, right = "RexiMemo") {
  c.fillStyle = color.accent;
  c.fillRect(0, 0, SCREEN_W, HEADER_H);
  c.fillStyle = color.accentDark;
  c.fillRect(0, HEADER_H, SCREEN_W, 1);
  // Rings punch through the strip: a dark hole and a light wire.
  for (let x = 6; x < SCREEN_W; x += 16) {
    c.fillStyle = color.accentDark;
    c.fillRect(x, 3, 3, 3);
    c.fillStyle = "#f7efe2";
    c.fillRect(x + 1, 0, 1, 5);
  }
  const label = fitLabel(title, SCREEN_W - measure(right) - 40);
  const w = measure(label) + 10;
  rrectFill(c, 12, 2, w, 12, 3, color.accent);
  drawBold(c, label, 17, 2, "#ffffff");
  const rw = measure(right) + 8;
  rrectFill(c, SCREEN_W - rw - 8, 2, rw, 12, 3, color.accent);
  drawText(c, right, SCREEN_W - rw - 4, 2, "#ffe8d8");
}

export interface ButtonLook {
  pressed?: boolean;
  focused?: boolean;
  primary?: boolean;
  current?: boolean;
  disabled?: boolean;
}

/** A tactile pad button: a shadow ledge below, drawn 1px lower while pressed. */
export function button(c: C, r: Rect, label: string, look: ButtonLook = {}, icon?: (c: C, x: number, y: number, ink: string) => number) {
  const down = look.pressed ? 1 : 0;
  const fill = look.disabled ? color.paper : look.primary ? color.accent : look.current ? color.accentSoft : look.pressed ? color.shade : color.card;
  const border = look.primary || look.current ? color.accentDark : color.edge;
  rrectFill(c, r.x, r.y + 2, r.w, r.h, 3, look.disabled ? color.rule : color.shade);
  panel(c, r.x, r.y + down, r.w, r.h, 3, fill, border);
  const ink = look.disabled ? color.edge : look.primary ? "#ffffff" : color.ink;
  const text = fitLabel(label, r.w - 6 - (icon ? 12 : 0));
  const iconW = icon ? 11 : 0;
  const width = measure(text) + iconW;
  let x = Math.round(r.x + (r.w - width) / 2);
  const y = Math.round(r.y + (r.h - 12) / 2) + down;
  if (icon) x += icon(c, x, y + 2, ink) - x;
  drawText(c, text, x, y, ink);
}

/** Focus: a 2px accent bracket outside the control, like a cursor on paper. */
export function focus(c: C, r: Rect) {
  const x = r.x - 3, y = r.y - 3, w = r.w + 6, h = r.h + 7;
  c.fillStyle = color.accentDark;
  const arm = Math.min(7, Math.floor(w / 3), Math.floor(h / 3));
  for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]] as const) {
    c.fillRect(dx > 0 ? cx : cx - arm, dy > 0 ? cy : cy - 2, arm, 2);
    c.fillRect(dx > 0 ? cx : cx - 2, dy > 0 ? cy : cy - arm, 2, arm);
  }
}

export function iconPlay(c: C, x: number, y: number, ink: string) {
  c.fillStyle = ink;
  for (let i = 0; i < 4; i++) c.fillRect(x + i * 2, y + i, 2, 8 - i * 2);
  return x + 11;
}

export function iconPause(c: C, x: number, y: number, ink: string) {
  c.fillStyle = ink;
  c.fillRect(x + 1, y, 3, 8);
  c.fillRect(x + 6, y, 3, 8);
  return x + 11;
}

export function iconLoop(c: C, x: number, y: number, ink: string) {
  c.fillStyle = ink;
  c.fillRect(x + 1, y + 1, 7, 1);
  c.fillRect(x + 1, y + 1, 1, 4);
  c.fillRect(x + 8, y + 3, 1, 4);
  c.fillRect(x + 2, y + 7, 7, 1);
  c.fillRect(x + 6, y, 1, 3);
  c.fillRect(x + 3, y + 6, 1, 3);
  return x + 11;
}

export function iconStart(c: C, x: number, y: number, ink: string) {
  c.fillStyle = ink;
  c.fillRect(x, y, 2, 8);
  for (let i = 0; i < 4; i++) c.fillRect(x + 8 - i * 2, y + i, 2, 8 - i * 2);
  return x + 11;
}

export function iconStar(c: C, x: number, y: number, ink: string) {
  drawText(c, "★", x - 1, y - 2, ink === "#ffffff" ? ink : color.star);
  return x + 11;
}

export function iconHeart(c: C, x: number, y: number, ink: string, on = true) {
  drawText(c, "♥", x - 1, y - 2, ink === "#ffffff" ? ink : on ? color.heart : color.edge);
  return x + 11;
}

export function iconLink(c: C, x: number, y: number, ink: string) {
  c.fillStyle = ink;
  c.fillRect(x, y + 2, 1, 6);
  c.fillRect(x, y + 7, 6, 1);
  c.fillRect(x + 5, y + 5, 1, 3);
  c.fillRect(x, y + 2, 3, 1);
  c.fillRect(x + 4, y, 5, 1);
  c.fillRect(x + 8, y, 1, 5);
  for (let i = 0; i < 4; i++) c.fillRect(x + 7 - i, y + 1 + i, 1, 1);
  return x + 11;
}

/**
 * The waiting mark: three pages riffling past a corner. `t` is milliseconds;
 * a full riffle takes 480 ms so the motion reads as page flips, not a spinner.
 */
export function riffle(c: C, cx: number, cy: number, t: number) {
  const phase = Math.floor(t / 120) % 4;
  for (let i = 0; i < 3; i++) {
    const lifted = (phase + i) % 4;
    const h = [12, 9, 5, 2][lifted];
    panel(c, cx - 8 + i * 2, cy - h + 6, 14, h, 1, i === 2 ? color.card : mix(color.card, color.shade, 0.5 + i * 0.2), color.edge);
  }
  panel(c, cx - 9, cy + 6, 18, 4, 1, color.accent, color.accentDark);
}

export interface Notice {
  title: string;
  body: string;
}

/** A pinned note card for empty, error and gated states. */
export function noteCard(c: C, r: Rect, notice: Notice, doodle: "torn" | "empty" | "lock" | "wait" = "torn") {
  rrectFill(c, r.x + 2, r.y + 3, r.w, r.h, 2, color.shade);
  panel(c, r.x, r.y, r.w, r.h, 2, color.card, color.edge);
  // A strip of tape holding the card.
  c.fillStyle = "rgba(240, 214, 150, 0.85)";
  c.fillRect(r.x + r.w / 2 - 14, r.y - 4, 28, 8);
  const ix = r.x + 10, iy = r.y + 10;
  c.fillStyle = doodle === "lock" ? color.accent : color.muted;
  if (doodle === "torn") {
    for (let i = 0; i < 14; i += 2) c.fillRect(ix + i, iy + 6 + (i % 4 ? 2 : 0), 2, 2);
    c.fillRect(ix, iy, 14, 1);
    c.fillRect(ix, iy, 1, 7);
    c.fillRect(ix + 13, iy, 1, 9);
  } else if (doodle === "empty") {
    c.fillRect(ix, iy, 14, 1);
    c.fillRect(ix, iy + 10, 14, 1);
    c.fillRect(ix, iy, 1, 11);
    c.fillRect(ix + 13, iy, 1, 11);
    c.fillRect(ix + 4, iy + 4, 6, 1);
  } else if (doodle === "lock") {
    c.fillRect(ix + 3, iy, 8, 1);
    c.fillRect(ix + 2, iy + 1, 1, 4);
    c.fillRect(ix + 11, iy + 1, 1, 4);
    c.fillRect(ix, iy + 5, 14, 7);
    c.fillStyle = color.card;
    c.fillRect(ix + 6, iy + 7, 2, 3);
  } else {
    riffle(c, ix + 7, iy + 4, 0);
  }
  drawBold(c, fitLabel(notice.title, r.w - 40), ix + 22, iy + 1, color.ink);
  const lines = wrapLines(notice.body, r.w - 20);
  const max = Math.max(0, Math.floor((r.h - 34) / 12));
  lines.slice(0, max).forEach((line, i) => drawText(c, line, r.x + 10, iy + 18 + i * 12, color.ink));
}

/** Word wrap that also splits long unbroken words, so user text never overflows. */
export function wrapLines(text: string, width: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      if (!word) continue;
      let rest = word;
      while (measure(rest) > width) {
        let cut = rest.length - 1;
        while (cut > 1 && measure(rest.slice(0, cut)) > width) cut--;
        if (line) {
          out.push(line);
          line = "";
        }
        out.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      const next = line ? `${line} ${rest}` : rest;
      if (line && measure(next) > width) {
        out.push(line);
        line = rest;
      } else line = next;
    }
    out.push(line);
  }
  while (out.length > 1 && !out[out.length - 1]) out.pop();
  return out;
}

export function drawLines(c: C, lines: readonly string[], x: number, y: number, ink: string, max = lines.length, step = 12) {
  const shown = lines.slice(0, max);
  if (lines.length > max && shown.length) shown[shown.length - 1] = fitLabel(`${shown[shown.length - 1]}…`, measure(shown[shown.length - 1]) + 4);
  shown.forEach((line, i) => drawText(c, line, x, y + i * step, ink));
  return y + shown.length * step;
}

/** A small "label value" stat with a glyph. */
export function stat(c: C, x: number, y: number, glyph: string, value: number | undefined, ink = color.ink) {
  if (value === undefined) return x;
  const text = `${glyph}${compactNumber(value)}`;
  drawText(c, text, x, y, ink);
  return x + measure(text) + 8;
}

export function compactNumber(value: number) {
  if (value < 1000) return String(Math.round(value));
  if (value < 10_000) return `${(value / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  if (value < 1_000_000) return `${Math.round(value / 1000)}k`;
  return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

export function shortDate(ms: number | undefined) {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
}

export { textCenter };
