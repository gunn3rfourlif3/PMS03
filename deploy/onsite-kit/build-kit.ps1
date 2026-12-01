<#
.SYNOPSIS
  Build an on-site install kit (no source code) for one agency, onto a folder
  you then copy to a USB stick.

.DESCRIPTION
  Run on YOUR machine, from the repo. The images are built from the last
  COMMIT (a clean export), never from uncommitted or untracked files; the data
  is seeded with the repo's own scripts. Produces <OutRoot>\<slug>-<tag>\ with:
    images.tar         the API and back-office images (compiled, no source,
                       no source maps) plus Postgres, Redis, Mailpit and Caddy
    data.dump          a database with ONLY this agency's world in it, seeded
                       and verified in a throwaway Postgres container
    .env               this install's secrets (the PII key the data was
                       encrypted with - keep the USB safe)
    compose.yml, Caddyfile, setup-app-role.sql, install/start/stop/update/
    backup scripts, README.txt, kit.json (what was built, from which commit)

  The client machine needs only Docker Desktop. See README.txt in the kit.

.EXAMPLE
  .\deploy\onsite-kit\build-kit.ps1
.EXAMPLE
  .\deploy\onsite-kit\build-kit.ps1 -Slug midnight-masquerade -OutRoot E:\
#>
param(
  [string]$Slug = 'midnight-masquerade',
  [ValidateSet('onsite_backoffice', 'onsite_connected')][string]$DeploymentProfile = 'onsite_backoffice',
  [ValidateSet('light', 'dark')][string]$Theme = 'light',
  [string]$Locale = 'zh-Hans',
  [string]$DefaultLocale = 'en',
  [switch]$NoDemoConsole,
  [string]$OutRoot = 'C:\locare-kits'
)

$ErrorActionPreference = 'Continue'
$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Files = Join-Path $PSScriptRoot 'files'
$Pg = 'locare-kit-pg'
$PgPort = 5499

function Step($t) { Write-Host "`n== $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "   OK  $t" -ForegroundColor Green }
function Fail($t) {
  Write-Host "`n   FAILED: $t`n" -ForegroundColor Red
  docker rm -f $Pg *> $null
  if ($script:Src -and (Test-Path $script:Src)) { Remove-Item -Recurse -Force $script:Src -ErrorAction SilentlyContinue }
  Remove-Item Env:DATABASE_URL, Env:PII_ENCRYPTION_KEY -ErrorAction SilentlyContinue
  exit 1
}
function Check($what) { if ($LASTEXITCODE -ne 0) { Fail "$what (exit $LASTEXITCODE)" } }
function New-Secret([int]$Bytes = 36) {
  $b = New-Object byte[] $Bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  ([Convert]::ToBase64String($b)).TrimEnd('=').Replace('+', 'A').Replace('/', 'B')
}

Set-Location $Repo
Step 'Checks'
docker info *> $null; Check 'Docker is not running'
$profileFile = Join-Path $Repo "demo\profiles\$Slug.json"
if (-not (Test-Path $profileFile)) { Fail "No demo profile $profileFile" }
$prof = Get-Content $profileFile -Raw -Encoding UTF8 | ConvertFrom-Json
$agency = $prof.agency.name
$commit = (git rev-parse --short HEAD).Trim()
$dirty = [bool](git status --porcelain --untracked-files=no)
$Tag = "$Slug-$(Get-Date -Format yyyyMMdd-HHmm)-$commit"
$Out = Join-Path $OutRoot $Tag
Ok "$agency  |  commit $commit$(if ($dirty) { ' + uncommitted changes' })  |  tag $Tag"
if ($dirty) { Write-Host "   !!  Uncommitted changes are NOT in the images: they are built from commit $commit only." -ForegroundColor Yellow }
New-Item -ItemType Directory -Force -Path $Out | Out-Null

# The images are built from a clean export of the COMMIT, not the working
# folder: no uncommitted or untracked files, no local .env / .env.local, no
# half-finished work from anyone else. Commit what should ship, then build.
Step "Export commit $commit"
$script:Src = Join-Path $env:TEMP "locare-kit-src-$Tag"
New-Item -ItemType Directory -Force -Path $script:Src | Out-Null
$tarFile = Join-Path $env:TEMP "locare-kit-src-$Tag.tar"
git archive --format=tar -o $tarFile HEAD; Check 'git archive'
tar -xf $tarFile -C $script:Src; Check 'extract'
Remove-Item $tarFile -Force
Ok $script:Src

Step 'Build the API image (compiled only)'
docker build -t "locare-api:$Tag" -f (Join-Path $script:Src 'Dockerfile') $script:Src; Check 'API image build'
Ok "locare-api:$Tag"

Step 'Build the back-office image for this agency'
docker build -t "locare-web:$Tag" -f (Join-Path $script:Src 'web-admin\Dockerfile') --build-arg NEXT_PUBLIC_API_BASE=/api --build-arg "NEXT_PUBLIC_VENDOR_SLUG=$Slug" $script:Src
Check 'web image build'
Ok "locare-web:$Tag"

Remove-Item -Recurse -Force $script:Src -ErrorAction SilentlyContinue

Step "Seed $agency into a throwaway database"
$tmpPw = New-Secret 18
$pii = New-Secret
docker rm -f $Pg *> $null
docker run -d --name $Pg -e POSTGRES_USER=pms -e "POSTGRES_PASSWORD=$tmpPw" -e POSTGRES_DB=pms -p "127.0.0.1:${PgPort}:5432" postgres:16-alpine | Out-Null
Check 'start temporary Postgres'
$n = 0; do { Start-Sleep 2; docker exec $Pg pg_isready -U pms -d pms *> $null; $n++ } while ($LASTEXITCODE -ne 0 -and $n -lt 30)
Check 'temporary Postgres did not become ready'
Start-Sleep 2
$env:DATABASE_URL = "postgres://pms:$tmpPw@localhost:$PgPort/pms"
$env:PII_ENCRYPTION_KEY = $pii
npm run migration:run; Check 'migrations'
Get-Content (Join-Path $Repo 'scripts\setup-app-role.sql') | docker exec -i $Pg psql -U pms -d pms -v ON_ERROR_STOP=1 | Out-Null
Check 'pms_app role'
npm run seed:prospect -- $Slug; Check 'seed:prospect'
npm run verify:prospect -- $Slug; Check 'verify:prospect - the kit is NOT built'
docker exec $Pg pg_dump -U pms -d pms -Fc -f /tmp/data.dump; Check 'pg_dump'
docker cp "${Pg}:/tmp/data.dump" (Join-Path $Out 'data.dump'); Check 'copy dump'
docker rm -f $Pg | Out-Null
Remove-Item Env:DATABASE_URL, Env:PII_ENCRYPTION_KEY -ErrorAction SilentlyContinue
Ok 'data.dump (this agency only), verified'

Step 'Save the images'
$third = @('postgres:16-alpine', 'redis:7-alpine', 'axllent/mailpit:latest', 'caddy:2-alpine')
foreach ($i in $third) { docker pull $i; Check "pull $i" }
docker save -o (Join-Path $Out 'images.tar') "locare-api:$Tag" "locare-web:$Tag" @third; Check 'docker save'
Ok ("images.tar  {0:N1} GB" -f ((Get-Item (Join-Path $Out 'images.tar')).Length / 1GB))

Step 'Kit files'
Copy-Item (Join-Path $Files '*') $Out -Recurse -Force
Copy-Item (Join-Path $Repo 'scripts\setup-app-role.sql') $Out -Force
$email = if ($prof.agency.emailDomain) { "no-reply@$($prof.agency.emailDomain)" } else { "no-reply@$Slug.demo" }
$envLines = @(
  '# This install''s secrets. PII_ENCRYPTION_KEY is the key the data was encrypted',
  '# with: never change it. Keep this file (and the USB) out of other hands.',
  "KIT_TAG=$Tag",
  "POSTGRES_PASSWORD=$(New-Secret 24)",
  "JWT_SECRET=$(New-Secret)",
  "PII_ENCRYPTION_KEY=$pii",
  "DEPLOYMENT_PROFILE=$DeploymentProfile",
  "DEPLOYMENT_THEME=$Theme",
  "DEPLOYMENT_LOCALE=$Locale",
  "DEPLOYMENT_DEFAULT_LOCALE=$DefaultLocale",
  "DEMO_CONSOLE=$(if ($NoDemoConsole) { '' } else { '1' })",
  "SMTP_FROM=$email",
  "SMTP_FROM_NAME=$agency",
  'HTTP_PORT=80',
  '',
  '# Real email: fill these in to send through the agency''s mail server, then',
  '# run stop.ps1, start.ps1 and test-email.ps1. Left empty, mail goes to Mailpit',
  '# (http://localhost:8025, this machine only). A $ in the password is written $$.',
  'SMTP_HOST=',
  'SMTP_PORT=',
  'SMTP_USER=',
  'SMTP_PASS='
)
[System.IO.File]::WriteAllLines((Join-Path $Out '.env'), [string[]]$envLines, (New-Object System.Text.UTF8Encoding $false))

$manifest = [ordered]@{
  tag = $Tag; agency = $agency; slug = $Slug; profile = $DeploymentProfile; theme = $Theme
  commit = $commit; uncommittedChanges = $dirty; built = (Get-Date).ToString('s')
  images = (Get-FileHash (Join-Path $Out 'images.tar') -Algorithm SHA256).Hash
  data = (Get-FileHash (Join-Path $Out 'data.dump') -Algorithm SHA256).Hash
}
$manifest | ConvertTo-Json | Set-Content (Join-Path $Out 'kit.json') -Encoding ASCII
Ok "kit.json"

Write-Host "`nKit ready: $Out" -ForegroundColor Green
Write-Host 'Copy the whole folder to a USB stick. On the client machine: open the folder in'
Write-Host 'PowerShell and run   powershell -ExecutionPolicy Bypass -File .\install.ps1'
Write-Host 'The .env in it holds this install''s keys: keep the stick with you.' -ForegroundColor Yellow
