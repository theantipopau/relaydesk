Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Write-Info([string]$Message) {
    Write-Host "[RelayDesk] $Message" -ForegroundColor Cyan
}

function Write-Ok([string]$Message) {
    Write-Host "[RelayDesk] OK: $Message" -ForegroundColor Green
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

Write-Info "Checking Windows desktop build prerequisites"

$pnpm = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
if (-not $pnpm) {
    Fail "pnpm.cmd was not found in PATH. Install Node.js LTS and pnpm 10+, then reopen your terminal."
}
Write-Ok "pnpm.cmd found"

$cargo = Get-Command cargo -ErrorAction SilentlyContinue
if (-not $cargo) {
    Fail "cargo was not found in PATH. Install Rust via rustup and reopen your terminal."
}
Write-Ok "cargo found"

$rustc = Get-Command rustc -ErrorAction SilentlyContinue
if (-not $rustc) {
    Fail "rustc was not found in PATH. Install Rust via rustup and reopen your terminal."
}
Write-Ok "rustc found"

$rustup = Get-Command rustup -ErrorAction SilentlyContinue
if ($rustup) {
    Write-Ok "rustup found"
}
else {
    Write-WarnMsg "rustup not found in PATH; Rust toolchain management may be limited."
}

if (-not (Get-Command cl.exe -ErrorAction SilentlyContinue)) {
    Write-WarnMsg "MSVC compiler (cl.exe) not found in PATH. Install Visual Studio Build Tools (Desktop development with C++) if cargo build fails."
}
else {
    Write-Ok "cl.exe found"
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
if ($hasWebView2) {
    Write-Ok "WebView2 runtime detected"
}
else {
    Write-WarnMsg "WebView2 runtime was not detected. Install Microsoft Edge WebView2 Runtime if app launch fails after build."
}

$longPathsEnabled = $null
try {
    $longPathsEnabled = (Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem" -Name LongPathsEnabled).LongPathsEnabled
}
catch {
    Write-WarnMsg "Could not read LongPathsEnabled registry value."
}
if ($longPathsEnabled -eq 1) {
    Write-Ok "Win32 long paths are enabled"
}
else {
    Write-WarnMsg "Win32 long paths may be disabled. Enable if you hit path length build failures."
}

Write-Info "Prerequisite check completed"
