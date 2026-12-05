import { test as base, type BrowserContext, type Page } from "./test";

export function onlyLocal(origin: string, context: BrowserContext) {
  return Promise.all([
    context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      return url.origin === origin || url.protocol === "data:" || url.protocol === "blob:" ? route.continue() : route.abort();
    }),
    context.routeWebSocket((url) => url.origin !== origin.replace(/^http:/, "ws:"), (route) => route.close()),
  ]);
}

export const test = base.extend<{ newPeer: () => Promise<Page> }>({
  newPeer: async ({ browser, baseURL, serviceWorkers }, use) => {
    const contexts: BrowserContext[] = [];
    try {
      await use(async () => {
        const context = await browser.newContext({ baseURL, serviceWorkers });
        contexts.push(context);
        return context.newPage();
      });
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
    }
  },
});
