import { mix, panel } from "../../os/ui/draw";

/** Flipbook's colour on the home menus and in the app's header. */
export const FLIPBOOK_COLOR = "#d9572a";
export const FLIPBOOK_NAME = "Flipbook";

/**
 * Original 18×18 menu icon: a spiral-bound pad, fanned like a riffled
 * flip-book, with a bouncing ball and its motion trail on the front page.
 */
export function flipbookIcon(c: CanvasRenderingContext2D, x: number, y: number, color: string) {
  panel(c, x + 5, y + 1, 13, 15, 2, mix(color, "#ffffff", 0.62));
  panel(c, x + 3, y + 2, 13, 15, 2, mix(color, "#ffffff", 0.36));
  panel(c, x + 1, y + 3, 13, 15, 2, "#ffffff", color);
  c.fillStyle = color;
  // Spiral binding along the top edge.
  for (let i = 0; i < 3; i++) c.fillRect(x + 3 + i * 4, y + 1, 2, 4);
  // The ball, lifted mid-bounce, and two fading positions behind it.
  c.fillRect(x + 9, y + 8, 3, 3);
  c.fillRect(x + 8, y + 9, 5, 1);
  c.fillRect(x + 10, y + 7, 1, 5);
  c.fillStyle = mix(color, "#ffffff", 0.45);
  c.fillRect(x + 6, y + 12, 2, 2);
  c.fillStyle = mix(color, "#ffffff", 0.7);
  c.fillRect(x + 4, y + 14, 1, 1);
  // The ground line.
  c.fillStyle = mix(color, "#303030", 0.3);
  c.fillRect(x + 3, y + 15, 9, 1);
}
