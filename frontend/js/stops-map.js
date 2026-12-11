// Shared with Favorites: stop objects have stopId, name, lat and lng.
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
  if (drawLine && positions.length > 1) L.polyline(positions, { color:'#116e61' }).addTo(map);
  if (positions.length === 1) map.setView(positions[0],16); else map.fitBounds(L.latLngBounds(positions),{ padding:[30,30] });
  return map;
};
