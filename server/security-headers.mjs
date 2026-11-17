// The security headers every response carries, and the Content Security
// Policy for the pages. One definition: the Express app sets them when it
// serves the site itself, and vercel.json repeats them for the files Vercel's
// CDN serves without ever reaching the app (tests/security-headers.test.mjs
// fails if the two drift apart).

export const SECURITY_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin"
});

/**
 * What a page of this site may load and talk to. Everything is its own
 * (public/ holds no inline script or style), plus:
 *
 * - Google Fonts: the stylesheet and the font files it names.
 * - Plaid Link, fetched when an admin connects a bank: its script, the frame
 *   it opens, and the Plaid hosts that frame's parent talks to.
 * - data: and blob: images, for the receipt photo preview before upload.
 * - style attributes (style-src-attr), which Plaid Link sets on its frame.
 *   Style *elements* and stylesheets stay limited to this site and Google.
 *
 * API responses are JSON and do not carry it; the OAuth consent page sets a
 * stricter one of its own (server/oauth.mjs).
 */
export const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' https://cdn.plaid.com",
  "style-src 'self' https://fonts.googleapis.com",
  "style-src-attr 'unsafe-inline'",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://*.plaid.com",
  "frame-src https://cdn.plaid.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join("; ");

/** Express middleware: the baseline headers everywhere, the CSP on pages. */
export function securityHeaders() {
  return (req, res, next) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    if (req.path !== "/api" && !req.path.startsWith("/api/")) {
      res.setHeader("Content-Security-Policy", PAGE_CSP);
    }
    // Only meaningful (and only honoured by browsers) over TLS. Vercel sets its
    // own; this covers a self-hosted server behind a TLS-terminating proxy.
    if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=31536000");
    next();
  };
}
