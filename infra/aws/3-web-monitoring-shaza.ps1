# Shaza: frontend on S3 + monitoring on CloudWatch (log group, metric filters, alarms, dashboard).
# Run from the repo root after Shehab's script:  .\infra\aws\3-web-monitoring-shaza.ps1
# Optional e-mail alerts:  .\infra\aws\3-web-monitoring-shaza.ps1 -AlertEmail you@example.com
param([string]$AlertEmail = "")
. "$PSScriptRoot\config.ps1"
if (-not $ApiUrl) { throw "No load balancer URL yet: run .\infra\aws\2-compute-shehab.ps1 first" }

Step "S3 static website: only the frontend folder is public, read-only"
aws s3api head-bucket --bucket $Bucket 2>$null
if ($LASTEXITCODE -ne 0) { aws s3api create-bucket --bucket $Bucket --region $Region | Out-Null; Ok "bucket $Bucket created" }
aws s3api put-public-access-block --bucket $Bucket --public-access-block-configuration "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=false,RestrictPublicBuckets=false"
aws s3api put-bucket-ownership-controls --bucket $Bucket --ownership-controls "Rules=[{ObjectOwnership=BucketOwnerEnforced}]"
$EncFile = Join-Path $env:TEMP "cbt-s3-enc.json"
[IO.File]::WriteAllText($EncFile, '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}', (New-Object Text.UTF8Encoding $false))
aws s3api put-bucket-encryption --bucket $Bucket --server-side-encryption-configuration "file://$EncFile"
Remove-Item $EncFile
$PolicyFile = Join-Path $env:TEMP "cbt-s3-policy.json"
[IO.File]::WriteAllText($PolicyFile, "{`"Version`":`"2012-10-17`",`"Statement`":[{`"Sid`":`"PublicReadFrontendOnly`",`"Effect`":`"Allow`",`"Principal`":`"*`",`"Action`":`"s3:GetObject`",`"Resource`":`"arn:aws:s3:::$Bucket/*`"}]}", (New-Object Text.UTF8Encoding $false))
aws s3api put-bucket-policy --bucket $Bucket --policy "file://$PolicyFile"
Remove-Item $PolicyFile
aws s3 website "s3://$Bucket" --index-document index.html --error-document index.html
# Upload the site, then config.js pointing at the load balancer (never cached, so a new URL shows at once).
aws s3 sync (Join-Path $Root "frontend") "s3://$Bucket" --delete --exclude "config.js" --only-show-errors
$Cfg = Join-Path $env:TEMP "config.js"
[IO.File]::WriteAllText($Cfg, "window.API_URL = '$ApiUrl';`n", (New-Object Text.UTF8Encoding $false))
aws s3 cp $Cfg "s3://$Bucket/config.js" --content-type "application/javascript" --cache-control "no-cache" --only-show-errors
Remove-Item $Cfg
Ok "website $WebOrigin/index.html  ->  API $ApiUrl"

Step "CloudWatch Logs: /cbt/api, 14-day retention (the EC2 CloudWatch agent writes one stream per instance)"
aws logs create-log-group --log-group-name $LogGroup 2>$null
aws logs put-retention-policy --log-group-name $LogGroup --retention-in-days 14

Step "Metric filters on the app's JSON log lines"
# Values are unquoted on purpose: Windows PowerShell strips double quotes from arguments to aws.exe.
$Filters = @(
  @{ Name = "FailedLogins";  Pattern = '{ $.event = LOGIN_FAILED }' },
  @{ Name = "LoginLockouts"; Pattern = '{ $.event = RATE_LIMITED }' },
  @{ Name = "ServerErrors";  Pattern = '{ ($.event = REQUEST) && ($.status >= 500) }' },
  @{ Name = "Forbidden";     Pattern = '{ $.event = FORBIDDEN_ROLE }' }
)
foreach ($f in $Filters) {
  aws logs put-metric-filter --log-group-name $LogGroup --filter-name $f.Name --filter-pattern $f.Pattern `
    --metric-transformations "metricName=$($f.Name),metricNamespace=CBT,metricValue=1,defaultValue=0"
  Ok "filter $($f.Name)"
}

Step "Alarms"
$Actions = @()
if ($AlertEmail) {
  $Topic = aws sns create-topic --name cbt-alerts --query TopicArn --output text
  aws sns subscribe --topic-arn $Topic --protocol email --notification-endpoint $AlertEmail | Out-Null
  $Actions = @("--alarm-actions", $Topic)
  Ok "SNS topic cbt-alerts: confirm the subscription e-mail"
}
function Alarm($Name, $Namespace, $Metric, $Stat, $Threshold, $Dims) {
  $a = @("cloudwatch", "put-metric-alarm", "--alarm-name", $Name, "--namespace", $Namespace, "--metric-name", $Metric,
         "--statistic", $Stat, "--period", "300", "--evaluation-periods", "1", "--threshold", "$Threshold",
         "--comparison-operator", "GreaterThanOrEqualToThreshold", "--treat-missing-data", "notBreaching") + $Actions
  if ($Dims) { $a += @("--dimensions") + $Dims }
  & aws @a
  Ok "alarm $Name ($Metric >= $Threshold in 5 min)"
}
Alarm "cbt-failed-logins" "CBT" "FailedLogins" "Sum" 5 $null
Alarm "cbt-brute-force" "CBT" "LoginLockouts" "Sum" 1 $null
Alarm "cbt-api-5xx" "CBT" "ServerErrors" "Sum" 5 $null
Alarm "cbt-alb-5xx" "AWS/ApplicationELB" "HTTPCode_ELB_5XX_Count" "Sum" 5 @("Name=LoadBalancer,Value=$AlbFullName")
Alarm "cbt-unhealthy-hosts" "AWS/ApplicationELB" "UnHealthyHostCount" "Maximum" 1 @("Name=LoadBalancer,Value=$AlbFullName", "Name=TargetGroup,Value=$TgFullName")
Alarm "cbt-high-cpu" "AWS/EC2" "CPUUtilization" "Average" 80 @("Name=AutoScalingGroupName,Value=cbt-asg")

Step "Dashboard cbt-overview"
$W = @(
  @{ type = "metric"; x = 0; y = 0; width = 12; height = 6; properties = @{ title = "Requests and 5xx (load balancer)"; region = $Region; stat = "Sum"; period = 60
     metrics = @(@("AWS/ApplicationELB", "RequestCount", "LoadBalancer", $AlbFullName), @("AWS/ApplicationELB", "HTTPCode_Target_5XX_Count", "LoadBalancer", $AlbFullName)) } },
  @{ type = "metric"; x = 12; y = 0; width = 12; height = 6; properties = @{ title = "Response time (s)"; region = $Region; stat = "Average"; period = 60
     metrics = @(,@("AWS/ApplicationELB", "TargetResponseTime", "LoadBalancer", $AlbFullName)) } },
  @{ type = "metric"; x = 0; y = 6; width = 12; height = 6; properties = @{ title = "Healthy EC2 instances / CPU"; region = $Region; stat = "Average"; period = 60
     metrics = @(@("AWS/ApplicationELB", "HealthyHostCount", "TargetGroup", $TgFullName, "LoadBalancer", $AlbFullName), @("AWS/EC2", "CPUUtilization", "AutoScalingGroupName", "cbt-asg")) } },
  @{ type = "metric"; x = 12; y = 6; width = 12; height = 6; properties = @{ title = "Security events"; region = $Region; stat = "Sum"; period = 300
     metrics = @(@("CBT", "FailedLogins"), @("CBT", "LoginLockouts"), @("CBT", "Forbidden"), @("CBT", "ServerErrors")) } }
)
$Dash = Join-Path $env:TEMP "cbt-dashboard.json"
[IO.File]::WriteAllText($Dash, (@{ widgets = $W } | ConvertTo-Json -Depth 10 -Compress), (New-Object Text.UTF8Encoding $false))
aws cloudwatch put-dashboard --dashboard-name cbt-overview --dashboard-body "file://$Dash" | Out-Null
Remove-Item $Dash
aws cloudwatch describe-alarms --alarm-name-prefix cbt- --query "MetricAlarms[].[AlarmName,StateValue,Threshold]" --output table

Step "Check"
curl.exe -s "$ApiUrl/api/health"; Write-Host ""
Write-Host "Website:   $WebOrigin/index.html" -ForegroundColor Green
Write-Host "API:       $ApiUrl" -ForegroundColor Green
Write-Host "Dashboard: https://$Region.console.aws.amazon.com/cloudwatch/home?region=$Region#dashboards/dashboard/cbt-overview" -ForegroundColor Green
