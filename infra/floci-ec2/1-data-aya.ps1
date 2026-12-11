# Aya: data layer - DynamoDB tables (TTL, point-in-time recovery), Secrets Manager, seed data,
# and backups to a private, encrypted, versioned S3 bucket.
# Run from the repo root:  .\infra\floci-ec2\1-data-aya.ps1
. "$PSScriptRoot\config.ps1"

Step "DynamoDB tables (on-demand, TTL on sessions and login attempts)"
Push-Location (Join-Path $Root "backend")
npm run setup:shehab
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Shehab's tables failed" }
npm run setup:aya
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Aya's tables failed" }
Pop-Location
$Tables = aws dynamodb list-tables --query "TableNames[?starts_with(@, 'Cbt')]" --output text
foreach ($t in ($Tables -split "\s+" | Where-Object { $_ })) {
  aws dynamodb update-continuous-backups --table-name $t --point-in-time-recovery-specification PointInTimeRecoveryEnabled=true 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) { Ok "$t (point-in-time recovery on)" } else { Ok "$t" }
}

Step "Secrets Manager: cbt/config (generated here, never in the repo)"
aws secretsmanager describe-secret --secret-id cbt/config 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
  $b = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  $f = Save-File "cbt-secret.json" "{`"SESSION_SECRET`":`"$([Convert]::ToBase64String($b))`",`"APP_NAME`":`"campus-bus-tracker`",`"announcementMaxDays`":30}"
  aws secretsmanager create-secret --name cbt/config --description "Campus Bus Tracker app config" --secret-string "file://$f" | Out-Null
  Remove-Item $f
  Ok "secret cbt/config created"
} else { Ok "secret cbt/config exists" }
aws secretsmanager describe-secret --secret-id cbt/config --query "{Name:Name,ARN:ARN}" --output table

Step "Seed data (admin from backend\.env, then demo routes, stops and timetables)"
Push-Location (Join-Path $Root "backend")
npm run seed:admin
npm run seed:demo
Pop-Location
foreach ($t in "CbtUsers", "CbtRoutes", "CbtStops", "CbtTimetables", "CbtDepartures") {
  $n = aws dynamodb scan --table-name $t --select COUNT --query Count --output text
  Write-Host ("{0,-16} {1} items" -f $t, $n)
}

Step "S3 backup bucket: private, encrypted, versioned, old backups expire after 30 days"
aws s3api head-bucket --bucket $BackupBucket 2>$null
if ($LASTEXITCODE -ne 0) { aws s3api create-bucket --bucket $BackupBucket | Out-Null; Ok "bucket $BackupBucket created" }
aws s3api put-public-access-block --bucket $BackupBucket --public-access-block-configuration "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true"
$f = Save-File "cbt-enc.json" '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
aws s3api put-bucket-encryption --bucket $BackupBucket --server-side-encryption-configuration "file://$f"; Remove-Item $f
aws s3api put-bucket-versioning --bucket $BackupBucket --versioning-configuration Status=Enabled
$f = Save-File "cbt-life.json" '{"Rules":[{"ID":"expire-old-backups","Status":"Enabled","Filter":{"Prefix":""},"Expiration":{"Days":30},"NoncurrentVersionExpiration":{"NoncurrentDays":30}}]}'
aws s3api put-bucket-lifecycle-configuration --bucket $BackupBucket --lifecycle-configuration "file://$f" 2>$null | Out-Null; Remove-Item $f

Step "Backup now: export every table and upload it to S3"
Push-Location (Join-Path $Root "backend")
npm run backup
Pop-Location
$Stamp = Get-Date -Format "yyyy-MM-dd-HHmm"
aws s3 cp (Join-Path $Root "backups") "s3://$BackupBucket/$Stamp/" --recursive --sse AES256 --only-show-errors
if ($LASTEXITCODE -eq 0) { Ok "backup uploaded to s3://$BackupBucket/$Stamp/" }
aws s3 ls "s3://$BackupBucket/$Stamp/"
Ok "Data layer ready. Next: Shehab runs .\infra\floci-ec2\2-compute-shehab.ps1"
