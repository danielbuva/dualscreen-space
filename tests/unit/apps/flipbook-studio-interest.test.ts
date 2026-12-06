import { afterEach, expect, test, vi } from "vitest";
import { STUDIO_VOTER_HEADER } from "../../../shared/src/studioInterest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

test("keeps one Studio token for the visit when storage throws", async () => {
  vi.stubGlobal("localStorage", {
    getItem: () => { throw new DOMException("disabled", "SecurityError"); },
    setItem: () => { throw new DOMException("full", "QuotaExceededError"); },
    removeItem: () => {},
  });
  const voters = new Set<string>();
  const sent: { method: string; voter: string | null }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_path: string, init: RequestInit) => {
    const voter = new Headers(init.headers).get(STUDIO_VOTER_HEADER);
    const method = init.method ?? "GET";
    sent.push({ method, voter });
    if (method === "POST" && voter) {
      if (JSON.parse(String(init.body)).interested) voters.add(voter);
      else voters.delete(voter);
    }
    return Response.json({ count: voters.size, interested: voter ? voters.has(voter) : false });
  }));
  const { readInterest, setInterest } = await import("../../../client/src/apps/flipbook/studioInterest");
  const signal = new AbortController().signal;

  expect(await setInterest(true, signal)).toEqual({ count: 1, interested: true });
  const voter = sent[0].voter;
  expect(voter).toMatch(/^[0-9a-f]{32}$/);
  expect(await readInterest(signal)).toEqual({ count: 1, interested: true });
  // A second yes in the same visit doesn't count twice.
  expect(await setInterest(true, signal)).toEqual({ count: 1, interested: true });
  // Taking it back withdraws that same vote, rather than sending an anonymous read.
  expect(await setInterest(false, signal)).toEqual({ count: 0, interested: false });
  expect(sent.map((call) => call.voter)).toEqual([voter, voter, voter, voter]);
  expect(sent.at(-1)?.method).toBe("POST");
});
