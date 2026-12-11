// Shaza: request logging and audit IP tests.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { db, T } = require('../db');
const { sha256 } = require('../services/auth');
const app = require('../app');

const originalSend = db.send, puts = [];
const token = 'a'.repeat(64);
const admin = { email: 'admin@example.test', userId: 'admin', name: 'admin', role: 'admin' };
db.send = async c => {
  const p = c.input, n = c.constructor.name;
  if (n === 'GetCommand' && p.TableName === T.sessions) return { Item: { tokenHash: sha256(token), email: admin.email, userId: 'admin', expiresAt: Math.floor(Date.now() / 1000) + 3600 } };
  if (n === 'GetCommand' && p.TableName === T.users) return { Item: admin };
  if (n === 'PutCommand') { puts.push(p); return {}; }
  if (n === 'GetCommand') return {};
  if (n === 'UpdateCommand') { const e = new Error('x'); e.name = 'ConditionalCheckFailedException'; throw e; }
  return { Items: [] };
};
after(() => { db.send = originalSend; });

function capture(fn) {
  const lines = [], original = console.log; console.log = l => lines.push(String(l));
  return fn().then(() => new Promise(r => setTimeout(r, 20))).finally(() => { console.log = original; }).then(() => lines.map(l => JSON.parse(l)));
}

test('every request writes one REQUEST line: method, path without query, status, duration, user', async () => {
  const lines = await capture(() => request(app).get('/api/health?secret=should-not-appear').expect(200));
  const r = lines.find(l => l.event === 'REQUEST');
  assert.equal(r.method, 'GET'); assert.equal(r.path, '/api/health'); assert.equal(r.status, 200); assert.equal(r.level, 'info');
  assert.ok(Number.isFinite(r.durationMs));
  assert.ok(!JSON.stringify(lines).includes('should-not-appear'));
});

test('logged-in requests carry the userId; 4xx are warn; tokens never logged', async () => {
  const lines = await capture(() => request(app).get('/api/nope').set('Authorization', 'Bearer ' + token).expect(404));
  const r = lines.find(l => l.event === 'REQUEST');
  assert.equal(r.status, 404); assert.equal(r.level, 'warn');
  const lines2 = await capture(() => request(app).get('/api/auth/me').set('Authorization', 'Bearer ' + token).expect(200));
  assert.equal(lines2.find(l => l.event === 'REQUEST').userId, 'admin');
  assert.ok(!JSON.stringify([...lines, ...lines2]).includes(token));
});

test('audit items record the admin IP from the connection, not from X-Forwarded-For', async () => {
  const { audit, sourceIp } = require('../middleware/audit');
  const req = { user: { userId: 'admin' }, log: () => {}, socket: { remoteAddress: '10.0.0.5' }, headers: { 'x-forwarded-for': '6.6.6.6' } };
  await audit(req, 'ROUTE_CREATED', 'RT-1');
  const item = puts.find(p => p.TableName === T.auditLog).Item;
  assert.equal(item.ip, '10.0.0.5');
  assert.equal(sourceIp({ apiGateway: { event: { requestContext: { http: { sourceIp: '203.0.113.4' } } } }, socket: {} }), '203.0.113.4');
});
