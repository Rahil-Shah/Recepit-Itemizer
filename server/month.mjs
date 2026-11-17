// Month parsing/windowing helpers for the education-expense endpoints.
// Kept in their own module (no side effects) so unit tests can import them
// without starting the server.

// Parse a "YYYY-MM" month parameter into numeric parts, or null if malformed.
export function parseMonthParam(monthParam) {
  if (!monthParam) return null;
  const match = /^(\d{4})-(\d{2})$/.exec(monthParam);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  if (month < 1 || month > 12) return null;
  return { year, month };
}

// Half-open [start, end) range for a month in server-local time. Used for
// timestamps recorded by this server (e.g. receipt createdAt).
export function getMonthRange(year, month) {
  const start = new Date(year, month - 1, 1);
  const end = new Date(year, month, 1);
  return { start, end };
}

// Half-open [start, end) range for a month in UTC. Used for calendar dates
// stored as UTC midnight (e.g. bank transaction dates); a local-time window
// would clip the first or last day of the month for anyone west of UTC.
export function getUtcMonthRange(year, month) {
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 1));
  return { start, end };
}

// Parse a "YYYY" year parameter, or null if malformed. The range matches what
// the rent endpoints accept for a year, so an export cannot ask for a window
// no entry could ever fall in.
export function parseYearParam(yearParam) {
  if (!yearParam) return null;
  const match = /^(\d{4})$/.exec(yearParam);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  if (year < 2000 || year > 2100) return null;
  return year;
}

// Half-open [start, end) range for a whole year in server-local time.
export function getYearRange(year) {
  return { start: new Date(year, 0, 1), end: new Date(year + 1, 0, 1) };
}

// Half-open [start, end) range for a whole year in UTC.
export function getUtcYearRange(year) {
  return { start: new Date(Date.UTC(year, 0, 1)), end: new Date(Date.UTC(year + 1, 0, 1)) };
}

// --- Windows in the user's own time zone -------------------------------------
//
// A receipt is filed under the moment it was saved, and the browser decides
// which month that moment belongs to using the user's clock. A window built
// from this server's clock (UTC on most hosts) put a receipt saved on the
// evening of the 31st in the next month here while the spending ring showed
// it in this one. Given the browser's IANA time zone, the server draws the
// same lines the browser does.

/** Whether `value` names a time zone this runtime knows ("America/Chicago"). */
export function isTimeZone(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const zonedFormatters = new Map();
function zonedParts(instant, timeZone) {
  let formatter = zonedFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
    zonedFormatters.set(timeZone, formatter);
  }
  const parts = {};
  for (const part of formatter.formatToParts(instant)) parts[part.type] = part.value;
  return parts;
}

/** The calendar day an instant falls on in `timeZone`: "YYYY-MM-DD". */
export function zonedDate(instant, timeZone) {
  const parts = zonedParts(instant, timeZone);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// The instant at which a wall clock in `timeZone` reads midnight on the given
// day. The zone's offset depends on the instant, so guess, measure, correct --
// twice, which settles either side of a daylight-saving change.
function zonedMidnight(year, month, day, timeZone) {
  const wall = Date.UTC(year, month - 1, day);
  let instant = wall;
  for (let pass = 0; pass < 2; pass += 1) {
    const parts = zonedParts(new Date(instant), timeZone);
    const shown = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second)
    );
    instant += wall - shown;
  }
  return new Date(instant);
}

/** Half-open [start, end) range for a month as lived in `timeZone`. */
export function getZonedMonthRange(year, month, timeZone) {
  const next = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
  return { start: zonedMidnight(year, month, 1, timeZone), end: zonedMidnight(next.year, next.month, 1, timeZone) };
}

/** Half-open [start, end) range for a year as lived in `timeZone`. */
export function getZonedYearRange(year, timeZone) {
  return { start: zonedMidnight(year, 1, 1, timeZone), end: zonedMidnight(year + 1, 1, 1, timeZone) };
}
