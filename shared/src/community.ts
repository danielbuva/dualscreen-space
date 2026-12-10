/**
 * Flipbook's community API, relayed by the Worker to RexiMemo's v1 API under
 * DualScreen Space's own read key (granted by RexiMemo for this use). Paths
 * after this prefix are RexiMemo's v1 paths; the Worker allows only the ones
 * Flipbook uses. See docs/FLIPBOOK.md.
 */
export const COMMUNITY_API_PATH = "/api/community/v1";

/**
 * A RexiMemo bearer credential: the shared key, or a person's own sign-in.
 * RexiMemo documents only the `rxm_` prefix, not the characters or length, so
 * this accepts any visible ASCII. It keeps out empty values, whitespace and
 * anything that couldn't travel in a header; RexiMemo decides what's valid.
 */
export const REXIMEMO_KEY = /^[\x21-\x7e]{8,1024}$/;

/** Shown to RexiMemo on every relayed request. */
export const COMMUNITY_USER_AGENT = "DualScreenSpace-Flipbook/1.0 (+https://dualscreen.space; unofficial client)";
