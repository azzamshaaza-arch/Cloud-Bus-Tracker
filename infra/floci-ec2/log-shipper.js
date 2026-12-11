// Shaza: ships /var/log/cbt/api.log to CloudWatch Logs, one stream per EC2 instance.
// Does the CloudWatch agent's job on Floci, whose instances have no systemd. Credentials come from
// the instance role through IMDSv2 (the SDK's default chain), never from keys on disk.
const fs = require('fs');
const { CloudWatchLogsClient, CreateLogGroupCommand, CreateLogStreamCommand, PutLogEventsCommand } = require('@aws-sdk/client-cloudwatch-logs');

const FILE = '/var/log/cbt/api.log';
const group = process.env.LOG_GROUP || '/cbt/ec2';
const client = new CloudWatchLogsClient({ region: process.env.AWS_REGION || 'us-east-1' });

async function instanceId() {
  const base = process.env.AWS_EC2_METADATA_SERVICE_ENDPOINT || 'http://169.254.169.254';
  try {
    const token = await (await fetch(new URL('/latest/api/token', base), { method: 'PUT', headers: { 'X-aws-ec2-metadata-token-ttl-seconds': '300' } })).text();
    const id = await (await fetch(new URL('/latest/meta-data/instance-id', base), { headers: { 'X-aws-ec2-metadata-token': token } })).text();
    if (/^i-[0-9a-f]+$/.test(id.trim())) return id.trim();
  } catch {}
  return require('os').hostname();
}

async function ignoreExists(p) { try { await p; } catch (e) { if (e.name !== 'ResourceAlreadyExistsException') throw e; } }

(async () => {
  const stream = await instanceId();
  await ignoreExists(client.send(new CreateLogGroupCommand({ logGroupName: group })));
  await ignoreExists(client.send(new CreateLogStreamCommand({ logGroupName: group, logStreamName: stream })));
  console.log(`shipping ${FILE} -> ${group}/${stream}`);
  let offset = 0, rest = '';
  for (;;) {
    try {
      const size = fs.existsSync(FILE) ? fs.statSync(FILE).size : 0;
      if (size < offset) offset = 0; // file was truncated
      if (size > offset) {
        const fd = fs.openSync(FILE, 'r');
        const buf = Buffer.alloc(Math.min(size - offset, 512 * 1024));
        fs.readSync(fd, buf, 0, buf.length, offset); fs.closeSync(fd);
        offset += buf.length;
        const lines = (rest + buf.toString('utf8')).split('\n'); rest = lines.pop();
        const events = lines.filter(l => l.trim()).map(message => ({ timestamp: Date.now(), message }));
        for (let i = 0; i < events.length; i += 500) {
          await client.send(new PutLogEventsCommand({ logGroupName: group, logStreamName: stream, logEvents: events.slice(i, i + 500) }));
        }
      }
    } catch (e) { console.error(new Date().toISOString(), 'ship failed:', e.name); }
    await new Promise(r => setTimeout(r, 3000));
  }
})().catch(e => { console.error('shipper stopped:', e.name, e.message); process.exit(1); });
