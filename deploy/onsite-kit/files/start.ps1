# Start Locare (Docker Desktop must be installed). Safe to run when it is already running.
$script:LocareDir = $PSScriptRoot
. (Join-Path $PSScriptRoot 'common.ps1')
Wait-Docker
Dc up -d; Check 'start'
$base = Base-Url
if (Wait-Healthy "$base/api/health") { Ok "running at $base"; Start-Process $base }
else { Fail "Locare did not answer on $base. See:  docker compose -p locare logs api" }
