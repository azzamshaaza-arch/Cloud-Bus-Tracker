// Aya: the PURE rules of Service 2: no database, no Express. Plain values in, plain values out,
// so they are unit tested with fixed times (test/schedule-rules.test.js).
const { ApiError } = require('../middleware/errors');
const v = require('../middleware/validate'); // Shehab's shared checks: ids, dates, times

const TIMETABLE_KINDS = ['weekday', 'weekend', 'seasonal'];
const ANNOUNCEMENT_TYPES = ['delay', 'cancellation', 'detour', 'info'];

// Egypt's weekend is Friday + Saturday. Days use JavaScript numbering: 0 = Sunday ... 6 = Saturday.
const WEEKEND_DAYS = [5, 6];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// throw fail(400, 'INVALID_TIME', '...') -> the shared errorHandler sends { error: { code, message } }
const fail = (status, code, message) => new ApiError(status, code, message);

// Shared validators return an error message or null; here we only need true / false.
const isValidId = x => !v.checkId(x);       // letters, digits, "-" only: blocks "' OR 1=1" and {"$ne":null}
const isValidTime = x => !v.checkTime(x);   // HH:MM 00:00-23:59, so 25:99 and 7:30 fail
const isValidDate = x => !v.checkDate(x);   // real YYYY-MM-DD, so 2026-02-30 fails

// Accepts an ISO date-time ("2026-12-08T14:30:00.000Z" or with +02:00). Returns the UTC ISO string or null.
function toIsoOrNull(v) {
  if (typeof v !== 'string' || v.length > 40 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// Body must be a plain object and contain ONLY the allowed fields (stops mass assignment,
// e.g. someone sending "createdBy" or "timetableId" of their own).
function checkFields(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw fail(400, 'INVALID_BODY', 'Request body must be a JSON object');
  }
  const unknown = Object.keys(body).filter(k => !allowed.includes(k));
  if (unknown.length) throw fail(400, 'UNKNOWN_FIELD', `Unknown field(s): ${unknown.join(', ')}`);
}

// Removes HTML: first whole <script>/<style> blocks WITH their content, then any other tag.
// "<script>alert(1)</script>Delay" -> "Delay". The frontend also uses textContent (defence in depth).
function stripTags(text) {
  return String(text)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')        // a lone "<" or ">" left over from a broken tag
    .replace(/\s+/g, ' ')
    .trim();
}

// ---- Time in Cairo -------------------------------------------------------------
// Lambda runs in UTC, the buses run on Cairo time. This turns any Date into Cairo's
// { date: "2026-12-08", hhmm: "14:18", dow: 2 }. Intl knows the Egyptian daylight-saving rules.
const cairoFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short'
});
const WEEKDAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function cairoParts(now) {
  const p = {};
  for (const part of cairoFormat.formatToParts(now)) p[part.type] = part.value;
  return { date: `${p.year}-${p.month}-${p.day}`, hhmm: `${p.hour}:${p.minute}`, dow: WEEKDAY_INDEX[p.weekday] };
}

// Day of week of a calendar date (no time zone involved: the date IS already a Cairo date).
function dayOfWeekOf(date) {
  return new Date(date + 'T12:00:00Z').getUTCDay();
}

function minutesBetween(fromHHMM, toHHMM) {
  const toMin = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return toMin(toHHMM) - toMin(fromHHMM);
}

// "1#07:30": day first, then time, so DynamoDB sorts the index by day and then by time.
const makeDowTime = (dayOfWeek, time) => `${dayOfWeek}#${time}`;

// ---- Timetable rules -------------------------------------------------------------
// Which days a timetable of this kind may run on.
function dayAllowedForKind(kind, dayOfWeek) {
  if (kind === 'weekday') return !WEEKEND_DAYS.includes(dayOfWeek);
  if (kind === 'weekend') return WEEKEND_DAYS.includes(dayOfWeek);
  return kind === 'seasonal'; // seasonal (e.g. exam period) may run on any day
}

// A timetable counts on a date if it is active and the date is inside its validity period.
// YYYY-MM-DD strings compare correctly as text.
function isActiveOn(timetable, date) {
  return Boolean(timetable) && timetable.status === 'active' &&
    timetable.effectiveFrom <= date && date <= timetable.effectiveTo;
}

// RULE: if a route has an active SEASONAL timetable today, it replaces that route's
// weekday/weekend timetables (e.g. exam-period buses replace the normal ones).
// Works on departures (each has timetableId + routeId) or on timetables themselves.
function preferSeasonal(items, timetablesById) {
  const kindOf = item => (timetablesById[item.timetableId] || {}).kind;
  const routesWithSeasonal = new Set(items.filter(i => kindOf(i) === 'seasonal').map(i => i.routeId));
  return items.filter(i => kindOf(i) === 'seasonal' || !routesWithSeasonal.has(i.routeId));
}

// Pure part of "next departures": given the departures the index returned and their timetables,
// keep the ones that really run today and are not in the past, apply the seasonal rule,
// sort by time and add minutesAway.
function selectNextDepartures(departures, timetablesById, routesById, now, limit) {
  const { date, hhmm, dow } = cairoParts(now);
  const routeRuns = id => Boolean(routesById[id]) && routesById[id].status !== 'inactive';
  const valid = departures.filter(d =>
    d.dayOfWeek === dow && d.time >= hhmm &&
    isActiveOn(timetablesById[d.timetableId], date) && routeRuns(d.routeId));
  return preferSeasonal(valid, timetablesById)
    .sort((a, b) => a.time.localeCompare(b.time) || a.routeId.localeCompare(b.routeId))
    .slice(0, limit)
    .map(d => ({
      departureId: d.departureId,
      routeId: d.routeId,
      routeName: (routesById[d.routeId] || {}).name || d.routeId,
      stopId: d.stopId,
      time: d.time,
      minutesAway: minutesBetween(hhmm, d.time),
      timetableKind: timetablesById[d.timetableId].kind
    }));
}

// Validates a whole timetable (after merging a PATCH into the stored one). Returns the clean object.
function validateTimetable(t) {
  const name = typeof t.name === 'string' ? t.name.trim() : '';
  if (name.length < 3 || name.length > 80) throw fail(400, 'INVALID_NAME', 'name must be 3 to 80 characters');
  if (stripTags(name) !== name) throw fail(400, 'INVALID_NAME', 'name must not contain HTML');
  if (!TIMETABLE_KINDS.includes(t.kind)) {
    throw fail(400, 'INVALID_KIND', `kind must be one of: ${TIMETABLE_KINDS.join(', ')}`);
  }
  if (!isValidDate(t.effectiveFrom)) throw fail(400, 'INVALID_DATE', 'effectiveFrom must be a real date YYYY-MM-DD');
  if (!isValidDate(t.effectiveTo)) throw fail(400, 'INVALID_DATE', 'effectiveTo must be a real date YYYY-MM-DD');
  if (t.effectiveTo < t.effectiveFrom) {
    throw fail(400, 'INVALID_DATE_RANGE', 'effectiveTo must be the same as or after effectiveFrom');
  }
  if (!['active', 'inactive'].includes(t.status)) throw fail(400, 'INVALID_STATUS', 'status must be active or inactive');
  return { ...t, name };
}

// Validates the list of new departures for one timetable. routeStopIds = ordered stops of its route.
function validateDepartures(list, timetable, routeStopIds) {
  if (!Array.isArray(list) || list.length < 1 || list.length > 100) {
    throw fail(400, 'INVALID_DEPARTURES', 'departures must be a list of 1 to 100 items');
  }
  const seen = new Set();
  return list.map((d, i) => {
    const where = `departures[${i}]`;
    checkFields(d, ['stopId', 'time', 'dayOfWeek']);
    if (!isValidId(d.stopId)) throw fail(400, 'INVALID_ID', `${where}.stopId is not a valid id`);
    if (!routeStopIds.includes(d.stopId)) {
      throw fail(400, 'STOP_NOT_ON_ROUTE', `${where}: stop ${d.stopId} is not on route ${timetable.routeId}`);
    }
    if (!isValidTime(d.time)) throw fail(400, 'INVALID_TIME', `${where}.time must be HH:MM between 00:00 and 23:59`);
    if (!Number.isInteger(d.dayOfWeek) || d.dayOfWeek < 0 || d.dayOfWeek > 6) {
      throw fail(400, 'INVALID_DAY', `${where}.dayOfWeek must be a whole number 0 (Sunday) to 6 (Saturday)`);
    }
    if (!dayAllowedForKind(timetable.kind, d.dayOfWeek)) {
      throw fail(400, 'DAY_NOT_IN_TIMETABLE',
        `${where}: a ${timetable.kind} timetable cannot run on ${DAY_NAMES[d.dayOfWeek]}`);
    }
    const key = `${d.stopId}|${d.dayOfWeek}|${d.time}`;
    if (seen.has(key)) throw fail(400, 'DUPLICATE_IN_REQUEST', `${where} is repeated in the request`);
    seen.add(key);
    return { stopId: d.stopId, time: d.time, dayOfWeek: d.dayOfWeek };
  });
}

// Validates a whole announcement (after merging a PATCH). Returns the clean object.
function validateAnnouncement(a, maxDays = 30) {
  if (!ANNOUNCEMENT_TYPES.includes(a.type)) {
    throw fail(400, 'INVALID_TYPE', `type must be one of: ${ANNOUNCEMENT_TYPES.join(', ')}`);
  }
  if (typeof a.message !== 'string' || a.message.length > 2000) {
    throw fail(400, 'INVALID_MESSAGE', 'message must be text');
  }
  const message = stripTags(a.message);
  if (message.length < 5 || message.length > 300) {
    throw fail(400, 'INVALID_MESSAGE', 'message must be 5 to 300 characters (after removing HTML)');
  }
  const startsAt = toIsoOrNull(a.startsAt);
  const endsAt = toIsoOrNull(a.endsAt);
  if (!startsAt) throw fail(400, 'INVALID_DATE', 'startsAt must be an ISO date-time');
  if (!endsAt) throw fail(400, 'INVALID_DATE', 'endsAt must be an ISO date-time');
  if (endsAt <= startsAt) throw fail(400, 'INVALID_DATE_RANGE', 'endsAt must be after startsAt');
  if (Date.parse(endsAt) - Date.parse(startsAt) > maxDays * 86400000) {
    throw fail(400, 'INVALID_DATE_RANGE', `An announcement can last at most ${maxDays} days`);
  }
  for (const field of ['routeId', 'stopId']) {
    if (a[field] !== undefined && a[field] !== null && !isValidId(a[field])) {
      throw fail(400, 'INVALID_ID', `${field} is not a valid id`);
    }
  }
  return { ...a, message, startsAt, endsAt };
}

// An announcement is shown while now is inside [startsAt, endsAt).
function isAnnouncementActive(a, nowIso) {
  return a.startsAt <= nowIso && nowIso < a.endsAt;
}

// Relevant to a page/user: campus-wide ones, plus the ones for the given routes or stops.
function isRelevant(a, { routeIds = [], stopIds = [] } = {}) {
  const campusWide = !a.routeId && !a.stopId;
  return campusWide || routeIds.includes(a.routeId) || stopIds.includes(a.stopId);
}

module.exports = {
  TIMETABLE_KINDS, ANNOUNCEMENT_TYPES, WEEKEND_DAYS, DAY_NAMES,
  fail, isValidId, isValidTime, isValidDate, toIsoOrNull, checkFields, stripTags,
  cairoParts, dayOfWeekOf, minutesBetween, makeDowTime,
  dayAllowedForKind, isActiveOn, preferSeasonal, selectNextDepartures,
  validateTimetable, validateDepartures, validateAnnouncement, isAnnouncementActive, isRelevant
};
