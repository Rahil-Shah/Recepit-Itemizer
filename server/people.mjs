import { MAX_PEOPLE_PER_ACCOUNT, MAX_TEXT_LENGTH } from "./validation.mjs";

// The people an account splits receipts with.
//
// Shared by the people routes (server/app.mjs) and the MCP tools
// (server/mcp-tools.mjs), which both need the owner's own entry to exist.

/**
 * The account owner's own participant row. A receipt split three ways should
 * only put a third of the bill in the owner's budget, which needs them to be
 * one of the people it is split between. Created on first use rather than at
 * signup so existing accounts pick one up too.
 */
export async function ensureSelfPerson(prisma, userId) {
  const existing = await prisma.accountPerson.findFirst({
    where: { userId, isSelf: true }
  });
  if (existing) return existing;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { name: true, email: true }
  });
  // Fall back through name, the local part of the email, then a plain label:
  // the column is only unique per user, so a collision with a person the user
  // already added by the same name is the one case that needs a distinct name.
  const preferred = (user?.name ?? "").trim() || (user?.email ?? "").split("@")[0].trim() || "Me";
  const candidates = [preferred, `${preferred} (me)`, "Me", "Myself"];

  for (const name of candidates) {
    const taken = await prisma.accountPerson.findUnique({
      where: { userId_name: { userId, name } }
    });
    if (taken) {
      // An ordinary person already holds this name; promote it rather than
      // leaving the user with two rows that mean the same person.
      if (name === preferred) {
        return prisma.accountPerson.update({ where: { id: taken.id }, data: { isSelf: true } });
      }
      continue;
    }
    return prisma.accountPerson.create({ data: { userId, name, isSelf: true } });
  }

  // Every candidate was taken by someone else; fall back to a unique suffix.
  return prisma.accountPerson.create({
    data: { userId, name: `Me ${Date.now().toString(36)}`, isSelf: true }
  });
}

export function registerPeople(app, { requireAuth, prisma }) {
  const serializeAccountPerson = (person) => ({
    id: person.id,
    name: person.name,
    isSelf: person.isSelf ?? false
  });

  // GET /api/people - list all account people for the user
  app.get("/api/people", requireAuth, async (req, res) => {
    try {
      await ensureSelfPerson(prisma, req.userId);
      const people = await prisma.accountPerson.findMany({
        where: { userId: req.userId },
        orderBy: [{ isSelf: "desc" }, { name: "asc" }]
      });
      res.json(people.map(serializeAccountPerson));
    } catch (error) {
      console.error("Failed to list people:", error);
      res.status(500).json({ error: "Failed to load people." });
    }
  });

  // POST /api/people - add a person to split with. Adding a name that is
  // already there hands back the existing person (200) rather than a second
  // row, and does not count against the limit.
  app.post("/api/people", requireAuth, async (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";

    if (!name || name.length > MAX_TEXT_LENGTH) {
      return res.status(400).json({ error: "Name must be 1-200 characters." });
    }

    const key = { userId_name: { userId: req.userId, name } };
    try {
      const existing = await prisma.accountPerson.findUnique({ where: key });
      if (existing) return res.json(serializeAccountPerson(existing));

      const count = await prisma.accountPerson.count({ where: { userId: req.userId } });
      if (count >= MAX_PEOPLE_PER_ACCOUNT) {
        return res.status(400).json({ error: `You can only add up to ${MAX_PEOPLE_PER_ACCOUNT} people.` });
      }

      const person = await prisma.accountPerson.create({ data: { userId: req.userId, name } });
      res.status(201).json(serializeAccountPerson(person));
    } catch (error) {
      // Two requests adding the same name at once: the second finds the row
      // the first just wrote.
      if (error?.code === "P2002") {
        const existing = await prisma.accountPerson.findUnique({ where: key }).catch(() => null);
        if (existing) return res.json(serializeAccountPerson(existing));
      }
      console.error("Failed to add person:", error);
      res.status(500).json({ error: "Failed to add person." });
    }
  });

  // DELETE /api/people/:id - delete a person
  app.delete("/api/people/:id", requireAuth, async (req, res) => {
    try {
      // Verify the person belongs to the user before deleting
      const person = await prisma.accountPerson.findUnique({
        where: { id: req.params.id }
      });

      if (!person) {
        return res.status(404).json({ error: "Person not found." });
      }

      if (person.userId !== req.userId) {
        return res.status(403).json({ error: "Unauthorized." });
      }

      // Removing yourself would leave past splits with a share belonging to
      // nobody, and there would be no way to get the row back.
      if (person.isSelf) {
        return res.status(400).json({ error: "You can't remove yourself from the people list." });
      }

      // Delete the person (cascades to Person records and their assignments)
      await prisma.accountPerson.delete({
        where: { id: req.params.id }
      });

      res.status(204).end();
    } catch (error) {
      console.error("Failed to delete person:", error);
      res.status(500).json({ error: "Failed to delete person." });
    }
  });

  // GET /api/people/search?q=... - search for people
  app.get("/api/people/search", requireAuth, async (req, res) => {
    const query = typeof req.query.q === "string" ? req.query.q.trim() : "";

    if (!query || query.length === 0) {
      return res.json([]);
    }

    try {
      const people = await prisma.accountPerson.findMany({
        where: {
          userId: req.userId,
          name: {
            contains: query,
            mode: "insensitive"
          }
        },
        orderBy: { name: "asc" },
        take: 10
      });

      res.json(people.map((person) => ({ id: person.id, name: person.name })));
    } catch (error) {
      console.error("Failed to search people:", error);
      res.status(500).json({ error: "Failed to search people." });
    }
  });
}
