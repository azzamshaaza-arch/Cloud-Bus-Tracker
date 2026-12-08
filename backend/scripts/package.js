const { spawnSync } = require('child_process');
const { rmSync } = require('fs');
const { resolve } = require('path');
process.chdir(resolve(__dirname, '..'));
rmSync('lambda.zip', { force: true });
// Explicit allow-list: neither .env nor tests can enter the archive.
const result = spawnSync('zip', ['-qr', 'lambda.zip', 'app.js','lambda.js','db.js','middleware','routes','controllers','services','package.json','package-lock.json','node_modules'], { stdio:'inherit' });
if (result.error) console.error('Install the zip command before packaging.');
process.exit(result.status ?? 1);
