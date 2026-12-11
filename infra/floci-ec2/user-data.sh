#!/bin/bash
# EC2 boot script (Amazon Linux 2023). Values in __CAPS__ are filled in by 2-compute-shehab.ps1.
# No secrets here: the app reads cbt/config from Secrets Manager with the instance role's
# temporary credentials, fetched from the instance metadata service (IMDSv2).
# On Floci an instance is a Docker container without systemd, so a small supervisor loop keeps
# the API running instead of a systemd unit. Boot log: /var/log/cbt-boot.log
set -uo pipefail
exec >> /var/log/cbt-boot.log 2>&1
REPO_URL="__REPO_URL__"; BRANCH="__BRANCH__"; REGION="__REGION__"; WEB_ORIGIN="__WEB_ORIGIN__"; LOG_GROUP="__LOG_GROUP__"
NODE=v22.12.0
log() { echo "CBT-BOOT $(date -u +%H:%M:%S) $*"; }; retry() { for n in 1 2 3 4 5; do "$@" && return 0; log "retry $n: $1 failed"; sleep 10; done; return 1; }

log "1/6 packages"
retry dnf install -y -q git nginx tar xz shadow-utils util-linux procps-ng findutils || log "dnf failed"
retry bash -c "curl -fsSL https://nodejs.org/dist/$NODE/node-$NODE-linux-x64.tar.xz | tar -xJ -C /opt"
ln -sf "/opt/node-$NODE-linux-x64/bin/node" /usr/local/bin/node
export PATH="/opt/node-$NODE-linux-x64/bin:$PATH"

log "2/6 app code ($BRANCH), production packages only, system user without a shell"
useradd --system --create-home --shell /sbin/nologin cbt || true
retry bash -c "rm -rf /opt/cbt && git clone -q --depth 1 --branch $BRANCH $REPO_URL /opt/cbt"
cd /opt/cbt/backend && retry npm ci --omit=dev --no-audit --no-fund
cd /opt/cbt/infra/floci-ec2 && npm install --omit=dev --no-audit --no-fund >/dev/null
mkdir -p /var/log/cbt
chown -R cbt:cbt /opt/cbt /var/log/cbt

log "3/6 settings (no secrets: only names and endpoints)"
# Floci gives each instance AWS_ENDPOINT_URL (its AWS API) and the metadata endpoint; on real AWS both are empty.
cat > /etc/cbt.env <<ENV
NODE_ENV=production
PORT=3000
HOST=127.0.0.1
TRUST_PROXY=1
AWS_REGION=$REGION
CONFIG_SECRET=cbt/config
CORS_ORIGINS=$WEB_ORIGIN
DYNAMODB_ENDPOINT=${AWS_ENDPOINT_URL:-none}
AWS_ENDPOINT_URL=${AWS_ENDPOINT_URL:-}
AWS_EC2_METADATA_SERVICE_ENDPOINT=${AWS_EC2_METADATA_SERVICE_ENDPOINT:-}
LOG_GROUP=$LOG_GROUP
ENV
sed -i '/=$/d' /etc/cbt.env
chmod 644 /etc/cbt.env

log "4/6 API (Node on 127.0.0.1:3000 as user cbt, restarted if it stops)"
cat > /usr/local/bin/cbt-api <<'SH'
#!/bin/bash
cd /opt/cbt/backend
while true; do
  runuser -u cbt -- bash -c 'set -a; . /etc/cbt.env; set +a; exec /usr/local/bin/node server.js' >> /var/log/cbt/api.log 2>&1
  echo "{\"level\":\"warn\",\"event\":\"API_RESTART\",\"timestamp\":\"$(date -u +%FT%TZ)\"}" >> /var/log/cbt/api.log
  sleep 2
done
SH
chmod 755 /usr/local/bin/cbt-api
nohup setsid /usr/local/bin/cbt-api >/dev/null 2>&1 &

log "5/6 nginx on port 80 (rate limits, real client IP, hides its version)"
cp /opt/cbt/infra/floci-ec2/nginx.conf /etc/nginx/nginx.conf
nginx -t && nginx

log "6/6 log shipper: API log -> CloudWatch Logs $LOG_GROUP (one stream per instance)"
cat > /usr/local/bin/cbt-logs <<'SH'
#!/bin/bash
cd /opt/cbt/infra/floci-ec2
while true; do
  runuser -u cbt -- bash -c 'set -a; . /etc/cbt.env; set +a; exec /usr/local/bin/node log-shipper.js' >> /var/log/cbt/shipper.log 2>&1
  sleep 5
done
SH
chmod 755 /usr/local/bin/cbt-logs
nohup setsid /usr/local/bin/cbt-logs >/dev/null 2>&1 &

for i in $(seq 1 30); do curl -s -o /dev/null http://127.0.0.1/api/health && break; sleep 2; done
log "DONE $(curl -s http://127.0.0.1/api/health)"
