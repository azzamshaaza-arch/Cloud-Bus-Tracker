// Aya: announcements. Public sees active ones only; admins manage all.
const service = require('../services/announcements');
const { audit } = require('../middleware/audit');

exports.listActive = async (req, res) => {
  const { routeId, stopId } = req.query;
  res.json(await service.listActive({ routeId, stopId }));
};
exports.listAll = async (req, res) => res.json(await service.listAll());
exports.create = async (req, res) => {
  const item = await service.createAnnouncement(req.body, req.user);
  await audit(req, 'ANNOUNCEMENT_CREATED', item.announcementId);
  res.status(201).json(item);
};
exports.update = async (req, res) => {
  const { after } = await service.updateAnnouncement(req.params.id, req.body);
  await audit(req, 'ANNOUNCEMENT_UPDATED', req.params.id);
  res.json(after);
};
exports.remove = async (req, res) => {
  await service.deleteAnnouncement(req.params.id);
  await audit(req, 'ANNOUNCEMENT_DELETED', req.params.id);
  res.status(204).end();
};
