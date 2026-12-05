import { describe, expect, it } from "vitest";
import { advanceInsertion, type InsertionEvent, type InsertionState } from "../../../client/src/hardware/cartridge/insertion";

const idle: InsertionState = { phase: "idle" };

function steps(events: InsertionEvent[], start: InsertionState = idle) {
  const states = [start];
  for (const event of events) states.push(advanceInsertion(states[states.length - 1], event));
  return states.slice(1);
}

describe("cartridge insertion state", () => {
  it("holds, aligns, seats, ejects and returns one card", () => {
    const states = steps([{ type: "pickUp", cartridgeId: "card-a" }, { type: "align" }, { type: "aligned" },
      { type: "latch" }, { type: "seated" }, { type: "eject" }, { type: "extracted" }, { type: "returned" }]);
    expect(states.map((state) => state.phase)).toEqual(["held", "aligning", "inserting", "latching", "inserted", "ejecting", "returning", "idle"]);
    expect(states.slice(0, -1).every((state) => state.phase !== "idle" && state.cartridgeId === "card-a")).toBe(true);
  });

  it("runs the same seating stages for the imperative action and handles replacement", () => {
    const states = steps([{ type: "insert", cartridgeId: "card-a" }, { type: "aligned" }, { type: "latch" }, { type: "seated" },
      { type: "insert", cartridgeId: "card-b" }, { type: "extracted" }, { type: "returned" },
      { type: "aligned" }, { type: "latch" }, { type: "seated" }]);
    expect(states.map((state) => state.phase)).toEqual(["aligning", "inserting", "latching", "inserted", "ejecting", "returning", "aligning", "inserting", "latching", "inserted"]);
    expect(states[6]).toEqual({ phase: "aligning", cartridgeId: "card-b" });
    expect(states[9]).toEqual({ phase: "inserted", cartridgeId: "card-b" });
  });

  it("only toggles the latch on release and can pick up the card after the pop", () => {
    const seated = { phase: "inserted", cartridgeId: "card-a" } as const;
    const [pressed, cancelled] = steps([{ type: "press" }, { type: "cancelPress" }], seated);
    expect(pressed).toMatchObject({ phase: "pressing", from: "inserted" });
    expect(cancelled).toEqual(seated);

    const [, popped, , relatching, latched] = steps(
      [{ type: "press" }, { type: "release" }, { type: "press" }, { type: "release" }, { type: "seated" }], seated,
    );
    expect(popped.phase).toBe("unlatched");
    expect(relatching.phase).toBe("latching");
    expect(latched).toEqual(seated);
    expect(steps([{ type: "press" }, { type: "extracted" }], popped).at(-1)).toEqual({ phase: "held", cartridgeId: "card-a" });
  });

  it("lets a pointer take over the same card during shortcut insertion", () => {
    const states = steps([{ type: "insert", cartridgeId: "card-a" }, { type: "aligned" },
      { type: "pickUp", cartridgeId: "card-a" }, { type: "withdraw" }, { type: "extracted" }, { type: "returned" }]);
    expect(states.map(({ phase }) => phase)).toEqual(["aligning", "inserting", "held", "ejecting", "returning", "idle"]);
  });

  it("allows a friction-fit cartridge to be pulled straight from the seated position", () => {
    const seated = { phase: "inserted", cartridgeId: "advance" } as const;
    expect(steps([{ type: "press" }, { type: "pulledClear" }], seated)).toEqual([
      { phase: "pressing", from: "inserted", cartridgeId: "advance" },
      { phase: "held", cartridgeId: "advance" },
    ]);
  });

  it("returns a dropped card and rejects duplicate or out-of-order events", () => {
    expect(steps([{ type: "pickUp", cartridgeId: "card-a" }, { type: "drop" }, { type: "returned" }]).at(-1)).toEqual(idle);
    expect(advanceInsertion(idle, { type: "eject" })).toBe(idle);
    const inserting = { phase: "inserting", cartridgeId: "card-a" } as const;
    expect(advanceInsertion(inserting, { type: "insert", cartridgeId: "card-b" })).toBe(inserting);
    expect(advanceInsertion(inserting, { type: "reset" })).toEqual(idle);
    const inserted = { phase: "inserted", cartridgeId: "card-a" } as const;
    expect(advanceInsertion(inserted, { type: "insert", cartridgeId: "card-a" })).toBe(inserted);
  });
});
