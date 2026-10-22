$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$log = Join-Path $repo 'logs\startup.log'
$mutex = New-Object Threading.Mutex($false, 'Local\GateLauncher')
if (-not $mutex.WaitOne(0)) { exit }
try {
    Set-Location -LiteralPath $repo
    $env:PYTHONUTF8 = '1'
    $env:PYTHONIOENCODING = 'utf-8'
    $env:Path = "$repo\.venv\Scripts;$repo\runtime;$env:USERPROFILE\scoop\shims;$env:Path"
    $provider = (Get-Content -LiteralPath "$repo\config\.env" -Encoding UTF8 | Where-Object { $_ -match '^TUNNEL_PROVIDER=' } | Select-Object -Last 1) -replace '^TUNNEL_PROVIDER=', ''
    if ($provider -ne 'cloudflare') { throw 'Esta instalacao usa somente Cloudflare. Configure TUNNEL_PROVIDER=cloudflare.' }
    if ($provider -eq 'cloudflare') {
        $ready = $false
        for ($attempt = 1; $attempt -le 12; $attempt++) {
            $ErrorActionPreference = 'Continue'
            & "$repo\runtime\cloudflared.exe" tunnel list *> $null
            $ErrorActionPreference = 'Stop'
            if ($LASTEXITCODE -eq 0) { $ready = $true; break }
            Add-Content -LiteralPath $log -Encoding Unicode -Value "$(Get-Date -Format o) Cloudflare unavailable; attempt $attempt/12"
            Start-Sleep -Seconds 10
        }
        if (-not $ready) { throw 'Cloudflare unavailable after 12 attempts; inspect network and authentication.' }
    }
    Add-Content -LiteralPath $log -Encoding Unicode -Value "$(Get-Date -Format o) Starting Gate from $repo"
    & "$repo\run.ps1" *>> $log
} catch {
    ($_ | Out-String) | Add-Content -LiteralPath $log -Encoding Unicode
    throw
} finally {
    $mutex.ReleaseMutex()
    $mutex.Dispose()
}
