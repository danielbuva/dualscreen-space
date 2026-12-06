import { expect, test } from "./test";
import { checkRelease } from "../../scripts/check-release.mjs";
import { useShortTextSpacing } from "./helpers";

test("the local production package serves one safe, private-only release", async ({ baseURL }) => {
  const report = await checkRelease(baseURL!, { loopback: true, expectPrivateOnly: true });
  expect(report).toMatchObject({
    relay: "durable-object",
    privateChat: "passed",
    originRejections: "passed",
    publicRoomsClosed: "passed",
    hostedFeedbackClosed: "passed",
  });
});

test("the site and private invitations share a branded public card with no room details", async ({ page, request }) => {
  await page.addInitScript(() => {
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 4, state: { view: "flat" } }));
  });
  const privateCode = "IMAGETEST42";
  for (const path of ["/", `/?s=${privateCode}&r=B`]) {
    await page.goto(path);
    await expect(page).toHaveTitle("DualScreen Space");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://dualscreen.space/");
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", "Join me on DualScreen Space");
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary_large_image");
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", "https://dualscreen.space/social/dualscreen-space-card.png");
    const metadata = await page.locator('meta[property^="og:"], meta[name^="twitter:"]').evaluateAll((tags) =>
      tags.map((tag) => tag.getAttribute("content") ?? "").join(" "));
    expect(metadata).not.toContain(privateCode);
  }
  const manifest = await (await request.get("/app.webmanifest")).json();
  expect(manifest).toMatchObject({ name: "DualScreen Space", id: "./", start_url: "./" });
  const image = await request.get("/social/dualscreen-space-card.png");
  expect(image.status()).toBe(200);
  expect(image.headers()["content-type"]).toMatch(/^image\/png/);
});

for (const theme of ["light", "dark"] as const) {
  test(`legal pages reflow with enlarged text spacing in ${theme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await useShortTextSpacing(page, "**/legal/legal.css");
    for (const [path, heading] of [
      ["/legal/privacy.html", "Privacy"],
      ["/legal/terms.html", "Terms and community rules"],
      ["/legal/copyright.html", "Copyright notices and counter-notices"],
      ["/licenses/index.html", "Licences and attribution"],
    ]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
      await expect(page.locator("main > p").first()).toHaveCSS("line-height", "24px");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    }
  });
}
