import { FLIPBOOK_SESSION_KEY } from "../../../device/keys";
import { REXIMEMO_KEY } from "../../../../../shared/src/community";

/**
 * The signed-in person's own bearer credential, from RexiMemo's one-time login
 * code exchange. It stays in this browser and is sent only in a header to
 * DualScreen Space's relay, which uses it for that person's own account and
 * actions and never stores or logs it. It is never put in a URL, backed up or
 * included in analytics, and device erase deletes it.
 */
export interface StoredSession {
  key: string;
  /** Milliseconds since the epoch. */
  expiresAt: number;
  name?: string;
}

let current: { key: string; lifetime: AbortController } | undefined;

/** Keep the same lifetime when Flipbook reopens with the stored credential. */
export function trackSession(key?: string, fresh = false) {
  if (fresh || current?.key !== key) {
    current?.lifetime.abort();
    current = key ? { key, lifetime: new AbortController() } : undefined;
  }
  return current?.lifetime.signal;
}

export function readSession(now = Date.now()): StoredSession | null {
  try {
    const raw = localStorage.getItem(FLIPBOOK_SESSION_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<StoredSession>;
    if (typeof value.key !== "string" || !REXIMEMO_KEY.test(value.key) || typeof value.expiresAt !== "number" || value.expiresAt <= now) {
      localStorage.removeItem(FLIPBOOK_SESSION_KEY);
      return null;
    }
    return { key: value.key, expiresAt: value.expiresAt, name: typeof value.name === "string" ? value.name : undefined };
  } catch {
    return null;
  }
}

export function validKey(key: unknown): key is string {
  return typeof key === "string" && REXIMEMO_KEY.test(key);
}

export function writeSession(session: StoredSession) {
  try {
    localStorage.setItem(FLIPBOOK_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Private browsing can refuse storage. The session then lasts for this visit only.
  }
}

export function clearSession() {
  try {
    localStorage.removeItem(FLIPBOOK_SESSION_KEY);
  } catch { /* Nothing stored. */ }
}
