import { expect, test } from "@playwright/test";
import { DIAGNOSTIC_REPORT_PATH } from "../../shared/src/diagnosticReport";

const origin = "https://dualscreen.space";
const endpoint = origin + DIAGNOSTIC_REPORT_PATH;
test.use({ serviceWorkers: "block" });

test("sampled production diagnostics send the same-origin header without a referrer or cookie", async ({ context, page, baseURL }) => {
  if (!baseURL) throw new Error("Local application server is missing");
  await context.addCookies([{ name: "test-private", value: "COOKIE", url: origin, httpOnly: true }]);
  // Serve the production-origin page through the local test server and intercept its report.
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === DIAGNOSTIC_REPORT_PATH) return route.fulfill({ status: 204 });
    const local = await route.fetch({ url: new URL(url.pathname + url.search, baseURL).href, maxRedirects: 0 });
    return route.fulfill({ response: local });
  });
  await page.addInitScript(() => {
    Math.random = () => 0;
    const addListener = window.addEventListener.bind(window);
    window.addEventListener = (type, listener, options) => {
      addListener(type, listener, options);
      if (type === "unhandledrejection") document.documentElement.dataset.testDiagnosticReady = "true";
    };
  });
  await page.goto(origin + "/?private-referrer=DROP");
  await expect(page.locator("html")).toHaveAttribute("data-test-diagnostic-ready", "true");
  const pending = page.waitForRequest(endpoint);
  await page.evaluate(() => {
    const entry = document.querySelector<HTMLScriptElement>('script[type="module"][src]')!.src;
    const error = new Error("PRIVATE_CHAT_AND_SAVE");
    error.stack = [
      error.message, "    at PRIVATE_FUNCTION (" + entry + ":7:15)",
      "    at PRIVATE_LIBRARY (https://dualscreen.space/assets/GameHost-AbCd1234.js:9:2)",
    ].join("\n");
    window.dispatchEvent(new ErrorEvent("error", { error }));
  });
  const report = await pending;
  const headers = await report.allHeaders();
  expect(report.method()).toBe("POST");
  expect(headers.origin).toBe(origin);
  expect(headers.referer).toBeUndefined();
  expect(headers.cookie).toBeUndefined();
  expect(report.postDataJSON()).toEqual({
    category: "runtime", browser: expect.stringMatching(/^(Chrome|Safari)$/), model: "phat",
    preset: "auto", stack: [{ group: "app", line: 7, column: 15 }],
  });
  // Finish any lazy asset routes before Playwright tears down the context.
  await context.unrouteAll({ behavior: "wait" });
});
