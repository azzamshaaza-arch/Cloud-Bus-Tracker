# Security test evidence

**Live run:** 11 December 2026, 4:46 PM (Africa/Cairo), against the deployed EC2 version through the load balancer (`API_URL=http://localhost:8088`): 2 EC2 instances behind `cbt-alb`, Auto Scaling group `cbt-asg`, DynamoDB, Secrets Manager `cbt/config`, CloudWatch `/cbt/ec2`.
**Result:** 16 tests, **0 failed**. 11 passed fully and 5 passed their automated part, with screenshot evidence listed below. Screenshot: `evidence/security-tests-live.png`.

How to rerun (PowerShell, repo root):

```powershell
$env:AWS_PROFILE="floci"; $env:AWS_ENDPOINT_URL="http://localhost:4566"; $env:API_URL="http://localhost:8088"
node tests\security-tests.js
```

The suite logs in as admin from the git-ignored `backend/.env` without printing it, creates disposable student accounts, and never prints tokens. Test 8 runs last because it triggers the login lock: logins from the same IP are refused for 15 minutes afterwards, so never run it right before a demo.

| # | Test (owner) | Request | Expected | Live result (HTTP) |
| --- | --- | --- | --- | --- |
| 1 | Unauthenticated access (Shaza) | `GET /api/favorites` without a token | 401 | **PASS** [401] |
| 2 | Unauthorized role (Shehab) | Student `POST /api/routes` | 403 | **PASS** [403] |
| 3 | Unauthorized role (Aya) | Student `POST /api/announcements` | 403 | **PASS** [403] |
| 4 | Ownership / object access (Shaza) | Student A saves a favorite; student B lists and deletes it | B cannot see it; delete 404; A keeps it | **PASS** [201, 200, 404, 200] |
| 5 | Invalid input (all) | Empty body, 20 kB body, `text/plain`, NoSQL-style id, latitude 500, invalid timetable | 400 / 413 / 415 / 400 / 400 / 400 | **PASS** [400, 413, 415, 400, 400, 400] |
| 6 | Injection (Shehab) | `GET /api/routes?q=' OR 1=1 --` and a 51-character query | 200 empty list / 400 | **PASS** [200, 400] |
| 7 | Stored XSS (Shehab) | Admin creates a route named `<script>alert(1)</script>Route` | Tags removed; pages use CSP `script-src 'self'` | **PASS** (automated) [201]; screenshot of the page CSP in the browser pending |
| 8 | Brute force (Shaza) | 8 wrong passwords | 401 × 5, then 429 | **PASS** (automated) [401 ×5, 429 ×3]; Security Monitor screenshot pending |
| 9 | Unknown routes and methods (Shehab) | `DELETE /api/users`, `GET /admin`, `TRACE /api/routes` | 404 / 405, never 200 | **PASS** [404, 404, 405] |
| 10 | Logout and session expiry (Shehab) | Logout, then `GET /api/auth/me` with the old token | 204, then 401 | **PASS** (logout) [201, 200, 204, 401]; expiry relies on the CbtSessions TTL |
| 11 | CORS (Shaza) | Preflight from `http://evil.example` | No `Access-Control-Allow-Origin` | **PASS** |
| 12 | Secret exposure review (all) | Scan of tracked files and the full Git history for keys, tokens and `.env` files | Nothing found | **PASS** (automated); GitHub secret-scanning screenshot pending |
| 13 | Sensitive data in logs (Shaza) | Search `/cbt/ec2` for this run's test password and for `Bearer ` | 0 matches | **PASS**: 755 REQUEST lines reviewed, 0 passwords, 0 bearer tokens |
| 14 | Mass assignment (Shehab) | Register with `"role":"admin"` | Account is still `student` | **PASS** [200] |
| 15 | Least privilege (Shehab, Aya) | `infra/iam/cbt-api-policy.json` and the deployed role `cbt-ec2-role` | No `*` resources; audit log cannot be deleted | **PASS** (policy file); the deployed role was also checked by `4-check.ps1`. Floci does not enforce IAM, so the policy is verified by inspection |
| 16 | Security headers (Shehab, Shaza) | `GET /api/routes` and the page sources | nosniff, `DENY`, CSP; no `X-Powered-By` | **PASS** [200] |

Deployment checks (`infra/floci-ec2/4-check.ps1`, same day): **18 passed, 0 failed**. They cover IMDSv2, the encrypted disk, the security group accepting only the load balancer with no SSH, a private encrypted backup bucket, no backend or `.env` in the website bucket, and the secret value never being printed.

### Screenshots still to add

- 7: create a route named `<b>Test</b>` as admin and show that the route page displays it as plain text.
- 8: after the run, the Security Monitor page with the failed logins, plus the `cbt-failed-logins` alarm.
- 12: GitHub, then Security, then Secret scanning: no alerts.

## Found and fixed

- Deployment packaged only the starter entry points → include db, middleware, routes, controllers and services in both packaging paths.
- Existing gateway setup exposed only health → add explicit Service 1/auth routes and OPTIONS on redeploy.
- Public starter had no authentication or validation → add database-backed sessions, role guards, bounded JSON validation and safe error responses.
- Route name checks alone would race → add conditional transactional name reservations and version checks. Imported legacy records must use the same reservation scheme for full concurrency protection.

## Secret review scope

`tests/secret-review.py` scans tracked/untracked nonignored source and all local Git history for common credential formats without printing matches. It checks the Lambda archive for environment files when present. Heuristic scanning is not proof that arbitrary passwords or tokens are absent. Review `git log -p --all` privately for password/secret/token assignments, GitHub secret scanning and push protection, the personal proof-of-work repo, S3 object listings, and 404 responses for /cbt-web/.env and /cbt-web/backend/. Never paste credential matches into evidence. No personal repository or GitHub security settings were changed by this implementation.
