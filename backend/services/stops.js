const { randomUUID } = require('crypto');
const { T } = require('../db');
const store = require('./store');
const getStopById = id => store.get(T.stops, { stopId: id });
const searchStops = q => store.search(T.stops, q.toLowerCase());
const create = data => store.create(T.stops, { ...data, stopId: randomUUID(), nameLower: data.name.toLowerCase(), status: 'active' }, 'stopId');
const update = (id, data) => store.update(T.stops, { stopId: id }, { ...data, ...(data.name ? { nameLower: data.name.toLowerCase() } : {}) });
module.exports = { getStopById, searchStops, create, update };
