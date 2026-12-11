import { drawText, measure, FONT_HEIGHT } from "../../screens/font";

/**
 * Pixel-crisp drawing helpers for the system software (rounded panels, grid
 * backgrounds, scaled text, original icons). Everything is snapped to whole
 * logical pixels — no anti-aliasing, like the real 18-bit LCDs.
 */

type C = CanvasRenderingContext2D;

/** Horizontal inset of row `j` (0-based from the edge) of a corner with radius r. */
function inset(j: number, r: number) {
  if (j >= r) return 0;
  const dy = r - j - 0.5;
  return r - Math.round(Math.sqrt(Math.max(0, r * r - dy * dy)));
}

export function rrectFill(c: C, x: number, y: number, w: number, h: number, r: number, color: string) {
  x = Math.round(x);
  y = Math.round(y);
  r = Math.max(0, Math.min(r, Math.floor(w / 2), Math.floor(h / 2)));
  c.fillStyle = color;
  for (let j = 0; j < h;) {
    const i = inset(Math.min(j, h - 1 - j), r);
    let rows = 1;
    if (i === 0) {
      // Fill the middle once, with no overlap between rows.
      const end = Math.ceil(h) - j;
      rows = Math.max(1, end - j);
      if (rows > 1 && inset(h - end, r) !== 0) rows--;
    }
    c.fillRect(x + i, y + j, w - i * 2, rows);
    j += rows;
  }
}

/** Rounded panel with a 1px (or `bw`) border. */
export function panel(c: C, x: number, y: number, w: number, h: number, r: number, fill: string, border?: string, bw = 1) {
  if (border) {
    rrectFill(c, x, y, w, h, r, border);
    rrectFill(c, x + bw, y + bw, w - bw * 2, h - bw * 2, Math.max(0, r - bw), fill);
  } else rrectFill(c, x, y, w, h, r, fill);
}

/** Pixel-aligned focus ring, transparent through the middle. */
export function focusRing(c: C, x: number, y: number, w: number, h: number, color: string) {
  c.fillStyle = color;
  c.fillRect(x + 2, y, w - 4, 2);
  c.fillRect(x + 2, y + h - 2, w - 4, 2);
  c.fillRect(x, y + 2, 2, h - 4);
  c.fillRect(x + w - 2, y + 2, 2, h - 4);
}

/** Light "graph paper" background used by the system menu screens. */
export function gridBg(c: C, w: number, h: number, bg = "#fbfbfb", line = "#ececec", step = 8, y0 = 0) {
  c.fillStyle = bg;
  c.fillRect(0, y0, w, h - y0);
  c.fillStyle = line;
  for (let x = step - 1; x < w; x += step) c.fillRect(x, y0, 1, h - y0);
  for (let y = y0 + step - 1; y < h; y += step) c.fillRect(0, y, w, 1);
}

export function textCenter(c: C, s: string, cx: number, y: number, color: string) {
  drawText(c, s, Math.round(cx - measure(s) / 2), y, color);
}

/** Truncate a local card label without breaking a Unicode code point. */
export function fitLabel(label: string, width: number) {
  if (measure(label) <= width) return label;
  const chars = Array.from(label);
  while (measure(chars.join("") + "…") > width) chars.pop();
  return chars.join("") + "…";
}

let scratch: HTMLCanvasElement | null = null;
/** Text drawn at an integer pixel scale (nearest-neighbour), for big digits and titles. */
export function drawTextScaled(c: C, s: string, x: number, y: number, color: string, scale: number) {
  if (scale === 1) return drawText(c, s, x, y, color);
  const w = Math.max(1, measure(s));
  if (!scratch) scratch = document.createElement("canvas");
  scratch.width = w;
  scratch.height = FONT_HEIGHT;
  const sc = scratch.getContext("2d")!;
  sc.clearRect(0, 0, w, FONT_HEIGHT);
  drawText(sc, s, 0, 0, color);
  const smooth = c.imageSmoothingEnabled;
  c.imageSmoothingEnabled = false;
  c.drawImage(scratch, 0, 0, w, FONT_HEIGHT, Math.round(x), Math.round(y), w * scale, FONT_HEIGHT * scale);
  c.imageSmoothingEnabled = smooth;
  return x + w * scale;
}

/** "Bold" text: drawn twice, 1px apart (like the firmware's heading style). */
export function drawBold(c: C, s: string, x: number, y: number, color: string) {
  drawText(c, s, x, y, color);
  return drawText(c, s, x + 1, y, color);
}

/** Greedy word-wrap to a pixel width. Honours explicit "\n". */
export function wrapText(text: string, maxW: number, bold = false): string[] {
  const extra = bold ? 1 : 0;
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(" ")) {
      const next = line ? line + " " + word : word;
      if (line && measure(next) + extra > maxW) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

/** Thick pixel line (square pen). */
export function line(c: C, x0: number, y0: number, x1: number, y1: number, w: number, color: string) {
  c.fillStyle = color;
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2));
  const o = (w - 1) / 2;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    c.fillRect(Math.round(x0 + (x1 - x0) * t - o), Math.round(y0 + (y1 - y0) * t - o), w, w);
  }
}

export function disc(c: C, cx: number, cy: number, r: number, color: string) {
  c.fillStyle = color;
  for (let y = -r; y <= r; y++) {
    const w = Math.round(Math.sqrt(Math.max(0, r * r - y * y)));
    c.fillRect(cx - w, cy + y, w * 2 + 1, 1);
  }
}

export function ring(c: C, cx: number, cy: number, r: number, color: string, steps = 0) {
  c.fillStyle = color;
  const n = steps || Math.ceil(r * 8);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    c.fillRect(Math.round(cx + Math.cos(a) * r), Math.round(cy + Math.sin(a) * r), 1, 1);
  }
}

// ---- colour helpers -------------------------------------------------------

function rgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}
export function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = rgb(a);
  const [br, bg, bb] = rgb(b);
  const f = (x: number, y: number) => Math.round(x + (y - x) * t).toString(16).padStart(2, "0");
  return `#${f(ar, br)}${f(ag, bg)}${f(ab, bb)}`;
}
/** Readable text colour on top of `bg`. */
export function onColor(bg: string): string {
  const [r, g, b] = rgb(bg);
  return 0.299 * r + 0.587 * g + 0.114 * b > 165 ? "#202020" : "#ffffff";
}

// ---- original pixel icons (drawn programmatically; no copied artwork) -----

/** Pixel sprite from a string map; '.' is transparent. */
export function sprite(c: C, rows: readonly string[], x: number, y: number, pal: Record<string, string>) {
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      const col = pal[row[i]];
      if (!col) continue;
      c.fillStyle = col;
      c.fillRect(x + i, y + j, 1, 1);
    }
  });
}

const CHAT = [
  "..kkkkkkkkkkkkkk..",
  ".kwwwwwwwwwwwwwwk.",
  "kwwwwwwwwwwwwwwwwk",
  "kwwaaawwwwwwwwwwwk",
  "kwwwwwaawwwaaaawwk",
  "kwwwwwwwaaawwwwwwk",
  "kwwwwwwwwwwwwwwwwk",
  "kwwaawwwwwwwwwwwwk",
  "kwwwwaaaawwaaawwwk",
  "kwwwwwwwwaawwwwwwk",
  "kwwwwwwwwwwwwwwwwk",
  ".kwwwwwwwwwwwwwwk.",
  "..kkkwwkkkkkkkkk..",
  "....kwk...........",
  "....kk............",
  "....k.............",
];

export function iconChat(c: C, x: number, y: number, accent: string) {
  sprite(c, CHAT, x, y, { k: "#404040", w: "#ffffff", a: accent });
}

/** Radio waves above a small dot (wireless download). */
export function iconWaves(c: C, x: number, y: number, color: string, phase = 3) {
  const cx = x + 9;
  const cy = y + 14;
  disc(c, cx, cy, 2, color);
  for (let k = 1; k <= 3; k++) {
    if (k > phase) break;
    const r = 3 + k * 4;
    c.fillStyle = color;
    for (let i = 0; i <= 24; i++) {
      const a = -Math.PI / 2 + ((i / 24) - 0.5) * (Math.PI * 0.62);
      c.fillRect(Math.round(cx + Math.cos(a) * r), Math.round(cy + Math.sin(a) * r), 2, 1);
    }
  }
}

/** Generic small game card. */
export function iconCard(c: C, x: number, y: number, color: string) {
  panel(c, x, y, 14, 16, 1, "#f4f4f4", color);
  c.fillStyle = color;
  c.fillRect(x + 3, y + 3, 8, 6);
  for (let i = 0; i < 4; i++) c.fillRect(x + 3 + i * 2, y + 13, 1, 2);
}

/** Generic wide cartridge. */
export function iconPak(c: C, x: number, y: number, color: string) {
  panel(c, x, y + 2, 20, 13, 1, "#f4f4f4", color);
  c.fillStyle = color;
  c.fillRect(x + 4, y + 5, 12, 6);
  c.fillRect(x + 2, y + 2, 16, 1);
}

/** Sun = backlight brightness; `level` 0..3 fills that many rays. */
export function iconBrightness(c: C, x: number, y: number, color: string, level: number) {
  const cx = x + 8;
  const cy = y + 8;
  disc(c, cx, cy, 3, color);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const len = i % 2 === 0 ? 7 : 6;
    const on = (i % 4) < level + 1 || level >= 3;
    line(c, cx + Math.cos(a) * 5, cy + Math.sin(a) * 5, cx + Math.cos(a) * len, cy + Math.sin(a) * len, 1, on ? color : "#c8c8c8");
  }
}

/** System settings: a tiny dual-screen handheld with a wrench-like tick. */
export function iconSettings(c: C, x: number, y: number, color: string) {
  panel(c, x + 2, y, 13, 8, 1, "#ffffff", color);
  panel(c, x + 2, y + 9, 13, 8, 1, "#ffffff", color);
  c.fillStyle = color;
  c.fillRect(x + 5, y + 2, 7, 4);
  c.fillRect(x + 5, y + 11, 7, 4);
}

export function iconAlarm(c: C, x: number, y: number, color: string, on: boolean) {
  const cx = x + 8;
  const cy = y + 9;
  disc(c, cx, cy, 6, color);
  disc(c, cx, cy, 5, "#ffffff");
  disc(c, x + 3, y + 3, 2, color);
  disc(c, x + 13, y + 3, 2, color);
  line(c, cx, cy, cx, cy - 3, 1, "#303030");
  line(c, cx, cy, cx + 2, cy + 1, 1, "#303030");
  c.fillStyle = color;
  c.fillRect(x + 3, y + 15, 2, 2);
  c.fillRect(x + 12, y + 15, 2, 2);
  if (on) {
    c.fillStyle = "#e03030";
    c.fillRect(cx, cy, 1, 1);
  }
}

export function iconUser(c: C, x: number, y: number, color: string) {
  disc(c, x + 9, y + 5, 4, color);
  c.fillStyle = color;
  for (let j = 0; j < 7; j++) {
    const w = Math.min(14, 8 + j * 2);
    c.fillRect(x + 9 - w / 2, y + 11 + j, w, 1);
  }
}

export function iconClock(c: C, x: number, y: number, color: string) {
  disc(c, x + 9, y + 9, 8, color);
  disc(c, x + 9, y + 9, 6, "#ffffff");
  line(c, x + 9, y + 9, x + 9, y + 4, 1, "#303030");
  line(c, x + 9, y + 9, x + 12, y + 9, 1, "#303030");
}

/** Battery gauge for the top bar (DS Lite: two bars + charge state). */
export function iconBattery(c: C, x: number, y: number, fg: string, level = 1) {
  c.fillStyle = fg;
  c.fillRect(x, y, 14, 1);
  c.fillRect(x, y + 7, 14, 1);
  c.fillRect(x, y, 1, 8);
  c.fillRect(x + 13, y, 1, 8);
  c.fillRect(x + 14, y + 2, 2, 4);
  const bars = Math.max(1, Math.round(level * 3));
  for (let i = 0; i < bars; i++) c.fillRect(x + 2 + i * 4, y + 2, 3, 4);
}

/** Warning triangle with "!" (drawn, so it does not depend on the font having ⚠). */
export function iconWarning(c: C, x: number, y: number, color: string) {
  c.fillStyle = color;
  for (let j = 0; j < 12; j++) {
    const w = 1 + Math.floor((j + 1) / 2) * 2;
    c.fillRect(x + 6 - Math.floor(w / 2), y + j, w, 1);
  }
  c.fillStyle = "#ffffff";
  c.fillRect(x + 6, y + 4, 1, 4);
  c.fillRect(x + 6, y + 9, 1, 1);
}

export function arrowUp(c: C, cx: number, y: number, color: string, size = 5) {
  c.fillStyle = color;
  for (let j = 0; j < size; j++) c.fillRect(cx - j, y + j, j * 2 + 1, 1);
}
export function arrowDown(c: C, cx: number, y: number, color: string, size = 5) {
  c.fillStyle = color;
  for (let j = 0; j < size; j++) c.fillRect(cx - (size - 1 - j), y + j, (size - 1 - j) * 2 + 1, 1);
}
export function arrowLeft(c: C, x: number, cy: number, color: string, size = 5) {
  c.fillStyle = color;
  for (let j = 0; j < size; j++) c.fillRect(x + j, cy - j, 1, j * 2 + 1);
}
export function arrowRight(c: C, x: number, cy: number, color: string, size = 5) {
  c.fillStyle = color;
  for (let j = 0; j < size; j++) c.fillRect(x + j, cy - (size - 1 - j), 1, (size - 1 - j) * 2 + 1);
}
