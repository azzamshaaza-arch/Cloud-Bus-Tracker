# EC2 deployment on Floci (re-demo)

The project brief asks for core infrastructure such as **EC2, S3 and Secrets Manager**. Our first version ran the API on Lambda
behind API Gateway. This version runs it on **EC2 servers behind a load balancer in an Auto Scaling group**, on Floci.
Floci runs every EC2 instance as a real Docker container and its load balancer really forwards traffic to them,
so the same scripts and boot script work on AWS with only the endpoint removed.
External services (OpenStreetMap tiles) sit on top of this infrastructure and replace none of it.

```
Browser ──> S3 website  cbt-site  (frontend only, public read, AES-256)        http://localhost:4566/cbt-site/index.html
   │
   └──> Application Load Balancer cbt-alb, listener :8088  (cbt-alb-sg: 8088 from anywhere)   http://localhost:8088
           │ health check GET /api/health every 10 s
           ├──> EC2 #1 (AZ a) ┐  Auto Scaling group cbt-asg: min 2, max 3, CPU target 50 %,
           └──> EC2 #2 (AZ b) ┘  replaces unhealthy instances; launch template cbt-lt
                 Amazon Linux 2023, t3.micro, IMDSv2 required, encrypted disk
                 cbt-app-sg: port 80 from the load balancer group only, no SSH
                 Nginx :80 (rate limits, real client IP) -> Node API 127.0.0.1:3000 as user cbt
                 IAM role cbt-ec2-role (instance profile, least privilege, no keys on the server)
                   ├──> DynamoDB Cbt* tables (on-demand, TTL, point-in-time recovery)
                   ├──> Secrets Manager cbt/config
                   └──> CloudWatch Logs /cbt/ec2 (one stream per instance) -> 4 metric filters
                        -> 6 alarms -> SNS cbt-alerts, dashboard cbt-overview
S3 cbt-backups: private, encrypted, versioned table backups
```

## Who built and demos what

| Member | Infrastructure | Script | App service |
|---|---|---|---|
| **Aya** | DynamoDB tables, TTL, point-in-time recovery, Secrets Manager `cbt/config`, seed data, encrypted versioned S3 backups | `infra/floci-ec2/1-data-aya.ps1` | Service 2: timetables, departures, announcements |
| **Shehab** | Security groups, IAM role + instance profile (least privilege), launch template, EC2 boot script (Nginx, Node), load balancer, Auto Scaling | `infra/floci-ec2/2-compute-shehab.ps1`, `user-data.sh`, `nginx.conf` | Service 1: routes, stops; login and roles |
| **Shaza** | S3 website, CloudWatch log shipping, metric filters, alarms, SNS, dashboard, live checks, cleanup | `infra/floci-ec2/3-web-monitoring-shaza.ps1`, `log-shipper.js`, `4-check.ps1`, `9-cleanup.ps1` | Service 3: favorites; security monitor; request logging |

## Run it (PowerShell, from the repo root)

```powershell
docker compose -f infra/floci/docker-compose.yml up -d   # once: publishes the load balancer port 8088
.\infra\floci-ec2\1-data-aya.ps1                          # Aya    ~1 min
.\infra\floci-ec2\2-compute-shehab.ps1                    # Shehab ~5-8 min (waits for 2 healthy EC2)
.\infra\floci-ec2\3-web-monitoring-shaza.ps1              # Shaza  ~1 min
.\infra\floci-ec2\4-check.ps1                             # anyone: PASS/FAIL checks
```

The EC2 instances download the code from GitHub (`$Branch` in `config.ps1`) when they boot, so push first.
New code: push, then run `2-compute-shehab.ps1` again (instance refresh replaces the servers one at a time).
A server's boot log: `docker ps` (find the instance container), then `docker exec <container> tail -50 /var/log/cbt-boot.log`.

## Security controls

| Control | Where |
|---|---|
| Only the load balancer is public; EC2 accepts port 80 only from the load balancer's security group; no SSH | `cbt-alb-sg`, `cbt-app-sg` |
| No access keys on servers: IAM role through an instance profile, temporary credentials from IMDSv2 (required, hop limit 1) | launch template |
| Least-privilege role: named tables and actions only, our secret, our log group (`infra/iam/cbt-api-policy.json`) | `2-compute-shehab.ps1` |
| Encrypted EBS disk | launch template |
| Node listens on 127.0.0.1 only and runs as user `cbt` without a shell | `user-data.sh` |
| Nginx rate limits (10 req/s, 10 logins/min) on top of the app's lockout after 5 failed logins; hides its version | `nginx.conf` |
| Client IP: X-Forwarded-For trusted only from private addresses (the load balancer), passed as X-Real-IP | `nginx.conf`, `middleware/clientIp.js` |
| Load balancer drops invalid headers | `2-compute-shehab.ps1` |
| Session secret generated at deploy time, stored in Secrets Manager, never in Git or logs | `1-data-aya.ps1` |
| Website bucket exposes only frontend files; backup bucket fully private, encrypted, versioned | scripts 1 and 3 |
| CORS only for the website origin; CSP `connect-src` lists the API origins | EC2 env, `*.html` |
| Failed logins, lockouts, 403s, 5xx -> metric filters -> alarms -> SNS | `3-web-monitoring-shaza.ps1` |

## Demo (each member shows their own layer, about 3 minutes each)

**Aya:** Floci console (`http://localhost:4566/_floci/ui`): DynamoDB tables and TTL; Secrets Manager `cbt/config` (do not reveal the value);
S3 `cbt-backups` with a backup folder; explain that EC2 reads the secret through its IAM role. Website: timetables and next departures.

**Shehab:** EC2: two `cbt-api` instances in two zones; launch template (IMDSv2 required, encrypted disk, instance profile);
security groups; IAM role policy; load balancer and target group with 2 healthy targets.
**Failure demo:** terminate one instance; the site keeps working and Auto Scaling launches a replacement.
Website: student gets 403 on admin pages; admin creates a route.

**Shaza:** S3 website bucket; CloudWatch log group `/cbt/ec2` with one stream per instance (REQUEST lines with the client IP);
a few wrong passwords -> Security Monitor page and the `cbt-failed-logins` / `cbt-brute-force` metrics and alarms; dashboard; `4-check.ps1` all PASS.

## Clean up

`.\infra\floci-ec2\9-cleanup.ps1` removes the EC2 version (servers, load balancer, IAM role, website bucket, its alarms and logs).
It keeps the tables, the secret and the Lambda version.
