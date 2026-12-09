import type { ConsoleModel } from "../../store/profile";
import { DS_DIMENSIONS, lowerShellThickness } from "./dimensions";
import { encode } from "./persistentMemo";

const partsByModel = {
  lite: async () => {
    const [{ liteShellPart }, { litePanPart, litePanDecalPart }] = await Promise.all([import("./DSLite"), import("./liteUnderside")]);
    return [liteShellPart, litePanPart, litePanDecalPart];
  },
  phat: async () => {
    const [{ shellPart, deckPart }, { originalInsertsPart }] = await Promise.all([import("./OriginalDS"), import("./originalDSUnderside")]);
    return [shellPart, deckPart, originalInsertsPart];
  },
  dsi: async () => {
    const [{ shellPart, deckPart }, { dsiPanPart }] = await Promise.all([import("./DSi"), import("./dsiUnderside")]);
    return [shellPart, deckPart, dsiPanPart];
  },
  dsixl: async () => {
    const [{ shellPart }, { dsiXLPanPart }] = await Promise.all([import("./DSiXL"), import("./dsiXLUnderside")]);
    return [shellPart, dsiXLPanPart];
  },
};
export const geometryModels = Object.keys(partsByModel) as ConsoleModel[];

/**
 * Parts that are not in the downloaded assets because they would add hundreds
 * of kilobytes, but take tens of milliseconds to build. A worker builds them
 * while the preview downloads, keeping that work off the first live frame.
 */
const extraPartsByModel: Partial<Record<ConsoleModel, () => Promise<{ id: string; create(preview?: boolean): unknown }[]>>> = {
  lite: async () => [(await import("./DSLite")).liteKnucklePart],
  phat: async () => [(await import("./originalDSUnderside")).originalTrayPart(lowerShellThickness(DS_DIMENSIONS.baseThickness, true))],
  dsixl: async () => [(await import("./DSiXL")).deckPart],
};

export async function makeExtraShapes(model: ConsoleModel) {
  const parts = await extraPartsByModel[model]?.() ?? [];
  return Object.fromEntries(parts.map(({ id, create }) => {
    const value = encode(create());
    if (!value) throw new Error(`Cannot serialize console geometry ${id}`);
    return [id, value];
  }));
}

export async function makeModelShapes(model: ConsoleModel, preview = false) {
  const parts = await partsByModel[model]();
  return Object.fromEntries(parts.map(({ id, create }) => {
    const value = encode(create(preview));
    if (!value) throw new Error(`Cannot serialize console geometry ${id}`);
    return [id, value];
  }));
}
