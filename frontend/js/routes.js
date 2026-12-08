const results = document.getElementById('routes');
let requestNumber = 0;
async function loadRoutes(q = '') {
  const current = ++requestNumber;
  const message = document.getElementById('message'); message.textContent = 'Loading routes…';
  try {
    const routes = await apiRequest('/api/routes?q=' + encodeURIComponent(q));
    if (current !== requestNumber) return;
    results.replaceChildren(); message.textContent = routes.length ? '' : 'No routes match your search.';
    for (const route of routes) {
      const row = document.createElement('tr'), name = document.createElement('td'), description = document.createElement('td'), count = document.createElement('td');
      const link = document.createElement('a'); link.href = 'route.html?id=' + encodeURIComponent(route.routeId); link.textContent = route.name;
      name.append(link); description.textContent = route.description; count.textContent = route.stops.length;
      row.append(name,description,count); results.append(row);
    }
  } catch(e) { if (current === requestNumber) message.textContent = e.message; }
}
document.getElementById('search').addEventListener('submit', event => { event.preventDefault(); loadRoutes(document.getElementById('q').value); });
loadRoutes();
