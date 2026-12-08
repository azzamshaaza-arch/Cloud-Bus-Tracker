# Security test evidence

Date: 8 December 2026 (Africa/Cairo). Local results use the test harness; deployed actual status codes and screenshots remain pending. No row below claims a successful integrated security run.

Run `bash tests/security-tests.sh` against your own Floci API. Set ADMIN_TOKEN, TEST_STOP_ID, INVALID_TIMETABLE_JSON and EXPIRED_TOKEN locally for their dependent tests. Tokens must never be committed. The suite uses curl, reports HTTP statuses and marks missing/manual evidence SKIP. Exit codes: 0 complete pass, 1 failure, 2 incomplete evidence. Test 8 runs last because it rate-limits the caller IP. It leaves randomly named student accounts in the test database; only explicitly created favorites are removed and routes are soft-deactivated.

| # | Request or test | Expected | Local status and remaining work | Live actual / evidence |
| --- | --- | --- | --- | --- |
| 1 | Unauthenticated favorites | 401 AUTH_REQUIRED | Shaza integration required | Pending |
| 2 | Student route writes | 403 FORBIDDEN | Covered locally | Pending |
| 3 | Student announcement writes | 403 | Aya integration required | Pending |
| 4 | Favorite ownership | B gets no A data; delete 404 | Shaza integration and TEST_STOP_ID | Pending |
| 5 | Invalid input | 400 / 413 / 415 | S1 covered locally; INVALID_TIMETABLE_JSON for S2 | Pending |
| 6 | Injection | 200 empty / 400 | Covered locally | Pending |
| 7 | Stored XSS | Tags removed; text rendering and CSP | S1 covered; browser/announcement evidence pending | Pending |
| 8 | Brute force | 6th failed attempt 429 | Covered locally; logs/monitor pending | Pending |
| 9 | Gateway allow-list | Gateway 404, no invocation | Deployment required | Pending |
| 10 | Expiry and logout | 401 after expiry/logout | Covered locally; EXPIRED_TOKEN for live expiry | Pending |
| 11 | CORS | No ACAO for evil origin | Covered locally | Pending |
| 12 | Secret exposure | No exposed credentials/env files | Local heuristic scan only | Pending |
| 13 | Sensitive logs | No credentials in CloudWatch | CloudWatch review required | Pending |
| 14 | Mass assignment | role remains student | Covered locally | Pending |
| 15 | IAM | Exact scoped resources; append-only audit | Local policy only; deployed review pending | Pending |
| 16 | Headers | nosniff, DENY, CSP; no x-powered-by | API covered locally; deployed page check pending | Pending |

## Found and fixed

- Deployment packaged only the starter entry points → include db, middleware, routes, controllers and services in both packaging paths.
- Existing gateway setup exposed only health → add explicit Service 1/auth routes and OPTIONS on redeploy.
- Public starter had no authentication or validation → add database-backed sessions, role guards, bounded JSON validation and safe error responses.
- Route name checks alone would race → add conditional transactional name reservations and version checks. Imported legacy records must use the same reservation scheme for full concurrency protection.

## Secret review scope

`tests/secret-review.py` scans tracked/untracked nonignored source and all local Git history for common credential formats without printing matches. It checks the Lambda archive for environment files when present. Heuristic scanning is not proof that arbitrary passwords or tokens are absent. Review `git log -p --all` privately for password/secret/token assignments, GitHub secret scanning and push protection, the personal proof-of-work repo, S3 object listings, and 404 responses for /cbt-web/.env and /cbt-web/backend/. Never paste credential matches into evidence. No personal repository or GitHub security settings were changed by this implementation.
