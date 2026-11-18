// Authentication: registration, login, logout, and a requireAuth middleware.
//
// Sessions are opaque random tokens. A browser on this site holds one as an
// httpOnly, SameSite=Lax cookie. A client that cannot -- a mobile app, or a
// front end served from another site -- asks for it in the response body by
// sending `X-Auth-Mode: token` when it signs in, and then presents it as
// `Authorization: Bearer <token>`. Either way the session is the same row and
// only the SHA-256 hash of the token is persisted, so a database leak does not
// expose usable sessions. Login is rate-limited to blunt brute force.

import {
  hashPassword,
  verifyPassword,
  generateSessionToken,
  hashToken,
  dummyPasswordHash
} from "./crypto.mjs";
import {
  adminEmails,
  allowedEmails,
  isAdmin,
  isLockedOut,
  maxUsers,
  publicSignupAllowed
} from "./access.mjs";
import { isProduction } from "./deployment.mjs";
import { revokeAllApiAccess } from "./api-tokens.mjs";
import { internalCaller } from "./internal-request.mjs";

const SESSION_COOKIE = "rr_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;
// scrypt takes the whole input, so an unbounded password is a cheap way to
// make the server do expensive work.
const MAX_PASSWORD_LENGTH = 200;
const MAX_NAME_LENGTH = 80;

// Per-account login throttle: how many guesses one address may make against
// one email before it has to wait. Counted in Postgres rather than in memory,
// so it holds across instances and cold starts -- an in-memory count is no
// obstacle to anyone who can spread guesses over a few serverless instances.
const MAX_ATTEMPTS = 10;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

// What the browser learns about the signed-in account. isAdmin decides which
// surfaces it shows (the bank side of budgeting is admin-only); the server
// enforces the same line on every route regardless.
function publicUser(user) {
  return { id: user.id, email: user.email, name: user.name, isAdmin: isAdmin(user.email) };
}

/** The session token a request carries: a bearer token, else the cookie. */
export function sessionTokenOf(req) {
  const header = String(req.headers?.authorization ?? "");
  const bearer = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(header.trim());
  if (bearer) return bearer[1];
  return req.cookies?.[SESSION_COOKIE] || null;
}

/** Whether the client asked for its session token in the response body. */
export function wantsTokenInBody(req) {
  return String(req.headers?.["x-auth-mode"] ?? "").toLowerCase() === "token";
}

export function createAuth(prisma, limitStore = null) {
  // Built once at startup so login can compare against something real when
  // there is no account (or no stored hash) to compare against.
  const dummyHash = dummyPasswordHash();

  // Who may sign in and who is an admin is decided by server/access.mjs from
  // the environment; say what was decided, once, where a deploy log shows it.
  const admins = [...adminEmails()];
  const signup = publicSignupAllowed()
    ? "open to anyone"
    : allowedEmails().size > 0
      ? `closed to ${allowedEmails().size} listed account(s)`
      : "open (nothing configured)";
  console.log(`Access: sign-up ${signup}; admin accounts: ${admins.length > 0 ? admins.join(", ") : "none"}.`);

  // Expired sessions were only ever deleted if that exact token was presented
  // again after expiry -- which a browser never does, because the cookie's
  // maxAge matches the session TTL and it drops the cookie first. So the table
  // grew by one unreachable row per login, forever. Purge on a timer, and on
  // every login: the timer serves a long-running server, but never fires in a
  // serverless function, whose process rarely lives an hour.
  const purgeExpiredSessions = async () => {
    try {
      const { count } = await prisma.session.deleteMany({
        where: { expiresAt: { lt: new Date() } }
      });
      if (count > 0) console.log(`Purged ${count} expired session(s).`);
    } catch (error) {
      console.error("Failed to purge expired sessions:", error);
    }
  };
  setInterval(purgeExpiredSessions, 60 * 60 * 1000).unref();

  function cookieOptions(req) {
    // Secure whenever the request arrived over TLS -- and always in
    // production, where a session cookie that would travel over plain HTTP is
    // a misconfiguration to fail loudly on (login stops working), not one to
    // paper over.
    const secure = isProduction() || req.secure || req.headers["x-forwarded-proto"] === "https";
    return { httpOnly: true, sameSite: "lax", secure, maxAge: SESSION_TTL_MS, path: "/" };
  }

  async function startSession(req, res, userId) {
    await purgeExpiredSessions();
    const token = generateSessionToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await prisma.session.create({
      data: {
        tokenHash: hashToken(token),
        userId,
        expiresAt
      }
    });
    // A token client gets the token in the body and no cookie: it has
    // nowhere to keep one, and a stray cookie would only confuse it.
    if (wantsTokenInBody(req)) return { token, expiresAt: expiresAt.toISOString() };
    res.cookie(SESSION_COOKIE, token, cookieOptions(req));
    return {};
  }

  const requireAuth = async (req, res, next) => {
    // The server calling its own routes for an account whose token it already
    // checked (an MCP tool). Nothing that came over the network can be one.
    const caller = internalCaller(req);
    if (caller) {
      req.userId = caller.userId;
      req.userEmail = caller.userEmail;
      req.isAdmin = caller.isAdmin;
      // No session of its own, so "every other session" means all of them.
      req.sessionId = "";
      return next();
    }

    try {
      const token = sessionTokenOf(req);
      if (!token) return res.status(401).json({ error: "Authentication required." });

      const session = await prisma.session.findUnique({
        where: { tokenHash: hashToken(token) },
        include: { user: { select: { email: true } } }
      });
      if (!session || session.expiresAt < new Date()) {
        if (session) await prisma.session.delete({ where: { id: session.id } }).catch(() => {});
        res.clearCookie(SESSION_COOKIE, { path: "/" });
        return res.status(401).json({ error: "Session expired." });
      }
      // Sessions other accounts already hold must stop working too.
      if (isLockedOut(session.user.email)) {
        res.clearCookie(SESSION_COOKIE, { path: "/" });
        return res.status(401).json({ error: "Authentication required." });
      }

      req.userId = session.userId;
      req.sessionId = session.id;
      req.userEmail = session.user.email;
      req.isAdmin = isAdmin(session.user.email);
      next();
    } catch (error) {
      console.error("Auth check failed:", error);
      res.status(500).json({ error: "Authentication check failed." });
    }
  };

  // For routes that are admin features: the bank, and anything that reads or
  // writes bank transactions. Runs after requireAuth, which sets req.isAdmin.
  const requireAdmin = (req, res, next) => {
    if (!req.isAdmin) {
      return res.status(403).json({ error: "This feature is only available to admin accounts." });
    }
    next();
  };

  // Registers routes only. The cookie parser requireAuth depends on is mounted
  // by the server alongside the other global middleware, because requireAuth is
  // also used to gate middleware that runs before any route.
  function register(app) {
    app.post("/api/auth/register", async (req, res) => {
      const email = String(req.body?.email ?? "").trim().toLowerCase();
      // On a locked deployment the one allowed address may still register --
      // that is how the owner creates their account on a fresh database --
      // and every other address is turned away before any validation that
      // could hint at which address that is.
      if (isLockedOut(email)) {
        return res.status(403).json({ error: "Registration is closed." });
      }
      const password = String(req.body?.password ?? "");
      const name = req.body?.name ? String(req.body.name).trim() : null;

      if (!EMAIL_RE.test(email)) {
        return res.status(400).json({ error: "A valid email is required." });
      }
      if (password.length < MIN_PASSWORD_LENGTH) {
        return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` });
      }
      if (password.length > MAX_PASSWORD_LENGTH) {
        return res.status(400).json({ error: `Password must be at most ${MAX_PASSWORD_LENGTH} characters.` });
      }

      try {
        const existing = await prisma.user.findUnique({ where: { email } });
        if (existing) {
          return res.status(409).json({ error: "An account with that email already exists." });
        }

        // The instance holds a bounded number of accounts (see
        // server/access.mjs). Admins are exempt, so a full instance can never
        // stop the operator from creating their own account.
        //
        // Counted and created outside one transaction: at this size the race
        // needs two people registering in the same instant to land on 21
        // accounts, and paying for serializable isolation on every signup to
        // prevent that is not a trade worth making.
        if (!isAdmin(email)) {
          const limit = maxUsers();
          if ((await prisma.user.count()) >= limit) {
            return res.status(403).json({
              error: `This app has reached its limit of ${limit} accounts.`
            });
          }
        }

        const user = await prisma.user.create({
          data: { email, name, passwordHash: await hashPassword(password) }
        });
        const session = await startSession(req, res, user.id);
        res.status(201).json({ ...publicUser(user), ...session });
      } catch (error) {
        console.error("Registration failed:", error);
        res.status(500).json({ error: "Could not create account." });
      }
    });

    app.post("/api/auth/login", async (req, res) => {
      const email = String(req.body?.email ?? "").trim().toLowerCase();
      const password = String(req.body?.password ?? "");
      // No account has a longer password, and hashing one would be expensive.
      if (password.length > MAX_PASSWORD_LENGTH) {
        return res.status(401).json({ error: "Invalid email or password." });
      }
      // Keyed on both address and email so one person guessing at one account
      // cannot lock out everybody else behind the same address.
      const throttleKey = `login-account:${req.ip}:${email}`;

      if (limitStore) {
        const attempt = await limitStore.check(throttleKey, {
          windowMs: ATTEMPT_WINDOW_MS,
          max: MAX_ATTEMPTS
        });
        if (!attempt.allowed) {
          res.setHeader("Retry-After", String(attempt.retryAfterSeconds));
          return res.status(429).json({ error: "Too many attempts. Try again later." });
        }
      }

      try {
        const user = await prisma.user.findUnique({ where: { email } });
        // Always run verify to keep timing uniform whether or not the user
        // exists. The stand-in must be a real hash: the previous placeholder
        // ("scrypt$00$00") decoded to a single expected byte, so a random
        // password matched it roughly 1 try in 256 -- which logged an attacker
        // straight into any account whose passwordHash was NULL.
        const stored = user?.passwordHash;
        const ok = await verifyPassword(password, stored ?? (await dummyHash));
        // An account with no password set cannot be logged into with one. While
        // locked, any other account gets the same answer as a wrong password, so
        // the response doesn't reveal which email the app is locked to.
        if (!user || !stored || !ok || isLockedOut(user.email)) {
          return res.status(401).json({ error: "Invalid email or password." });
        }
        if (limitStore) await limitStore.reset(throttleKey);
        const session = await startSession(req, res, user.id);
        res.json({ ...publicUser(user), ...session });
      } catch (error) {
        console.error("Login failed:", error);
        res.status(500).json({ error: "Could not log in." });
      }
    });

    app.post("/api/auth/logout", async (req, res) => {
      const token = sessionTokenOf(req);
      if (token) {
        await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } }).catch(() => {});
      }
      res.clearCookie(SESSION_COOKIE, { path: "/" });
      res.status(204).end();
    });

    // Close the account and remove everything belonging to it.
    //
    // Receipts are deliberately deleted first. Their relation to the user is
    // onDelete: SetNull (a receipt outlives the account that saved it, which
    // is what keeps a shared receipt readable), so deleting the user alone
    // would leave every receipt and every stored photo behind with no owner
    // and no way to reach them -- the opposite of what "delete my account"
    // promises. Everything else (sessions, people, rent, aliases, bank
    // connections) cascades from the user row.
    app.delete("/api/auth/account", requireAuth, async (req, res) => {
      const password = String(req.body?.password ?? "");

      try {
        const user = await prisma.user.findUnique({ where: { id: req.userId } });
        if (!user) return res.status(401).json({ error: "Authentication required." });

        // A live session is not enough to destroy the account: someone at a
        // borrowed laptop should not be able to, and it costs one field.
        const ok = user.passwordHash
          ? await verifyPassword(password, user.passwordHash)
          : false;
        if (!ok) {
          return res.status(403).json({ error: "That password is not correct." });
        }

        await prisma.$transaction(async (tx) => {
          await tx.receipt.deleteMany({ where: { userId: req.userId } });
          await tx.user.delete({ where: { id: req.userId } });
        });

        res.clearCookie(SESSION_COOKIE, { path: "/" });
        res.status(204).end();
      } catch (error) {
        console.error("Account deletion failed:", error);
        res.status(500).json({ error: "Could not delete your account." });
      }
    });

    // --- Account settings, for every account ------------------------------

    app.patch("/api/auth/profile", requireAuth, async (req, res) => {
      const raw = req.body?.name;
      if (raw !== null && typeof raw !== "string") {
        return res.status(400).json({ error: "name must be a string." });
      }
      const name = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
      if (name.length > MAX_NAME_LENGTH) {
        return res.status(400).json({ error: `Name must be at most ${MAX_NAME_LENGTH} characters.` });
      }
      try {
        const user = await prisma.user.update({ where: { id: req.userId }, data: { name: name || null } });
        res.json(publicUser(user));
      } catch (error) {
        console.error("Profile update failed:", error);
        res.status(500).json({ error: "Could not update your profile." });
      }
    });

    // Changing the password signs every other session out: whoever might
    // have known the old one should not stay signed in with it. It also
    // revokes every API token and connected app (server/api-tokens.mjs).
    app.post("/api/auth/password", requireAuth, async (req, res) => {
      const currentPassword = String(req.body?.currentPassword ?? "");
      const newPassword = String(req.body?.newPassword ?? "");
      if (newPassword.length < MIN_PASSWORD_LENGTH || newPassword.length > MAX_PASSWORD_LENGTH) {
        return res.status(400).json({
          error: `The new password must be ${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters.`
        });
      }
      try {
        const user = await prisma.user.findUnique({ where: { id: req.userId } });
        const ok = user?.passwordHash ? await verifyPassword(currentPassword, user.passwordHash) : false;
        if (!ok) return res.status(403).json({ error: "Your current password is not correct." });
        if (await verifyPassword(newPassword, user.passwordHash)) {
          return res.status(400).json({ error: "The new password is the same as the current one." });
        }
        // Tokens and connected apps go too: one minted from a stolen session
        // would otherwise outlive the password change meant to end it.
        await prisma.$transaction([
          prisma.user.update({ where: { id: req.userId }, data: { passwordHash: await hashPassword(newPassword) } }),
          prisma.session.deleteMany({ where: { userId: req.userId, id: { not: req.sessionId } } }),
          ...revokeAllApiAccess(prisma, req.userId)
        ]);
        res.json({ changed: true });
      } catch (error) {
        console.error("Password change failed:", error);
        res.status(500).json({ error: "Could not change your password." });
      }
    });

    // How many places this account is signed in, without saying anything
    // about them that a session row does not hold (no addresses, no agents).
    app.get("/api/auth/sessions", requireAuth, async (req, res) => {
      try {
        const sessions = await prisma.session.findMany({
          where: { userId: req.userId, expiresAt: { gt: new Date() } },
          orderBy: { createdAt: "desc" },
          select: { id: true, createdAt: true, expiresAt: true }
        });
        res.json({
          active: sessions.length,
          sessions: sessions.map((session) => ({
            current: session.id === req.sessionId,
            signedInAt: session.createdAt,
            expiresAt: session.expiresAt
          }))
        });
      } catch (error) {
        console.error("Failed to list sessions:", error);
        res.status(500).json({ error: "Could not load your sessions." });
      }
    });

    app.post("/api/auth/sessions/revoke-others", requireAuth, async (req, res) => {
      try {
        const { count } = await prisma.session.deleteMany({
          where: { userId: req.userId, id: { not: req.sessionId } }
        });
        res.json({ revoked: count });
      } catch (error) {
        console.error("Failed to revoke sessions:", error);
        res.status(500).json({ error: "Could not sign out your other sessions." });
      }
    });

    app.get("/api/auth/me", requireAuth, async (req, res) => {
      try {
        const user = await prisma.user.findUnique({ where: { id: req.userId } });
        if (!user) return res.status(401).json({ error: "Authentication required." });
        res.json(publicUser(user));
      } catch (error) {
        console.error("Failed to load current user:", error);
        res.status(500).json({ error: "Could not load your account." });
      }
    });
  }

  return { requireAuth, requireAdmin, register };
}
