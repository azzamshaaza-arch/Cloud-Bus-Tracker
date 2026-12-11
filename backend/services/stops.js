const { randomUUID } = require('crypto');
const { ScanCommand } = require('@aws-sdk/lib-dynamodb');
const { db, T } = require('../db');
const store = require('./store');
const getStopById = id => store.get(T.stops, { stopId: id });
const searchStops = q => store.search(T.stops, q.toLowerCase());
async function listManaged() {
  const items = [];
  let cursor;
  do {
    const result = await db.send(new ScanCommand({ TableName: T.stops, ConsistentRead: true, ExclusiveStartKey: cursor }));
    items.push(...(result.Items || []).filter(item => item.stopId && item.name));
    cursor = result.LastEvaluatedKey;
  } while (cursor);
  return items.sort((a, b) => a.name.localeCompare(b.name));
}
const create = data => store.create(T.stops, { ...data, stopId: randomUUID(), nameLower: data.name.toLowerCase(), status: 'active' }, 'stopId');
const update = (id, data) => store.update(T.stops, { stopId: id }, { ...data, ...(data.name ? { nameLower: data.name.toLowerCase() } : {}) });
module.exports = { getStopById, searchStops, listManaged, create, update };
