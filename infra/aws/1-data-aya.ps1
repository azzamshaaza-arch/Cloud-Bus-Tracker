# Aya: data layer on real AWS - DynamoDB tables, point-in-time recovery, Secrets Manager, seed data.
# Run from the repo root:  .\infra\aws\1-data-aya.ps1
. "$PSScriptRoot\config.ps1"

Step "DynamoDB tables (on-demand, TTL on sessions and login attempts)"
Push-Location (Join-Path $Root "backend")
npm run setup:shehab
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Shehab's tables failed" }
npm run setup:aya
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Aya's tables failed" }
Pop-Location
aws dynamodb list-tables --query "TableNames[?starts_with(@, 'Cbt')]" --output table

Step "Point-in-time recovery (restore any table to any second of the last 35 days)"
$Tables = aws dynamodb list-tables --query "TableNames[?starts_with(@, 'Cbt')]" --output text
foreach ($t in ($Tables -split "\s+" | Where-Object { $_ })) {
  aws dynamodb update-continuous-backups --table-name $t --point-in-time-recovery-specification PointInTimeRecoveryEnabled=true 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) { Ok "PITR on $t" } else { Write-Host "PITR not allowed for $t in this account; on-demand backups are used instead (npm run backup)" -ForegroundColor Yellow }
}

Step "Secrets Manager: cbt/config (generated here, never in the repo)"
aws secretsmanager describe-secret --secret-id cbt/config 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
  $b = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  $tmp = Join-Path $env:TEMP "cbt-secret.json"
  [IO.File]::WriteAllText($tmp, "{`"SESSION_SECRET`":`"$([Convert]::ToBase64String($b))`",`"APP_NAME`":`"campus-bus-tracker`",`"announcementMaxDays`":30}")
  aws secretsmanager create-secret --name cbt/config --description "Campus Bus Tracker app config" --secret-string "file://$tmp" | Out-Null
  Remove-Item $tmp
  Ok "secret cbt/config created"
} else { Ok "secret cbt/config exists" }
aws secretsmanager describe-secret --secret-id cbt/config --query "{Name:Name,ARN:ARN,Created:CreatedDate}" --output table

Step "Seed data (admin from backend\.env, then demo routes, stops and timetables)"
Push-Location (Join-Path $Root "backend")
npm run seed:admin
npm run seed:demo
Pop-Location
foreach ($t in "CbtRoutes", "CbtStops", "CbtTimetables", "CbtDepartures") {
  $n = aws dynamodb scan --table-name $t --select COUNT --query Count --output text
  Write-Host ("{0,-16} {1} items" -f $t, $n)
}
Ok "Data layer ready. Next: Shehab runs .\infra\aws\2-compute-shehab.ps1"
