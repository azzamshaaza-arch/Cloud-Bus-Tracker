const { randomBytes, randomUUID, scrypt: scryptCallback, timingSafeEqual, createHash } = require('crypto');
const { promisify } = require('util');
const { GetCommand, PutCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { db, T } = require('../db');
const { ApiError } = require('../middleware/errors');
const scrypt = promisify(scryptCallback);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const publicUser = u => ({ userId: u.userId, email: u.email, name: u.name, role: u.role });
async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await scrypt(password, salt, 64)).toString('hex');
}
async function getUser(email) { return (await db.send(new GetCommand({ TableName: T.users, Key: { email }, ConsistentRead: true }))).Item; }
async function register({ name, email, password }) {
  const user = { userId: randomUUID(), name, email, role: 'student', passwordHash: await hashPassword(password) };
  try { await db.send(new PutCommand({ TableName: T.users, Item: user, ConditionExpression: 'attribute_not_exists(email)' })); }
  catch (e) { if (e.name === 'ConditionalCheckFailedException') throw new ApiError(409, 'EMAIL_TAKEN', 'Email is already registered.'); throw e; }
  return publicUser(user);
}
async function verify(email, password) {
  const user = await getUser(email);
  // Also perform expensive work for an unknown email to reduce account enumeration.
  const [salt, expected] = (user?.passwordHash || '00000000000000000000000000000000:' + '00'.repeat(64)).split(':');
  const actual = await scrypt(password, salt, 64);
  const buffer = Buffer.from(expected, 'hex');
  return buffer.length === actual.length && timingSafeEqual(actual, buffer) && user ? user : null;
}
async function session(user) {
  const token = randomBytes(32).toString('hex');
  await db.send(new PutCommand({ TableName: T.sessions, Item: { tokenHash: sha256(token), email: user.email, userId: user.userId, expiresAt: Math.floor(Date.now()/1000) + 7200 } }));
  return { token, user: publicUser(user) };
}
async function logout(tokenHash) { await db.send(new DeleteCommand({ TableName: T.sessions, Key: { tokenHash } })); }
module.exports = { sha256, publicUser, hashPassword, getUser, register, verify, session, logout };
