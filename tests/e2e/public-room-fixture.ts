import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Page } from "./test";
import { expect } from "./test";

const exec = promisify(execFile);

export async function publicOwner(functionName: string, args: unknown) {
  const preload = process.env.E2E_CONVEX_PRELOAD;
  if (!preload || process.env.CONVEX_AGENT_MODE !== "anonymous") throw new Error("Requires the isolated Convex fixture");
  const { stdout } = await exec(process.execPath, [
    "--import", preload, "node_modules/convex/bin/main.js", "run", functionName, JSON.stringify(args),
  ], { timeout: 12_000 });
  return stdout.trim() ? JSON.parse(stdout) : null;
}

export async function stubTurnstile(page: Page) {
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js*", (route) => route.fulfill({
    contentType: "text/javascript",
    body: `window.turnstile = {
      render: (node, options) => {
        if (options.action === 'public_join' && options.sitekey === '1x00000000000000000000AA') {
          queueMicrotask(() => options.callback('public-browser-fixture'));
        }
        return 'local-fixture-widget';
      },
      execute() {},
      reset() {},
      remove() {},
      ready(callback) { callback(); },
    };`,
  }));
}

export async function waitForPosting(dialog: ReturnType<Page["getByRole"]>) {
  await expect(dialog.getByRole("button", { name: "Send drawing", exact: true })).toBeEnabled({ timeout: 38_000 });
}
