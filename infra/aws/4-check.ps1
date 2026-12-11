# Anyone: live checks against the real AWS deployment (run before the demo and after every Start Lab).
# Run from the repo root:  .\infra\aws\4-check.ps1
. "$PSScriptRoot\config.ps1"
if (-not $ApiUrl) { throw "Run 2-compute-shehab.ps1 first" }
$pass = 0; $fail = 0
function Check($Name, $Ok) { if ($Ok) { $script:pass++; Write-Host "PASS  $Name" -ForegroundColor Green } else { $script:fail++; Write-Host "FAIL  $Name" -ForegroundColor Red } }
function Code($Url, $Extra = @()) { return (curl.exe -s -o NUL -w "%{http_code}" --max-time 8 @Extra $Url) }

Step "Load balancer and EC2"
$states = aws elbv2 describe-target-health --target-group-arn $TgArn --query "TargetHealthDescriptions[].TargetHealth.State" --output text
Check "2 healthy EC2 targets behind the load balancer ($states)" (@(($states -split "\s+") | Where-Object { $_ -eq "healthy" }).Count -ge 2)
aws autoscaling describe-auto-scaling-groups --auto-scaling-group-names cbt-asg --query "AutoScalingGroups[0].Instances[].[InstanceId,AvailabilityZone,LifecycleState,HealthStatus]" --output table
Check "GET /api/health through the load balancer -> 200" ((Code "$ApiUrl/api/health") -eq "200")
$h = curl.exe -s -D - -o NUL --max-time 8 "$ApiUrl/api/health"
Check "security headers (nosniff, DENY) and no X-Powered-By / nginx version" (($h -match "nosniff") -and ($h -match "DENY") -and -not ($h -match "X-Powered-By") -and -not ($h -match "nginx/"))
Check "protected route without a token -> 401" ((Code "$ApiUrl/api/favorites") -eq "401")
Check "admin route without a token -> 401" ((Code "$ApiUrl/api/admin/monitor") -eq "401")
$cors = curl.exe -s -D - -o NUL --max-time 8 -X OPTIONS -H "Origin: $WebOrigin" -H "Access-Control-Request-Method: GET" "$ApiUrl/api/routes"
Check "CORS allows the S3 website" ($cors -match [regex]::Escape("Access-Control-Allow-Origin: $WebOrigin"))
$evil = curl.exe -s -D - -o NUL --max-time 8 -X OPTIONS -H "Origin: http://evil.example" -H "Access-Control-Request-Method: GET" "$ApiUrl/api/routes"
Check "CORS refuses another website" (-not ($evil -match "Access-Control-Allow-Origin: http://evil.example"))
$ip = aws ec2 describe-instances --filters Name=tag:Name,Values=cbt-api Name=instance-state-name,Values=running --query "Reservations[0].Instances[0].PublicIpAddress" --output text
if ($ip -and $ip -ne "None") { Check "EC2 $ip cannot be reached directly (only through the load balancer)" ((curl.exe -s -o NUL -w "%{http_code}" --max-time 5 "http://$ip/api/health") -eq "000") }

Step "S3 website"
Check "website index.html -> 200" ((Code "$WebOrigin/index.html") -eq "200")
Check "config.js points at the load balancer" ((curl.exe -s --max-time 8 "$WebOrigin/config.js") -match [regex]::Escape($ApiUrl))
Check "bucket listing is not public" ((Code "https://$Bucket.s3.amazonaws.com/?list-type=2") -eq "403")
Check "no backend or .env file in the bucket" (((Code "$WebOrigin/.env") -ne "200") -and ((Code "$WebOrigin/backend/app.js") -ne "200"))

Step "Secrets Manager and DynamoDB"
Check "secret cbt/config exists (value never printed)" ((aws secretsmanager describe-secret --secret-id cbt/config --query Name --output text) -eq "cbt/config")
$routes = curl.exe -s --max-time 8 "$ApiUrl/api/routes"
Check "routes come back from DynamoDB through EC2" ($routes -match "routeId")

Step "CloudWatch"
$since = [DateTimeOffset]::UtcNow.AddMinutes(-30).ToUnixTimeMilliseconds()
$logs = aws logs filter-log-events --log-group-name $LogGroup --start-time $since --filter-pattern REQUEST --max-items 3 --query "events[].message" --output text
Check "REQUEST log lines from EC2 in /cbt/api" ($logs -match "REQUEST")
aws cloudwatch describe-alarms --alarm-name-prefix cbt- --query "MetricAlarms[].[AlarmName,StateValue]" --output table

Write-Host "`n$pass passed, $fail failed" -ForegroundColor $(if ($fail) { "Red" } else { "Green" })
Write-Host "Website: $WebOrigin/index.html"
