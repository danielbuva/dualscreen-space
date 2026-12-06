import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isHttpHost } from "./origin.ts";
import { ANALYTICS_ORIGIN, ANALYTICS_PATH } from "../../shared/src/webAnalytics.ts";
import { advanceHomebrewGames, homebrewGames } from "../../client/src/library/homebrew.ts";
import { REXIMEMO_ORIGIN } from "../../client/src/apps/flipbook/api/origin.ts";

const turnstileOrigin = "https://challenges.cloudflare.com";
const downloadOrigins = [...new Set([...homebrewGames, ...advanceHomebrewGames]
  .flatMap(({ direct }) => direct ? [new URL(direct.url).origin] : []))];
// Flipbook reads the community API directly from the browser. Thumbnails and animation
// files come from the same API host as fetched bytes decoded in memory, so img-src and
// media-src stay unchanged.
const communityOrigins = [REXIMEMO_ORIGIN];

export function staticSecurityHeaders(directory: string, socketUrl?: string, analytics = false, publicRooms = false) {
  const index = join(directory, "index.html");
  const preload = existsSync(index) && /<script data-console-preload>([\s\S]*?)<\/script>/
    .exec(readFileSync(index, "utf8").replace(/\r\n?/g, "\n"))?.[1];
  const hash = preload ? ` 'sha256-${createHash("sha256").update(preload).digest("base64")}'` : "";
  const externalSocket = socketUrl ? new URL(socketUrl) : undefined;
  if (externalSocket && externalSocket.protocol !== "ws:" && externalSocket.protocol !== "wss:") {
    throw new Error("WS_CONNECT_URL must use ws: or wss:");
  }

  return (host: string | undefined) => {
    // Older Safari does not always treat WebSockets on the page's host as 'self'.
    const sockets = isHttpHost(host) ? ` ws://${host} wss://${host}` : "";
    const external = externalSocket ? ` ${externalSocket.origin}` : "";
    const frames = [
      ...(analytics ? [`${ANALYTICS_ORIGIN}${ANALYTICS_PATH}`] : []),
      ...(publicRooms ? [turnstileOrigin] : []),
    ];
    return {
      "content-security-policy": [
        "default-src 'none'",
        `script-src 'self' 'wasm-unsafe-eval'${hash}${publicRooms ? ` ${turnstileOrigin}` : ""}`,
        "style-src 'self'",
        "img-src 'self' data: blob:",
        [`connect-src 'self'${sockets}${external}`, ...downloadOrigins, ...communityOrigins].join(" "),
        "worker-src 'self'",
        "manifest-src 'self'",
        ...(frames.length ? [`frame-src ${frames.join(" ")}`] : []),
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "form-action 'none'",
      ].join("; "),
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "cross-origin-resource-policy": "same-origin",
      "permissions-policy": "geolocation=(), payment=(), usb=()",
      // Keep session codes and room names out of subresource referrers.
      "referrer-policy": "strict-origin",
    };
  };
}
