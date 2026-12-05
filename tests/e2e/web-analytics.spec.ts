import { readFile } from "node:fs/promises";
import { revealSessionCode } from "./helpers";
import { expect, test, type BrowserContext } from "./test";
import { ANALYTICS_ASSET, ANALYTICS_COLLECTOR, ANALYTICS_ORIGIN, ANALYTICS_PATH, ANALYTICS_SCRIPT } from "../../shared/src/webAnalytics";
import { webAnalyticsDocument } from "../../worker/src/webAnalytics";

const optIn = process.env.WEB_ANALYTICS_E2E === "1";
const dist = new URL("../../client/dist/", import.meta.url);
const frameUrl = ANALYTICS_ORIGIN + ANALYTICS_PATH;
const preview = "https://preview.dualscreen.space";
const nickname = "CANARYNAME";
const contents = "PRIVATE-CONTENT-CANARY";
const room = "C4NARYPRIVATE222";
const cors = {
  "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type",
};

async function mockWebAnalytics(context: BrowserContext) {
  const captured: { body: string; headers: Record<string, string> }[] = [];
  const requests: string[] = [];
  const headerSource = await readFile(new URL("_headers", dist), "utf8");
  const policy = headerSource.match(/^\s*content-security-policy: (.*)$/im)?.[1];
  const vendor = process.env.CLOUDFLARE_WEB_ANALYTICS_BEACON_FIXTURE;
  const beacon = vendor ? await readFile(vendor, "utf8") : `
    window.__cfBeacon = JSON.parse(document.querySelector("script[data-cf-beacon]").dataset.cfBeacon);
    const report = new XMLHttpRequest();
    report.open("POST", ${JSON.stringify(ANALYTICS_COLLECTOR)});
    report.setRequestHeader("Content-Type", "application/json");
    report.send(JSON.stringify({ location: location.href, referrer: document.referrer }));
  `;
  const contentTypes: Record<string, string> = { css: "text/css", html: "text/html", js: "text/javascript", json: "application/json" };
  await context.addInitScript(({ name, message }) => {
    if (window !== window.top) return;
    localStorage.setItem("dualscreen:v1", JSON.stringify({ version: 4, state: { view: "flat", profile: { nickname: name } } }));
    addEventListener("DOMContentLoaded", () => { document.body.dataset.privateMessage = message; });
  }, { name: nickname, message: contents });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    requests.push(url.href);
    if (url.href === ANALYTICS_SCRIPT) {
      await route.fulfill({ contentType: "text/javascript", headers: cors, body: beacon });
    } else if (url.href === ANALYTICS_COLLECTOR) {
      if (request.method() === "POST") captured.push({ body: request.postData() ?? "", headers: await request.allHeaders() });
      await route.fulfill({ status: 204, headers: cors });
    } else if (url.origin !== ANALYTICS_ORIGIN && url.origin !== preview) {
      await route.abort();
    } else if (url.pathname === ANALYTICS_PATH) {
      const page = await webAnalyticsDocument(new Request(url), {
        fetch: async (asset) => {
          const address = asset instanceof Request ? asset.url : String(asset);
          expect(new URL(address).pathname).toBe(ANALYTICS_ASSET);
          return new Response(await readFile(new URL(ANALYTICS_ASSET.slice(1), dist), "utf8"), { headers: { "Content-Type": "text/plain" } });
        },
      }, url.origin === ANALYTICS_ORIGIN ? ANALYTICS_ORIGIN : undefined);
      await route.fulfill({ status: page.status, headers: Object.fromEntries(page.headers), body: await page.text() });
    } else {
      const path = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      if (path !== "index.html" && !/^assets\/[\w.-]+$/.test(path)) {
        await route.fulfill({ status: 404 });
        return;
      }
      const contentType = contentTypes[path.split(".").at(-1)!] ?? "application/octet-stream";
      const headers = path === "index.html" && policy ? { "Content-Security-Policy": policy } : undefined;
      await route.fulfill({ contentType, headers, body: await readFile(new URL(path, dist)) });
    }
  });
  return { captured, requests };
}

test("the default package has no analytics document or frame allowance", async ({ page }) => {
  test.skip(optIn, "Requires the default package.");
  const response = await page.request.get("/");
  expect(response.ok()).toBe(true);
  expect(response.headers()["content-security-policy"]).not.toContain("frame-src");
  expect((await page.request.get(ANALYTICS_PATH)).status()).toBe(404);
  await expect(readFile(new URL(ANALYTICS_ASSET.slice(1), dist))).rejects.toMatchObject({ code: "ENOENT" });
});

test.describe("opted-in Web Analytics", () => {
  test.skip(!optIn, "Requires a build with a synthetic Web Analytics site token.");
  test.use({ serviceWorkers: "block" });

  for (const incoming of [false, true]) {
    test(`isolates ${incoming ? "an incoming invitation" : "a newly generated invitation"} from the beacon`, async ({ page, context }, testInfo) => {
      const { captured } = await mockWebAnalytics(context);
      await page.goto(incoming ? `${ANALYTICS_ORIGIN}/?s=${room}&r=A` : ANALYTICS_ORIGIN);
      await expect(page).toHaveURL(/\?s=[A-Z0-9]+/);
      const code = new URL(page.url()).searchParams.get("s")!;
      const element = page.locator('iframe[title="Site visit analytics"]');
      await expect(element).toHaveAttribute("sandbox", "allow-scripts");
      const frame = element.contentFrame();
      const script = frame.locator("script[data-cf-beacon]");
      await expect(script).toHaveAttribute("src", ANALYTICS_SCRIPT, { timeout: 10_000 });
      expect(JSON.parse((await script.getAttribute("data-cf-beacon"))!)).toMatchObject({ spa: false });
      const child = page.frames().find((candidate) => candidate.url() === frameUrl)!;
      await child.waitForFunction(() => Boolean((window as Window & { __cfBeacon?: unknown }).__cfBeacon));
      expect(await child.evaluate(() => {
        let parentIsPrivate = false;
        try { void parent.document; } catch { parentIsPrivate = true; }
        return { parentIsPrivate, origin: window.origin, referrer: document.referrer, url: location.href };
      })).toEqual({ parentIsPrivate: true, origin: "null", referrer: "", url: frameUrl });
      await child.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { value: "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expect.poll(() => captured.length).toBeGreaterThan(0);
      await testInfo.attach("collector-request-shape", {
        body: JSON.stringify(captured.map(({ body, headers }) => ({
          keys: Object.keys(JSON.parse(body)).sort(), origin: headers.origin ?? null, referer: headers.referer ?? null,
        }))),
        contentType: "application/json",
      });
      for (const payload of captured) {
        const report = JSON.parse(payload.body);
        expect(report.location).toBe(frameUrl);
        expect(report.referrer ?? "").toBe("");
        expect(payload.body).not.toContain(code);
        expect(payload.body).not.toContain(nickname);
        expect(payload.body).not.toContain(contents);
        expect(payload.body).not.toContain("/assets/index-");
        expect([undefined, `${ANALYTICS_ORIGIN}/`]).toContain(payload.headers.referer);
      }
    });
  }

  test("never runs the token-enabled beacon on a preview subdomain", async ({ context, page }) => {
    const { captured, requests } = await mockWebAnalytics(context);
    await page.goto(`${preview}/?s=${room}`);
    await expect(await revealSessionCode(page)).toHaveText(room);
    await expect.poll(() => page.evaluate(() => performance.now()), { timeout: 4_000 }).toBeGreaterThan(2_300);
    expect(requests.some((url) => url.includes(ANALYTICS_PATH) || url === ANALYTICS_SCRIPT)).toBe(false);
    expect(captured).toHaveLength(0);
  });
});
