/**
 * Flipbook's community API, relayed by the Worker to RexiMemo's v1 API under
 * DualScreen Space's own read key (granted by RexiMemo for this use). Paths
 * after this prefix are RexiMemo's v1 paths; the Worker allows only the ones
 * Flipbook uses. See docs/FLIPBOOK.md.
 */
export const COMMUNITY_API_PATH = "/api/community/v1";

/** A RexiMemo bearer credential: the shared key, or a person's own sign-in. */
export const REXIMEMO_KEY = /^rxm_[A-Za-z0-9_-]{8,200}$/;

/** Shown to RexiMemo on every relayed request. */
export const COMMUNITY_USER_AGENT = "DualScreenSpace-Flipbook/1.0 (+https://dualscreen.space; unofficial client)";
