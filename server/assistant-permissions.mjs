// What an AI assistant may do on an account, decided by its owner.
//
// A connection's scopes (server/api-tokens.mjs) say how much the owner handed
// over when they connected it. This is the other half: one table per account,
// edited in Settings → Assistant permissions, that applies to every assistant
// on that account at once and can be changed at any time without reconnecting
// anything. A tool runs only if both allow it, and both are checked on every
// call (server/mcp-registry.mjs).
//
// Each area of the app has a level:
//
//   off    the assistant does not see the area's tools at all
//   view   look, change nothing
//   edit   also add and change
//   full   also delete, disconnect, and anything else that is hard to undo
//
// Everything starts at full. Only choices the owner made are stored, so an
// account nobody has touched holds null, and an area added later starts at
// full as well.
//
// The table can only be changed by someone signed in to the site. No tool
// writes to it, nor creates a token: an assistant that could raise its own
// access would make the whole page meaningless.

import { internalCaller } from "./internal-request.mjs";

export const LEVELS = ["off", "view", "edit", "full"];
const LEVEL_LABELS = { off: "Off", view: "View only", edit: "View and change", full: "Full control" };

/** In the order Settings shows them. `levels` leaves out any that would mean the same as another. */
export const AREAS = [
  {
    key: "receipts",
    label: "Receipts",
    description: "Items, prices, splits and photos. Full control can also delete receipts.",
    levels: ["off", "view", "edit", "full"]
  },
  {
    key: "people",
    label: "People",
    description: "Who you split with. Full control can also remove someone, which takes them off past splits.",
    levels: ["off", "view", "edit", "full"]
  },
  {
    key: "sharing",
    label: "Share links",
    description: "Public links to a receipt. Full control can create, change and stop them.",
    levels: ["off", "view", "full"]
  },
  {
    key: "items",
    label: "Item names",
    description: "Names you confirmed for shorthand. Full control can save and forget them, and look items up with Gemini.",
    levels: ["off", "view", "full"]
  },
  {
    key: "expenses",
    label: "Rent and education expenses",
    description: "Food totals, rent payments and exports. Full control can also delete rent payments.",
    levels: ["off", "view", "edit", "full"]
  },
  {
    key: "budget",
    label: "Budget",
    description: "Spending by month and category. Full control can also re-sort a month with Gemini.",
    levels: ["off", "view", "full"]
  },
  {
    key: "bank",
    label: "Bank",
    description: "Transactions, syncing and linked receipts. Full control can also disconnect a bank.",
    levels: ["off", "view", "edit", "full"],
    adminOnly: true
  },
  {
    key: "account",
    label: "Account",
    description: "Your profile and connections. Full control can also sign out devices, disconnect assistants and remove your Gemini key.",
    levels: ["off", "view", "edit", "full"]
  },
  {
    key: "admin",
    label: "Admin tools",
    description: "Every account on this site and its usage. Full control can also sign an account out.",
    levels: ["off", "view", "full"],
    adminOnly: true
  }
];
const AREAS_BY_KEY = new Map(AREAS.map((area) => [area.key, area]));

export const areaLabel = (key) => AREAS_BY_KEY.get(key).label;
export const levelLabel = (level) => LEVEL_LABELS[level];

/** Every area with its level: what is stored, over the default of full. */
export function resolvePermissions(stored) {
  const chosen = stored !== null && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  return Object.fromEntries(
    AREAS.map((area) => [area.key, Object.hasOwn(chosen, area.key) && area.levels.includes(chosen[area.key]) ? chosen[area.key] : "full"])
  );
}

/** Whether `permissions` (resolved) reach `level` in an area. */
export function permits(permissions, area, level) {
  return LEVELS.indexOf(permissions[area]) >= LEVELS.indexOf(level);
}

const areasFor = (isAdmin) => AREAS.filter((area) => isAdmin || !area.adminOnly);

function serialize(stored, isAdmin) {
  const permissions = resolvePermissions(stored);
  return {
    areas: areasFor(isAdmin).map((area) => ({
      key: area.key,
      label: area.label,
      description: area.description,
      levels: area.levels.map((level) => ({ key: level, label: LEVEL_LABELS[level] })),
      level: permissions[area.key]
    }))
  };
}

/** The choices in a request body, or { error }. */
export function validatePermissions(body, isAdmin) {
  const wanted = body?.permissions;
  if (wanted === null || typeof wanted !== "object" || Array.isArray(wanted) || Object.keys(wanted).length === 0) {
    return { error: "permissions must name at least one area and its level." };
  }
  const known = new Map(areasFor(isAdmin).map((area) => [area.key, area]));
  for (const [key, level] of Object.entries(wanted)) {
    const area = known.get(key);
    if (!area) return { error: `There is no area called "${key.slice(0, 40)}".` };
    if (!area.levels.includes(level)) return { error: `${area.label} can be ${area.levels.join(", ")}.` };
  }
  return { permissions: wanted };
}

export function registerAssistantPermissions(app, requireAuth, prisma) {
  const load = (userId) => prisma.user.findUnique({ where: { id: userId }, select: { assistantPermissions: true } });

  app.get("/api/assistant-permissions", requireAuth, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const user = await load(req.userId);
      res.json(serialize(user?.assistantPermissions, req.isAdmin));
    } catch (error) {
      console.error("Failed to load assistant permissions:", error);
      res.status(500).json({ error: "Could not load what assistants may do." });
    }
  });

  // Takes only the areas being changed, so two changes made a moment apart
  // cannot undo each other: they are merged in the database, not here.
  app.put("/api/assistant-permissions", requireAuth, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (internalCaller(req)) return res.status(403).json({ error: "Only you can change this, in Settings." });
    const { error, permissions } = validatePermissions(req.body, req.isAdmin);
    if (error) return res.status(400).json({ error });
    try {
      await prisma.$executeRaw`
        UPDATE users
        SET "assistantPermissions" = COALESCE("assistantPermissions", '{}'::jsonb) || ${JSON.stringify(permissions)}::jsonb
        WHERE id = ${req.userId}`;
      const user = await load(req.userId);
      res.json(serialize(user?.assistantPermissions, req.isAdmin));
    } catch (failure) {
      console.error("Failed to save assistant permissions:", failure);
      res.status(500).json({ error: "Could not save that." });
    }
  });
}
