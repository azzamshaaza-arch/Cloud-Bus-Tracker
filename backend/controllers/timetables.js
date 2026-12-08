// Aya: read the request, call the service, audit the change, choose the status code.
// Express 5 sends any thrown ApiError (400/404/409) to the shared errorHandler.
const service = require('../services/timetables');
const departures = require('../services/departures');
const { audit } = require('../middleware/audit');

// GET /api/timetables?routeId=RT-1&date=2026-12-08   or   ?routeId=RT-1&view=all
exports.list = async (req, res) => {
  const { routeId, date, view } = req.query;
  res.json(await service.listForRoute({ routeId, date, view }));
};
exports.create = async (req, res) => {
  const item = await service.createTimetable(req.body, req.user);
  await audit(req, 'TIMETABLE_CREATED', item.timetableId);
  res.status(201).json(item);
};
exports.update = async (req, res) => {
  const { after } = await service.updateTimetable(req.params.id, req.body);
  await audit(req, 'TIMETABLE_UPDATED', req.params.id);
  res.json(after);
};
exports.remove = async (req, res) => {
  await service.deleteTimetable(req.params.id); // also deletes its departures
  await audit(req, 'TIMETABLE_DELETED', req.params.id);
  res.status(204).end();
};
exports.addDepartures = async (req, res) => {
  const { departures: created } = await departures.addDepartures(req.params.id, req.body);
  await audit(req, 'DEPARTURES_ADDED', req.params.id);
  res.status(201).json({ timetableId: req.params.id, created: created.length, departures: created });
};
