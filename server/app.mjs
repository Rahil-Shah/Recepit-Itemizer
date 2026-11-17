// The Express app: every route and middleware, built around a Prisma client
// that the caller supplies. server.mjs builds the real one from DATABASE_URL
// and listens; the tests build one on an in-process database (see
// tests/helpers/test-server.mjs) and drive the same routes over HTTP.

import { fileURLToPath } from "node:url";
import path from "node:path";
import express from "express";
import cookieParser from "cookie-parser";
import { createAuth } from "./auth.mjs";
import { createBank } from "./bank.mjs";
import { registerGemini } from "./gemini.mjs";
import { registerItemIdentity } from "./item-identity.mjs";
import { createRateLimiter, createSingleFlight } from "./rate-limit.mjs";
import { createRateLimitStore, dbRateLimiter } from "./rate-limit-db.mjs";
import { EXPORT_RATE_LIMIT } from "./education-export.mjs";
import { SPENDING_EXPORT_RATE_LIMIT } from "./spending-export.mjs";
import { registerBudgetCategorize, CATEGORIZE_RATE_LIMIT } from "./budget-categorize.mjs";
import { registerReceipts } from "./receipts.mjs";
import { registerPeople } from "./people.mjs";
import { registerRent } from "./rent.mjs";
import { registerEducation } from "./education.mjs";
import { ASSIGNMENT_MODES, MAX_ASSIGNMENTS, MAX_LINES, isShortString, isStorableAmount } from "./validation.mjs";
import { apiVersionAlias, corsMiddleware, registerApiPlatform } from "./api-platform.mjs";
import { registerAdminBackup, BACKUP_RATE_LIMIT } from "./admin-backup.mjs";
import { registerAdminMetrics, ADMIN_RATE_LIMIT } from "./admin-metrics.mjs";
import { registerReceiptShare, SHARE_RATE_LIMIT, SHARED_EDIT_RATE_LIMIT } from "./receipt-share.mjs";
import { isVercel } from "./deployment.mjs";
import { registerApiTokens, TOKEN_RATE_LIMIT } from "./api-tokens.mjs";
import { registerMcp, MCP_RATE_LIMIT, MCP_ADDRESS_RATE_LIMIT } from "./mcp.mjs";
import {
  registerOAuth,
  REGISTER_RATE_LIMIT,
  TOKEN_ENDPOINT_RATE_LIMIT,
  AUTHORIZE_RATE_LIMIT,
  METADATA_RATE_LIMIT
} from "./oauth.mjs";


const __dirname = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Build the app. `prisma` is the database client every route uses; `plaid`
 * replaces the Plaid client (server/plaid.mjs) when given, as the tests do.
 */
export function createApp({ prisma, plaid }) {
  const app = express();

  // First of all: /api/v1 paths become /api paths, so everything mounted
  // below applies to both, and an allowed origin's preflight is answered
  // before any limit or auth check (see server/api-platform.mjs).
  app.use(apiVersionAlias());
  app.use(corsMiddleware());

  // Behind a reverse proxy, req.ip (used by rate limiting and the login throttle)
  // only reflects the real client when Express is told to trust the proxy. Opt in
  // explicitly via env so forwarded headers aren't trusted by default (they are
  // spoofable when directly exposed). TRUST_PROXY=true, or a hop count / subnet.
  //
  // On Vercel there is always exactly one proxy in front of the function, and it
  // overwrites X-Forwarded-For with the client address rather than appending to
  // whatever the client sent, so trusting that one hop is safe and needs no
  // configuration.
  const trustProxy = process.env.TRUST_PROXY || (isVercel() ? "1" : "");
  if (trustProxy) {
    app.set("trust proxy", trustProxy === "true" ? 1 : /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
  }

  // Don't advertise the framework.
  app.disable("x-powered-by");

  // Baseline security headers (conservative — no CSP, to avoid breaking the
  // Plaid Link script and Google Fonts the frontend loads).
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    // Only meaningful (and only honoured by browsers) over TLS. Vercel sets its
    // own; this covers a self-hosted server behind a TLS-terminating proxy.
    if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=31536000");
    next();
  });

  // Broad limit across the whole API, plus a much stricter limit on the auth
  // endpoints to slow credential stuffing and mass account creation.
  //
  // These run BEFORE any body parser. Mounted after, they could not help: the
  // 16mb parser below would have already buffered and JSON.parsed the entire
  // body of an unauthenticated request before the limiter or the 401 was
  // reached, so a handful of concurrent posts to the Gemini route could exhaust
  // memory without so much as a cookie.
  // The in-memory limiter is the free first line: no query, and it turns away a
  // flood before it reaches the database. It cannot be the only line, because
  // each serverless instance keeps its own copy and a cold start forgets it --
  // so the routes worth protecting also count in Postgres, shared by every
  // instance (see server/rate-limit-db.mjs).
  // An admin backup is one request per page of every table, which a large
  // database can push past this blanket count; those pages have their own,
  // higher limit (see server/admin-backup.mjs) and still require an admin.
  const blanketLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 300 });
  // Counted per address before any session lookup, like the blanket limit,
  // so a flood of made-up tokens on this path is turned away for free.
  const backupLimiter = createRateLimiter(BACKUP_RATE_LIMIT);
  // The MCP endpoint is called by hosted assistants (claude.ai) from a few
  // addresses shared by everyone who connected one, so it is counted per
  // address on a looser limit of its own, and per account once the token is
  // known (see registerMcp below).
  const mcpAddressLimiter = createRateLimiter(MCP_ADDRESS_RATE_LIMIT);
  app.use("/api", (req, res, next) => {
    if (req.path.startsWith("/admin/backup/")) return backupLimiter(req, res, next);
    if (req.path === "/mcp") return mcpAddressLimiter(req, res, next);
    return blanketLimiter(req, res, next);
  });
  const limitStore = createRateLimitStore(prisma);

  const authLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: "Too many authentication attempts. Try again later."
  });
  app.use("/api/auth/login", authLimiter);
  app.use("/api/auth/register", authLimiter);
  // A password change checks the current password, so it is a guess like any
  // login and is limited like one.
  app.use("/api/auth/password", authLimiter);

  // Shared across instances: what actually bounds credential stuffing and mass
  // account creation on a public URL.
  app.use(
    "/api/auth/login",
    dbRateLimiter(limitStore, {
      bucket: "login",
      windowMs: 15 * 60 * 1000,
      max: 30,
      message: "Too many sign-in attempts. Try again later."
    })
  );
  // Registration is rarer than login by nature, and each one costs a row that
  // counts against MAX_USERS, so it gets a tighter window of its own.
  app.use(
    "/api/auth/register",
    dbRateLimiter(limitStore, {
      bucket: "register",
      windowMs: 60 * 60 * 1000,
      max: 10,
      message: "Too many accounts created from here. Try again later."
    })
  );

  // Identification calls a paid model on the operator's key, and the browser
  // will happily fire one per receipt. The blanket /api limit is far too loose
  // for a route that costs money per request, so this one gets its own -- tight
  // enough to bound a runaway client or a scripted caller, loose enough that a
  // person working through a stack of receipts never meets it.
  const identifyLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 40,
    message: "Too many identification requests. Give it a minute."
  });
  const identifyLimiterShared = dbRateLimiter(limitStore, {
    bucket: "identify",
    windowMs: 15 * 60 * 1000,
    max: 40,
    message: "Too many identification requests. Give it a minute."
  });

  // Receipt parsing is the most expensive route in the app: it accepts the
  // largest body of any endpoint (16mb), holds it in memory while base64 is
  // decoded, and spends a paid Gemini call per request. The blanket /api limit
  // of 300 is far too generous for that -- 300 requests is nearly 5GB of body
  // buffering and 300 paid calls per window, per IP.
  //
  // It went unnoticed while parsing was something a user did once per photo.
  // A "Try again" button turns it into something a user can hold down, so the
  // route gets a ceiling of its own, well above any real use of the app and far
  // below what a stuck retry loop or a script could otherwise spend.
  //
  // Mounted before the 16mb body parser below, so a refused request is rejected
  // without the server ever buffering the image it was carrying.
  const parseLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: "Too many receipt scans in a row. Give it a minute and try again."
  });
  app.use("/api/gemini/parse", parseLimiter);
  app.use(
    "/api/gemini/parse",
    dbRateLimiter(limitStore, {
      bucket: "parse",
      windowMs: 15 * 60 * 1000,
      max: 30,
      message: "Too many receipt scans in a row. Give it a minute and try again."
    })
  );

  // The education-expense export is the heaviest read in the app (see
  // EXPORT_RATE_LIMIT in server/education-export.mjs for the numbers).
  // The in-memory limiter runs before auth, per address, so a flood never gets
  // as far as a session lookup. The shared one is counted per account (below,
  // on the route itself), so it holds across instances and addresses alike.
  app.use("/api/education-expenses/export", createRateLimiter(EXPORT_RATE_LIMIT));
  const exportLimiterShared = dbRateLimiter(limitStore, {
    bucket: "export",
    ...EXPORT_RATE_LIMIT,
    keyOf: (req) => req.userId
  });
  // One export at a time per account on this instance. A second click while the
  // first is still building would only do the same work twice.
  const spendingExportLimiterShared = dbRateLimiter(limitStore, {
    bucket: "spending-export",
    ...SPENDING_EXPORT_RATE_LIMIT,
    keyOf: (req) => req.userId
  });
  app.use("/api/spending/export", createRateLimiter(SPENDING_EXPORT_RATE_LIMIT));
  const exportSingleFlight = createSingleFlight({
    keyOf: (req) => req.userId,
    message: "An export is already being prepared. Wait for it to finish."
  });

  const auth = createAuth(prisma, limitStore);
  const { requireAuth, requireAdmin } = auth;

  // Cookies are parsed here rather than inside auth.register() because
  // requireAuth reads them, and it now gates a middleware that runs before the
  // route table.
  app.use(cookieParser());

  // Receipt photos arrive as base64 JSON on the Gemini proxy route, so it needs
  // a larger body cap than the rest of the API (body-parser skips re-parsing, so
  // mounting the bigger limit first scopes it to this path only). requireAuth
  // gates the big parser, so only a logged-in user can make the server hold
  // 16mb of request body.
  app.use("/api/gemini/parse", requireAuth, express.json({ limit: "16mb" }));
  // Saving a receipt can carry its photo (downscaled base64, see MAX_IMAGE_CHARS),
  // so this route needs more headroom than the rest of the API too.
  app.use("/api/receipts", requireAuth, express.json({ limit: "12mb" }));
  app.use(express.json({ limit: "2mb" }));

  // Routes last, so every request reaching one has been limited and parsed.

  // For uptime monitors and the platform's own checks: is the process up, and
  // can it reach its database. Says nothing else, to nobody in particular.
  app.get("/api/health", async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ ok: true });
    } catch (error) {
      console.error("Health check failed:", error);
      res.status(503).json({ ok: false });
    }
  });

  auth.register(app);
  registerApiPlatform(app);

  // Admin tools: usage across every account. Admin-only, and counts only.
  registerAdminMetrics(app, requireAuth, requireAdmin, prisma, [createRateLimiter(ADMIN_RATE_LIMIT)]);

  // Whole-database backup for admins, a page at a time.
  registerAdminBackup(app, requireAuth, requireAdmin, prisma, [
    dbRateLimiter(limitStore, { bucket: "backup", ...BACKUP_RATE_LIMIT, keyOf: (req) => req.userId })
  ]);

  // Bank routes are admin-only (see server/access.mjs): the Plaid keys are the
  // operator's, and a regular account has no bank side at all.
  const bank = createBank(prisma, plaid);
  bank.register(app, requireAuth, requireAdmin);

  // Gemini config + image-parsing proxy. Keys (shared or per-user) stay
  // server-side and are never returned to the browser (see server/gemini.mjs).
  registerGemini(app, requireAuth, prisma);

  // Expands abbreviated receipt lines into real product names. Only the lines
  // the browser could not resolve for free get this far (see
  // src/services/item-identity.service.ts for the tiers in front of it).
  registerItemIdentity(app, requireAuth, prisma, [identifyLimiter, identifyLimiterShared]);

  // Sorts a month's receipts and transactions into budget categories with one
  // Gemini call. Paid per request, so it has its own limit.
  registerBudgetCategorize(app, requireAuth, prisma, [
    createRateLimiter(CATEGORIZE_RATE_LIMIT),
    dbRateLimiter(limitStore, { bucket: "categorize", ...CATEGORIZE_RATE_LIMIT, keyOf: (req) => req.userId })
  ]);

  // Personal access tokens and connected apps, managed from Settings, and the
  // MCP endpoint they open (see server/api-tokens.mjs and server/mcp.mjs).
  registerApiTokens(app, requireAuth, prisma, {
    // Counted per account: creating a token needs a session anyway.
    createLimiters: [dbRateLimiter(limitStore, { bucket: "api-token", ...TOKEN_RATE_LIMIT, keyOf: (req) => req.userId })]
  });
  // OAuth, so an app such as claude.ai can be connected with a sign-in and an
  // Allow button instead of a pasted token (see server/oauth.mjs). Registration
  // and the token endpoint are counted per address across instances as well.
  registerOAuth(app, prisma, {
    registerLimiters: [
      createRateLimiter(REGISTER_RATE_LIMIT),
      dbRateLimiter(limitStore, { bucket: "oauth-register", ...REGISTER_RATE_LIMIT })
    ],
    tokenLimiters: [
      createRateLimiter(TOKEN_ENDPOINT_RATE_LIMIT),
      dbRateLimiter(limitStore, { bucket: "oauth-token", ...TOKEN_ENDPOINT_RATE_LIMIT })
    ],
    authorizeLimiters: [createRateLimiter(AUTHORIZE_RATE_LIMIT)],
    metadataLimiters: [createRateLimiter(METADATA_RATE_LIMIT)]
  });
  registerMcp(app, prisma, {
    limiters: [dbRateLimiter(limitStore, { bucket: "mcp", ...MCP_RATE_LIMIT, keyOf: (req) => req.userId })]
  });

  registerReceipts(app, { requireAuth, requireAdmin, prisma });

  // Expiring public links to a receipt (see server/receipt-share.mjs).
  registerReceiptShare(app, requireAuth, prisma, {
    createLimiters: [
      createRateLimiter(SHARE_RATE_LIMIT),
      dbRateLimiter(limitStore, { bucket: "share", ...SHARE_RATE_LIMIT, keyOf: (req) => req.userId })
    ],
    editLimiters: [
      createRateLimiter(SHARED_EDIT_RATE_LIMIT),
      dbRateLimiter(limitStore, { bucket: "shared-edit", ...SHARED_EDIT_RATE_LIMIT })
    ],
    rules: {
      isStorableAmount,
      isShortString,
      modes: ASSIGNMENT_MODES,
      maxLines: MAX_LINES,
      maxAssignments: MAX_ASSIGNMENTS
    }
  });

  registerPeople(app, { requireAuth, prisma });
  registerRent(app, { requireAuth, prisma });
  registerEducation(app, {
    requireAuth,
    requireAdmin,
    prisma,
    exportGuards: [exportLimiterShared, exportSingleFlight],
    spendingExportGuards: [spendingExportLimiterShared]
  });

  // --- Static frontend -------------------------------------------------------

  // A request under /api that no route claimed is answered here, as JSON, and
  // never falls through to the static handler's HTML 404.
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  // Only public/ is ever served: the page, its stylesheets and the compiled
  // bundle. Source, server code, config and dependencies all live outside it,
  // so there is nothing to block -- which is the whole reason for the
  // directory. On Vercel the CDN serves it and this handler is never reached
  // (see vercel.json); dotfiles: "ignore" keeps any stray dotfile a 404 here.
  const publicDir = path.join(__dirname, "public");
  // A share link is a page anyone can open, whatever the token turns out to be
  // worth. The page itself asks the API (vercel.json does the same on Vercel).
  app.get("/r/:token", (_req, res) => res.sendFile(path.join(publicDir, "shared.html")));
  app.use(express.static(publicDir, { dotfiles: "ignore", index: "index.html" }));

  // Anything else is a page that does not exist. Vercel serves public/404.html
  // for these on its own; this is the same answer when the server is hosting the
  // files itself, so a self-hosted deployment does not fall through to Express's
  // bare text 404.
  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    res.status(404).sendFile(path.join(publicDir, "404.html"), (error) => {
      if (error) res.status(404).type("txt").send("Not found");
    });
  });

  // Terminal error handler. Without one, Express's default handler renders the
  // stack trace into the response whenever NODE_ENV isn't "production" — so
  // malformed JSON, an oversized body, or any unhandled rejection in a route
  // handed the caller absolute file paths and internal error text. Log the
  // detail, return a flat message.
  app.use((error, _req, res, _next) => {
    console.error("Unhandled request error:", error);
    if (res.headersSent) return;
    const status = Number(error?.status || error?.statusCode) || 500;
    // Body-parser's own 4xx (bad JSON, payload too large) are the caller's
    // fault and safe to name; everything else stays opaque.
    const message = status >= 400 && status < 500 ? "Invalid request." : "Internal server error.";
    res.status(status).json({ error: message });
  });

  // Exported for the Vercel function (api/index.mjs). Run directly, it listens.
  return app;
}
