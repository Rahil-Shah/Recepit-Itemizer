// Calling the app's own routes from inside the server.
//
// An MCP tool that logs rent or unlinks a bank should do exactly what the
// page's own button does: the same validation, the same ownership checks, the
// same admin check, the same rate limits. So it runs the route itself, through
// the whole middleware stack, with no socket in between (a serverless function
// cannot call itself over the network and wait).
//
// Who is calling is kept in a WeakMap keyed by the request object, and only
// dispatch() below writes to it. requireAuth (server/auth.mjs) reads it. A
// request from the network is a different object, so no header, cookie or body
// can make one look internal.

import http from "node:http";

const callers = new WeakMap();

/** The account an internal request acts for, or null for any other request. */
export function internalCaller(req) {
  return callers.get(req) ?? null;
}

/**
 * Run one request through the app as `caller` ({ userId, userEmail, isAdmin })
 * and resolve with { status, headers, body } once the route has answered.
 */
export function dispatch(app, { method, path, body, caller }) {
  return new Promise((resolve, reject) => {
    // Limits counted per address are counted per account here: the address is
    // the assistant's, which everyone who connected it shares.
    const req = new http.IncomingMessage({ remoteAddress: `account:${caller.userId}` });
    req.method = method;
    req.url = path;
    req.headers = { host: "internal" };
    // Already parsed; the body parsers leave a finished request alone.
    req.complete = true;
    req.body = body;
    callers.set(req, caller);

    const res = new http.ServerResponse(req);
    const chunks = [];
    const collect = (chunk, encoding) => {
      if (chunk === undefined || chunk === null || typeof chunk === "function") return;
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk, typeof encoding === "string" ? encoding : "utf8") : Buffer.from(chunk));
    };
    // Own properties, because Express swaps the response's prototype.
    res.write = (chunk, encoding) => {
      collect(chunk, encoding);
      return true;
    };
    let ended = false;
    res.end = (chunk, encoding) => {
      if (ended) return res;
      ended = true;
      collect(chunk, encoding);
      if (!res.headersSent) res.writeHead(res.statusCode);
      resolve({ status: res.statusCode, headers: res.getHeaders(), body: Buffer.concat(chunks) });
      // What a real response does when it is done; single-flight limits and
      // the like wait for it.
      res.emit("finish");
      res.emit("close");
      return res;
    };

    app.handle(req, res, (error) => reject(error ?? new Error(`No route for ${method} ${path}`)));
  });
}
