import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { staticSecurityHeaders } from "../../server/src/securityHeaders.ts";
import { ANALYTICS_ASSET } from "../../shared/src/webAnalytics.ts";
import { ANALYTICS_BOOTSTRAP } from "../../shared/src/webAnalyticsMarkup.ts";

export function cloudflareAssets(): Plugin {
  let socketUrl: string | undefined;
  let analyticsToken: string | undefined;
  let publicRooms = false;
  return {
    name: "cloudflare-static-assets",
    apply: "build",
    configResolved(config) {
      socketUrl = config.env.VITE_WS_URL;
      publicRooms = config.env.VITE_PUBLIC_ROOMS === "true";
      if (config.isProduction && config.env.VITE_CLOUDFLARE_WEB_ANALYTICS_TOKEN) {
        const token = config.env.VITE_CLOUDFLARE_WEB_ANALYTICS_TOKEN;
        if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) throw new Error("Invalid Cloudflare Web Analytics site token.");
        analyticsToken = token;
      }
    },
    writeBundle({ dir }) {
      if (!dir) return;
      // Read the final HTML, after the inline preload has acquired its model manifest.
      const security = staticSecurityHeaders(dir, socketUrl, Boolean(analyticsToken), publicRooms)(undefined);
      if (analyticsToken) {
        const document = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Site visit analytics</title>` +
          `<body data-token="${analyticsToken}"><script>${ANALYTICS_BOOTSTRAP}</script></body></html>`;
        writeFileSync(join(dir, ANALYTICS_ASSET), document);
      }
      const headerRules = ["/*", ...Object.entries(security).map(([name, value]) => `  ${name}: ${value}`)];
      headerRules.push("https://dualscreen.space/*", "  Strict-Transport-Security: max-age=31536000");
      headerRules.push("/.well-known/security.txt", "  Content-Type: text/plain; charset=utf-8", "  Cache-Control: no-cache");
      for (const path of ["/", "/index.html", "/service-worker.js", "/app.webmanifest", "/icons/*", "/console-posters/*", "/cores/*", "/legal/*", "/licenses/*"]) {
        headerRules.push(path, "  Cache-Control: no-cache");
      }
      headerRules.push("/assets/*", "  Cache-Control: public, max-age=31536000, immutable", "  Vary: Accept-Encoding");
      for (const path of ["/cores/melonds/COPYING", "/cores/melonds/SOURCE.md"]) {
        headerRules.push(path, "  Content-Type: text/plain; charset=utf-8");
      }
      writeFileSync(join(dir, "_headers"), headerRules.join("\n") + "\n");
      // The offline installer deliberately rejects redirects. Keep its index.html
      // URL and the existing public notices direct under automatic HTML routing.
      writeFileSync(join(dir, "_redirects"), [
        "/index.html / 200", "/licenses/index.html /licenses/ 200",
        "/legal/privacy.html /legal/privacy 200", "/legal/terms.html /legal/terms 200", "",
      ].join("\n"));
      // Keep ordinary budget sidecars on disk for the Node server and CI. Cloudflare
      // compresses those types at its edge; the Worker serves only negotiated meshes.
      writeFileSync(join(dir, ".assetsignore"), [
        "/.vite/", "*.br", "*.gz",
        "!/assets/*.meshbin.br", "!/assets/*.meshbin.gz", "",
      ].join("\n"));
    },
  };
}
