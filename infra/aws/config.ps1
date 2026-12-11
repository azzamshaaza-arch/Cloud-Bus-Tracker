# Shared settings for the real-AWS deployment (dot-sourced by every script in infra/aws).
# Credentials: AWS Academy Learner Lab -> "AWS Details" -> "AWS CLI" -> paste into
# %USERPROFILE%\.aws\credentials under [cbt-aws]  (own account: aws configure --profile cbt-aws).
# Never commit credentials. Nothing secret lives in this file.
# Errors are checked with $LASTEXITCODE (Windows PowerShell 5.1 turns aws stderr into exceptions under "Stop").
$env:AWS_PROFILE = "cbt-aws"
$env:AWS_REGION = "us-east-1"
$env:AWS_DEFAULT_REGION = "us-east-1"
$env:AWS_PAGER = ""
$env:DYNAMODB_ENDPOINT = "none"   # real AWS, not Floci (stops backend\.env from pointing at localhost)
$Region = "us-east-1"
$RepoUrl = "https://github.com/azzamshaaza-arch/Cloud-Bus-Tracker.git"
$Branch = "main"                  # the code EC2 runs; change to test another branch
$Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent

function Step($Name) { Write-Host "`n=== $Name ===" -ForegroundColor Cyan }
function Ok($Text) { Write-Host "OK  $Text" -ForegroundColor Green }
function Exists($Command) { & $Command 2>$null | Out-Null; return $LASTEXITCODE -eq 0 }

$Account = aws sts get-caller-identity --query Account --output text
if ($LASTEXITCODE -ne 0 -or -not $Account) { throw "AWS credentials for profile cbt-aws are missing or expired (Learner Lab: Start Lab, then copy AWS Details again)." }
# AWS Academy Learner Lab cannot create IAM roles; EC2 uses the lab's LabInstanceProfile (LabRole).
# For your own AWS account set this to $false: 2-compute-shehab.ps1 then creates a least-privilege role.
$LabMode = $true
$Bucket = "cbt-web-$Account"
$WebOrigin = "http://$Bucket.s3-website-$Region.amazonaws.com"
$LogGroup = "/cbt/api"
$OutputsFile = Join-Path $PSScriptRoot "outputs.ps1"
if (Test-Path $OutputsFile) { . $OutputsFile }
Write-Host ("Account {0} | region {1} | mode {2}" -f $Account, $Region, $(if ($LabMode) { "AWS Academy Learner Lab" } else { "own account" }))
