// Shaza: admin-only security views.
const service = require('../services/monitor');
const v = require('../middleware/validate');

exports.monitor = async (req, res) => {
  const data = await service.summary();
  req.log('info', 'MONITOR_VIEWED', { userId: req.user.userId });
  if (data.alerts.length) req.log('warn', 'SECURITY_ALERT', { userId: req.user.userId, resource: String(data.alerts.length) });
  res.set('Cache-Control', 'no-store').json(data);
};

exports.auditLogs = async (req, res) => {
  const day = req.query.day ?? new Date().toISOString().slice(0, 10);
  v.assert(v.checkDate(day));
  res.set('Cache-Control', 'no-store').json({ day, items: await service.auditForDay(day) });
};
