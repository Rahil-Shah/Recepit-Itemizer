// OpenAPI 3.1 description of the HTTP API, served at /api/v1/openapi.json.
//
// For a client that is not this repo's own page: a separate web front end or
// a mobile app. Routes are listed in one table and expanded below, and
// tests/api-platform.test.mjs checks the table against the routes the app
// actually registers, so a new route cannot ship undocumented.

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema) => ({ content: { "application/json": { schema } } });
const idParam = (name, description) => ({ name, in: "path", required: true, schema: { type: "string" }, description });
const queryParam = (name, description, schema = { type: "string" }) => ({ name, in: "query", required: false, schema, description });

/**
 * [method, path, summary, options]. `auth` is "none", "user" (a session),
 * "admin" (a session on an ADMIN_EMAILS account) or "token" (a personal access
 * token or OAuth access token, for the MCP endpoint only).
 */
export const ROUTES = [
  ["get", "/health", "Liveness and database reachability", { auth: "none", tag: "Platform" }],
  ["get", "/meta", "What this server is and how to sign in", { auth: "none", tag: "Platform" }],
  ["get", "/openapi.json", "This document", { auth: "none", tag: "Platform" }],

  ["post", "/auth/register", "Create an account and sign in", { auth: "none", tag: "Auth", body: "Credentials", response: "SignedIn", status: 201 }],
  ["post", "/auth/login", "Sign in", { auth: "none", tag: "Auth", body: "Credentials", response: "SignedIn" }],
  ["post", "/auth/logout", "End the current session", { auth: "none", tag: "Auth", status: 204 }],
  ["get", "/auth/me", "The signed-in account", { auth: "user", tag: "Auth", response: "User" }],
  ["patch", "/auth/profile", "Change the account's display name", { auth: "user", tag: "Auth", response: "User" }],
  ["post", "/auth/password", "Change the password (signs out every other session)", { auth: "user", tag: "Auth", body: "PasswordChange" }],
  ["get", "/auth/sessions", "Where this account is signed in", { auth: "user", tag: "Auth" }],
  ["post", "/auth/sessions/revoke-others", "Sign out every other session", { auth: "user", tag: "Auth" }],
  ["delete", "/auth/account", "Delete the account and everything in it", { auth: "user", tag: "Auth", body: "PasswordConfirmation", status: 204 }],

  ["get", "/tokens", "The account's personal access tokens (never the tokens themselves)", { auth: "user", tag: "Assistants", response: { type: "array", items: ref("ApiToken") } }],
  ["post", "/tokens", "Create a personal access token for an AI assistant; the token is returned once", { auth: "user", tag: "Assistants", body: "CreateApiToken", response: "ApiTokenCreated", status: 201 }],
  ["delete", "/tokens/{id}", "Revoke a personal access token", { auth: "user", tag: "Assistants", status: 204, params: [idParam("id", "Token id")] }],
  ["get", "/connected-apps", "Apps connected through OAuth, such as claude.ai", { auth: "user", tag: "Assistants", response: { type: "array", items: ref("ConnectedApp") } }],
  ["delete", "/connected-apps/{id}", "Disconnect an app and revoke its tokens", { auth: "user", tag: "Assistants", status: 204, params: [idParam("id", "Connected app id")] }],
  ["get", "/assistant-permissions", "What AI assistants may do on this account, area by area", { auth: "user", tag: "Assistants", response: "AssistantPermissions" }],
  ["put", "/assistant-permissions", "Change the level of one or more areas; the rest stay as they are", { auth: "user", tag: "Assistants", body: "ChangeAssistantPermissions", response: "AssistantPermissions" }],
  ["post", "/mcp", "Model Context Protocol endpoint: JSON-RPC 2.0 over Streamable HTTP, stateless. Takes a personal access token or an OAuth access token, never a session", { auth: "token", tag: "Assistants", body: "JsonRpcMessage", response: "JsonRpcMessage" }],
  ["get", "/mcp", "Not served (405): this endpoint has no event stream", { auth: "none", tag: "Assistants", status: 405 }],
  ["delete", "/mcp", "Not served (405): this endpoint keeps no sessions", { auth: "none", tag: "Assistants", status: 405 }],

  ["post", "/oauth/register", "Register an OAuth client (RFC 7591); redirect URIs must be https or loopback http", { auth: "none", tag: "OAuth", status: 201 }],
  ["get", "/oauth/authorize", "The sign-in and consent page (HTML). Requires PKCE with S256", { auth: "none", tag: "OAuth", html: true }],
  ["post", "/oauth/authorize", "The user's answer on the consent page (form post from that page only)", { auth: "none", tag: "OAuth", status: 303 }],
  ["post", "/oauth/token", "Exchange an authorization code (with its PKCE verifier) or a refresh token; form-encoded", { auth: "none", tag: "OAuth" }],
  ["post", "/oauth/revoke", "Revoke an access or refresh token, ending the grant (RFC 7009); form-encoded", { auth: "none", tag: "OAuth" }],

  ["get", "/gemini-config", "Model and whether a Gemini key is available", { auth: "user", tag: "Gemini" }],
  ["put", "/gemini-key", "Save a personal Gemini key (stored encrypted, never returned)", { auth: "user", tag: "Gemini" }],
  ["delete", "/gemini-key", "Remove the personal Gemini key", { auth: "user", tag: "Gemini" }],
  ["post", "/gemini/parse", "Read a receipt photo into items checked against its printed total", { auth: "user", tag: "Gemini", body: "ParseReceipt", response: "ParsedReceipt", unprocessable: "The photo is not a receipt (code not_a_receipt), or nothing on it could be read (code unreadable_receipt)" }],
  ["post", "/items/identify", "Name abbreviated receipt lines", { auth: "user", tag: "Gemini" }],
  ["post", "/budget/categorize", "Sort a month's receipts and transactions into budget categories", { auth: "user", tag: "Gemini" }],

  ["get", "/item-aliases", "Item names the user confirmed", { auth: "user", tag: "Items" }],
  ["put", "/item-aliases", "Confirm an item name", { auth: "user", tag: "Items" }],
  ["delete", "/item-aliases", "Forget a confirmed item name", { auth: "user", tag: "Items", query: [queryParam("lookupKey", "The alias key"), queryParam("storeKey", "Its store")] }],

  ["get", "/people", "The people the user splits with", { auth: "user", tag: "People" }],
  ["post", "/people", "Add a person", { auth: "user", tag: "People" }],
  ["get", "/people/search", "Find people by name", { auth: "user", tag: "People", query: [queryParam("q", "Name prefix")] }],
  ["delete", "/people/{id}", "Remove a person", { auth: "user", tag: "People", params: [idParam("id", "Person id")] }],

  ["get", "/receipts", "Every saved receipt, with lines, people and splits", { auth: "user", tag: "Receipts", response: { type: "array", items: ref("Receipt") } }],
  ["post", "/receipts", "Save a receipt", { auth: "user", tag: "Receipts", body: "SaveReceipt", response: "Receipt", status: 201, unprocessable: "The photo does not show a receipt (code not_a_receipt)" }],
  ["put", "/receipts/{id}", "Replace a saved receipt's contents", { auth: "user", tag: "Receipts", body: "SaveReceipt", response: "Receipt", params: [idParam("id", "Receipt id")], unprocessable: "The photo does not show a receipt (code not_a_receipt)" }],
  ["delete", "/receipts/{id}", "Delete a receipt", { auth: "user", tag: "Receipts", params: [idParam("id", "Receipt id")] }],
  ["get", "/receipts/{id}/image", "The receipt photo (binary)", { auth: "user", tag: "Receipts", params: [idParam("id", "Receipt id")], binary: true }],
  ["post", "/receipts/{id}/shares", "Create an expiring public link", { auth: "user", tag: "Sharing", body: "CreateShare", response: "ShareLink", status: 201, params: [idParam("id", "Receipt id")] }],
  ["get", "/receipts/{id}/shares", "The receipt's live public links", { auth: "user", tag: "Sharing", response: { type: "array", items: ref("Share") }, params: [idParam("id", "Receipt id")] }],
  ["patch", "/receipts/{id}/shares/{shareId}", "Turn editing on or off for a link", { auth: "user", tag: "Sharing", response: "Share", params: [idParam("id", "Receipt id"), idParam("shareId", "Link id")] }],
  ["delete", "/receipts/{id}/shares/{shareId}", "Stop a link working", { auth: "user", tag: "Sharing", status: 204, params: [idParam("id", "Receipt id"), idParam("shareId", "Link id")] }],
  ["get", "/shared-receipts/{token}", "Read a receipt through its public link", { auth: "none", tag: "Sharing", response: "SharedReceipt", params: [idParam("token", "The token from the link")] }],
  ["put", "/shared-receipts/{token}", "Edit a receipt through a link that allows it", { auth: "none", tag: "Sharing", body: "EditSharedReceipt", response: "SharedReceipt", params: [idParam("token", "The token from the link")] }],
  ["patch", "/receipts/{receiptId}/lines/{lineId}", "Flag a line as food", { auth: "user", tag: "Receipts", params: [idParam("receiptId", "Receipt id"), idParam("lineId", "Line id")] }],
  ["get", "/receipts/food-summary", "The owner's food spend for a month", { auth: "user", tag: "Receipts", query: [queryParam("month", "YYYY-MM")] }],
  ["patch", "/receipts/{receiptId}/link-transaction", "Attach a receipt to a bank transaction", { auth: "admin", tag: "Bank", params: [idParam("receiptId", "Receipt id")] }],
  ["delete", "/receipts/{receiptId}/link-transaction", "Detach a receipt from its transaction", { auth: "admin", tag: "Bank", params: [idParam("receiptId", "Receipt id")] }],

  ["get", "/rent-entries", "Rent payments, optionally for one month", { auth: "user", tag: "Rent", query: [queryParam("month", "YYYY-MM")] }],
  ["post", "/rent-entries", "Log a rent payment", { auth: "user", tag: "Rent" }],
  ["get", "/rent-entries/summary", "Rent total for a month", { auth: "user", tag: "Rent", query: [queryParam("month", "YYYY-MM")] }],
  ["patch", "/rent-entries/{entryId}", "Edit a rent payment", { auth: "user", tag: "Rent", params: [idParam("entryId", "Rent entry id")] }],
  ["delete", "/rent-entries/{entryId}", "Delete a rent payment", { auth: "user", tag: "Rent", params: [idParam("entryId", "Rent entry id")] }],
  ["get", "/rent-entries/{entryId}/photo", "The proof-of-payment file (binary)", { auth: "user", tag: "Rent", params: [idParam("entryId", "Rent entry id")], binary: true }],

  ["get", "/education-expenses/export", "Education expenses as a PDF or spreadsheet", { auth: "user", tag: "Exports", query: [queryParam("month", "YYYY-MM"), queryParam("year", "YYYY"), queryParam("format", "pdf or xlsx")], binary: true }],
  ["get", "/spending/export", "All spending as CSV", { auth: "admin", tag: "Exports", binary: true }],

  ["get", "/plaid/link-token", "Start Plaid Link", { auth: "admin", tag: "Bank" }],
  ["post", "/plaid/exchange", "Finish linking a bank", { auth: "admin", tag: "Bank" }],
  ["post", "/plaid/sync", "Import new transactions", { auth: "admin", tag: "Bank" }],
  ["get", "/plaid/connections", "Linked banks", { auth: "admin", tag: "Bank" }],
  ["delete", "/plaid/connections/{id}", "Unlink a bank and delete its transactions", { auth: "admin", tag: "Bank", params: [idParam("id", "Connection id")] }],
  ["get", "/transactions", "Imported bank transactions", { auth: "admin", tag: "Bank", response: { type: "array", items: ref("BankTransaction") } }],
  ["patch", "/bank-transactions/{txnId}/food", "Flag a transaction as food", { auth: "admin", tag: "Bank", params: [idParam("txnId", "Transaction id")] }],

  ["get", "/admin/overview", "Usage across the instance: accounts, receipts, storage, month by month", { auth: "admin", tag: "Admin" }],
  ["get", "/admin/users", "Every account with its usage (no credentials or receipt contents)", { auth: "admin", tag: "Admin" }],
  ["get", "/admin/users/{id}", "One account's usage and its recent receipts' metadata", { auth: "admin", tag: "Admin", params: [idParam("id", "User id")] }],
  ["post", "/admin/users/{id}/sign-out", "End every session an account holds", { auth: "admin", tag: "Admin", params: [idParam("id", "User id")] }],
  ["get", "/admin/backup", "Backup manifest: every table and its row count", { auth: "admin", tag: "Admin", query: [queryParam("secrets", "true to include credential columns", { type: "boolean" })], response: "BackupManifest" }],
  ["get", "/admin/backup/{table}", "One page of a table's rows", { auth: "admin", tag: "Admin", params: [idParam("table", "Table name from the manifest")], query: [queryParam("cursor", "nextCursor from the previous page"), queryParam("secrets", "true to include credential columns", { type: "boolean" })], response: "BackupPage" }]
];

const SCHEMAS = {
  Error: { type: "object", properties: { error: { type: "string" }, code: { type: "string", description: "Set when a caller may want to act on the reason" } }, required: ["error"] },
  Credentials: {
    type: "object",
    required: ["email", "password"],
    properties: { email: { type: "string", format: "email" }, password: { type: "string", minLength: 8 }, name: { type: "string" } }
  },
  PasswordConfirmation: { type: "object", required: ["password"], properties: { password: { type: "string" } } },
  PasswordChange: {
    type: "object",
    required: ["currentPassword", "newPassword"],
    properties: { currentPassword: { type: "string" }, newPassword: { type: "string", minLength: 8, maxLength: 200 } }
  },
  User: {
    type: "object",
    properties: { id: { type: "string" }, email: { type: "string" }, name: { type: ["string", "null"] }, isAdmin: { type: "boolean" } }
  },
  SignedIn: {
    allOf: [
      ref("User"),
      {
        type: "object",
        description: "token and expiresAt are present only when the request sent X-Auth-Mode: token.",
        properties: { token: { type: "string" }, expiresAt: { type: "string", format: "date-time" } }
      }
    ]
  },
  SaveReceipt: {
    type: "object",
    required: ["category", "lines"],
    properties: {
      storeName: { type: ["string", "null"] },
      category: { type: "string" },
      subtotal: { type: ["number", "null"] },
      tax: { type: ["number", "null"] },
      total: { type: ["number", "null"] },
      people: { type: "array", items: { type: "object", properties: { clientId: { type: "string" } } } },
      lines: {
        type: "array",
        items: {
          type: "object",
          properties: {
            clientId: { type: "string" },
            label: { type: "string" },
            amount: { type: "number" },
            ignored: { type: "boolean" },
            isFood: { type: "boolean" },
            itemCode: { type: "string" }
          }
        }
      },
      assignments: {
        type: "array",
        items: {
          type: "object",
          properties: {
            lineClientId: { type: "string" },
            personClientId: { type: "string" },
            mode: { type: "string", enum: ["equal", "percentage", "amount"] },
            value: { type: "number" }
          }
        }
      },
      imageDataUrl: { type: ["string", "null"], description: "A base64 JPEG/PNG/WebP data URL. Refused when it does not show a receipt." },
      photoPass: { type: ["string", "null"], description: "From /gemini/parse. Without it the photo is checked before it is saved, which takes a few seconds." }
    }
  },
  ParseReceipt: {
    type: "object",
    required: ["imageBase64", "mimeType"],
    properties: {
      imageBase64: { type: "string" },
      mimeType: { type: "string", enum: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"] },
      model: { type: "string", description: "Defaults to the model in /gemini-config" }
    }
  },
  ParsedReceipt: {
    type: "object",
    properties: {
      storeName: { type: ["string", "null"] },
      subtotal: { type: ["number", "null"] },
      tax: { type: "number" },
      total: { type: ["number", "null"] },
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            itemCode: { type: ["string", "null"] },
            price: { type: "number", description: "As printed. Negative for money off the whole order." },
            discount: { type: "number", description: "Taken off the price to give what was paid. 0 when a printed saving was already in the price." },
            lowConfidence: { type: "boolean" }
          }
        }
      },
      check: {
        type: "object",
        description: "Whether the items and tax come to the total printed on the receipt",
        properties: {
          status: { type: "string", enum: ["balanced", "mismatch", "unverified", "total-only"] },
          printedTotal: { type: ["number", "null"] },
          itemsTotal: { type: "number" },
          difference: { type: "number", description: "itemsTotal less printedTotal" },
          reads: { type: "integer", description: "How many times the photo was read" }
        }
      },
      photoPass: { type: "string", description: "Send with the photo to /receipts within a day to save it without another check" }
    }
  },
  CreateShare: {
    type: "object",
    required: ["expiresInMinutes"],
    properties: {
      expiresInMinutes: { type: "integer", minimum: 1, maximum: 43200 },
      canEdit: { type: "boolean", default: false }
    }
  },
  Share: {
    type: "object",
    properties: {
      id: { type: "string" },
      canEdit: { type: "boolean" },
      expiresAt: { type: "string", format: "date-time" },
      createdAt: { type: "string", format: "date-time" }
    }
  },
  ShareLink: {
    type: "object",
    description: "A Share, plus the link's path. Returned once: only a hash of the token is stored.",
    properties: {
      id: { type: "string" },
      path: { type: "string", examples: ["/r/abc"] },
      canEdit: { type: "boolean" },
      expiresAt: { type: "string", format: "date-time" },
      createdAt: { type: "string", format: "date-time" }
    }
  },
  SharedReceipt: {
    type: "object",
    properties: {
      storeName: { type: ["string", "null"] },
      category: { type: "string" },
      subtotal: { type: ["number", "null"] },
      tax: { type: ["number", "null"] },
      total: { type: ["number", "null"] },
      createdAt: { type: "string", format: "date-time" },
      updatedAt: { type: "string", format: "date-time" },
      canEdit: { type: "boolean" },
      expiresAt: { type: "string", format: "date-time" },
      people: { type: "array", items: { type: "object" } },
      lines: { type: "array", items: { type: "object" } }
    }
  },
  EditSharedReceipt: {
    type: "object",
    required: ["updatedAt", "storeName", "tax", "lines"],
    properties: {
      updatedAt: { type: "string", description: "From the SharedReceipt being edited; a stale value answers 409" },
      storeName: { type: ["string", "null"] },
      tax: { type: ["number", "null"] },
      lines: {
        type: "array",
        items: {
          type: "object",
          required: ["label", "amount", "assignments"],
          properties: {
            id: { type: "string", description: "Omit for a new item" },
            label: { type: "string" },
            amount: { type: "number" },
            assignments: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  personId: { type: "string" },
                  mode: { type: "string", enum: ["equal", "percentage", "amount"] },
                  value: { type: "number" }
                }
              }
            }
          }
        }
      }
    }
  },
  Receipt: {
    type: "object",
    properties: {
      id: { type: "string" },
      storeName: { type: ["string", "null"] },
      category: { type: "string" },
      budgetCategory: { type: ["string", "null"] },
      subtotal: { type: ["number", "null"] },
      tax: { type: ["number", "null"] },
      total: { type: ["number", "null"] },
      createdAt: { type: "string", format: "date-time" },
      hasImage: { type: "boolean" },
      people: { type: "array", items: { type: "object" } },
      lines: { type: "array", items: { type: "object" } }
    }
  },
  CreateApiToken: {
    type: "object",
    required: ["name", "expiresInDays", "access"],
    properties: {
      name: { type: "string", minLength: 1, maxLength: 80 },
      expiresInDays: { type: "integer", enum: [7, 30, 90, 365] },
      access: {
        type: "string",
        enum: ["read", "write", "full"],
        description: "read receipts; also correct and save them (write); or everything the account's assistant permissions allow (full)"
      },
      canWrite: { type: "boolean", deprecated: true, description: "The older form of access: true for write, false for read" }
    }
  },
  AssistantPermissions: {
    type: "object",
    properties: {
      areas: {
        type: "array",
        items: {
          type: "object",
          properties: {
            key: { type: "string" },
            label: { type: "string" },
            description: { type: "string" },
            levels: { type: "array", items: { type: "object", properties: { key: { type: "string" }, label: { type: "string" } } } },
            level: { type: "string", enum: ["off", "view", "edit", "full"] }
          }
        }
      }
    }
  },
  ChangeAssistantPermissions: {
    type: "object",
    required: ["permissions"],
    properties: {
      permissions: {
        type: "object",
        description: "Area key to level, such as { \"receipts\": \"view\" }",
        additionalProperties: { type: "string", enum: ["off", "view", "edit", "full"] }
      }
    }
  },
  ApiToken: {
    type: "object",
    properties: {
      id: { type: "string" },
      name: { type: "string" },
      prefix: { type: "string", description: "The token's first characters, to tell tokens apart" },
      scopes: { type: "array", items: { type: "string", enum: ["receipts:read", "receipts:write", "account:full"] } },
      expiresAt: { type: "string", format: "date-time" },
      lastUsedAt: { type: ["string", "null"], format: "date-time" },
      createdAt: { type: "string", format: "date-time" }
    }
  },
  ApiTokenCreated: {
    allOf: [
      ref("ApiToken"),
      { type: "object", properties: { token: { type: "string", description: "rr_pat_..., shown only in this response" } } }
    ]
  },
  ConnectedApp: {
    type: "object",
    properties: {
      id: { type: "string" },
      name: { type: "string" },
      scopes: { type: "array", items: { type: "string" } },
      connectedAt: { type: "string", format: "date-time" },
      lastUsedAt: { type: ["string", "null"], format: "date-time" },
      expiresAt: { type: "string", format: "date-time" }
    }
  },
  JsonRpcMessage: {
    description: "A JSON-RPC 2.0 message, or (from older clients) a batch of them. See https://modelcontextprotocol.io",
    oneOf: [{ type: "object" }, { type: "array", items: { type: "object" } }]
  },
  BankTransaction: {
    type: "object",
    properties: {
      id: { type: "string" },
      date: { type: "string", format: "date" },
      description: { type: ["string", "null"] },
      amount: { type: "number", description: "Negative for money out" },
      category: { type: ["string", "null"] },
      budgetCategory: { type: ["string", "null"] },
      isFood: { type: "boolean" },
      account: { type: ["string", "null"] },
      linkedReceiptId: { type: ["string", "null"] }
    }
  },
  BackupManifest: {
    type: "object",
    properties: {
      format: { type: "string" },
      generatedAt: { type: "string", format: "date-time" },
      includesSecrets: { type: "boolean" },
      tables: { type: "array", items: { type: "object", properties: { name: { type: "string" }, rows: { type: "integer" } } } }
    }
  },
  BackupPage: {
    type: "object",
    properties: {
      table: { type: "string" },
      rows: { type: "array", items: { type: "object" } },
      nextCursor: { type: ["string", "null"] }
    }
  }
};

function operation([method, path, summary, options]) {
  const responses = {};
  const ok = String(options.status ?? 200);
  if (options.status === 204) {
    responses[ok] = { description: "Done" };
  } else if (options.status === 303) {
    responses[ok] = { description: "Redirect back to the client with a code or an error" };
  } else if (options.html) {
    responses[ok] = { description: "An HTML page", content: { "text/html": { schema: { type: "string" } } } };
  } else if (options.status === 405) {
    responses[ok] = { description: "Method not allowed", ...json(ref("Error")) };
  } else if (options.binary) {
    responses[ok] = { description: "The file", content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } };
  } else {
    const schema = typeof options.response === "string" ? ref(options.response) : options.response ?? { type: "object" };
    responses[ok] = { description: "OK", ...json(schema) };
  }
  responses["400"] = { description: "The request was not valid", ...json(ref("Error")) };
  if (options.auth !== "none") responses["401"] = { description: "Not signed in", ...json(ref("Error")) };
  if (options.auth === "admin") responses["403"] = { description: "Not an admin account", ...json(ref("Error")) };
  if (options.unprocessable) responses["422"] = { description: options.unprocessable, ...json(ref("Error")) };
  responses["429"] = { description: "Rate limited; see Retry-After", ...json(ref("Error")) };

  return [
    path,
    method,
    {
      summary,
      tags: [options.tag],
      ...(options.auth === "none" ? { security: [] } : {}),
      ...(options.auth === "token" ? { security: [{ bearerAuth: [] }] } : {}),
      ...(options.auth === "admin" ? { "x-requires-admin": true } : {}),
      ...(options.params || options.query ? { parameters: [...(options.params ?? []), ...(options.query ?? [])] } : {}),
      ...(options.body ? { requestBody: { required: true, ...json(ref(options.body)) } } : {}),
      responses
    }
  ];
}

const paths = {};
for (const route of ROUTES) {
  const [path, method, op] = operation(route);
  paths[path] = { ...(paths[path] ?? {}), [method]: op };
}

export const OPENAPI_SPEC = {
  openapi: "3.1.0",
  info: {
    title: "Receipt Ring API",
    version: "1.0.0",
    description:
      "AI assistants connect through the MCP endpoint (/mcp) with a personal access token from Settings, or through OAuth: discovery starts at /.well-known/oauth-protected-resource/api/mcp on this server's origin. Every route is served under /api/v1 (and, for this repo's own page, /api). Browsers on this site sign in with a cookie. Other clients -- a mobile app, or a front end on another origin -- send `X-Auth-Mode: token` to /auth/login or /auth/register, keep the returned token, and send it as `Authorization: Bearer <token>`. Browsers on another origin must be listed in the server's CORS_ORIGINS."
  },
  servers: [{ url: "/api/v1" }],
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  tags: ["Platform", "Auth", "Assistants", "OAuth", "Receipts", "People", "Items", "Rent", "Gemini", "Exports", "Bank", "Admin"].map((name) => ({ name })),
  paths,
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer" },
      cookieAuth: { type: "apiKey", in: "cookie", name: "rr_session" }
    },
    schemas: SCHEMAS
  }
};
