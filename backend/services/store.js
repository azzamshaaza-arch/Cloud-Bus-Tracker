const { ScanCommand, GetCommand, UpdateCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { db } = require('../db');
const { ApiError } = require('../middleware/errors');
async function search(table, q) {
  let items = [], cursor;
  do {
    const result = await db.send(new ScanCommand({ TableName: table,
      FilterExpression: '#status = :active AND contains(nameLower, :q)',
      ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':active': 'active', ':q': q }, ExclusiveStartKey: cursor }));
    items.push(...(result.Items || [])); cursor = result.LastEvaluatedKey;
  } while (cursor);
  return items.sort((a, b) => a.name.localeCompare(b.name));
}
async function get(table, key) { return (await db.send(new GetCommand({ TableName: table, Key: key, ConsistentRead: true }))).Item || null; }
async function update(table, key, data) {
  const names = { '#pk': Object.keys(key)[0] }, values = {};
  const parts = Object.entries(data).map(([k, value], i) => { names['#f'+i] = k; values[':v'+i] = value; return '#f'+i+' = :v'+i; });
  try {
    return (await db.send(new UpdateCommand({ TableName: table, Key: key, UpdateExpression: 'SET ' + parts.join(', '),
      ConditionExpression: 'attribute_exists(#pk)', ExpressionAttributeNames: names, ExpressionAttributeValues: values, ReturnValues: 'ALL_NEW' }))).Attributes;
  } catch(e) { if (e.name === 'ConditionalCheckFailedException') throw new ApiError(404, 'NOT_FOUND', 'Item not found.'); throw e; }
}
async function create(table, item, key) { await db.send(new PutCommand({ TableName: table, Item: item, ConditionExpression: 'attribute_not_exists(#pk)', ExpressionAttributeNames: { '#pk': key } })); return item; }
module.exports = { search, get, update, create };
