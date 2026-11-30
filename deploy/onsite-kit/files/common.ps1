# Shared by install / start / stop / update / backup. Dot-sourced, not run.
$ErrorActionPreference = 'Continue'
function Step($t) { Write-Host "`n== $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "   OK  $t" -ForegroundColor Green }
function Warn($t) { Write-Host "   !!  $t" -ForegroundColor Yellow }
function Fail($t) { Write-Host "`n   FAILED: $t`n" -ForegroundColor Red; exit 1 }
function Check($what) { if ($LASTEXITCODE -ne 0) { Fail "$what (exit $LASTEXITCODE)" } }

function Get-EnvValue([string]$Path, [string]$Key) {
  if (-not (Test-Path $Path)) { return $null }
  $line = Get-Content $Path | Where-Object { $_ -match "^\s*$([regex]::Escape($Key))=" } | Select-Object -First 1
  if ($line) { return ($line -split '=', 2)[1].Trim() }
  return $null
}
function Set-EnvValue([string]$Path, [string]$Key, [string]$Value) {
  $lines = @(Get-Content $Path)
  $found = $false
  $lines = $lines | ForEach-Object { if ($_ -match "^\s*$([regex]::Escape($Key))=") { $found = $true; "$Key=$Value" } else { $_ } }
  if (-not $found) { $lines += "$Key=$Value" }
  [System.IO.File]::WriteAllLines($Path, [string[]]$lines, (New-Object System.Text.UTF8Encoding $false))
}

# Docker's engine, not just its CLI: start Docker Desktop if needed and wait.
function Wait-Docker {
  docker info *> $null
  if ($LASTEXITCODE -eq 0) { Ok 'Docker running'; return }
  $dd = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Fail 'Docker Desktop is not installed. Install it from docker.com (it may ask to reboot), then run this again.'
  }
  if (Test-Path $dd) { Start-Process $dd | Out-Null; Write-Host '   starting Docker Desktop...' }
  $deadline = (Get-Date).AddMinutes(4)
  do { Start-Sleep 5; docker info *> $null } while ($LASTEXITCODE -ne 0 -and (Get-Date) -lt $deadline)
  if ($LASTEXITCODE -ne 0) { Fail "Docker's engine did not start. Open Docker Desktop, wait for 'Engine running', run this again." }
  Ok 'Docker running'
}

# docker compose, always from the install folder with its .env.
function Dc { docker compose --project-directory $script:LocareDir -f (Join-Path $script:LocareDir 'compose.yml') --env-file (Join-Path $script:LocareDir '.env') @args }

function Wait-Healthy([string]$Url, [int]$Minutes = 4) {
  $deadline = (Get-Date).AddMinutes($Minutes)
  while ((Get-Date) -lt $deadline) {
    try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 $Url; if ($r.StatusCode -eq 200) { return $true } } catch { }
    Start-Sleep 3
  }
  return $false
}

function Base-Url {
  $port = Get-EnvValue (Join-Path $script:LocareDir '.env') 'HTTP_PORT'
  if (-not $port -or $port -eq '80') { 'http://localhost' } else { "http://localhost:$port" }
}
