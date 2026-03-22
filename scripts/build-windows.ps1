Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Write-Info([string]$Message) {
    Write-Host "[RelayDesk] $Message" -ForegroundColor Cyan
}

function Write-WarnMsg([string]$Message) {
    Write-Host "[RelayDesk] WARNING: $Message" -ForegroundColor Yellow
}

function Fail([string]$Message) {
    Write-Host "[RelayDesk] ERROR: $Message" -ForegroundColor Red
    exit 1
}

$scriptRoot = Split-Path -Path $PSCommandPath -Parent
$repoRoot = Resolve-Path (Join-Path $scriptRoot "..")
Set-Location $repoRoot

$rootPackage = Get-Content -Path (Join-Path $repoRoot "package.json") -Raw | ConvertFrom-Json
$targetVersion = [string]$rootPackage.version

Write-Info "Starting RelayDesk Windows build helper"
Write-Info "Target version: $targetVersion"

if (-not (Get-Command pnpm.cmd -ErrorAction SilentlyContinue) -and -not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    Fail "pnpm was not found in PATH. Install Node.js LTS and pnpm 10+, then reopen your terminal."
}

if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    Fail "cargo was not found in PATH. Install Rust via rustup and reopen your terminal."
}

if (-not (Get-Command rustc -ErrorAction SilentlyContinue)) {
    Fail "rustc was not found in PATH. Install Rust toolchain via rustup and reopen your terminal."
}

$longPathsEnabled = $null
try {
    $longPathsEnabled = (Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem" -Name LongPathsEnabled).LongPathsEnabled
}
catch {
    Write-WarnMsg "Could not read LongPathsEnabled registry value."
}
if ($longPathsEnabled -ne 1) {
    Write-WarnMsg "Windows long paths may be disabled. Enable 'Enable Win32 long paths' if you hit path length build failures."
}

$webView2KeyPaths = @(
    "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
    "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
)
$hasWebView2 = $false
foreach ($path in $webView2KeyPaths) {
    if (Test-Path $path) {
        $hasWebView2 = $true
        break
    }
}
if (-not $hasWebView2) {
    Write-WarnMsg "WebView2 runtime was not detected. Install Microsoft Edge WebView2 Runtime if app launch fails after build."
}

if (-not (Get-Command cl.exe -ErrorAction SilentlyContinue)) {
    Write-WarnMsg "MSVC compiler (cl.exe) not found in PATH. Install Visual Studio Build Tools (Desktop development with C++) if cargo build fails."
}

Write-Info "Installing workspace dependencies"
& pnpm.cmd install
if ($LASTEXITCODE -ne 0) {
    Fail "pnpm install failed"
}

Write-Info "Running workspace type checks"
& pnpm.cmd -r typecheck
if ($LASTEXITCODE -ne 0) {
    Fail "pnpm -r typecheck failed"
}

Write-Info "Building desktop bundle"
& pnpm.cmd build:desktop
if ($LASTEXITCODE -ne 0) {
    Fail "pnpm build:desktop failed"
}

$bundlePath = Join-Path $repoRoot "apps\desktop\src-tauri\target\release\bundle"
if (-not (Test-Path $bundlePath)) {
    Fail "Bundle output path not found: $bundlePath"
}

$artifacts = Get-ChildItem -Path $bundlePath -Recurse -File -Include *.exe, *.msi -ErrorAction SilentlyContinue
if (-not $artifacts -or $artifacts.Count -eq 0) {
    Fail "No Windows installer/exe artifacts were found in $bundlePath"
}

Write-Info "Build artifacts:"
$artifacts | ForEach-Object { Write-Host " - $($_.FullName)" }

$versionedArtifacts = $artifacts | Where-Object { $_.Name -like "*$targetVersion*" }
if (-not $versionedArtifacts -or $versionedArtifacts.Count -eq 0) {
    Write-WarnMsg "No artifact names included version $targetVersion. Verify tauri.conf.json and package versions are in sync."
}
else {
    Write-Info "Versioned artifact names detected for $targetVersion"
}

$nsisInstaller = $artifacts | Where-Object { $_.Name -like "*-setup.exe" } | Select-Object -First 1
if ($nsisInstaller) {
    Write-Info "Recommended first installer test: $($nsisInstaller.FullName)"
}

Write-Host ""
Write-Info "Build completed successfully"
Write-Host "Output path: $bundlePath"
Write-WarnMsg "Installer/executable is unsigned by default. Windows SmartScreen may show a warning until code signing is added."
