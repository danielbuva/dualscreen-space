import { DurableObject } from "cloudflare:workers";
import { STUDIO_VOTER_HEADER, STUDIO_VOTER, type StudioInterestState } from "../../shared/src/studioInterest";

/**
 * The Flipbook Studio interest count: one row per browser that said it would
 * like to make Flipbooks. Rows hold a SHA-256 of a random browser token, never
 * the token, a name, an address or a timestamp finer than the day. Until that
 * day's salt is deleted, a row also holds the digest of the network bucket it
 * was counted in, so a same-day withdrawal frees that bucket's slot.
 *
 * Duplicate votes: a browser holds one token, so it counts once. Clearing
 * storage mints a new token, so new votes from one network are also capped per
 * day. That cap is kept under a salt that changes daily and is then deleted,
 * so network buckets cannot be linked across days or recovered later. An alarm
 * at the next UTC midnight deletes them even if no later request arrives.
 */
export const STUDIO_INTEREST_NAME = "studio-interest-v1";
export const NEW_VOTES_PER_NETWORK_DAY = 6;
export const STUDIO_NETWORK_HEADER = "X-DualScreen-Studio-Network";

const DAY_MS = 86_400_000;
const encoder = new TextEncoder();

async function sha256(value: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function reply(state: StudioInterestState | { error: string }, status = 200) {
  return Response.json(state, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

export class StudioInterest extends DurableObject {
  #sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    this.#sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      // bucket_hash links a vote to its network's daily bucket for same-day refunds only;
      // it is cleared with the day's salt, after which the bucket can't be recovered.
      this.#sql.exec(`CREATE TABLE IF NOT EXISTS voters (token_hash TEXT PRIMARY KEY, day INTEGER NOT NULL, bucket_hash TEXT)`);
      const columns = this.#sql.exec<{ name: string }>("SELECT name FROM pragma_table_info('voters')").toArray();
      if (!columns.some((column) => column.name === "bucket_hash")) this.#sql.exec("ALTER TABLE voters ADD COLUMN bucket_hash TEXT");
      this.#sql.exec(`CREATE TABLE IF NOT EXISTS network_days (bucket_hash TEXT PRIMARY KEY, day INTEGER NOT NULL, votes INTEGER NOT NULL)`);
      this.#sql.exec(`CREATE TABLE IF NOT EXISTS salts (day INTEGER PRIMARY KEY, salt TEXT NOT NULL)`);
    });
  }

  #count() {
    return this.#sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM voters").one().n;
  }

  #has(tokenHash: string) {
    return this.#sql.exec("SELECT 1 FROM voters WHERE token_hash = ?", tokenHash).toArray().length > 0;
  }

  /** Drops every earlier day's salt, network counts and vote-to-network links. */
  #prune(day: number) {
    this.#sql.exec("DELETE FROM salts WHERE day <> ?", day);
    this.#sql.exec("DELETE FROM network_days WHERE day <> ?", day);
    this.#sql.exec("UPDATE voters SET bucket_hash = NULL WHERE bucket_hash IS NOT NULL AND day <> ?", day);
  }

  /** Today's salt, after pruning earlier days. */
  #salt(day: number) {
    this.#prune(day);
    const existing = this.#sql.exec<{ salt: string }>("SELECT salt FROM salts WHERE day = ?", day).toArray()[0];
    if (existing) return existing.salt;
    const salt = crypto.randomUUID();
    this.#sql.exec("INSERT INTO salts (day, salt) VALUES (?, ?)", day, salt);
    return salt;
  }

  async fetch(request: Request) {
    const token = request.headers.get(STUDIO_VOTER_HEADER);
    const tokenHash = token && STUDIO_VOTER.test(token) ? await sha256(token) : undefined;
    if (request.method === "GET") {
      return reply({ count: this.#count(), interested: tokenHash ? this.#has(tokenHash) : false });
    }
    if (!tokenHash) return reply({ error: "invalid_voter" }, 400);
    let interested: unknown;
    try {
      interested = (await request.json<{ interested?: unknown }>()).interested;
    } catch {
      return reply({ error: "bad_request" }, 400);
    }
    if (typeof interested !== "boolean") return reply({ error: "bad_request" }, 400);

    const day = Math.floor(Date.now() / DAY_MS);
    const network = request.headers.get(STUDIO_NETWORK_HEADER) ?? "unknown";
    const bucketHash = await sha256(`${this.#salt(day)}:${network}`);
    // Today's salt exists now, and any vote below records its bucket: delete them
    // at the next UTC midnight even if no other request ever arrives.
    await this.ctx.storage.setAlarm((day + 1) * DAY_MS);
    // Everything after the last await runs synchronously, so overlapping requests
    // for the same voter can't interleave their checks and writes.
    if (!interested) {
      this.ctx.storage.transactionSync(() => {
        const removed = this.#sql.exec<{ bucket_hash: string | null }>(
          "DELETE FROM voters WHERE token_hash = ? RETURNING bucket_hash", tokenHash,
        ).toArray()[0];
        // A vote taken back the same day frees a slot in the network bucket it was
        // counted in (wherever it is withdrawn from). The withdrawn vote leaves the
        // count, so this can't be used to inflate it.
        if (removed?.bucket_hash) {
          this.#sql.exec("UPDATE network_days SET votes = votes - 1 WHERE bucket_hash = ? AND votes > 0", removed.bucket_hash);
        }
      });
      return reply({ count: this.#count(), interested: false });
    }
    const limited = this.ctx.storage.transactionSync(() => {
      if (this.#has(tokenHash)) return false;
      const votes = this.#sql.exec<{ votes: number }>("SELECT votes FROM network_days WHERE bucket_hash = ?", bucketHash).toArray()[0]?.votes ?? 0;
      if (votes >= NEW_VOTES_PER_NETWORK_DAY) return true;
      this.#sql.exec("INSERT INTO voters (token_hash, day, bucket_hash) VALUES (?, ?, ?) ON CONFLICT(token_hash) DO NOTHING", tokenHash, day, bucketHash);
      this.#sql.exec(
        "INSERT INTO network_days (bucket_hash, day, votes) VALUES (?, ?, 1) ON CONFLICT(bucket_hash) DO UPDATE SET votes = votes + 1",
        bucketHash, day,
      );
      return false;
    });
    if (limited) return reply({ error: "rate_limited" }, 429);
    return reply({ count: this.#count(), interested: true });
  }

  /** Runs at the UTC midnight after a day's records were written. */
  async alarm() {
    const day = Math.floor(Date.now() / DAY_MS);
    this.#prune(day);
    // Writes since midnight made today's salt: delete that one tomorrow too.
    if (this.#sql.exec("SELECT 1 FROM salts WHERE day = ?", day).toArray().length) {
      await this.ctx.storage.setAlarm((day + 1) * DAY_MS);
    }
  }
}
