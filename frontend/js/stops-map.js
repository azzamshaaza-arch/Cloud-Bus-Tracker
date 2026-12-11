// Shared with Favorites: stop objects have stopId, name, lat and lng.
const ROAD_ROUTER = 'https://router.project-osrm.org/route/v1/driving/';

// Asks the public OSRM router for the road path through the stops in order.
// Only stop coordinates are sent (no user data, no token, no referrer).
async function fetchRoadPath(positions) {
  const coords = positions.map(p => p[1].toFixed(6) + ',' + p[0].toFixed(6)).join(';');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(ROAD_ROUTER + coords + '?overview=full&geometries=geojson', { signal: controller.signal, referrerPolicy: 'no-referrer', credentials: 'omit' });
    if (!res.ok) return null;
    const data = await res.json();
    const line = data && data.code === 'Ok' && data.routes && data.routes[0] && data.routes[0].geometry;
    if (!line || !Array.isArray(line.coordinates) || line.coordinates.length < 2) return null;
    return line.coordinates.filter(c => Number.isFinite(c[0]) && Number.isFinite(c[1])).map(c => [c[1], c[0]]);
  } catch { return null; } finally { clearTimeout(timer); }
}

window.showStopsMap = function(elementId, stops, drawLine = false) {
  const element = document.getElementById(elementId);
  if (element._map) { element._map.remove(); element._map = null; }
  const points = stops.filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lng));
  if (!points.length) { element.textContent = 'No active stops to show on the map.'; return null; }
  element.replaceChildren();
  if (!window.L) { element.textContent = 'Map library unavailable. Stops are listed above.'; return null; }
  const map = L.map(elementId); element._map = map;
  const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom:19, referrerPolicy:'strict-origin-when-cross-origin', attribution:'© OpenStreetMap contributors' }).addTo(map);
  tiles.on('tileerror', () => { document.getElementById('map-message')?.replaceChildren(document.createTextNode('Map tiles unavailable. The stop list is still available.')); });
  const positions = points.map(s => [s.lat,s.lng]);
  points.forEach(s => { const label = document.createElement('span'); label.textContent = s.name; L.marker([s.lat,s.lng]).addTo(map).bindPopup(label); });
  if (positions.length === 1) map.setView(positions[0],16); else map.fitBounds(L.latLngBounds(positions),{ padding:[30,30] });
  if (drawLine && positions.length > 1) {
    const note = document.getElementById('map-note');
    fetchRoadPath(positions).then(path => {
      if (element._map !== map) return;
      if (path) {
        L.polyline(path, { color:'#116e61', weight:5, opacity:0.85 }).addTo(map);
        map.fitBounds(L.latLngBounds(path.concat(positions)),{ padding:[30,30] });
        note?.replaceChildren(document.createTextNode('The line follows the roads between the stops, in order.'));
      } else {
        L.polyline(positions, { color:'#116e61', dashArray:'6 8' }).addTo(map);
        note?.replaceChildren(document.createTextNode('Road routing is unavailable right now, so the dashed line joins the stops in order.'));
      }
    });
  }
  return map;
};
