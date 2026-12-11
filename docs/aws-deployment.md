# Campus Bus Tracker on real AWS (re-demo)

The app now runs on real AWS (AWS Academy Learner Lab, `us-east-1`), not only on Floci.
The external services (OpenStreetMap map tiles) run **on top of** this AWS infrastructure. They do not replace any of it.

```
Browser ──HTTP──> S3 static website (cbt-web-<account>)        frontend only, public read
   │
   └──HTTP──> Application Load Balancer cbt-alb  (cbt-alb-sg: port 80 from the internet)
                 │  health check GET /api/health every 15 s
                 ├──> EC2 #1 (AZ a) ┐  Auto Scaling group cbt-asg: min 2, max 3,
                 └──> EC2 #2 (AZ b) ┘  scales at 50% CPU, replaces unhealthy instances
                       Nginx :80 -> Node/Express 127.0.0.1:3000 (systemd, user "cbt")
                       cbt-app-sg: port 80 from the load balancer only, no SSH
                       IAM instance profile (no access keys on the server)
                         ├──> DynamoDB  Cbt* tables (on-demand, TTL, point-in-time recovery)
                         ├──> Secrets Manager  cbt/config
                         └──> CloudWatch Logs /cbt/api (CloudWatch agent) -> metric filters
                              -> 6 alarms + dashboard cbt-overview
```

## Who built and deploys what

| Member | AWS layer (deploys and demos it) | Script | App service |
|---|---|---|---|
| **Aya** | Data: DynamoDB tables, TTL, point-in-time recovery, backups, Secrets Manager `cbt/config`, seed data | `infra/aws/1-data-aya.ps1` | Service 2: timetables, departures, announcements |
| **Shehab** | Compute and network: security groups, IAM for EC2, launch template, EC2 boot script (Nginx, systemd), load balancer, auto scaling | `infra/aws/2-compute-shehab.ps1`, `infra/aws/user-data.sh` | Service 1: routes, stops; login and roles |
| **Shaza** | Web and operations: S3 website, CloudWatch agent logs, metric filters, alarms, dashboard, live checks, load test, cleanup | `infra/aws/3-web-monitoring-shaza.ps1`, `4-check.ps1`, `9-cleanup.ps1` | Service 3: favorites; security monitor; request logging |

## One-time setup (each member, on their own laptop)

1. Open AWS Academy, go to **Learner Lab**, click **Start Lab** and wait for the green dot.
2. Click **AWS Details**, then next to *AWS CLI* click **Show**, and copy the 3 lines.
3. Open `%USERPROFILE%\.aws\credentials` in Notepad and paste them under a new heading `[cbt-aws]`, replacing `[default]`. Save.
   These credentials expire when the lab session ends (4 hours). Repeat steps 1 to 3 after every **Start Lab**.
4. `backend\.env` must have `ADMIN_EMAIL` and `ADMIN_PASSWORD` (10 or more characters). This file is never committed.

All three use **the same Learner Lab account**: one member (the deployer) runs the scripts, or each member runs their own script from their laptop with the same credentials.

## Deploy (in order, from the repo root, in PowerShell)

```powershell
.\infra\aws\1-data-aya.ps1            # Aya    ~2 min
.\infra\aws\2-compute-shehab.ps1      # Shehab ~6 min (waits for 2 healthy EC2)
.\infra\aws\3-web-monitoring-shaza.ps1 # Shaza  ~1 min, prints the website URL
.\infra\aws\4-check.ps1               # anyone: live PASS/FAIL checks
```

EC2 downloads the code from the **main** branch of the public GitHub repo on first boot, so merge to `main` first.
After pushing new code to `main`, run `2-compute-shehab.ps1` again. It starts an *instance refresh* that replaces the servers one at a time, with no downtime.

## After the lab session restarts

Learner Lab stops the EC2 instances when the session ends. Click **Start Lab**, copy the new credentials (steps 1 to 3), wait about 5 minutes, then run `.\infra\aws\4-check.ps1`.
If targets are still unhealthy, run `.\infra\aws\2-compute-shehab.ps1` again.

## Security controls on AWS

| Control | Where |
|---|---|
| Only the load balancer is public; EC2 accepts port 80 from the load balancer's security group only, and there is no SSH | `cbt-alb-sg`, `cbt-app-sg` |
| No access keys on servers; EC2 uses an IAM instance profile (least-privilege policy `infra/iam/cbt-api-policy.json` for own accounts) | launch template |
| IMDSv2 required (blocks SSRF theft of instance credentials) and an encrypted EBS disk | launch template |
| Node listens on 127.0.0.1 only and runs as user `cbt` with no shell, under systemd `ProtectSystem=strict` and `NoNewPrivileges` | `user-data.sh` |
| The real client IP comes from Nginx `X-Real-IP` (trusts the load balancer only inside the VPC); X-Forwarded-For from clients is ignored | `user-data.sh`, `middleware/clientIp.js` |
| The load balancer drops invalid headers; Nginx hides its version | `2-compute-shehab.ps1`, `user-data.sh` |
| The session secret is generated at deploy time, stored in Secrets Manager and never in Git | `1-data-aya.ps1` |
| The S3 bucket exposes only frontend files, read-only, encrypted; listing is denied | `3-web-monitoring-shaza.ps1` |
| CORS allows only the S3 website origin; CSP `connect-src` allows only the load balancer | EC2 env, `*.html` |
| Alarms: failed logins, brute force, app 5xx, load balancer 5xx, unhealthy hosts, high CPU | `3-web-monitoring-shaza.ps1` |

## Demo (each person shows their layer, about 2 minutes each)

**Aya**
1. DynamoDB console: the `Cbt*` tables, on-demand capacity, and the TTL on `CbtSessions`.
2. Backups tab: point-in-time recovery on.
3. Secrets Manager: `cbt/config`. Do not reveal the value. Explain that EC2 reads it through its IAM role.
4. Website: the timetables page and next departures, served from DynamoDB.

**Shehab**
1. EC2 console: 2 instances in 2 Availability Zones, created by `cbt-asg`.
2. Security groups: the app group accepts traffic from the load balancer only. Show that `curl http://<EC2 public IP>` times out.
3. Load balancer: target group with 2 healthy targets.
4. **Failure demo:** terminate one instance. The site keeps working through the other one, and the auto scaling group launches a replacement (target status `initial`, then `healthy`).
5. Website: log in as a student and get a 403 on admin pages; as admin, create a route.

**Shaza**
1. S3 bucket: static website hosting and the public-read policy for the frontend only.
2. CloudWatch Logs `/cbt/api`: one stream per EC2 instance, with `REQUEST` lines.
3. Run `tests\brute-force-demo.ps1` against `$ApiUrl` (6 wrong logins, then 429). Show the `cbt-brute-force` alarm going to ALARM, and the Security page.
4. Dashboard `cbt-overview`: requests, response time, healthy hosts and security events.
5. `.\infra\aws\4-check.ps1`: all PASS.

## Cost

Learner Lab credit covers this: 2 × t3.micro plus the load balancer cost about $0.05 per hour, and DynamoDB, S3, Secrets Manager and CloudWatch cost cents.
Run `.\infra\aws\9-cleanup.ps1` after grading.
