(async () => {
  try {
    const id = new URLSearchParams(location.search).get('id');
    if (!id || !/^[A-Za-z0-9-]{1,40}$/.test(id)) throw new Error('Choose a valid route from the routes page.');
    const route = await apiRequest('/api/routes/' + encodeURIComponent(id));
    document.getElementById('title').textContent = route.name;
    document.getElementById('description').textContent = route.description;
    const list = document.getElementById('stops');
    route.stops.forEach(stop => { const li = document.createElement('li'); li.value = stop.order; li.textContent = stop.name; if (sessionStorage.getItem('token')) li.append(saveButton(stop)); list.append(li); });
    if (!route.stops.length) document.getElementById('message').textContent = 'This route has no active stops yet.';
    showStopsMap('map',route.stops,true);
  } catch(e) { document.getElementById('message').textContent = e.message; }
})();

// Shaza (Service 3): "Save to favorites" next to each stop for logged-in users.
function saveButton(stop) {
  const button = document.createElement('button'); button.type = 'button'; button.className = 'small save-stop'; button.textContent = '☆ Save';
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await apiRequest('/api/favorites', { method:'POST', body:{ stopId: stop.stopId } }); button.textContent = 'Saved ✓'; }
    catch(e) {
      if (e.status === 409) button.textContent = 'Saved ✓';
      else { button.disabled = false; document.getElementById('message').textContent = e.status === 404 ? 'This stop is no longer available.' : e.message; }
    }
  });
  return button;
}
