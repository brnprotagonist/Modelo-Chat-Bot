param(
  [string]$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path,
  [string]$TaskName = 'Pulso Gate Runtime',
  [switch]$StartNow
)

$ErrorActionPreference = 'Stop'

$runtimeRoot = Join-Path $env:USERPROFILE '.config\pulso'
$sourceRunner = Join-Path $PSScriptRoot 'run-gate-runtime.ps1'
$installedRunner = Join-Path $runtimeRoot 'run-gate-runtime.ps1'
$tunnelConfig = Join-Path $env:USERPROFILE '.cloudflared\pulso-gate-prod.yml'
$envPath = Join-Path $runtimeRoot 'runtime.env'

if (-not (Test-Path $sourceRunner)) { throw "Missing runner: $sourceRunner" }
if (-not (Test-Path $envPath)) { throw "Missing runtime env: $envPath" }
if (-not (Test-Path $tunnelConfig)) { throw "Missing tunnel config: $tunnelConfig" }

$pnpm = (Get-Command pnpm.cmd -ErrorAction Stop).Source
$cloudflared = (Get-Command cloudflared.exe -ErrorAction Stop).Source

New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null
Copy-Item $sourceRunner $installedRunner -Force

@{
  repoRoot = (Resolve-Path $RepoRoot).Path
  pnpmPath = $pnpm
  cloudflaredPath = $cloudflared
  tunnelConfig = $tunnelConfig
} | ConvertTo-Json | Set-Content -Path (Join-Path $runtimeRoot 'gate-runtime.json') -Encoding utf8

$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -File "' + $installedRunner + '"')
$logonTrigger = New-ScheduledTaskTrigger -AtLogOn -User $identity
$watchdogTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($logonTrigger, $watchdogTrigger) -Principal $principal -Settings $settings -Description 'Ensures Pulso API/Eve, panel, and Cloudflare Tunnel are healthy at logon and every minute.' -Force | Out-Null

if ($StartNow) { Start-ScheduledTask -TaskName $TaskName }

Write-Output "task=$TaskName"
Write-Output "user=$identity"
Write-Output "repo=$((Resolve-Path $RepoRoot).Path)"
Write-Output 'triggers=logon+1m-watchdog'
