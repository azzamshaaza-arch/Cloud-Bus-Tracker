#!/bin/bash
# EC2 boot script (Amazon Linux 2023). Values in __CAPS__ are filled in by 2-compute-shehab.ps1.
# No secrets here: the instance reads cbt/config from Secrets Manager through its IAM role.
set -euxo pipefail
REPO_URL="__REPO_URL__"; BRANCH="__BRANCH__"; REGION="__REGION__"; WEB_ORIGIN="__WEB_ORIGIN__"; VPC_CIDR="__VPC_CIDR__"
NODE=v22.12.0

dnf install -y git nginx amazon-cloudwatch-agent tar xz
curl -fsSL "https://nodejs.org/dist/$NODE/node-$NODE-linux-x64.tar.xz" | tar -xJ -C /opt
export PATH="/opt/node-$NODE-linux-x64/bin:$PATH"
ln -sf "/opt/node-$NODE-linux-x64/bin/node" /usr/local/bin/node

# App: a system user with no shell, production packages only.
useradd --system --create-home --shell /sbin/nologin cbt || true
rm -rf /opt/cbt && git clone --depth 1 --branch "$BRANCH" "$REPO_URL" /opt/cbt
cd /opt/cbt/backend && npm ci --omit=dev --no-audit --no-fund
chown -R cbt:cbt /opt/cbt
mkdir -p /var/log/cbt && chown cbt:cbt /var/log/cbt

cat > /etc/systemd/system/cbt-api.service <<UNIT
[Unit]
Description=Campus Bus Tracker API
After=network-online.target
[Service]
User=cbt
WorkingDirectory=/opt/cbt/backend
Environment=NODE_ENV=production PORT=3000 HOST=127.0.0.1 TRUST_PROXY=1 AWS_REGION=$REGION CONFIG_SECRET=cbt/config CORS_ORIGINS=$WEB_ORIGIN
ExecStart=/usr/local/bin/node server.js
Restart=always
StandardOutput=append:/var/log/cbt/api.log
StandardError=append:/var/log/cbt/api.log
NoNewPrivileges=true
ProtectSystem=strict
PrivateTmp=true
ReadWritePaths=/var/log/cbt
[Install]
WantedBy=multi-user.target
UNIT

# Nginx: the only thing listening on port 80. It takes the client IP from the load balancer
# (trusted only inside our VPC) and passes it as X-Real-IP, overwriting anything the client sent.
cat > /etc/nginx/nginx.conf <<NGX
user nginx;
worker_processes auto;
error_log /var/log/nginx/error.log;
pid /run/nginx.pid;
events { worker_connections 1024; }
http {
  server_tokens off;
  access_log /var/log/nginx/access.log;
  server {
    listen 80 default_server;
    client_max_body_size 64k;
    set_real_ip_from $VPC_CIDR;
    real_ip_header X-Forwarded-For;
    real_ip_recursive on;
    location / {
      proxy_pass http://127.0.0.1:3000;
      proxy_set_header Host \$host;
      proxy_set_header X-Real-IP \$remote_addr;
      proxy_set_header X-Forwarded-For "";
    }
  }
}
NGX

# CloudWatch agent: ship the app's JSON log lines to the /cbt/api log group, one stream per instance.
cat > /opt/aws/amazon-cloudwatch-agent/etc/cbt.json <<'CW'
{ "logs": { "logs_collected": { "files": { "collect_list": [
  { "file_path": "/var/log/cbt/api.log", "log_group_name": "/cbt/api", "log_stream_name": "{instance_id}", "retention_in_days": 14 }
] } } } }
CW
/opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -s -c file:/opt/aws/amazon-cloudwatch-agent/etc/cbt.json

systemctl daemon-reload
systemctl enable --now cbt-api
nginx -t && systemctl enable --now nginx
