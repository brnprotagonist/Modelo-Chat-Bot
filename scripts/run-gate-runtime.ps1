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

function Assert-PortFree([int]$Port) {
  $listener = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($listener) { throw "Port $Port is already listening (PID $($listener.OwningProcess)); refusing duplicate runtime" }
}

function Invoke-Pnpm([string[]]$Arguments, [string]$RepoRoot, [string]$PnpmPath) {
  Push-Location $RepoRoot
  try {
    & $PnpmPath @Arguments
    if ($LASTEXITCODE -ne 0) { throw "pnpm failed: $($Arguments -join ' ')" }
  } finally { Pop-Location }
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
  Write-RuntimeLog ("cleaning orphan runtime roots=" + (($roots | Select-Object -ExpandProperty ProcessId) -join ','))
  foreach ($process in $roots) {
    if ($process.ProcessId -ne $PID) { Stop-ProcessTree $process.ProcessId }
  }
  Start-Sleep -Seconds 2
}

New-Item -ItemType Directory -Force -Path $logRoot | Out-Null
$mutex = [Threading.Mutex]::new($false, 'Local\PulsoGateRuntime')
if (-not $mutex.WaitOne(0)) { Write-RuntimeLog 'runtime already supervised; duplicate start ignored'; exit 0 }

$children = @()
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

  Clear-OrphanRuntime $config
  foreach ($port in @(3000, 3002, 4173)) { Assert-PortFree $port }

  Write-RuntimeLog "building runtime from $($config.repoRoot)"
  Invoke-Pnpm @('--filter', '@pulso/eve-agent', 'build') $config.repoRoot $config.pnpmPath
  $eveOutput = Join-Path $config.repoRoot 'apps\eve-agent\.output'
  $eveDist = Join-Path $config.repoRoot 'apps\eve-agent\dist'
  if (-not (Test-Path (Join-Path $eveOutput 'server\index.mjs'))) { throw 'Eve build did not produce .output/server/index.mjs' }
  Remove-Item $eveDist -Recurse -Force -ErrorAction SilentlyContinue
  Copy-Item $eveOutput $eveDist -Recurse -Force
  Invoke-Pnpm @('--filter', '@pulso/web', 'build') $config.repoRoot $config.pnpmPath
  if (-not (Test-Path (Join-Path $config.repoRoot 'apps\web\dist\index.html'))) { throw 'Panel build did not produce apps/web/dist/index.html' }

  $backend = Start-Process -FilePath $env:ComSpec -ArgumentList '/d','/s','/c',('"' + $config.pnpmPath + '" start:production') -WorkingDirectory $config.repoRoot -RedirectStandardOutput (Join-Path $logRoot 'backend.out.log') -RedirectStandardError (Join-Path $logRoot 'backend.err.log') -WindowStyle Hidden -PassThru
  $children += $backend
  $panel = Start-Process -FilePath $env:ComSpec -ArgumentList '/d','/s','/c',('"' + $config.pnpmPath + '" --filter @pulso/web exec vite preview --host 127.0.0.1 --port 4173') -WorkingDirectory $config.repoRoot -RedirectStandardOutput (Join-Path $logRoot 'panel.out.log') -RedirectStandardError (Join-Path $logRoot 'panel.err.log') -WindowStyle Hidden -PassThru
  $children += $panel
  $tunnel = Start-Process -FilePath $config.cloudflaredPath -ArgumentList 'tunnel','--no-autoupdate','--config',$config.tunnelConfig,'run' -WorkingDirectory $config.repoRoot -RedirectStandardOutput (Join-Path $logRoot 'tunnel.out.log') -RedirectStandardError (Join-Path $logRoot 'tunnel.err.log') -WindowStyle Hidden -PassThru
  $children += $tunnel

  @{ supervisor = $PID; backend = $backend.Id; panel = $panel.Id; tunnel = $tunnel.Id; startedAt = (Get-Date).ToUniversalTime().ToString('o') } | ConvertTo-Json | Set-Content -Path $statePath -Encoding utf8
  Write-RuntimeLog "runtime started supervisor=$PID backend=$($backend.Id) panel=$($panel.Id) tunnel=$($tunnel.Id)"

  while ($true) {
    Start-Sleep -Seconds 2
    foreach ($child in $children) {
      if ($child.HasExited) { throw "Managed process $($child.Id) exited with code $($child.ExitCode)" }
    }
  }
} catch {
  Write-RuntimeLog ('runtime failed: ' + $_.Exception.Message)
  throw
} finally {
  foreach ($child in $children) {
    if (-not $child.HasExited) { Stop-ProcessTree $child.Id }
  }
  Remove-Item $statePath -Force -ErrorAction SilentlyContinue
  if ($mutex) { try { $mutex.ReleaseMutex() } catch {}; $mutex.Dispose() }
}
