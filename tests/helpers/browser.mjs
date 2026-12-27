// The browser the end-to-end tests drive: a Chromium on this machine if there is
// one, or else the Chrome that is installed (GitHub's runners come with it).
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";

const CHROMIUM = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";

export function launchBrowser() {
  return chromium.launch(existsSync(CHROMIUM) ? { executablePath: CHROMIUM } : { channel: "chrome" });
}

/** Keeps a page to the test server. Web fonts are not what is being tested. */
export function stayOn(server, page) {
  return page.route((url) => url.origin !== server.baseUrl, (route) => route.abort());
}
