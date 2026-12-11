const message = document.getElementById('message');
const routeSelect = document.getElementById('route-select'), stopSelect = document.getElementById('stop-select');
const routeForm = document.getElementById('route-form'), stopForm = document.getElementById('stop-form');
let routes = [], stops = [], ordered = [];
let busy = false;
let stopMap, stopMarker;
async function action(fn) {
  if (busy) return;
  busy = true; document.querySelectorAll('#admin-content button').forEach(b => b.disabled = true);
  try { await fn(); } catch(e) { message.textContent = e.message; }
  finally { busy = false; document.querySelectorAll('#admin-content button').forEach(b => b.disabled = false); }
}
function options(select, items, key, placeholder) {
  const current = select.value; select.replaceChildren(new Option(placeholder,''));
  items.forEach(item => select.add(new Option(`${item.name} · ${item[key]} · ${item.status}`,item[key]))); select.value = current;
}
async function refresh() {
  [routes,stops] = await Promise.all([apiRequest('/api/admin/routes'), apiRequest('/api/admin/stops')]);
  options(routeSelect,routes,'routeId','New route'); options(stopSelect,stops,'stopId','New stop');
}
function setStopLocation(lat, lng) {
  stopForm.elements.lat.value = String(lat);
  stopForm.elements.lng.value = String(lng);
  document.getElementById('stop-location').textContent = `Selected location: ${lat.toFixed(5)}, ${lng.toFixed(5)}. Click the map to change it.`;
  if (stopMarker) stopMarker.setLatLng([lat,lng]);
  else stopMarker = window.L.marker([lat,lng]).addTo(stopMap);
}
function showStopMap(item) {
  if (!window.L) { document.getElementById('stop-location').textContent = 'The map is unavailable. Reload the page and try again.'; return; }
  if (!stopMap) {
    stopMap = window.L.map('stop-map').setView([30.0444,31.2357],12);
    window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom:19, attribution:'© OpenStreetMap contributors', referrerPolicy:'strict-origin-when-cross-origin'
    }).addTo(stopMap);
    stopMap.on('click', event => setStopLocation(event.latlng.lat,event.latlng.lng));
  }
  setTimeout(() => stopMap.invalidateSize(),0);
  const lat = Number(item?.lat), lng = Number(item?.lng);
  if (item && Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lng) && lng >= -180 && lng <= 180) {
    setStopLocation(lat,lng); stopMap.setView([lat,lng],15);
  } else {
    stopForm.elements.lat.value = ''; stopForm.elements.lng.value = '';
    document.getElementById('stop-location').textContent = 'Click the map to select this stop’s location.';
    if (stopMarker) { stopMap.removeLayer(stopMarker); stopMarker = null; }
  }
}
function showOrder() {
  const list = document.getElementById('ordered-stops'); list.replaceChildren();
  ordered.forEach((id,i) => {
    const row = document.createElement('div'); row.className = 'stop-row';
    const select = document.createElement('select'); select.setAttribute('aria-label','Stop '+(i+1)); select.add(new Option('Choose a stop',''));
    stops.filter(s => s.status === 'active').forEach(s => select.add(new Option(s.name,s.stopId))); select.value = id;
    select.addEventListener('change', () => ordered[i] = select.value); row.append(select);
    for (const [label,offset] of [['↑',-1],['↓',1],['Remove',0]]) {
      const button = document.createElement('button'); button.type='button'; button.textContent=label; button.className='secondary';
      button.setAttribute('aria-label', (offset ? 'Move stop '+(i+1)+(offset<0?' up':' down') : 'Remove stop '+(i+1)));
      button.addEventListener('click', () => {
        if (!offset) ordered.splice(i,1);
        else if (i+offset >= 0 && i+offset < ordered.length) [ordered[i],ordered[i+offset]] = [ordered[i+offset],ordered[i]];
        showOrder();
      }); row.append(button);
    }
    list.append(row);
  });
}
routeSelect.addEventListener('change', () => {
  const item = routes.find(r => r.routeId === routeSelect.value); routeForm.reset();
  if (item) { routeForm.elements.name.value=item.name; routeForm.elements.description.value=item.description || ''; }
  const activeIds = new Set(stops.filter(s => s.status === 'active').map(s => s.stopId));
  const liveStops = item && Array.isArray(item.stops) ? item.stops.filter(s => activeIds.has(s.stopId)).length : 0;
  document.getElementById('route-id').textContent = item ? `Route ID: ${item.routeId} · ${item.status} · ${liveStops} active stop${liveStops === 1 ? '' : 's'}` +
    (liveStops ? '' : '. Warning: riders will see no stops. Add stops below and click Save stop order.') : '';
  const toggle = document.getElementById('toggle-route');
  toggle.hidden = !item; toggle.textContent = item ? (item.status === 'active' ? 'Deactivate route' : 'Activate route') : '';
  toggle.className = item?.status === 'active' ? 'danger' : 'secondary';
  ordered = item ? [...(Array.isArray(item.stops) ? item.stops : [])].sort((a,b)=>a.order-b.order).map(s=>s.stopId) : []; showOrder();
});
stopSelect.addEventListener('change', () => {
  const item = stops.find(s => s.stopId === stopSelect.value); stopForm.reset();
  if (item) stopForm.elements.name.value=item.name;
  document.getElementById('stop-id').textContent = item ? `Stop ID: ${item.stopId} · ${item.status}` : '';
  const toggle = document.getElementById('toggle-stop');
  toggle.hidden = !item; toggle.textContent = item ? (item.status === 'active' ? 'Deactivate stop' : 'Activate stop') : '';
  toggle.className = item?.status === 'active' ? 'danger' : 'secondary';
  showStopMap(item);
});
routeForm.addEventListener('submit', e => { e.preventDefault(); action(async () => {
  const id=routeSelect.value, body=Object.fromEntries(new FormData(routeForm));
  const item=await apiRequest('/api/routes'+(id?'/'+id:''),{ method:id?'PATCH':'POST',body });
  await refresh(); routeSelect.value=item.routeId; routeSelect.dispatchEvent(new Event('change')); message.textContent='Route saved.';
}); });
stopForm.addEventListener('submit', e => { e.preventDefault(); action(async () => {
  const id=stopSelect.value, body=Object.fromEntries(new FormData(stopForm));
  if (!body.lat || !body.lng) throw new Error('Choose a location on the map before saving.');
  body.lat=Number(body.lat); body.lng=Number(body.lng);
  const item=await apiRequest('/api/stops'+(id?'/'+id:''),{ method:id?'PATCH':'POST',body });
  await refresh(); stopSelect.value=item.stopId; stopSelect.dispatchEvent(new Event('change')); showOrder(); message.textContent='Stop saved.';
}); });
for (const entity of ['route','stop']) document.getElementById('toggle-'+entity).addEventListener('click', () => action(async () => {
  const select=entity==='route'?routeSelect:stopSelect;
  const collection=entity==='route'?routes:stops, idKey=entity==='route'?'routeId':'stopId';
  const item=collection.find(value=>value[idKey]===select.value);
  if (!item) throw new Error('Choose an existing '+entity+'.');
  const status=item.status==='active'?'inactive':'active';
  if (!confirm(`${status==='active'?'Activate':'Deactivate'} this ${entity}?`)) return;
  await apiRequest('/api/'+entity+'s/'+encodeURIComponent(select.value),{ method:'PATCH',body:{status} });
  await refresh(); select.value=item[idKey]; select.dispatchEvent(new Event('change'));
  message.textContent=`${entity[0].toUpperCase()+entity.slice(1)} ${status==='active'?'activated':'deactivated'}.`;
}));
document.getElementById('add-stop').addEventListener('click', () => { if (ordered.length < 30) { ordered.push(''); showOrder(); } });
document.getElementById('save-order').addEventListener('click', () => action(async () => {
  if (!routeSelect.value) throw new Error('Save or choose a route first.');
  if (!ordered.length || ordered.some(id=>!id) || new Set(ordered).size !== ordered.length) throw new Error('Choose 1–30 distinct active stops.');
  await apiRequest('/api/routes/'+routeSelect.value+'/stops',{ method:'PUT',body:{ stops:ordered.map((stopId,i)=>({ stopId,order:i+1 })) } });
  await refresh(); routeSelect.dispatchEvent(new Event('change')); message.textContent='Stop order saved.';
}));
document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('#admin-content > section').forEach(panel => panel.hidden=panel.id!==button.dataset.tab);
  if (button.dataset.tab==='stops-panel') showStopMap(stops.find(s=>s.stopId===stopSelect.value));
}));
action(async () => {
  if (!sessionStorage.getItem('token')) { location.assign('login.html'); return; }
  const user = await apiRequest('/api/auth/me');
  if (user.role !== 'admin') throw new Error('Only administrators can manage routes and stops.');
  await refresh(); document.getElementById('admin-content').hidden=false; message.textContent='';
});
