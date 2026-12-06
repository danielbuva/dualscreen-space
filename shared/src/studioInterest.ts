/** Flipbook Studio interest counter, shared by the client and the Worker. */
export const STUDIO_INTEREST_PATH = "/api/studio-interest";
/** A random per-browser token. Sent in a header so it never appears in a URL or log line. */
export const STUDIO_VOTER_HEADER = "X-DualScreen-Studio-Voter";
export const STUDIO_VOTER = /^[a-f0-9]{32}$/;

export interface StudioInterestState {
  /** The number of browsers currently registered as interested. */
  count: number;
  /** Whether this browser is one of them. */
  interested: boolean;
}

export function readStudioInterest(value: unknown): StudioInterestState | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { count, interested } = value as Record<string, unknown>;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0 || typeof interested !== "boolean") return undefined;
  return { count, interested };
}
