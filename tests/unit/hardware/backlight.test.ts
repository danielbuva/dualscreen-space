import { expect, it } from "vitest";
import { stepBacklight } from "../../../client/src/hardware/sceneMotion";

it.each([0.42, 0.8, 1])("uses the live backlight (%s) from the first 3D frame", (brightness) => {
  const beforeShadersReady = stepBacklight(0, 0, 1 / 60, false);
  expect(stepBacklight(beforeShadersReady, brightness, 0, false)).toBe(brightness);
});

it("fades simulated power changes after the first frame", () => {
  const waking = stepBacklight(0, 1, 1 / 60, true);
  const sleeping = stepBacklight(1, 0, 1 / 60, true);
  expect(waking).toBeCloseTo(0.15);
  expect(sleeping).toBeCloseTo(1 - 5 / 60);
});
