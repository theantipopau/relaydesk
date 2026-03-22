<div align="center">
  <img src="headerlogo.png" alt="RelayDesk Logo" width="300">
</div>

# RelayDesk

RelayDesk is a secure remote access platform scaffold with:

- one **desktop app** that can act as **viewer/client**, **host/server**, or both
- a **web UI client** for browser access
- a **broker service** for auth, device registry, and signaling
- shared TypeScript packages for UI and protocol contracts

## Phase 2 status

Implemented in this phase:

- development auth bootstrap and token sign-in flow
- desktop device registration and account linking
- device presence heartbeat and online/offline tracking
- session request API flow for desktop and web viewers
- WebSocket signaling contract for offer/answer/ICE forwarding
- desktop and web dashboards wired to broker APIs

In progress for Phase 3:

- host approval and rejection flow for incoming session requests
- WebRTC offer, answer, and ICE candidate negotiation over signaling
- control data channel bootstrap (media capture and rendering still pending)

Still placeholder (intentionally):

- native screen capture/control providers
- clipboard/file transfer transport implementation
- production passkey verification and secure enclave/keychain binding
- WebRTC media/data plane wiring

## Runtime QA (Phase 12)

RelayDesk now includes a structured runtime QA harness and scenario checklist.

See:

- `docs/testing.md`
- `docs/connectivity.md`

Version helpers: b

- `pnpm version:show`
- `pnpm version:bump -- -Version 0.1.1`

## Monorepo layout

```text
apps/
  desktop/     Tauri desktop app (client + host toggle)
  web/         Browser client UI
packages/
  shared/      Shared types and protocol contracts
  ui/          Shared React components
services/
  broker/      Rust Axum broker service
infra/
  docker/      Local broker + postgres compose
```

## Tech choices

- **Desktop**: Tauri 2 + React + TypeScript
- **Native core**: Rust commands inside Tauri
- **Web UI**: Vite + React + TypeScript
- **Broker**: Rust + Axum
- **Data**: PostgreSQL
- **Realtime**: WebSocket signaling now, WebRTC media/data next
- **Auth recommendation**: passkeys/WebAuthn first, recovery code second, optional TOTP fallback

## Why one desktop app?

A single app keeps onboarding simple:

- install once
- sign in once
- toggle **Make this device available for remote access**
- switch between **Viewer** and **Host** modes in settings

## Best sign-in scenario

Recommended:

1. **Primary**: passkeys/WebAuthn
2. **Fallback**: email magic link for initial device bootstrap
3. **Recovery**: one-time recovery codes
4. **Optional for teams**: Google/Microsoft SSO
5. **Per-device trust**: local device keypair stored in OS secure store

That gives strong phishing resistance and works well across desktop, web, and mobile browsers.

## Quick start

### Requirements

- Node 20+
- pnpm 10+
- Rust stable
- Tauri prerequisites for your OS
- Docker Desktop (optional for local Postgres)

### Install

```bash
pnpm install
```

### Start local infra

```bash
docker compose -f infra/docker/docker-compose.yml up -d
```

### Run the web UI

```bash
pnpm dev:web
```

### Run the desktop app

```bash
pnpm dev:desktop
```

### Build desktop executable

```bash
pnpm build:desktop
```

On Windows PowerShell with default script policy, prefer:

```powershell
pnpm.cmd build:desktop
```

Desktop bundle artifacts are produced in `apps/desktop/src-tauri/target/release/bundle`.

## Building RelayDesk Desktop (Windows)

### Prerequisites

- Windows 10 or later
- Node.js 20+
- pnpm 10+
- Rust stable (`rustup`, `cargo`, `rustc` in PATH)
- Visual Studio Build Tools (Desktop development with C++)
- Microsoft Edge WebView2 Runtime

Optional but recommended:

- Enable Win32 long paths in Windows policy/registry

### Build from repository root

```bash
pnpm install
pnpm -r typecheck
pnpm build:desktop
```

If PowerShell blocks `pnpm.ps1`, use:

```powershell
pnpm.cmd --dir . install
pnpm.cmd --dir . -r typecheck
pnpm.cmd --dir . build:desktop
```

Equivalent desktop-only build command:

```bash
pnpm --filter @relaydesk/desktop tauri build
```

### Helper scripts

PowerShell:

```powershell
.\scripts\build-windows.ps1
```

Batch:

```bat
scripts\build-windows.bat
```

Both scripts:

- check `pnpm`, `cargo`, and `rustc`
- warn for common Windows prerequisites (`WebView2`, `MSVC`, long paths)
- run install, typecheck, and desktop build
- verify that output artifacts exist

Additional root script:

- `pnpm build:desktop:check` runs prerequisite checks only (no build)
- `pnpm build:desktop:cmd` runs desktop build through `pnpm.cmd`

### Output path

- Bundle folder: `apps/desktop/src-tauri/target/release/bundle`
- Confirmed artifacts from this repo state:
  - `apps/desktop/src-tauri/target/release/bundle/msi/RelayDesk_0.1.0_x64_en-US.msi`
  - `apps/desktop/src-tauri/target/release/bundle/nsis/RelayDesk_0.1.0_x64-setup.exe`

Recommended first installer test:

- `apps/desktop/src-tauri/target/release/bundle/nsis/RelayDesk_0.1.0_x64-setup.exe`

### Troubleshooting

- `cargo not found`:
  Install Rust with `rustup-init.exe`, reopen terminal.
- `cl.exe` / linker errors:
  Install Visual Studio Build Tools with C++ workload.
- App opens to blank/missing webview:
  Install WebView2 Runtime.
- Path length errors:
  Enable Windows long paths.
- Build succeeds but installer warns as untrusted:
  Current binaries are unsigned (expected in local/dev builds).

### Run the broker API

```bash
pnpm dev:broker
```

## Local environment

Copy `.env.example` to `.env` and adjust only if needed:

- `VITE_BROKER_URL` broker HTTP base URL used by web and desktop frontend
- `BROKER_PORT` broker bind port
- `BROKER_CORS_ORIGIN` local CORS origin, use `*` for permissive local development
- `DATABASE_URL` reserved for upcoming persistence integration

## Phase 2 API surface

Broker endpoints:

- `GET /health`
- `POST /auth/start`
- `POST /auth/dev-signin`
- `GET /auth/me`
- `POST /devices/register`
- `POST /devices/:id/heartbeat`
- `GET /devices`
- `POST /pairing/link`
- `POST /sessions/request`
- `GET /ws?token=...&deviceId=...&clientType=desktop|web`

Signaling message types (WebSocket):

- control: `connected`, `session_requested`, `session_status`, `device_presence`, `error`
- session signaling: `offer`, `answer`, `ice_candidate`

Session approval endpoint:

- `POST /sessions/:id/decision`

Session end endpoint:

- `POST /sessions/:id/end`

Session lifecycle states:

- `requested`
- `approved`
- `rejected`
- `offer_sent`
- `answer_received`
- `ice_exchanging`
- `connected`
- `failed`
- `ended`
- `cancelled`

## Session timeline events

RelayDesk now emits an ordered, deterministic per-session event stream for diagnostics.

Event payload fields:

- `sessionId`
- `seq` (monotonic sequence number per session)
- `timestamp`
- `type`
- `actor`
- `message`
- `metadata` (optional)

Current timeline event types:

- `session_requested`
- `session_approved`
- `session_rejected`
- `offer_sent`
- `offer_forwarded`
- `answer_sent`
- `answer_forwarded`
- `ice_candidate_sent`
- `ice_candidate_forwarded`
- `peer_connecting`
- `peer_connected`
- `peer_failed`
- `session_cancelled`
- `session_ended`
- `session_timeout`

Timeline delivery:

- live updates over WebSocket as `session_timeline` messages
- history endpoint: `GET /sessions/:id/events`

Timeline query options for `GET /sessions/:id/events`:

- `afterSeq` returns events with `seq` greater than this value
- `fromSeq` returns events starting from this sequence (inclusive)
- `toSeq` returns events up to this sequence (inclusive)
- `limit` caps returned events per call

Query validation rules:

- `afterSeq` cannot be combined with `fromSeq` or `toSeq`
- `fromSeq` must be less than or equal to `toSeq` when both are present
- `limit` must be within broker bounds

Response fields:

- `window` contains the effective query window
- `events` is always sorted by `seq` ascending
- `hasMore` indicates additional events are available
- `nextAfterSeq` is the cursor for the next incremental fetch

Reconnect behavior:

- desktop and web keep a per-session cursor (last seen `seq`)
- on reconnect/refresh clients first attempt incremental restore via `afterSeq`
- if incremental restore fails, clients fall back to full windowed reload
- incoming live events are deduped by `seq` and merged in-order

## Testing timeline events

1. Start broker, web, and desktop.
2. Sign in and register desktop.
3. Request a session from web or desktop.
4. Approve from desktop host panel.
5. Observe timeline cards in web and desktop diagnostics.
6. Cancel or end the session and verify terminal events.
7. Refresh the page and confirm timeline history is restored for active session id.
8. Create a longer session and verify reconnect performs incremental restore (check sync indicator in diagnostics panel).
9. Exercise query windows manually, for example:

- `GET /sessions/<id>/events?afterSeq=10&limit=50`
- `GET /sessions/<id>/events?fromSeq=1&toSeq=100&limit=100`

Current limitations:

- timeline persistence is in-memory only and is cleared when broker restarts
- media stream capture/render is still placeholder (signaling and control-plane diagnostics are implemented)

## Security notes for this phase

- Development auth tokens are for local development only.
- Device key material currently uses a development-only local abstraction.
- Before production, migrate device private keys into OS-protected secret storage (DPAPI/Keychain/Keyring).
- Broker is control plane only: auth, device directory, presence, and signaling.
- Future media/data transport remains separate and is intended to be peer-to-peer WebRTC where possible.

## What is scaffolded already?

- desktop app with settings persistence, dev auth UI, registration, heartbeat, device list, and session request flow
- web client with dev login, device list, session request page, and signaling connection
- shared protocol types for auth, device trust/registration, presence, sessions, and signaling
- broker endpoints for auth, registration, presence, pairing link, session request, and WebSocket routing
- Docker compose for Postgres (reserved for Phase 3 persistence integration)

## What is intentionally still a stub?

This scaffold does **not** yet implement:

- full screen capture pipeline
- input injection
- TURN deployment
- WebRTC session transport
- production auth and passkey verification
- secure OS secret store integration
- code signing or auto update

Those pieces should be added next, with a formal threat model before production use.
