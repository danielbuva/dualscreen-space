import { prefersReducedMotion } from "../../../motion/tokens";
import { drawBold, panel } from "../../../os/ui/draw";
import { drawText, measure } from "../../../screens/font";
import { COMMUNITY } from "../api/community";
import type { Control, Host, Page } from "../host";
import { FLIPBOOK_COLOR, flipbookIcon } from "../icon";
import { color, drawLines, header, iconLink, paper, wrapLines } from "../theme";
import { StudioPage } from "./studio";

type C = CanvasRenderingContext2D;

/** Frames of the doodle: a little stage whose curtain is being hung, one pose every 500 ms. */
const POSES = 4;
const FRAME_MS = 500;

/**
 * Flipbook's front page while no community is connected. It is a post on
 * the app's own notice board saying watching community flipbooks is coming.
 * It shows no animations or community content and requests nothing; the
 * only way out to the community is a link that opens its own site.
 */
export class ComingSoonPage implements Page {
  readonly title = "Flipbook";
  readonly defaultFocus = "studio";
  lastFocus?: string;
  #host!: Host;
  #pose = 0;

  enter(host: Host) {
    this.#host = host;
  }

  leave() {}

  controls(): Control[] {
    const host = this.#host;
    return [
      {
        id: "studio", label: "Studio: would you make flipbooks?", short: "Studio: would you make some?", kind: "primary",
        rect: { x: 20, y: 72, w: 216, h: 28 }, run: () => host.push(new StudioPage()),
      },
      {
        id: "watch", label: `Watch now on ${COMMUNITY.name}`, icon: iconLink,
        rect: { x: 20, y: 108, w: 216, h: 28 }, run: () => host.openExternal(COMMUNITY.site),
      },
      { id: "back", label: "Back", rect: { x: 8, y: 160, w: 64, h: 26 }, run: () => { host.sound("back"); host.exit(); } },
    ];
  }

  tick() {
    const pose = prefersReducedMotion() ? POSES - 1 : Math.floor(this.#host.time / FRAME_MS) % POSES;
    const changed = pose !== this.#pose;
    this.#pose = pose;
    return { top: changed };
  }

  status() {
    return `Coming soon: watching community flipbooks from ${COMMUNITY.name}. Studio asks if you'd make your own.`;
  }

  drawTop(c: C) {
    paper(c, true);
    header(c, "Flipbook", "Notice board");
    // The post: a pinned card with the app as its author.
    panel(c, 14, 25, 230, 160, 2, color.shade);
    panel(c, 12, 22, 230, 160, 2, color.card, color.edge);
    c.fillStyle = color.heart;
    c.fillRect(125, 18, 6, 6);
    c.fillStyle = color.ink;
    c.fillRect(127, 24, 2, 3);
    flipbookIcon(c, 20, 30, FLIPBOOK_COLOR);
    drawBold(c, "Flipbook", 42, 30, color.ink);
    drawText(c, "posted a notice", 42 + measure("Flipbook") + 6, 30, color.muted);
    c.fillStyle = color.rule;
    c.fillRect(20, 52, 214, 1);

    this.#stage(c, 22, 60);
    drawBold(c, "Coming soon!", 112, 60, color.accentDark);
    drawLines(c, wrapLines(`Watching flipbooks from the ${COMMUNITY.name} community is on its way to this console.`, 120), 112, 76, color.ink, 6);
    drawLines(c, wrapLines(`We're asking ${COMMUNITY.name} for permission before we connect.`, 210), 20, 150, color.muted, 2);
  }

  /** A tiny theatre: the screen is still blank while someone hangs the curtain. */
  #stage(c: C, x: number, y: number) {
    // The screen, empty on purpose: a dashed outline instead of a picture.
    panel(c, x, y + 8, 80, 62, 2, "#ffffff", color.edge);
    c.fillStyle = color.rule;
    for (let i = 4; i < 76; i += 6) {
      c.fillRect(x + i, y + 14, 3, 1);
      c.fillRect(x + i, y + 63, 3, 1);
    }
    for (let j = 16; j < 62; j += 6) {
      c.fillRect(x + 4, y + j, 1, 3);
      c.fillRect(x + 75, y + j, 1, 3);
    }
    // The curtain rail and a curtain drawn a little further each pose.
    c.fillStyle = color.ink;
    c.fillRect(x - 2, y + 4, 84, 3);
    const drawn = [10, 18, 26, 34][this.#pose];
    c.fillStyle = FLIPBOOK_COLOR;
    for (let k = 0; k < drawn; k += 4) c.fillRect(x + 1 + k, y + 7, 3, 44 + (k % 8 ? 2 : 0));
    c.fillStyle = color.accentDark;
    for (let k = 3; k < drawn; k += 4) c.fillRect(x + 1 + k, y + 7, 1, 44);
    // A stepladder and a little figure reaching up with the next ring.
    const lx = x + 2 + drawn;
    c.fillStyle = color.muted;
    for (let s = 0; s < 3; s++) c.fillRect(lx + 2, y + 54 + s * 5, 10, 1);
    c.fillRect(lx + 1, y + 52, 1, 18);
    c.fillRect(lx + 12, y + 52, 1, 18);
    c.fillStyle = color.ink;
    const reach = this.#pose % 2 ? -2 : 0;
    c.fillRect(lx + 5, y + 31, 5, 5);
    c.fillRect(lx + 7, y + 36, 1, 10);
    for (let i = 0; i < 6; i++) c.fillRect(lx + 7 + Math.floor(i / 2), y + 38 - i + reach, 1, 1);
    c.fillRect(lx + 5, y + 38, 2, 1);
    c.fillRect(lx + 6, y + 46, 1, 6);
    c.fillRect(lx + 8, y + 46, 1, 6);
    c.fillStyle = color.star;
    c.fillRect(lx + 10, y + 30 + reach, 3, 3);
  }

  drawBottom(c: C) {
    paper(c);
    drawBold(c, "While you wait", 8, 6, color.ink);
    drawLines(c, wrapLines("Tell us if you'd draw flipbooks here, or watch the community on its own site.", 236), 8, 24, color.ink, 3);
    drawText(c, `Opens ${COMMUNITY.name} in a new tab.`, 128 - measure(`Opens ${COMMUNITY.name} in a new tab.`) / 2, 142, color.muted);
  }
}
