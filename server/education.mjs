// Education expenses (food and rent): the food summary, the PDF / spreadsheet
// export, and the admin's all-spending CSV.

import {
  parseMonthParam,
  getMonthRange,
  getUtcMonthRange,
  getYearRange,
  getUtcYearRange,
  getZonedMonthRange,
  getZonedYearRange,
  isTimeZone,
  zonedDate
} from "./month.mjs";
import { exportFileName, parseExportFormat, parseExportPeriod, EXPORT_FORMATS } from "./education-export.mjs";
import { buildSpendingCsv, spendingExportFileName } from "./spending-export.mjs";
import { summariseReceiptFood } from "./food-share.mjs";
import { isVercel } from "./deployment.mjs";
import { toNumber } from "./validation.mjs";

const TZ_ERROR = "tz must be an IANA time zone, such as America/Chicago.";

// The caller's time zone from ?tz=, null when none was sent (the windows then
// fall back to this server's clock, as they did before the parameter
// existed), or undefined when one was sent that is not a time zone.
function timeZoneParam(query) {
  if (query.tz === undefined || query.tz === "") return null;
  return isTimeZone(query.tz) ? query.tz : undefined;
}

export function registerEducation(app, { requireAuth, requireAdmin, prisma, exportGuards = [], spendingExportGuards = [] }) {
  // GET /api/receipts/food-summary?month=YYYY-MM - Get food spending totals
  //
  // Reports what the account owner spent on food, not what the food cost. A line
  // split with friends counts only for the owner's share, and a line assigned
  // wholly to someone else does not count at all -- they are paying for it.
  // Results are grouped per receipt so the budgeting view can show one compact
  // row per shop and keep the individual items behind a disclosure.
  app.get("/api/receipts/food-summary", requireAuth, async (req, res) => {
    try {
      const timeZone = timeZoneParam(req.query);
      if (timeZone === undefined) return res.status(400).json({ error: TZ_ERROR });
      let window = null;
      if (req.query.month) {
        const parsed = parseMonthParam(req.query.month);
        if (!parsed) {
          return res.status(400).json({ error: "month must be in YYYY-MM format." });
        }
        window = {
          local: timeZone
            ? getZonedMonthRange(parsed.year, parsed.month, timeZone)
            : getMonthRange(parsed.year, parsed.month),
          utc: getUtcMonthRange(parsed.year, parsed.month)
        };
      }

      const { foodTotal, foodReceipts, foodTransactions } = await loadFoodSummary(req, window, timeZone);
      res.json({
        foodTotal,
        // The photo's type is only for the spreadsheet export; the list only
        // needs to know whether there is one.
        foodReceipts: foodReceipts.map(({ imageMimeType: _mimeType, ...group }) => group),
        foodTransactions
      });
    } catch (error) {
      console.error("Failed to get food summary:", error);
      res.status(500).json({ error: "Failed to get food summary." });
    }
  });

  // The owner's food spending, per receipt and per food-flagged bank
  // transaction, shared by the food summary and the spreadsheet export so the
  // two can never disagree. `window` is null for all time, or `{ local, utc }`
  // half-open ranges: receipts are timestamps recorded by this server (local),
  // while bank transaction dates are calendar dates stored as UTC midnight (see
  // server/bank.mjs), so their window must be UTC — a local-time window would
  // clip the first or last day of the period.
  async function loadFoodSummary(req, window, timeZone = null) {
    const receiptFood = { lines: { some: { isFood: true, ignored: false } } };
    const receiptWhere = { userId: req.userId, ...receiptFood };
    // A transaction whose attached receipt has food lines counts through those
    // lines (the owner's share only), so the whole charge is left out even if it
    // was flagged as food before the receipt was itemised.
    const txnWhere = {
      isFood: true,
      account: { connection: { userId: req.userId } },
      NOT: { linkedReceipt: { is: receiptFood } }
    };
    if (window) {
      receiptWhere.createdAt = { gte: window.local.start, lt: window.local.end };
      txnWhere.date = { gte: window.utc.start, lt: window.utc.end };
    }

    const [selfPerson, receipts, foodTxns] = await Promise.all([
      prisma.accountPerson.findFirst({ where: { userId: req.userId, isSelf: true } }),
      prisma.receipt.findMany({
        where: receiptWhere,
        select: {
          id: true,
          storeName: true,
          createdAt: true,
          tax: true,
          imageMimeType: true,
          lines: {
            select: {
              id: true,
              label: true,
              amount: true,
              ignored: true,
              isFood: true,
              assignments: {
                select: {
                  mode: true,
                  value: true,
                  person: { select: { accountPersonId: true, accountPerson: { select: { name: true } } } }
                }
              }
            },
            orderBy: { sortOrder: "asc" }
          }
        },
        orderBy: { createdAt: "desc" }
      }),
      // The bank side is admin-only, so a regular account's total is its
      // receipts alone; an account demoted from admin keeps its rows but stops
      // counting them.
      req.isAdmin ? prisma.bankTransaction.findMany({ where: txnWhere, orderBy: { date: "desc" } }) : []
    ]);

    const selfAccountPersonId = selfPerson?.id ?? null;
    const foodReceipts = receipts
      .map((receipt) => ({
        ...summariseReceiptFood(
          {
            id: receipt.id,
            storeName: receipt.storeName,
            // The day it was saved, on the user's calendar when it is known.
            date: timeZone ? zonedDate(receipt.createdAt, timeZone) : receipt.createdAt.toISOString().slice(0, 10),
            tax: toNumber(receipt.tax),
            lines: receipt.lines.map((line) => ({
              id: line.id,
              label: line.label,
              amount: toNumber(line.amount),
              ignored: line.ignored,
              isFood: line.isFood,
              assignments: line.assignments.map((assignment) => ({
                accountPersonId: assignment.person.accountPersonId,
                name: assignment.person.accountPerson.name,
                mode: assignment.mode,
                value: toNumber(assignment.value)
              }))
            }))
          },
          selfAccountPersonId
        ),
        hasImage: Boolean(receipt.imageMimeType),
        imageMimeType: receipt.imageMimeType ?? null
      }))
      // A receipt whose food was all assigned to other people leaves nothing
      // behind, so it should not sit in the list as an empty $0.00 row.
      .filter((group) => group.items.length > 0);

    // Outflows are stored negative and inflows positive (see server/bank.mjs),
    // so negating gives a food-spend figure: money spent on food becomes a
    // positive amount, while an inflow flagged as food -- a friend Zelling back
    // their share of a meal -- becomes negative and offsets that spend. Taking
    // the absolute value here would have counted reimbursements as extra
    // spending instead of crediting them back.
    const foodTransactions = foodTxns.map((txn) => ({
      transactionId: txn.id,
      description: txn.description,
      amount: -Number(txn.amount),
      date: txn.date.toISOString().slice(0, 10)
    }));

    const foodTotal =
      foodReceipts.reduce((sum, group) => sum + group.total, 0) +
      foodTransactions.reduce((sum, txn) => sum + txn.amount, 0);

    return { foodTotal, foodReceipts, foodTransactions };
  }

  // GET /api/education-expenses/export?month=YYYY-MM | ?year=YYYY [&format=xlsx|pdf]
  //
  // The food and rent behind the education-expense totals, as an .xlsx or a PDF
  // with each receipt and rent proof photo embedded beside its row. Exactly one
  // of month or year picks the period; the format defaults to the spreadsheet.
  // Both formats share one rate limit, so asking for the other one is not a way
  // around it.

  // Photos are the bulk of the file. Vercel refuses a function response over
  // 4.5 MB, so there the budget leaves room for the rest of the file; a
  // self-hosted server has no such cap and can carry a year of photos.
  const EXPORT_PHOTO_BUDGET = isVercel() ? 3.5 * 1024 * 1024 : 40 * 1024 * 1024;

  app.get("/api/education-expenses/export", requireAuth, ...exportGuards, async (req, res) => {
    const period = parseExportPeriod(req.query);
    if (period.error) {
      return res.status(400).json({ error: period.error });
    }
    const timeZone = timeZoneParam(req.query);
    if (timeZone === undefined) return res.status(400).json({ error: TZ_ERROR });
    const format = parseExportFormat(req.query.format);
    if (!format) {
      return res.status(400).json({ error: "format must be xlsx or pdf." });
    }

    try {
      const window =
        period.kind === "month"
          ? {
              local: timeZone
                ? getZonedMonthRange(period.year, period.month, timeZone)
                : getMonthRange(period.year, period.month),
              utc: getUtcMonthRange(period.year, period.month)
            }
          : {
              local: timeZone ? getZonedYearRange(period.year, timeZone) : getYearRange(period.year),
              utc: getUtcYearRange(period.year)
            };
      const rentWhere = { userId: req.userId, year: period.year };
      if (period.kind === "month") rentWhere.month = period.month;

      const [food, rentEntries] = await Promise.all([
        loadFoodSummary(req, window, timeZone),
        prisma.rentEntry.findMany({ where: rentWhere, omit: { photoData: true } })
      ]);

      // Photos are fetched one at a time as the file reaches them, scoped to
      // this account, rather than loading every photo in the period up front.
      // The PDF and spreadsheet libraries are large and only this route uses
      // them, so they load on the first export rather than on every cold start.
      const build =
        format === "pdf"
          ? (await import("./education-export-pdf.mjs")).buildEducationPdf
          : (await import("./education-export.mjs")).buildEducationWorkbook;
      const { buffer } = await build({
        period,
        foodReceipts: food.foodReceipts,
        foodTransactions: food.foodTransactions,
        rentEntries: rentEntries.map((entry) => ({
          id: entry.id,
          year: entry.year,
          month: entry.month,
          date: entry.date.toISOString().slice(0, 10),
          amount: toNumber(entry.amount),
          propertyName: entry.propertyName,
          photoMimeType: entry.photoMimeType
        })),
        loadReceiptImage: async (id) => {
          const receipt = await prisma.receipt.findFirst({
            where: { id, userId: req.userId },
            select: { imageData: true, imageMimeType: true }
          });
          return receipt?.imageData ? { data: receipt.imageData, mimeType: receipt.imageMimeType } : null;
        },
        loadRentPhoto: async (id) => {
          const entry = await prisma.rentEntry.findFirst({
            where: { id, userId: req.userId },
            select: { photoData: true, photoMimeType: true }
          });
          return entry?.photoData ? { data: entry.photoData, mimeType: entry.photoMimeType } : null;
        },
        maxPhotoBytes: EXPORT_PHOTO_BUDGET
      });

      res.setHeader("Content-Type", EXPORT_FORMATS[format].contentType);
      res.setHeader("Content-Disposition", `attachment; filename="${exportFileName(period, format)}"`);
      res.setHeader("Cache-Control", "no-store");
      res.send(buffer);
    } catch (error) {
      console.error("Failed to export education expenses:", error);
      res.status(500).json({ error: "Failed to export education expenses." });
    }
  });

  // GET /api/spending/export
  //
  // Admin only. Everything the account has spent, not just education expenses:
  // every bank transaction plus each saved receipt that is not already attached
  // to one, as a CSV.
  app.get("/api/spending/export", requireAuth, requireAdmin, ...spendingExportGuards, async (req, res) => {
    try {
      const [transactions, receipts] = await Promise.all([
        prisma.bankTransaction.findMany({
          where: { account: { connection: { userId: req.userId } } },
          include: { account: { select: { name: true } } }
        }),
        prisma.receipt.findMany({
          where: { userId: req.userId },
          select: {
            id: true,
            storeName: true,
            category: true,
            total: true,
            receiptDate: true,
            createdAt: true,
            lines: { select: { isFood: true, ignored: true } }
          }
        })
      ]);

      const csv = buildSpendingCsv({
        transactions: transactions.map((txn) => ({
          date: txn.date.toISOString().slice(0, 10),
          description: txn.description,
          amount: toNumber(txn.amount),
          category: txn.category,
          account: txn.account?.name ?? null,
          isFood: txn.isFood,
          linkedReceiptId: txn.linkedReceiptId
        })),
        receipts: receipts.map((receipt) => ({
          id: receipt.id,
          date: (receipt.receiptDate ?? receipt.createdAt).toISOString().slice(0, 10),
          storeName: receipt.storeName,
          category: receipt.category,
          total: toNumber(receipt.total),
          hasFood: receipt.lines.some((line) => line.isFood && !line.ignored)
        }))
      });

      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${spendingExportFileName()}"`);
      res.setHeader("Cache-Control", "no-store");
      res.send(csv);
    } catch (error) {
      console.error("Failed to export spending:", error);
      res.status(500).json({ error: "Failed to export spending." });
    }
  });
}
