# RelayDesk Runtime QA Guide

This document defines repeatable runtime validation for RelayDesk Phase 12.

Scope:

- Desktop host -> Web viewer
- Desktop host -> Desktop viewer
- Runtime behavior and scenario validation (not unit tests)

## Prerequisites

- Two client instances:
  - One desktop app acting as host
  - One viewer (web or second desktop)
- Broker running and reachable by both clients
- Both clients signed in and device(s) registered

Commands:

```powershell
pnpm.cmd install
pnpm.cmd -r typecheck
pnpm.cmd dev:broker
pnpm.cmd dev:desktop
pnpm.cmd dev:web
```

Desktop log location:

- `%APPDATA%/relaydesk/logs/relaydesk.log`

Useful UI diagnostics:

- Desktop sidebar: version badge + QA overlay toggle
- Desktop sessions page: troubleshooting details + QA marker overlay
- Web home/session pages: version and clipboard status visibility

## Core Scenarios

Each scenario includes steps, expected UI behavior, and expected log markers.

### 1. Basic Connection

Steps:

1. Start broker, desktop host, and viewer.
2. Request a session from viewer to host.
3. Host approves.
4. Wait for connected state.

Expected UI:

- Viewer shows connected state and remote preview area.
- Host shows active sharing card.

Expected markers:

- `SESSION_REQUESTED`
- `SESSION_APPROVED_LOCAL`
- `SESSION_STARTED`

### 2. View-only Session

Steps:

1. Viewer requests a session with control request disabled.
2. Host approves.

Expected UI:

- Control mode remains view-only / waiting-disabled state.
- Remote input should not take control.

Expected markers:

- `SESSION_STARTED`
- `CONTROL_DISABLED`

### 3. Control-enabled Session

Steps:

1. Viewer requests control.
2. Host approves session.
3. Host enables remote control toggle for this session.
4. Viewer sends mouse/keyboard input.

Expected UI:

- Host control status badge switches to enabled.
- Viewer control mode shows allowed.

Expected markers:

- `CONTROL_ENABLED`
- `INPUT_INJECTED` (first input only, non-spam)

### 4. Clipboard Enabled Session

Steps:

1. Start connected session.
2. Host enables session clipboard sync.
3. Copy text on one side.
4. Use "Send my clipboard now" action on viewer or desktop viewer details.

Expected UI:

- Clipboard status shows On (text).
- Last clipboard event updates.

Expected markers:

- `CLIPBOARD_SYNC_ON`
- `CLIPBOARD_TEXT_APPLIED`

### 5. Clipboard Disabled Session

Steps:

1. Start connected session.
2. Ensure host session clipboard toggle is Off.
3. Attempt manual clipboard sync from viewer.

Expected UI:

- Clipboard status stays Off.
- Incoming updates ignored.

Expected markers:

- `CLIPBOARD_SYNC_OFF`
- Optional ignored-event notes in UI details

### 6. Synthetic Fallback Session

Steps:

1. Force capture unavailability (deny picker or run environment without real capture).
2. Approve incoming session.

Expected UI:

- Host and/or viewer indicates test stream / non-real capture.
- Session still proceeds where possible.

Expected markers:

- `SYNTHETIC_FALLBACK`
- Optional `CAPTURE_FAILED` details

### 7. Session Cancel

Steps:

1. Start session request.
2. Cancel before full connection or shortly after connecting.

Expected UI:

- Session terminal state visible as cancelled.
- Active session clears.

Expected markers:

- `SESSION_ENDED` with state cancelled

### 8. Session End

Steps:

1. Start connected session.
2. End from either side.

Expected UI:

- Session terminal state ended.
- Controls and clipboard status removed.

Expected markers:

- `SESSION_ENDED` with state ended

### 9. Rapid Reconnect

Steps:

1. Connect, end/cancel, reconnect quickly 3 to 5 times.
2. Watch for stale state in control/clipboard badges.

Expected UI:

- No stale connected state after teardown.
- No stale clipboard or control badges after new sessions.

Expected markers:

- Multiple clean `SESSION_STARTED` / `SESSION_ENDED` cycles
- No repeated error spam

### 10. Control Toggle Mid-session

Steps:

1. Start connected session with control disabled.
2. Enable control at host; verify remote input works.
3. Disable control at host; verify remote input stops.

Expected UI:

- Control status badge updates immediately each toggle.

Expected markers:

- `CONTROL_ENABLED`
- `CONTROL_DISABLED`

## Log Marker Reference

Desktop/frontend markers use:

- `[RelayDesk:test] [session:<id>] MARKER - detail`

Backend startup marker in `relaydesk.log`:

- `[relaydesk:test] APP_START version=<x.y.z> profile=<debug|release> target_os=<os>`

High-value markers currently emitted:

- `APP_START`
- `SESSION_REQUESTED`
- `SESSION_REQUESTED_LOCAL`
- `SESSION_APPROVED_LOCAL`
- `SESSION_REJECTED_LOCAL`
- `SESSION_STARTED`
- `SESSION_ENDED`
- `CONTROL_ENABLED`
- `CONTROL_DISABLED`
- `CLIPBOARD_SYNC_ON`
- `CLIPBOARD_SYNC_OFF`
- `CLIPBOARD_TEXT_APPLIED`
- `CLIPBOARD_APPLY_FAILED`
- `SYNTHETIC_FALLBACK`
- `CAPTURE_FAILED`
- `INPUT_INJECTED`

## QA Utilities

Desktop app includes:

- `QA overlay on/off` toggle in sidebar
- Per-session marker stream view
- `Copy last 40` marker dump for active session

Troubleshooting panel includes:

- Session state
- Data channel state
- Control mode
- Clipboard mode/status
- Signal log excerpt

Optional lightweight automation:

```powershell
pnpm.cmd qa:churn -- -TargetDeviceId <host-device-id> -Cycles 5
```

What it does:

- signs in a temporary dev QA user
- creates and immediately cancels short-lived sessions in a loop
- helps detect repeated session lifecycle regressions and stale cleanup behavior

## Failure Visibility Expectations

When runtime failures occur, verify:

1. UI displays plain-language status/error message.
2. Marker trail includes cause/phase.
3. Fallback behavior is explicit (for example synthetic capture fallback).

## Installer-based Testing Support

### Versioning

Show current version:

```powershell
pnpm.cmd version:show
```

Bump version in synchronized files (`package.json`, desktop package, tauri config):

```powershell
pnpm.cmd version:bump -- -Version 0.1.1
```

### Build

```powershell
pnpm.cmd build:desktop:cmd
```

Or use helper:

```powershell
.\scripts\build-windows.ps1
```

The helper prints:

- target version
- artifact list
- warning if artifact names do not contain the expected version

### Installed vs Dev validation

Run a short parity check after install:

1. Compare About/version label in installed app vs expected version.
2. Confirm startup marker in log includes same version.
3. Repeat scenarios 1, 4, 8 at minimum on installed build.
4. Ensure behavior matches dev build for connection, clipboard policy, and teardown.

## Recommended Smoke Set Before Shipping

Run at least:

1. Basic Connection
2. Control-enabled Session
3. Clipboard Enabled Session
4. Clipboard Disabled Session
5. Session End
6. Rapid Reconnect

If all pass with clean markers and no stale state, the runtime build is ready for broader manual validation.
