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
@{ repoRoot = (Resolve-Path $RepoRoot).Path; pnpmPath = $pnpm; cloudflaredPath = $cloudflared; tunnelConfig = $tunnelConfig } | ConvertTo-Json | Set-Content -Path (Join-Path $runtimeRoot 'gate-runtime.json') -Encoding utf8

$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -File "' + $installedRunner + '"')
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $identity
$principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Starts and supervises Pulso API/Eve, panel, and Cloudflare Tunnel after user logon.' -Force | Out-Null
if ($StartNow) { Start-ScheduledTask -TaskName $TaskName }

Write-Output "task=$TaskName"
Write-Output "user=$identity"
Write-Output "repo=$((Resolve-Path $RepoRoot).Path)"
Write-Output 'trigger=logon'
