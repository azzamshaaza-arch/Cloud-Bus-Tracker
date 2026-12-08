// Aya: restore one table from an export file. npm run restore -- ../backups/CbtRoutes-2026-12-08-1030.json
// Items with the same key are overwritten; other items are left alone (BatchWrite PutRequest, 25 per call).
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { DynamoDBClient, BatchWriteItemCommand } = require('@aws-sdk/client-dynamodb');

const client = new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1',
  ...(process.env.DYNAMODB_ENDPOINT ? { endpoint: process.env.DYNAMODB_ENDPOINT } : {}) });

(async () => {
  const file = process.argv[2];
  if (!file) throw new Error('Give the backup file, e.g. npm run restore -- ../backups/CbtRoutes-2026-12-08-1030.json');
  // Table name = file name up to the date: CbtRoutes-2026-12-08-1030.json -> CbtRoutes
  const table = process.argv[3] || path.basename(file).replace(/-\d{4}-\d{2}-\d{2}.*$/, '');
  const items = JSON.parse(fs.readFileSync(file, 'utf8')).Items || [];
  for (let i = 0; i < items.length; i += 25) {
    let pending = items.slice(i, i + 25).map(Item => ({ PutRequest: { Item } }));
    for (let attempt = 0; pending.length; attempt++) {
      if (attempt === 5) throw new Error('DynamoDB kept returning unprocessed items');
      const out = await client.send(new BatchWriteItemCommand({ RequestItems: { [table]: pending } }));
      pending = out.UnprocessedItems?.[table] || [];
    }
  }
  console.log(`Restored ${items.length} items -> ${table}`);
})().catch(e => { console.error('Restore failed:', e.message); process.exitCode = 1; });
