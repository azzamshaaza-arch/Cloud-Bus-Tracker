// Aya: runtime configuration from Secrets Manager (cbt/config), read ONCE per cold start and cached.
// Lambda gets CONFIG_SECRET=cbt/config from infra/setup-floci.ps1; on your PC it is unset, so defaults are used.
// Lives in services/ because the Lambda zip only packages app.js, db.js and these folders.
const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');

const DEFAULTS = { announcementMaxDays: 30 };
let cached = null; // a Promise: requests arriving together on a cold start share ONE call

function getConfig() {
  if (!cached) cached = load();
  return cached;
}

async function load() {
  if (!process.env.CONFIG_SECRET) return DEFAULTS;
  try {
    const client = new SecretsManagerClient({ region: process.env.AWS_REGION || 'us-east-1',
      // Floci serves every service on one endpoint, the same one DynamoDB uses.
      ...(process.env.DYNAMODB_ENDPOINT ? { endpoint: process.env.DYNAMODB_ENDPOINT } : {}) });
    const out = await client.send(new GetSecretValueCommand({ SecretId: process.env.CONFIG_SECRET }));
    const values = JSON.parse(out.SecretString);
    // Only take the settings we know; other keys in the secret (e.g. SESSION_SECRET) are ignored, never logged.
    const max = Number(values.announcementMaxDays);
    return { ...DEFAULTS, ...(Number.isInteger(max) && max > 0 ? { announcementMaxDays: max } : {}) };
  } catch (e) {
    cached = null; // do not cache a failure: the next request tries again
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', event: 'CONFIG_FALLBACK', action: e.name }));
    return DEFAULTS;
  }
}

module.exports = { getConfig };
