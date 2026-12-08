const { randomUUID } = require('crypto');
const { PutCommand } = require('@aws-sdk/lib-dynamodb');
const { db, T } = require('../db');
async function audit(req, action, resource) {
  const timestamp = new Date().toISOString();
  await db.send(new PutCommand({ TableName: T.auditLog, Item: {
    day: timestamp.slice(0, 10), at: timestamp + '#' + randomUUID(), timestamp,
    userId: req.user.userId, action, resource
  } }));
  req.log('info', 'ADMIN_CHANGE', { userId: req.user.userId, action, resource });
}
module.exports = { audit };
