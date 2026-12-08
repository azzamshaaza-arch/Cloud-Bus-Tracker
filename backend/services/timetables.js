// Aya: Service 2 timetables (DynamoDB work only, no Express).
const { randomUUID } = require('crypto');
const { GetCommand, PutCommand, UpdateCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { db, T, queryAll, batchGetByIds, batchWriteAll } = require('../db');
const R = require('./schedule-rules');
const { getRouteById: getRoute } = require('./routes'); // Shehab: route item or null

// Service 1 stores the stops inside the route item as [{ stopId, order }]: give them in order.
const routeStopIds = route => [...(route.stops || [])].sort((a, b) => a.order - b.order).map(s => s.stopId);

async function getTimetable(timetableId) {
  if (!R.isValidId(timetableId)) throw R.fail(400, 'INVALID_ID', 'timetable id is not valid');
  const out = await db.send(new GetCommand({ TableName: T.timetables, Key: { timetableId } }));
  if (!out.Item) throw R.fail(404, 'TIMETABLE_NOT_FOUND', `Timetable ${timetableId} not found`);
  return out.Item;
}

// All departures of one timetable, optionally of one day only: Query on TimetableIndex.
// dowTime starts with the day ("1#07:30"), so begins_with(dowTime, "1#") = Monday only.
function departuresOfTimetable(timetableId, dayOfWeek) {
  const params = {
    TableName: T.departures, IndexName: 'TimetableIndex',
    KeyConditionExpression: 'timetableId = :t',
    ExpressionAttributeValues: { ':t': timetableId }
  };
  if (dayOfWeek !== undefined) {
    params.KeyConditionExpression += ' AND begins_with(dowTime, :d)';
    params.ExpressionAttributeValues[':d'] = `${dayOfWeek}#`;
  }
  return queryAll(params); // comes back sorted by dowTime = by day, then time
}

const publicDeparture = (d, stopsById) => ({
  departureId: d.departureId, stopId: d.stopId,
  stopName: (stopsById[d.stopId] || {}).name || d.stopId,
  time: d.time, dayOfWeek: d.dayOfWeek
});

// ---- GET /api/timetables?routeId=&date=   and   ?routeId=&view=all ---------------------
async function listForRoute({ routeId, date, view }) {
  if (!R.isValidId(routeId)) throw R.fail(400, 'INVALID_ID', 'routeId is required and must be a valid id');
  if (view !== undefined && view !== 'all') throw R.fail(400, 'INVALID_VIEW', 'view can only be "all"');
  if (date !== undefined && !R.isValidDate(date)) throw R.fail(400, 'INVALID_DATE', 'date must be YYYY-MM-DD');

  const route = await getRoute(routeId);
  if (!route) throw R.fail(404, 'ROUTE_NOT_FOUND', `Route ${routeId} not found`);

  // One Query on the GSI RouteIndex: every timetable of this route.
  let timetables = await queryAll({
    TableName: T.timetables, IndexName: 'RouteIndex',
    KeyConditionExpression: 'routeId = :r', ExpressionAttributeValues: { ':r': routeId }
  });

  let day; // undefined = every day (admin view)
  if (view !== 'all') {
    date = date || R.cairoParts(new Date()).date;          // default: today in Cairo
    day = R.dayOfWeekOf(date);
    timetables = timetables.filter(t => R.isActiveOn(t, date));
    const byId = Object.fromEntries(timetables.map(t => [t.timetableId, t]));
    timetables = R.preferSeasonal(timetables, byId);       // seasonal replaces weekday/weekend
  }

  timetables.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.name.localeCompare(b.name));
  // One Query per timetable on TimetableIndex (a route has only a few timetables).
  const depLists = await Promise.all(timetables.map(t => departuresOfTimetable(t.timetableId, day)));
  const stopIds = routeStopIds(route);
  const stopsById = await batchGetByIds(T.stops, 'stopId', [...stopIds, ...depLists.flat().map(d => d.stopId)]);

  return {
    route: {
      routeId: route.routeId, name: route.name, status: route.status,
      stops: stopIds.map(id => ({ stopId: id, name: (stopsById[id] || {}).name || id }))
    },
    date: view === 'all' ? null : date,
    dayOfWeek: view === 'all' ? null : day,
    timetables: timetables.map((t, i) => ({ ...t, departures: depLists[i].map(d => publicDeparture(d, stopsById)) }))
  };
}

// ---- POST /api/timetables --------------------------------------------------------
async function createTimetable(body, user) {
  R.checkFields(body, ['routeId', 'name', 'kind', 'effectiveFrom', 'effectiveTo']);
  if (!R.isValidId(body.routeId)) throw R.fail(400, 'INVALID_ID', 'routeId must be a valid id');
  const clean = R.validateTimetable({ ...body, status: 'active' });

  const route = await getRoute(body.routeId);
  if (!route) throw R.fail(404, 'ROUTE_NOT_FOUND', `Route ${body.routeId} not found`);
  if (route.status !== 'active') throw R.fail(400, 'ROUTE_INACTIVE', `Route ${body.routeId} is not active`);

  const now = new Date().toISOString();
  const item = {
    timetableId: 'TT-' + randomUUID().slice(0, 8),  // server makes the id; the client never chooses it
    routeId: clean.routeId, name: clean.name, kind: clean.kind,
    effectiveFrom: clean.effectiveFrom, effectiveTo: clean.effectiveTo, status: 'active',
    createdBy: user.userId, createdAt: now, updatedAt: now
  };
  await db.send(new PutCommand({
    TableName: T.timetables, Item: item,
    ConditionExpression: 'attribute_not_exists(timetableId)' // never overwrite an existing timetable
  }));
  return item;
}

// ---- PATCH /api/timetables/{id} ------------------------------------------------------
// kind and routeId cannot change: the stored departures were checked against them.
// To change them, create a new timetable (explain this rule in the demo).
const PATCHABLE = ['name', 'effectiveFrom', 'effectiveTo', 'status'];

async function updateTimetable(timetableId, body) {
  R.checkFields(body, PATCHABLE);
  const fields = Object.keys(body);
  if (!fields.length) throw R.fail(400, 'NOTHING_TO_UPDATE', `Send at least one of: ${PATCHABLE.join(', ')}`);

  const existing = await getTimetable(timetableId);
  const merged = R.validateTimetable({ ...existing, ...body }); // e.g. new effectiveTo must still be >= effectiveFrom

  // UpdateItem: SET only the fields that were sent. "#f0" placeholders because name/status are reserved words.
  const names = {}, values = { ':now': new Date().toISOString() }, sets = ['updatedAt = :now'];
  fields.forEach((f, i) => { names[`#f${i}`] = f; values[`:v${i}`] = merged[f]; sets.push(`#f${i} = :v${i}`); });

  try {
    const out = await db.send(new UpdateCommand({
      TableName: T.timetables, Key: { timetableId },
      UpdateExpression: 'SET ' + sets.join(', '),
      ConditionExpression: 'attribute_exists(timetableId)', // do not create it if deleted meanwhile
      ExpressionAttributeNames: names, ExpressionAttributeValues: values,
      ReturnValues: 'ALL_NEW'
    }));
    return { before: existing, after: out.Attributes };
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') throw R.fail(404, 'TIMETABLE_NOT_FOUND', 'Timetable not found');
    throw err;
  }
}

// ---- DELETE /api/timetables/{id}: the timetable AND all its departures ---------------------
async function deleteTimetable(timetableId) {
  const existing = await getTimetable(timetableId);
  const departures = await departuresOfTimetable(timetableId);
  // BatchWrite in groups of 25 (DynamoDB limit), departures first so none is left orphaned.
  await batchWriteAll(T.departures, departures.map(d => ({ DeleteRequest: { Key: { departureId: d.departureId } } })));
  await db.send(new DeleteCommand({ TableName: T.timetables, Key: { timetableId } }));
  return { timetable: existing, deletedDepartures: departures.length };
}

module.exports = {
  getRoute, routeStopIds, getTimetable, departuresOfTimetable,
  listForRoute, createTimetable, updateTimetable, deleteTimetable
};
