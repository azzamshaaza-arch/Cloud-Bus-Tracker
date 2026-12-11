# Recovery and resilience (Aya)

The brief asks how data and configuration are restored after **accidental deletion**, **misconfiguration** or **compromise**.
Each drill below was run for real on Floci. Fill in the _Result_ lines and put the screenshots in `evidence/`.

Run the drills from `backend/` with Floci running and `DYNAMODB_ENDPOINT=http://localhost:4566` in `backend/.env`.

## 1. Configuration: everything is code

All infrastructure is created by scripts in `infra/` (tables, seed, secret, IAM, Lambda, API Gateway, S3), so a lost or broken
environment is rebuilt, not repaired by hand.

| Step | Command |
|---|---|
| Stop Floci and delete its data | `docker compose -f infra/floci/docker-compose.yml down -v` |
| Start Floci again | `docker compose -f infra/floci/docker-compose.yml up -d` |
| Rebuild everything and time it (PowerShell) | `Measure-Command { .\infra\setup-floci.ps1 }` |
| Data | `cd backend; npm run seed:admin; npm run seed:demo` |
| Prove it works | open http://localhost:4566/cbt-web/index.html, `bash tests/s2-api-tests.sh` |

_Result:_ rebuilt in ____ seconds. Evidence: `evidence/recovery-rebuild.png`

## 2. Data backup

```bash
npm run backup       # -> backups/<Table>-<YYYY-MM-DD-HHMM>.json, one file per table
```

`scripts/export-data.js` follows `LastEvaluatedKey`, so the file holds every item, in DynamoDB JSON.
`backups/` is in `.gitignore` because it contains user records and password hashes. **Run it before the demo.**

_Result:_ ___ files, CbtDepartures ___ items. Evidence: `evidence/recovery-export.png`

## 3. Accidental deletion (drill)

1. Admin page → Routes → delete **Route B** (or: `aws dynamodb delete-item --table-name CbtRoutes --key '{"routeId":{"S":"RT-2"}}'`).
2. Show it is gone: timetables page no longer lists Route B. Screenshot **before / after**.
3. Restore:
   ```bash
   npm run restore -- ../backups/CbtRoutes-<stamp>.json
   ```
   `scripts/import-data.js` writes the items back with **BatchWriteItem** (25 per call, retrying unprocessed items).
   Items with the same key are overwritten, every other item is left as it is.
4. Show Route B is back, then check the audit log for who deleted it.

An admin deleting a **timetable** is the same: `npm run restore` on `CbtTimetables` **and** `CbtDepartures`
(deleting a timetable also deletes its departures).

_Result:_ Route B restored in ___ seconds. Evidence: `evidence/recovery-delete-before.png`, `recovery-delete-after.png`

## 4. On real AWS (explain only)

* **Point-in-time recovery (PITR)** on each table: restore to any second in the last 35 days into a new table.
* **On-demand backups**: `aws dynamodb create-backup --table-name CbtRoutes --backup-name test`.
  Tried on Floci: _supported / not supported_ (screenshot or note).
* AWS Backup can schedule these and copy them to another account/Region.

## 5. Compromise

If an admin password or a token leaks, or the secret values are exposed:

1. **Rotate the configuration secret**: `aws secretsmanager put-secret-value --secret-id cbt/config --secret-string file://new-config.json` (file kept outside the repo).
2. **Log everyone out**: delete every item in `CbtSessions` (tokens are only stored as SHA-256 hashes, so a leaked
   table copy cannot be replayed, but deleting forces a fresh login).
   ```bash
   aws dynamodb scan --table-name CbtSessions --projection-expression tokenHash --output text --query 'Items[].tokenHash.S' \
     | tr '\t' '\n' | while read h; do [ -n "$h" ] && aws dynamodb delete-item --table-name CbtSessions --key "{\"tokenHash\":{\"S\":\"$h\"}}"; done
   ```
3. **Reset the admin password** (Shehab's `seed:admin` never overwrites, so update the user item or create a new admin and remove the old one).
4. **Redeploy** a known-good version with `.\infra\setup-floci.ps1` from a clean checkout of `main`.
5. **Investigate**: CloudWatch Logs (`FORBIDDEN_ROLE`, `LOGIN_FAILED`, `TIMETABLE_DELETED`, `ANNOUNCEMENT_PUBLISHED`) and the
   append-only audit table show what the attacker changed; restore those tables from the last clean export.

_Result:_ sessions deleted: ___; old token now gets 401. Evidence: `evidence/recovery-compromise.png`

## Limitations

* Exports are manual and kept on one laptop. Improvement: scheduled export to a versioned S3 bucket, or PITR on AWS.
* Import overwrites by key but does not remove items created after the backup.
* Restoring `CbtUsers` from an old export also brings back old password hashes: after a compromise, reset passwords after restoring.
