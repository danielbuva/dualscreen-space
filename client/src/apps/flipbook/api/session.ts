import { FLIPBOOK_SESSION_KEY } from "../../../device/keys";

/**
 * The signed-in person's own bearer credential, from RexiMemo's one-time login
 * code exchange. It stays in this browser, is sent only to the provider's API
 * host, and is never logged, backed up or included in analytics.
 */
export interface StoredSession {
  key: string;
  /** Milliseconds since the epoch. */
  expiresAt: number;
  name?: string;
}

const KEY = /^rxm_[A-Za-z0-9_-]{8,200}$/;

export function readSession(now = Date.now()): StoredSession | null {
  try {
    const raw = localStorage.getItem(FLIPBOOK_SESSION_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<StoredSession>;
    if (typeof value.key !== "string" || !KEY.test(value.key) || typeof value.expiresAt !== "number" || value.expiresAt <= now) {
      localStorage.removeItem(FLIPBOOK_SESSION_KEY);
      return null;
    }
    return { key: value.key, expiresAt: value.expiresAt, name: typeof value.name === "string" ? value.name : undefined };
  } catch {
    return null;
  }
}

export function validKey(key: unknown): key is string {
  return typeof key === "string" && KEY.test(key);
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
