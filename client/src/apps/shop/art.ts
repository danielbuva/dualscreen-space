import { drawText } from "../../screens/font";
import { disc, drawBold, drawTextScaled, line, panel, wrapText } from "../../os/ui/draw";
import { shopIcon, SHOP_COLOR } from "./icon";
import type { HomebrewGame } from "../../library/homebrew";

export const INK = "#173936";
export const PAPER = "#f6fcf9";
export const EDGE = "#a8c9be";
const MUTED = "#405e59";

const ART: Record<string, [string, string, string]> = {
  pong: ["#ccebea", "#24646a", "#ffeaa1"],
  wordle: ["#d9eccc", "#397354", "#ffecac"],
  freedoom: ["#f9dbbf", "#9c454b", "#fff3d9"],
  spelunky: ["#ebdbf6", "#60488a", "#ffda7d"],
  anguna: ["#dcecb9", "#556d38", "#fff1bd"],
  wolveslayer: ["#d9e3fd", "#41518a", "#faf2d1"],
  openliero: ["#f7dcd9", "#874c68", "#fff3d9"],
  healz: ["#e9e4f5", "#684d91", "#fff1bd"],
  "hyperspace-roll": ["#d9e3f7", "#40598c", "#ffe5b0"],
  "nonogram-advance": ["#eee5c7", "#786040", "#fff7d9"],
  mordoboy: ["#f6dbd3", "#984853", "#ffe7a0"],
  notenogram: ["#dbeee0", "#356a5a", "#fff0af"],
  "noonlight-paradox": ["#d8e8ef", "#356480", "#fff3d1"],
};

export function shopBackground(c: CanvasRenderingContext2D) {
  const sky = c.createLinearGradient(0, 0, 0, 192);
  sky.addColorStop(0, "#d9f2ed");
  sky.addColorStop(1, PAPER);
  c.fillStyle = sky;
  c.fillRect(0, 0, 256, 192);
}

function cover(c: CanvasRenderingContext2D, id = "") {
  const [sky, shade, light] = ART[id] ?? ["#d6eeea", SHOP_COLOR, "#fff2be"];
  panel(c, 14, 32, 228, 54, 12, sky, EDGE);
  for (const [x, y] of [[30, 52], [51, 70], [71, 47], [180, 75], [202, 48], [223, 67]]) {
    c.fillStyle = "#ffffff";
    c.fillRect(x - 2, y, 5, 1);
    c.fillRect(x, y - 2, 1, 5);
  }
  disc(c, 127, 61, 22, light);
  switch (id) {
    case "pong":
      panel(c, 96, 49, 6, 20, 2, shade);
      panel(c, 152, 58, 6, 20, 2, shade);
      line(c, 111, 73, 127, 61, 1, shade);
      disc(c, 129, 60, 4, shade);
      break;
    case "wordle":
      ["W", "O", "R", "D"].forEach((letter, i) => {
        panel(c, 91 + 19 * i, 54, 16, 19, 3, shade);
        drawBold(c, letter, 95 + 19 * i, 57, "#ffffff");
      });
      break;
    case "spelunky":
      line(c, 105, 63, 126, 48, 3, shade);
      line(c, 126, 48, 149, 63, 3, shade);
      line(c, 149, 63, 127, 80, 3, shade);
      line(c, 127, 80, 105, 63, 3, shade);
      line(c, 115, 63, 139, 63, 2, shade);
      break;
    case "anguna":
      line(c, 113, 77, 140, 50, 5, shade);
      line(c, 113, 63, 127, 77, 3, shade);
      break;
    case "freedoom":
      panel(c, 111, 48, 34, 31, 5, shade);
      panel(c, 118, 54, 20, 25, 3, light);
      c.fillStyle = shade;
      c.fillRect(132, 65, 2, 4);
      break;
    case "wolveslayer":
      line(c, 97, 77, 120, 53, 3, shade);
      line(c, 120, 53, 136, 74, 3, shade);
      line(c, 126, 65, 137, 52, 3, shade);
      line(c, 137, 52, 156, 77, 3, shade);
      break;
    case "openliero":
      line(c, 105, 74, 116, 62, 7, shade);
      line(c, 116, 62, 131, 69, 7, shade);
      line(c, 131, 69, 146, 53, 7, shade);
      c.fillStyle = "#ffffff";
      c.fillRect(144, 51, 2, 2);
      break;
    default:
      shopIcon(c, 119, 54, shade);
  }
}

export function drawShopTop(c: CanvasRenderingContext2D, title: string, description: string, game?: HomebrewGame) {
  shopBackground(c);
  shopIcon(c, 14, 8, SHOP_COLOR);
  drawBold(c, "DualScreen Shop", 39, 10, INK);
  cover(c, game?.id);
  drawTextScaled(c, title, 15, 87, INK, 2);
  let y = 112;
  for (const text of [description, ...(game ? [game.author, game.license] : [])]) {
    for (const part of wrapText(text, 226)) {
      drawText(c, part, 15, y, text === description ? INK : MUTED);
      y += 12;
    }
    y += 2;
  }
}
