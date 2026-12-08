// Aya: Service 2 departures + "next departures from a stop" (also used by Shaza's favorites).
const { randomUUID } = require('crypto');
const { GetCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { db, T, queryAll, batchGetByIds, batchWriteAll } = require('../db');
const R = require('./schedule-rules');
const timetables = require('./timetables');

// ---- POST /api/timetables/{id}/departures --------------------------------------------
// Body: { "departures": [ { "stopId": "ST-1", "time": "07:30", "dayOfWeek": 0 }, ... ] }  (1 to 100)
async function addDepartures(timetableId, body) {
  R.checkFields(body, ['departures']);
  const timetable = await timetables.getTimetable(timetableId);           // 404 if missing
  const route = await timetables.getRoute(timetable.routeId);
  if (!route) throw R.fail(404, 'ROUTE_NOT_FOUND', `Route ${timetable.routeId} not found`);

  // Rules: stop on the route, HH:MM, day 0-6 that fits the kind (weekday / weekend / seasonal).
  const list = R.validateDepartures(body.departures, timetable, timetables.routeStopIds(route));

  // No duplicates: same stop + day + time already in this timetable -> 409.
  const existing = await timetables.departuresOfTimetable(timetableId);
  const taken = new Set(existing.map(d => `${d.stopId}|${d.dayOfWeek}|${d.time}`));
  const clash = list.find(d => taken.has(`${d.stopId}|${d.dayOfWeek}|${d.time}`));
  if (clash) {
    throw R.fail(409, 'DUPLICATE_DEPARTURE',
      `${clash.stopId} already has a departure at ${clash.time} on ${R.DAY_NAMES[clash.dayOfWeek]}`);
  }

  const now = new Date().toISOString();
  const items = list.map(d => ({
    departureId: 'DP-' + randomUUID().replace(/-/g, '').slice(0, 12),
    timetableId, routeId: timetable.routeId,
    stopId: d.stopId, time: d.time, dayOfWeek: d.dayOfWeek,
    dowTime: R.makeDowTime(d.dayOfWeek, d.time),   // sort key of both indexes, e.g. "1#07:30"
    createdAt: now
  }));
  await batchWriteAll(T.departures, items.map(Item => ({ PutRequest: { Item } })));
  return { timetable, departures: items };
}

// ---- DELETE /api/departures/{id} ------------------------------------------------------
async function deleteDeparture(departureId) {
  if (!R.isValidId(departureId)) throw R.fail(400, 'INVALID_ID', 'departure id is not valid');
  const out = await db.send(new GetCommand({ TableName: T.departures, Key: { departureId } }));
  if (!out.Item) throw R.fail(404, 'DEPARTURE_NOT_FOUND', `Departure ${departureId} not found`);
  await db.send(new DeleteCommand({ TableName: T.departures, Key: { departureId } }));
  return out.Item;
}

// ---- Next departures from a stop (GET /api/departures/next, and used by Shaza's favorites) -------
// now is a parameter so tests can use a fixed time.
async function getNextDepartures(stopId, now = new Date(), limit = 3) {
  const { hhmm, dow } = R.cairoParts(now);

  // ONE Query on StopTimeIndex: this stop, today's day, from now until midnight.
  // That is the reason the GSI exists: without it this would be a Scan of every departure.
  const items = await queryAll({
    TableName: T.departures, IndexName: 'StopTimeIndex',
    KeyConditionExpression: 'stopId = :s AND dowTime BETWEEN :from AND :to',
    ExpressionAttributeValues: { ':s': stopId, ':from': R.makeDowTime(dow, hhmm), ':to': R.makeDowTime(dow, '23:59') }
  });
  if (!items.length) return [];          // after the last bus: empty list, not an error

  // The departures only carry ids: fetch their timetables and routes with BatchGet.
  const [timetablesById, routesById] = await Promise.all([
    batchGetByIds(T.timetables, 'timetableId', items.map(d => d.timetableId)),
    batchGetByIds(T.routes, 'routeId', items.map(d => d.routeId))
  ]);
  // Pure rules (tested in tests/schedule-rules.test.js): active on today's date, route active,
  // seasonal replaces weekday/weekend, sorted, cut to limit, minutesAway added.
  return R.selectNextDepartures(items, timetablesById, routesById, now, limit);
}

module.exports = { addDepartures, deleteDeparture, getNextDepartures };
