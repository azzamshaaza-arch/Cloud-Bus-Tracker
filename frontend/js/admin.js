const message = document.getElementById('message');
const routeSelect = document.getElementById('route-select'), stopSelect = document.getElementById('stop-select');
const routeForm = document.getElementById('route-form'), stopForm = document.getElementById('stop-form');
let routes = [], stops = [], ordered = [];
let busy = false;
async function action(fn) {
  if (busy) return;
  busy = true; document.querySelectorAll('#admin-content button').forEach(b => b.disabled = true);
  try { await fn(); } catch(e) { message.textContent = e.message; }
  finally { busy = false; document.querySelectorAll('#admin-content button').forEach(b => b.disabled = false); }
}
function options(select, items, key, placeholder) {
  const current = select.value; select.replaceChildren(new Option(placeholder,''));
  items.forEach(item => select.add(new Option(item.name,item[key]))); select.value = current;
}
async function refresh() {
  [routes,stops] = await Promise.all([apiRequest('/api/routes'), apiRequest('/api/stops')]);
  options(routeSelect,routes,'routeId','New route'); options(stopSelect,stops,'stopId','New stop');
}
function showOrder() {
  const list = document.getElementById('ordered-stops'); list.replaceChildren();
  ordered.forEach((id,i) => {
    const row = document.createElement('div'); row.className = 'stop-row';
    const select = document.createElement('select'); select.setAttribute('aria-label','Stop '+(i+1)); select.add(new Option('Choose a stop',''));
    stops.forEach(s => select.add(new Option(s.name,s.stopId))); select.value = id;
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
  if (item) { routeForm.elements.name.value=item.name; routeForm.elements.description.value=item.description; }
  ordered = item ? [...item.stops].sort((a,b)=>a.order-b.order).map(s=>s.stopId) : []; showOrder();
});
stopSelect.addEventListener('change', () => {
  const item = stops.find(s => s.stopId === stopSelect.value); stopForm.reset();
  if (item) for (const key of ['name','lat','lng']) stopForm.elements[key].value=item[key];
});
routeForm.addEventListener('submit', e => { e.preventDefault(); action(async () => {
  const id=routeSelect.value, body=Object.fromEntries(new FormData(routeForm));
  const item=await apiRequest('/api/routes'+(id?'/'+id:''),{ method:id?'PATCH':'POST',body });
  await refresh(); routeSelect.value=item.routeId; message.textContent='Route saved.';
}); });
stopForm.addEventListener('submit', e => { e.preventDefault(); action(async () => {
  const id=stopSelect.value, body=Object.fromEntries(new FormData(stopForm)); body.lat=Number(body.lat); body.lng=Number(body.lng);
  const item=await apiRequest('/api/stops'+(id?'/'+id:''),{ method:id?'PATCH':'POST',body });
  await refresh(); stopSelect.value=item.stopId; showOrder(); message.textContent='Stop saved.';
}); });
for (const entity of ['route','stop']) document.getElementById('deactivate-'+entity).addEventListener('click', () => action(async () => {
  const select=entity==='route'?routeSelect:stopSelect;
  if (!select.value) throw new Error('Choose an existing '+entity+'.');
  if (!confirm('Deactivate this '+entity+'? It will disappear from public lists.')) return;
  await apiRequest('/api/'+entity+'s/'+select.value,{ method:'DELETE' });
  await refresh(); select.value=''; select.dispatchEvent(new Event('change')); message.textContent='Deactivated.';
}));
document.getElementById('add-stop').addEventListener('click', () => { if (ordered.length < 30) { ordered.push(''); showOrder(); } });
document.getElementById('save-order').addEventListener('click', () => action(async () => {
  if (!routeSelect.value) throw new Error('Save or choose a route first.');
  if (!ordered.length || ordered.some(id=>!id) || new Set(ordered).size !== ordered.length) throw new Error('Choose 1–30 distinct active stops.');
  await apiRequest('/api/routes/'+routeSelect.value+'/stops',{ method:'PUT',body:{ stops:ordered.map((stopId,i)=>({ stopId,order:i+1 })) } });
  await refresh(); message.textContent='Stop order saved.';
}));
document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('#admin-content > section').forEach(panel => panel.hidden=panel.id!==button.dataset.tab);
}));
action(async () => {
  if (!sessionStorage.getItem('token')) { location.assign('login.html'); return; }
  const user = await apiRequest('/api/auth/me');
  if (user.role !== 'admin') throw new Error('Only administrators can manage routes and stops.');
  await refresh(); document.getElementById('admin-content').hidden=false; message.textContent='';
});
