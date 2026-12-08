const { QueryCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { randomUUID } = require('crypto');
const { db, T } = require('../db');
const { ApiError } = require('./errors');
function subjects(req, email) {
  // serverless-http supplies the original gateway event. Do not trust X-Forwarded-For.
  const context = req.apiGateway?.event?.requestContext;
  const ip = context?.http?.sourceIp || context?.identity?.sourceIp || req.socket.remoteAddress || 'unknown';
  return ['ip#' + ip, 'email#' + email];
}
async function check(req, email) {
  const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  for (const subject of subjects(req, email)) {
    const result = await db.send(new QueryCommand({ TableName: T.loginAttempts,
      KeyConditionExpression: 'subject = :s AND #at >= :since', ExpressionAttributeNames: { '#at': 'at' },
      ExpressionAttributeValues: { ':s': subject, ':since': since }, ConsistentRead: true, Limit: 5 }));
    if ((result.Items || []).length >= 5) {
      req.log('warn', 'RATE_LIMITED');
      throw new ApiError(429, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Try again in 15 minutes.');
    }
  }
}
async function failure(req, email) {
  const at = new Date().toISOString() + '#' + randomUUID();
  await Promise.all(subjects(req, email).map(subject => db.send(new PutCommand({ TableName: T.loginAttempts,
    Item: { subject, at, expiresAt: Math.floor(Date.now()/1000) + 900 } }))));
  req.log('warn', 'LOGIN_FAILED');
}
module.exports = { check, failure };
