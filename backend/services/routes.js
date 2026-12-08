const { randomUUID, createHash } = require('crypto');
const { BatchGetCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
const { db, T } = require('../db');
const { ApiError } = require('../middleware/errors');
const store = require('./store');
const { getStopById } = require('./stops');
const lockId = name => 'name#' + createHash('sha256').update(name.toLowerCase()).digest('hex');
const searchRoutes = q => store.search(T.routes, q);
const getRouteById = id => store.get(T.routes, { routeId: id });
async function detail(id) {
  const route = await getRouteById(id);
  if (!route || route.status !== 'active') throw new ApiError(404, 'NOT_FOUND', 'Route not found.');
  let keys = [...new Set(route.stops.map(s => s.stopId))].map(stopId => ({ stopId }));
  const stops = [];
  for (let attempt = 0; keys.length && attempt < 5; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 25 * 2 ** attempt));
    const result = await db.send(new BatchGetCommand({ RequestItems: { [T.stops]: { Keys: keys, ConsistentRead: true } } }));
    stops.push(...(result.Responses?.[T.stops] || []));
    keys = result.UnprocessedKeys?.[T.stops]?.Keys || [];
  }
  if (keys.length) throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Stops are temporarily unavailable. Try again.');
  return { ...route, stops: [...route.stops].sort((a,b) => a.order-b.order).map(ref => {
    const stop = stops.find(s => s.stopId === ref.stopId);
    return stop?.status === 'active' ? { ...stop, order: ref.order } : null;
  }).filter(Boolean) };
}
async function writeNamed(item, previous) {
  const operations = [{ Put: { TableName: T.routes, Item: item,
    ConditionExpression: previous ? '#version = :v OR (attribute_not_exists(#version) AND attribute_exists(routeId))' : 'attribute_not_exists(routeId)',
    ...(previous ? { ExpressionAttributeNames: { '#version': 'version' }, ExpressionAttributeValues: { ':v': previous.version || 0 } } : {}) } }];
  if (!previous || previous.nameLower !== item.nameLower) {
    operations.push({ Put: { TableName: T.routes, Item: { routeId: lockId(item.nameLower), owner: item.routeId }, ConditionExpression: 'attribute_not_exists(routeId)' } });
    if (previous) operations.push({ Delete: { TableName: T.routes, Key: { routeId: lockId(previous.nameLower) } } });
  }
  try { await db.send(new TransactWriteCommand({ TransactItems: operations })); }
  catch(e) {
    if (e.name === 'TransactionCanceledException' && e.CancellationReasons?.some(r => r.Code === 'ConditionalCheckFailed'))
      throw new ApiError(409, 'ROUTE_CONFLICT', 'Route name already exists or the route changed. Refresh and try again.');
    throw e;
  }
  return item;
}
async function create(data) {
  // The scan also protects names imported by the team's seed script without reservation items.
  await ensureName(data.name);
  return writeNamed({ ...data, routeId: randomUUID(), nameLower: data.name.toLowerCase(), status: 'active', stops: [], version: 1 });
}
async function ensureName(name, except) {
  // Includes inactive routes: deactivation does not release a name.
  const { ScanCommand } = require('@aws-sdk/lib-dynamodb');
  let cursor;
  do {
    const r = await db.send(new ScanCommand({ TableName: T.routes, FilterExpression: 'nameLower = :n', ExpressionAttributeValues: { ':n': name.toLowerCase() }, ExclusiveStartKey: cursor, ConsistentRead: true }));
    if ((r.Items || []).some(x => x.routeId !== except)) throw new ApiError(409, 'ROUTE_CONFLICT', 'Route name already exists.');
    cursor = r.LastEvaluatedKey;
  } while(cursor);
}
async function update(id, data) {
  const previous = await getRouteById(id);
  if (!previous) throw new ApiError(404, 'NOT_FOUND', 'Route not found.');
  if (data.name) await ensureName(data.name, id);
  return writeNamed({ ...previous, ...data, nameLower: (data.name || previous.name).toLowerCase(), version: (previous.version || 0) + 1 }, previous);
}
async function setStops(id, stops) {
  for (const ref of stops) {
    const stop = await getStopById(ref.stopId);
    if (!stop || stop.status !== 'active') throw new ApiError(400, 'INVALID_STOP', 'Every stop must exist and be active.');
  }
  return update(id, { stops: [...stops].sort((a,b) => a.order-b.order) });
}
module.exports = { searchRoutes, getRouteById, detail, create, update, setStops };
