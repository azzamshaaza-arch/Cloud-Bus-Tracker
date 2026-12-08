const { GetCommand } = require('@aws-sdk/lib-dynamodb');
const { db, T } = require('../db');
const { sha256, getUser, publicUser } = require('../services/auth');
const { sendError } = require('./errors');
async function requireAuth(req, res, next) {
  try {
    const match = /^Bearer ([a-f0-9]{64})$/.exec(req.get('Authorization') || '');
    if (!match) return sendError(res, 401, 'AUTH_REQUIRED', 'Please log in.');
    const tokenHash = sha256(match[1]);
    const { Item: s } = await db.send(new GetCommand({ TableName: T.sessions, Key: { tokenHash }, ConsistentRead: true }));
    if (!s || s.expiresAt <= Math.floor(Date.now()/1000)) return sendError(res, 401, 'AUTH_REQUIRED', 'Please log in again.');
    const user = await getUser(s.email);
    if (!user || user.userId !== s.userId) return sendError(res, 401, 'AUTH_REQUIRED', 'Please log in.');
    req.user = publicUser(user); req.tokenHash = tokenHash; next();
  } catch (e) { next(e); }
}
const requireRole = role => (req, res, next) => {
  if (req.user?.role !== role) {
    req.log('warn', 'FORBIDDEN_ROLE', { userId: req.user?.userId });
    return sendError(res, 403, 'FORBIDDEN', 'You do not have permission to do this.');
  }
  next();
};
module.exports = { requireAuth, requireRole, sha256 };
