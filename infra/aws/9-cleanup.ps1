# Delete everything the infra/aws scripts created (after grading, or to start again).
# Run from the repo root:  .\infra\aws\9-cleanup.ps1     It asks before deleting.
. "$PSScriptRoot\config.ps1"
$answer = Read-Host "Type DELETE to remove the CBT deployment in account $Account (tables and data included)"
if ($answer -ne "DELETE") { Write-Host "Nothing deleted."; return }
Step "Compute"
aws autoscaling delete-auto-scaling-group --auto-scaling-group-name cbt-asg --force-delete 2>$null
$AlbArn = aws elbv2 describe-load-balancers --names cbt-alb --query "LoadBalancers[0].LoadBalancerArn" --output text 2>$null
if ($LASTEXITCODE -eq 0 -and $AlbArn -ne "None") { aws elbv2 delete-load-balancer --load-balancer-arn $AlbArn; aws elbv2 wait load-balancers-deleted --load-balancer-arns $AlbArn }
$TgArn = aws elbv2 describe-target-groups --names cbt-tg --query "TargetGroups[0].TargetGroupArn" --output text 2>$null
if ($LASTEXITCODE -eq 0 -and $TgArn -ne "None") { aws elbv2 delete-target-group --target-group-arn $TgArn }
aws ec2 delete-launch-template --launch-template-name cbt-lt 2>$null | Out-Null
Write-Host "Waiting for instances to terminate..."
for ($i = 0; $i -lt 30; $i++) {
  $left = aws ec2 describe-instances --filters Name=tag:Name,Values=cbt-api Name=instance-state-name,Values=pending,running,shutting-down,stopping,stopped --query "length(Reservations[].Instances[])" --output text
  if ($left -eq "0") { break }; Start-Sleep 10
}
foreach ($sg in "cbt-app-sg", "cbt-alb-sg") {
  $id = aws ec2 describe-security-groups --filters Name=group-name,Values=$sg --query "SecurityGroups[0].GroupId" --output text
  if ($id -and $id -ne "None") { aws ec2 delete-security-group --group-id $id }
}
Step "Web and monitoring"
aws s3 rb "s3://$Bucket" --force 2>$null
aws cloudwatch delete-alarms --alarm-names cbt-failed-logins cbt-brute-force cbt-api-5xx cbt-alb-5xx cbt-unhealthy-hosts cbt-high-cpu
aws cloudwatch delete-dashboards --dashboard-names cbt-overview 2>$null | Out-Null
aws logs delete-log-group --log-group-name $LogGroup 2>$null
Step "Data"
aws secretsmanager delete-secret --secret-id cbt/config --force-delete-without-recovery 2>$null | Out-Null
$Tables = aws dynamodb list-tables --query "TableNames[?starts_with(@, 'Cbt')]" --output text
foreach ($t in ($Tables -split "\s+" | Where-Object { $_ })) { aws dynamodb delete-table --table-name $t | Out-Null; Ok "deleted $t" }
if (Test-Path $OutputsFile) { Remove-Item $OutputsFile }
Ok "Cleanup finished"
