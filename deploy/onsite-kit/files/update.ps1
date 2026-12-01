<#
.SYNOPSIS
  Update an existing install with THIS kit's images. Keeps the data and the
  install's own secrets; backs the database up first; runs new migrations.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\update.ps1
#>
param([string]$InstallDir = 'C:\Locare')
$Kit = $PSScriptRoot
. (Join-Path $Kit 'common.ps1')
$script:LocareDir = $InstallDir
$envFile = Join-Path $InstallDir '.env'
if (-not (Test-Path $envFile)) { Fail "No install found at $InstallDir. Use install.ps1." }
$manifest = Get-Content (Join-Path $Kit 'kit.json') -Raw | ConvertFrom-Json
Write-Host "`nUpdating $InstallDir to $($manifest.tag)" -ForegroundColor White

Wait-Docker
if ((Get-FileHash (Join-Path $Kit 'images.tar') -Algorithm SHA256).Hash -ne $manifest.images) { Fail 'images.tar is damaged (checksum).' }

Step 'Back up first'
& (Join-Path $InstallDir 'backup.ps1')

Step 'Load the new images'
docker load -i (Join-Path $Kit 'images.tar'); Check 'docker load'

Step 'New scripts and settings (secrets kept)'
foreach ($f in 'compose.yml', 'Caddyfile', 'setup-app-role.sql', 'common.ps1', 'start.ps1', 'stop.ps1', 'backup.ps1', 'update.ps1', 'test-email.ps1', 'README.txt', 'kit.json') {
  Copy-Item (Join-Path $Kit $f) (Join-Path $InstallDir $f) -Force
}
Set-EnvValue $envFile 'KIT_TAG' $manifest.tag
# The kit's default theme (staff can still switch light/dark in the footer).
if ($manifest.theme) { Set-EnvValue $envFile 'DEPLOYMENT_THEME' $manifest.theme }
# Mail settings arrived after the first kits: add the empty keys so the
# README's "Sending real email" steps have lines to fill in.
foreach ($k in 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS') {
  if ($null -eq (Get-EnvValue $envFile $k)) { Set-EnvValue $envFile $k '' }
}
Ok "KIT_TAG=$($manifest.tag)"

Step 'Migrate and restart'
Dc up -d postgres redis; Check 'database'
Dc run --rm -T api npm run migration:run:prod; Check 'migrations (the backup above is your way back)'
Invoke-Sql (Join-Path $InstallDir 'setup-app-role.sql')
Assert-AppRole
Dc up -d; Check 'start'
$base = Base-Url
if (Wait-Healthy "$base/api/health") { Ok "updated and running at $base" } else { Fail "Locare did not answer on $base. See:  docker compose -p locare logs api" }
