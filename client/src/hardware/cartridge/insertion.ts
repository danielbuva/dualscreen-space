type SlotPhase = "inserted" | "unlatched";

export type InsertionState =
  | { phase: "idle" }
  | { phase: "held" | "aligning" | "inserting" | "latching" | SlotPhase; cartridgeId: string }
  | { phase: "pressing"; cartridgeId: string; from: SlotPhase }
  | { phase: "ejecting"; cartridgeId: string; from: SlotPhase | "inserting"; nextId?: string }
  | { phase: "returning"; cartridgeId: string; nextId?: string };

export type InsertionEvent =
  | { type: "pickUp" | "insert"; cartridgeId: string }
  | { type: "align" | "aligned" | "latch" | "seated" | "press" | "release" | "cancelPress" | "pulledClear"
    | "eject" | "extracted" | "withdraw" | "drop" | "returned" | "reset" };

export function advanceInsertion(state: InsertionState, event: InsertionEvent): InsertionState {
  if (event.type === "reset") return { phase: "idle" };
  if (state.phase === "idle") {
    if (event.type === "pickUp") return { phase: "held", cartridgeId: event.cartridgeId };
    if (event.type === "insert") return { phase: "aligning", cartridgeId: event.cartridgeId };
    return state;
  }

  const { cartridgeId } = state;
  switch (state.phase) {
    case "held":
      if (event.type === "align") return { phase: "aligning", cartridgeId };
      if (event.type === "aligned") return { phase: "inserting", cartridgeId };
      if (event.type === "latch") return { phase: "latching", cartridgeId };
      if (event.type === "withdraw") return { phase: "ejecting", cartridgeId, from: "inserting" };
      if (event.type === "drop") return { phase: "returning", cartridgeId };
      if (event.type === "insert") {
        if (event.cartridgeId === cartridgeId) return { phase: "aligning", cartridgeId };
        return { phase: "returning", cartridgeId, nextId: event.cartridgeId };
      }
      break;
    case "aligning":
      if (event.type === "aligned") return { phase: "inserting", cartridgeId };
      if (event.type === "pickUp" && event.cartridgeId === cartridgeId) return { phase: "held", cartridgeId };
      break;
    case "latching":
      if (event.type === "press") return { phase: "pressing", cartridgeId, from: "inserted" };
      if (event.type === "seated") return { phase: "inserted", cartridgeId };
      if (event.type === "pickUp" && event.cartridgeId === cartridgeId) return { phase: "held", cartridgeId };
      break;
    case "inserting":
      if (event.type === "latch") return { phase: "latching", cartridgeId };
      if (event.type === "pickUp" && event.cartridgeId === cartridgeId) return { phase: "held", cartridgeId };
      break;
    case "inserted":
    case "unlatched":
      if (event.type === "press") return { phase: "pressing", cartridgeId, from: state.phase };
      if (event.type === "eject") return { phase: "ejecting", cartridgeId, from: state.phase };
      if (event.type === "insert" && event.cartridgeId !== cartridgeId) {
        return { phase: "ejecting", cartridgeId, from: state.phase, nextId: event.cartridgeId };
      }
      break;
    case "pressing":
      if (event.type === "cancelPress") return { phase: state.from, cartridgeId };
      if (event.type === "release") return { phase: state.from === "inserted" ? "unlatched" : "latching", cartridgeId };
      if (event.type === "pulledClear" || (event.type === "extracted" && state.from === "unlatched")) return { phase: "held", cartridgeId };
      break;
    case "ejecting":
      if (event.type === "extracted") return { phase: "returning", cartridgeId, nextId: state.nextId };
      if (event.type === "pickUp" && event.cartridgeId === cartridgeId && state.from === "inserting") {
        return { phase: "held", cartridgeId };
      }
      break;
    case "returning":
      if (event.type === "pickUp" && event.cartridgeId === cartridgeId) return { phase: "held", cartridgeId };
      if (event.type === "returned") {
        return state.nextId === undefined ? { phase: "idle" } : { phase: "aligning", cartridgeId: state.nextId };
      }
      break;
  }
  return state;
}
