// Shaza: favorites page tests (jsdom), same style as test/frontend.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { JSDOM } = require('jsdom');
const root = resolve(__dirname, '../../frontend');
const tick = () => new Promise(r => setTimeout(r, 10));
function page() {
  const dom = new JSDOM(readFileSync(resolve(root, 'favorites.html'), 'utf8'), { url: 'http://localhost:8080/favorites.html', runScripts: 'outside-only' });
  dom.window.sessionStorage.setItem('token', 'x'.repeat(64));
  dom.window.showStopsMap = () => null;
  return dom;
}
const run = dom => { dom.window.eval(readFileSync(resolve(root, 'js', 'favorites.js'), 'utf8')); dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded')); };

test('favorites page has CSP, nav, message region and only local scripts', () => {
  const d = page().window.document;
  assert.match(d.querySelector('meta[http-equiv="Content-Security-Policy"]').content, /script-src 'self'/);
  assert.ok(d.querySelector('nav[aria-label]')); assert.ok(d.querySelector('#message[role="status"]'));
  for (const s of d.querySelectorAll('script')) { assert.ok(s.src.startsWith('http://localhost:8080/')); readFileSync(resolve(root, s.getAttribute('src'))); }
  d.defaultView.close();
});

test('empty state message', async () => {
  const dom = page(); dom.window.apiRequest = async () => ({ favorites: [], announcements: [] }); run(dom); await tick();
  assert.match(dom.window.document.getElementById('fav-cards').textContent, /no favorite stops yet/); dom.window.close();
});

test('hostile API strings are shown as text, departures and "no more departures" render', async () => {
  const dom = page(), w = dom.window;
  w.apiRequest = async () => ({
    announcements: [{ announcementId: 'A1', type: 'delay', message: '<img src=x onerror=alert(1)>' }],
    favorites: [
      { stopId: 'S1', name: '<script>bad()</script>', available: true, departures: [{ routeName: 'Route A', time: '14:30', minutesAway: 12 }], announcements: [] },
      { stopId: 'S2', name: 'Library', available: true, departures: [], announcements: [] },
      { stopId: 'S3', name: 'Old Hall', available: false, departures: [], announcements: [] }
    ]
  });
  run(dom); await tick();
  const d = w.document, cards = d.getElementById('fav-cards');
  assert.equal(cards.querySelector('script'), null); assert.equal(d.getElementById('fav-notices').querySelector('img'), null);
  assert.ok(cards.textContent.includes('<script>bad()</script>'));
  assert.ok(cards.textContent.includes('Route A · 14:30')); assert.ok(cards.textContent.includes('in 12 min'));
  assert.ok(cards.textContent.includes('No more departures today.')); assert.ok(cards.textContent.includes('no longer available')); dom.window.close();
});

test('search: save button, 409 shows "Already in your favorites"', async () => {
  const dom = page(), w = dom.window, calls = [];
  w.apiRequest = async (path, options = {}) => {
    calls.push([options.method || 'GET', path]);
    if (path.startsWith('/api/favorites/search')) return [{ stopId: 'S1', name: 'Main Gate', saved: false }];
    if (options.method === 'POST') { const e = new Error('dup'); e.status = 409; e.code = 'ALREADY_FAVORITE'; throw e; }
    return { favorites: [], announcements: [] };
  };
  run(dom); await tick();
  w.document.getElementById('fav-q').value = 'main';
  w.document.getElementById('fav-search').dispatchEvent(new w.Event('submit', { cancelable: true })); await tick();
  assert.deepEqual(calls.at(-1), ['GET', '/api/favorites/search?q=main']);
  w.document.querySelector('#fav-results button').click(); await tick();
  assert.equal(w.document.getElementById('message').textContent, 'Already in your favorites.');
  assert.equal(w.document.querySelector('#fav-results button').textContent, 'Saved ✓'); dom.window.close();
});
