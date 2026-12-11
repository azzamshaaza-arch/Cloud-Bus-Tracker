// Aya: timetables.html
//   pick a route + date -> GET /api/timetables?routeId=&date=   -> one table per timetable (stops x times)
//   pick a stop          -> GET /api/departures/next?stopId=&limit=5  -> "Route A · 14:30 · in 12 min"
// Everything from the API is shown with textContent (never innerHTML).
(() => {
  const $ = id => document.getElementById(id);
  const DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const message = $('message');
  const cairo = (options) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', ...options }).format(new Date());
  const today = () => cairo({});                                               // YYYY-MM-DD in Cairo
  const nowHHMM = () => cairo({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function el(tag, text, className) { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (className) e.className = className; return e; }
  function fill(select, items, key, placeholder) {
    select.replaceChildren(new Option(placeholder, ''));
    items.forEach(i => select.add(new Option(i.name, i[key])));
  }

  async function showTimetable(e) {
    e?.preventDefault();
    const routeId = $('tt-route').value, date = $('tt-date').value;
    // Friendly check here; the API checks again (the real check).
    if (!routeId || !date) { message.textContent = 'Choose a route and a date.'; return; }
    message.textContent = '';
    try {
      const data = await apiRequest('/api/timetables?' + new URLSearchParams({ routeId, date }));
      render(data);
      history.replaceState(null, '', '?routeId=' + encodeURIComponent(routeId));
    } catch (err) { $('tt-result').replaceChildren(); message.textContent = err.message; }
  }

  function render(data) {
    const isToday = data.date === today(), now = nowHHMM();
    const head = el('section'); head.append(el('h2', `${data.route.name} · ${DAYS[data.dayOfWeek]} ${data.date}`));
    if (!data.timetables.length) { head.append(el('p', 'No buses run on this route on this day.', 'muted')); $('tt-result').replaceChildren(head); return; }
    if (isToday) head.append(el('p', 'Grey times have already left today.', 'muted'));

    const cards = data.timetables.map(t => {
      // Group times by stop, in the route's stop order.
      const byStop = new Map(data.route.stops.map(s => [s.stopId, { name: s.name, times: [] }]));
      t.departures.forEach(d => { if (!byStop.has(d.stopId)) byStop.set(d.stopId, { name: d.stopName, times: [] }); byStop.get(d.stopId).times.push(d.time); });
      const card = el('section'), title = el('h3', t.name + ' ');
      title.append(el('span', t.kind, 'badge ' + t.kind));
      card.append(title, el('p', `Valid ${t.effectiveFrom} to ${t.effectiveTo}` + (t.kind === 'seasonal' ? ' · replaces the normal timetable on these dates' : ''), 'muted'));
      const body = el('tbody');
      for (const stop of byStop.values()) {
        if (!stop.times.length) continue;
        const row = el('tr'), times = el('div', undefined, 'times');
        stop.times.forEach(time => times.append(el('span', time, isToday && time < now ? 'time past' : 'time')));
        const cell = el('td'); cell.append(times); row.append(el('th', stop.name), cell); body.append(row);
      }
      const table = el('table'), headRow = el('tr');
      headRow.append(el('th', 'Stop'), el('th', 'Departures')); const thead = el('thead'); thead.append(headRow);
      table.append(thead, body); const wrap = el('div', undefined, 'table-wrap'); wrap.append(table); card.append(wrap);
      return card;
    });
    $('tt-result').replaceChildren(head, ...cards);
  }

  let timer;
  async function showNext() {
    clearInterval(timer); $('next-list').replaceChildren(); $('next-status').textContent = '';
    const stopId = $('next-stop').value;
    if (!stopId) return;
    try {
      const data = await apiRequest('/api/departures/next?' + new URLSearchParams({ stopId, limit: 5 }));
      $('next-status').textContent = `${data.stopName} · now ${data.now} (Cairo) · updates every minute`;
      if (!data.departures.length) $('next-list').append(el('li', 'No more buses from this stop today.', 'muted'));
      data.departures.forEach(d => {
        const li = el('li'); li.append(el('span', `${d.routeName} · ${d.time}`), el('b', d.minutesAway === 0 ? 'now' : `in ${d.minutesAway} min`));
        $('next-list').append(li);
      });
      timer = setInterval(showNext, 60000); // keeps "in N min" right while the page is open
    } catch (err) { $('next-status').textContent = err.message; }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    if (!sessionStorage.getItem('token')) { location.assign('login.html'); return; }
    try { await apiRequest('/api/auth/me'); }
    catch (err) { message.textContent = err.message; return; }
    $('timetable-content').hidden = false;
    $('tt-date').value = today();
    $('tt-form').addEventListener('submit', showTimetable);
    $('next-stop').addEventListener('change', showNext);
    try {
      const [routes, stops] = await Promise.all([apiRequest('/api/routes'), apiRequest('/api/stops')]);
      fill($('tt-route'), routes, 'routeId', 'Choose a route');
      fill($('next-stop'), stops, 'stopId', 'Choose a stop');
      const wanted = new URLSearchParams(location.search).get('routeId'); // link from a route page
      if (wanted && routes.some(r => r.routeId === wanted)) { $('tt-route').value = wanted; showTimetable(); }
    } catch (err) { message.textContent = err.message; }
  });
})();
