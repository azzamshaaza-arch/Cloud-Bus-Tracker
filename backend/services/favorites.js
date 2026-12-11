// Shaza: Service 3, student favorites and personalised departures.
// Table CbtFavorites: partition key userId, sort key stopId.
// The key IS the security control: every call uses the userId from the session (req.user),
// never one from the body, query or URL, so a user can only read or change their own items (no IDOR).
const { PutCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { db, T, queryAll } = require('../db');
const { ApiError } = require('../middleware/errors');
const { getStopById, searchStops } = require('./stops');                 // Shehab, Service 1
const { getNextDepartures } = require('./departures');                   // Aya, Service 2
const { getActiveAnnouncements } = require('./announcements');           // Aya, Service 2

const MAX_FAVORITES = 20;
const DEPARTURES_PER_STOP = 3;

// One Query on the partition key: only this user's items can ever come back.
const listRaw = userId => queryAll({
  TableName: T.favorites,
  KeyConditionExpression: 'userId = :u',
  ExpressionAttributeValues: { ':u': userId }
});

// GET /api/favorites -> saved stops with their next departures and relevant announcements.
async function listForUser(userId, now = new Date()) {
  const saved = (await listRaw(userId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (!saved.length) return { favorites: [], announcements: [] };

  const favorites = await Promise.all(saved.map(async f => {
    const stop = await getStopById(f.stopId);
    const available = stop?.status === 'active';
    return {
      stopId: f.stopId,
      name: stop?.name || 'Stop no longer available',
      lat: available ? stop.lat : undefined,
      lng: available ? stop.lng : undefined,
      available,
      savedAt: f.createdAt,
      // Empty list after the last bus of the day: the page shows "No more departures today".
      departures: available ? await getNextDepartures(f.stopId, now, DEPARTURES_PER_STOP) : []
    };
  }));

  // Announcements that matter to this user: on one of the saved stops, or on a route that serves them.
  const stopIds = favorites.filter(f => f.available).map(f => f.stopId);
  const routeIds = [...new Set(favorites.flatMap(f => f.departures.map(d => d.routeId)))];
  const announcements = stopIds.length ? await getActiveAnnouncements({ stopIds, routeIds }, now) : [];

  for (const f of favorites) {
    const myRoutes = new Set(f.departures.map(d => d.routeId));
    f.announcements = announcements.filter(a => a.stopId === f.stopId || (a.routeId && myRoutes.has(a.routeId)));
  }
  return { favorites, announcements };
}

// POST /api/favorites { stopId }
async function add(userId, stopId) {
  const stop = await getStopById(stopId);
  if (stop?.status !== 'active') throw new ApiError(404, 'STOP_NOT_FOUND', 'This stop is no longer available.');
  if ((await listRaw(userId)).length >= MAX_FAVORITES) {
    throw new ApiError(400, 'FAVORITES_LIMIT', `You can save up to ${MAX_FAVORITES} stops.`);
  }
  const item = { userId, stopId, createdAt: new Date().toISOString() };
  try {
    // Conditional put: if (userId, stopId) already exists DynamoDB refuses, so duplicates are impossible
    // even if two requests arrive at the same time.
    await db.send(new PutCommand({ TableName: T.favorites, Item: item, ConditionExpression: 'attribute_not_exists(stopId)' }));
  } catch (e) {
    if (e.name === 'ConditionalCheckFailedException') throw new ApiError(409, 'ALREADY_FAVORITE', 'This stop is already in your favorites.');
    throw e;
  }
  return { stopId, name: stop.name, savedAt: item.createdAt };
}

// DELETE /api/favorites/{stopId}
async function remove(userId, stopId) {
  try {
    // The key contains the caller's own userId, so another user's favorite can never be deleted:
    // it simply "does not exist" for this caller -> 404.
    await db.send(new DeleteCommand({ TableName: T.favorites, Key: { userId, stopId }, ConditionExpression: 'attribute_exists(stopId)' }));
  } catch (e) {
    if (e.name === 'ConditionalCheckFailedException') throw new ApiError(404, 'FAVORITE_NOT_FOUND', 'This stop is not in your favorites.');
    throw e;
  }
}

// GET /api/favorites/search?q= -> active stops matching q, each marked saved true/false.
async function search(userId, q) {
  const [stops, saved] = await Promise.all([searchStops(q), listRaw(userId)]);
  const savedIds = new Set(saved.map(f => f.stopId));
  return stops.slice(0, 20).map(s => ({ stopId: s.stopId, name: s.name, lat: s.lat, lng: s.lng, saved: savedIds.has(s.stopId) }));
}

module.exports = { listForUser, add, remove, search, MAX_FAVORITES };
