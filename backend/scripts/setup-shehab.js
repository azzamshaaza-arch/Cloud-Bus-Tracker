require('dotenv').config();
const { CreateTableCommand, DescribeTableCommand, UpdateTimeToLiveCommand, waitUntilTableExists } = require('@aws-sdk/client-dynamodb');
const { db, T } = require('../db');
// Additive bootstrap for Shehab's tables; coordinate this schema with Aya.
(async () => {
  for (const [table, pk, sk, ttl] of [[T.users,'email'],[T.sessions,'tokenHash',null,'expiresAt'],[T.loginAttempts,'subject','at','expiresAt'],[T.routes,'routeId'],[T.stops,'stopId'],[T.auditLog,'day','at']]) {
    try { await db.send(new DescribeTableCommand({ TableName:table })); }
    catch(e) {
      if (e.name !== 'ResourceNotFoundException') throw e;
      await db.send(new CreateTableCommand({ TableName:table, BillingMode:'PAY_PER_REQUEST',
        KeySchema:[{ AttributeName:pk,KeyType:'HASH' }, ...(sk ? [{ AttributeName:sk,KeyType:'RANGE' }] : [])],
        AttributeDefinitions:[pk,...(sk ? [sk] : [])].map(AttributeName => ({ AttributeName,AttributeType:'S' })) }));
      await waitUntilTableExists({ client:db,maxWaitTime:60 },{ TableName:table });
    }
    if (ttl) {
      try { await db.send(new UpdateTimeToLiveCommand({ TableName:table, TimeToLiveSpecification:{ Enabled:true,AttributeName:ttl } })); }
      catch(e) { if (e.name !== 'ValidationException' || !/already enabled/i.test(e.message)) throw e; }
    }
    console.log('Ready:',table);
  }
})().catch(e => { console.error(e.name + ': table setup failed. Check endpoint, credentials and schema.'); process.exitCode=1; });
