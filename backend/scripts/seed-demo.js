// Aya: demo data (stops, routes, timetables, departures, announcements). npm run seed:demo
// Run after setup:shehab, setup:aya and seed:admin. Safe to run again: fixed ids, so items are overwritten.
// Dates are calculated from today, so the data is always "current" on demo day.
require('dotenv').config();
const { createHash } = require('crypto');
const { PutCommand } = require('@aws-sdk/lib-dynamodb');
const { db, T, batchWriteAll } = require('../db');
const { cairoParts, makeDowTime } = require('../services/schedule-rules');

// ---- Stops -------------------------------------------------------------------
// TODO(Aya): replace lat/lng with your real campus points (right-click in openstreetmap.org -> "Show address").
const STOPS = [
  { stopId: 'ST-1', name: 'Main Gate', lat: 30.0195, lng: 31.4990 },
  { stopId: 'ST-2', name: 'Library', lat: 30.0203, lng: 31.5008 },
  { stopId: 'ST-3', name: 'Engineering Building', lat: 30.0214, lng: 31.5021 },
  { stopId: 'ST-4', name: 'Student Dorms', lat: 30.0228, lng: 31.5036 },
  { stopId: 'ST-5', name: 'Sports Complex', lat: 30.0240, lng: 31.5012 },
  { stopId: 'ST-6', name: 'Medical Centre', lat: 30.0231, lng: 31.4987 },
  { stopId: 'ST-7', name: 'Food Court', lat: 30.0210, lng: 31.4975 },
  { stopId: 'ST-8', name: 'Business School', lat: 30.0199, lng: 31.4962 },
  { stopId: 'ST-9', name: 'Parking B', lat: 30.0185, lng: 31.4978 }
];

// ---- Routes (Service 1 shape, docs/interfaces.md: stops: [{ stopId, order }]) ---------------
const ROUTES = [
  { routeId: 'RT-1', name: 'Route A - Main Loop', description: 'Main Gate to the dorms through the academic buildings', stopIds: ['ST-1', 'ST-2', 'ST-3', 'ST-4'] },
  { routeId: 'RT-2', name: 'Route B - Dorms Express', description: 'Dorms, sports complex and medical centre', stopIds: ['ST-4', 'ST-5', 'ST-6'] },
  { routeId: 'RT-3', name: 'Route C - West Campus', description: 'Main Gate to the west campus buildings', stopIds: ['ST-1', 'ST-9', 'ST-8', 'ST-7'] }
];

// ---- Helpers ----------------------------------------------------------------------
const addDays = (date, n) => {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const toHHMM = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
// Trip start times from "first" to "last" every "every" minutes, e.g. trips('07:00','19:00',30)
const trips = (first, last, every) => {
  const toMin = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const out = [];
  for (let m = toMin(first); m <= toMin(last); m += every) out.push(m);
  return out;
};
// Fixed departure id from its content, so re-running the seed overwrites the same items.
const depId = (...parts) => 'DP-' + createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 12);

const today = cairoParts(new Date()).date;

// Each timetable: on which days, first/last trip, every N minutes, M minutes between stops.
const TIMETABLES = [
  { timetableId: 'TT-A-WKD', routeId: 'RT-1', name: 'Route A weekday', kind: 'weekday',
    from: addDays(today, -60), to: addDays(today, 180), days: [0, 1, 2, 3, 4], first: '07:00', last: '19:00', every: 30, gap: 4 },
  { timetableId: 'TT-A-WKE', routeId: 'RT-1', name: 'Route A weekend', kind: 'weekend',
    from: addDays(today, -60), to: addDays(today, 180), days: [5, 6], first: '09:00', last: '17:00', every: 60, gap: 4 },
  { timetableId: 'TT-B-WKD', routeId: 'RT-2', name: 'Route B weekday', kind: 'weekday',
    from: addDays(today, -60), to: addDays(today, 180), days: [0, 1, 2, 3, 4], first: '07:15', last: '18:15', every: 60, gap: 5 },
  // Exam period: active for the next 2 weeks, so it REPLACES Route B's weekday timetable (seasonal rule).
  { timetableId: 'TT-B-EXAM', routeId: 'RT-2', name: 'Route B exam period', kind: 'seasonal',
    from: today, to: addDays(today, 14), days: [0, 1, 2, 3, 4, 5, 6], first: '06:30', last: '21:30', every: 30, gap: 5 },
  { timetableId: 'TT-C-WKD', routeId: 'RT-3', name: 'Route C weekday', kind: 'weekday',
    from: addDays(today, -60), to: addDays(today, 180), days: [0, 1, 2, 3, 4], first: '07:30', last: '17:30', every: 45, gap: 3 },
  // Expired (last term): must NOT appear anywhere - good for the "expired timetable hidden" test.
  { timetableId: 'TT-C-OLD', routeId: 'RT-3', name: 'Route C last term', kind: 'weekday',
    from: addDays(today, -200), to: addDays(today, -61), days: [0, 1, 2, 3, 4], first: '08:00', last: '16:00', every: 60, gap: 3 }
];

async function main() {
  const now = new Date().toISOString();

  // 1) Stops and routes (Service 1 tables).
  await batchWriteAll(T.stops, STOPS.map(s => ({ PutRequest: { Item: { ...s, nameLower: s.name.toLowerCase(), status: 'active' } } })));
  // Each route also gets Shehab's name-reservation item, so his "unique route name" rule still holds.
  const nameLock = name => 'name#' + createHash('sha256').update(name.toLowerCase()).digest('hex');
  await batchWriteAll(T.routes, ROUTES.flatMap(({ stopIds, ...r }) => [
    { PutRequest: { Item: { ...r, nameLower: r.name.toLowerCase(), status: 'active', version: 1,
      stops: stopIds.map((stopId, i) => ({ stopId, order: i + 1 })) } } },
    { PutRequest: { Item: { routeId: nameLock(r.name), owner: r.routeId } } }
  ]));
  console.log(`stops         ${STOPS.length}\nroutes        ${ROUTES.length}`);

  // 2) Timetables and their departures (Service 2).
  let count = 0;
  for (const t of TIMETABLES) {
    await db.send(new PutCommand({ TableName: T.timetables, Item: {
      timetableId: t.timetableId, routeId: t.routeId, name: t.name, kind: t.kind,
      effectiveFrom: t.from, effectiveTo: t.to, status: 'active',
      createdBy: 'seed', createdAt: now, updatedAt: now
    } }));
    const route = ROUTES.find(r => r.routeId === t.routeId);
    const items = [];
    for (const day of t.days) {
      for (const start of trips(t.first, t.last, t.every)) {
        route.stopIds.forEach((stopId, i) => {
          const time = toHHMM(start + i * t.gap); // the bus reaches stop i "gap" minutes after stop i-1
          items.push({
            departureId: depId(t.timetableId, day, stopId, time), timetableId: t.timetableId,
            routeId: t.routeId, stopId, time, dayOfWeek: day, dowTime: makeDowTime(day, time), createdAt: now
          });
        });
      }
    }
    await batchWriteAll(T.departures, items.map(Item => ({ PutRequest: { Item } })));
    count += items.length;
  }
  console.log(`timetables    ${TIMETABLES.length}\ndepartures    ${count}`);

  // 3) One active delay (for the banner and the favorites badge) and one expired notice.
  const inDays = n => new Date(Date.now() + n * 86400000).toISOString();
  await db.send(new PutCommand({ TableName: T.announcements, Item: {
    announcementId: 'AN-SEED-1', type: 'delay', routeId: 'RT-1', stopId: 'ST-3',
    message: 'Route A buses are running about 10 minutes late at Engineering Building because of road works.',
    startsAt: inDays(-0.1), endsAt: inDays(3), createdBy: 'seed', createdAt: now, updatedAt: now
  } }));
  await db.send(new PutCommand({ TableName: T.announcements, Item: {
    announcementId: 'AN-SEED-OLD', type: 'cancellation', routeId: 'RT-3',
    message: 'Route C cancelled for the public holiday.',
    startsAt: inDays(-10), endsAt: inDays(-9), createdBy: 'seed', createdAt: now, updatedAt: now
  } }));
  console.log('announcements 2 (1 active, 1 expired)\nSeed done.');
}

main().catch(err => { console.error('Seed failed:', err.message); process.exit(1); });
