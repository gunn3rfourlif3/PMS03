<#
.SYNOPSIS
  Send a test email through the mail settings in C:\Locare\.env.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File C:\Locare\test-email.ps1 -To you@example.com
#>
param([Parameter(Mandatory = $true)][string]$To)
$script:LocareDir = $PSScriptRoot
. (Join-Path $PSScriptRoot 'common.ps1')
Wait-Docker
$hostName = Get-EnvValue (Join-Path $PSScriptRoot '.env') 'SMTP_HOST'
if (-not $hostName) { Warn 'SMTP_HOST is empty: this goes to Mailpit (http://localhost:8025), not a real mailbox.' }
# Runs inside the API container, with exactly the mail settings the app uses.
# Single quotes only inside the script: Windows PowerShell mangles double quotes
# passed to programs.
$js = 'const nm=require(''nodemailer'');const e=process.env;const p=Number(e.SMTP_PORT||587);' +
  'const t=nm.createTransport({host:e.SMTP_HOST,port:p,secure:e.SMTP_SECURE?e.SMTP_SECURE===''true'':p===465,' +
  'auth:e.SMTP_USER?{user:e.SMTP_USER,pass:e.SMTP_PASS||''''}:undefined,tls:e.SMTP_SERVERNAME?{servername:e.SMTP_SERVERNAME}:undefined});' +
  'const from=e.SMTP_FROM_NAME?(e.SMTP_FROM_NAME+'' <''+e.SMTP_FROM+''>''):e.SMTP_FROM;' +
  't.verify().then(()=>t.sendMail({from,to:process.argv[1],subject:''Locare email test'',text:''If you can read this, Locare can send email from ''+e.SMTP_FROM+''.''}))' +
  '.then(i=>{console.log(''OK: accepted by ''+e.SMTP_HOST+'' - ''+i.response);}).catch(x=>{console.error(''FAILED: ''+x.message);process.exit(1);});'
Dc run --rm -T --no-deps api node -e $js $To
if ($LASTEXITCODE -eq 0) { Ok "Check the inbox of $To (and its spam folder)." } else { Fail 'The mail server refused. Check SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_FROM in .env.' }
