import { panel } from "../../os/ui/draw";

export const SHOP_COLOR = "#147672";

export function shopIcon(c: CanvasRenderingContext2D, x: number, y: number, color: string) {
  panel(c, x + 1, y + 4, 16, 14, 3, color);
  panel(c, x + 5, y, 8, 8, 4, "#ffffff", color, 2);
  c.fillStyle = color;
  c.fillRect(x + 5, y + 4, 8, 3);
  c.fillStyle = "#ffffff";
  c.fillRect(x + 8, y + 8, 2, 4);
  c.fillRect(x + 6, y + 10, 6, 1);
  c.fillRect(x + 7, y + 11, 4, 1);
  c.fillRect(x + 8, y + 12, 2, 1);
}

export function downloadedIcon(c: CanvasRenderingContext2D, x: number, y: number, color: string) {
  panel(c, x, y + 2, 18, 15, 3, color);
  panel(c, x + 2, y + 4, 14, 10, 2, "#ffffff");
  c.fillStyle = color;
  c.fillRect(x + 8, y + 6, 2, 6);
  c.fillRect(x + 6, y + 8, 6, 2);
}
