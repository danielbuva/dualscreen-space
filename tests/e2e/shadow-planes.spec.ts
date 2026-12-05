import { expect, test } from "@playwright/test";
import { openConsoleMenu } from "./helpers";

test("the floor and both shadow surfaces clear all four resting models", async ({ page }) => {
  test.skip(process.env.VITE_SCENE_HOOK !== "1", "Requires the instrumented renderer to measure the actual world-space meshes.");
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 5, state: { hardware: { model: "lite" } } }));
    localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "high", overrides: {} }));
  });
  await page.goto("/?s=SHADOWS");
  await page.waitForFunction(() => (window as any).__scene?.rendered);
  await openConsoleMenu(page);
  for (const model of ["lite", "phat", "dsi", "dsixl"]) {
    if (await page.getByTestId(`console-model-${model}`).getAttribute("aria-pressed") !== "true") {
      await page.evaluate(() => {
        const debug = window as any;
        debug.previousShadowModel = debug.__scene.model.getObjectByName("Console lid");
      });
      await page.getByTestId(`console-model-${model}`).click();
      await page.waitForFunction(() => {
        const debug = window as any;
        return debug.__scene.rendered && debug.__scene.model.getObjectByName("Console lid") !== debug.previousShadowModel;
      });
    }
    const separation = await page.evaluate(() => {
      const { model, scene } = (window as any).__scene;
      const surfaceNames = ["Console table", "Console ground contact", "Console ground shadow"];
      const point = model.position.clone();
      const shell = model.getObjectByName("Console lid").parent;
      shell.updateWorldMatrix(true, true);
      let bottom = Infinity;
      shell.traverseVisible((object: any) => {
        if (!object.isMesh) return;
        const positions = object.geometry.getAttribute("position");
        for (let i = 0; i < positions.count; i++) {
          point.fromBufferAttribute(positions, i).applyMatrix4(object.matrixWorld);
          bottom = Math.min(bottom, point.y);
        }
      });
      const surfaces = surfaceNames.map(name => scene.getObjectByName(name).getWorldPosition(point).y);
      return surfaces.map(y => bottom - y);
    });
    expect(Math.min(...separation), model).toBeGreaterThan(0.002);
  }

  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Graphics", exact: true }).click();
  const evenLighting = page.getByRole("checkbox", { name: "Even lighting" });
  const lighting = () => page.evaluate(() => {
    const { scene, gl } = (window as any).__scene;
    const lights: string[] = [];
    scene.traverseVisible((object: any) => { if (object.isLight) lights.push(object.type); });
    return {
      lights, shadowMap: gl.shadowMap.enabled, groundShadow: !!scene.getObjectByName("Console ground contact"),
      neutralReflection: !!scene.environment?.isDataTexture,
    };
  });
  await evenLighting.check();
  await expect.poll(lighting).toEqual({
    lights: ["AmbientLight"], shadowMap: false, groundShadow: false, neutralReflection: true,
  });
  await evenLighting.uncheck();
  await expect.poll(lighting).toMatchObject({ shadowMap: true, groundShadow: true, neutralReflection: false });
});
