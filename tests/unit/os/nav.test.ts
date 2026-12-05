import { describe, expect, it } from "vitest";
import { spatialNext } from "../../../client/src/os/ui/nav";

// The DS Lite menu layout (bottom screen).
const card = { x: 20, y: 8, w: 216, h: 44 };
const chat = { x: 20, y: 58, w: 104, h: 60 };
const dl = { x: 132, y: 58, w: 104, h: 60 };
const gba = { x: 20, y: 124, w: 216, h: 38 };
const bright = { x: 8, y: 167, w: 22, h: 22 };
const settings = { x: 117, y: 167, w: 22, h: 22 };
const alarm = { x: 226, y: 167, w: 22, h: 22 };
const shop = { x: 154, y: 167, w: 58, h: 22 };
const R = [card, chat, dl, gba, bright, settings, alarm, shop];

describe("spatialNext (menu D-pad)", () => {
  it("moves between the two middle buttons", () => {
    expect(spatialNext(R, 1, "RIGHT")).toBe(2);
    expect(spatialNext(R, 2, "LEFT")).toBe(1);
  });
  it("moves vertically through the stack", () => {
    expect(spatialNext(R, 0, "DOWN")).toBe(1);
    expect(spatialNext(R, 1, "DOWN")).toBe(3);
    expect(spatialNext(R, 3, "UP")).toBe(1);
    expect(spatialNext(R, 2, "UP")).toBe(0);
  });
  it("reaches the small bottom buttons and walks along them", () => {
    expect(spatialNext(R, 3, "DOWN")).toBe(5);
    expect(spatialNext(R, 5, "LEFT")).toBe(4);
    expect(spatialNext(R, 5, "RIGHT")).toBe(7);
    expect(spatialNext(R, 7, "RIGHT")).toBe(6);
  });
  it("stays put at an edge", () => {
    expect(spatialNext(R, 0, "UP")).toBe(0);
    expect(spatialNext(R, 6, "RIGHT")).toBe(6);
  });
});
