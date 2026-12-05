import { expect, test, type Page } from "@playwright/test";
import { BASE_BOTTOM } from "../../client/src/hardware/dims";
import { openConsoleMenu, useLowGraphics } from "./helpers";

async function accessoryPose(page: Page) {
  return page.evaluate(floor => {
    const { model } = (window as any).__scene;
    model.updateWorldMatrix(true, true);
    const lines = model.getObjectsByProperty("isInstancedMesh", true).find((part: any) =>
      part.count === 25 && part.geometry.type === "CylinderGeometry" && part.instanceMatrix.version > 0);
    if (!lines) return null;
    const group = lines.parent;
    const hole = group.parent.children.find((child: any) => child.children.some((mesh: any) => mesh.geometry?.type === "TorusGeometry"));
    const anchor = hole.localToWorld(hole.position.clone().set(0, 0, 0.24));
    // The cylinder extends by half its radius at either end to cover link joints.
    const pinError = (index: number, radius: number) => {
      const matrix = lines.matrix.clone();
      lines.getMatrixAt(index, matrix);
      const direction = anchor.clone().setFromMatrixColumn(matrix, 1);
      const length = direction.length();
      const pin = anchor.clone().setFromMatrixPosition(matrix).addScaledVector(direction, -(length - radius) / (2 * length));
      return lines.localToWorld(pin).distanceTo(anchor);
    };
    const charms = group.children.slice(1, 4);
    const wrist = group.children[4];
    const vertex = anchor.clone();
    let clearance = Infinity;
    for (const mesh of [...charms, wrist]) {
      const positions = mesh.geometry.attributes.position;
      for (let i = 0; i < positions.count; i++) {
        vertex.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
        clearance = Math.min(clearance, vertex.y - floor);
      }
    }
    return {
      anchor: anchor.toArray(),
      clearance,
      maxPinError: Math.max(pinError(0, 0.033), pinError(8, 0.033), pinError(16, 0.033), pinError(24, 0.056)),
      positions: charms.flatMap((mesh: any) => [...mesh.position.toArray(), ...mesh.quaternion.toArray()]),
      linkVersion: lines.instanceMatrix.version,
      wristVersion: wrist.geometry.attributes.position.version,
      visible: group.visible && group.children.every((part: any) => part.visible),
    };
  }, BASE_BOTTOM);
}

test("reduced motion keeps fitted accessories still through orbit, lid and model changes", async ({ page }) => {
  test.skip(process.env.VITE_SCENE_HOOK !== "1", "Checks actual rendered meshes and attachment points in the instrumented build.");
  test.setTimeout(100_000);
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await useLowGraphics(page);
  await page.addInitScript(() => localStorage.setItem("dualscreen:v1", JSON.stringify({
    version: 5, state: { hardware: { model: "lite" } },
  })));
  await page.goto("/?s=CORDS");
  await expect(page.locator(".startup-scene.live .stage canvas")).toBeVisible({ timeout: 40_000 });
  await openConsoleMenu(page);
  const accessories = page.getByRole("button", { name: "Accessories", exact: true });
  await accessories.click();
  await page.getByRole("combobox", { name: "Wrist strap" }).selectOption("blue");
  const heart = page.getByRole("button", { name: "Pixel heart" });
  await page.getByRole("button", { name: "Honey star" }).click();
  await page.getByRole("button", { name: "Lavender cat" }).click();
  await heart.click();
  await accessories.click();
  await expect.poll(() => accessoryPose(page)).not.toBeNull();
  const mounted = (await accessoryPose(page))!;
  expect(mounted.visible).toBe(true);
  expect(mounted.clearance).toBeGreaterThanOrEqual(-0.001);
  expect(mounted.maxPinError).toBeLessThan(0.00001);
  const orbit = async () => {
    await page.mouse.move(95, 375);
    await page.mouse.down();
    await page.mouse.move(230, 405, { steps: 12 });
    await page.mouse.up();
  };
  await orbit();
  expect(await accessoryPose(page)).toEqual(mounted);

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await orbit();
  await expect.poll(async () => (await accessoryPose(page))?.positions).not.toEqual(mounted.positions);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(async () => (await accessoryPose(page))?.positions).toEqual(mounted.positions);
  const settled = await accessoryPose(page);
  await orbit();
  expect(await accessoryPose(page)).toEqual(settled);

  await page.getByRole("button", { name: "Close lid" }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.system.lidOpen)).toBe(false);
  expect((await accessoryPose(page))?.maxPinError).toBeLessThan(0.00001);
  await openConsoleMenu(page);
  await page.getByTestId("console-model-dsi").click();
  await page.waitForFunction(() => (window as any).__scene.model.getObjectByName("DSi") && (window as any).__scene.rendered);
  const changed = (await accessoryPose(page))!;
  expect(changed.anchor).not.toEqual(mounted.anchor);
  expect(changed.visible).toBe(true);
  expect(changed.clearance).toBeGreaterThanOrEqual(-0.001);
  expect(changed.maxPinError).toBeLessThan(0.00001);
  await page.getByTestId("orientation-book-right").click();
  await expect.poll(async () => (await accessoryPose(page))?.anchor).not.toEqual(changed.anchor);
  const sideways = (await accessoryPose(page))!;
  expect(sideways.maxPinError).toBeLessThan(0.00001);
  expect(sideways.clearance).toBeGreaterThanOrEqual(-0.001);
});
