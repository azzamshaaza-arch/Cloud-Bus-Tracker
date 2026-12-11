// Aya: next departures (authenticated) and removing one departure (admin).
const service = require('../services/departures');
const { fail, isValidId, cairoParts } = require('../services/schedule-rules');
const { getStopById } = require('../services/stops');
const { audit } = require('../middleware/audit');

// GET /api/departures/next?stopId=ST-1&limit=3
exports.next = async (req, res) => {
  const { stopId, limit } = req.query;
  if (!isValidId(stopId)) throw fail(400, 'INVALID_ID', 'stopId is required and must be a valid id');
  // limit: optional whole number 1..10, default 3. /^\d+$/ rejects "2abc", "-1", "1.5".
  if (limit !== undefined && (!/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 10)) {
    throw fail(400, 'INVALID_LIMIT', 'limit must be a whole number from 1 to 10');
  }
  const stop = await getStopById(stopId);
  if (stop?.status !== 'active') throw fail(404, 'STOP_NOT_FOUND', `Stop ${stopId} not found`);
  const now = new Date();
  const list = await service.getNextDepartures(stopId, now, limit ? Number(limit) : 3);
  res.json({ stopId, stopName: stop.name, now: cairoParts(now).hhmm, departures: list });
};
exports.remove = async (req, res) => {
  await service.deleteDeparture(req.params.id);
  await audit(req, 'DEPARTURE_DELETED', req.params.id);
  res.status(204).end();
};
