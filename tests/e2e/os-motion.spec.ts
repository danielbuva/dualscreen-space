import { expect, test } from "./test";
import type { System } from "../../client/src/os/System";

test("Settings keeps both LCDs aligned when Back reverses a page push", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 4, state: { view: "flat" } }));
  });
  await page.goto("/?s=MOTION");
  await expect(page.getByTestId("flat-bottom")).toBeVisible();
  await page.evaluate(() => {
    const system: System = (window as any).__dualscreen.system;
    system.powerOn("settings");
  });
  await page.waitForFunction(() => (window as any).__dualscreen.system.activeAppId === "settings");
  await page.clock.install();
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 100)));
  await page.clock.runFor(32);

  // Crop above the fixed Back/OK footer to compare just the moving pages.
  const shots = await page.evaluate(() => {
    const system: System = (window as any).__dualscreen.system;
    const capture = () => Object.values(system.screens).map((screen, i) => {
      const canvas = document.createElement("canvas");
      canvas.width = 256;
      canvas.height = i === 0 ? 192 : 160;
      canvas.getContext("2d")!.drawImage(screen.canvas, 0, 0);
      return canvas.toDataURL();
    });
    const press = (button: "A" | "B") => {
      system.button(button, true);
      system.button(button, false);
    };
    // A slow runner can pause the clock mid power-on; settle before the baseline.
    for (let i = 0; i < 4; i++) system.frame(0.5, performance.now());
    const root = capture();
    press("A");
    system.frame(0.033, performance.now());
    const moving = capture();
    press("B");
    system.frame(0, performance.now());
    const reversing = capture();
    system.frame(0.15, performance.now());
    const returned = capture();
    return { root, moving, reversing, returned };
  });
  expect(shots.moving[0]).not.toEqual(shots.root[0]);
  expect(shots.moving[1]).not.toEqual(shots.root[1]);
  expect(shots.reversing).toEqual(shots.moving);
  expect(shots.returned).toEqual(shots.root);
});
