# Back up the database to <install>\backups\locare-<date>.dump. Copy those files
# somewhere off this machine: a backup on the same disk does not survive the disk.
$script:LocareDir = $PSScriptRoot
. (Join-Path $PSScriptRoot 'common.ps1')
$dir = Join-Path $PSScriptRoot 'backups'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$name = "locare-$(Get-Date -Format yyyyMMdd-HHmm).dump"
Dc exec -T postgres pg_dump -U pms -d pms -Fc -f "/tmp/$name"; Check 'pg_dump'
Dc cp "postgres:/tmp/$name" (Join-Path $dir $name); Check 'copy backup'
Dc exec -T postgres rm -f "/tmp/$name" | Out-Null
Ok (Join-Path $dir $name)
