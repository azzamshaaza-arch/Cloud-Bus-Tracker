# Delete the EC2 deployment the infra/floci-ec2 scripts created (to start again, or after grading).
# Run from the repo root:  .\infra\floci-ec2\9-cleanup.ps1     It asks before deleting.
. "$PSScriptRoot\config.ps1"
$answer = Read-Host "Type DELETE to remove the EC2 deployment from Floci (keeps the tables, the secret and the Lambda version)"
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
  $left = aws ec2 describe-instances --filters "Name=tag:Name,Values=cbt-api" "Name=instance-state-name,Values=pending,running,shutting-down,stopping,stopped" --query "length(Reservations[].Instances[])" --output text
  if ($left -eq "0") { break }; Start-Sleep 10
}
foreach ($sg in "cbt-app-sg", "cbt-alb-sg") {
  $id = aws ec2 describe-security-groups --filters "Name=group-name,Values=$sg" --query "SecurityGroups[0].GroupId" --output text
  if ($id -and $id -ne "None") { aws ec2 delete-security-group --group-id $id }
}
Step "IAM"
aws iam remove-role-from-instance-profile --instance-profile-name cbt-ec2-profile --role-name cbt-ec2-role 2>$null
aws iam delete-instance-profile --instance-profile-name cbt-ec2-profile 2>$null
aws iam delete-role-policy --role-name cbt-ec2-role --policy-name cbt-ec2-access 2>$null
aws iam delete-role --role-name cbt-ec2-role 2>$null
Step "Web and monitoring"
aws s3 rb "s3://$Bucket" --force 2>$null
aws cloudwatch delete-alarms --alarm-names cbt-alb-5xx cbt-unhealthy-hosts cbt-high-cpu   # the login and 5xx alarms stay for the Lambda version
aws cloudwatch delete-dashboards --dashboard-names cbt-overview 2>$null | Out-Null
aws logs delete-log-group --log-group-name $LogGroup 2>$null
if (Test-Path $OutputsFile) { Remove-Item $OutputsFile }
Ok "Cleanup finished"
