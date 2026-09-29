$ErrorActionPreference = 'Stop'

$runtimeRoot = Join-Path $env:USERPROFILE '.config\pulso'
$configPath = Join-Path $runtimeRoot 'gate-runtime.json'
$envPath = Join-Path $runtimeRoot 'runtime.env'
$logRoot = Join-Path $runtimeRoot 'logs'
$statePath = Join-Path $runtimeRoot 'runtime-processes.json'

function Write-RuntimeLog([string]$Message) {
  $line = '{0:o} {1}' -f (Get-Date), $Message
  Add-Content -Path (Join-Path $logRoot 'runtime-supervisor.log') -Value $line
}

function Import-RuntimeEnv([string]$Path) {
  foreach ($line in Get-Content $Path) {
    if ($line -match '^([A-Z0-9_]+)=(.*)$') {
      [Environment]::SetEnvironmentVariable($matches[1], $matches[2], 'Process')
    }
  }
}

function Test-Url([string]$Url) {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 4
    return [int]$response.StatusCode -eq 200
  } catch {
    return $false
  }
}

function Get-ListenerPid([int]$Port) {
  $listener = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue |
    Where-Object { $_.LocalAddress -in @('127.0.0.1', '::1') } |
    Select-Object -First 1
  if ($listener) { return [int]$listener.OwningProcess }
  return $null
}

function Get-TunnelProcess($Config) {
  $pattern = [regex]::Escape($Config.tunnelConfig)
  return Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match $pattern } |
    Select-Object -First 1
}

function Test-RuntimeHealthy($Config) {
  return (
    (Test-Url 'http://127.0.0.1:3000/readiness') -and
    [bool](Get-ListenerPid 3002) -and
    (Test-Url 'http://127.0.0.1:4173/') -and
    [bool](Get-TunnelProcess $Config)
  )
}

function Invoke-Pnpm([string[]]$Arguments, [string]$RepoRoot, [string]$PnpmPath) {
  Push-Location $RepoRoot
  try {
    & $PnpmPath @Arguments
    if ($LASTEXITCODE -ne 0) { throw "pnpm failed: $($Arguments -join ' ')" }
  } finally {
    Pop-Location
  }
}

function Stop-ProcessTree([int]$ProcessId) {
  if (-not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)) { return }
  Start-Process -FilePath 'taskkill.exe' -ArgumentList '/PID', $ProcessId, '/T', '/F' -Wait -WindowStyle Hidden | Out-Null
}

function Clear-OrphanRuntime($Config) {
  $repoPattern = [regex]::Escape($Config.repoRoot)
  $tunnelPattern = [regex]::Escape($Config.tunnelConfig)
  $processes = Get-CimInstance Win32_Process | Where-Object {
    $line = $_.CommandLine
    if (-not $line) { return $false }
    return (
      $line -match 'pnpm\.cmd"?\s+start:production' -or
      $line -match '@pulso/web\s+exec\s+vite\s+preview' -or
      $line -match $tunnelPattern -or
      ($line -match $repoPattern -and $line -match 'apps\\eve-agent\\dist\\server\\index\.mjs') -or
      ($line -match $repoPattern -and $line -match 'vite.*preview') -or
      ($line -match $repoPattern -and $line -match 'src\\server\.ts')
    )
  }

  if (-not $processes) { return }

  $ids = @($processes | Select-Object -ExpandProperty ProcessId)
  $roots = @($processes | Where-Object { $ids -notcontains $_.ParentProcessId })
  Write-RuntimeLog ("cleaning Pulso runtime roots=" + (($roots | Select-Object -ExpandProperty ProcessId) -join ','))
  foreach ($process in $roots) {
    if ($process.ProcessId -ne $PID) { Stop-ProcessTree $process.ProcessId }
  }
  Start-Sleep -Seconds 2
}

function Save-RuntimeState($Config, [string]$Status) {
  $tunnel = Get-TunnelProcess $Config
  @{
    status = $Status
    checkedAt = (Get-Date).ToUniversalTime().ToString('o')
    backend = Get-ListenerPid 3000
    eve = Get-ListenerPid 3002
    panel = Get-ListenerPid 4173
    tunnel = if ($tunnel) { [int]$tunnel.ProcessId } else { $null }
  } | ConvertTo-Json | Set-Content -Path $statePath -Encoding utf8
}

New-Item -ItemType Directory -Force -Path $logRoot | Out-Null
$mutex = [Threading.Mutex]::new($false, 'Local\PulsoGateRuntime')
if (-not $mutex.WaitOne(0)) {
  Write-RuntimeLog 'runtime ensure already running; duplicate check ignored'
  exit 0
}

try {
  if (-not (Test-Path $configPath)) { throw "Missing runtime config: $configPath" }
  if (-not (Test-Path $envPath)) { throw "Missing runtime env: $envPath" }

  $config = Get-Content $configPath -Raw | ConvertFrom-Json
  foreach ($required in @('repoRoot', 'pnpmPath', 'cloudflaredPath', 'tunnelConfig')) {
    if (-not $config.$required) { throw "Missing '$required' in $configPath" }
  }
  foreach ($path in @($config.repoRoot, $config.pnpmPath, $config.cloudflaredPath, $config.tunnelConfig)) {
    if (-not (Test-Path $path)) { throw "Required path does not exist: $path" }
  }

  Import-RuntimeEnv $envPath
  if ($env:HOST -ne '127.0.0.1') { throw 'HOST must be 127.0.0.1 for Gate-local production' }

  if (Test-RuntimeHealthy $config) {
    Save-RuntimeState $config 'healthy'
    Write-RuntimeLog 'runtime healthy; no action'
    exit 0
  }

  Write-RuntimeLog 'runtime unhealthy; rebuilding stack'
  Clear-OrphanRuntime $config

  Write-RuntimeLog "building runtime from $($config.repoRoot)"
  Invoke-Pnpm @('--filter', '@pulso/eve-agent', 'build') $config.repoRoot $config.pnpmPath

  $eveOutput = Join-Path $config.repoRoot 'apps\eve-agent\.output'
  $eveDist = Join-Path $config.repoRoot 'apps\eve-agent\dist'
  if (-not (Test-Path (Join-Path $eveOutput 'server\index.mjs'))) {
    throw 'Eve build did not produce .output/server/index.mjs'
  }
  Remove-Item $eveDist -Recurse -Force -ErrorAction SilentlyContinue
  Copy-Item $eveOutput $eveDist -Recurse -Force

  Invoke-Pnpm @('--filter', '@pulso/web', 'build') $config.repoRoot $config.pnpmPath
  if (-not (Test-Path (Join-Path $config.repoRoot 'apps\web\dist\index.html'))) {
    throw 'Panel build did not produce apps/web/dist/index.html'
  }

  Start-Process -FilePath $env:ComSpec -ArgumentList '/d','/s','/c',('"' + $config.pnpmPath + '" start:production') -WorkingDirectory $config.repoRoot -RedirectStandardOutput (Join-Path $logRoot 'backend.out.log') -RedirectStandardError (Join-Path $logRoot 'backend.err.log') -WindowStyle Hidden | Out-Null
  Start-Process -FilePath $env:ComSpec -ArgumentList '/d','/s','/c',('"' + $config.pnpmPath + '" --filter @pulso/web exec vite preview --host 127.0.0.1 --port 4173') -WorkingDirectory $config.repoRoot -RedirectStandardOutput (Join-Path $logRoot 'panel.out.log') -RedirectStandardError (Join-Path $logRoot 'panel.err.log') -WindowStyle Hidden | Out-Null
  Start-Process -FilePath $config.cloudflaredPath -ArgumentList 'tunnel','--no-autoupdate','--config',$config.tunnelConfig,'run' -WorkingDirectory $config.repoRoot -RedirectStandardOutput (Join-Path $logRoot 'tunnel.out.log') -RedirectStandardError (Join-Path $logRoot 'tunnel.err.log') -WindowStyle Hidden | Out-Null

  $deadline = (Get-Date).AddSeconds(60)
  do {
    Start-Sleep -Seconds 2
    if (Test-RuntimeHealthy $config) {
      Save-RuntimeState $config 'recovered'
      Write-RuntimeLog 'runtime recovered successfully'
      exit 0
    }
  } while ((Get-Date) -lt $deadline)

  Clear-OrphanRuntime $config
  throw 'Pulso runtime did not become healthy within 60 seconds'
}
catch {
  Write-RuntimeLog ('runtime ensure failed: ' + $_.Exception.Message)
  throw
}
finally {
  if ($mutex) {
    try { $mutex.ReleaseMutex() } catch {}
    $mutex.Dispose()
  }
}
