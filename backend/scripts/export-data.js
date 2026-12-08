// Aya: backup. Scans every table to backups/<Table>-<YYYY-MM-DD-HHMM>.json (DynamoDB JSON). npm run backup
// backups/ is git-ignored: it holds user records and password hashes. Run it before the demo.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { DynamoDBClient, ScanCommand } = require('@aws-sdk/client-dynamodb');
const { T } = require('../db');

// The low-level client keeps the typed format ({"S": ...}) so import can write items back unchanged.
const client = new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1',
  ...(process.env.DYNAMODB_ENDPOINT ? { endpoint: process.env.DYNAMODB_ENDPOINT } : {}) });
const dir = path.resolve(__dirname, '../../backups');
const stamp = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '');

(async () => {
  fs.mkdirSync(dir, { recursive: true });
  for (const table of Object.values(T)) {
    const Items = []; let ExclusiveStartKey;
    try {
      do {
        const out = await client.send(new ScanCommand({ TableName: table, ExclusiveStartKey }));
        Items.push(...out.Items); ExclusiveStartKey = out.LastEvaluatedKey;
      } while (ExclusiveStartKey);
    } catch (e) {
      if (e.name === 'ResourceNotFoundException') { console.log('Skip (no table):', table); continue; }
      throw e;
    }
    const file = path.join(dir, `${table}-${stamp}.json`);
    fs.writeFileSync(file, JSON.stringify({ Items }));
    console.log(`Exported ${Items.length} items -> backups/${path.basename(file)}`);
  }
})().catch(e => { console.error(e.name + ': export failed.'); process.exitCode = 1; });
