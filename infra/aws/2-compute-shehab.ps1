# Shehab: compute and network on real AWS - security groups, IAM for EC2, launch template,
# Application Load Balancer, Auto Scaling group (2 EC2 instances in 2 Availability Zones).
# Run from the repo root after Aya's script:  .\infra\aws\2-compute-shehab.ps1
. "$PSScriptRoot\config.ps1"
function Save-Json($Object) {
  $f = Join-Path $env:TEMP ("cbt-" + [guid]::NewGuid().ToString("N") + ".json")
  [IO.File]::WriteAllText($f, ($Object | ConvertTo-Json -Depth 8 -Compress), (New-Object Text.UTF8Encoding $false))
  return $f
}

Step "Network: default VPC, two subnets in different Availability Zones"
$VpcId = aws ec2 describe-vpcs --filters Name=isDefault,Values=true --query "Vpcs[0].VpcId" --output text
$VpcCidr = aws ec2 describe-vpcs --vpc-ids $VpcId --query "Vpcs[0].CidrBlock" --output text
# us-east-1e has no t3 instances, so it is skipped.
$Subnets = @((aws ec2 describe-subnets --filters Name=vpc-id,Values=$VpcId Name=default-for-az,Values=true `
  --query "sort_by(Subnets,&AvailabilityZone)[?AvailabilityZone!='us-east-1e'].SubnetId" --output text) -split "\s+" | Where-Object { $_ } | Select-Object -First 2)
if ($Subnets.Count -lt 2) { throw "Need two default subnets in the default VPC" }
Write-Host "VPC $VpcId ($VpcCidr), subnets $($Subnets -join ', ')"

Step "Security groups: internet -> load balancer :80 -> EC2 :80 only (no SSH, no direct access)"
function Get-Sg($Name, $Description) {
  $id = aws ec2 describe-security-groups --filters Name=group-name,Values=$Name Name=vpc-id,Values=$VpcId --query "SecurityGroups[0].GroupId" --output text
  if ($id -eq "None" -or -not $id) {
    $id = aws ec2 create-security-group --group-name $Name --description $Description --vpc-id $VpcId --query GroupId --output text
  }
  return $id
}
$AlbSg = Get-Sg "cbt-alb-sg" "CBT load balancer: HTTP from the internet"
$AppSg = Get-Sg "cbt-app-sg" "CBT EC2: HTTP from the load balancer only"
aws ec2 authorize-security-group-ingress --group-id $AlbSg --protocol tcp --port 80 --cidr 0.0.0.0/0 2>$null | Out-Null
aws ec2 authorize-security-group-ingress --group-id $AppSg --protocol tcp --port 80 --source-group $AlbSg 2>$null | Out-Null
aws ec2 describe-security-groups --group-ids $AlbSg $AppSg --query "SecurityGroups[].[GroupName,GroupId,IpPermissions[0].FromPort]" --output table

Step "IAM: the identity EC2 uses for DynamoDB, Secrets Manager and CloudWatch (no access keys on the server)"
if ($LabMode) {
  $InstanceProfile = "LabInstanceProfile"
  Ok "Learner Lab: using LabInstanceProfile (LabRole). The least-privilege policy we would use is infra\iam\cbt-api-policy.json"
} else {
  $InstanceProfile = "cbt-ec2-profile"
  if (-not (Exists { aws iam get-role --role-name cbt-ec2-role })) {
    $trust = Save-Json @{ Version = "2012-10-17"; Statement = @(@{ Effect = "Allow"; Principal = @{ Service = "ec2.amazonaws.com" }; Action = "sts:AssumeRole" }) }
    aws iam create-role --role-name cbt-ec2-role --assume-role-policy-document "file://$trust" | Out-Null
    Remove-Item $trust
  }
  $policy = (Get-Content (Join-Path $Root "infra\iam\cbt-api-policy.json") -Raw).Replace("000000000000", $Account).Replace("/aws/lambda/cbt-api", $LogGroup).Replace('"logs:PutLogEvents"]', '"logs:PutLogEvents","logs:DescribeLogStreams","logs:PutRetentionPolicy"]')
  $pf = Join-Path $env:TEMP "cbt-ec2-policy.json"; [IO.File]::WriteAllText($pf, $policy, (New-Object Text.UTF8Encoding $false))
  aws iam put-role-policy --role-name cbt-ec2-role --policy-name cbt-ec2-access --policy-document "file://$pf" | Out-Null
  Remove-Item $pf
  aws iam attach-role-policy --role-name cbt-ec2-role --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore | Out-Null
  if (-not (Exists { aws iam get-instance-profile --instance-profile-name $InstanceProfile })) {
    aws iam create-instance-profile --instance-profile-name $InstanceProfile | Out-Null
    aws iam add-role-to-instance-profile --instance-profile-name $InstanceProfile --role-name cbt-ec2-role
    Start-Sleep 15   # IAM is eventually consistent
  }
  Ok "role cbt-ec2-role with policy cbt-ec2-access"
}

Step "Launch template: Amazon Linux 2023, t3.micro, IMDSv2 only, encrypted disk, boot script"
$Ami = aws ssm get-parameter --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64 --query Parameter.Value --output text 2>$null
if ($LASTEXITCODE -ne 0 -or -not $Ami) {
  $Ami = aws ec2 describe-images --owners amazon --filters "Name=name,Values=al2023-ami-2023*-kernel-6.1-x86_64" --query "sort_by(Images,&CreationDate)[-1].ImageId" --output text
}
Write-Host "AMI $Ami"
$UserData = (Get-Content (Join-Path $PSScriptRoot "user-data.sh") -Raw).Replace("`r`n", "`n")
$UserData = $UserData.Replace("__REPO_URL__", $RepoUrl).Replace("__BRANCH__", $Branch).Replace("__REGION__", $Region)
$UserData = $UserData.Replace("__WEB_ORIGIN__", $WebOrigin).Replace("__VPC_CIDR__", $VpcCidr)
$LtData = Save-Json @{
  ImageId = $Ami; InstanceType = "t3.micro"
  IamInstanceProfile = @{ Name = $InstanceProfile }
  SecurityGroupIds = @($AppSg)
  MetadataOptions = @{ HttpTokens = "required"; HttpEndpoint = "enabled" }
  BlockDeviceMappings = @(@{ DeviceName = "/dev/xvda"; Ebs = @{ VolumeSize = 8; VolumeType = "gp3"; Encrypted = $true; DeleteOnTermination = $true } })
  UserData = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($UserData))
  TagSpecifications = @(@{ ResourceType = "instance"; Tags = @(@{ Key = "Name"; Value = "cbt-api" }, @{ Key = "Project"; Value = "campus-bus-tracker" }) })
}
if (Exists { aws ec2 describe-launch-templates --launch-template-names cbt-lt }) {
  $v = aws ec2 create-launch-template-version --launch-template-name cbt-lt --launch-template-data "file://$LtData" --query LaunchTemplateVersion.VersionNumber --output text
  aws ec2 modify-launch-template --launch-template-name cbt-lt --default-version $v | Out-Null
  Ok "launch template cbt-lt version $v"
} else {
  aws ec2 create-launch-template --launch-template-name cbt-lt --launch-template-data "file://$LtData" | Out-Null
  Ok "launch template cbt-lt created"
}
Remove-Item $LtData

Step "Application Load Balancer + target group (health check GET /api/health)"
$TgArn = aws elbv2 describe-target-groups --names cbt-tg --query "TargetGroups[0].TargetGroupArn" --output text 2>$null
if ($LASTEXITCODE -ne 0 -or -not $TgArn -or $TgArn -eq "None") {
  $TgArn = aws elbv2 create-target-group --name cbt-tg --protocol HTTP --port 80 --vpc-id $VpcId --target-type instance `
    --health-check-path /api/health --health-check-interval-seconds 15 --healthy-threshold-count 2 --unhealthy-threshold-count 3 `
    --query "TargetGroups[0].TargetGroupArn" --output text
}
aws elbv2 modify-target-group-attributes --target-group-arn $TgArn --attributes Key=deregistration_delay.timeout_seconds,Value=30 | Out-Null
$AlbArn = aws elbv2 describe-load-balancers --names cbt-alb --query "LoadBalancers[0].LoadBalancerArn" --output text 2>$null
if ($LASTEXITCODE -ne 0 -or -not $AlbArn -or $AlbArn -eq "None") {
  $AlbArn = aws elbv2 create-load-balancer --name cbt-alb --type application --scheme internet-facing `
    --subnets $Subnets[0] $Subnets[1] --security-groups $AlbSg --query "LoadBalancers[0].LoadBalancerArn" --output text
  aws elbv2 wait load-balancer-available --load-balancer-arns $AlbArn
}
# Drop requests with malformed headers instead of passing them to the app.
aws elbv2 modify-load-balancer-attributes --load-balancer-arn $AlbArn --attributes Key=routing.http.drop_invalid_header_fields.enabled,Value=true | Out-Null
$Listeners = aws elbv2 describe-listeners --load-balancer-arn $AlbArn --query "Listeners[?Port==``80``].ListenerArn" --output text
if (-not $Listeners) {
  aws elbv2 create-listener --load-balancer-arn $AlbArn --protocol HTTP --port 80 --default-actions Type=forward,TargetGroupArn=$TgArn | Out-Null
}
$AlbDns = aws elbv2 describe-load-balancers --load-balancer-arns $AlbArn --query "LoadBalancers[0].DNSName" --output text
$AlbFullName = ($AlbArn -split ":loadbalancer/")[1]
$TgFullName = ($TgArn -split ":")[-1]
Ok "load balancer http://$AlbDns"

Step "Auto Scaling group: min 2, max 3, across 2 AZs, replaces unhealthy instances, scales on CPU"
$AsgExists = aws autoscaling describe-auto-scaling-groups --auto-scaling-group-names cbt-asg --query "length(AutoScalingGroups)" --output text
if ($AsgExists -eq "0") {
  aws autoscaling create-auto-scaling-group --auto-scaling-group-name cbt-asg `
    --launch-template "LaunchTemplateName=cbt-lt,Version=`$Default" --min-size 2 --max-size 3 --desired-capacity 2 `
    --vpc-zone-identifier ($Subnets -join ",") --target-group-arns $TgArn `
    --health-check-type ELB --health-check-grace-period 300 `
    --tags "Key=Project,Value=campus-bus-tracker,PropagateAtLaunch=true"
  Ok "cbt-asg created"
} else {
  # New code or settings: replace the instances one by one, keeping at least one serving.
  aws autoscaling update-auto-scaling-group --auto-scaling-group-name cbt-asg --min-size 2 --max-size 3 --desired-capacity 2 `
    --launch-template "LaunchTemplateName=cbt-lt,Version=`$Default"
  aws autoscaling start-instance-refresh --auto-scaling-group-name cbt-asg --preferences MinHealthyPercentage=50,InstanceWarmup=120 2>$null | Out-Null
  Ok "cbt-asg updated, instance refresh started"
}
$Scaling = Save-Json @{ PredefinedMetricSpecification = @{ PredefinedMetricType = "ASGAverageCPUUtilization" }; TargetValue = 50.0 }
aws autoscaling put-scaling-policy --auto-scaling-group-name cbt-asg --policy-name cbt-cpu-50 `
  --policy-type TargetTrackingScaling --target-tracking-configuration "file://$Scaling" | Out-Null
Remove-Item $Scaling

[IO.File]::WriteAllText($OutputsFile, "`$AlbDns = `"$AlbDns`"`n`$ApiUrl = `"http://$AlbDns`"`n`$AlbFullName = `"$AlbFullName`"`n`$TgFullName = `"$TgFullName`"`n`$TgArn = `"$TgArn`"`n")

Step "Waiting for 2 healthy instances (first boot installs Node and the app: about 3-5 minutes)"
for ($i = 0; $i -lt 40; $i++) {
  $states = aws elbv2 describe-target-health --target-group-arn $TgArn --query "TargetHealthDescriptions[].TargetHealth.State" --output text
  $healthy = @(($states -split "\s+") | Where-Object { $_ -eq "healthy" }).Count
  Write-Host ("  {0:HH:mm:ss}  targets: {1}" -f (Get-Date), $(if ($states) { $states } else { "(launching)" }))
  if ($healthy -ge 2) { break }
  Start-Sleep 15
}
aws elbv2 describe-target-health --target-group-arn $TgArn --query "TargetHealthDescriptions[].{Instance:Target.Id,State:TargetHealth.State}" --output table
curl.exe -s "http://$AlbDns/api/health"; Write-Host ""
Ok "API: http://$AlbDns   Next: Shaza runs .\infra\aws\3-web-monitoring-shaza.ps1"
