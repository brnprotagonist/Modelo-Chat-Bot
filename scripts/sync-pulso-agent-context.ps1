#requires -Version 5.1
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$homeDirectory = [Environment]::GetFolderPath('UserProfile')
$backup = Join-Path $homeDirectory ('AppData\Local\Pulso\retired-agent-workflow\' + [Guid]::NewGuid().ToString('N'))
$legacyPaths = @(
    '.gate\skills\pulso-orca-workflow',
    '.gate\skills\pulso-gate-executor',
    '.gate\skills\orchestration',
    '.agents\skills\pulso-orca-workflow',
    '.agents\skills\pulso-gate-executor',
    '.agents\skills\orchestration',
    '.config\opencode\AGENTS\pulso-engineer.md'
)
$skills = @('pulso-workflow', 'gate-operacao', 'gate-skill-policy', 'gate-assistente')
foreach ($skill in $skills) {
    $source = Join-Path $repo "integrations\gate-plugin\skills\$skill\SKILL.md"
    if (-not [IO.File]::Exists($source)) { throw "Fonte ausente: $source" }
}
[IO.Directory]::CreateDirectory($backup) | Out-Null
foreach ($relative in $legacyPaths) {
    $source = [IO.Path]::GetFullPath((Join-Path $homeDirectory $relative))
    if (-not $source.StartsWith($homeDirectory + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Destino fora do perfil autorizado'
    }
    $destination = Join-Path $backup $relative
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination)) | Out-Null
    if ([IO.Directory]::Exists($source)) {
        [IO.Directory]::Move($source, $destination)
    } elseif ([IO.File]::Exists($source)) {
        [IO.File]::Move($source, $destination)
    }
}
foreach ($skill in $skills) {
    $source = Join-Path $repo "integrations\gate-plugin\skills\$skill\SKILL.md"
    $shared = Join-Path $homeDirectory ".agents\skills\$skill"
    [IO.Directory]::CreateDirectory($shared) | Out-Null
    $sharedFile = Join-Path $shared 'SKILL.md'
    if ([IO.File]::Exists($sharedFile)) {
        $saved = Join-Path $backup "previous\$skill\SKILL.md"
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($saved)) | Out-Null
        [IO.File]::Copy($sharedFile, $saved, $true)
    }
    [IO.File]::Copy($source, $sharedFile, $true)
    $gate = Join-Path $homeDirectory ".gate\skills\$skill"
    [IO.Directory]::CreateDirectory($gate) | Out-Null
    [IO.File]::Copy($source, (Join-Path $gate 'SKILL.md'), $true)
    foreach ($target in @($sharedFile, (Join-Path $gate 'SKILL.md'))) {
        if ((Get-FileHash -LiteralPath $source).Hash -ne (Get-FileHash -LiteralPath $target).Hash) {
            throw "Copia divergente: $target"
        }
    }
}
Write-Output 'Workflow direto Gate + Codex sincronizado e conferido; pacotes legados fora dos catalogos ativos.'
Write-Output "Backup local: $backup"
