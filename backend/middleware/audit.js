const { randomUUID } = require('crypto');
const { PutCommand } = require('@aws-sdk/lib-dynamodb');
const { db, T } = require('../db');
// Shaza: the admin's IP for the audit trail (API Gateway or our Nginx; never X-Forwarded-For).
const { clientIp: sourceIp } = require('./clientIp');
async function audit(req, action, resource) {
  const timestamp = new Date().toISOString();
  await db.send(new PutCommand({ TableName: T.auditLog, Item: {
    day: timestamp.slice(0, 10), at: timestamp + '#' + randomUUID(), timestamp,
    userId: req.user.userId, action, resource, ip: sourceIp(req)
  } }));
  req.log('info', 'ADMIN_CHANGE', { userId: req.user.userId, action, resource });
}
module.exports = { audit, sourceIp };
