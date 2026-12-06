import { readStudioInterest, STUDIO_INTEREST_PATH, STUDIO_VOTER, STUDIO_VOTER_HEADER, type StudioInterestState } from "../../../../shared/src/studioInterest";
import { STUDIO_VOTER_KEY } from "../../device/keys";
import { uuid } from "../../util/uuid";
import { offline } from "./api/types";

/**
 * The browser's half of the Studio interest count. The only thing stored is a
 * random token, made the first time someone says they're interested, so the
 * same browser counts once and can take its interest back. No name, account
 * or device details are sent.
 */

// When storage is full or disabled, the token lives here for the rest of the
// visit, so reads, votes and withdrawals still speak for the same vote.
let visitToken: string | undefined;

function storedToken(): string | undefined {
  try {
    const token = localStorage.getItem(STUDIO_VOTER_KEY) ?? "";
    if (STUDIO_VOTER.test(token)) return token;
  } catch { /* Fall back to this visit's token. */ }
  return visitToken;
}

function token(): string {
  const existing = storedToken();
  if (existing) return existing;
  const created = uuid().replaceAll("-", "");
  try {
    localStorage.setItem(STUDIO_VOTER_KEY, created);
  } catch {
    visitToken = created;
  }
  return created;
}

export class StudioInterestError extends Error {
  constructor(readonly kind: "offline" | "rate" | "server") {
    super(kind);
  }
}

async function call(init: RequestInit, signal: AbortSignal): Promise<StudioInterestState> {
  if (offline()) throw new StudioInterestError("offline");
  let response: Response;
  try {
    response = await fetch(STUDIO_INTEREST_PATH, { ...init, signal, cache: "no-store", credentials: "same-origin" });
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw new StudioInterestError(offline() ? "offline" : "server");
  }
  if (response.status === 429) throw new StudioInterestError("rate");
  const state = response.ok ? readStudioInterest(await response.json().catch(() => undefined)) : undefined;
  if (!state) throw new StudioInterestError("server");
  return state;
}

export function readInterest(signal: AbortSignal) {
  const voter = storedToken();
  return call({ headers: voter ? { [STUDIO_VOTER_HEADER]: voter } : {} }, signal);
}

export function setInterest(interested: boolean, signal: AbortSignal) {
  const voter = interested ? token() : storedToken();
  if (!voter) return readInterest(signal);
  return call({
    method: "POST",
    headers: { [STUDIO_VOTER_HEADER]: voter, "Content-Type": "application/json" },
    body: JSON.stringify({ interested }),
  }, signal);
}
