#requires -Version 5.1
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$homeDirectory = [Environment]::GetFolderPath('UserProfile')
$profileSource = Join-Path $repo '.opencode\agents\pulso-engineer.md'
$skillSource = Join-Path $repo '.opencode\skills\pulso-orca-workflow\SKILL.md'
$executorSource = Join-Path $repo '.opencode\skills\pulso-gate-executor\SKILL.md'
$operationsSource = Join-Path $repo '.opencode\skills\gate-operacao\SKILL.md'
$protocolSource = Join-Path $repo 'docs\engineering\ORCA-CONTEXT.md'
foreach ($source in @($profileSource, $skillSource, $executorSource, $operationsSource, $protocolSource)) {
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "Fonte ausente: $source" }
}

$agentDirectory = Join-Path $homeDirectory '.config\opencode\AGENTS'
$skillDirectory = Join-Path $homeDirectory '.agents\skills\pulso-orca-workflow'
$referenceDirectory = Join-Path $skillDirectory 'references'
$executorDirectory = Join-Path $homeDirectory '.agents\skills\pulso-gate-executor'
$operationsDirectory = Join-Path $homeDirectory '.agents\skills\gate-operacao'
$gateDirectory = Join-Path $homeDirectory '.gate\skills'
foreach ($directory in @($agentDirectory, $skillDirectory, $referenceDirectory, $executorDirectory, $operationsDirectory, $gateDirectory)) {
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
}

$copies = @(
    @{ Source = $profileSource; Target = (Join-Path $agentDirectory 'pulso-engineer.md') },
    @{ Source = $skillSource; Target = (Join-Path $skillDirectory 'SKILL.md') },
    @{ Source = $protocolSource; Target = (Join-Path $referenceDirectory 'ORCA-CONTEXT.md') },
    @{ Source = $executorSource; Target = (Join-Path $executorDirectory 'SKILL.md') },
    @{ Source = $operationsSource; Target = (Join-Path $operationsDirectory 'SKILL.md') }
)
foreach ($copy in $copies) {
    if ((Test-Path -LiteralPath $copy.Target -PathType Leaf) -and
        (Get-FileHash -LiteralPath $copy.Source).Hash -eq (Get-FileHash -LiteralPath $copy.Target).Hash) {
        continue
    }
    Copy-Item -LiteralPath $copy.Source -Destination $copy.Target -Force
    if ((Get-FileHash -LiteralPath $copy.Source).Hash -ne (Get-FileHash -LiteralPath $copy.Target).Hash) {
        throw "Copia divergente: $($copy.Target)"
    }
}

$gateSkill = Join-Path $gateDirectory 'pulso-orca-workflow'
$existing = Get-Item -LiteralPath $gateSkill -Force -ErrorAction SilentlyContinue
if ($null -eq $existing) {
    New-Item -ItemType Junction -Path $gateSkill -Target $skillDirectory | Out-Null
} else {
    # Preserve an existing catalog entry; accept it only if its content matches.
    foreach ($relative in @('SKILL.md', 'references\ORCA-CONTEXT.md')) {
        $expected = Join-Path $skillDirectory $relative
        $actual = Join-Path $gateSkill $relative
        if (-not (Test-Path -LiteralPath $actual -PathType Leaf)) { throw "Entrada Gate incompleta: $actual" }
        if ((Get-FileHash -LiteralPath $expected).Hash -ne (Get-FileHash -LiteralPath $actual).Hash) {
            throw "Entrada Gate existente diverge; preservada: $gateSkill"
        }
    }
}

$gateExecutor = Join-Path $gateDirectory 'pulso-gate-executor'
if ($null -eq (Get-Item -LiteralPath $gateExecutor -Force -ErrorAction SilentlyContinue)) {
    New-Item -ItemType Junction -Path $gateExecutor -Target $executorDirectory | Out-Null
}
$installedExecutor = Join-Path $gateExecutor 'SKILL.md'
if (-not (Test-Path -LiteralPath $installedExecutor -PathType Leaf)) { throw "Executor Gate incompleto: $gateExecutor" }
if ((Get-FileHash -LiteralPath $executorSource).Hash -ne (Get-FileHash -LiteralPath $installedExecutor).Hash) {
    throw "Executor Gate existente diverge; preservado: $gateExecutor"
}

$gateOperations = Join-Path $gateDirectory 'gate-operacao'
if ($null -eq (Get-Item -LiteralPath $gateOperations -Force -ErrorAction SilentlyContinue)) {
    New-Item -ItemType Junction -Path $gateOperations -Target $operationsDirectory | Out-Null
}
$installedOperations = Join-Path $gateOperations 'SKILL.md'
if (-not (Test-Path -LiteralPath $installedOperations -PathType Leaf)) { throw "Operacao Gate incompleta: $gateOperations" }
if ((Get-FileHash -LiteralPath $operationsSource).Hash -ne (Get-FileHash -LiteralPath $installedOperations).Hash) {
    throw "Operacao Gate existente diverge; preservada: $gateOperations"
}

Write-Output 'Sincronizados e conferidos: Pulso Engineer, skills de coordenacao/execucao/operacao e protocolo no Gate.'
