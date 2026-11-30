# Stop Locare. Data is kept; start.ps1 brings it back.
$script:LocareDir = $PSScriptRoot
. (Join-Path $PSScriptRoot 'common.ps1')
Dc stop; Check 'stop'
Ok 'stopped'
