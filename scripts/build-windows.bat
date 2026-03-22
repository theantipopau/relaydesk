@echo off
setlocal EnableExtensions EnableDelayedExpansion

set "SCRIPT_DIR=%~dp0"
set "REPO_ROOT=%SCRIPT_DIR%.."
pushd "%REPO_ROOT%" >nul

echo [RelayDesk] Starting RelayDesk Windows build helper

where pnpm.cmd >nul 2>nul
if errorlevel 1 (
  echo [RelayDesk] ERROR: pnpm was not found in PATH. Install Node.js LTS and pnpm 10+, then reopen your terminal.
  goto :fail
)

where cargo >nul 2>nul
if errorlevel 1 (
  echo [RelayDesk] ERROR: cargo was not found in PATH. Install Rust via rustup and reopen your terminal.
  goto :fail
)

where rustc >nul 2>nul
if errorlevel 1 (
  echo [RelayDesk] ERROR: rustc was not found in PATH. Install Rust toolchain via rustup and reopen your terminal.
  goto :fail
)

for /f "tokens=3" %%A in ('reg query "HKLM\SYSTEM\CurrentControlSet\Control\FileSystem" /v LongPathsEnabled 2^>nul ^| find "LongPathsEnabled"') do set "LONGPATHS=%%A"
if /I not "%LONGPATHS%"=="0x1" (
  echo [RelayDesk] WARNING: Windows long paths may be disabled. Enable Win32 long paths if you hit path length build failures.
)

reg query "HKLM\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" >nul 2>nul
if errorlevel 1 (
  reg query "HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" >nul 2>nul
  if errorlevel 1 (
    echo [RelayDesk] WARNING: WebView2 runtime not detected. Install WebView2 Runtime if app launch fails after build.
  )
)

where cl.exe >nul 2>nul
if errorlevel 1 (
  echo [RelayDesk] WARNING: MSVC compiler (cl.exe) not found in PATH. Install Visual Studio Build Tools (Desktop development with C++) if cargo build fails.
)

echo [RelayDesk] Installing workspace dependencies
call pnpm.cmd install
if errorlevel 1 goto :fail

echo [RelayDesk] Running workspace type checks
call pnpm.cmd -r typecheck
if errorlevel 1 goto :fail

echo [RelayDesk] Building desktop bundle
call pnpm.cmd build:desktop
if errorlevel 1 goto :fail

set "BUNDLE_PATH=%REPO_ROOT%\apps\desktop\src-tauri\target\release\bundle"
if not exist "%BUNDLE_PATH%" (
  echo [RelayDesk] ERROR: Bundle output path not found: %BUNDLE_PATH%
  goto :fail
)

dir /b /s "%BUNDLE_PATH%\*.exe" "%BUNDLE_PATH%\*.msi" > "%TEMP%\relaydesk_artifacts.txt" 2>nul
for %%I in ("%TEMP%\relaydesk_artifacts.txt") do if %%~zI==0 (
  echo [RelayDesk] ERROR: No Windows installer/exe artifacts were found in %BUNDLE_PATH%
  del "%TEMP%\relaydesk_artifacts.txt" >nul 2>nul
  goto :fail
)

echo [RelayDesk] Build artifacts:
type "%TEMP%\relaydesk_artifacts.txt"
for /f "delims=" %%F in ('findstr /i "-setup.exe" "%TEMP%\relaydesk_artifacts.txt"') do set "FIRST_INSTALLER=%%F"
if defined FIRST_INSTALLER echo [RelayDesk] Recommended first installer test: %FIRST_INSTALLER%
del "%TEMP%\relaydesk_artifacts.txt" >nul 2>nul

echo.
echo [RelayDesk] Build completed successfully
echo [RelayDesk] Output path: %BUNDLE_PATH%
echo [RelayDesk] WARNING: Installer/executable is unsigned by default. Windows SmartScreen may show a warning until code signing is added.

goto :ok

:fail
popd >nul
exit /b 1

:ok
popd >nul
exit /b 0
