import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

test("strips the invitation path and query from referrers while allowing a same-origin POST", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({ state: { view: "flat" }, version: 4 }));
  });
  const navigation = await page.goto("/referrer-check/join?s=LOOPBACKINVITE&r=B", { waitUntil: "domcontentloaded" });
  expect(navigation?.status()).toBe(200);
  expect(navigation?.headers()["referrer-policy"]).toBe("strict-origin");
  const origin = new URL(page.url()).origin;

  const health = page.waitForRequest((request) => request.url() === origin + "/health");
  expect(await page.evaluate(async () => (await fetch("/health", { cache: "no-store" })).ok)).toBe(true);
  const getRequest = await health;
  expect((await getRequest.allHeaders()).referer).toBe(origin + "/");

  const prepare = page.waitForRequest((request) => request.url() === origin + "/api/feedback/prepare");
  const result = await page.evaluate(async () => {
    const response = await fetch("/api/feedback/prepare", { method: "POST", cache: "no-store" });
    return { status: response.status, payload: await response.json() };
  });
  const postRequest = await prepare;
  expect(postRequest.method()).toBe("POST");
  expect(await postRequest.allHeaders()).toMatchObject({ origin, referer: origin + "/" });
  // The anonymous relay reaches the unconfigured feedback handler after checking the origin.
  expect(result).toEqual({ status: 503, payload: { available: false, reason: "disabled" } });
});
