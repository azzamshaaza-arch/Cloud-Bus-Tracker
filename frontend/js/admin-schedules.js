// Aya: admin.html tabs for Service 2: Timetables, Departures, Announcements.
// Every action calls the real API; if a student opened this page, the API would still answer 403.
(() => {
  const $ = id => document.getElementById(id);
  const DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const KIND_DAYS = { weekday: [0,1,2,3,4], weekend: [5,6], seasonal: [0,1,2,3,4,5,6] };
  const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
  const state = { routes: [], stops: [], routeData: null, editingTimetable: null, timetable: null, day: null, editingAnnouncement: null };

  // ---------- helpers ----------
  function el(tag, text, className) { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (className) e.className = className; return e; }
  function button(text, onClick, className = 'small secondary') { const b = el('button', text, className); b.type = 'button'; b.addEventListener('click', onClick); return b; }
  function table(headers, rows) {
    const t = el('table'), head = el('tr'), body = el('tbody');
    headers.forEach(h => head.append(el('th', h)));
    rows.forEach(cells => { const tr = el('tr'); cells.forEach(c => { const td = el('td'); td.append(c); tr.append(td); }); body.append(tr); });
    const thead = el('thead'); thead.append(head); t.append(thead, body); return t;
  }
  function say(id, text, isError = false) { $(id).textContent = text; $(id).className = isError ? 'status error' : 'status'; }
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
  const cairoTime = iso => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  // <input type="datetime-local"> uses the browser's local time; the API stores UTC ISO strings.
  const toLocalInput = iso => { const d = new Date(iso); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
  const fromLocalInput = value => value ? new Date(value).toISOString() : undefined;
  const nameOf = (list, key, id) => list.find(x => x[key] === id)?.name || id;
  const badge = (text, kind) => el('span', text, 'badge ' + kind);

  // ================= Timetables =================
  async function loadTimetables() {
    const routeId = $('tt-route').value;
    say('tt-msg', '');
    if (!routeId) { state.routeData = null; $('tt-list').replaceChildren(el('p', 'Choose a route.', 'muted')); return; }
    try {
      state.routeData = await apiRequest('/api/timetables?' + new URLSearchParams({ routeId, view: 'all' }));
      const list = state.routeData.timetables;
      if (!list.length) { $('tt-list').replaceChildren(el('p', 'This route has no timetables yet.', 'muted')); return; }
      $('tt-list').replaceChildren(table(['Name', 'Kind', 'Valid', 'Status', 'Departures', ''], list.map(t => {
        const status = t.status === 'inactive' ? 'inactive' : t.effectiveTo < today() ? 'expired' : 'active';
        const actions = el('div', undefined, 'actions');
        actions.append(button('Departures', () => openDepartures(t.timetableId), 'small'), button('Edit', () => editTimetable(t)),
          button(t.status === 'active' ? 'Deactivate' : 'Activate', () => toggleTimetable(t)), button('Delete', () => deleteTimetable(t), 'small danger'));
        return [t.name, badge(t.kind, t.kind), `${t.effectiveFrom} → ${t.effectiveTo}`, badge(status, status), String(t.departures.length), actions];
      })));
    } catch (e) { say('tt-msg', e.message, true); }
  }

  function resetTimetableForm() {
    state.editingTimetable = null; $('tt-form').reset(); $('tt-kind').disabled = false; $('tt-from').value = today();
    $('tt-form-title').textContent = 'New timetable'; $('tt-save').textContent = 'Create timetable'; $('tt-cancel').hidden = true;
  }
  function editTimetable(t) {
    state.editingTimetable = t.timetableId;
    $('tt-name').value = t.name; $('tt-kind').value = t.kind; $('tt-from').value = t.effectiveFrom; $('tt-to').value = t.effectiveTo;
    $('tt-kind').disabled = true; // kind cannot change: its departures were checked against it
    $('tt-form-title').textContent = `Edit "${t.name}"`; $('tt-save').textContent = 'Save changes'; $('tt-cancel').hidden = false; $('tt-name').focus();
  }
  async function saveTimetable(e) {
    e.preventDefault();
    const routeId = $('tt-route').value;
    const body = { name: $('tt-name').value.trim(), effectiveFrom: $('tt-from').value, effectiveTo: $('tt-to').value };
    // Friendly checks; the API repeats every one of them.
    if (!routeId) return say('tt-msg', 'Choose a route first.', true);
    if (body.name.length < 3) return say('tt-msg', 'Name must be at least 3 characters.', true);
    if (!body.effectiveFrom || !body.effectiveTo || body.effectiveTo < body.effectiveFrom) return say('tt-msg', '"Valid to" must be on or after "Valid from".', true);
    try {
      if (state.editingTimetable) await apiRequest('/api/timetables/' + encodeURIComponent(state.editingTimetable), { method: 'PATCH', body });
      else await apiRequest('/api/timetables', { method: 'POST', body: { ...body, routeId, kind: $('tt-kind').value } });
      resetTimetableForm(); await loadTimetables(); say('tt-msg', `Saved "${body.name}".`);
    } catch (err) { say('tt-msg', err.message, true); }
  }
  async function toggleTimetable(t) {
    const status = t.status === 'active' ? 'inactive' : 'active';
    try { await apiRequest('/api/timetables/' + encodeURIComponent(t.timetableId), { method: 'PATCH', body: { status } }); await loadTimetables(); say('tt-msg', `"${t.name}" is now ${status}.`); }
    catch (err) { say('tt-msg', err.message, true); }
  }
  async function deleteTimetable(t) {
    if (!confirm(`Delete "${t.name}" and its ${t.departures.length} departures? This cannot be undone.`)) return;
    try { await apiRequest('/api/timetables/' + encodeURIComponent(t.timetableId), { method: 'DELETE' }); state.timetable = null; await loadTimetables(); say('tt-msg', `Deleted "${t.name}".`); }
    catch (err) { say('tt-msg', err.message, true); }
  }

  // ================= Departures =================
  function openDepartures(timetableId) {
    state.timetable = state.routeData.timetables.find(t => t.timetableId === timetableId);
    if (!state.timetable) return;
    const allowed = KIND_DAYS[state.timetable.kind];
    if (!allowed.includes(state.day)) state.day = allowed[0];
    renderDepartures();
    document.querySelector('[data-tab="departures-panel"]').click(); // Shehab's tab switcher
  }
  function renderDepartures() {
    const t = state.timetable, allowed = KIND_DAYS[t.kind];
    $('dp-title').textContent = 'Departures · ' + t.name; $('dp-none').hidden = true; $('dp-form').hidden = false;
    $('dp-days-filter').replaceChildren(...allowed.map(d => button(DAYS[d], () => { state.day = d; renderDepartures(); }, d === state.day ? 'small' : 'small secondary')));
    const order = new Map(state.routeData.route.stops.map((s, i) => [s.stopId, i]));
    const rows = t.departures.filter(d => d.dayOfWeek === state.day)
      .sort((a, b) => a.time.localeCompare(b.time) || order.get(a.stopId) - order.get(b.stopId))
      .map(d => [el('span', d.time, 'time'), d.stopName, button('Remove', () => deleteDeparture(d), 'small danger')]);
    $('dp-list').replaceChildren(rows.length ? table(['Time', 'Stop', ''], rows) : el('p', `No departures on ${DAYS[state.day]}.`, 'muted'));
    $('dp-stop').replaceChildren(...state.routeData.route.stops.map(s => new Option(s.name, s.stopId)));
    $('dp-days').replaceChildren(el('legend', 'Days'), ...DAYS.map((name, d) => {
      const label = el('label'), box = el('input'); box.type = 'checkbox'; box.value = d;
      box.disabled = !allowed.includes(d); box.checked = d === state.day; label.append(box, name.slice(0, 3)); return label;
    }));
  }
  async function addDepartures(e) {
    e.preventDefault();
    const times = $('dp-times').value.split(/[\s,]+/).filter(Boolean);
    const days = [...$('dp-days').querySelectorAll('input:checked')].map(i => Number(i.value));
    const bad = times.find(x => !TIME.test(x));
    if (!times.length) return say('dp-msg', 'Type at least one time, e.g. 07:30.', true);
    if (bad) return say('dp-msg', `"${bad}" is not a time. Use HH:MM from 00:00 to 23:59.`, true);
    if (!days.length) return say('dp-msg', 'Tick at least one day.', true);
    const stopId = $('dp-stop').value;
    const departures = days.flatMap(dayOfWeek => times.map(time => ({ stopId, time, dayOfWeek })));
    if (departures.length > 100) return say('dp-msg', `That is ${departures.length} departures; the limit is 100 at once.`, true);
    try {
      const out = await apiRequest(`/api/timetables/${encodeURIComponent(state.timetable.timetableId)}/departures`, { method: 'POST', body: { departures } });
      $('dp-times').value = ''; await reloadDepartures(); say('dp-msg', `Added ${out.created} departure(s).`);
    } catch (err) { say('dp-msg', err.message, true); }
  }
  async function deleteDeparture(d) {
    if (!confirm(`Remove the ${d.time} departure from ${d.stopName} on ${DAYS[d.dayOfWeek]}?`)) return;
    try { await apiRequest('/api/departures/' + encodeURIComponent(d.departureId), { method: 'DELETE' }); await reloadDepartures(); say('dp-msg', `Removed ${d.time} at ${d.stopName}.`); }
    catch (err) { say('dp-msg', err.message, true); }
  }
  async function reloadDepartures() {
    const id = state.timetable.timetableId; await loadTimetables();
    state.timetable = state.routeData.timetables.find(t => t.timetableId === id); renderDepartures();
  }

  // ================= Announcements =================
  async function loadAnnouncements() {
    try {
      const list = await apiRequest('/api/announcements/all'), now = new Date().toISOString();
      if (!list.length) { $('an-list').replaceChildren(el('p', 'No announcements yet.', 'muted')); return; }
      $('an-list').replaceChildren(table(['Status', 'Type', 'Message', 'For', 'Starts (Cairo)', 'Ends (Cairo)', ''], list.map(a => {
        const status = now < a.startsAt ? 'scheduled' : now >= a.endsAt ? 'expired' : 'active';
        const target = [a.routeId && nameOf(state.routes, 'routeId', a.routeId), a.stopId && nameOf(state.stops, 'stopId', a.stopId)].filter(Boolean).join(' · ') || 'Campus-wide';
        const actions = el('div', undefined, 'actions');
        actions.append(button('Edit', () => editAnnouncement(a)), button('Delete', () => deleteAnnouncement(a), 'small danger'));
        return [badge(status, status), badge(a.type, a.type), a.message, target, cairoTime(a.startsAt), cairoTime(a.endsAt), actions];
      })));
    } catch (e) { say('an-msg', e.message, true); }
  }
  function resetAnnouncementForm() {
    state.editingAnnouncement = null; $('an-form').reset(); $('an-start').value = toLocalInput(new Date().toISOString());
    $('an-form-title').textContent = 'Publish an announcement'; $('an-save').textContent = 'Publish'; $('an-cancel').hidden = true;
  }
  function editAnnouncement(a) {
    state.editingAnnouncement = a.announcementId;
    $('an-type').value = a.type; $('an-route').value = a.routeId || ''; $('an-stop').value = a.stopId || '';
    $('an-start').value = toLocalInput(a.startsAt); $('an-end').value = toLocalInput(a.endsAt); $('an-message').value = a.message;
    $('an-form-title').textContent = 'Edit announcement'; $('an-save').textContent = 'Save changes'; $('an-cancel').hidden = false; $('an-message').focus();
  }
  async function saveAnnouncement(e) {
    e.preventDefault();
    const body = { type: $('an-type').value, message: $('an-message').value.trim(), routeId: $('an-route').value || null,
      stopId: $('an-stop').value || null, startsAt: fromLocalInput($('an-start').value), endsAt: fromLocalInput($('an-end').value) };
    if (body.message.length < 5) return say('an-msg', 'Message must be at least 5 characters.', true);
    if (!body.endsAt) return say('an-msg', 'Choose when the announcement ends.', true);
    if (body.startsAt && body.endsAt <= body.startsAt) return say('an-msg', '"Ends" must be after "Starts".', true);
    if (!body.startsAt) delete body.startsAt; // the API uses "now"
    try {
      if (state.editingAnnouncement) {
        await apiRequest('/api/announcements/' + encodeURIComponent(state.editingAnnouncement), { method: 'PATCH', body });
        say('an-msg', 'Announcement saved.');
      } else {
        const created = await apiRequest('/api/announcements', { method: 'POST', body });
        // Show what the server stored: if HTML was removed, the admin sees it.
        say('an-msg', created.message === body.message ? 'Announcement published.' : `Published. HTML was removed, stored text: "${created.message}"`);
      }
      resetAnnouncementForm(); loadAnnouncements();
    } catch (err) { say('an-msg', err.message, true); }
  }
  async function deleteAnnouncement(a) {
    if (!confirm(`Delete this ${a.type} announcement?\n\n${a.message}`)) return;
    try { await apiRequest('/api/announcements/' + encodeURIComponent(a.announcementId), { method: 'DELETE' }); say('an-msg', 'Announcement deleted.'); loadAnnouncements(); }
    catch (err) { say('an-msg', err.message, true); }
  }

  // ================= start (only for admins; Shehab's admin.js shows the page) =================
  document.addEventListener('DOMContentLoaded', async () => {
    if (!sessionStorage.getItem('token')) return;
    try { if ((await apiRequest('/api/auth/me')).role !== 'admin') return; } catch { return; }
    $('tt-route').addEventListener('change', () => { resetTimetableForm(); loadTimetables(); });
    $('tt-form').addEventListener('submit', saveTimetable); $('tt-cancel').addEventListener('click', resetTimetableForm);
    $('dp-form').addEventListener('submit', addDepartures);
    $('an-form').addEventListener('submit', saveAnnouncement); $('an-cancel').addEventListener('click', resetAnnouncementForm);
    resetTimetableForm(); resetAnnouncementForm();
    try {
      [state.routes, state.stops] = await Promise.all([apiRequest('/api/routes'), apiRequest('/api/stops')]);
      const fill = (select, items, key, first) => { select.replaceChildren(new Option(first, '')); items.forEach(i => select.add(new Option(i.name, i[key]))); };
      fill($('tt-route'), state.routes, 'routeId', 'Choose a route');
      fill($('an-route'), state.routes, 'routeId', 'Campus-wide');
      fill($('an-stop'), state.stops, 'stopId', 'Any stop');
      loadAnnouncements();
    } catch (e) { say('tt-msg', e.message, true); }
  });
})();
