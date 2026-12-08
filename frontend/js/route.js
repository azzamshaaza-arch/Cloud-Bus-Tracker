(async () => {
  try {
    const id = new URLSearchParams(location.search).get('id');
    if (!id || !/^[A-Za-z0-9-]{1,40}$/.test(id)) throw new Error('Choose a valid route from the routes page.');
    const route = await apiRequest('/api/routes/' + encodeURIComponent(id));
    document.getElementById('title').textContent = route.name;
    document.getElementById('description').textContent = route.description;
    const list = document.getElementById('stops');
    route.stops.forEach(stop => { const li = document.createElement('li'); li.value = stop.order; li.textContent = stop.name; list.append(li); });
    if (!route.stops.length) document.getElementById('message').textContent = 'This route has no active stops yet.';
    showStopsMap('map',route.stops,true);
  } catch(e) { document.getElementById('message').textContent = e.message; }
})();
