const { randomUUID } = require('crypto');
const { PutCommand } = require('@aws-sdk/lib-dynamodb');
const { db, T } = require('../db');
// Shaza: the admin's IP for the audit trail. Taken from API Gateway's view of the connection,
// never from X-Forwarded-For (a client can fake that header).
function sourceIp(req) {
  const context = req.apiGateway?.event?.requestContext;
  return context?.http?.sourceIp || context?.identity?.sourceIp || req.socket?.remoteAddress || 'unknown';
}
async function audit(req, action, resource) {
  const timestamp = new Date().toISOString();
  await db.send(new PutCommand({ TableName: T.auditLog, Item: {
    day: timestamp.slice(0, 10), at: timestamp + '#' + randomUUID(), timestamp,
    userId: req.user.userId, action, resource, ip: sourceIp(req)
  } }));
  req.log('info', 'ADMIN_CHANGE', { userId: req.user.userId, action, resource });
}
module.exports = { audit, sourceIp };
