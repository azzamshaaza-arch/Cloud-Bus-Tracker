const service = require('../services/routes');
const v = require('../middleware/validate');
const { audit } = require('../middleware/audit');
function fields(req, partial = false) {
  const b = v.body(req), data = {};
  v.assert(Object.keys(b).some(k => !['name', 'description', ...(partial ? ['status'] : [])].includes(k)) ? 'Unknown route field.' : null);
  if (!partial || b.name !== undefined) data.name = v.text(b.name, 'name', 3, 80);
  if (b.description !== undefined) data.description = v.text(b.description, 'description', 0, 500);
  else if (!partial) data.description = '';
  if (b.status !== undefined) { v.assert(v.checkEnum(b.status, 'status', ['active','inactive'])); data.status = b.status; }
  v.assert(!Object.keys(data).length ? 'At least one field is required.' : null); return data;
}
function id(req) { v.assert(v.checkId(req.params.id)); return req.params.id; }
exports.list = async (req,res) => res.json(await service.searchRoutes(v.query(req)));
exports.detail = async (req,res) => res.json(await service.detail(id(req)));
exports.create = async (req,res) => { const item = await service.create(fields(req)); await audit(req, 'ROUTE_CREATED', item.routeId); res.status(201).json(item); };
exports.update = async (req,res) => {
  const data = fields(req,true), item = await service.update(id(req), data);
  const event = data.status === 'active' ? 'ROUTE_ACTIVATED' : data.status === 'inactive' ? 'ROUTE_DEACTIVATED' : 'ROUTE_UPDATED';
  await audit(req, event, item.routeId);
  res.json(item);
};
exports.remove = async (req,res) => { const routeId = id(req); await service.update(routeId, { status:'inactive' }); await audit(req,'ROUTE_DEACTIVATED',routeId); res.status(204).end(); };
exports.setStops = async (req,res) => {
  const routeId = id(req), b = v.body(req), stops = b.stops;
  v.assert(Object.keys(b).some(k => k !== 'stops') ? 'Unknown field.' : null);
  v.assert(!Array.isArray(stops) || stops.length < 1 || stops.length > 30 ? 'Provide 1 to 30 stops.' : null);
  for (const s of stops) {
    v.assert(!s || typeof s !== 'object' || Object.keys(s).some(k => !['stopId','order'].includes(k)) ? 'Invalid stop entry.' : null);
    v.assert(v.checkId(s.stopId)); v.assert(!Number.isSafeInteger(s.order) || s.order < 1 ? 'Order must be a positive integer.' : null);
  }
  v.assert(new Set(stops.map(s=>s.order)).size !== stops.length || new Set(stops.map(s=>s.stopId)).size !== stops.length ? 'Stop IDs and orders must be unique.' : null);
  const item = await service.setStops(routeId, stops); await audit(req,'ROUTE_STOPS_UPDATED',routeId); res.json(item);
};
