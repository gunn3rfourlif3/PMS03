<#
.SYNOPSIS
  Fresh install of the Midnight Masquerade demo on a clean Windows machine.

.DESCRIPTION
  Automates docs/DEMO_INSTALL.md, steps 1 to 7:
    1. checks Git, Node and Docker (offers to install missing ones with winget)
    2. clones the repo (or pulls, if it is already there)
    3. writes .env and web-admin\.env.local with the demo settings and fresh secrets
    4. sets deployment mode A (on-site, sealed back office)
    5. installs, migrates, creates the pms_app role and starts the API and back office
    6. installs the Chromium that renders invoice PDFs
    7. seeds the Midnight Masquerade world and verifies it

  Safe to run again: it never overwrites an existing secret in .env (changing
  PII_ENCRYPTION_KEY after seeding breaks owner banking), and the seed is
  idempotent.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install-midnight-masquerade.ps1
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install-midnight-masquerade.ps1 -InstallDir D:\locare
#>
param(
  [string]$InstallDir = 'C:\dev\PMS03',
  [string]$Repo = 'https://github.com/gunn3rfourlif3/PMS03.git',
  [string]$Branch = '',
  [switch]$SkipVerify
)

$ErrorActionPreference = 'Stop'
function Step($n, $text) { Write-Host "`n[$n] $text" -ForegroundColor Cyan }
function Ok($text) { Write-Host "    OK  $text" -ForegroundColor Green }
function Warn($text) { Write-Host "    !!  $text" -ForegroundColor Yellow }
function Fail($text) { Write-Host "`n    FAILED: $text`n" -ForegroundColor Red; exit 1 }
function Has($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }
function Run([scriptblock]$Block, [string]$What) {
  & $Block
  if ($LASTEXITCODE -ne 0) { Fail "$What (exit code $LASTEXITCODE)" }
}

# A cryptographically random secret (not Get-Random, which is not).
function New-Secret([int]$Bytes = 36) {
  $b = New-Object byte[] $Bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  ([Convert]::ToBase64String($b)).TrimEnd('=').Replace('+', 'A').Replace('/', 'B')
}

function Get-EnvValue([string]$Path, [string]$Key) {
  if (-not (Test-Path $Path)) { return $null }
  $line = Get-Content $Path | Where-Object { $_ -match "^\s*$([regex]::Escape($Key))=" } | Select-Object -First 1
  if ($line) { return ($line -split '=', 2)[1].Trim() }
  return $null
}

# Replace KEY=... if present, append it if not. Writes UTF-8 without BOM.
function Set-EnvValue([string]$Path, [string]$Key, [string]$Value) {
  $lines = @()
  if (Test-Path $Path) { $lines = @(Get-Content $Path) }
  $found = $false
  $lines = $lines | ForEach-Object {
    if ($_ -match "^\s*$([regex]::Escape($Key))=") { $found = $true; "$Key=$Value" } else { $_ }
  }
  if (-not $found) { $lines += "$Key=$Value" }
  [System.IO.File]::WriteAllLines($Path, [string[]]$lines, (New-Object System.Text.UTF8Encoding $false))
}

Write-Host "`nLocare - Midnight Masquerade demo install" -ForegroundColor White
Write-Host "Target folder: $InstallDir"

# ---------------------------------------------------------------- 1
Step 1 'Prerequisites'
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned -Force
Ok 'PowerShell may run the repo scripts (CurrentUser RemoteSigned)'

$missing = @()
if (-not (Has git))    { $missing += @{ Name = 'Git';            Id = 'Git.Git' } }
if (-not (Has node))   { $missing += @{ Name = 'Node.js 20 LTS'; Id = 'OpenJS.NodeJS.LTS' } }
if (-not (Has docker)) { $missing += @{ Name = 'Docker Desktop'; Id = 'Docker.DockerDesktop' } }
if ($missing.Count -gt 0) {
  Warn ("Missing: " + (($missing | ForEach-Object { $_.Name }) -join ', '))
  if (-not (Has winget)) { Fail 'Install them from their official sites (see docs/DEMO_INSTALL.md step 1), then run this again.' }
  $ans = Read-Host '    Install them now with winget? (Y/N)'
  if ($ans -notmatch '^[Yy]') { Fail 'Install the missing tools, then run this again.' }
  foreach ($m in $missing) {
    Write-Host "    installing $($m.Name)..."
    winget install --id $m.Id -e --accept-package-agreements --accept-source-agreements
  }
  Write-Host "`n    Installed. Docker Desktop usually needs a REBOOT (WSL2)." -ForegroundColor Yellow
  Write-Host "    Reboot, open Docker Desktop, wait for 'Engine running', then run this script again.`n" -ForegroundColor Yellow
  exit 0
}
$nodeMajor = [int]((node -v).TrimStart('v').Split('.')[0])
if ($nodeMajor -lt 20) { Fail "Node $((node -v)) is too old: install Node 20 LTS or newer." }
Ok "git $((git --version) -replace 'git version ','')  |  node $(node -v)  |  npm $(npm -v)"

# Docker engine, not just the CLI. Start Desktop if it is not running, then wait.
docker info *> $null
if ($LASTEXITCODE -ne 0) {
  $dd = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
  if (Test-Path $dd) { Start-Process $dd | Out-Null; Write-Host '    starting Docker Desktop...' }
  $deadline = (Get-Date).AddMinutes(4)
  do { Start-Sleep 5; docker info *> $null } while ($LASTEXITCODE -ne 0 -and (Get-Date) -lt $deadline)
  if ($LASTEXITCODE -ne 0) { Fail "Docker's engine is not running. Open Docker Desktop, wait for 'Engine running', run this again." }
}
Ok 'Docker engine running'

# ---------------------------------------------------------------- 2
Step 2 'Code'
if (Test-Path (Join-Path $InstallDir '.git')) {
  Set-Location $InstallDir
  Run { git pull --ff-only } 'git pull (local changes in the way?)'
  Ok "updated $InstallDir"
} else {
  New-Item -ItemType Directory -Force -Path (Split-Path $InstallDir -Parent) | Out-Null
  Write-Host '    The repo is private: a browser window may open to sign in to GitHub.'
  if ($Branch) { Run { git clone --branch $Branch $Repo $InstallDir } 'git clone' }
  else { Run { git clone $Repo $InstallDir } 'git clone' }
  Set-Location $InstallDir
  Ok "cloned into $InstallDir"
}
Ok ("at commit " + (git log -1 --format='%h %s'))

# ---------------------------------------------------------------- 3
Step 3 'Configuration (.env and web-admin\.env.local)'
$envFile = Join-Path $InstallDir '.env'
if (-not (Test-Path $envFile)) { Copy-Item (Join-Path $InstallDir '.env.example') $envFile; Ok 'created .env from .env.example' }
else { Ok '.env already exists - keeping its secrets' }

Set-EnvValue $envFile 'OTP_CHANNEL' 'email'
Set-EnvValue $envFile 'SMTP_HOST' 'localhost'
Set-EnvValue $envFile 'SMTP_PORT' '1025'
Set-EnvValue $envFile 'SMTP_FROM' 'no-reply@midnightmasquerade.demo'
Set-EnvValue $envFile 'SMTP_FROM_NAME' 'Midnight Masquerade'

$jwt = Get-EnvValue $envFile 'JWT_SECRET'
if (-not $jwt -or $jwt -eq 'change-me-in-prod') { Set-EnvValue $envFile 'JWT_SECRET' (New-Secret); Ok 'JWT_SECRET generated' }
else { Ok 'JWT_SECRET kept' }
# Never replaced once set: owner banking is encrypted with it at seed time.
if (-not (Get-EnvValue $envFile 'PII_ENCRYPTION_KEY')) { Set-EnvValue $envFile 'PII_ENCRYPTION_KEY' (New-Secret); Ok 'PII_ENCRYPTION_KEY generated' }
else { Ok 'PII_ENCRYPTION_KEY kept (must not change after seeding)' }

$webEnv = Join-Path $InstallDir 'web-admin\.env.local'
Set-EnvValue $webEnv 'NEXT_PUBLIC_VENDOR_SLUG' 'midnight-masquerade'
Set-EnvValue $webEnv 'DEPLOYMENT_THEME' 'dark'
Set-EnvValue $webEnv 'DEPLOYMENT_LOCALE' 'zh-Hans'
Ok 'web-admin\.env.local: midnight-masquerade, dark, zh-Hans'

# ---------------------------------------------------------------- 4
Step 4 'Deployment mode A (on-site, sealed back office)'
Run { & .\scripts\demo-mode.ps1 a } 'demo-mode a'

# ---------------------------------------------------------------- 5
Step 5 'Install, migrate, create the database role, start (10-20 minutes)'
Write-Host '    This opens two windows (API on 3000, back office on 3001). Leave them open.'
Run { & .\scripts\start-all.ps1 -Setup -NoMobile } 'start-all -Setup'

# ---------------------------------------------------------------- 6
Step 6 'Chromium for invoice PDFs'
npx playwright install chromium
if ($LASTEXITCODE -ne 0) { Warn 'Chromium did not install: invoices still work and email, but without a PDF. Re-run: npx playwright install chromium' }
else { Ok 'Chromium installed' }

# ---------------------------------------------------------------- 7
Step 7 'Midnight Masquerade world'
Run { npm run seed:prospect -- midnight-masquerade } 'seed:prospect'
if (-not $SkipVerify) {
  Run { npm run verify:prospect -- midnight-masquerade } 'verify:prospect (do not present until this passes)'
  Ok 'verified'
}

# ---------------------------------------------------------------- done
Write-Host "`nDone. Check these by hand (docs/DEMO_INSTALL.md step 7):" -ForegroundColor Green
Write-Host '  1. http://localhost:3001       sign-in page, dark, Midnight Masquerade'
Write-Host '  2. http://localhost:8025       Mailpit inbox'
Write-Host '  3. sign in as yash@midnightmasquerade.demo, code arrives in Mailpit'
Write-Host '  4. portfolio map: 500 units across 10 properties'
Write-Host '  5. http://localhost:3001/demo  demo console'
Write-Host '  6. sidebar language switcher: English / Chinese (Simplified)'
Write-Host '  7. Invoices: list shows numbers; open one and Download PDF'
Write-Host "`nNext time, start everything with:  .\scripts\demo-up.ps1`n"
