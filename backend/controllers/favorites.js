// Shaza: Service 3 controller. Input checks here, rules in services/favorites.js.
const service = require('../services/favorites');
const v = require('../middleware/validate');

function stopIdFrom(value) { v.assert(v.checkId(value)); return value; }

exports.list = async (req, res) => {
  res.json(await service.listForUser(req.user.userId));
};

exports.add = async (req, res) => {
  const b = v.body(req);
  // Only stopId is accepted. A userId in the body is rejected, never used.
  v.assert(Object.keys(b).some(k => k !== 'stopId') ? 'Only stopId can be sent.' : null);
  const stopId = stopIdFrom(b.stopId);
  const item = await service.add(req.user.userId, stopId);
  req.log('info', 'FAVORITE_ADDED', { userId: req.user.userId, resource: stopId });
  res.status(201).json(item);
};

exports.remove = async (req, res) => {
  const stopId = stopIdFrom(req.params.stopId);
  await service.remove(req.user.userId, stopId);
  req.log('info', 'FAVORITE_REMOVED', { userId: req.user.userId, resource: stopId });
  res.status(204).end();
};

exports.search = async (req, res) => {
  const q = v.query(req);
  v.assert(!q ? 'q must contain 1 to 50 characters.' : null);
  res.json(await service.search(req.user.userId, q));
};
