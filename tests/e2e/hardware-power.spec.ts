import { expect, test } from "./test";
import { useLowGraphics } from "./helpers";

for (const model of ["lite", "phat", "dsi", "dsixl"] as const) {
  test(`${model} physical power reaches the correct OS action`, async ({ page }) => {
    test.skip(process.env.VITE_SCENE_HOOK !== "1", "Projects the physical power control using the instrumented scene.");
    test.setTimeout(85_000);
    await useLowGraphics(page);
    await page.setViewportSize({ width: 1000, height: 700 });
    await page.addInitScript(model => localStorage.setItem("dualscreen:v1", JSON.stringify({
      state: { hardware: { model } }, version: 5,
    })), model);
    await page.goto("/?s=HARDWAREPOWER");
    await page.waitForFunction(() => (window as any).__scene?.rendered);
    const button = await page.evaluate(model => {
      const { model: body, camera, controls, gl } = (window as any).__scene;
      controls.dispatchEvent({ type: "start" });
      const position = camera.position.clone().set(model === "lite" ? 22 : 2, 24, 24);
      camera.position.copy(position.add(controls.target));
      controls.update();
      camera.updateMatrixWorld();
      const mesh = body.getObjectsByProperty("isMesh", true)
        .find((part: any) => part.userData.control === "power");
      mesh.geometry.computeBoundingBox();
      const point = mesh.localToWorld(mesh.geometry.boundingBox.getCenter(mesh.position.clone())).project(camera);
      const rect = gl.domElement.getBoundingClientRect();
      return { x: rect.left + (1 + point.x) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 };
    }, model);
    const state = () => page.evaluate(() => {
      const { system } = (window as any).__dualscreen;
      return { power: system.power, app: system.activeAppId, fading: system.shuttingDownNow };
    });
    await page.mouse.click(button.x, button.y);
    await expect.poll(async () => (await state()).power).toBe("on");
    await page.evaluate(() => (window as any).__dualscreen.system.launch("menu"));

    if (model === "dsi" || model === "dsixl") {
      await page.evaluate(() => {
        const { system } = (window as any).__dualscreen;
        system.register("power-probe", () => ({
          id: "power-probe", start() {}, stop() {}, frame: () => false, touch() {}, button() {},
        }));
        system.launch("power-probe");
      });
      await page.mouse.click(button.x, button.y);
      await expect.poll(state).toEqual({ power: "on", app: "menu", fading: false });
    }

    await page.evaluate(() => {
      const { system } = (window as any).__dualscreen;
      const phases: string[] = [];
      system.subscribe(() => phases.push(system.shuttingDownNow ? "fade" : system.power));
      (window as any).__powerPhases = phases;
    });
    await page.mouse.move(button.x, button.y);
    await page.mouse.down();
    if (model === "dsi" || model === "dsixl") {
      expect((await state()).fading).toBe(false);
      await expect.poll(async () => (await state()).power).toBe("off");
    }
    await page.mouse.up();
    await expect.poll(async () => (await state()).power).toBe("off");
    expect(await page.evaluate(() => (window as any).__powerPhases)).toContain("fade");
  });
}
