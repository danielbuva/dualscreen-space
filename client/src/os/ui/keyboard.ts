import { drawText, measure } from "../../screens/font";
import { panel } from "./draw";

/**
 * The firmware's text-entry keyboard (QWERTY, as used for the nickname and
 * personal message). Pure layout + a stateless draw helper.
 */
export interface OskKey {
  key: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const UNIT = 16;
const ROW_H = 18;

type Row = (string | [key: string, units: number, label: string])[];

function build(rows: Row[], indents: number[]): OskKey[] {
  const out: OskKey[] = [];
  rows.forEach((row, r) => {
    let x = indents[r] ?? 0;
    for (const item of row) {
      const [key, units, label] = typeof item === "string" ? [item, 1, item] : item;
      const w = Math.round(units * UNIT);
      out.push({ key, label, x, y: r * ROW_H, w, h: ROW_H });
      x += w;
    }
  });
  return out;
}

const s = (t: string) => Array.from(t);
const INDENTS = [0, 0, 0, 0, 16];

const LOWER = build(
  [
    s("1234567890-="),
    [...s("qwertyuiop"), ["BS", 2, "←"]],
    [["CAPS", 1.5, "Cap"], ...s("asdfghjkl"), ["ENTER", 1.5, "Ent"]],
    [["SHIFT", 2, "Shift"], ...s("zxcvbnm,./")],
    [...s(";'"), ["SPACE", 6, "Space"], ...s("[]")],
  ],
  INDENTS,
);
const UPPER = build(
  [
    s("!@#$%^&*()_+"),
    [...s("QWERTYUIOP"), ["BS", 2, "←"]],
    [["CAPS", 1.5, "Cap"], ...s("ASDFGHJKL"), ["ENTER", 1.5, "Ent"]],
    [["SHIFT", 2, "Shift"], ...s("ZXCVBNM<>?")],
    [...s(':"'), ["SPACE", 6, "Space"], ...s("{}")],
  ],
  INDENTS,
);

/** Caps lock: capital letters, the number row and punctuation as they are. */
const CAPS = LOWER.map((k) => (/^[a-z]$/.test(k.key) ? { ...k, key: k.key.toUpperCase(), label: k.label.toUpperCase() } : k));

export const OSK_W = 12 * UNIT;
export const OSK_H = 5 * ROW_H;

export class Osk {
  shift = false;
  caps = false;
  constructor(
    public x: number,
    public y: number,
  ) {}

  get keys(): OskKey[] {
    if (this.shift) return this.caps ? LOWER : UPPER;
    return this.caps ? CAPS : LOWER;
  }

  hit(px: number, py: number): OskKey | null {
    const lx = px - this.x;
    const ly = py - this.y;
    return this.keys.find((k) => lx >= k.x && ly >= k.y && lx < k.x + k.w && ly < k.y + k.h) ?? null;
  }

  /** Apply a key press: returns a text char, "\b", "\n", or null for mode keys. */
  press(k: OskKey): string | null {
    switch (k.key) {
      case "CAPS":
        this.caps = !this.caps;
        return null;
      case "SHIFT":
        this.shift = !this.shift;
        return null;
      case "BS":
        return "\b";
      case "ENTER":
        return "\n";
      case "SPACE":
        this.shift = false;
        return " ";
      default:
        this.shift = false;
        return k.key;
    }
  }

  draw(c: CanvasRenderingContext2D, accent: string, pressed: OskKey | null) {
    panel(c, this.x - 3, this.y - 3, OSK_W + 6, OSK_H + 6, 3, "#e8e8e8", "#9a9a9a");
    for (const k of this.keys) {
      const on = (k.key === "CAPS" && this.caps) || (k.key === "SHIFT" && this.shift);
      const down = pressed && pressed.key === k.key && pressed.x === k.x && pressed.y === k.y;
      const fill = down ? accent : on ? "#c8c8c8" : "#fdfdfd";
      panel(c, this.x + k.x, this.y + k.y, k.w - 1, k.h - 1, 2, fill, "#8c8c8c");
      const col = down ? "#fff" : "#303030";
      drawText(c, k.label, this.x + k.x + Math.floor((k.w - 1 - measure(k.label)) / 2), this.y + k.y + 3, col);
    }
  }
}
