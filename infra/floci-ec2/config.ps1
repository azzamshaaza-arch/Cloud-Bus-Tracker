# Shared settings for the EC2 deployment on Floci (dot-sourced by every script in infra/floci-ec2).
# Floci runs each EC2 instance as a real Docker container, and the load balancer really forwards
# traffic to them, so this is the same architecture as on AWS: S3 website -> load balancer ->
# Auto Scaling group of EC2 instances (Nginx + Node) -> DynamoDB, Secrets Manager, CloudWatch.
# Needs Floci running with port 8088 published (infra/floci/docker-compose.yml) and the AWS CLI
# profile "floci" (test/test). Nothing secret lives in this file.
# Errors are checked with $LASTEXITCODE (Windows PowerShell 5.1 turns aws stderr into exceptions under "Stop").
$env:AWS_PROFILE = "floci"
$env:AWS_REGION = "us-east-1"
$env:AWS_DEFAULT_REGION = "us-east-1"
$env:AWS_ENDPOINT_URL = "http://localhost:4566"   # every aws command goes to Floci, never to real AWS
$env:AWS_PAGER = ""
$env:DYNAMODB_ENDPOINT = "http://localhost:4566"  # for the npm setup/seed scripts run on this PC
$Region = "us-east-1"
$RepoUrl = "https://github.com/azzamshaaza-arch/Cloud-Bus-Tracker.git"
$Branch = "shaza"              # the code the EC2 instances download at boot; "main" after the PR is merged
$AlbPort = 8088                # load balancer listener (published by docker-compose on 127.0.0.1)
$Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent

function Step($Name) { Write-Host "`n=== $Name ===" -ForegroundColor Cyan }
function Ok($Text) { Write-Host "OK  $Text" -ForegroundColor Green }
function Warn($Text) { Write-Host "!!  $Text" -ForegroundColor Yellow }
function Exists($Command) { & $Command 2>$null | Out-Null; return $LASTEXITCODE -eq 0 }
function Save-File($Name, $Text) {
  $f = Join-Path $env:TEMP $Name
  [IO.File]::WriteAllText($f, $Text, (New-Object Text.UTF8Encoding $false))
  return $f
}

$health = curl.exe -s --max-time 5 "$env:AWS_ENDPOINT_URL/_floci/health"
if (-not ($health -match '"UP"')) { throw "Floci is not running: docker compose -f infra/floci/docker-compose.yml up -d" }
$Account = aws sts get-caller-identity --query Account --output text
$Bucket = "cbt-site"                       # public website bucket (frontend files only)
$BackupBucket = "cbt-backups"              # private, encrypted, versioned
$WebOrigin = "http://localhost:4566"       # where the browser loads the site from (S3 on Floci)
$SiteUrl = "$WebOrigin/$Bucket/index.html"
$LogGroup = "/cbt/ec2"
$OutputsFile = Join-Path $PSScriptRoot "outputs.ps1"
if (Test-Path $OutputsFile) { . $OutputsFile }
Write-Host ("Floci account {0} | region {1} | branch {2}" -f $Account, $Region, $Branch)
