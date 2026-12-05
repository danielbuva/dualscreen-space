import { openConsoleMenu } from "./helpers";
import { expect, test } from "@playwright/test";

test("the DS Lite stylus can be removed and returned from the keyboard", async ({ browserName, page }) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 5, state: { hardware: { model: "lite" } } }));
    localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "low", overrides: {} }));
  });
  await page.goto("/");
  await expect(page.locator(".startup-scene.live")).toBeAttached({ timeout: 35_000 });
  await openConsoleMenu(page);
  const accessories = page.getByRole("button", { name: "Accessories", exact: true });
  await accessories.focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("region", { name: "Console accessories" });
  const remove = panel.getByRole("button", { name: "Remove stylus", exact: true });
  const replace = panel.getByRole("button", { name: "Return stylus", exact: true });
  await expect(remove).toBeEnabled();

  // A production build with VITE_SCENE_HOOK=1 can verify the animated model pose.
  const inspectScene = await page.evaluate(() => !!(window as any).__scene);
  if (process.env.VITE_SCENE_HOOK === "1") expect(inspectScene).toBe(true);
  const travel = () => page.evaluate(() => {
    let position = -1;
    (window as any).__scene.model.traverse((part: {
      userData: { control?: string };
      parent?: { position: { x: number } };
    }) => {
      if (part.userData.control === "stylus" && part.parent) position = part.parent.position.x;
    });
    return position;
  });
  if (inspectScene) await expect.poll(travel).toBe(0);

  await page.keyboard.press("Tab");
  // A browser may stop on the native scrollable region before its first button.
  if (await panel.evaluate((region) => region === document.activeElement)) {
    await page.keyboard.press("Tab");
  }
  // Safari also supports Option-Tab when regular Tab skips buttons.
  if (browserName === "webkit" && !await remove.evaluate((button) => button === document.activeElement)) {
    await accessories.press("Alt+Tab");
  }
  await expect(remove).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(replace).toBeFocused();
  if (inspectScene) await expect.poll(travel, { timeout: 10_000 }).toBeCloseTo(8.85, 2);

  await page.keyboard.press("Space");
  await expect(remove).toBeFocused();
  if (inspectScene) await expect.poll(travel, { timeout: 10_000 }).toBeCloseTo(0, 2);

  await openConsoleMenu(page);
  await page.getByTestId("console-model-phat").click();
  if (await accessories.getAttribute("aria-expanded") === "false") await accessories.click();
  await expect(remove).toBeEnabled({ timeout: 15_000 });
});

for (const [model, label, distance] of [["lite", "DS Lite", 8.85], ["phat", "Original DS", 7.60], ["dsi", "DSi", 9.28], ["dsixl", "DSi XL", 9.72]] as const) {
  const name = label + " stylus";
  test(`the selected ${label} keeps its withdrawn stylus when detail changes`, async ({ page }) => {
    test.setTimeout(100_000);
    await page.addInitScript(model => {
      localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "low", overrides: {} }));
      localStorage.setItem("dualscreen:v1", JSON.stringify({ state: { hardware: { model } }, version: 4 }));
    }, model);
    await page.goto("/?s=TWL004");
    await expect(page.locator(".startup-scene.live")).toBeAttached({ timeout: 40_000 });
    await openConsoleMenu(page);
    const accessories = page.getByRole("button", { name: "Accessories", exact: true });
    await accessories.click();
    const panel = page.getByRole("region", { name: "Console accessories" });
    const remove = panel.getByRole("button", { name: "Remove stylus" });
    const replace = panel.getByRole("button", { name: "Return stylus" });
    await remove.press("Enter");
    await expect(replace).toBeFocused();
    const instrumented = await page.evaluate(() => !!(window as any).__scene);
    const offset = () => page.evaluate(name => (window as any).__scene.model.getObjectByName(name)?.position.x, name);
    if (instrumented) await expect.poll(offset).toBeCloseTo(distance, 2);
    await accessories.click();
    await openConsoleMenu(page);
    await page.getByRole("button", { name: "Graphics", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Graphics" });
    const preset = dialog.getByRole("combobox", { name: "Preset", exact: true });
    await expect(preset).toHaveValue("low");
    await preset.selectOption("high");
    if (instrumented) await expect.poll(() => page.evaluate(() => (window as any).__scene.quality),
      { timeout: 45_000 }).toBe("final");
    await dialog.getByRole("button", { name: "Close graphics settings" }).click();
    await openConsoleMenu(page);
    await expect(page.getByTestId(`console-model-${model}`)).toHaveAttribute("aria-pressed", "true");
    await accessories.click();
    await expect(replace).toBeVisible();
    if (instrumented) await expect.poll(offset).toBeCloseTo(distance, 2);
    await replace.press("Space");
    await expect(remove).toBeFocused();
    if (instrumented) await expect.poll(offset, { timeout: 15_000 }).toBe(0);
    await remove.press("Enter");
    await expect(replace).toBeVisible();
    await openConsoleMenu(page);
    await page.getByTestId(`console-model-${model === "phat" ? "dsi" : "phat"}`).click();
    if (await accessories.getAttribute("aria-expanded") === "false") await accessories.click();
    await expect(remove).toBeEnabled({ timeout: 25_000 });
  });

  test(`the ${label} pull tab follows real pointer travel and returns to its socket`, async ({ page }) => {
    test.skip(process.env.VITE_SCENE_HOOK !== "1", "The fixed inspection camera requires the instrumented production build.");
    test.setTimeout(65_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(model => {
      localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "low", overrides: {} }));
      localStorage.setItem("dualscreen:v1", JSON.stringify({ state: { hardware: { model } }, version: 4 }));
    }, model);
    await page.goto("/?s=TWLDRAG");
    await expect(page.locator(".startup-scene.live")).toBeAttached({ timeout: 40_000 });
    const [seated, midpoint, withdrawn] = await page.evaluate(({ name, distance, rear }) => {
      const { model, camera, controls, gl } = (window as any).__scene;
      const stylus = model.getObjectByName(name);
      const grip = stylus.children.find((mesh: any) => mesh.visible);
      grip.geometry.computeBoundingBox();
      const bounds = grip.geometry.boundingBox;
      const point = bounds.getCenter(grip.position.clone());
      point.y = rear ? bounds.max.y : bounds.min.y;
      // Frame the underside and the complete pull within the canvas.
      const points = [0, distance / 2, distance].map(x => stylus.localToWorld(point.clone().add(point.clone().set(x, 0, 0))));
      controls.dispatchEvent({ type: "start" });
      controls.maxPolarAngle = Math.PI;
      controls.target.copy(points[1]);
      camera.position.copy(controls.target).add(point.clone().set(12, -17, rear ? -24 : 24));
      controls.update();
      camera.updateMatrixWorld();
      const rect = gl.domElement.getBoundingClientRect();
      return points.map(p => {
        p.project(camera);
        return { x: rect.left + (p.x + 1) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2 };
      });
    }, { name, distance, rear: model === "phat" });
    const travel = () => page.evaluate(name => (window as any).__scene.model.getObjectByName(name).position.x, name);
    await page.mouse.move(seated.x, seated.y);
    await page.mouse.down();
    await page.mouse.move(midpoint.x, midpoint.y, { steps: 5 });
    await expect.poll(travel).toBeCloseTo(distance / 2, 1);
    await page.mouse.move(withdrawn.x, withdrawn.y, { steps: 5 });
    await page.mouse.up();
    await expect.poll(travel).toBeCloseTo(distance, 2);
    const silo = await page.waitForFunction(() => {
      const { model, camera, gl } = (window as any).__scene;
      const opening = model.getObjectsByProperty("isMesh", true)
        .find((part: any) => part.userData.control === "stylus-silo");
      if (!opening?.visible) return null;
      const point = opening.getWorldPosition(opening.position.clone()).project(camera);
      const rect = gl.domElement.getBoundingClientRect();
      return { x: rect.left + (point.x + 1) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 };
    });
    const opening = await silo.jsonValue();
    await page.mouse.click(opening.x, opening.y);
    await expect.poll(travel, { timeout: 10_000 }).toBe(0);
    await openConsoleMenu(page);
    await expect(page.getByTestId(`console-model-${model}`)).toHaveAttribute("aria-pressed", "true");
  });
}

test("an undocked stylus tracks the pointer and sends strokes at the tip", async ({ page }) => {
  test.skip(process.env.VITE_SCENE_HOOK !== "1", "Projects the stylus tip using the instrumented scene.");
  test.setTimeout(85_000);
  await page.addInitScript(() => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 5, state: { hardware: { model: "lite" } } }));
    localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "low", overrides: {} }));
  });
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto("/?s=STYLUSSTROKE");
  await page.waitForFunction(() => (window as any).__scene?.rendered);
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Accessories", exact: true }).click();
  await page.getByRole("button", { name: "Remove stylus" }).click();
  await page.getByTestId("side-menu-toggle").click();

  await page.evaluate(() => {
    const { system } = (window as any).__dualscreen;
    const touches: unknown[] = [];
    system.register("stylus-probe", () => ({
      id: "stylus-probe", start() {}, stop() {}, frame: () => false,
      touch(event: unknown) { touches.push(event); }, button() {}, touches,
    }));
    system.powerOn("stylus-probe");
  });
  const start = { x: 88, y: 102 }, end = { x: 164, y: 120 };
  const [a, b] = await page.evaluate(points => points.map(p => (window as any).__dualscreen.projectScreens(p).touchPoint), [start, end]);
  await page.mouse.move(a.x, a.y);
  const tip = () => page.evaluate(() => {
    const { model, camera, gl } = (window as any).__scene;
    const pen = model.getObjectByName("Stylus pointer");
    if (!pen.visible) return null;
    const point = pen.localToWorld(pen.position.clone().fromArray(pen.userData.tip)).project(camera);
    const rect = gl.domElement.getBoundingClientRect();
    return [rect.left + (point.x + 1) * rect.width / 2, rect.top + (1 - point.y) * rect.height / 2];
  });
  await expect.poll(async () => {
    const point = await tip();
    return point ? Math.hypot(point[0] - a.x, point[1] - a.y) : Infinity;
  }).toBeLessThan(1);
  const canvas = page.locator(".stage canvas");
  await expect(canvas).toHaveCSS("cursor", "none");
  await page.mouse.down();
  await page.mouse.move(b.x, b.y);
  await page.mouse.up();
  const touches = await page.evaluate(() => (window as any).__dualscreen.system.app.touches);
  expect(touches.map(({ phase }: { phase: string }) => phase)).toEqual(["down", "move", "up"]);
  expect(touches[0].x).toBeCloseTo(start.x, 0);
  expect(touches[0].y).toBeCloseTo(start.y, 0);
  expect(touches[2].x).toBeCloseTo(end.x, 0);
  expect(touches[2].y).toBeCloseTo(end.y, 0);
});
