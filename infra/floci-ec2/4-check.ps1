# Anyone: live checks against the real AWS deployment (run before the demo and after every Start Lab).
# Run from the repo root:  .\infra\floci-ec2\4-check.ps1
. "$PSScriptRoot\config.ps1"
if (-not $ApiUrl) { throw "Run 2-compute-shehab.ps1 first" }
$pass = 0; $fail = 0
function Check($Name, $Ok) { if ($Ok) { $script:pass++; Write-Host "PASS  $Name" -ForegroundColor Green } else { $script:fail++; Write-Host "FAIL  $Name" -ForegroundColor Red } }
function Code($Url, $Extra = @()) { return (curl.exe -s -o NUL -w "%{http_code}" --max-time 8 @Extra $Url) }

Step "Load balancer and EC2 (Shehab)"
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
$lt = aws ec2 describe-launch-template-versions --launch-template-name cbt-lt --versions '$Default' --query "LaunchTemplateVersions[0].LaunchTemplateData.{Imds:MetadataOptions.HttpTokens,Enc:BlockDeviceMappings[0].Ebs.Encrypted,Profile:IamInstanceProfile.Name}" --output json | ConvertFrom-Json
Check "launch template: IMDSv2 required, encrypted disk, IAM instance profile ($($lt.Profile))" (($lt.Imds -eq "required") -and $lt.Enc -and ($lt.Profile -eq "cbt-ec2-profile"))
$appPorts = aws ec2 describe-security-groups --group-names cbt-app-sg --query "SecurityGroups[0].IpPermissions[].[FromPort,UserIdGroupPairs[0].GroupId,IpRanges[0].CidrIp]" --output text
Check "EC2 security group: only port 80, only from the load balancer group, no SSH ($appPorts)" (("$appPorts" -match "^80\s+sg-") -and ("$appPorts" -notmatch "0\.0\.0\.0/0") -and ("$appPorts" -notmatch "\b22\b"))
$pol = aws iam get-role-policy --role-name cbt-ec2-role --policy-name cbt-ec2-access --query "PolicyDocument.Statement[].Resource" --output text
Check "EC2 role is least privilege (no * resources)" (-not ("$pol" -split "\s+" | Where-Object { $_ -eq "*" }))

Step "S3 website and backups (Shaza, Aya)"
Check "website index.html -> 200" ((Code $SiteUrl) -eq "200")
Check "config.js points at the load balancer" ((curl.exe -s --max-time 8 "$WebOrigin/$Bucket/config.js") -match [regex]::Escape($ApiUrl))
Check "no backend or .env file in the bucket" (((Code "$WebOrigin/$Bucket/.env") -ne "200") -and ((Code "$WebOrigin/$Bucket/backend/app.js") -ne "200"))
$bpa = aws s3api get-public-access-block --bucket $BackupBucket --query "PublicAccessBlockConfiguration.[BlockPublicAcls,BlockPublicPolicy,RestrictPublicBuckets]" --output text
Check "backup bucket fully private" ($bpa -and ($bpa -notmatch "False"))
$last = aws s3 ls "s3://$BackupBucket/" | Select-Object -Last 1
Check "a database backup is in S3 ($("$last".Trim()))" ([bool]$last)

Step "Secrets Manager and DynamoDB (Aya)"
Check "secret cbt/config exists (value never printed)" ((aws secretsmanager describe-secret --secret-id cbt/config --query Name --output text) -eq "cbt/config")
$routes = curl.exe -s --max-time 8 "$ApiUrl/api/routes"
Check "routes come back from DynamoDB through EC2" ($routes -match "routeId")

Step "CloudWatch (Shaza)"
$since = [DateTimeOffset]::UtcNow.AddMinutes(-30).ToUnixTimeMilliseconds()
$logs = aws logs filter-log-events --log-group-name $LogGroup --start-time $since --filter-pattern REQUEST --max-items 3 --query "events[].message" --output text
Check "REQUEST log lines from EC2 in $LogGroup" ($logs -match "REQUEST")
aws cloudwatch describe-alarms --alarm-name-prefix cbt- --query "MetricAlarms[].[AlarmName,StateValue]" --output table

Write-Host "`n$pass passed, $fail failed" -ForegroundColor $(if ($fail) { "Red" } else { "Green" })
Write-Host "Website: $SiteUrl"
