import type { CartridgePlatform } from "../../library/types";
import type { ConsoleModel } from "../../store/profile";

export const ADVANCE_SLOT_MESSAGE = "Advance cartridges fit the lower slot on DualScreen and DualScreen Lite. Choose one of those models to play.";

export function cartridgeFits(platform: CartridgePlatform | undefined, model: ConsoleModel) {
  return platform !== "gba" || model === "phat" || model === "lite";
}
