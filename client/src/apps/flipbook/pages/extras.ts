import { drawBold, fitLabel, mix, panel, rrectFill } from "../../../os/ui/draw";
import type { Rect } from "../../../os/ui/nav";
import { drawText, measure } from "../../../screens/font";
import { color, type ButtonLook } from "../theme";

type C = CanvasRenderingContext2D;

/**
 * A big door: a raised accent tile with an optional glyph and a bold label,
 * for a page's main choice. Focus shows as a white inner outline.
 */
export function bigTile(c: C, r: Rect, label: string, look: ButtonLook = {}, icon?: (c: C, x: number, y: number, ink: string) => number, sub?: string) {
  // Pressed: the tile sinks onto its shadow. Focus is the shared corner brackets.
  const down = look.pressed ? 3 : 0;
  const fill = look.disabled ? mix(color.accent, "#ffffff", 0.5) : look.pressed ? color.accentDark : color.accent;
  if (!look.pressed) rrectFill(c, r.x, r.y + 3, r.w, r.h, 5, color.accentDark);
  panel(c, r.x, r.y + down, r.w, r.h, 5, fill, color.accentDark);
  c.fillStyle = mix(fill, "#ffffff", 0.18);
  c.fillRect(r.x + 4, r.y + down + 2, r.w - 8, 2);
  const text = fitLabel(label, r.w - 10 - (icon ? 12 : 0));
  const width = measure(text) + 1 + (icon ? 12 : 0);
  let x = Math.round(r.x + (r.w - width) / 2);
  const y = Math.round(r.y + (r.h - (sub ? 24 : 12)) / 2) + down;
  if (icon) x = icon(c, x, y + 2, "#ffffff") + 1;
  drawBold(c, text, x, y, "#ffffff");
  if (sub) {
    const s = fitLabel(sub, r.w - 10);
    drawText(c, s, Math.round(r.x + (r.w - measure(s)) / 2), y + 13, "#ffe8d8");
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

export function iconHeart(c: C, x: number, y: number, ink: string, on = true) {
  drawText(c, "♥", x - 1, y - 2, ink === "#ffffff" ? ink : on ? color.heart : color.edge);
  return x + 11;
}

export function shortDate(ms: number | undefined) {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
}
