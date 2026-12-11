// Aya: Service 2 rules with FIXED times. Runs with the rest: npm test
// Uses Node's built-in test runner (no extra package). Times are FIXED, so the tests never depend on "now".
const test = require('node:test');
const assert = require('node:assert');
const R = require('../services/schedule-rules');

// 2026-12-07 is a Monday. Cairo is UTC+2 in December, so 12:00Z = 14:00 Cairo.
const MONDAY_14_00 = new Date('2026-12-07T12:00:00Z');
const FRIDAY_14_00 = new Date('2026-12-11T12:00:00Z');

const tt = (id, kind, extra = {}) => ({ timetableId: id, routeId: 'RT-1', kind, status: 'active',
  effectiveFrom: '2026-09-01', effectiveTo: '2027-06-30', ...extra });
const dep = (id, timetableId, dayOfWeek, time, routeId = 'RT-1') => ({ departureId: id, timetableId, routeId, stopId: 'ST-1', dayOfWeek, time });
const ROUTES = { 'RT-1': { routeId: 'RT-1', name: 'Route A', status: 'active' } };

test('Cairo time: Monday 12:00 UTC is Monday 14:00 in Cairo', () => {
  assert.deepStrictEqual(R.cairoParts(MONDAY_14_00), { date: '2026-12-07', hhmm: '14:00', dow: 1 });
});

test('Cairo time: 23:30 UTC Sunday is already Monday in Cairo', () => {
  assert.deepStrictEqual(R.cairoParts(new Date('2026-12-06T23:30:00Z')), { date: '2026-12-07', hhmm: '01:30', dow: 1 });
});

test('weekday vs weekend: Friday and Saturday are the weekend', () => {
  assert.strictEqual(R.dayAllowedForKind('weekday', 1), true);
  assert.strictEqual(R.dayAllowedForKind('weekday', 5), false);
  assert.strictEqual(R.dayAllowedForKind('weekend', 6), true);
  assert.strictEqual(R.dayAllowedForKind('weekend', 0), false);
  assert.strictEqual(R.dayAllowedForKind('seasonal', 5), true);
});

test('next departures: Monday shows the weekday bus, Friday the weekend bus', () => {
  const tts = { W: tt('W', 'weekday'), E: tt('E', 'weekend') };
  const deps = [dep('d1', 'W', 1, '14:30'), dep('d2', 'E', 5, '15:00')];
  assert.deepStrictEqual(R.selectNextDepartures(deps, tts, ROUTES, MONDAY_14_00, 3).map(d => d.departureId), ['d1']);
  assert.deepStrictEqual(R.selectNextDepartures(deps, tts, ROUTES, FRIDAY_14_00, 3).map(d => d.departureId), ['d2']);
});

test('next departures: minutesAway and order by time, cut to the limit', () => {
  const tts = { W: tt('W', 'weekday') };
  const deps = [dep('late', 'W', 1, '16:00'), dep('soon', 'W', 1, '14:12'), dep('mid', 'W', 1, '15:00')];
  const out = R.selectNextDepartures(deps, tts, ROUTES, MONDAY_14_00, 2);
  assert.deepStrictEqual(out.map(d => [d.departureId, d.minutesAway]), [['soon', 12], ['mid', 60]]);
  assert.strictEqual(out[0].routeName, 'Route A');
});

test('seasonal replaces weekday on the same route', () => {
  const tts = { W: tt('W', 'weekday'), S: tt('S', 'seasonal', { effectiveFrom: '2026-12-01', effectiveTo: '2026-12-20' }) };
  const deps = [dep('weekday', 'W', 1, '14:30'), dep('exam', 'S', 1, '14:45')];
  assert.deepStrictEqual(R.selectNextDepartures(deps, tts, ROUTES, MONDAY_14_00, 3).map(d => d.departureId), ['exam']);
});

test('seasonal on route B does not hide route A', () => {
  const routes = { ...ROUTES, 'RT-2': { routeId: 'RT-2', name: 'Route B', status: 'active' } };
  const tts = { W: tt('W', 'weekday'), S: { ...tt('S', 'seasonal'), routeId: 'RT-2' } };
  const deps = [dep('a', 'W', 1, '14:30', 'RT-1'), dep('b', 'S', 1, '14:45', 'RT-2')];
  assert.deepStrictEqual(R.selectNextDepartures(deps, tts, routes, MONDAY_14_00, 3).map(d => d.departureId), ['a', 'b']);
});

test('expired or inactive timetable is hidden', () => {
  const tts = { OLD: tt('OLD', 'weekday', { effectiveTo: '2026-11-30' }), OFF: tt('OFF', 'weekday', { status: 'inactive' }) };
  const deps = [dep('d1', 'OLD', 1, '14:30'), dep('d2', 'OFF', 1, '14:40')];
  assert.deepStrictEqual(R.selectNextDepartures(deps, tts, ROUTES, MONDAY_14_00, 3), []);
});

test('departures of a deactivated route are hidden', () => {
  const tts = { W: tt('W', 'weekday') };
  const routes = { 'RT-1': { routeId: 'RT-1', status: 'inactive' } };
  assert.deepStrictEqual(R.selectNextDepartures([dep('d1', 'W', 1, '14:30')], tts, routes, MONDAY_14_00, 3), []);
});

test('after the last bus: empty list', () => {
  const tts = { W: tt('W', 'weekday') };
  const deps = [dep('d1', 'W', 1, '08:00'), dep('d2', 'W', 1, '13:59')];
  assert.deepStrictEqual(R.selectNextDepartures(deps, tts, ROUTES, MONDAY_14_00, 3), []);
});

test('time validation: 25:99 and 7:30 are rejected, 07:30 and 23:59 accepted', () => {
  assert.strictEqual(R.isValidTime('25:99'), false);
  assert.strictEqual(R.isValidTime('24:00'), false);
  assert.strictEqual(R.isValidTime('7:30'), false);
  assert.strictEqual(R.isValidTime('07:30'), true);
  assert.strictEqual(R.isValidTime('23:59'), true);
});

test('date validation: 2026-02-30 is not a real date', () => {
  assert.strictEqual(R.isValidDate('2026-02-30'), false);
  assert.strictEqual(R.isValidDate('2026-12-08'), true);
  assert.strictEqual(R.isValidDate('08/12/2026'), false);
});

test('timetable: end before start -> 400 INVALID_DATE_RANGE', () => {
  assert.throws(
    () => R.validateTimetable({ name: 'Test', kind: 'weekday', status: 'active', effectiveFrom: '2026-12-10', effectiveTo: '2026-12-01' }),
    err => err.status === 400 && err.code === 'INVALID_DATE_RANGE');
});

test('timetable: bad kind and short name -> 400', () => {
  const ok = { name: 'Test', kind: 'weekday', status: 'active', effectiveFrom: '2026-12-01', effectiveTo: '2026-12-10' };
  assert.throws(() => R.validateTimetable({ ...ok, kind: 'holiday' }), err => err.code === 'INVALID_KIND');
  assert.throws(() => R.validateTimetable({ ...ok, name: 'ab' }), err => err.code === 'INVALID_NAME');
});

test('departures: stop not on route, weekend day in weekday timetable, bad time', () => {
  const t = tt('W', 'weekday');
  const stops = ['ST-1', 'ST-2'];
  assert.throws(() => R.validateDepartures([{ stopId: 'ST-9', time: '07:30', dayOfWeek: 1 }], t, stops), e => e.code === 'STOP_NOT_ON_ROUTE');
  assert.throws(() => R.validateDepartures([{ stopId: 'ST-1', time: '07:30', dayOfWeek: 5 }], t, stops), e => e.code === 'DAY_NOT_IN_TIMETABLE');
  assert.throws(() => R.validateDepartures([{ stopId: 'ST-1', time: '25:99', dayOfWeek: 1 }], t, stops), e => e.code === 'INVALID_TIME');
  assert.throws(() => R.validateDepartures([{ stopId: 'ST-1', time: '07:30', dayOfWeek: '1' }], t, stops), e => e.code === 'INVALID_DAY');
  assert.throws(() => R.validateDepartures([], t, stops), e => e.code === 'INVALID_DEPARTURES');
});

test('mass assignment: unknown fields are refused', () => {
  assert.throws(() => R.checkFields({ name: 'x', createdBy: 'me' }, ['name']), e => e.status === 400 && e.code === 'UNKNOWN_FIELD');
  assert.throws(() => R.checkFields(['a'], ['name']), e => e.code === 'INVALID_BODY');
});

test('ids: injection-looking values are rejected', () => {
  assert.strictEqual(R.isValidId("' OR 1=1 --"), false);
  assert.strictEqual(R.isValidId({ $ne: null }), false);
  assert.strictEqual(R.isValidId('RT-1'), true);
});

test('XSS: <script> announcement is saved without tags', () => {
  const a = R.validateAnnouncement({ type: 'delay', message: '<script>alert(1)</script>Delay at gate <b>2</b>',
    startsAt: '2026-12-07T10:00:00Z', endsAt: '2026-12-07T12:00:00Z' });
  assert.strictEqual(a.message, 'Delay at gate 2');
  assert.strictEqual(R.stripTags('<script>alert(1)</script>Delay'), 'Delay');
});

test('announcement: only tags -> too short after cleaning -> 400', () => {
  assert.throws(() => R.validateAnnouncement({ type: 'delay', message: '<script>alert(1)</script>',
    startsAt: '2026-12-07T10:00:00Z', endsAt: '2026-12-07T12:00:00Z' }), e => e.code === 'INVALID_MESSAGE');
});

test('announcement: endsAt before startsAt -> 400', () => {
  assert.throws(() => R.validateAnnouncement({ type: 'delay', message: 'Bus is late',
    startsAt: '2026-12-07T12:00:00Z', endsAt: '2026-12-07T10:00:00Z' }), e => e.code === 'INVALID_DATE_RANGE');
});

test('expired announcement is not active; campus-wide ones are always relevant', () => {
  const a = { startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2026-12-02T00:00:00.000Z' };
  assert.strictEqual(R.isAnnouncementActive(a, '2026-12-07T12:00:00.000Z'), false);
  assert.strictEqual(R.isAnnouncementActive(a, '2026-12-01T12:00:00.000Z'), true);
  assert.strictEqual(R.isRelevant({}, { stopIds: ['ST-1'] }), true);
  assert.strictEqual(R.isRelevant({ routeId: 'RT-2' }, { routeIds: ['RT-1'] }), false);
  assert.strictEqual(R.isRelevant({ stopId: 'ST-1' }, { stopIds: ['ST-1'] }), true);
});

test('announcement longer than the configured maximum -> 400', () => {
  assert.throws(() => R.validateAnnouncement({ type: 'info', message: 'Long notice',
    startsAt: '2026-12-01T00:00:00Z', endsAt: '2027-03-01T00:00:00Z' }, 30), e => e.code === 'INVALID_DATE_RANGE');
});
