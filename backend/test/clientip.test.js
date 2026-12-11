// EC2 behind Nginx: the real client IP for rate limiting and audit, and it cannot be faked.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { clientIp } = require('../middleware/clientIp');
afterEach(() => { delete process.env.TRUST_PROXY; });

const req = (headers, remoteAddress = '127.0.0.1', apiGateway) => ({ headers, socket: { remoteAddress }, apiGateway });

test('API Gateway source IP wins on Lambda', () => {
  assert.equal(clientIp(req({ 'x-real-ip': '6.6.6.6' }, '10.0.0.1', { event: { requestContext: { http: { sourceIp: '203.0.113.4' } } } })), '203.0.113.4');
});
test('without TRUST_PROXY, headers are ignored (local dev and tests)', () => {
  assert.equal(clientIp(req({ 'x-real-ip': '6.6.6.6', 'x-forwarded-for': '7.7.7.7' }, '10.0.0.5')), '10.0.0.5');
});
test('on EC2 (TRUST_PROXY=1) the X-Real-IP set by our Nginx is used', () => {
  process.env.TRUST_PROXY = '1';
  assert.equal(clientIp(req({ 'x-real-ip': '198.51.100.7' })), '198.51.100.7');
  assert.equal(clientIp(req({ 'x-real-ip': '2001:db8::1' })), '2001:db8::1');
});
test('X-Forwarded-For is never used, and a malformed X-Real-IP falls back to the socket', () => {
  process.env.TRUST_PROXY = '1';
  assert.equal(clientIp(req({ 'x-forwarded-for': '6.6.6.6' })), '127.0.0.1');
  assert.equal(clientIp(req({ 'x-real-ip': '<script>' })), '127.0.0.1');
  assert.equal(clientIp(req({ 'x-real-ip': ['1.1.1.1', '2.2.2.2'] })), '127.0.0.1');
});

test('DYNAMODB_ENDPOINT: a URL for Floci, none or unset for real AWS', () => {
  const { awsClientOptions } = require('../db');
  const saved = process.env.DYNAMODB_ENDPOINT;
  try {
    process.env.DYNAMODB_ENDPOINT = 'http://localhost:4566';
    assert.equal(awsClientOptions().endpoint, 'http://localhost:4566');
    process.env.DYNAMODB_ENDPOINT = 'none';
    assert.equal(awsClientOptions().endpoint, undefined);
    delete process.env.DYNAMODB_ENDPOINT;
    assert.equal(awsClientOptions().endpoint, undefined);
  } finally { if (saved === undefined) delete process.env.DYNAMODB_ENDPOINT; else process.env.DYNAMODB_ENDPOINT = saved; }
});
