import { openConsoleMenu } from "./helpers";
import { expect, type Locator, type Page } from "./test";
import { stubTurnstile, waitForPosting } from "./public-room-fixture";
import { onlyLocal, test } from "./peers";

// Runs against a deliberately prestarted, isolated Convex/relay fixture.
test.skip(process.env.PUBLIC_ERASURE_E2E !== "1", "Requires the opted-in local guest erasure fixture");
test.use({ serviceWorkers: "block" });

async function join(page: Page, nickname: string) {
  await page.addInitScript(() => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({ state: { view: "flat" }, version: 4 }));
    localStorage.setItem("dualscreen-private-fixture", "untouched");
  });
  await stubTurnstile(page);
  await page.goto("/");
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Public rooms", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^Public/ });
  await dialog.getByRole("textbox", { name: "Public nickname" }).fill(nickname);
  await dialog.getByRole("checkbox", { name: "I am 13 or older" }).check();
  await dialog.getByRole("checkbox", { name: "I accept the public room rules" }).check();
  await dialog.getByRole("button", { name: "Join public room" }).click();
  await expect(dialog.getByRole("heading", { name: "Public Lobby" })).toBeVisible();
  return dialog;
}

async function confirm(dialog: Locator) {
  await dialog.getByRole("button", { name: "Delete public guest data", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "Delete this public guest?" })).toBeVisible();
  await dialog.getByRole("button", { name: "Confirm deletion", exact: true }).click();
}

function hasCredential(page: Page) {
  return page.evaluate(() => Boolean(localStorage.getItem("dualscreen:public-guest")));
}

test("revokes public drawings and presence, and distinguishes a device-only reset", async ({ page, newPeer, baseURL }) => {
  test.setTimeout(65_000);
  const origin = new URL(baseURL!);
  expect(origin.hostname).toBe("localhost");
  const viewerPage = await newPeer();
  await Promise.all([onlyLocal(origin.origin, page.context()), onlyLocal(origin.origin, viewerPage.context())]);
  const [owner, viewer] = await Promise.all([
    join(page, "EraseMe"),
    join(viewerPage, "Viewer"),
  ]);
  await owner.getByLabel("Drawing pad", { exact: true }).click();
  await waitForPosting(owner);
  await owner.getByRole("button", { name: "Send drawing" }).click();
  await expect(viewer.getByRole("article", { name: "Drawing by EraseMe" })).toBeVisible();
  await expect(viewer.getByRole("listitem").filter({ hasText: "EraseMe" })).toBeVisible();

  let requests = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/public-rooms/delete") requests++;
  });
  await owner.getByRole("button", { name: "Delete public guest data", exact: true }).click();
  await expect(owner.getByRole("heading", { name: "Delete this public guest?" })).toBeVisible();
  expect(requests).toBe(0);
  await owner.getByRole("button", { name: "Cancel deletion", exact: true }).click();
  expect(await hasCredential(page)).toBe(true);
  await confirm(owner);
  await expect(viewer.getByRole("article", { name: "Drawing by EraseMe" })).toHaveCount(0, { timeout: 4_000 });
  await expect(viewer.getByRole("listitem").filter({ hasText: "EraseMe" })).toHaveCount(0);
  await expect(owner.getByRole("status").filter({ hasText: "Public guest data deleted" })).toBeVisible();
  await expect(owner.getByRole("checkbox", { name: "I accept the public room rules" })).not.toBeChecked();
  await expect.poll(() => hasCredential(page)).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem("dualscreen-private-fixture"))).toBe("untouched");
  expect(requests).toBe(1);

  await viewerPage.route("**/api/public-rooms/delete", (route) => route.fulfill({
    status: 503, contentType: "application/json", body: JSON.stringify({ outcome: "unconfirmed" }),
  }));
  await confirm(viewer);
  await expect(viewer.getByRole("alert").filter({ hasText: "Server deletion could not be confirmed" })).toBeVisible();
  expect(await hasCredential(viewerPage)).toBe(true);
  await viewer.getByRole("button", { name: "Forget on this device", exact: true }).click();
  await expect(viewer.getByRole("heading", { name: "Forget this guest on this device?" })).toBeVisible();
  await viewer.getByRole("button", { name: "Confirm device-only reset", exact: true }).click();
  await expect(viewer.getByRole("status").filter({ hasText: "Server deletion was not confirmed" })).toBeVisible();
  await expect.poll(() => hasCredential(viewerPage)).toBe(false);
  expect(await viewerPage.evaluate(() => localStorage.getItem("dualscreen-private-fixture"))).toBe("untouched");
});
