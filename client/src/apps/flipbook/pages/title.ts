import { SCREEN_H, SCREEN_W } from "@dualscreen/shared";
import { drawBold, mix, panel, rrectFill } from "../../../os/ui/draw";
import type { Rect } from "../../../os/ui/nav";
import { drawText, measure } from "../../../screens/font";
import { COMMUNITY } from "../api/community";
import type { Control, Host, Page } from "../host";
import { FLIPBOOK_NAME, flipbookIcon } from "../icon";
import { color, iconLink } from "../theme";
import { HomePage, unofficial } from "./home";
import { loadAccount, loadHelp, loadStudio } from "../pageLoaders";

type C = CanvasRenderingContext2D;

const STRIP_H = 17;
const CLOSE: Rect = { x: 2, y: 2, w: 13, h: 13 };
const HELP: Rect = { x: 222, y: 2, w: 14, h: 13 };
const ACCOUNT: Rect = { x: 239, y: 2, w: 15, h: 13 };
const WATCH: Rect = { x: 14, y: 30, w: 106, h: 86 };
const STUDIO: Rect = { x: 136, y: 30, w: 106, h: 86 };
const COMMUNITY_BAR: Rect = { x: 52, y: 130, w: 152, h: 22 };

/** Draw at an integer scale with crisp pixels, from (x, y). */
function scaled(c: C, x: number, y: number, k: number, draw: () => void) {
  c.save();
  c.imageSmoothingEnabled = false;
  c.translate(Math.round(x), Math.round(y));
  c.scale(k, k);
  draw();
  c.restore();
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * Flipbook's front page: the app's name across the top screen, and two big
 * doors below, one to watch and one to make, with the community's own site
 * under them. A strip along the top of the touch screen keeps the date and
 * time and the way out.
 */
export class TitlePage implements Page {
  readonly title = FLIPBOOK_NAME;
  readonly defaultFocus = "watch";
  lastFocus?: string;
  #host!: Host;
  #minute = -1;
  #home?: HomePage;

  enter(host: Host) {
    this.#host = host;
  }

  leave() {}

  controls(): Control[] {
    const host = this.#host;
    return [
      {
        id: "close", label: `Close ${FLIPBOOK_NAME}`, rect: CLOSE, run: () => { host.sound("back"); host.exit(); },
        draw: (c, look) => this.#drawClose(c, look.pressed, look.focused),
      },
      {
        id: "help", label: "Help", rect: HELP, warm: loadHelp.warm, run: () => host.pushLazy(loadHelp, ({ HelpPage }) => new HelpPage()),
        draw: (c, look) => this.#drawStripButton(c, HELP, look.pressed, look.focused, (x, y) => drawBold(c, "?", x + 4, y, color.ink)),
      },
      {
        id: "account", label: host.source.signedIn ? "Your account" : "Sign in", rect: ACCOUNT, warm: loadAccount.warm, run: () => host.pushLazy(loadAccount, ({ AccountPage }) => new AccountPage()),
        draw: (c: C, look: { pressed: boolean; focused: boolean }) => this.#drawStripButton(c, ACCOUNT, look.pressed, look.focused, (x, y) => {
          // A little name badge: a head over a card.
          if (host.source.signedIn) {
            c.fillStyle = color.accent;
            c.fillRect(x + 5, y + 2, 4, 3);
            c.fillRect(x + 3, y + 6, 8, 4);
          } else {
            // Signed out: an empty badge with a plus, to say there is one to add.
            c.fillStyle = color.muted;
            c.fillRect(x + 3, y + 6, 8, 1);
            c.fillRect(x + 3, y + 9, 8, 1);
            c.fillRect(x + 3, y + 6, 1, 4);
            c.fillRect(x + 10, y + 6, 1, 4);
            c.fillRect(x + 5, y + 2, 4, 1);
            c.fillRect(x + 5, y + 2, 1, 3);
            c.fillRect(x + 8, y + 2, 1, 3);
            c.fillStyle = color.accent;
            c.fillRect(x + 10, y, 1, 5);
            c.fillRect(x + 8, y + 2, 5, 1);
          }
        }),
      },
      {
        id: "watch", label: "Watch flipbooks", rect: WATCH,
        run: () => host.push(this.#home ??= new HomePage()),
        draw: (c, look) => {
          this.#drawDoor(c, WATCH, "Watch", "watch", look.pressed);
        },
      },
      {
        id: "studio", label: "Studio: make flipbooks", rect: STUDIO, warm: loadStudio.warm, run: () => host.pushLazy(loadStudio, ({ StudioPage }) => new StudioPage()),
        draw: (c, look) => this.#drawDoor(c, STUDIO, "Studio", "make", look.pressed),
      },
      {
        id: "community", label: `Visit ${COMMUNITY.name}`, rect: COMMUNITY_BAR, run: () => host.openExternal(COMMUNITY.site),
        draw: (c, look) => this.#drawCommunity(c, look.pressed),
      },
    ];
  }

  tick() {
    // Only the clock changes, once a minute.
    const minute = Math.floor(Date.now() / 60_000);
    if (minute === this.#minute) return;
    this.#minute = minute;
    return { bottom: true };
  }

  status() {
    return `${FLIPBOOK_NAME}. Watch flipbooks, or open Studio. ${unofficial(COMMUNITY.name)}`;
  }

  drawTop(c: C) {
    c.fillStyle = color.accent;
    c.fillRect(0, 0, SCREEN_W, SCREEN_H);
    // Faint page edges fanning behind the name, like a riffled pad.
    c.fillStyle = mix(color.accent, "#ffffff", 0.12);
    for (let i = 0; i < 5; i++) c.fillRect(0, 24 + i * 34, SCREEN_W, 14);
    // The name, three times the console's text size, with a drop shadow.
    const scale = 3;
    const w = measure(FLIPBOOK_NAME) * scale;
    const x = Math.round((SCREEN_W - w) / 2), y = 34;
    for (const [dx, ink] of [[2, color.accentDark], [0, "#ffffff"]] as const) {
      scaled(c, x + dx, y + dx, scale, () => drawBold(c, FLIPBOOK_NAME, 0, 0, ink));
    }
    // The pad itself, drawn large below the name.
    scaled(c, 128 - 29, 86, 3, () => flipbookIcon(c, 0, 0, color.accentDark));
    const line = "Flip-book animations";
    drawText(c, line, Math.round((SCREEN_W - measure(line)) / 2), 164, "#ffe8d8");
  }

  drawBottom(c: C) {
    c.fillStyle = color.paper;
    c.fillRect(0, 0, SCREEN_W, SCREEN_H);
    c.fillStyle = color.rule;
    for (let y = STRIP_H + 15; y < SCREEN_H; y += 16) c.fillRect(0, y, SCREEN_W, 1);
    // The strip: date and time between the close box and the app's name.
    c.fillStyle = color.card;
    c.fillRect(0, 0, SCREEN_W, STRIP_H);
    c.fillStyle = color.edge;
    c.fillRect(0, STRIP_H, SCREEN_W, 1);
    const now = new Date();
    const date = `${pad2(now.getMonth() + 1)}/${pad2(now.getDate())}/${now.getFullYear()}`;
    const time = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    panel(c, 22, 2, 116, 13, 2, color.paper, color.edge);
    drawText(c, date, 28, 2, color.ink);
    drawText(c, time, 136 - measure(time), 2, color.ink);
    // Said plainly on the front page: whose flipbooks these are, and that this isn't their app.
    const note = `Unofficial. Not affiliated with ${COMMUNITY.name}.`;
    drawText(c, note, Math.round(128 - measure(note) / 2), 164, color.muted);
  }

  #drawStripButton(c: C, r: Rect, pressed: boolean, focused: boolean, glyph: (x: number, y: number) => void) {
    panel(c, r.x, r.y + (pressed ? 1 : 0), r.w, r.h, 2, pressed ? color.shade : color.card, focused ? color.accentDark : color.edge);
    glyph(r.x, r.y + (pressed ? 1 : 0));
  }

  /** A paper ribbon across a door's corner. */
  #drawClose(c: C, pressed: boolean, focused: boolean) {
    const r = CLOSE;
    panel(c, r.x, r.y, r.w, r.h, 2, pressed ? color.shade : color.card, focused ? color.accentDark : color.edge);
    c.fillStyle = color.ink;
    for (let i = 0; i < 7; i++) {
      c.fillRect(r.x + 3 + i, r.y + 3 + i, 1, 1);
      c.fillRect(r.x + 9 - i, r.y + 3 + i, 1, 1);
    }
  }

  /** A big door: a raised accent tile with a glyph over a large label. */
  #drawDoor(c: C, r: Rect, label: string, glyph: "watch" | "make", pressed: boolean) {
    const down = pressed ? 2 : 0;
    rrectFill(c, r.x, r.y + 3, r.w, r.h, 6, color.accentDark);
    panel(c, r.x, r.y + down, r.w, r.h, 6, pressed ? color.accentDark : color.accent, color.accentDark);
    // A lighter band along the top, like light on a card's edge.
    c.fillStyle = mix(color.accent, "#ffffff", 0.18);
    c.fillRect(r.x + 4, r.y + down + 2, r.w - 8, 2);
    const cx = r.x + r.w / 2, gy = r.y + down + 12;
    if (glyph === "watch") this.#glyphWatch(c, cx, gy);
    else this.#glyphMake(c, cx, gy);
    const w = measure(label) * 2;
    const x = Math.round(cx - w / 2), y = r.y + down + 52;
    scaled(c, x, y, 2, () => drawText(c, label, 0, 0, "#ffffff"));
  }

  /** An open pad seen from the front, a ball mid-bounce on its page. */
  #glyphWatch(c: C, cx: number, y: number) {
    const x = Math.round(cx - 17);
    panel(c, x, y + 4, 34, 28, 2, "#ffffff", color.accentDark);
    panel(c, x + 3, y, 28, 6, 1, "#ffffff", color.accentDark);
    c.fillStyle = color.accentDark;
    for (let i = 0; i < 4; i++) c.fillRect(x + 7 + i * 6, y - 2, 2, 6);
    c.fillStyle = color.accent;
    c.fillRect(x + 19, y + 12, 6, 6);
    c.fillStyle = color.accentSoft;
    c.fillRect(x + 12, y + 20, 4, 4);
    c.fillRect(x + 7, y + 25, 3, 2);
    c.fillStyle = color.edge;
    c.fillRect(x + 4, y + 28, 26, 1);
  }

  /** A pencil leaning over a page with a fresh line. */
  #glyphMake(c: C, cx: number, y: number) {
    const x = Math.round(cx - 17);
    panel(c, x, y + 6, 30, 26, 2, "#ffffff", color.accentDark);
    c.fillStyle = color.accent;
    for (let i = 0; i < 14; i++) c.fillRect(x + 5 + i, y + 24 - Math.round(Math.sin(i / 2.2) * 3), 2, 2);
    // The pencil, drawn as a diagonal of stacked bars.
    for (let i = 0; i < 16; i++) {
      c.fillStyle = i < 3 ? color.ink : i < 5 ? "#f3d7b0" : i > 13 ? color.heart : "#ffffff";
      c.fillRect(x + 18 + i, y + 21 - i, 4, 4);
    }
    c.fillStyle = color.accentDark;
    for (let i = 5; i < 14; i++) c.fillRect(x + 21 + i, y + 20 - i, 1, 1);
  }

  /** The community's own site, as a smaller tab under the doors: it leaves the console. */
  #drawCommunity(c: C, pressed: boolean) {
    const r = COMMUNITY_BAR;
    const down = pressed ? 1 : 0;
    // Teal: the way out to the community, apart from the app's own orange.
    const fill = "#2f8f88";
    rrectFill(c, r.x, r.y + 2, r.w, r.h, 4, mix(fill, "#000000", 0.3));
    panel(c, r.x, r.y + down, r.w, r.h, 4, pressed ? mix(fill, "#000000", 0.2) : fill, mix(fill, "#000000", 0.3));
    const label = COMMUNITY.name;
    const w = measure(label) + 12;
    let x = Math.round(r.x + (r.w - w) / 2);
    x = iconLink(c, x, r.y + down + 7, "#ffffff");
    drawBold(c, label, x, r.y + down + 5, "#ffffff");
  }
}
