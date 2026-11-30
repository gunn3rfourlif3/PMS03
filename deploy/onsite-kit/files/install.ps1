<#
.SYNOPSIS
  Install Locare on this machine from the kit (USB). Needs only Docker Desktop.

.DESCRIPTION
  Copies the kit's scripts and settings to -InstallDir (default C:\Locare), loads
  the images, restores the agency's database, and starts everything. The USB can
  be removed afterwards. Nothing is downloaded and no source code is installed.

  Refuses to touch an existing install unless -Reinstall, which ERASES its data.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1
#>
param(
  [string]$InstallDir = 'C:\Locare',
  [switch]$Reinstall
)
$Kit = $PSScriptRoot
. (Join-Path $Kit 'common.ps1')
$script:LocareDir = $InstallDir

$manifest = Get-Content (Join-Path $Kit 'kit.json') -Raw | ConvertFrom-Json
Write-Host "`nLocare on-site install - $($manifest.agency)  ($($manifest.tag))" -ForegroundColor White

Step 'Docker'
Wait-Docker

Step 'Existing install'
$existing = @(docker volume ls -q) | Where-Object { $_ -eq 'locare_pgdata' }
if ($existing) {
  if (-not $Reinstall) {
    Warn "Locare is already installed here (its database exists). To start it: $InstallDir\start.ps1"
    Warn 'To update it with this kit: run update.ps1 from this kit instead.'
    Fail 'Not reinstalling. Use -Reinstall only if you mean to ERASE the existing data.'
  }
  $ans = Read-Host '   -Reinstall ERASES all Locare data on this machine. Type ERASE to continue'
  if ($ans -ne 'ERASE') { Fail 'Cancelled.' }
  if (Test-Path (Join-Path $InstallDir 'compose.yml')) { Dc down -v }
  else { docker volume rm locare_pgdata locare_redisdata locare_mediadata *> $null }
  Ok 'old install removed'
} else { Ok 'none' }

Step 'Check the kit is intact'
foreach ($f in @(@{ n = 'images.tar'; h = $manifest.images }, @{ n = 'data.dump'; h = $manifest.data })) {
  $p = Join-Path $Kit $f.n
  if (-not (Test-Path $p)) { Fail "$($f.n) is missing from the kit" }
  if ((Get-FileHash $p -Algorithm SHA256).Hash -ne $f.h) { Fail "$($f.n) is damaged (checksum). Copy the kit again." }
}
Ok 'images.tar and data.dump match kit.json'

Step "Copy scripts and settings to $InstallDir"
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
foreach ($f in 'compose.yml', 'Caddyfile', 'setup-app-role.sql', 'common.ps1', 'start.ps1', 'stop.ps1', 'backup.ps1', 'update.ps1', 'README.txt', 'kit.json', '.env') {
  Copy-Item (Join-Path $Kit $f) (Join-Path $InstallDir $f) -Force
}
Ok 'copied'

$port = Get-EnvValue (Join-Path $InstallDir '.env') 'HTTP_PORT'
if (-not $port) { $port = '80' }
if (Get-NetTCPConnection -LocalPort ([int]$port) -State Listen -ErrorAction SilentlyContinue) {
  Fail "Port $port is in use by another program. Set HTTP_PORT=8080 in $InstallDir\.env and run this again."
}

Step 'Load images (a few minutes)'
docker load -i (Join-Path $Kit 'images.tar'); Check 'docker load'

Step 'Database'
Dc up -d postgres redis; Check 'start Postgres and Redis'
$n = 0; do { Start-Sleep 3; Dc exec -T postgres pg_isready -U pms -d pms *> $null; $n++ } while ($LASTEXITCODE -ne 0 -and $n -lt 40)
Check 'Postgres did not become ready'
Dc cp (Join-Path $Kit 'data.dump') postgres:/tmp/data.dump; Check 'copy data'
Dc exec -T postgres pg_restore -U pms -d pms --no-owner --no-privileges --exit-on-error /tmp/data.dump; Check 'restore'
Dc exec -T postgres rm -f /tmp/data.dump | Out-Null
Get-Content (Join-Path $InstallDir 'setup-app-role.sql') | Dc exec -T postgres psql -U pms -d pms -v ON_ERROR_STOP=1 | Out-Null
Check 'app database role'
Ok 'restored'

Step 'Start'
Dc up -d; Check 'start'
$base = Base-Url
if (-not (Wait-Healthy "$base/api/health")) { Fail "Locare did not answer on $base. See:  docker compose -p locare logs api" }
Ok "running at $base"

Write-Host "`nInstalled. The USB can be removed." -ForegroundColor Green
Write-Host "  Back office:   $base   (other PCs on the network: http://$env:COMPUTERNAME$(if ($port -ne '80') { ":$port" }))"
Write-Host '  Sign-in codes: http://localhost:8025  (this machine only)'
Write-Host "  Start / stop:  $InstallDir\start.ps1   $InstallDir\stop.ps1"
Write-Host "  Back up:       $InstallDir\backup.ps1"
Start-Process $base
