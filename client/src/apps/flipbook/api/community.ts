/**
 * The community Flipbook is waiting to connect to.
 *
 * Nothing in the shipped app talks to RexiMemo. The owner has asked RexiMemo
 * for written permission to reach its API through a DualScreen Space Worker
 * route (a server-side proxy). Until that arrives there is no provider: the
 * app shows its "not here yet" post and only links out to RexiMemo's own site.
 * docs/FLIPBOOK.md lists what changes once permission is granted.
 */
export const COMMUNITY = {
  name: "RexiMemo",
  /** Opened in a new tab for people who want to watch now. Never fetched. */
  site: "https://reximemo.net/",
} as const;
