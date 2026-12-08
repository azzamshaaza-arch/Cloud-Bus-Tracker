// Aya: Service 2 delay / cancellation announcements.
const { randomUUID } = require('crypto');
const { GetCommand, PutCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { db, T, scanAll } = require('../db');
const R = require('./schedule-rules');
const { getConfig } = require('./config');
const { getRouteById } = require('./routes'); // Shehab
const { getStopById } = require('./stops');   // Shehab

const FIELDS = ['type', 'message', 'routeId', 'stopId', 'startsAt', 'endsAt'];
const newestFirst = (a, b) => b.startsAt.localeCompare(a.startsAt);

// Announcements are few, so a Scan with a filter on the active time window is fine.
// startsAt / endsAt are stored as UTC ISO strings, which compare correctly as text.
async function scanActive(now) {
  const nowIso = now.toISOString();
  return scanAll({
    TableName: T.announcements,
    FilterExpression: 'startsAt <= :now AND endsAt > :now',
    ExpressionAttributeValues: { ':now': nowIso }
  });
}

// ---- GET /api/announcements?routeId=&stopId=  (public, active only) -------------------------
async function listActive({ routeId, stopId }, now = new Date()) {
  for (const [name, v] of [['routeId', routeId], ['stopId', stopId]]) {
    if (v !== undefined && !R.isValidId(v)) throw R.fail(400, 'INVALID_ID', `${name} is not a valid id`);
  }
  const items = await scanActive(now);
  const filtered = (routeId || stopId)
    ? items.filter(a => R.isRelevant(a, { routeIds: routeId ? [routeId] : [], stopIds: stopId ? [stopId] : [] }))
    : items;
  return filtered.sort(newestFirst);
}

// ---- Shared function for Shaza (favorites page): active + relevant to her saved stops ------------
async function getActiveAnnouncements({ stopIds = [], routeIds = [] } = {}, now = new Date()) {
  const items = await scanActive(now);
  return items
    .filter(a => R.isRelevant(a, { stopIds, routeIds }))
    .sort(newestFirst)
    .map(a => ({ announcementId: a.announcementId, type: a.type, message: a.message,
      routeId: a.routeId, stopId: a.stopId, endsAt: a.endsAt }));
}

// ---- GET /api/announcements/all  (admin: past, current and future) ----------------------------
async function listAll() {
  return (await scanAll({ TableName: T.announcements })).sort(newestFirst);
}

// The route / stop an announcement points to must exist.
async function checkTargets(a) {
  if (a.routeId && (await getRouteById(a.routeId))?.status !== 'active') throw R.fail(404, 'ROUTE_NOT_FOUND', `Route ${a.routeId} not found`);
  if (a.stopId && (await getStopById(a.stopId))?.status !== 'active') throw R.fail(404, 'STOP_NOT_FOUND', `Stop ${a.stopId} not found`);
}

// ---- POST /api/announcements -----------------------------------------------------------
async function createAnnouncement(body, user) {
  R.checkFields(body, FIELDS);
  const { announcementMaxDays } = await getConfig();   // from Secrets Manager cbt/config
  const clean = R.validateAnnouncement({ ...body, startsAt: body.startsAt || new Date().toISOString() }, announcementMaxDays);
  await checkTargets(clean);

  const now = new Date().toISOString();
  const item = {
    announcementId: 'AN-' + randomUUID().slice(0, 8),
    type: clean.type, message: clean.message,          // message already has its HTML removed
    routeId: clean.routeId || undefined, stopId: clean.stopId || undefined,
    startsAt: clean.startsAt, endsAt: clean.endsAt,
    createdBy: user.userId, createdAt: now, updatedAt: now
  };
  await db.send(new PutCommand({
    TableName: T.announcements, Item: item, ConditionExpression: 'attribute_not_exists(announcementId)'
  }));
  return item;
}

// ---- PATCH /api/announcements/{id} ---------------------------------------------------------
// Send routeId: null or stopId: null to make it campus-wide again.
async function updateAnnouncement(announcementId, body) {
  if (!R.isValidId(announcementId)) throw R.fail(400, 'INVALID_ID', 'announcement id is not valid');
  R.checkFields(body, FIELDS);
  if (!Object.keys(body).length) throw R.fail(400, 'NOTHING_TO_UPDATE', `Send at least one of: ${FIELDS.join(', ')}`);

  const out = await db.send(new GetCommand({ TableName: T.announcements, Key: { announcementId } }));
  if (!out.Item) throw R.fail(404, 'ANNOUNCEMENT_NOT_FOUND', `Announcement ${announcementId} not found`);

  const { announcementMaxDays } = await getConfig();
  const clean = R.validateAnnouncement({ ...out.Item, ...body }, announcementMaxDays); // whole item re-checked
  if (body.routeId || body.stopId) await checkTargets({ routeId: body.routeId, stopId: body.stopId });

  const item = { ...clean, routeId: clean.routeId || undefined, stopId: clean.stopId || undefined,
    updatedAt: new Date().toISOString() };
  try {
    // PutItem replaces the whole (re-validated) item; the condition stops it re-creating a deleted one.
    await db.send(new PutCommand({
      TableName: T.announcements, Item: item, ConditionExpression: 'attribute_exists(announcementId)'
    }));
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') throw R.fail(404, 'ANNOUNCEMENT_NOT_FOUND', 'Announcement not found');
    throw err;
  }
  return { before: out.Item, after: item };
}

// ---- DELETE /api/announcements/{id} --------------------------------------------------------
async function deleteAnnouncement(announcementId) {
  if (!R.isValidId(announcementId)) throw R.fail(400, 'INVALID_ID', 'announcement id is not valid');
  try {
    const out = await db.send(new DeleteCommand({
      TableName: T.announcements, Key: { announcementId },
      ConditionExpression: 'attribute_exists(announcementId)', ReturnValues: 'ALL_OLD'
    }));
    return out.Attributes;
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') {
      throw R.fail(404, 'ANNOUNCEMENT_NOT_FOUND', `Announcement ${announcementId} not found`);
    }
    throw err;
  }
}

module.exports = {
  listActive, getActiveAnnouncements, listAll, createAnnouncement, updateAnnouncement, deleteAnnouncement
};
