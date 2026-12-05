import { randomBytes } from "node:crypto";
import { expect } from "./test";
import type { Locator, Page } from "./test";
import { roomRect } from "../../client/src/apps/picturechat/layout";
import { onlyLocal, test } from "./peers";
import { publicOwner, stubTurnstile, waitForPosting } from "./public-room-fixture";
import { openConsoleMenu, bootIntoPictureChat, center, tap } from "./helpers";

// Start the public-enabled production fixture on port 9010 with a fresh local cohort for each project.
// PUBLIC_BROWSER_E2E=1 VITE_PUBLIC_ROOMS=true npx playwright test tests/e2e/public-rooms.spec.ts --project=chromium --workers=1
// Reset the disposable fixture before replacing chromium with webkit. Each run enrolls four guests.
test.skip(process.env.PUBLIC_BROWSER_E2E !== "1", "Requires the opted-in local public-room fixture");
test.use({ serviceWorkers: "block" });

const lobby = "public:lobby";
const sketch = "public:sketch";
const publicSocket = "/ws/public";
const named = (prefix: string) => `${prefix}${randomBytes(2).toString("hex")}`;
const privateRoomA = center(roomRect(0));

type Guest = { guestId: string; nickname: string };
type PublicDrawing = { drawingId: string; author: Guest; drawing: { w: number; h: number; data: string } };
type Report = { id: string; targetGuestId: string; drawingId?: string; reason: string };
type PublicTrace = {
  paths: string[];
  admissions: { room: string; rulesVersion: number; carriesPrivateCode: boolean }[];
  drawings: PublicDrawing[];
  snapshots: string[][];
  reports: Report[];
  reportAcks: string[];
};

function frameOf(payload: string | Buffer) {
  try {
    return JSON.parse(payload.toString());
  } catch {
    return null;
  }
}

async function observe(page: Page, origin: string): Promise<PublicTrace> {
  await onlyLocal(origin, page.context());
  await stubTurnstile(page);
  const trace: PublicTrace = { paths: [], admissions: [], drawings: [], snapshots: [], reports: [], reportAcks: [] };
  page.on("websocket", (socket) => {
    const path = new URL(socket.url()).pathname;
    trace.paths.push(path);
    if (path !== publicSocket) return;
    socket.on("framesent", ({ payload }) => {
      const frame = frameOf(payload);
      if (frame?.t === "hello") {
        const { room, rulesVersion } = frame;
        trace.admissions.push({ room, rulesVersion, carriesPrivateCode: Object.hasOwn(frame, "session") });
      }
      if (frame?.t === "report") {
        const { id, targetGuestId, drawingId, reason } = frame;
        trace.reports.push({ id, targetGuestId, drawingId, reason });
      }
    });
    socket.on("framereceived", ({ payload }) => {
      const frame = frameOf(payload);
      if (frame?.t === "drawing") {
        const { drawingId, author, drawing } = frame;
        trace.drawings.push({ drawingId, author, drawing });
      }
      if (frame?.t === "snapshot") trace.snapshots.push(frame.drawings.map(({ drawingId }: PublicDrawing) => drawingId));
      if (frame?.t === "report_ack") trace.reportAcks.push(frame.id);
    });
  });
  return trace;
}

const articles = (dialog: Locator, nickname: string) => dialog.getByRole("article", { name: `Drawing by ${nickname}`, exact: true });
const member = (dialog: Locator, nickname: string) => dialog.getByRole("listitem").filter({ hasText: nickname });

async function openPublic(page: Page) {
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Public rooms", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^Public (?:rooms|Lobby|Sketch)/ });
  await expect(dialog.getByRole("heading", { name: "Public rooms", exact: true })).toBeVisible();
  return dialog;
}

async function joinPublic(page: Page, nickname: string) {
  // Skip first-boot setup and 3D rendering while exercising the real public UI.
  await page.addInitScript(() => localStorage.setItem("dualscreen:v1", JSON.stringify({ state: { view: "flat" }, version: 4 })));
  await page.goto("/");
  const dialog = await openPublic(page);
  await dialog.getByRole("textbox", { name: "Public nickname", exact: true }).fill(nickname);
  await dialog.getByRole("checkbox", { name: "I am 13 or older" }).check();
  await dialog.getByRole("checkbox", { name: "I accept the public room rules" }).check();
  await dialog.getByRole("button", { name: "Join public room", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "Public Lobby", exact: true })).toBeVisible();
  return dialog;
}

type Peer = { page: Page; dialog: Locator; nickname: string; trace: PublicTrace };

async function sendDrawing(peer: Peer, offset: number) {
  const canvas = peer.dialog.getByLabel("Drawing pad", { exact: true });
  await canvas.scrollIntoViewIfNeeded();
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error("Expected a visible public drawing pad");
  const point = (x: number, y: number) => [bounds.x + bounds.width * x, bounds.y + bounds.height * y] as const;
  const y = 0.20 + offset * 0.07;
  await peer.page.mouse.move(...point(0.20, y));
  await peer.page.mouse.down();
  await peer.page.mouse.move(...point(0.35, y + 0.15), { steps: 4 });
  await peer.page.mouse.move(...point(0.58, y), { steps: 4 });
  await peer.page.mouse.up();
  const previous = new Set(peer.trace.drawings.map(({ drawingId }) => drawingId));
  const outgoing = () => peer.trace.drawings.find(({ author, drawingId }) => author.nickname === peer.nickname && !previous.has(drawingId));
  await waitForPosting(peer.dialog);
  await peer.dialog.getByRole("button", { name: "Send drawing", exact: true }).click();
  await expect.poll(outgoing).toBeDefined();
  return outgoing()!;
}

async function received(peer: Peer, drawing: PublicDrawing) {
  await expect.poll(() => peer.trace.drawings.find(({ drawingId }) => drawingId === drawing.drawingId)).toEqual(drawing);
  await expect(articles(peer.dialog, drawing.author.nickname).first()).toBeVisible();
}

test.beforeEach(async ({ baseURL, request }) => {
  expect(new URL(baseURL!).hostname).toBe("localhost");
  const health = await request.get("/health", { maxRedirects: 0 });
  expect(health.ok()).toBe(true);
  expect(await health.json()).toMatchObject({ ok: true });
  const discovery = await request.get("/api/public-rooms", { maxRedirects: 0 });
  expect(discovery.ok(), "The prestarted fixture must enable public-room discovery").toBe(true);
  expect(await discovery.json()).toMatchObject({ rooms: [{ id: lobby }, { id: sketch }] });
});

test("joins public chat only after consent and keeps it separate from private invitations", async ({ page, baseURL }) => {
  const trace = await observe(page, new URL(baseURL!).origin);
  // A longest valid private code must leave the public control pointer-accessible.
  const code = named("W".repeat(28)).toUpperCase();
  await bootIntoPictureChat(page, code, "Private A");
  await tap(page, privateRoomA.x, privateRoomA.y);
  await expect.poll(() => page.evaluate(() => (window as any).__dualscreen.currentNet()?.room)).toBe(0);
  expect(trace.paths).toEqual(["/ws"]);

  await openConsoleMenu(page);
  const invite = page.getByRole("button", { name: "Invite to Room A", exact: true });
  await invite.click({ trial: true });
  const compact = page.viewportSize()!;
  await page.setViewportSize({ width: 1440, height: 900 });
  await invite.click({ trial: true });
  await openConsoleMenu(page);
  await page.getByRole("button", { name: "Public rooms", exact: true }).click({ trial: true });
  await page.setViewportSize(compact);
  const dialog = await openPublic(page);
  await dialog.getByRole("combobox", { name: "Public room", exact: true }).selectOption(sketch);
  await dialog.getByRole("textbox", { name: "Public nickname", exact: true }).fill(named("Opt"));
  const join = dialog.getByRole("button", { name: "Join public room", exact: true });
  await expect(join).toBeDisabled();
  expect(trace.paths).toEqual(["/ws"]);
  await dialog.getByRole("checkbox", { name: "I am 13 or older" }).check();
  await dialog.getByRole("checkbox", { name: "I accept the public room rules" }).check();
  await expect(join).toBeEnabled();
  expect(trace.paths).toEqual(["/ws"]);

  await join.click();
  await expect.poll(() => trace.admissions).toEqual([{ room: sketch, rulesVersion: expect.any(Number), carriesPrivateCode: false }]);
  await expect(dialog.getByRole("heading", { name: /Public Sketch/ })).toBeVisible();
  expect(trace.paths).toEqual(["/ws", publicSocket]);
  expect(new URL(page.url()).searchParams.get("s")).toBe(code);
});

test("enforces report hiding, preferences, a serious escalation, owner mute, and an appeal", async ({ page, newPeer, baseURL }) => {
  test.setTimeout(120_000);
  const origin = new URL(baseURL!).origin;
  const attach = async (page: Page, nickname: string): Promise<Peer> => {
    const trace = await observe(page, origin);
    const dialog = await joinPublic(page, nickname);
    return { page, nickname, dialog, trace };
  };
  const [writer, reader, witness] = await Promise.all([
    attach(page, named("InkA")),
    attach(await newPeer(), named("InkB")),
    attach(await newPeer(), named("InkC")),
  ]);
  const peers = [writer, reader, witness];
  for (const peer of peers) {
    expect(peer.trace.paths).toEqual([publicSocket]);
    expect(peer.trace.admissions[0]?.room).toBe(lobby);
    for (const other of peers) {
      if (other !== peer) await expect(member(peer.dialog, other.nickname)).toBeVisible();
    }
  }

  await expect(writer.dialog.getByText(/New guests can post in/)).toBeVisible();
  const original = await sendDrawing(writer, 0);
  await received(reader, original);
  await received(witness, original);
  await expect.poll(() => articles(reader.dialog, writer.nickname).locator("canvas").evaluate((node) => {
    const canvas = node as HTMLCanvasElement;
    const pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
    return pixels.some((value, index) => index % 4 === 3 && value > 0);
  })).toBe(true);
  const writerRow = member(reader.dialog, writer.nickname);
  await writerRow.getByRole("button", { name: "Mute", exact: true }).click();
  await expect(writerRow.getByRole("button", { name: "Unmute", exact: true })).toBeVisible();
  await expect(articles(reader.dialog, writer.nickname)).toHaveCount(0, { timeout: 14_000 });
  const readerFirst = await sendDrawing(reader, 1);
  await received(writer, readerFirst);
  const afterMute = await sendDrawing(writer, 2);
  await received(witness, afterMute);
  // A later relay delivery proves that the muted peer processed past this send.
  await received(reader, await sendDrawing(witness, 1));
  expect(reader.trace.drawings.map(({ drawingId }) => drawingId)).not.toContain(afterMute.drawingId);

  await writerRow.getByRole("button", { name: "Unmute", exact: true }).click();
  await expect(writerRow.getByRole("button", { name: "Mute", exact: true })).toBeVisible();
  await expect(articles(reader.dialog, writer.nickname)).toHaveCount(1, { timeout: 14_000 });
  const writerSnapshots = writer.trace.snapshots.length;
  const readerSnapshots = reader.trace.snapshots.length;
  await writerRow.getByRole("button", { name: "Block", exact: true }).click();
  await expect(writerRow.getByRole("button", { name: "Unblock", exact: true })).toBeVisible();
  // Actual server snapshots remove messages shared before the two-way block.
  await expect.poll(() => writer.trace.snapshots.slice(writerSnapshots).some((snapshot) => !snapshot.includes(readerFirst.drawingId)), { timeout: 14_000 }).toBe(true);
  await expect.poll(() => reader.trace.snapshots.slice(readerSnapshots).some((snapshot) => !snapshot.includes(original.drawingId)), { timeout: 14_000 }).toBe(true);
  await expect(articles(writer.dialog, reader.nickname)).toHaveCount(0);
  await expect(articles(reader.dialog, writer.nickname)).toHaveCount(0);

  const fromWriter = await sendDrawing(writer, 3);
  await received(witness, fromWriter);
  const fromReader = await sendDrawing(reader, 2);
  await received(witness, fromReader);
  const fence = await sendDrawing(witness, 2);
  await received(writer, fence);
  await received(reader, fence);
  expect(writer.trace.drawings.map(({ drawingId }) => drawingId)).not.toContain(fromReader.drawingId);
  expect(reader.trace.drawings.map(({ drawingId }) => drawingId)).not.toContain(fromWriter.drawingId);
  await articles(witness.dialog, writer.nickname).first().getByRole("button", { name: "Report drawing", exact: true }).click();
  await expect(witness.dialog.getByRole("heading", { name: `Report ${writer.nickname}`, exact: true })).toBeVisible();
  const submit = witness.dialog.getByRole("button", { name: "Send report", exact: true });
  await expect(submit).toBeDisabled();
  await witness.dialog.getByRole("combobox", { name: "Reason", exact: true }).selectOption("spam");
  await submit.click();
  await expect(witness.dialog.getByRole("status").filter({ hasText: "Report sent" })).toBeVisible();
  await expect.poll(() => witness.trace.reports).toEqual([{
    id: expect.any(String), targetGuestId: original.author.guestId, drawingId: original.drawingId, reason: "spam",
  }]);
  await expect.poll(() => witness.trace.reportAcks).toContain(witness.trace.reports[0].id);

  await expect(articles(witness.dialog, writer.nickname)).toHaveCount(0);
  await expect(articles(writer.dialog, writer.nickname)).not.toHaveCount(0);

  await articles(writer.dialog, witness.nickname).first().getByRole("button", { name: "Report drawing" }).click();
  await writer.dialog.getByRole("combobox", { name: "Reason" }).selectOption("threats");
  await writer.dialog.getByRole("button", { name: "Send report" }).click();
  await expect(articles(writer.dialog, witness.nickname)).toHaveCount(0);
  await expect(articles(reader.dialog, witness.nickname)).toHaveCount(0);
  await expect(articles(witness.dialog, witness.nickname)).toHaveCount(0);

  const paginationOpts = { numItems: 20, cursor: null };
  const queue = (priority: "digest" | "low") => publicOwner("moderation:queue", { status: "open", priority, paginationOpts });
  const caseId = (await queue("digest")).page.find((entry: { targetGuestId: string }) => entry.targetGuestId === fence.author.guestId)?.caseId;
  expect(caseId).toBeTruthy();
  expect(await publicOwner("moderation:evidence", { caseId })).toBeTruthy();
  await publicOwner("moderation:review", { caseId, decision: "uphold" });

  await witness.dialog.getByLabel("Drawing pad", { exact: true }).click();
  await waitForPosting(witness.dialog);
  await witness.dialog.getByRole("button", { name: "Send drawing", exact: true }).click();
  await expect(witness.dialog.getByRole("alert")).toContainText(/muted/i);
  await witness.dialog.getByText("Appeal a public room decision", { exact: true }).click();
  await witness.dialog.getByRole("textbox", { name: "Why should we review this decision?" }).fill("Synthetic browser test. Please review this decision.");
  await witness.dialog.getByRole("button", { name: "Send appeal", exact: true }).click();
  await expect(witness.dialog.getByText("Appeal submitted.", { exact: true })).toBeVisible();
  const appealCaseId = (await queue("low")).page.find((entry: { targetGuestId: string }) => entry.targetGuestId === fence.author.guestId)?.caseId;
  expect(appealCaseId).toBeTruthy();
  await publicOwner("moderation:review", { caseId: appealCaseId, decision: "restore" });

  const returned = await sendDrawing(witness, 3);
  await received(reader, returned);
  await expect(articles(writer.dialog, witness.nickname)).toHaveCount(0);

  const operator = process.env.E2E_PUBLIC_OPERATOR;
  expect(operator).toBeTruthy();
  const toggle = (enabled: boolean, secret: string) => fetch(new URL("/api/public-rooms/operator", origin), {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + secret },
    body: JSON.stringify({ enabled }),
  });
  expect((await toggle(false, "0".repeat(64))).status).toBe(404);
  expect((await toggle(false, operator!)).ok).toBe(true);
  try {
    await expect(reader.dialog.getByRole("alert")).toContainText(/closed/i);
    expect((await fetch(new URL("/api/public-rooms", origin))).status).toBe(404);
  } finally {
    expect((await toggle(true, operator!)).ok).toBe(true);
  }

});
