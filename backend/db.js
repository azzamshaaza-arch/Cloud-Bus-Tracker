const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, QueryCommand, ScanCommand, BatchGetCommand, BatchWriteCommand } = require('@aws-sdk/lib-dynamodb');
// Floci on your PC: DYNAMODB_ENDPOINT=http://localhost:4566. Real AWS (EC2, or the infra/aws scripts):
// unset, or 'none' (PowerShell cannot set an empty variable, and 'none' stops .env from pointing at Floci).
function awsClientOptions() {
  const endpoint = process.env.DYNAMODB_ENDPOINT;
  return { region: process.env.AWS_REGION || 'us-east-1', ...(endpoint && endpoint !== 'none' ? { endpoint } : {}) };
}
const db = DynamoDBDocumentClient.from(new DynamoDBClient(awsClientOptions()), { marshallOptions: { removeUndefinedValues: true } });
const T = Object.fromEntries(['users', 'sessions', 'loginAttempts', 'routes', 'stops', 'auditLog',
  'timetables', 'departures', 'announcements', 'favorites'].map(key =>
  [key, process.env[`TABLE_${key.replace(/[A-Z]/g, c => '_' + c).toUpperCase()}`] || 'Cbt' + key[0].toUpperCase() + key.slice(1)]));

// Aya: helpers for Service 2. DynamoDB returns at most 1 MB per Query/Scan, so we follow LastEvaluatedKey.
async function queryAll(params) {
  const items = []; let ExclusiveStartKey;
  do {
    const out = await db.send(new QueryCommand({ ...params, ExclusiveStartKey }));
    items.push(...(out.Items || [])); ExclusiveStartKey = out.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}
async function scanAll(params) {
  const items = []; let ExclusiveStartKey;
  do {
    const out = await db.send(new ScanCommand({ ...params, ExclusiveStartKey }));
    items.push(...(out.Items || [])); ExclusiveStartKey = out.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}
// BatchGet by id -> { id: item }. Max 100 keys per call; keys DynamoDB hands back unprocessed are retried.
async function batchGetByIds(table, keyName, ids) {
  const result = {}, unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 100) {
    let keys = unique.slice(i, i + 100).map(id => ({ [keyName]: id }));
    for (let attempt = 0; keys.length; attempt++) {
      if (attempt === 5) throw new Error(`BatchGet on ${table} kept returning unprocessed keys`);
      const out = await db.send(new BatchGetCommand({ RequestItems: { [table]: { Keys: keys } } }));
      for (const item of out.Responses?.[table] || []) result[item[keyName]] = item;
      keys = out.UnprocessedKeys?.[table]?.Keys || [];
    }
  }
  return result;
}
// BatchWrite PutRequest / DeleteRequest items, 25 per call (DynamoDB limit), retrying unprocessed ones.
async function batchWriteAll(table, requests) {
  for (let i = 0; i < requests.length; i += 25) {
    let pending = requests.slice(i, i + 25);
    for (let attempt = 0; pending.length; attempt++) {
      if (attempt === 5) throw new Error(`BatchWrite on ${table} kept returning unprocessed items`);
      const out = await db.send(new BatchWriteCommand({ RequestItems: { [table]: pending } }));
      pending = out.UnprocessedItems?.[table] || [];
    }
  }
}
module.exports = { db, T, awsClientOptions, queryAll, scanAll, batchGetByIds, batchWriteAll };
