import { expect, type Page } from "./test";
import { fileURLToPath } from "node:url";
import { test } from "./peers";
import { INK_AREA, SIDE_BTNS, TOOLS } from "../../client/src/apps/picturechat/layout";
import { bootIntoPictureChat, center, closeConsoleMenu, openConsoleMenu, tap } from "./helpers";

const btn = (id: string) => center(SIDE_BTNS.find((b) => b.id === id)!.r);

async function recordSounds(page: Page) {
  await page.evaluate(() => {
    const w = window as any;
    w.__sounds = [];
    w.__dualscreen.system.onSound((n: string) => w.__sounds.push(n));
  });
}
const sounds = (page: Page): Promise<string[]> => page.evaluate(() => (window as any).__sounds.slice());
const clearSounds = (page: Page) => page.evaluate(() => ((window as any).__sounds.length = 0));

const homebrewTone = fileURLToPath(new URL("../fixtures/roms/dist/dual-screen-input.nds", import.meta.url));

async function observeAudio(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({
      state: { profile: { nickname: "Tester", color: 4, message: "", birthMonth: 1, birthDay: 1, configured: true }, view: "flat" },
      version: 4,
    }));
    const contexts: AudioContext[] = [];
    const outputs: AnalyserNode[] = [];
    Object.assign(window, { audioProbe: { contexts, outputs } });
    window.AudioContext = class extends AudioContext {
      constructor(options?: AudioContextOptions) {
        super(options);
        contexts.push(this);
      }
    };
    // Observe each output bus independently while leaving the native graph live.
    GainNode.prototype.connect = new Proxy(GainNode.prototype.connect, {
      apply(connect, source: GainNode, args) {
        const ctx = source.context as AudioContext;
        if (args[0] === ctx.destination) {
          const analyser = ctx.createAnalyser();
          outputs.push(analyser);
          Reflect.apply(connect, source, [analyser]);
        }
        return Reflect.apply(connect, source, args);
      },
    });
  });
  await page.goto("/?s=AUDIO");
}

const audioStates = (page: Page): Promise<AudioContextState[]> => page.evaluate(() =>
  (window as any).audioProbe.contexts.map((ctx: AudioContext) => ctx.state));

const gamePeak = (page: Page): Promise<number> => page.evaluate(() => {
  const output: AnalyserNode | undefined = (window as any).audioProbe.outputs[1];
  if (!output) return 0;
  const samples = new Float32Array(output.fftSize);
  output.getFloatTimeDomainData(samples);
  return samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);
});

test("a trusted click unlocks the only audio context", async ({ page }) => {
  await observeAudio(page);
  const enable = page.getByRole("button", { name: "Enable sound" });
  await expect(enable).toBeVisible();
  await enable.evaluate(button => (button as HTMLButtonElement).click());
  expect(await audioStates(page)).toEqual([]);
  await enable.click();
  await expect.poll(() => audioStates(page)).toEqual(["running"]);
  await expect(enable).toBeHidden();
  await page.evaluate(() => (window as any).audioProbe.contexts[0].suspend());
  await expect(enable).toBeVisible();
  await enable.click();
  await expect.poll(() => audioStates(page)).toEqual(["running"]);
  await expect(enable).toBeHidden();
});

test("keyboard activation enables sound", async ({ page }) => {
  await observeAudio(page);
  const enable = page.getByRole("button", { name: "Enable sound" });
  await enable.focus();
  await expect(enable).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => audioStates(page)).toEqual(["running"]);
  await expect(enable).toBeHidden();
});

test.describe("touch unlock", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("one tap enables sound", async ({ page }) => {
    await observeAudio(page);
    const enable = page.getByRole("button", { name: "Enable sound" });
    await enable.tap();
    await expect.poll(() => audioStates(page)).toEqual(["running"]);
    await expect(enable).toBeHidden();
  });
});

test("the game launch gesture unlocks audio, with volume and lid and power gating", async ({ page }) => {
  await observeAudio(page);
  await openConsoleMenu(page);
  await page.getByTestId("games-chip").click();
  await page.getByTestId("games-file").setInputFiles(homebrewTone);
  await page.getByTestId("games-insert").click();
  await expect.poll(() => page.evaluate(() => !!(window as any).__dualscreen.system.cartridge)).toBe(true);
  await page.reload();
  await page.waitForFunction(() => (window as any).__dualscreen?.system.cartridge);
  await page.evaluate(() => (window as any).__dualscreen.system.powerOn("menu"));
  await closeConsoleMenu(page);
  expect(await audioStates(page)).toEqual([]);

  await tap(page, 128, 30);
  await expect.poll(() => audioStates(page)).toEqual(["running"]);
  // The test cartridge plays a steady homebrew tone through the real core.
  await expect.poll(() => gamePeak(page)).toBeGreaterThan(0.01);
  const normal = await gamePeak(page);

  await page.getByRole("button", { name: "System controls", exact: true }).click();
  const controls = page.getByRole("dialog", { name: "System controls" });
  const volume = controls.getByRole("slider", { name: "Volume" });
  await volume.press("Home");
  await expect.poll(() => gamePeak(page)).toBe(0);
  await volume.press("End");
  await expect.poll(() => gamePeak(page)).toBeGreaterThan(normal * 1.5);
  await controls.getByRole("button", { name: "Close lid" }).click();
  await expect.poll(() => gamePeak(page)).toBe(0);
  expect(await audioStates(page)).toEqual(["running"]);
  await controls.getByRole("button", { name: "Open lid" }).click();
  await expect.poll(() => gamePeak(page)).toBeGreaterThan(0.01);
  await controls.getByRole("button", { name: "Power off" }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.power)).toBe("off");
  await expect.poll(() => gamePeak(page)).toBe(0);
  expect(await audioStates(page)).toEqual(["running"]);
});

/** One-line payload whose single inked pixel uses the given ink index. */
function payload(ink: number) {
  const px = new Uint8Array(228 * 16);
  px[5] = ink;
  const runs: number[] = [];
  for (let i = 0; i < px.length; ) {
    let r = 1;
    while (i + r < px.length && px[i + r] === px[i] && r < 255) r++;
    runs.push(r, px[i]);
    i += r;
  }
  return Buffer.from(runs).toString("base64");
}

test("PictureChat draws silently and plays distinct action and message sounds", async ({ page: ami, newPeer }) => {
  const session = "SND" + Math.random().toString(36).slice(2, 8).toUpperCase();
  const bob = await newPeer();
  await bootIntoPictureChat(ami, session, "Ami", 3);
  await bootIntoPictureChat(bob, session, "Bob", 11);
  await recordSounds(ami);

  await ami.evaluate(() => (window as any).__dualscreen.getNet().join(0));
  await expect.poll(() => sounds(ami)).toContain("enter");

  await bob.evaluate(() => (window as any).__dualscreen.getNet().join(0));
  await expect.poll(() => sounds(ami)).toContain("join");

  await clearSounds(ami);
  await ami.keyboard.press("q");
  await ami.keyboard.press("Backspace");
  expect(await sounds(ami)).toEqual(["key", "key"]);

  const box = (await ami.getByTestId("flat-bottom").boundingBox())!;
  const at = (x: number, y: number) => [box.x + ((INK_AREA.x + x) / 256) * box.width, box.y + ((INK_AREA.y + y) / 192) * box.height] as const;
  const silentStroke = async () => {
    await clearSounds(ami);
    await ami.mouse.move(...at(20, 20));
    await ami.mouse.down();
    await ami.waitForTimeout(60);
    await ami.mouse.move(...at(40, 30), { steps: 6 });
    await ami.mouse.up();
    expect(await sounds(ami)).toEqual([]);
  };
  await silentStroke();
  const eraser = center(TOOLS.find((t) => t.id === "eraser")!.r);
  await tap(ami, eraser.x, eraser.y);
  await silentStroke();

  await clearSounds(ami);
  const clear = btn("clear");
  await tap(ami, clear.x, clear.y);
  await expect.poll(() => sounds(ami)).toContain("clear");

  // Plain ink → normal receive; rainbow ink → the rainbow sound.
  await clearSounds(ami);
  await bob.evaluate((d) => (window as any).__dualscreen.getNet().send(228, 16, d), payload(1));
  await expect.poll(() => sounds(ami)).toContain("receive");
  await bob.waitForTimeout(300);
  await bob.evaluate((d) => (window as any).__dualscreen.getNet().send(228, 16, d), payload(2));
  await expect.poll(() => sounds(ami)).toContain("receiveRainbow");

  await clearSounds(ami);
  const up = center(TOOLS.find((t) => t.id === "up")!.r);
  await tap(ami, up.x, up.y);
  await expect.poll(() => sounds(ami)).toContain("scroll");

  await clearSounds(ami);
  const copy = btn("copy");
  await tap(ami, copy.x, copy.y);
  await expect.poll(() => sounds(ami)).toContain("copy");

  await clearSounds(ami);
  const send = btn("send");
  await tap(ami, send.x, send.y);
  await expect.poll(() => sounds(ami)).toContain("send");
});

test("browser tests stay silent on the developer's speakers", async ({ browser, page }) => {
  const silent = () => {
    const ctx = new AudioContext();
    const out = ctx.destination as unknown as GainNode;
    return out instanceof GainNode && out.gain.value === 0 && ctx.destination === out;
  };
  await page.goto("/?s=SILENT");
  expect(await page.evaluate(silent)).toBe(true);
  const phone = await browser.newContext();
  try {
    const other = await phone.newPage();
    await other.goto(page.url());
    expect(await other.evaluate(silent)).toBe(true);
  } finally {
    await phone.close();
  }
});
