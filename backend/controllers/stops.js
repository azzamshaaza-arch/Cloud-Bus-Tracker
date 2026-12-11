const service = require('../services/stops');
const v = require('../middleware/validate');
const { audit } = require('../middleware/audit');
function fields(req, partial = false) {
  const b = v.body(req), data = {};
  v.assert(Object.keys(b).some(k => !['name','lat','lng', ...(partial ? ['status'] : [])].includes(k)) ? 'Unknown stop field.' : null);
  if (!partial || b.name !== undefined) data.name = v.text(b.name,'name',2,80);
  for (const [key, min, max] of [['lat',-90,90],['lng',-180,180]]) {
    if (!partial || b[key] !== undefined) { v.assert(v.checkNumber(b[key],key,min,max)); data[key] = b[key]; }
  }
  if (b.status !== undefined) { v.assert(v.checkEnum(b.status,'status',['active','inactive'])); data.status = b.status; }
  v.assert(!Object.keys(data).length ? 'At least one field is required.' : null); return data;
}
function id(req) { v.assert(v.checkId(req.params.id)); return req.params.id; }
exports.list = async (req,res) => res.json(await service.searchStops(v.query(req)));
exports.create = async (req,res) => { const item = await service.create(fields(req)); await audit(req,'STOP_CREATED',item.stopId); res.status(201).json(item); };
exports.update = async (req,res) => {
  const data = fields(req,true), item = await service.update(id(req), data);
  const event = data.status === 'active' ? 'STOP_ACTIVATED' : data.status === 'inactive' ? 'STOP_DEACTIVATED' : 'STOP_UPDATED';
  await audit(req, event, item.stopId);
  res.json(item);
};
exports.remove = async (req,res) => { const stopId = id(req); await service.update(stopId,{ status:'inactive' }); await audit(req,'STOP_DEACTIVATED',stopId); res.status(204).end(); };
