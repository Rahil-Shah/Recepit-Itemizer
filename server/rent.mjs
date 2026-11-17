// Rent entries: one per month, with an optional proof-of-payment photo and an
// optional bank transaction behind it (admin accounts only).

import { parseMonthParam } from "./month.mjs";
import { MAX_IMAGE_CHARS, isShortString, isStorableAmount, parseImageDataUrl, toNumber } from "./validation.mjs";

export function registerRent(app, { requireAuth, prisma }) {
  // Helper: serialize RentEntry
  function serializeRentEntry(entry) {
    return {
      id: entry.id,
      year: entry.year,
      month: entry.month,
      amount: toNumber(entry.amount),
      propertyName: entry.propertyName,
      date: entry.date.toISOString().slice(0, 10),
      hasPhoto: Boolean(entry.photoMimeType),
      bankTransactionId: entry.bankTransactionId ?? null,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt
    };
  }

  // A rent entry's proof of payment, decoded back to binary, on the same terms
  // as a receipt photo above. The full data export fetches these one at a time.
  app.get("/api/rent-entries/:entryId/photo", requireAuth, async (req, res) => {
    try {
      const entry = await prisma.rentEntry.findFirst({
        where: { id: req.params.entryId, userId: req.userId },
        select: { photoData: true, photoMimeType: true }
      });
      if (!entry?.photoData || !entry.photoMimeType) {
        return res.status(404).json({ error: "No photo for this rent entry." });
      }
      res.setHeader("Content-Type", entry.photoMimeType);
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader("Content-Disposition", "inline");
      res.send(Buffer.from(entry.photoData, "base64"));
    } catch (error) {
      console.error("Failed to load rent photo:", error);
      res.status(500).json({ error: "Failed to load rent photo." });
    }
  });

  // POST /api/rent-entries - Create rent entry
  app.post("/api/rent-entries", requireAuth, async (req, res) => {
    const body = req.body ?? {};
    const { month, year, amount, propertyName, date, photoDataUrl, bankTransactionId } = body;

    // Validate required fields
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      return res.status(400).json({ error: "month must be a number between 1 and 12." });
    }
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return res.status(400).json({ error: "year must be a valid year." });
    }
    if (!isStorableAmount(amount)) {
      return res.status(400).json({ error: "amount must be a number within range." });
    }
    // An unparseable date used to reach the database as an Invalid Date and
    // come back as a 500.
    const entryDate = date === undefined || date === null ? new Date(year, month - 1, 1) : typeof date === "string" ? new Date(date) : null;
    if (!entryDate || Number.isNaN(entryDate.getTime())) {
      return res.status(400).json({ error: "date must be a valid ISO string." });
    }
    if (propertyName !== undefined && propertyName !== null && !isShortString(propertyName)) {
      return res.status(400).json({ error: "propertyName must be a short string." });
    }
    if (bankTransactionId !== undefined && bankTransactionId !== null && !isShortString(bankTransactionId)) {
      return res.status(400).json({ error: "bankTransactionId must be a short string." });
    }
    // A rent entry backed by a bank transaction is a bank feature, so admin-only;
    // a rent entry typed in by hand is for everyone.
    if (bankTransactionId && !req.isAdmin) {
      return res.status(403).json({ error: "Only admin accounts can log rent from a bank transaction." });
    }

    const photo = photoDataUrl ? parseImageDataUrl(photoDataUrl) : null;
    if (photoDataUrl && !photo) {
      return res.status(400).json({ error: "photoDataUrl must be a base64 JPEG, PNG, WebP, or PDF data URL." });
    }
    if (photoDataUrl && photoDataUrl.length > MAX_IMAGE_CHARS) {
      return res.status(400).json({ error: "The photo is too large." });
    }

    try {
      // A transaction may only back a rent entry if it is the caller's own, so a
      // guessed id cannot attach someone else's spending to this account.
      if (bankTransactionId) {
        const owned = await prisma.bankTransaction.findFirst({
          where: { id: bankTransactionId, account: { connection: { userId: req.userId } } },
          select: { id: true }
        });
        if (!owned) {
          return res.status(404).json({ error: "Bank transaction not found." });
        }
        const alreadyLogged = await prisma.rentEntry.findUnique({
          where: { bankTransactionId },
          select: { id: true }
        });
        if (alreadyLogged) {
          return res.status(400).json({ error: "This transaction is already logged as rent." });
        }
      }

      // Check unique constraint: (userId, year, month)
      const existing = await prisma.rentEntry.findUnique({
        where: { userId_year_month: { userId: req.userId, year, month } }
      });

      if (existing) {
        return res.status(400).json({ error: "A rent entry already exists for this month." });
      }

      const created = await prisma.rentEntry.create({
        data: {
          userId: req.userId,
          year,
          month,
          amount,
          propertyName: propertyName ?? null,
          date: entryDate,
          photoData: photo?.data ?? null,
          photoMimeType: photo?.mimeType ?? null,
          bankTransactionId: bankTransactionId || null
        }
      });

      res.status(201).json(serializeRentEntry(created));
    } catch (error) {
      console.error("Failed to create rent entry:", error);
      res.status(500).json({ error: "Failed to create rent entry." });
    }
  });

  // GET /api/rent-entries?month=YYYY-MM - List rent entries
  app.get("/api/rent-entries", requireAuth, async (req, res) => {
    try {
      let whereClause = { userId: req.userId };

      // Optional month filter
      if (req.query.month) {
        const parsed = parseMonthParam(req.query.month);
        if (!parsed) {
          return res.status(400).json({ error: "month must be in YYYY-MM format." });
        }
        whereClause.year = parsed.year;
        whereClause.month = parsed.month;
      }

      const entries = await prisma.rentEntry.findMany({
        where: whereClause,
        orderBy: [{ year: "desc" }, { month: "desc" }],
        omit: { photoData: true }
      });

      res.json(entries.map(serializeRentEntry));
    } catch (error) {
      console.error("Failed to list rent entries:", error);
      res.status(500).json({ error: "Failed to load rent entries." });
    }
  });

  // PATCH /api/rent-entries/:entryId - Update rent entry
  app.patch("/api/rent-entries/:entryId", requireAuth, async (req, res) => {
    const body = req.body ?? {};

    try {
      // Verify entry belongs to user
      const entry = await prisma.rentEntry.findFirst({
        where: { id: req.params.entryId, userId: req.userId }
      });

      if (!entry) {
        return res.status(404).json({ error: "Rent entry not found." });
      }

      // Validate fields that are provided
      const updateData = {};

      if (body.amount !== undefined) {
        if (!isStorableAmount(body.amount)) {
          return res.status(400).json({ error: "amount must be a number within range." });
        }
        updateData.amount = body.amount;
      }

      if (body.propertyName !== undefined) {
        if (body.propertyName !== null && !isShortString(body.propertyName)) {
          return res.status(400).json({ error: "propertyName must be a short string." });
        }
        updateData.propertyName = body.propertyName;
      }

      if (body.date !== undefined && body.date !== null) {
        // The month/year columns must follow the date, or an entry moved to a
        // different month would keep counting under its old one.
        const match = typeof body.date === "string" && /^(\d{4})-(\d{2})-(\d{2})/.exec(body.date);
        if (!match) {
          return res.status(400).json({ error: "date must be a valid ISO string." });
        }
        updateData.date = new Date(body.date);
        updateData.year = parseInt(match[1], 10);
        updateData.month = parseInt(match[2], 10);
        if (Number.isNaN(updateData.date.getTime())) {
          return res.status(400).json({ error: "date must be a valid ISO string." });
        }
        if (updateData.month < 1 || updateData.month > 12) {
          return res.status(400).json({ error: "date must contain a valid month." });
        }
        if (updateData.year < 2000 || updateData.year > 2100) {
          return res.status(400).json({ error: "date must contain a valid year." });
        }
      }

      if (body.photoDataUrl !== undefined && body.photoDataUrl !== null) {
        const photo = parseImageDataUrl(body.photoDataUrl);
        if (!photo) {
          return res.status(400).json({ error: "photoDataUrl must be a base64 JPEG, PNG, WebP, or PDF data URL." });
        }
        if (body.photoDataUrl.length > MAX_IMAGE_CHARS) {
          return res.status(400).json({ error: "The photo is too large." });
        }
        updateData.photoData = photo.data;
        updateData.photoMimeType = photo.mimeType;
      }

      // Handle removing photo
      if (body.photoDataUrl === null) {
        updateData.photoData = null;
        updateData.photoMimeType = null;
      }

      if (Object.keys(updateData).length === 0) {
        // Nothing to update
        return res.json(serializeRentEntry(entry));
      }

      const updated = await prisma.rentEntry.update({
        where: { id: req.params.entryId },
        data: updateData
      });

      res.json(serializeRentEntry(updated));
    } catch (error) {
      // P2002 = unique (userId, year, month) — the entry was moved into a month
      // that already has one.
      if (error?.code === "P2002") {
        return res.status(400).json({ error: "A rent entry already exists for this month." });
      }
      console.error("Failed to update rent entry:", error);
      res.status(500).json({ error: "Failed to update rent entry." });
    }
  });

  // DELETE /api/rent-entries/:entryId - Delete rent entry
  app.delete("/api/rent-entries/:entryId", requireAuth, async (req, res) => {
    try {
      const result = await prisma.rentEntry.deleteMany({
        where: { id: req.params.entryId, userId: req.userId }
      });

      if (result.count === 0) {
        return res.status(404).json({ error: "Rent entry not found." });
      }

      res.status(204).end();
    } catch (error) {
      console.error("Failed to delete rent entry:", error);
      res.status(500).json({ error: "Failed to delete rent entry." });
    }
  });

  // GET /api/rent-entries/summary?month=YYYY-MM - Get rent spending summary
  app.get("/api/rent-entries/summary", requireAuth, async (req, res) => {
    try {
      let whereClause = { userId: req.userId };

      // Optional month filter
      if (req.query.month) {
        const parsed = parseMonthParam(req.query.month);
        if (!parsed) {
          return res.status(400).json({ error: "month must be in YYYY-MM format." });
        }
        whereClause.year = parsed.year;
        whereClause.month = parsed.month;
      }

      const entries = await prisma.rentEntry.findMany({
        where: whereClause,
        orderBy: [{ year: "desc" }, { month: "desc" }],
        omit: { photoData: true }
      });

      const rentTotal = entries.reduce((sum, entry) => sum + Number(entry.amount), 0);

      res.json({
        rentTotal,
        entries: entries.map(serializeRentEntry)
      });
    } catch (error) {
      console.error("Failed to get rent summary:", error);
      res.status(500).json({ error: "Failed to get rent summary." });
    }
  });
}
