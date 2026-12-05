// Every browser test imports `test` from here instead of @playwright/test.
// Playwright mutes Chromium but not WebKit, so tests that play UI sounds or run a game would
// otherwise come out of the developer's speakers (as a buzz when a loaded machine starves the
// emulator's audio). Each AudioContext's `destination` becomes a silent gain node in front of the
// real output: the graph, its timing and anything a test measures before the output stay the same.
import { test as base, type Browser, type BrowserContext } from "@playwright/test";

export * from "@playwright/test";

function muteAudio() {
  // The default context may come through both fixtures below; patch once.
  const flag = Symbol.for("dualscreen.e2e.mutedAudio");
  if ((BaseAudioContext.prototype as unknown as Record<symbol, boolean>)[flag]) return;
  (BaseAudioContext.prototype as unknown as Record<symbol, boolean>)[flag] = true;
  const descriptor = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, "destination");
  if (!descriptor?.get) return;
  const output = descriptor.get;
  const muted = new WeakMap<BaseAudioContext, GainNode>();
  Object.defineProperty(BaseAudioContext.prototype, "destination", {
    configurable: true,
    get(this: BaseAudioContext) {
      // Offline rendering produces data, not sound; leave it untouched.
      if (!(this instanceof AudioContext)) return output.call(this);
      let gain = muted.get(this);
      if (!gain) {
        gain = new GainNode(this, { gain: 0 });
        muted.set(this, gain);
        AudioNode.prototype.connect.call(gain, output.call(this));
      }
      return gain;
    },
  });
}

async function quiet(context: BrowserContext) {
  await context.addInitScript(muteAudio);
  return context;
}

export const test = base.extend<object, { browser: Browser }>({
  // Contexts a test creates itself (phones, second players).
  browser: [async ({ browser }, use) => {
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (options) => quiet(await newContext(options));
    await use(browser);
  }, { scope: "worker" }],
  // The default per-test context.
  context: async ({ context }, use) => use(await quiet(context)),
});
