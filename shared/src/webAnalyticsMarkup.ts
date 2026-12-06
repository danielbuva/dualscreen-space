import { ANALYTICS_ORIGIN, ANALYTICS_PATH, ANALYTICS_SCRIPT } from "./webAnalytics.ts";

// The Worker is the only route serving this source as HTML. Its sandbox and the
// iframe sandbox also keep the vendor script out of the app's origin.
export const ANALYTICS_BOOTSTRAP = `(() => {
  if (window === window.parent || window.origin !== "null" || document.referrer ||
      location.origin !== ${JSON.stringify(ANALYTICS_ORIGIN)} || location.pathname !== ${JSON.stringify(ANALYTICS_PATH)} ||
      location.search || location.hash) return;
  const beacon = document.createElement("script");
  beacon.type = "module";
  beacon.src = ${JSON.stringify(ANALYTICS_SCRIPT)};
  beacon.dataset.cfBeacon = JSON.stringify({ token: document.body.dataset.token, spa: false });
  document.head.append(beacon);
})();`;
