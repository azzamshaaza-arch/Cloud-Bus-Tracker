# Campus Bus Tracker - full Floci setup (run from the repo root, Floci must be running)
# Usage:  .\infra\setup-floci.ps1
# Safe to re-run: every step skips what already exists.
# Never put real secrets in this file. The session secret is generated at run time.

$ErrorActionPreference = "Continue"
# Make sure aws is found even in a fresh PowerShell window
$env:Path = [Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [Environment]::GetEnvironmentVariable("Path","User") + ";C:\Program Files\Amazon\AWSCLIV2"
if (-not (Get-Command aws -ErrorAction SilentlyContinue)) { Write-Host "aws CLI not found - install it or open a new terminal" -ForegroundColor Red; exit 1 }
$env:AWS_PROFILE = "floci"
$Account = "000000000000"
$Region  = "us-east-1"

function Step($t) { Write-Host "`n=== $t ===" -ForegroundColor Cyan }

# 1. IAM role + least-privilege policy
Step "IAM"
aws iam create-role --role-name cbt-api-role --assume-role-policy-document file://infra/iam/trust-policy.json 2>$null | Out-Null
aws iam create-policy --policy-name cbt-api-access --policy-document file://infra/iam/cbt-api-policy.json 2>$null | Out-Null
aws iam attach-role-policy --role-name cbt-api-role --policy-arn "arn:aws:iam::${Account}:policy/cbt-api-access"
# Apply revised permissions to existing deployments as well as new ones.
$PolicyArn = "arn:aws:iam::${Account}:policy/cbt-api-access"
$DefaultVersion = aws iam get-policy --policy-arn $PolicyArn --query "Policy.DefaultVersionId" --output text
$DeployedDocument = aws iam get-policy-version --policy-arn $PolicyArn --version-id $DefaultVersion --query "PolicyVersion.Document" --output json
$DesiredDocument = Get-Content infra/iam/cbt-api-policy.json -Raw
if (($DeployedDocument | ConvertFrom-Json | ConvertTo-Json -Depth 30 -Compress) -ne ($DesiredDocument | ConvertFrom-Json | ConvertTo-Json -Depth 30 -Compress)) {
  $Versions = (aws iam list-policy-versions --policy-arn $PolicyArn | ConvertFrom-Json).Versions
  if ($Versions.Count -ge 5) {
    $Oldest = $Versions | Where-Object { -not $_.IsDefaultVersion } | Sort-Object CreateDate | Select-Object -First 1
    aws iam delete-policy-version --policy-arn $PolicyArn --version-id $Oldest.VersionId
  }
  aws iam create-policy-version --policy-arn $PolicyArn --policy-document file://infra/iam/cbt-api-policy.json --set-as-default | Out-Null
}
aws iam list-attached-role-policies --role-name cbt-api-role --output table

# 2. Secrets Manager (value generated here, never saved in the repo)
Step "Secrets Manager"
aws secretsmanager describe-secret --secret-id cbt/config 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
  $b = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  $s = [Convert]::ToBase64String($b)
  $tmp = "$env:TEMP\cbt-secret.json"
  [IO.File]::WriteAllText($tmp, "{`"SESSION_SECRET`":`"$s`",`"APP_NAME`":`"campus-bus-tracker`"}")
  aws secretsmanager create-secret --name cbt/config --description "Campus Bus Tracker app config" --secret-string "file://$tmp" | Out-Null
  Remove-Item $tmp
  Write-Host "secret created"
} else { Write-Host "secret exists" }

# Shehab's additive table bootstrap (Aya can merge this into her full data setup).
Step "Routes, stops and authentication tables"
Push-Location backend
$env:DYNAMODB_ENDPOINT = "http://localhost:4566"
node scripts/setup-shehab.js
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Table setup failed" }
# Aya: Service 2 + favorites tables
node scripts/setup-aya.js
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Table setup failed" }
Pop-Location

# 3. Lambda (zip + create or update code)
Step "Lambda"
# Shaza: build the zip in a clean folder with production packages only (no jsdom / supertest / test files):
# smaller package, faster cold start, and no test code in the deployed function.
$Build = Join-Path $env:TEMP "cbt-lambda-build"
if (Test-Path $Build) { Remove-Item $Build -Recurse -Force }
New-Item -ItemType Directory $Build | Out-Null
Push-Location backend
Copy-Item app.js, lambda.js, db.js, package.json, package-lock.json $Build
Copy-Item middleware, routes, controllers, services $Build -Recurse
if (Test-Path lambda.zip) { Remove-Item lambda.zip }
Pop-Location
Push-Location $Build
npm ci --omit=dev --no-audit --no-fund --silent
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "npm ci failed (internet needed the first time)" }
tar -a -cf "$PWD\lambda.zip" app.js lambda.js db.js middleware routes controllers services package.json package-lock.json node_modules
Pop-Location
Move-Item (Join-Path $Build "lambda.zip") backend\lambda.zip -Force
Remove-Item $Build -Recurse -Force
Write-Host ("lambda.zip: {0:N1} MB (production packages only)" -f ((Get-Item backend\lambda.zip).Length / 1MB))
aws lambda get-function --function-name cbt-api 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
  aws lambda create-function --function-name cbt-api --runtime nodejs24.x --handler lambda.handler `
    --role "arn:aws:iam::${Account}:role/cbt-api-role" --zip-file fileb://backend/lambda.zip --timeout 10 `
    --environment "Variables={CORS_ORIGINS=http://localhost:4566,NODE_ENV=production,DYNAMODB_ENDPOINT=http://floci:4566}" | Out-Null
} else {
  aws lambda update-function-code --function-name cbt-api --zip-file fileb://backend/lambda.zip | Out-Null
}
aws lambda wait function-active-v2 --function-name cbt-api
aws lambda wait function-updated-v2 --function-name cbt-api
# Preserve any other Lambda configuration supplied by the deployment owner.
$FunctionConfig = aws lambda get-function-configuration --function-name cbt-api | ConvertFrom-Json
$Variables = @{}
if ($FunctionConfig.Environment.Variables) {
  $FunctionConfig.Environment.Variables.PSObject.Properties | ForEach-Object { $Variables[$_.Name] = $_.Value }
}
$Variables["DYNAMODB_ENDPOINT"] = "http://floci:4566"
$Variables["CONFIG_SECRET"] = "cbt/config"   # Aya: services/config.js reads it once per cold start
$EnvironmentFile = Join-Path $env:TEMP "cbt-lambda-env.json"
try {
  [IO.File]::WriteAllText($EnvironmentFile, (@{ Variables = $Variables } | ConvertTo-Json -Compress))
  aws lambda update-function-configuration --function-name cbt-api --environment "file://$EnvironmentFile" | Out-Null
} finally { Remove-Item $EnvironmentFile -ErrorAction SilentlyContinue }
aws lambda wait function-updated-v2 --function-name cbt-api

# 4. CloudWatch Logs retention + error alarm
Step "CloudWatch"
aws logs create-log-group --log-group-name /aws/lambda/cbt-api 2>$null
aws logs put-retention-policy --log-group-name /aws/lambda/cbt-api --retention-in-days 14
aws cloudwatch put-metric-alarm --alarm-name cbt-api-errors --namespace AWS/Lambda --metric-name Errors `
  --dimensions Name=FunctionName,Value=cbt-api --statistic Sum --period 60 --evaluation-periods 1 --threshold 1 `
  --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching
# Shaza: security metrics from the app's JSON log lines + alarms (brute-force detection)
aws logs put-metric-filter --log-group-name /aws/lambda/cbt-api --filter-name FailedLogins --filter-pattern '"LOGIN_FAILED"' `
  --metric-transformations metricName=FailedLogins,metricNamespace=CBT,metricValue=1
aws logs put-metric-filter --log-group-name /aws/lambda/cbt-api --filter-name LoginLockouts --filter-pattern '"RATE_LIMITED"' `
  --metric-transformations metricName=LoginLockouts,metricNamespace=CBT,metricValue=1
aws cloudwatch put-metric-alarm --alarm-name cbt-failed-logins --namespace CBT --metric-name FailedLogins `
  --statistic Sum --period 300 --evaluation-periods 1 --threshold 5 `
  --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching
aws cloudwatch put-metric-alarm --alarm-name cbt-brute-force --namespace CBT --metric-name LoginLockouts `
  --statistic Sum --period 300 --evaluation-periods 1 --threshold 1 `
  --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching
# Shaza: server errors from the per-request log lines (REQUEST with status >= 500)
aws logs put-metric-filter --log-group-name /aws/lambda/cbt-api --filter-name ServerErrors --filter-pattern '{ $.event = "REQUEST" && $.status >= 500 }' `
  --metric-transformations metricName=ServerErrors,metricNamespace=CBT,metricValue=1
aws cloudwatch put-metric-alarm --alarm-name cbt-api-5xx --namespace CBT --metric-name ServerErrors `
  --statistic Sum --period 300 --evaluation-periods 1 --threshold 5 `
  --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching

# 5. API Gateway HTTP API (reuse if it exists)
Step "API Gateway"
$API_ID = aws apigatewayv2 get-apis --query "Items[?Name=='cbt-http-api'].ApiId | [0]" --output text
if (-not $API_ID -or $API_ID -eq "None") {
  $API_ID = aws apigatewayv2 create-api --name cbt-http-api --protocol-type HTTP --query ApiId --output text
  $INT_ID = aws apigatewayv2 create-integration --api-id $API_ID --integration-type AWS_PROXY `
    --integration-uri "arn:aws:lambda:${Region}:${Account}:function:cbt-api" --payload-format-version 2.0 --query IntegrationId --output text
  aws apigatewayv2 create-route --api-id $API_ID --route-key "GET /api/health" --target "integrations/$INT_ID" | Out-Null
  aws apigatewayv2 create-stage --api-id $API_ID --stage-name '$default' --auto-deploy | Out-Null
  aws lambda add-permission --function-name cbt-api --statement-id apigw-invoke --action lambda:InvokeFunction `
    --principal apigateway.amazonaws.com --source-arn "arn:aws:execute-api:${Region}:${Account}:$API_ID/*" | Out-Null
}
# Add missing Service 1/auth routes and preflights on both first setup and redeploy.
$INT_ID = aws apigatewayv2 get-integrations --api-id $API_ID --query "Items[0].IntegrationId" --output text
$ExistingRoutes = (aws apigatewayv2 get-routes --api-id $API_ID | ConvertFrom-Json).Items.RouteKey
$RouteKeys = Get-Content infra/apigw-routes.txt | Where-Object { $_.Trim() -and -not $_.StartsWith("#") }
$RouteKeys += $RouteKeys | ForEach-Object { "OPTIONS " + ($_ -split " ", 2)[1] } | Select-Object -Unique
foreach ($RouteKey in $RouteKeys) {
  if ($ExistingRoutes -notcontains $RouteKey) {
    aws apigatewayv2 create-route --api-id $API_ID --route-key $RouteKey --target "integrations/$INT_ID" | Out-Null
  }
}
# Shaza: API Gateway throttling. Whole API: 50 requests/s, bursts of 100.
# Login is stricter (5/s, burst 10) on top of the app's own 5-failures lockout.
$Throttle = Join-Path $env:TEMP "cbt-route-settings.json"
[IO.File]::WriteAllText($Throttle, '{"POST /api/auth/login":{"ThrottlingBurstLimit":10,"ThrottlingRateLimit":5},"POST /api/auth/register":{"ThrottlingBurstLimit":10,"ThrottlingRateLimit":5}}')
aws apigatewayv2 update-stage --api-id $API_ID --stage-name '$default' `
  --default-route-settings "ThrottlingBurstLimit=100,ThrottlingRateLimit=50" --route-settings "file://$Throttle" | Out-Null
Remove-Item $Throttle -ErrorAction SilentlyContinue
aws apigatewayv2 get-stage --api-id $API_ID --stage-name '$default' --query "DefaultRouteSettings" --output table
$API_URL = "http://$API_ID.execute-api.localhost.floci.io:4566"
[IO.File]::WriteAllText("$PWD\infra\vars.ps1", "`$API_ID = `"$API_ID`"`n`$API_URL = `"$API_URL`"`n")
Write-Host "API_URL = $API_URL"

# 6. S3 frontend (only frontend files are public)
Step "S3"
aws s3 mb s3://cbt-web 2>$null
aws s3api put-public-access-block --bucket cbt-web --public-access-block-configuration "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=false,RestrictPublicBuckets=false"
aws s3api put-bucket-policy --bucket cbt-web --policy file://infra/s3-policy.json
aws s3 website s3://cbt-web --index-document index.html
[IO.File]::WriteAllText("$PWD\frontend\config.js", "window.API_URL = '$API_URL';`n")
aws s3 sync frontend s3://cbt-web --delete

# 7. Smoke test
Step "Check"
curl.exe -s "$API_URL/api/health"
Write-Host "`nOpen http://localhost:4566/cbt-web/index.html"
