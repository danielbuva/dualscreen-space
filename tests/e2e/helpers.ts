import { expect, type Page } from "@playwright/test";
import type { ClientMsg, ServerMsg } from "../../shared/src";
import { INK_AREA, type Rect } from "../../client/src/apps/picturechat/layout";
import type { ConsoleModel } from "../../client/src/store/profile";

export function privateProtocolFrame(data: string | Buffer): ClientMsg | ServerMsg | undefined {
  const text = String(data);
  if (text === "pc-ping" || text === "pc-pong") return;
  return JSON.parse(text);
}

/** Use the product's Low preset for 3D interaction checks on software renderers. */
export async function useLowGraphics(page: Page) {
  await page.addInitScript(() => {
    if (!localStorage.getItem("dualscreen:graphics")) {
      localStorage.setItem("dualscreen:graphics", JSON.stringify({ preset: "low", overrides: {} }));
    }
  });
}

/** Apply WCAG text spacing to the real stylesheet while keeping the release CSP. */
export async function useShortTextSpacing(page: Page, stylesheetUrl = "**/assets/index-*.css") {
  await page.setViewportSize({ width: 320, height: 256 });
  await page.route(stylesheetUrl, async (route) => {
    const stylesheet = await route.fetch();
    await route.fulfill({ response: stylesheet, body: await stylesheet.text() + `
      * { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; }
      p { margin-bottom: 2em !important; }
    ` });
  });
}

export function center({ x, y, w, h }: Rect) {
  return { x: x + Math.floor(w / 2), y: y + Math.floor(h / 2) };
}

export function inkPoint(x: number, y: number) {
  return { x: INK_AREA.x + x, y: INK_AREA.y + y };
}

/** Boot the console (flat view for deterministic input) and open PictureChat. */
export async function bootIntoPictureChat(page: Page, session: string, nickname: string, color = 3, message = "", model: ConsoleModel = "lite") {
  await page.addInitScript(
    ([nickname, color, message, model]) => {
      localStorage.setItem(
        "dualscreen:v1",
        JSON.stringify({
          state: {
            profile: { nickname, color, message, birthMonth: 1, birthDay: 1, configured: true },
            hardware: { model, buttons: "default", stylus: "default", charm: null, strap: null },
            view: "flat",
          },
          version: 1,
        }),
      );
    },
    [nickname, color, message, model] as const,
  );
  await page.goto(`/?s=${session}`);
  await page.waitForFunction(() => (window as any).__dualscreen);
  await page.evaluate(() => {
    const { system } = (window as any).__dualscreen;
    system.powerOn();
    system.launch("picturechat");
  });
  await page.waitForFunction(() => (window as any).__dualscreen.getNet().status === "online");
}

/** Tap the bottom screen at logical pixel coordinates through the real DOM canvas. */
export async function tap(page: Page, x: number, y: number) {
  const box = (await page.getByTestId("flat-bottom").boundingBox())!;
  const px = box.x + (x / 256) * box.width;
  const py = box.y + (y / 192) * box.height;
  await page.mouse.move(px, py);
  await page.mouse.down();
  await page.mouse.up();
}

/** Draw a polyline on the bottom screen with real pointer events. */
export async function stroke(page: Page, pts: [number, number][]) {
  const box = (await page.getByTestId("flat-bottom").boundingBox())!;
  const map = ([x, y]: [number, number]) => [box.x + (x / 256) * box.width, box.y + (y / 192) * box.height] as const;
  const [sx, sy] = map(pts[0]);
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  for (const p of pts.slice(1)) {
    const [x, y] = map(p);
    await page.mouse.move(x, y, { steps: 6 });
  }
  await page.mouse.up();
}

export function collectMessages(page: Page) {
  return page.evaluate(() => {
    const w = window as any;
    if (!w.__msgs) {
      w.__msgs = [];
      w.__dualscreen.getNet().on((e: any) => e.t === "message" && w.__msgs.push(e.msg));
    }
  });
}

export function messages(page: Page): Promise<any[]> {
  return page.evaluate(() => (window as any).__msgs ?? []);
}

// ---- networking helpers -----------------------------------------------------

/** Read a field of the page's ChatNet (room, counts, members, status, me...). */
export function netState<T = any>(page: Page, expr: string): Promise<T> {
  return page.evaluate((expr) => {
    const net = (window as any).__dualscreen.getNet();
    return new Function("net", `return (${expr});`)(net);
  }, expr);
}

/** Record every ChatNet event on the page into window.__events. */
export function recordEvents(page: Page) {
  return page.evaluate(() => {
    const w = window as any;
    if (!w.__events) {
      w.__events = [];
      w.__dualscreen.getNet().on((e: any) => w.__events.push(e));
    }
  });
}

export function events(page: Page): Promise<any[]> {
  return page.evaluate(() => (window as any).__events ?? []);
}

/** A one-line message payload (228×16, a single black pixel): base64(RLE). */
export function oneLinePayload(): string {
  const px = new Uint8Array(228 * 16);
  px[5] = 1;
  const runs: number[] = [];
  let i = 0;
  while (i < px.length) {
    let r = 1;
    while (i + r < px.length && px[i + r] === px[i] && r < 255) r++;
    runs.push(r, px[i]);
    i += r;
  }
  return Buffer.from(runs).toString("base64");
}

/**
 * A headless protocol client running in the Node test process (not a browser).
 * Cheap stand-in for extra room occupants.
 */
export class RawClient {
  ws!: import("ws").WebSocket;
  inbox: any[] = [];
  me: any = null;
  closed: { code: number; reason: string } | null = null;
  private waiters: { pred: (m: any) => boolean; resolve: (m: any) => void }[] = [];

  static async connect(baseURL: string, session: string, nickname: string, color = 0, credential?: string): Promise<RawClient> {
    const { WebSocket } = await import("ws");
    const c = new RawClient();
    const url = new URL("/ws", baseURL);
    const origin = url.origin;
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("room", session);
    c.ws = new WebSocket(url, { origin });
    c.ws.on("message", (d) => {
      const m = JSON.parse(d.toString());
      c.inbox.push(m);
      c.waiters = c.waiters.filter((w) => (w.pred(m) ? (w.resolve(m), false) : true));
    });
    c.ws.on("close", (code, reason) => (c.closed = { code, reason: reason.toString() }));
    await new Promise<void>((res, rej) => {
      c.ws.once("open", () => res());
      c.ws.once("error", rej);
    });
    const welcome = c.next((m) => m.t === "welcome");
    c.send({ t: "hello", v: 1, session, nickname, color,
      privateSafety: credential ? { credential, blocked: [] } : undefined });
    c.me = (await welcome).you;
    return c;
  }

  send(m: unknown) {
    this.ws.send(typeof m === "string" ? m : JSON.stringify(m));
  }

  /** Resolve with the first message (already received or future) matching pred. */
  next(pred: (m: any) => boolean, timeout = 10_000): Promise<any> {
    const have = this.inbox.find(pred);
    if (have) return Promise.resolve(have);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("RawClient: timed out waiting for message")), timeout);
      this.waiters.push({ pred, resolve: (m) => (clearTimeout(t), resolve(m)) });
    });
  }

  async join(room: number) {
    this.send({ t: "join", room });
    return this.next((m) => (m.t === "joined" && m.room === room) || (m.t === "full" && m.room === room));
  }

  close() {
    this.ws.close();
  }
}

export async function openConsoleMenu(page: Page) {
  const toggle = page.getByTestId("side-menu-toggle");
  const settle = () => page.locator(".menu-plate").evaluate(async (plate) => {
    await Promise.all(plate.getAnimations().map((animation) => animation.finished.catch(() => {})));
  });
  if (await toggle.getAttribute("aria-expanded") === "false") {
    // Reopening mid-close reverses into the last destination; start from the top level.
    await settle();
    await toggle.click();
  }
  // Step back out of an open destination so the top-level keys are reachable.
  // A modal opened from that destination keeps it in place.
  const branch = page.locator('#side-menu .menu-key[aria-expanded="true"]');
  if (await branch.count() && !await page.locator("dialog[open]").count()) {
    await branch.first().click();
    await branch.first().waitFor({ state: "detached" });
  }
  // The outgoing deck's inert, aria-hidden echo shares class names until its cross-fade ends.
  await page.locator("#side-menu .menu-model-tray .console-models").waitFor({ state: "attached" });
  await settleConsoleMenu(page);
  await expect(page.locator(".menu-ghost")).toHaveCount(0);
}

/** Wait for the menu's unfold or fold to finish (its masks clip hit testing while they run). */
export async function settleConsoleMenu(page: Page) {
  await page.locator(".menu-motion").evaluate(async (frame) => {
    await Promise.all(frame.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => {})));
  });
}

export async function closeConsoleMenu(page: Page) {
  const toggle = page.getByTestId("side-menu-toggle");
  if (await toggle.getAttribute("aria-expanded") === "true") await toggle.click();
}

export async function revealSessionCode(page: Page) {
  await openConsoleMenu(page);
  const toggle = page.getByRole("button", { name: "Show private session code", exact: true });
  if (await toggle.getAttribute("aria-pressed") === "false") await toggle.click();
  return page.getByTestId("session-code");
}
