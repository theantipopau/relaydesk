Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^\d+\.\d+\.\d+$')]
    [string]$Version
)

function Write-Info([string]$Message) {
    Write-Host "[RelayDesk] $Message" -ForegroundColor Cyan
}

$scriptRoot = Split-Path -Path $PSCommandPath -Parent
$repoRoot = Resolve-Path (Join-Path $scriptRoot "..")

$files = @(
    (Join-Path $repoRoot "package.json"),
    (Join-Path $repoRoot "apps\desktop\package.json"),
    (Join-Path $repoRoot "apps\desktop\src-tauri\tauri.conf.json")
)

foreach ($file in $files) {
    if (-not (Test-Path $file)) {
        throw "Missing file: $file"
    }
    $json = Get-Content -Path $file -Raw | ConvertFrom-Json
    $json.version = $Version
    $updated = $json | ConvertTo-Json -Depth 100
    [System.IO.File]::WriteAllText($file, $updated + "`n", [System.Text.UTF8Encoding]::new($false))
    Write-Info "Updated version to $Version in $file"
}

Write-Host ""
Write-Info "Version bump complete."
Write-Host "Run these next:" -ForegroundColor Gray
Write-Host "  pnpm.cmd -r typecheck"
Write-Host "  pnpm.cmd build:desktop:cmd"
