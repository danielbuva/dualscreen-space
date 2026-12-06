import { registerLazyRoute } from "../../os/lazyRoute";

/**
 * Flipbook's menu route. Only this registration is in the startup bundle;
 * the app loads when its icon is opened and nothing is fetched before then.
 */
export function registerFlipbookRoute() {
  registerLazyRoute("flipbook", (model) => import("./FlipbookApp").then(({ openFlipbook }) => openFlipbook(model)), {
    name: "Flipbook", top: "#fffaf0", bottom: "#fffaf0", ink: "#40302a", edge: "#c9a982",
  });
}
