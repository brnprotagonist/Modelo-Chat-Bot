# Links each directory under ~/.agents/skills into ~/.gate/skills.
[CmdletBinding()]
param(
    [string]$Source = (Join-Path $HOME '.agents/skills'),
    [string]$Destination = (Join-Path $HOME '.gate/skills')
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $Source -PathType Container)) {
    throw "Skill source directory does not exist: $Source"
}

if (-not (Test-Path -LiteralPath $Destination -PathType Container)) {
    New-Item -ItemType Directory -Path $Destination -Force | Out-Null
}

foreach ($skill in (Get-ChildItem -LiteralPath $Source -Directory -Force)) {
    $link = Join-Path $Destination $skill.Name

    # Preserve existing directories and links; never overwrite user data.
    if ($null -ne (Get-Item -LiteralPath $link -Force -ErrorAction SilentlyContinue)) {
        Write-Verbose "Skipping existing entry: $link"
        continue
    }

    # Link directly to the final target when the source skill is already a symlink.
    $target = $skill.FullName
    if ($skill.LinkType) {
        $resolved = $skill.ResolveLinkTarget($true)
        if ($null -eq $resolved -or -not $resolved.Exists) {
            Write-Warning "Skipping unresolved skill link: $($skill.FullName)"
            continue
        }
        $target = $resolved.FullName
    }

    try {
        New-Item -ItemType SymbolicLink -Path $link -Target $target -ErrorAction Stop | Out-Null
    } catch {
        if (-not $IsWindows -or (Get-Item -LiteralPath $link -Force -ErrorAction SilentlyContinue)) { throw }
        # Directory junctions expose the same skill folder without elevation.
        New-Item -ItemType Junction -Path $link -Target $target -ErrorAction Stop | Out-Null
    }
    Write-Output "Linked $($skill.Name) -> $target"
}
