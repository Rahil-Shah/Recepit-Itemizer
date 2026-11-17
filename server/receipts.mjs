// Saved receipts: create, rewrite, list, delete, the photo, the food flag on a
// line, and the link to a bank transaction.

import { identificationFields, normalizeStoredItemCode } from "./identification.mjs";
import { maxReceiptsPerUser } from "./access.mjs";
import {
  ASSIGNMENT_MODES,
  BadRequestError,
  MAX_ASSIGNMENTS,
  MAX_IMAGE_CHARS,
  MAX_LINES,
  MAX_PEOPLE,
  isShortString,
  isStorableAmount,
  parseImageDataUrl,
  toNumber
} from "./validation.mjs";

export function registerReceipts(app, { requireAuth, requireAdmin, prisma }) {
  function serializeReceipt(receipt) {
    return {
      id: receipt.id,
      storeName: receipt.storeName,
      category: receipt.category,
      budgetCategory: receipt.budgetCategory ?? null,
      subtotal: toNumber(receipt.subtotal),
      tax: toNumber(receipt.tax),
      total: toNumber(receipt.total),
      createdAt: receipt.createdAt,
      // Sent back as expectedUpdatedAt with an edit, so a save based on a copy
      // that has since changed (a share link, an assistant, another tab) is
      // refused instead of overwriting it.
      updatedAt: receipt.updatedAt,
      // The photo itself is fetched separately (GET /api/receipts/:id/image) so
      // the history list stays small; this only says whether there is one.
      hasImage: Boolean(receipt.imageMimeType),
      // The bank transaction this receipt is attached to, if any. History needs
      // it to show that a receipt is already accounted for and to offer the
      // link/unlink action without first loading the whole transaction list.
      linkedTransaction: receipt.linkedTransaction
        ? {
            id: receipt.linkedTransaction.id,
            description: receipt.linkedTransaction.description,
            date: receipt.linkedTransaction.date.toISOString().slice(0, 10),
            amount: toNumber(receipt.linkedTransaction.amount)
          }
        : null,
      people: receipt.people.map((person) => ({
        id: person.accountPersonId,
        name: person.accountPerson.name,
        isSelf: person.accountPerson.isSelf ?? false
      })),
      lines: receipt.lines.map((line) => ({
        id: line.id,
        label: line.label,
        amount: toNumber(line.amount),
        ignored: line.ignored ?? false,
        isFood: line.isFood ?? false,
        itemCode: line.itemCode ?? null,
        // Null rather than a hollow object when nobody has identified the line,
        // so a caller can test the field itself instead of inspecting it.
        identification: line.resolvedName
          ? {
              resolvedName: line.resolvedName,
              brand: line.resolvedBrand,
              size: line.resolvedSize,
              confidence: toNumber(line.resolvedConfidence) ?? 0,
              source: line.resolvedSource ?? "unresolved",
              reasoning: line.resolvedReasoning,
              alternatives: Array.isArray(line.resolvedAlternatives) ? line.resolvedAlternatives : [],
              // Lines saved before identifications existed have a name and no
              // source; treating them as unconfirmed is the safe read.
              confirmed: line.resolvedSource === "user-confirmed"
            }
          : null,
        assignments: line.assignments.map((assignment) => ({
          // The account-level id, matching the ids in `people` above, so a caller
          // can re-run the split without matching people by display name.
          personId: assignment.person?.accountPersonId ?? "",
          personName: assignment.person?.accountPerson?.name ?? "",
          mode: assignment.mode,
          value: toNumber(assignment.value)
        }))
      }))
    };
  }

  const receiptInclude = {
    people: {
      include: { accountPerson: true }
    },
    linkedTransaction: true,
    lines: {
      orderBy: { sortOrder: "asc" },
      include: { assignments: { include: { person: { include: { accountPerson: true } } } } }
    }
  };

  // Never load the base64 photo alongside a receipt: it is orders of magnitude
  // larger than everything else on the row, and no caller of these endpoints
  // needs it (the dedicated image route selects it on its own).
  const omitImageData = { imageData: true };

  // Returns an error message, or null when the payload is safe to persist.
  // Everything here previously went straight into Prisma, where a wrong type or
  // a missing field surfaced as a 500 rather than a 400.
  function validateReceiptPayload(body) {
    if (!Array.isArray(body.lines) || body.lines.length === 0) {
      return "At least one receipt line is required.";
    }
    if (body.people !== undefined && !Array.isArray(body.people)) {
      return "people must be an array.";
    }
    if (body.assignments !== undefined && !Array.isArray(body.assignments)) {
      return "assignments must be an array.";
    }
    if (body.storeName !== null && body.storeName !== undefined && !isShortString(body.storeName)) {
      return "storeName must be a short string.";
    }
    if (body.category !== undefined && body.category !== null && !isShortString(body.category)) {
      return "category must be a short string.";
    }
    if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== null) {
      if (typeof body.expectedUpdatedAt !== "string" || Number.isNaN(Date.parse(body.expectedUpdatedAt))) {
        return "expectedUpdatedAt must be the updatedAt of the receipt being edited.";
      }
    }
    for (const field of ["subtotal", "tax", "total"]) {
      const value = body[field];
      if (value !== null && value !== undefined && !isStorableAmount(value)) {
        return `${field} must be a number within range.`;
      }
    }
    for (const line of body.lines) {
      if (!line || typeof line !== "object") return "Each line must be an object.";
      if (!isShortString(line.label)) return "Each line needs a label of 1-200 characters.";
      if (line.amount !== undefined && !isStorableAmount(line.amount)) {
        return "Each line amount must be a number within range.";
      }
    }
    for (const person of body.people ?? []) {
      if (!person || typeof person !== "object") return "Each person must be an object.";
    }
    if (body.imageDataUrl !== null && body.imageDataUrl !== undefined) {
      if (typeof body.imageDataUrl !== "string" || !parseImageDataUrl(body.imageDataUrl)) {
        return "imageDataUrl must be a base64 JPEG, PNG, or WebP data URL.";
      }
      if (body.imageDataUrl.length > MAX_IMAGE_CHARS) {
        return "The receipt image is too large.";
      }
    }
    const seenPairs = new Set();
    for (const assignment of body.assignments ?? []) {
      if (!assignment || typeof assignment !== "object") return "Each assignment must be an object.";
      if (assignment.mode !== undefined && !ASSIGNMENT_MODES.has(assignment.mode)) {
        return "Unknown assignment mode.";
      }
      if (assignment.value !== undefined && !isStorableAmount(assignment.value)) {
        return "Each assignment value must be a number within range.";
      }
      // One share per person per line — matches the unique constraint, so a
      // repeated pair answers 400 rather than tripping a database error.
      const pair = `${assignment.lineClientId}\u0000${assignment.personClientId}`;
      if (seenPairs.has(pair)) return "A line cannot be assigned to the same person twice.";
      seenPairs.add(pair);
    }
    return null;
  }

  function isReceiptTooLarge(body) {
    return (
      body.lines.length > MAX_LINES ||
      (body.people ?? []).length > MAX_PEOPLE ||
      (body.assignments ?? []).length > MAX_ASSIGNMENTS
    );
  }

  // Writes a receipt's people, lines and assignments. Shared by create and
  // update, so an edited receipt is checked and stored exactly like a new one.
  // Throws BadRequestError to roll the surrounding transaction back.
  async function writeReceiptContents(tx, receiptId, userId, body) {
    // A person's clientId is the id of one of the caller's account people.
    const people = body.people ?? [];
    const accountPersonIds = people.map((person) => person.clientId);
    if (new Set(accountPersonIds).size !== accountPersonIds.length) {
      throw new BadRequestError("A person cannot appear twice in the same receipt.");
    }
    const personByClient = new Map();
    if (people.length > 0) {
      if (accountPersonIds.some((id) => typeof id !== "string")) {
        throw new BadRequestError("Invalid person reference.");
      }
      // One query checks every reference belongs to this account, and one
      // insert writes them, however many people the receipt has.
      const owned = await tx.accountPerson.count({ where: { id: { in: accountPersonIds }, userId } });
      if (owned !== accountPersonIds.length) {
        throw new BadRequestError("Invalid person reference.");
      }
      const created = await tx.person.createManyAndReturn({
        data: accountPersonIds.map((accountPersonId) => ({ receiptId, accountPersonId })),
        select: { id: true, accountPersonId: true }
      });
      for (const row of created) personByClient.set(row.accountPersonId, row.id);
    }

    // sortOrder is unique within this write, so it maps each inserted row
    // back to the line the client sent.
    const createdLines = await tx.receiptLine.createManyAndReturn({
      data: body.lines.map((line, sortOrder) => ({
        receiptId,
        label: line.label,
        amount: line.amount ?? 0,
        ignored: Boolean(line.ignored),
        isFood: Boolean(line.isFood),
        itemCode: normalizeStoredItemCode(line.itemCode),
        sortOrder,
        ...identificationFields(line.identification)
      })),
      select: { id: true, sortOrder: true }
    });
    const lineByClient = new Map();
    for (const row of createdLines) lineByClient.set(body.lines[row.sortOrder].clientId, row.id);

    const assignmentData = (body.assignments ?? []).map((assignment) => ({
      lineId: lineByClient.get(assignment.lineClientId),
      personId: personByClient.get(assignment.personClientId),
      mode: assignment.mode ?? "equal",
      value: assignment.value ?? 0
    }));
    // An assignment pointing at a line or person that isn't in this payload
    // used to be dropped here, so the caller got a 201 for a receipt that had
    // quietly lost some of its splits. Fail the whole save instead; the
    // transaction rolls back and the client can say something went wrong.
    if (assignmentData.some((assignment) => !assignment.lineId || !assignment.personId)) {
      throw new BadRequestError("An assignment referenced an unknown line or person.");
    }

    if (assignmentData.length > 0) {
      await tx.lineAssignment.createMany({ data: assignmentData });
    }
  }

  app.post("/api/receipts", requireAuth, async (req, res) => {
    const body = req.body ?? {};
    const invalid = validateReceiptPayload(body);
    if (invalid) {
      return res.status(400).json({ error: invalid });
    }
    if (isReceiptTooLarge(body)) {
      return res.status(413).json({ error: "Receipt is too large." });
    }

    const image = body.imageDataUrl ? parseImageDataUrl(body.imageDataUrl) : null;

    try {
      // A non-admin account keeps a bounded number of receipts (see
      // server/access.mjs). Receipts carry photos, so this is what actually
      // bounds the database on an instance anyone can join. Only creation is
      // capped: editing a saved receipt (PUT below) adds nothing, so a user at
      // the limit can still fix what they have.
      if (!req.isAdmin) {
        const limit = maxReceiptsPerUser();
        const saved = await prisma.receipt.count({ where: { userId: req.userId } });
        if (saved >= limit) {
          return res.status(403).json({
            error: `You have reached the limit of ${limit} saved receipts. Delete one to save another.`
          });
        }
      }

      const result = await prisma.$transaction(async (tx) => {
        const receipt = await tx.receipt.create({
          data: {
            userId: req.userId,
            storeName: body.storeName ?? null,
            category: body.category ?? "Other",
            subtotal: body.subtotal ?? null,
            tax: body.tax ?? null,
            total: body.total ?? null,
            imageData: image?.data ?? null,
            imageMimeType: image?.mimeType ?? null
          }
        });

        await writeReceiptContents(tx, receipt.id, req.userId, body);

        return tx.receipt.findUnique({
          where: { id: receipt.id },
          omit: omitImageData,
          include: receiptInclude
        });
      });

      res.status(201).json(serializeReceipt(result));
    } catch (error) {
      if (error instanceof BadRequestError) {
        return res.status(400).json({ error: error.message });
      }
      console.error("Failed to save receipt:", error);
      res.status(500).json({ error: "Failed to save receipt." });
    }
  });

  // Rewrites a saved receipt with what the Split tab now holds, when it has been
  // reopened from History to fix a mistake.
  //
  // Updated in place rather than deleted and saved again: the receipt keeps its
  // id, so a bank transaction linked to it stays linked, and its createdAt, so it
  // stays in the budget month it was first saved in. Its people and lines are
  // replaced whole, and their assignments go with them (onDelete: Cascade).
  //
  // The photo is only touched when a new one is sent. The browser never holds
  // the stored image, so a null imageDataUrl means "unchanged", not "remove it".
  app.put("/api/receipts/:id", requireAuth, async (req, res) => {
    const body = req.body ?? {};
    const invalid = validateReceiptPayload(body);
    if (invalid) {
      return res.status(400).json({ error: invalid });
    }
    if (isReceiptTooLarge(body)) {
      return res.status(413).json({ error: "Receipt is too large." });
    }

    const image = body.imageDataUrl ? parseImageDataUrl(body.imageDataUrl) : null;

    try {
      const result = await prisma.$transaction(async (tx) => {
        // Scoped to the caller, so one user can't overwrite another's receipt.
        const existing = await tx.receipt.findFirst({
          where: { id: req.params.id, userId: req.userId },
          select: { id: true, category: true }
        });
        if (!existing) return null;
        const category = body.category ?? "Other";

        // Claimed at the version the caller edited, in the same statement that
        // writes: two saves racing cannot both match, and the loser is told.
        const claimed = await tx.receipt.updateMany({
          where: {
            id: existing.id,
            ...(body.expectedUpdatedAt ? { updatedAt: new Date(body.expectedUpdatedAt) } : {})
          },
          data: {
            storeName: body.storeName ?? null,
            category,
            // A category the user picked by hand outranks the budget pass's
            // guess, so changing it drops the guess (see budget-categorize.mjs).
            ...(category !== existing.category ? { budgetCategory: null } : {}),
            subtotal: body.subtotal ?? null,
            tax: body.tax ?? null,
            total: body.total ?? null,
            ...(image ? { imageData: image.data, imageMimeType: image.mimeType } : {})
          }
        });
        if (claimed.count === 0) {
          throw new BadRequestError("This receipt changed since you opened it. Reload it and make your changes again.", 409);
        }
        await tx.person.deleteMany({ where: { receiptId: existing.id } });
        await tx.receiptLine.deleteMany({ where: { receiptId: existing.id } });
        await writeReceiptContents(tx, existing.id, req.userId, body);

        return tx.receipt.findUnique({
          where: { id: existing.id },
          omit: omitImageData,
          include: receiptInclude
        });
      });

      if (!result) {
        return res.status(404).json({ error: "Receipt not found." });
      }
      res.json(serializeReceipt(result));
    } catch (error) {
      if (error instanceof BadRequestError) {
        return res.status(error.status).json({ error: error.message });
      }
      console.error("Failed to update receipt:", error);
      res.status(500).json({ error: "Failed to update receipt." });
    }
  });

  // The saved receipt photo, decoded back to binary. Scoped to the caller, and
  // deliberately not served from a static directory: the image can show a card's
  // last four, a loyalty number, or a home address, so it stays behind the
  // session cookie and out of shared caches.
  app.get("/api/receipts/:id/image", requireAuth, async (req, res) => {
    try {
      const receipt = await prisma.receipt.findFirst({
        where: { id: req.params.id, userId: req.userId },
        select: { imageData: true, imageMimeType: true }
      });
      if (!receipt?.imageData || !receipt.imageMimeType) {
        return res.status(404).json({ error: "No image for this receipt." });
      }
      res.setHeader("Content-Type", receipt.imageMimeType);
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader("Content-Disposition", "inline");
      res.send(Buffer.from(receipt.imageData, "base64"));
    } catch (error) {
      console.error("Failed to load receipt image:", error);
      res.status(500).json({ error: "Failed to load receipt image." });
    }
  });

  app.delete("/api/receipts/:id", requireAuth, async (req, res) => {
    try {
      // Scope the delete to the caller so one user can't remove another's
      // receipt. Cascades to lines, people, and assignments (see schema).
      const result = await prisma.receipt.deleteMany({
        where: { id: req.params.id, userId: req.userId }
      });
      if (result.count === 0) {
        return res.status(404).json({ error: "Receipt not found." });
      }
      res.status(204).end();
    } catch (error) {
      console.error("Failed to delete receipt:", error);
      res.status(500).json({ error: "Failed to delete receipt." });
    }
  });

  app.get("/api/receipts", requireAuth, async (req, res) => {
    try {
      const receipts = await prisma.receipt.findMany({
        where: { userId: req.userId },
        orderBy: { createdAt: "desc" },
        omit: omitImageData,
        include: receiptInclude
      });
      res.json(receipts.map(serializeReceipt));
    } catch (error) {
      console.error("Failed to list receipts:", error);
      res.status(500).json({ error: "Failed to load receipts." });
    }
  });

  // Helper: serialize ReceiptLine with isFood
  function serializeReceiptLineWithFood(line) {
    return {
      id: line.id,
      label: line.label,
      amount: toNumber(line.amount),
      isFood: line.isFood,
      ignored: line.ignored,
      sortOrder: line.sortOrder,
      assignments: line.assignments.map((assignment) => ({
        personName: assignment.person?.accountPerson?.name ?? "",
        mode: assignment.mode,
        value: toNumber(assignment.value)
      }))
    };
  }

  // PATCH /api/receipts/:receiptId/lines/:lineId - Update receipt line's isFood flag
  app.patch("/api/receipts/:receiptId/lines/:lineId", requireAuth, async (req, res) => {
    const body = req.body ?? {};

    if (typeof body.isFood !== "boolean") {
      return res.status(400).json({ error: "isFood must be a boolean." });
    }

    try {
      // Ownership and the write are one statement: the line must be on this
      // receipt, and the receipt must be the caller's.
      const { count } = await prisma.receiptLine.updateMany({
        where: { id: req.params.lineId, receipt: { id: req.params.receiptId, userId: req.userId } },
        data: { isFood: body.isFood }
      });
      if (count === 0) {
        const owned = await prisma.receipt.count({ where: { id: req.params.receiptId, userId: req.userId } });
        return res.status(404).json({ error: owned ? "Receipt line not found." : "Receipt not found." });
      }

      const updated = await prisma.receiptLine.findUnique({
        where: { id: req.params.lineId },
        include: { assignments: { include: { person: { include: { accountPerson: true } } } } }
      });

      res.json(serializeReceiptLineWithFood(updated));
    } catch (error) {
      console.error("Failed to update receipt line:", error);
      res.status(500).json({ error: "Failed to update receipt line." });
    }
  });

  // PATCH /api/receipts/:receiptId/link-transaction - Link receipt to bank transaction
  app.patch("/api/receipts/:receiptId/link-transaction", requireAuth, requireAdmin, async (req, res) => {
    const body = req.body ?? {};
    const bankTransactionId = String(body.bankTransactionId ?? "").trim();

    if (!bankTransactionId) {
      return res.status(400).json({ error: "bankTransactionId is required." });
    }

    try {
      // Verify receipt belongs to user
      const receipt = await prisma.receipt.findFirst({
        where: { id: req.params.receiptId, userId: req.userId },
        select: { id: true }
      });

      if (!receipt) {
        return res.status(404).json({ error: "Receipt not found." });
      }

      // Verify transaction belongs to user and check 1:1 constraint
      const transaction = await prisma.bankTransaction.findFirst({
        where: { id: bankTransactionId },
        include: { account: { include: { connection: { select: { userId: true } } } } }
      });

      if (!transaction) {
        return res.status(404).json({ error: "Bank transaction not found." });
      }

      if (transaction.account?.connection?.userId !== req.userId) {
        return res.status(403).json({ error: "Unauthorized." });
      }

      // Check if transaction is already linked to a different receipt
      if (transaction.linkedReceiptId && transaction.linkedReceiptId !== req.params.receiptId) {
        return res.status(400).json({ error: "This transaction is already linked to another receipt." });
      }

      // A receipt pays for one transaction. Linking it somewhere new used to
      // trip the unique index and answer a bare 500; now it is refused plainly,
      // or moved when the caller says so (the picker asks the user first).
      const current = await prisma.bankTransaction.findFirst({
        where: { linkedReceiptId: req.params.receiptId, id: { not: bankTransactionId } },
        select: { id: true }
      });
      if (current && body.move !== true) {
        return res.status(409).json({ error: "This receipt is already linked to another transaction." });
      }

      const updated = await prisma.$transaction(async (tx) => {
        if (current) {
          await tx.bankTransaction.update({ where: { id: current.id }, data: { linkedReceiptId: null } });
        }
        return tx.bankTransaction.update({
          where: { id: bankTransactionId },
          data: { linkedReceiptId: req.params.receiptId },
          include: { account: { select: { name: true, lastFour: true } } }
        });
      });

      res.json({
        id: updated.id,
        date: updated.date.toISOString().slice(0, 10),
        description: updated.description,
        amount: toNumber(updated.amount),
        category: updated.category,
        account: updated.account?.name ?? null,
        linkedReceiptId: updated.linkedReceiptId
      });
    } catch (error) {
      console.error("Failed to link transaction:", error);
      res.status(500).json({ error: "Failed to link transaction." });
    }
  });

  // DELETE /api/receipts/:receiptId/link-transaction - Unlink receipt from transaction
  app.delete("/api/receipts/:receiptId/link-transaction", requireAuth, requireAdmin, async (req, res) => {
    try {
      // Verify receipt belongs to user
      const receipt = await prisma.receipt.findFirst({
        where: { id: req.params.receiptId, userId: req.userId },
        select: { id: true }
      });

      if (!receipt) {
        return res.status(404).json({ error: "Receipt not found." });
      }

      // Find the transaction linked to this receipt
      const transaction = await prisma.bankTransaction.findFirst({
        where: { linkedReceiptId: req.params.receiptId },
        include: { account: { include: { connection: { select: { userId: true } } } } }
      });

      if (!transaction) {
        return res.status(404).json({ error: "No linked transaction found." });
      }

      // Verify transaction belongs to user
      if (transaction.account?.connection?.userId !== req.userId) {
        return res.status(403).json({ error: "Unauthorized." });
      }

      // Clear the link
      await prisma.bankTransaction.update({
        where: { id: transaction.id },
        data: { linkedReceiptId: null }
      });

      res.json({ success: true });
    } catch (error) {
      console.error("Failed to unlink transaction:", error);
      res.status(500).json({ error: "Failed to unlink transaction." });
    }
  });
}
