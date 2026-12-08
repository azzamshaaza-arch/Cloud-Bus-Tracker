require('dotenv').config();
const { randomUUID } = require('crypto');
const { PutCommand } = require('@aws-sdk/lib-dynamodb');
const { db,T } = require('../db');
const { hashPassword } = require('../services/auth');
const { credentials } = require('../controllers/auth');
(async () => {
  const data = credentials({ body:{ name:process.env.ADMIN_NAME || 'Campus Administrator', email:process.env.ADMIN_EMAIL, password:process.env.ADMIN_PASSWORD } }, true);
  const item = { userId:randomUUID(),name:data.name,email:data.email,role:'admin',passwordHash:await hashPassword(data.password) };
  await db.send(new PutCommand({ TableName:T.users,Item:item,ConditionExpression:'attribute_not_exists(email)' }));
  console.log('Admin created. Existing accounts are never overwritten.');
})().catch(e => { console.error(e.name + ': admin seed failed. Check local ADMIN_* values or whether the email already exists.'); process.exitCode=1; });
