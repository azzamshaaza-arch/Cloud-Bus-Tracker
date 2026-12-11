// Shaza: security monitor page tests (jsdom).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { JSDOM } = require('jsdom');
const root = resolve(__dirname, '../../frontend');
const tick = () => new Promise(r => setTimeout(r, 15));
function open(apiRequest) {
  const dom = new JSDOM(readFileSync(resolve(root, 'monitor.html'), 'utf8'), { url: 'http://localhost:8080/monitor.html', runScripts: 'outside-only' });
  dom.window.sessionStorage.setItem('token', 'x'.repeat(64));
  dom.window.apiRequest = apiRequest;
  dom.window.eval(readFileSync(resolve(root, 'js', 'monitor.js'), 'utf8'));
  dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  return dom;
}
const data = {
  generatedAt: new Date().toISOString(), windowMinutes: 15, failedLogins: 5, lockedSubjects: 2, adminChangesToday: 1,
  topIps: [{ ip: '<img src=x onerror=alert(1)>', failures: 5, locked: true }],
  targetedAccounts: [{ account: 'v***@uni.test', failures: 5, locked: true }],
  recentAdminChanges: [], alerts: [{ level: 'danger', type: 'BRUTE_FORCE_IP', message: 'Possible brute-force attack: 5 failed logins' }]
};

test('student is told the page is for admins and sees no data', async () => {
  const dom = open(async p => p === '/api/auth/me' ? { role: 'student' } : data); await tick();
  const d = dom.window.document;
  assert.match(d.getElementById('message').textContent, /Only administrators/);
  assert.equal(d.getElementById('mon-content').hidden, true); dom.window.close();
});

test('admin sees the alert banner, counters and tables; hostile strings stay text', async () => {
  const dom = open(async p => p === '/api/auth/me' ? { role: 'admin' }
    : p.startsWith('/api/admin/audit-logs') ? { day: '2026-12-11', items: [{ timestamp: '2026-12-11T09:00:00.000Z', userId: 'admin', action: 'ROUTE_CREATED', resource: 'RT-1' }] }
    : data);
  await tick();
  const d = dom.window.document;
  assert.equal(d.getElementById('mon-content').hidden, false);
  assert.match(d.getElementById('mon-alerts').textContent, /Possible brute-force attack/);
  assert.equal(d.getElementById('t-failed').textContent, '5');
  assert.equal(d.getElementById('mon-ips').querySelector('img'), null);
  assert.ok(d.getElementById('mon-ips').textContent.includes('<img'));
  assert.ok(d.getElementById('mon-audit').textContent.includes('ROUTE_CREATED'));
  dom.window.close();
});
