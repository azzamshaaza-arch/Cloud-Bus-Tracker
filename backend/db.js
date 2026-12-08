const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
const db = DynamoDBDocumentClient.from(new DynamoDBClient({
  region: process.env.AWS_REGION || 'us-east-1',
  ...(process.env.DYNAMODB_ENDPOINT ? { endpoint: process.env.DYNAMODB_ENDPOINT } : {})
}), { marshallOptions: { removeUndefinedValues: true } });
const T = Object.fromEntries(['users', 'sessions', 'loginAttempts', 'routes', 'stops', 'auditLog'].map(key =>
  [key, process.env[`TABLE_${key.replace(/[A-Z]/g, c => '_' + c).toUpperCase()}`] || 'Cbt' + key[0].toUpperCase() + key.slice(1)]));
module.exports = { db, T };
